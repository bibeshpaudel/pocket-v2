// Pocket — Find and Replace engine for the Markdown editor. Pure: text + query → match ranges,
// and matches + replacement → one {from, to, insert, start, end} edit (see markdown-format.js).

const WORD = "[\\p{L}\\p{M}\\p{N}_]";
// An edge is a word boundary unless there are word characters on both sides of it.
const BOUNDARY = `(?:(?<!${WORD})|(?!${WORD}))`;
const SYNTAX = "^$\\.*+?()[]{}|/";

// Unicode mode rejects needless escapes such as \# or \-, which people type when searching
// Markdown. Rewrite them as \xHH, which means the same character inside and outside [...].
const relaxEscapes = (source) => source.replace(/\\(.)/g, (all, c) =>
  /[!-/:-@[-`{-~]/.test(c) && !SYNTAX.includes(c) ? "\\x" + c.charCodeAt(0).toString(16) : all);

function compile(query, { caseSensitive, wholeWord, regex }) {
  let source = regex ? relaxEscapes(query) : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (regex) new RegExp(source, "u"); // validate before wrapping, so ")(" can't slip through
  if (wholeWord) source = `${BOUNDARY}(?:${source})${BOUNDARY}`;
  return new RegExp(source, "gmu" + (caseSensitive ? "" : "i"));
}

/** → { matches: [{ start, end, groups }], error }. Empty matches are skipped. */
export function findMatches(text, query, options = {}) {
  if (!query) return { matches: [], error: null };
  let pattern;
  try { pattern = compile(query, options); } catch (e) { return { matches: [], error: "Invalid pattern" }; }
  const matches = [];
  for (const m of text.matchAll(pattern)) {
    if (m[0]) matches.push({ start: m.index, end: m.index + m[0].length, groups: m });
  }
  return { matches, error: null };
}

/** Index of the first match at or after `position`, wrapping to the top; -1 if there are none. */
export function matchFrom(matches, position) {
  if (!matches.length) return -1;
  let low = 0, high = matches.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (matches[mid].start < position) low = mid + 1;
    else high = mid;
  }
  return low % matches.length;
}

// Regex mode understands $1, $<name>, $&, $$ and \n \t \\. Plain mode inserts the text as typed.
function expand(template, match, regex) {
  if (!regex) return template;
  const m = match.groups;
  return template.replace(/\$(\$|&|<([^>]*)>|\d{1,2})|\\([nt\\])/g, (all, ref, name, escape) => {
    if (escape) return { n: "\n", t: "\t", "\\": "\\" }[escape];
    if (ref === "$") return "$";
    if (ref === "&") return m[0];
    if (name !== undefined) return m.groups ? m.groups[name] ?? "" : all;
    if (+ref >= 1 && +ref < m.length) return m[+ref] ?? "";
    // "$12" with one group means group 1 followed by "2".
    if (ref.length === 2 && +ref[0] >= 1 && +ref[0] < m.length) return (m[+ref[0]] ?? "") + ref[1];
    return all;
  });
}

export function replaceMatch(match, replacement, { regex } = {}) {
  const insert = expand(replacement, match, regex);
  const end = match.start + insert.length;
  return { from: match.start, to: match.end, insert, start: end, end };
}

/** One edit spanning the first to the last match, so a single undo reverts them all. */
export function replaceAllMatches(text, matches, replacement, { regex } = {}) {
  if (!matches.length) return null;
  const from = matches[0].start, to = matches[matches.length - 1].end;
  const parts = [];
  let last = from;
  for (const match of matches) {
    parts.push(text.slice(last, match.start), expand(replacement, match, regex));
    last = match.end;
  }
  return { from, to, insert: parts.join(""), start: from, end: from };
}
