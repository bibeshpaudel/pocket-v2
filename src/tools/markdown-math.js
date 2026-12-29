// Pocket — converts the MathML that KaTeX emits into formats other apps understand:
//   mathToOmml()  native, editable Word equations (Office MathML)
//   mathToHtml()  plain inline HTML (<sup>/<sub>, linear fractions) that survives any paste
// Only reads localName / childNodes / textContent / getAttribute, so it needs no browser.

const NARY = new Set([..."∑∏∐∫∬∭∮∯∰⋃⋂⨁⨂⨀⨄⨆⋁⋀"]);
const RELATIONS = new Set([..."=≠<>≤≥≈≡∼≃≅∝→←↔⇒⇐⇔⟹⟸⟺↦∈∉⊂⊃⊆⊇,;:"]);
const BINARY = new Set([..."+−±∓×÷⋅∗∘∪∩∧∨⊕⊗"]);
const ACCENTS = { "^": "\u0302", "ˆ": "\u0302", "~": "\u0303", "˜": "\u0303", "ˉ": "\u0304", "¯": "\u0304", "‾": "\u0305", "˙": "\u0307", "¨": "\u0308", "˘": "\u0306", "ˇ": "\u030C", "ˊ": "\u0301", "´": "\u0301", "ˋ": "\u0300", "`": "\u0300", "⃗": "\u20D7", "→": "\u20D7" };
const BARS = new Set(["‾", "ˉ", "¯", "_", "―"]);
const GROUPERS = new Set(["⏞", "⏟", "⏠", "⏡"]);
const INVISIBLE = /[\u2061-\u2064\u200B]/g;

const space = (n) => {
  const em = parseFloat(attr(n, "width")) || 0;
  return em >= 1 ? "\u2003".repeat(Math.min(4, Math.round(em))) : em >= 0.25 ? " " : em > 0.1 ? "\u2009" : "";
};

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const kids = (n) => Array.from(n.childNodes).filter((c) => c.nodeType === 1 && c.localName !== "annotation");
const attr = (n, name) => (n.getAttribute && n.getAttribute(name)) || "";
const text = (n) => (n.textContent || "").replace(INVISIBLE, "");

// Look through wrappers with a single child to find the real node.
function core(n) {
  while (n && /^(mrow|mstyle|mpadded|semantics)$/.test(n.localName) && kids(n).length === 1) n = kids(n)[0];
  return n;
}
const isOp = (n, set) => { const c = core(n); return !!c && c.localName === "mo" && set.has(text(c).trim()); };
const isFence = (n) => n.localName === "mo" && attr(n, "fence") === "true";

/* ── Word (OMML) ─────────────────────────────────────────────────────────── */

export function mathToOmml(math, color) {
  const wrPr = `<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/>${color ? `<w:color w:val="${color}"/>` : ""}</w:rPr>`;

  const run = (s, node) => {
    if (!s) return "";
    const variant = node ? attr(node, "mathvariant") : "normal";
    const italic = node && node.localName === "mi" && [...s].length === 1 && variant !== "normal";
    let pr = "";
    if (variant.includes("double-struck")) pr += '<m:scr m:val="double-struck"/>';
    else if (variant.includes("script")) pr += '<m:scr m:val="script"/>';
    else if (variant.includes("fraktur")) pr += '<m:scr m:val="fraktur"/>';
    else if (variant.includes("sans-serif")) pr += '<m:scr m:val="sans-serif"/>';
    else if (variant.includes("monospace")) pr += '<m:scr m:val="monospace"/>';
    const bold = variant.includes("bold");
    const slanted = variant.includes("italic") || (italic && !variant);
    pr += `<m:sty m:val="${bold ? (slanted ? "bi" : "b") : slanted ? "i" : "p"}"/>`;
    return `<m:r><m:rPr>${pr}</m:rPr>${wrPr}<m:t xml:space="preserve">${esc(s)}</m:t></m:r>`;
  };

  const arg = (tag, xml) => `<m:${tag}>${xml}</m:${tag}>`;
  const one = (n) => (n ? seq([n]) : "");

  const nary = (chr, sub, sup, body, stacked) =>
    `<m:nary><m:naryPr><m:chr m:val="${esc(chr)}"/><m:limLoc m:val="${stacked ? "undOvr" : "subSup"}"/>` +
    `<m:subHide m:val="${sub ? 0 : 1}"/><m:supHide m:val="${sup ? 0 : 1}"/></m:naryPr>` +
    arg("sub", one(sub)) + arg("sup", one(sup)) + arg("e", body) + "</m:nary>";

  // ∑/∫ with its limits, or null when `n` isn't one.
  function naryParts(n) {
    const c = core(n);
    if (!c) return null;
    if (c.localName === "mo" && NARY.has(text(c).trim())) return { chr: text(c).trim() };
    const [base, a, b] = kids(c);
    if (!base || !isOp(base, NARY)) return null;
    const chr = text(base).trim();
    if (c.localName === "msub" || c.localName === "munder") return { chr, sub: a, stacked: c.localName === "munder" };
    if (c.localName === "msup" || c.localName === "mover") return { chr, sup: a, stacked: c.localName === "mover" };
    if (c.localName === "msubsup" || c.localName === "munderover") return { chr, sub: a, sup: b, stacked: c.localName === "munderover" };
    return null;
  }

  function seq(nodes) {
    let out = "";
    for (let i = 0; i < nodes.length; i++) {
      const big = naryParts(nodes[i]);
      if (!big) { out += el(nodes[i]); continue; }
      // Word wants the operand inside the operator: take everything up to the next relation.
      let end = i + 1;
      while (end < nodes.length && !isOp(nodes[end], RELATIONS)) end++;
      const body = seq(nodes.slice(i + 1, end));
      // A zero-width space keeps Word from drawing its empty-operand placeholder box.
      out += nary(big.chr, big.sub, big.sup, body || run("\u200B"), big.stacked);
      i = end - 1;
    }
    return out;
  }

  function delimited(open, close, inner) {
    return `<m:d><m:dPr><m:begChr m:val="${esc(open)}"/><m:endChr m:val="${esc(close)}"/><m:grow m:val="1"/></m:dPr>${arg("e", inner)}</m:d>`;
  }

  function el(n) {
    const c = kids(n);
    switch (n.localName) {
      case "mi": case "mn": case "mo": case "ms": case "mtext":
        return run(text(n), n);
      case "mspace":
        return run(space(n));
      case "mphantom": case "annotation":
        return "";
      case "msup": return `<m:sSup>${arg("e", one(c[0]))}${arg("sup", one(c[1]))}</m:sSup>`;
      case "msub": return `<m:sSub>${arg("e", one(c[0]))}${arg("sub", one(c[1]))}</m:sSub>`;
      case "msubsup": return `<m:sSubSup>${arg("e", one(c[0]))}${arg("sub", one(c[1]))}${arg("sup", one(c[2]))}</m:sSubSup>`;
      case "mfrac": {
        const bare = parseFloat(attr(n, "linethickness")) === 0 && attr(n, "linethickness") !== "";
        return `<m:f><m:fPr>${bare ? '<m:type m:val="noBar"/>' : ""}</m:fPr>${arg("num", one(c[0]))}${arg("den", one(c[1]))}</m:f>`;
      }
      case "msqrt": return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${arg("e", seq(c))}</m:rad>`;
      case "mroot": return `<m:rad><m:radPr></m:radPr>${arg("deg", one(c[1]))}${arg("e", one(c[0]))}</m:rad>`;
      case "mover": {
        const mark = text(c[1] || n).trim();
        if (BARS.has(mark)) return `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr>${arg("e", one(c[0]))}</m:bar>`;
        if (GROUPERS.has(mark)) return `<m:groupChr><m:groupChrPr><m:chr m:val="${mark}"/><m:pos m:val="top"/><m:vertJc m:val="bot"/></m:groupChrPr>${arg("e", one(c[0]))}</m:groupChr>`;
        if (ACCENTS[mark] && attr(n, "accent") === "true") return `<m:acc><m:accPr><m:chr m:val="${ACCENTS[mark]}"/></m:accPr>${arg("e", one(c[0]))}</m:acc>`;
        return `<m:limUpp>${arg("e", one(c[0]))}${arg("lim", one(c[1]))}</m:limUpp>`;
      }
      case "munder": {
        const mark = text(c[1] || n).trim();
        if (BARS.has(mark)) return `<m:bar><m:barPr><m:pos m:val="bot"/></m:barPr>${arg("e", one(c[0]))}</m:bar>`;
        if (GROUPERS.has(mark)) return `<m:groupChr><m:groupChrPr><m:chr m:val="${mark}"/><m:pos m:val="bot"/><m:vertJc m:val="top"/></m:groupChrPr>${arg("e", one(c[0]))}</m:groupChr>`;
        return `<m:limLow>${arg("e", one(c[0]))}${arg("lim", one(c[1]))}</m:limLow>`;
      }
      case "munderover":
        return `<m:limUpp>${arg("e", `<m:limLow>${arg("e", one(c[0]))}${arg("lim", one(c[1]))}</m:limLow>`)}${arg("lim", one(c[2]))}</m:limUpp>`;
      case "mtable": {
        const rows = c.map((r) => kids(r));
        const cols = Math.max(1, ...rows.map((r) => r.length));
        const body = rows.map((r) => arg("mr", Array.from({ length: cols }, (_, i) => arg("e", r[i] ? seq(kids(r[i])) : "")).join(""))).join("");
        return `<m:m><m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="${cols}"/><m:mcJc m:val="center"/></m:mcPr></m:mc></m:mcs></m:mPr>${body}</m:m>`;
      }
      default: {
        const last = c[c.length - 1];
        if (n.localName === "mrow" && c.length > 2 && isFence(c[0]) && isFence(last)) {
          return delimited(text(c[0]).trim(), text(last).trim(), seq(c.slice(1, -1)));
        }
        return seq(c);
      }
    }
  }

  // Brackets, bars and radicals only stretch when their own font is a math font.
  const xml = seq(kids(math)).replace(/<\/m:(d|nary|rad|acc|bar|groupChr|f|m)Pr>/g, (end) => `<m:ctrlPr>${wrPr}</m:ctrlPr>${end}`);
  return `<m:oMath>${xml}</m:oMath>`;
}

/* ── Inline HTML ─────────────────────────────────────────────────────────── */

export function mathToHtml(math) {
  // Parenthesise anything longer than a single symbol or number.
  const group = (n) => {
    const c = core(n);
    const s = html(n);
    return !c || /^(mi|mn|mtext|msup|msub|msubsup|msqrt)$/.test(c.localName) ? s : `(${s})`;
  };
  const list = (nodes) => nodes.map((n, i) => {
    const op = n.localName === "mo" ? text(n).trim() : "";
    if (/^[,;]$/.test(op)) return op + " ";
    const spaced = RELATIONS.has(op) || (BINARY.has(op) && i > 0 && nodes[i - 1].localName !== "mo");
    return spaced ? ` ${esc(op)} ` : html(n);
  }).join("");

  function html(n) {
    const c = kids(n);
    switch (n.localName) {
      case "mi": {
        const s = esc(text(n));
        return [...text(n)].length === 1 && attr(n, "mathvariant") !== "normal" ? `<i>${s}</i>` : s;
      }
      case "mn": case "mo": case "ms": case "mtext": return esc(text(n));
      case "mspace": return space(n);
      case "mphantom": case "annotation": return "";
      case "msup": case "mover": {
        const mark = text(c[1] || n).trim();
        if (n.localName === "mover" && (ACCENTS[mark] || BARS.has(mark))) return html(c[0]) + (ACCENTS[mark] || "\u0305");
        return `${html(c[0])}<sup>${html(c[1])}</sup>`;
      }
      case "msub": case "munder": return `${html(c[0])}<sub>${html(c[1])}</sub>`;
      case "msubsup": case "munderover": return `${html(c[0])}<sub>${html(c[1])}</sub><sup>${html(c[2])}</sup>`;
      case "mfrac": return `${group(c[0])}/${group(c[1])}`;
      case "msqrt": return `√(${list(c)})`;
      case "mroot": return `<sup>${html(c[1])}</sup>√(${html(c[0])})`;
      case "mtable": return c.map((r) => kids(r).map((d) => list(kids(d))).filter(Boolean).join(", ")).join("; ");
      default: return list(c);
    }
  }
  return html(math).replace(/ {2,}/g, " ").trim();
}
