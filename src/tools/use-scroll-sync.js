// Pocket — keeps the Markdown editor and preview scrolled to the same content. The preview's
// blocks carry their source line (data-md-pos, see markdown-render.js); each is paired with that
// line's offset in the textarea, and positions in between are interpolated.
import React from "react";
import { buildPoints, mapScroll } from "./markdown-sync.js";
import { lineTops } from "./MarkdownFind.jsx";

const EDITOR = 0, PREVIEW = 1;
const EDITOR_SELECTOR = 'textarea[aria-label="Markdown source"]';
const PREVIEW_SELECTOR = ".pkt-md-scroll";
// How long a panel stays in charge after its last scroll.
const HOLD_MS = 150;
const INPUTS = ["wheel", "touchstart", "pointerdown", "keydown"];

/**
 * `ref` is an element containing both panels. `content` is anything whose change re-renders the
 * preview, `layout` what changes which panels show. → { lead() } to let the preview take charge
 * before a programmatic scroll.
 */
export function useScrollSync(ref, { enabled, content, layout }) {
  const state = React.useRef({ leader: EDITOR, until: 0, echo: [null, null], cache: null }).current;
  const api = React.useRef(null);

  React.useEffect(() => {
    const root = ref.current;
    if (!enabled || !root) return;
    let frame = 0;

    const panels = () => [root.querySelector(EDITOR_SELECTOR), root.querySelector(PREVIEW_SELECTOR)];
    const sideOf = (target) => {
      const el = target.closest?.(EDITOR_SELECTOR + ", " + PREVIEW_SELECTOR);
      return el ? (el.matches(PREVIEW_SELECTOR) ? PREVIEW : EDITOR) : null;
    };

    // Measuring is the expensive part, so it is redone only when a text or a size changed.
    const table = (editor, preview) => {
      const key = [editor, editor.value, editor.clientWidth, editor.clientHeight, editor.scrollHeight,
        preview, preview.firstElementChild, preview.clientWidth, preview.clientHeight, preview.scrollHeight, content];
      if (state.cache && key.every((v, i) => v === state.cache.key[i])) return state.cache.points;
      const blocks = Array.from(preview.querySelectorAll("[data-md-pos]"))
        .filter((el) => el.getClientRects().length); // not inside a closed <details>
      const tops = lineTops(editor, blocks.map((el) => Number(el.dataset.mdPos)));
      const origin = preview.getBoundingClientRect().top - preview.scrollTop
        + parseFloat(window.getComputedStyle(preview).paddingTop);
      const points = buildPoints(
        blocks.map((el, i) => [tops[i], el.getBoundingClientRect().top - origin]),
        Math.max(0, editor.scrollHeight - editor.clientHeight),
        Math.max(0, preview.scrollHeight - preview.clientHeight),
      );
      state.cache = { key, points };
      return points;
    };

    const follow = () => {
      frame = 0;
      const els = panels();
      const [editor, preview] = els;
      // Hidden or empty panels have nothing to follow.
      if (!editor || !preview || !editor.clientHeight || !preview.clientHeight) return;
      const from = state.leader, to = 1 - from;
      const target = els[to];
      const before = target.scrollTop;
      target.scrollTop = mapScroll(table(editor, preview), els[from].scrollTop, from);
      // The scroll event this causes must not be sent back.
      if (target.scrollTop !== before) state.echo[to] = target.scrollTop;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(follow); };

    const lead = (side) => {
      state.leader = side;
      state.until = performance.now() + HOLD_MS;
      state.echo[side] = null;
    };
    const onInput = (e) => {
      const side = sideOf(e.target);
      if (side !== null) lead(side);
    };
    const onScroll = (e) => {
      const side = sideOf(e.target);
      // Only the panels themselves, not a code block or table scrolling inside the preview.
      if (side === null || e.target !== panels()[side]) return;
      const echo = state.echo[side];
      state.echo[side] = null;
      if (echo !== null && Math.abs(e.target.scrollTop - echo) < 1) return;
      if (side !== state.leader && performance.now() < state.until) return;
      lead(side);
      schedule();
    };

    // Scroll events don't bubble, and the textarea is replaced on document switches: capture here.
    root.addEventListener("scroll", onScroll, { capture: true, passive: true });
    INPUTS.forEach((type) => root.addEventListener(type, onInput, { capture: true, passive: true }));
    api.current = { lead: () => lead(PREVIEW), schedule };
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("scroll", onScroll, { capture: true });
      INPUTS.forEach((type) => root.removeEventListener(type, onInput, { capture: true }));
      api.current = null;
      state.cache = null;
      state.echo = [null, null];
    };
  }, [ref, enabled, content, state]);

  // Realign after switching it on, a re-render of the preview, or a change of view. A panel
  // that was just shown has no position of its own yet, so the one already on screen leads.
  const shown = React.useRef(layout.view);
  React.useEffect(() => {
    if (shown.current !== layout.view) {
      if (shown.current !== "Split") state.leader = shown.current === "Editor" ? EDITOR : PREVIEW;
      shown.current = layout.view;
    }
    // Debounced: measuring a large document mid-typing would add to the lag.
    const timer = setTimeout(() => api.current && api.current.schedule(), 150);
    return () => clearTimeout(timer);
  }, [enabled, content, layout.view, layout.outline, state]);

  return { lead: () => api.current && api.current.lead() };
}
