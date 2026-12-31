/**
 * Deterministic rendering helpers for derived motion-frame values such as
 * partial Ink outlines driven by `drawProgress`.
 */
import {
  computeOutlineBounds,
  computePersistedStrokeOutline,
  type StrokeOutlineOptions,
  type StrokeOutlineResult,
} from "./stroke-outline.ts";
import type { CanvasStroke, CanvasStrokePoint } from "./types.ts";

function emptyOutlineResult(): StrokeOutlineResult {
  return {
    outline: [],
    bounds: computeOutlineBounds([]),
    pointCount: 0,
    dotFallback: false,
  };
}

/**
 * Slices a raw stroke polyline to a normalized draw progress in `[0, 1]`.
 *
 * Segment lengths are measured on the raw world-space points; a partial
 * segment interpolates coordinates and optional pressure deterministically.
 *
 * Time complexity: `O(N)` for `N` points. Space complexity: `O(N)`.
 *
 * @param points Raw world-space stroke points.
 * @param progress Normalized draw progress (`0` returns no points).
 * @returns Deterministically sliced points prefix.
 */
export function sliceCanvasStrokePoints(
  points: readonly CanvasStrokePoint[],
  progress: number,
): CanvasStrokePoint[] {
  if (!Number.isFinite(progress) || progress <= 0 || points.length === 0) {
    return [];
  }
  if (progress >= 1) {
    return [...points];
  }
  const first = points[0];
  if (first === undefined) {
    return [];
  }
  if (points.length === 1) {
    return [first];
  }
  let totalLength = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (start === undefined || end === undefined) {
      continue;
    }
    totalLength += Math.hypot(end[0] - start[0], end[1] - start[1]);
  }
  if (!Number.isFinite(totalLength) || totalLength <= 1e-9) {
    return [first];
  }
  const targetLength = totalLength * progress;
  if (targetLength <= 0) {
    return [];
  }
  const out: CanvasStrokePoint[] = [first];
  let accumulated = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (start === undefined || end === undefined) {
      continue;
    }
    const segmentLength = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (segmentLength <= 1e-9) {
      continue;
    }
    if (accumulated + segmentLength <= targetLength + 1e-9) {
      accumulated += segmentLength;
      out.push(end);
      if (accumulated >= targetLength - 1e-9) {
        return out;
      }
      continue;
    }
    const ratio = Math.min(
      1,
      Math.max(0, (targetLength - accumulated) / segmentLength),
    );
    const x = start[0] + (end[0] - start[0]) * ratio;
    const y = start[1] + (end[1] - start[1]) * ratio;
    const startPressure = start[2];
    const endPressure = end[2];
    if (
      typeof startPressure === "number" &&
      Number.isFinite(startPressure) &&
      typeof endPressure === "number" &&
      Number.isFinite(endPressure)
    ) {
      const pressure = Math.max(
        0,
        Math.min(1, startPressure + (endPressure - startPressure) * ratio),
      );
      out.push([x, y, pressure]);
    } else {
      out.push([x, y]);
    }
    return out;
  }
  return out;
}

/**
 * Computes a deterministic partial Ink outline for animated `drawProgress`.
 *
 * `progress <= 0` yields an empty outline, `progress >= 1` returns the full
 * persisted stroke outline, and intermediate values outline a sliced raw-point
 * prefix with the same width/tool/pressure semantics as the full stroke.
 *
 * Time complexity: `O(N)` for `N` points. Space complexity: `O(N)`.
 *
 * @param stroke Persistent stroke style source (`points`, `width`, `tool`).
 * @param progress Normalized draw progress in `[0, 1]`.
 * @param options Optional outline option overrides.
 * @returns Deterministic outline polygon and bounds.
 */
export function computePartialStrokeOutline(
  stroke: Pick<CanvasStroke, "points" | "width" | "tool"> & {
    readonly extensions?: CanvasStroke["extensions"];
  },
  progress: number,
  options: StrokeOutlineOptions = {},
): StrokeOutlineResult {
  if (!Number.isFinite(progress) || progress <= 0) {
    return emptyOutlineResult();
  }
  if (progress >= 1) {
    return computePersistedStrokeOutline(stroke, options);
  }
  const sliced = sliceCanvasStrokePoints(stroke.points, progress);
  if (sliced.length === 0) {
    return emptyOutlineResult();
  }
  return computePersistedStrokeOutline(
    {
      points: sliced,
      width: stroke.width,
      tool: stroke.tool,
      ...(stroke.extensions !== undefined
        ? { extensions: stroke.extensions }
        : {}),
    },
    options,
  );
}
