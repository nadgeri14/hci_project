# Evidence-Gated Editor

CSE 518 (Human-Computer Interaction) project code.

This is a LaTeX editor for research papers, in the style of Overleaf. You can ask an AI to rewrite a passage. Every claim the rewrite changes is then checked against the paper's own evidence: its data in `data/*.csv` and its related work in `refs.bib`. **Accept stays locked** until you have pointed to the evidence for each flagged claim and said whether it supports the claim.

## 1. Requirements

- **Node.js 22 or newer** (`node -v`). No npm packages are needed, so there is no `npm install` step.
- **A LaTeX installation with `latexmk`**, used to compile the PDF:
  - macOS: [MacTeX](https://tug.org/mactex/)
  - Linux: TeX Live (`sudo apt install texlive-full latexmk`)
  - Windows: [MiKTeX](https://miktex.org/) or TeX Live

  Check it with `latexmk -v`.
- **An OpenAI API key** for real AI edits. You can skip this and use demo mode (see step 3).

## 2. Set up the API key

```bash
cd hci_project
cp .env.example .env
```

Open `.env` and replace `sk-...` with your key:

```
OPENAI_API_KEY=sk-your-key-here
OPENAI_MODEL=gpt-5-mini
OPENAI_REASONING_EFFORT=low
```

Only the server reads the key. It is never sent to the browser. `.env` is listed in `.gitignore`, so it is not committed.

## 3. Run it

```bash
npm start
```

Then open **http://127.0.0.1:8600/?p=eyetap**.

The terminal shows `Evidence-Gated Editor on http://127.0.0.1:8600  |  AI: OpenAI gpt-5-mini`. The PDF compiles by itself when the page opens, which takes a few seconds.

**No API key? Use demo mode:**

```bash
npm run demo
```

In demo mode the AI answers are pre-written. They match one paragraph: the ribbon-test movement-time paragraph in step 4. The top bar shows "AI: demo mode".

**Port 8600 already in use?** Run `PORT=8700 npm start` and open http://127.0.0.1:8700/?p=eyetap instead.

## 4. Try it

1. In the file list, open `paper_content.tex`.
2. Scroll to **User Study 2: Ribbon-shaped Test → Movement time**, around line 206. Click inside the paragraph that starts "We found a significant effect of the interaction method on movement time".
3. Press **✦ AI edit** (or ⌘K / Ctrl+K), choose "Make this paragraph more compelling", then click **Rewrite and check**.
4. The **AI review** tab shows:
   - the changes, with removed text in red and added text in green;
   - each changed claim, as checked against the evidence: supported, contradicted, not in the evidence, or wording only.

   A typical rewrite says that EyeTAP was significantly faster than voice recognition. The paper found no significant difference, so the claim is flagged as **contradicted**.
5. For each flagged claim, click the evidence that decides it, then choose **Supports it**, **Contradicts it** or **Doesn't cover it**. You can also click **Other evidence…** to pick any row in the **Evidence** tab.
6. Then finish the edit in one of these ways:
   - **Accept edit:** unlocks only when every flagged claim is checked and judged supported.
   - **✦ Fix with evidence:** the AI corrects the flagged claims, and the result is checked again.
   - **Edit text:** edit the rewrite by hand. It is checked again.
   - **× on a single change:** drop that change and keep your original words there. Then click **Check kept changes**.
   - **Reject:** keep your original text.
7. After you accept, the PDF recompiles. The **History** tab logs every accepted or rejected edit, with the AI's checks and yours.

Other controls:

| Action | Keys or button |
|---|---|
| Recompile the PDF | ⌘S / Ctrl+S, or the **Recompile** button |
| Show compile errors | **Logs** on the PDF tab |
| Search all the evidence | the **Evidence** tab |

## 5. Files

```
hci_project/
├── server.js            Node HTTP server. It handles:
│                          - the file API and LaTeX compilation (latexmk)
│                          - the evidence store (CSV + BibTeX parsing)
│                          - the OpenAI calls (rewrite, verify, fix)
│                          - demo mode and LaTeX safety checks on AI output
├── package.json         npm start / npm run demo
├── .env.example         settings template (copy to .env)
├── public/              the editor in the browser
│   ├── index.html
│   ├── app.js           editor, AI review, evidence gate, per-change keep/drop, history
│   ├── style.css
│   └── vendor/          CodeMirror 5 and PDF.js (bundled, so it works offline)
└── projects/eyetap/     the demo paper
    ├── main.tex, paper_content.tex, acmart.cls, figures/
    ├── refs.bib         references, with abstracts (related-work evidence)
    └── data/*.csv       every result reported in the paper (see data/README.md)
```

When the server runs, it creates two folders in the project that are not committed:
- `projects/eyetap/.build/`: the compiled PDF and LaTeX logs;
- `projects/eyetap/.ega/history.jsonl`: the edit history.

To reset the paper after testing, restore `projects/eyetap/paper_content.tex` from git.

## 6. Settings (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `OPENAI_API_KEY` | (none) | Required for real AI edits |
| `OPENAI_MODEL` | `gpt-5-mini` | Any chat model with JSON-schema output |
| `OPENAI_REASONING_EFFORT` | `low` | For gpt-5 / o-series models: `minimal`, `low`, `medium` or `high` |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | For an OpenAI-compatible endpoint |
| `PORT` | `8600` | Server port |
| `EGA_MOCK` | off | `1` = demo mode (the same as `npm run demo`) |

## 7. Troubleshooting

- **"AI off: no API key"** in the top bar: `.env` is missing, or the key is empty. Fix it and restart the server.
- **"Could not run latexmk"**: LaTeX is not installed, or `latexmk` is not on your `PATH`.
- **"Compile failed"**: open **Logs** on the PDF tab, and click an error to jump to the line.
- **OpenAI error 401 or 429**: the key is wrong, or the account has no credit or hit its rate limit.

## Credits

The demo paper is the authors' LaTeX source of Parisay, Poullis & Kersten, *EyeTAP: A Novel Technique using Voice Inputs to Address the Midas Touch Problem for Gaze-based Interactions* (arXiv:2002.08455v2, 2020). It is used under its **CC BY 4.0** license. The evidence files in `projects/eyetap/data/` contain only the summary statistics printed in that paper.

CodeMirror (MIT) and PDF.js (Apache 2.0) are bundled in `public/vendor/`.
