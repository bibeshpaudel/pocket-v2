// Pocket Notes — the row under the editor with the note's backlinks, outgoing links and related
// notes. Each is a disclosure and at most one is open, so the editor keeps its room. All of it is
// derived from the link index (notes-links.js); nothing here is stored.
import React from "react";
import { Icon } from "../Pocket Design System/components/core/Icon.jsx";
import { Button } from "../Pocket Design System/components/core/Button.jsx";
import { Badge } from "../Pocket Design System/components/core/Badge.jsx";
import { displayTitle, previewOf } from "./notes-title.js";
import { backlinks, linkExcerpt, outgoingLinks, relatedNotes, targetStatus } from "./notes-links.js";

const LIMIT = 50; // rows shown until "Show all"

const css = `
.pkt-notes-links { flex: none; display: flex; flex-direction: column; gap: var(--space-1); max-height: 40%; font-family: var(--font-sans); }
.pkt-notes-links__heads { flex: none; display: flex; flex-wrap: wrap; gap: var(--space-1); }
.pkt-notes-links__head {
  display: inline-flex; align-items: center; gap: var(--space-1); min-height: 28px; padding: 0 var(--space-2);
  border: none; border-radius: var(--radius-md); background: transparent; cursor: pointer;
  font-family: var(--font-sans); font-size: var(--text-xs); font-weight: var(--weight-semibold); color: var(--text-secondary);
}
.pkt-notes-links__head:hover, .pkt-notes-links__head--on { background: var(--surface-hover); color: var(--text-primary); }
.pkt-notes-links__count { font-weight: var(--weight-regular); color: var(--text-tertiary); }
.pkt-notes-links__body {
  flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; margin: 0; padding: var(--space-1); list-style: none;
  border: 1px solid var(--border-subtle); border-radius: var(--radius-md); background: var(--surface-app);
}
.pkt-notes-links__none { padding: var(--space-2); font-size: var(--text-xs); color: var(--text-tertiary); }
.pkt-notes-links__row {
  box-sizing: border-box; width: 100%; padding: var(--space-1) var(--space-2); border: none; border-radius: var(--radius-md);
  background: transparent; text-align: left; font-family: var(--font-sans);
}
button.pkt-notes-links__row { cursor: pointer; }
button.pkt-notes-links__row:hover { background: var(--surface-hover); }
.pkt-notes-links__title { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-sm); color: var(--text-primary); }
.pkt-notes-links__name, .pkt-notes-links__sub { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pkt-notes-links__sub { display: block; font-size: var(--text-xs); color: var(--text-tertiary); }
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-notes-links")) {
  const s = document.createElement("style"); s.id = "pkt-css-notes-links"; s.textContent = css;
  document.head.appendChild(s);
}

const why = ({ linksTo, linkedFrom, tags }) => [
  linksTo && linkedFrom ? "Linked both ways" : linksTo ? "Linked from this note" : linkedFrom ? "Links to this note" : "",
  tags.map((t) => "#" + t).join("  "),
].filter(Boolean).join(" · ");

// → [{ id, title, sub, badge }]; a row without a title can't be opened.
function rowsOf(section, note, notes, index) {
  if (section === "related") {
    return relatedNotes(notes, index, note.id).map((r) => ({ id: r.note.id, title: displayTitle(r.note), sub: why(r) }));
  }
  const ids = section === "backlinks" ? backlinks(index, note.id) : outgoingLinks(index, note.id);
  const wanted = new Set(ids);
  const byId = new Map(notes.filter((n) => wanted.has(n.id)).map((n) => [n.id, n]));
  return ids.map((id) => {
    const other = byId.get(id);
    if (!other) return { id, sub: linkExcerpt(note, id) };
    return {
      id, title: displayTitle(other),
      sub: section === "backlinks" ? linkExcerpt(other, note.id) : previewOf(other),
      badge: targetStatus(index, id) === "trashed" ? "In Trash" : null,
    };
  });
}

const EMPTY = {
  backlinks: "No other note links here yet.",
  outgoing: "This note doesn't link to other notes yet. Use “Insert note link” in the toolbar.",
  related: "Nothing related yet. Linked notes and notes with the same tags appear here.",
};

/** `section` is the open one ("backlinks", "outgoing", "related" or null). Give it a key made from
    the note's id. `onOpen(id)` opens a note. */
export function NoteLinks({ note, notes, index, section, onSection, onOpen }) {
  const [all, setAll] = React.useState(false);
  const bodyId = React.useId();
  const rows = React.useMemo(() => (section ? rowsOf(section, note, notes, index) : []), [section, note, notes, index]);
  const heads = [
    ["backlinks", "Backlinks", backlinks(index, note.id).length],
    ["outgoing", "Outgoing links", outgoingLinks(index, note.id).length],
    ["related", "Related notes"],
  ];
  return (
    <section className="pkt-notes-links" aria-label="Linked notes">
      <div className="pkt-notes-links__heads">
        {heads.map(([id, label, count]) => {
          const on = id === section;
          return (
            <button key={id} type="button" className={"pkt-notes-links__head" + (on ? " pkt-notes-links__head--on" : "")}
              aria-expanded={on} aria-controls={on ? bodyId : undefined} onClick={() => { setAll(false); onSection(on ? null : id); }}>
              <Icon name="chevron-right" size={12} style={{ transform: on ? "rotate(90deg)" : undefined }} />
              {label}
              {count === undefined ? null : <span className="pkt-notes-links__count">{count}</span>}
            </button>
          );
        })}
      </div>
      {section ? (
        <ul className="pkt-notes-links__body" id={bodyId}>
          {rows.length ? null : <li className="pkt-notes-links__none">{EMPTY[section]}</li>}
          {(all ? rows : rows.slice(0, LIMIT)).map((r) => {
            const Row = r.title ? "button" : "div";
            return (
              <li key={r.id}>
                <Row className="pkt-notes-links__row" {...(r.title ? { type: "button", onClick: () => onOpen(r.id) } : null)}>
                  <span className="pkt-notes-links__title">
                    <span className="pkt-notes-links__name">{r.title || "Missing note"}</span>
                    {r.title ? null : <Badge kind="warn">Deleted</Badge>}
                    {r.badge ? <Badge>{r.badge}</Badge> : null}
                  </span>
                  <span className="pkt-notes-links__sub">{r.sub}</span>
                </Row>
              </li>
            );
          })}
          {!all && rows.length > LIMIT ? <li><Button variant="ghost" size="sm" onClick={() => setAll(true)}>Show all {rows.length}</Button></li> : null}
        </ul>
      ) : null}
    </section>
  );
}
