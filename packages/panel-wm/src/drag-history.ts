import type { WorkspaceLayoutState } from "./types.ts";

/** Maximum number of undo/redo layout snapshots retained by `DragHistoryState`. */
export const DRAG_HISTORY_LIMIT = 32;

/** Bounded undo/redo timeline for workspace layout mutations. */
export interface DragHistoryState {
  readonly past: readonly WorkspaceLayoutState[];
  readonly present: WorkspaceLayoutState;
  readonly future: readonly WorkspaceLayoutState[];
}

/**
 * Initializes a `DragHistoryState` anchored at the supplied layout snapshot.
 *
 * @param initial Initial `WorkspaceLayoutState`.
 * @returns Fresh `DragHistoryState` with empty `past` and `future` stacks.
 */
export function createDragHistory(
  initial: WorkspaceLayoutState,
): DragHistoryState {
  return {
    past: [],
    present: initial,
    future: [],
  };
}

/**
 * Pushes a new layout snapshot onto the history timeline, discarding any
 * pending `future` redo branch and trimming `past` to at most `limit` entries.
 *
 * Complexity: Time `O(L)`, Space `O(L)` where `L <= DRAG_HISTORY_LIMIT`.
 *
 * @param history Current drag history state.
 * @param next Next layout state to become `present`.
 * @param limit Maximum retained undo entries (defaults to `DRAG_HISTORY_LIMIT`).
 * @returns Updated `DragHistoryState`, or `history` unchanged when `next === history.present`.
 */
export function pushLayoutSnapshot(
  history: DragHistoryState,
  next: WorkspaceLayoutState,
  limit = DRAG_HISTORY_LIMIT,
): DragHistoryState {
  if (next === history.present) {
    return history;
  }
  const safeLimit =
    Number.isInteger(limit) && limit > 0 ? limit : DRAG_HISTORY_LIMIT;
  const appended = [...history.past, history.present];
  const past =
    appended.length > safeLimit
      ? appended.slice(appended.length - safeLimit)
      : appended;
  return {
    past,
    present: next,
    future: [],
  };
}

/**
 * Reverts to the most recent snapshot in `past`, pushing the current `present`
 * onto `future` for redo.
 *
 * @param history Current drag history state.
 * @param limit Maximum retained redo entries (defaults to `DRAG_HISTORY_LIMIT`).
 * @returns Updated `DragHistoryState`, or `history` unchanged when `past` is empty.
 */
export function undoLayoutSnapshot(
  history: DragHistoryState,
  limit = DRAG_HISTORY_LIMIT,
): DragHistoryState {
  if (history.past.length === 0) {
    return history;
  }
  const previous = history.past[history.past.length - 1];
  if (previous === undefined) {
    return history;
  }
  const safeLimit =
    Number.isInteger(limit) && limit > 0 ? limit : DRAG_HISTORY_LIMIT;
  const nextFuture = [history.present, ...history.future].slice(0, safeLimit);
  return {
    past: history.past.slice(0, history.past.length - 1),
    present: previous,
    future: nextFuture,
  };
}

/**
 * Re-applies the earliest snapshot in `future`, pushing the current `present`
 * back onto `past`.
 *
 * @param history Current drag history state.
 * @param limit Maximum retained undo entries (defaults to `DRAG_HISTORY_LIMIT`).
 * @returns Updated `DragHistoryState`, or `history` unchanged when `future` is empty.
 */
export function redoLayoutSnapshot(
  history: DragHistoryState,
  limit = DRAG_HISTORY_LIMIT,
): DragHistoryState {
  if (history.future.length === 0) {
    return history;
  }
  const next = history.future[0];
  if (next === undefined) {
    return history;
  }
  const safeLimit =
    Number.isInteger(limit) && limit > 0 ? limit : DRAG_HISTORY_LIMIT;
  const appended = [...history.past, history.present];
  const nextPast =
    appended.length > safeLimit
      ? appended.slice(appended.length - safeLimit)
      : appended;
  return {
    past: nextPast,
    present: next,
    future: history.future.slice(1),
  };
}
