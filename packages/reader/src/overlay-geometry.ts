import type { NormalizedBbox, ReadingDirection } from "./types.ts";

/** Minimum allowed zoom percentage in the multimodal reader. */
export const MIN_READER_ZOOM_PERCENT = 50;

/** Maximum allowed zoom percentage in the multimodal reader. */
export const MAX_READER_ZOOM_PERCENT = 300;

/** Percentage-based CSS positioning rectangle for a `VisualRegionAnchor` overlay. */
export interface OverlayCssRect {
  readonly left: string;
  readonly top: string;
  readonly width: string;
  readonly height: string;
}

/** Descriptor for a page slot within the current spread or scroll layout. */
export interface SpreadPageSlot {
  readonly pageIndex: number;
  readonly spreadSide: "left" | "right" | "full";
}

function formatPercent(unitValue: number): string {
  const scaled = Number((unitValue * 100).toFixed(6));
  return `${scaled}%`;
}

/**
 * Clamps a requested zoom percentage into `[50, 300]`.
 *
 * @param zoom Candidate zoom percentage.
 * @returns Finite integer zoom percentage within `[50, 300]` (`100` if non-finite).
 */
export function clampZoomPercent(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return 100;
  }
  const rounded = Math.round(zoom);
  if (rounded < MIN_READER_ZOOM_PERCENT) {
    return MIN_READER_ZOOM_PERCENT;
  }
  if (rounded > MAX_READER_ZOOM_PERCENT) {
    return MAX_READER_ZOOM_PERCENT;
  }
  return rounded;
}

/**
 * Computes the ordered 0-based page indices to render for the active reading mode.
 *
 * - `"vertical-scroll"` returns `[0, 1, ..., totalPages - 1]`.
 * - Single-page mode (`twoPageSpread === false`) returns `[clampedCurrent]`.
 * - `"rtl"` two-page spread returns `[rightIndex, leftIndex]` so the right page
 *   leads in reading order and maps to the right-hand panel under RTL/row-reverse layout.
 * - `"ltr"` two-page spread returns `[leftIndex, rightIndex]`.
 *
 * @param totalPages Total number of pages in the document.
 * @param currentPage Active 0-based page index.
 * @param direction Active reading direction (`"rtl"`, `"ltr"`, or `"vertical-scroll"`).
 * @param twoPageSpread Whether two-page spread mode is enabled.
 * @returns Ordered array of 0-based page indices to render.
 */
export function computeSpreadPageIndices(
  totalPages: number,
  currentPage: number,
  direction: ReadingDirection,
  twoPageSpread: boolean,
): readonly number[] {
  if (!Number.isFinite(totalPages) || totalPages <= 0) {
    return [];
  }
  const count = Math.trunc(totalPages);
  if (count <= 0) {
    return [];
  }

  if (direction === "vertical-scroll") {
    const all: number[] = [];
    for (let idx = 0; idx < count; idx += 1) {
      all.push(idx);
    }
    return all;
  }

  const safeCurrent = Number.isFinite(currentPage)
    ? Math.max(0, Math.min(count - 1, Math.trunc(currentPage)))
    : 0;

  if (!twoPageSpread) {
    return [safeCurrent];
  }

  const pairStart = safeCurrent - (safeCurrent % 2);
  if (pairStart + 1 >= count) {
    return [pairStart];
  }

  if (direction === "rtl") {
    const rightIndex = pairStart;
    const leftIndex = pairStart + 1;
    return [rightIndex, leftIndex];
  }

  const leftIndex = pairStart;
  const rightIndex = pairStart + 1;
  return [leftIndex, rightIndex];
}

/**
 * Resolves ordered spread slots with explicit `spreadSide` metadata for layout rendering.
 *
 * @param totalPages Total number of pages in the document.
 * @param currentPage Active 0-based page index.
 * @param direction Active reading direction.
 * @param twoPageSpread Whether two-page spread mode is enabled.
 * @returns Ordered `SpreadPageSlot` list matching `computeSpreadPageIndices`.
 */
export function computeSpreadSlots(
  totalPages: number,
  currentPage: number,
  direction: ReadingDirection,
  twoPageSpread: boolean,
): readonly SpreadPageSlot[] {
  const indices = computeSpreadPageIndices(
    totalPages,
    currentPage,
    direction,
    twoPageSpread,
  );
  if (
    direction === "vertical-scroll" ||
    !twoPageSpread ||
    indices.length <= 1
  ) {
    return indices.map((pageIndex) => ({ pageIndex, spreadSide: "full" }));
  }
  if (direction === "rtl") {
    return [
      { pageIndex: indices[0]!, spreadSide: "right" },
      { pageIndex: indices[1]!, spreadSide: "left" },
    ];
  }
  return [
    { pageIndex: indices[0]!, spreadSide: "left" },
    { pageIndex: indices[1]!, spreadSide: "right" },
  ];
}

/**
 * Validates that a normalized `[x, y, w, h]` bounding box lies strictly within `[0, 1]`
 * with positive dimensions (`w > 0`, `h > 0`) and `x + w <= 1`, `y + h <= 1`.
 *
 * @param bbox Candidate normalized bounding box `[x, y, w, h]`.
 * @returns `true` if all coordinates are finite and within normalized page bounds.
 */
export function validateNormalizedBbox(bbox: NormalizedBbox): boolean {
  if (!Array.isArray(bbox) || bbox.length !== 4) {
    return false;
  }
  const [x, y, w, h] = bbox;
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h)
  ) {
    return false;
  }
  if (x < 0 || y < 0 || x > 1 || y > 1) {
    return false;
  }
  if (w <= 0 || h <= 0) {
    return false;
  }
  if (x + w > 1 || y + h > 1) {
    return false;
  }
  return true;
}

/**
 * Converts a validated normalized `[x, y, w, h]` bounding box into CSS percentage
 * coordinates so highlights scale cleanly across zoom levels (`50%`–`300%`) and spreads.
 *
 * @param bbox Normalized `[x, y, w, h]` bounding box.
 * @returns CSS percentage rectangle `{ left, top, width, height }`.
 * @throws {RangeError} If `bbox` fails `validateNormalizedBbox`.
 */
export function computeOverlayCssRect(bbox: NormalizedBbox): OverlayCssRect {
  if (!validateNormalizedBbox(bbox)) {
    throw new RangeError(
      `Invalid normalized bbox [${bbox.join(", ")}]: expected finite [x, y, w, h] within [0, 1] with w > 0, h > 0.`,
    );
  }
  const [x, y, w, h] = bbox;
  return {
    left: formatPercent(x),
    top: formatPercent(y),
    width: formatPercent(w),
    height: formatPercent(h),
  };
}
