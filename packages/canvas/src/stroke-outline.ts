import getStroke from "perfect-freehand";
import { readCanvasBrushExtension } from "./brush-presets.ts";
import { CANVAS_LIMITS } from "./limits.ts";
import type {
  CanvasBounds,
  CanvasOutlinePoint,
  CanvasStroke,
  CanvasStrokePoint,
} from "./types.ts";
import { CanvasDocumentError } from "./types.ts";

/** Pressure handling strategy for {@link computeStrokeOutline}. */
export type StrokePressureMode = "auto" | "real" | "simulate";

/** Options accepted by {@link computeStrokeOutline}. */
export interface StrokeOutlineOptions {
  /** Outline base diameter in world/CSS pixels. Defaults to `8`. */
  readonly size?: number;
  /** Pressure thinning amount. Defaults to `0.5`. */
  readonly thinning?: number;
  /** Edge smoothing amount. Defaults to `0.5`. */
  readonly smoothing?: number;
  /** Streamline amount. Defaults to `0.5`. */
  readonly streamline?: number;
  /**
   * Pressure mode. `auto` uses real pressure only when every point carries a
   * finite pressure value; otherwise Perfect Freehand simulates pressure from
   * input velocity. Defaults to `auto`.
   */
  readonly pressureMode?: StrokePressureMode;
  /** Whether this is a finished stroke. Defaults to `true`. */
  readonly last?: boolean;
  /** Optional RDP simplification tolerance in world units before outlining. */
  readonly simplifyTolerance?: number;
  /** Optional maximum input point count; defaults to the schema limit. */
  readonly maxPoints?: number;
}

/** Deterministic outline result with derived bounds. */
export interface StrokeOutlineResult {
  /** Closed vector outline polygon in world coordinates. */
  readonly outline: readonly CanvasOutlinePoint[];
  /** Axis-aligned bounds of the outline polygon. */
  readonly bounds: CanvasBounds;
  /** Input point count after deterministic simplification. */
  readonly pointCount: number;
  /** Whether a dot fallback was generated for a single unique point. */
  readonly dotFallback: boolean;
}

const DEFAULT_STROKE_OPTIONS = {
  size: 8,
  thinning: 0.5,
  smoothing: 0.5,
  streamline: 0.5,
  last: true,
} as const;

function finiteOrDefault(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function hasPressure(point: CanvasStrokePoint): boolean {
  return (
    point.length >= 3 &&
    typeof point[2] === "number" &&
    Number.isFinite(point[2])
  );
}

function pointsEqual(a: CanvasStrokePoint, b: CanvasStrokePoint): boolean {
  return (
    Math.abs(a[0] - b[0]) <= 1e-6 &&
    Math.abs(a[1] - b[1]) <= 1e-6 &&
    (a[2] ?? b[2] ?? 0) === (b[2] ?? a[2] ?? 0)
  );
}

function validateInputPoints(
  points: readonly CanvasStrokePoint[],
  maxPoints: number,
): void {
  if (!Array.isArray(points)) {
    throw new CanvasDocumentError(
      "INVALID_STROKE",
      "Stroke points must be an array.",
    );
  }
  if (points.length > maxPoints) {
    throw new CanvasDocumentError(
      "LIMIT_EXCEEDED",
      `Stroke exceeds ${maxPoints} points.`,
    );
  }
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (
      point === undefined ||
      !Array.isArray(point) ||
      point.length < 2 ||
      point.length > 3 ||
      !Number.isFinite(point[0]) ||
      !Number.isFinite(point[1]) ||
      (point.length === 3 &&
        (typeof point[2] !== "number" ||
          !Number.isFinite(point[2]) ||
          point[2] < 0 ||
          point[2] > 1)) ||
      Math.abs(point[0]) > CANVAS_LIMITS.maxCoordinate ||
      Math.abs(point[1]) > CANVAS_LIMITS.maxCoordinate
    ) {
      throw new CanvasDocumentError(
        "INVALID_COORDINATE",
        `Stroke point ${index} must contain finite world coordinates and optional pressure in [0, 1].`,
      );
    }
  }
}

/** Deduplicates consecutive identical points deterministically. */
export function dedupeStrokePoints(
  points: readonly CanvasStrokePoint[],
): CanvasStrokePoint[] {
  const out: CanvasStrokePoint[] = [];
  for (const point of points) {
    const previous = out[out.length - 1];
    if (previous === undefined || !pointsEqual(previous, point)) {
      out.push(point);
    }
  }
  return out;
}

function perpendicularDistance(
  point: CanvasStrokePoint,
  start: CanvasStrokePoint,
  end: CanvasStrokePoint,
): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= 1e-12) {
    return Math.hypot(point[0] - start[0], point[1] - start[1]);
  }
  const t = clamp(
    ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared,
    0,
    1,
  );
  return Math.hypot(
    point[0] - (start[0] + t * dx),
    point[1] - (start[1] + t * dy),
  );
}

function rdp(
  points: readonly CanvasStrokePoint[],
  first: number,
  last: number,
  tolerance: number,
  keep: Uint8Array,
): void {
  if (last <= first + 1) {
    return;
  }
  let maxDistance = 0;
  let maxIndex = -1;
  const start = points[first];
  const end = points[last];
  if (start === undefined || end === undefined) {
    return;
  }
  for (let index = first + 1; index < last; index += 1) {
    const point = points[index];
    if (point === undefined) {
      continue;
    }
    const distance = perpendicularDistance(point, start, end);
    if (distance > maxDistance) {
      maxDistance = distance;
      maxIndex = index;
    }
  }
  if (maxIndex >= 0 && maxDistance > tolerance) {
    keep[maxIndex] = 1;
    rdp(points, first, maxIndex, tolerance, keep);
    rdp(points, maxIndex, last, tolerance, keep);
  }
}

/**
 * Deterministic Ramer-Douglas-Peucker polyline simplification preserving
 * original points (including pressure values) for retained vertices.
 *
 * Time complexity: `O(N log N)` average / `O(N^2)` worst case.
 * Space complexity: `O(N)`.
 *
 * @param points Input stroke points.
 * @param tolerance Maximum allowed deviation in world units (`<= 0` returns input copy).
 * @returns Simplified points retaining endpoints.
 */
export function simplifyStrokePoints(
  points: readonly CanvasStrokePoint[],
  tolerance: number,
): CanvasStrokePoint[] {
  if (!Number.isFinite(tolerance) || tolerance <= 0 || points.length <= 2) {
    return [...points];
  }
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  rdp(points, 0, points.length - 1, tolerance, keep);
  const out: CanvasStrokePoint[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (point !== undefined && keep[index] === 1) {
      out.push(point);
    }
  }
  return out;
}

/**
 * Computes axis-aligned bounds for an outline polygon or point list.
 *
 * @param outline Outline points.
 * @returns Bounds; zero-size bounds for empty input.
 */
export function computeOutlineBounds(
  outline: readonly CanvasOutlinePoint[],
): CanvasBounds {
  if (outline.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of outline) {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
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
 * Generates a deterministic circular dot polygon used for single-point strokes.
 *
 * @param point World-space point.
 * @param radius Dot radius.
 * @returns Closed polygon outline.
 */
export function buildDotOutline(
  point: CanvasStrokePoint,
  radius: number,
): CanvasOutlinePoint[] {
  const safeRadius = Math.max(0.1, Math.abs(radius));
  const segments = 16;
  const outline: CanvasOutlinePoint[] = [];
  for (let index = 0; index < segments; index += 1) {
    const angle = (index / segments) * Math.PI * 2;
    outline.push([
      roundCoord(point[0] + Math.cos(angle) * safeRadius),
      roundCoord(point[1] + Math.sin(angle) * safeRadius),
    ]);
  }
  return outline;
}

function computeOutlineInternal(
  points: readonly CanvasStrokePoint[],
  options: StrokeOutlineOptions,
  last: boolean,
): StrokeOutlineResult {
  const maxPoints = options.maxPoints ?? CANVAS_LIMITS.maxPointsPerStroke;
  validateInputPoints(points, maxPoints);
  if (points.length === 0) {
    return {
      outline: [],
      bounds: computeOutlineBounds([]),
      pointCount: 0,
      dotFallback: false,
    };
  }
  const deduped = dedupeStrokePoints(points);
  const simplified =
    options.simplifyTolerance !== undefined && options.simplifyTolerance > 0
      ? simplifyStrokePoints(deduped, options.simplifyTolerance)
      : deduped;
  const size = Math.max(
    CANVAS_LIMITS.minStrokeWidth,
    finiteOrDefault(options.size, DEFAULT_STROKE_OPTIONS.size),
  );
  if (simplified.length === 1) {
    const single = simplified[0];
    if (single === undefined) {
      return {
        outline: [],
        bounds: computeOutlineBounds([]),
        pointCount: 0,
        dotFallback: false,
      };
    }
    const pressure = hasPressure(single)
      ? clamp(single[2] as number, 0, 1)
      : 0.5;
    const radius = (size * (0.5 + 0.5 * pressure)) / 2;
    const outline = buildDotOutline(single, radius);
    return {
      outline,
      bounds: computeOutlineBounds(outline),
      pointCount: 1,
      dotFallback: true,
    };
  }
  const pressureMode = options.pressureMode ?? "auto";
  const allHavePressure = simplified.every(hasPressure);
  const useRealPressure =
    pressureMode === "real" || (pressureMode === "auto" && allHavePressure);
  const inputPoints = simplified.map((point) => {
    if (useRealPressure) {
      const pressure = hasPressure(point)
        ? clamp(point[2] as number, 0, 1)
        : 0.5;
      return [point[0], point[1], pressure] as [number, number, number];
    }
    return [point[0], point[1]] as [number, number];
  });
  const rawOutline = getStroke(inputPoints, {
    size,
    thinning: finiteOrDefault(
      options.thinning,
      DEFAULT_STROKE_OPTIONS.thinning,
    ),
    smoothing: finiteOrDefault(
      options.smoothing,
      DEFAULT_STROKE_OPTIONS.smoothing,
    ),
    streamline: finiteOrDefault(
      options.streamline,
      DEFAULT_STROKE_OPTIONS.streamline,
    ),
    simulatePressure: !useRealPressure,
    last: options.last ?? last,
  });
  const outline: CanvasOutlinePoint[] = [];
  for (const point of rawOutline) {
    if (
      Array.isArray(point) &&
      Number.isFinite(point[0]) &&
      Number.isFinite(point[1])
    ) {
      outline.push([roundCoord(point[0]), roundCoord(point[1])]);
    }
  }
  return {
    outline,
    bounds: computeOutlineBounds(outline),
    pointCount: simplified.length,
    dotFallback: false,
  };
}

/**
 * Thin replaceable wrapper around Perfect Freehand's `getStroke`.
 *
 * Raw persisted points are never modified; only a deterministic outline
 * polygon is derived at render/export time.
 *
 * Time complexity: `O(N)` in point count with fixed simplification tolerance.
 * Space complexity: `O(N)`.
 *
 * @param points Raw world-space stroke points (`[x, y]` or `[x, y, pressure]`).
 * @param options Outline style and pressure handling options.
 * @returns Deterministic outline polygon and derived bounds.
 */
export function computeStrokeOutlineDetailed(
  points: readonly CanvasStrokePoint[],
  options: StrokeOutlineOptions = {},
): StrokeOutlineResult {
  return computeOutlineInternal(points, options, true);
}

/**
 * Convenience wrapper returning only outline points for a stroke or point list.
 *
 * @param source Persisted stroke or raw point list.
 * @param options Outline style and pressure handling options.
 * @returns Closed vector outline polygon in world coordinates.
 */
export function computeStrokeOutline(
  source:
    | Pick<CanvasStroke, "points" | "width" | "tool">
    | readonly CanvasStrokePoint[],
  options: StrokeOutlineOptions = {},
): readonly CanvasOutlinePoint[] {
  const points = Array.isArray(source)
    ? (source as readonly CanvasStrokePoint[])
    : (source as Pick<CanvasStroke, "points" | "width" | "tool">).points;
  const isStrokeRecord =
    !Array.isArray(source) &&
    typeof source === "object" &&
    source !== null &&
    "width" in source;
  const defaultSize = isStrokeRecord
    ? (source as Pick<CanvasStroke, "width">).width
    : DEFAULT_STROKE_OPTIONS.size;
  const defaultThinning = isStrokeRecord
    ? (source as Pick<CanvasStroke, "tool">).tool === "highlighter"
      ? 0
      : 0.5
    : DEFAULT_STROKE_OPTIONS.thinning;
  return computeOutlineInternal(
    points,
    {
      ...options,
      size: options.size ?? defaultSize,
      thinning: options.thinning ?? defaultThinning,
    },
    true,
  ).outline;
}

/**
 * Computes deterministic outline for a persisted Ink stroke using its stored
 * width/tool style and pressure mode.
 *
 * @param stroke Persisted stroke record.
 * @param options Optional outline option overrides.
 * @returns Vector outline and bounds ready for rendering/export.
 */
export function computePersistedStrokeOutline(
  stroke: Pick<CanvasStroke, "points" | "width" | "tool"> & {
    readonly extensions?: CanvasStroke["extensions"];
  },
  options: StrokeOutlineOptions = {},
): StrokeOutlineResult {
  const brushExtension = readCanvasBrushExtension(stroke.extensions);
  return computeOutlineInternal(
    stroke.points,
    {
      thinning:
        brushExtension.thinning ?? (stroke.tool === "highlighter" ? 0 : 0.5),
      smoothing: brushExtension.smoothing ?? 0.5,
      streamline: brushExtension.streamline ?? 0.5,
      ...options,
      size: options.size ?? stroke.width,
    },
    true,
  );
}
