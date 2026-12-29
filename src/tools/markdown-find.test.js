import { describe, it, expect } from "vitest";
import { findMatches, matchFrom, replaceMatch, replaceAllMatches } from "./markdown-find.js";

const found = (text, query, options) =>
  findMatches(text, query, options).matches.map((m) => text.slice(m.start, m.end));
const applyEdit = (text, e) => text.slice(0, e.from) + e.insert + text.slice(e.to);
const replaceAll = (text, query, replacement, options) =>
  applyEdit(text, replaceAllMatches(text, findMatches(text, query, options).matches, replacement, options));

describe("findMatches", () => {
  it("ignores case unless asked", () => {
    expect(found("Foo foo FOO", "foo")).toEqual(["Foo", "foo", "FOO"]);
    expect(found("Foo foo FOO", "foo", { caseSensitive: true })).toEqual(["foo"]);
  });
  it("treats plain queries literally", () => {
    expect(found("a.b axb (c) **d**", "a.b")).toEqual(["a.b"]);
    expect(found("a.b axb (c) **d**", "**")).toEqual(["**", "**"]);
    expect(found("x\\y [z]", "\\")).toEqual(["\\"]);
  });
  it("matches whole words only, including non-ASCII letters", () => {
    expect(findMatches("cat concat cats cat_ cat.", "cat", { wholeWord: true }).matches.map((m) => m.start)).toEqual([0, 21]);
    expect(found("né néo", "né", { wholeWord: true })).toHaveLength(1);
  });
  it("still finds punctuation queries beside words with whole word on", () => {
    expect(found("f(x) end**", "(x)", { wholeWord: true })).toEqual(["(x)"]);
    expect(found("f(x) end**", "**", { wholeWord: true })).toEqual(["**"]);
  });
  it("supports regular expressions with line anchors", () => {
    expect(found("# a\n## b\nc #", "^#+ \\w", { regex: true })).toEqual(["# a", "## b"]);
    expect(found("# a - b", "\\#|\\-", { regex: true })).toEqual(["#", "-"]);
  });
  it("skips empty matches", () => {
    expect(found("baaa", "a*", { regex: true })).toEqual(["aaa"]);
    expect(found("abc", "^", { regex: true })).toEqual([]);
  });
  it("reports invalid patterns", () => {
    expect(findMatches("abc", "(", { regex: true }).error).toBe("Invalid pattern");
    expect(findMatches("abc", "a)(b", { regex: true, wholeWord: true }).error).toBe("Invalid pattern");
    expect(findMatches("abc", "(").error).toBeNull();
  });
  it("finds nothing for an empty query", () => {
    expect(findMatches("abc", "").matches).toEqual([]);
  });
});

describe("matchFrom", () => {
  const { matches } = findMatches("a a a", "a");
  it("picks the next match at or after a position, wrapping", () => {
    expect(matchFrom(matches, 0)).toBe(0);
    expect(matchFrom(matches, 1)).toBe(1);
    expect(matchFrom(matches, 5)).toBe(0);
    expect(matchFrom([], 0)).toBe(-1);
  });
});

describe("replacing", () => {
  it("replaces one match and leaves the rest of the document alone", () => {
    const text = "one two one";
    const edit = replaceMatch(findMatches(text, "one").matches[1], "1");
    expect(applyEdit(text, edit)).toBe("one two 1");
    expect(edit.end).toBe(9);
  });
  it("replaces all as one edit spanning only the matched range", () => {
    const text = "keep x mid x keep";
    const edit = replaceAllMatches(text, findMatches(text, "x").matches, "yy");
    expect([edit.from, edit.to]).toEqual([5, 12]);
    expect(applyEdit(text, edit)).toBe("keep yy mid yy keep");
  });
  it("inserts plain replacements as typed", () => {
    expect(replaceAll("a a", "a", "$1\\n$&")).toBe("$1\\n$& $1\\n$&");
  });
  it("expands groups and escapes in regex mode", () => {
    expect(replaceAll("john smith", "(\\w+) (\\w+)", "$2, $1", { regex: true })).toBe("smith, john");
    expect(replaceAll("ab", "(?<first>a)", "$<first>$<first>", { regex: true })).toBe("aab");
    expect(replaceAll("ab", "(a)", "$12|$&|$$|$9\\n", { regex: true })).toBe("a2|a|$|$9\nb");
  });
  it("returns no edit when nothing matches", () => {
    expect(replaceAllMatches("abc", [], "x")).toBeNull();
  });
});
