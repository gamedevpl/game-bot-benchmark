// Lightweight syntax-highlighted Python code viewer for the submitted bot source files.
import { BOT_META, REPO_URL } from "./catalog.js?v=8";

const KW = new Set([
  "def", "return", "if", "elif", "else", "for", "in", "while", "and", "or", "not",
  "is", "None", "True", "False", "import", "from", "class", "global", "try", "except",
  "continue", "break", "pass", "as",
]);

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function highlightPy(line) {
  // Split comment outside quotes
  let code = line, comment = "";
  let inQ = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === inQ && line[i - 1] !== "\\") inQ = null;
    } else if (ch === '"' || ch === "'") {
      inQ = ch;
    } else if (ch === "#") {
      code = line.slice(0, i);
      comment = line.slice(i);
      break;
    }
  }

  let out = esc(code).replace(
    /("(?:\\.|[^"])*"|'(?:\\.|[^'])*')|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_][A-Za-z0-9_]*)\b/g,
    (m, str, num, id) => {
      if (str) return `<span class="tok-str">${str}</span>`;
      if (num) return `<span class="tok-num">${num}</span>`;
      if (id && KW.has(id)) return `<span class="tok-kw">${id}</span>`;
      if (id && id.startsWith("_")) return `<span class="tok-fn">${id}</span>`;
      return m;
    }
  );
  if (comment) out += `<span class="tok-com">${esc(comment)}</span>`;
  return out;
}

export function createCodeViewer({ titleEl, jumpsEl, preEl, copyBtn, ghLink, botsData, getLang }) {
  let activeId = "gemini";
  let hlLine = null;

  function render(botId, jumpLine = null) {
    activeId = botId;
    hlLine = jumpLine;
    const meta = BOT_META[botId];
    const src = botsData[botId];
    if (!meta || !src) return;

    titleEl.textContent = `${meta.file} · ${src.lines} lines`;
    ghLink.href = `${REPO_URL}/blob/main/benchmarks/swos/bots/${meta.file}`;

    jumpsEl.innerHTML = meta.jumps
      .map((j) => `<button type="button" class="btn-sm btn-pix" data-jump="${j.line}">${j.label}</button>`)
      .join("");

    const lines = src.code.split("\n");
    preEl.innerHTML = lines
      .map((ln, idx) => {
        const n = idx + 1;
        const cls = hlLine && n >= hlLine && n < hlLine + 10 ? "code-line is-hl" : "code-line";
        return `<div class="${cls}" data-ln="${n}"><span class="code-ln">${n}</span><span class="code-txt">${highlightPy(ln)}</span></div>`;
      })
      .join("");

    if (jumpLine) {
      const target = preEl.querySelector(`[data-ln="${jumpLine}"]`);
      if (target) target.scrollIntoView({ block: "center", behavior: "smooth" });
    } else {
      preEl.scrollTop = 0;
    }
  }

  jumpsEl.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-jump]");
    if (!btn) return;
    render(activeId, Number(btn.dataset.jump));
  });

  copyBtn.addEventListener("click", async () => {
    const src = botsData[activeId];
    if (!src) return;
    try {
      await navigator.clipboard.writeText(src.code);
      const pl = getLang() === "pl";
      const orig = copyBtn.textContent;
      copyBtn.textContent = pl ? "Skopiowano!" : "Copied!";
      setTimeout(() => { copyBtn.textContent = orig; }, 1400);
    } catch {}
  });

  return { render };
}
