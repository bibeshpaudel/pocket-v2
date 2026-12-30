// Pocket app — quick notes. A top-bar button opens a notes window (modal) with a
// list of notes + a rich-text editor (NotesEditor.jsx). Loading, autosave and storage are in
// notes-store.js — 100% client-side, nothing leaves the browser.
// App-level UI assembled from DS primitives (Icon/IconButton/Button/Input + tokens).
import React from "react";
import { createPortal, flushSync } from "react-dom";
import { Icon } from "../Pocket Design System/components/core/Icon.jsx";
import { IconButton } from "../Pocket Design System/components/core/IconButton.jsx";
import { Button } from "../Pocket Design System/components/core/Button.jsx";
import { Input } from "../Pocket Design System/components/forms/Input.jsx";
import { SegmentedControl } from "../Pocket Design System/components/forms/SegmentedControl.jsx";
import { EmptyState } from "../Pocket Design System/components/surfaces/EmptyState.jsx";
import { ErrorBoundary, ToolLoading } from "./ErrorBoundary.jsx";
import { UNTITLED, normalizeNote, setTitle, displayTitle, previewOf } from "./notes-title.js";
import { setDoc } from "./notes-doc.js";
import { normalizeQuery, queryTerms, searchNotes, excerpt, highlight } from "./notes-search.js";
import {
  addFolder, addTag, arrangeNotes, arrangeTrash, deleteFolder, deleteTag, findTag, moveNote, renameFolder,
  restoreNote, selectNotes, tagNote, trashNote, untagNote,
} from "./notes-library.js";
import { createLinkIndexer } from "./notes-links.js";
import { NoteLinks } from "./NoteLinks.jsx";
import { NO_HISTORY, step, visit } from "./notes-history.js";
import { createNotesStore } from "./notes-store.js";
import { openIndexedDb, safeStorage } from "./notes-backend.js";
import { Confirm, NotesMenu, NotesNav, NoteOrganizer, menuPosition } from "./NotesLibrary.jsx";

// The editor library is its own chunk. It is fetched once the page is idle, so that notes also
// open if the connection is lost before their first use.
const loadEditor = () => import("./NotesEditor.jsx");
const NotesEditor = React.lazy(loadEditor);
const NotesGraph = React.lazy(() => import("./NotesGraph.jsx")); // only fetched when the graph is opened

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

// Created when the notes are first opened, then kept for as long as the page: it finishes saving
// after the window is closed.
let store = null;
function getStore() {
  if (store) return store;
  let channel = null;
  try { channel = new BroadcastChannel("pocket-notes"); } catch (e) { /* tabs then only sync on opening */ }
  store = createNotesStore({
    openDb: async () => openIndexedDb(window.indexedDB), // async: just reading the property can throw
    local: safeStorage(() => window.localStorage),
    channel,
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") store.hide(); });
  window.addEventListener("pagehide", store.hide);
  window.addEventListener("beforeunload", (e) => { if (!store.canLeave()) e.preventDefault(); });
  return store;
}

// Stable-ish id without Date.now/Math.random restrictions elsewhere — fine here (browser runtime).
function newId(prefix) {
  return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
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

const exactTime = (ts) => new Date(ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const quoted = (note) => `“${displayTitle(note)}”`;

const css = `
.pkt-notes-overlay {
  position: fixed; inset: 0; z-index: var(--z-modal, 1000);
  display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,0.42); font-family: var(--font-sans);
  animation: pkt-notes-fade var(--duration-base) var(--ease-out);
}
@keyframes pkt-notes-fade { from { opacity: 0; } }
.pkt-notes-win {
  position: relative; display: flex; flex-direction: column;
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
.pkt-notes-saved--failed { color: var(--danger); }
.pkt-notes-saved__spin { display: inline-flex; animation: pkt-spin 0.8s linear infinite; }
.pkt-notes-bar {
  flex: none; display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border-subtle); background: var(--surface-sunken);
  font-size: var(--text-xs); color: var(--text-secondary); overflow-wrap: anywhere;
}
.pkt-notes-bar__text { flex: 1; min-width: 0; }
.pkt-notes-bar--failed { background: var(--danger-soft); color: var(--danger); }
.pkt-notes-trash { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3) 0; font-size: var(--text-xs); color: var(--text-tertiary); }
.pkt-notes-trash__text { flex: 1 1 120px; min-width: 0; }
.pkt-notes-trashed { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); font-size: var(--text-sm); color: var(--text-secondary); }
.pkt-notes-trashed__text { flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
.pkt-notes-confirm { position: absolute; inset: 0; z-index: 3; display: flex; align-items: center; justify-content: center; padding: var(--space-4); background: rgba(0,0,0,0.3); }
.pkt-notes-confirm > * { width: 100%; max-width: 340px; padding: var(--space-4); font-size: var(--text-sm); box-shadow: var(--shadow-3); }
.pkt-notes-head__actions { flex: none; margin-left: auto; display: inline-flex; align-items: center; gap: var(--space-1); }
.pkt-notes-body { position: relative; flex: 1; min-height: 0; display: flex; overflow: hidden; }
.pkt-notes-list {
  --pkt-notes-side: 450px;
  flex: none; width: var(--pkt-notes-side); min-height: 0; overflow: hidden;
  display: flex; flex-direction: column; background: var(--surface-app);
  border-right: 1px solid var(--border-subtle);
  transition: width var(--duration-base) var(--ease-out);
}
/* Only closing delays visibility: when opening, the search field must be focusable at once. */
.pkt-notes-list--closed {
  width: 0; border-right-width: 0; visibility: hidden;
  transition: width var(--duration-base) var(--ease-out), visibility var(--duration-base);
}
/* Fixed inner width: nothing reflows while the sidebar slides. */
.pkt-notes-side { flex: 1; width: var(--pkt-notes-side); min-height: 0; display: flex; }
.pkt-notes-results { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.pkt-notes-search { flex: none; padding: var(--space-2) var(--space-2) 0; }
.pkt-notes-search__field { position: relative; display: flex; align-items: center; color: var(--text-tertiary); }
.pkt-notes-search__icon { position: absolute; left: var(--space-3); display: inline-flex; pointer-events: none; }
.pkt-notes-search__clear { position: absolute; right: var(--space-1); display: inline-flex; }
.pkt-notes-search__count { padding: var(--space-2) var(--space-2) 0; font-size: 12px; color: var(--text-tertiary); }
.pkt-notes-list__scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: var(--space-2) var(--space-2); }
.pkt-notes-list__none { padding: var(--space-3) var(--space-2); font-size: 12px; color: var(--text-tertiary); }
.pkt-notes-list__head { display: flex; align-items: center; gap: var(--space-1); padding: var(--space-1) var(--space-2); font-size: var(--text-xs); font-weight: var(--weight-semibold); color: var(--text-tertiary); }
.pkt-notes-list__head:not(:first-child) { margin-top: var(--space-2); }
.pkt-notes-row { position: relative; margin-bottom: var(--space-1); }
.pkt-notes-item {
  width: 100%; text-align: left; cursor: pointer;
  display: flex; flex-direction: column; gap: 3px; padding: 9px 10px;
  border: 1px solid transparent; border-radius: var(--radius-md); background: transparent;
  font-family: var(--font-sans);
}
.pkt-notes-row:hover .pkt-notes-item { background: var(--surface-hover); }
.pkt-notes-item--on { background: var(--surface-hover); border-color: var(--border-default); }
.pkt-notes-item__top { display: flex; align-items: center; gap: var(--space-1); }
.pkt-notes-item__title { min-width: 0; font-size: var(--text-sm); font-weight: var(--weight-semibold); color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pkt-notes-item__flag { flex: none; display: inline-flex; color: var(--text-accent); }
.pkt-notes-item__tags { font-size: 12px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pkt-notes-item__sub { font-size: 12px; color: var(--text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pkt-notes-item__sub--found { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; overflow-wrap: anywhere; }
.pkt-notes-item mark { border-radius: var(--radius-sm); background: var(--accent-soft); color: var(--text-accent); font-weight: var(--weight-semibold); }
.pkt-notes-item__actions { position: absolute; top: 6px; right: 6px; display: inline-flex; opacity: 0; transition: opacity var(--duration-fast) var(--ease-out); }
.pkt-notes-row:hover .pkt-notes-item__actions, .pkt-notes-row:focus-within .pkt-notes-item__actions,
.pkt-notes-item--on + .pkt-notes-item__actions { opacity: 1; }
/* The title only makes room for the buttons while they show. */
.pkt-notes-row:hover .pkt-notes-item__top, .pkt-notes-row:focus-within .pkt-notes-item__top,
.pkt-notes-item--on .pkt-notes-item__top { padding-right: 54px; }
@media (hover: none) { .pkt-notes-item__actions { opacity: 1; } .pkt-notes-item .pkt-notes-item__top { padding-right: 54px; } }
.pkt-notes-scrim { display: none; }
.pkt-notes-editor { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); }
.pkt-notes-editor__meta { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); font-size: 12px; color: var(--text-tertiary); white-space: nowrap; }
.pkt-notes-editor__nav { flex: none; display: inline-flex; align-items: center; gap: var(--space-1); }
.pkt-notes-empty { flex: 1; min-width: 0; min-height: 0; overflow: auto; display: flex; padding: var(--space-4); }
.pkt-notes-empty > * { margin: auto; }

/* The folders and tags stack above the notes (see NotesLibrary.jsx). */
@media (max-width: 1100px) {
  .pkt-notes-list { --pkt-notes-side: 260px; }
  .pkt-notes-side { flex-direction: column; }
}
@media (max-width: 900px) {
  .pkt-notes-list { --pkt-notes-side: 220px; }
}
/* Phones: the sidebar becomes a drawer over a full-width editor. */
@media (max-width: 640px) {
  .pkt-notes-list {
    --pkt-notes-side: min(280px, 78vw);
    position: absolute; top: 0; bottom: 0; left: 0; z-index: 2; box-shadow: var(--shadow-3);
    transition: transform var(--duration-base) var(--ease-out);
  }
  .pkt-notes-list--closed {
    width: var(--pkt-notes-side); transform: translateX(-100%); box-shadow: none;
    transition: transform var(--duration-base) var(--ease-out), visibility var(--duration-base);
  }
  .pkt-notes-scrim { display: block; position: absolute; inset: 0; z-index: 1; background: rgba(0,0,0,0.3); }
  .pkt-notes-editor { padding: var(--space-3); gap: var(--space-2); }
  /* 16px stops iOS from zooming the page when a field is focused. */
  .pkt-notes-editor .pkt-input, .pkt-notes-search .pkt-input { font-size: 16px; }
}
@media (max-width: 480px) {
  .pkt-notes-head { gap: var(--space-1); padding: var(--space-2); }
  .pkt-notes-head__icon, .pkt-notes-new__text { display: none; }
}
/* Landscape phones: give the height back to the editor. */
@media (max-height: 500px) {
  .pkt-notes-head { padding-top: var(--space-1); padding-bottom: var(--space-1); }
  .pkt-notes-editor { padding-top: var(--space-2); padding-bottom: var(--space-2); gap: var(--space-1); }
}
@media (prefers-reduced-motion: reduce) {
  .pkt-notes-overlay, .pkt-notes-overlay .pkt-notes-win { animation: none; }
  .pkt-notes-list, .pkt-notes-list--closed, .pkt-notes-item__actions { transition: none; }
  .pkt-notes-saved__spin { animation: none; }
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

const PAGE = 60; // rows rendered at first, and added each time the end comes near

const Highlighted = ({ text, terms }) =>
  highlight(text, terms).map((run, i) => (run.match ? <mark key={i}>{run.text}</mark> : run.text));

// `when` is passed in, already formatted, so a memoized row still updates as time passes.
const NoteRow = React.memo(function NoteRow({ note, on, when, terms, actions }) {
  const found = excerpt(note, terms);
  const openMenu = (e) => { e.preventDefault(); actions.current.menu(note.id, menuPosition(e)); };
  return (
    <div className="pkt-notes-row">
      <button type="button" className={"pkt-notes-item" + (on ? " pkt-notes-item--on" : "")}
        onClick={() => actions.current.open(note.id)} onContextMenu={openMenu}>
        <span className="pkt-notes-item__top">
          <span className="pkt-notes-item__title"><Highlighted text={displayTitle(note)} terms={terms} /></span>
          {note.pinned ? <span className="pkt-notes-item__flag" role="img" aria-label="Pinned" title="Pinned"><Icon name="pin" size={12} /></span> : null}
          {note.favorite ? (
            <span className="pkt-notes-item__flag" role="img" aria-label="Favorite" title="Favorite">
              <Icon name="star" size={12} style={{ fill: "currentColor" }} />
            </span>
          ) : null}
        </span>
        <span className={"pkt-notes-item__sub" + (found ? " pkt-notes-item__sub--found" : "")}>
          <span title={note.deletedAt ? "Deleted " + exactTime(note.deletedAt) : undefined}>{when}</span> · <Highlighted text={found || previewOf(note)} terms={terms} />
        </span>
        {note.tags?.length ? (
          <span className="pkt-notes-item__tags"><Highlighted text={note.tags.map((t) => "#" + t).join("  ")} terms={terms} /></span>
        ) : null}
      </button>
      <span className="pkt-notes-item__actions">
        <IconButton icon="ellipsis" label="Note actions" size="sm" aria-haspopup="menu" onClick={openMenu} />
        {note.deletedAt
          ? <IconButton icon="rotate-ccw" label="Restore note" size="sm" onClick={() => actions.current.restore(note.id)} />
          : <IconButton icon="trash-2" label="Move to Trash" size="sm" onClick={() => actions.current.remove(note.id)} />}
      </span>
    </div>
  );
});

// The results for `search` (a normalized query). Memoized, so typing in the search field
// doesn't wait for it. `actions` is a ref to { open(id), remove(id), restore(id), menu(id, position) }.
const NotesList = React.memo(function NotesList({ notes, orphans, filter, search, activeId, actions }) {
  const scroller = React.useRef(null);
  const [limit, setLimit] = React.useState(PAGE);
  React.useLayoutEffect(() => {
    scroller.current.scrollTop = 0;
    setLimit(PAGE);
  }, [search, filter]);

  const trash = filter.view === "trash";
  const ordered = React.useMemo(() => arrange(notes, filter, orphans), [notes, filter, orphans]);
  const terms = React.useMemo(() => queryTerms(search), [search]);
  const results = React.useMemo(() => searchNotes(ordered, terms), [ordered, terms]);
  const searching = terms.length > 0 && notes.length > 0;
  const pinned = React.useMemo(() => (trash ? 0 : results.filter((n) => n.pinned).length), [results, trash]);
  const everything = filter.view === "all" && !filter.tag;

  const onScroll = (e) => {
    const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
    if (limit < results.length && scrollHeight - scrollTop < clientHeight * 2) setLimit(limit + PAGE);
  };

  return (
    <>
      <div role="status" className={searching ? "pkt-notes-search__count" : undefined}>
        {searching ? `${results.length} matching ${results.length === 1 ? "note" : "notes"}` : null}
      </div>
      <div className="pkt-notes-list__scroll" ref={scroller} onScroll={onScroll}>
        {notes.length === 0 && !trash ? (
          <div className="pkt-notes-list__none">No notes yet. Create one to get started.</div>
        ) : results.length === 0 ? (
          searching ? (
            <EmptyState icon="search-x" title={`No notes match “${search}”`}
              hint={trash ? "Only the Trash was searched." : everything ? "Try fewer or different words." : "Only the selected folder, tag or filter was searched. Choose All Notes to search everything."}
              style={{ overflowWrap: "anywhere" }} />
          ) : filter.view === "favorites" && !filter.tag ? (
            <EmptyState icon="star" title="No favorites yet" hint="Use the star in the editor toolbar to add one." />
          ) : filter.view === "orphans" && !filter.tag ? (
            <EmptyState icon="unlink" title="No orphan notes" hint="Every note is linked to another one." />
          ) : trash && !filter.tag ? (
            <EmptyState icon="trash-2" title="Trash is empty" hint="Deleted notes are kept here until you remove them." />
          ) : (
            <EmptyState icon="notebook-text" title="No notes here" />
          )
        ) : results.slice(0, limit).flatMap((n, i) => [
          // Headings and rows are siblings with keys, so a row keeps its element when it is pinned.
          pinned && i === 0 ? <div key="head:pinned" className="pkt-notes-list__head"><Icon name="pin" size={12} />Pinned</div> : null,
          pinned && i === pinned ? <div key="head:rest" className="pkt-notes-list__head">Other notes</div> : null,
          <NoteRow key={n.id} note={n} on={n.id === activeId} when={n.deletedAt ? "Deleted " + relTime(n.deletedAt) : relTime(n.updatedAt)} terms={terms} actions={actions} />,
        ])}
      </div>
    </>
  );
});

const EVERYTHING = { view: "all", tag: null };
// `orphans` is the set of note ids from the link index.
const arrange = (notes, { view, tag }, orphans) => (view === "trash" ? arrangeTrash : arrangeNotes)(selectNotes(notes, view, tag, orphans));

const FAILURES = {
  quota: "Browser storage is full, so your latest changes are not saved. Keep this page open and free up space, for example by emptying the Trash.",
  other: "The browser could not store your latest changes. Keep this page open; saving is retried automatically.",
};

function SaveStatus({ status }) {
  if (status === "saving") {
    return <span className="pkt-notes-saved"><span className="pkt-notes-saved__spin"><Icon name="loader-circle" size={13} /></span>Saving…</span>;
  }
  if (status === "failed") return <span className="pkt-notes-saved pkt-notes-saved--failed"><Icon name="triangle-alert" size={13} />Save failed</span>;
  return <span className="pkt-notes-saved"><Icon name="check" size={13} style={{ color: "var(--text-accent)" }} />Saved locally</span>;
}

function NotesWindow({ onClose }) {
  const [store] = React.useState(getStore);
  const { phase, notes, library, status, failure, notice, versions } = React.useSyncExternalStore(store.subscribe, store.getState);
  const setNotes = (change) => store.update((s) => ({ notes: change(s.notes) }));
  const setLibrary = (next) => store.update(() => ({ library: next }));
  React.useEffect(() => {
    store.start();
    return () => { store.flush(); };
  }, [store]);

  // The same object until a link changes, so typing doesn't disturb what is derived from it.
  const [indexLinks] = React.useState(createLinkIndexer);
  const links = React.useMemo(() => indexLinks(notes), [indexLinks, notes]);
  const [linksSection, setLinksSection] = React.useState(null); // the open section under the editor

  const [activeId, setActiveId] = React.useState(null);
  const [graph, setGraph] = React.useState(false); // the graph takes the place of the list and editor
  const [history, setHistory] = React.useState(NO_HISTORY); // the notes the user opened before and after this one
  const [filter, setFilter] = React.useState(EVERYTHING);
  // The folder being viewed may be deleted in another tab.
  if (!["all", "favorites", "orphans", "unfiled", "trash"].includes(filter.view) && !library.folders.some((f) => f.id === filter.view)) setFilter(EVERYTHING);
  const [menu, setMenu] = React.useState(null); // { id, at } while a note's context menu is open
  const closeMenu = React.useCallback(() => setMenu(null), []);

  // Notes waiting for the user to confirm deleting them for good: { ids, title }.
  const [purging, setPurging] = React.useState(null);
  const beforePurge = React.useRef(null);
  const askPurge = (ids, title) => {
    beforePurge.current = document.activeElement;
    setPurging({ ids, title });
  };
  const cancelPurge = React.useCallback(() => {
    flushSync(() => setPurging(null)); // an inert element can't take focus
    if (beforePurge.current?.isConnected) beforePurge.current.focus({ preventScroll: true });
  }, []);

  // Layout only: the docked sidebar and the phone drawer keep separate open states.
  const narrow = useMediaQuery(NARROW_QUERY);
  const [docked, setDocked] = React.useState(true);
  const [drawer, setDrawer] = React.useState(false);
  const [full, setFull] = React.useState(false);
  const [closing, setClosing] = React.useState(false);
  const sidebarOpen = narrow ? drawer : docked;
  const toggleSidebar = () => (narrow ? setDrawer((o) => !o) : setDocked((o) => !o));
  React.useEffect(() => { setDrawer(false); }, [narrow]);

  // The field updates at once; the results follow when the browser has time.
  const [query, setQuery] = React.useState("");
  const search = React.useDeferredValue(normalizeQuery(query));
  const winRef = React.useRef(null);
  const searchRef = React.useRef(null);
  const clearSearch = () => {
    setQuery("");
    searchRef.current.querySelector("input").focus();
  };

  // Ctrl+F (⌘F on macOS) goes to the search field only while this window is open. On `document`,
  // it runs before the Markdown tool's own listener on `window`, which skips handled events.
  React.useEffect(() => {
    const onKey = (e) => {
      if (purging) return;
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey || e.shiftKey || e.defaultPrevented || e.key.toLowerCase() !== "f") return;
      // A field on top of this window (the command palette) keeps the browser's find.
      if (e.target.closest?.("input, textarea, select, [contenteditable]") && !winRef.current.contains(e.target)) return;
      e.preventDefault();
      if (graph) { winRef.current.querySelector(".pkt-notes-graph input")?.focus(); return; }
      flushSync(() => (narrow ? setDrawer(true) : setDocked(true))); // a hidden field can't take focus
      const input = searchRef.current.querySelector("input");
      input.focus({ preventScroll: true });
      input.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [narrow, purging, graph]);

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

  // Focus the editor when the window opens and on "New note", not when picking from the list.
  const focusId = React.useRef(null);

  // Open the first note as soon as the notes are loaded.
  const [opened, setOpened] = React.useState(false);
  if (phase === "ready" && !opened) {
    const first = arrange(notes, EVERYTHING)[0]?.id || null;
    focusId.current = first;
    setOpened(true);
    setActiveId(first);
  }

  React.useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (purging) cancelPurge();
      else if (graph) setGraph(false);
      else if (narrow && drawer) setDrawer(false);
      else requestClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [narrow, drawer, purging, graph, cancelPurge, requestClose]);

  const active = notes.find((n) => n.id === activeId) || null;

  const createNote = () => {
    // It joins the folder and tag being viewed; a blank favorite makes no sense, so leave that view.
    let note = normalizeNote({ id: newId("n"), content: "", updatedAt: Date.now() });
    if (library.folders.some((f) => f.id === filter.view)) note = moveNote(note, filter.view);
    if (filter.tag) note = tagNote(note, filter.tag);
    if (filter.view === "favorites" || filter.view === "trash") setFilter({ ...filter, view: "all" });
    setNotes((prev) => [note, ...prev]);
    setGraph(false);
    setHistory(visit(history, activeId, note.id));
    focusId.current = note.id;
    setActiveId(note.id);
    setDrawer(false);
    setQuery(""); // a blank note matches nothing, so it would be missing from the list
  };

  // change is setDoc (notes-doc) or setTitle (notes-title). The id comes from the field that was
  // edited, so a late event can't land in the note that has been opened since.
  const edit = (id, change, value) => {
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...change(n, value), updatedAt: Date.now() } : n)));
  };

  // A title left blank goes back to the generated one, without counting as an edit.
  const restoreTitle = (id) => {
    setNotes((prev) => prev.map((n) => (n.id === id && !n.title.trim() ? normalizeNote(n) : n)));
  };

  // When the open note leaves the current view, the first one left there opens.
  const leaving = (ids) => {
    if (!ids.includes(activeId)) return;
    focusId.current = null;
    setActiveId(arrange(notes.filter((n) => !ids.includes(n.id)), filter, links.orphans)[0]?.id || null);
  };
  const deleteNote = (id) => {
    if (filter.view !== "trash") leaving([id]);
    store.update((s) => ({ notes: s.notes.map((n) => (n.id === id ? trashNote(n, s.library, Date.now()) : n)) }));
  };
  const restore = (id) => {
    const result = restoreNote(notes.find((n) => n.id === id), library);
    if (filter.view === "trash") leaving([id]);
    setNotes((prev) => prev.map((n) => (n.id === id ? result.note : n)));
    store.notify(`Restored ${quoted(result.note)} to ${result.folder ? `“${result.folder}”` : "Unfiled"}.`
      + (result.missing ? ` Its folder “${result.missing}” no longer exists.` : ""));
  };
  const askDelete = (note) => askPurge([note.id], `Permanently delete ${quoted(note)}?`);
  const trashed = notes.filter((n) => n.deletedAt);
  const askEmpty = () => askPurge(trashed.map((n) => n.id), trashed.length === 1 ? "Permanently delete the note in the Trash?" : `Permanently delete all ${trashed.length} notes in the Trash?`);
  const purge = async () => {
    const { ids } = purging;
    setPurging(null);
    if (await store.purge(ids)) leaving(ids);
  };

  // Organizing a note leaves updatedAt alone: it isn't an edit.
  const organize = (id, change) => setNotes((prev) => prev.map((n) => (n.id === id ? change(n) : n)));
  const togglePin = (id) => organize(id, (n) => ({ ...n, pinned: !n.pinned }));
  const toggleFavorite = (id) => organize(id, (n) => ({ ...n, favorite: !n.favorite }));
  const addTags = (id, names) => {
    const next = names.reduce(addTag, library);
    setLibrary(next);
    organize(id, (n) => names.reduce((note, name) => tagNote(note, findTag(next.tags, name)), n));
  };
  const libraryActions = {
    createFolder: (name) => {
      const id = newId("f");
      setLibrary(addFolder(library, id, name));
      setFilter({ view: id, tag: null });
    },
    renameFolder: (id, name) => setLibrary(renameFolder(library, id, name)),
    deleteFolder: (id) => {
      store.update((s) => deleteFolder(s, id));
      if (filter.view === id) setFilter(EVERYTHING);
    },
    createTag: (name) => setLibrary(addTag(library, name)),
    deleteTag: (tag) => {
      store.update((s) => deleteTag(s, tag));
      if (filter.tag === tag) setFilter({ ...filter, tag: null });
    },
  };

  const openNote = (id, { focus = false } = {}) => {
    if (id !== activeId) focusId.current = focus ? id : null;
    setHistory(visit(history, activeId, id));
    setActiveId(id);
    setDrawer(false);
  };
  // For links and other controls that go away with the note they are in: the editor takes the focus.
  const followLink = (id) => {
    if (notes.some((n) => n.id === id)) openNote(id, { focus: true });
    else store.notify("The linked note no longer exists. It was permanently deleted.");
  };

  // Edits are in the store as soon as they are made, so leaving a note never waits for a save.
  const canOpen = (id) => notes.some((n) => n.id === id && !n.deletedAt);
  const back = step(history, "past", activeId, canOpen);
  const forward = step(history, "future", activeId, canOpen);
  const travel = (to) => {
    if (!to) return;
    focusId.current = document.activeElement?.closest(".ProseMirror") ? to.id : null;
    setHistory(to.history);
    setActiveId(to.id);
  };
  const travelRef = React.useRef(null);
  travelRef.current = { back: () => travel(back), forward: () => travel(forward) };
  React.useEffect(() => {
    const onKey = (e) => {
      const key = isMac ? (e.metaKey && !e.altKey && { "[": "back", "]": "forward" }[e.key])
        : (e.altKey && !e.metaKey && { ArrowLeft: "back", ArrowRight: "forward" }[e.key]);
      if (!key || e.ctrlKey || e.shiftKey || e.defaultPrevented || purging) return;
      e.preventDefault(); // the browser's own Back would leave the page under the window
      if (!graph) travelRef.current[key]();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [purging, graph]);
  const navButtons = (
    <span className="pkt-notes-editor__nav">
      <IconButton icon="arrow-left" label="Back" size="sm" title={`Back (${isMac ? "⌘[" : "Alt+←"})`} disabled={!back} onClick={() => travel(back)} />
      <IconButton icon="arrow-right" label="Forward" size="sm" title={`Forward (${isMac ? "⌘]" : "Alt+→"})`} disabled={!forward} onClick={() => travel(forward)} />
    </span>
  );

  const listActions = React.useRef(null);
  listActions.current = { open: openNote, remove: deleteNote, restore, menu: (id, at) => setMenu({ id, at }) };

  // The same two toggles in the editor toolbar and in the context menu.
  const noteToggles = (n) => [
    { id: "pin", icon: "pin", label: n.pinned ? "Unpin note" : "Pin note", on: !!n.pinned, run: () => togglePin(n.id) },
    { id: "favorite", icon: "star", label: n.favorite ? "Remove from favorites" : "Add to favorites", on: !!n.favorite, run: () => toggleFavorite(n.id) },
  ];
  const menuNote = menu && notes.find((n) => n.id === menu.id);
  const menuItems = menuNote && (menuNote.deletedAt ? [
    { icon: "rotate-ccw", label: "Restore note", run: () => restore(menuNote.id) },
    "---",
    { icon: "trash-2", label: "Delete permanently…", danger: true, run: () => askDelete(menuNote) },
  ] : [
    ...noteToggles(menuNote),
    ...(library.folders.length ? ["---", {
      group: "Move to folder",
      items: [
        { id: "unfiled", icon: "inbox", label: "Unfiled", checked: !menuNote.folderId, run: () => organize(menuNote.id, (n) => moveNote(n, null)) },
        ...library.folders.map((f) => (
          { id: f.id, icon: "folder", label: f.name, checked: menuNote.folderId === f.id, run: () => organize(menuNote.id, (n) => moveNote(n, f.id)) })),
      ],
    }] : []),
    "---",
    { icon: "trash-2", label: "Move to Trash", danger: true, run: () => deleteNote(menuNote.id) },
  ]);
  const inert = purging ? "" : undefined;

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
      <div ref={winRef} className={"pkt-notes-win" + (full ? " pkt-notes-win--full" : "")} role="dialog" aria-label="Notes" aria-modal="true">
        <div className="pkt-notes-head" inert={inert}>
          <IconButton {...sidebarToggle} aria-expanded={sidebarOpen} disabled={graph} onClick={toggleSidebar} />
          <span className="pkt-notes-head__title">
            <span className="pkt-notes-head__icon"><Icon name="notebook-pen" size={14} /></span>
            Notes
          </span>
          {phase === "ready" ? <SaveStatus status={status} /> : null}
          <span className="pkt-notes-head__actions">
            {narrow ? (
              <IconButton icon="waypoints" label={graph ? "Back to notes" : "Graph view"} active={graph} aria-pressed={graph} disabled={phase !== "ready"} onClick={() => setGraph(!graph)} />
            ) : phase === "ready" ? (
              <SegmentedControl value={graph ? "graph" : "notes"} onChange={(v) => setGraph(v === "graph")}
                options={[{ value: "notes", label: "Notes" }, { value: "graph", label: "Graph" }]} />
            ) : null}
            <Button variant="secondary" size="sm" icon="plus" aria-label="New note" title="New note" disabled={phase !== "ready"} onClick={createNote}>
              <span className="pkt-notes-new__text">New note</span>
            </Button>
            <IconButton {...fullToggle} onClick={() => setFull((f) => !f)} />
            <IconButton icon="x" label="Close" onClick={requestClose} />
          </span>
        </div>

        {failure ? (
          <div className="pkt-notes-bar pkt-notes-bar--failed" role="alert" inert={inert}>
            <span className="pkt-notes-bar__text">{FAILURES[failure]}</span>
            <Button variant="secondary" size="sm" onClick={store.retry}>Try again</Button>
          </div>
        ) : null}
        {notice ? (
          <div className="pkt-notes-bar" role="status" inert={inert}>
            <span className="pkt-notes-bar__text">{notice}</span>
            <IconButton icon="x" label="Dismiss" size="sm" onClick={() => store.notify(null)} />
          </div>
        ) : null}

        {phase === "loading" ? <ToolLoading label="Loading notes…" /> : phase === "error" ? (
          <div className="pkt-notes-empty">
            <div style={{ textAlign: "center" }}>
              <EmptyState icon="triangle-alert" title="Your notes could not be opened"
                hint="They are still stored, but the browser would not read them. Reloading the page may help." />
              <Button variant="secondary" size="sm" icon="rotate-ccw" onClick={store.start}>Try again</Button>
            </div>
          </div>
        ) : <>
        {graph ? (
          <ErrorBoundary>
            <React.Suspense fallback={<ToolLoading label="Loading graph…" />}>
              <NotesGraph notes={notes} index={links} activeId={activeId}
                onOpen={(id) => { setGraph(false); openNote(id, { focus: true }); }} />
            </React.Suspense>
          </ErrorBoundary>
        ) : null}
        {/* Hidden, not unmounted: the open editor keeps its undo history. */}
        <div className="pkt-notes-body" inert={inert} style={graph ? { display: "none" } : undefined}>
          <div className={"pkt-notes-list" + (sidebarOpen ? "" : " pkt-notes-list--closed")}>
            <div className="pkt-notes-side">
              <NotesNav notes={notes} orphans={links.orphans} library={library} filter={filter} onFilter={setFilter} actions={libraryActions} />
              <div className="pkt-notes-results">
                <div className="pkt-notes-search" role="search" ref={searchRef}>
                  <div className="pkt-notes-search__field">
                    <Input aria-label="Search notes" placeholder={filter.view === "trash" ? "Search Trash…" : "Search notes…"} title={`Search notes (${isMac ? "⌘F" : "Ctrl+F"})`}
                      value={query} onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        // Escape clears the search first; pressed again, it closes the window.
                        if (e.key !== "Escape" || !query) return;
                        e.stopPropagation();
                        if (!e.nativeEvent.isComposing) clearSearch();
                      }}
                      autoComplete="off" spellCheck={false}
                      style={{ paddingLeft: "var(--space-8)", paddingRight: "var(--space-8)" }} />
                    <span className="pkt-notes-search__icon"><Icon name="search" size={14} /></span>
                    {query ? (
                      <span className="pkt-notes-search__clear">
                        <IconButton icon="x" label="Clear search" size="sm" onClick={clearSearch} />
                      </span>
                    ) : null}
                  </div>
                </div>
                {filter.view === "trash" && trashed.length ? (
                  <div className="pkt-notes-trash">
                    <span className="pkt-notes-trash__text">Notes stay here until you delete them.</span>
                    <Button variant="danger" size="sm" icon="trash-2" onClick={askEmpty}>Empty Trash</Button>
                  </div>
                ) : null}
                <NotesList notes={notes} orphans={links.orphans} filter={filter} search={search} activeId={activeId} actions={listActions} />
              </div>
            </div>
          </div>
          {narrow && drawer ? <div className="pkt-notes-scrim" onClick={() => setDrawer(false)} /> : null}

          {active ? (
            <div className="pkt-notes-editor">
              {active.deletedAt ? (
                <div className="pkt-notes-trashed">
                  {navButtons}
                  <span className="pkt-notes-trashed__text">
                    In the Trash. Deleted {exactTime(active.deletedAt)}{active.deletedFrom ? ` from “${active.deletedFrom}”` : ""}.
                  </span>
                  <Button variant="secondary" size="sm" icon="rotate-ccw" onClick={() => restore(active.id)}>Restore</Button>
                  <Button variant="danger" size="sm" icon="trash-2" onClick={() => askDelete(active)}>Delete permanently</Button>
                </div>
              ) : <div className="pkt-notes-editor__meta">
                <span className="pkt-notes-editor__nav">
                  {navButtons}
                  {active.titleManuallyEdited ? "Custom title" : "Automatic title"}
                </span>
                <span>Edited {relTime(active.updatedAt)}</span>
              </div>}
              <Input aria-label="Note title" value={active.title} placeholder={UNTITLED} readOnly={!!active.deletedAt}
                onChange={(e) => edit(active.id, setTitle, e.target.value)}
                onBlur={() => restoreTitle(active.id)}
                style={{ flex: "none" }} />
              {active.deletedAt ? null : <NoteOrganizer key={active.id} note={active} library={library}
                onMove={(folderId) => organize(active.id, (n) => moveNote(n, folderId))}
                onAddTags={(names) => addTags(active.id, names)}
                onRemoveTag={(tag) => organize(active.id, (n) => untagNote(n, tag))} />}
              <ErrorBoundary resetKey={active.id}>
                <React.Suspense fallback={<ToolLoading />}>
                  <NotesEditor key={[active.id, versions[active.id] || 0, !!active.deletedAt].join(":")} note={active} readOnly={!!active.deletedAt}
                    noteActions={noteToggles(active)} autoFocus={focusId.current === active.id}
                    linkable={() => arrangeNotes(notes.filter((n) => !n.deletedAt && n.id !== active.id))} onOpenNote={followLink}
                    onChange={(doc) => edit(active.id, setDoc, doc)} />
                </React.Suspense>
              </ErrorBoundary>
              {active.deletedAt ? null : <NoteLinks key={"links:" + active.id} note={active} notes={notes} index={links}
                section={linksSection} onSection={setLinksSection} onOpen={followLink} />}
            </div>
          ) : (
            <div className="pkt-notes-empty">
              <EmptyState icon="notebook-pen" title="No note selected"
                hint="Create a note to jot something down. Notes are saved automatically in your browser." />
            </div>
          )}
        </div></>}

        {purging ? (
          <div className="pkt-notes-confirm">
            <Confirm title={purging.title} text="This can't be undone." action="Delete permanently" onConfirm={purge} onCancel={cancelPurge} />
          </div>
        ) : null}
      </div>
      {menuNote ? <NotesMenu at={menu.at} label="Note actions" items={menuItems} onClose={closeMenu} /> : null}
    </div>,
    document.body
  );
}

export function NotesButton() {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    const t = setTimeout(() => { loadEditor().catch(() => {}); }, 2000);
    return () => clearTimeout(t);
  }, []);
  return (
    <>
      <IconButton icon="notebook-pen" label="Notes" active={open} onClick={() => setOpen(true)} />
      {open ? <NotesWindow onClose={() => setOpen(false)} /> : null}
    </>
  );
}
