// Pocket Notes — the notes in memory and their autosave. Framework-free; storage, channel and
// clock are passed in, so it is unit-tested without a browser.
//
// One store lives as long as the page, not the notes window: closing the window can't cut a save
// short, and a failed save keeps its edits. Each save takes the notes that differ from what is
// stored, by id, so which note is open never matters.
//
// IndexedDB can't be relied on to finish while a page is closing. Unsaved edits are therefore also
// written synchronously to localStorage ("pocket-notes-pending:<store>") when the page is hidden
// or a save fails, removed after the next good save, and picked up by the next page that finds them.
import { loadLibrary, addTag, moveNote } from "./notes-library.js";
import { normalizeNote } from "./notes-title.js";
import {
  LEGACY_REV, copyOf, equal, importNotes, isIntact, legacyEntries, mergeLibrary, mergeNote, sameNote, sameText,
} from "./notes-merge.js";
import { LIBRARY_KEY, NOTES_KEY, isQuotaError, openLocalStorage } from "./notes-backend.js";

export const SAVE_DELAY = 600;
export const SAVE_MAX_WAIT = 2000; // continuous typing still saves at least this often
export const RETRY_DELAY = 15000;
export const PENDING_PREFIX = "pocket-notes-pending:";
export const BACKEND_KEY = "pocket-notes-storage"; // "indexeddb" once the notes have moved there

const NO_LIBRARY = { folders: [], tags: [] };
let ids = 0;
const uniqueId = () => Date.now().toString(36) + "_" + (++ids).toString(36) + "_" + Math.random().toString(36).slice(2, 9);
const count = (n) => n + (n === 1 ? " note" : " notes");
const withoutRev = ({ rev, ...note }) => note;

// Tells whether the old data changed since it was imported. Not for security.
function signature(...parts) {
  let hash = 2166136261;
  let length = 0;
  for (const part of parts) {
    const s = part == null ? "\0" : part;
    length += s.length + 1;
    for (let i = 0; i < s.length; i++) hash = Math.imul(hash ^ s.charCodeAt(i), 16777619);
    hash = Math.imul(hash ^ 0x1f, 16777619);
  }
  return length + ":" + (hash >>> 0).toString(36);
}

/**
 * openDb()   resolves to the IndexedDB backend, or rejects if it can't be used
 * local      safeStorage()
 * channel    a BroadcastChannel, or null
 *
 * State:
 *   phase      "loading" | "ready" | "error" (the notes exist but can't be read right now)
 *   notes, library
 *   status     "saved" | "saving" | "failed"; `failure` is then "quota" or "other"
 *   notice     a message for the user, or null
 *   versions   { id: n }, n changes when a note's text was replaced from outside its editor
 */
export function createNotesStore({ openDb, local, channel = null, now = Date.now }) {
  const self = uniqueId();
  const pendingKey = PENDING_PREFIX + self;
  const listeners = new Set();
  let state = { phase: "loading", notes: [], library: NO_LIBRARY, status: "saved", failure: null, notice: null, versions: {} };
  let backend = null;
  let loading = null;
  let saved = new Map();          // id → { note, rev }: what is stored, as far as this tab knows
  let savedLibrary = NO_LIBRARY;
  let writing = [];               // the batch being written
  let timer = null;
  let pendingSince = 0;
  let journals = [];              // keys to remove once everything is saved

  const set = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn());
  };
  const post = (message) => { try { channel?.postMessage({ ...message, from: self }); } catch (e) { /* closed */ } };

  const isDirty = (note) => {
    const s = saved.get(note.id);
    return !s || !sameNote(s.note, note);
  };
  const dirtyNotes = () => state.notes.filter(isDirty);
  const libraryDirty = () => !equal(state.library, savedLibrary);
  const allSaved = () => !libraryDirty() && !state.notes.some(isDirty);

  // One write at a time. A job starts synchronously if nothing is running, which matters while
  // the page is closing. Jobs never reject.
  let running = null;
  function enqueue(job) {
    const p = (running ? running.then(job) : job()).finally(() => { if (running === p) running = null; });
    running = p;
    return p;
  }

  // ---- Loading ----

  function openData({ records, meta }) {
    const revs = new Map();
    const loaded = loadLibrary([...records.values()].map((r) => {
      revs.set(r.id, r.rev || null);
      return normalizeNote(withoutRev(r));
    }), meta.library);
    saved = new Map(loaded.notes.map((note) => [note.id, { note, rev: revs.get(note.id) }]));
    savedLibrary = loaded.library;
    return loaded;
  }

  // Bring over notes kept by older versions of the app. Their localStorage data is left as it
  // is, and looked at again if an older version changes it later. → { data, unreadable }
  async function migrate(db) {
    const raw = local.get(NOTES_KEY);
    const rawLibrary = local.get(LIBRARY_KEY);
    const legacySig = signature(raw, rawLibrary);
    let data = await db.read(null);
    if (data.meta.legacySig === legacySig) return { data };

    const entries = legacyEntries(raw);
    let library = null;
    try { library = JSON.parse(rawLibrary); } catch (e) { /* start with none */ }
    library = loadLibrary([], library).library;
    let puts;
    await db.transact(null, (records, meta) => {
      puts = importNotes(records, entries || []);
      const stored = loadLibrary([], meta.library).library;
      return { puts, meta: { library: mergeLibrary(NO_LIBRARY, library, stored), legacySig } };
    });
    data = await db.read(null);
    if (!puts.every((p) => isIntact(p, data.records.get(p.id)))) {
      await db.transact([], () => ({ deletes: puts.filter((p) => p.rev === LEGACY_REV).map((p) => p.id), meta: { legacySig: null } }));
      throw new Error("The migrated notes don't match the originals");
    }
    return { data, unreadable: !entries };
  }

  async function open() {
    const moved = local.get(BACKEND_KEY) === "indexeddb";
    let db = null;
    try {
      db = await openDb();
      const { data, unreadable } = await migrate(db);
      if (!moved) try { local.set(BACKEND_KEY, "indexeddb"); } catch (e) { /* only a hint */ }
      backend = db;
      return { data, notice: unreadable ? "Some notes from an older version could not be read. Their data was left in place." : null };
    } catch (e) {
      // The old data is out of date once the notes have moved, so never fall back to it then.
      if (moved) {
        if (!db) throw e;
        backend = db;
        return { data: await db.read(null) };
      }
      backend = openLocalStorage(local);
      return { data: await backend.read(null) };
    }
  }

  // Edits left behind by a page that closed or crashed before they were saved.
  function recover({ notes, library }) {
    const byId = new Map(notes.map((n) => [n.id, n]));
    let found = 0;
    for (const key of local.keys(PENDING_PREFIX)) {
      if (key === pendingKey) continue;
      let journal = null;
      try { journal = JSON.parse(local.get(key)); } catch (e) { /* unreadable */ }
      if (!journal || !Array.isArray(journal.notes)) continue;
      journals.push(key);
      if (journal.library) {
        const { ours, base } = journal.library;
        library = mergeLibrary(loadLibrary([], base).library, loadLibrary([], ours).library, library);
      }
      for (const entry of journal.notes) {
        if (!entry?.note || typeof entry.note.id !== "string") continue;
        let note = normalizeNote(entry.note);
        const current = byId.get(note.id);
        if (current && sameNote(current, note)) continue;
        if (current && !entry.bases?.includes(saved.get(note.id)?.rev ?? null)) {
          // The stored note has moved on since. Keep both.
          if (sameText(current, note)) continue;
          note = copyOf(note, "recovered");
          if (byId.has(note.id)) continue;
        }
        byId.set(note.id, note);
        found++;
      }
    }
    return { ...consistent([...byId.values()], library), found };
  }

  // After merging: every folder a note is in, and every tag it has, must exist.
  function consistent(notes, library) {
    const folders = new Set(library.folders.map((f) => f.id));
    for (const n of notes) for (const t of n.tags || []) library = addTag(library, t);
    return { notes: notes.map((n) => (n.folderId && !folders.has(n.folderId) ? moveNote(n, null) : n)), library };
  }

  function start() {
    if (state.phase === "ready") return refresh(null);
    loading ||= (async () => {
      set({ phase: "loading" });
      try {
        const { data, notice } = await open();
        const { notes, library, found } = recover(openData(data));
        set({
          phase: "ready", notes, library,
          notice: found ? `Recovered unsaved changes to ${count(found)}.` : notice || null,
        });
        if (allSaved()) settle();
        else flush();
      } catch (e) {
        console.error("[Pocket] notes could not be opened:", e);
        set({ phase: "error" });
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  // ---- Saving ----

  function schedule() {
    const t = now();
    pendingSince ||= t;
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(0, Math.min(SAVE_DELAY, pendingSince + SAVE_MAX_WAIT - t)));
  }
  function cancelTimer() { clearTimeout(timer); timer = null; pendingSince = 0; }

  /** Change the notes and the library. `change` gets { notes, library } and returns either or
      both, without mutating them. Leaving a note out doesn't delete it; that is purge(). */
  function update(change) {
    if (state.phase !== "ready") return;
    const next = change({ notes: state.notes, library: state.library });
    set(next);
    if (!allSaved()) {
      if (state.status !== "saving") set({ status: "saving" });
      schedule();
    } else if (!running) settle(); // undone before it was saved
  }

  function settle() {
    if (!allSaved()) {
      if (!timer) schedule();
      if (state.status !== "saving") set({ status: "saving" });
      return;
    }
    cancelTimer();
    journals.forEach((key) => local.remove(key));
    journals = [];
    if (state.status !== "saved" || state.failure) set({ status: "saved", failure: null });
  }

  function fail(e) {
    console.error("[Pocket] notes could not be saved:", e);
    writeJournal();
    cancelTimer();
    timer = setTimeout(flush, RETRY_DELAY);
    set({ status: "failed", failure: isQuotaError(e) ? "quota" : "other" });
  }

  async function save() {
    cancelTimer();
    const batch = dirtyNotes().map((note) => ({ note, base: saved.get(note.id), rev: uniqueId() }));
    const lib = libraryDirty() ? { ours: state.library, base: savedLibrary } : null;
    if (!batch.length && !lib) { settle(); return true; }

    writing = batch;
    let written, copies, gone, library;
    try {
      await backend.transact(batch.map((b) => b.note.id), (records, meta) => {
        written = []; copies = []; gone = []; library = null;
        for (const { note: ours, base, rev } of batch) {
          const theirs = records.get(ours.id);
          let note = ours;
          if (theirs && (theirs.rev || null) !== (base ? base.rev : null)) { // another tab saved it
            const merged = mergeNote(base ? base.note : {}, ours, normalizeNote(withoutRev(theirs)));
            note = merged.note;
            if (merged.conflict) copies.push({ note: copyOf(normalizeNote(withoutRev(theirs)), "other tab"), rev: uniqueId() });
          } else if (!theirs && base && sameText(base.note, ours)) { // deleted for good in another tab
            gone.push(ours);
            continue;
          } else if (base && sameText(base.note, ours) && base.note.updatedAt !== ours.updatedAt) {
            note = { ...ours, updatedAt: base.note.updatedAt }; // edits that were undone
          }
          written.push({ ours, note, rev });
        }
        if (lib) library = meta.library ? mergeLibrary(lib.base, lib.ours, loadLibrary([], meta.library).library) : lib.ours;
        return {
          puts: [...written, ...copies].map(({ note, rev }) => ({ ...note, rev })),
          meta: library ? { library } : null,
        };
      });
    } catch (e) {
      writing = [];
      fail(e);
      return false;
    }
    writing = [];

    // The user may have kept typing meanwhile: only touch what is still the version we wrote.
    const byId = new Map(state.notes.map((n) => [n.id, n]));
    const versions = { ...state.versions };
    for (const { ours, note, rev } of written) {
      const current = byId.get(ours.id);
      if (current === ours) {
        byId.set(ours.id, note);
        if (!sameText(ours, note)) versions[ours.id] = (versions[ours.id] || 0) + 1;
      } else if (!sameNote(ours, note)) continue; // merged again, from the old base, on the next save
      saved.set(ours.id, { note, rev });
    }
    for (const { note, rev } of copies) { byId.set(note.id, note); saved.set(note.id, { note, rev }); }
    for (const ours of gone) {
      saved.delete(ours.id);
      if (byId.get(ours.id) === ours) byId.delete(ours.id);
    }
    const next = { notes: [...byId.values()], library: state.library, versions };
    if (library) {
      next.library = state.library === lib.ours ? library : mergeLibrary(lib.ours, state.library, library);
      savedLibrary = library;
    }
    if (copies.length) next.notice = `${count(copies.length)} also changed in another tab. That version was kept as a copy.`;
    set({ ...next, ...consistent(next.notes, next.library), failure: null });
    post({ ids: [...written.map((w) => w.note.id), ...copies.map((c) => c.note.id)] });
    settle();
    return true;
  }

  /** Save now. Resolves to false if that failed. */
  function flush() {
    if (state.phase !== "ready") return Promise.resolve(false);
    return enqueue(save);
  }

  // Synchronous. Returns false if unsaved edits could not be kept.
  function writeJournal() {
    if (state.phase !== "ready") return true;
    const notes = dirtyNotes().map((note) => ({
      note,
      // The write in progress may or may not get through.
      bases: [saved.get(note.id)?.rev ?? null, ...writing.filter((w) => w.note.id === note.id).map((w) => w.rev)],
    }));
    const library = libraryDirty() ? { ours: state.library, base: savedLibrary } : null;
    if (!notes.length && !library) return true;
    try {
      local.set(pendingKey, JSON.stringify({ notes, library }));
    } catch (e) {
      return false;
    }
    if (!journals.includes(pendingKey)) journals.push(pendingKey);
    return true;
  }

  // ---- Permanent deletion ----

  // The data left by older versions must not keep a note that the user deleted for good.
  function forget(gone) {
    const raw = local.get(NOTES_KEY);
    const entries = legacyEntries(raw);
    if (!raw || !entries || !entries.some((e) => gone.has(e.id))) return null;
    const before = signature(raw, local.get(LIBRARY_KEY));
    const next = JSON.stringify(entries.filter((e) => !gone.has(e.id)).map(({ id, entry }) => ({ ...entry, id })));
    try { local.set(NOTES_KEY, next); } catch (e) { return null; }
    return { before, after: signature(next, local.get(LIBRARY_KEY)) };
  }

  /** Delete notes in the Trash for good. Resolves to false if that failed. */
  function purge(noteIds) {
    return enqueue(async () => {
      const ids = state.notes.filter((n) => n.deletedAt && noteIds.includes(n.id)).map((n) => n.id);
      let deletes;
      try {
        await backend.transact(ids, (records) => {
          // Not if another tab has restored or edited it since.
          deletes = ids.filter((id) => {
            const r = records.get(id);
            return r && (r.deletedAt || (r.rev || null) === saved.get(id)?.rev);
          });
          return { deletes };
        });
      } catch (e) {
        console.error("[Pocket] notes could not be deleted:", e);
        set({ notice: "The notes could not be deleted. Please try again." });
        return false;
      }
      const kept = new Set((await backend.read(ids).catch(() => ({ records: new Map() }))).records.keys());
      const gone = new Set(ids.filter((id) => !kept.has(id)));
      if (backend.kind === "indexeddb") {
        const sig = forget(gone);
        // If this doesn't get through, the old data is only looked at again.
        if (sig) await backend.transact([], (_, meta) => (meta.legacySig === sig.before ? { meta: { legacySig: sig.after } } : {})).catch(() => {});
      }
      gone.forEach((id) => saved.delete(id));
      set({ notes: state.notes.filter((n) => !gone.has(n.id)) });
      post({ ids });
      if (kept.size) await refresh([...kept]);
      if (state.status === "failed") { cancelTimer(); timer = setTimeout(flush, 0); } // there may be room now
      else settle();
      return true;
    });
  }

  // ---- Other tabs ----

  /** Take in what other tabs stored. Notes with unsaved edits here are merged when they are saved. */
  async function refresh(noteIds) {
    let data;
    try { data = await backend.read(noteIds); } catch (e) { return; }
    const byId = new Map(state.notes.map((n) => [n.id, n]));
    const versions = { ...state.versions };
    let changed = false;
    const stored = loadLibrary([], data.meta.library).library;
    let library = state.library;
    if (!equal(stored, savedLibrary)) {
      library = mergeLibrary(savedLibrary, state.library, stored);
      savedLibrary = stored;
      changed = true;
    }
    for (const [id, record] of data.records) {
      const known = saved.get(id);
      const current = byId.get(id);
      if (known ? known.rev === (record.rev || null) || (current && isDirty(current)) : current) continue;
      const [note] = loadLibrary([normalizeNote(withoutRev(record))], library).notes;
      if (current && !sameText(current, note)) versions[id] = (versions[id] || 0) + 1;
      byId.set(id, note);
      saved.set(id, { note, rev: record.rev || null });
      changed = true;
    }
    for (const id of noteIds || [...saved.keys()]) {
      if (data.records.has(id) || !saved.has(id) || (byId.has(id) && isDirty(byId.get(id)))) continue;
      byId.delete(id);
      saved.delete(id);
      changed = true;
    }
    if (!changed) return;
    set({ versions, ...consistent([...byId.values()], library) });
    if (!running && state.status !== "failed") settle();
  }
  if (channel) {
    channel.onmessage = (e) => {
      if (e.data?.from !== self && Array.isArray(e.data?.ids) && state.phase === "ready") refresh(e.data.ids);
    };
  }

  return {
    getState: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    start,
    update,
    flush,
    purge,
    retry() { set({ status: "saving" }); return flush(); },
    notify: (notice) => set({ notice }),
    /** The page is being hidden or closed. */
    hide() { if (!allSaved()) { writeJournal(); flush(); } },
    /** False if leaving the page now would lose edits. */
    canLeave: () => allSaved() || writeJournal(),
  };
}
