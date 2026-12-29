import { describe, it, expect } from "vitest";
import {
  toggleInline, toggleHeading, toggleList, toggleQuote, insertRule, setCodeBlock, removeCodeBlock,
  insertTable, insertLink, linkAt, activeFormats,
} from "./markdown-format.js";

// "a [b] c" marks a selection, "a | c" a cursor. Brackets/pipes that are part of the
// Markdown are written as « » (for [ ]) and ¦ (for |).
const real = (s) => s.replace(/«/g, "[").replace(/»/g, "]").replace(/¦/g, "|");
function parse(s) {
  const i = s.search(/[[|]/);
  if (s[i] === "|") return [real(s.slice(0, i) + s.slice(i + 1)), i, i];
  const j = s.indexOf("]", i);
  return [real(s.slice(0, i) + s.slice(i + 1, j) + s.slice(j + 1)), i, j - 1];
}
function run(cmd, s, ...args) {
  const [v, start, end] = parse(s);
  const e = cmd(v, start, end, ...args);
  const out = v.slice(0, e.from) + e.insert + v.slice(e.to);
  return { out, sel: out.slice(e.start, e.end), start: e.start, end: e.end };
}
// Result text with the selection marked the same way.
function show(cmd, s, ...args) {
  const { out, start, end } = run(cmd, s, ...args);
  const enc = (t) => t.replace(/\[/g, "«").replace(/\]/g, "»").replace(/\|/g, "¦");
  return start === end
    ? enc(out.slice(0, start)) + "|" + enc(out.slice(start))
    : enc(out.slice(0, start)) + "[" + enc(out.slice(start, end)) + "]" + enc(out.slice(end));
}

describe("inline formatting", () => {
  it("wraps and unwraps a selection, keeping it selected", () => {
    expect(show(toggleInline, "a [word] b", "bold")).toBe("a **[word]** b");
    expect(show(toggleInline, "a **[word]** b", "bold")).toBe("a [word] b");
    expect(show(toggleInline, "a [**word**] b", "bold")).toBe("a [word] b");
    expect(show(toggleInline, "a [word] b", "strike")).toBe("a ~~[word]~~ b");
    expect(show(toggleInline, "a [word] b", "code")).toBe("a `[word]` b");
  });
  it("keeps surrounding spaces outside the markers", () => {
    expect(show(toggleInline, "a[ word ]b", "bold")).toBe("a[ **word** ]b");
  });
  it("tells bold and italic apart", () => {
    expect(show(toggleInline, "**[x]**", "italic")).toBe("***[x]***");
    expect(show(toggleInline, "***[x]***", "bold")).toBe("*[x]*");
    expect(show(toggleInline, "***[x]***", "italic")).toBe("**[x]**");
    expect(show(toggleInline, "_[x]_", "italic")).toBe("[x]");
  });
  it("inserts and removes empty markers at the cursor", () => {
    expect(show(toggleInline, "a |", "bold")).toBe("a **|**");
    expect(show(toggleInline, "a **|**", "bold")).toBe("a |");
    expect(show(toggleInline, "**|**", "italic")).toBe("***|***");
  });
  it("turns formatting off from a cursor inside it", () => {
    expect(show(toggleInline, "a **bo|ld** c", "bold")).toBe("a bo|ld c");
  });
  it("merges partial overlaps", () => {
    expect(run(toggleInline, "[a **b** c]", "bold").out).toBe("**a b c**");
    expect(run(toggleInline, "**ab[cd** ef]", "bold").out).toBe("**abcd ef**");
  });
  it("applies per line, skipping list markers and blank lines", () => {
    const { out } = run(toggleInline, "[- one\n\n- two]", "bold");
    expect(out).toBe("- **one**\n\n- **two**");
    const [a, b] = [0, out.length];
    const off = toggleInline(out, a, b, "bold");
    expect(out.slice(0, off.from) + off.insert + out.slice(off.to)).toBe("- one\n\n- two");
  });
  it("uses a longer backtick fence when needed", () => {
    expect(run(toggleInline, "[a`b]", "code").out).toBe("`` a`b ``");
  });
});

describe("headings, lists, quotes", () => {
  it("sets, changes and clears a heading", () => {
    expect(show(toggleHeading, "Ti|tle", 2)).toBe("## Ti|tle");
    expect(show(toggleHeading, "## Ti|tle", 4)).toBe("#### Ti|tle");
    expect(show(toggleHeading, "## Ti|tle", 2)).toBe("Ti|tle");
    expect(show(toggleHeading, "|", 1)).toBe("# |");
  });
  it("converts between list types", () => {
    expect(run(toggleList, "[a\nb]", "ul").out).toBe("- a\n- b");
    expect(run(toggleList, "[- a\n- b]", "ol").out).toBe("1. a\n2. b");
    expect(run(toggleList, "[1. a\n2. b]", "task").out).toBe("- [ ] a\n- [ ] b");
    expect(run(toggleList, "[- «x» a]", "task").out).toBe("a");
  });
  it("numbers nested items separately", () => {
    expect(run(toggleList, "[a\n  b\n  c\nd]", "ol").out).toBe("1. a\n  1. b\n  2. c\n2. d");
  });
  it("keeps whole lines selected", () => {
    expect(run(toggleList, "[a\nb]\nc", "ul").sel).toBe("- a\n- b");
  });
  it("ignores a line the selection only reaches at column 0", () => {
    expect(run(toggleList, "[a\n]b", "ul").out).toBe("- a\nb");
  });
  it("adds and removes a quote over blank lines too", () => {
    const on = run(toggleQuote, "[a\n\nb]").out;
    expect(on).toBe("> a\n>\n> b");
    const off = toggleQuote(on, 0, on.length);
    expect(on.slice(0, off.from) + off.insert + on.slice(off.to)).toBe("a\n\nb");
  });
});

describe("blocks", () => {
  it("separates a rule so it can't become a setext heading", () => {
    expect(run(insertRule, "text|").out).toBe("text\n\n---\n");
    expect(run(insertRule, "a|\nb").out).toBe("a\n\n---\n\nb");
  });
  it("wraps a selection in a fenced block with a language", () => {
    const r = run(setCodeBlock, "[const a = 1;]", "js");
    expect(r.out).toBe("```js\nconst a = 1;\n```\n");
    expect(r.sel).toBe("const a = 1;");
  });
  it("puts the cursor inside an empty block", () => {
    expect(show(setCodeBlock, "|", "py")).toBe("```py\n|\n```\n");
  });
  it("changes the language of, and removes, the block around the cursor", () => {
    expect(run(setCodeBlock, "```js\nx|\n```", "ts").out).toBe("```ts\nx\n```");
    expect(run(removeCodeBlock, "```js\nx|\n```").out).toBe("x");
  });
  it("builds a table and selects the first header", () => {
    const r = run(insertTable, "|", 2, 1);
    expect(r.out).toBe("| Column 1 | Column 2 |\n| --- | --- |\n|     |     |\n");
    expect(r.sel).toBe("Column 1");
  });
  it("uses selected text as the first header", () => {
    expect(run(insertTable, "[Name]", 2, 1).sel).toBe("Name");
  });
});

describe("links and images", () => {
  const apply = (fields) => insertLink(0, 0, { image: false, text: "t", title: "", ...fields }).insert;
  it("builds destinations that survive spaces and quotes", () => {
    expect(apply({ url: "https://x.dev" })).toBe("[t](https://x.dev)");
    expect(apply({ url: "a b.png", image: true })).toBe("![t](<a b.png>)");
    expect(apply({ url: "u", title: 'say "hi"' })).toBe('[t](u "say \\"hi\\"")');
    expect(apply({ url: "u", text: "a]b" })).toBe("[a\\]b](u)");
  });
  it("finds the link around the cursor for editing", () => {
    const v = 'see [docs](https://x.dev/a_(b) "T") now';
    expect(linkAt(v, 6, 6)).toMatchObject({ from: 4, image: false, text: "docs", url: "https://x.dev/a_(b)", title: "T" });
    expect(linkAt(v, 1, 1)).toBeNull();
    expect(linkAt("![alt](i.png)", 3, 3)).toMatchObject({ image: true, text: "alt" });
  });
});

describe("active state", () => {
  it("reports the formats at the cursor", () => {
    const v = "## **bold** and _it_";
    expect(activeFormats(v, 6, 6)).toMatchObject({ heading: 2, bold: true, italic: false });
    expect(activeFormats(v, 18, 18)).toMatchObject({ italic: true, bold: false });
    expect(activeFormats("- [ ] a", 7, 7)).toMatchObject({ task: true });
  });
  it("reports only the code block inside a fence", () => {
    const state = activeFormats("```\n**a**\n```", 7, 7);
    expect(state.codeblock).toBeTruthy();
    expect(state.bold).toBeUndefined();
  });
});
