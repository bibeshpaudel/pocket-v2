import { describe, it, expect } from "vitest";
import { listItemLines, buildPoints, mapScroll } from "./markdown-sync.js";

describe("listItemLines", () => {
  it("finds nested, ordered and quoted items", () => {
    expect(listItemLines("- a\n  more\n  1. b\n\n> * c\n2) d")).toEqual([0, 2, 4, 5]);
  });
  it("ignores markers inside fenced code", () => {
    expect(listItemLines("- a\n\n  ```\n  - not one\n  ```\n- b\n- ```\n  - nor this\n  ```")).toEqual([0, 5, 6]);
  });
});

describe("buildPoints / mapScroll", () => {
  const points = buildPoints([[100, 300], [200, 320]], 400, 1000);

  it("interpolates between anchors, both ways", () => {
    expect(mapScroll(points, 50, 0)).toBe(150);
    expect(mapScroll(points, 150, 0)).toBe(310);
    expect(mapScroll(points, 310, 1)).toBe(150);
  });
  it("pins the two ends together", () => {
    expect(mapScroll(points, -5, 0)).toBe(0);
    expect(mapScroll(points, 400, 0)).toBe(1000);
    expect(mapScroll(points, 1000, 1)).toBe(400);
  });
  it("drops anchors that are out of order or beyond the scroll range", () => {
    expect(buildPoints([[0, 0], [50, 80], [40, 90], [60, 70], [500, 100], [90, 2000]], 400, 1000))
      .toEqual([[0, 0], [50, 80], [400, 1000]]);
  });
});
