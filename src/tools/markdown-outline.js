// Pocket — outline and Table of Contents engine for the Markdown Previewer. Pure functions, no
// DOM. Headings come from marked's token tree, so anything inside code is never mistaken for one.

export const TOC_START = "<!-- toc -->";
export const TOC_END = "<!-- /toc -->";
export const TOC_TITLE = "Table of Contents";

/* ---------- ids ---------- */

// GitHub-style heading ids: "My Heading!" → "my-heading", then "my-heading-1" for a repeat.
export function createSlugger(reserved = []) {
  const used = new Set(reserved);
  return (text) => {
    const base = text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-") || "section";
    let id = base;
    for (let n = 1; used.has(id); n++) id = base + "-" + n;
    used.add(id);
    return id;
  };
}

/* ---------- hierarchy ---------- */

// Flat [{ level }] → nested [{ ...heading, children }]. Skipped levels (H1 → H3) just nest once.
export function buildTree(headings) {
  const roots = [];
  const stack = [];
  for (const heading of headings) {
    const node = { ...heading, children: [] };
    while (stack.length && stack[stack.length - 1].level >= node.level) stack.pop();
    (stack.length ? stack[stack.length - 1].children : roots).push(node);
    stack.push(node);
  }
  return roots;
}

/* ---------- source positions ---------- */

// What may precede a heading on its line: indentation, quote markers, list markers.
const CONTAINER_PREFIX = /^(?:\s|>|[-*+]\s|\d+[.)]\s)*$/;

const firstLine = (raw) => raw.split("\n").find((l) => l.trim()) || "";

const headingsIn = (token, out = []) => {
  if (token.type === "heading") out.push(token);
  (token.tokens || []).forEach((t) => headingsIn(t, out));
  (token.items || []).forEach((t) => headingsIn(t, out));
  return out;
};

/**
 * Walks marked's top-level tokens alongside the text they were lexed from. Sets `line` (0-based)
 * on every top-level token and heading token it can place and `inToc` on those inside the TOC markers.
 * → { toc: { start, end } | null } as line numbers of the two marker lines.
 */
export function locateHeadings(tokens, text) {
  const lineAt = (() => {
    let pos = 0, line = 0;
    return (index) => { // indexes only ever increase
      for (; pos < index; pos++) if (text[pos] === "\n") line++;
      return line;
    };
  })();
  const lines = text.split("\n");
  let cursor = 0, open = null, toc = null;

  for (const token of tokens) {
    // The footnotes plugin's placeholder token has no text of its own in the document.
    if (token.type === "footnotes" || !token.raw) continue;
    const at = text.indexOf(token.raw, cursor);
    if (at === -1) continue;
    cursor = at + token.raw.length;
    const line = lineAt(at + token.raw.indexOf(firstLine(token.raw)));
    token.line = line;

    if (token.type === "html") {
      const mark = token.raw.trim();
      if (mark === TOC_START && !toc) open = line;
      else if (mark === TOC_END && open !== null) { toc = { start: open, end: line }; open = null; }
      continue;
    }

    let from = line;
    for (const heading of headingsIn(token)) {
      const want = firstLine(heading.raw).trim();
      for (let i = from; i < lines.length; i++) {
        const source = lines[i].trimEnd();
        if (source.endsWith(want) && CONTAINER_PREFIX.test(source.slice(0, source.length - want.length))) {
          heading.line = i;
          from = i + 1;
          break;
        }
      }
      if (open !== null) heading.inToc = true;
    }
  }
  return { toc };
}

/* ---------- table of contents ---------- */

// `&` only matters when it would start an entity.
export const escapeLabel = (text) => text.replace(/[\\`*_[\]<>~$]|&(?=#?\w+;)/g, "\\$&");

// Headings the TOC lists: not its own, and not a hand-written "Contents" heading either.
export const tocEntries = (headings) =>
  headings.filter((h) => !h.inToc && !/^(table of )?contents$/i.test(h.text.trim()));

/** The whole block, markers included. `label` is ready-made Markdown for the link text. */
export function buildToc(headings) {
  const out = [];
  const visit = (nodes, depth) => nodes.forEach((n) => {
    out.push(`${"  ".repeat(depth)}- [${n.label}](#${n.id})`);
    visit(n.children, depth + 1);
  });
  visit(buildTree(tocEntries(headings)), 0);
  return [TOC_START, "", "## " + TOC_TITLE, "", ...out, "", TOC_END].join("\n");
}

/**
 * The edit that inserts or regenerates the TOC in `text` ("\n" line endings) — same shape as the
 * formatting engine's: { from, to, insert, start, end }. `toc` is the existing block's marker
 * lines; without one the block goes under a leading H1 title, otherwise at the top.
 */
export function tocEdit(text, headings, toc) {
  const lines = text.split("\n");
  const offset = (line) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
  const first = lines.findIndex((l) => l.trim());
  const h1 = headings.filter((h) => h.level === 1 && !h.inToc);
  const title = h1.length === 1 && h1[0].line === first ? h1[0] : null;
  // A title is the document's name, not a section of it.
  const listed = title ? headings.filter((h) => h !== title) : headings;

  if (toc) {
    const from = offset(toc.start);
    const to = offset(toc.end) + lines[toc.end].length;
    return { from, to, insert: buildToc(listed), start: from, end: from };
  }

  let after = 0; // number of lines kept above the block
  if (title) after = first + (/^\s*=+\s*$/.test(lines[first + 1] || "") ? 2 : 1);

  const from = Math.min(offset(after), text.length);
  const above = text.slice(0, from);
  const below = text.slice(from);
  const lead = !above || above.endsWith("\n\n") ? "" : above.endsWith("\n") ? "\n" : "\n\n";
  const tail = !below ? "\n" : below.startsWith("\n") ? "\n" : "\n\n";
  return { from, to: from, insert: lead + buildToc(listed) + tail, start: from + lead.length, end: from + lead.length };
}
