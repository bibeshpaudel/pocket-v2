// Pocket — Markdown document store: per-document autosave with multi-tab conflict handling.
// Framework-free; storages/channel are injected so it can be unit-tested without a DOM.
//
//   localStorage    pocket-md-doc:<docId>  → { v, id, rev, prev, content, updatedAt, forkOf? }
//   sessionStorage  pocket-md-session      → { tabId, docId }   (per tab, survives refresh)
//
// Every save writes a fresh `rev` and records the `prev` revision it was built on. A tab only
// overwrites a document whose stored rev is the one it last loaded or saved; otherwise its
// version is written to a NEW document ("conflict copy"), so neither side is ever lost.

export const DOC_PREFIX = "pocket-md-doc:";
export const SESSION_KEY = "pocket-md-session";
export const SAVE_DELAY = 500;
export const SAVE_MAX_WAIT = 2000; // continuous typing still saves at least this often

export function newId() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  // randomUUID needs a secure context; plain-http LAN hosts land here.
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

export function parseDoc(raw, id) {
  try {
    const d = JSON.parse(raw);
    return d && d.id === id && typeof d.content === "string" && typeof d.rev === "string" ? d : null;
  } catch (e) {
    return null;
  }
}

// → { doc } | { missing } | { corrupt } | { error }
export function readDoc(storage, id) {
  let raw;
  try { raw = storage.getItem(DOC_PREFIX + id); } catch (e) { return { error: true }; }
  if (raw == null) return { missing: true };
  const doc = parseDoc(raw, id);
  return doc ? { doc } : { corrupt: true };
}

export function docTitle(content) {
  const line = content.split("\n", 200).find((l) => l.trim());
  const text = (line || "").replace(/^\s*#+\s*/, "").trim();
  if (!text) return "Untitled";
  return text.length > 40 ? text.slice(0, 40) + "…" : text;
}

// Non-blank, readable documents, newest first.
export function listDocs(storage) {
  const docs = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !key.startsWith(DOC_PREFIX)) continue;
      const id = key.slice(DOC_PREFIX.length);
      const doc = parseDoc(storage.getItem(key), id);
      if (doc && doc.content.trim()) {
        docs.push({ id, title: docTitle(doc.content), updatedAt: Number(doc.updatedAt) || 0, isCopy: !!doc.forkOf });
      }
    }
  } catch (e) { /* storage blocked — nothing to list */ }
  return docs.sort((a, b) => b.updatedAt - a.updatedAt);
}

// Every stored document key, including blank and unreadable ones that listDocs() hides.
export function storedIds(storage) {
  const ids = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(DOC_PREFIX)) ids.push(key.slice(DOC_PREFIX.length));
    }
  } catch (e) { /* storage blocked */ }
  return ids;
}

// Edits that could not be saved when the tool was closed; kept until this page unloads.
const unsaved = new Map();
// Session fallback for when sessionStorage is blocked.
let memorySession = null;

/**
 * One tab's editing session. State:
 *   status   "idle" (untouched sample) | "saving" | "saved" | "failed"
 *   notice   null | "stale" (same doc changed elsewhere) | "forked" (our edits moved to a
 *            copy) | "corrupt" (saved data unreadable; left in place) | "deleted" (removed
 *            in another tab; editing saves it again)
 *   shared   the same document is open in another tab right now
 */
export function createDocSession({ local, session, channel = null, sample = "" }) {
  const instance = newId(); // this page instance, unlike tabId, which a duplicated tab inherits
  const listeners = new Set();
  const peers = new Set();
  let tabId;
  let state;
  let baseRev = null;       // revision the editor content is based on
  let ownsBase = false;     // did this instance write baseRev?
  let savedContent = "";
  let otherId = null;       // the original document after a fork
  let timer = null;
  let pendingSince = 0;
  let loads = 0;

  const set = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn());
  };
  const dirty = () => state.content !== savedContent;
  const cancelTimer = () => { clearTimeout(timer); timer = null; pendingSince = 0; };
  const post = (type) => {
    try { if (channel) channel.postMessage({ type, docId: state.docId, tabId, from: instance }); } catch (e) { /* closed */ }
  };

  function writeSession(docId) {
    memorySession = { tabId, docId };
    try { session.setItem(SESSION_KEY, JSON.stringify(memorySession)); } catch (e) { /* memory only */ }
  }
  function readSession() {
    try {
      const s = JSON.parse(session.getItem(SESSION_KEY));
      return s && s.tabId && s.docId && typeof s.tabId === "string" && typeof s.docId === "string" ? s : null;
    } catch (e) {
      return memorySession;
    }
  }

  // Point this tab at a document and load it. Never writes document data.
  function load(docId) {
    cancelTimer();
    loads++;
    let notice = null;
    let found = readDoc(local, docId);
    if (found.corrupt) {
      // Leave the damaged data where it is and carry on in a new document.
      docId = newId();
      found = { missing: true };
      notice = "corrupt";
    }
    const doc = found.doc;
    baseRev = doc ? doc.rev : null;
    ownsBase = false;
    otherId = null;
    savedContent = doc ? doc.content : sample;
    peers.clear();
    writeSession(docId);
    const stash = unsaved.get(docId);
    unsaved.delete(docId);
    if (stash) baseRev = stash.baseRev;
    set({
      docId, notice, shared: false,
      content: stash ? stash.content : savedContent,
      status: found.error || stash ? "failed" : doc ? "saved" : "idle",
      docs: listDocs(local),
    });
  }

  function write(id, prev, forkOf) {
    const doc = { v: 1, id, rev: newId(), prev, content: state.content, updatedAt: Date.now() };
    if (forkOf) doc.forkOf = forkOf;
    try { local.setItem(DOC_PREFIX + id, JSON.stringify(doc)); } catch (e) { return false; }
    baseRev = doc.rev;
    ownsBase = true;
    savedContent = doc.content;
    if (state.notice === "deleted") set({ notice: null });
    return true;
  }

  // Save the editor content as a separate document and make it this tab's document.
  function fork(notice) {
    cancelTimer();
    const from = state.docId;
    const id = newId();
    if (!write(id, null, from)) { set({ status: "failed", notice }); return false; }
    post("close");
    peers.clear();
    writeSession(id);
    otherId = from;
    set({ docId: id, status: "saved", notice, shared: false, docs: listDocs(local) });
    post("open");
    return true;
  }

  const adopt = (doc) => {
    cancelTimer();
    baseRev = doc.rev;
    ownsBase = false;
    savedContent = doc.content;
    set({ status: "saved", notice: state.notice === "stale" ? null : state.notice });
  };

  // Write pending edits now. Returns false if they could not be stored.
  function flush() {
    cancelTimer();
    if (!dirty()) {
      if (state.status === "saving") set({ status: baseRev ? "saved" : "idle" });
      return true;
    }
    const cur = readDoc(local, state.docId);
    if (cur.error) { set({ status: "failed" }); return false; }
    if (cur.corrupt) return fork("corrupt");
    if (cur.doc && cur.doc.rev !== baseRev) {
      if (cur.doc.content !== state.content) return fork("forked");
      adopt(cur.doc);
      return true;
    }
    const first = !cur.doc;
    if (!write(state.docId, baseRev, cur.doc && cur.doc.forkOf)) { set({ status: "failed" }); return false; }
    set({ status: "saved", ...(first ? { docs: listDocs(local) } : null) });
    return true;
  }

  function setContent(content) {
    if (content === state.content) return;
    set({ content, status: "saving" });
    const now = Date.now();
    if (!pendingSince) pendingSince = now;
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(0, Math.min(SAVE_DELAY, pendingSince + SAVE_MAX_WAIT - now)));
  }

  // Compare against storage. `incoming` is the record from a storage event, if any.
  function check(incoming) {
    const found = readDoc(local, state.docId);
    const cur = found.doc;
    if (found.missing && baseRev) { set({ notice: "deleted" }); return; }
    if (!cur || cur.rev === baseRev) return;
    if (cur.content === state.content) { adopt(cur); return; }
    // Two tabs can write at the same instant without seeing each other. If the other write
    // wasn't built on ours, ours was overwritten: keep our version as a copy.
    const overwroteOurs = incoming && ownsBase && state.notice !== "stale" && incoming.prev !== baseRev;
    if (dirty() || overwroteOurs) fork("forked");
    else set({ notice: "stale" });
  }

  function onStorage(e) {
    if (!e.key || !e.key.startsWith(DOC_PREFIX)) return;
    if (e.newValue == null) {
      set({ docs: listDocs(local) });
      if (e.key === DOC_PREFIX + state.docId) check();
      return;
    }
    if (e.key !== DOC_PREFIX + state.docId) return;
    const incoming = parseDoc(e.newValue, state.docId);
    if (incoming) check(incoming);
  }

  function onMessage(e) {
    const m = e.data;
    if (!m || m.from === instance) return;
    const same = m.type !== "close" && m.docId === state.docId;
    if (same) peers.add(m.from); else peers.delete(m.from);
    if (m.type === "open" && (same || m.tabId === tabId)) post("here");
    if (m.type === "here" && m.tabId === tabId) {
      // This tab is a browser "Duplicate": it inherited the other tab's session.
      tabId = newId();
      if (!baseRev && !dirty()) { load(newId()); post("open"); return; }
      writeSession(state.docId);
    }
    if (state.shared !== peers.size > 0) set({ shared: peers.size > 0 });
  }

  // Switch documents; refuses if the current edits can't be stored first.
  function openDoc(id) {
    if (!flush()) return false;
    post("close");
    load(id);
    post("open");
    return true;
  }

  // Leave the current document for a new one, dropping whatever is in the editor.
  function discard() {
    cancelTimer();
    post("close");
    load(newId());
    post("open");
  }

  // Permanently delete documents. If this tab's document is among them it moves to a new one,
  // without saving first. Returns false if any could not be removed.
  function remove(ids) {
    let ok = true;
    const gone = new Set();
    for (const id of ids) {
      try { local.removeItem(DOC_PREFIX + id); } catch (e) { ok = false; continue; }
      unsaved.delete(id);
      gone.add(id);
    }
    const forkedFromGone = gone.has(otherId);
    if (forkedFromGone) otherId = null;
    if (gone.has(state.docId)) discard();
    else set({ docs: listDocs(local), ...(forkedFromGone && state.notice === "forked" ? { notice: null } : null) });
    return ok;
  }

  const existing = readSession();
  tabId = existing ? existing.tabId : newId();
  load(existing ? existing.docId : newId());

  return {
    getState: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    setContent,
    flush,
    openDoc,
    newDoc: () => openDoc(newId()),
    remove,
    // Includes this tab's document and records the picker doesn't list.
    removeAll: () => remove([...new Set([...storedIds(local), state.docId])]),
    discard,
    // "deleted": store this tab's text again.
    restore() {
      if (write(state.docId, null)) set({ status: "saved", docs: listDocs(local) });
      else set({ status: "failed" });
    },
    // "stale": discard nothing, show the newer version. "forked": go to the original document.
    openOther: () => openDoc(state.notice === "forked" && otherId ? otherId : state.docId),
    keepMine: () => fork("forked"),
    dismiss: () => set({ notice: null }),
    // Token for async work (file import) that must not land in a different document.
    loadToken: () => loads,
    refreshDocs: () => set({ docs: listDocs(local) }),
    check: () => check(),
    onStorage,
    start() {
      if (channel) channel.onmessage = onMessage;
      post("open");
      check();
    },
    pause() { flush(); post("close"); },
    stop() {
      if (!flush()) unsaved.set(state.docId, { content: state.content, baseRev });
      post("close");
      if (channel) channel.onmessage = null;
    },
  };
}
