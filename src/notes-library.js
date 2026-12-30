// Pocket Notes — pins, favorites, folders, tags and the Trash. Pure: no DOM or storage.
//
// A note may carry `pinned`, `favorite`, `folderId` and `tags` (names). The library is
// { folders: [{ id, name }], tags: [name] }, both sorted by name; it also holds folders and
// tags no note uses yet. A note without a folder is "unfiled". None of these functions touch
// `updatedAt`: organizing a note is not an edit, so it must not reorder the list.
//
// A note in the Trash has `deletedAt`. It keeps its folder, tags, pin and star for when it is
// restored, plus the folder's name in `deletedFrom` in case that folder is gone by then.
import { collapse, normalizeQuery } from "./notes-search.js";

export const NAME_MAX = 40;

/** Two names are the same folder or tag when their keys are equal. */
export const nameKey = normalizeQuery;

const cut = (s) => Array.from(s).slice(0, NAME_MAX).join("").trim(); // never splits a surrogate pair
export const cleanFolderName = (name) => cut(collapse(String(name)));
export const cleanTagName = (name) => cut(collapse(String(name).replace(/,/g, " ")).replace(/^[#\s]+/, ""));

const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
const sortFolders = (folders) => [...folders].sort((a, b) => byName(a.name, b.name));

export function findTag(tags, name) {
  const key = nameKey(cleanTagName(name));
  return key ? tags.find((t) => nameKey(t) === key) : undefined;
}
export function findFolder(folders, name) {
  const key = nameKey(cleanFolderName(name));
  return key ? folders.find((f) => nameKey(f.name) === key) : undefined;
}

/** `library` with the tag added, unless it already has it in some spelling. */
export function addTag(library, name) {
  const tag = cleanTagName(name);
  if (!tag || findTag(library.tags, tag)) return library;
  return { ...library, tags: [...library.tags, tag].sort(byName) };
}
export function addFolder(library, id, name) {
  return { ...library, folders: sortFolders([...library.folders, { id, name: cleanFolderName(name) }]) };
}
export function renameFolder(library, id, name) {
  return { ...library, folders: sortFolders(library.folders.map((f) => (f.id === id ? { ...f, name: cleanFolderName(name) } : f))) };
}

/** Why a folder can't have this name; "" if it can. `id` is the folder being renamed, if any. */
export function folderNameError(folders, name, id) {
  if (!cleanFolderName(name)) return "Enter a folder name.";
  const same = findFolder(folders, name);
  return same && same.id !== id ? "A folder with this name already exists." : "";
}

/** Deleting a folder keeps its notes: they become unfiled. */
export function deleteFolder({ notes, library }, id) {
  return {
    notes: notes.map((n) => (n.folderId === id ? moveNote(n, null) : n)),
    library: { ...library, folders: library.folders.filter((f) => f.id !== id) },
  };
}
export function deleteTag({ notes, library }, tag) {
  return {
    notes: notes.map((n) => untagNote(n, tag)),
    library: { ...library, tags: library.tags.filter((t) => t !== tag) },
  };
}

export function moveNote(note, folderId) {
  const { folderId: from, ...rest } = note;
  return folderId ? { ...rest, folderId } : rest;
}
/** `tag` is a name from the library, so the spelling is the same on every note. */
export function tagNote(note, tag) {
  const tags = note.tags || [];
  return findTag(tags, tag) ? note : { ...note, tags: [...tags, tag] };
}
export function untagNote(note, tag) {
  return note.tags?.includes(tag) ? { ...note, tags: note.tags.filter((t) => t !== tag) } : note;
}

/** Move a note to the Trash. */
export function trashNote(note, library, now) {
  if (note.deletedAt) return note;
  const { deletedFrom, ...rest } = note;
  const folder = library.folders.find((f) => f.id === note.folderId);
  return { ...rest, deletedAt: now, ...(folder ? { deletedFrom: folder.name } : null) };
}
/** Take a note out of the Trash, into its folder or one with the same name; if there is neither
    it becomes unfiled. `folder` is where it went (null: unfiled), `missing` the name of a lost folder. */
export function restoreNote(note, library) {
  const { deletedAt, deletedFrom, ...rest } = note;
  const folder = library.folders.find((f) => f.id === note.folderId)
    || (deletedFrom ? findFolder(library.folders, deletedFrom) : undefined);
  return {
    note: moveNote(rest, folder ? folder.id : null),
    folder: folder ? folder.name : null,
    missing: !folder && deletedFrom ? deletedFrom : null,
  };
}

/** Make stored data consistent: a note in a folder that no longer exists becomes unfiled, and
    the library gets any tag only a note knows about. */
export function loadLibrary(storedNotes, stored) {
  const folders = [];
  for (const f of Array.isArray(stored?.folders) ? stored.folders : []) {
    if (!f || typeof f.id !== "string" || typeof f.name !== "string") continue;
    const name = cleanFolderName(f.name);
    if (name && !folders.some((g) => g.id === f.id)) folders.push({ id: f.id, name });
  }
  let library = { folders: sortFolders(folders), tags: [] };
  const addAll = (names) => {
    for (const t of Array.isArray(names) ? names : []) if (typeof t === "string") library = addTag(library, t);
  };
  addAll(stored?.tags);

  const ids = new Set(folders.map((f) => f.id));
  const notes = storedNotes.map((stored) => {
    const { pinned, favorite, folderId, tags, deletedAt, deletedFrom, ...note } = stored;
    if (pinned === true) note.pinned = true;
    if (favorite === true) note.favorite = true;
    if (ids.has(folderId)) note.folderId = folderId;
    if (Number.isFinite(deletedAt) && deletedAt > 0) {
      note.deletedAt = deletedAt;
      if (typeof deletedFrom === "string" && deletedFrom) note.deletedFrom = deletedFrom;
    }
    addAll(tags);
    const known = (Array.isArray(tags) ? tags : [])
      .map((t) => typeof t === "string" && findTag(library.tags, t)).filter(Boolean);
    if (known.length) note.tags = [...new Set(known)];
    return note;
  });
  return { notes, library };
}

/** `view` is "all", "favorites", "orphans", "unfiled", "trash" or a folder id. Only "trash" has deleted
    notes. `orphans` is the Set of ids from the link index (notes-links.js). */
function inView(note, view, orphans) {
  if (view === "trash" || note.deletedAt) return view === "trash" && !!note.deletedAt;
  if (view === "all") return true;
  if (view === "favorites") return !!note.favorite;
  if (view === "orphans") return !!orphans?.has(note.id);
  if (view === "unfiled") return !note.folderId;
  return note.folderId === view;
}

/** The notes of a view, narrowed to a tag if one is given. */
export function selectNotes(notes, view, tag, orphans) {
  return notes.filter((n) => inView(n, view, orphans) && (!tag || !!n.tags?.includes(tag)));
}

/** Pinned notes first; within each group, newest-edited first. */
export function arrangeNotes(notes) {
  return [...notes].sort((a, b) => !!b.pinned - !!a.pinned || (b.updatedAt || 0) - (a.updatedAt || 0));
}

/** The Trash: most recently deleted first. */
export function arrangeTrash(notes) {
  return [...notes].sort((a, b) => b.deletedAt - a.deletedAt);
}

/** How many notes each view has, and how many each tag has within `view`. */
export function countNotes(notes, view, orphans) {
  const views = new Map([["all", 0], ["favorites", 0], ["unfiled", 0], ["trash", 0]]);
  if (orphans) views.set("orphans", orphans.size);
  const tags = new Map();
  const add = (map, key) => map.set(key, (map.get(key) || 0) + 1);
  for (const n of notes) {
    if (n.deletedAt) add(views, "trash");
    else {
      add(views, "all");
      if (n.favorite) add(views, "favorites");
      add(views, n.folderId || "unfiled");
    }
    if (inView(n, view, orphans)) for (const t of n.tags || []) add(tags, t);
  }
  return { views, tags };
}
