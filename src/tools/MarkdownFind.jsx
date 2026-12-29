// Pocket — Find and Replace for the Markdown editor: the search panel, plus the highlight layer
// behind the textarea (a textarea can't highlight ranges itself, so an invisible copy of its
// text carries the marks). Replacements go through the editor's own `apply`, keeping undo.
import React from "react";
import { Input } from "../../Pocket Design System/components/forms/Input.jsx";
import { Button } from "../../Pocket Design System/components/core/Button.jsx";
import { IconButton } from "../../Pocket Design System/components/core/IconButton.jsx";
import { Badge } from "../../Pocket Design System/components/core/Badge.jsx";
import { findMatches, matchFrom, replaceMatch, replaceAllMatches } from "./markdown-find.js";

// Most highlights drawn at once; the count and Replace all still cover every match.
const MARK_LIMIT = 1000;
// execCommand slows quadratically with the lines it inserts (about 1s at 500). Past this,
// Replace all writes the text directly and keeps its own undo record.
const UNDOABLE_LINES = 400;

// Everything that affects where the textarea wraps its text.
const COPIED_STYLES = [
  "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "wordSpacing", "lineHeight",
  "tabSize", "textIndent", "textTransform", "whiteSpace", "wordBreak", "overflowWrap",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
];

const OPTIONS = [
  { key: "caseSensitive", icon: "case-sensitive", label: "Match case" },
  { key: "wholeWord", icon: "whole-word", label: "Match whole word" },
  { key: "regex", icon: "regex", label: "Use regular expression" },
];

const css = `
.pkt-mdf {
  flex: none; display: flex; flex-direction: column; gap: 6px; padding: 6px 8px;
  border-bottom: 1px solid var(--border-subtle); background: var(--surface-raised);
}
.pkt-mdf-row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.pkt-mdf-field { flex: 1; min-width: 140px; }
.pkt-mdf-status { min-width: 76px; text-align: center; font-family: var(--font-sans); font-size: var(--text-xs); color: var(--text-secondary); }
.pkt-mdf-marks {
  position: absolute; top: 0; left: 0; overflow: hidden; pointer-events: none;
  box-sizing: border-box; color: transparent; user-select: none;
}
.pkt-mdf-marks mark {
  color: transparent; border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--accent) 24%, transparent);
}
.pkt-mdf-marks mark[data-current] {
  background: color-mix(in srgb, var(--accent) 50%, transparent);
  box-shadow: 0 0 0 1px var(--accent);
}
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-mdf")) {
  const s = document.createElement("style"); s.id = "pkt-css-mdf"; s.textContent = css;
  document.head.appendChild(s);
}

// An off-screen element that wraps text exactly as the textarea `el` does.
function mirrorOf(el) {
  const style = window.getComputedStyle(el);
  const mirror = document.createElement("div");
  for (const key of COPIED_STYLES) mirror.style[key] = style[key];
  Object.assign(mirror.style, { position: "absolute", visibility: "hidden", boxSizing: "border-box", width: el.clientWidth + "px", paddingBottom: "0" });
  return { mirror, style };
}

/** Scroll offset that puts the line holding `position` at the top of the textarea `el`. */
export function textTop(el, position) {
  const { mirror, style } = mirrorOf(el);
  mirror.textContent = el.value.slice(0, position) + " ";
  document.body.appendChild(mirror);
  const top = mirror.offsetHeight - (parseFloat(style.lineHeight) || 20) - (parseFloat(style.paddingTop) || 0);
  mirror.remove();
  return Math.max(0, top);
}

// Wrapped height of each distinct source line, for one width and font. A line wraps the same
// wherever it sits, so after an edit only the lines that are new need laying out.
const heights = new Map();
let measuredFor = "";
const HEIGHTS_LIMIT = 100000;
// A font arriving late changes how lines wrap.
if (typeof document !== "undefined") document.fonts?.addEventListener("loadingdone", () => heights.clear());

/** textTop for many 0-based line numbers, with at most one layout. */
export function lineTops(el, lines) {
  if (!lines.length) return [];
  const { mirror, style } = mirrorOf(el);
  const signature = el.clientWidth + "|" + COPIED_STYLES.map((key) => style[key]).join("|");
  if (signature !== measuredFor || heights.size > HEIGHTS_LIMIT) heights.clear();
  measuredFor = signature;

  const above = el.value.split("\n").slice(0, lines.reduce((max, line) => Math.max(max, line), 0));
  const unknown = Array.from(new Set(above)).filter((text) => !heights.has(text));
  if (unknown.length) {
    const rows = unknown.map((text) => {
      const row = mirror.appendChild(document.createElement("div"));
      row.textContent = text || " "; // an empty line is still one row high
      return row;
    });
    document.body.appendChild(mirror);
    // Not offsetHeight: rounding each line would add up over thousands of them.
    rows.forEach((row, i) => heights.set(unknown[i], row.getBoundingClientRect().height));
    mirror.remove();
  }

  const tops = [0];
  for (const text of above) tops.push(tops[tops.length - 1] + heights.get(text));
  return lines.map((line) => tops[line]);
}

function marked(text, matches, current) {
  const first = Math.max(0, Math.min(current - MARK_LIMIT / 2, matches.length - MARK_LIMIT));
  const parts = [];
  let last = 0;
  for (let i = first; i < Math.min(matches.length, first + MARK_LIMIT); i++) {
    const { start, end } = matches[i];
    parts.push(text.slice(last, start),
      <mark key={start} data-current={i === current ? "" : undefined}>{text.slice(start, end)}</mark>);
    last = end;
  }
  // The trailing space gives a final newline its line, as the textarea does.
  parts.push(text.slice(last) + " ");
  return parts;
}

/**
 * `area()` returns the textarea, `apply(edit)` types an edit into it, `onChange(text)` stores a
 * direct write. → { panel, marks, show(), hide(), moveTo(position), edited(), history(dir), isOpen }
 */
export function useMarkdownFind({ text, area, apply, onChange }) {
  const [isOpen, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [replacement, setReplacement] = React.useState("");
  const [options, setOptions] = React.useState({ caseSensitive: false, wholeWord: false, regex: false });
  const [anchor, setAnchor] = React.useState(0); // the current match is the first one from here
  const [note, setNote] = React.useState("");
  const [reveal, setReveal] = React.useState(0); // bumped to scroll the current match into view
  const [focusRequest, setFocusRequest] = React.useState(0);
  const panelRef = React.useRef(null);
  const marksRef = React.useRef(null);
  const revealed = React.useRef(0);
  const bulk = React.useRef({ undo: [], redo: [] }); // large replacements: { before, after }

  const { matches, error } = React.useMemo(
    () => (isOpen ? findMatches(text, query, options) : { matches: [], error: null }),
    [isOpen, text, query, options]
  );
  const current = matchFrom(matches, anchor);

  const scroll = () => setReveal((n) => n + 1);

  const show = () => {
    const el = area();
    if (document.activeElement === el || !isOpen) {
      const picked = el.value.slice(el.selectionStart, el.selectionEnd);
      if (picked && !picked.includes("\n")) {
        setQuery(options.regex ? picked.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&") : picked);
      }
      setAnchor(el.selectionStart);
    }
    setNote("");
    setOpen(true);
    setFocusRequest((n) => n + 1);
    scroll();
  };

  // Leaves the current match selected, ready to type over.
  const hide = () => {
    const el = area();
    setOpen(false);
    el.focus({ preventScroll: true });
    if (matches[current]) el.setSelectionRange(matches[current].start, matches[current].end);
  };

  const step = (by) => {
    if (!matches.length) return;
    const next = matches[(current + by + matches.length) % matches.length];
    setAnchor(next.start);
    setNote("");
    area().setSelectionRange(next.start, next.end);
    scroll();
  };

  const write = (value) => {
    const el = area();
    el.setRangeText(value, 0, el.value.length);
    onChange(el.value);
  };

  // Steps over a large replacement when the textarea is exactly as it left it; otherwise the
  // browser's own history is what comes next. → true if handled.
  const history = (dir) => {
    const stacks = bulk.current, el = area();
    const entry = stacks[dir][stacks[dir].length - 1];
    if (!entry || el.value !== (dir === "undo" ? entry.after : entry.before)) return false;
    stacks[dir].pop();
    stacks[dir === "undo" ? "redo" : "undo"].push(entry);
    write(dir === "undo" ? entry.before : entry.after);
    el.focus({ preventScroll: true });
    setNote("");
    return true;
  };

  const replaceOne = () => {
    if (!matches[current]) return;
    const edit = replaceMatch(matches[current], replacement, options);
    const focused = document.activeElement;
    apply(edit); // moves focus to the textarea
    if (focused.tagName === "INPUT") focused.focus({ preventScroll: true });
    setAnchor(edit.end); // past the replacement, even if it matches again
    setNote("Replaced 1");
    scroll();
  };

  const replaceEvery = () => {
    const edit = replaceAllMatches(text, matches, replacement, options);
    if (!edit) return;
    const count = matches.length;
    if (edit.insert.split("\n").length <= UNDOABLE_LINES) {
      apply(edit);
    } else {
      const before = area().value;
      write(before.slice(0, edit.from) + edit.insert + before.slice(edit.to));
      bulk.current.undo.push({ before, after: area().value });
      bulk.current.redo = [];
      area().focus({ preventScroll: true }); // ready for Ctrl+Z
      area().setSelectionRange(edit.start, edit.end);
    }
    setAnchor(edit.from);
    setNote("Replaced " + count.toLocaleString());
  };

  const change = (set) => (value) => { set(value); setNote(""); scroll(); };
  const changeQuery = change(setQuery);
  const changeOptions = change(setOptions);

  React.useEffect(() => {
    if (!focusRequest) return;
    const input = panelRef.current && panelRef.current.querySelector("input");
    if (input) { input.focus({ preventScroll: true }); input.select(); }
  }, [focusRequest]);

  // Keep the highlight layer on top of the textarea's text, and scroll to the current match.
  const sync = () => {
    const layer = marksRef.current;
    if (!layer) return;
    const el = area();
    const style = window.getComputedStyle(el);
    for (const key of COPIED_STYLES) layer.style[key] = style[key];
    layer.style.width = el.clientWidth + "px"; // excludes the scrollbar
    layer.style.height = el.clientHeight + "px";
    layer.scrollTop = el.scrollTop;
  };

  React.useLayoutEffect(() => {
    if (!isOpen) return;
    sync();
    const el = area();
    if (revealed.current === reveal || !el.clientHeight) return;
    revealed.current = reveal;
    const mark = marksRef.current.querySelector("[data-current]");
    if (!mark) return;
    const top = mark.offsetTop, bottom = top + mark.offsetHeight;
    if (top < el.scrollTop || bottom > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, top - el.clientHeight / 2);
      sync();
    }
  });

  React.useEffect(() => {
    if (!isOpen) return;
    const el = area();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    el.addEventListener("scroll", sync);
    return () => { observer.disconnect(); el.removeEventListener("scroll", sync); };
  });

  const onEnter = (action) => (e) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    action(e);
  };

  const status = error ? <Badge kind="danger">{error}</Badge>
    : !query ? null
    : !matches.length ? <Badge kind="warn">No results</Badge>
    : `${(current + 1).toLocaleString()} of ${matches.length.toLocaleString()}`;

  const panel = isOpen ? (
    <div className="pkt-mdf" role="search" aria-label="Find and replace" ref={panelRef}>
      <div className="pkt-mdf-row">
        <div className="pkt-mdf-field">
          <Input mono aria-label="Find" placeholder="Find" value={query} spellCheck={false}
            onChange={(e) => changeQuery(e.target.value)} onKeyDown={onEnter((e) => step(e.shiftKey ? -1 : 1))} />
        </div>
        {OPTIONS.map(({ key, icon, label }) => (
          <IconButton key={key} size="sm" icon={icon} label={label} active={options[key]} aria-pressed={options[key]}
            onClick={() => changeOptions({ ...options, [key]: !options[key] })} />
        ))}
        <span className="pkt-mdf-status" role="status">{status}</span>
        <IconButton size="sm" icon="chevron-up" label="Previous match (Shift+Enter)" disabled={!matches.length} onClick={() => step(-1)} />
        <IconButton size="sm" icon="chevron-down" label="Next match (Enter)" disabled={!matches.length} onClick={() => step(1)} />
        <IconButton size="sm" icon="x" label="Close (Esc)" onClick={hide} />
      </div>
      <div className="pkt-mdf-row">
        <div className="pkt-mdf-field">
          <Input mono aria-label="Replace" placeholder="Replace" value={replacement} spellCheck={false}
            onChange={(e) => { setReplacement(e.target.value); setNote(""); }} onKeyDown={onEnter(replaceOne)} />
        </div>
        <Button variant="secondary" size="sm" disabled={!matches.length} onClick={replaceOne}>Replace</Button>
        <Button variant="secondary" size="sm" disabled={!matches.length} onClick={replaceEvery}>Replace all</Button>
        <span className="pkt-mdf-status" role="status">{note}</span>
      </div>
    </div>
  ) : null;

  const marks = isOpen ? (
    <div className="pkt-mdf-marks" aria-hidden="true" ref={marksRef}>{marked(text, matches, current)}</div>
  ) : null;

  return {
    panel, marks, isOpen, show, hide, history,
    moveTo: (position) => { if (isOpen) setAnchor(position); },
    edited: () => { bulk.current.redo = []; setNote(""); },
  };
}
