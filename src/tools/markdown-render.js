// Pocket — Markdown → sanitized HTML, shared by the preview and every export: GFM, footnotes,
// KaTeX math, code highlighting. Heading ids and the outline come out of the same parse, so the
// two can't disagree.
import { Marked } from "marked";
import { markedHighlight } from "marked-highlight";
import markedKatex from "marked-katex-extension";
import markedFootnote from "marked-footnote";
import hljs from "highlight.js/lib/common";
import DOMPurify from "dompurify";
import { createSlugger, escapeLabel, locateHeadings } from "./markdown-outline.js";
import { listItemLines } from "./markdown-sync.js";
import { walkTokens } from "./marked-walk.js";

// One configured Marked instance (highlight + math + footnotes + GFM).
const marked = new Marked(
  markedHighlight({
    langPrefix: "hljs language-",
    highlight(code, lang) {
      const language = lang && hljs.getLanguage(lang) ? lang : "plaintext";
      try { return hljs.highlight(code, { language }).value; } catch (e) { return code; }
    },
  })
);
marked.use(markedKatex({ throwOnError: false, nonStandard: true }));
marked.use(markedFootnote());
marked.walkTokens = walkTokens; // the library's is quadratic (see marked-walk.js)

let lexed = { text: "", toc: null, positions: false }; // the document being parsed, for the hook below

// Tokens that put nothing on the page where they are written.
const unplaced = (t) => t.line === undefined || /^(space|def|footnote|footnotes)$/.test(t.type)
  || (t.type === "html" && /^\s*<!--[\s\S]*-->\s*$/.test(t.raw));

// An empty span ahead of each block, carrying its source line (and those of its list items).
// Spliced in place: the footnote extension holds on to this array.
function markPositions(tokens) {
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i];
    if (unplaced(token)) continue;
    const items = listItemLines(token.raw).map((n) => token.line + n);
    const text = `<span data-md-mark="${token.line}" data-md-items="${items.join(",")}"></span>`;
    tokens.splice(i, 0, { type: "html", block: true, raw: "", text });
  }
}

// Moves each marker's lines onto the elements it precedes, then removes it.
function applyPositions(root, source) {
  const put = (el, line) => { if (source[line] !== undefined) el.setAttribute("data-md-pos", source[line]); };
  root.querySelectorAll("span[data-md-mark]").forEach((marker) => {
    const el = marker.nextElementSibling;
    const line = Number(marker.getAttribute("data-md-mark"));
    const lines = (marker.getAttribute("data-md-items") || "").split(",");
    marker.remove();
    if (!el || el.hasAttribute("data-md-mark")) return;
    put(el, line);
    const items = el.querySelectorAll("li");
    if (items.length === lines.length) items.forEach((li, i) => put(li, Number(lines[i])));
    // A table's header is its first line; the delimiter row sits between it and the body.
    if (el.localName === "table") el.querySelectorAll("tbody tr").forEach((tr, i) => put(tr, line + i + 2));
  });
}
marked.use({
  hooks: {
    processAllTokens(tokens) {
      lexed.toc = locateHeadings(tokens, lexed.text).toc;
      if (lexed.positions) markPositions(tokens);
      return tokens;
    },
  },
  renderer: {
    heading(token) {
      const at = token.line === undefined ? "" : ` data-md-line="${token.line}"`;
      const inToc = token.inToc ? " data-md-toc" : "";
      return `<h${token.depth}${at}${inToc}>${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`;
    },
  },
});
marked.setOptions({ gfm: true, breaks: false });

// Block math ($$…$$) only parses when the delimiters sit on their own block. Many people
// write it right under a line of text with no blank line, so surround standalone `$$`
// delimiter lines with blank lines — but never touch fenced code blocks.
// `source[i]` is the original line number of output line i.
function ensureMathBlocks(md) {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out = [], source = [];
  let inFence = false, fenceTok = "", inMath = false;
  const push = (line, i) => { out.push(line); source.push(i); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    const fence = t.match(/^(```|~~~)/);
    if (!inMath && fence) {
      if (!inFence) { inFence = true; fenceTok = fence[1]; }
      else if (t.startsWith(fenceTok)) { inFence = false; }
      push(line, i);
      continue;
    }
    if (inFence) { push(line, i); continue; }
    if (t === "$$") {
      if (!inMath) {
        if (out.length && out[out.length - 1].trim() !== "") push("", i);
        push(line, i);
        inMath = true;
      } else {
        push(line, i);
        inMath = false;
        if (i + 1 < lines.length && lines[i + 1].trim() !== "") push("", i);
      }
      continue;
    }
    push(line, i);
  }
  return { text: out.join("\n"), source };
}

// Sanitizing leaves KaTeX's TeX source as loose text inside <math>.
const texOf = (el) => Array.from((el.querySelector("math") || el).childNodes)
  .filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join("").trim();

// A heading as plain text (ids and the outline) and as Markdown (TOC link text).
function headingText(node) {
  if (node.nodeType === 3) return { text: node.nodeValue, label: escapeLabel(node.nodeValue) };
  if (node.nodeType !== 1 || node.hasAttribute("data-footnote-ref")) return { text: "", label: "" };
  if (node.localName === "img") {
    const alt = node.getAttribute("alt") || "";
    return { text: alt, label: escapeLabel(alt) };
  }
  if (node.classList.contains("katex")) {
    const tex = texOf(node);
    return { text: tex, label: "$" + tex + "$" };
  }
  if (node.localName === "code" && !node.textContent.includes("`")) {
    return { text: node.textContent, label: "`" + node.textContent + "`" };
  }
  const parts = Array.from(node.childNodes, headingText);
  return { text: parts.map((p) => p.text).join(""), label: parts.map((p) => p.label).join("") };
}

/** → { html, headings: [{ id, level, text, label, line?, inToc }], toc: { start, end } | null }.
    `positions` adds data-md-pos (source line) to blocks, for the preview's scroll sync. */
export function renderDocument(md, { positions = false } = {}) {
  if (!md.trim()) return { html: "", headings: [], toc: null };
  const { text, source } = ensureMathBlocks(md);
  lexed = { text, toc: null, positions };
  const root = DOMPurify.sanitize(marked.parse(text), { RETURN_DOM: true });

  if (positions) applyPositions(root, source);

  // Ids are added after sanitizing, which would drop ones such as "title" or "links".
  const slug = createSlugger(Array.from(root.querySelectorAll("[id]"), (el) => el.id));
  const headings = [];
  root.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((el) => {
    const line = el.getAttribute("data-md-line");
    const inToc = el.hasAttribute("data-md-toc");
    el.removeAttribute("data-md-line");
    el.removeAttribute("data-md-toc");
    if (el.closest(".footnotes")) return;
    const { text: raw, label } = headingText(el);
    const title = raw.replace(/\s+/g, " ").trim();
    if (!el.id) el.id = slug(title);
    headings.push({
      id: el.id, level: Number(el.localName[1]), text: title || "(untitled)",
      label: label.replace(/\s+/g, " ").trim() || "(untitled)",
      line: line === null ? undefined : source[Number(line)], inToc,
    });
  });

  const toc = lexed.toc && { start: source[lexed.toc.start], end: source[lexed.toc.end] };
  return { html: root.innerHTML, headings, toc };
}

export const render = (md) => renderDocument(md).html;

export const CODE_LANGUAGES = hljs.listLanguages();
