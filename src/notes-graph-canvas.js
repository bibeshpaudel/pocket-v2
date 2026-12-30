// Pocket Notes — draws the graph on a canvas: layout, zoom, pan, dragging and hit testing. No React.
// Part of the lazy graph chunk. Colours and fonts are read from the design tokens, and nothing runs
// or is redrawn once the layout has settled.
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from "d3-force";
import { select } from "d3-selection";
import { zoom, zoomIdentity } from "d3-zoom";
import { drag } from "d3-drag";

const PADDING = 56;
const LABEL_CHARS = 30;
const MAX_LABELS = 120;
const TOKENS = {
  surface: "--surface-app", edge: "--border-strong", node: "--text-tertiary", text: "--text-secondary", strong: "--text-primary",
  accent: "--accent", soft: "--accent-soft", font: "--font-sans", size: "--text-xs",
};

const shorten = (title) => {
  const chars = Array.from(title);
  return chars.length > LABEL_CHARS ? chars.slice(0, LABEL_CHARS - 1).join("").trimEnd() + "…" : title;
};

/** `onOpen(id)` is called when a node is clicked. With `still` the layout is computed without
    showing it move. → { setGraph, setView, zoomBy, fit, center, destroy } */
export function createGraphCanvas(canvas, { onOpen, still = false }) {
  const ctx = canvas.getContext("2d");
  let nodes = [];
  let edges = [];
  let byId = new Map();
  let neighbors = new Map();
  let view = { selected: null, matches: null, titleOf: (id) => id };
  let hover = null;
  let transform = zoomIdentity;
  let width = 0;
  let height = 0;
  let autoFit = true; // until the user moves the view
  let tokens = null;
  let frame = 0;
  let settling = 0;

  const requestDraw = () => { frame ||= requestAnimationFrame(() => { frame = 0; draw(); }); };

  // ---- Layout ----

  const links = forceLink().id((n) => n.id).distance(80);
  const sim = forceSimulation().stop()
    .alphaDecay(0.04)
    .force("charge", forceManyBody().strength(-160).distanceMax(500))
    .force("link", links)
    .force("collide", forceCollide((n) => n.r + 10))
    .force("x", forceX(0).strength(0.06))
    .force("y", forceY(0).strength(0.06))
    .on("tick", () => { if (autoFit) fitNow(); requestDraw(); });

  function layOut() {
    cancelAnimationFrame(settling);
    // A head start in short slices keeps the page responsive and skips the wildest movement.
    const target = still ? sim.alphaMin() : 0.25;
    const slice = () => {
      const end = performance.now() + 12;
      while (sim.alpha() > target && performance.now() < end) sim.tick();
      if (sim.alpha() > target) { settling = requestAnimationFrame(slice); return; }
      if (autoFit) fitNow();
      requestDraw();
      if (!still) sim.restart();
    };
    sim.stop().alpha(1);
    slice();
  }

  // ---- Zoom, pan and drag ----

  const canvasSel = select(canvas);
  const zoomer = zoom().scaleExtent([0.03, 4]).clickDistance(4).on("zoom", (e) => {
    if (e.sourceEvent) autoFit = false;
    transform = e.transform;
    requestDraw();
  });

  function fitNow() {
    if (!nodes.length || !width || !height) return;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { x, y } of nodes) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const room = (size) => Math.max(size - 2 * PADDING, size / 3);
    const k = Math.min(1.4, room(width) / (x1 - x0 || 1), room(height) / (y1 - y0 || 1));
    canvasSel.call(zoomer.transform, zoomIdentity.translate(width / 2, height / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2));
  }

  const radius = (n) => n.r * Math.max(0.25, Math.min(1.5, transform.k));
  function nodeAt(x, y, slack = 6) {
    let best = null;
    let bestDistance = Infinity;
    for (const n of nodes) {
      const d = Math.hypot(transform.applyX(n.x) - x, transform.applyY(n.y) - y) - radius(n);
      if (d < slack && d < bestDistance) { best = n; bestDistance = d; }
    }
    return best;
  }

  const dragger = drag().clickDistance(4)
    .subject((e) => {
      const n = nodeAt(e.x, e.y, e.sourceEvent.type.startsWith("touch") ? 14 : 6);
      return n && { node: n, x: transform.applyX(n.x), y: transform.applyY(n.y) };
    })
    .on("drag", (e) => {
      const { node } = e.subject;
      autoFit = false;
      node.fx = transform.invertX(e.x);
      node.fy = transform.invertY(e.y);
      if (still) { node.x = node.fx; node.y = node.fy; requestDraw(); }
      else if (sim.alphaTarget() === 0) sim.alphaTarget(0.12).restart();
    })
    .on("end", (e) => {
      e.subject.node.fx = e.subject.node.fy = null;
      sim.alphaTarget(0);
    });
  canvasSel.call(dragger).call(zoomer).on("dblclick.zoom", null);

  const setHover = (id) => {
    if (id === hover) return;
    hover = id;
    canvas.style.cursor = id ? "pointer" : "";
    requestDraw();
  };
  const at = (e) => { const box = canvas.getBoundingClientRect(); return nodeAt(e.clientX - box.left, e.clientY - box.top); };
  const onMove = (e) => { if (!e.buttons) setHover(at(e)?.id ?? null); };
  const onLeave = () => setHover(null);
  const onClick = (e) => { const n = at(e); if (n) onOpen(n.id); }; // d3 suppresses the click after a drag
  canvas.addEventListener("mousemove", onMove);
  canvas.addEventListener("mouseleave", onLeave);
  canvas.addEventListener("click", onClick);

  // ---- Drawing ----

  function readTokens() {
    const style = getComputedStyle(canvas);
    tokens = { widths: new Map() };
    for (const [key, name] of Object.entries(TOKENS)) tokens[key] = style.getPropertyValue(name).trim();
    tokens.line = parseFloat(tokens.size) || 12;
  }

  function draw() {
    if (!width) return;
    if (!tokens) readTokens();
    const ratio = window.devicePixelRatio || 1;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const anchor = hover ?? view.selected; // its links stand out
    const near = neighbors.get(anchor);
    // Notes found by a search are never faded, whatever the pointer happens to be on.
    const faded = (id) => {
      if (!hover && !view.matches) return false;
      if (view.matches && (view.matches.has(id) || id === view.selected)) return false;
      return !hover || (id !== hover && !near.has(id));
    };
    const px = (n) => transform.applyX(n.x);
    const py = (n) => transform.applyY(n.y);

    for (const lit of [false, true]) {
      ctx.strokeStyle = lit ? tokens.accent : tokens.edge;
      ctx.lineWidth = lit ? 1.5 : 1;
      ctx.globalAlpha = !lit && (hover || view.matches) ? 0.35 : 1;
      ctx.beginPath();
      for (const { source, target } of edges) {
        if ((source.id === anchor || target.id === anchor) !== lit) continue;
        ctx.moveTo(px(source), py(source));
        ctx.lineTo(px(target), py(target));
      }
      ctx.stroke();
    }

    for (const n of nodes) {
      const x = px(n), y = py(n), r = radius(n);
      if (x < -r || y < -r || x > width + r || y > height + r) continue;
      const selected = n.id === view.selected;
      const linked = n.id === anchor || near?.has(n.id) || view.matches?.has(n.id);
      ctx.globalAlpha = faded(n.id) ? 0.25 : 1;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fillStyle = selected ? tokens.accent : linked ? tokens.soft : n.degree ? tokens.node : tokens.surface;
      ctx.fill();
      if (linked || selected || !n.degree) { // a note without links is hollow
        ctx.strokeStyle = linked || selected ? tokens.accent : tokens.node;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      if (selected) {
        ctx.beginPath();
        ctx.arc(x, y, r + 4, 0, 2 * Math.PI);
        ctx.stroke();
      }
    }

    drawLabels(anchor, near, faded, px, py);
    ctx.globalAlpha = 1;
  }

  // The most important labels first; one that would cover another is left out.
  function drawLabels(anchor, near, faded, px, py) {
    ctx.font = `${tokens.size} ${tokens.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = tokens.surface;
    const placed = [];
    const label = (n) => {
      if (placed.length >= MAX_LABELS) return;
      const x = px(n), y = py(n) + radius(n) + (n.id === view.selected ? 7 : 4);
      if (x < 0 || x > width || y < 0 || y > height) return;
      const title = view.titleOf(n.id);
      const text = n.id === hover ? title : shorten(title);
      let w = tokens.widths.get(text);
      if (w === undefined) { w = ctx.measureText(text).width; tokens.widths.set(text, w); }
      const box = [x - w / 2 - 4, y - 1, x + w / 2 + 4, y + tokens.line + 3];
      if (n.id !== hover && placed.some((p) => p[0] < box[2] && box[0] < p[2] && p[1] < box[3] && box[1] < p[3])) return;
      placed.push(box);
      ctx.globalAlpha = faded(n.id) ? 0.3 : 1;
      ctx.fillStyle = n.id === anchor || n.id === view.selected ? tokens.strong : tokens.text;
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    };
    const first = new Set([hover, view.selected, ...(near || []), ...(view.matches || [])]);
    for (const id of first) if (byId.has(id)) label(byId.get(id));
    for (const n of nodes) if (!first.has(n.id)) label(n); // sorted by degree
  }

  // ---- Size and theme ----

  const resize = () => {
    const ratio = window.devicePixelRatio || 1;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    if (autoFit) fitNow();
    draw(); // at once: resizing cleared the canvas
  };
  const sizes = new ResizeObserver(resize);
  sizes.observe(canvas);
  const restyle = () => { tokens = null; requestDraw(); };
  const themes = new MutationObserver(restyle);
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-mode", "data-dark"] });
  let destroyed = false;
  document.fonts?.ready.then(() => { if (!destroyed) restyle(); });

  return {
    /** Notes that stay keep their position. */
    setGraph(graph) {
      const old = byId;
      nodes = graph.nodes
        .map(({ id, degree }) => {
          const { x, y } = old.get(id) || {};
          return { id, degree, r: 5 + Math.min(9, 1.8 * Math.sqrt(degree)), ...(x === undefined ? null : { x, y }) };
        })
        .sort((a, b) => b.degree - a.degree);
      byId = new Map(nodes.map((n) => [n.id, n]));
      neighbors = new Map(nodes.map((n) => [n.id, new Set()]));
      for (const { source, target } of graph.edges) { neighbors.get(source).add(target); neighbors.get(target).add(source); }
      if (!byId.has(hover)) setHover(null);
      sim.nodes(nodes);
      edges = graph.edges.map(({ source, target }) => ({ source, target }));
      links.links(edges); // replaces the ids with nodes
      autoFit = true;
      layOut();
    },
    /** { selected: id or null, matches: Set of ids or null, titleOf(id) } */
    setView(next) { view = next; requestDraw(); },
    zoomBy(factor) { autoFit = false; canvasSel.call(zoomer.scaleBy, factor); },
    fit() { autoFit = true; fitNow(); },
    center(id) {
      const n = byId.get(id);
      if (!n) return;
      autoFit = false;
      canvasSel.call(zoomer.scaleTo, Math.max(1, transform.k)).call(zoomer.translateTo, n.x, n.y);
    },
    destroy() {
      destroyed = true;
      sim.stop();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settling);
      sizes.disconnect();
      themes.disconnect();
      canvasSel.on(".zoom", null).on(".drag", null);
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("mouseleave", onLeave);
      canvas.removeEventListener("click", onClick);
    },
  };
}
