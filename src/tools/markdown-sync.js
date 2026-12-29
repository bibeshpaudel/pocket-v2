// Pocket — synchronized-scrolling maths for the Markdown Previewer. Pure functions, no DOM.
// A "point" is [editorY, previewY]: the two scroll offsets that show the same source line.

const ITEM = /^\s*(?:>\s*)*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const FENCE = /^\s*(?:(?:>|[-*+]|\d{1,9}[.)])\s+)*(`{3,}|~{3,})/;

/** 0-based lines of `raw` that start a list item, skipping fenced code. */
export function listItemLines(raw) {
  const out = [];
  let fence = null;
  raw.split("\n").forEach((line, i) => {
    const mark = line.match(FENCE);
    if (fence) {
      if (mark && mark[1].startsWith(fence)) fence = null;
      return;
    }
    if (ITEM.test(line)) out.push(i);
    if (mark) fence = mark[1];
  });
  return out;
}

/**
 * Anchor pairs → a strictly increasing table from [0, 0] to [maxEditor, maxPreview], so the
 * two panels always reach the top and the bottom together.
 */
export function buildPoints(pairs, maxEditor, maxPreview) {
  const points = [[0, 0]];
  for (const [e, p] of pairs) {
    const last = points[points.length - 1];
    if (e > last[0] && p > last[1] && e < maxEditor && p < maxPreview) points.push([e, p]);
  }
  points.push([maxEditor, maxPreview]);
  return points;
}

/** The other panel's offset for `value`. `from` is 0 when `value` is the editor's, 1 for the preview's. */
export function mapScroll(points, value, from) {
  const to = 1 - from;
  let lo = 0, hi = points.length - 1;
  if (value <= points[lo][from]) return points[lo][to];
  if (value >= points[hi][from]) return points[hi][to];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][from] <= value) lo = mid;
    else hi = mid;
  }
  const a = points[lo], b = points[hi];
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
}
