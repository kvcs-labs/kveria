/**
 * Pure timeline/keyframe editing helpers shared by the Canvas Panel UI and
 * unit tests. All functions are immutable and validate values/easings through
 * the core Canvas validation bounds.
 */
import { createCanvasLocalId } from "./builders.ts";
import { CANVAS_LIMITS, CANVAS_MOTION_LIMITS } from "./limits.ts";
import type {
  CanvasDocument,
  CanvasMotionEasing,
  CanvasMotionEasingType,
  CanvasMotionKeyframe,
  CanvasMotionProperty,
  CanvasMotionTarget,
  CanvasMotionTargetKind,
  CanvasMotionTrack,
  CanvasMotionValue,
  CanvasTimeline,
} from "./types.ts";
import {
  CANVAS_CAMERA_MOTION_PROPERTIES,
  CANVAS_EDGE_MOTION_PROPERTIES,
  CANVAS_LAYER_MOTION_PROPERTIES,
  CANVAS_NODE_MOTION_PROPERTIES,
  CANVAS_STROKE_MOTION_PROPERTIES,
  isCanvasMotionPropertyValidForTarget,
  isValidCanvasId,
  isValidCanvasMotionEasing,
  isValidCanvasMotionPropertyValue,
  isValidCanvasColor,
} from "./validation.ts";

/** Ordered list of animatable motion target kinds. */
export const CANVAS_MOTION_TARGET_KINDS = [
  "node",
  "edge",
  "stroke",
  "layer",
  "camera",
] as const satisfies readonly CanvasMotionTargetKind[];

/** Ordered list of supported easing types for UI selectors. */
export const CANVAS_MOTION_EASING_TYPES = [
  "linear",
  "easeIn",
  "easeOut",
  "easeInOut",
  "hold",
  "cubicBezier",
] as const satisfies readonly CanvasMotionEasingType[];

/** Structured error codes returned by motion timeline editing helpers. */
export type CanvasMotionTimelineErrorCode =
  | "INVALID_FPS"
  | "INVALID_DURATION"
  | "INVALID_VALUE"
  | "INVALID_EASING"
  | "INVALID_PROPERTY"
  | "INVALID_KEYFRAME_TIME"
  | "INVALID_ID"
  | "MISSING_TARGET"
  | "TRACK_LIMIT"
  | "KEYFRAME_LIMIT"
  | "EVENT_LIMIT";

/** Result of parsing a raw text/input value into a motion keyframe value. */
export type CanvasMotionValueParseResult =
  | { readonly ok: true; readonly value: CanvasMotionValue }
  | {
      readonly ok: false;
      readonly code: "INVALID_VALUE";
      readonly message: string;
    };

/** Result of updating timeline header settings. */
export type CanvasMotionTimelineUpdateResult =
  | { readonly ok: true; readonly timeline: CanvasTimeline }
  | {
      readonly ok: false;
      readonly code: CanvasMotionTimelineErrorCode;
      readonly message: string;
    };

/** Input accepted by {@link upsertCanvasMotionKeyframe}. */
export interface CanvasMotionKeyframeUpsertInput {
  /** Motion track target (camera targets must omit `id`). */
  readonly target: CanvasMotionTarget;
  /** Animatable property valid for the target kind. */
  readonly property: CanvasMotionProperty;
  /** Keyframe time in milliseconds within `[0, timeline.durationMs]`. */
  readonly timeMs: number;
  /** Keyframe value validated against target/property bounds. */
  readonly value: CanvasMotionValue;
  /** Optional easing descriptor; omitted means linear (easing removed). */
  readonly easing?: CanvasMotionEasing;
  /** Optional explicit track id for newly created tracks. */
  readonly trackId?: string;
  /** Optional explicit keyframe id for newly created keyframes. */
  readonly keyframeId?: string;
}

/** Result of inserting/updating a keyframe in a timeline. */
export type CanvasMotionKeyframeUpsertResult =
  | {
      readonly ok: true;
      readonly timeline: CanvasTimeline;
      readonly trackId: string;
      readonly keyframeId: string;
      readonly updated: boolean;
    }
  | {
      readonly ok: false;
      readonly code: CanvasMotionTimelineErrorCode;
      readonly message: string;
    };

/** Partial timeline header/settings patch. */
export interface CanvasMotionTimelineSettingsPatch {
  readonly fps?: number;
  readonly durationMs?: number;
  readonly loop?: boolean;
}

function uniqueGeneratedId(
  prefix: string,
  isTaken: (id: string) => boolean,
): string {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const candidate = createCanvasLocalId(prefix);
    if (!isTaken(candidate)) {
      return candidate;
    }
  }
  let counter = 1;
  while (isTaken(`${prefix}-${counter}`)) {
    counter += 1;
  }
  return `${prefix}-${counter}`;
}

/**
 * Returns the animatable properties supported for a motion target kind.
 *
 * @param kind Motion target kind.
 * @returns Ordered property list.
 */
export function getCanvasMotionPropertiesForTarget(
  kind: CanvasMotionTargetKind,
): readonly CanvasMotionProperty[] {
  switch (kind) {
    case "node":
      return CANVAS_NODE_MOTION_PROPERTIES;
    case "edge":
      return CANVAS_EDGE_MOTION_PROPERTIES;
    case "stroke":
      return CANVAS_STROKE_MOTION_PROPERTIES;
    case "layer":
      return CANVAS_LAYER_MOTION_PROPERTIES;
    case "camera":
      return CANVAS_CAMERA_MOTION_PROPERTIES;
  }
}

/**
 * Returns the preferred default property for a motion target kind.
 *
 * @param kind Motion target kind.
 * @returns Default property identifier.
 */
export function getDefaultCanvasMotionProperty(
  kind: CanvasMotionTargetKind,
): CanvasMotionProperty {
  switch (kind) {
    case "node":
      return "opacity";
    case "edge":
      return "drawProgress";
    case "stroke":
      return "drawProgress";
    case "layer":
      return "opacity";
    case "camera":
      return "zoom";
  }
}

/**
 * Returns a safe default value for a motion property when no element exists.
 *
 * @param kind Motion target kind.
 * @param property Motion property.
 * @returns Default valid value.
 */
export function getDefaultCanvasMotionValue(
  kind: CanvasMotionTargetKind,
  property: CanvasMotionProperty,
): CanvasMotionValue {
  if (property === "visible") {
    return true;
  }
  if (
    property === "fill" ||
    property === "stroke" ||
    property === "textColor"
  ) {
    return property === "fill" ? "#f8fafc" : "#0f172a";
  }
  if (property === "opacity" || property === "drawProgress") {
    return 1;
  }
  if (property === "scale" || property === "zoom") {
    return 1;
  }
  if (property === "fontSize") {
    return 12;
  }
  if (property === "strokeWidth") {
    return 1.4;
  }
  if (property === "width") {
    return kind === "node" ? 220 : 2;
  }
  if (property === "height") {
    return 120;
  }
  return 0;
}

/**
 * Reads the current canonical value for a target/property pair.
 *
 * @param document Valid Canvas document.
 * @param target Motion target descriptor.
 * @param property Motion property.
 * @returns Current value, or `undefined` when the target is missing.
 */
export function readCanvasMotionPropertyValue(
  document: CanvasDocument,
  target: CanvasMotionTarget,
  property: CanvasMotionProperty,
): CanvasMotionValue | undefined {
  if (target.kind === "camera") {
    if (property === "panX" || property === "panY") {
      return 0;
    }
    if (property === "zoom") {
      return 1;
    }
    return undefined;
  }
  if (target.id === undefined) {
    return undefined;
  }
  if (target.kind === "node") {
    const node = document.nodes.find((item) => item.id === target.id);
    if (node === undefined) {
      return undefined;
    }
    switch (property) {
      case "position.x":
        return node.position.x;
      case "position.y":
        return node.position.y;
      case "width":
        return node.size.width;
      case "height":
        return node.size.height;
      case "rotation":
        return 0;
      case "scale":
        return 1;
      case "opacity":
        return node.style?.opacity ?? 1;
      case "fill":
        return node.style?.fill ?? "#f8fafc";
      case "stroke":
        return node.style?.stroke ?? "#cbd5e1";
      case "textColor":
        return node.style?.textColor ?? "#0f172a";
      case "fontSize":
        return node.style?.fontSize ?? 12;
      case "visible":
        return true;
      default:
        return undefined;
    }
  }
  if (target.kind === "edge") {
    const edge = document.edges.find((item) => item.id === target.id);
    if (edge === undefined) {
      return undefined;
    }
    switch (property) {
      case "opacity":
        return edge.style?.opacity ?? 1;
      case "stroke":
        return edge.style?.stroke ?? "#64748b";
      case "strokeWidth":
        return edge.style?.strokeWidth ?? 1.4;
      case "drawProgress":
        return 1;
      default:
        return undefined;
    }
  }
  if (target.kind === "stroke") {
    const stroke = document.strokes.find((item) => item.id === target.id);
    if (stroke === undefined) {
      return undefined;
    }
    switch (property) {
      case "opacity":
        return stroke.opacity;
      case "width":
        return stroke.width;
      case "drawProgress":
        return 1;
      default:
        return undefined;
    }
  }
  if (target.kind === "layer") {
    const layer = document.layers.find((item) => item.id === target.id);
    if (layer === undefined) {
      return undefined;
    }
    if (property === "opacity") {
      return layer.opacity;
    }
    if (property === "visible") {
      return layer.visible;
    }
  }
  return undefined;
}

/**
 * Formats a motion value for plain text input controls.
 *
 * @param value Motion value.
 * @returns Text representation.
 */
export function formatCanvasMotionValueForInput(
  value: CanvasMotionValue,
): string {
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "0";
  }
  return value;
}

/**
 * Parses a raw text input into a validated motion property value.
 *
 * @param kind Motion target kind.
 * @param property Motion property.
 * @param raw Raw text from an input/select.
 * @returns Parsed value or a structured validation error.
 */
export function parseCanvasMotionValueInput(
  kind: CanvasMotionTargetKind,
  property: CanvasMotionProperty,
  raw: string,
): CanvasMotionValueParseResult {
  if (!isCanvasMotionPropertyValidForTarget(kind, property)) {
    return {
      ok: false,
      code: "INVALID_VALUE",
      message: `Property "${String(property)}" is not animatable for ${String(kind)} targets.`,
    };
  }
  const trimmed = raw.trim();
  if (property === "visible") {
    const normalized = trimmed.toLowerCase();
    if (normalized === "true" || normalized === "1") {
      return { ok: true, value: true };
    }
    if (normalized === "false" || normalized === "0") {
      return { ok: true, value: false };
    }
    return {
      ok: false,
      code: "INVALID_VALUE",
      message: "Visible must be true or false.",
    };
  }
  if (
    property === "fill" ||
    property === "stroke" ||
    property === "textColor"
  ) {
    if (trimmed.length > 0 && isValidCanvasColor(trimmed)) {
      return { ok: true, value: trimmed };
    }
    return {
      ok: false,
      code: "INVALID_VALUE",
      message: `Value is not a valid Canvas color for "${property}".`,
    };
  }
  if (trimmed.length === 0) {
    return {
      ok: false,
      code: "INVALID_VALUE",
      message: `Property "${property}" requires a finite number.`,
    };
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) {
    return {
      ok: false,
      code: "INVALID_VALUE",
      message: `Property "${property}" requires a finite number.`,
    };
  }
  if (!isValidCanvasMotionPropertyValue(kind, property, numeric)) {
    return {
      ok: false,
      code: "INVALID_VALUE",
      message: `Value is out of bounds for ${kind} property "${property}".`,
    };
  }
  return { ok: true, value: numeric };
}

/**
 * Parses an easing type string into a valid descriptor, using a standard
 * cubic-bezier preset when needed.
 *
 * @param type Easing type identifier.
 * @returns Easing descriptor.
 */
export function createCanvasMotionEasing(
  type: CanvasMotionEasingType,
): CanvasMotionEasing {
  if (type === "cubicBezier") {
    return { type, bezier: [0.42, 0, 0.58, 1] };
  }
  return { type };
}

/**
 * Checks whether a raw string names a supported easing type.
 *
 * @param value Raw easing selector value.
 * @returns True when supported.
 */
export function isCanvasMotionEasingType(
  value: string,
): value is CanvasMotionEasingType {
  return (CANVAS_MOTION_EASING_TYPES as readonly string[]).includes(value);
}

/**
 * Finds the track matching a target/property pair.
 *
 * @param timeline Motion timeline.
 * @param target Target descriptor.
 * @param property Motion property.
 * @returns Matching track or `undefined`.
 */
export function findCanvasMotionTrack(
  timeline: CanvasTimeline,
  target: CanvasMotionTarget,
  property: CanvasMotionProperty,
): CanvasMotionTrack | undefined {
  const targetId = target.kind === "camera" ? undefined : target.id;
  return timeline.tracks.find(
    (track) =>
      track.target.kind === target.kind &&
      (track.target.id ?? undefined) === targetId &&
      track.property === property,
  );
}

/**
 * Inserts or updates a keyframe at an exact time on the matching track,
 * preserving canonical sorted keyframes and globally unique ids.
 *
 * @param timeline Timeline to update (never mutated).
 * @param input Keyframe edit input.
 * @returns Updated timeline or structured validation error.
 */
export function upsertCanvasMotionKeyframe(
  timeline: CanvasTimeline,
  input: CanvasMotionKeyframeUpsertInput,
): CanvasMotionKeyframeUpsertResult {
  const kind = input.target.kind;
  const target: CanvasMotionTarget =
    kind === "camera"
      ? { kind: "camera" }
      : {
          kind,
          ...(input.target.id !== undefined ? { id: input.target.id } : {}),
        };
  if (
    target.kind !== "camera" &&
    (target.id === undefined || target.id.length === 0)
  ) {
    return {
      ok: false,
      code: "MISSING_TARGET",
      message: "A motion target id is required for non-camera targets.",
    };
  }
  if (!isCanvasMotionPropertyValidForTarget(kind, input.property)) {
    return {
      ok: false,
      code: "INVALID_PROPERTY",
      message: `Property "${String(input.property)}" is not animatable for ${String(kind)} targets.`,
    };
  }
  if (
    typeof input.timeMs !== "number" ||
    !Number.isFinite(input.timeMs) ||
    input.timeMs < 0 ||
    input.timeMs > timeline.durationMs
  ) {
    return {
      ok: false,
      code: "INVALID_KEYFRAME_TIME",
      message: `Keyframe time must be within [0, ${timeline.durationMs}].`,
    };
  }
  if (!isValidCanvasMotionPropertyValue(kind, input.property, input.value)) {
    return {
      ok: false,
      code: "INVALID_VALUE",
      message: `Invalid value for ${kind} property "${input.property}".`,
    };
  }
  if (input.easing !== undefined && !isValidCanvasMotionEasing(input.easing)) {
    return {
      ok: false,
      code: "INVALID_EASING",
      message: "Easing descriptor is invalid.",
    };
  }
  const existing = findCanvasMotionTrack(timeline, target, input.property);
  const allKeyframeIds = new Set<string>();
  const allTrackIds = new Set<string>();
  for (const track of timeline.tracks) {
    allTrackIds.add(track.id);
    for (const keyframe of track.keyframes) {
      allKeyframeIds.add(keyframe.id);
    }
  }
  const makeKeyframe = (
    id: string,
    timeMs: number,
    value: CanvasMotionValue,
  ): CanvasMotionKeyframe => ({
    id,
    timeMs,
    value,
    ...(input.easing !== undefined ? { easing: input.easing } : {}),
  });

  if (existing !== undefined) {
    const replaceIndex = existing.keyframes.findIndex(
      (keyframe) => keyframe.timeMs === input.timeMs,
    );
    let keyframes: CanvasMotionKeyframe[];
    let keyframeId: string;
    if (replaceIndex >= 0) {
      const previous = existing.keyframes[replaceIndex];
      if (previous === undefined) {
        return {
          ok: false,
          code: "INVALID_VALUE",
          message: "Existing keyframe could not be resolved.",
        };
      }
      keyframeId = previous.id;
      keyframes = existing.keyframes.map((keyframe, index) =>
        index === replaceIndex
          ? {
              ...keyframe,
              value: input.value,
              ...(input.easing !== undefined ? { easing: input.easing } : {}),
            }
          : keyframe,
      );
      if (input.easing === undefined) {
        keyframes = keyframes.map((keyframe, index) => {
          if (index !== replaceIndex) {
            return keyframe;
          }
          const { easing: _removed, ...rest } = keyframe;
          return rest;
        });
      }
    } else {
      if (
        existing.keyframes.length >= CANVAS_MOTION_LIMITS.maxKeyframesPerTrack
      ) {
        return {
          ok: false,
          code: "KEYFRAME_LIMIT",
          message: `Track exceeds ${CANVAS_MOTION_LIMITS.maxKeyframesPerTrack} keyframes.`,
        };
      }
      keyframeId =
        input.keyframeId !== undefined
          ? input.keyframeId
          : uniqueGeneratedId("kf", (id) => allKeyframeIds.has(id));
      if (
        input.keyframeId !== undefined &&
        (!isValidCanvasId(input.keyframeId) ||
          allKeyframeIds.has(input.keyframeId))
      ) {
        return {
          ok: false,
          code: "INVALID_ID",
          message: "Keyframe id is invalid or already in use.",
        };
      }
      keyframes = [
        ...existing.keyframes,
        makeKeyframe(keyframeId, input.timeMs, input.value),
      ];
    }
    keyframes = [...keyframes].sort(
      (left, right) => left.timeMs - right.timeMs,
    );
    const updatedTrack: CanvasMotionTrack = { ...existing, keyframes };
    return {
      ok: true,
      timeline: {
        ...timeline,
        tracks: timeline.tracks.map((track) =>
          track.id === existing.id ? updatedTrack : track,
        ),
      },
      trackId: existing.id,
      keyframeId,
      updated: replaceIndex >= 0,
    };
  }

  if (timeline.tracks.length >= CANVAS_MOTION_LIMITS.maxTracks) {
    return {
      ok: false,
      code: "TRACK_LIMIT",
      message: `Timeline exceeds ${CANVAS_MOTION_LIMITS.maxTracks} tracks.`,
    };
  }
  const trackId =
    input.trackId !== undefined
      ? input.trackId
      : uniqueGeneratedId("track", (id) => allTrackIds.has(id));
  if (
    input.trackId !== undefined &&
    (!isValidCanvasId(input.trackId) || allTrackIds.has(input.trackId))
  ) {
    return {
      ok: false,
      code: "INVALID_ID",
      message: "Track id is invalid or already in use.",
    };
  }
  const keyframeId =
    input.keyframeId !== undefined
      ? input.keyframeId
      : uniqueGeneratedId("kf", (id) => allKeyframeIds.has(id));
  if (
    input.keyframeId !== undefined &&
    (!isValidCanvasId(input.keyframeId) || allKeyframeIds.has(input.keyframeId))
  ) {
    return {
      ok: false,
      code: "INVALID_ID",
      message: "Keyframe id is invalid or already in use.",
    };
  }
  const track: CanvasMotionTrack = {
    id: trackId,
    target,
    property: input.property,
    keyframes: [makeKeyframe(keyframeId, input.timeMs, input.value)],
  };
  return {
    ok: true,
    timeline: { ...timeline, tracks: [...timeline.tracks, track] },
    trackId,
    keyframeId,
    updated: false,
  };
}

/**
 * Deletes one keyframe from a track. Removes the track when its last keyframe
 * is deleted (tracks must contain at least one keyframe).
 *
 * @param timeline Source timeline.
 * @param trackId Track id.
 * @param keyframeId Keyframe id.
 * @returns Updated timeline (or the same instance when nothing matched).
 */
export function deleteCanvasMotionKeyframe(
  timeline: CanvasTimeline,
  trackId: string,
  keyframeId: string,
): CanvasTimeline {
  let changed = false;
  const tracks: CanvasMotionTrack[] = [];
  for (const track of timeline.tracks) {
    if (track.id !== trackId) {
      tracks.push(track);
      continue;
    }
    const keyframes = track.keyframes.filter(
      (keyframe) => keyframe.id !== keyframeId,
    );
    if (keyframes.length === track.keyframes.length) {
      tracks.push(track);
      continue;
    }
    changed = true;
    if (keyframes.length > 0) {
      tracks.push({ ...track, keyframes });
    }
  }
  return changed ? { ...timeline, tracks } : timeline;
}

/**
 * Deletes one motion track from a timeline.
 *
 * @param timeline Source timeline.
 * @param trackId Track id.
 * @returns Updated timeline (or the same instance when nothing matched).
 */
export function deleteCanvasMotionTrack(
  timeline: CanvasTimeline,
  trackId: string,
): CanvasTimeline {
  const tracks = timeline.tracks.filter((track) => track.id !== trackId);
  return tracks.length === timeline.tracks.length
    ? timeline
    : { ...timeline, tracks };
}

/**
 * Updates fps/duration/loop settings and trims keyframes/markers that fall
 * outside a shortened duration so the resulting timeline stays valid.
 *
 * @param timeline Source timeline.
 * @param patch Settings patch.
 * @returns Updated timeline or structured validation error.
 */
export function updateCanvasMotionTimeline(
  timeline: CanvasTimeline,
  patch: CanvasMotionTimelineSettingsPatch,
): CanvasMotionTimelineUpdateResult {
  const fps = patch.fps ?? timeline.fps;
  const durationMs = patch.durationMs ?? timeline.durationMs;
  const loop = patch.loop ?? timeline.loop === true;
  if (
    !Number.isInteger(fps) ||
    fps < CANVAS_MOTION_LIMITS.minFps ||
    fps > CANVAS_MOTION_LIMITS.maxFps
  ) {
    return {
      ok: false,
      code: "INVALID_FPS",
      message: `FPS must be an integer within [${CANVAS_MOTION_LIMITS.minFps}, ${CANVAS_MOTION_LIMITS.maxFps}].`,
    };
  }
  if (
    typeof durationMs !== "number" ||
    !Number.isFinite(durationMs) ||
    durationMs < CANVAS_MOTION_LIMITS.minDurationMs ||
    durationMs > CANVAS_MOTION_LIMITS.maxDurationMs
  ) {
    return {
      ok: false,
      code: "INVALID_DURATION",
      message: `Duration must be within [${CANVAS_MOTION_LIMITS.minDurationMs}, ${CANVAS_MOTION_LIMITS.maxDurationMs}] ms.`,
    };
  }
  if (
    fps === timeline.fps &&
    durationMs === timeline.durationMs &&
    loop === (timeline.loop === true)
  ) {
    return { ok: true, timeline };
  }
  const trimmedTracks: CanvasMotionTrack[] = [];
  for (const track of timeline.tracks) {
    if (durationMs >= timeline.durationMs) {
      trimmedTracks.push(track);
      continue;
    }
    const keyframes = track.keyframes.filter(
      (keyframe) => keyframe.timeMs <= durationMs,
    );
    if (keyframes.length > 0) {
      trimmedTracks.push(
        keyframes.length === track.keyframes.length
          ? track
          : { ...track, keyframes },
      );
    }
  }
  const markers =
    timeline.markers !== undefined
      ? timeline.markers.filter((marker) => marker.timeMs <= durationMs)
      : undefined;
  const next: CanvasTimeline = {
    ...timeline,
    schemaVersion: 1,
    fps,
    durationMs,
    loop,
    tracks: trimmedTracks,
    ...(markers !== undefined ? { markers } : {}),
  };
  return { ok: true, timeline: next };
}

/**
 * Clamps a coordinate to the Canvas coordinate bound for editor helpers.
 *
 * @param value Requested coordinate.
 * @returns Clamped coordinate.
 */
export function clampCanvasMotionCoordinate(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(
    -CANVAS_LIMITS.maxCoordinate,
    Math.min(CANVAS_LIMITS.maxCoordinate, value),
  );
}
