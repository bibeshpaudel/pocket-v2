import { describe, it, expect } from "vitest";
import { getSchema } from "@tiptap/core";
import { extensions } from "./notes-extensions.js";
import { noteDoc, normalizeUrl, setDoc, textToDoc } from "./notes-doc.js";
import { normalizeNote, setTitle } from "./notes-title.js";
import { restoreNote, tagNote, trashNote } from "./notes-library.js";
import { copyOf, sameNote } from "./notes-merge.js";
import {
  backlinks, createLinkIndexer, linkExcerpt, linksOf, noteHref, noteIdOf, outgoingLinks, relatedNotes, targetStatus,
} from "./notes-links.js";

const LIBRARY = { folders: [], tags: [] };
const text = (t, href) => ({ type: "text", text: t, ...(href ? { marks: [{ type: "link", attrs: { href } }] } : {}) });
const p = (...content) => ({ type: "paragraph", content });
const doc = (...content) => ({ type: "doc", content });
const write = (note, ...targets) => setDoc(note, doc(p(text("Note " + note.id)), ...targets.map((t) => p(text("see "), text(t, noteHref(t))))));
const note = (id, ...targets) => write(normalizeNote({ id, content: "", updatedAt: 1 }), ...targets);
const trash = (n) => trashNote(n, LIBRARY, 5);
const indexOf = (...notes) => createLinkIndexer()(notes);

describe("link addresses", () => {
  it("round-trips any id", () => {
    for (const id of ["n_mb1x_ab12c", "legacy_3", "a b/c?d#e%", "नोट"]) expect(noteIdOf(noteHref(id))).toBe(id);
  });
  it("ignores everything else", () => {
    for (const href of ["https://example.com/#note/a", "#other", "#note/", "#note/%", "note/a", "", null, undefined, 3]) {
      expect(noteIdOf(href)).toBe(null);
    }
  });
  it("is allowed by the editor schema, and survives saving, but isn't an external URL", () => {
    const schema = getSchema(extensions);
    const saved = JSON.parse(JSON.stringify(note("a", "b")));
    const parsed = schema.nodeFromJSON(noteDoc(saved));
    parsed.check();
    const reopened = setDoc(saved, JSON.parse(JSON.stringify(parsed.toJSON())));
    expect(linksOf(reopened)).toEqual(["b"]);
    expect(normalizeUrl(noteHref("b"))).toBe("");
  });
  it("counts as a change worth saving, even when the text stays the same", () => {
    const plain = setDoc(note("a"), doc(p(text("word"))));
    expect(sameNote(plain, setDoc(plain, doc(p(text("word", noteHref("b"))))))).toBe(false);
  });
});

describe("linksOf", () => {
  it("finds links anywhere, once each and in order, and ignores external ones", () => {
    const n = setDoc(note("a"), doc(
      p(text("x", noteHref("c")), text("web", "https://example.com"), text("mail", "mailto:a@b.co")),
      { type: "bulletList", content: [{ type: "listItem", content: [p(text("y", noteHref("b")))] }] },
      { type: "blockquote", content: [p(text("again", noteHref("c")))] },
    ));
    expect(linksOf(n)).toEqual(["c", "b"]);
  });
  it("leaves out a link to the note itself, also in a copy that shares the document", () => {
    const n = note("a", "a", "b");
    expect(linksOf(n)).toEqual(["b"]);
    expect(linksOf(copyOf(n, "copy"))).toEqual(["a", "b"]);
  });
  it("is empty for plain notes and for a document that no longer matches the text", () => {
    expect(linksOf(normalizeNote({ id: "a", content: "#note/b" }))).toEqual([]);
    const n = note("a", "b");
    expect(linksOf(n)).toEqual(["b"]);
    expect(linksOf({ ...n, content: "rewritten" })).toEqual([]);
    expect(linksOf(n)).toEqual(["b"]);
  });
});

describe("the index", () => {
  it("has incoming and outgoing links", () => {
    const index = indexOf(note("a", "b", "c"), note("b", "c"), note("c"), note("d"));
    expect(outgoingLinks(index, "a")).toEqual(["b", "c"]);
    expect(outgoingLinks(index, "c")).toEqual([]);
    expect(backlinks(index, "c")).toEqual(["a", "b"]);
    expect(backlinks(index, "a")).toEqual([]);
    expect(outgoingLinks(index, "nope")).toEqual([]);
  });
  it("tells missing and trashed targets apart", () => {
    const index = indexOf(note("a", "b", "gone", "old"), note("b"), trash(note("old", "b")));
    expect(["b", "old", "gone"].map((id) => targetStatus(index, id))).toEqual(["live", "trashed", "missing"]);
    expect(backlinks(index, "old")).toEqual(["a"]);
    expect(backlinks(index, "b")).toEqual(["a"]); // not from the Trash
  });
  it("finds orphans: no link to or from another note outside the Trash", () => {
    const index = indexOf(note("a", "b"), note("b"), note("alone"), note("self", "self"),
      note("broken", "gone"), note("past", "old"), trash(note("old", "alone")));
    expect([...index.orphans].sort()).toEqual(["alone", "broken", "past", "self"]);
  });
  it("follows edits, the Trash and permanent deletion", () => {
    const build = createLinkIndexer();
    const a = note("a", "b"), b = note("b"), c = note("c");
    expect(backlinks(build([a, b, c]), "b")).toEqual(["a"]);
    expect(backlinks(build([write(a, "c"), b, c]), "b")).toEqual([]);
    expect(backlinks(build([write(a, "c"), b, c]), "c")).toEqual(["a"]);
    expect(backlinks(build([trash(a), b, c]), "b")).toEqual([]);
    expect(backlinks(build([restoreNote(trash(a), LIBRARY).note, b, c]), "b")).toEqual(["a"]);
    const purged = build([a, c]);
    expect(targetStatus(purged, "b")).toBe("missing");
    expect(purged.orphans.has("a")).toBe(true);
    expect(backlinks(build([b, c]), "b")).toEqual([]);
  });
  it("is not affected by renaming the target", () => {
    const index = indexOf(note("a", "b"), setTitle(note("b"), "Another name"));
    expect(backlinks(index, "b")).toEqual(["a"]);
  });
  it("stays the same object until a relationship changes", () => {
    const build = createLinkIndexer();
    const a = note("a", "b"), b = note("b");
    const index = build([a, b]);
    const edited = setDoc(a, doc(...a.doc.content, p(text("more"))));
    expect(build([b, edited])).toBe(index);
    expect(build([tagNote(edited, "x"), { ...b, pinned: true }])).toBe(index);
    expect(build([edited, trash(b)])).not.toBe(index);
    expect(build([a, note("z")])).not.toBe(build([a, b]));
  });
});

describe("relatedNotes", () => {
  it("puts linked notes before notes that share tags", () => {
    const tagged = (n, ...tags) => tags.reduce(tagNote, n);
    const notes = [
      tagged(note("a", "out", "both"), "x", "y"), tagged(note("two"), "x", "y"), tagged(note("one"), "y", "z"),
      note("out"), note("in", "a"), note("both", "a"), tagged(note("none"), "z"), trash(tagged(note("old", "a"), "x")),
    ];
    const related = relatedNotes(notes, indexOf(...notes), "a");
    expect(related.map((r) => r.note.id)).toEqual(["both", "out", "in", "two", "one"]);
    expect(related[4]).toMatchObject({ linksTo: false, linkedFrom: false, tags: ["y"] });
    expect(relatedNotes(notes, indexOf(...notes), "none").map((r) => r.note.id)).toEqual(["one"]);
    expect(relatedNotes(notes, indexOf(...notes), "nope")).toEqual([]);
  });
});

describe("linkExcerpt", () => {
  it("shows the text around the link", () => {
    expect(linkExcerpt(note("a", "b"), "b")).toBe("see b");
    const long = setDoc(note("a"), doc(p(text("w ".repeat(60)), text("LINK", noteHref("b")), text(" z".repeat(200)))));
    expect(linkExcerpt(long, "b")).toMatch(/^….{30,}LINK.*…$/);
    expect(linkExcerpt(note("a"), "b")).toBe("");
    expect(linkExcerpt({ ...note("a"), doc: textToDoc("x") }, "b")).toBe("");
  });
});
