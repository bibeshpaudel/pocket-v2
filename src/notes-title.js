// Pocket Notes — the note record and its automatic title. Pure and deterministic: no
// DOM, storage, clock or network.
//
// A note is { id, title, content, titleManuallyEdited, updatedAt }.

export const TITLE_MAX = 60;
export const UNTITLED = "Untitled Note";

const SCAN_LIMIT = 5000; // a title never needs more than the start of a large paste
const WRAPPED_LINE = 40; // shorter lines are treated as deliberate, not hard-wrapped
const MIN_WORD_CUT = 30; // cutting at a space before this would waste too much of the title

const MEANINGFUL = /[\p{L}\p{N}\p{Extended_Pictographic}]/u;
// Periods after these (and after a single capital, as in initials) don't end a sentence.
const ABBREVIATION = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|approx|e\.g|i\.e|\p{Lu})\.$/u;

// Strip Markdown decoration and collapse whitespace.
function cleanLine(line) {
  if (/^\s*(```|~~~)/.test(line)) return ""; // code fence
  return line
    .replace(/<!--.*?-->/g, " ")
    .replace(/[\u200B\u2060\uFEFF]/g, "")
    .replace(/^\s*(?:>\s*)*/, "")
    .replace(/^(?:#{1,6}|[-*+•]|\d{1,3}[.)])(?:\s+|$)/, "")
    .replace(/^\[[ xX]?\](?:\s+|$)/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__(?=\S)(.*?\S)__|~~|`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// The first meaningful line, plus the lines a hard wrap split off from it.
function firstBlock(content) {
  const lines = content.trimStart().slice(0, SCAN_LIMIT).split(/\r\n|\r|\n|\u2028|\u2029/);
  const start = lines.findIndex((l) => MEANINGFUL.test(cleanLine(l)));
  if (start < 0) return "";
  let block = cleanLine(lines[start]);
  let last = block;
  for (let i = start + 1; i < lines.length; i++) {
    const next = lines[i].trim();
    if (last.length < WRAPPED_LINE || /[.!?…:。！？]$/.test(last) || !/^\p{Ll}/u.test(next)) break;
    last = cleanLine(next);
    block += " " + last;
  }
  return block;
}

function firstSentence(text) {
  const end = /[.!?…]+["'”’)\]]*(?=\s|$)|[。！？]/g;
  let match;
  while ((match = end.exec(text))) {
    const sentence = text.slice(0, match.index + match[0].length);
    if (ABBREVIATION.test(sentence)) continue;
    if (MEANINGFUL.test(sentence)) return sentence;
  }
  return text;
}

// At most TITLE_MAX characters including the ellipsis, cut between words when possible.
function truncate(text) {
  const chars = Array.from(text); // code points, so a surrogate pair is never split
  if (chars.length <= TITLE_MAX) return text;
  const head = chars.slice(0, TITLE_MAX).join("");
  const space = head.lastIndexOf(" ");
  const cut = space >= MIN_WORD_CUT ? head.slice(0, space) : chars.slice(0, TITLE_MAX - 1).join("");
  return cut.replace(/[\s,;:.\-–—(]+$/, "") + "…";
}

export function generateTitle(content) {
  const sentence = firstSentence(firstBlock(String(content || "")));
  // A title doesn't need its closing period; "?" and "!" carry meaning and stay.
  return truncate(sentence.replace(/(?<!\.)[.。]$/, "").trim()) || UNTITLED;
}

/** Bring a stored record (including the old { id, text, updatedAt } shape) up to date. */
export function normalizeNote(note) {
  const { text, ...rest } = note;
  const content = typeof note.content === "string" ? note.content : String(text || "");
  const title = typeof note.title === "string" ? note.title : "";
  // A stored title with no flag is kept as manual, so it is never overwritten.
  const manual = title.trim() !== "" && note.titleManuallyEdited !== false;
  return { ...rest, content, title: manual ? title : generateTitle(content), titleManuallyEdited: manual };
}

export function setContent(note, content) {
  return { ...note, content, title: note.titleManuallyEdited ? note.title : generateTitle(content) };
}

/** A blank title hands the note back to automatic titling. */
export function setTitle(note, title) {
  return { ...note, title, titleManuallyEdited: title.trim() !== "" };
}

const PREVIEW_MAX = 200; // lists show far less than this

/** The text after the title. A manual title isn't taken from the content, so its preview starts at
    the first line. */
export function previewOf(note) {
  const lines = note.content.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.slice(note.titleManuallyEdited ? 0 : 1).join(" ").slice(0, PREVIEW_MAX) || "No additional text";
}

/** The title to show; `title` is only blank while the user is retyping it. */
export function displayTitle(note) {
  return note.titleManuallyEdited ? note.title.trim() : generateTitle(note.content);
}
