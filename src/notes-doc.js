// Pocket Notes — the rich-text document of a note. Pure and deterministic: no DOM,
// storage or editor library (the editor chunk is lazy, and this is not part of it).
//
// A note keeps its formatting in `doc` (ProseMirror JSON) and a plain-text copy of it in
// `content`, which titles and list previews read. Notes written before the rich editor
// have `content` only, and stay that way until they are edited.
import { setContent } from "./notes-title.js";

const paragraph = (line) => (line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" });

/** One paragraph per line, taken literally: Markdown-looking text is not interpreted. */
export function textToDoc(text) {
  return { type: "doc", content: String(text || "").split(/\r\n?|\n/).map(paragraph) };
}

// The text of a textblock: its text runs and hard breaks.
const inlineText = (nodes) => nodes.map((n) => (n.type === "hardBreak" ? "\n" : n.text || "")).join("");

/** A line per block. Also accepts a list of nodes, such as a copied selection. */
export function docToText(doc) {
  if (Array.isArray(doc)) {
    return doc.some((n) => n.type === "text" || n.type === "hardBreak") ? inlineText(doc) : doc.map(docToText).join("\n");
  }
  if (!doc) return "";
  if (doc.type === "text" || doc.type === "hardBreak") return inlineText([doc]);
  return docToText(doc.content || []);
}

/** The document to open. `content` wins if the two disagree (e.g. an older build of the
    app edited the text and carried the stale `doc` along). */
export function noteDoc(note) {
  return note.doc && docToText(note.doc) === note.content ? note.doc : textToDoc(note.content);
}

export function setDoc(note, doc) {
  return { ...setContent(note, docToText(doc)), doc };
}

/** What the link field accepts, as a full URL; "" for anything else (javascript:, …). */
export function normalizeUrl(input) {
  const url = String(input || "").trim();
  if (!url || /\s/.test(url)) return "";
  if (/^(https?:\/\/|mailto:|tel:)./i.test(url)) return url;
  if (/^[^@/:]+@[^@/:]+\.[^@/:]+$/.test(url)) return "mailto:" + url;
  // A bare host such as "example.com/path" or "localhost:3000".
  if (/^(localhost|[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+)(:\d+)?([/?#].*)?$/iu.test(url)) return "https://" + url;
  return "";
}
