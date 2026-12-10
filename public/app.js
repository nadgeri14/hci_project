/* Evidence-Gated Editor: front end.
 * Overleaf-style layout: file tree | LaTeX editor | PDF / AI review / Evidence / History.
 * An AI edit is never applied directly: it is rewritten, every changed claim is checked against the
 * project's evidence (data/*.csv, refs.bib), and Accept stays locked until the author has pointed to the
 * evidence for every flagged claim and judged it.
 */
"use strict";
const $ = (q, el = document) => el.querySelector(q);
const $$ = (q, el = document) => [...el.querySelectorAll(q)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
async function api(url, opts = {}) {
  const r = await fetch(url, opts);
  const isJSON = (r.headers.get("content-type") || "").includes("json");
  const body = isJSON ? await r.json() : await r.text();
  if (!r.ok) throw new Error((isJSON && body.error) || r.statusText);
  return body;
}
const post = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const VERDICT = {
  supported: { label: "Supported", short: "supported" },
  contradicted: { label: "Contradicted", short: "contradicted" },
  not_in_evidence: { label: "Not in the evidence", short: "not in the evidence" },
  wording_only: { label: "Wording only", short: "wording only" },
};
const FLAGGED = new Set(["contradicted", "not_in_evidence"]);
const USER_VERDICTS = [["supports", "Supports it"], ["contradicts", "Contradicts it"], ["notcovered", "Doesn't cover it"]];

const S = {
  proj: null, status: null, docs: {}, cur: null, saveTimers: {}, dirty: new Set(),
  evidence: [], evIndex: new Map(), review: null, pick: null, zoom: 1, compiling: false,
};
let cm, floatBtn;

/* ======================================================= boot */
init().catch((e) => { console.error(e); toast("Could not start: " + e.message, 6000); });

async function init() {
  S.status = await api("/api/status");
  S.proj = new URLSearchParams(location.search).get("p") || S.status.projects[0];
  renderAIStatus();
  pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdfjs/pdf.worker.min.js";

  cm = CodeMirror($("#cm"), {
    lineNumbers: true, lineWrapping: true, mode: "stex", styleSelectedText: true, indentUnit: 2,
    extraKeys: {
      "Cmd-K": openAI, "Ctrl-K": openAI,
      "Cmd-S": () => compile(), "Ctrl-S": () => compile(),
      "Cmd-Enter": () => compile(), "Ctrl-Enter": () => compile(),
    },
  });
  floatBtn = document.createElement("button");
  floatBtn.className = "ai-float"; floatBtn.textContent = "✦ AI edit";
  floatBtn.addEventListener("mousedown", (e) => { e.preventDefault(); openAI(); });
  cm.on("cursorActivity", updateFloat);

  const tree = await api(`/api/p/${S.proj}/tree`);
  $("#projTitle").textContent = tree.title || S.proj;
  document.title = `${tree.title ? tree.title.split(":")[0] : S.proj} · Evidence-Gated Editor`;
  renderTree(tree.files);
  const first = findFile(tree.files, (f) => f.path === "main.tex") || findFile(tree.files, (f) => /\.tex$/.test(f.path));
  if (first) await openFile(first.path);

  wireUI();
  renderReview();
  loadEvidence();
  loadHistory();
  compile();
}

function renderAIStatus() {
  const el = $("#aiStatus"), s = S.status;
  el.className = "pill " + (s.ai === "openai" ? "ok" : s.ai === "mock" ? "warn" : "off");
  el.textContent = s.ai === "openai" ? `AI: ${s.model}` : s.ai === "mock" ? "AI: demo mode" : "AI off: no API key";
  el.title = s.ai === "none" ? "Add OPENAI_API_KEY=... to .env and restart the server." : s.ai === "mock" ? "EGA_MOCK=1: canned AI answers for offline demos" : "OpenAI model used for rewriting and verification";
}

function wireUI() {
  $("#compileBtn").onclick = () => compile();
  $("#aiBtn").onclick = openAI;
  $$(".tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
  $("#zoomIn").onclick = () => { S.zoom = Math.min(2.5, S.zoom + 0.15); renderPdf(); };
  $("#zoomOut").onclick = () => { S.zoom = Math.max(0.5, S.zoom - 0.15); renderPdf(); };
  $("#logsBtn").onclick = () => ($("#logs").hidden = !$("#logs").hidden);
  $("#evSearch").oninput = () => renderEvidence();
  // AI modal
  $("#aiCancel").onclick = closeAI;
  $("#aiGo").onclick = runAI;
  $("#aiInstr").addEventListener("keydown", (e) => { if (e.key === "Enter") runAI(); if (e.key === "Escape") closeAI(); });
  $$("#aiChips button").forEach((b) => (b.onclick = () => { $("#aiInstr").value = b.textContent; $("#aiInstr").focus(); }));
  $("#aiModal").addEventListener("mousedown", (e) => { if (e.target.id === "aiModal") closeAI(); });
  document.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); compile(); }
    if (mod && e.key.toLowerCase() === "k" && !$("#aiModal").hidden) e.preventDefault();
    if (e.key === "Escape" && S.pick) cancelPick();
  });
  // resizable split
  const g = $("#gutter");
  g.addEventListener("mousedown", (e) => {
    e.preventDefault(); g.classList.add("drag");
    const move = (ev) => {
      const pct = Math.min(70, Math.max(25, ((window.innerWidth - ev.clientX) / window.innerWidth) * 100));
      $("#layout").style.setProperty("--right", pct + "%");
    };
    const up = () => { g.classList.remove("drag"); document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); cm.refresh(); renderPdf(); };
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  });
  let rt; window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(renderPdf, 250); });
}

function showTab(name) {
  $$(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  $$(".right .tab").forEach((t) => t.classList.toggle("on", t.id === "tab-" + name));
  if (name === "history") loadHistory();
  if (name === "pdf" && pdfStale) renderPdf();
}

function toast(msg, ms = 2600) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("on");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("on"), ms);
}

/* ======================================================= files */
function findFile(list, pred) {
  for (const f of list) { if (!f.dir && pred(f)) return f; if (f.dir) { const r = findFile(f.children, pred); if (r) return r; } }
  return null;
}
function renderTree(files) {
  // a folder with nothing editable in it (e.g. figures/*.pdf) starts collapsed, like Overleaf
  const anyEditable = (list) => list.some((f) => (f.dir ? anyEditable(f.children) : f.editable));
  const build = (list, shut = false) => `<ul${shut ? " hidden" : ""}>${list.map((f) => {
    const name = f.path.split("/").pop();
    if (f.dir) { const s = !anyEditable(f.children); return `<li><div class="item folder" data-dir="${esc(f.path)}"><span class="ic">${s ? "▸" : "▾"}</span>${esc(name)}</div>${build(f.children, s)}</li>`; }
    const ext = (name.split(".").pop() || "").toLowerCase();
    return `<li><div class="item${f.editable ? "" : " ro"}" data-path="${esc(f.path)}" title="${esc(f.path)}"><span class="ext ${ext}">${esc(ext)}</span>${esc(name)}</div></li>`;
  }).join("")}</ul>`;
  $("#tree").innerHTML = build(files);
  $$("#tree .item[data-path]").forEach((el) => (el.onclick = () => { if (!el.classList.contains("ro")) openFile(el.dataset.path); }));
  $$("#tree .item.folder").forEach((el) => (el.onclick = () => {
    const ul = el.nextElementSibling; ul.hidden = !ul.hidden; el.querySelector(".ic").textContent = ul.hidden ? "▸" : "▾";
  }));
}
function modeFor(p) { return /\.(tex|bib|sty|cls)$/i.test(p) ? "stex" : "text/plain"; }
async function getDoc(path) {
  if (!S.docs[path]) {
    const { text } = await api(`/api/p/${S.proj}/file?path=${encodeURIComponent(path)}`);
    const doc = CodeMirror.Doc(text, modeFor(path));
    doc.on("change", () => markDirty(path));
    S.docs[path] = doc;
  }
  return S.docs[path];
}
async function openFile(path, line) {
  const doc = await getDoc(path);
  if (cm.getDoc() !== doc) cm.swapDoc(doc);
  S.cur = path;
  $("#curFile").textContent = path;
  $$("#tree .item[data-path]").forEach((el) => el.classList.toggle("on", el.dataset.path === path));
  if (line != null) { cm.setCursor({ line: Math.max(0, line - 1), ch: 0 }); cm.scrollIntoView(null, 120); }
  cm.focus();
  updateFloat();
}
function markDirty(path) {
  S.dirty.add(path);
  $("#saveState").textContent = "Saving…";
  clearTimeout(S.saveTimers[path]);
  S.saveTimers[path] = setTimeout(() => save(path), 700);
}
async function save(path) {
  clearTimeout(S.saveTimers[path]);
  if (!S.dirty.has(path)) return;
  S.dirty.delete(path);
  try {
    await api(`/api/p/${S.proj}/file?path=${encodeURIComponent(path)}`, { method: "PUT", body: S.docs[path].getValue() });
    if (!S.dirty.size) $("#saveState").textContent = "Saved";
    if (/^data\/.*\.csv$|(^|\/)refs\.bib$/i.test(path)) loadEvidence();
  } catch (e) { S.dirty.add(path); $("#saveState").textContent = "Not saved!"; toast("Save failed: " + e.message, 5000); }
}
const saveAll = () => Promise.all([...S.dirty].map(save));

/* ======================================================= compile + PDF */
async function compile() {
  if (S.compiling) return;
  S.compiling = true;
  const btn = $("#compileBtn"); btn.querySelector(".spin").hidden = false; btn.querySelector(".lbl").textContent = "Compiling…"; btn.disabled = true;
  try {
    await saveAll();
    const r = await api(`/api/p/${S.proj}/compile`, { method: "POST" });
    renderLogs(r);
    if (r.ok) { await loadPdf(); }
    else { $("#logs").hidden = false; showTab("pdf"); toast("Compile failed: see the logs", 4000); }
  } catch (e) { toast("Compile error: " + e.message, 5000); }
  finally { S.compiling = false; btn.querySelector(".spin").hidden = true; btn.querySelector(".lbl").textContent = "Recompile"; btn.disabled = false; }
}
function renderLogs(r) {
  const n = r.errors.length;
  $("#logBadge").hidden = !n && !r.warnings.length;
  $("#logBadge").textContent = n || r.warnings.length;
  $("#logBadge").classList.toggle("red", n > 0);
  $("#logs").innerHTML = `
    <div><b>${r.ok ? "Compiled" : "Compile failed"}</b> <span class="muted">${r.ms ? `in ${(r.ms / 1000).toFixed(1)} s` : ""}</span></div>
    ${r.errors.map((e) => `<div class="err" data-file="${esc(e.file || "")}" data-line="${e.line || ""}">${e.file ? `<b>${esc(e.file)}:${e.line}</b> ` : ""}${esc(e.message)}</div>`).join("")}
    ${r.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join("")}
    <details><summary class="muted small">Raw log (end)</summary><pre>${esc(r.log)}</pre></details>`;
  $$("#logs .err[data-file]").forEach((el) => (el.onclick = () => { if (el.dataset.file) openFile(el.dataset.file.replace(/^\.\//, ""), +el.dataset.line); }));
}
let pdfDoc = null, renderToken = 0, pdfStale = false;
async function loadPdf() {
  pdfDoc = await pdfjsLib.getDocument({ url: `/api/p/${S.proj}/pdf?v=${Date.now()}` }).promise;
  $("#pageInfo").textContent = `${plural(pdfDoc.numPages, "page")} · compiled ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  await renderPdf();
}
async function renderPdf() {
  if (!pdfDoc) return;
  const view = $("#pdfview");
  if (!view.clientWidth) { pdfStale = true; return; } // PDF tab hidden: render when it is shown
  pdfStale = false;
  const token = ++renderToken;
  const keep = view.scrollHeight ? view.scrollTop / view.scrollHeight : 0;
  const width = Math.max(200, view.clientWidth - 34);
  const dpr = window.devicePixelRatio || 1;
  const frag = document.createDocumentFragment();
  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const page = await pdfDoc.getPage(i);
    if (token !== renderToken) return;
    const base = page.getViewport({ scale: 1 });
    const scale = (width / base.width) * S.zoom;
    const vp = page.getViewport({ scale: scale * dpr });
    const c = document.createElement("canvas");
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    c.style.width = Math.floor(vp.width / dpr) + "px"; c.style.height = Math.floor(vp.height / dpr) + "px";
    await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    const w = document.createElement("div"); w.className = "page"; w.appendChild(c); frag.appendChild(w);
  }
  if (token !== renderToken) return;
  view.replaceChildren(frag);
  view.scrollTop = keep * view.scrollHeight;
}

/* ======================================================= evidence */
async function loadEvidence() {
  try {
    S.evidence = (await api(`/api/p/${S.proj}/evidence`)).groups;
    S.evIndex = new Map(S.evidence.flatMap((g) => g.items.map((it) => [it.id, { ...it, group: g.title, file: g.file }])));
    renderEvidence();
  } catch (e) { $("#evList").innerHTML = `<div class="errbox">Could not load the evidence: ${esc(e.message)}</div>`; }
}
function renderEvidence() {
  const q = $("#evSearch").value.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const match = (it) => !words.length || words.every((w) => `${it.id} ${it.label} ${Object.values(it.fields).join(" ")}`.toLowerCase().includes(w));
  const html = S.evidence.map((g) => {
    const items = g.items.filter(match);
    if (!items.length) return "";
    if (g.kind === "refs") {
      return `<section class="ev-group"><h4>${esc(g.title)} <span class="file">${esc(g.file)} · ${items.length}</span></h4>
        ${items.map((it) => `<div class="ref" data-ev="${esc(it.id)}"><span class="k">${esc(it.fields.key)}</span> ${esc(it.fields.author)} (${esc(it.fields.year)}). <b>${esc(it.fields.title)}</b>${it.fields.venue ? `. <i>${esc(it.fields.venue)}</i>` : ""}
          ${it.fields.abstract ? `<details><summary>Abstract</summary><p>${esc(it.fields.abstract)}</p></details>` : `<div class="muted small">No abstract in refs.bib</div>`}</div>`).join("")}</section>`;
    }
    const cols = g.columns.filter((c) => c !== "id");
    return `<section class="ev-group"><h4>${esc(g.title)} <span class="file">${esc(g.file)} · ${items.length} rows</span></h4>
      <table class="ev-table"><thead><tr><th>id</th>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
      <tbody>${items.map((it) => `<tr data-ev="${esc(it.id)}"><td class="id">${esc(it.fields.id || it.id)}</td>${cols.map((c) => `<td>${esc(it.fields[c])}</td>`).join("")}</tr>`).join("")}</tbody></table></section>`;
  }).join("");
  $("#evList").innerHTML = html || `<p class="muted">No evidence matches “${esc(q)}”.</p>`;
  $$("#evList [data-ev]").forEach((el) => (el.onclick = (e) => {
    if (!S.pick) return;
    if (e.target.closest("summary")) return;
    choosePick(el.dataset.ev);
  }));
}
function showEvidence(id) {
  showTab("evidence");
  if ($("#evSearch").value) { $("#evSearch").value = ""; renderEvidence(); }
  const el = $(`#evList [data-ev="${CSS.escape(id)}"]`);
  if (!el) return toast("That evidence item is no longer in the project files");
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}
function startPick(k) {
  S.pick = { k };
  $("#tab-evidence").classList.add("picking");
  const b = $("#pickBanner");
  b.hidden = false;
  b.innerHTML = `<span>Point to the evidence for claim ${k + 1}: click a row or reference.</span><span class="spacer"></span><button class="mini" id="pickCancel">Cancel</button>`;
  $("#pickCancel").onclick = cancelPick;
  showTab("evidence");
  $("#evSearch").focus();
}
function cancelPick() {
  S.pick = null; $("#pickBanner").hidden = true; $("#tab-evidence").classList.remove("picking");
  if (S.review) showTab("review");
}
function choosePick(id) {
  const { k } = S.pick;
  cancelPick();
  setUser(k, { pick: id });
  showTab("review");
  focusClaim(k);
}

/* ======================================================= AI edit: selection + modal */
function updateFloat() {
  const sel = cm.getSelection();
  const ok = S.cur && /\.tex$/i.test(S.cur) && sel.trim().length > 20 && !(S.review && isActive(S.review));
  if (!ok) { floatBtn.remove(); return; }
  cm.addWidget(cm.getCursor("to"), floatBtn, false);
}
function isActive(R) { return R && R.state !== "done"; }
function sectionAt(doc, line) {
  for (let l = line; l >= 0; l--) {
    const m = doc.getLine(l).match(/\\(?:sub)*section\*?\{([^}]*)\}/);
    if (m) return m[1];
  }
  return "";
}
function openAI() {
  if (S.review && isActive(S.review)) { showTab("review"); return toast("Finish the current AI review first (accept or reject)."); }
  if (!S.cur || !/\.tex$/i.test(S.cur)) return toast("Open a .tex file and select a passage.");
  let from = cm.getCursor("from"), to = cm.getCursor("to");
  let text = cm.getRange(from, to);
  if (!text.trim()) { // no selection: take the paragraph around the cursor
    // A paragraph ends at a blank line or at a structural line (heading, \label, \begin/\end, comment),
    // so a heading written directly above its paragraph is not swept into the edit.
    const inPara = (l) => { const s = cm.getLine(l).trim(); return s && !/^(%|\\(part|chapter|(sub)*section|(sub)?paragraph|label|begin|end|includegraphics|centering|maketitle|input|include|bibliography\w*)\b)/.test(s); };
    let a = from.line, b = from.line;
    if (!inPara(a)) return toast("Select a passage, or put the cursor inside a paragraph.");
    while (a > 0 && inPara(a - 1)) a--;
    while (b < cm.lineCount() - 1 && inPara(b + 1)) b++;
    from = { line: a, ch: 0 }; to = { line: b, ch: cm.getLine(b).length };
    cm.setSelection(from, to); text = cm.getRange(from, to);
  }
  if (text.trim().length < 15) return toast("Select a longer passage.");
  S.aiSel = { path: S.cur, from, to, text };
  $("#selPreview").textContent = text.length > 700 ? text.slice(0, 700) + " …" : text;
  $("#aiModal").hidden = false;
  setTimeout(() => $("#aiInstr").focus(), 30);
}
function closeAI() { $("#aiModal").hidden = true; cm.focus(); }
function runAI() {
  const instruction = $("#aiInstr").value.trim();
  if (!instruction) { $("#aiInstr").focus(); return toast("Type an instruction or pick one."); }
  $("#aiModal").hidden = true;
  startReview({ ...S.aiSel, instruction });
}

/* ======================================================= AI review */
async function startReview({ path, from, to, text, instruction }) {
  const doc = S.docs[path];
  const marker = doc.markText(from, to, { className: "cm-pending", clearWhenEmpty: false });
  floatBtn.remove();
  S.review = {
    path, marker, original: text, instruction, section: sectionAt(doc, from.line), lineFrom: from.line + 1, lineTo: to.line + 1,
    revised: null, verify: null, user: {}, off: new Set(), state: "rewriting", fixes: 0, manualEdits: 0, dropped: 0, version: 0, error: null, t0: Date.now(),
  };
  showTab("review"); renderReview();
  try {
    const r = await api(`/api/p/${S.proj}/ai/rewrite`, post({ text, instruction, section: S.review.section }));
    S.review.revised = r.revised;
    await runVerify();
  } catch (e) { fail(e); }
}
async function runVerify() {
  const R = S.review;
  R.state = "verifying"; R.user = {}; R.off = new Set(); R.verify = null; renderReview();
  try {
    R.verify = await api(`/api/p/${S.proj}/ai/verify`, post({ original: R.original, revised: R.revised }));
    R.version++; R.state = "review"; renderReview();
  } catch (e) { fail(e); }
}
function fail(e) { const R = S.review; if (!R) return; R.state = "error"; R.error = e.message; renderReview(); }
function setUser(k, patch) {
  const R = S.review; if (!R) return;
  R.user[k] = { ...(R.user[k] || {}), ...patch };
  renderReview();
}

function gate(R) {
  // Dropping changes makes a new text that has not been checked yet: check it before Accept can unlock.
  if (R.off.size) {
    if (R.off.size >= diffModel(R).choosable.length) return { ok: false, partial: true, none: true, cls: "block", msg: "You dropped every change. Reject keeps your original text as it is." };
    return { ok: false, partial: true, cls: "block", msg: `You dropped ${plural(R.off.size, "change")}. Check the changes you kept against the evidence, then accept.` };
  }
  const lx = R.verify.latex || [];
  if (lx.length) return { ok: false, cls: "block", msg: `This version would break the LaTeX build: ${lx.join("; ")}. Use Edit text to fix it.` };
  const claims = R.verify.claims;
  const flagged = claims.filter((c) => FLAGGED.has(c.verdict));
  const pending = flagged.filter((c) => { const u = R.user[c.k] || {}; return !u.verdict || (u.verdict !== "notcovered" && !u.pick); });
  const problems = flagged.filter((c) => (R.user[c.k] || {}).verdict && R.user[c.k].verdict !== "supports");
  if (pending.length) return { ok: false, cls: "block", msg: `Accept is locked: point to the evidence for ${plural(pending.length, "flagged claim")} (${pending.map((c) => c.k + 1).join(", ")}) and say what it does.` };
  if (problems.length) return { ok: false, cls: "block", msg: `You found ${plural(problems.length, "claim")} the evidence does not support (${problems.map((c) => c.k + 1).join(", ")}). Fix the text (with AI or by hand) or reject the edit.` };
  return { ok: true, cls: "ok", msg: flagged.length ? `Every flagged claim was checked against the evidence. You can accept.` : `No changed claim goes beyond the evidence. You can accept.` };
}

function wordDiff(a, b) {
  const ta = a.match(/\s+|[^\s]+/g) || [], tb = b.match(/\s+|[^\s]+/g) || [];
  const n = ta.length, m = tb.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = ta[i] === tb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = []; let i = 0, j = 0, pos = 0;
  while (i < n || j < m) {
    if (i < n && j < m && ta[i] === tb[j]) { ops.push({ t: "eq", s: tb[j], r: pos }); pos += tb[j].length; i++; j++; }
    else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) { ops.push({ t: "ins", s: tb[j], r: pos }); pos += tb[j].length; j++; }
    else { ops.push({ t: "del", s: ta[i] }); i++; }
  }
  return ops;
}
// Readability pass (like diff-match-patch's semantic cleanup): a short run of unchanged words between two
// changes is folded into them, so a restructured sentence reads as one removed chunk + one added chunk.
function cleanupDiff(ops) {
  let blocks = [];
  for (const op of ops) {
    const last = blocks[blocks.length - 1];
    if (op.t === "eq") { if (last && last.type === "eq") last.toks.push(op); else blocks.push({ type: "eq", toks: [op] }); }
    else if (last && last.type === "chg") last[op.t].push(op);
    else blocks.push({ type: "chg", del: op.t === "del" ? [op] : [], ins: op.t === "ins" ? [op] : [] });
  }
  const words = (toks) => toks.filter((t) => t.s.trim()).length;
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 1; i < blocks.length - 1; i++) {
      const a = blocks[i - 1], b = blocks[i], c = blocks[i + 1];
      if (b.type !== "eq" || a.type !== "chg" || c.type !== "chg") continue;
      const w = words(b.toks), around = words([...a.del, ...a.ins, ...c.del, ...c.ins]);
      if (w <= 2 || (w <= 5 && around >= 4 * w)) {
        blocks.splice(i - 1, 3, {
          type: "chg",
          del: [...a.del, ...b.toks.map((t) => ({ t: "del", s: t.s })), ...c.del],
          ins: [...a.ins, ...b.toks.map((t) => ({ t: "ins", s: t.s, r: t.r })), ...c.ins],
        });
        changed = true; break;
      }
    }
  }
  return blocks.flatMap((b) => (b.type === "eq" ? b.toks : [...b.del, ...(b.del.length && b.ins.length ? [{ t: "gap", s: " " }] : []), ...b.ins]));
}
// Individual changes ("hunks") the author can keep or drop. A rewrite that restructures a paragraph would otherwise
// diff as one big change, so sentences are matched first: each rewritten sentence is paired with the original
// sentence it came from (by shared words and numbers), and each pair is word-diffed on its own. Every run of
// removed/added words is then one change; whitespace-only changes (line breaks) are always kept and get no control.
function sentences(text) {
  const out = [], re = /[.!?]["'’”)\]]*\s+(?=[A-Z\\(])/g; let last = 0, m;
  while ((m = re.exec(text))) { out.push({ s: text.slice(last, m.index + m[0].length), at: last }); last = m.index + m[0].length; }
  if (last < text.length) out.push({ s: text.slice(last), at: last });
  return out.map((x) => ({ ...x, w: new Set(x.s.toLowerCase().match(/[a-z]+|\d+(?:\.\d+)?/g) || []) }));
}
function alignSentences(A, B) {
  const dice = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return (2 * n) / (a.size + b.size); };
  const T = 0.35, n = A.length, m = B.length;
  const sim = A.map((a) => B.map((b) => dice(a.w, b.w)));
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1], sim[i][j] >= T ? sim[i][j] + dp[i + 1][j + 1] : -1);
  const steps = []; let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && sim[i][j] >= T && dp[i][j] === sim[i][j] + dp[i + 1][j + 1]) steps.push({ o: i++, r: j++ });
    else if (i < n && (j >= m || dp[i][j] === dp[i + 1][j])) steps.push({ o: i++, r: null });
    else steps.push({ o: null, r: j++ });
  }
  return steps;
}
function diffModel(R) {
  if (R._dm && R._dm.rev === R.revised && R._dm.orig === R.original) return R._dm;
  const A = sentences(R.original), B = sentences(R.revised), ops = [];
  const toks = (s, t, r0) => { let r = r0; return (s.match(/\s+|[^\s]+/g) || []).map((x) => { const op = { t, s: x }; if (t !== "del") { op.r = r; r += x.length; } return op; }); };
  // sentences with no counterpart (removed, added or moved): one change each
  let run = { o: [], r: [] };
  const flush = () => {
    for (const i of run.o) ops.push({ t: "brk" }, ...toks(A[i].s, "del", 0));
    for (const j of run.r) ops.push({ t: "brk" }, ...toks(B[j].s, "ins", B[j].at));
    run = { o: [], r: [] };
  };
  for (const st of alignSentences(A, B)) {
    if (st.o === null || st.r === null) { if (st.o !== null) run.o.push(st.o); else run.r.push(st.r); continue; }
    flush();
    const a = A[st.o], b = B[st.r];
    ops.push({ t: "brk" });
    if (a.s === b.s) ops.push(...toks(b.s, "eq", b.at));
    else for (const op of cleanupDiff(wordDiff(a.s, b.s))) ops.push(op.r === undefined ? op : { ...op, r: op.r + b.at });
  }
  flush();
  const hunks = []; let cur = null, o = 0;   // o: position in the original (unchanged + removed words spell it out)
  for (const op of ops) {
    if (op.t === "eq") o += op.s.length;
    if (op.t === "eq" || op.t === "brk") { cur = null; continue; }
    if (!cur) { cur = { i: hunks.length, r0: null, r1: null, o0: null, o1: null, ws: true }; hunks.push(cur); }
    op.h = cur.i;
    if (op.t !== "gap" && op.s.trim()) cur.ws = false;
    if (op.t === "ins") { if (cur.r0 === null) cur.r0 = op.r; cur.r1 = op.r + op.s.length; }
    if (op.t === "del") { if (cur.o0 === null) cur.o0 = o; o += op.s.length; cur.o1 = o; }
  }
  return (R._dm = { rev: R.revised, orig: R.original, ops, hunks, choosable: hunks.filter((h) => !h.ws) });
}
// The text the author is keeping: unchanged words, plus the AI's words for kept changes and the original words for dropped ones.
function composite(R) {
  return diffModel(R).ops.map((op) => (op.t === "eq" ? op.s : op.t === "gap" || op.t === "brk" ? "" : (op.t === "ins") !== R.off.has(op.h) ? op.s : "")).join("");
}
function findQuote(text, q) {
  if (!q || !q.trim()) return null;
  const i = text.indexOf(q); if (i >= 0) return [i, i + q.length];
  const m = new RegExp(q.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")).exec(text);
  return m ? [m.index, m.index + m[0].length] : null;
}
// The changes behind a claim: those that add its new wording, plus those that remove its original wording,
// so dropping the claim's change brings the original wording back.
function claimHunks(R, c) {
  const [a, b] = c.range || [-1, -1], oq = findQuote(R.original, c.original_quote);
  return diffModel(R).choosable.filter((h) => (c.range && h.r0 !== null && h.r0 < b && h.r1 > a) || (oq && h.o0 !== null && h.o0 < oq[1] && h.o1 > oq[0]));
}
const isDropped = (R, c) => { const hs = claimHunks(R, c); return hs.length > 0 && hs.every((h) => R.off.has(h.i)); };

function diffHTML(R) {
  const claims = R.verify ? R.verify.claims.filter((c) => c.range) : [];
  const { ops, hunks, choosable } = diffModel(R), pick = choosable.length > 1;
  let html = "", open = -1;
  const close = () => {
    if (open < 0) return;
    const off = R.off.has(open);
    if (pick && !hunks[open].ws) html += `<button class="hk${off ? " off" : ""}" data-h="${open}" title="${off ? "Restore this change" : "Drop this change and keep your original words"}">${off ? "↺" : "×"}</button>`;
    html += `</span>`; open = -1;
  };
  for (const op of ops) {
    if (op.t === "brk") { close(); continue; }
    if (op.t === "eq") close();
    else if (op.h !== open) { close(); open = op.h; html += `<span class="hunk${R.off.has(op.h) ? " off" : ""}">`; }
    if (op.t === "gap") { html += " "; continue; }
    let piece = esc(op.s);
    if (op.t !== "del") {
      const a = op.r, b = op.r + op.s.length;
      const c = claims.find((x) => x.range[0] < b && x.range[1] > a);
      if (c) piece = `<span class="cl v-${c.verdict}" data-k="${c.k}">${piece}</span>`;
      const ends = claims.filter((x) => x.range[1] > a && x.range[1] <= b);
      for (const x of ends) piece += `<sup class="cn v-${x.verdict}" data-k="${x.k}">${x.k + 1}</sup>`;
    }
    html += op.t === "del" ? `<del>${piece}</del>` : op.t === "ins" ? `<ins>${piece}</ins>` : piece;
  }
  close();
  return html.replace(/<\/del><del>/g, "").replace(/<\/ins><ins>/g, "");
}

function renderReview() {
  const el = $("#tab-review"), R = S.review;
  const badge = $("#reviewBadge");
  if (!R || R.state === "done") {
    badge.hidden = true;
    el.innerHTML = `${R && R.state === "done" ? `<div class="card"><div class="outcome">${esc(R.outcomeText)}</div><div class="muted small">${esc(R.path)} · “${esc(R.instruction)}”</div></div>` : ""}
      <div class="card howto"><h3>How AI edits work here</h3>
      <ol><li>Select a passage in a <b>.tex</b> file (or put the cursor in a paragraph) and press <b>✦ AI edit</b> (⌘K / Ctrl+K).</li>
      <li>The AI rewrites it. Then every claim that changed is checked against this project's <b>experimental data</b> (data/*.csv) and <b>related work</b> (refs.bib).</li>
      <li>For each flagged claim, <b>point to the evidence</b> that decides it and say whether it supports it. Accept unlocks only then.</li></ol></div>`;
    return;
  }
  const head = `<div class="card rv-head"><div class="instr">“${esc(R.instruction)}”</div>
    <div class="meta">${esc(R.path)} · line${R.lineFrom === R.lineTo ? ` ${R.lineFrom}` : `s ${R.lineFrom}–${R.lineTo}`}${R.section ? ` · ${esc(R.section)}` : ""}${R.version > 1 ? ` · version ${R.version}` : ""}</div></div>`;

  if (["rewriting", "verifying", "fixing"].includes(R.state)) {
    badge.hidden = true;
    const st = (key, label) => {
      const order = ["rewriting", "verifying"]; const now = R.state === "fixing" ? "rewriting" : R.state;
      const cls = order.indexOf(key) < order.indexOf(now) ? "done" : key === now ? "now" : "";
      return `<li class="${cls}">${cls === "now" ? `<span class="spin dark"></span>` : cls === "done" ? "✓" : "○"} ${label}</li>`;
    };
    el.innerHTML = head + `<div class="card"><h3>Working</h3><ul class="steps">
      ${st("rewriting", R.state === "fixing" ? "AI is correcting the flagged claims…" : "AI is rewriting the passage…")}
      ${st("verifying", "Checking every changed claim against the data and related work…")}</ul></div>`;
    return;
  }
  if (R.state === "error") {
    el.innerHTML = head + `<div class="card"><div class="errbox"><b>Something went wrong.</b><br>${esc(R.error)}</div>
      <div class="actions inline">
      <button class="btn ghost" id="rvDiscard">Discard</button>${R.revised ? `<button class="btn ai" id="rvRetry">Check again</button>` : `<button class="btn ai" id="rvRetry">Try again</button>`}</div></div>`;
    $("#rvDiscard").onclick = () => finish("rejected", "AI edit discarded.");
    $("#rvRetry").onclick = () => {
      if (R.revised) return runVerify();
      const r = R.marker.find(); R.marker.clear();
      if (!r) { S.review = null; renderReview(); return toast("The original passage was deleted."); }
      startReview({ path: R.path, from: r.from, to: r.to, text: R.original, instruction: R.instruction });
    };
    return;
  }
  if (R.state === "editing") {
    el.innerHTML = head + `<div class="card rv-edit"><h3>Edit the revised text</h3><textarea id="rvText">${esc(R.off.size ? composite(R) : R.revised)}</textarea>
      <div class="actions inline">
      <button class="btn ghost" id="rvEditCancel">Cancel</button><button class="btn ai" id="rvEditGo">Check again</button></div></div>`;
    $("#rvEditCancel").onclick = () => { R.state = "review"; renderReview(); };
    $("#rvEditGo").onclick = () => { R.dropped += R.off.size; R.revised = $("#rvText").value; R.manualEdits++; runVerify(); };
    return;
  }

  // ----- review state
  const v = R.verify, claims = v.claims;
  const counts = Object.keys(VERDICT).map((k) => [k, claims.filter((c) => c.verdict === k).length]).filter(([, n]) => n);
  const flaggedN = claims.filter((c) => FLAGGED.has(c.verdict)).length;
  const g = gate(R);
  const pendingN = claims.filter((c) => FLAGGED.has(c.verdict) && !(R.user[c.k] || {}).verdict && !isDropped(R, c)).length;
  badge.hidden = !pendingN; badge.textContent = pendingN;
  const { choosable } = diffModel(R), pick = choosable.length > 1;

  const claimHTML = (c) => {
    const u = R.user[c.k] || {};
    const flagged = FLAGGED.has(c.verdict);
    const own = pick ? claimHunks(R, c) : [];
    if (own.length && isDropped(R, c)) return `<li class="claim dropped" data-k="${c.k}">
      <div class="top"><span class="num">${c.k + 1}</span><span class="chg">${esc(c.change)}</span><span class="done-mark muted">dropped</span></div>
      <div class="q">“${esc(c.revised_quote)}”</div>
      <div class="was">${c.original_quote ? `Your original wording stays: “${esc(c.original_quote)}”` : "This new claim will not be added."}</div>
      <div class="drop-row"><button class="mini" data-drop="${c.k}">↺ Restore this change</button></div></li>`;
    const chips = [...c.evidence];
    if (u.pick && !chips.some((e) => e.id === u.pick)) { const e = S.evIndex.get(u.pick); if (e) chips.push({ id: e.id, label: e.label, source: e.source, group: e.group }); }
    const resolved = flagged && u.verdict && (u.verdict === "notcovered" || u.pick);
    return `<li class="claim v-${c.verdict}" data-k="${c.k}">
      <div class="top"><span class="num">${c.k + 1}</span><span class="vpill v-${c.verdict}">AI check: ${VERDICT[c.verdict].label}</span><span class="chg">${esc(c.change)}</span>
        ${flagged ? (resolved ? `<span class="done-mark">✓ checked by you</span>` : `<span class="todo-mark">needs your check</span>`) : ""}</div>
      <div class="q">Now: <b>“${esc(c.revised_quote)}”</b></div>
      ${c.original_quote ? `<div class="was">Was: “${esc(c.original_quote)}”</div>` : `<div class="was">New claim (not in the original)</div>`}
      <div class="expl">${esc(c.explanation)}</div>
      ${flagged ? `<div class="check"><div class="lab">1. Point to the evidence that decides it</div>` : ""}
      <div class="evs">${chips.map((e) => `<button class="ev-chip${u.pick === e.id ? " on" : ""}" data-ev="${esc(e.id)}" data-k="${c.k}" title="${flagged ? "Select this evidence" : "Show in the Evidence tab"}"><span class="id">${esc(e.id)}</span><span>${esc(e.label)}</span></button>`).join("")}
        ${flagged ? `<button class="ev-chip more" data-more="${c.k}">Other evidence…</button>` : chips.length ? "" : `<span class="muted small">No evidence item cited.</span>`}</div>
      ${flagged ? `<div class="lab" style="margin-top:9px">2. This evidence…</div>
        <div class="seg">${USER_VERDICTS.map(([k, l]) => `<button data-uv="${k}" data-k="${c.k}" class="${u.verdict === k ? "on" : ""}">${l}</button>`).join("")}</div></div>` : ""}
      ${c.unknown_ids && c.unknown_ids.length ? `<div class="muted small">Ignored unknown evidence IDs: ${esc(c.unknown_ids.join(", "))}</div>` : ""}
      ${own.length ? `<div class="drop-row"><button class="mini" data-drop="${c.k}" title="Keep your original words here and keep the rest of the rewrite">× Drop this change</button></div>` : ""}
    </li>`;
  };

  el.innerHTML = head + `
    <div class="card"><h3>Changes <span class="muted small" style="text-transform:none;letter-spacing:0">red = removed · green = added · underline = claim checked${pick ? " · × = drop one change" : ""}</span></h3>
      ${pick ? `<div class="hk-bar small">Keeping <b>${choosable.length - R.off.size} of ${choosable.length}</b> changes${R.off.size ? ` · <button class="linkish" id="rvKeepAll">Keep all</button>` : " · click × after a change to keep your original words there"}</div>` : ""}
      <div class="diff">${diffHTML(R)}</div>
      ${(v.latex || []).length ? `<div class="errbox" style="margin-top:10px"><b>This version would not compile.</b> ${esc(v.latex.join("; "))}. Use <b>Edit text</b> to fix it.</div>` : ""}</div>
    <div class="card"><h3>Checked against your evidence</h3>
      <div class="summary">${counts.map(([k, n]) => `<span class="vpill v-${k}">${n} ${VERDICT[k].short}</span>`).join("") || `<span class="vpill v-wording_only">no claim changed</span>`}</div>
      <div class="small" style="margin-bottom:10px">${esc(v.summary)}</div>
      <ol class="claims">${claims.map(claimHTML).join("")}</ol></div>
    <div class="actions">
      <button class="btn danger" id="rvReject">Reject</button>
      <button class="btn ghost" id="rvEdit">Edit text</button>
      ${g.partial ? `<button class="btn ai" id="rvCheckKept" ${g.none ? "disabled" : ""}>Check kept changes</button>`
        : flaggedN ? `<button class="btn ai" id="rvFix">✦ Fix with evidence</button>` : ""}
      <span class="spacer"></span>
      <button class="btn primary" id="rvAccept" ${g.ok ? "" : "disabled"}>Accept edit</button>
      <p class="hint ${g.cls}">${esc(g.msg)}</p>
    </div>`;

  $$(".ev-chip[data-ev]", el).forEach((b) => (b.onclick = () => {
    const k = +b.dataset.k, c = claims[k];
    if (FLAGGED.has(c.verdict)) setUser(k, { pick: (R.user[k] || {}).pick === b.dataset.ev ? null : b.dataset.ev });
    else showEvidence(b.dataset.ev);
  }));
  $$(".ev-chip[data-more]", el).forEach((b) => (b.onclick = () => startPick(+b.dataset.more)));
  $$(".seg button", el).forEach((b) => (b.onclick = () => setUser(+b.dataset.k, { verdict: b.dataset.uv })));
  $$(".diff [data-k]", el).forEach((s) => (s.onclick = () => focusClaim(+s.dataset.k)));
  $$(".claim", el).forEach((li) => {
    li.onmouseenter = () => $$(`.diff .cl[data-k="${li.dataset.k}"]`, el).forEach((s) => s.classList.add("focus"));
    li.onmouseleave = () => $$(".diff .cl.focus", el).forEach((s) => s.classList.remove("focus"));
  });
  $("#rvReject").onclick = () => finish("rejected", "Edit rejected. Your original text is unchanged.");
  $("#rvEdit").onclick = () => { R.state = "editing"; renderReview(); };
  if ($("#rvFix")) $("#rvFix").onclick = fixWithEvidence;
  $("#rvAccept").onclick = acceptEdit;
  // keep / drop individual changes
  const toggle = (ids) => { const allOff = ids.every((i) => R.off.has(i)); ids.forEach((i) => (allOff ? R.off.delete(i) : R.off.add(i))); renderReview(); };
  $$(".diff .hk", el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); toggle([+b.dataset.h]); }));
  $$("[data-drop]", el).forEach((b) => (b.onclick = () => toggle(claimHunks(R, claims[+b.dataset.drop]).map((h) => h.i))));
  if ($("#rvKeepAll")) $("#rvKeepAll").onclick = () => { R.off.clear(); renderReview(); };
  if ($("#rvCheckKept")) $("#rvCheckKept").onclick = () => { R.dropped += R.off.size; R.revised = composite(R); runVerify(); };
}
function focusClaim(k) {
  const li = $(`#tab-review .claim[data-k="${k}"]`); if (!li) return;
  li.scrollIntoView({ block: "center", behavior: "smooth" });
  li.classList.add("focus"); setTimeout(() => li.classList.remove("focus"), 1600);
}
async function fixWithEvidence() {
  const R = S.review;
  const flagged = R.verify.claims.filter((c) => FLAGGED.has(c.verdict) || ["contradicts", "notcovered"].includes((R.user[c.k] || {}).verdict))
    .map((c) => ({ ...c, user_verdict: (R.user[c.k] || {}).verdict || null }));
  R.state = "fixing"; renderReview();
  try {
    const r = await api(`/api/p/${S.proj}/ai/fix`, post({ original: R.original, revised: R.revised, claims: flagged }));
    R.revised = r.revised; R.fixes++;
    await runVerify();
  } catch (e) { fail(e); }
}
async function acceptEdit() {
  const R = S.review; if (!R || !gate(R).ok) return;
  const doc = S.docs[R.path];
  const rng = R.marker.find();
  if (!rng) return toast("The original passage was deleted. Reject this edit and ask again.", 4500);
  if (doc.getRange(rng.from, rng.to) !== R.original) return toast("The passage changed while the AI was working. Reject this edit and ask again.", 5000);
  doc.replaceRange(R.revised, rng.from, rng.to, "+ai");
  R.marker.clear();
  const end = doc.posFromIndex(doc.indexFromPos(rng.from) + R.revised.length);
  const mk = doc.markText(rng.from, end, { className: "cm-accepted" });
  setTimeout(() => mk.clear(), 5000);
  if (S.cur !== R.path) await openFile(R.path);
  cm.scrollIntoView({ from: rng.from, to: end }, 80);
  await finish("accepted", "Edit accepted after checking it against the evidence. Recompiling…");
  await save(R.path);
  compile();
}
async function finish(outcome, text) {
  const R = S.review; if (!R) return;
  if (outcome !== "accepted") R.marker.clear();
  R.state = "done"; R.outcomeText = text;
  renderReview(); updateFloat();
  toast(text);
  const rec = {
    outcome, file: R.path, section: R.section, lines: [R.lineFrom, R.lineTo], instruction: R.instruction,
    original: R.original, revised: R.revised, fixes: R.fixes, manualEdits: R.manualEdits, droppedChanges: R.dropped, durationMs: Date.now() - R.t0,
    summary: R.verify ? R.verify.summary : null,
    claims: R.verify ? R.verify.claims.map((c) => ({
      quote: c.revised_quote, change: c.change, ai_verdict: c.verdict, ai_evidence: c.evidence.map((e) => e.id),
      user_evidence: (R.user[c.k] || {}).pick || null, user_verdict: (R.user[c.k] || {}).verdict || null,
    })) : [],
  };
  try { await api(`/api/p/${S.proj}/history`, post(rec)); loadHistory(); } catch (e) { console.warn("history not saved", e); }
}

/* ======================================================= history */
async function loadHistory() {
  try {
    const { items } = await api(`/api/p/${S.proj}/history`);
    $("#tab-history").innerHTML = items.length ? items.map((h) => {
      const flagged = h.claims.filter((c) => FLAGGED.has(c.ai_verdict));
      return `<div class="card h-item"><div><span class="o-${h.outcome}">${h.outcome === "accepted" ? "Accepted" : "Rejected"}</span> · “${esc(h.instruction)}”</div>
        <div class="meta">${new Date(h.savedAt).toLocaleString()} · ${esc(h.file)}${h.section ? ` · ${esc(h.section)}` : ""} · ${esc(h.model || "")}</div>
        <div class="small" style="margin-top:4px">${plural(h.claims.length, "claim")} checked, ${flagged.length} flagged${h.fixes ? ` · ${plural(h.fixes, "AI fix")}` : ""}${h.manualEdits ? ` · ${plural(h.manualEdits, "manual edit")}` : ""}${h.droppedChanges ? ` · ${plural(h.droppedChanges, "change")} dropped` : ""}${flagged.length ? ` · your checks: ${flagged.map((c) => c.user_verdict || "—").join(", ")}` : ""}</div>
        ${h.summary ? `<div class="small muted" style="margin-top:4px">${esc(h.summary)}</div>` : ""}</div>`;
    }).join("") : `<div class="card muted">No AI edits yet. Every accepted or rejected AI edit is logged here (and in .ega/history.jsonl) with the evidence checks.</div>`;
  } catch (e) { $("#tab-history").innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}
