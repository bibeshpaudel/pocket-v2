import { describe, it, expect } from "vitest";
import { NO_HISTORY, step, visit } from "./notes-history.js";

const any = () => true;

/** Opens the notes in order. → { at, go(direction, canOpen) } */
function browse(...ids) {
  let history = NO_HISTORY;
  let at = null;
  const open = (id) => { history = visit(history, at, id); at = id; };
  ids.forEach(open);
  return {
    open,
    go(direction, canOpen = any) {
      const next = step(history, direction, at, canOpen);
      if (next) { history = next.history; at = next.id; }
      return next && at;
    },
  };
}

describe("notes history", () => {
  it("has nowhere to go at first", () => {
    const b = browse("a");
    expect(b.go("past")).toBe(null);
    expect(b.go("future")).toBe(null);
  });
  it("goes back and forward through followed links", () => {
    const b = browse("a", "b", "c");
    expect([b.go("past"), b.go("past"), b.go("past")]).toEqual(["b", "a", null]);
    expect([b.go("future"), b.go("future"), b.go("future")]).toEqual(["b", "c", null]);
  });
  it("starts a new branch when a note is opened after going back", () => {
    const b = browse("a", "b", "c");
    b.go("past");
    b.open("d");
    expect(b.go("future")).toBe(null);
    expect([b.go("past"), b.go("past")]).toEqual(["b", "a"]);
  });
  it("ignores opening the note that is already open", () => {
    const b = browse("a", "b", "b");
    expect([b.go("past"), b.go("past")]).toEqual(["a", null]);
  });
  it("skips notes that were deleted, without staying on the same note", () => {
    const b = browse("a", "b", "a", "gone", "c");
    expect(b.go("past", (id) => id !== "gone")).toBe("a");
    expect(browse("a", "gone", "a").go("past", (id) => id !== "gone")).toBe(null);
    expect(browse("gone", "a").go("past", () => false)).toBe(null);
  });
  it("is bounded", () => {
    let history = NO_HISTORY;
    for (let i = 1; i < 500; i++) history = visit(history, "n" + (i - 1), "n" + i);
    expect(history.past).toHaveLength(100);
    expect(history.past.at(-1)).toBe("n498");
  });
});
