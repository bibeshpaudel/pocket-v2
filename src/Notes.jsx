// Pocket app — quick notes. A top-bar button opens a notes window (modal) with a
// list of notes + a rich-text editor (NotesEditor.jsx). Everything is kept in localStorage
// ("pocket-notes") and saved on every keystroke — 100% client-side, nothing leaves the browser.
// App-level UI assembled from DS primitives (Icon/IconButton/Button/Input + tokens).
import React from "react";
import { createPortal } from "react-dom";
import { Icon } from "../Pocket Design System/components/core/Icon.jsx";
import { IconButton } from "../Pocket Design System/components/core/IconButton.jsx";
import { Button } from "../Pocket Design System/components/core/Button.jsx";
import { Input } from "../Pocket Design System/components/forms/Input.jsx";
import { EmptyState } from "../Pocket Design System/components/surfaces/EmptyState.jsx";
import { ErrorBoundary, ToolLoading } from "./ErrorBoundary.jsx";
import { UNTITLED, normalizeNote, setTitle, displayTitle } from "./notes-title.js";
import { setDoc } from "./notes-doc.js";

// The editor library only downloads when a note is first opened.
const NotesEditor = React.lazy(() => import("./NotesEditor.jsx"));

const STORE_KEY = "pocket-notes";

function loadNotes() {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY));
    return Array.isArray(v) ? v.filter((n) => n && typeof n === "object").map(normalizeNote) : [];
  } catch (e) {
    return [];
  }
}
function saveNotes(notes) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(notes));
    return true;
  } catch (e) {
    return false; // quota / private mode
  }
}

// Stable-ish id without Date.now/Math.random restrictions elsewhere — fine here (browser runtime).
function newId() {
  return "n_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
}

// A manual title isn't taken from the content, so its preview starts at the first line.
function previewOf(note) {
  const lines = note.content.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.slice(note.titleManuallyEdited ? 0 : 1).join(" ") || "No additional text";
}
function relTime(ts) {
  if (!ts) return "";
  const diff = Date.now() - ts;
  const m = Math.round(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return m + "m ago";
  const h = Math.round(m / 60);
  if (h < 24) return h + "h ago";
  const d = Math.round(h / 24);
  return d + "d ago";
}

const css = `
.pkt-notes-overlay {
  position: fixed; inset: 0; z-index: var(--z-modal, 1000);
  display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,0.42); font-family: var(--font-sans);
  animation: pkt-notes-fade var(--duration-base) var(--ease-out);
}
@keyframes pkt-notes-fade { from { opacity: 0; } }
.pkt-notes-win {
  display: flex; flex-direction: column;
  width: min(1150px, 92vw); height: min(780px, 88vh); max-width: 92vw; max-height: 88vh;
  background: var(--surface-raised); border: 1px solid var(--border-default);
  border-radius: var(--radius-xl); box-shadow: var(--shadow-3); overflow: hidden;
  animation: pkt-notes-rise var(--duration-base) var(--ease-out);
}
@keyframes pkt-notes-rise { from { opacity: 0; transform: translateY(8px) scale(0.99); } }
/* dvh tracks mobile browser chrome; browsers without it keep the vh rule above. */
@supports (height: 100dvh) {
  .pkt-notes-win { height: min(780px, 88dvh); max-height: 88dvh; }
}
.pkt-notes-overlay .pkt-notes-win--full {
  width: 100%; height: 100%; max-width: 100%; max-height: 100%;
  border: none; border-radius: 0;
}
.pkt-notes-overlay--closing { animation: pkt-notes-fade-out var(--duration-fast) var(--ease-out) forwards; }
.pkt-notes-overlay--closing .pkt-notes-win { animation: pkt-notes-sink var(--duration-fast) var(--ease-out) forwards; }
@keyframes pkt-notes-fade-out { to { opacity: 0; } }
@keyframes pkt-notes-sink { to { opacity: 0; transform: translateY(8px) scale(0.99); } }
.pkt-notes-head {
  flex: none; display: flex; align-items: center; gap: var(--space-2);
  padding: var(--space-3); border-bottom: 1px solid var(--border-subtle);
}
.pkt-notes-head__title { display: inline-flex; align-items: center; gap: var(--space-2); font-weight: var(--weight-semibold); font-size: 15px; }
.pkt-notes-head__icon { width: 26px; height: 26px; border-radius: var(--radius-md); background: var(--accent-soft); color: var(--amber-700); display: grid; place-items: center; }
.pkt-notes-saved { display: inline-flex; align-items: center; gap: var(--space-1); min-width: 0; overflow: hidden; white-space: nowrap; font-size: 12px; color: var(--text-tertiary); }
.pkt-notes-head__actions { flex: none; margin-left: auto; display: inline-flex; align-items: center; gap: var(--space-1); }
.pkt-notes-body { position: relative; flex: 1; min-height: 0; display: flex; overflow: hidden; }
.pkt-notes-list {
  --pkt-notes-side: 260px;
  flex: none; width: var(--pkt-notes-side); min-height: 0; overflow: hidden;
  display: flex; flex-direction: column; background: var(--surface-app);
  border-right: 1px solid var(--border-subtle);
  transition: width var(--duration-base) var(--ease-out), visibility var(--duration-base);
}
.pkt-notes-list--closed { width: 0; border-right-width: 0; visibility: hidden; }
/* Fixed inner width: rows don't reflow while the sidebar slides. */
.pkt-notes-list__scroll { flex: 1; width: var(--pkt-notes-side); min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: var(--space-2) var(--space-2); }
.pkt-notes-list__none { padding: var(--space-3) var(--space-2); font-size: 12px; color: var(--text-tertiary); }
.pkt-notes-row { position: relative; margin-bottom: var(--space-1); }
.pkt-notes-item {
  width: 100%; text-align: left; cursor: pointer;
  display: flex; flex-direction: column; gap: 3px; padding: 9px 10px;
  border: 1px solid transparent; border-radius: var(--radius-md); background: transparent;
  font-family: var(--font-sans);
}
.pkt-notes-row:hover .pkt-notes-item { background: var(--surface-hover); }
.pkt-notes-item--on { background: var(--surface-hover); border-color: var(--border-default); }
.pkt-notes-item__title { padding-right: var(--space-6); font-size: var(--text-sm); font-weight: var(--weight-semibold); color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pkt-notes-item__sub { font-size: 12px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pkt-notes-item__del { position: absolute; top: 6px; right: 6px; opacity: 0; transition: opacity var(--duration-fast) var(--ease-out); }
.pkt-notes-row:hover .pkt-notes-item__del, .pkt-notes-row:focus-within .pkt-notes-item__del,
.pkt-notes-item--on + .pkt-notes-item__del { opacity: 1; }
@media (hover: none) { .pkt-notes-item__del { opacity: 1; } }
.pkt-notes-scrim { display: none; }
.pkt-notes-editor { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); }
.pkt-notes-editor__meta { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); font-size: 12px; color: var(--text-tertiary); white-space: nowrap; }
.pkt-notes-empty { flex: 1; min-width: 0; min-height: 0; overflow: auto; display: flex; padding: var(--space-4); }
.pkt-notes-empty > * { margin: auto; }

@media (max-width: 900px) {
  .pkt-notes-list { --pkt-notes-side: 220px; }
}
/* Phones: the sidebar becomes a drawer over a full-width editor. */
@media (max-width: 640px) {
  .pkt-notes-list {
    --pkt-notes-side: min(280px, 78vw);
    position: absolute; top: 0; bottom: 0; left: 0; z-index: 2; box-shadow: var(--shadow-3);
    transition: transform var(--duration-base) var(--ease-out), visibility var(--duration-base);
  }
  .pkt-notes-list--closed { width: var(--pkt-notes-side); transform: translateX(-100%); box-shadow: none; }
  .pkt-notes-scrim { display: block; position: absolute; inset: 0; z-index: 1; background: rgba(0,0,0,0.3); }
  .pkt-notes-editor { padding: var(--space-3); gap: var(--space-2); }
  /* 16px stops iOS from zooming the page when the title is focused. */
  .pkt-notes-editor .pkt-input { font-size: 16px; }
}
@media (max-width: 480px) {
  .pkt-notes-head { gap: var(--space-1); padding: var(--space-2); }
  .pkt-notes-head__icon, .pkt-notes-saved__text, .pkt-notes-new__text { display: none; }
}
/* Landscape phones: give the height back to the editor. */
@media (max-height: 500px) {
  .pkt-notes-head { padding-top: var(--space-1); padding-bottom: var(--space-1); }
  .pkt-notes-editor { padding-top: var(--space-2); padding-bottom: var(--space-2); gap: var(--space-1); }
}
@media (prefers-reduced-motion: reduce) {
  .pkt-notes-overlay, .pkt-notes-overlay .pkt-notes-win { animation: none; }
  .pkt-notes-list, .pkt-notes-item__del { transition: none; }
}
`;
if (typeof document !== "undefined" && !document.getElementById("pkt-css-notes")) {
  const s = document.createElement("style"); s.id = "pkt-css-notes"; s.textContent = css;
  document.head.appendChild(s);
}

const NARROW_QUERY = "(max-width: 640px)"; // matches the drawer breakpoint in the CSS
const CLOSE_MS = 120; // matches --duration-fast

function useMediaQuery(query) {
  const [matches, setMatches] = React.useState(() => window.matchMedia(query).matches);
  React.useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

function NotesWindow({ onClose }) {
  const [notes, setNotes] = React.useState(loadNotes);
  const [activeId, setActiveId] = React.useState(() => {
    const n = loadNotes();
    return n.length ? n[0].id : null;
  });

  // Layout only: the docked sidebar and the phone drawer keep separate open states.
  const narrow = useMediaQuery(NARROW_QUERY);
  const [docked, setDocked] = React.useState(true);
  const [drawer, setDrawer] = React.useState(false);
  const [full, setFull] = React.useState(false);
  const [closing, setClosing] = React.useState(false);
  const sidebarOpen = narrow ? drawer : docked;
  const toggleSidebar = () => (narrow ? setDrawer((o) => !o) : setDocked((o) => !o));
  React.useEffect(() => { setDrawer(false); }, [narrow]);

  // Play the exit animation, then unmount.
  const requestClose = React.useCallback(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) onClose();
    else setClosing(true);
  }, [onClose]);
  React.useEffect(() => {
    if (!closing) return undefined;
    const t = setTimeout(onClose, CLOSE_MS);
    return () => clearTimeout(t);
  }, [closing, onClose]);

  // Autosave: persist on every change to notes.
  const [saved, setSaved] = React.useState(true);
  React.useEffect(() => { setSaved(saveNotes(notes)); }, [notes]);

  // Focus the editor when the window opens and on "New note", not when picking from the list.
  const focusId = React.useRef(activeId);

  React.useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (narrow && drawer) setDrawer(false);
      else requestClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [narrow, drawer, requestClose]);

  const active = notes.find((n) => n.id === activeId) || null;

  const createNote = () => {
    const note = normalizeNote({ id: newId(), content: "", updatedAt: Date.now() });
    setNotes((prev) => [note, ...prev]);
    focusId.current = note.id;
    setActiveId(note.id);
    setDrawer(false);
  };

  // change is setDoc (notes-doc) or setTitle (notes-title).
  const updateActive = (change, value) => {
    setNotes((prev) => prev.map((n) => (n.id === activeId ? { ...change(n, value), updatedAt: Date.now() } : n)));
  };

  // A title left blank goes back to the generated one, without counting as an edit.
  const restoreTitle = () => {
    setNotes((prev) => prev.map((n) => (n.id === activeId ? normalizeNote(n) : n)));
  };

  const deleteNote = (id) => {
    setNotes((prev) => {
      const next = prev.filter((n) => n.id !== id);
      if (id === activeId) setActiveId(next.length ? next[0].id : null);
      return next;
    });
  };

  // Sort newest-edited first for the list.
  const ordered = [...notes].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const sidebarToggle = sidebarOpen
    ? { icon: "panel-left-close", label: "Hide notes list" }
    : { icon: "panel-left-open", label: "Show notes list" };
  const fullToggle = full
    ? { icon: "minimize-2", label: "Exit full screen" }
    : { icon: "maximize-2", label: "Full screen" };

  // Portalled to <body> so no top-bar style (e.g. hiding its button) can affect the window.
  return createPortal(
    <div className={"pkt-notes-overlay" + (closing ? " pkt-notes-overlay--closing" : "")}
      onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
      <div className={"pkt-notes-win" + (full ? " pkt-notes-win--full" : "")} role="dialog" aria-label="Notes" aria-modal="true">
        <div className="pkt-notes-head">
          <IconButton {...sidebarToggle} aria-expanded={sidebarOpen} onClick={toggleSidebar} />
          <span className="pkt-notes-head__title">
            <span className="pkt-notes-head__icon"><Icon name="notebook-pen" size={14} /></span>
            Notes
          </span>
          {saved ? (
            <span className="pkt-notes-saved" title="Saved locally">
              <Icon name="check" size={13} style={{ color: "var(--text-accent)" }} />
              <span className="pkt-notes-saved__text">Saved locally</span>
            </span>
          ) : (
            <span className="pkt-notes-saved" role="alert" title="Browser storage is full or unavailable">
              <Icon name="triangle-alert" size={13} />
              Not saved
            </span>
          )}
          <span className="pkt-notes-head__actions">
            <Button variant="secondary" size="sm" icon="plus" aria-label="New note" title="New note" onClick={createNote}>
              <span className="pkt-notes-new__text">New note</span>
            </Button>
            <IconButton {...fullToggle} onClick={() => setFull((f) => !f)} />
            <IconButton icon="x" label="Close" onClick={requestClose} />
          </span>
        </div>

        <div className="pkt-notes-body">
          <div className={"pkt-notes-list" + (sidebarOpen ? "" : " pkt-notes-list--closed")}>
            <div className="pkt-notes-list__scroll">
              {ordered.length === 0 ? (
                <div className="pkt-notes-list__none">No notes yet. Create one to get started.</div>
              ) : ordered.map((n) => (
                <div key={n.id} className="pkt-notes-row">
                  <button type="button"
                    className={"pkt-notes-item" + (n.id === activeId ? " pkt-notes-item--on" : "")}
                    onClick={() => { if (n.id !== activeId) focusId.current = null; setActiveId(n.id); setDrawer(false); }}>
                    <span className="pkt-notes-item__title">{displayTitle(n)}</span>
                    <span className="pkt-notes-item__sub">{relTime(n.updatedAt)} · {previewOf(n)}</span>
                  </button>
                  <span className="pkt-notes-item__del">
                    <IconButton icon="trash-2" label="Delete note" size="sm" onClick={() => deleteNote(n.id)} />
                  </span>
                </div>
              ))}
            </div>
          </div>
          {narrow && drawer ? <div className="pkt-notes-scrim" onClick={() => setDrawer(false)} /> : null}

          {active ? (
            <div className="pkt-notes-editor">
              <div className="pkt-notes-editor__meta">
                <span>{active.titleManuallyEdited ? "Custom title" : "Automatic title"}</span>
                <span>Edited {relTime(active.updatedAt)}</span>
              </div>
              <Input aria-label="Note title" value={active.title} placeholder={UNTITLED}
                onChange={(e) => updateActive(setTitle, e.target.value)}
                onBlur={restoreTitle}
                style={{ flex: "none" }} />
              <ErrorBoundary resetKey={active.id}>
                <React.Suspense fallback={<ToolLoading />}>
                  <NotesEditor key={active.id} note={active} autoFocus={focusId.current === active.id}
                    onChange={(doc) => updateActive(setDoc, doc)} />
                </React.Suspense>
              </ErrorBoundary>
            </div>
          ) : (
            <div className="pkt-notes-empty">
              <EmptyState icon="notebook-pen" title="No note selected"
                hint="Create a note to jot something down. Notes are saved automatically in your browser." />
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

export function NotesButton() {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <IconButton icon="notebook-pen" label="Notes" active={open} onClick={() => setOpen(true)} />
      {open ? <NotesWindow onClose={() => setOpen(false)} /> : null}
    </>
  );
}
