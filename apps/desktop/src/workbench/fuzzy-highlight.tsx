import type { ReactNode } from "react";

/**
 * Renders `text` with contiguous runs of `positions` wrapped in accessible
 * `<mark>` highlight elements (`O(N)` single-pass slicing).
 *
 * @param text Source display string.
 * @param positions Sorted 0-based UTF-16 character indices to highlight.
 * @returns Array of plain text strings and `<mark>` highlight nodes.
 */
export function renderHighlightedPositions(
  text: string,
  positions: readonly number[],
): ReactNode {
  if (positions.length === 0 || text.length === 0) {
    return text;
  }

  const parts: ReactNode[] = [];
  let cursor = 0;
  let rangeStart: number | null = null;
  let rangeEnd = 0;

  const flushRange = (): void => {
    if (rangeStart === null) {
      return;
    }
    if (rangeStart > cursor) {
      parts.push(text.slice(cursor, rangeStart));
    }
    parts.push(
      <mark
        key={`m-${rangeStart}-${rangeEnd}`}
        data-testid="kveria-fuzzy-highlight"
        className="kveria-fuzzy-mark"
      >
        {text.slice(rangeStart, rangeEnd)}
      </mark>,
    );
    cursor = rangeEnd;
    rangeStart = null;
  };

  for (const rawPos of positions) {
    if (rawPos < 0 || rawPos >= text.length || rawPos < rangeEnd) {
      continue;
    }
    if (rangeStart === null) {
      rangeStart = rawPos;
      rangeEnd = rawPos + 1;
    } else if (rawPos === rangeEnd) {
      rangeEnd += 1;
    } else {
      flushRange();
      rangeStart = rawPos;
      rangeEnd = rawPos + 1;
    }
  }

  flushRange();
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

/**
 * Renders a single line preview with the matched `[startIndex, startIndex + matchLength)`
 * slice highlighted in a `<mark>` element when inside the preview bounds.
 *
 * @param lineText Preview line text.
 * @param column 1-based UTF-16 column index from `VaultGrepMatch.column`.
 * @param matchLength Matched UTF-16 character length.
 * @returns Highlighted React nodes or plain `lineText` when out of bounds.
 */
export function renderGrepLineHighlight(
  lineText: string,
  column: number,
  matchLength: number,
): ReactNode {
  const start = Math.max(0, column - 1);
  if (start >= lineText.length || matchLength <= 0) {
    return lineText;
  }
  const end = Math.min(lineText.length, start + matchLength);
  if (end <= start) {
    return lineText;
  }
  return (
    <>
      {start > 0 ? lineText.slice(0, start) : null}
      <mark data-testid="kveria-grep-highlight" className="kveria-fuzzy-mark">
        {lineText.slice(start, end)}
      </mark>
      {end < lineText.length ? lineText.slice(end) : null}
    </>
  );
}
