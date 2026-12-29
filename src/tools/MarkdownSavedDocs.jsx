// Pocket — manage the Markdown documents saved in this browser: delete some or all of them.
// Shares the template picker's dialog styles (pkt-mdtp, injected by MarkdownTemplates.jsx).
import React from "react";
import { Button } from "../../Pocket Design System/components/core/Button.jsx";
import { IconButton } from "../../Pocket Design System/components/core/IconButton.jsx";
import { Badge } from "../../Pocket Design System/components/core/Badge.jsx";
import { Icon } from "../../Pocket Design System/components/core/Icon.jsx";
import { EmptyState } from "../../Pocket Design System/components/surfaces/EmptyState.jsx";

const css = `
.pkt-mdsd-row {
  display: flex; align-items: center; gap: var(--space-3); padding: 10px 4px; cursor: pointer;
  border-bottom: 1px solid var(--border-subtle); font-size: var(--text-sm);
}
.pkt-mdsd-row:hover { background: var(--surface-hover); }
.pkt-mdsd-row input { flex: none; margin: 0; accent-color: var(--accent); color-scheme: light; }
:root[data-mode="dark"] .pkt-mdsd-row input { color-scheme: dark; }
.pkt-mdsd-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pkt-mdsd-date { flex: none; font-size: var(--text-xs); color: var(--text-tertiary); }
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-mdsd")) {
  const s = document.createElement("style"); s.id = "pkt-css-mdsd"; s.textContent = css;
  document.head.appendChild(s);
}

const count = (n) => n + (n === 1 ? " document" : " documents");

/** `docs` is the store's list (newest first). `onDelete(ids)` and `onDeleteAll()` return false
    if something could not be removed. */
export function MarkdownSavedDocs({ docs, currentId, onDelete, onDeleteAll, onClose }) {
  const ref = React.useRef(null);
  const [picked, setPicked] = React.useState(() => new Set());
  const [pending, setPending] = React.useState(null); // { all, ids }, awaiting confirmation
  const [failed, setFailed] = React.useState(false);
  const selected = docs.filter((d) => picked.has(d.id)).map((d) => d.id);

  React.useLayoutEffect(() => {
    if (!ref.current.open) ref.current.showModal();
  }, []);

  const toggle = (id) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  const confirm = () => {
    setFailed(!(pending.all ? onDeleteAll() : onDelete(pending.ids)));
    setPicked(new Set());
    setPending(null);
  };

  // Keep shortcuts away from the page behind; Ctrl/⌘+K would open the command palette over us.
  const onKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() === "k") e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <dialog ref={ref} className="pkt-mdtp" aria-label="Saved documents" onClose={onClose} onKeyDown={onKeyDown}
      onMouseDown={(e) => { if (e.target === e.currentTarget) ref.current.close(); }}>
      <div className="pkt-mdtp-head">
        <span>Saved documents</span>
        <IconButton icon="x" label="Close" size="sm" onClick={() => ref.current.close()} />
      </div>

      {pending ? (
        <div className="pkt-mdtp-confirm" role="alert">
          <Icon name="triangle-alert" size={24} style={{ color: "var(--text-accent)" }} />
          <strong>{pending.all ? "Delete all saved documents?" : "Delete " + count(pending.ids.length) + "?"}</strong>
          <p>
            {pending.all || pending.ids.includes(currentId) ? "This includes the document that is open now. " : ""}
            Deleted documents can't be recovered. Export anything you want to keep first.
          </p>
          <div className="pkt-mdtp-actions">
            <Button variant="secondary" size="sm" autoFocus onClick={() => setPending(null)}>Cancel</Button>
            <Button variant="danger" size="sm" onClick={confirm}>Delete</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="pkt-mdtp-list">
            {failed ? <p role="alert">Some documents could not be deleted. Browser storage may be blocked.</p> : null}
            {docs.length ? docs.map((d) => (
              <label key={d.id} className="pkt-mdsd-row">
                <input type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} />
                <span className="pkt-mdsd-title">{d.title}</span>
                {d.id === currentId ? <Badge kind="accent">Open</Badge> : null}
                {d.isCopy ? <Badge>Copy</Badge> : null}
                <span className="pkt-mdsd-date">{new Date(d.updatedAt).toLocaleString()}</span>
              </label>
            )) : <EmptyState icon="file-text" title="No saved documents" hint="Documents are saved as you type." />}
          </div>
          {docs.length ? (
            <div className="pkt-mdtp-foot">
              <Button variant="ghost" size="sm"
                onClick={() => setPicked(new Set(selected.length === docs.length ? [] : docs.map((d) => d.id)))}>
                {selected.length === docs.length ? "Select none" : "Select all"}
              </Button>
              <span className="pkt-mdtp-actions">
                <Button variant="secondary" size="sm" disabled={!selected.length}
                  onClick={() => setPending({ all: false, ids: selected })}>
                  {selected.length ? "Delete selected (" + selected.length + ")" : "Delete selected"}
                </Button>
                <Button variant="danger" size="sm" icon="trash-2" onClick={() => setPending({ all: true })}>Delete all</Button>
              </span>
            </div>
          ) : null}
        </>
      )}
    </dialog>
  );
}
