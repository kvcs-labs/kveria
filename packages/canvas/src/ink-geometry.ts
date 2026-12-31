import type {
  CanvasBounds,
  CanvasLayer,
  CanvasStroke,
  CanvasStrokePoint,
} from "./types.ts";

/** World-space point used by hit-testing and lasso geometry. */
export interface CanvasWorldPoint {
  readonly x: number;
  readonly y: number;
}

/** Computes world bounds for raw stroke points padded by half stroke width. */
export function computeStrokeBounds(
  points: readonly CanvasStrokePoint[],
  padding = 0,
): CanvasBounds {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
  }
  const pad = Math.max(0, finiteOrZero(padding));
  const paddedMinX = minX - pad;
  const paddedMinY = minY - pad;
  const paddedMaxX = maxX + pad;
  const paddedMaxY = maxY + pad;
  return {
    minX: paddedMinX,
    minY: paddedMinY,
    maxX: paddedMaxX,
    maxY: paddedMaxY,
    width: paddedMaxX - paddedMinX,
    height: paddedMaxY - paddedMinY,
  };
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/**
 * Minimum Euclidean distance from a point to a line segment.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 */
export function pointToSegmentDistance(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= 1e-12) {
    return Math.hypot(px - x1, py - y1);
  }
  const t = Math.max(
    0,
    Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSquared),
  );
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/**
 * Returns the minimum distance from a world point to a stroke polyline.
 *
 * Time complexity: `O(N)` for `N` points. Space complexity: `O(1)`.
 */
export function distanceToStrokePolyline(
  stroke: Pick<CanvasStroke, "points">,
  point: CanvasWorldPoint,
): number {
  const points = stroke.points;
  if (points.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  if (points.length === 1) {
    const only = points[0];
    return only === undefined
      ? Number.POSITIVE_INFINITY
      : Math.hypot(point.x - only[0], point.y - only[1]);
  }
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (a === undefined || b === undefined) {
      continue;
    }
    best = Math.min(
      best,
      pointToSegmentDistance(point.x, point.y, a[0], a[1], b[0], b[1]),
    );
  }
  return best;
}

/**
 * Hit-tests one stroke against a world point using bounds prefilter and
 * polyline distance. Effective hit radius includes half the stroke width.
 *
 * Time complexity: `O(N)` worst case, `O(1)` when bounds reject.
 */
export function hitTestStroke(
  stroke: Pick<CanvasStroke, "points" | "width">,
  point: CanvasWorldPoint,
  tolerance = 0,
): boolean {
  const halfWidth = Math.max(0.5, stroke.width / 2);
  const radius = Math.max(0, finiteOrZero(tolerance)) + halfWidth;
  const bounds = computeStrokeBounds(stroke.points, radius);
  if (
    point.x < bounds.minX ||
    point.x > bounds.maxX ||
    point.y < bounds.minY ||
    point.y > bounds.maxY
  ) {
    return false;
  }
  return distanceToStrokePolyline(stroke, point) <= radius;
}

/**
 * Returns the topmost stroke containing a world point, searching from the end
 * of the array (draw order) backward.
 *
 * Time complexity: `O(S * N)` worst case. Space complexity: `O(1)`.
 */
export function hitTestInkAtPoint(
  strokes: readonly CanvasStroke[],
  point: CanvasWorldPoint,
  tolerance = 0,
  options: { readonly skipIds?: ReadonlySet<string> } = {},
): CanvasStroke | null {
  for (let index = strokes.length - 1; index >= 0; index -= 1) {
    const stroke = strokes[index];
    if (stroke === undefined || options.skipIds?.has(stroke.id) === true) {
      continue;
    }
    if (hitTestStroke(stroke, point, tolerance)) {
      return stroke;
    }
  }
  return null;
}

/** Returns true when a point lies inside or on the boundary of a polygon. */
export function pointInPolygon(
  point: CanvasWorldPoint,
  polygon: readonly CanvasWorldPoint[],
): boolean {
  if (polygon.length < 3) {
    return false;
  }
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (pi === undefined || pj === undefined) {
      continue;
    }
    if (
      pointToSegmentDistance(point.x, point.y, pj.x, pj.y, pi.x, pi.y) <= 1e-6
    ) {
      return true;
    }
    const intersects =
      pi.y > point.y !== pj.y > point.y &&
      point.x <
        ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y || 1e-12) + pi.x;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

function orientation(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): number {
  const value = (by - ay) * (cx - bx) - (bx - ax) * (cy - by);
  if (Math.abs(value) <= 1e-9) {
    return 0;
  }
  return value > 0 ? 1 : 2;
}

function onSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  return (
    bx <= Math.max(ax, cx) &&
    bx >= Math.min(ax, cx) &&
    by <= Math.max(ay, cy) &&
    by >= Math.min(ay, cy)
  );
}

/** Returns true when two closed line segments intersect or touch. */
export function segmentsIntersect(
  a: CanvasWorldPoint,
  b: CanvasWorldPoint,
  c: CanvasWorldPoint,
  d: CanvasWorldPoint,
): boolean {
  const o1 = orientation(a.x, a.y, b.x, b.y, c.x, c.y);
  const o2 = orientation(a.x, a.y, b.x, b.y, d.x, d.y);
  const o3 = orientation(c.x, c.y, d.x, d.y, a.x, a.y);
  const o4 = orientation(c.x, c.y, d.x, d.y, b.x, b.y);
  if (o1 !== o2 && o3 !== o4) {
    return true;
  }
  if (o1 === 0 && onSegment(a.x, a.y, c.x, c.y, b.x, b.y)) {
    return true;
  }
  if (o2 === 0 && onSegment(a.x, a.y, d.x, d.y, b.x, b.y)) {
    return true;
  }
  if (o3 === 0 && onSegment(c.x, c.y, a.x, a.y, d.x, d.y)) {
    return true;
  }
  if (o4 === 0 && onSegment(c.x, c.y, b.x, b.y, d.x, d.y)) {
    return true;
  }
  return false;
}

function segmentIntersectsPolygonEdge(
  a: CanvasWorldPoint,
  b: CanvasWorldPoint,
  polygon: readonly CanvasWorldPoint[],
): boolean {
  for (let index = 0; index < polygon.length; index += 1) {
    const c = polygon[index];
    const d = polygon[(index + 1) % polygon.length];
    if (c === undefined || d === undefined) {
      continue;
    }
    if (segmentsIntersect(a, b, c, d)) {
      return true;
    }
  }
  return false;
}

/**
 * Determines whether a stroke polyline intersects or is contained within a
 * lasso polygon. Strokes with any vertex inside or any segment crossing the
 * polygon boundary are selected.
 *
 * Time complexity: `O(N * M)` for `N` stroke points and `M` polygon vertices.
 */
export function strokeIntersectsLasso(
  stroke: Pick<CanvasStroke, "points">,
  polygon: readonly CanvasWorldPoint[],
): boolean {
  if (polygon.length < 3 || stroke.points.length === 0) {
    return false;
  }
  const first = stroke.points[0];
  if (first === undefined) {
    return false;
  }
  if (pointInPolygon({ x: first[0], y: first[1] }, polygon)) {
    return true;
  }
  for (let index = 0; index < stroke.points.length; index += 1) {
    const current = stroke.points[index];
    if (current === undefined) {
      continue;
    }
    const currentPoint = { x: current[0], y: current[1] };
    if (pointInPolygon(currentPoint, polygon)) {
      return true;
    }
    const next = stroke.points[index + 1];
    if (next !== undefined) {
      const nextPoint = { x: next[0], y: next[1] };
      if (segmentIntersectsPolygonEdge(currentPoint, nextPoint, polygon)) {
        return true;
      }
    }
  }
  // Single point outside polygon but polygon inside? not needed.
  return false;
}

/** Returns all strokes that intersect/are contained by a lasso polygon. */
export function strokesInLasso(
  strokes: readonly CanvasStroke[],
  polygon: readonly CanvasWorldPoint[],
  options: { readonly skipIds?: ReadonlySet<string> } = {},
): CanvasStroke[] {
  const out: CanvasStroke[] = [];
  for (const stroke of strokes) {
    if (options.skipIds?.has(stroke.id) === true) {
      continue;
    }
    if (strokeIntersectsLasso(stroke, polygon)) {
      out.push(stroke);
    }
  }
  return out;
}

/** Translates raw stroke points by a world-space delta. */
export function translateStrokePoints(
  points: readonly CanvasStrokePoint[],
  dx: number,
  dy: number,
): CanvasStrokePoint[] {
  const safeDx = finiteOrZero(dx);
  const safeDy = finiteOrZero(dy);
  return points.map((point) =>
    point.length >= 3
      ? [point[0] + safeDx, point[1] + safeDy, point[2]]
      : [point[0] + safeDx, point[1] + safeDy],
  );
}

/** Returns layers sorted deterministically by ascending order then id. */
export function sortLayersInDrawOrder(
  layers: readonly CanvasLayer[],
): CanvasLayer[] {
  return [...layers].sort((left, right) => {
    if (left.order !== right.order) {
      return left.order - right.order;
    }
    return left.id.localeCompare(right.id);
  });
}

/** Returns true when a point lies within a stroke's axis-aligned bounds. */
export function boundsContainPoint(
  bounds: CanvasBounds,
  point: CanvasWorldPoint,
  margin = 0,
): boolean {
  const pad = Math.max(0, finiteOrZero(margin));
  return (
    point.x >= bounds.minX - pad &&
    point.x <= bounds.maxX + pad &&
    point.y >= bounds.minY - pad &&
    point.y <= bounds.maxY + pad
  );
}

/** Eraser behavior mode: remove whole strokes or split intersected segments. */
export type CanvasEraserMode = "object" | "split";

/** Result of splitting a stroke point sequence with a circular eraser. */
export interface SplitStrokeResult {
  /** Whether the eraser circle intersected and modified the stroke. */
  readonly hit: boolean;
  /** Surviving sub-stroke point sequences (`0..N`). */
  readonly fragments: readonly (readonly CanvasStrokePoint[])[];
}

/** Result of splitting a persisted {@link CanvasStroke} with a circular eraser. */
export interface SplitCanvasStrokeResult {
  /** Whether the eraser circle intersected and modified the stroke. */
  readonly hit: boolean;
  /** Replacement strokes preserving style, layer, metadata, and extensions. */
  readonly replacements: readonly CanvasStroke[];
}

function roundCoord(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function pointsClose(a: CanvasStrokePoint, b: CanvasStrokePoint): boolean {
  return Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-4;
}

function lerpStrokePoint(
  a: CanvasStrokePoint,
  b: CanvasStrokePoint,
  t: number,
): CanvasStrokePoint {
  const safeT = Math.max(0, Math.min(1, t));
  const x = roundCoord(a[0] + (b[0] - a[0]) * safeT);
  const y = roundCoord(a[1] + (b[1] - a[1]) * safeT);
  const pa = a[2];
  const pb = b[2];
  if (
    typeof pa === "number" &&
    Number.isFinite(pa) &&
    typeof pb === "number" &&
    Number.isFinite(pb)
  ) {
    const p = roundCoord(Math.max(0, Math.min(1, pa + (pb - pa) * safeT)));
    return [x, y, p];
  }
  return [x, y];
}

function pushUniquePoint(
  fragment: CanvasStrokePoint[],
  point: CanvasStrokePoint,
): void {
  const last = fragment[fragment.length - 1];
  if (last === undefined || !pointsClose(last, point)) {
    fragment.push(point);
  }
}

function polylineLength(points: readonly CanvasStrokePoint[]): number {
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (a !== undefined && b !== undefined) {
      total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  }
  return total;
}

/**
 * Splits a raw stroke polyline by subtracting a circular eraser footprint.
 *
 * Uses exact segment-circle intersection (`|A + t(B - A) - C|^2 = r^2`) and
 * linearly interpolates optional pressure values at cut boundaries.
 *
 * Time complexity: `O(N)` for `N` stroke points. Space complexity: `O(N)`.
 *
 * @param points Raw world-space stroke points.
 * @param width Persisted stroke base width in world units.
 * @param center Eraser circle center in world coordinates.
 * @param eraserRadius Eraser radius in world coordinates.
 * @returns Whether the stroke was hit and its surviving fragments.
 */
export function splitStrokePointsByCircle(
  points: readonly CanvasStrokePoint[],
  width: number,
  center: CanvasWorldPoint,
  eraserRadius: number,
): SplitStrokeResult {
  if (points.length === 0) {
    return { hit: false, fragments: [] };
  }
  const radius =
    Math.max(0.5, finiteOrZero(eraserRadius)) +
    Math.max(0.5, finiteOrZero(width) / 2);
  const bounds = computeStrokeBounds(points, radius);
  if (
    center.x < bounds.minX ||
    center.x > bounds.maxX ||
    center.y < bounds.minY ||
    center.y > bounds.maxY
  ) {
    return { hit: false, fragments: [points] };
  }
  if (points.length === 1) {
    const only = points[0];
    if (only === undefined) {
      return { hit: false, fragments: [] };
    }
    const inside = Math.hypot(only[0] - center.x, only[1] - center.y) <= radius;
    return inside
      ? { hit: true, fragments: [] }
      : { hit: false, fragments: [points] };
  }

  let hit = false;
  const rawFragments: CanvasStrokePoint[][] = [];
  let current: CanvasStrokePoint[] = [];
  const flushCurrent = (): void => {
    if (current.length > 0) {
      rawFragments.push(current);
      current = [];
    }
  };

  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (a === undefined || b === undefined) {
      continue;
    }
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const fx = a[0] - center.x;
    const fy = a[1] - center.y;
    const quadA = dx * dx + dy * dy;
    const quadB = 2 * (fx * dx + fy * dy);
    const quadC = fx * fx + fy * fy - radius * radius;

    if (quadA <= 1e-12) {
      if (quadC <= 0) {
        hit = true;
        flushCurrent();
      } else {
        pushUniquePoint(current, a);
      }
      continue;
    }

    const disc = quadB * quadB - 4 * quadA * quadC;
    if (disc < 0) {
      pushUniquePoint(current, a);
      pushUniquePoint(current, b);
      continue;
    }

    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-quadB - sqrtDisc) / (2 * quadA);
    const t2 = (-quadB + sqrtDisc) / (2 * quadA);
    const enter = Math.max(0, t1);
    const exit = Math.min(1, t2);
    if (exit <= 0 || enter >= 1 || (exit - enter <= 1e-9 && quadC > 0)) {
      pushUniquePoint(current, a);
      pushUniquePoint(current, b);
      continue;
    }

    hit = true;
    if (enter > 1e-6) {
      pushUniquePoint(current, a);
      pushUniquePoint(current, lerpStrokePoint(a, b, enter));
    }
    flushCurrent();
    if (exit < 1 - 1e-6) {
      pushUniquePoint(current, lerpStrokePoint(a, b, exit));
      pushUniquePoint(current, b);
    }
  }
  flushCurrent();

  if (!hit) {
    return { hit: false, fragments: [points] };
  }

  const validFragments: CanvasStrokePoint[][] = [];
  for (const fragment of rawFragments) {
    if (fragment.length >= 2 && polylineLength(fragment) >= 0.5) {
      validFragments.push(fragment);
    }
  }
  return { hit: true, fragments: validFragments };
}

/**
 * Splits a persisted {@link CanvasStroke} against a circular eraser, preserving
 * layer, tool, color, width, opacity, target, anchor, and extensions on every
 * surviving fragment.
 *
 * Time complexity: `O(N)` for `N` points. Space complexity: `O(N)`.
 *
 * @param stroke Source stroke to test and split.
 * @param center Eraser circle center in world coordinates.
 * @param eraserRadius Eraser radius in world coordinates.
 * @param allocateId Factory returning unique IDs for newly created fragments.
 * @returns Whether the stroke was hit and its replacement stroke list.
 */
export function splitCanvasStrokeByCircle(
  stroke: CanvasStroke,
  center: CanvasWorldPoint,
  eraserRadius: number,
  allocateId: () => string,
): SplitCanvasStrokeResult {
  const result = splitStrokePointsByCircle(
    stroke.points,
    stroke.width,
    center,
    eraserRadius,
  );
  if (!result.hit) {
    return { hit: false, replacements: [stroke] };
  }
  const replacements: CanvasStroke[] = result.fragments.map((points) => ({
    ...stroke,
    id: allocateId(),
    points,
  }));
  return { hit: true, replacements };
}

/**
 * Linearly samples eraser centers between two consecutive pointer samples so
 * fast stylus swipes do not skip over thin strokes.
 *
 * Time complexity: `O(K)` where `K <= maxSteps`. Space complexity: `O(K)`.
 *
 * @param from Previous world-space eraser center, or `null` for stroke start.
 * @param to Current world-space eraser center.
 * @param stepSize Maximum spacing between consecutive samples in world units.
 * @param maxSteps Hard cap on emitted samples per move event (defaults to `64`).
 * @returns Ordered list of sample centers ending at `to`.
 */
export function sampleEraserPath(
  from: CanvasWorldPoint | null,
  to: CanvasWorldPoint,
  stepSize: number,
  maxSteps = 64,
): readonly CanvasWorldPoint[] {
  if (from === null) {
    return [to];
  }
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  const safeStep = Math.max(1, finiteOrZero(stepSize));
  if (dist <= safeStep) {
    return [to];
  }
  const steps = Math.min(Math.max(1, maxSteps), Math.ceil(dist / safeStep));
  const samples: CanvasWorldPoint[] = [];
  for (let index = 1; index <= steps; index += 1) {
    const t = index / steps;
    samples.push({ x: from.x + dx * t, y: from.y + dy * t });
  }
  return samples;
}

/** 2D affine scale + rotation transform centered at `(originX, originY)`. */
export interface CanvasStrokeTransform {
  readonly originX: number;
  readonly originY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotationRad: number;
}

/** Interactive handle identifiers on an Ink selection bounding box. */
export type InkTransformHandleKind = "nw" | "ne" | "se" | "sw" | "rotate";

function clampScaleFactor(value: number): number {
  if (!Number.isFinite(value) || value === 0) {
    return 1;
  }
  const sign = value < 0 ? -1 : 1;
  return sign * Math.max(0.05, Math.min(20, Math.abs(value)));
}

/**
 * Applies scale and rotation around `(originX, originY)` to raw stroke points
 * while preserving optional per-point pressure values.
 *
 * Time complexity: `O(N)` for `N` points. Space complexity: `O(N)`.
 *
 * @param points Source raw stroke points.
 * @param transform Affine scale + rotation descriptor.
 * @returns Transformed stroke points rounded to 3 decimal places.
 */
export function transformStrokePoints(
  points: readonly CanvasStrokePoint[],
  transform: CanvasStrokeTransform,
): CanvasStrokePoint[] {
  const ox = finiteOrZero(transform.originX);
  const oy = finiteOrZero(transform.originY);
  const sx = clampScaleFactor(transform.scaleX);
  const sy = clampScaleFactor(transform.scaleY);
  const angle = Number.isFinite(transform.rotationRad)
    ? transform.rotationRad
    : 0;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return points.map((point) => {
    const dx = (point[0] - ox) * sx;
    const dy = (point[1] - oy) * sy;
    const rx = roundCoord(ox + dx * cos - dy * sin);
    const ry = roundCoord(oy + dx * sin + dy * cos);
    return point.length >= 3 && point[2] !== undefined
      ? [rx, ry, point[2]]
      : [rx, ry];
  });
}

/**
 * Computes the union axis-aligned bounding box of one or more strokes padded
 * by half stroke width plus an optional visual margin.
 *
 * Time complexity: `O(sum N_i)`. Space complexity: `O(1)`.
 *
 * @param strokes Selected strokes to enclose.
 * @param margin Extra padding in world units (defaults to `4`).
 * @returns Combined bounds, or `null` when `strokes` is empty.
 */
export function computeCombinedStrokesBounds(
  strokes: readonly Pick<CanvasStroke, "points" | "width">[],
  margin = 4,
): CanvasBounds | null {
  if (strokes.length === 0) {
    return null;
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const stroke of strokes) {
    if (stroke.points.length === 0) {
      continue;
    }
    const bounds = computeStrokeBounds(
      stroke.points,
      Math.max(0.5, stroke.width / 2) + Math.max(0, finiteOrZero(margin)),
    );
    minX = Math.min(minX, bounds.minX);
    minY = Math.min(minY, bounds.minY);
    maxX = Math.max(maxX, bounds.maxX);
    maxY = Math.max(maxY, bounds.maxY);
  }
  if (!Number.isFinite(minX)) {
    return null;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/**
 * Computes world-space centers for the 4 corner scale handles and the top
 * rotation handle of an Ink selection bounding box.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param bounds Combined selection bounding box in world coordinates.
 * @param zoom Active viewport zoom factor.
 * @returns Map of handle kinds to world coordinates.
 */
export function computeInkSelectionHandles(
  bounds: CanvasBounds,
  zoom: number,
): Readonly<Record<InkTransformHandleKind, CanvasWorldPoint>> {
  const safeZoom = Math.max(0.1, finiteOrZero(zoom) || 1);
  return {
    nw: { x: bounds.minX, y: bounds.minY },
    ne: { x: bounds.maxX, y: bounds.minY },
    se: { x: bounds.maxX, y: bounds.maxY },
    sw: { x: bounds.minX, y: bounds.maxY },
    rotate: {
      x: (bounds.minX + bounds.maxX) / 2,
      y: bounds.minY - 24 / safeZoom,
    },
  };
}

/**
 * Hit-tests a world point against the interactive transform handles of an Ink
 * selection bounding box.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param bounds Combined selection bounding box in world coordinates.
 * @param worldPoint Pointer position in world coordinates.
 * @param zoom Active viewport zoom factor.
 * @param hitRadiusPx Screen-space hit radius in CSS pixels (defaults to `10`).
 * @returns Matched handle kind, or `null` when none is hit.
 */
export function hitTestInkSelectionHandle(
  bounds: CanvasBounds,
  worldPoint: CanvasWorldPoint,
  zoom: number,
  hitRadiusPx = 10,
): InkTransformHandleKind | null {
  const safeZoom = Math.max(0.1, finiteOrZero(zoom) || 1);
  const tolerance = Math.max(4, hitRadiusPx) / safeZoom;
  const handles = computeInkSelectionHandles(bounds, safeZoom);
  const order: readonly InkTransformHandleKind[] = [
    "rotate",
    "nw",
    "ne",
    "se",
    "sw",
  ];
  for (const kind of order) {
    const pt = handles[kind];
    if (Math.hypot(worldPoint.x - pt.x, worldPoint.y - pt.y) <= tolerance) {
      return kind;
    }
  }
  return null;
}
