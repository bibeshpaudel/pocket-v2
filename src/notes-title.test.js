import { describe, it, expect } from "vitest";
import {
  TITLE_MAX, UNTITLED, generateTitle, normalizeNote, setContent, setTitle, displayTitle,
} from "./notes-title.js";

describe("generateTitle", () => {
  it("takes the first meaningful sentence", () => {
    expect(generateTitle("Buy milk. Then call Sam.")).toBe("Buy milk");
    expect(generateTitle("Did it ship? Not yet.")).toBe("Did it ship?");
    expect(generateTitle("\n\n---\n```js\n## Release plan\nDetails")).toBe("Release plan");
  });

  it("collapses whitespace and strips Markdown decoration", () => {
    expect(generateTitle("  \t Hello \u00a0  **big**\t world  \r\nmore")).toBe("Hello big world");
    expect(generateTitle("- [ ] Fix [the bug](https://x.test) in `app`")).toBe("Fix the bug in app");
    expect(generateTitle("> 1. Quoted item")).toBe("Quoted item");
  });

  it("does not split on abbreviations, initials, versions or URLs", () => {
    expect(generateTitle("Ask Dr. J. Rao about v1.2, e.g. the site a.com today. Bye"))
      .toBe("Ask Dr. J. Rao about v1.2, e.g. the site a.com today");
  });

  it("keeps lists to one line but rejoins hard-wrapped sentences", () => {
    expect(generateTitle("Shopping list\nmilk\neggs")).toBe("Shopping list");
    expect(generateTitle("The quarterly report needs a new summary\nbefore Friday. Rest."))
      .toBe("The quarterly report needs a new summary before Friday");
  });

  it("truncates long sentences between words, within the limit", () => {
    const title = generateTitle("alpha bravo charlie delta echo foxtrot golf hotel india juliett kilo lima");
    expect(title).toBe("alpha bravo charlie delta echo foxtrot golf hotel india…");
    expect(Array.from(title).length).toBeLessThanOrEqual(TITLE_MAX);
  });

  it("hard-cuts unbroken text without splitting a surrogate pair", () => {
    expect(generateTitle("x".repeat(200))).toBe("x".repeat(59) + "…");
    expect(generateTitle("😀".repeat(100))).toBe("😀".repeat(59) + "…");
    expect(generateTitle("y".repeat(60))).toBe("y".repeat(60));
  });

  it("falls back for empty or punctuation-only content", () => {
    for (const c of ["", "   \n\t ", "---\n***", undefined]) expect(generateTitle(c)).toBe(UNTITLED);
  });
});

describe("note records", () => {
  it("migrates the old text-only shape", () => {
    expect(normalizeNote({ id: "a", text: "Old note.\nBody", updatedAt: 5 })).toEqual(
      { id: "a", content: "Old note.\nBody", title: "Old note", titleManuallyEdited: false, updatedAt: 5 });
    expect(normalizeNote({ id: "b", text: "" }).title).toBe(UNTITLED);
  });

  it("never overwrites a manual title", () => {
    const note = setTitle(normalizeNote({ id: "a", content: "First" }), "Mine");
    expect(setContent(note, "Second").title).toBe("Mine");
    expect(normalizeNote(note)).toEqual(note);
    expect(normalizeNote({ id: "c", title: "Unflagged", content: "x" }).title).toBe("Unflagged");
  });

  it("follows content until a title is typed, and again once it is cleared", () => {
    let note = setContent(normalizeNote({ id: "a" }), "Draft one");
    expect(note.title).toBe("Draft one");
    note = setTitle(setTitle(note, "Custom"), "");
    expect(note.titleManuallyEdited).toBe(false);
    expect(displayTitle(note)).toBe("Draft one");
    expect(setContent(note, "Draft two").title).toBe("Draft two");
  });
});
