import { describe, it, expect } from "vitest";
import { Marked } from "marked";
import { markedHighlight } from "marked-highlight";
import markedKatex from "marked-katex-extension";
import markedFootnote from "marked-footnote";
import { walkTokens } from "./marked-walk.js";

const DOC = [
  "# Title[^a]", "text **bold _both_** [link](#x) $x^2$", "- one\n- [ ] two\n  - nested",
  "| h | *i* |\n|---|---|\n| `c` | ~~d~~ |", "> quote\n> - in quote", "```js\nconst a = 1;\n```",
  "$$\ny\n$$", "[^a]: note with *emphasis*", "after[^b]", "[^b]: second\n\n    continued",
].join("\n\n");

// The same extensions as markdown-render.js.
function configure() {
  const marked = new Marked(markedHighlight({ highlight: (code) => code.toUpperCase() }));
  marked.use(markedKatex({ throwOnError: false, nonStandard: true }));
  marked.use(markedFootnote());
  return marked;
}

function run(marked) {
  const visited = [];
  marked.use({ walkTokens: (token) => { visited.push(token.type + ":" + (token.raw ?? "")); } });
  return { html: marked.parse(DOC), visited };
}

describe("walkTokens", () => {
  it("visits the same tokens in the same order as Marked, with the same output", () => {
    const library = run(configure());
    const fast = configure();
    fast.walkTokens = walkTokens;
    const ours = run(fast);
    expect(ours.visited.length).toBeGreaterThan(50);
    expect(ours.visited).toEqual(library.visited);
    expect(ours.html).toBe(library.html);
  });
});
