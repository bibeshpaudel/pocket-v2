import { describe, it, expect } from "vitest";
import { buildGraph, localGraph, neighborsOf } from "./notes-graph.js";
import { createLinkIndexer, noteHref } from "./notes-links.js";
import { setDoc } from "./notes-doc.js";
import { normalizeNote } from "./notes-title.js";

const note = (id, ...targets) => setDoc(normalizeNote({ id, updatedAt: 1 }), { type: "doc", content: [{ type: "paragraph", content: [
  { type: "text", text: id }, ...targets.map((t) => ({ type: "text", text: " " + t, marks: [{ type: "link", attrs: { href: noteHref(t) } }] })),
] }] });
const graphOf = (...notes) => buildGraph(createLinkIndexer()(notes));
const ids = (graph) => graph.nodes.map((n) => n.id).sort();
const edges = (graph) => graph.edges.map((e) => e.source + (e.mutual ? "=" : ">") + e.target).sort();

describe("buildGraph", () => {
  it("has a node per note and an edge per linked pair", () => {
    const graph = graphOf(note("a", "b", "b", "c"), note("b", "a"), note("c"), note("alone"));
    expect(ids(graph)).toEqual(["a", "alone", "b", "c"]);
    expect(edges(graph)).toEqual(["a=b", "a>c"]);
    expect(Object.fromEntries(graph.nodes.map((n) => [n.id, n.degree]))).toEqual({ a: 2, b: 1, c: 1, alone: 0 });
  });
  it("leaves out trashed and missing notes, with their edges, and links to itself", () => {
    const graph = graphOf(note("a", "a", "old", "gone", "b"), note("b"), { ...note("old", "a"), deletedAt: 5 });
    expect(ids(graph)).toEqual(["a", "b"]);
    expect(edges(graph)).toEqual(["a>b"]);
  });
  it("is empty without notes", () => {
    expect(graphOf()).toEqual({ nodes: [], edges: [] });
  });
});

describe("localGraph", () => {
  // d → a → b → c → e, b → f, a → f
  const graph = graphOf(note("a", "b", "f"), note("b", "c", "f"), note("c", "e"), note("d", "a"), note("e"), note("f"), note("alone"));
  it("has the notes linked from and to the note, and the edges between them", () => {
    const local = localGraph(graph, "a");
    expect(ids(local)).toEqual(["a", "b", "d", "f"]);
    expect(edges(local)).toEqual(["a>b", "a>f", "b>f", "d>a"]);
  });
  it("can include second-degree connections", () => {
    expect(ids(localGraph(graph, "a", 2))).toEqual(["a", "b", "c", "d", "f"]);
  });
  it("shows an orphan alone, and nothing for an unknown note", () => {
    expect(localGraph(graph, "alone")).toEqual({ nodes: [{ id: "alone", degree: 0 }], edges: [] });
    expect(localGraph(graph, "gone")).toEqual({ nodes: [], edges: [] });
  });
  it("does not change the graph it is taken from", () => {
    const before = JSON.stringify(graph);
    localGraph(graph, "a", 2);
    expect(JSON.stringify(graph)).toBe(before);
    expect([...neighborsOf(graph).get("f")].sort()).toEqual(["a", "b"]);
  });
});
