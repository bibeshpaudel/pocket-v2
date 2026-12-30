// Pocket Notes — instant search over titles, tags and full contents. Pure: no DOM or storage.
//
// A query is a set of keywords; a note matches when each one appears somewhere in its title,
// tags ("#tag" works too) or content. Results keep the order of the notes passed in.
import { displayTitle } from "./notes-title.js";

const BEFORE = 24; // context kept before the match an excerpt is built around
const AFTER = 140;

export const collapse = (s) => s.normalize("NFC").replace(/\s+/g, " ").trim();

// Case-folding that keeps the length, so a position in the result is the same position in the
// original. "İ" is the one character toLowerCase() lengthens; "ς" is "σ" at the end of a word.
const fold = (s) => s.replace(/İ/g, "i").toLowerCase().replace(/ς/g, "σ");

/** The canonical form of a query; equal strings give equal results, and "" means no search. */
export function normalizeQuery(query) {
  return fold(collapse(query));
}

/** The keywords of a normalized query. */
export function queryTerms(normalized) {
  return normalized ? [...new Set(normalized.split(" "))] : [];
}

// Notes are never mutated, so an entry stays valid for the life of its note object: typing a
// query reuses every entry, and editing a note re-indexes only that note.
const index = new WeakMap();
function entryOf(note) {
  let entry = index.get(note);
  if (!entry) {
    const text = collapse(note.content);
    const tags = (note.tags || []).map((t) => "#" + fold(t)).join(" ");
    entry = { title: fold(collapse(displayTitle(note))), tags, text, folded: fold(text) };
    index.set(note, entry);
  }
  return entry;
}

export function searchNotes(notes, terms) {
  if (!terms.length) return notes;
  return notes.filter((note) => {
    const { title, tags, folded } = entryOf(note);
    return terms.every((t) => title.includes(t) || tags.includes(t) || folded.includes(t));
  });
}

/** Notes with every keyword in their title; those whose title starts with the query come first. */
export function searchTitles(notes, normalized) {
  const terms = queryTerms(normalized);
  if (!terms.length) return notes;
  const first = [], rest = [];
  for (const note of notes) {
    const { title } = entryOf(note);
    if (terms.every((t) => title.includes(t))) (title.startsWith(normalized) ? first : rest).push(note);
  }
  return first.concat(rest);
}

const splitsPair = (s, i) => /[\uDC00-\uDFFF]/.test(s.charAt(i));

/** The part of the content around the first keyword the title doesn't show; "" if it shows all. */
export function excerpt(note, terms) {
  const { title, text, folded } = entryOf(note);
  let at = -1, length = 0;
  for (const t of terms) {
    if (title.includes(t)) continue;
    const i = folded.indexOf(t);
    if (i >= 0 && (at < 0 || i < at)) { at = i; length = t.length; }
  }
  if (at < 0) return "";

  let start = Math.max(0, at - BEFORE);
  if (start > 0) {
    const space = text.indexOf(" ", start - 1); // start on a whole word if there is one
    if (space >= 0 && space < at) start = space + 1;
    else if (splitsPair(text, start)) start++;
  }
  let end = Math.min(text.length, at + length + AFTER);
  if (splitsPair(text, end)) end--;
  return (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

/** Split text into [{ text, match }] runs; overlapping keywords merge into one run. */
export function highlight(text, terms) {
  const source = text.normalize("NFC");
  const folded = fold(source);
  const ranges = [];
  for (const t of terms) {
    for (let i = folded.indexOf(t); i >= 0; i = folded.indexOf(t, i + t.length)) ranges.push([i, i + t.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);

  const runs = [];
  let last = 0;
  for (let i = 0; i < ranges.length; i++) {
    const start = ranges[i][0];
    let end = ranges[i][1];
    while (i + 1 < ranges.length && ranges[i + 1][0] <= end) end = Math.max(end, ranges[++i][1]);
    if (start > last) runs.push({ text: source.slice(last, start), match: false });
    runs.push({ text: source.slice(start, end), match: true });
    last = end;
  }
  if (last < source.length) runs.push({ text: source.slice(last), match: false });
  return runs;
}
