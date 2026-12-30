// Pocket Notes — the nodes and edges of the graph view. Pure; derived from the link index
// (notes-links.js), so trashed and missing notes never appear and nothing is stored.

/** Every note outside the Trash is a node { id, degree }; `degree` counts the notes it is connected
    to. Notes that link to each other share one edge { source, target, mutual }. */
export function buildGraph(index) {
  const edges = [];
  const pairs = new Map();
  const degree = new Map();
  const count = (id) => degree.set(id, (degree.get(id) || 0) + 1);
  for (const [source, targets] of index.outgoing) {
    for (const target of targets) {
      if (!index.outgoing.has(target)) continue;
      const reverse = pairs.get(target)?.get(source);
      if (reverse) { reverse.mutual = true; continue; }
      const edge = { source, target, mutual: false };
      edges.push(edge);
      if (!pairs.has(source)) pairs.set(source, new Map());
      pairs.get(source).set(target, edge);
      count(source);
      count(target);
    }
  }
  return { nodes: [...index.outgoing.keys()].map((id) => ({ id, degree: degree.get(id) || 0 })), edges };
}

/** Map id → Set of connected ids. */
export function neighborsOf(graph) {
  const map = new Map(graph.nodes.map((n) => [n.id, new Set()]));
  for (const { source, target } of graph.edges) { map.get(source).add(target); map.get(target).add(source); }
  return map;
}

/** The part of the graph within `depth` links of a note, in either direction, with every edge
    between those notes. Empty if the note isn't in the graph. */
export function localGraph(graph, id, depth = 1) {
  const neighbors = neighborsOf(graph);
  if (!neighbors.has(id)) return { nodes: [], edges: [] };
  const seen = new Set([id]);
  let rim = [id];
  for (let i = 0; i < depth; i++) {
    const next = [];
    for (const at of rim) for (const n of neighbors.get(at)) if (!seen.has(n)) { seen.add(n); next.push(n); }
    rim = next;
  }
  return {
    nodes: graph.nodes.filter((n) => seen.has(n.id)),
    edges: graph.edges.filter((e) => seen.has(e.source) && seen.has(e.target)),
  };
}
