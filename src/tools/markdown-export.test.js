import { describe, it, expect } from "vitest";
import katex from "katex";
import { safeFilename, resolveTokens } from "./markdown-export.js";
import { mathToOmml, mathToHtml } from "./markdown-math.js";

// KaTeX's MathML as the minimal DOM the converters read.
function mathml(tex, displayMode = false) {
  const src = katex.renderToString(tex, { output: "mathml", displayMode }).match(/<math[\s\S]*<\/math>/)[0];
  const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const node = (localName, attrs = {}) => ({
    nodeType: 1, localName, childNodes: [], getAttribute: (k) => attrs[k] ?? null,
    get textContent() { return this.childNodes.map((c) => c.textContent).join(""); },
  });
  const top = node("root");
  const stack = [top];
  for (const [, close, tag, attrs, self, text] of src.matchAll(/<(\/?)([\w-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    const parent = stack[stack.length - 1];
    if (text) parent.childNodes.push({ nodeType: 3, childNodes: [], textContent: decode(text) });
    else if (close) stack.pop();
    else {
      const el = node(tag, Object.fromEntries(Array.from(attrs.matchAll(/([\w-]+)="([^"]*)"/g), (m) => [m[1], decode(m[2])])));
      parent.childNodes.push(el);
      if (!self) stack.push(el);
    }
  }
  return top.childNodes[0];
}

function expectBalanced(xml) {
  const stack = [];
  for (const [, close, tag, self] of xml.matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (close) expect(stack.pop()).toBe(tag);
    else if (!self) stack.push(tag);
  }
  expect(stack).toEqual([]);
}

describe("safeFilename", () => {
  it("keeps readable titles, including non-Latin ones", () => {
    expect(safeFilename("Release Notes 2.0")).toBe("Release Notes 2.0");
    expect(safeFilename("設計書 – नेपाल")).toBe("設計書 – नेपाल");
  });
  it("removes characters file systems reject", () => {
    expect(safeFilename('a/b\\c: "d" <e>|f?*')).toBe("a b c d e f");
    expect(safeFilename("../../etc/passwd")).toBe("etc passwd");
    expect(safeFilename("line\nbreak\u202E")).toBe("line break");
  });
  it("handles reserved, blank and very long names", () => {
    expect(safeFilename("CON")).toBe("_CON");
    expect(safeFilename("Console")).toBe("Console");
    expect(safeFilename(" ... ")).toBe("Untitled");
    expect(safeFilename(undefined)).toBe("Untitled");
    expect([...safeFilename("😀".repeat(200))]).toHaveLength(80);
  });
});

describe("resolveTokens", () => {
  it("follows tokens that point at other tokens", () => {
    expect(resolveTokens("a{color:var(--x)}", { "--x": "var(--y)", "--y": "#111" })).toBe("a{color:#111}");
  });
  it("survives unknown and circular tokens", () => {
    expect(resolveTokens("var(--nope)", {})).toBe("initial");
    expect(() => resolveTokens("var(--a)", { "--a": "var(--b)", "--b": "var(--a)" })).not.toThrow();
  });
});

describe("mathToOmml", () => {
  it.each([
    ["\\frac{a}{b}", "<m:f>"], ["\\sqrt{x}", "<m:rad>"], ["\\sqrt[3]{x}", "<m:deg><m:r>"], ["x_i^2", "<m:sSubSup>"],
    ["\\vec{v}", "<m:acc>"], ["\\overline{ab}", "<m:bar>"], ["\\lim_{x \\to 0} f(x)", "<m:limLow>"],
    ["\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}", "<m:m>"], ["\\left( \\frac{a}{b} \\right)", "<m:d>"],
    ["a < b \\text{ \\& c}", "&lt;"],
  ])("%s → well-formed %s", (tex, part) => {
    const xml = mathToOmml(mathml(tex, true), "112233");
    expect(xml).toContain(part);
    expectBalanced(xml);
  });
  it("gives stretchy brackets a math font", () => {
    expect(mathToOmml(mathml("\\left( \\frac{a}{b} \\right)"))).toMatch(/<m:endChr m:val="\)"\/><m:grow m:val="1"\/><m:ctrlPr><w:rPr><w:rFonts w:ascii="Cambria Math"/);
  });
  it("puts the operand inside sums and integrals, stopping at the relation", () => {
    const xml = mathToOmml(mathml("\\sum_{n=1}^{\\infty} a = b", true));
    expect(xml).toContain('<m:chr m:val="∑"/><m:limLoc m:val="undOvr"/>');
    const operand = xml.slice(xml.lastIndexOf("<m:e>"), xml.indexOf("</m:nary>"));
    expect(operand).toContain(">a<");
    expect(operand).not.toContain(">=<");
  });
});

describe("mathToHtml", () => {
  it.each([
    ["E = mc^2", "<i>E</i> = <i>m</i><i>c</i><sup>2</sup>"],
    ["\\frac{a+b}{2}", "(<i>a</i> + <i>b</i>)/2"],
    ["e^{-x}", "<i>e</i><sup>−<i>x</i></sup>"],
    ["a < b", "<i>a</i> &lt; <i>b</i>"],
  ])("%s", (tex, html) => expect(mathToHtml(mathml(tex))).toBe(html));
});
