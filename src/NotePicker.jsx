// Pocket Notes — a search field with a list of notes to choose one from. Used by the editor (insert a
// link) and the graph (find a note), both lazy, so it is not part of the main bundle.
import React from "react";
import { Input } from "../Pocket Design System/components/forms/Input.jsx";
import { displayTitle, previewOf } from "./notes-title.js";
import { normalizeQuery, searchTitles } from "./notes-search.js";

const LIMIT = 50; // rows shown; typing narrows the rest

const css = `
.pkt-pick { position: relative; flex: 1 1 220px; min-width: 0; }
.pkt-pick__pop {
  position: absolute; z-index: 3; top: calc(100% + var(--space-1)); left: 0; right: 0; max-width: 460px; max-height: 260px;
  overflow-y: auto; overscroll-behavior: contain; margin: 0; padding: var(--space-1); list-style: none;
  background: var(--surface-raised); border: 1px solid var(--border-default); border-radius: var(--radius-lg); box-shadow: var(--shadow-3);
  font-family: var(--font-sans);
}
.pkt-pick__opt { padding: var(--space-2); border-radius: var(--radius-md); cursor: pointer; }
.pkt-pick__opt--on { background: var(--surface-hover); }
.pkt-pick__title, .pkt-pick__sub { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pkt-pick__title { font-size: var(--text-sm); color: var(--text-primary); }
.pkt-pick__sub, .pkt-pick__none { font-size: var(--text-xs); color: var(--text-tertiary); }
.pkt-pick__none { padding: var(--space-2); }
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-pick")) {
  const s = document.createElement("style"); s.id = "pkt-css-pick"; s.textContent = css;
  document.head.appendChild(s);
}

/** `notes` in the order to show them. The list opens with the field, or once there is a query if
    `quiet`. Escape clears a quiet field first and is left to the parent when there is nothing to clear. */
export function NotePicker({ notes, label, placeholder = "Search notes by title…", quiet = false, autoFocus = false, onPick, onQuery }) {
  const [query, setQuery] = React.useState("");
  const [at, setAt] = React.useState(0);
  const [closed, setClosed] = React.useState(false);
  const listId = React.useId();
  const list = React.useRef(null);
  const search = normalizeQuery(query);
  const found = React.useMemo(() => searchTitles(notes, search), [notes, search]);
  const shown = found.slice(0, LIMIT);
  const open = quiet ? !!search && !closed : true;
  const current = Math.min(at, shown.length - 1);
  const optionId = (i) => listId + "-" + i;

  const change = (value) => { setQuery(value); setAt(0); setClosed(false); onQuery?.(normalizeQuery(value)); };
  const pick = (note) => { if (quiet) change(""); onPick(note); };

  React.useEffect(() => {
    if (open) list.current?.children[current]?.scrollIntoView({ block: "nearest" });
  }, [open, current]);

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) setClosed(false);
      else if (shown.length) setAt((current + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open && shown[current]) pick(shown[current]);
    } else if (e.key === "Escape" && quiet && query) {
      e.stopPropagation();
      change("");
    }
  };

  return (
    <div className="pkt-pick">
      <Input role="combobox" aria-label={label} aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && shown.length ? optionId(current) : undefined}
        placeholder={placeholder} autoComplete="off" spellCheck={false} autoFocus={autoFocus}
        value={query} onChange={(e) => change(e.target.value)} onKeyDown={onKeyDown}
        onBlur={() => setClosed(true)} onFocus={() => setClosed(false)} />
      {open ? (
        <ul ref={list} id={listId} className="pkt-pick__pop" role="listbox" aria-label="Notes"
          onMouseDown={(e) => e.preventDefault() /* keep focus in the field */}>
          {shown.map((note, i) => (
            <li key={note.id} id={optionId(i)} role="option" aria-selected={i === current}
              className={"pkt-pick__opt" + (i === current ? " pkt-pick__opt--on" : "")}
              onMouseMove={() => { if (i !== current) setAt(i); }} onClick={() => pick(note)}>
              <span className="pkt-pick__title">{displayTitle(note)}</span>
              <span className="pkt-pick__sub">{previewOf(note)}</span>
            </li>
          ))}
          {found.length > shown.length ? <li className="pkt-pick__none" role="presentation">{found.length - shown.length} more. Keep typing to narrow the list.</li> : null}
          {found.length ? null : <li className="pkt-pick__none" role="presentation">{search ? `No note title matches “${query.trim()}”.` : "No other notes yet."}</li>}
        </ul>
      ) : null}
    </div>
  );
}
