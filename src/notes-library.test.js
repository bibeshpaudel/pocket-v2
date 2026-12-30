import { describe, it, expect } from "vitest";
import {
  NAME_MAX, addFolder, addTag, arrangeNotes, arrangeTrash, cleanTagName, countNotes, deleteFolder, deleteTag, findTag,
  folderNameError, loadLibrary, moveNote, renameFolder, restoreNote,
  selectNotes, tagNote, trashNote, untagNote,
} from "./notes-library.js";
import { normalizeQuery, queryTerms, searchNotes } from "./notes-search.js";
import { normalizeNote } from "./notes-title.js";

const EMPTY = { folders: [], tags: [] };
const ids = (notes) => notes.map((n) => n.id);
const note = (id, extra) => ({ ...normalizeNote({ id, content: "Note " + id, updatedAt: 1 }), ...extra });

describe("order and filters", () => {
  const notes = [
    note("a", { updatedAt: 1, pinned: true }),
    note("b", { updatedAt: 5, favorite: true, tags: ["work"] }),
    note("c", { updatedAt: 9, folderId: "f_1", tags: ["work", "home"] }),
    note("d", { updatedAt: 3, pinned: true, favorite: true, folderId: "f_1" }),
  ];

  it("puts pinned notes first, newest first within each group", () => {
    expect(ids(arrangeNotes(notes))).toEqual(["d", "a", "c", "b"]);
  });

  it("keeps that order in search results", () => {
    expect(ids(searchNotes(arrangeNotes(notes), queryTerms(normalizeQuery("note"))))).toEqual(["d", "a", "c", "b"]);
  });

  it("selects by view and tag", () => {
    expect(ids(selectNotes(notes, "all"))).toEqual(["a", "b", "c", "d"]);
    expect(ids(selectNotes(notes, "favorites"))).toEqual(["b", "d"]);
    expect(ids(selectNotes(notes, "unfiled"))).toEqual(["a", "b"]);
    expect(ids(selectNotes(notes, "f_1"))).toEqual(["c", "d"]);
    expect(ids(selectNotes(notes, "all", "work"))).toEqual(["b", "c"]);
    expect(ids(selectNotes(notes, "f_1", "work"))).toEqual(["c"]);
  });

  it("counts what each view and tag would show", () => {
    const { views, tags } = countNotes(notes, "f_1");
    for (const v of ["all", "favorites", "unfiled", "f_1"]) expect(views.get(v)).toBe(selectNotes(notes, v).length);
    expect(tags.get("work")).toBe(1);
  });

  it("selects and counts orphans from the ids it is given, never from the Trash", () => {
    const orphans = new Set(["b", "c"]);
    expect(ids(selectNotes(notes, "orphans", null, orphans))).toEqual(["b", "c"]);
    expect(ids(selectNotes(notes, "orphans", "home", orphans))).toEqual(["c"]);
    expect(selectNotes([trashNote(notes[1], EMPTY, 5)], "orphans", null, orphans)).toEqual([]);
    expect(selectNotes(notes, "orphans")).toEqual([]);
    const { views, tags } = countNotes(notes, "orphans", orphans);
    expect([views.get("orphans"), tags.get("work"), tags.get("home")]).toEqual([2, 2, 1]);
  });
});

describe("folders", () => {
  it("keeps every note when a folder is deleted", () => {
    const library = addFolder(addFolder(EMPTY, "f_1", "Work"), "f_2", "Home");
    const notes = [note("a", { folderId: "f_1", pinned: true, tags: ["x"] }), note("b", { folderId: "f_2" }), note("c")];
    const next = deleteFolder({ notes, library }, "f_1");
    expect(ids(next.notes)).toEqual(["a", "b", "c"]);
    expect(next.notes[0]).toEqual(note("a", { pinned: true, tags: ["x"] }));
    expect(next.notes[1]).toBe(notes[1]);
    expect(next.library.folders).toEqual([{ id: "f_2", name: "Home" }]);
  });

  it("sorts by name and rejects blank or duplicate names", () => {
    let library = addFolder(addFolder(EMPTY, "f_1", " Work  stuff "), "f_2", "Home");
    expect(library.folders.map((f) => f.name)).toEqual(["Home", "Work stuff"]);
    expect(folderNameError(library.folders, "  ")).not.toBe("");
    expect(folderNameError(library.folders, "HOME")).not.toBe("");
    expect(folderNameError(library.folders, "HOME", "f_2")).toBe(""); // changing its case
    library = renameFolder(library, "f_2", "Zoo");
    expect(library.folders.map((f) => f.id)).toEqual(["f_1", "f_2"]);
  });

  it("moves a note without marking it as edited", () => {
    expect(moveNote(note("a"), "f_1")).toEqual(note("a", { folderId: "f_1" }));
    expect(moveNote(note("a", { folderId: "f_1" }), null)).toEqual(note("a"));
  });
});

describe("tags", () => {
  it("cleans names", () => {
    expect(cleanTagName("  ## to   do, ")).toBe("to do");
    expect(cleanTagName("#")).toBe("");
    expect(Array.from(cleanTagName("😀".repeat(100)))).toHaveLength(NAME_MAX);
  });

  it("prevents duplicates, whatever the case, accents form or #", () => {
    const library = addTag(EMPTY, "Café");
    expect(addTag(library, "#cafe\u0301")).toBe(library);
    expect(addTag(library, " ")).toBe(library);
    expect(findTag(library.tags, "CAFÉ")).toBe("Café");
    const tagged = tagNote(note("a"), "Café");
    expect(tagNote(tagged, "café")).toBe(tagged);
    expect(untagNote(tagged, "Café").tags).toEqual([]);
  });

  it("removes a deleted tag from every note", () => {
    const notes = [note("a", { tags: ["x", "y"] }), note("b", { tags: ["y"] })];
    const next = deleteTag({ notes, library: { folders: [], tags: ["x", "y"] } }, "x");
    expect(next.notes.map((n) => n.tags)).toEqual([["y"], ["y"]]);
    expect(next.library.tags).toEqual(["y"]);
  });
});

describe("loadLibrary", () => {
  it("leaves notes from before this feature alone", () => {
    const notes = [note("a")];
    expect(loadLibrary(notes, null)).toEqual({ notes, library: EMPTY });
  });

  it("round-trips through JSON", () => {
    const state = {
      notes: [note("a", { pinned: true, favorite: true, folderId: "f_1", tags: ["x"] })],
      library: { folders: [{ id: "f_1", name: "Work" }], tags: ["unused", "x"] },
    };
    const { notes, library } = JSON.parse(JSON.stringify(state));
    expect(loadLibrary(notes, library)).toEqual(state);
  });

  it("repairs missing folders, unknown tags and malformed data", () => {
    const { notes, library } = loadLibrary(
      [note("a", { folderId: "gone", tags: ["Work", "work", 5], pinned: "yes" }), note("b", { tags: "x" })],
      { folders: [null, { id: "f_1" }, { id: "f_2", name: "Ok" }], tags: { a: 1 } });
    expect(notes).toEqual([note("a", { tags: ["Work"] }), note("b")]);
    expect(library).toEqual({ folders: [{ id: "f_2", name: "Ok" }], tags: ["Work"] });
  });
});

describe("trash", () => {
  const library = addFolder(addTag(EMPTY, "js"), "f1", "Work");
  const filed = note("a", { folderId: "f1", tags: ["js"], pinned: true, favorite: true });

  it("restores a note exactly as it was", () => {
    const trashed = trashNote(filed, library, 50);
    expect(trashed).toEqual({ ...filed, deletedAt: 50, deletedFrom: "Work" });
    expect(trashNote(trashed, library, 99)).toBe(trashed);
    expect(restoreNote(trashed, library)).toEqual({ note: filed, folder: "Work", missing: null });
  });

  it("restores to a folder of the same name, or to Unfiled", () => {
    const state = deleteFolder({ notes: [trashNote(filed, library, 50)], library }, "f1");
    const gone = restoreNote(state.notes[0], state.library);
    expect(gone).toMatchObject({ folder: null, missing: "Work" });
    expect(gone.note).not.toHaveProperty("folderId");
    expect(restoreNote(state.notes[0], addFolder(state.library, "f2", "work"))).toMatchObject({ note: { folderId: "f2" }, folder: "work", missing: null });
    expect(restoreNote(trashNote(note("b"), library, 1), library)).toMatchObject({ folder: null, missing: null });
  });

  it("shows deleted notes only in the Trash, in lists, counts and search", () => {
    const notes = [filed, trashNote({ ...filed, id: "x" }, library, 5), trashNote({ ...filed, id: "y" }, library, 9)];
    for (const view of ["all", "favorites", "f1"]) expect(ids(selectNotes(notes, view))).toEqual(["a"]);
    expect(ids(searchNotes(selectNotes(notes, "all", "js"), ["note"]))).toEqual(["a"]);
    expect(ids(arrangeTrash(selectNotes(notes, "trash")))).toEqual(["y", "x"]);
    const { views, tags } = countNotes(notes, "all");
    expect([views.get("all"), views.get("favorites"), views.get("f1"), views.get("trash"), tags.get("js")]).toEqual([1, 1, 1, 2, 1]);
  });

  it("ignores a damaged deletion date rather than hiding the note", () => {
    const { notes } = loadLibrary([{ ...note("a"), deletedAt: "soon", deletedFrom: 3 }, { ...note("b"), deletedAt: 7, deletedFrom: "Work" }], EMPTY);
    expect(notes[0]).toEqual(note("a"));
    expect(notes[1]).toMatchObject({ deletedAt: 7, deletedFrom: "Work" });
  });
});
