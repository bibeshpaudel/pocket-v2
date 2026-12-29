// Pocket — Markdown export & copy. Takes the HTML the previewer already renders (same marked /
// KaTeX / highlight.js / DOMPurify pipeline) and turns it into files or clipboard content.
// All client-side. Light/dark is independent of the app: design tokens are resolved for the
// requested mode, and layout happens in a throwaway iframe that is always removed.
import { MARKDOWN_CSS } from "./markdown-css.js";
import { mathToHtml } from "./markdown-math.js";
import { downloadBlob, downloadText } from "./file-shared.jsx";

const NETWORK_TIMEOUT = 15000;
const PAGE_WIDTH = 860;       // px, image / HTML page width including padding
const PRINT_WIDTH = 658;      // px, A4 minus the @page margins below
const MAX_IMAGE_WIDTH = 4000; // px, wide tables may stretch a PNG up to this
const MAX_CANVAS = 16384;     // px, largest canvas side browsers reliably support
const MAX_CANVAS_AREA = 1e8;
const PART_HEIGHT = 8000;     // px, slice size once a document is too long for one image

/* ── File names ──────────────────────────────────────────────────────────── */

export function safeFilename(title) {
  let name = String(title || "").normalize("NFC")
    .replace(/[\u0000-\u001F\u007F<>:"/\\|?*\u200B-\u200F\u202A-\u202E\u2066-\u2069]+/g, " ")
    .replace(/\s+/g, " ").trim();
  name = [...name].slice(0, 80).join("").replace(/^[. ]+|[. ]+$/g, "");
  // Names Windows reserves for devices.
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = "_" + name;
  return name || "Untitled";
}

function titleOf(root) {
  const el = root.querySelector("h1") || root.querySelector("h2, h3, h4, h5, h6") || root.querySelector("p, li, td, pre");
  const clone = (el || root).cloneNode(true);
  replaceMathWithTex(clone);
  const line = clone.textContent.trim().split("\n")[0].trim();
  return line || "Untitled";
}

/* ── Rendered HTML → clean DOM ───────────────────────────────────────────── */

function parse(html) {
  const root = new DOMParser().parseFromString(html, "text/html").body;
  // Sanitizing unwraps KaTeX's <annotation>, leaving the TeX source as loose text inside
  // <math>. Keep it as an attribute instead, so the MathML itself is valid again.
  root.querySelectorAll(".katex math").forEach((math) => {
    const note = math.querySelector("annotation");
    const loose = Array.from(math.childNodes).filter((n) => n.nodeType === 3);
    math.closest(".katex").setAttribute("data-tex", (note ? note.textContent : loose.map((n) => n.nodeValue).join("")).trim());
    if (note) note.remove();
    loose.forEach((n) => n.remove());
  });
  return root;
}

function replaceMathWithTex(root) {
  root.querySelectorAll(".katex").forEach((k) => k.replaceWith(k.getAttribute("data-tex") || k.textContent));
}

/* ── Design tokens → literal CSS ─────────────────────────────────────────── */

// Values of every design token for one mode, keeping the user's palette and dark level.
// Rules are matched against a blank document so the live page is never touched.
function readTokens(mode) {
  const probe = document.implementation.createHTMLDocument("").documentElement;
  for (const { name, value } of document.documentElement.attributes) {
    if (name.startsWith("data-")) probe.setAttribute(name, value);
  }
  probe.setAttribute("data-mode", mode);
  const found = [];
  const visit = (sheet) => {
    let rules;
    try { rules = sheet.cssRules; } catch (e) { return; } // cross-origin (web fonts)
    for (const rule of rules) {
      if (rule.styleSheet) { visit(rule.styleSheet); continue; }
      if (!rule.selectorText || !rule.style) continue;
      const hits = rule.selectorText.split(",").filter((s) => { try { return probe.matches(s); } catch (e) { return false; } });
      if (!hits.length) continue;
      const weight = Math.max(...hits.map((s) => (s.match(/\[|:root/g) || []).length * 10 + (/^\s*html/.test(s) ? 1 : 0)));
      for (const prop of rule.style) {
        if (prop.startsWith("--")) found.push({ prop, value: rule.style.getPropertyValue(prop).trim(), weight });
      }
    }
  };
  Array.from(document.styleSheets).forEach(visit);
  found.sort((a, b) => a.weight - b.weight); // stable, so source order breaks ties
  return Object.fromEntries(found.map((f) => [f.prop, f.value]));
}

export function resolveTokens(css, tokens) {
  for (let i = 0; i < 10 && css.includes("var(--"); i++) {
    css = css.replace(/var\((--[\w-]+)\)/g, (all, name) => (name in tokens ? tokens[name] : "initial"));
  }
  return css;
}

const pageCss = (mode) => `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--surface-raised); }
html { color-scheme: ${mode}; -webkit-text-size-adjust: 100%; }
.pkt-md-page { display: flow-root; background: var(--surface-raised); color-scheme: ${mode}; max-width: ${PAGE_WIDTH}px; margin: 0 auto; padding: 40px 48px; }
code, kbd, pre, samp { font-family: var(--font-mono); }
.pkt-md img, .pkt-md svg { max-width: 100%; }
.pkt-md .katex svg { max-width: none; }
.pkt-md img { height: auto; }
`;

// For fixed media (paper, images) nothing can scroll, so everything wraps instead.
const FIXED_CSS = `
.pkt-md pre { overflow: visible; }
.pkt-md pre, .pkt-md pre code { white-space: pre-wrap; overflow-wrap: anywhere; }
.pkt-md table { display: table; overflow: visible; max-width: 100%; }
.pkt-md .katex-display { overflow: visible; }
.pkt-md th, .pkt-md td { overflow-wrap: anywhere; }
.pkt-md-measure th, .pkt-md-measure td { overflow-wrap: normal; }
`;

const PRINT_CSS = `
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pkt-md-page { max-width: none; padding: 0; }
.pkt-md h1, .pkt-md h2, .pkt-md h3, .pkt-md h4, .pkt-md h5, .pkt-md h6 { break-after: avoid; break-inside: avoid; }
.pkt-md p, .pkt-md li, .pkt-md blockquote { orphans: 3; widows: 3; }
.pkt-md pre, .pkt-md img, .pkt-md svg, .pkt-md tr, .pkt-md blockquote, .pkt-md .katex-display { break-inside: avoid; }
.pkt-md pre, .pkt-md blockquote { -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.pkt-md thead { display: table-header-group; }
.pkt-md img { max-height: 240mm; object-fit: contain; }
@page { size: auto; margin: 18mm; background: var(--surface-raised); }
`;

/* ── Embedding fonts and images ──────────────────────────────────────────── */

async function fetchOk(url, timeout = NETWORK_TIMEOUT) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctl.signal, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    // Read the body here so the timeout covers it too.
    return await res.blob();
  } finally {
    clearTimeout(timer);
  }
}

function toDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error("Could not read file"));
    r.readAsDataURL(blob);
  });
}

const fontFiles = new Map(); // url → Promise<data URL>; the same few fonts serve every export
function fontData(url) {
  if (url.startsWith("data:")) return Promise.resolve(url);
  if (!fontFiles.has(url)) {
    const job = fetchOk(url, 5000).then(toDataUrl);
    job.catch(() => fontFiles.delete(url));
    fontFiles.set(url, job);
  }
  return fontFiles.get(url);
}

function webFontUrls() {
  const urls = [];
  const visit = (sheet) => {
    try {
      for (const rule of sheet.cssRules) {
        if (rule.styleSheet) visit(rule.styleSheet);
        if (rule.href && rule.href.includes("fonts.googleapis.com")) urls.push(rule.href);
      }
    } catch (e) { /* cross-origin */ }
  };
  Array.from(document.styleSheets).forEach(visit);
  return urls;
}

function coversText(range, codes) {
  if (!range) return true;
  const spans = range.split(",").map((r) => r.trim().replace(/^U\+/i, "").split("-").map((h) => parseInt(h, 16)));
  return codes.some((c) => spans.some(([a, b = a]) => c >= a && c <= b));
}

// The app's own web fonts, inlined and cut down to the scripts this document uses. Best
// effort: offline, the export falls back to the system fonts in the same stack.
async function webFontCss(root) {
  // If the app itself couldn't load them, don't make every export wait to find that out again.
  if (!Array.from(document.fonts).some((f) => f.status === "loaded" && !f.family.includes("KaTeX"))) return "";
  const codes = [...new Set(root.textContent)].map((ch) => ch.codePointAt(0));
  const italic = !!root.querySelector("em, i, cite, dfn, var, address");
  const faces = new Map();
  try {
    for (const url of webFontUrls()) {
      const css = await (await fetchOk(url, 5000)).text();
      for (const block of css.match(/@font-face\s*{[^}]*}/g) || []) {
        const get = (prop) => ((new RegExp(prop + "\\s*:\\s*([^;}]+)").exec(block) || [])[1] || "").trim();
        const src = (/url\(["']?([^"')]+)/.exec(block) || [])[1];
        if (!src || (get("font-style") === "italic" && !italic) || !coversText(get("unicode-range"), codes)) continue;
        const face = faces.get(src) || { family: get("font-family"), style: get("font-style") || "normal", range: get("unicode-range"), weights: [] };
        face.weights.push(...get("font-weight").split(/\s+/).map(Number).filter(Boolean));
        faces.set(src, face);
      }
    }
    const out = await Promise.all([...faces].map(async ([src, f]) =>
      `@font-face{font-family:${f.family};font-style:${f.style};font-weight:${Math.min(...f.weights)} ${Math.max(...f.weights)};` +
      `${f.range ? `unicode-range:${f.range};` : ""}src:url(${await fontData(src)}) format("woff2");}`));
    return out.join("\n");
  } catch (e) {
    return "";
  }
}

// KaTeX's stylesheet with its fonts inlined; only for documents that contain math.
async function mathCss(root) {
  if (!root.querySelector(".katex")) return "";
  const { default: css } = await import("katex/dist/katex.min.css?inline");
  const blocks = css.match(/@font-face\s*{[^}]*}/g) || [];
  let out = css;
  await Promise.all(blocks.map(async (block) => {
    const src = Array.from(block.matchAll(/url\(["']?([^"')]+)["']?\)/g), (m) => m[1]).find((u) => /\.woff2|font\/woff2/.test(u));
    if (!src) return;
    const data = await fontData(src.startsWith("data:") ? src : new URL(src, document.baseURI).href);
    const next = block.replace(/src\s*:[^}]*?(?=;font-|})/, `src:url(${data}) format("woff2")`);
    out = out.replace(block, () => next);
  }));
  return out;
}

async function buildCss(root, mode, extra = "") {
  const [fonts, math] = await Promise.all([webFontCss(root), mathCss(root)]);
  return [fonts, math, resolveTokens(pageCss(mode) + MARKDOWN_CSS + extra, readTokens(mode))].join("\n");
}

// Fetch every image as a data URL. Returns the <img> elements that could not be fetched
// (usually because the image's server doesn't allow other sites to read it).
async function embedImages(root) {
  root.querySelectorAll("picture source").forEach((s) => s.remove());
  const jobs = new Map();
  const failed = [];
  await Promise.all(Array.from(root.querySelectorAll("img"), async (img) => {
    img.removeAttribute("srcset");
    img.removeAttribute("loading");
    const src = img.getAttribute("src");
    if (!src) { failed.push(img); return; }
    if (src.startsWith("data:")) return;
    try {
      const url = new URL(src, document.baseURI).href;
      if (!jobs.has(url)) {
        jobs.set(url, fetchOk(url).then((blob) => {
          if (!blob.type.startsWith("image/")) throw new Error("Not an image");
          return toDataUrl(blob);
        }));
      }
      img.setAttribute("src", await jobs.get(url));
    } catch (e) {
      failed.push(img);
    }
  }));
  return failed;
}

/* ── Off-screen layout ───────────────────────────────────────────────────── */

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const pageHtml = ({ title, css, body, mode }) => `<!DOCTYPE html>
<html lang="${escapeHtml(document.documentElement.lang || "en")}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="${mode}">
<title>${escapeHtml(title)}</title>
<style>
${css.replace(/<\/style/gi, "<\\/style")}
</style>
</head>
<body>
<main class="pkt-md-page"><article class="pkt-md">
${body}
</article></main>
</body>
</html>
`;

// Lay a page out in a hidden, script-less iframe. The caller must call remove().
function openFrame(html, width) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;top:0;left:-20000px;width:${width}px;height:1000px;border:0;pointer-events:none;`;
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();
  return { frame, doc, page: doc.querySelector(".pkt-md-page"), content: doc.querySelector(".pkt-md"), remove: () => frame.remove() };
}

const within = (promise, ms) => Promise.race([promise, new Promise((r) => setTimeout(r, ms))]);

async function settled({ doc, page }) {
  const images = Array.from(doc.images, (img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })));
  await within(Promise.all(images), NETWORK_TIMEOUT);
  void page.offsetHeight; // layout is what makes the browser request the fonts
  await within(doc.fonts.ready, 5000);
}

// Paper and images can't be clicked, so collapsed sections would lose their content.
const openDetails = (root) => root.querySelectorAll("details").forEach((d) => d.setAttribute("open", ""));

const imageNote = (n) => (n ? `${n} image${n > 1 ? "s" : ""} could not be embedded` : "");

/* ── Downloads ───────────────────────────────────────────────────────────── */
// Each returns { message, warning? } for the notification, and throws on failure.

function exportMarkdown({ markdown, html }) {
  const name = safeFilename(titleOf(parse(html))) + ".md";
  downloadText(markdown, name, "text/markdown;charset=utf-8");
  return { message: `Saved ${name}` };
}

async function exportHtml({ html, mode }) {
  const root = parse(html);
  const title = titleOf(root);
  const css = await buildCss(root, mode);
  const failed = await embedImages(root); // those keep their original web address
  const name = safeFilename(title) + ".html";
  downloadText(pageHtml({ title, css, body: root.innerHTML, mode }), name, "text/html;charset=utf-8");
  return { message: `Saved ${name}`, warning: failed.length ? `${imageNote(failed.length)} and will load from the web` : "" };
}

// Shrink formulas and tables that are wider than the page. Tables stop at half size, after
// which long words wrap; formulas cannot wrap at all.
function fitToPage(root) {
  root.classList.add("pkt-md-measure");
  const tables = Array.from(root.querySelectorAll("table"), (el) => [el, el.parentElement.clientWidth / el.getBoundingClientRect().width]);
  root.classList.remove("pkt-md-measure");
  tables.forEach(([el, ratio]) => { if (ratio > 0 && ratio < 0.999) el.style.zoom = Math.max(0.5, ratio * 0.99); });
  root.querySelectorAll(".katex-display").forEach((el) => {
    const inner = el.querySelector(".katex-html") || el;
    const need = Math.max(el.scrollWidth, inner.scrollWidth);
    if (need > el.clientWidth && el.clientWidth) el.style.fontSize = Math.max(0.3, (el.clientWidth / need) * 0.98) + "em";
  });
}

let closePrint = null; // removes the frame of a print job the browser never reported finished

async function exportPdf({ html, mode, onReady }) {
  if (closePrint) closePrint();
  const root = parse(html);
  const title = safeFilename(titleOf(root));
  openDetails(root);
  root.querySelectorAll("img[loading]").forEach((img) => img.removeAttribute("loading"));
  const css = await buildCss(root, mode, FIXED_CSS + PRINT_CSS);
  const stage = openFrame(pageHtml({ title, css, body: root.innerHTML, mode }), PRINT_WIDTH);
  const pageTitle = document.title;
  const cleanup = () => {
    closePrint = null;
    if (document.title === title) document.title = pageTitle;
    stage.remove();
  };
  closePrint = cleanup;
  try {
    await settled(stage);
    fitToPage(stage.content);
    const broken = Array.from(stage.doc.images).filter((img) => !img.naturalWidth).length;
    const win = stage.frame.contentWindow;
    const finished = new Promise((resolve) => win.addEventListener("afterprint", resolve, { once: true }));
    onReady(broken ? `${broken} image${broken > 1 ? "s" : ""} could not be loaded` : "");
    await new Promise((r) => setTimeout(r, 80)); // print() freezes the page; let the message paint
    document.title = title; // browsers suggest a page title as the PDF's file name
    win.focus();
    win.print();
    await within(finished, 5 * 60 * 1000);
    await new Promise((r) => setTimeout(r, 200));
  } finally {
    if (closePrint === cleanup) cleanup();
  }
  return { message: "" }; // the browser doesn't say whether the user saved or cancelled
}

// Heights at which to cut a tall page: never through a line of text, an image or a table row
// unless one of them is itself taller than a slice.
function sliceHeights(doc, page, height) {
  const boxes = [];
  const top = page.getBoundingClientRect().top;
  const add = (r) => { if (r.height) boxes.push([r.top - top - 2, r.bottom - top + 2]); };
  const walker = doc.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  while (walker.nextNode()) {
    if (!walker.currentNode.nodeValue.trim()) continue;
    range.selectNodeContents(walker.currentNode);
    Array.from(range.getClientRects()).forEach(add);
  }
  page.querySelectorAll("img, svg, tr, .katex-display").forEach((el) => add(el.getBoundingClientRect()));
  const cuts = [0];
  while (height - cuts[cuts.length - 1] > PART_HEIGHT) {
    const from = cuts[cuts.length - 1];
    let y = from + PART_HEIGHT;
    for (let hit = true; hit;) {
      hit = false;
      for (const [a, b] of boxes) if (a < y && y < b && a > from + PART_HEIGHT / 4) { y = Math.floor(a); hit = true; }
    }
    cuts.push(y);
  }
  return [...cuts, height];
}

const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error("The browser could not draw this document"));
  img.src = src;
});

const canvasBlob = (canvas) => new Promise((resolve, reject) => {
  canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The image is too large for this browser"))), "image/png");
});

async function drawPart({ markup, css, background, width, height, from, to }) {
  const h = to - from;
  const scale = Math.min(2, MAX_CANVAS / h, MAX_CANVAS / width, Math.sqrt(MAX_CANVAS_AREA / (width * h)));
  const w2 = Math.floor(width * scale);
  const h2 = Math.floor(h * scale);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w2}" height="${h2}" viewBox="0 ${from} ${width} ${h}" preserveAspectRatio="none">` +
    `<foreignObject x="0" y="0" width="${width}" height="${height}"><style xmlns="http://www.w3.org/1999/xhtml">${escapeHtml(css)}</style>${markup}</foreignObject></svg>`;
  const img = await loadImage("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg));
  const canvas = document.createElement("canvas");
  canvas.width = w2;
  canvas.height = h2;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("The image is too large for this browser");
    // Some browsers decode embedded fonts only after a first draw.
    ctx.drawImage(img, 0, 0);
    await new Promise((r) => setTimeout(r, 60));
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w2, h2);
    ctx.drawImage(img, 0, 0);
    return await canvasBlob(canvas);
  } finally {
    canvas.width = canvas.height = 0; // frees the pixel buffer right away
  }
}

async function exportPng({ html, mode }) {
  const root = parse(html);
  const title = titleOf(root);
  openDetails(root);
  const failed = await embedImages(root);
  failed.forEach((img) => {
    const note = document.createElement("em");
    note.textContent = `[Image: ${img.getAttribute("alt") || img.getAttribute("src") || "unavailable"}]`;
    img.replaceWith(note);
  });
  const css = await buildCss(root, mode, FIXED_CSS + ".pkt-md-page { max-width: none; }");
  const stage = openFrame(pageHtml({ title, css, body: root.innerHTML, mode }), PAGE_WIDTH);
  try {
    await settled(stage);
    const { doc, page, frame } = stage;
    let width = PAGE_WIDTH;
    if (page.scrollWidth > width) {
      width = Math.min(MAX_IMAGE_WIDTH, page.scrollWidth + 48);
      frame.style.width = width + "px";
      fitToPage(stage.content);
    }
    page.style.width = width + "px";
    const height = Math.ceil(page.getBoundingClientRect().height);
    const background = doc.defaultView.getComputedStyle(page).backgroundColor;
    const markup = new XMLSerializer().serializeToString(page).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
    const cuts = height > MAX_CANVAS / 1.25 ? sliceHeights(doc, page, height) : [0, height];
    const parts = [];
    for (let i = 1; i < cuts.length; i++) {
      parts.push(await drawPart({ markup, css, background, width, height, from: cuts[i - 1], to: cuts[i] }));
    }
    const base = safeFilename(title);
    const warning = imageNote(failed.length);
    if (parts.length === 1) {
      downloadBlob(parts[0], base + ".png");
      return { message: `Saved ${base}.png`, warning };
    }
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    parts.forEach((blob, i) => zip.file(`${base} ${String(i + 1).padStart(2, "0")}.png`, blob));
    downloadBlob(await zip.generateAsync({ type: "blob" }), base + ".zip");
    return { message: `Long document: saved ${parts.length} PNG images in ${base}.zip`, warning };
  } finally {
    stage.remove();
  }
}

// Word reads PNG, JPEG and GIF; anything else (SVG, WebP, AVIF) is redrawn as PNG.
async function wordImage(el) {
  let src = el.getAttribute("src");
  let box = el.getBoundingClientRect();
  if (el.localName === "svg") {
    const clone = el.cloneNode(true);
    clone.setAttribute("width", box.width);
    clone.setAttribute("height", box.height);
    src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(clone));
  }
  const img = await loadImage(src);
  const natural = { width: img.naturalWidth || 300, height: img.naturalHeight || 150 };
  // Respect sizes set in the document; otherwise use the image's own.
  if (el.localName === "img" && !el.hasAttribute("width") && !el.hasAttribute("height") && !el.getAttribute("style")) box = natural;
  const width = box.width || natural.width;
  const height = box.height || natural.height;
  const kind = (/^data:image\/(png|jpeg|gif)[;,]/.exec(src) || [])[1];
  let blob;
  if (kind) {
    blob = await (await fetch(src)).blob();
  } else {
    const canvas = document.createElement("canvas");
    const scale = Math.min(2, 4000 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    blob = await canvasBlob(canvas);
  }
  return { bytes: await blob.arrayBuffer(), ext: kind === "jpeg" ? "jpg" : kind || "png", width, height };
}

// Fonts people have, for documents that will be edited in another app.
const OFFICE_FONTS = { "--font-sans": "Calibri, Arial, sans-serif", "--font-mono": 'Consolas, "Courier New", monospace' };

async function exportDocx({ html, mode }) {
  const root = parse(html);
  const title = titleOf(root);
  const [{ createDocx }] = await Promise.all([import("./markdown-docx.js"), embedImages(root)]);
  openDetails(root);
  const tokens = { ...readTokens(mode), ...OFFICE_FONTS };
  const css = resolveTokens(pageCss(mode) + MARKDOWN_CSS, tokens);
  const stage = openFrame(pageHtml({ title, css, body: root.innerHTML, mode }), PAGE_WIDTH);
  try {
    await settled(stage);
    const images = new Map();
    let missing = 0;
    const pictures = Array.from(stage.content.querySelectorAll("img, svg")).filter((el) => !el.closest(".katex") && !(el.parentElement && el.parentElement.closest("svg")));
    for (const el of pictures) {
      const remote = el.localName === "img" && !(el.getAttribute("src") || "").startsWith("data:");
      try {
        if (remote) throw new Error("Not embedded");
        images.set(el, await wordImage(el));
      } catch (e) {
        missing++;
      }
    }
    const color = (name) => resolveTokens(`var(${name})`, tokens).replace("#", "").toUpperCase();
    const blob = await createDocx({
      root: stage.content, title, images,
      colors: {
        page: color("--surface-raised"), text: color("--text-primary"), muted: color("--text-secondary"),
        link: color("--text-accent"), border: color("--border-default"), quote: color("--border-strong"),
        codeBg: color("--code-bg"), codeFg: color("--code-fg"), dark: mode === "dark",
      },
    });
    const name = safeFilename(title) + ".docx";
    downloadBlob(blob, name);
    return { message: `Saved ${name}`, warning: imageNote(missing) };
  } finally {
    stage.remove();
  }
}

/* ── Clipboard ───────────────────────────────────────────────────────────── */

async function writeClipboard(text, html) {
  try {
    if (html && window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([text], { type: "text/plain" }),
      })]);
      return;
    }
    if (!html) { await navigator.clipboard.writeText(text); return; }
  } catch (e) { /* blocked or unsupported: try the older route */ }
  let done = false;
  const onCopy = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData.setData("text/plain", text);
    if (html) e.clipboardData.setData("text/html", html);
    done = true;
  };
  document.addEventListener("copy", onCopy, true);
  try { document.execCommand("copy"); } finally { document.removeEventListener("copy", onCopy, true); }
  if (!done) throw new Error("Your browser blocked clipboard access");
}

const BLOCKS = /^(address|article|aside|blockquote|center|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|ul)$/;
const indentBy = (s, pad) => s.replace(/\n(?=[^\n])/g, "\n" + pad);

function plainText(root) {
  const inline = (n) => {
    if (n.nodeType === 3) return n.nodeValue.replace(/\s+/g, " ");
    if (n.nodeType !== 1 || /^(style|script|template|svg)$/.test(n.localName)) return "";
    if (n.localName === "br") return "\n";
    if (n.localName === "img") return n.getAttribute("alt") || "";
    if (n.localName === "input") return n.hasAttribute("checked") ? "[x] " : "[ ] ";
    if (n.classList.contains("katex")) return n.getAttribute("data-tex") || "";
    return Array.from(n.childNodes, inline).join("");
  };
  const tidy = (s) => s.replace(/ *\n */g, "\n").replace(/ {2,}/g, " ").trim();
  const block = (el) => {
    const tag = el.localName;
    if (el.classList.contains("katex-display")) return tidy(inline(el));
    if (tag === "pre") return el.textContent.replace(/\n$/, "");
    if (tag === "hr") return "---";
    if (tag === "table") {
      return Array.from(el.rows, (r) => Array.from(r.cells, (c) => tidy(inline(c)).replace(/\s+/g, " ")).join("\t")).join("\n");
    }
    if (tag === "ul" || tag === "ol") {
      let n = el.hasAttribute("start") ? Number(el.getAttribute("start")) : 1;
      return Array.from(el.children, (li) => {
        const task = li.querySelector(':scope > input[type="checkbox"], :scope > p:first-child > input[type="checkbox"]');
        const mark = task ? "" : tag === "ol" ? `${n++}. ` : "- ";
        return mark + indentBy(flow(li, "\n"), "  ");
      }).join("\n");
    }
    return flow(el, "\n\n");
  };
  const flow = (el, gap) => {
    const out = [];
    let run = "";
    const flush = () => { const s = tidy(run); if (s) out.push(s); run = ""; };
    el.childNodes.forEach((n) => {
      if (n.nodeType === 1 && (BLOCKS.test(n.localName) || n.classList.contains("katex-display"))) { flush(); const s = block(n); if (s) out.push(s); } else run += inline(n);
    });
    flush();
    return out.join(gap);
  };
  return flow(root, "\n\n");
}

const INHERITED = ["color", "font-family", "font-size", "font-weight", "font-style"];

// Rebuild the document with inline styles only: Word, Google Docs, mail clients and Teams all
// discard stylesheets and classes when pasting.
function richHtml(root) {
  const css = resolveTokens(pageCss("light") + MARKDOWN_CSS, { ...readTokens("light"), ...OFFICE_FONTS });
  const stage = openFrame(pageHtml({ title: "", css, body: root.innerHTML, mode: "light" }), PAGE_WIDTH);
  const styleOf = (el) => stage.doc.defaultView.getComputedStyle(el);
  const visible = (c) => c && c !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(c);
  const ink = styleOf(stage.content).color;

  const styles = (el, parent) => {
    const cs = styleOf(el);
    const up = styleOf(parent);
    const out = [];
    const filled = visible(cs.backgroundColor);
    INHERITED.forEach((p) => {
      const v = cs.getPropertyValue(p);
      // Leave ordinary text uncoloured so it adapts to the app it is pasted into.
      if (p === "color" ? (v === ink ? filled : v !== up.color || filled) : v !== up.getPropertyValue(p)) out.push(`${p}:${v}`);
    });
    if (filled) out.push(`background-color:${cs.backgroundColor}`);
    if (cs.textDecorationLine !== "none") out.push(`text-decoration:${cs.textDecorationLine}`);
    if (cs.display !== "inline") {
      if (/^(h[1-6]|p|ul|ol|blockquote|table|hr)$/.test(el.localName)) out.push(`margin-top:${cs.marginTop}`, `margin-bottom:${cs.marginBottom}`);
      const align = cs.textAlign.replace("-webkit-", "");
      if (/^(right|center|justify)$/.test(align)) out.push(`text-align:${align}`);
    }
    if (/^(blockquote|td|th|kbd|h[12])$/.test(el.localName)) out.push(`padding:${cs.padding}`);
    ["top", "right", "bottom", "left"].forEach((side) => {
      if (el.localName !== "table" && cs.getPropertyValue(`border-${side}-style`) !== "none" && parseFloat(cs.getPropertyValue(`border-${side}-width`))) {
        out.push(`border-${side}:${cs.getPropertyValue(`border-${side}-width`)} ${cs.getPropertyValue(`border-${side}-style`)} ${cs.getPropertyValue(`border-${side}-color`)}`);
      }
    });
    if (el.localName === "table") out.push("border-collapse:collapse");
    return out.length ? ` style="${escapeHtml(out.join(";"))}"` : "";
  };

  // Code becomes a one-cell table: the only container whose background every target keeps.
  const codeBlock = (pre) => {
    const lines = (n) => {
      if (n.nodeType === 3) {
        return escapeHtml(n.nodeValue).replace(/\t/g, "    ").replace(/^ +| {2,}/gm, (s) => "&nbsp;".repeat(s.length)).replace(/\r?\n/g, "<br>");
      }
      if (n.nodeType !== 1) return "";
      const inner = Array.from(n.childNodes, lines).join("");
      const cs = styleOf(n);
      return n.localName === "span" ? `<span style="color:${cs.color}${cs.fontStyle === "italic" ? ";font-style:italic" : ""}">${inner}</span>` : inner;
    };
    const code = styleOf(pre.querySelector("code") || pre);
    const bg = styleOf(pre).backgroundColor;
    const body = lines(pre).replace(/(<br>)+((?:<\/span>)*)$/, "$2");
    return `<table style="border-collapse:collapse;width:100%;margin:12px 0"><tr><td style="background-color:${bg};color:${code.color};padding:12px 14px;border:none;text-align:left">` +
      `<span style="font-family:${escapeHtml(OFFICE_FONTS["--font-mono"])};font-size:${code.fontSize};color:${code.color}">${body}</span></td></tr></table>`;
  };

  // Not here on purpose: Word reads <del>/<ins> as tracked changes and ignores <mark>.
  const KEEP = /^(a|b|blockquote|br|caption|code|dd|dl|dt|em|h[1-6]|hr|i|kbd|li|ol|p|s|strong|sub|sup|table|tbody|td|tfoot|th|thead|tr|u|ul)$/;
  const RENAME = { del: "s", strike: "s", ins: "u" };
  // Word joins tables that touch, and code blocks are tables here.
  const apart = (n) => (n.nextElementSibling && /^(table|pre)$/.test(n.nextElementSibling.localName) ? '<p style="margin:0;font-size:6px">&nbsp;</p>' : "");
  const attrs = (el, names) => names.filter((n) => el.hasAttribute(n)).map((n) => ` ${n}="${escapeHtml(el.getAttribute(n))}"`).join("");

  const convert = (n, parent) => {
    if (n.nodeType === 3) return escapeHtml(n.nodeValue);
    if (n.nodeType !== 1 || /^(style|script|template|source)$/.test(n.localName)) return "";
    const tag = n.localName;
    if (n.classList.contains("katex")) {
      const math = n.querySelector("math");
      const body = math ? mathToHtml(math) : escapeHtml(n.textContent);
      const span = `<span style="font-family:Cambria Math,Cambria,serif">${body}</span>`;
      return n.parentElement.classList.contains("katex-display") ? `<p style="text-align:center;margin:12px 0">${span}</p>` : span;
    }
    if (tag === "pre") return codeBlock(n) + apart(n);
    if (tag === "input") return n.hasAttribute("checked") ? "☑ " : "☐ ";
    if (tag === "img") return n.getAttribute("src") ? `<img src="${escapeHtml(n.src)}"${attrs(n, ["alt", "width", "height"])}>` : "";
    if (tag === "svg") return `<img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(n))}">`;
    const inner = Array.from(n.childNodes, (c) => convert(c, n)).join("");
    if (tag === "br" || tag === "hr") return `<${tag}>`;
    // Block formulas sit inside <p>; a paragraph can't contain another one.
    if (tag === "p" && n.querySelector(".katex-display")) return inner;
    const href = tag === "a" ? n.getAttribute("href") : null;
    // In-page links (footnotes) lead nowhere once pasted, so keep just their text.
    if (tag === "a" && (!href || href.startsWith("#"))) return inner;
    const name = RENAME[tag] || KEEP.test(tag) ? RENAME[tag] || tag : styleOf(n).display === "inline" ? "span" : "div";
    return `<${name}${href ? ` href="${escapeHtml(n.href)}"` : ""}${attrs(n, ["start", "colspan", "rowspan"])}${styles(n, parent)}>${inner}</${name}>${tag === "table" ? apart(n) : ""}`;
  };

  try {
    openDetails(stage.content);
    const cs = styleOf(stage.content);
    const body = Array.from(stage.content.childNodes, (c) => convert(c, stage.content)).join("");
    return `<meta charset="utf-8"><div style="${escapeHtml(`font-family:${cs.fontFamily};font-size:${cs.fontSize};line-height:1.5`)}">${body}</div>`;
  } finally {
    stage.remove();
  }
}

async function copyMarkdown({ markdown }) {
  await writeClipboard(markdown);
  return { message: "Markdown copied" };
}

async function copyText({ html }) {
  await writeClipboard(plainText(parse(html)));
  return { message: "Plain text copied" };
}

async function copyHtml({ html }) {
  await writeClipboard(parse(html).innerHTML.trim());
  return { message: "HTML copied" };
}

// No awaits before the clipboard write: Safari only allows it directly after the click.
async function copyRich({ html }) {
  const root = parse(html);
  await writeClipboard(plainText(root), richHtml(root));
  return { message: "Formatted text copied" };
}

export const EXPORT_ACTIONS = {
  md: exportMarkdown, html: exportHtml, pdf: exportPdf, png: exportPng, docx: exportDocx,
  "copy-md": copyMarkdown, "copy-text": copyText, "copy-html": copyHtml, "copy-rich": copyRich,
};
