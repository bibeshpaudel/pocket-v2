// Pocket app — quick notes. A top-bar button opens a notes window (modal) with a
// list of notes + a rich-text editor (NotesEditor.jsx). Everything is kept in localStorage
// ("pocket-notes", and "pocket-notes-library" for folders and tags) and saved on every
// keystroke — 100% client-side, nothing leaves the browser.
// App-level UI assembled from DS primitives (Icon/IconButton/Button/Input + tokens).
import React from "react";
import { createPortal, flushSync } from "react-dom";
import { Icon } from "../Pocket Design System/components/core/Icon.jsx";
import { IconButton } from "../Pocket Design System/components/core/IconButton.jsx";
import { Button } from "../Pocket Design System/components/core/Button.jsx";
import { Input } from "../Pocket Design System/components/forms/Input.jsx";
import { EmptyState } from "../Pocket Design System/components/surfaces/EmptyState.jsx";
import { ErrorBoundary, ToolLoading } from "./ErrorBoundary.jsx";
import { UNTITLED, normalizeNote, setTitle, displayTitle } from "./notes-title.js";
import { setDoc } from "./notes-doc.js";
import { normalizeQuery, queryTerms, searchNotes, excerpt, highlight } from "./notes-search.js";
import {
  addFolder, addTag, arrangeNotes, deleteFolder, deleteTag, findTag, loadLibrary, moveNote, renameFolder,
  selectNotes, tagNote, untagNote,
} from "./notes-library.js";
import { NotesMenu, NotesNav, NoteOrganizer, menuPosition } from "./NotesLibrary.jsx";

// The editor library only downloads when a note is first opened.
const NotesEditor = React.lazy(() => import("./NotesEditor.jsx"));

const STORE_KEY = "pocket-notes";
const LIBRARY_KEY = "pocket-notes-library";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

function loadNotes() {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY));
    return Array.isArray(v) ? v.filter((n) => n && typeof n === "object").map(normalizeNote) : [];
  } catch (e) {
    return [];
  }
}
function loadAll() {
  let library = null;
  try { library = JSON.parse(localStorage.getItem(LIBRARY_KEY)); } catch (e) { /* start with none */ }
  return loadLibrary(loadNotes(), library);
}
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    return false; // quota / private mode
  }
}

// Stable-ish id without Date.now/Math.random restrictions elsewhere — fine here (browser runtime).
function newId(prefix) {
  return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
}

const PREVIEW_MAX = 200; // the list shows far less than this

// A manual title isn't taken from the content, so its preview starts at the first line.
function previewOf(note) {
  const lines = note.content.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.slice(note.titleManuallyEdited ? 0 : 1).join(" ").slice(0, PREVIEW_MAX) || "No additional text";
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
  .pkt-notes-head__icon, .pkt-notes-saved__text, .pkt-notes-new__text { display: none; }
}
/* Landscape phones: give the height back to the editor. */
@media (max-height: 500px) {
  .pkt-notes-head { padding-top: var(--space-1); padding-bottom: var(--space-1); }
  .pkt-notes-editor { padding-top: var(--space-2); padding-bottom: var(--space-2); gap: var(--space-1); }
}
@media (prefers-reduced-motion: reduce) {
  .pkt-notes-overlay, .pkt-notes-overlay .pkt-notes-win { animation: none; }
  .pkt-notes-list, .pkt-notes-list--closed, .pkt-notes-item__actions { transition: none; }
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
          {when} · <Highlighted text={found || previewOf(note)} terms={terms} />
        </span>
        {note.tags?.length ? (
          <span className="pkt-notes-item__tags"><Highlighted text={note.tags.map((t) => "#" + t).join("  ")} terms={terms} /></span>
        ) : null}
      </button>
      <span className="pkt-notes-item__actions">
        <IconButton icon="ellipsis" label="Note actions" size="sm" aria-haspopup="menu" onClick={openMenu} />
        <IconButton icon="trash-2" label="Delete note" size="sm" onClick={() => actions.current.remove(note.id)} />
      </span>
    </div>
  );
});

// The results for `search` (a normalized query). Memoized, so typing in the search field
// doesn't wait for it. `actions` is a ref to { open(id), remove(id), menu(id, position) }.
const NotesList = React.memo(function NotesList({ notes, filter, search, activeId, actions }) {
  const scroller = React.useRef(null);
  const [limit, setLimit] = React.useState(PAGE);
  React.useLayoutEffect(() => {
    scroller.current.scrollTop = 0;
    setLimit(PAGE);
  }, [search, filter]);

  const ordered = React.useMemo(() => arrangeNotes(selectNotes(notes, filter.view, filter.tag)), [notes, filter]);
  const terms = React.useMemo(() => queryTerms(search), [search]);
  const results = React.useMemo(() => searchNotes(ordered, terms), [ordered, terms]);
  const searching = terms.length > 0 && notes.length > 0;
  const pinned = React.useMemo(() => results.filter((n) => n.pinned).length, [results]);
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
        {notes.length === 0 ? (
          <div className="pkt-notes-list__none">No notes yet. Create one to get started.</div>
        ) : results.length === 0 ? (
          searching ? (
            <EmptyState icon="search-x" title={`No notes match “${search}”`}
              hint={everything ? "Try fewer or different words." : "Only the selected folder, tag or filter was searched. Choose All Notes to search everything."}
              style={{ overflowWrap: "anywhere" }} />
          ) : filter.view === "favorites" && !filter.tag ? (
            <EmptyState icon="star" title="No favorites yet" hint="Use the star in the editor toolbar to add one." />
          ) : (
            <EmptyState icon="notebook-text" title="No notes here" />
          )
        ) : results.slice(0, limit).flatMap((n, i) => [
          // Headings and rows are siblings with keys, so a row keeps its element when it is pinned.
          pinned && i === 0 ? <div key="head:pinned" className="pkt-notes-list__head"><Icon name="pin" size={12} />Pinned</div> : null,
          pinned && i === pinned ? <div key="head:rest" className="pkt-notes-list__head">Other notes</div> : null,
          <NoteRow key={n.id} note={n} on={n.id === activeId} when={relTime(n.updatedAt)} terms={terms} actions={actions} />,
        ])}
      </div>
    </>
  );
});

function NotesWindow({ onClose }) {
  const [initial] = React.useState(loadAll);
  const [notes, setNotes] = React.useState(initial.notes);
  const [library, setLibrary] = React.useState(initial.library);
  const [activeId, setActiveId] = React.useState(initial.notes.length ? initial.notes[0].id : null);
  const [filter, setFilter] = React.useState({ view: "all", tag: null });
  const [menu, setMenu] = React.useState(null); // { id, at } while a note's context menu is open
  const closeMenu = React.useCallback(() => setMenu(null), []);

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
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey || e.shiftKey || e.defaultPrevented || e.key.toLowerCase() !== "f") return;
      // A field on top of this window (the command palette) keeps the browser's find.
      if (e.target.closest?.("input, textarea, select, [contenteditable]") && !winRef.current.contains(e.target)) return;
      e.preventDefault();
      flushSync(() => (narrow ? setDrawer(true) : setDocked(true))); // a hidden field can't take focus
      const input = searchRef.current.querySelector("input");
      input.focus({ preventScroll: true });
      input.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [narrow]);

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

  // Autosave: persist on every change.
  const [notesSaved, setNotesSaved] = React.useState(true);
  const [librarySaved, setLibrarySaved] = React.useState(true);
  React.useEffect(() => { setNotesSaved(save(STORE_KEY, notes)); }, [notes]);
  React.useEffect(() => { setLibrarySaved(save(LIBRARY_KEY, library)); }, [library]);
  const saved = notesSaved && librarySaved;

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
    // It joins the folder and tag being viewed; a blank favorite makes no sense, so leave that view.
    let note = normalizeNote({ id: newId("n"), content: "", updatedAt: Date.now() });
    if (library.folders.some((f) => f.id === filter.view)) note = moveNote(note, filter.view);
    if (filter.tag) note = tagNote(note, filter.tag);
    if (filter.view === "favorites") setFilter({ ...filter, view: "all" });
    setNotes((prev) => [note, ...prev]);
    focusId.current = note.id;
    setActiveId(note.id);
    setDrawer(false);
    setQuery(""); // a blank note matches nothing, so it would be missing from the list
  };

  // change is setDoc (notes-doc) or setTitle (notes-title).
  const updateActive = (change, value) => {
    setNotes((prev) => prev.map((n) => (n.id === activeId ? { ...change(n, value), updatedAt: Date.now() } : n)));
  };

  // A title left blank goes back to the generated one, without counting as an edit.
  const restoreTitle = () => {
    setNotes((prev) => prev.map((n) => (n.id === activeId ? normalizeNote(n) : n)));
  };

  // Deleting the open note opens the first one left in the current view.
  const deleteNote = (id) => {
    const next = notes.filter((n) => n.id !== id);
    if (id === activeId) setActiveId(arrangeNotes(selectNotes(next, filter.view, filter.tag))[0]?.id || null);
    setNotes(next);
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
  const apply = (next) => { setNotes(next.notes); setLibrary(next.library); };
  const libraryActions = {
    createFolder: (name) => {
      const id = newId("f");
      setLibrary(addFolder(library, id, name));
      setFilter({ view: id, tag: null });
    },
    renameFolder: (id, name) => setLibrary(renameFolder(library, id, name)),
    deleteFolder: (id) => {
      apply(deleteFolder({ notes, library }, id));
      if (filter.view === id) setFilter({ view: "all", tag: null });
    },
    createTag: (name) => setLibrary(addTag(library, name)),
    deleteTag: (tag) => {
      apply(deleteTag({ notes, library }, tag));
      if (filter.tag === tag) setFilter({ ...filter, tag: null });
    },
  };

  const openNote = (id) => {
    if (id !== activeId) focusId.current = null;
    setActiveId(id);
    setDrawer(false);
  };

  const listActions = React.useRef(null);
  listActions.current = { open: openNote, remove: deleteNote, menu: (id, at) => setMenu({ id, at }) };

  // The same two toggles in the editor toolbar and in the context menu.
  const noteToggles = (n) => [
    { id: "pin", icon: "pin", label: n.pinned ? "Unpin note" : "Pin note", on: !!n.pinned, run: () => togglePin(n.id) },
    { id: "favorite", icon: "star", label: n.favorite ? "Remove from favorites" : "Add to favorites", on: !!n.favorite, run: () => toggleFavorite(n.id) },
  ];
  const menuNote = menu && notes.find((n) => n.id === menu.id);
  const menuItems = menuNote && [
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
    { icon: "trash-2", label: "Delete note", danger: true, run: () => deleteNote(menuNote.id) },
  ];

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
            <div className="pkt-notes-side">
              <NotesNav notes={notes} library={library} filter={filter} onFilter={setFilter} actions={libraryActions} />
              <div className="pkt-notes-results">
                <div className="pkt-notes-search" role="search" ref={searchRef}>
                  <div className="pkt-notes-search__field">
                    <Input aria-label="Search notes" placeholder="Search notes…" title={`Search notes (${isMac ? "⌘F" : "Ctrl+F"})`}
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
                <NotesList notes={notes} filter={filter} search={search} activeId={activeId} actions={listActions} />
              </div>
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
              <NoteOrganizer key={active.id} note={active} library={library}
                onMove={(folderId) => organize(active.id, (n) => moveNote(n, folderId))}
                onAddTags={(names) => addTags(active.id, names)}
                onRemoveTag={(tag) => organize(active.id, (n) => untagNote(n, tag))} />
              <ErrorBoundary resetKey={active.id}>
                <React.Suspense fallback={<ToolLoading />}>
                  <NotesEditor key={active.id} note={active} noteActions={noteToggles(active)} autoFocus={focusId.current === active.id}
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
      {menuNote ? <NotesMenu at={menu.at} label="Note actions" items={menuItems} onClose={closeMenu} /> : null}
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
