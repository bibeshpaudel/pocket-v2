// Pocket Notes — where notes are kept. Two backends with the same interface:
//
//   read(ids)          → { records: Map(id → record), meta }       ids null: every note
//   transact(ids, fn)  the same, then writes what fn(records, meta) returns, { puts, deletes, meta },
//                      in one atomic step that no other tab can interleave with
//
// A record is a note plus `rev`, which changes with each write. `meta` is { library, legacySig }.
//
// IndexedDB is the real one: a record per note (an edit rewrites one note, not all of them), off
// the main thread, and with room for far more than localStorage's ~5 MB. The localStorage
// backend uses the app's original format, for browsers where IndexedDB doesn't work.

import { legacyEntries } from "./notes-merge.js";

export const NOTES_KEY = "pocket-notes";
export const LIBRARY_KEY = "pocket-notes-library";
const DB_NAME = "pocket-notes";

export function isQuotaError(e) {
  return !!e && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || e.code === 22);
}

function openDb(factory) {
  return new Promise((resolve, reject) => {
    const req = factory.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("notes", { keyPath: "id" });
      req.result.createObjectStore("meta");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Rejects if IndexedDB is missing or blocked. */
export async function openIndexedDb(factory) {
  if (!factory) throw new Error("IndexedDB is not available");
  let db;
  const connect = async () => {
    db = await openDb(factory);
    db.onversionchange = () => db.close(); // don't block another tab from upgrading or deleting
  };
  await connect();

  const begin = (mode) => db.transaction(["notes", "meta"], mode);
  async function transaction(mode, ids, fn) {
    let tx;
    try {
      tx = begin(mode);
    } catch (e) { // the browser may close a connection at any time
      await connect();
      tx = begin(mode);
    }
    return new Promise((resolve, reject) => {
      const store = tx.objectStore("notes");
      const records = new Map();
      const add = (r) => { if (r) records.set(r.id, r); };
      let result;
      let failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || new Error("The transaction was aborted"));

      if (ids) for (const id of ids) store.get(id).onsuccess = (e) => add(e.target.result);
      else store.getAll().onsuccess = (e) => e.target.result.forEach(add);
      // Requests finish in order, so this one is last.
      tx.objectStore("meta").get("state").onsuccess = (e) => {
        const meta = e.target.result || {};
        result = { records, meta };
        if (!fn) return;
        try {
          const change = fn(records, meta);
          for (const r of change.puts || []) store.put(r);
          for (const id of change.deletes || []) store.delete(id);
          if (change.meta) tx.objectStore("meta").put({ ...meta, ...change.meta }, "state");
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    });
  }
  return {
    kind: "indexeddb",
    read: (ids) => transaction("readonly", ids),
    transact: (ids, fn) => transaction("readwrite", ids, fn),
  };
}

/** `local` is safeStorage(). Everything here runs synchronously inside the call. */
export function openLocalStorage(local) {
  function load() {
    const raw = local.get(NOTES_KEY);
    const entries = legacyEntries(raw);
    let library = null;
    try { library = JSON.parse(local.get(LIBRARY_KEY)); } catch (e) { /* start with none */ }
    const records = new Map((entries || []).map(({ id, entry }) => [id, { ...entry, id }]));
    return { raw, damaged: !entries, records, library };
  }
  return {
    kind: "localstorage",
    async read() {
      const { records, library } = load();
      return { records, meta: { library } };
    },
    async transact(ids, fn) {
      const { raw, damaged, records, library } = load();
      const change = fn(records, { library });
      if (damaged) local.set(NOTES_KEY + "-damaged", raw); // never overwrite what may be recoverable
      const next = new Map(records);
      for (const r of change.puts || []) next.set(r.id, r);
      for (const id of change.deletes || []) next.delete(id);
      local.set(NOTES_KEY, JSON.stringify([...next.values()]));
      try {
        if (change.meta?.library) local.set(LIBRARY_KEY, JSON.stringify(change.meta.library));
      } catch (e) {
        if (raw != null) local.set(NOTES_KEY, raw);
        throw e;
      }
      return { records, meta: { library } };
    },
  };
}

/** localStorage that can be passed around where the browser blocks it: reading gives nothing,
    writing throws. `getStorage` is a function because merely touching localStorage can throw. */
export function safeStorage(getStorage) {
  return {
    get(key) { try { return getStorage().getItem(key); } catch (e) { return null; } },
    set(key, value) { getStorage().setItem(key, value); },
    remove(key) { try { getStorage().removeItem(key); } catch (e) { /* nothing stored */ } },
    keys(prefix) {
      try {
        const storage = getStorage();
        return Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k) => k.startsWith(prefix));
      } catch (e) {
        return [];
      }
    },
  };
}
