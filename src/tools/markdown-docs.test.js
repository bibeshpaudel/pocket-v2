import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createDocSession, listDocs, docTitle, DOC_PREFIX, SESSION_KEY, SAVE_DELAY, SAVE_MAX_WAIT } from "./markdown-docs.js";

const SAMPLE = "# Sample";

function fakeStorage(init = {}) {
  const map = new Map(Object.entries(init));
  return {
    map, full: false, onSet: null,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      if (this.full) throw new Error("QuotaExceededError");
      map.set(k, v);
      if (this.onSet) this.onSet(k, v);
    },
    removeItem: (k) => { map.delete(k); },
  };
}

let local, tabs, channels;

// A "browser": tabs share `local`, receive each other's storage events and channel messages.
function openTab(session = fakeStorage()) {
  const channel = {
    onmessage: null,
    postMessage(data) { channels.forEach((c) => c !== channel && c.onmessage && c.onmessage({ data })); },
  };
  channels.push(channel);
  const api = createDocSession({
    session, channel, sample: SAMPLE,
    local: {
      get length() { return local.length; },
      key: local.key, getItem: local.getItem,
      setItem(k, v) {
        local.setItem(k, v);
        tabs.forEach((t) => t.api !== api && t.live && t.api.onStorage({ key: k, newValue: v }));
      },
      removeItem(k) {
        local.removeItem(k);
        tabs.forEach((t) => t.api !== api && t.live && t.api.onStorage({ key: k, newValue: null }));
      },
    },
  });
  const tab = { api, session, live: true, get s() { return api.getState(); }, close() { tab.live = false; api.stop(); } };
  tabs.push(tab);
  api.start();
  return tab;
}
const duplicate = (tab) => openTab(fakeStorage(Object.fromEntries(tab.session.map)));
const stored = (id) => JSON.parse(local.map.get(DOC_PREFIX + id)).content;
const docCount = () => [...local.map.keys()].filter((k) => k.startsWith(DOC_PREFIX)).length;
const settle = () => vi.advanceTimersByTime(SAVE_MAX_WAIT);

beforeEach(() => { vi.useFakeTimers(); local = fakeStorage(); tabs = []; channels = []; });
afterEach(() => { vi.useRealTimers(); });

describe("persistence", () => {
  it("does not store an untouched sample", () => {
    const a = openTab();
    settle();
    expect(a.s).toMatchObject({ content: SAMPLE, status: "idle" });
    expect(docCount()).toBe(0);
  });

  it("debounces, then saves", () => {
    const a = openTab();
    a.api.setContent("x");
    vi.advanceTimersByTime(SAVE_DELAY - 1);
    a.api.setContent("xy");
    vi.advanceTimersByTime(SAVE_DELAY - 1);
    expect(a.s.status).toBe("saving");
    expect(docCount()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(a.s.status).toBe("saved");
    expect(stored(a.s.docId)).toBe("xy");
  });

  it("saves during continuous typing", () => {
    const a = openTab();
    for (let i = 0; i < 30; i++) { a.api.setContent("x".repeat(i + 1)); vi.advanceTimersByTime(100); }
    expect(docCount()).toBe(1);
  });

  it("restores the same document on refresh without duplicating, including a cleared one", () => {
    const a = openTab();
    a.api.setContent("");
    a.close();
    for (let i = 0; i < 3; i++) {
      const r = openTab(a.session);
      expect(r.s).toMatchObject({ docId: a.s.docId, content: "", status: "saved" });
      r.close();
    }
    expect(docCount()).toBe(1);
  });
});

describe("independent tabs", () => {
  it("never share a document, and saved ones can be reopened after closing", () => {
    const a = openTab(), b = openTab();
    a.api.setContent("A"); b.api.setContent("B"); settle();
    expect(a.s.docId).not.toBe(b.s.docId);
    b.close();
    expect(stored(a.s.docId)).toBe("A");
    const c = openTab();
    expect(c.s.content).toBe(SAMPLE);
    c.api.openDoc(b.s.docId);
    expect(c.s.content).toBe("B");
  });

  it("gives a duplicated untouched tab its own document", () => {
    const a = openTab(), b = duplicate(a);
    expect(b.s.docId).not.toBe(a.s.docId);
    expect(b.s.shared).toBe(false);
  });
});

describe("same document in two tabs", () => {
  let a, b;
  beforeEach(() => {
    a = openTab(); a.api.setContent("base"); settle();
    b = duplicate(a);
  });

  it("is detected, with a distinct tab id", () => {
    expect(b.s.docId).toBe(a.s.docId);
    expect([a.s.shared, b.s.shared]).toEqual([true, true]);
    const id = (t) => JSON.parse(t.session.map.get(SESSION_KEY)).tabId;
    expect(id(a)).not.toBe(id(b));
    b.close();
    expect(a.s.shared).toBe(false);
  });

  it("warns an idle tab without replacing its content, then loads on request", () => {
    b.api.setContent("from B"); settle();
    expect(a.s).toMatchObject({ content: "base", notice: "stale" });
    a.api.openOther();
    expect(a.s).toMatchObject({ content: "from B", notice: null });
    expect(docCount()).toBe(1);
  });

  it("forks unsaved edits so both versions survive", () => {
    const id = a.s.docId;
    a.api.setContent("from A");
    b.api.setContent("from B"); b.api.flush();
    expect(a.s).toMatchObject({ content: "from A", notice: "forked", status: "saved" });
    expect(stored(id)).toBe("from B");
    expect(stored(a.s.docId)).toBe("from A");
    const forkId = a.s.docId;
    a.close();
    expect(openTab(a.session).s).toMatchObject({ docId: forkId, content: "from A" });
  });

  it("forks edits made after the warning", () => {
    b.api.setContent("from B"); settle();
    a.api.setContent("base + A"); settle();
    expect(stored(b.s.docId)).toBe("from B");
    expect(stored(a.s.docId)).toBe("base + A");
    a.api.openOther();
    expect(a.s.docId).toBe(b.s.docId);
  });

  it("keeps a version overwritten by a simultaneous write", () => {
    const id = a.s.docId;
    a.api.setContent("from A"); a.live = false; b.live = false; a.api.flush();
    // B's process wrote on top of "base" without having seen A's save.
    const v = JSON.stringify({ v: 1, id, rev: "b1", prev: "unseen", content: "from B", updatedAt: 1 });
    local.map.set(DOC_PREFIX + id, v);
    a.api.onStorage({ key: DOC_PREFIX + id, newValue: v });
    expect(a.s.notice).toBe("forked");
    expect(stored(a.s.docId)).toBe("from A");
    expect(stored(id)).toBe("from B");
  });

  it("does not warn when both tabs hold the same text", () => {
    a.api.setContent("same"); b.api.setContent("same"); settle();
    expect([a.s.notice, b.s.notice, docCount()]).toEqual([null, null, 1]);
  });
});

describe("failures", () => {
  it("keeps corrupted data in place and starts a new document once", () => {
    const session = fakeStorage({ [SESSION_KEY]: JSON.stringify({ tabId: "t", docId: "bad" }) });
    local.map.set(DOC_PREFIX + "bad", "{oops");
    const a = openTab(session);
    expect(a.s).toMatchObject({ content: SAMPLE, notice: "corrupt" });
    a.api.setContent("new"); settle(); a.close();
    expect(local.map.get(DOC_PREFIX + "bad")).toBe("{oops");
    expect(openTab(session).s).toMatchObject({ docId: a.s.docId, content: "new", notice: null });
  });

  it("survives an invalid session record", () => {
    expect(openTab(fakeStorage({ [SESSION_KEY]: "nope{" })).s.content).toBe(SAMPLE);
    expect(openTab(fakeStorage({ [SESSION_KEY]: '{"docId":5}' })).s.content).toBe(SAMPLE);
  });

  it("reports quota errors, refuses to drop the edits, and recovers", () => {
    const a = openTab();
    a.api.setContent("one"); settle();
    local.full = true;
    a.api.setContent("two"); settle();
    expect(a.s).toMatchObject({ status: "failed", content: "two" });
    expect(a.api.newDoc()).toBe(false);
    expect(a.s.content).toBe("two");
    a.close();
    const back = openTab(a.session); // tool reopened within the same page
    expect(back.s).toMatchObject({ status: "failed", content: "two" });
    local.full = false;
    expect(back.api.flush()).toBe(true);
    expect(stored(a.s.docId)).toBe("two");
  });

  it("works with storage fully blocked", () => {
    const fail = () => { throw new Error("SecurityError"); };
    const blocked = { length: 0, key: () => null, getItem: fail, setItem: fail };
    const s = createDocSession({ local: blocked, session: blocked, sample: SAMPLE });
    s.start(); s.setContent("x"); settle();
    expect(s.getState()).toMatchObject({ status: "failed", content: "x" });
  });
});

describe("listing", () => {
  it("titles documents and hides blank ones", () => {
    const a = openTab(), b = openTab();
    a.api.setContent("\n## Notes\nx"); b.api.setContent("  "); settle();
    expect(listDocs(local).map((d) => d.title)).toEqual(["Notes"]);
    expect(docTitle("")).toBe("Untitled");
  });
});

describe("deleting", () => {
  const saved = (text) => { const t = openTab(); t.api.setContent(text); settle(); return t; };

  it("removes only the chosen documents", () => {
    const a = saved("one");
    const b = saved("two");
    expect(b.api.remove([a.s.docId])).toBe(true);
    expect(docCount()).toBe(1);
    expect(b.s.docs.map((d) => d.title)).toEqual(["two"]);
    expect(b.s.content).toBe("two");
  });

  it("does not bring back the current document, even with a save pending", () => {
    const a = saved("one");
    const id = a.s.docId;
    a.api.setContent("one, edited");
    a.api.remove([id]);
    settle();
    a.close();
    expect(docCount()).toBe(0);
    expect(a.s.docId).not.toBe(id);
    expect(a.s).toMatchObject({ content: SAMPLE, status: "idle", docs: [] });
  });

  it("removeAll also clears blank and unreadable records, and nothing else", () => {
    const a = saved("one");
    a.api.setContent("");
    settle();
    local.setItem(DOC_PREFIX + "bad", "{");
    local.setItem("pocket-theme", "amber");
    saved("two").api.removeAll();
    expect(docCount()).toBe(0);
    expect(local.getItem("pocket-theme")).toBe("amber");
  });

  it("tells another tab, which saves its text again only on request or edit", () => {
    const a = saved("one");
    const b = saved("two");
    b.api.remove([a.s.docId]);
    a.api.flush();
    expect(a.s).toMatchObject({ notice: "deleted", content: "one" });
    expect(docCount()).toBe(1);
    a.api.restore();
    expect(a.s.notice).toBe(null);
    expect(stored(a.s.docId)).toBe("one");

    b.api.remove([a.s.docId]);
    a.api.setContent("one!");
    settle();
    expect(a.s.notice).toBe(null);
    expect(stored(a.s.docId)).toBe("one!");
  });
});
