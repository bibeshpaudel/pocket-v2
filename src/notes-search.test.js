import { describe, it, expect } from "vitest";
import { normalizeQuery, queryTerms, searchNotes, searchTitles, excerpt, highlight } from "./notes-search.js";
import { normalizeNote, setContent } from "./notes-title.js";

const note = (id, content, title) => normalizeNote({ id, content, title });
const terms = (query) => queryTerms(normalizeQuery(query));
const find = (notes, query) => searchNotes(notes, terms(query)).map((n) => n.id);
const marked = (text, query) => highlight(text, terms(query)).map((r) => (r.match ? `[${r.text}]` : r.text)).join("");

describe("searchNotes", () => {
  const notes = [
    note("a", "Buy milk\nand   some\tbread", "Groceries"),
    note("b", "Release plan\n" + "filler ".repeat(5000) + "Kubernetes rollout"),
    note("c", ""),
  ];

  it("matches titles and full contents, ignoring case", () => {
    expect(find(notes, "GROCER")).toEqual(["a"]);
    expect(find(notes, "kubernetes")).toEqual(["b"]);
    expect(find(notes, "untitled")).toEqual(["c"]);
    expect(find(notes, "zebra")).toEqual([]);
  });

  it("needs every keyword, in any order and across title and content", () => {
    expect(find(notes, "bread groceries")).toEqual(["a"]);
    expect(find(notes, "bread kubernetes")).toEqual([]);
  });

  it("ignores extra whitespace; a blank query returns everything", () => {
    expect(find(notes, "  some \n  bread ")).toEqual(["a"]);
    expect(searchNotes(notes, terms(" \t "))).toBe(notes);
  });

  it("takes punctuation literally", () => {
    expect(find([note("x", "cost (a+b)* $5"), note("y", "aab")], "(a+b)*")).toEqual(["x"]);
  });

  it("matches composed and decomposed accents, İ and final sigma", () => {
    expect(find([note("x", "Cafe\u0301")], "CAFÉ")).toEqual(["x"]);
    expect(find([note("x", "İstanbul")], "istanbul")).toEqual(["x"]);
    expect(find([note("x", "ΟΔΟΣ")], "οδοσ")).toEqual(["x"]);
  });

  it("matches tags, with or without #, alongside other keywords", () => {
    const tagged = [{ ...notes[0], tags: ["To Do", "Errands"] }, notes[1]];
    expect(find(tagged, "errands")).toEqual(["a"]);
    expect(find(tagged, "#to do milk")).toEqual(["a"]);
    expect(find(tagged, "#milk")).toEqual([]);
  });

  it("sees edits", () => {
    expect(find([setContent(notes[2], "zebra")], "zebra")).toEqual(["c"]);
  });
});

describe("excerpt", () => {
  it("shows the text around a match deep in the note, on one line", () => {
    const n = note("a", "Intro\n" + "word ".repeat(500) + "the\n\n secret   code " + "tail ".repeat(100));
    const text = excerpt(n, terms("SECRET"));
    expect(text).toMatch(/^…word .*the secret code tail .*…$/);
    expect(text.length).toBeLessThan(200);
  });

  it("is empty when the title already shows every keyword", () => {
    expect(excerpt(note("a", "Intro\nmore"), terms("intro"))).toBe("");
  });

  it("never splits a surrogate pair", () => {
    const n = note("a", "😀".repeat(100) + "x" + "😀".repeat(200), "T");
    expect(excerpt(n, terms("x")).isWellFormed?.() ?? true).toBe(true);
    expect(excerpt(note("a", "a" + "😀".repeat(100) + "x" + "a" + "😀".repeat(200), "T"), terms("x")).isWellFormed?.() ?? true).toBe(true);
  });
});

describe("highlight", () => {
  it("marks every occurrence in its original case", () => {
    expect(marked("Milk, milk and MILKshake", "milk")).toBe("[Milk], [milk] and [MILK]shake");
  });

  it("merges overlapping keywords", () => {
    expect(marked("understand", "under derst")).toBe("[underst]and");
  });

  it("keeps positions right after characters whose case mapping changes length", () => {
    expect(marked("İİİ needle", "needle")).toBe("İİİ [needle]");
  });

  it("returns plain text when there is nothing to mark", () => {
    expect(highlight("abc", [])).toEqual([{ text: "abc", match: false }]);
    expect(highlight("", ["a"])).toEqual([]);
  });
});

describe("searchTitles", () => {
  it("looks at titles only, with those starting with the query first", () => {
    const notes = [note("a", "react", "Other"), note("b", "", "Why React"), note("c", "", "React Hooks"), note("d", "Reaction times\nmore")];
    const titles = (q) => searchTitles(notes, normalizeQuery(q)).map((n) => n.id);
    expect(titles("REACT")).toEqual(["c", "d", "b"]);
    expect(titles("hooks react")).toEqual(["c"]);
    expect(titles("")).toEqual(["a", "b", "c", "d"]);
    expect(titles("nothing")).toEqual([]);
  });
});
