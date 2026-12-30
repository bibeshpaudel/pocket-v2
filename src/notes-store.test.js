import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKEND_KEY, PENDING_PREFIX, RETRY_DELAY, SAVE_DELAY, SAVE_MAX_WAIT, createNotesStore } from "./notes-store.js";
import { LIBRARY_KEY, NOTES_KEY, safeStorage } from "./notes-backend.js";
import { addFolder, addTag, deleteFolder, moveNote, restoreNote, tagNote, trashNote } from "./notes-library.js";
import { normalizeNote, setContent, setTitle } from "./notes-title.js";
import { setDoc } from "./notes-doc.js";
import { backlinks, createLinkIndexer, noteHref, targetStatus } from "./notes-links.js";

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const quotaError = () => Object.assign(new Error("full"), { name: "QuotaExceededError" });

function fakeLocal(data = {}) {
  const map = new Map(Object.entries(data));
  const storage = {
    full: false,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) { if (storage.full) throw quotaError(); map.set(k, String(v)); },
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
  return { storage, local: safeStorage(() => storage), map };
}

// Behaves like the IndexedDB backend: asynchronous, atomic, and it stores copies.
function fakeDb() {
  const db = {
    notes: new Map(), meta: {}, writes: [], error: null, corrupt: null, gate: null,
    view(ids) {
      const records = new Map();
      for (const id of ids || db.notes.keys()) if (db.notes.has(id)) records.set(id, clone(db.notes.get(id)));
      return { records, meta: clone(db.meta) };
    },
    kind: "indexeddb",
    async read(ids) { return db.view(ids); },
    async transact(ids, fn) {
      if (db.gate) await db.gate;
      if (db.error) throw db.error;
      const view = db.view(ids);
      const { puts = [], deletes = [], meta } = fn(view.records, view.meta);
      for (const r of puts) db.notes.set(r.id, db.corrupt ? db.corrupt(clone(r)) : clone(r));
      for (const id of deletes) db.notes.delete(id);
      if (meta) db.meta = { ...db.meta, ...clone(meta) };
      db.writes.push({ puts: puts.map((r) => r.id), deletes });
      return view;
    },
    hold() { let release; db.gate = new Promise((r) => { release = () => { db.gate = null; r(); }; }); return release; },
  };
  return db;
}

function channels() {
  const all = [];
  return () => {
    const c = { postMessage: (data) => all.forEach((o) => o !== c && o.onmessage?.({ data })) };
    all.push(c);
    return c;
  };
}

const edit = (id, content) => ({ notes }) => ({ notes: notes.map((n) => (n.id === id ? { ...setContent(n, content), updatedAt: Date.now() } : n)) });
const change = (id, fn) => ({ notes, library }) => ({ notes: notes.map((n) => (n.id === id ? fn(n, library) : n)) });
const create = (id, content = "") => ({ notes }) => ({ notes: [normalizeNote({ id, content, updatedAt: Date.now() }), ...notes] });
const find = (store, id) => store.getState().notes.find((n) => n.id === id);
const settled = () => vi.advanceTimersByTimeAsync(SAVE_MAX_WAIT + SAVE_DELAY);

async function setup({ db = fakeDb(), fake = fakeLocal(), channel = null, openDb = async () => db } = {}) {
  const store = createNotesStore({ openDb, local: fake.local, channel });
  await store.start();
  await vi.advanceTimersByTimeAsync(0);
  return { store, db, fake };
}
async function withNotes(...ids) {
  const env = await setup();
  ids.forEach((id) => env.store.update(create(id, "note " + id)));
  await settled();
  env.db.writes.length = 0;
  return env;
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("autosave", () => {
  it("saves once, after a pause in typing", async () => {
    const { store, db } = await withNotes("a", "b");
    for (const text of ["h", "he", "hel"]) { store.update(edit("a", text)); await vi.advanceTimersByTimeAsync(200); }
    expect(store.getState().status).toBe("saving");
    expect(db.writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(db.writes).toEqual([{ puts: ["a"], deletes: [] }]);
    expect(db.notes.get("a").content).toBe("hel");
    expect(store.getState().status).toBe("saved");
  });

  it("keeps saving during continuous typing", async () => {
    const { store, db } = await withNotes("a");
    for (let i = 0; i < 30; i++) { store.update(edit("a", "x".repeat(i + 1))); await vi.advanceTimersByTimeAsync(100); }
    expect(db.writes.length).toBeGreaterThanOrEqual(1);
  });

  it("writes nothing when nothing changed", async () => {
    const { store, db } = await withNotes("a");
    store.update(edit("a", "note a!"));
    store.update(edit("a", "note a"));
    expect(store.getState().status).toBe("saved");
    store.update(change("a", (n) => normalizeNote(n)));
    // Opening an old plain-text note in the editor gives it an equivalent document.
    store.update(change("a", (n) => setDoc(n, { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "note a" }] }] })));
    await settled();
    await store.flush();
    expect(db.writes).toEqual([]);
  });

  it("saves title, formatting, folder, tags and flags", async () => {
    const { store, db, fake } = await withNotes("a");
    const doc = { type: "doc", content: [{ type: "codeBlock", content: [{ type: "text", text: "const a = 1;", marks: [{ type: "bold" }] }] }] };
    store.update(({ library }) => ({ library: addTag(addFolder(library, "f1", "Work"), "js") }));
    store.update(change("a", (n) => ({ ...tagNote(moveNote(setTitle(setDoc(n, doc), "Mine"), "f1"), "js"), pinned: true, favorite: true })));
    await settled();
    const { store: again } = await setup({ db, fake });
    expect(find(again, "a")).toMatchObject({ title: "Mine", titleManuallyEdited: true, doc, folderId: "f1", tags: ["js"], pinned: true, favorite: true });
    expect(again.getState().library).toEqual({ folders: [{ id: "f1", name: "Work" }], tags: ["js"] });
  });

  it("saves a change to the formatting alone", async () => {
    const { store, db } = await withNotes("a");
    const bold = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "note a", marks: [{ type: "bold" }] }] }] };
    store.update(change("a", (n) => setDoc(n, bold)));
    await settled();
    expect(db.notes.get("a").doc).toEqual(bold);
  });
});

describe("races", () => {
  it("saves every note edited before the pause, each with its own text", async () => {
    const { store, db } = await withNotes("a", "b", "c");
    store.update(edit("a", "A1")); store.update(edit("b", "B1")); store.update(edit("c", "C1")); store.update(edit("a", "A2"));
    await settled();
    expect(["a", "b", "c"].map((id) => db.notes.get(id).content)).toEqual(["A2", "B1", "C1"]);
  });

  it("doesn't lose or roll back edits made during a slow write", async () => {
    const { store, db } = await withNotes("a", "b");
    store.update(edit("a", "first"));
    const release = db.hold();
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    store.update(edit("a", "second"));
    store.update(edit("b", "other"));
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(find(store, "a").content).toBe("second");
    expect(store.getState().status).toBe("saving");
    await settled();
    expect(db.notes.get("a").content).toBe("second");
    expect(db.notes.get("b").content).toBe("other");
    expect(store.getState().status).toBe("saved");
  });
});

describe("failures", () => {
  it("reports a full disk, keeps the edits, and saves them when there is room", async () => {
    const { store, db, fake } = await withNotes("a");
    db.error = quotaError();
    store.update(edit("a", "precious"));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(store.getState()).toMatchObject({ status: "failed", failure: "quota" });
    expect(find(store, "a").content).toBe("precious");
    expect(fake.local.keys(PENDING_PREFIX)).toHaveLength(1);
    db.error = null;
    await vi.advanceTimersByTimeAsync(RETRY_DELAY);
    expect(store.getState()).toMatchObject({ status: "saved", failure: null });
    expect(db.notes.get("a").content).toBe("precious");
    expect(fake.local.keys(PENDING_PREFIX)).toHaveLength(0);
  });

  it("says so when leaving would lose edits", async () => {
    const { store, db, fake } = await withNotes("a");
    expect(store.canLeave()).toBe(true);
    db.error = new Error("broken");
    fake.storage.full = true;
    store.update(edit("a", "x"));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(store.getState()).toMatchObject({ status: "failed", failure: "other" });
    expect(store.canLeave()).toBe(false);
    fake.storage.full = false;
    expect(store.canLeave()).toBe(true);
  });
});

describe("recovery", () => {
  it("picks up edits from a page that closed before saving", async () => {
    const { store, db, fake } = await withNotes("a");
    db.hold(); // this page never finishes a write again
    store.update(edit("a", "typed just before closing"));
    store.update(create("new", "brand new"));
    store.hide();
    db.gate = null;
    const { store: next } = await setup({ db, fake });
    expect(find(next, "a").content).toBe("typed just before closing");
    expect(next.getState().notice).toBe("Recovered unsaved changes to 2 notes.");
    await settled();
    expect(db.notes.get("a").content).toBe("typed just before closing");
    expect(db.notes.get("new").content).toBe("brand new");
    expect(fake.local.keys(PENDING_PREFIX)).toHaveLength(0);
  });

  it("is silent when the last write got through after all", async () => {
    const { store, db, fake } = await withNotes("a");
    store.update(edit("a", "done"));
    store.hide();
    const kept = new Map(fake.map);
    await settled();
    const { store: next } = await setup({ db, fake: fakeLocal(Object.fromEntries(kept)) });
    expect(next.getState()).toMatchObject({ notice: null, status: "saved" });
    expect(next.getState().notes).toHaveLength(1);
  });

  it("keeps both versions if the note was changed since", async () => {
    const { store, db, fake } = await withNotes("a");
    db.hold();
    store.update(edit("a", "left behind"));
    store.hide();
    db.gate = null;
    db.notes.set("a", { ...db.notes.get("a"), content: "changed since", rev: "other" });
    const { store: next } = await setup({ db, fake });
    expect(next.getState().notes.map((n) => n.content).sort()).toEqual(["changed since", "left behind"]);
  });
});

describe("migration", () => {
  const old = [
    { id: "1", text: "very old shape", updatedAt: 5 },
    { id: "2", title: "Mine", content: "line\r\nline", titleManuallyEdited: true, updatedAt: 9, pinned: true, folderId: "f1", tags: ["js"], future: { kept: 1 } },
    { content: "no id" },
    { id: "2", content: "same id again", updatedAt: 1 },
    null,
  ];
  const legacy = () => fakeLocal({ [NOTES_KEY]: JSON.stringify(old), [LIBRARY_KEY]: JSON.stringify({ folders: [{ id: "f1", name: "Work" }], tags: ["idle"] }) });

  it("moves every note, and leaves the old data as it was", async () => {
    const fake = legacy();
    const { store, db } = await setup({ fake });
    expect(store.getState().notes.map((n) => n.content).sort()).toEqual(["line\r\nline", "no id", "same id again", "very old shape"]);
    expect(find(store, "2")).toMatchObject({ title: "Mine", pinned: true, folderId: "f1", tags: ["js"], updatedAt: 9, future: { kept: 1 } });
    expect(store.getState().library).toEqual({ folders: [{ id: "f1", name: "Work" }], tags: ["idle", "js"] });
    expect(fake.map.get(NOTES_KEY)).toBe(JSON.stringify(old));
    expect(fake.map.get(BACKEND_KEY)).toBe("indexeddb");
    expect(db.notes.size).toBe(4);
  });

  it("happens once, and doesn't bring back what was deleted", async () => {
    const fake = legacy();
    const { store, db } = await setup({ fake });
    store.update(edit("1", "edited"));
    store.update(change("2", (n, lib) => trashNote(n, lib, 77)));
    await settled();
    expect(await store.purge(["2"])).toBe(true);
    expect(fake.map.get(NOTES_KEY)).not.toContain("Mine");
    expect(fake.map.get(NOTES_KEY)).toContain("very old shape");
    const { store: next } = await setup({ db, fake });
    expect(next.getState().notes.map((n) => n.content).sort()).toEqual(["edited", "no id", "same id again"]);
  });

  it("takes in what an older version of the app writes later", async () => {
    const fake = legacy();
    const { store, db } = await setup({ fake });
    store.update(edit("1", "edited here"));
    await settled();
    const later = Date.now() + 1000;
    fake.map.set(NOTES_KEY, JSON.stringify([{ id: "1", content: "edited there", updatedAt: later }, { id: "9", content: "added there", updatedAt: later }]));
    const { store: next } = await setup({ db, fake });
    expect(next.getState().notes.map((n) => n.content).sort())
      .toEqual(["added there", "edited here", "edited there", "line\r\nline", "no id", "same id again"]);
    const { store: third } = await setup({ db, fake });
    expect(third.getState().notes).toHaveLength(6);
  });

  it("stays on the old storage if the copy doesn't verify", async () => {
    const fake = legacy();
    const db = fakeDb();
    db.corrupt = (r) => ({ ...r, content: r.content.slice(0, 3) });
    const { store } = await setup({ db, fake });
    expect(store.getState().notes).toHaveLength(4);
    expect(find(store, "1").content).toBe("very old shape");
    expect(db.notes.size).toBe(0);
    expect(fake.map.has(BACKEND_KEY)).toBe(false);
    store.update(edit("1", "still saved"));
    await settled();
    expect(JSON.parse(fake.map.get(NOTES_KEY)).map((n) => n.content)).toContain("still saved");
    expect(JSON.parse(fake.map.get(NOTES_KEY))).toHaveLength(4);
  });

  it("leaves unreadable data in place and says so", async () => {
    const fake = fakeLocal({ [NOTES_KEY]: "[{broken" });
    const { store } = await setup({ fake });
    expect(store.getState()).toMatchObject({ phase: "ready", notes: [] });
    expect(store.getState().notice).toMatch(/could not be read/);
    expect(fake.map.get(NOTES_KEY)).toBe("[{broken");
  });

  it("never falls back to the outdated copy once the notes have moved", async () => {
    const fake = legacy();
    const { db } = await setup({ fake });
    let works = false;
    const { store } = await setup({ fake, openDb: async () => { if (!works) throw new Error("blocked"); return db; } });
    expect(store.getState().phase).toBe("error");
    works = true;
    await store.start();
    expect(store.getState().phase).toBe("ready");
    expect(store.getState().notes).toHaveLength(4);
  });

  it("works on localStorage alone, damaged data included", async () => {
    const fake = fakeLocal({ [NOTES_KEY]: "[{broken" });
    const { store } = await setup({ fake, openDb: async () => { throw new Error("no IndexedDB"); } });
    store.update(create("n", "hello"));
    await settled();
    expect(JSON.parse(fake.map.get(NOTES_KEY))[0].content).toBe("hello");
    expect(fake.map.get(NOTES_KEY + "-damaged")).toBe("[{broken");
  });
});

describe("other tabs", () => {
  async function twoTabs() {
    const db = fakeDb();
    const fake = fakeLocal();
    const open = channels();
    const { store: one } = await setup({ db, fake, channel: open() });
    const { store: two } = await setup({ db, fake, channel: open() });
    one.update(create("a", "start"));
    one.update(({ library }) => ({ library: addFolder(library, "f1", "Work") }));
    await settled();
    return { db, one, two };
  }

  it("shows what another tab saved", async () => {
    const { one, two } = await twoTabs();
    expect(find(two, "a").content).toBe("start");
    expect(two.getState().library.folders).toHaveLength(1);
    one.update(edit("a", "more"));
    await settled();
    expect(find(two, "a").content).toBe("more");
    expect(two.getState().versions.a).toBe(1);
  });

  it("keeps both texts when the same note is edited in two tabs", async () => {
    const { db, one, two } = await twoTabs();
    one.update(edit("a", "from one"));
    two.update(edit("a", "from two"));
    await settled();
    expect([...db.notes.values()].map((n) => n.content).sort()).toEqual(["from one", "from two"]);
    expect(one.getState().notes).toHaveLength(2);
    expect(two.getState().notes).toHaveLength(2);
  });

  it("merges changes to different things", async () => {
    const { db, one, two } = await twoTabs();
    one.update(edit("a", "new text"));
    two.update(change("a", (n) => moveNote({ ...n, pinned: true }, "f1")));
    one.update(({ library }) => ({ library: addFolder(library, "f2", "Home") }));
    two.update(({ library }) => ({ library: addTag(library, "x") }));
    await settled();
    expect(db.notes.size).toBe(1);
    expect(db.notes.get("a")).toMatchObject({ content: "new text", pinned: true, folderId: "f1" });
    expect(db.meta.library).toEqual({ folders: [{ id: "f2", name: "Home" }, { id: "f1", name: "Work" }], tags: ["x"] });
    expect(one.getState().notes[0]).toMatchObject({ content: "new text", pinned: true });
  });

  it("doesn't delete for good what another tab restored", async () => {
    const { db, one, two } = await twoTabs();
    one.update(change("a", (n, lib) => trashNote(n, lib, 5)));
    await settled();
    const stale = two.getState();
    expect(stale.notes[0].deletedAt).toBe(5);
    db.notes.set("a", { id: "a", content: "start", title: "start", titleManuallyEdited: false, updatedAt: 1, rev: "restored" });
    await two.purge(["a"]);
    expect(db.notes.has("a")).toBe(true);
    expect(find(two, "a").deletedAt).toBeUndefined();
  });
});

describe("trash", () => {
  it("survives a reload, and only goes when purged", async () => {
    const { store, db, fake } = await withNotes("a", "b");
    store.update(change("a", (n, lib) => trashNote(n, lib, 123)));
    await settled();
    await vi.advanceTimersByTimeAsync(400 * 24 * 3600 * 1000);
    const { store: next } = await setup({ db, fake });
    expect(find(next, "a").deletedAt).toBe(123);
    expect(await next.purge(["a", "b"])).toBe(true); // b isn't in the Trash
    expect(db.notes.has("a")).toBe(false);
    expect(db.notes.has("b")).toBe(true);
    expect(next.getState().notes.map((n) => n.id)).toEqual(["b"]);
  });

  it("can purge a note before its move to the Trash was saved, even with no room to save", async () => {
    const { store, db } = await withNotes("a", "b");
    store.update(change("a", (n, lib) => trashNote(n, lib, 123)));
    await store.purge(["a"]);
    await settled();
    expect([...db.notes.keys()]).toEqual(["b"]);
  });

  it("keeps the notes and says so when deleting fails", async () => {
    const { store, db } = await withNotes("a");
    store.update(change("a", (n, lib) => trashNote(n, lib, 123)));
    await settled();
    db.error = new Error("broken");
    expect(await store.purge(["a"])).toBe(false);
    expect(find(store, "a")).toBeTruthy();
    expect(store.getState().notice).toMatch(/could not be deleted/);
  });

  it("restores after the folder was deleted and the page reloaded", async () => {
    const { store, db, fake } = await withNotes("a");
    store.update(({ library }) => ({ library: addFolder(library, "f1", "Work") }));
    store.update(change("a", (n) => moveNote(n, "f1")));
    store.update(change("a", (n, lib) => trashNote(n, lib, 1)));
    store.update((s) => deleteFolder(s, "f1"));
    await settled();
    const { store: next } = await setup({ db, fake });
    const result = restoreNote(find(next, "a"), next.getState().library);
    expect(result).toMatchObject({ folder: null, missing: "Work" });
    expect(result.note.folderId).toBeUndefined();
  });
});

describe("links between notes", () => {
  const link = (id, target, text = "see it") => ({ notes }) => ({ notes: notes.map((n) => (n.id !== id ? n : {
    ...setDoc(n, { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text, marks: [{ type: "link", attrs: { href: noteHref(target) } }] }] }] }),
    updatedAt: Date.now(),
  })) });
  const linksTo = (store, id) => [...backlinks(createLinkIndexer()(store.getState().notes), id)];

  it("are available before they are saved, saved with the note only, and there after reopening", async () => {
    const { store, db, fake } = await withNotes("a", "b");
    store.update(link("a", "b"));
    expect(linksTo(store, "b")).toEqual(["a"]);
    await settled();
    expect(db.writes).toEqual([{ puts: ["a"], deletes: [] }]);
    expect(Object.keys(db.notes.get("b")).sort()).toEqual(["content", "id", "rev", "title", "titleManuallyEdited", "updatedAt"]);
    const again = await setup({ db, fake });
    expect(linksTo(again.store, "b")).toEqual(["a"]);
  });

  it("keep working when the target is renamed", async () => {
    const { store } = await withNotes("a", "b");
    store.update(link("a", "b"));
    store.update(change("b", (n) => setTitle(n, "Renamed")));
    await settled();
    expect(linksTo(store, "b")).toEqual(["a"]);
  });

  it("are recovered if the page closed before saving", async () => {
    const { store, db, fake } = await withNotes("a", "b");
    db.error = new Error("closing");
    store.update(link("a", "b"));
    store.hide();
    await vi.advanceTimersByTimeAsync(0);
    db.error = null;
    const again = await setup({ db, fake });
    expect(linksTo(again.store, "b")).toEqual(["a"]);
  });

  it("disappear with a note that is deleted for good, and leave the other note untouched", async () => {
    const { store, db } = await withNotes("a", "b", "c");
    store.update(link("a", "b"));
    store.update(link("b", "c"));
    await settled();
    const before = clone(db.notes.get("a"));
    store.update(change("b", (n, library) => trashNote(n, library, Date.now())));
    expect(linksTo(store, "c")).toEqual([]);
    expect(await store.purge(["b"])).toBe(true);
    const index = createLinkIndexer()(store.getState().notes);
    expect(targetStatus(index, "b")).toBe("missing");
    expect(db.notes.get("a")).toEqual(before);
  });

  it("follow a link made in another tab", async () => {
    const channel = channels();
    const { db, fake } = await withNotes("a", "b");
    const one = await setup({ db, fake, channel: channel() });
    const two = await setup({ db, fake, channel: channel() });
    one.store.update(link("a", "b"));
    await settled();
    expect(linksTo(two.store, "b")).toEqual(["a"]);
  });
});
