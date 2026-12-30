// Pocket Notes — links between notes. Pure: no DOM, storage or editor library.
//
// A link to a note is an ordinary link mark whose address is "#note/<note id>", so renaming a note
// never breaks it. Only the links themselves are stored, inside each note's document; backlinks,
// orphans and the graph are all derived from them here.
import { docToText } from "./notes-doc.js";

const PREFIX = "#note/";
const NONE = [];

export const noteHref = (id) => PREFIX + encodeURIComponent(id);

/** The note a link address points to; null for any other address. */
export function noteIdOf(href) {
  if (typeof href !== "string" || !href.startsWith(PREFIX)) return null;
  try { return decodeURIComponent(href.slice(PREFIX.length)).trim() || null; } catch (e) { return null; }
}

const linkTarget = (node) => {
  const mark = node.marks?.find((m) => m.type === "link");
  return mark ? noteIdOf(mark.attrs?.href) : null;
};

function collect(node, found) {
  const target = linkTarget(node);
  if (target) found.add(target);
  node.content?.forEach((child) => collect(child, found));
}

// Documents are never mutated, and organizing a note keeps its document, so only the note being
// edited is read again.
const cache = new WeakMap();

/** The ids of the notes that `note` links to: each once, in document order, without itself. */
export function linksOf(note) {
  if (!note.doc) return NONE;
  let entry = cache.get(note.doc);
  if (!entry || entry.content !== note.content) {
    const found = new Set();
    collect(note.doc, found);
    // As in noteDoc(): a document that disagrees with the text is out of date.
    const current = found.size > 0 && docToText(note.doc) === note.content;
    entry = { content: note.content, targets: current ? [...found] : NONE };
    cache.set(note.doc, entry);
  }
  // Not cached: a copy of a note shares its document but has another id.
  return entry.targets.includes(note.id) ? entry.targets.filter((id) => id !== note.id) : entry.targets;
}

const sameList = (a, b) => a === b || (a.length === b.length && a.every((v, i) => v === b[i]));

/**
 * → a function (notes) → index, which returns the same index object until a link, a note or the
 * Trash changes. Anything derived from the index can therefore be memoized on it while typing.
 *
 *   outgoing  Map id → ids it links to, for every note outside the Trash. Targets may be trashed
 *             or missing: see targetStatus().
 *   incoming  Map id → ids of the notes outside the Trash that link to it
 *   trashed   Set of ids
 *   orphans   Set of ids outside the Trash with no link to or from another note outside it
 */
export function createLinkIndexer() {
  let last = null;
  return (notes) => {
    const outgoing = new Map();
    const trashed = new Set();
    let same = !!last && last.outgoing.size + last.trashed.size === notes.length;
    for (const note of notes) {
      if (note.deletedAt) {
        trashed.add(note.id);
        same = same && last.trashed.has(note.id);
      } else {
        const targets = linksOf(note);
        outgoing.set(note.id, targets);
        const before = same && last.outgoing.get(note.id);
        same = same && !!before && sameList(before, targets);
      }
    }
    if (!same) last = buildIndex(outgoing, trashed);
    return last;
  };
}

function buildIndex(outgoing, trashed) {
  const incoming = new Map();
  const orphans = new Set(outgoing.keys());
  for (const [id, targets] of outgoing) {
    for (const target of targets) {
      if (incoming.has(target)) incoming.get(target).push(id);
      else incoming.set(target, [id]);
      if (outgoing.has(target)) { orphans.delete(id); orphans.delete(target); }
    }
  }
  return { outgoing, incoming, trashed, orphans };
}

export const outgoingLinks = (index, id) => index.outgoing.get(id) || NONE;
export const backlinks = (index, id) => index.incoming.get(id) || NONE;

/** "live", "trashed" or "missing". */
export function targetStatus(index, id) {
  return index.outgoing.has(id) ? "live" : index.trashed.has(id) ? "trashed" : "missing";
}

/** Notes related to `id`, best first: [{ note, linksTo, linkedFrom, tags }]. Linked notes come
    before notes that only share tags; then more shared tags, then the latest edit. */
export function relatedNotes(notes, index, id) {
  const self = notes.find((n) => n.id === id);
  if (!self) return [];
  const to = new Set(outgoingLinks(index, id));
  const from = new Set(backlinks(index, id));
  const own = new Set(self.tags);
  const related = [];
  for (const note of notes) {
    if (note.id === id || note.deletedAt) continue;
    const entry = { note, linksTo: to.has(note.id), linkedFrom: from.has(note.id), tags: (note.tags || NONE).filter((t) => own.has(t)) };
    if (entry.linksTo || entry.linkedFrom || entry.tags.length) related.push(entry);
  }
  const strength = (r) => r.linksTo + r.linkedFrom;
  return related.sort((a, b) => strength(b) - strength(a) || b.tags.length - a.tags.length
    || (b.note.updatedAt || 0) - (a.note.updatedAt || 0));
}

const BEFORE = 40;
const EXCERPT = 160;

/** The text around the first link to `target` in `note`; "" if there is none. */
export function linkExcerpt(note, target) {
  const find = (node) => {
    const at = node.content?.findIndex((child) => linkTarget(child) === target) ?? -1;
    if (at >= 0) return { text: docToText(node.content), at: docToText(node.content.slice(0, at)).length };
    for (const child of node.content || NONE) {
      const found = find(child);
      if (found) return found;
    }
    return null;
  };
  const found = note.doc && find(note.doc);
  if (!found) return "";
  const start = found.at > BEFORE ? found.at - BEFORE : 0;
  const end = start + EXCERPT;
  const text = found.text.slice(start, end).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "").replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + text + (end < found.text.length ? "…" : "");
}
