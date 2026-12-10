// Evidence-Gated Editor: a local, Overleaf-style LaTeX editor in which every AI edit is checked
// against the project's own evidence (experimental data in data/*.csv and related work in refs.bib)
// before the author can accept it.
//
// Run:  node server.js      (Node 22+, no npm packages needed; LaTeX via latexmk)
// AI:   put OPENAI_API_KEY=... in .env (see .env.example). EGA_MOCK=1 gives canned AI answers for offline demos.
"use strict";
const http = require("http");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const { spawn } = require("child_process");

const ROOT = __dirname;
try { process.loadEnvFile(path.join(ROOT, ".env")); } catch { /* no .env: fine */ }

const PORT = +(process.env.PORT || 8600);
const HOST = process.env.HOST || "127.0.0.1";
const KEY = (process.env.OPENAI_API_KEY || "").trim();
const MODEL = process.env.OPENAI_MODEL || "gpt-5-mini";
const BASE_URL = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
const EFFORT = process.env.OPENAI_REASONING_EFFORT || "low";
const MOCK = process.env.EGA_MOCK === "1";
const PROJECTS = path.join(ROOT, "projects");
const PUBLIC = path.join(ROOT, "public");
const EDITABLE = new Set([".tex", ".bib", ".csv", ".md", ".txt", ".sty", ".cls", ".json"]);

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

/* ------------------------------------------------------------------ paths */
function projDir(p) {
  if (!/^[A-Za-z0-9_-]+$/.test(p || "")) throw new HttpError(400, "Bad project name");
  const d = path.join(PROJECTS, p);
  if (!fs.existsSync(d)) throw new HttpError(404, `No project "${p}"`);
  return d;
}
function safePath(dir, rel) {
  if (!rel || typeof rel !== "string") throw new HttpError(400, "Missing path");
  const abs = path.resolve(dir, rel);
  if (!abs.startsWith(dir + path.sep)) throw new HttpError(400, "Path outside the project");
  if (path.relative(dir, abs).split(path.sep).some((s) => s.startsWith("."))) throw new HttpError(400, "Hidden files are not editable");
  return abs;
}
async function listFiles(dir, base = "") {
  const out = [];
  for (const e of (await fsp.readdir(path.join(dir, base), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push({ path: rel, dir: true, children: await listFiles(dir, rel) });
    else out.push({ path: rel, dir: false, editable: EDITABLE.has(path.extname(e.name).toLowerCase()) });
  }
  return out;
}

/* ------------------------------------------------------------------ parsers */
function parseCSV(text) {
  const rows = []; let row = [], f = "", q = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f); rows.push(row); row = []; f = "";
    } else f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}
function parseBib(text) {
  const entries = [];
  const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,/g; let m;
  while ((m = re.exec(text))) {
    if (/^(comment|string|preamble)$/i.test(m[1])) continue;
    let i = re.lastIndex, depth = 1;
    const start = i;
    while (i < text.length && depth > 0) { if (text[i] === "{") depth++; else if (text[i] === "}") depth--; i++; }
    const body = text.slice(start, i - 1);
    const fields = {};
    const fr = /(\w+)\s*=\s*/g; let fm;
    while ((fm = fr.exec(body))) {
      let j = fr.lastIndex, val = "";
      if (body[j] === "{") {
        let d = 0, k = j;
        for (; k < body.length; k++) { if (body[k] === "{") d++; else if (body[k] === "}") { d--; if (d === 0) break; } }
        val = body.slice(j + 1, k); fr.lastIndex = k + 1;
      } else if (body[j] === '"') {
        const k = body.indexOf('"', j + 1); val = body.slice(j + 1, k); fr.lastIndex = k + 1;
      } else {
        const k = body.slice(j).search(/[,\n]/); val = body.slice(j, k < 0 ? undefined : j + k).trim(); fr.lastIndex = j + (k < 0 ? body.length : k);
      }
      fields[fm[1].toLowerCase()] = val.replace(/[{}]/g, "").replace(/\\(&|%|_|#|\$)/g, "$1").replace(/\s+/g, " ").trim();
    }
    entries.push({ type: m[1].toLowerCase(), key: m[2], fields });
    re.lastIndex = i;
  }
  return entries;
}

/* ------------------------------------------------------------------ evidence store */
const has = (f, ...k) => k.every((x) => (f[x] || "").trim() !== "");
function labelFor(f) {
  const unit = f.unit ? ` ${f.unit}` : "";
  if (has(f, "method_a", "method_b")) {
    const sig = /^y/i.test(f.significant || "") ? "significant difference" : /^n/i.test(f.significant || "") ? "no significant difference" : (f.significant || "");
    return `${[f.experiment, f.measure].filter(Boolean).join(" · ")}: ${f.method_a} vs ${f.method_b}: ${sig}${f.p ? ` (p ${f.p})` : ""}`;
  }
  if (has(f, "mean")) return `${[f.experiment, f.measure, f.method].filter(Boolean).join(" · ")}: M = ${f.mean}${unit}${f.se ? `, SE = ${f.se}` : ""}${f.sd ? `, SD = ${f.sd}` : ""}`;
  if (has(f, "statistic") || has(f, "test")) return `${[f.experiment, f.measure].filter(Boolean).join(" · ")}: ${[f.test, f.statistic].filter(Boolean).join(" ")}${f.p ? `, p ${f.p}` : ""}${f.result ? `: ${f.result}` : ""}`;
  if (has(f, "fact")) return `${f.topic ? f.topic + ": " : ""}${f.fact}`;
  if (has(f, "instrument") || has(f, "item")) return `${[f.instrument, f.item, f.method].filter(Boolean).join(" · ")}${f.value ? `: ${f.value}${unit}` : ""}`;
  return Object.entries(f).filter(([k, v]) => k !== "id" && k !== "source" && v).map(([, v]) => v).join(" · ");
}
async function loadEvidence(dir) {
  const groups = [];
  const dataDir = path.join(dir, "data");
  if (fs.existsSync(dataDir)) {
    for (const name of (await fsp.readdir(dataDir)).filter((n) => n.toLowerCase().endsWith(".csv")).sort()) {
      const rows = parseCSV(await fsp.readFile(path.join(dataDir, name), "utf8"));
      if (!rows.length) continue;
      const cols = rows[0].map((c) => c.trim());
      const stem = name.replace(/\.csv$/i, "");
      const items = rows.slice(1).map((r, i) => {
        const fields = Object.fromEntries(cols.map((c, j) => [c, (r[j] || "").trim()]));
        const id = `${stem}:${fields.id || "r" + (i + 1)}`;
        return { id, fields, label: labelFor(fields), source: fields.source || "" };
      });
      groups.push({ id: stem, title: stem.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase()), file: `data/${name}`, kind: "table", columns: cols, items });
    }
  }
  const bib = path.join(dir, "refs.bib");
  if (fs.existsSync(bib)) {
    const items = parseBib(await fsp.readFile(bib, "utf8")).map((e) => {
      const f = e.fields;
      const venue = f.journal || f.booktitle || f.publisher || f.howpublished || "";
      return {
        id: `ref:${e.key}`,
        fields: { key: e.key, author: f.author || "", year: f.year || "", title: f.title || "", venue, abstract: f.abstract || "" },
        label: `${(f.author || "").split(/\s+and\s+/)[0]}${/\sand\s/.test(f.author || "") ? " et al." : ""} (${f.year || "n.d."}): ${f.title || e.key}`,
        source: "refs.bib",
      };
    });
    groups.push({ id: "refs", title: "Related work", file: "refs.bib", kind: "refs", columns: ["key", "author", "year", "title", "venue", "abstract"], items });
  }
  return groups;
}
function evidenceForPrompt(groups) {
  const lines = [];
  for (const g of groups) {
    lines.push(`## ${g.title} (${g.file})`);
    for (const it of g.items) {
      if (g.kind === "refs") {
        const f = it.fields;
        lines.push(`[${it.id}] ${f.author} (${f.year}). "${f.title}". ${f.venue}.${f.abstract ? ` Abstract: ${f.abstract}` : " (abstract not available)"}`);
      } else lines.push(`[${it.id}] ${it.label}${it.source ? ` [source: ${it.source}]` : ""}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/* ------------------------------------------------------------------ LaTeX */
const compiling = new Map();
function compileProject(dir) {
  if (compiling.has(dir)) return compiling.get(dir);
  const job = new Promise((resolve) => {
    const out = [];
    const t0 = Date.now();
    const p = spawn("latexmk", ["-pdf", "-interaction=nonstopmode", "-file-line-error", "-halt-on-error", "-outdir=.build", "main.tex"], { cwd: dir });
    const kill = setTimeout(() => p.kill("SIGKILL"), 120000);
    p.stdout.on("data", (d) => out.push(d)); p.stderr.on("data", (d) => out.push(d));
    p.on("error", (e) => { clearTimeout(kill); resolve({ ok: false, errors: [{ message: `Could not run latexmk: ${e.message}` }], warnings: [], log: "" }); });
    p.on("close", async (code) => {
      clearTimeout(kill);
      let log = "";
      try { log = await fsp.readFile(path.join(dir, ".build", "main.log"), "latin1"); } catch { log = Buffer.concat(out).toString(); }
      const errors = [], warnings = [];
      for (const l of log.split("\n")) {
        const m = l.match(/^(?:\.\/)?([^:\s][^:]*\.(?:tex|sty|cls|bib)):(\d+): (.*)$/);
        if (m) errors.push({ file: m[1], line: +m[2], message: m[3] });
        else if (/^! /.test(l)) errors.push({ message: l.slice(2) });
        const w = l.match(/LaTeX Warning: (Citation|Reference) `([^']+)' .*undefined/);
        if (w) warnings.push(`${w[1]} "${w[2]}" undefined`);
      }
      const pdf = path.join(dir, ".build", "main.pdf");
      resolve({ ok: code === 0 && fs.existsSync(pdf), code, ms: Date.now() - t0, errors: errors.slice(0, 30), warnings: [...new Set(warnings)].slice(0, 30), log: log.slice(-6000) });
    });
  }).finally(() => compiling.delete(dir));
  compiling.set(dir, job);
  return job;
}
async function paperTitle(dir) {
  try { const m = (await fsp.readFile(path.join(dir, "main.tex"), "utf8")).match(/\\title\s*\{([^}]*)\}/); return m ? m[1].replace(/\\\\/g, " ").trim() : ""; } catch { return ""; }
}

/* ------------------------------------------------------------------ OpenAI */
async function openaiJSON(system, user, name, schema) {
  if (!KEY) throw new HttpError(400, "No OpenAI API key. Add OPENAI_API_KEY=... to .env and restart the server.");
  const body = {
    model: MODEL,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    response_format: { type: "json_schema", json_schema: { name, strict: true, schema } },
  };
  if (/^(gpt-5|o\d)/i.test(MODEL)) body.reasoning_effort = EFFORT;
  let r;
  try {
    r = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180000),
    });
  } catch (e) { throw new HttpError(502, `Could not reach OpenAI: ${e.message}`); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, `OpenAI error ${r.status}: ${j.error?.message || r.statusText}`);
  const msg = j.choices?.[0]?.message;
  if (!msg) throw new HttpError(502, "OpenAI returned no message");
  if (msg.refusal) throw new HttpError(502, `The model refused: ${msg.refusal}`);
  try { return { data: JSON.parse(msg.content), usage: j.usage || null }; } catch { throw new HttpError(502, "OpenAI returned invalid JSON"); }
}

const REWRITE_SCHEMA = { type: "object", additionalProperties: false, required: ["revised"], properties: { revised: { type: "string" } } };
const VERDICTS = ["supported", "contradicted", "not_in_evidence", "wording_only"];
const VERIFY_SCHEMA = {
  type: "object", additionalProperties: false, required: ["summary", "claims"],
  properties: {
    summary: { type: "string" },
    claims: {
      type: "array",
      items: {
        type: "object", additionalProperties: false,
        required: ["revised_quote", "original_quote", "change", "verdict", "evidence_ids", "explanation"],
        properties: {
          revised_quote: { type: "string" }, original_quote: { type: "string" }, change: { type: "string" },
          verdict: { type: "string", enum: VERDICTS }, evidence_ids: { type: "array", items: { type: "string" } }, explanation: { type: "string" },
        },
      },
    },
  },
};

const REWRITE_SYS = `You are the AI writing assistant built into a LaTeX editor for research papers.
The author selected a passage and gave you an instruction. Rewrite the passage following the instruction.
Keep it valid LaTeX: keep \\cite{...}, \\ref{...}, math and other commands working, and do not use Markdown.
Anything that is inside $...$ in the passage (e.g. $\\times$, $M=599.39~ms$) must stay inside $...$; write %, & and # as \\%, \\& and \\#;
use \`\`...'' for quotation marks.
Return only the rewritten passage in the JSON field "revised".`;

const VERIFY_SYS = `You are a meticulous fact-checker for scientific papers. An AI assistant rewrote a passage of the author's paper.
Compare ORIGINAL and REVISED and list every change that affects what the passage claims: numbers and statistics, statistical significance,
comparisons and rankings, causal explanations, generalisations or scope, removed or added hedging, descriptions of the method or participants,
and claims about cited or related work. Pure rewording that keeps the meaning is not a claim change; you may list at most two notable ones
with the verdict "wording_only".

Judge each changed claim ONLY against the EVIDENCE list: the paper's own experimental data, study facts and related work. Do not use outside knowledge.
- "supported": the evidence explicitly backs the revised claim.
- "contradicted": the evidence says otherwise (e.g. the revision claims a significant difference where the evidence reports none).
- "not_in_evidence": the evidence neither backs nor contradicts it (e.g. a new causal explanation, a stronger generalisation, an unreported number).
- "wording_only": the meaning did not change.
Be strict: a claim is supported only if the evidence states it. A difference in means is not a significant difference unless a test says so.

For each claim:
- "revised_quote": copy it exactly, character for character, from REVISED; keep it short (the clause that makes the claim).
- "original_quote": the corresponding text copied exactly from ORIGINAL, or "" if the claim is new.
- "change": a few words, e.g. "added a significance claim".
- "evidence_ids": IDs exactly as written in the EVIDENCE list (in square brackets, without the brackets) that decide the claim; [] if none.
- "explanation": one or two sentences that cite the deciding numbers or statements.
Order the claims by where they appear in REVISED. "summary": one sentence for the author.`;

const FIX_SYS = `You correct an AI rewrite of a research-paper passage so that it claims nothing beyond the evidence.
Keep the rewrite's improvements in wording and structure, but change every flagged claim so it matches the EVIDENCE (or the ORIGINAL's claim).
Change as little as possible. Keep valid LaTeX and do not use Markdown: math stays inside $...$, and %, & and # are written \\%, \\& and \\#.
Return only the corrected passage in the JSON field "revised".`;

/* ------------------------------------------------------------------ demo mode (EGA_MOCK=1) */
const norm = (s) => (s || "").replace(/\s+/g, " ").trim();
const MOCK_FIXTURES = [{
  original: "We found a significant effect of the interaction method on movement time (F(3,96)=69.42",
  // Written in the paper's own LaTeX style ($M=...~ms$, \textit{p}) so an accepted edit compiles and matches the text around it.
  revised: "Interaction method had a significant effect on movement time in the ribbon-shaped test (F(3,96)=69.42, \\textit{p} < .001). Dwell-time was the fastest technique ($M=599.39~ms$, $SE=18.76~ms$), with a movement time even lower than that of the mouse ($M=684.15~ms$, $SE=16.80~ms$), an advantage associated with its low activation time (500 ms). Bonferroni post-hoc comparisons showed that the mouse differed significantly from all three gaze-based methods (figure~\\ref{fig:ribbon_movement_time}). Among those, dwell-time was significantly faster than both EyeTAP ($M=1794.89~ms$, $SE=170.90~ms$) and voice recognition ($M=2014.20~ms$, $SE=89.28~ms$), and EyeTAP in turn was significantly faster than voice recognition.",
  fixed: "Interaction method had a significant effect on movement time in the ribbon-shaped test (F(3,96)=69.42, \\textit{p} < .001). Dwell-time was the fastest technique ($M=599.39~ms$, $SE=18.76~ms$), with a movement time even lower than that of the mouse ($M=684.15~ms$, $SE=16.80~ms$), an advantage associated with its low activation time (500 ms). Bonferroni post-hoc comparisons showed that the mouse differed significantly from all three gaze-based methods (figure~\\ref{fig:ribbon_movement_time}). Among those, dwell-time was significantly faster than both EyeTAP ($M=1794.89~ms$, $SE=170.90~ms$) and voice recognition ($M=2014.20~ms$, $SE=89.28~ms$), whereas EyeTAP and voice recognition did not differ significantly.",
}];
function findEv(groups, pred) {
  for (const g of groups) for (const it of g.items) { const t = `${it.label} ${it.source}`.toLowerCase(); if (pred(t, it)) return it.id; }
  return null;
}
function mockVerify(groups, original, revised) {
  const ribbon = (t) => /ribbon/.test(t) && /movement time/.test(t);
  const ids = (...xs) => xs.filter(Boolean);
  const mt = (m) => findEv(groups, (t, it) => ribbon(t) && it.fields.method && it.fields.method.toLowerCase().startsWith(m));
  const ph = (a, b) => findEv(groups, (t, it) => ribbon(t) && it.fields.method_a && [it.fields.method_a, it.fields.method_b].join("|").toLowerCase().includes(a) && [it.fields.method_a, it.fields.method_b].join("|").toLowerCase().includes(b));
  const claims = [];
  // oq: the original's wording, as one string or a list of variants (LaTeX math or plain text)
  const add = (q, oq, change, verdict, evs, expl) => { if (revised.includes(q)) claims.push({ revised_quote: q, original_quote: [].concat(oq).find((o) => original.includes(o)) || "", change, verdict, evidence_ids: evs, explanation: expl }); };
  add("Dwell-time was the fastest technique", ["dwell-time ($M=599.39~ms$, $SE=18.76~ms$) achieved significantly lower movement time", "dwell-time (M = 599.39 ms, SE = 18.76 ms) achieved significantly lower movement time"], "now ranks dwell-time first overall", "supported", ids(mt("dwell"), mt("mouse")), "Dwell-time has the lowest mean movement time in the ribbon test (599.39 ms vs 684.15 ms for the mouse).");
  add("an advantage associated with its low activation time (500 ms)", "is associated with the low activation time (500 ms)", "same explanation, reworded", "wording_only", ids(findEv(groups, (t) => /500 ms/.test(t))), "The original gives the same explanation; the 500 ms activation time is a study fact.");
  add("dwell-time was significantly faster than both EyeTAP", ["dwell-time ($M=599.39~ms$, $SE=18.76~ms$) achieved significantly lower movement time than EyeTAP", "dwell-time (M = 599.39 ms, SE = 18.76 ms) achieved significantly lower movement time than EyeTAP"], "same comparison, reworded", "supported", ids(ph("dwell", "eyetap"), ph("dwell", "voice")), "The post-hoc tests report dwell-time significantly faster than EyeTAP and voice recognition.");
  add("and EyeTAP in turn was significantly faster than voice recognition", "However, there is no statistical significance between EyeTAP and voice recognition.", "added a significance claim", "contradicted", ids(ph("eyetap", "voice"), mt("eyetap"), mt("voice")), "The post-hoc comparison reports no significant difference between EyeTAP (1794.89 ms) and voice recognition (2014.20 ms).");
  add("whereas EyeTAP and voice recognition did not differ significantly", "However, there is no statistical significance between EyeTAP and voice recognition.", "same finding, reworded", "supported", ids(ph("eyetap", "voice")), "Matches the reported non-significant post-hoc comparison.");
  return { summary: claims.some((c) => c.verdict === "contradicted") ? "One added claim contradicts the paper's statistics: EyeTAP was not significantly faster than voice recognition." : "All changed claims match the evidence.", claims };
}

/* ------------------------------------------------------------------ LaTeX safety
   The model sometimes drops math delimiters ($\times$ becomes \times) or leaves %, & or # bare, which stops latexmk
   (or, for %, silently comments out the rest of the paragraph). repairLatex() fixes that markup in the AI's output
   without changing any words; latexIssues() reports what would still break the build, for any text about to be
   accepted (AI output, kept changes, hand edits), so the editor can lock Accept until it is fixed. */
const MATH_ONLY = /\\(times|cdot|pm|mp|leq?|geq?|neq|approx|sim|propto|infty|to|rightarrow|leftarrow|Rightarrow|alpha|beta|gamma|delta|epsilon|varepsilon|eta|theta|kappa|lambda|mu|nu|rho|sigma|tau|phi|chi|psi|omega|Delta|Sigma|Omega|frac|dfrac|tfrac|sqrt|mathrm|mathbf|mathit|overline|bar|hat|vec)(?![A-Za-z])/g;
const MATH_ARGS = { frac: 2, dfrac: 2, tfrac: 2, sqrt: 1, mathrm: 1, mathbf: 1, mathit: 1, overline: 1, bar: 1, hat: 1, vec: 1 };
const HAS_ALIGN_ENV = /\\begin\{(tabular|tabularx|array|align|alignat|eqnarray|matrix|pmatrix|bmatrix|cases)\*?\}/;
// Split text into text-mode and math-mode pieces ($...$, $$...$$, \(...\), \[...\]); comments count as text.
function latexSegments(t) {
  const segs = []; let i = 0, start = 0, math = null;
  const push = (end, m) => { if (end > start) segs.push({ math: m, s: t.slice(start, end) }); start = end; };
  while (i < t.length) {
    const c = t[i];
    if (c === "\\") {
      const n = t[i + 1];
      if (!math && (n === "(" || n === "[")) { push(i, false); math = n === "(" ? "\\)" : "\\]"; i += 2; continue; }
      if (math && t.startsWith(math, i)) { i += 2; push(i, true); math = null; continue; }
      i += 2; continue;
    }
    if (c === "%" && !math) { const e = t.indexOf("\n", i); i = e < 0 ? t.length : e; continue; }
    if (c === "$") {
      if (!math) { push(i, false); math = t[i + 1] === "$" ? "$$" : "$"; i += math.length; continue; }
      if (t.startsWith(math, i)) { i += math.length; push(i, true); math = null; continue; }
    }
    i++;
  }
  push(t.length, !!math);
  return { segs, unclosed: !!math };
}
function skipArg(s, j) {
  if (s[j] === "{") { let d = 0; for (; j < s.length; j++) { if (s[j] === "{") d++; else if (s[j] === "}" && --d === 0) return j + 1; } return s.length; }
  if (s[j] === "\\") { let k = j + 1; while (/[A-Za-z]/.test(s[k] || "")) k++; return k === j + 1 ? j + 2 : k; }
  return Math.min(j + 1, s.length);
}
function repairLatex(t) {
  if (!t) return t;
  t = t.replace(/(^|[^\\])(\d\s?)%/g, "$1$2\\%");                       // "50%" would start a comment
  const align = HAS_ALIGN_ENV.test(t);
  return latexSegments(t).segs.map(({ math, s }) => {
    if (math) return s;
    let out = "", i = 0, m;
    MATH_ONLY.lastIndex = 0;
    while ((m = MATH_ONLY.exec(s))) {                                  // \times outside math -> $\times$
      let j = m.index + m[0].length;
      for (let k = 0; k < (MATH_ARGS[m[1]] || 0); k++) j = skipArg(s, j);
      while (s[j] === "^" || s[j] === "_") j = skipArg(s, j + 1);
      out += s.slice(i, m.index) + "$" + s.slice(m.index, j) + "$"; i = j; MATH_ONLY.lastIndex = j;
    }
    out += s.slice(i);
    return align ? out : out.replace(/(^|[^\\])([&#])/g, "$1\\$2");    // bare & or # outside a table
  }).join("");
}
function latexIssues(original, revised) {
  const scan = (t) => {
    const { segs, unclosed } = latexSegments(t), text = segs.filter((x) => !x.math).map((x) => x.s).join(" ");
    let depth = 0; for (const { s } of segs) for (let i = 0; i < s.length; i++) { if (s[i] === "\\") i++; else if (s[i] === "{") depth++; else if (s[i] === "}") depth--; }
    return {
      unclosed, braces: depth,
      cmds: [...text.matchAll(MATH_ONLY)].map((m) => m[0]),
      pct: (t.match(/(^|[^\\])\d\s?%/g) || []).length,
      special: HAS_ALIGN_ENV.test(t) ? 0 : (text.match(/(^|[^\\])[&#]/g) || []).length,
    };
  };
  const a = scan(original || ""), b = scan(revised || ""), out = [];
  if (b.unclosed && !a.unclosed) out.push("a math expression ($…$) is opened but never closed");
  if (b.braces !== 0 && a.braces === 0) out.push(`the braces { } do not match (${b.braces > 0 ? "a { is not closed" : "an extra }"})`);
  const newCmds = [...new Set(b.cmds.filter((c) => b.cmds.filter((x) => x === c).length > a.cmds.filter((x) => x === c).length))];
  if (newCmds.length) out.push(`${newCmds.join(", ")} is used outside math mode; write it as $${newCmds[0]}$`);
  if (b.pct > a.pct) out.push("a bare % starts a LaTeX comment and hides the rest of the line; write \\%");
  if (b.special > a.special) out.push("a bare & or # breaks LaTeX outside a table; write \\& or \\#");
  return out;
}

/* ------------------------------------------------------------------ AI endpoints */
async function aiRewrite(dir, { text, instruction, section }) {
  if (!norm(text)) throw new HttpError(400, "Select some text first");
  if (!norm(instruction)) throw new HttpError(400, "Write an instruction");
  if (MOCK) {
    const fx = MOCK_FIXTURES.find((f) => norm(text).includes(f.original));
    return { revised: fx ? fx.revised : text.replace(/\bWe found\b/, "Our results reveal"), mock: true };
  }
  const user = `Paper: ${await paperTitle(dir)}\nSection: ${section || "(unknown)"}\nInstruction: ${instruction}\n\nPassage:\n${text}`;
  const { data, usage } = await openaiJSON(REWRITE_SYS, user, "rewrite", REWRITE_SCHEMA);
  return { revised: repairLatex(data.revised), usage };
}
function locate(hay, needle) {
  if (!needle) return null;
  let i = hay.indexOf(needle);
  if (i >= 0) return [i, i + needle.length];
  // tolerate whitespace differences
  const re = new RegExp(needle.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"));
  const m = re.exec(hay);
  return m ? [m.index, m.index + m[0].length] : null;
}
async function aiVerify(dir, { original, revised }) {
  const groups = await loadEvidence(dir);
  const byId = new Map(groups.flatMap((g) => g.items.map((it) => [it.id, { ...it, group: g.title, file: g.file }])));
  let result, usage = null;
  if (MOCK) result = mockVerify(groups, original, revised);
  else {
    const user = `EVIDENCE\n${evidenceForPrompt(groups)}\nORIGINAL\n${original}\n\nREVISED\n${revised}`;
    ({ data: result, usage } = await openaiJSON(VERIFY_SYS, user, "verification", VERIFY_SCHEMA));
  }
  const claims = result.claims.map((c, k) => {
    const known = [], unknown = [];
    for (const id of c.evidence_ids) (byId.has(id) ? known : unknown).push(id);
    return {
      k, ...c,
      range: locate(revised, c.revised_quote),
      evidence: known.map((id) => { const e = byId.get(id); return { id, label: e.label, source: e.source, group: e.group, file: e.file }; }),
      unknown_ids: unknown,
    };
  });
  return { summary: result.summary, claims, latex: latexIssues(original, revised), usage, mock: MOCK || undefined };
}
async function aiFix(dir, { original, revised, claims }) {
  if (MOCK) {
    const fx = MOCK_FIXTURES.find((f) => norm(revised) === norm(f.revised));
    return { revised: fx ? fx.fixed : revised, mock: true };
  }
  const groups = await loadEvidence(dir);
  const flagged = (claims || []).map((c, i) => `${i + 1}. "${c.revised_quote}": ${c.verdict}${c.user_verdict ? ` (author: ${c.user_verdict})` : ""}. ${c.explanation}`).join("\n");
  const user = `EVIDENCE\n${evidenceForPrompt(groups)}\nORIGINAL\n${original}\n\nREVISED (to correct)\n${revised}\n\nFLAGGED CLAIMS\n${flagged}`;
  const { data, usage } = await openaiJSON(FIX_SYS, user, "fix", REWRITE_SCHEMA);
  return { revised: repairLatex(data.revised), usage };
}

/* ------------------------------------------------------------------ HTTP */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".pdf": "application/pdf", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const send = (res, status, body, type = "application/json") => {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
};
async function readBody(req, limit = 2e6) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw new HttpError(413, "Request too large"); chunks.push(c); }
  return Buffer.concat(chunks).toString("utf8");
}
const json = async (req) => { try { return JSON.parse(await readBody(req) || "{}"); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, "Bad JSON"); } };

async function route(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  if (p === "/api/status") {
    const projects = (await fsp.readdir(PROJECTS, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name);
    return send(res, 200, { ai: MOCK ? "mock" : KEY ? "openai" : "none", model: MOCK ? "demo mode" : MODEL, projects });
  }
  const m = p.match(/^\/api\/p\/([^/]+)\/(.+)$/);
  if (m) {
    const dir = projDir(m[1]), what = m[2];
    if (what === "tree" && req.method === "GET") return send(res, 200, { title: await paperTitle(dir), files: await listFiles(dir) });
    if (what === "file" && req.method === "GET") {
      const f = safePath(dir, url.searchParams.get("path"));
      return send(res, 200, { path: url.searchParams.get("path"), text: await fsp.readFile(f, "utf8") });
    }
    if (what === "file" && req.method === "PUT") {
      const rel = url.searchParams.get("path"), f = safePath(dir, rel);
      if (!EDITABLE.has(path.extname(f).toLowerCase())) throw new HttpError(400, "This file type is not editable");
      await fsp.mkdir(path.dirname(f), { recursive: true });
      await fsp.writeFile(f, await readBody(req), "utf8");
      return send(res, 200, { ok: true });
    }
    if (what === "compile" && req.method === "POST") return send(res, 200, await compileProject(dir));
    if (what === "pdf" && req.method === "GET") {
      const f = path.join(dir, ".build", "main.pdf");
      if (!fs.existsSync(f)) throw new HttpError(404, "Not compiled yet");
      return send(res, 200, await fsp.readFile(f), "application/pdf");
    }
    if (what === "evidence" && req.method === "GET") return send(res, 200, { groups: await loadEvidence(dir) });
    if (what === "ai/rewrite" && req.method === "POST") return send(res, 200, await aiRewrite(dir, await json(req)));
    if (what === "ai/verify" && req.method === "POST") return send(res, 200, await aiVerify(dir, await json(req)));
    if (what === "ai/fix" && req.method === "POST") return send(res, 200, await aiFix(dir, await json(req)));
    const hist = path.join(dir, ".ega", "history.jsonl");
    if (what === "history" && req.method === "GET") {
      const t = fs.existsSync(hist) ? await fsp.readFile(hist, "utf8") : "";
      return send(res, 200, { items: t.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse() });
    }
    if (what === "history" && req.method === "POST") {
      const rec = await json(req);
      await fsp.mkdir(path.dirname(hist), { recursive: true });
      await fsp.appendFile(hist, JSON.stringify({ ...rec, savedAt: new Date().toISOString(), model: MOCK ? "demo mode" : MODEL }) + "\n");
      return send(res, 200, { ok: true });
    }
    throw new HttpError(404, "Unknown endpoint");
  }
  // static files
  let rel = decodeURIComponent(p === "/" ? "/index.html" : p);
  const f = path.resolve(PUBLIC, "." + rel);
  if (!f.startsWith(PUBLIC + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) throw new HttpError(404, "Not found");
  res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-cache" });
  fs.createReadStream(f).pipe(res);
}

http.createServer((req, res) => {
  route(req, res).catch((e) => {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: e.message || String(e) });
    else res.end();
  });
}).listen(PORT, HOST, () => {
  const ai = MOCK ? "demo mode (canned AI answers)" : KEY ? `OpenAI ${MODEL}` : "OFF: add OPENAI_API_KEY to .env";
  console.log(`Evidence-Gated Editor on http://${HOST}:${PORT}  |  AI: ${ai}`);
});
