/**
 * Pure brush presets, bounds clamping, color conversion, and `kveria.brush`
 * extension readers for the Canvas inline brush toolbar.
 */
import type { CanvasSurfaceConfig, GraphConfigColor } from "@kveria/core";
import type { CanvasExtensionBag } from "./types.ts";

/** Ink tools backed by configurable freehand brush settings. */
export type CanvasInkBrushTool = "pen" | "highlighter";

/** Per-stroke outline shaping parameters persisted in `extensions["kveria.brush"]`. */
export interface CanvasBrushOutlineParams {
  /** Pressure thinning factor in `[0, 1]`. */
  readonly thinning?: number;
  /** Curve smoothing factor in `[0, 1]`. */
  readonly smoothing?: number;
  /** Input stabilizer (streamline) factor in `[0, 1]`. */
  readonly streamline?: number;
}

/** Complete runtime settings for a single freehand Ink brush tool. */
export interface CanvasInkBrushSettings {
  /** Theme token or concrete CSS color string. */
  readonly color: GraphConfigColor;
  /** Base brush diameter in world pixels. */
  readonly sizePx: number;
  /** Opacity multiplier in `[0.05, 1]`. */
  readonly opacity: number;
  /** Pressure thinning factor in `[0, 1]`. */
  readonly thinning: number;
  /** Curve smoothing factor in `[0, 1]`. */
  readonly smoothing: number;
  /** Input stabilizer (streamline) factor in `[0, 1]`. */
  readonly streamline: number;
}

/** Per-panel brush settings for Pen, Highlighter, and Eraser tools. */
export interface CanvasInkBrushState {
  readonly pen: CanvasInkBrushSettings;
  readonly highlighter: CanvasInkBrushSettings;
  readonly eraserSizePx: number;
}

/** Swatch descriptor rendered inside the inline brush toolbar. */
export interface CanvasBrushColorSwatch {
  /** Stable identifier used in test IDs and i18n lookup. */
  readonly id: string;
  /** Theme-safe color value persisted to strokes. */
  readonly value: GraphConfigColor;
  /** CSS color string used for preview dot rendering. */
  readonly previewCss: string;
}

/** Curated color swatches for the Pen brush. */
export const CANVAS_PEN_COLOR_SWATCHES: readonly CanvasBrushColorSwatch[] = [
  { id: "theme-ink", value: "token:text", previewCss: "var(--text-primary)" },
  { id: "accent", value: "token:accent", previewCss: "var(--accent)" },
  { id: "crimson", value: "#dc2626", previewCss: "#dc2626" },
  { id: "amber", value: "#d97706", previewCss: "#d97706" },
  { id: "emerald", value: "#059669", previewCss: "#059669" },
  { id: "cobalt", value: "#2563eb", previewCss: "#2563eb" },
  { id: "violet", value: "#7c3aed", previewCss: "#7c3aed" },
] as const;

/** Curated translucent color swatches for the Highlighter brush. */
export const CANVAS_HIGHLIGHTER_COLOR_SWATCHES: readonly CanvasBrushColorSwatch[] =
  [
    { id: "accent", value: "token:accent", previewCss: "var(--accent)" },
    { id: "yellow", value: "#facc15", previewCss: "#facc15" },
    { id: "lime", value: "#4ade80", previewCss: "#4ade80" },
    { id: "sky", value: "#38bdf8", previewCss: "#38bdf8" },
    { id: "pink", value: "#f472b6", previewCss: "#f472b6" },
    { id: "orange", value: "#fb923c", previewCss: "#fb923c" },
  ] as const;

/** Quick width preset chips for the Pen tool (world pixels). */
export const CANVAS_PEN_WIDTH_PRESETS = [1.5, 2, 4, 8, 14] as const;

/** Quick width preset chips for the Highlighter tool (world pixels). */
export const CANVAS_HIGHLIGHTER_WIDTH_PRESETS = [8, 14, 22, 32] as const;

/** Quick width preset chips for the Eraser tool (world pixels). */
export const CANVAS_ERASER_WIDTH_PRESETS = [10, 18, 32, 48] as const;

/** Default outline shaping parameters per freehand Ink tool. */
export const CANVAS_BRUSH_DEFAULT_OUTLINE = {
  pen: { thinning: 0.5, smoothing: 0.5, streamline: 0.5 },
  highlighter: { thinning: 0, smoothing: 0.5, streamline: 0.5 },
} as const;

const BRUSH_SIZE_LIMITS: Readonly<
  Record<
    CanvasInkBrushTool | "eraser",
    { readonly min: number; readonly max: number; readonly fallback: number }
  >
> = {
  pen: { min: 1, max: 32, fallback: 2 },
  highlighter: { min: 4, max: 64, fallback: 14 },
  eraser: { min: 4, max: 96, fallback: 18 },
};

const SHORT_HEX_RE = /^#([0-9a-f]{3})$/i;
const FULL_HEX_RE = /^#([0-9a-f]{6})$/i;
const RGB_RE = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;

/**
 * Clamps and rounds a brush diameter for the specified tool.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param value Candidate width in world pixels.
 * @param tool Target Ink tool (`pen`, `highlighter`, or `eraser`).
 * @returns Clamped finite width rounded to 0.5px (pen) or 1px (others).
 */
export function clampBrushSizePx(
  value: number,
  tool: CanvasInkBrushTool | "eraser",
): number {
  const bounds = BRUSH_SIZE_LIMITS[tool];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return bounds.fallback;
  }
  const clamped = Math.max(bounds.min, Math.min(bounds.max, value));
  return tool === "pen" ? Math.round(clamped * 2) / 2 : Math.round(clamped);
}

/**
 * Clamps brush opacity to `[0.05, 1]` rounded to two decimal places.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param value Candidate opacity value.
 * @returns Safe opacity value in `[0.05, 1]`.
 */
export function clampBrushOpacity(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 1;
  }
  const clamped = Math.max(0.05, Math.min(1, value));
  return Math.round(clamped * 100) / 100;
}

/**
 * Clamps a unit outline shaping parameter (`thinning`, `smoothing`, `streamline`)
 * to `[0, 1]` rounded to two decimal places.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param value Candidate parameter value.
 * @param fallback Fallback when `value` is not a finite number.
 * @returns Clamped finite parameter in `[0, 1]`.
 */
export function clampUnitBrushParam(value: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 100) / 100;
}

/**
 * Normalizes a `#rgb` or `#rrggbb` string to lowercase `#rrggbb`.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param value Raw color string.
 * @returns Normalized lowercase 6-digit hex color, or `null` if invalid.
 */
export function normalizeBrushHexColor(value: string): `#${string}` | null {
  const trimmed = value.trim();
  const shortMatch = SHORT_HEX_RE.exec(trimmed);
  if (shortMatch !== null && shortMatch[1] !== undefined) {
    const [r, g, b] = shortMatch[1].toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const fullMatch = FULL_HEX_RE.exec(trimmed);
  if (fullMatch !== null && fullMatch[1] !== undefined) {
    return `#${fullMatch[1].toLowerCase()}`;
  }
  return null;
}

function byteToHex(value: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(value)));
  return clamped.toString(16).padStart(2, "0");
}

/**
 * Converts a CSS hex or `rgb(r, g, b)` color into a `#rrggbb` value suitable
 * for `<input type="color">`.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param cssColor Resolved CSS color string.
 * @param fallback Fallback `#rrggbb` value when parsing fails.
 * @returns Valid `#rrggbb` color string.
 */
export function cssColorToHexInput(
  cssColor: string,
  fallback = "#1f2937",
): string {
  const normalizedHex = normalizeBrushHexColor(cssColor);
  if (normalizedHex !== null) {
    return normalizedHex;
  }
  const rgbMatch = RGB_RE.exec(cssColor.trim());
  if (rgbMatch !== null) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
    }
  }
  return fallback;
}

/**
 * Hydrates initial per-panel brush settings from resolved Canvas surface config.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param config Resolved Canvas surface configuration.
 * @returns Initialized runtime brush state for Pen, Highlighter, and Eraser.
 */
export function createInitialBrushState(
  config: CanvasSurfaceConfig,
): CanvasInkBrushState {
  const { pen, highlighter, eraser } = config.ink.brushes;
  return {
    pen: {
      color: pen.color,
      sizePx: clampBrushSizePx(pen.sizePx, "pen"),
      opacity: clampBrushOpacity(pen.opacity),
      ...CANVAS_BRUSH_DEFAULT_OUTLINE.pen,
    },
    highlighter: {
      color: highlighter.color,
      sizePx: clampBrushSizePx(highlighter.sizePx, "highlighter"),
      opacity: clampBrushOpacity(highlighter.opacity),
      ...CANVAS_BRUSH_DEFAULT_OUTLINE.highlighter,
    },
    eraserSizePx: clampBrushSizePx(eraser.sizePx, "eraser"),
  };
}

/**
 * Safely reads optional outline shaping parameters from
 * `stroke.extensions["kveria.brush"]`.
 *
 * Malformed bags or non-finite values are ignored without throwing.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param extensions Optional stroke extension bag.
 * @returns Extracted clamped outline parameters (`thinning`, `smoothing`, `streamline`).
 */
export function readCanvasBrushExtension(
  extensions?: CanvasExtensionBag,
): CanvasBrushOutlineParams {
  if (extensions === undefined || typeof extensions !== "object") {
    return {};
  }
  const raw = extensions["kveria.brush"];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const record = raw as Readonly<Record<string, unknown>>;
  const result: {
    thinning?: number;
    smoothing?: number;
    streamline?: number;
  } = {};
  if (typeof record.thinning === "number" && Number.isFinite(record.thinning)) {
    result.thinning = clampUnitBrushParam(record.thinning, 0.5);
  }
  if (
    typeof record.smoothing === "number" &&
    Number.isFinite(record.smoothing)
  ) {
    result.smoothing = clampUnitBrushParam(record.smoothing, 0.5);
  }
  if (
    typeof record.streamline === "number" &&
    Number.isFinite(record.streamline)
  ) {
    result.streamline = clampUnitBrushParam(record.streamline, 0.5);
  }
  return result;
}
