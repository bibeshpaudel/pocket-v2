// Pocket — Markdown formatting engine behind the previewer's toolbar. Pure functions over
// (text, selection); no DOM. Text must use "\n" line endings (textarea.value always does).
//
// Every command returns an edit: { from, to, insert, start, end } — replace [from, to) with
// `insert`, then select [start, end). The toolbar applies it to the textarea itself.

const lineStart = (v, i) => v.lastIndexOf("\n", i - 1) + 1;
const lineEnd = (v, i) => { const n = v.indexOf("\n", i); return n === -1 ? v.length : n; };

// Whole lines touched by the selection. A selection ending at column 0 doesn't take that line.
function selectedLines(v, start, end) {
  const last = end > start && v[end - 1] === "\n" ? end - 1 : end;
  const from = start === 0 ? 0 : lineStart(v, start);
  const lines = [];
  let at = from;
  for (const text of v.slice(from, lineEnd(v, last)).split("\n")) {
    lines.push({ at, text });
    at += text.length + 1;
  }
  return lines;
}

// Turn a list of non-overlapping ops { at, del, ins, stay } into one edit, carrying the
// selection along. `stay` keeps a position sitting exactly on an insertion before it.
function fromOps(v, ops, start, end) {
  if (!ops.length) return { from: start, to: start, insert: "", start, end };
  ops.sort((a, b) => a.at - b.at || a.del - b.del);
  const from = ops[0].at;
  const to = Math.max(...ops.map((o) => o.at + o.del));
  let insert = "", at = from;
  for (const o of ops) {
    insert += v.slice(at, o.at) + o.ins;
    at = o.at + o.del;
  }
  insert += v.slice(at, to);
  const map = (pos) => {
    let shift = 0;
    for (const o of ops) {
      if (pos < o.at || (pos === o.at && o.del === 0 && o.stay)) break;
      if (pos < o.at + o.del) return o.at + shift + o.ins.length;
      shift += o.ins.length - o.del;
    }
    return pos + shift;
  };
  return { from, to, insert, start: map(start), end: map(end) };
}

/* ---------- fenced code blocks ---------- */

// Every fenced block as { from, to, openEnd, closeStart, fence, lang }. An unclosed fence
// runs to the end of the document (closeStart is null).
export function fencedBlocks(v) {
  const blocks = [];
  let open = null, at = 0;
  for (const text of v.split("\n")) {
    const m = text.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!open) {
      if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
        open = { from: at, openEnd: at + text.length, fence: m[1], lang: m[2].trim() };
      }
    } else if (m && m[1][0] === open.fence[0] && m[1].length >= open.fence.length && !m[2].trim()) {
      blocks.push({ ...open, closeStart: at, to: at + text.length });
      open = null;
    }
    at += text.length + 1;
  }
  if (open) blocks.push({ ...open, closeStart: null, to: v.length });
  return blocks;
}

export const blockAt = (v, pos) => fencedBlocks(v).find((b) => pos >= b.from && pos <= b.to) || null;

/* ---------- inline formatting ---------- */

const MARKS = { bold: "**", italic: "*", strike: "~~", code: "`" };
const PREFIX = /^\s*(?:>\s?)*\s*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/;

const blank = (s, from, to) => s.slice(0, from) + "x".repeat(to - from) + s.slice(to);

// Formatted spans on one line: { type, open: [a, b], close: [c, d] } (offsets into the line).
export function inlineSpans(line) {
  const spans = [];
  let masked = line;
  for (const m of line.matchAll(/(?<![`\\])(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g)) {
    const a = m.index, d = a + m[0].length, n = m[1].length;
    spans.push({ type: "code", open: [a, a + n], close: [d - n, d] });
    masked = blank(masked, a, d);
  }
  // Link destinations and escapes are not emphasis.
  for (const m of masked.matchAll(/\]\([^)]*\)|\\[*_~]/g)) masked = blank(masked, m.index, m.index + m[0].length);

  const stack = [];
  for (const m of masked.matchAll(/\*+|_+|~+/g)) {
    const ch = m[0][0];
    let a = m.index, len = m[0].length;
    const prev = masked[a - 1] || " ", next = masked[a + len] || " ";
    let canOpen = !/\s/.test(next), canClose = !/\s/.test(prev);
    if (ch === "_") {
      canOpen = canOpen && !/[\p{L}\p{N}]/u.test(prev);
      canClose = canClose && !/[\p{L}\p{N}]/u.test(next);
    }
    if (ch === "~" && len !== 2) continue;
    while (canClose && len) {
      let i = stack.length - 1;
      while (i >= 0 && stack[i].ch !== ch) i--;
      if (i < 0) break;
      const o = stack[i];
      const n = o.len >= 2 && len >= 2 ? 2 : 1;
      spans.push({ type: ch === "~" ? "strike" : n === 2 ? "bold" : "italic", open: [o.at + o.len - n, o.at + o.len], close: [a, a + n] });
      o.len -= n; a += n; len -= n;
      stack.length = o.len ? i + 1 : i;
    }
    if (canOpen && len) stack.push({ ch, at: a, len });
  }
  return spans;
}

// The span of `type` around [start, end] on the line beginning at `at`.
function spanAround(type, text, at, start, end) {
  return inlineSpans(text).find((s) => s.type === type && start - at >= s.open[0] && end - at <= s.close[1]
    && start - at < s.close[1] && end - at > s.open[0]) || null;
}

const dropSpan = (s, at) => [
  { at: at + s.open[0], del: s.open[1] - s.open[0], ins: "" },
  { at: at + s.close[0], del: s.close[1] - s.close[0], ins: "" },
];

// Markers around an empty cursor, e.g. **|** — how many of the marker's characters pair up.
function emptyPair(v, pos, type) {
  const ch = MARKS[type][0];
  let l = 0, r = 0;
  while (v[pos - 1 - l] === ch) l++;
  while (v[pos + r] === ch) r++;
  const n = Math.min(l, r);
  if (type === "italic") return n % 2 === 1;
  if (type === "code") return n === 1;
  return n >= 2;
}

function codeMarks(text) {
  const longest = Math.max(0, ...(text.match(/`+/g) || []).map((r) => r.length));
  if (!longest) return ["`", "`"];
  const fence = "`".repeat(longest + 1);
  return [fence + " ", " " + fence];
}

export function toggleInline(v, start, end, type) {
  const mark = MARKS[type];
  if (start === end) {
    if (emptyPair(v, start, type)) {
      return { from: start - mark.length, to: start + mark.length, insert: "", start: start - mark.length, end: start - mark.length };
    }
    const at = lineStart(v, start);
    const span = !blockAt(v, start) && spanAround(type, v.slice(at, lineEnd(v, start)), at, start, start);
    if (span) return fromOps(v, dropSpan(span, at), start, end);
    return { from: start, to: start, insert: mark + mark, start: start + mark.length, end: start + mark.length };
  }

  // One segment per selected line, without block prefixes or surrounding spaces.
  const segments = [];
  for (const { at, text } of selectedLines(v, start, end)) {
    const prefix = text.match(PREFIX)[0].length;
    let a = Math.max(start - at, prefix);
    let b = Math.min(end - at, text.length);
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    if (a < b) segments.push({ at, text, a, b, span: spanAround(type, text, at, at + a, at + b) });
  }
  if (!segments.length) return fromOps(v, [], start, end);

  if (segments.every((s) => s.span)) {
    return fromOps(v, segments.flatMap((s) => dropSpan(s.span, s.at)), start, end);
  }

  const ops = [];
  for (const s of segments) {
    if (s.span) continue;
    let { a, b } = s;
    // Same-type spans inside or overlapping the segment merge into the new one.
    for (const x of inlineSpans(s.text)) {
      if (x.type !== type || x.close[1] <= a || x.open[0] >= b) continue;
      a = Math.min(a, x.open[0]);
      b = Math.max(b, x.close[1]);
      ops.push(...dropSpan(x, s.at));
    }
    const [open, close] = type === "code" ? codeMarks(s.text.slice(a, b)) : [mark, mark];
    ops.push({ at: s.at + a, del: 0, ins: open }, { at: s.at + b, del: 0, ins: close, stay: true });
  }
  // An existing marker at a segment edge is deleted and replaced at the same offset.
  return fromOps(v, mergeOps(ops), start, end);
}

function mergeOps(ops) {
  const out = [];
  for (const o of ops.sort((a, b) => a.at - b.at || b.del - a.del)) {
    const last = out[out.length - 1];
    if (last && last.at === o.at) out[out.length - 1] = { at: o.at, del: last.del + o.del, ins: last.ins + o.ins };
    else out.push(o);
  }
  return out;
}

/* ---------- line prefixes: headings, lists, quotes ---------- */

const LINE = /^((?:\s*>\s?)*)(\s*)(?:(#{1,6})(?:\s+|$)|([-*+]|\d+[.)])(?:\s+|$)(\[[ xX]\](?:\s+|$))?)?/;

function parseLine(text) {
  const m = text.match(LINE);
  const [all, lead, indent, hashes, marker, box] = m;
  return {
    lead, indent, box,
    head: all.length,
    level: hashes ? hashes.length : 0,
    list: box ? "task" : marker ? (/\d/.test(marker) ? "ol" : "ul") : null,
    quoted: lead.includes(">"),
  };
}

function targetLines(v, start, end) {
  const lines = selectedLines(v, start, end);
  if (lines.length === 1) return lines;
  return lines.filter((l) => l.text.trim());
}

// A selection starting at column 0 keeps covering its first line's new prefix.
function prefixEdit(v, ops, start, end) {
  const edit = fromOps(v, ops, start, end);
  if (start < end && start === lineStart(v, start)) edit.start = start;
  return edit;
}

export function toggleHeading(v, start, end, level) {
  const lines = targetLines(v, start, end).map((l) => ({ ...l, p: parseLine(l.text) }));
  const off = lines.every((l) => l.p.level === level);
  const ins = off ? "" : "#".repeat(level) + " ";
  return prefixEdit(v, lines.map(({ at, p }) => ({ at: at + p.lead.length, del: p.head - p.lead.length, ins })), start, end);
}

export function toggleList(v, start, end, type) {
  const lines = targetLines(v, start, end).map((l) => ({ ...l, p: parseLine(l.text) }));
  const off = lines.every((l) => l.p.list === type);
  const counts = []; // ordered numbering per indent depth
  const ops = lines.map(({ at, p }) => {
    const depth = p.indent.length;
    counts.length = depth + 1;
    counts[depth] = (counts[depth] || 0) + 1;
    const marker = off ? "" : type === "ol" ? counts[depth] + ". " : type === "task" ? "- [ ] " : "- ";
    const keep = p.lead.length + p.indent.length;
    return { at: at + keep, del: p.head - keep, ins: marker };
  });
  return prefixEdit(v, ops, start, end);
}

export function toggleQuote(v, start, end) {
  const lines = selectedLines(v, start, end);
  const filled = lines.filter((l) => l.text.trim());
  const off = filled.length > 0 && filled.every((l) => /^\s*>/.test(l.text));
  const ops = [];
  for (const { at, text } of lines) {
    if (off) {
      const m = text.match(/^(\s*)(>\s?)/);
      if (m) ops.push({ at: at + m[1].length, del: m[2].length, ins: "" });
    } else {
      ops.push({ at, del: 0, ins: text.trim() ? "> " : ">" });
    }
  }
  return prefixEdit(v, ops, start, end);
}

/* ---------- block inserts ---------- */

// Replace [from, to) with a block, adding the blank lines that keep it separate.
// `a`/`b` are the selection, relative to the block.
function insertBlock(v, from, to, block, a, b = a) {
  const before = v.slice(0, from), after = v.slice(to);
  const lead = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const tail = !after ? "\n" : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  return { from, to, insert: lead + block + tail, start: from + lead.length + a, end: from + lead.length + b };
}

// Where a new block goes when nothing should be replaced: over a blank line, else after the
// line holding the end of the selection (or after the code block it sits in).
function blockPoint(v, start, end) {
  const pos = end > start && v[end - 1] === "\n" ? end - 1 : end;
  const code = blockAt(v, pos);
  if (code) return [code.to, code.to];
  const a = lineStart(v, pos), b = lineEnd(v, pos);
  return v.slice(a, b).trim() ? [b, b] : [a, b];
}

export function insertRule(v, start, end) {
  const [from, to] = blockPoint(v, start, end);
  const edit = insertBlock(v, from, to, "---", 3);
  edit.start = edit.end = edit.from + edit.insert.length;
  return edit;
}

// Insert a fenced block; inside an existing one, change its language instead.
export function setCodeBlock(v, start, end, lang = "") {
  const info = lang.replace(/[`\n]/g, "").trim();
  const inside = blockAt(v, start);
  if (inside) {
    const at = inside.from + v.slice(inside.from, inside.openEnd).indexOf(inside.fence) + inside.fence.length;
    return fromOps(v, [{ at, del: inside.openEnd - at, ins: info }], start, end);
  }
  let from = start, to = end;
  if (start === end) [from, to] = blockPoint(v, start, end);
  else if (v.slice(start, end).includes("\n")) {
    const lines = selectedLines(v, start, end);
    const last = lines[lines.length - 1];
    from = lines[0].at;
    to = last.at + last.text.length;
  }
  const body = start === end ? "" : v.slice(from, to).replace(/\n$/, "");
  const longest = Math.max(2, ...(body.match(/`{3,}/g) || []).map((r) => r.length));
  const fence = "`".repeat(longest + 1);
  const head = fence + info + "\n";
  return insertBlock(v, from, to, head + body + "\n" + fence, head.length, head.length + body.length);
}

export function removeCodeBlock(v, start, end) {
  const b = blockAt(v, start);
  if (!b) return fromOps(v, [], start, end);
  const bodyStart = Math.min(b.openEnd + 1, v.length);
  const ops = [{ at: b.from, del: bodyStart - b.from, ins: "" }];
  if (b.closeStart !== null) {
    const at = Math.max(bodyStart, b.closeStart - 1);
    ops.push({ at, del: b.to - at, ins: "" });
  }
  return fromOps(v, ops, start, end);
}

export function insertTable(v, start, end, cols, rows) {
  const selected = v.slice(start, end);
  const inCell = selected.trim() && !selected.includes("\n");
  const [from, to] = inCell ? [start, end] : blockPoint(v, start, end);
  const row = (cells) => "| " + cells.join(" | ") + " |";
  const header = Array.from({ length: cols }, (_, i) => "Column " + (i + 1));
  if (inCell) header[0] = selected.trim().replace(/(?<!\\)\|/g, "\\|");
  const block = [
    row(header),
    row(header.map(() => "---")),
    ...Array.from({ length: rows }, () => row(header.map(() => "   "))),
  ].join("\n");
  return insertBlock(v, from, to, block, 2, 2 + header[0].length);
}

/* ---------- links and images ---------- */

const LINK = /(!?)\[((?:\\.|[^\\[\]]|\[[^\]]*\])*)\]\(\s*(<[^<>\n]*>|(?:[^\s()]|\([^\s()]*\))*)(?:\s+"((?:\\.|[^"\\])*)")?\s*\)/g;

// The inline link or image containing the selection.
export function linkAt(v, start, end) {
  const at = lineStart(v, start);
  if (blockAt(v, start)) return null;
  for (const m of v.slice(at, lineEnd(v, start)).matchAll(LINK)) {
    const from = at + m.index, to = from + m[0].length;
    if (start >= from && end <= to && start < to && (end > from)) {
      return {
        from, to,
        image: m[1] === "!",
        text: m[2],
        url: m[3].replace(/^<|>$/g, ""),
        title: (m[4] || "").replace(/\\(["\\])/g, "$1"),
      };
    }
  }
  return null;
}

function balanced(s, open, close) {
  let depth = 0;
  for (const c of s.replace(/\\./g, "")) {
    if (c === open) depth++;
    else if (c === close && --depth < 0) return false;
  }
  return depth === 0;
}

export function buildLink({ image, text, url, title }) {
  let label = text.replace(/\s*\n\s*/g, " ");
  if (!balanced(label, "[", "]")) label = label.replace(/(?<!\\)[[\]]/g, "\\$&");
  let href = url.trim();
  if (/[\s<>]/.test(href) || !balanced(href, "(", ")")) {
    href = "<" + href.replace(/</g, "%3C").replace(/>/g, "%3E").replace(/\n/g, "") + ">";
  }
  const tip = title && title.trim() ? ' "' + title.trim().replace(/["\\]/g, "\\$&") + '"' : "";
  return (image ? "!" : "") + "[" + label + "](" + href + tip + ")";
}

// Replace [from, to) with a link or image; the text stays selected.
export function insertLink(from, to, fields) {
  const insert = buildLink(fields);
  const a = from + (fields.image ? 2 : 1);
  const b = from + insert.indexOf("](");
  return { from, to, insert, start: a, end: Math.max(a, b) };
}

/* ---------- toolbar state ---------- */

// What is active at the selection: { bold, italic, strike, code, heading, ul, ol, task,
// quote, codeblock, link, image }.
export function activeFormats(v, start, end) {
  const code = blockAt(v, start);
  if (code) return { codeblock: code, heading: 0 };
  const at = lineStart(v, start);
  const text = v.slice(at, lineEnd(v, start));
  const p = parseLine(text);
  const state = { codeblock: null, heading: p.level, quote: p.quoted };
  if (p.list) state[p.list] = true;
  const to = Math.min(end, at + text.length);
  for (const type of Object.keys(MARKS)) {
    state[type] = !!spanAround(type, text, at, start, to) || (start === end && emptyPair(v, start, type));
  }
  const link = linkAt(v, start, to);
  if (link) state[link.image ? "image" : "link"] = link;
  return state;
}
