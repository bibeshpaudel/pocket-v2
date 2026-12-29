// Pocket — the Markdown Previewer's document outline: a collapsible heading tree that follows
// the preview's scroll position. A side column on wide screens, a bottom sheet on narrow ones.
import React from "react";
import { Panel } from "../../Pocket Design System/components/surfaces/Panel.jsx";
import { Button } from "../../Pocket Design System/components/core/Button.jsx";
import { IconButton } from "../../Pocket Design System/components/core/IconButton.jsx";
import { Switch } from "../../Pocket Design System/components/forms/Switch.jsx";
import { EmptyState } from "../../Pocket Design System/components/surfaces/EmptyState.jsx";
import { buildTree, tocEntries } from "./markdown-outline.js";

// How far below the top of the preview a heading still counts as "reached".
const ACTIVE_OFFSET = 48;

const css = `
.pkt-mdo { display: flex; min-width: 0; min-height: 0; }
.pkt-mdo > .pkt-panel { flex: 1; min-width: 0; }
.pkt-mdo-list { position: relative; flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 6px; list-style: none; }
.pkt-mdo-list ul { margin: 0 0 0 11px; padding: 0 0 0 4px; list-style: none; border-left: 1px solid var(--border-subtle); }
.pkt-mdo-row { display: flex; align-items: flex-start; gap: 2px; border-radius: var(--radius-md); }
.pkt-mdo-row:hover { background: var(--surface-hover); }
.pkt-mdo-row--active, .pkt-mdo-row--active:hover { background: var(--accent-soft); }
.pkt-mdo-row > .pkt-iconbtn, .pkt-mdo-gap { flex: none; width: 22px; height: 28px; }
.pkt-mdo-item {
  flex: 1; min-width: 0; padding: 5px 6px; border: none; background: transparent; cursor: pointer;
  text-align: left; overflow-wrap: anywhere; border-radius: var(--radius-md);
  font-family: var(--font-sans); font-size: var(--text-sm); line-height: 1.4; color: var(--text-secondary);
}
.pkt-mdo-row--active .pkt-mdo-item { color: var(--text-primary); font-weight: var(--weight-semibold); }
.pkt-mdo-foot { flex: none; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 10px; border-top: 1px solid var(--border-subtle); font-size: var(--text-sm); color: var(--text-secondary); }
@media (max-width: 760px) {
  .pkt-mdo {
    position: fixed; z-index: var(--z-overlay); left: 8px; right: 8px; bottom: 8px; height: 65vh;
    box-shadow: var(--shadow-3); border-radius: var(--radius-lg);
  }
}
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-mdo")) {
  const s = document.createElement("style"); s.id = "pkt-css-mdo"; s.textContent = css;
  document.head.appendChild(s);
}

const elementFor = (scroller, id) => scroller.querySelector("#" + CSS.escape(id));

/** Scrolls the preview (only the preview) to the element with `id`. → false if there is none. */
export function scrollToAnchor(scroller, id) {
  const el = scroller && id ? elementFor(scroller, id) : null;
  if (!el) return false;
  for (let d = el.closest("details"); d; d = d.parentElement.closest("details")) d.open = true;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8;
  scroller.scrollTo({ top, behavior: calm ? "auto" : "smooth" });
  return true;
}

// Which heading the reader is in. `pin(id)` holds a clicked one until they scroll by hand, so it
// stays highlighted even when the document is too short to bring it to the top.
function useActiveHeading(scroller, headings) {
  const [active, setActive] = React.useState(null);
  const pinned = React.useRef(null);

  React.useEffect(() => {
    if (!scroller) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (pinned.current && headings.some((h) => h.id === pinned.current)) return setActive(pinned.current);
      const limit = scroller.getBoundingClientRect().top + ACTIVE_OFFSET;
      const atEnd = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      let current = headings.length ? headings[0].id : null;
      for (const h of headings) {
        const el = elementFor(scroller, h.id);
        if (!el || !el.getClientRects().length) continue;
        if (!atEnd && el.getBoundingClientRect().top > limit) break;
        current = h.id;
      }
      setActive(current);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const release = () => { pinned.current = null; };
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"];
    inputs.forEach((type) => scroller.addEventListener(type, release, { passive: true }));
    scroller.addEventListener("scroll", schedule, { passive: true });
    update();
    return () => {
      cancelAnimationFrame(frame);
      inputs.forEach((type) => scroller.removeEventListener(type, release));
      scroller.removeEventListener("scroll", schedule);
    };
  }, [scroller, headings]);

  return [active, (id) => { pinned.current = id; setActive(id); }];
}

export function MarkdownOutline({ headings, scroller, hasToc, sync, onSync, onNavigate, onToc, onClose }) {
  const tree = React.useMemo(() => buildTree(headings), [headings]);
  const [collapsed, setCollapsed] = React.useState(() => new Set());
  const [active, pin] = useActiveHeading(scroller, headings);
  const listRef = React.useRef(null);

  const parents = [];
  // A heading hidden in a closed group lights up that group instead.
  let shownActive = active;
  const walk = (nodes, closedBy) => nodes.forEach((n) => {
    if (n.id === active && closedBy) shownActive = closedBy;
    if (!n.children.length) return;
    parents.push(n.id);
    walk(n.children, closedBy || (collapsed.has(n.id) ? n.id : null));
  });
  walk(tree, null);

  React.useEffect(() => {
    const list = listRef.current;
    const row = list && list.querySelector(".pkt-mdo-row--active");
    if (!row) return;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
    }
  }, [shownActive]);

  const toggle = (id) => setCollapsed((set) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const rows = (nodes) => nodes.map((n) => {
    const closed = collapsed.has(n.id);
    const on = n.id === shownActive;
    return (
      <li key={n.id}>
        <div className={"pkt-mdo-row" + (on ? " pkt-mdo-row--active" : "")}>
          {n.children.length ? (
            <IconButton size="sm" icon={closed ? "chevron-right" : "chevron-down"} aria-expanded={!closed}
              label={(closed ? "Expand " : "Collapse ") + n.text} onClick={() => toggle(n.id)} />
          ) : <span className="pkt-mdo-gap" />}
          <button type="button" className="pkt-mdo-item" aria-current={on ? "location" : undefined}
            onClick={() => { pin(n.id); onNavigate(n); }}>{n.text}</button>
        </div>
        {n.children.length && !closed ? <ul>{rows(n.children)}</ul> : null}
      </li>
    );
  });

  return (
    <nav className="pkt-mdo" aria-label="Document outline"
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <Panel title="Outline" variant="sunken" actions={
        <>
          <IconButton size="sm" icon="chevrons-down" label="Expand all" disabled={!parents.length} onClick={() => setCollapsed(new Set())} />
          <IconButton size="sm" icon="chevrons-up" label="Collapse all" disabled={!parents.length} onClick={() => setCollapsed(new Set(parents))} />
          <IconButton size="sm" icon="x" label="Close outline" onClick={onClose} />
        </>
      }>
        {tree.length ? (
          <ul className="pkt-mdo-list" ref={listRef}>{rows(tree)}</ul>
        ) : (
          <EmptyState icon="list-tree" title="No headings yet" hint="Start a line with # to add one."
            style={{ flex: 1 }} />
        )}
        <div className="pkt-mdo-foot">
          <Switch checked={sync} onChange={onSync} label="Move editor cursor" />
          <Button variant="secondary" size="sm" icon="list" onClick={onToc}
            disabled={!hasToc && !tocEntries(headings).length}>
            {hasToc ? "Update table of contents" : "Insert table of contents"}
          </Button>
        </div>
      </Panel>
    </nav>
  );
}
