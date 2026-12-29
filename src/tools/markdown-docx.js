// Pocket — rendered Markdown → Word document. Walks the styled DOM and writes
// WordprocessingML using real Word features (heading styles, numbered lists, repeating table
// headers, hyperlinks, editable equations). Lazy-loaded; zipped with jszip.
import JSZip from "jszip";
import { mathToOmml } from "./markdown-math.js";

const PAGE = { w: 11906, h: 16838, margin: 1134 }; // A4 with 20 mm margins, in twips
const CONTENT_PX = Math.floor(((PAGE.w - PAGE.margin * 2) / 1440) * 96);
const INDENT = 400; // twips per list / quote level
const BULLETS = ["•", "◦", "▪"];
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const esc = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function hex(color) {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?/.exec(color || "");
  if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return null;
  return [m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/**
 * @param root    styled element, attached to a document (computed styles are read from it)
 * @param images  Map of <img>/<svg> element → { bytes, ext, width, height }; missing = unavailable
 * @param colors  { page, text, muted, link, border, quote, codeBg, codeFg, dark } as RRGGBB
 */
export async function createDocx({ root, title, images, colors }) {
  const view = root.ownerDocument.defaultView;
  const rels = [];
  const media = [];
  const nums = [];
  const linkIds = new Map();
  const bookmarks = new Map(); // element id → bookmark name, only for ids something links to
  let drawings = 0;
  let marks = 0;
  let pending = ""; // bookmarks waiting for the next paragraph

  root.querySelectorAll('a[href^="#"]').forEach((a) => {
    const id = decodeId(a.getAttribute("href").slice(1));
    if (id && !bookmarks.has(id)) bookmarks.set(id, "ref_" + (bookmarks.size + 1));
  });

  function decodeId(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
  const addRel = (type, target, external) => {
    const id = "rId" + (rels.length + 10);
    rels.push(`<Relationship Id="${id}" Type="${REL}/${type}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ""}/>`);
    return id;
  };
  const bookmark = (el) => {
    const name = el.id && bookmarks.get(el.id);
    if (!name) return "";
    marks++;
    return `<w:bookmarkStart w:id="${marks}" w:name="${name}"/><w:bookmarkEnd w:id="${marks}"/>`;
  };

  const font = (name) => `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:eastAsia="${name}" w:cs="${name}"/>`;

  /* ── inline content → tokens ── */

  function runXml(text, f) {
    // Without a symbol font Word swaps ☑ and ↩ for colour emoji.
    const symbol = /^[\u2190-\u2BFF\uFE0E\uFE0F\s]+$/.test(text) && /\S/.test(text);
    if (symbol) text = text.replace(/[\uFE0E\uFE0F]/g, "");
    const size = f.mono && !f.pre ? Math.min(20, f.size || 20) : f.size;
    const pr = (f.link ? '<w:rStyle w:val="Hyperlink"/>' : "") +
      (symbol ? font("Segoe UI Symbol") : f.mono ? font("Consolas") : "") +
      (f.b ? "<w:b/>" : "") + (f.i ? "<w:i/>" : "") + (f.strike ? "<w:strike/>" : "") +
      (f.color ? `<w:color w:val="${f.color}"/>` : "") +
      (size ? `<w:sz w:val="${size}"/>` : "") +
      (f.u ? '<w:u w:val="single"/>' : "") +
      (f.bg ? `<w:shd w:val="clear" w:color="auto" w:fill="${f.bg}"/>` : "") +
      (f.vert ? `<w:vertAlign w:val="${f.vert}"/>` : "");
    return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
  }

  function formatOf(el, f, ctx) {
    const cs = view.getComputedStyle(el);
    const color = hex(cs.color);
    const tag = el.localName;
    return {
      ...f,
      b: Number(cs.fontWeight) >= 600 && !ctx.heading,
      i: cs.fontStyle === "italic",
      u: f.u || (cs.textDecorationLine.includes("underline") && tag !== "a"),
      strike: f.strike || cs.textDecorationLine.includes("line-through"),
      mono: f.mono || /^(code|kbd|samp|tt)$/.test(tag),
      color: color && color !== ctx.color && tag !== "a" && !f.link ? color : f.link ? null : color === ctx.color ? null : f.color,
      bg: hex(cs.backgroundColor) || f.bg,
      vert: tag === "sup" ? "superscript" : tag === "sub" ? "subscript" : f.vert,
    };
  }

  function drawing(el, maxPx) {
    const img = images.get(el);
    const alt = el.getAttribute("alt") || el.getAttribute("aria-label") || "";
    if (!img) return null;
    if (!img.rel) {
      const name = `image${media.length + 1}.${img.ext}`;
      media.push({ name, bytes: img.bytes });
      img.rel = addRel("image", "media/" + name);
    }
    const scale = Math.min(1, maxPx / img.width, 900 / img.height);
    const cx = Math.max(1, Math.round(img.width * scale * 9525));
    const cy = Math.max(1, Math.round(img.height * scale * 9525));
    const id = ++drawings;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Image ${id}" descr="${esc(alt)}"/>` +
      `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Image ${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${img.rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }

  function inline(node, f, ctx, out) {
    if (node.nodeType === 3) { out.push({ text: node.nodeValue, f }); return; }
    if (node.nodeType !== 1) return;
    const tag = node.localName;
    if (/^(script|style|template|source)$/.test(tag)) return;
    if (tag === "br") { out.push({ br: true }); return; }
    if (tag === "input") {
      if (node.type === "checkbox") out.push({ text: node.hasAttribute("checked") ? "☑ " : "☐ ", f });
      return;
    }
    if (tag === "img" || tag === "svg") {
      const xml = drawing(node, ctx.maxPx);
      if (xml) out.push({ xml, visible: true });
      else out.push({ text: `[Image: ${node.getAttribute("alt") || node.getAttribute("src") || "unavailable"}]`, f: { ...f, i: true } });
      return;
    }
    if (node.classList.contains("katex")) {
      const math = node.querySelector("math");
      if (math) { out.push({ xml: mathToOmml(math, hex(view.getComputedStyle(node).color)), visible: true, math: true }); return; }
    }
    const mark = bookmark(node);
    if (mark) out.push({ xml: mark });
    let next = formatOf(node, f, ctx);
    let close = null;
    if (tag === "a" && node.getAttribute("href") && !f.link) {
      const href = node.getAttribute("href");
      let open = null;
      if (href.startsWith("#")) {
        const name = bookmarks.get(decodeId(href.slice(1)));
        if (name) open = `<w:hyperlink w:anchor="${name}">`;
      } else {
        // .href is the resolved, escaped form; Word rejects files with malformed targets.
        if (!linkIds.has(node.href)) linkIds.set(node.href, addRel("hyperlink", node.href, true));
        open = `<w:hyperlink r:id="${linkIds.get(node.href)}">`;
      }
      if (open) { out.push({ xml: open }); close = "</w:hyperlink>"; next = { ...next, link: true, color: null }; }
    }
    node.childNodes.forEach((c) => inline(c, next, ctx, out));
    if (close) out.push({ xml: close });
  }

  // Tokens → runs, collapsing whitespace the way HTML does. null when nothing is visible.
  function runs(tokens) {
    let xml = "";
    let visible = false;
    let onlyMath = true;
    let gap = true;  // at a line start, or the last text ended in a space
    let trail = null; // trailing space held back until more content arrives
    const release = () => { if (trail) { xml += runXml(" ", trail); trail = null; } };
    for (const t of tokens) {
      if (t.br) { trail = null; xml += "<w:r><w:br/></w:r>"; gap = true; continue; }
      if (t.xml) {
        if (t.visible) { release(); visible = true; gap = false; if (!t.math) onlyMath = false; }
        xml += t.xml;
        continue;
      }
      let s = t.text.replace(/[ \t\r\n\f]+/g, " ");
      if (gap || trail) s = s.replace(/^ /, "");
      if (!s) continue;
      const ends = s.endsWith(" ");
      if (ends) s = s.slice(0, -1);
      if (s) { release(); xml += runXml(s, t.f); visible = true; onlyMath = false; }
      if (ends) trail = t.f;
      gap = false;
    }
    // Word centres a paragraph that holds nothing but an equation; keep inline math inline.
    if (visible && onlyMath) xml += "<w:r><w:t>\u200B</w:t></w:r>";
    return visible ? xml : null;
  }

  /* ── block content ── */

  function para(content, ctx, { style, extra = {}, jc } = {}) {
    const item = ctx.item;
    const first = item && !item.used;
    if (first) item.used = true;
    const hanging = first ? 360 : 0;
    // The bar is placed relative to the text, so measure back to the quote's own edge.
    const barGap = ctx.quote ? Math.min(31, Math.round((ctx.indent - hanging - ctx.quote) / 20) + 10) : 0;
    const quote = ctx.quote ? `<w:left w:val="single" w:sz="18" w:space="${barGap}" w:color="${colors.quote}"/>` : "";
    const align = jc || ctx.align;
    const pPr = (style ? `<w:pStyle w:val="${style}"/>` : "") +
      (extra.keepLines ? "<w:keepLines/>" : "") +
      (first && item.numId ? `<w:numPr><w:ilvl w:val="${item.level}"/><w:numId w:val="${item.numId}"/></w:numPr>` : "") +
      (extra.borders ? `<w:pBdr>${extra.borders}</w:pBdr>` : quote ? `<w:pBdr>${quote}</w:pBdr>` : "") +
      (extra.spacing || (item ? '<w:spacing w:before="0" w:after="60"/>' : "")) +
      (ctx.indent || extra.indent ? `<w:ind w:left="${ctx.indent + (extra.indent || 0)}"${extra.indent ? ` w:right="${extra.indent}"` : ""}${hanging ? ` w:hanging="${hanging}"` : ""}/>` : "") +
      (align ? `<w:jc w:val="${align}"/>` : "");
    const marksXml = pending;
    pending = "";
    return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${marksXml}${content}</w:p>`;
  }

  // A list marker needs a paragraph to sit on before a code block, table or nested list.
  const anchorItem = (ctx) => (ctx.item && !ctx.item.used ? para("", ctx) : "");

  const alignOf = (el) => {
    const a = view.getComputedStyle(el).textAlign.replace("-webkit-", "");
    return a === "right" || a === "end" ? "right" : a === "center" ? "center" : a === "justify" ? "both" : null;
  };

  const isBlock = (n) => n.nodeType === 1 && (n.classList.contains("katex-display") || !/^(svg|img|input|br)$/.test(n.localName) && !/^(inline|none|contents|ruby)/.test(view.getComputedStyle(n).display));

  // Lay out a container: runs of inline nodes become paragraphs, blocks recurse.
  function flow(container, ctx, opts) {
    let xml = "";
    let buf = [];
    const base = { ...ctx.format, ...(opts && opts.format) };
    const flush = () => {
      const body = runs(buf);
      buf = [];
      if (body !== null) xml += para(body, ctx, opts);
    };
    container.childNodes.forEach((n) => {
      if (isBlock(n)) { flush(); xml += block(n, ctx); } else inline(n, base, ctx, buf);
    });
    flush();
    return xml;
  }

  function block(el, ctx) {
    pending += bookmark(el);
    const tag = el.localName;
    const inner = { ...ctx, align: alignOf(el) || null };
    if (el.classList.contains("katex-display")) {
      const math = el.querySelector("math");
      return math ? para(`<m:oMathPara>${mathToOmml(math, hex(view.getComputedStyle(el).color))}</m:oMathPara>`, ctx) : flow(el, ctx);
    }
    if (/^h[1-6]$/.test(tag)) {
      return flow(el, { ...inner, heading: true, color: hex(view.getComputedStyle(el).color) }, { style: "Heading" + tag[1] });
    }
    if (tag === "pre") return codeBlock(el, ctx);
    if (tag === "ul" || tag === "ol" || tag === "menu") return list(el, ctx);
    if (tag === "table") return anchorItem(ctx) + table(el, ctx);
    if (tag === "blockquote") {
      return anchorItem(ctx) + flow(el, { ...inner, quote: ctx.quote || ctx.indent + INDENT, item: null, indent: ctx.indent + INDENT, format: { ...ctx.format, color: colors.muted } });
    }
    if (tag === "hr") {
      return para("", ctx, { extra: { borders: `<w:bottom w:val="single" w:sz="6" w:space="1" w:color="${colors.border}"/>` } });
    }
    if (tag === "dd") return flow(el, { ...inner, indent: ctx.indent + INDENT });
    if (tag === "summary" || tag === "dt") return flow(el, inner, { format: { b: true } });
    return flow(el, inner);
  }

  function codeBlock(el, ctx) {
    let out = anchorItem(ctx);
    // Split the highlighted tokens into lines; each line is a paragraph so pages break cleanly.
    const lines = [[]];
    const tokens = [];
    const code = { ...ctx, item: null, align: null, color: colors.codeFg };
    el.childNodes.forEach((n) => inline(n, { mono: true, pre: true }, code, tokens));
    for (const t of tokens) {
      if (t.br) { lines.push([]); continue; }
      if (t.text === undefined) continue;
      t.text.replace(/\r\n?/g, "\n").split("\n").forEach((part, i) => {
        if (i) lines.push([]);
        if (part) lines[lines.length - 1].push(runXml(part.replace(/\t/g, "    "), { ...t.f, bg: null }));
      });
    }
    while (lines.length > 1 && !lines[lines.length - 1].length) lines.pop();
    const side = (name) => `<w:${name} w:val="single" w:sz="4" w:space="6" w:color="${colors.codeBg}"/>`;
    const borders = ["top", "left", "bottom", "right"].map(side).join("");
    lines.forEach((line, i) => {
      const spacing = `<w:spacing w:before="${i ? 0 : 160}" w:after="${i === lines.length - 1 ? 200 : 0}"/>`;
      out += para(line.join(""), code, { style: "Code", extra: { borders, spacing, indent: 140, keepLines: true } });
    });
    return out;
  }

  function list(el, ctx) {
    let out = anchorItem(ctx);
    const level = Math.min(8, ctx.level + 1);
    let numId = 1;
    if (el.localName === "ol") {
      nums.push({ level, start: Number(el.getAttribute("start")) || (el.getAttribute("start") === "0" ? 0 : 1) });
      numId = nums.length + 1;
    }
    for (const li of el.children) {
      const box = li.querySelector(':scope > input[type="checkbox"], :scope > p:first-child > input[type="checkbox"]');
      const item = { level, numId: box ? 0 : numId, used: false };
      pending += bookmark(li);
      const inner = { ...ctx, item, level, indent: ctx.indent + INDENT, align: null };
      out += li.localName === "li" ? flow(li, inner) || para("", inner) : block(li, inner);
    }
    return out;
  }

  function table(el, ctx) {
    const caption = el.caption ? flow(el.caption, { ...ctx, item: null, align: "center" }) : "";
    const grid = [];   // grid[row][col] = { cell, first, start }
    Array.from(el.rows).forEach((row, r) => {
      grid[r] = grid[r] || [];
      let c = 0;
      for (const cell of row.cells) {
        while (grid[r][c]) c++;
        const down = Math.min(cell.rowSpan || el.rows.length - r, el.rows.length - r);
        for (let y = 0; y < down; y++) {
          grid[r + y] = grid[r + y] || [];
          for (let x = 0; x < cell.colSpan; x++) grid[r + y][c + x] = { cell, first: y === 0, start: x === 0, tall: down > 1 };
        }
        c += cell.colSpan;
      }
    });
    const cols = Math.max(0, ...grid.map((r) => r.length));
    if (!cols) return caption;
    const width = PAGE.w - PAGE.margin * 2 - ctx.indent;
    // Take column widths from the laid-out table (15 twips per px, a little more for Word's
    // larger text), and shrink the text of tables that are too wide for the page.
    const natural = Array.from({ length: cols }, (_, c) => Math.max(0, ...grid.map((r) => (r[c] ? r[c].cell.getBoundingClientRect().width / r[c].cell.colSpan : 0))) * 16.5 || 600);
    const fit = Math.min(1, width / natural.reduce((a, b) => a + b, 0));
    const colW = natural.map((n) => Math.floor(n * fit));
    const size = fit < 1 ? Math.max(12, Math.floor(22 * fit)) : 0;
    const pad = fit < 0.8 ? 60 : 120;
    const edge = (name) => `<w:${name} w:val="single" w:sz="4" w:space="0" w:color="${colors.border}"/>`;
    const edges = ["top", "left", "bottom", "right", "insideH", "insideV"].map(edge).join("");
    let xml = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblInd w:w="${ctx.indent}" w:type="dxa"/><w:tblBorders>${edges}</w:tblBorders><w:tblLayout w:type="autofit"/>` +
      `<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="${pad}" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="${pad}" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
      `<w:tblGrid>${colW.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
    grid.forEach((slots, r) => {
      const head = el.rows[r].parentNode.localName === "thead";
      xml += `<w:tr><w:trPr><w:cantSplit/>${head ? "<w:tblHeader/>" : ""}</w:trPr>`;
      for (let c = 0; c < cols; c++) {
        const slot = slots[c];
        if (!slot) { xml += `<w:tc><w:tcPr><w:tcW w:w="${colW[c]}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`; continue; }
        if (!slot.start) continue;
        const { cell } = slot;
        const span = Math.min(cell.colSpan, cols - c);
        const cellW = colW.slice(c, c + span).reduce((a, b) => a + b, 0);
        const fill = hex(view.getComputedStyle(cell).backgroundColor);
        let body = "";
        if (slot.first) {
          const cs = view.getComputedStyle(cell);
          body = flow(cell, { ...ctx, item: null, quote: 0, indent: 0, level: -1, align: alignOf(cell), format: { ...ctx.format, ...(size ? { size } : null) }, maxPx: Math.max(16, Math.floor((cellW - pad * 2) / 15)) },
            { format: { b: Number(cs.fontWeight) >= 600 }, extra: { spacing: '<w:spacing w:before="0" w:after="0"/>' } });
        }
        // Word requires every cell to end with a paragraph.
        if (!body.endsWith("</w:p>")) body += "<w:p/>";
        xml += `<w:tc><w:tcPr><w:tcW w:w="${cellW}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ""}` +
          (slot.tall ? (slot.first ? '<w:vMerge w:val="restart"/>' : "<w:vMerge/>") : "") +
          (fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : "") + `</w:tcPr>${body}</w:tc>`;
      }
      xml += "</w:tr>";
    });
    // The spacer paragraph also stops Word from merging two adjacent tables.
    return caption + xml + '</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="160" w:lineRule="exact"/></w:pPr></w:p>';
  }

  const body = flow(root, { indent: 0, level: -1, item: null, quote: 0, heading: false, format: {}, align: null, color: colors.text, maxPx: CONTENT_PX });

  /* ── package ── */

  const heading = (n, size) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/>${n < 3 ? `<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="${colors.border}"/></w:pBdr>` : ""}<w:spacing w:before="${n === 1 ? 360 : 280}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr>` +
    `<w:rPr><w:b/>${n > 4 ? `<w:color w:val="${colors.muted}"/>` : ""}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  const styles = `${XML}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${font("Calibri")}<w:color w:val="${colors.text}"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault>` +
    '<w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    [44, 34, 28, 24, 22, 22].map((s, i) => heading(i + 1, s)).join("") +
    `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Code"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="${colors.codeBg}"/><w:spacing w:before="0" w:after="0" w:line="260" w:lineRule="auto"/></w:pPr><w:rPr>${font("Consolas")}<w:color w:val="${colors.codeFg}"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>` +
    `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:rPr><w:color w:val="${colors.link}"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`;

  const levels = (format, mark) => Array.from({ length: 9 }, (_, i) =>
    `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${mark(i)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${INDENT * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`).join("");
  const numbering = `${XML}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels("bullet", (i) => BULLETS[i % 3])}</w:abstractNum>` +
    `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels("decimal", (i) => `%${i + 1}.`)}</w:abstractNum>` +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
    nums.map((n, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${n.level}"><w:startOverride w:val="${n.start}"/></w:lvlOverride></w:num>`).join("") +
    "</w:numbering>";

  const type = (name) => `application/vnd.openxmlformats-officedocument.wordprocessingml.${name}+xml`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
    '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>' +
    `<Override PartName="/word/document.xml" ContentType="${type("document.main")}"/><Override PartName="/word/styles.xml" ContentType="${type("styles")}"/><Override PartName="/word/numbering.xml" ContentType="${type("numbering")}"/><Override PartName="/word/settings.xml" ContentType="${type("settings")}"/>` +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>');
  zip.file("_rels/.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  zip.file("docProps/core.xml", `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`);
  zip.file("word/document.xml", `${XML}<w:document ${NS}>${colors.dark ? `<w:background w:color="${colors.page}"/>` : ""}<w:body>${body || "<w:p/>"}<w:sectPr><w:pgSz w:w="${PAGE.w}" w:h="${PAGE.h}"/><w:pgMar w:top="${PAGE.margin}" w:right="${PAGE.margin}" w:bottom="${PAGE.margin}" w:left="${PAGE.margin}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  zip.file("word/styles.xml", styles);
  zip.file("word/numbering.xml", numbering);
  zip.file("word/settings.xml", `${XML}<w:settings ${NS}>${colors.dark ? "<w:displayBackgroundShape/>" : ""}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`);
  zip.file("word/_rels/document.xml.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="${REL}/settings" Target="settings.xml"/>${rels.join("")}</Relationships>`);
  media.forEach((m) => zip.file("word/media/" + m.name, m.bytes));
  return zip.generateAsync({ type: "blob", compression: "DEFLATE", mimeType: type("document").replace("+xml", "") });
}
