/**
 * Pure geometric shape builders, Shift angle/aspect snapping helpers, and
 * lightweight freehand shape recognition for the Canvas Ink layer.
 */
import type { CanvasStrokePoint } from "./types.ts";

/** Built-in geometric shapes drawn directly on the Ink layer. */
export const CANVAS_SHAPE_KINDS = [
  "line",
  "arrow",
  "rectangle",
  "ellipse",
] as const;

/** Geometric shape tool identifier. */
export type CanvasShapeKind = (typeof CANVAS_SHAPE_KINDS)[number];

/** 2D world-space point used by geometric shape builders. */
export interface CanvasShapePoint {
  readonly x: number;
  readonly y: number;
}

/** Options accepted by {@link buildGeometricShape}. */
export interface BuildShapeOptions {
  /** Snap angles to 45° (lines/arrows) or lock 1:1 aspect ratio (boxes/ellipses). */
  readonly constrain?: boolean;
  /** Stroke width in world units used to size arrowheads proportionally. */
  readonly strokeWidth?: number;
}

/** Built geometric shape metadata and deterministic stroke points. */
export interface BuiltGeometricShape {
  readonly kind: CanvasShapeKind;
  readonly start: CanvasShapePoint;
  readonly end: CanvasShapePoint;
  readonly constrained: boolean;
  readonly points: readonly CanvasStrokePoint[];
}

/** Result returned when freehand hold-to-snap recognizes a geometric primitive. */
export interface RecognizedFreehandShape {
  readonly kind: "line" | "rectangle" | "ellipse";
  readonly start: CanvasShapePoint;
  readonly end: CanvasShapePoint;
}

const ARROWHEAD_ANGLE_RAD = (28 * Math.PI) / 180;

function roundCoord(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function appendSubdividedSegment(
  out: CanvasStrokePoint[],
  from: CanvasShapePoint,
  to: CanvasShapePoint,
  steps: number,
): void {
  const safeSteps = Math.max(1, steps);
  for (let index = 1; index <= safeSteps; index += 1) {
    const t = index / safeSteps;
    out.push([
      roundCoord(from.x + (to.x - from.x) * t),
      roundCoord(from.y + (to.y - from.y) * t),
    ]);
  }
}

/**
 * Snaps a line or arrow endpoint to the nearest multiple of `angleStepDeg`
 * while preserving the Euclidean distance from `start`.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param start Anchor start point in world coordinates.
 * @param end Candidate endpoint in world coordinates.
 * @param angleStepDeg Snap increment in degrees (defaults to `45`).
 * @returns Snapped endpoint in world coordinates.
 */
export function snapLineEndpoint(
  start: CanvasShapePoint,
  end: CanvasShapePoint,
  angleStepDeg = 45,
): CanvasShapePoint {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length <= 1e-6) {
    return { x: roundCoord(start.x), y: roundCoord(start.y) };
  }
  const stepRad = (Math.max(1, angleStepDeg) * Math.PI) / 180;
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / stepRad) * stepRad;
  return {
    x: roundCoord(start.x + Math.cos(snapped) * length),
    y: roundCoord(start.y + Math.sin(snapped) * length),
  };
}

/**
 * Constrains a rectangle or ellipse drag endpoint to a 1:1 square/circle while
 * preserving the drag quadrant sign.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param start Anchor start corner in world coordinates.
 * @param end Candidate opposite corner in world coordinates.
 * @returns Constrained opposite corner in world coordinates.
 */
export function constrainBoxEndpoint(
  start: CanvasShapePoint,
  end: CanvasShapePoint,
): CanvasShapePoint {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: roundCoord(start.x + (dx < 0 ? -side : side)),
    y: roundCoord(start.y + (dy < 0 ? -side : side)),
  };
}

/**
 * Builds deterministic raw world-space stroke points and metadata for a
 * geometric primitive (`line`, `arrow`, `rectangle`, or `ellipse`).
 *
 * Time complexity: `O(S)` where `S` is the bounded segment subdivision count.
 * Space complexity: `O(S)`.
 *
 * @param kind Geometric primitive kind.
 * @param start Start point in world coordinates.
 * @param end End point in world coordinates.
 * @param options Optional snapping constraint and stroke width.
 * @returns Built shape metadata and stroke point list.
 */
export function buildGeometricShape(
  kind: CanvasShapeKind,
  start: CanvasShapePoint,
  end: CanvasShapePoint,
  options: BuildShapeOptions = {},
): BuiltGeometricShape {
  const constrained = options.constrain === true;
  const roundedStart: CanvasShapePoint = {
    x: roundCoord(start.x),
    y: roundCoord(start.y),
  };
  const resolvedEnd = constrained
    ? kind === "line" || kind === "arrow"
      ? snapLineEndpoint(roundedStart, end)
      : constrainBoxEndpoint(roundedStart, end)
    : { x: roundCoord(end.x), y: roundCoord(end.y) };

  const points: CanvasStrokePoint[] = [];

  if (kind === "line" || kind === "arrow") {
    const length = Math.hypot(
      resolvedEnd.x - roundedStart.x,
      resolvedEnd.y - roundedStart.y,
    );
    const steps = Math.max(2, Math.min(32, Math.ceil(length / 16)));
    points.push([roundedStart.x, roundedStart.y]);
    appendSubdividedSegment(points, roundedStart, resolvedEnd, steps);

    if (kind === "arrow" && length >= 1) {
      const strokeWidth = Math.max(1, options.strokeWidth ?? 2);
      const wingLength = Math.max(
        8,
        Math.min(length * 0.35, Math.max(12, strokeWidth * 4)),
      );
      const angle = Math.atan2(
        resolvedEnd.y - roundedStart.y,
        resolvedEnd.x - roundedStart.x,
      );
      const leftWing: CanvasShapePoint = {
        x: roundCoord(
          resolvedEnd.x +
            Math.cos(angle + Math.PI - ARROWHEAD_ANGLE_RAD) * wingLength,
        ),
        y: roundCoord(
          resolvedEnd.y +
            Math.sin(angle + Math.PI - ARROWHEAD_ANGLE_RAD) * wingLength,
        ),
      };
      const rightWing: CanvasShapePoint = {
        x: roundCoord(
          resolvedEnd.x +
            Math.cos(angle + Math.PI + ARROWHEAD_ANGLE_RAD) * wingLength,
        ),
        y: roundCoord(
          resolvedEnd.y +
            Math.sin(angle + Math.PI + ARROWHEAD_ANGLE_RAD) * wingLength,
        ),
      };
      appendSubdividedSegment(points, resolvedEnd, leftWing, 2);
      appendSubdividedSegment(points, leftWing, resolvedEnd, 2);
      appendSubdividedSegment(points, resolvedEnd, rightWing, 2);
    }
  } else if (kind === "rectangle") {
    const minX = Math.min(roundedStart.x, resolvedEnd.x);
    const maxX = Math.max(roundedStart.x, resolvedEnd.x);
    const minY = Math.min(roundedStart.y, resolvedEnd.y);
    const maxY = Math.max(roundedStart.y, resolvedEnd.y);
    const width = maxX - minX;
    const height = maxY - minY;
    const hSteps = Math.max(2, Math.min(16, Math.ceil(width / 16)));
    const vSteps = Math.max(2, Math.min(16, Math.ceil(height / 16)));
    const tl: CanvasShapePoint = { x: minX, y: minY };
    const tr: CanvasShapePoint = { x: maxX, y: minY };
    const br: CanvasShapePoint = { x: maxX, y: maxY };
    const bl: CanvasShapePoint = { x: minX, y: maxY };
    points.push([tl.x, tl.y]);
    appendSubdividedSegment(points, tl, tr, hSteps);
    appendSubdividedSegment(points, tr, br, vSteps);
    appendSubdividedSegment(points, br, bl, hSteps);
    appendSubdividedSegment(points, bl, tl, vSteps);
  } else {
    const cx = (roundedStart.x + resolvedEnd.x) / 2;
    const cy = (roundedStart.y + resolvedEnd.y) / 2;
    const rx = Math.abs(resolvedEnd.x - roundedStart.x) / 2;
    const ry = Math.abs(resolvedEnd.y - roundedStart.y) / 2;
    const segments = Math.max(
      24,
      Math.min(96, Math.ceil((Math.PI * (rx + ry)) / 8)),
    );
    for (let index = 0; index <= segments; index += 1) {
      const angle = (index / segments) * Math.PI * 2;
      points.push([
        roundCoord(cx + Math.cos(angle) * rx),
        roundCoord(cy + Math.sin(angle) * ry),
      ]);
    }
  }

  return {
    kind,
    start: roundedStart,
    end: resolvedEnd,
    constrained,
    points,
  };
}

/**
 * Convenience wrapper returning only the stroke points for a geometric shape.
 *
 * @param kind Geometric primitive kind.
 * @param start Start point in world coordinates.
 * @param end End point in world coordinates.
 * @param options Optional snapping constraint and stroke width.
 * @returns Deterministic world-space stroke points.
 */
export function buildGeometricShapePoints(
  kind: CanvasShapeKind,
  start: CanvasShapePoint,
  end: CanvasShapePoint,
  options: BuildShapeOptions = {},
): readonly CanvasStrokePoint[] {
  return buildGeometricShape(kind, start, end, options).points;
}

/**
 * Lightweight heuristic recognizer used by optional freehand hold-to-snap.
 *
 * Recognizes straight lines, ellipses/circles, and axis-aligned rectangles
 * when a freehand stroke closely approximates one of them.
 *
 * Time complexity: `O(N)` for `N` stroke points. Space complexity: `O(1)`.
 *
 * @param points Raw world-space stroke points.
 * @returns Recognized shape parameters, or `null` when no primitive matches.
 */
export function recognizeFreehandShape(
  points: readonly CanvasStrokePoint[],
): RecognizedFreehandShape | null {
  if (points.length < 6) {
    return null;
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) {
    return null;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let pathLength = 0;
  for (let index = 0; index < points.length; index += 1) {
    const pt = points[index];
    if (pt === undefined) {
      continue;
    }
    minX = Math.min(minX, pt[0]);
    minY = Math.min(minY, pt[1]);
    maxX = Math.max(maxX, pt[0]);
    maxY = Math.max(maxY, pt[1]);
    if (index > 0) {
      const prev = points[index - 1];
      if (prev !== undefined) {
        pathLength += Math.hypot(pt[0] - prev[0], pt[1] - prev[1]);
      }
    }
  }

  const width = maxX - minX;
  const height = maxY - minY;
  const diag = Math.hypot(width, height);
  if (diag < 24) {
    return null;
  }

  const chord = Math.hypot(last[0] - first[0], last[1] - first[1]);
  if (chord >= 24 && pathLength / chord <= 1.12) {
    let maxDev = 0;
    for (const pt of points) {
      maxDev = Math.max(
        maxDev,
        pointToSegmentDistance(
          pt[0],
          pt[1],
          first[0],
          first[1],
          last[0],
          last[1],
        ),
      );
    }
    if (maxDev <= Math.max(6, chord * 0.06)) {
      return {
        kind: "line",
        start: { x: roundCoord(first[0]), y: roundCoord(first[1]) },
        end: { x: roundCoord(last[0]), y: roundCoord(last[1]) },
      };
    }
  }

  // Closed shape classification requires near-closed start/end and full perimeter.
  if (chord > Math.max(24, diag * 0.25) || pathLength < diag * 2.0) {
    return null;
  }

  const rx = width / 2;
  const ry = height / 2;
  if (rx >= 8 && ry >= 8) {
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    let sumErr = 0;
    let maxErr = 0;
    for (const pt of points) {
      const norm = Math.hypot((pt[0] - cx) / rx, (pt[1] - cy) / ry);
      const err = Math.abs(norm - 1);
      sumErr += err;
      maxErr = Math.max(maxErr, err);
    }
    const meanErr = sumErr / points.length;
    if (meanErr <= 0.14 && maxErr <= 0.28) {
      const isCircle = Math.abs(rx - ry) / Math.max(rx, ry) <= 0.15;
      const finalRx = isCircle ? (rx + ry) / 2 : rx;
      const finalRy = isCircle ? (rx + ry) / 2 : ry;
      return {
        kind: "ellipse",
        start: { x: roundCoord(cx - finalRx), y: roundCoord(cy - finalRy) },
        end: { x: roundCoord(cx + finalRx), y: roundCoord(cy + finalRy) },
      };
    }
  }

  const minSide = Math.min(width, height);
  if (minSide >= 12) {
    const edgeTol = Math.max(5, minSide * 0.08);
    const maxTol = Math.max(12, minSide * 0.18);
    let sumDist = 0;
    let maxDist = 0;
    let hitLeft = false;
    let hitRight = false;
    let hitTop = false;
    let hitBottom = false;
    for (const pt of points) {
      const dLeft = Math.abs(pt[0] - minX);
      const dRight = Math.abs(pt[0] - maxX);
      const dTop = Math.abs(pt[1] - minY);
      const dBottom = Math.abs(pt[1] - maxY);
      const nearest = Math.min(dLeft, dRight, dTop, dBottom);
      sumDist += nearest;
      maxDist = Math.max(maxDist, nearest);
      if (dLeft <= edgeTol) hitLeft = true;
      if (dRight <= edgeTol) hitRight = true;
      if (dTop <= edgeTol) hitTop = true;
      if (dBottom <= edgeTol) hitBottom = true;
    }
    const meanDist = sumDist / points.length;
    if (
      hitLeft &&
      hitRight &&
      hitTop &&
      hitBottom &&
      meanDist <= edgeTol &&
      maxDist <= maxTol
    ) {
      return {
        kind: "rectangle",
        start: { x: roundCoord(minX), y: roundCoord(minY) },
        end: { x: roundCoord(maxX), y: roundCoord(maxY) },
      };
    }
  }

  return null;
}
