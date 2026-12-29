import { describe, it, expect } from "vitest";
import { marked } from "marked";
import { createSlugger, buildTree, locateHeadings, buildToc, tocEdit } from "./markdown-outline.js";

function parse(md) {
  const tokens = marked.lexer(md);
  const { toc } = locateHeadings(tokens, md);
  const slug = createSlugger();
  const headings = [];
  marked.walkTokens(tokens, (t) => {
    if (t.type === "heading") headings.push({ level: t.depth, text: t.text, label: t.text, id: slug(t.text), line: t.line, inToc: !!t.inToc });
  });
  return { headings, toc };
}

const insert = (md) => {
  const { headings, toc } = parse(md);
  const e = tocEdit(md, headings, toc);
  return md.slice(0, e.from) + e.insert + md.slice(e.to);
};

describe("createSlugger", () => {
  it("slugs like GitHub and numbers duplicates", () => {
    const slug = createSlugger(["taken"]);
    expect(["Hello, World!", "Hello World", "hello-world-1", "Über café", "!!!", "Taken"].map(slug))
      .toEqual(["hello-world", "hello-world-1", "hello-world-1-1", "über-café", "section", "taken-1"]);
  });
});

describe("buildTree", () => {
  it("nests by level, including skipped levels", () => {
    const tree = buildTree([{ level: 2 }, { level: 4 }, { level: 3 }, { level: 1 }]);
    expect(tree).toHaveLength(2);
    expect(tree[0].children.map((c) => c.level)).toEqual([4, 3]);
  });
});

describe("locateHeadings", () => {
  it("finds lines and ignores code, comments and fences", () => {
    const md = "# A\n\n```\n# not\n## B\n```\n\n<!--\n## B\n-->\n\n## B\n\nSetext\n---\n\n> ## Quoted\n\n- item\n\n  ### In list\n";
    expect(parse(md).headings.map((h) => [h.text, h.line])).toEqual([
      ["A", 0], ["B", 11], ["Setext", 13], ["Quoted", 16], ["In list", 20],
    ]);
  });
});

describe("table of contents", () => {
  it("indents by hierarchy", () => {
    const { headings } = parse("## A\n\n#### B\n\n## C\n");
    expect(buildToc(headings)).toContain("- [A](#a)\n  - [B](#b)\n- [C](#c)");
  });

  it("goes under the title, and regenerating changes nothing", () => {
    const once = insert("# Title\n\nIntro\n\n## One\n\n## One\n");
    expect(once).toBe("# Title\n\n<!-- toc -->\n\n## Table of Contents\n\n- [One](#one)\n- [One](#one-1)\n\n<!-- /toc -->\n\nIntro\n\n## One\n\n## One\n");
    expect(insert(once)).toBe(once);
  });

  it("goes at the top without a title, keeping several H1s", () => {
    const out = insert("# One\n\n# Two\n");
    expect(out).toMatch(/^<!-- toc -->[\s\S]*<!-- \/toc -->\n\n# One\n/);
    expect(out).toContain("- [One](#one)\n- [Two](#two)");
  });

  it("picks up new headings", () => {
    const once = insert("## One\n");
    expect(insert(once + "\n## Two\n")).toContain("- [One](#one)\n- [Two](#two)\n");
  });

  it("ignores markers inside code", () => {
    expect(parse("```\n<!-- toc -->\n<!-- /toc -->\n```\n").toc).toBeNull();
  });
});
