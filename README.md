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


## 6. Settings (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `OPENAI_API_KEY` | (none) | Required for real AI edits |
| `OPENAI_MODEL` | `gpt-5-mini` | Any chat model with JSON-schema output |
| `OPENAI_REASONING_EFFORT` | `low` | For gpt-5 / o-series models: `minimal`, `low`, `medium` or `high` |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | For an OpenAI-compatible endpoint |
| `PORT` | `8600` | Server port |
| `EGA_MOCK` | off | `1` = demo mode (the same as `npm run demo`) |


## Credits

Paper for referece *EyeTAP: A Novel Technique using Voice Inputs to Address the Midas Touch Problem for Gaze-based Interactions* (arXiv:2002.08455v2, 2020). 

