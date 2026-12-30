import { describe, it, expect } from "vitest";
import { getSchema } from "@tiptap/core";
import { extensions } from "./notes-extensions.js";
import { textToDoc, docToText, noteDoc, setDoc, normalizeUrl } from "./notes-doc.js";
import { normalizeNote } from "./notes-title.js";

const schema = getSchema(extensions);
const text = (t, ...marks) => ({ type: "text", text: t, ...(marks.length ? { marks } : {}) });
const node = (type, content, attrs) => ({ type, ...(attrs ? { attrs } : {}), content });
const p = (...content) => node("paragraph", content);

describe("plain-text notes", () => {
  it("keeps every character, including blank lines, indentation and Markdown", () => {
    const old = "Title\n\n  indented\t**not bold** __init__\n- not a list\n<b>tag</b>\n";
    const doc = textToDoc(old);
    schema.nodeFromJSON(doc).check();
    expect(docToText(doc)).toBe(old);
    expect(docToText(textToDoc("a\r\nb\rc"))).toBe("a\nb\nc");
    expect(docToText(textToDoc(""))).toBe("");
  });

  it("opens an old note without adding a document to it", () => {
    const note = normalizeNote({ id: "a", text: "Old\nnote", updatedAt: 1 });
    expect(noteDoc(note)).toEqual(textToDoc("Old\nnote"));
    expect("doc" in note).toBe(false);
  });
});

describe("rich notes", () => {
  const doc = node("doc", [
    node("heading", [text("Plan")], { level: 1 }),
    p(text("b", { type: "bold" }), text("i", { type: "italic" }), text("u", { type: "underline" }),
      text("s", { type: "strike" }), text("c", { type: "code" }),
      text("link", { type: "link", attrs: { href: "https://example.com" } })),
    node("bulletList", [node("listItem", [p(text("one"))])]),
    node("orderedList", [node("listItem", [p(text("two"))])]),
    node("taskList", [node("taskItem", [p(text("done"))], { checked: true })]),
    node("blockquote", [p(text("quote"))]),
    { type: "horizontalRule" },
    node("codeBlock", [text("x = 1\ny = 2")]),
    p(text("first"), { type: "hardBreak" }, text("second")),
  ]);

  it("survives saving and reopening with its formatting", () => {
    const saved = setDoc(normalizeNote({ id: "a" }), doc);
    const reopened = normalizeNote(JSON.parse(JSON.stringify(saved)));
    expect(noteDoc(reopened)).toEqual(doc);
    const parsed = schema.nodeFromJSON(noteDoc(reopened));
    parsed.check();
    expect(schema.nodeFromJSON(parsed.toJSON()).eq(parsed)).toBe(true);
  });

  it("keeps a plain-text copy for titles and previews", () => {
    const note = setDoc(normalizeNote({ id: "a" }), doc);
    expect(note.title).toBe("Plan");
    expect(note.content).toBe("Plan\nbiuscl" + "ink\none\ntwo\ndone\nquote\n\nx = 1\ny = 2\nfirst\nsecond");
  });

  it("prefers the text when the stored document no longer matches it", () => {
    const stale = { ...setDoc(normalizeNote({ id: "a" }), doc), content: "Rewritten" };
    expect(noteDoc(stale)).toEqual(textToDoc("Rewritten"));
  });
});

describe("normalizeUrl", () => {
  it("completes what people type", () => {
    expect(normalizeUrl("example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(normalizeUrl("localhost:3000")).toBe("https://localhost:3000");
    expect(normalizeUrl("me@example.com")).toBe("mailto:me@example.com");
    expect(normalizeUrl(" http://x.test ")).toBe("http://x.test");
  });

  it("rejects scripts and non-URLs", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "two words", "word", ""]) {
      expect(normalizeUrl(bad)).toBe("");
    }
  });
});
