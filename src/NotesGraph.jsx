// Pocket Notes — the graph view: the notes around one note, or all of them, as a graph or as a list.
// Loaded lazily by Notes.jsx. The graph only changes with the link index, not with every edit.
import React from "react";
import { Icon } from "../Pocket Design System/components/core/Icon.jsx";
import { IconButton } from "../Pocket Design System/components/core/IconButton.jsx";
import { Button } from "../Pocket Design System/components/core/Button.jsx";
import { SegmentedControl } from "../Pocket Design System/components/forms/SegmentedControl.jsx";
import { Switch } from "../Pocket Design System/components/forms/Switch.jsx";
import { EmptyState } from "../Pocket Design System/components/surfaces/EmptyState.jsx";
import { displayTitle } from "./notes-title.js";
import { searchTitles } from "./notes-search.js";
import { arrangeNotes } from "./notes-library.js";
import { backlinks, outgoingLinks } from "./notes-links.js";
import { buildGraph, localGraph } from "./notes-graph.js";
import { createGraphCanvas } from "./notes-graph-canvas.js";
import { NotePicker } from "./NotePicker.jsx";

const PAGE = 60; // list rows rendered at first and with each "Show more"
const NAMES = 5; // connections named per list row

const css = `
.pkt-notes-graph { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--surface-app); font-family: var(--font-sans); }
.pkt-notes-graph__bar, .pkt-notes-graph__foot { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); }
.pkt-notes-graph__bar { border-bottom: 1px solid var(--border-subtle); font-size: var(--text-xs); color: var(--text-secondary); }
.pkt-notes-graph__tools { display: inline-flex; gap: var(--space-1); margin-left: auto; }
.pkt-notes-graph__view { position: relative; flex: 1; min-height: 0; display: flex; }
.pkt-notes-graph canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.pkt-notes-graph__foot { min-height: 44px; border-top: 1px solid var(--border-subtle); font-size: var(--text-xs); color: var(--text-tertiary); }
.pkt-notes-graph__title { min-width: 0; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--text-sm); font-weight: var(--weight-semibold); color: var(--text-primary); }
.pkt-notes-graph__total { margin-left: auto; }
.pkt-notes-graph__list { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: var(--space-2) var(--space-3); list-style: none; }
.pkt-notes-graph__row { display: block; width: 100%; padding: var(--space-2); border: 1px solid transparent; border-radius: var(--radius-md); background: transparent; cursor: pointer; text-align: left; font-family: var(--font-sans); }
.pkt-notes-graph__row:hover { background: var(--surface-hover); }
.pkt-notes-graph__row--on { border-color: var(--border-default); background: var(--surface-hover); }
.pkt-notes-graph__name { display: flex; align-items: center; gap: var(--space-1); font-size: var(--text-sm); font-weight: var(--weight-semibold); color: var(--text-primary); overflow-wrap: anywhere; }
.pkt-notes-graph__links { display: block; font-size: var(--text-xs); color: var(--text-tertiary); overflow-wrap: anywhere; }
@media (max-width: 640px) { .pkt-notes-graph .pkt-input { font-size: 16px; } .pkt-notes-graph__total { display: none; } }
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-notes-graph")) {
  const s = document.createElement("style"); s.id = "pkt-css-notes-graph"; s.textContent = css;
  document.head.appendChild(s);
}

const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const GraphCanvas = React.forwardRef(function GraphCanvas({ graph, view, onOpen }, engine) {
  const canvas = React.useRef(null);
  const open = React.useRef(onOpen);
  open.current = onOpen;
  React.useLayoutEffect(() => {
    engine.current = createGraphCanvas(canvas.current, {
      onOpen: (id) => open.current(id),
      still: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    return () => { engine.current.destroy(); engine.current = null; };
  }, [engine]);
  React.useLayoutEffect(() => { engine.current.setView(view); }, [engine, view]);
  React.useLayoutEffect(() => { engine.current.setGraph(graph); }, [engine, graph]);
  return <canvas ref={canvas} role="img" aria-label={`Graph of ${count(graph.nodes.length, "note")} and ${count(graph.edges.length, "connection")}. The list view has the same information.`} />;
});

// The same notes as text, for keyboards and screen readers.
function GraphList({ graph, index, titles, selected, matches, onOpen }) {
  const [limit, setLimit] = React.useState(PAGE);
  const rows = React.useMemo(() => graph.nodes.filter((n) => !matches || matches.has(n.id))
    .sort((a, b) => (b.id === selected) - (a.id === selected) || b.degree - a.degree), [graph, selected, matches]);
  const names = (label, ids) => {
    const live = ids.filter((id) => titles.has(id));
    if (!live.length) return null;
    return `${label} ${live.slice(0, NAMES).map((id) => titles.get(id)).join(", ")}${live.length > NAMES ? ` and ${live.length - NAMES} more` : ""}`;
  };
  return (
    <ul className="pkt-notes-graph__list" aria-label="Notes and their links">
      {rows.slice(0, limit).map(({ id }) => (
        <li key={id}>
          <button type="button" className={"pkt-notes-graph__row" + (id === selected ? " pkt-notes-graph__row--on" : "")}
            aria-current={id === selected || undefined} onClick={() => onOpen(id)}>
            <span className="pkt-notes-graph__name">{titles.get(id)}</span>
            <span className="pkt-notes-graph__links">
              {[names("Links to", outgoingLinks(index, id)), names("Linked from", backlinks(index, id))].filter(Boolean).join(" · ") || "No links"}
            </span>
          </button>
        </li>
      ))}
      {rows.length > limit ? <li><Button variant="ghost" size="sm" onClick={() => setLimit(limit + PAGE)}>Show more ({rows.length - limit} left)</Button></li> : null}
    </ul>
  );
}

/** `index` is the link index. `activeId` is the note to start from, and `onOpen(id)` opens one. */
export default function NotesGraph({ notes, index, activeId, onOpen }) {
  const graph = React.useMemo(() => buildGraph(index), [index]);
  const live = React.useMemo(() => arrangeNotes(notes.filter((n) => !n.deletedAt)), [notes]);
  const titles = React.useMemo(() => new Map(live.map((n) => [n.id, displayTitle(n)])), [live]);

  const [picked, setPicked] = React.useState(activeId);
  const selected = titles.has(picked) ? picked : null; // it may be deleted in another tab
  const [scope, setScope] = React.useState(selected ? "local" : "full");
  const [far, setFar] = React.useState(false);
  const [asList, setAsList] = React.useState(false);
  const [search, setSearch] = React.useState("");

  const local = scope === "local";
  const shown = React.useMemo(() => (local ? localGraph(graph, selected, far ? 2 : 1) : graph), [graph, local, local && selected, far]);
  const matches = React.useMemo(() => (search ? new Set(searchTitles(live, search).map((n) => n.id)) : null), [live, search]);
  const view = React.useMemo(() => ({ selected, matches, titleOf: (id) => titles.get(id) || "" }), [selected, matches, titles]);

  const engine = React.useRef(null);
  const pick = (note) => { setPicked(note.id); if (!local) engine.current?.center(note.id); };
  const degree = selected ? graph.nodes.find((n) => n.id === selected)?.degree || 0 : 0;

  return (
    <div className="pkt-notes-graph">
      <div className="pkt-notes-graph__bar">
        <SegmentedControl value={scope} onChange={setScope} options={[{ value: "local", label: "Around a note" }, { value: "full", label: "All notes" }]} />
        <NotePicker notes={live} label="Find a note in the graph" placeholder="Find a note…" quiet onPick={pick} onQuery={setSearch} />
        {local ? <Switch label="Second-degree links" checked={far} onChange={setFar} /> : null}
        <span className="pkt-notes-graph__tools">
          <IconButton icon="zoom-out" label="Zoom out" size="sm" disabled={asList} onClick={() => engine.current?.zoomBy(1 / 1.4)} />
          <IconButton icon="zoom-in" label="Zoom in" size="sm" disabled={asList} onClick={() => engine.current?.zoomBy(1.4)} />
          <IconButton icon="scan" label="Fit to view" size="sm" disabled={asList} onClick={() => engine.current?.fit()} />
          <IconButton icon="list" label="Show as list" size="sm" active={asList} aria-pressed={asList} onClick={() => setAsList(!asList)} />
        </span>
      </div>
      <div className="pkt-notes-graph__view">
        {!shown.nodes.length ? (
          live.length ? <EmptyState icon="waypoints" title="No note selected" hint="Find a note above to see what it is linked to." style={{ margin: "auto" }} />
            : <EmptyState icon="waypoints" title="No notes yet" hint="Notes and the links between them appear here." style={{ margin: "auto" }} />
        ) : asList ? <GraphList graph={shown} index={index} titles={titles} selected={selected} matches={matches} onOpen={onOpen} />
          : <GraphCanvas ref={engine} graph={shown} view={view} onOpen={onOpen} />}
      </div>
      <div className="pkt-notes-graph__foot">
        {selected ? (
          <>
            <Icon name="notebook-text" size={14} />
            <span className="pkt-notes-graph__title">{titles.get(selected)}</span>
            <span>{degree ? `Connected to ${count(degree, "note")}` : "Not linked to other notes yet"}</span>
            <Button variant="secondary" size="sm" onClick={() => onOpen(selected)}>Open note</Button>
          </>
        ) : null}
        <span className="pkt-notes-graph__total" role="status">{count(shown.nodes.length, "note")} · {count(shown.edges.length, "connection")}</span>
      </div>
    </div>
  );
}
