// Pocket Notes — back and forward between the notes opened in this session. Pure: it only holds
// ids, never note contents, so going back can't bring back an old version of a note.
const MAX = 100;

export const NO_HISTORY = { past: [], future: [] };

/** `to` is opened while `from` is open (null: none). */
export function visit(history, from, to) {
  if (from === to) return history;
  return { past: from ? [...history.past, from].slice(-MAX) : history.past, future: [] };
}

/** Go back or forward ("past" or "future") from `current` to the nearest note that `canOpen(id)`;
    the ones that can't be opened are dropped. → { history, id }, or null if there is none. */
export function step(history, direction, current, canOpen) {
  const list = history[direction];
  let i = list.length - 1;
  while (i >= 0 && (list[i] === current || !canOpen(list[i]))) i--;
  if (i < 0) return null;
  const other = direction === "past" ? "future" : "past";
  return {
    history: { ...history, [direction]: list.slice(0, i), [other]: current ? [...history[other], current] : history[other] },
    id: list[i],
  };
}
