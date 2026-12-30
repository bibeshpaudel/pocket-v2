// Pocket Notes — comparing and merging versions of notes and of the folders-and-tags library.
// Pure: no DOM or storage. `base` is always the version both sides started from.
import { noteDoc } from "./notes-doc.js";
import { loadLibrary } from "./notes-library.js";
import { displayTitle, normalizeNote, setTitle } from "./notes-title.js";

/** Deep equality for JSON-like data; a missing key equals an undefined one. */
export function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  return Object.keys(a).every((k) => equal(a[k], b[k])) && Object.keys(b).every((k) => k in a || b[k] === undefined);
}

// What organizing or deleting a note changes, as opposed to editing it.
const META = {
  pinned: Boolean, favorite: Boolean, folderId: (v) => v || null, tags: (v) => v || [],
  deletedAt: (v) => v || null, deletedFrom: (v) => v || null,
};
const sameMeta = (key, a, b) => equal(META[key](a[key]), META[key](b[key]));

/** Same title, text and formatting. */
export function sameText(a, b) {
  return a === b || (a.content === b.content && !!a.titleManuallyEdited === !!b.titleManuallyEdited
    && (!a.titleManuallyEdited || a.title === b.title)
    && (a.doc === b.doc || equal(noteDoc(a), noteDoc(b))));
}
/** Nothing worth saving differs. `updatedAt` alone doesn't count: an edit may have been undone. */
export function sameNote(a, b) {
  return a === b || (sameText(a, b) && Object.keys(META).every((k) => sameMeta(k, a, b)));
}

function setField(note, key, value) {
  if (value === undefined) delete note[key];
  else note[key] = value;
}

/** Combine two versions made from `base`. The title and text are one unit; if both sides changed
    it, `note` has ours and `conflict` says that theirs must be kept some other way. */
export function mergeNote(base, ours, theirs) {
  const weEdited = !sameText(base, ours);
  const theyEdited = !sameText(base, theirs);
  const note = { ...(weEdited ? ours : theirs) };
  for (const key of Object.keys(META)) {
    // Text being edited here isn't moved to the Trash by another tab.
    const pickOurs = !sameMeta(key, base, ours) || (weEdited && key.startsWith("deleted"));
    setField(note, key, (pickOurs ? ours : theirs)[key]);
  }
  return { note, conflict: weEdited && theyEdited && !sameText(ours, theirs) };
}

/** `note` as a separate note. The id is always the same for the same version, so that repeating
    an interrupted recovery can't pile up copies. */
export function copyOf(note, label) {
  return setTitle({ ...note, id: `${note.id}_${(note.updatedAt || 0).toString(36)}` }, `${displayTitle(note)} (${label})`);
}

/** Apply what changed between `base` and `ours` to `theirs`. */
export function mergeLibrary(base, ours, theirs) {
  const name = (library, id) => library.folders.find((f) => f.id === id)?.name;
  const folders = theirs.folders
    .filter((f) => name(ours, f.id) !== undefined || name(base, f.id) === undefined)
    .map((f) => {
      const mine = name(ours, f.id);
      return mine !== undefined && mine !== name(base, f.id) ? { ...f, name: mine } : f;
    });
  for (const f of ours.folders) {
    if (name(theirs, f.id) === undefined && name(base, f.id) === undefined) folders.push(f);
  }
  const tags = theirs.tags.filter((t) => ours.tags.includes(t) || !base.tags.includes(t));
  for (const t of ours.tags) if (!theirs.tags.includes(t) && !base.tags.includes(t)) tags.push(t);
  return loadLibrary([], { folders, tags }).library; // sorted again
}

/** The notes of the old "pocket-notes" array, each with a usable, repeatable id.
    → [{ id, entry }], or null if the data can't be read. */
export function legacyEntries(raw) {
  if (raw == null) return [];
  let list;
  try { list = JSON.parse(raw); } catch (e) { return null; }
  if (!Array.isArray(list)) return null;
  const seen = new Set();
  const out = [];
  list.forEach((entry, i) => {
    if (!entry || typeof entry !== "object") return;
    let id = typeof entry.id === "string" && entry.id ? entry.id : "legacy";
    if (id === "legacy" || seen.has(id)) id += "_" + i;
    seen.add(id);
    out.push({ id, entry });
  });
  return out;
}

export const LEGACY_REV = "legacy"; // the `rev` of a record that hasn't changed since the migration

/** The records to write so that `records` (Map id → stored record) includes every old note.
    Never replaces a note that was edited after the migration: both versions are kept. */
export function importNotes(records, entries) {
  const puts = [];
  for (const { id, entry } of entries) {
    const note = { ...normalizeNote(entry), id, rev: LEGACY_REV };
    const stored = records.get(id);
    if (!stored) { puts.push(note); continue; }
    if ((note.updatedAt || 0) <= (stored.updatedAt || 0) || sameText(note, stored)) continue;
    const put = stored.rev === LEGACY_REV ? note : copyOf(note, "older app version");
    if (put === note || !records.has(put.id)) puts.push(put);
  }
  return puts;
}

/** `expected` was written and `stored` read back. A different `rev` means another tab has saved
    the note since. */
export function isIntact(expected, stored) {
  return !!stored && (stored.rev !== expected.rev || equal(expected, stored));
}
