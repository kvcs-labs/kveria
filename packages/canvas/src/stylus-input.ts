/**
 * Pure pointer classification, pressure-curve shaping, tilt/twist telemetry,
 * and predicted-event helpers for stylus and drawing tablet input on the
 * hybrid Canvas panel.
 */
import type { CanvasExtensionBag } from "./types.ts";

/** Minimal pointer event fields inspected for stylus and panning heuristics. */
export interface CanvasPointerInput {
  /** Pointer device category (`"pen"`, `"touch"`, `"mouse"`, etc.). */
  readonly pointerType?: string;
  /** PointerEvent `button` index representing the button that changed state. */
  readonly button: number;
  /** PointerEvent `buttons` bitmask representing all currently pressed buttons. */
  readonly buttons?: number;
}

/** Configurable action triggered by the stylus secondary barrel button (`button === 2`). */
export type CanvasStylusBarrelAction = "pan" | "eraser" | "none";

/** Pressure response curve parameters applied to hardware pen pressure in `[0, 1]`. */
export interface CanvasPressureCurveConfig {
  /** Exponent applied to normalized pressure (`< 1` softer, `> 1` firmer). */
  readonly gamma: number;
  /** Output floor mapped from raw pressure `0`. */
  readonly minPressure: number;
  /** Output ceiling mapped from raw pressure `1`. */
  readonly maxPressure: number;
}

/** Default linear identity pressure curve. */
export const DEFAULT_CANVAS_PRESSURE_CURVE: CanvasPressureCurveConfig = {
  gamma: 1,
  minPressure: 0,
  maxPressure: 1,
};

/** Built-in pressure response curve presets. */
export const CANVAS_PRESSURE_CURVE_PRESETS = {
  soft: { gamma: 0.65, minPressure: 0.05, maxPressure: 1 },
  linear: { gamma: 1, minPressure: 0, maxPressure: 1 },
  firm: { gamma: 1.55, minPressure: 0, maxPressure: 1 },
} as const satisfies Readonly<Record<string, CanvasPressureCurveConfig>>;

/** Hardware orientation sample extracted from a stylus pointer event. */
export interface CanvasStylusSample {
  /** X-axis tilt in degrees `[-90, 90]`. */
  readonly tiltX: number;
  /** Y-axis tilt in degrees `[-90, 90]`. */
  readonly tiltY: number;
  /** Barrel rotation angle in degrees `[0, 359]`. */
  readonly twist: number;
}

/** Compact persisted stylus telemetry stored in `extensions["kveria.stylus"]`. */
export interface CanvasStylusTelemetry {
  /** Peak combined tilt magnitude in degrees `[0, 90]`. */
  readonly maxTiltDeg: number;
  /** Compact `[tiltX, tiltY, twist]` tuples (bounded and deterministically downsampled). */
  readonly samples: readonly (readonly [number, number, number])[];
}

const PEN_ERASER_BUTTON = 5;
const PEN_ERASER_BUTTONS_MASK = 32;
const MIDDLE_MOUSE_BUTTON = 1;
const SECONDARY_MOUSE_BUTTON = 2;
const SECONDARY_MOUSE_BUTTONS_MASK = 2;
const PRIMARY_MOUSE_BUTTON = 0;

const INTERACTIVE_SPACE_SELECTOR =
  "button, a, summary, [role='button'], [role='checkbox'], [role='switch'], [role='menuitem'], [role='option'], [role='tab']";

function roundTo(value: number, factor: number): number {
  return Math.round(value * factor) / factor;
}

function clampFinite(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

/**
 * Clamps and normalizes a pressure curve configuration patch.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param curve Optional partial pressure curve parameters.
 * @returns Validated pressure curve configuration.
 */
export function clampPressureCurve(
  curve?: Partial<CanvasPressureCurveConfig>,
): CanvasPressureCurveConfig {
  const gamma = roundTo(clampFinite(curve?.gamma, 0.3, 3, 1), 100);
  const minPressure = roundTo(clampFinite(curve?.minPressure, 0, 0.9, 0), 100);
  const maxFloor = Math.max(minPressure + 0.05, 0.1);
  const maxPressure = roundTo(
    clampFinite(curve?.maxPressure, maxFloor, 1, 1),
    100,
  );
  return { gamma, minPressure, maxPressure };
}

/**
 * Applies a response curve to a raw stylus pressure reading in `[0, 1]`.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param rawPressure Hardware pressure reading.
 * @param curve Pressure curve parameters (defaults to linear identity).
 * @returns Shaped pressure clamped to `[0, 1]` rounded to 3 decimal places.
 */
export function applyPressureCurve(
  rawPressure: number,
  curve: CanvasPressureCurveConfig = DEFAULT_CANVAS_PRESSURE_CURVE,
): number {
  const normalized = clampFinite(rawPressure, 0, 1, 0);
  const safeCurve = clampPressureCurve(curve);
  const shaped = Math.pow(normalized, safeCurve.gamma);
  const mapped =
    safeCurve.minPressure +
    (safeCurve.maxPressure - safeCurve.minPressure) * shaped;
  return roundTo(Math.max(0, Math.min(1, mapped)), 1000);
}

/**
 * Returns `true` when the pointer event represents a stylus eraser end
 * (`button === 5` or `buttons & 32`), or the secondary barrel button when
 * `barrelAction === "eraser"`.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param event Pointer event fields to inspect.
 * @param barrelAction Configured stylus secondary barrel button action.
 * @returns `true` if the event should erase Ink strokes.
 */
export function isPenEraserPointer(
  event: CanvasPointerInput,
  barrelAction: CanvasStylusBarrelAction = "pan",
): boolean {
  if (event.pointerType !== "pen") {
    return false;
  }
  if (
    event.button === PEN_ERASER_BUTTON ||
    ((event.buttons ?? 0) & PEN_ERASER_BUTTONS_MASK) !== 0
  ) {
    return true;
  }
  return (
    barrelAction === "eraser" &&
    (event.button === SECONDARY_MOUSE_BUTTON ||
      ((event.buttons ?? 0) & SECONDARY_MOUSE_BUTTONS_MASK) !== 0)
  );
}

/**
 * Returns `true` when the pointer down event should initiate temporary canvas
 * panning regardless of the active tool mode:
 * - middle mouse / auxiliary barrel button (`button === 1`),
 * - stylus secondary barrel button when `barrelAction === "pan"`, or
 * - Space-hold primary drag (`spacePanActive && button === 0 && !isPenEraserPointer`).
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param event Pointer event fields to inspect.
 * @param spacePanActive Whether the user is currently holding the Space pan modifier.
 * @param barrelAction Configured stylus secondary barrel button action.
 * @returns `true` if temporary panning should begin.
 */
export function isTempPanPointer(
  event: CanvasPointerInput,
  spacePanActive: boolean,
  barrelAction: CanvasStylusBarrelAction = "pan",
): boolean {
  if (event.button === MIDDLE_MOUSE_BUTTON) {
    return true;
  }
  if (
    event.pointerType === "pen" &&
    event.button === SECONDARY_MOUSE_BUTTON &&
    barrelAction === "pan"
  ) {
    return true;
  }
  return (
    spacePanActive &&
    event.button === PRIMARY_MOUSE_BUTTON &&
    !isPenEraserPointer(event, barrelAction)
  );
}

/**
 * Determines whether an Ink gesture should accept the given pointer device.
 * When `penOnly` is enabled (palm rejection), only `"pen"` pointers are accepted.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param event Pointer event fields containing `pointerType`.
 * @param penOnly Whether pen-only palm rejection mode is active.
 * @returns `true` if the pointer should be accepted for Ink input.
 */
export function shouldAcceptInkPointer(
  event: Pick<CanvasPointerInput, "pointerType">,
  penOnly: boolean,
): boolean {
  return !penOnly || event.pointerType === "pen";
}

/**
 * Returns `true` when the Space key event target is an editable field or an
 * interactive control that relies on Space for text input or activation.
 *
 * Time complexity: `O(d)` where `d` is DOM ancestor depth. Space complexity: `O(1)`.
 *
 * @param target Event target from a keyboard event.
 * @returns `true` when Space-hold panning must not hijack the key event.
 */
export function isInteractiveSpaceControl(target: EventTarget | null): boolean {
  if (typeof target !== "object" || target === null) {
    return false;
  }
  const element = target as {
    readonly tagName?: string;
    readonly isContentEditable?: boolean;
    readonly closest?: (selector: string) => Element | null;
  };
  if (element.isContentEditable === true) {
    return true;
  }
  if (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT"
  ) {
    return true;
  }
  if (typeof element.closest === "function") {
    return element.closest(INTERACTIVE_SPACE_SELECTOR) !== null;
  }
  return false;
}

/**
 * Extracts bounded tilt and twist angles from a stylus pointer event.
 *
 * Time complexity: `O(1)`. Space complexity: `O(1)`.
 *
 * @param event Pointer event carrying optional `tiltX`, `tiltY`, and `twist`.
 * @returns Clamped sample for `"pen"` pointers, or `null` otherwise.
 */
export function extractStylusSample(event: {
  readonly pointerType?: string;
  readonly tiltX?: number;
  readonly tiltY?: number;
  readonly twist?: number;
}): CanvasStylusSample | null {
  if (event.pointerType !== "pen") {
    return null;
  }
  return {
    tiltX: roundTo(clampFinite(event.tiltX, -90, 90, 0), 10),
    tiltY: roundTo(clampFinite(event.tiltY, -90, 90, 0), 10),
    twist: roundTo(clampFinite(event.twist, 0, 359, 0), 10),
  };
}

/**
 * Packs captured stylus samples into a compact extension payload for
 * `stroke.extensions["kveria.stylus"]`. Returns `null` when all samples have
 * zero tilt and zero twist so non-tilt devices incur zero payload overhead.
 *
 * Time complexity: `O(N)`. Space complexity: `O(min(N, maxSamples))`.
 *
 * @param samples Raw stylus samples collected during a stroke.
 * @param maxSamples Hard cap on persisted tuples (defaults to `512`).
 * @returns Compact telemetry payload, or `null` when no orientation data exists.
 */
export function buildCanvasStylusExtension(
  samples: readonly CanvasStylusSample[],
  maxSamples = 512,
): CanvasStylusTelemetry | null {
  if (samples.length === 0) {
    return null;
  }
  let maxTiltDeg = 0;
  let hasNonZero = false;
  for (const sample of samples) {
    if (sample.tiltX !== 0 || sample.tiltY !== 0 || sample.twist !== 0) {
      hasNonZero = true;
    }
    const magnitude = Math.min(90, Math.hypot(sample.tiltX, sample.tiltY));
    if (magnitude > maxTiltDeg) {
      maxTiltDeg = magnitude;
    }
  }
  if (!hasNonZero) {
    return null;
  }
  const safeMax = Math.max(2, Math.floor(maxSamples));
  const compact: (readonly [number, number, number])[] = [];
  if (samples.length <= safeMax) {
    for (const sample of samples) {
      compact.push([sample.tiltX, sample.tiltY, sample.twist]);
    }
  } else {
    for (let index = 0; index < safeMax; index += 1) {
      const sourceIndex = Math.round(
        (index / (safeMax - 1)) * (samples.length - 1),
      );
      const sample = samples[sourceIndex]!;
      compact.push([sample.tiltX, sample.tiltY, sample.twist]);
    }
  }
  return {
    maxTiltDeg: roundTo(maxTiltDeg, 10),
    samples: compact,
  };
}

/**
 * Safely parses `stroke.extensions["kveria.stylus"]`.
 *
 * Time complexity: `O(M)` for `M` stored tuples. Space complexity: `O(M)`.
 *
 * @param extensions Optional stroke extension bag.
 * @returns Validated stylus telemetry, or `null` when absent or malformed.
 */
export function readCanvasStylusTelemetry(
  extensions?: CanvasExtensionBag,
): CanvasStylusTelemetry | null {
  if (extensions === undefined || typeof extensions !== "object") {
    return null;
  }
  const raw = extensions["kveria.stylus"];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Readonly<Record<string, unknown>>;
  if (
    typeof record.maxTiltDeg !== "number" ||
    !Number.isFinite(record.maxTiltDeg) ||
    !Array.isArray(record.samples)
  ) {
    return null;
  }
  const samples: (readonly [number, number, number])[] = [];
  for (const item of record.samples) {
    if (
      !Array.isArray(item) ||
      item.length !== 3 ||
      typeof item[0] !== "number" ||
      !Number.isFinite(item[0]) ||
      typeof item[1] !== "number" ||
      !Number.isFinite(item[1]) ||
      typeof item[2] !== "number" ||
      !Number.isFinite(item[2])
    ) {
      return null;
    }
    samples.push([
      roundTo(clampFinite(item[0], -90, 90, 0), 10),
      roundTo(clampFinite(item[1], -90, 90, 0), 10),
      roundTo(clampFinite(item[2], 0, 359, 0), 10),
    ]);
  }
  return {
    maxTiltDeg: roundTo(clampFinite(record.maxTiltDeg, 0, 90, 0), 10),
    samples,
  };
}

/**
 * Safely reads bounded predicted pointer events from `PointerEvent.getPredictedEvents()`
 * for low-latency live tip preview.
 *
 * Time complexity: `O(K)` where `K <= maxCount`. Space complexity: `O(K)`.
 *
 * @param nativeEvent Native browser pointer event.
 * @param maxCount Maximum predicted events to keep (defaults to `8`).
 * @returns Predicted pointer events, or an empty array when unsupported.
 */
export function readPredictedPointerEvents(
  nativeEvent: PointerEvent & {
    readonly getPredictedEvents?: () => readonly PointerEvent[];
  },
  maxCount = 8,
): readonly PointerEvent[] {
  if (typeof nativeEvent.getPredictedEvents !== "function") {
    return [];
  }
  try {
    const list = nativeEvent.getPredictedEvents();
    if (!Array.isArray(list) || list.length === 0) {
      return [];
    }
    return list.slice(0, Math.max(0, maxCount));
  } catch {
    return [];
  }
}
