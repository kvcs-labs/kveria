import { GRAPH_COLOR_TOKEN_ROLES } from "@kveria/core";
import {
  CANVAS_ACTOR_EXTENSION_KEY,
  CANVAS_ACTOR_LIMITS,
  CANVAS_ACTOR_WORLD_EXTENSION_KEY,
  CANVAS_BEHAVIOR_DSL_LANGUAGE,
  CANVAS_DEFAULT_LAYER_IDS,
  CANVAS_EDGE_TYPES,
  CANVAS_FORMAT,
  CANVAS_LIMITS,
  CANVAS_MOTION_LIMITS,
  CANVAS_NODE_TYPES,
  CANVAS_SCHEMA_VERSION,
  CANVAS_STROKE_TOOLS,
} from "./limits.ts";
import type {
  CanvasActorAction,
  CanvasActorBehavior,
  CanvasActorConfig,
  CanvasActorControl,
  CanvasActorNodeProperty,
  CanvasActorNodePropertyValue,
  CanvasActorWorldConfig,
  CanvasBounds,
  CanvasDocument,
  CanvasEdge,
  CanvasErrorCode,
  CanvasExtensionBag,
  CanvasJsonValue,
  CanvasLayer,
  CanvasMotionEasing,
  CanvasMotionKeyframe,
  CanvasMotionProperty,
  CanvasMotionTarget,
  CanvasMotionTargetKind,
  CanvasMotionTrack,
  CanvasMotionValue,
  CanvasNode,
  CanvasNodeStyle,
  CanvasNormalizedBbox,
  CanvasOutlinePoint,
  CanvasPortDefinition,
  CanvasResource,
  CanvasResourceRef,
  CanvasSpanRef,
  CanvasStroke,
  CanvasStrokePoint,
  CanvasStrokeTarget,
  CanvasTimeline,
  CanvasTimelineMarker,
  CanvasValidationResult,
  CanvasVectorStrokeExport,
  CanvasVisualAnchorRef,
} from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import {
  CANVAS_LINKED_VIEW_EXTENSION_KEY,
  isPlainLinkedViewRecord,
  validateCanvasLinkedViewMetadata,
} from "./linked-view.ts";
import {
  CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY,
  isPlainGraphViewRecord,
} from "./graph-view.ts";
import type {
  CanvasSavedGraphViewMetadata,
  CanvasSavedGraphViewOverride,
  CanvasSavedGraphViewPosition,
} from "./graph-view.ts";

type AnyRecord = Record<string, unknown>;

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_TOKEN_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_COLOR_RE =
  /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
const RGBA_COLOR_RE =
  /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0|1|0?\.\d+)\s*\)$/i;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const COLOR_TOKEN_ROLE_SET: ReadonlySet<string> = new Set(
  GRAPH_COLOR_TOKEN_ROLES,
);
const NODE_TYPE_SET: ReadonlySet<string> = new Set(CANVAS_NODE_TYPES);
const EDGE_TYPE_SET: ReadonlySet<string> = new Set(CANVAS_EDGE_TYPES);
const STROKE_TOOL_SET: ReadonlySet<string> = new Set(CANVAS_STROKE_TOOLS);
const UNSAFE_MARKUP_PATTERNS: readonly RegExp[] = [
  /<\s*\/?\s*(?:script|iframe|object|embed|style|link|meta)\b/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*text\/html/i,
];

const NODE_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "type",
  "typeVersion",
  "position",
  "size",
  "zIndex",
  "layerId",
  "parentId",
  "data",
  "ports",
  "style",
  "extensions",
]);
const EDGE_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "typeVersion",
  "source",
  "target",
  "sourcePort",
  "targetPort",
  "type",
  "label",
  "dataType",
  "layerId",
  "style",
  "extensions",
]);
const LAYER_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "name",
  "order",
  "visible",
  "locked",
  "opacity",
  "kind",
  "extensions",
]);
const RESOURCE_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "sourceRefId",
  "path",
  "kind",
  "title",
  "mimeType",
  "docId",
  "sha256",
  "span",
  "visualAnchor",
  "extensions",
]);
const STROKE_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "layerId",
  "tool",
  "points",
  "color",
  "width",
  "opacity",
  "target",
  "anchor",
  "extensions",
]);
const GENERATOR_DATA_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "title",
  "engine",
  "language",
  "program",
  "mode",
  "seed",
  "pluginId",
  "nodeType",
  "typeVersion",
  "config",
]);
const TIMELINE_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "fps",
  "durationMs",
  "loop",
  "width",
  "height",
  "background",
  "tracks",
  "markers",
  "extensions",
]);
const MOTION_TRACK_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "target",
  "property",
  "keyframes",
  "extensions",
]);
const MOTION_TARGET_KNOWN_KEYS: ReadonlySet<string> = new Set(["kind", "id"]);
const MOTION_KEYFRAME_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "timeMs",
  "value",
  "easing",
]);
const MOTION_EASING_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "type",
  "bezier",
]);
const TIMELINE_MARKER_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "timeMs",
  "label",
]);

/** Animatable node properties grouped by semantic element kind. */
export const CANVAS_NODE_MOTION_PROPERTIES = [
  "position.x",
  "position.y",
  "width",
  "height",
  "rotation",
  "scale",
  "opacity",
  "fill",
  "stroke",
  "textColor",
  "fontSize",
  "visible",
] as const;
/** Animatable edge properties. */
export const CANVAS_EDGE_MOTION_PROPERTIES = [
  "opacity",
  "stroke",
  "strokeWidth",
  "drawProgress",
] as const;
/** Animatable Ink stroke properties. */
export const CANVAS_STROKE_MOTION_PROPERTIES = [
  "opacity",
  "drawProgress",
  "width",
] as const;
/** Animatable layer properties. */
export const CANVAS_LAYER_MOTION_PROPERTIES = ["opacity", "visible"] as const;
/** Animatable camera properties. */
export const CANVAS_CAMERA_MOTION_PROPERTIES = [
  "panX",
  "panY",
  "zoom",
] as const;
const MOTION_EASING_TYPES: ReadonlySet<string> = new Set([
  "linear",
  "easeIn",
  "easeOut",
  "easeInOut",
  "hold",
  "cubicBezier",
]);
const MOTION_TARGET_KINDS: ReadonlySet<string> = new Set([
  "node",
  "edge",
  "stroke",
  "layer",
  "camera",
]);

/**
 * Checks whether a property name is animatable for a given target kind.
 *
 * @param kind Target element kind.
 * @param property Candidate motion property.
 * @returns True when the property belongs to the target kind.
 */
export function isCanvasMotionPropertyValidForTarget(
  kind: unknown,
  property: unknown,
): property is CanvasMotionProperty {
  if (typeof kind !== "string" || typeof property !== "string") {
    return false;
  }
  switch (kind) {
    case "node":
      return (CANVAS_NODE_MOTION_PROPERTIES as readonly string[]).includes(
        property,
      );
    case "edge":
      return (CANVAS_EDGE_MOTION_PROPERTIES as readonly string[]).includes(
        property,
      );
    case "stroke":
      return (CANVAS_STROKE_MOTION_PROPERTIES as readonly string[]).includes(
        property,
      );
    case "layer":
      return (CANVAS_LAYER_MOTION_PROPERTIES as readonly string[]).includes(
        property,
      );
    case "camera":
      return (CANVAS_CAMERA_MOTION_PROPERTIES as readonly string[]).includes(
        property,
      );
    default:
      return false;
  }
}

function isFiniteNumberInRange(
  value: unknown,
  min: number,
  max: number,
  exclusiveMin = false,
): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    (exclusiveMin ? value > min : value >= min) &&
    value <= max
  );
}

/**
 * Validates a keyframe value against its target kind and property bounds.
 *
 * @param kind Target element kind.
 * @param property Motion property name.
 * @param value Candidate keyframe value.
 * @returns True when the value is valid for the property.
 */
export function isValidCanvasMotionPropertyValue(
  kind: unknown,
  property: unknown,
  value: unknown,
): value is CanvasMotionValue {
  if (!isCanvasMotionPropertyValidForTarget(kind, property)) {
    return false;
  }
  switch (property) {
    case "position.x":
    case "position.y":
    case "panX":
    case "panY":
      return isFiniteNumberInRange(
        value,
        -CANVAS_LIMITS.maxCoordinate,
        CANVAS_LIMITS.maxCoordinate,
      );
    case "width":
      if (kind === "node") {
        return isFiniteNumberInRange(value, 0, CANVAS_LIMITS.maxNodeSize, true);
      }
      return isFiniteNumberInRange(
        value,
        CANVAS_LIMITS.minStrokeWidth,
        CANVAS_LIMITS.maxStrokeWidth,
      );
    case "height":
      return isFiniteNumberInRange(value, 0, CANVAS_LIMITS.maxNodeSize, true);
    case "rotation":
      return isFiniteNumberInRange(
        value,
        -CANVAS_MOTION_LIMITS.maxRotation,
        CANVAS_MOTION_LIMITS.maxRotation,
      );
    case "scale":
      return isFiniteNumberInRange(
        value,
        CANVAS_MOTION_LIMITS.minScale,
        CANVAS_MOTION_LIMITS.maxScale,
      );
    case "opacity":
      return isFiniteNumberInRange(value, 0, 1);
    case "drawProgress":
      return (
        (kind === "stroke" || kind === "edge") &&
        isFiniteNumberInRange(value, 0, 1)
      );
    case "fill":
    case "stroke":
    case "textColor":
      return isValidCanvasColor(value);
    case "fontSize":
      return isFiniteNumberInRange(
        value,
        CANVAS_MOTION_LIMITS.minFontSize,
        CANVAS_MOTION_LIMITS.maxFontSize,
      );
    case "visible":
      return typeof value === "boolean";
    case "strokeWidth":
      return isFiniteNumberInRange(
        value,
        CANVAS_LIMITS.minStrokeWidth,
        CANVAS_LIMITS.maxStrokeWidth,
      );
    case "zoom":
      return isFiniteNumberInRange(
        value,
        CANVAS_MOTION_LIMITS.minCameraZoom,
        CANVAS_MOTION_LIMITS.maxCameraZoom,
      );
    default:
      return false;
  }
}

/**
 * Validates a motion easing descriptor.
 *
 * @param value Candidate easing descriptor.
 * @returns True when the easing descriptor is structurally valid.
 */
export function isValidCanvasMotionEasing(
  value: unknown,
): value is CanvasMotionEasing {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (typeof value.type !== "string" || !MOTION_EASING_TYPES.has(value.type)) {
    return false;
  }
  if (value.type === "cubicBezier") {
    const bezier = value.bezier;
    if (!Array.isArray(bezier) || bezier.length !== 4) {
      return false;
    }
    const [x1, y1, x2, y2] = bezier as unknown[];
    return (
      typeof x1 === "number" &&
      Number.isFinite(x1) &&
      x1 >= 0 &&
      x1 <= 1 &&
      typeof y1 === "number" &&
      Number.isFinite(y1) &&
      y1 >= -10 &&
      y1 <= 10 &&
      typeof x2 === "number" &&
      Number.isFinite(x2) &&
      x2 >= 0 &&
      x2 <= 1 &&
      typeof y2 === "number" &&
      Number.isFinite(y2) &&
      y2 >= -10 &&
      y2 <= 10
    );
  }
  return value.bezier === undefined;
}

/** Returns whether a value is a non-array object record. */
function isPlainRecord(value: unknown): value is AnyRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Computes UTF-8 byte length in browser and Node runtimes. */
export function canvasUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** Adds a path-scoped validation error. */
function addError(errors: string[], path: string, message: string): void {
  errors.push(`${path}: ${message}`);
}

/** Validates an identifier string. */
export function isValidCanvasId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= CANVAS_LIMITS.maxIdLength &&
    SAFE_ID_RE.test(value)
  );
}

/** Validates a safe allowlisted color (`#hex`, `rgb()`, `rgba()`, `token:<role>`). */
export function isValidCanvasColor(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 64 || trimmed !== value) {
    return false;
  }
  if (trimmed.startsWith("token:")) {
    return COLOR_TOKEN_ROLE_SET.has(trimmed.slice("token:".length));
  }
  if (HEX_COLOR_RE.test(trimmed)) {
    return true;
  }
  const rgb = RGB_COLOR_RE.exec(trimmed);
  if (rgb !== null) {
    return [rgb[1], rgb[2], rgb[3]].every((part) => {
      const channel = Number(part);
      return Number.isInteger(channel) && channel >= 0 && channel <= 255;
    });
  }
  const rgba = RGBA_COLOR_RE.exec(trimmed);
  if (rgba !== null) {
    const channelsValid = [rgba[1], rgba[2], rgba[3]].every((part) => {
      const channel = Number(part);
      return Number.isInteger(channel) && channel >= 0 && channel <= 255;
    });
    const alpha = Number(rgba[4]);
    return channelsValid && Number.isFinite(alpha) && alpha >= 0 && alpha <= 1;
  }
  return false;
}

/**
 * Checks that a Vault resource path is relative and safe.
 *
 * Rejects absolute POSIX/Windows paths, drive letters, URL schemes, backslashes,
 * parent/current segments (`..`, `.`), empty segments, NUL/control chars and
 * colon-delimited names to stay portable across Windows/macOS/Linux Vaults.
 */
export function isSafeRelativeVaultPath(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  if (value.length === 0 || value.length > 1024) {
    return false;
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return false;
  }
  if (
    value.startsWith("/") ||
    value.startsWith("\\") ||
    value.startsWith("~")
  ) {
    return false;
  }
  if (value.includes("\\") || value.includes(":") || value.includes("\0")) {
    return false;
  }
  if (/^[A-Za-z]:/.test(value)) {
    return false;
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) {
    return false;
  }
  const segments = value.split("/");
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === "." ||
      segment === ".." ||
      segment.trim() !== segment ||
      /[\u0000-\u001f\u007f]/.test(segment)
    ) {
      return false;
    }
  }
  return true;
}

function containsUnsafeMarkup(value: string): boolean {
  return UNSAFE_MARKUP_PATTERNS.some((pattern) => pattern.test(value));
}

function validateStringValue(
  value: unknown,
  path: string,
  errors: string[],
  options: {
    readonly allowEmpty?: boolean;
    readonly allowNewlines?: boolean;
    readonly maxChars?: number;
  } = {},
): string | null {
  if (typeof value !== "string") {
    addError(errors, path, "must be a string.");
    return null;
  }
  const maxChars = options.maxChars ?? CANVAS_LIMITS.maxTitleChars;
  if (value.length > maxChars) {
    addError(errors, path, `must not exceed ${maxChars} characters.`);
    return null;
  }
  if (options.allowEmpty !== true && value.trim().length === 0) {
    addError(errors, path, "must not be empty.");
    return null;
  }
  const controlPattern =
    options.allowNewlines === true
      ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
      : /[\u0000-\u001f\u007f]/;
  if (controlPattern.test(value)) {
    addError(errors, path, "must not contain control characters.");
    return null;
  }
  if (containsUnsafeMarkup(value)) {
    addError(
      errors,
      path,
      "must not contain HTML/scripts or javascript: URLs.",
    );
    return null;
  }
  return value;
}

function validateFiniteNumber(
  value: unknown,
  path: string,
  errors: string[],
  options: {
    readonly min?: number;
    readonly max?: number;
    readonly integer?: boolean;
  } = {},
): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    addError(errors, path, "must be a finite number.");
    return null;
  }
  if (options.integer === true && !Number.isInteger(value)) {
    addError(errors, path, "must be an integer.");
    return null;
  }
  if (options.min !== undefined && value < options.min) {
    addError(errors, path, `must be >= ${options.min}.`);
    return null;
  }
  if (options.max !== undefined && value > options.max) {
    addError(errors, path, `must be <= ${options.max}.`);
    return null;
  }
  return value;
}

function validateCoordinate(
  value: unknown,
  path: string,
  errors: string[],
): number | null {
  return validateFiniteNumber(value, path, errors, {
    min: -CANVAS_LIMITS.maxCoordinate,
    max: CANVAS_LIMITS.maxCoordinate,
  });
}

function validateSafeJsonValue(
  value: unknown,
  path: string,
  errors: string[],
  depth: number,
  active: WeakSet<object>,
): CanvasJsonValue | null {
  if (depth > CANVAS_LIMITS.maxJsonDepth) {
    addError(errors, path, "exceeds maximum JSON nesting depth.");
    return null;
  }
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      addError(errors, path, "must not contain non-finite numbers.");
      return null;
    }
    return value;
  }
  if (typeof value === "string") {
    return validateStringValue(value, path, errors, {
      allowEmpty: true,
      allowNewlines: true,
      maxChars: CANVAS_LIMITS.maxTextChars,
    });
  }
  if (typeof value !== "object") {
    addError(errors, path, "must contain only JSON values.");
    return null;
  }
  if (active.has(value)) {
    addError(errors, path, "contains a cyclic object reference.");
    return null;
  }
  active.add(value);
  try {
    if (Array.isArray(value)) {
      if (value.length > CANVAS_LIMITS.maxJsonEntries) {
        addError(
          errors,
          path,
          `exceeds maximum ${CANVAS_LIMITS.maxJsonEntries} entries.`,
        );
        return null;
      }
      const out: CanvasJsonValue[] = [];
      for (let index = 0; index < value.length; index += 1) {
        const item = validateSafeJsonValue(
          value[index],
          `${path}[${index}]`,
          errors,
          depth + 1,
          active,
        );
        if (item !== null || value[index] === null) {
          out.push(item);
        }
      }
      return out;
    }
    if (!isPlainRecord(value)) {
      addError(errors, path, "must be a plain JSON object.");
      return null;
    }
    const entries = Object.getOwnPropertyNames(value);
    if (entries.length > CANVAS_LIMITS.maxJsonEntries) {
      addError(
        errors,
        path,
        `exceeds maximum ${CANVAS_LIMITS.maxJsonEntries} entries.`,
      );
      return null;
    }
    const out: Record<string, CanvasJsonValue> = {};
    for (const key of entries) {
      if (FORBIDDEN_KEYS.has(key)) {
        addError(errors, path, `contains forbidden key "${key}".`);
        continue;
      }
      if (/[\u0000-\u001f\u007f]/.test(key)) {
        addError(errors, path, "contains a control character in a key.");
        continue;
      }
      const child = validateSafeJsonValue(
        value[key],
        `${path}.${key}`,
        errors,
        depth + 1,
        active,
      );
      if (child !== null || value[key] === null) {
        out[key] = child as CanvasJsonValue;
      }
    }
    return out;
  } finally {
    active.delete(value);
  }
}

function cloneUnknownFields(
  raw: AnyRecord,
  knownKeys: ReadonlySet<string>,
  path: string,
  errors: string[],
  depth = 0,
  active: WeakSet<object> = new WeakSet<object>(),
): Record<string, CanvasJsonValue> {
  const out: Record<string, CanvasJsonValue> = {};
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (knownKeys.has(key)) {
      continue;
    }
    if (FORBIDDEN_KEYS.has(key)) {
      addError(errors, path, `contains forbidden key "${key}".`);
      continue;
    }
    if (/[\u0000-\u001f\u007f]/.test(key)) {
      addError(errors, path, "contains a control character in a key.");
      continue;
    }
    const cloned = validateSafeJsonValue(
      raw[key],
      `${path}.${key}`,
      errors,
      depth + 1,
      active,
    );
    if (cloned !== null || raw[key] === null) {
      out[key] = cloned as CanvasJsonValue;
    }
  }
  return out;
}

function validateExtensionObject(
  value: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
): CanvasExtensionBag | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainRecord(value)) {
    addError(errors, path, "must be a plain object.");
    return undefined;
  }
  const cloned = validateSafeJsonValue(value, path, errors, 0, active);
  if (cloned === null || Array.isArray(cloned) || typeof cloned !== "object") {
    return undefined;
  }
  return cloned as CanvasExtensionBag;
}

/** Options accepted by bounded actor JSON validation. */
export interface CanvasActorJsonValidationOptions {
  /** Diagnostic path prefix. */
  readonly path?: string;
  /** Maximum serialized UTF-8 bytes. */
  readonly maxBytes?: number;
  /** Maximum JSON nesting depth. */
  readonly maxDepth?: number;
  /** Maximum array/object entries per container. */
  readonly maxEntries?: number;
  /** Maximum string length in characters. */
  readonly maxStringChars?: number;
  /** Whether the root value must be a non-array JSON object. */
  readonly requireObject?: boolean;
  /** Whether top-level object keys must be safe identifiers. */
  readonly requireIdentifierKeys?: boolean;
}

/** Result of validating/cloning one bounded actor JSON value. */
export interface CanvasActorJsonValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly value: CanvasJsonValue | null;
  readonly bytes: number;
}

/** Reference and bound options accepted by actor action validation. */
export interface CanvasActorActionValidationOptions {
  /** Existing canonical node ids for target/reference checks. */
  readonly nodeIds?: readonly string[] | ReadonlySet<string>;
  /** Existing canonical group node ids for group target checks. */
  readonly groupIds?: readonly string[] | ReadonlySet<string>;
  /** Existing canonical generator node ids for rerun target checks. */
  readonly generatorIds?: readonly string[] | ReadonlySet<string>;
  /** Validated document whose node/group/generator ids seed reference checks. */
  readonly document?: CanvasDocument;
  /** Whether `"self"` targets are allowed (defaults to true). */
  readonly allowSelf?: boolean;
  /** Maximum nested sequence depth (default 4). */
  readonly maxSequenceDepth?: number;
  /** Maximum direct children per sequence (default 16). */
  readonly maxSequenceLength?: number;
  /** Maximum total actions in one expanded sequence tree (default 512). */
  readonly maxSequenceActions?: number;
  /** Diagnostic path prefix for public validator calls. */
  readonly path?: string;
}

/** Result of validating/normalizing one declarative actor action. */
export interface CanvasActorActionValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly action: CanvasActorAction | null;
}

/** Options accepted by {@link validateCanvasActorConfig}. */
export type CanvasActorConfigValidationOptions =
  CanvasActorActionValidationOptions;

/** Result of validating/normalizing a node actor extension config. */
export interface CanvasActorConfigValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly config: CanvasActorConfig | null;
}

/** Result of validating/normalizing a top-level actor world extension config. */
export interface CanvasActorWorldConfigValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly config: CanvasActorWorldConfig | null;
}

const SAFE_ACTOR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

const ACTOR_ACTION_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  "node.show": new Set(["type", "target"]),
  "node.hide": new Set(["type", "target"]),
  "node.toggle": new Set(["type", "target"]),
  "node.setProperty": new Set(["type", "target", "property", "value"]),
  "node.setData": new Set(["type", "target", "patch"]),
  "node.clearOverride": new Set(["type", "target"]),
  "group.expand": new Set(["type", "target"]),
  "group.collapse": new Set(["type", "target"]),
  "group.toggle": new Set(["type", "target"]),
  "timeline.play": new Set(["type"]),
  "timeline.pause": new Set(["type"]),
  "timeline.toggle": new Set(["type"]),
  "timeline.seek": new Set(["type", "timeMs"]),
  "timeline.gotoFrame": new Set(["type", "frame"]),
  "world.set": new Set(["type", "name", "value"]),
  "world.toggle": new Set(["type", "name"]),
  "world.increment": new Set(["type", "name", "delta"]),
  "event.emit": new Set(["type", "name", "payload"]),
  "generator.rerun": new Set(["type", "target"]),
  "camera.focus": new Set(["type", "target", "zoom", "durationMs"]),
  sequence: new Set(["type", "actions"]),
};

const ACTOR_BEHAVIOR_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "engine",
  "language",
  "program",
  "pluginId",
  "nodeType",
  "typeVersion",
  "config",
  "seed",
]);

const ACTOR_CONTROL_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "label",
  "kind",
  "action",
  "stateVariable",
]);

const ACTOR_LIFECYCLE_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "spawnAtMs",
  "despawnAtMs",
]);

const ACTOR_CONFIG_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "enabled",
  "tags",
  "state",
  "lifecycle",
  "behavior",
  "controls",
]);

const ACTOR_WORLD_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "tickRate",
  "variables",
  "maxActionsPerTick",
  "maxEventsPerTick",
]);

function hasOwnKey(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function isSafeCanvasActorName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    SAFE_ACTOR_NAME_RE.test(value) &&
    !FORBIDDEN_KEYS.has(value)
  );
}

function isSafeCanvasActorToken(value: unknown): value is string {
  return typeof value === "string" && SAFE_TOKEN_RE.test(value);
}

interface ResolvedActorActionValidationOptions {
  readonly nodeIds: ReadonlySet<string> | undefined;
  readonly groupIds: ReadonlySet<string> | undefined;
  readonly generatorIds: ReadonlySet<string> | undefined;
  readonly allowSelf: boolean;
  readonly maxSequenceDepth: number;
  readonly maxSequenceLength: number;
  readonly maxSequenceActions: number;
}

function toReadonlyIdSet(
  value: readonly string[] | ReadonlySet<string> | undefined,
): ReadonlySet<string> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof (value as ReadonlySet<string>).has === "function") {
    return value as ReadonlySet<string>;
  }
  return new Set(value as readonly string[]);
}

function clampPositiveLimit(value: number | undefined, hard: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return hard;
  }
  return Math.min(hard, Math.floor(value));
}

function resolveActorActionValidationOptions(
  options: CanvasActorActionValidationOptions = {},
): ResolvedActorActionValidationOptions {
  const document = options.document;
  const nodeIds =
    toReadonlyIdSet(options.nodeIds) ??
    (document !== undefined
      ? new Set(document.nodes.map((node) => node.id))
      : undefined);
  const groupIds =
    toReadonlyIdSet(options.groupIds) ??
    (document !== undefined
      ? new Set(
          document.nodes
            .filter((node) => node.type === "group")
            .map((node) => node.id),
        )
      : undefined);
  const generatorIds =
    toReadonlyIdSet(options.generatorIds) ??
    (document !== undefined
      ? new Set(
          document.nodes
            .filter((node) => node.type === "generator")
            .map((node) => node.id),
        )
      : undefined);
  return {
    nodeIds,
    groupIds,
    generatorIds,
    allowSelf: options.allowSelf !== false,
    maxSequenceDepth: clampPositiveLimit(
      options.maxSequenceDepth,
      CANVAS_ACTOR_LIMITS.maxActionSequenceDepth,
    ),
    maxSequenceLength: clampPositiveLimit(
      options.maxSequenceLength,
      CANVAS_ACTOR_LIMITS.maxActionSequenceLength,
    ),
    maxSequenceActions: clampPositiveLimit(
      options.maxSequenceActions,
      CANVAS_ACTOR_LIMITS.maxSequenceActions,
    ),
  };
}

/**
 * Validates and clones a bounded safe JSON value for actor state, variables,
 * patches, payloads and declarative action values.
 *
 * @param raw Candidate value.
 * @param options Bounds/flags for the target field.
 * @returns Validation result with cloned value and serialized byte length.
 */
export function validateCanvasActorJsonValue(
  raw: unknown,
  options: CanvasActorJsonValidationOptions = {},
): CanvasActorJsonValidationResult {
  const errors: string[] = [];
  const path = options.path ?? "value";
  const maxDepth = options.maxDepth ?? CANVAS_LIMITS.maxJsonDepth;
  const maxEntries = options.maxEntries ?? CANVAS_LIMITS.maxJsonEntries;
  const maxStringChars = options.maxStringChars ?? CANVAS_LIMITS.maxTextChars;
  const active = new WeakSet<object>();
  const cloneValue = (
    value: unknown,
    depth: number,
    currentPath: string,
  ): CanvasJsonValue | null => {
    if (depth > maxDepth) {
      addError(
        errors,
        currentPath,
        `exceeds maximum JSON nesting depth (${maxDepth}).`,
      );
      return null;
    }
    if (value === null || typeof value === "boolean") {
      return value;
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        addError(errors, currentPath, "must be a finite number.");
        return null;
      }
      return value;
    }
    if (typeof value === "string") {
      if (value.length > maxStringChars) {
        addError(
          errors,
          currentPath,
          `must not exceed ${maxStringChars} characters.`,
        );
        return null;
      }
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
        addError(errors, currentPath, "must not contain control characters.");
        return null;
      }
      if (containsUnsafeMarkup(value)) {
        addError(
          errors,
          currentPath,
          "must not contain HTML/scripts or javascript: URLs.",
        );
        return null;
      }
      return value;
    }
    if (typeof value !== "object") {
      addError(errors, currentPath, "must be a JSON value.");
      return null;
    }
    if (active.has(value)) {
      addError(errors, currentPath, "contains a cyclic reference.");
      return null;
    }
    active.add(value);
    try {
      if (Array.isArray(value)) {
        if (value.length > maxEntries) {
          addError(
            errors,
            currentPath,
            `must not exceed ${maxEntries} entries.`,
          );
        }
        const out: CanvasJsonValue[] = [];
        const length = Math.min(value.length, maxEntries);
        for (let index = 0; index < length; index += 1) {
          const item = value[index];
          const child = cloneValue(item, depth + 1, `${currentPath}[${index}]`);
          if (child !== null || item === null) {
            out.push(child as CanvasJsonValue);
          }
        }
        return out;
      }
      if (!isPlainRecord(value)) {
        addError(errors, currentPath, "must be a plain JSON object.");
        return null;
      }
      const keys = Object.getOwnPropertyNames(value);
      if (keys.length > maxEntries) {
        addError(errors, currentPath, `must not exceed ${maxEntries} entries.`);
      }
      const out: Record<string, CanvasJsonValue> = {};
      for (const key of keys.slice(0, maxEntries)) {
        if (FORBIDDEN_KEYS.has(key)) {
          addError(errors, currentPath, `contains forbidden key "${key}".`);
          continue;
        }
        if (key.length === 0 || key.length > 128) {
          addError(errors, currentPath, "contains an invalid key length.");
          continue;
        }
        if (/[\u0000-\u001f\u007f]/.test(key)) {
          addError(
            errors,
            currentPath,
            "contains a control character in a key.",
          );
          continue;
        }
        if (
          depth === 0 &&
          options.requireIdentifierKeys === true &&
          (!SAFE_ACTOR_NAME_RE.test(key) || FORBIDDEN_KEYS.has(key))
        ) {
          addError(
            errors,
            currentPath,
            `key "${key}" must be a safe identifier.`,
          );
          continue;
        }
        const item = value[key];
        const child = cloneValue(item, depth + 1, `${currentPath}.${key}`);
        if (child !== null || item === null) {
          out[key] = child as CanvasJsonValue;
        }
      }
      return out;
    } finally {
      active.delete(value);
    }
  };
  const cloned = cloneValue(raw, 0, path);
  let bytes = 0;
  if (cloned !== null) {
    try {
      bytes = canvasUtf8ByteLength(JSON.stringify(cloned));
    } catch {
      addError(errors, path, "is not JSON-serializable.");
    }
  }
  if (options.maxBytes !== undefined && bytes > options.maxBytes) {
    addError(errors, path, `exceeds ${options.maxBytes} bytes.`);
  }
  if (
    options.requireObject === true &&
    (cloned === null || typeof cloned !== "object" || Array.isArray(cloned))
  ) {
    if (errors.length === 0) {
      addError(errors, path, "must be a JSON object.");
    }
  }
  const valid = errors.length === 0;
  return {
    valid,
    errors,
    value: valid ? cloned : null,
    bytes,
  };
}

function validateActorJsonRecord(
  raw: unknown,
  path: string,
  errors: string[],
  options: Omit<
    CanvasActorJsonValidationOptions,
    "path" | "requireObject"
  > = {},
): Record<string, CanvasJsonValue> | null {
  const result = validateCanvasActorJsonValue(raw, {
    ...options,
    path,
    requireObject: true,
  });
  errors.push(...result.errors);
  if (
    !result.valid ||
    result.value === null ||
    typeof result.value !== "object" ||
    Array.isArray(result.value)
  ) {
    return null;
  }
  return result.value as Record<string, CanvasJsonValue>;
}

function validateActorActionTarget(
  rawTarget: unknown,
  path: string,
  errors: string[],
  kind: "node" | "group" | "generator",
  options: ResolvedActorActionValidationOptions,
): string | null {
  if (typeof rawTarget !== "string") {
    addError(errors, path, 'must be a target id or "self".');
    return null;
  }
  if (rawTarget === "self") {
    if (!options.allowSelf) {
      addError(errors, path, 'must not use "self" in this context.');
      return null;
    }
    return "self";
  }
  if (!isValidCanvasId(rawTarget)) {
    addError(errors, path, 'must be a valid target id or "self".');
    return null;
  }
  const refs =
    kind === "node"
      ? options.nodeIds
      : kind === "group"
        ? options.groupIds
        : options.generatorIds;
  if (refs !== undefined && !refs.has(rawTarget)) {
    addError(errors, path, `references missing ${kind} "${rawTarget}".`);
    return null;
  }
  return rawTarget;
}

function validateCanvasActorActionAt(
  raw: unknown,
  path: string,
  errors: string[],
  options: ResolvedActorActionValidationOptions,
  depth: number,
  counter: { total: number },
): CanvasActorAction | null {
  const before = errors.length;
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be a plain object.");
    return null;
  }
  counter.total += 1;
  if (counter.total > options.maxSequenceActions) {
    addError(
      errors,
      path,
      `sequence tree exceeds ${options.maxSequenceActions} total actions.`,
    );
    return null;
  }
  const typeRaw = raw.type;
  if (typeof typeRaw !== "string" || !hasOwnKey(ACTOR_ACTION_KEYS, typeRaw)) {
    addError(errors, `${path}.type`, "must be a supported actor action type.");
    return null;
  }
  const allowedKeys = ACTOR_ACTION_KEYS[typeRaw];
  if (allowedKeys !== undefined) {
    for (const key of Object.getOwnPropertyNames(raw)) {
      if (FORBIDDEN_KEYS.has(key)) {
        addError(errors, path, `contains forbidden key "${key}".`);
        continue;
      }
      if (!allowedKeys.has(key)) {
        addError(
          errors,
          path,
          `action "${typeRaw}" does not accept field "${key}".`,
        );
      }
    }
  }
  let action: CanvasActorAction | null = null;
  switch (typeRaw) {
    case "node.show":
    case "node.hide":
    case "node.toggle": {
      const target = validateActorActionTarget(
        raw.target,
        `${path}.target`,
        errors,
        "node",
        options,
      );
      if (target !== null) {
        action = { type: typeRaw, target };
      }
      break;
    }
    case "node.setProperty": {
      const target = validateActorActionTarget(
        raw.target,
        `${path}.target`,
        errors,
        "node",
        options,
      );
      const property = raw.property;
      let propertyValid = false;
      if (
        typeof property !== "string" ||
        !(CANVAS_NODE_MOTION_PROPERTIES as readonly string[]).includes(property)
      ) {
        addError(
          errors,
          `${path}.property`,
          "must be a supported node actor property.",
        );
      } else {
        propertyValid = true;
      }
      if (
        propertyValid &&
        !isValidCanvasMotionPropertyValue("node", property, raw.value)
      ) {
        addError(
          errors,
          `${path}.value`,
          `is not a valid value for node property "${String(property)}".`,
        );
        propertyValid = false;
      }
      if (propertyValid && target !== null) {
        action = {
          type: typeRaw,
          target,
          property: property as CanvasActorNodeProperty,
          value: raw.value as CanvasActorNodePropertyValue,
        };
      }
      break;
    }
    case "node.setData": {
      const target = validateActorActionTarget(
        raw.target,
        `${path}.target`,
        errors,
        "node",
        options,
      );
      const patch = validateActorJsonRecord(
        raw.patch,
        `${path}.patch`,
        errors,
        { maxBytes: CANVAS_ACTOR_LIMITS.maxDataPatchBytes },
      );
      if (target !== null && patch !== null) {
        action = { type: typeRaw, target, patch };
      }
      break;
    }
    case "node.clearOverride": {
      const target = validateActorActionTarget(
        raw.target,
        `${path}.target`,
        errors,
        "node",
        options,
      );
      if (target !== null) {
        action = { type: typeRaw, target };
      }
      break;
    }
    case "group.expand":
    case "group.collapse":
    case "group.toggle": {
      const target = validateActorActionTarget(
        raw.target,
        `${path}.target`,
        errors,
        "group",
        options,
      );
      if (target !== null) {
        action = { type: typeRaw, target };
      }
      break;
    }
    case "timeline.play":
    case "timeline.pause":
    case "timeline.toggle": {
      action = { type: typeRaw };
      break;
    }
    case "timeline.seek": {
      const timeMs = validateFiniteNumber(
        raw.timeMs,
        `${path}.timeMs`,
        errors,
        { min: 0, max: CANVAS_ACTOR_LIMITS.maxTimelineSeekMs },
      );
      if (timeMs !== null) {
        action = { type: typeRaw, timeMs };
      }
      break;
    }
    case "timeline.gotoFrame": {
      const frame = validateFiniteNumber(raw.frame, `${path}.frame`, errors, {
        min: 0,
        max: CANVAS_ACTOR_LIMITS.maxFrameIndex,
        integer: true,
      });
      if (frame !== null) {
        action = { type: typeRaw, frame };
      }
      break;
    }
    case "world.set": {
      if (!isSafeCanvasActorName(raw.name)) {
        addError(errors, `${path}.name`, "must be a safe world variable name.");
        break;
      }
      if (!hasOwnKey(raw, "value")) {
        addError(errors, `${path}.value`, "is required.");
        break;
      }
      const result = validateCanvasActorJsonValue(raw.value, {
        path: `${path}.value`,
        maxBytes: CANVAS_ACTOR_LIMITS.maxWorldBytes,
      });
      if (!result.valid) {
        errors.push(...result.errors);
        break;
      }
      action = {
        type: typeRaw,
        name: raw.name,
        value: result.value as CanvasJsonValue,
      };
      break;
    }
    case "world.toggle": {
      if (!isSafeCanvasActorName(raw.name)) {
        addError(errors, `${path}.name`, "must be a safe world variable name.");
        break;
      }
      action = { type: typeRaw, name: raw.name };
      break;
    }
    case "world.increment": {
      if (!isSafeCanvasActorName(raw.name)) {
        addError(errors, `${path}.name`, "must be a safe world variable name.");
        break;
      }
      const delta = validateFiniteNumber(raw.delta, `${path}.delta`, errors, {
        min: -CANVAS_ACTOR_LIMITS.maxWorldNumberMagnitude,
        max: CANVAS_ACTOR_LIMITS.maxWorldNumberMagnitude,
      });
      if (delta !== null) {
        action = { type: typeRaw, name: raw.name, delta };
      }
      break;
    }
    case "event.emit": {
      if (!isSafeCanvasActorToken(raw.name)) {
        addError(errors, `${path}.name`, "must be a safe event token.");
        break;
      }
      let payload: CanvasJsonValue | undefined;
      if (raw.payload !== undefined) {
        const result = validateCanvasActorJsonValue(raw.payload, {
          path: `${path}.payload`,
          maxBytes: CANVAS_ACTOR_LIMITS.maxEventPayloadBytes,
        });
        if (!result.valid) {
          errors.push(...result.errors);
          break;
        }
        payload = result.value as CanvasJsonValue;
      }
      action = {
        type: typeRaw,
        name: raw.name,
        ...(raw.payload !== undefined ? { payload } : {}),
      };
      break;
    }
    case "generator.rerun": {
      const target = validateActorActionTarget(
        raw.target,
        `${path}.target`,
        errors,
        "generator",
        options,
      );
      if (target !== null) {
        action = { type: typeRaw, target };
      }
      break;
    }
    case "camera.focus": {
      const target = validateActorActionTarget(
        raw.target,
        `${path}.target`,
        errors,
        "node",
        options,
      );
      let zoom: number | undefined;
      if (raw.zoom !== undefined) {
        const validated = validateFiniteNumber(
          raw.zoom,
          `${path}.zoom`,
          errors,
          {
            min: CANVAS_MOTION_LIMITS.minCameraZoom,
            max: CANVAS_MOTION_LIMITS.maxCameraZoom,
          },
        );
        if (validated !== null) {
          zoom = validated;
        }
      }
      let durationMs: number | undefined;
      if (raw.durationMs !== undefined) {
        const validated = validateFiniteNumber(
          raw.durationMs,
          `${path}.durationMs`,
          errors,
          { min: 0, max: CANVAS_ACTOR_LIMITS.maxTimelineSeekMs },
        );
        if (validated !== null) {
          durationMs = validated;
        }
      }
      if (target !== null && errors.length === before) {
        action = {
          type: typeRaw,
          target,
          ...(zoom !== undefined ? { zoom } : {}),
          ...(durationMs !== undefined ? { durationMs } : {}),
        };
      }
      break;
    }
    case "sequence": {
      if (depth + 1 > options.maxSequenceDepth) {
        addError(
          errors,
          path,
          `sequence nesting exceeds depth ${options.maxSequenceDepth}.`,
        );
        break;
      }
      if (!Array.isArray(raw.actions)) {
        addError(errors, `${path}.actions`, "must be an array of actions.");
        break;
      }
      if (raw.actions.length > options.maxSequenceLength) {
        addError(
          errors,
          `${path}.actions`,
          `must not exceed ${options.maxSequenceLength} actions.`,
        );
      }
      const nested: CanvasActorAction[] = [];
      let nestedValid = true;
      for (let index = 0; index < raw.actions.length; index += 1) {
        const child = validateCanvasActorActionAt(
          raw.actions[index],
          `${path}.actions[${index}]`,
          errors,
          options,
          depth + 1,
          counter,
        );
        if (child === null) {
          nestedValid = false;
        } else {
          nested.push(child);
        }
      }
      if (nestedValid && errors.length === before) {
        action = { type: typeRaw, actions: nested };
      }
      break;
    }
    default:
      break;
  }
  if (errors.length > before) {
    return null;
  }
  return action;
}

/**
 * Strictly validates and normalizes one closed declarative Canvas actor action.
 *
 * @param raw Candidate action object.
 * @param options Reference sets and sequence bounds.
 * @returns Validation result with normalized action when valid.
 */
export function validateCanvasActorAction(
  raw: unknown,
  options: CanvasActorActionValidationOptions = {},
): CanvasActorActionValidationResult {
  const resolved = resolveActorActionValidationOptions(options);
  const errors: string[] = [];
  const path = options.path ?? "action";
  const action = validateCanvasActorActionAt(raw, path, errors, resolved, 0, {
    total: 0,
  });
  const valid = errors.length === 0 && action !== null;
  return { valid, errors, action: valid ? action : null };
}

/**
 * Validates and returns one normalized declarative actor action or throws.
 *
 * @param raw Candidate action object.
 * @param options Reference sets and sequence bounds.
 * @returns Normalized declarative action.
 * @throws {CanvasDocumentError} When the action is invalid.
 */
export function normalizeCanvasActorAction(
  raw: unknown,
  options: CanvasActorActionValidationOptions = {},
): CanvasActorAction {
  const result = validateCanvasActorAction(raw, options);
  if (!result.valid || result.action === null) {
    throw new CanvasDocumentError(
      "INVALID_COMMAND",
      `Invalid Canvas actor action: ${result.errors[0] ?? "invalid action"}`,
      result.errors,
    );
  }
  return result.action;
}

function validateCanvasActorBehaviorAt(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
): CanvasActorBehavior | null {
  const before = errors.length;
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be a plain object.");
    return null;
  }
  const unknown = cloneUnknownFields(
    raw,
    ACTOR_BEHAVIOR_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  const engine = raw.engine;
  if (engine !== "dsl" && engine !== "plugin") {
    addError(errors, `${path}.engine`, "must equal dsl or plugin.");
  }
  let seed: number | undefined;
  if (raw.seed !== undefined) {
    const validated = validateFiniteNumber(raw.seed, `${path}.seed`, errors, {
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
      integer: true,
    });
    if (validated !== null) {
      seed = validated;
    }
  }
  if (engine === "dsl") {
    for (const field of ["pluginId", "nodeType", "typeVersion", "config"]) {
      if (raw[field] !== undefined) {
        addError(
          errors,
          `${path}.${field}`,
          "must not be set for the dsl engine.",
        );
      }
    }
    let language: "kveria-behavior-dsl" | undefined;
    if (raw.language !== undefined) {
      if (raw.language !== CANVAS_BEHAVIOR_DSL_LANGUAGE) {
        addError(
          errors,
          `${path}.language`,
          `must equal "${CANVAS_BEHAVIOR_DSL_LANGUAGE}".`,
        );
      } else {
        language = CANVAS_BEHAVIOR_DSL_LANGUAGE;
      }
    }
    let program: string | undefined;
    if (raw.program === undefined) {
      addError(errors, `${path}.program`, "is required for the dsl engine.");
    } else {
      const validated = validateStringValue(
        raw.program,
        `${path}.program`,
        errors,
        {
          allowEmpty: true,
          allowNewlines: true,
          maxChars: CANVAS_ACTOR_LIMITS.maxBehaviorProgramChars,
        },
      );
      if (validated !== null) {
        program = validated;
      }
    }
    if (errors.length > before || program === undefined) {
      return null;
    }
    return {
      ...unknown,
      engine: "dsl",
      ...(language !== undefined ? { language } : {}),
      program,
      ...(seed !== undefined ? { seed } : {}),
    } as unknown as CanvasActorBehavior;
  }
  if (engine === "plugin") {
    for (const field of ["language", "program"]) {
      if (raw[field] !== undefined) {
        addError(
          errors,
          `${path}.${field}`,
          "must not be set for the plugin engine.",
        );
      }
    }
    let pluginId: string | undefined;
    if (!isSafeCanvasActorToken(raw.pluginId)) {
      addError(errors, `${path}.pluginId`, "must be a safe plugin identifier.");
    } else {
      pluginId = raw.pluginId;
    }
    let nodeType: string | undefined;
    if (!isSafeCanvasActorToken(raw.nodeType)) {
      addError(
        errors,
        `${path}.nodeType`,
        "must be a safe plugin motion node type token.",
      );
    } else {
      nodeType = raw.nodeType;
    }
    const typeVersion = validateFiniteNumber(
      raw.typeVersion,
      `${path}.typeVersion`,
      errors,
      { min: 1, max: 100000, integer: true },
    );
    let config: Record<string, CanvasJsonValue> | undefined;
    if (raw.config !== undefined) {
      const validated = validateActorJsonRecord(
        raw.config,
        `${path}.config`,
        errors,
        { maxBytes: CANVAS_ACTOR_LIMITS.maxPluginConfigBytes },
      );
      if (validated !== null) {
        config = validated;
      }
    }
    if (
      errors.length > before ||
      pluginId === undefined ||
      nodeType === undefined ||
      typeVersion === null
    ) {
      return null;
    }
    return {
      ...unknown,
      engine: "plugin",
      pluginId,
      nodeType,
      typeVersion,
      ...(config !== undefined ? { config } : {}),
      ...(seed !== undefined ? { seed } : {}),
    } as unknown as CanvasActorBehavior;
  }
  return null;
}

function validateCanvasActorControlAt(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
  actionOptions: ResolvedActorActionValidationOptions,
): CanvasActorControl | null {
  const before = errors.length;
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be a plain object.");
    return null;
  }
  const unknown = cloneUnknownFields(
    raw,
    ACTOR_CONTROL_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  let id: string | undefined;
  if (!isValidCanvasId(raw.id)) {
    addError(errors, `${path}.id`, "must be a valid control id.");
  } else {
    id = raw.id;
  }
  let label: string | undefined;
  if (raw.label === undefined) {
    addError(errors, `${path}.label`, "is required.");
  } else {
    const validated = validateStringValue(raw.label, `${path}.label`, errors, {
      maxChars: CANVAS_ACTOR_LIMITS.maxLabelChars,
    });
    if (validated !== null) {
      label = validated;
    }
  }
  let kind: "button" | "toggle" | undefined;
  if (raw.kind !== undefined) {
    if (raw.kind !== "button" && raw.kind !== "toggle") {
      addError(errors, `${path}.kind`, "must equal button or toggle.");
    } else {
      kind = raw.kind;
    }
  }
  let action: CanvasActorAction | undefined;
  if (raw.action === undefined) {
    addError(errors, `${path}.action`, "is required.");
  } else {
    const validated = validateCanvasActorActionAt(
      raw.action,
      `${path}.action`,
      errors,
      actionOptions,
      0,
      { total: 0 },
    );
    if (validated !== null) {
      action = validated;
    }
  }
  let stateVariable: string | undefined;
  if (raw.stateVariable !== undefined) {
    if (!isSafeCanvasActorName(raw.stateVariable)) {
      addError(
        errors,
        `${path}.stateVariable`,
        "must be a safe world variable name.",
      );
    } else {
      stateVariable = raw.stateVariable;
    }
  }
  if (
    errors.length > before ||
    id === undefined ||
    label === undefined ||
    action === undefined
  ) {
    return null;
  }
  return {
    ...unknown,
    id,
    label,
    ...(kind !== undefined ? { kind } : {}),
    action,
    ...(stateVariable !== undefined ? { stateVariable } : {}),
  } as unknown as CanvasActorControl;
}

function validateCanvasActorConfigAt(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
  actionOptions: ResolvedActorActionValidationOptions,
): CanvasActorConfig | null {
  const before = errors.length;
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be a plain object.");
    return null;
  }
  const unknown = cloneUnknownFields(
    raw,
    ACTOR_CONFIG_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  if (raw.schemaVersion !== 1) {
    addError(errors, `${path}.schemaVersion`, "must equal 1.");
  }
  let enabled: boolean | undefined;
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== "boolean") {
      addError(errors, `${path}.enabled`, "must be a boolean.");
    } else {
      enabled = raw.enabled;
    }
  }
  let tags: string[] | undefined;
  if (raw.tags !== undefined) {
    if (!Array.isArray(raw.tags)) {
      addError(errors, `${path}.tags`, "must be an array of safe tokens.");
    } else {
      if (raw.tags.length > CANVAS_ACTOR_LIMITS.maxTagsPerNode) {
        addError(
          errors,
          `${path}.tags`,
          `must not exceed ${CANVAS_ACTOR_LIMITS.maxTagsPerNode} tags.`,
        );
      }
      tags = [];
      for (let index = 0; index < raw.tags.length; index += 1) {
        const tag = raw.tags[index];
        if (!isSafeCanvasActorToken(tag)) {
          addError(
            errors,
            `${path}.tags[${index}]`,
            "must be a safe actor tag token.",
          );
          continue;
        }
        tags.push(tag);
      }
    }
  }
  let state: Record<string, CanvasJsonValue> | undefined;
  if (raw.state !== undefined) {
    const validated = validateActorJsonRecord(
      raw.state,
      `${path}.state`,
      errors,
      { maxBytes: CANVAS_ACTOR_LIMITS.maxStateBytes },
    );
    if (validated !== null) {
      state = validated;
    }
  }
  let lifecycle: CanvasActorConfig["lifecycle"];
  if (raw.lifecycle !== undefined) {
    if (!isPlainRecord(raw.lifecycle)) {
      addError(errors, `${path}.lifecycle`, "must be a plain object.");
    } else {
      const lifecycleBefore = errors.length;
      const lifecycleUnknown = cloneUnknownFields(
        raw.lifecycle,
        ACTOR_LIFECYCLE_KNOWN_KEYS,
        `${path}.lifecycle`,
        errors,
        0,
        active,
      );
      let spawnAtMs: number | undefined;
      if (raw.lifecycle.spawnAtMs !== undefined) {
        const validated = validateFiniteNumber(
          raw.lifecycle.spawnAtMs,
          `${path}.lifecycle.spawnAtMs`,
          errors,
          { min: 0, max: CANVAS_ACTOR_LIMITS.maxTimelineSeekMs },
        );
        if (validated !== null) {
          spawnAtMs = validated;
        }
      }
      let despawnAtMs: number | undefined;
      if (raw.lifecycle.despawnAtMs !== undefined) {
        const validated = validateFiniteNumber(
          raw.lifecycle.despawnAtMs,
          `${path}.lifecycle.despawnAtMs`,
          errors,
          { min: 0, max: CANVAS_ACTOR_LIMITS.maxTimelineSeekMs },
        );
        if (validated !== null) {
          despawnAtMs = validated;
        }
      }
      if (
        spawnAtMs !== undefined &&
        despawnAtMs !== undefined &&
        spawnAtMs >= despawnAtMs
      ) {
        addError(
          errors,
          `${path}.lifecycle.spawnAtMs`,
          "must be less than despawnAtMs.",
        );
      }
      if (errors.length === lifecycleBefore) {
        lifecycle = {
          ...lifecycleUnknown,
          ...(spawnAtMs !== undefined ? { spawnAtMs } : {}),
          ...(despawnAtMs !== undefined ? { despawnAtMs } : {}),
        } as unknown as CanvasActorConfig["lifecycle"];
      }
    }
  }
  let behavior: CanvasActorBehavior | undefined;
  if (raw.behavior !== undefined) {
    const validated = validateCanvasActorBehaviorAt(
      raw.behavior,
      `${path}.behavior`,
      errors,
      active,
    );
    if (validated !== null) {
      behavior = validated;
    }
  }
  let controls: CanvasActorControl[] | undefined;
  if (raw.controls !== undefined) {
    if (!Array.isArray(raw.controls)) {
      addError(errors, `${path}.controls`, "must be an array.");
    } else {
      if (raw.controls.length > CANVAS_ACTOR_LIMITS.maxControlsPerNode) {
        addError(
          errors,
          `${path}.controls`,
          `must not exceed ${CANVAS_ACTOR_LIMITS.maxControlsPerNode} controls.`,
        );
      }
      controls = [];
      const seenIds = new Set<string>();
      for (let index = 0; index < raw.controls.length; index += 1) {
        const control = validateCanvasActorControlAt(
          raw.controls[index],
          `${path}.controls[${index}]`,
          errors,
          active,
          actionOptions,
        );
        if (control === null) {
          continue;
        }
        if (seenIds.has(control.id)) {
          addError(
            errors,
            `${path}.controls[${index}].id`,
            `duplicate control id "${control.id}".`,
          );
          continue;
        }
        seenIds.add(control.id);
        controls.push(control);
      }
    }
  }
  if (errors.length > before) {
    return null;
  }
  return {
    ...unknown,
    schemaVersion: 1,
    ...(enabled !== undefined ? { enabled } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(state !== undefined ? { state } : {}),
    ...(lifecycle !== undefined ? { lifecycle } : {}),
    ...(behavior !== undefined ? { behavior } : {}),
    ...(controls !== undefined ? { controls } : {}),
  } as unknown as CanvasActorConfig;
}

function validateCanvasActorWorldConfigAt(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
): CanvasActorWorldConfig | null {
  const before = errors.length;
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be a plain object.");
    return null;
  }
  const unknown = cloneUnknownFields(
    raw,
    ACTOR_WORLD_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  if (raw.schemaVersion !== 1) {
    addError(errors, `${path}.schemaVersion`, "must equal 1.");
  }
  let tickRate: number | undefined;
  if (raw.tickRate !== undefined) {
    const validated = validateFiniteNumber(
      raw.tickRate,
      `${path}.tickRate`,
      errors,
      {
        min: CANVAS_ACTOR_LIMITS.minTickRate,
        max: CANVAS_ACTOR_LIMITS.maxTickRate,
        integer: true,
      },
    );
    if (validated !== null) {
      tickRate = validated;
    }
  }
  let variables: Record<string, CanvasJsonValue> | undefined;
  if (raw.variables !== undefined) {
    const validated = validateActorJsonRecord(
      raw.variables,
      `${path}.variables`,
      errors,
      {
        maxBytes: CANVAS_ACTOR_LIMITS.maxWorldBytes,
        requireIdentifierKeys: true,
      },
    );
    if (validated !== null) {
      variables = validated;
    }
  }
  let maxActionsPerTick: number | undefined;
  if (raw.maxActionsPerTick !== undefined) {
    const validated = validateFiniteNumber(
      raw.maxActionsPerTick,
      `${path}.maxActionsPerTick`,
      errors,
      { min: 1, max: CANVAS_ACTOR_LIMITS.maxActionsPerTick, integer: true },
    );
    if (validated !== null) {
      maxActionsPerTick = validated;
    }
  }
  let maxEventsPerTick: number | undefined;
  if (raw.maxEventsPerTick !== undefined) {
    const validated = validateFiniteNumber(
      raw.maxEventsPerTick,
      `${path}.maxEventsPerTick`,
      errors,
      { min: 1, max: CANVAS_ACTOR_LIMITS.maxEventsPerTick, integer: true },
    );
    if (validated !== null) {
      maxEventsPerTick = validated;
    }
  }
  if (errors.length > before) {
    return null;
  }
  return {
    ...unknown,
    schemaVersion: 1,
    ...(tickRate !== undefined ? { tickRate } : {}),
    ...(variables !== undefined ? { variables } : {}),
    ...(maxActionsPerTick !== undefined ? { maxActionsPerTick } : {}),
    ...(maxEventsPerTick !== undefined ? { maxEventsPerTick } : {}),
  } as unknown as CanvasActorWorldConfig;
}

/**
 * Strictly validates and normalizes a node actor config extension value.
 *
 * @param raw Candidate `extensions["kveria.actor"]` value.
 * @param options Action reference sets and optional path prefix.
 * @returns Validation result with normalized config when valid.
 */
export function validateCanvasActorConfig(
  raw: unknown,
  options: CanvasActorConfigValidationOptions = {},
): CanvasActorConfigValidationResult {
  const path = options.path ?? `extensions.${CANVAS_ACTOR_EXTENSION_KEY}`;
  const errors: string[] = [];
  const active = new WeakSet<object>();
  const actionOptions = resolveActorActionValidationOptions(options);
  const config = validateCanvasActorConfigAt(
    raw,
    path,
    errors,
    active,
    actionOptions,
  );
  const valid = errors.length === 0 && config !== null;
  return { valid, errors, config: valid ? config : null };
}

/**
 * Strictly validates and normalizes a top-level actor world config extension.
 *
 * @param raw Candidate `extensions["kveria.actorWorld"]` value.
 * @param options Optional diagnostic path prefix.
 * @returns Validation result with normalized config when valid.
 */
export function validateCanvasActorWorldConfig(
  raw: unknown,
  options: { readonly path?: string } = {},
): CanvasActorWorldConfigValidationResult {
  const path = options.path ?? `extensions.${CANVAS_ACTOR_WORLD_EXTENSION_KEY}`;
  const errors: string[] = [];
  const active = new WeakSet<object>();
  const config = validateCanvasActorWorldConfigAt(raw, path, errors, active);
  const valid = errors.length === 0 && config !== null;
  return { valid, errors, config: valid ? config : null };
}

interface CanvasActorReferenceSets {
  readonly nodeIds: ReadonlySet<string>;
  readonly groupIds: ReadonlySet<string>;
  readonly generatorIds: ReadonlySet<string>;
}

function appendCanvasActorTargetReferenceErrors(
  target: string,
  path: string,
  errors: string[],
  kind: "node" | "group" | "generator",
  refs: CanvasActorReferenceSets,
): void {
  if (target === "self") {
    return;
  }
  if (kind === "node") {
    if (!refs.nodeIds.has(target)) {
      addError(errors, path, `references missing node "${target}".`);
    }
    return;
  }
  if (kind === "group") {
    if (!refs.groupIds.has(target)) {
      addError(
        errors,
        path,
        refs.nodeIds.has(target)
          ? `target node "${target}" is not a group node.`
          : `references missing group node "${target}".`,
      );
    }
    return;
  }
  if (!refs.generatorIds.has(target)) {
    addError(
      errors,
      path,
      refs.nodeIds.has(target)
        ? `target node "${target}" is not a generator node.`
        : `references missing generator node "${target}".`,
    );
  }
}

function appendCanvasActorActionReferenceErrors(
  action: CanvasActorAction,
  path: string,
  errors: string[],
  refs: CanvasActorReferenceSets,
): void {
  switch (action.type) {
    case "node.show":
    case "node.hide":
    case "node.toggle":
    case "node.setProperty":
    case "node.setData":
    case "node.clearOverride":
    case "camera.focus":
      appendCanvasActorTargetReferenceErrors(
        action.target,
        `${path}.target`,
        errors,
        "node",
        refs,
      );
      break;
    case "group.expand":
    case "group.collapse":
    case "group.toggle":
      appendCanvasActorTargetReferenceErrors(
        action.target,
        `${path}.target`,
        errors,
        "group",
        refs,
      );
      break;
    case "generator.rerun":
      appendCanvasActorTargetReferenceErrors(
        action.target,
        `${path}.target`,
        errors,
        "generator",
        refs,
      );
      break;
    case "sequence":
      for (let index = 0; index < action.actions.length; index += 1) {
        const child = action.actions[index];
        if (child !== undefined) {
          appendCanvasActorActionReferenceErrors(
            child,
            `${path}.actions[${index}]`,
            errors,
            refs,
          );
        }
      }
      break;
    default:
      break;
  }
}

function validateResourceRef(
  raw: unknown,
  path: string,
  errors: string[],
  extraKnownKeys?: ReadonlySet<string>,
): CanvasResourceRef | null {
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be a resource reference object.");
    return null;
  }
  const sourceRefIdRaw = raw.sourceRefId;
  if (!isValidCanvasId(sourceRefIdRaw)) {
    addError(
      errors,
      `${path}.sourceRefId`,
      "must be a valid SourceRef identifier.",
    );
  }
  if (!isSafeRelativeVaultPath(raw.path)) {
    addError(
      errors,
      `${path}.path`,
      "must be a safe relative Vault path without traversal, schemes or host paths.",
    );
  }
  let docId: string | undefined;
  if (raw.docId !== undefined) {
    if (
      typeof raw.docId !== "string" ||
      !SAFE_TOKEN_RE.test(raw.docId) ||
      raw.docId.length > 128
    ) {
      addError(errors, `${path}.docId`, "must be a safe document identifier.");
    } else {
      docId = raw.docId;
    }
  }
  let sha256: string | undefined;
  if (raw.sha256 !== undefined) {
    if (typeof raw.sha256 !== "string" || !SHA256_RE.test(raw.sha256)) {
      addError(
        errors,
        `${path}.sha256`,
        "must be a 64-character SHA-256 digest.",
      );
    } else {
      sha256 = raw.sha256.toLowerCase();
    }
  }
  let span: CanvasSpanRef | undefined;
  if (raw.span !== undefined) {
    if (!isPlainRecord(raw.span)) {
      addError(errors, `${path}.span`, "must be an object.");
    } else {
      const charStart = validateFiniteNumber(
        raw.span.charStart,
        `${path}.span.charStart`,
        errors,
        { min: 0, integer: true },
      );
      const charEnd = validateFiniteNumber(
        raw.span.charEnd,
        `${path}.span.charEnd`,
        errors,
        { min: 0, integer: true },
      );
      if (charStart !== null && charEnd !== null && charEnd <= charStart) {
        addError(
          errors,
          `${path}.span`,
          "charEnd must be greater than charStart.",
        );
      }
      const quote =
        raw.span.quote !== undefined
          ? validateStringValue(raw.span.quote, `${path}.span.quote`, errors, {
              allowEmpty: true,
              allowNewlines: true,
              maxChars: CANVAS_LIMITS.maxTextChars,
            })
          : undefined;
      let quoteSha256: string | undefined;
      if (raw.span.quoteSha256 !== undefined) {
        if (
          typeof raw.span.quoteSha256 !== "string" ||
          !SHA256_RE.test(raw.span.quoteSha256)
        ) {
          addError(
            errors,
            `${path}.span.quoteSha256`,
            "must be a 64-character SHA-256 digest.",
          );
        } else {
          quoteSha256 = raw.span.quoteSha256.toLowerCase();
        }
      }
      const blockId =
        raw.span.blockId === undefined || raw.span.blockId === null
          ? raw.span.blockId
          : validateStringValue(
              raw.span.blockId,
              `${path}.span.blockId`,
              errors,
              {
                allowEmpty: false,
              },
            );
      if (charStart !== null && charEnd !== null) {
        span = {
          charStart,
          charEnd,
          ...(quote !== null && quote !== undefined ? { quote } : {}),
          ...(quoteSha256 !== undefined ? { quoteSha256 } : {}),
          ...(blockId !== undefined ? { blockId } : {}),
        };
      }
    }
  }
  let visualAnchor: CanvasVisualAnchorRef | undefined;
  if (raw.visualAnchor !== undefined) {
    if (!isPlainRecord(raw.visualAnchor)) {
      addError(errors, `${path}.visualAnchor`, "must be an object.");
    } else {
      const anchorId = raw.visualAnchor.anchorId;
      if (!isSafeAnchorId(anchorId)) {
        addError(
          errors,
          `${path}.visualAnchor.anchorId`,
          "must be a safe anchor identifier.",
        );
      }
      let pageOrEntry: string | number | undefined;
      if (raw.visualAnchor.pageOrEntry !== undefined) {
        if (typeof raw.visualAnchor.pageOrEntry === "number") {
          if (
            !Number.isFinite(raw.visualAnchor.pageOrEntry) ||
            raw.visualAnchor.pageOrEntry < 0
          ) {
            addError(
              errors,
              `${path}.visualAnchor.pageOrEntry`,
              "must be a non-negative finite number.",
            );
          } else {
            pageOrEntry = raw.visualAnchor.pageOrEntry;
          }
        } else if (typeof raw.visualAnchor.pageOrEntry === "string") {
          const validated = validateStringValue(
            raw.visualAnchor.pageOrEntry,
            `${path}.visualAnchor.pageOrEntry`,
            errors,
            { allowEmpty: false, maxChars: 128 },
          );
          if (validated !== null) {
            pageOrEntry = validated;
          }
        } else {
          addError(
            errors,
            `${path}.visualAnchor.pageOrEntry`,
            "must be a string or number.",
          );
        }
      }
      let bbox: CanvasNormalizedBbox | undefined;
      if (raw.visualAnchor.bbox !== undefined) {
        if (!isPlainRecord(raw.visualAnchor.bbox)) {
          addError(errors, `${path}.visualAnchor.bbox`, "must be an object.");
        } else {
          const x = validateNormalizedUnit(
            raw.visualAnchor.bbox.x,
            `${path}.visualAnchor.bbox.x`,
            errors,
          );
          const y = validateNormalizedUnit(
            raw.visualAnchor.bbox.y,
            `${path}.visualAnchor.bbox.y`,
            errors,
          );
          const width = validateNormalizedUnit(
            raw.visualAnchor.bbox.width,
            `${path}.visualAnchor.bbox.width`,
            errors,
          );
          const height = validateNormalizedUnit(
            raw.visualAnchor.bbox.height,
            `${path}.visualAnchor.bbox.height`,
            errors,
          );
          if (x !== null && y !== null && width !== null && height !== null) {
            if (x + width > 1.000001 || y + height > 1.000001) {
              addError(
                errors,
                `${path}.visualAnchor.bbox`,
                "must stay within [0, 1] bounds.",
              );
            } else {
              bbox = { x, y, width, height };
            }
          }
        }
      }
      if (isSafeAnchorId(anchorId)) {
        visualAnchor = {
          anchorId,
          ...(pageOrEntry !== undefined ? { pageOrEntry } : {}),
          ...(bbox !== undefined ? { bbox } : {}),
        };
      }
    }
  }
  void extraKnownKeys;
  if (!isValidCanvasId(sourceRefIdRaw) || !isSafeRelativeVaultPath(raw.path)) {
    return null;
  }
  return {
    sourceRefId: sourceRefIdRaw,
    path: raw.path,
    ...(docId !== undefined ? { docId } : {}),
    ...(sha256 !== undefined ? { sha256 } : {}),
    ...(span !== undefined ? { span } : {}),
    ...(visualAnchor !== undefined ? { visualAnchor } : {}),
  };
}

function isSafeAnchorId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)
  );
}

function validateNormalizedUnit(
  value: unknown,
  path: string,
  errors: string[],
): number | null {
  return validateFiniteNumber(value, path, errors, { min: 0, max: 1 });
}

function validateNodeStyle(
  raw: unknown,
  path: string,
  errors: string[],
): CanvasNodeStyle | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be an object.");
    return undefined;
  }
  const style: {
    fill?: string;
    stroke?: string;
    textColor?: string;
    opacity?: number;
    strokeWidth?: number;
    fontSize?: number;
  } = {};
  for (const key of ["fill", "stroke", "textColor"] as const) {
    const value = raw[key];
    if (value !== undefined) {
      if (!isValidCanvasColor(value)) {
        addError(errors, `${path}.${key}`, "must be a safe allowlisted color.");
      } else {
        style[key] = value;
      }
    }
  }
  if (raw.opacity !== undefined) {
    const opacity = validateNormalizedUnit(
      raw.opacity,
      `${path}.opacity`,
      errors,
    );
    if (opacity !== null) {
      style.opacity = opacity;
    }
  }
  if (raw.strokeWidth !== undefined) {
    const strokeWidth = validateFiniteNumber(
      raw.strokeWidth,
      `${path}.strokeWidth`,
      errors,
      {
        min: CANVAS_LIMITS.minStrokeWidth,
        max: CANVAS_LIMITS.maxStrokeWidth,
      },
    );
    if (strokeWidth !== null) {
      style.strokeWidth = strokeWidth;
    }
  }
  if (raw.fontSize !== undefined) {
    const fontSize = validateFiniteNumber(
      raw.fontSize,
      `${path}.fontSize`,
      errors,
      {
        min: CANVAS_MOTION_LIMITS.minFontSize,
        max: CANVAS_MOTION_LIMITS.maxFontSize,
      },
    );
    if (fontSize !== null) {
      style.fontSize = fontSize;
    }
  }
  return style;
}

function validatePorts(
  raw: unknown,
  path: string,
  errors: string[],
): CanvasPortDefinition[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    addError(errors, path, "must be an array.");
    return undefined;
  }
  if (raw.length > CANVAS_LIMITS.maxPortsPerNode) {
    addError(
      errors,
      path,
      `must not exceed ${CANVAS_LIMITS.maxPortsPerNode} ports.`,
    );
    return undefined;
  }
  const ports: CanvasPortDefinition[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainRecord(item)) {
      addError(errors, itemPath, "must be an object.");
      continue;
    }
    if (!isValidCanvasId(item.id)) {
      addError(errors, `${itemPath}.id`, "must be a valid port id.");
      continue;
    }
    if (seen.has(item.id)) {
      addError(errors, `${itemPath}.id`, `duplicate port id "${item.id}".`);
      continue;
    }
    seen.add(item.id);
    if (
      item.direction !== "input" &&
      item.direction !== "output" &&
      item.direction !== "inout"
    ) {
      addError(
        errors,
        `${itemPath}.direction`,
        "must be input, output or inout.",
      );
      continue;
    }
    const label =
      item.label !== undefined
        ? validateStringValue(item.label, `${itemPath}.label`, errors, {
            allowEmpty: true,
            maxChars: 128,
          })
        : undefined;
    let dataType: string | undefined;
    if (item.dataType !== undefined) {
      if (
        typeof item.dataType !== "string" ||
        !SAFE_TOKEN_RE.test(item.dataType)
      ) {
        addError(errors, `${itemPath}.dataType`, "must be a safe type token.");
      } else {
        dataType = item.dataType;
      }
    }
    let multiple: boolean | undefined;
    if (item.multiple !== undefined) {
      if (typeof item.multiple !== "boolean") {
        addError(errors, `${itemPath}.multiple`, "must be a boolean.");
      } else {
        multiple = item.multiple;
      }
    }
    ports.push({
      id: item.id,
      direction: item.direction,
      ...(label !== null && label !== undefined ? { label } : {}),
      ...(dataType !== undefined ? { dataType } : {}),
      ...(multiple !== undefined ? { multiple } : {}),
    });
  }
  return ports;
}

/**
 * Validates generator node data (`engine: "dsl" | "plugin"`).
 *
 * @param rawData Candidate generator node data record.
 * @param path Diagnostic path prefix.
 * @param errors Mutable validation error collector.
 * @param active Cycle guard shared with document validation.
 * @returns Normalized generator data record.
 */
export function validateCanvasGeneratorData(
  rawData: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object> = new WeakSet<object>(),
): Record<string, unknown> {
  if (!isPlainRecord(rawData)) {
    addError(errors, path, "must be an object.");
    return {};
  }
  const out: Record<string, unknown> = {
    ...cloneUnknownFields(
      rawData,
      GENERATOR_DATA_KNOWN_KEYS,
      path,
      errors,
      0,
      active,
    ),
  };
  const title = validateStringValue(rawData.title, `${path}.title`, errors, {
    allowEmpty: true,
    maxChars: CANVAS_LIMITS.maxTitleChars,
  });
  if (title !== null) {
    out.title = title;
  }
  const engineRaw = rawData.engine;
  const engineValid = engineRaw === "dsl" || engineRaw === "plugin";
  if (!engineValid) {
    addError(errors, `${path}.engine`, "must equal dsl or plugin.");
  }
  const modeRaw = rawData.mode;
  if (modeRaw !== "live" && modeRaw !== "bake") {
    addError(errors, `${path}.mode`, "must equal live or bake.");
  } else {
    out.mode = modeRaw;
  }
  if (rawData.seed !== undefined) {
    const seed = validateFiniteNumber(rawData.seed, `${path}.seed`, errors, {
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
      integer: true,
    });
    if (seed !== null) {
      out.seed = seed;
    }
  }
  if (rawData.language !== undefined) {
    if (rawData.language !== "kveria-motion-dsl") {
      addError(errors, `${path}.language`, 'must equal "kveria-motion-dsl".');
    } else {
      out.language = rawData.language;
    }
  }
  if (engineValid) {
    out.engine = engineRaw;
  }
  if (engineRaw === "dsl") {
    if (rawData.program !== undefined) {
      const program = validateStringValue(
        rawData.program,
        `${path}.program`,
        errors,
        {
          allowEmpty: true,
          allowNewlines: true,
          maxChars: CANVAS_MOTION_LIMITS.maxProgramChars,
        },
      );
      if (program !== null) {
        out.program = program;
      }
    } else {
      addError(errors, `${path}.program`, "is required for the dsl engine.");
    }
    for (const field of ["pluginId", "nodeType", "typeVersion", "config"]) {
      if (rawData[field] !== undefined) {
        addError(
          errors,
          `${path}.${field}`,
          "must not be set for the dsl engine.",
        );
      }
    }
  } else if (engineRaw === "plugin") {
    if (rawData.program !== undefined) {
      addError(
        errors,
        `${path}.program`,
        "must not be set for the plugin engine.",
      );
    }
    const safeToken = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
    if (
      typeof rawData.pluginId !== "string" ||
      !safeToken.test(rawData.pluginId)
    ) {
      addError(errors, `${path}.pluginId`, "must be a safe plugin identifier.");
    } else {
      out.pluginId = rawData.pluginId;
    }
    if (
      typeof rawData.nodeType !== "string" ||
      !safeToken.test(rawData.nodeType)
    ) {
      addError(
        errors,
        `${path}.nodeType`,
        "must be a safe plugin motion node type token.",
      );
    } else {
      out.nodeType = rawData.nodeType;
    }
    const typeVersion = validateFiniteNumber(
      rawData.typeVersion,
      `${path}.typeVersion`,
      errors,
      { min: 1, max: 100000, integer: true },
    );
    if (typeVersion !== null) {
      out.typeVersion = typeVersion;
    }
    if (rawData.config === undefined) {
      addError(
        errors,
        `${path}.config`,
        "is required for the plugin engine and must be a JSON object.",
      );
    } else {
      const config = validateSafeJsonValue(
        rawData.config,
        `${path}.config`,
        errors,
        0,
        active,
      );
      if (
        config !== null &&
        typeof config === "object" &&
        !Array.isArray(config)
      ) {
        out.config = config;
      } else if (
        config !== null ||
        rawData.config === null ||
        typeof rawData.config === "number" ||
        typeof rawData.config === "string" ||
        typeof rawData.config === "boolean"
      ) {
        addError(errors, `${path}.config`, "must be a JSON object.");
      }
    }
  }
  return out;
}

function validateNodeData(
  nodeType: string,
  rawData: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
): Record<string, unknown> {
  if (!isPlainRecord(rawData)) {
    addError(errors, path, "must be an object.");
    return {};
  }
  if (nodeType === "generator") {
    return validateCanvasGeneratorData(rawData, path, errors, active);
  }
  if (nodeType === "control") {
    const out = cloneUnknownFields(
      rawData,
      new Set(["title", "text"]),
      path,
      errors,
      0,
      active,
    );
    for (const field of ["title", "text"] as const) {
      if (rawData[field] === undefined) {
        continue;
      }
      const value = validateStringValue(
        rawData[field],
        `${path}.${field}`,
        errors,
        {
          allowEmpty: true,
          ...(field === "text" ? { allowNewlines: true } : {}),
          maxChars:
            field === "title"
              ? CANVAS_LIMITS.maxTitleChars
              : CANVAS_LIMITS.maxTextChars,
        },
      );
      if (value !== null) {
        out[field] = value;
      }
    }
    return out;
  }
  if (!NODE_TYPE_SET.has(nodeType)) {
    const cloned = validateSafeJsonValue(rawData, path, errors, 0, active);
    return cloned !== null &&
      typeof cloned === "object" &&
      !Array.isArray(cloned)
      ? (cloned as Record<string, unknown>)
      : {};
  }
  const unknown = cloneUnknownFields(
    rawData,
    new Set([
      "title",
      "text",
      "excerpt",
      "reference",
      "mimeType",
      "alt",
      "pageIndex",
      "anchorId",
      "quote",
      "citation",
      "latex",
      "displayMode",
      "color",
      "collapsed",
    ]),
    path,
    errors,
    0,
    active,
  );
  const out: Record<string, unknown> = { ...unknown };
  if (rawData.title !== undefined) {
    const title = validateStringValue(rawData.title, `${path}.title`, errors, {
      allowEmpty: true,
      maxChars: CANVAS_LIMITS.maxTitleChars,
    });
    if (title !== null) {
      out.title = title;
    }
  }
  if (nodeType === "note") {
    const text = validateStringValue(rawData.text, `${path}.text`, errors, {
      allowEmpty: true,
      allowNewlines: true,
      maxChars: CANVAS_LIMITS.maxTextChars,
    });
    if (text !== null) {
      out.text = text;
    }
  } else if (nodeType === "math") {
    const latex = validateStringValue(
      rawData.latex ?? "",
      `${path}.latex`,
      errors,
      {
        allowEmpty: true,
        allowNewlines: true,
        maxChars: CANVAS_LIMITS.maxTextChars,
      },
    );
    if (latex !== null) {
      out.latex = latex;
    }
    if (rawData.displayMode !== undefined) {
      if (typeof rawData.displayMode !== "boolean") {
        addError(errors, `${path}.displayMode`, "must be a boolean.");
      } else {
        out.displayMode = rawData.displayMode;
      }
    }
  } else if (nodeType === "group") {
    const title = validateStringValue(
      rawData.title ?? "",
      `${path}.title`,
      errors,
      { allowEmpty: true, maxChars: CANVAS_LIMITS.maxTitleChars },
    );
    out.title = title ?? "";
    if (rawData.color !== undefined) {
      if (!isValidCanvasColor(rawData.color)) {
        addError(errors, `${path}.color`, "must be a safe allowlisted color.");
      } else {
        out.color = rawData.color;
      }
    }
    if (rawData.collapsed !== undefined) {
      if (typeof rawData.collapsed !== "boolean") {
        addError(errors, `${path}.collapsed`, "must be a boolean.");
      } else {
        out.collapsed = rawData.collapsed;
      }
    }
  } else if (
    nodeType === "vault-note" ||
    nodeType === "file" ||
    nodeType === "image" ||
    nodeType === "visual-reference"
  ) {
    const ref = validateResourceRef(
      rawData.reference,
      `${path}.reference`,
      errors,
    );
    if (ref !== null) {
      out.reference = ref;
    }
    if (nodeType === "vault-note" && rawData.excerpt !== undefined) {
      const excerpt = validateStringValue(
        rawData.excerpt,
        `${path}.excerpt`,
        errors,
        {
          allowEmpty: true,
          allowNewlines: true,
          maxChars: CANVAS_LIMITS.maxTextChars,
        },
      );
      if (excerpt !== null) {
        out.excerpt = excerpt;
      }
    }
    if (
      (nodeType === "file" || nodeType === "image") &&
      rawData.mimeType !== undefined
    ) {
      if (
        typeof rawData.mimeType !== "string" ||
        !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(
          rawData.mimeType,
        )
      ) {
        addError(errors, `${path}.mimeType`, "must be a safe MIME type.");
      } else {
        out.mimeType = rawData.mimeType;
      }
    }
    if (nodeType === "image" && rawData.alt !== undefined) {
      const alt = validateStringValue(rawData.alt, `${path}.alt`, errors, {
        allowEmpty: true,
        maxChars: CANVAS_LIMITS.maxTitleChars,
      });
      if (alt !== null) {
        out.alt = alt;
      }
    }
    if (nodeType === "visual-reference") {
      if (rawData.pageIndex !== undefined) {
        const pageIndex = validateFiniteNumber(
          rawData.pageIndex,
          `${path}.pageIndex`,
          errors,
          { min: 0, integer: true, max: 1_000_000 },
        );
        if (pageIndex !== null) {
          out.pageIndex = pageIndex;
        }
      }
      if (rawData.anchorId !== undefined) {
        if (!isSafeAnchorId(rawData.anchorId)) {
          addError(errors, `${path}.anchorId`, "must be a safe anchor id.");
        } else {
          out.anchorId = rawData.anchorId;
        }
      }
      if (rawData.quote !== undefined) {
        const quote = validateStringValue(
          rawData.quote,
          `${path}.quote`,
          errors,
          {
            allowEmpty: true,
            allowNewlines: true,
            maxChars: CANVAS_LIMITS.maxTextChars,
          },
        );
        if (quote !== null) {
          out.quote = quote;
        }
      }
    }
  } else if (nodeType === "evidence") {
    if (rawData.text !== undefined) {
      const text = validateStringValue(rawData.text, `${path}.text`, errors, {
        allowEmpty: true,
        allowNewlines: true,
        maxChars: CANVAS_LIMITS.maxTextChars,
      });
      if (text !== null) {
        out.text = text;
      }
    }
    if (rawData.citation !== undefined) {
      const citation = validateStringValue(
        rawData.citation,
        `${path}.citation`,
        errors,
        { allowEmpty: true, maxChars: CANVAS_LIMITS.maxTitleChars },
      );
      if (citation !== null) {
        out.citation = citation;
      }
    }
    if (rawData.reference !== undefined) {
      const ref = validateResourceRef(
        rawData.reference,
        `${path}.reference`,
        errors,
      );
      if (ref !== null) {
        out.reference = ref;
      }
    }
  }
  return out;
}

function validateNode(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
): CanvasNode | null {
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be an object.");
    return null;
  }
  const id = raw.id;
  if (!isValidCanvasId(id)) {
    addError(errors, `${path}.id`, "must be a valid node id.");
    return null;
  }
  const type = raw.type;
  if (
    typeof type !== "string" ||
    !SAFE_TOKEN_RE.test(type) ||
    type.length > 64
  ) {
    addError(
      errors,
      `${path}.type`,
      "must be a safe non-empty node type string.",
    );
    return null;
  }
  const typeVersion =
    raw.typeVersion === undefined
      ? 1
      : validateFiniteNumber(raw.typeVersion, `${path}.typeVersion`, errors, {
          min: 1,
          integer: true,
          max: 100000,
        });
  if (typeVersion === null) {
    return null;
  }
  if (!isPlainRecord(raw.position)) {
    addError(errors, `${path}.position`, "must be an object with x and y.");
    return null;
  }
  const x = validateCoordinate(raw.position.x, `${path}.position.x`, errors);
  const y = validateCoordinate(raw.position.y, `${path}.position.y`, errors);
  if (!isPlainRecord(raw.size)) {
    addError(
      errors,
      `${path}.size`,
      "must be an object with width and height.",
    );
    return null;
  }
  const width = validateFiniteNumber(
    raw.size.width,
    `${path}.size.width`,
    errors,
    {
      min: 1,
      max: CANVAS_LIMITS.maxNodeSize,
    },
  );
  const height = validateFiniteNumber(
    raw.size.height,
    `${path}.size.height`,
    errors,
    {
      min: 1,
      max: CANVAS_LIMITS.maxNodeSize,
    },
  );
  if (x === null || y === null || width === null || height === null) {
    return null;
  }
  let zIndex: number | undefined;
  if (raw.zIndex !== undefined) {
    const validated = validateFiniteNumber(
      raw.zIndex,
      `${path}.zIndex`,
      errors,
      {
        min: -1_000_000,
        max: 1_000_000,
        integer: true,
      },
    );
    if (validated !== null) {
      zIndex = validated;
    }
  }
  let layerId: string | undefined;
  if (raw.layerId !== undefined) {
    if (!isValidCanvasId(raw.layerId)) {
      addError(errors, `${path}.layerId`, "must be a valid layer id.");
    } else {
      layerId = raw.layerId;
    }
  }
  let parentId: string | undefined;
  if (raw.parentId !== undefined) {
    if (!isValidCanvasId(raw.parentId)) {
      addError(errors, `${path}.parentId`, "must be a valid parent node id.");
    } else {
      parentId = raw.parentId;
    }
  }
  const data = validateNodeData(type, raw.data, `${path}.data`, errors, active);
  const ports = validatePorts(raw.ports, `${path}.ports`, errors);
  const style = validateNodeStyle(raw.style, `${path}.style`, errors);
  let extensions = validateExtensionObject(
    raw.extensions,
    `${path}.extensions`,
    errors,
    active,
  );
  if (
    extensions !== undefined &&
    hasOwnKey(extensions, CANVAS_ACTOR_EXTENSION_KEY)
  ) {
    const actorOptions = resolveActorActionValidationOptions({});
    const actorConfig = validateCanvasActorConfigAt(
      extensions[CANVAS_ACTOR_EXTENSION_KEY],
      `${path}.extensions.${CANVAS_ACTOR_EXTENSION_KEY}`,
      errors,
      active,
      actorOptions,
    );
    if (actorConfig !== null) {
      extensions = {
        ...extensions,
        [CANVAS_ACTOR_EXTENSION_KEY]: actorConfig as unknown as CanvasJsonValue,
      };
    }
  }
  const unknown = cloneUnknownFields(
    raw,
    NODE_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  return {
    ...unknown,
    id,
    type,
    typeVersion,
    position: { x, y },
    size: { width, height },
    ...(zIndex !== undefined ? { zIndex } : {}),
    ...(layerId !== undefined ? { layerId } : {}),
    ...(parentId !== undefined ? { parentId } : {}),
    data,
    ...(ports !== undefined ? { ports } : {}),
    ...(style !== undefined ? { style } : {}),
    ...(extensions !== undefined ? { extensions } : {}),
  } as CanvasNode;
}

function validateEdge(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
  nodeById: ReadonlyMap<string, CanvasNode>,
): CanvasEdge | null {
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be an object.");
    return null;
  }
  const id = raw.id;
  if (!isValidCanvasId(id)) {
    addError(errors, `${path}.id`, "must be a valid edge id.");
    return null;
  }
  const typeVersion =
    raw.typeVersion === undefined
      ? 1
      : validateFiniteNumber(raw.typeVersion, `${path}.typeVersion`, errors, {
          min: 1,
          integer: true,
          max: 100000,
        });
  if (typeVersion === null) {
    return null;
  }
  const source = raw.source;
  const target = raw.target;
  if (!isValidCanvasId(source)) {
    addError(errors, `${path}.source`, "must be a valid node id.");
    return null;
  }
  if (!isValidCanvasId(target)) {
    addError(errors, `${path}.target`, "must be a valid node id.");
    return null;
  }
  const sourceNode = nodeById.get(source);
  const targetNode = nodeById.get(target);
  if (sourceNode === undefined) {
    addError(errors, `${path}.source`, `references missing node "${source}".`);
  }
  if (targetNode === undefined) {
    addError(errors, `${path}.target`, `references missing node "${target}".`);
  }
  let type: string = "default";
  if (raw.type !== undefined) {
    if (
      typeof raw.type !== "string" ||
      !SAFE_TOKEN_RE.test(raw.type) ||
      raw.type.length > 64
    ) {
      addError(errors, `${path}.type`, "must be a safe edge type token.");
    } else {
      type = raw.type;
    }
  }
  let sourcePort: string | undefined;
  if (raw.sourcePort !== undefined) {
    if (!isValidCanvasId(raw.sourcePort)) {
      addError(errors, `${path}.sourcePort`, "must be a valid port id.");
    } else {
      sourcePort = raw.sourcePort;
      if (sourceNode !== undefined) {
        const port = sourceNode.ports?.find((item) => item.id === sourcePort);
        if (port === undefined) {
          addError(
            errors,
            `${path}.sourcePort`,
            `node "${source}" has no declared port "${sourcePort}".`,
          );
        } else if (port.direction === "input") {
          addError(
            errors,
            `${path}.sourcePort`,
            `source port "${sourcePort}" must have output or inout direction.`,
          );
        }
      }
    }
  }
  let targetPort: string | undefined;
  if (raw.targetPort !== undefined) {
    if (!isValidCanvasId(raw.targetPort)) {
      addError(errors, `${path}.targetPort`, "must be a valid port id.");
    } else {
      targetPort = raw.targetPort;
      if (targetNode !== undefined) {
        const port = targetNode.ports?.find((item) => item.id === targetPort);
        if (port === undefined) {
          addError(
            errors,
            `${path}.targetPort`,
            `node "${target}" has no declared port "${targetPort}".`,
          );
        } else if (port.direction === "output") {
          addError(
            errors,
            `${path}.targetPort`,
            `target port "${targetPort}" must have input or inout direction.`,
          );
        }
      }
    }
  }
  let label: string | undefined;
  if (raw.label !== undefined) {
    const validated = validateStringValue(raw.label, `${path}.label`, errors, {
      allowEmpty: true,
      maxChars: CANVAS_LIMITS.maxTitleChars,
    });
    if (validated !== null) {
      label = validated;
    }
  }
  let dataType: string | undefined;
  if (raw.dataType !== undefined) {
    if (typeof raw.dataType !== "string" || !SAFE_TOKEN_RE.test(raw.dataType)) {
      addError(errors, `${path}.dataType`, "must be a safe data type token.");
    } else {
      dataType = raw.dataType;
    }
  }
  let layerId: string | undefined;
  if (raw.layerId !== undefined) {
    if (!isValidCanvasId(raw.layerId)) {
      addError(errors, `${path}.layerId`, "must be a valid layer id.");
    } else {
      layerId = raw.layerId;
    }
  }
  const style = validateNodeStyle(raw.style, `${path}.style`, errors);
  const extensions = validateExtensionObject(
    raw.extensions,
    `${path}.extensions`,
    errors,
    active,
  );
  const unknown = cloneUnknownFields(
    raw,
    EDGE_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  void EDGE_TYPE_SET;
  return {
    ...unknown,
    id,
    typeVersion,
    source,
    target,
    ...(sourcePort !== undefined ? { sourcePort } : {}),
    ...(targetPort !== undefined ? { targetPort } : {}),
    type,
    ...(label !== undefined ? { label } : {}),
    ...(dataType !== undefined ? { dataType } : {}),
    ...(layerId !== undefined ? { layerId } : {}),
    ...(style !== undefined ? { style } : {}),
    ...(extensions !== undefined ? { extensions } : {}),
  } as CanvasEdge;
}

function validateLayer(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
): CanvasLayer | null {
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be an object.");
    return null;
  }
  if (!isValidCanvasId(raw.id)) {
    addError(errors, `${path}.id`, "must be a valid layer id.");
    return null;
  }
  const name = validateStringValue(raw.name, `${path}.name`, errors, {
    allowEmpty: false,
    maxChars: 160,
  });
  const order = validateFiniteNumber(raw.order, `${path}.order`, errors, {
    min: -1_000_000,
    max: 1_000_000,
  });
  if (typeof raw.visible !== "boolean") {
    addError(errors, `${path}.visible`, "must be a boolean.");
  }
  if (typeof raw.locked !== "boolean") {
    addError(errors, `${path}.locked`, "must be a boolean.");
  }
  const opacity = validateFiniteNumber(raw.opacity, `${path}.opacity`, errors, {
    min: 0,
    max: 1,
  });
  let kind: CanvasLayer["kind"];
  if (raw.kind !== undefined) {
    if (
      raw.kind !== "background" &&
      raw.kind !== "default" &&
      raw.kind !== "foreground"
    ) {
      addError(
        errors,
        `${path}.kind`,
        "must be background, default or foreground.",
      );
    } else {
      kind = raw.kind;
    }
  }
  if (
    name === null ||
    order === null ||
    opacity === null ||
    !isValidCanvasId(raw.id)
  ) {
    return null;
  }
  const extensions = validateExtensionObject(
    raw.extensions,
    `${path}.extensions`,
    errors,
    active,
  );
  const unknown = cloneUnknownFields(
    raw,
    LAYER_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  return {
    ...unknown,
    id: raw.id,
    name,
    order,
    visible: raw.visible as boolean,
    locked: raw.locked as boolean,
    opacity,
    ...(kind !== undefined ? { kind } : {}),
    ...(extensions !== undefined ? { extensions } : {}),
  } as CanvasLayer;
}

function validateResource(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
): CanvasResource | null {
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be an object.");
    return null;
  }
  if (!isValidCanvasId(raw.id)) {
    addError(errors, `${path}.id`, "must be a valid resource id.");
    return null;
  }
  const ref = validateResourceRef(raw, path, errors);
  if (ref === null) {
    return null;
  }
  let kind: CanvasResource["kind"];
  if (raw.kind !== undefined) {
    const allowed = new Set([
      "note",
      "file",
      "image",
      "pdf",
      "ebook",
      "visual",
      "other",
    ]);
    if (typeof raw.kind !== "string" || !allowed.has(raw.kind)) {
      addError(errors, `${path}.kind`, "must be a supported resource kind.");
    } else {
      kind = raw.kind as CanvasResource["kind"];
    }
  }
  let title: string | undefined;
  if (raw.title !== undefined) {
    const validated = validateStringValue(raw.title, `${path}.title`, errors, {
      allowEmpty: true,
      maxChars: CANVAS_LIMITS.maxTitleChars,
    });
    if (validated !== null) {
      title = validated;
    }
  }
  let mimeType: string | undefined;
  if (raw.mimeType !== undefined) {
    if (
      typeof raw.mimeType !== "string" ||
      !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(
        raw.mimeType,
      )
    ) {
      addError(errors, `${path}.mimeType`, "must be a safe MIME type.");
    } else {
      mimeType = raw.mimeType;
    }
  }
  const unknown = cloneUnknownFields(
    raw,
    RESOURCE_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  return {
    ...unknown,
    ...ref,
    id: raw.id,
    ...(kind !== undefined ? { kind } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(mimeType !== undefined ? { mimeType } : {}),
  } as CanvasResource;
}

function validateStroke(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
  layerIds: ReadonlySet<string>,
): CanvasStroke | null {
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be an object.");
    return null;
  }
  if (!isValidCanvasId(raw.id)) {
    addError(errors, `${path}.id`, "must be a valid stroke id.");
    return null;
  }
  if (!isValidCanvasId(raw.layerId)) {
    addError(errors, `${path}.layerId`, "must be a valid layer id.");
    return null;
  } else if (!layerIds.has(raw.layerId)) {
    addError(
      errors,
      `${path}.layerId`,
      `references missing layer "${raw.layerId}".`,
    );
  }
  if (typeof raw.tool !== "string" || !STROKE_TOOL_SET.has(raw.tool)) {
    addError(errors, `${path}.tool`, "must be pen or highlighter.");
    return null;
  }
  if (!Array.isArray(raw.points)) {
    addError(errors, `${path}.points`, "must be an array of points.");
    return null;
  }
  if (raw.points.length === 0) {
    addError(errors, `${path}.points`, "must contain at least one point.");
    return null;
  }
  if (raw.points.length > CANVAS_LIMITS.maxPointsPerStroke) {
    addError(
      errors,
      `${path}.points`,
      `must not exceed ${CANVAS_LIMITS.maxPointsPerStroke} points.`,
    );
    return null;
  }
  const points: CanvasStrokePoint[] = [];
  for (let index = 0; index < raw.points.length; index += 1) {
    const point = raw.points[index];
    const pointPath = `${path}.points[${index}]`;
    if (!Array.isArray(point) || point.length < 2 || point.length > 3) {
      addError(errors, pointPath, "must be [x, y] or [x, y, pressure].");
      continue;
    }
    const px = validateCoordinate(point[0], `${pointPath}[0]`, errors);
    const py = validateCoordinate(point[1], `${pointPath}[1]`, errors);
    let pressure: number | undefined;
    if (point.length === 3 && point[2] !== undefined) {
      const validated = validateFiniteNumber(
        point[2],
        `${pointPath}[2]`,
        errors,
        {
          min: 0,
          max: 1,
        },
      );
      if (validated !== null) {
        pressure = validated;
      }
    }
    if (px !== null && py !== null) {
      points.push(pressure !== undefined ? [px, py, pressure] : [px, py]);
    }
  }
  if (!isValidCanvasId(raw.id) || points.length === 0) {
    return null;
  }
  if (!isValidCanvasColor(raw.color)) {
    addError(errors, `${path}.color`, "must be a safe allowlisted color.");
  }
  const width = validateFiniteNumber(raw.width, `${path}.width`, errors, {
    min: CANVAS_LIMITS.minStrokeWidth,
    max: CANVAS_LIMITS.maxStrokeWidth,
  });
  const opacity = validateFiniteNumber(raw.opacity, `${path}.opacity`, errors, {
    min: 0,
    max: 1,
  });
  let target: CanvasStrokeTarget | undefined;
  if (raw.target !== undefined) {
    if (!isPlainRecord(raw.target)) {
      addError(errors, `${path}.target`, "must be an object.");
    } else {
      const allowedKinds = new Set(["node", "edge", "layer", "resource"]);
      if (
        typeof raw.target.kind !== "string" ||
        !allowedKinds.has(raw.target.kind)
      ) {
        addError(
          errors,
          `${path}.target.kind`,
          "must be node, edge, layer or resource.",
        );
      } else if (!isValidCanvasId(raw.target.id)) {
        addError(errors, `${path}.target.id`, "must be a valid target id.");
      } else {
        target = {
          kind: raw.target.kind as CanvasStrokeTarget["kind"],
          id: raw.target.id,
        };
      }
    }
  }
  let anchor: CanvasStroke["anchor"];
  if (raw.anchor !== undefined) {
    if (!isPlainRecord(raw.anchor)) {
      addError(errors, `${path}.anchor`, "must be an object.");
    } else {
      const ax = validateCoordinate(raw.anchor.x, `${path}.anchor.x`, errors);
      const ay = validateCoordinate(raw.anchor.y, `${path}.anchor.y`, errors);
      let resource: CanvasResourceRef | undefined;
      if (raw.anchor.resource !== undefined) {
        const validated = validateResourceRef(
          raw.anchor.resource,
          `${path}.anchor.resource`,
          errors,
        );
        if (validated !== null) {
          resource = validated;
        }
      }
      if (ax !== null && ay !== null) {
        anchor = {
          x: ax,
          y: ay,
          ...(resource !== undefined ? { resource } : {}),
        };
      }
    }
  }
  if (!isValidCanvasColor(raw.color) || width === null || opacity === null) {
    return null;
  }
  const extensions = validateExtensionObject(
    raw.extensions,
    `${path}.extensions`,
    errors,
    active,
  );
  const unknown = cloneUnknownFields(
    raw,
    STROKE_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  return {
    ...unknown,
    id: raw.id,
    layerId: raw.layerId as string,
    tool: raw.tool as CanvasStroke["tool"],
    points,
    color: raw.color,
    width,
    opacity,
    ...(target !== undefined ? { target } : {}),
    ...(anchor !== undefined ? { anchor } : {}),
    ...(extensions !== undefined ? { extensions } : {}),
  } as CanvasStroke;
}

const SAFE_VIEW_TOKEN_RE =
  /^(?:#[0-9a-fA-F]{3,8}|[A-Za-z][A-Za-z0-9._:-]{0,63})$/;
const SAFE_VIEW_STRING_MAX = 512;

function validateViewString(
  value: unknown,
  path: string,
  errors: string[],
  maxChars = SAFE_VIEW_STRING_MAX,
  options: {
    readonly allowEmpty?: boolean;
    readonly allowNewlines?: boolean;
  } = {},
): string | null {
  return validateStringValue(value, path, errors, {
    allowEmpty: options.allowEmpty === true,
    allowNewlines: options.allowNewlines === true,
    maxChars,
  });
}

function validateViewNullableId(
  value: unknown,
  path: string,
  errors: string[],
  options: { readonly allowNull?: boolean } = {},
): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    if (options.allowNull === true) {
      return null;
    }
    addError(errors, path, "must not be null.");
    return undefined;
  }
  const validated = validateViewString(value, path, errors, 128);
  return validated ?? undefined;
}

function validateSavedGraphViewQuery(
  raw: unknown,
  path: string,
  errors: string[],
): void {
  if (!isPlainGraphViewRecord(raw)) {
    addError(errors, path, "must be an object.");
    return;
  }
  if (
    raw.layerMode !== "l0_only" &&
    raw.layerMode !== "l1_only" &&
    raw.layerMode !== "l0_l1"
  ) {
    addError(errors, `${path}.layerMode`, "must be l0_only, l1_only or l0_l1.");
  }
  if (raw.focusNodeId !== null) {
    if (raw.focusNodeId === undefined) {
      addError(errors, `${path}.focusNodeId`, "is required (string or null).");
    } else {
      validateViewString(raw.focusNodeId, `${path}.focusNodeId`, errors);
    }
  }
  validateFiniteNumber(raw.depth, `${path}.depth`, errors, {
    min: 0,
    max: 64,
    integer: true,
  });
  if (typeof raw.includeInvalidated !== "boolean") {
    addError(errors, `${path}.includeInvalidated`, "must be a boolean.");
  }
  if (raw.asOfCommitSeq !== undefined) {
    validateFiniteNumber(raw.asOfCommitSeq, `${path}.asOfCommitSeq`, errors, {
      min: 0,
      max: 1_000_000_000_000,
      integer: true,
    });
  }
  if (raw.asOfTimestamp !== undefined) {
    validateViewString(raw.asOfTimestamp, `${path}.asOfTimestamp`, errors, 64);
  }
  if (raw.horizon !== undefined && raw.horizon !== null) {
    validateFiniteNumber(raw.horizon, `${path}.horizon`, errors, {
      min: 0,
      max: 1_000_000_000_000,
      integer: true,
    });
  }
  if (raw.showOrphans !== undefined && typeof raw.showOrphans !== "boolean") {
    addError(errors, `${path}.showOrphans`, "must be a boolean.");
  }
  if (raw.showTags !== undefined && typeof raw.showTags !== "boolean") {
    addError(errors, `${path}.showTags`, "must be a boolean.");
  }
  if (raw.filterText !== undefined) {
    validateViewString(raw.filterText, `${path}.filterText`, errors, 512, {
      allowEmpty: true,
    });
  }
  if (
    raw.scopeMode !== undefined &&
    raw.scopeMode !== "global" &&
    raw.scopeMode !== "local"
  ) {
    addError(errors, `${path}.scopeMode`, "must be global or local.");
  }
}

function validateSavedGraphViewLayout(
  raw: unknown,
  path: string,
  errors: string[],
): void {
  if (!isPlainGraphViewRecord(raw)) {
    addError(errors, path, "must be an object.");
    return;
  }
  if (typeof raw.engine !== "string" || !SAFE_TOKEN_RE.test(raw.engine)) {
    addError(errors, `${path}.engine`, "must be a safe layout engine token.");
  }
  validateFiniteNumber(raw.seed, `${path}.seed`, errors, {
    min: -1_000_000_000,
    max: 1_000_000_000,
  });
  if (!isPlainGraphViewRecord(raw.positions)) {
    addError(errors, `${path}.positions`, "must be an object.");
    return;
  }
  const keys = Object.getOwnPropertyNames(raw.positions);
  if (keys.length > CANVAS_LIMITS.maxJsonEntries) {
    addError(
      errors,
      `${path}.positions`,
      `must not exceed ${CANVAS_LIMITS.maxJsonEntries} entries.`,
    );
  }
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key)) {
      addError(errors, `${path}.positions`, `contains forbidden key "${key}".`);
      continue;
    }
    if (
      key.length === 0 ||
      key.length > 512 ||
      /[\u0000-\u001f\u007f]/.test(key)
    ) {
      addError(
        errors,
        `${path}.positions`,
        "contains an invalid position key.",
      );
      continue;
    }
    const pos = raw.positions[key];
    const posPath = `${path}.positions.${key}`;
    if (!isPlainGraphViewRecord(pos)) {
      addError(errors, posPath, "must be an object.");
      continue;
    }
    validateCoordinate(pos.x, `${posPath}.x`, errors);
    validateCoordinate(pos.y, `${posPath}.y`, errors);
    if (typeof pos.pinned !== "boolean") {
      addError(errors, `${posPath}.pinned`, "must be a boolean.");
    }
  }
}

function validateSavedGraphViewOverrides(
  raw: unknown,
  path: string,
  errors: string[],
): void {
  if (!isPlainGraphViewRecord(raw)) {
    addError(errors, path, "must be an object.");
    return;
  }
  const keys = Object.getOwnPropertyNames(raw);
  if (keys.length > CANVAS_LIMITS.maxJsonEntries) {
    addError(
      errors,
      path,
      `must not exceed ${CANVAS_LIMITS.maxJsonEntries} entries.`,
    );
  }
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key)) {
      addError(errors, path, `contains forbidden key "${key}".`);
      continue;
    }
    if (
      key.length === 0 ||
      key.length > 512 ||
      /[\u0000-\u001f\u007f]/.test(key)
    ) {
      addError(errors, path, "contains an invalid override key.");
      continue;
    }
    const override = raw[key];
    const overridePath = `${path}.${key}`;
    if (!isPlainGraphViewRecord(override)) {
      addError(errors, overridePath, "must be an object.");
      continue;
    }
    if (override.tint !== undefined) {
      if (
        typeof override.tint !== "string" ||
        !SAFE_VIEW_TOKEN_RE.test(override.tint)
      ) {
        addError(
          errors,
          `${overridePath}.tint`,
          "must be a safe tint token or hex color.",
        );
      }
    }
    if (override.label !== undefined) {
      validateViewString(override.label, `${overridePath}.label`, errors, 512);
    }
    if (override.note !== undefined) {
      validateViewString(
        override.note,
        `${overridePath}.note`,
        errors,
        CANVAS_LIMITS.maxTextChars,
        {
          allowEmpty: true,
          allowNewlines: true,
        },
      );
    }
  }
}

function validateSavedGraphViewReferences(
  raw: unknown,
  path: string,
  errors: string[],
): void {
  if (!Array.isArray(raw)) {
    addError(errors, path, "must be an array.");
    return;
  }
  if (raw.length > CANVAS_LIMITS.maxJsonEntries) {
    addError(
      errors,
      path,
      `must not exceed ${CANVAS_LIMITS.maxJsonEntries} entries.`,
    );
  }
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainGraphViewRecord(item)) {
      addError(errors, itemPath, "must be an object.");
      continue;
    }
    if (
      item.kind !== "document" &&
      item.kind !== "entity" &&
      item.kind !== "evidence" &&
      item.kind !== "edge" &&
      item.kind !== "cluster"
    ) {
      addError(errors, `${itemPath}.kind`, "must be a valid reference kind.");
    }
    validateViewString(item.id, `${itemPath}.id`, errors, 512);
    if (item.label !== undefined) {
      validateViewString(item.label, `${itemPath}.label`, errors, 512);
    }
    if (
      item.layer !== undefined &&
      item.layer !== "L0" &&
      item.layer !== "L1"
    ) {
      addError(errors, `${itemPath}.layer`, "must be L0 or L1.");
    }
    if (item.entityType !== undefined && item.entityType !== null) {
      validateViewString(
        item.entityType,
        `${itemPath}.entityType`,
        errors,
        128,
      );
    }
    if (
      item.canonicalPath !== undefined &&
      item.canonicalPath !== null &&
      !isSafeRelativeVaultPath(item.canonicalPath)
    ) {
      addError(
        errors,
        `${itemPath}.canonicalPath`,
        "must be a safe relative Vault path or null.",
      );
    }
    if (
      item.sourceRefId !== undefined &&
      item.sourceRefId !== null &&
      !isValidCanvasId(item.sourceRefId)
    ) {
      addError(
        errors,
        `${itemPath}.sourceRefId`,
        "must be a valid SourceRef id or null.",
      );
    }
    validateViewNullableId(item.docId, `${itemPath}.docId`, errors, {
      allowNull: true,
    });
    validateViewNullableId(
      item.evidenceCardId,
      `${itemPath}.evidenceCardId`,
      errors,
      { allowNull: true },
    );
    if (item.sourceId !== undefined) {
      validateViewString(item.sourceId, `${itemPath}.sourceId`, errors, 512);
    }
    if (item.targetId !== undefined) {
      validateViewString(item.targetId, `${itemPath}.targetId`, errors, 512);
    }
    if (item.predicate !== undefined) {
      validateViewString(item.predicate, `${itemPath}.predicate`, errors, 128);
    }
    if (item.quoteSha256 !== undefined && item.quoteSha256 !== null) {
      if (
        typeof item.quoteSha256 !== "string" ||
        !SHA256_RE.test(item.quoteSha256)
      ) {
        addError(
          errors,
          `${itemPath}.quoteSha256`,
          "must be a 64-character SHA-256 digest or null.",
        );
      }
    }
    validateViewNullableId(item.commitId, `${itemPath}.commitId`, errors, {
      allowNull: true,
    });
    if (item.memberNodeIds !== undefined) {
      if (!Array.isArray(item.memberNodeIds)) {
        addError(errors, `${itemPath}.memberNodeIds`, "must be an array.");
      } else if (item.memberNodeIds.length > CANVAS_LIMITS.maxJsonEntries) {
        addError(
          errors,
          `${itemPath}.memberNodeIds`,
          `must not exceed ${CANVAS_LIMITS.maxJsonEntries} entries.`,
        );
      } else {
        for (
          let memberIndex = 0;
          memberIndex < item.memberNodeIds.length;
          memberIndex += 1
        ) {
          validateViewString(
            item.memberNodeIds[memberIndex],
            `${itemPath}.memberNodeIds[${memberIndex}]`,
            errors,
            512,
          );
        }
      }
    }
  }
}

/**
 * Validates schema-v1 saved Vault Graph view metadata stored under
 * `document.extensions["kveria.vaultGraph"]`.
 *
 * @param raw Candidate metadata object.
 * @param path Diagnostics path prefix.
 * @param errors Mutable error list.
 * @returns Normalized metadata when valid, otherwise `null`.
 */
export function validateCanvasSavedGraphViewMetadata(
  raw: unknown,
  path = "extensions.kveria.vaultGraph",
  errors: string[] = [],
): CanvasSavedGraphViewMetadata | null {
  if (!isPlainGraphViewRecord(raw)) {
    addError(errors, path, "must be a plain object.");
    return null;
  }
  if (raw.schemaVersion !== 1) {
    addError(errors, `${path}.schemaVersion`, "must equal 1.");
  }
  if (raw.mode !== "snapshot" && raw.mode !== "linked") {
    addError(errors, `${path}.mode`, "must be snapshot or linked.");
  }
  validateSavedGraphViewQuery(raw.binding, `${path}.binding`, errors);
  validateSavedGraphViewLayout(raw.layout, `${path}.layout`, errors);
  if (raw.overrides !== undefined) {
    validateSavedGraphViewOverrides(raw.overrides, `${path}.overrides`, errors);
  }
  if (raw.references !== undefined) {
    validateSavedGraphViewReferences(
      raw.references,
      `${path}.references`,
      errors,
    );
  }
  if (raw.sourceVaultId !== undefined && raw.sourceVaultId !== null) {
    validateViewString(raw.sourceVaultId, `${path}.sourceVaultId`, errors, 128);
  }
  validateViewString(raw.createdAt, `${path}.createdAt`, errors, 64);
  if (raw.materializedAt !== undefined) {
    validateViewString(
      raw.materializedAt,
      `${path}.materializedAt`,
      errors,
      64,
    );
  }
  if (raw.generator !== undefined) {
    validateViewString(raw.generator, `${path}.generator`, errors, 128);
  }
  if (errors.length > 0) {
    return null;
  }
  return raw as unknown as CanvasSavedGraphViewMetadata;
}

function validateMotionEasing(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
): CanvasMotionEasing | undefined {
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be an object.");
    return undefined;
  }
  if (typeof raw.type !== "string" || !MOTION_EASING_TYPES.has(raw.type)) {
    addError(
      errors,
      `${path}.type`,
      "must be linear, easeIn, easeOut, easeInOut, hold or cubicBezier.",
    );
    return undefined;
  }
  let bezier: readonly [number, number, number, number] | undefined;
  if (raw.type === "cubicBezier") {
    if (!Array.isArray(raw.bezier) || raw.bezier.length !== 4) {
      addError(
        errors,
        `${path}.bezier`,
        "must be [x1, y1, x2, y2] for cubicBezier easing.",
      );
      return undefined;
    }
    const [x1, y1, x2, y2] = raw.bezier as unknown[];
    if (typeof x1 !== "number" || !Number.isFinite(x1) || x1 < 0 || x1 > 1) {
      addError(errors, `${path}.bezier[0]`, "must be a number in [0, 1].");
      return undefined;
    }
    if (typeof x2 !== "number" || !Number.isFinite(x2) || x2 < 0 || x2 > 1) {
      addError(errors, `${path}.bezier[2]`, "must be a number in [0, 1].");
      return undefined;
    }
    if (typeof y1 !== "number" || !Number.isFinite(y1) || y1 < -10 || y1 > 10) {
      addError(errors, `${path}.bezier[1]`, "must be a number in [-10, 10].");
      return undefined;
    }
    if (typeof y2 !== "number" || !Number.isFinite(y2) || y2 < -10 || y2 > 10) {
      addError(errors, `${path}.bezier[3]`, "must be a number in [-10, 10].");
      return undefined;
    }
    bezier = [x1, y1, x2, y2];
  } else if (raw.bezier !== undefined) {
    addError(errors, `${path}.bezier`, "is only valid for cubicBezier easing.");
  }
  const unknown = cloneUnknownFields(
    raw,
    MOTION_EASING_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  return {
    ...unknown,
    type: raw.type as CanvasMotionEasing["type"],
    ...(bezier !== undefined ? { bezier } : {}),
  } as CanvasMotionEasing;
}

interface CanvasTimelineReferences {
  readonly nodeIds: ReadonlySet<string>;
  readonly edgeIds: ReadonlySet<string>;
  readonly strokeIds: ReadonlySet<string>;
  readonly layerIds: ReadonlySet<string>;
}

function validateCanvasTimeline(
  raw: unknown,
  path: string,
  errors: string[],
  active: WeakSet<object>,
  refs: CanvasTimelineReferences,
): CanvasTimeline | null {
  if (!isPlainRecord(raw)) {
    addError(errors, path, "must be an object.");
    return null;
  }
  const unknown = cloneUnknownFields(
    raw,
    TIMELINE_KNOWN_KEYS,
    path,
    errors,
    0,
    active,
  );
  if (raw.schemaVersion !== 1) {
    addError(errors, `${path}.schemaVersion`, "must equal 1.");
  }
  const fps = validateFiniteNumber(raw.fps, `${path}.fps`, errors, {
    min: CANVAS_MOTION_LIMITS.minFps,
    max: CANVAS_MOTION_LIMITS.maxFps,
    integer: true,
  });
  const durationMs = validateFiniteNumber(
    raw.durationMs,
    `${path}.durationMs`,
    errors,
    {
      min: CANVAS_MOTION_LIMITS.minDurationMs,
      max: CANVAS_MOTION_LIMITS.maxDurationMs,
    },
  );
  const durationForChecks = durationMs ?? CANVAS_MOTION_LIMITS.maxDurationMs;
  let loop: boolean | undefined;
  if (raw.loop !== undefined) {
    if (typeof raw.loop !== "boolean") {
      addError(errors, `${path}.loop`, "must be a boolean.");
    } else {
      loop = raw.loop;
    }
  }
  let width: number | undefined;
  let height: number | undefined;
  for (const key of ["width", "height"] as const) {
    const value = raw[key];
    if (value === undefined) {
      continue;
    }
    const validated = validateFiniteNumber(value, `${path}.${key}`, errors, {
      min: 1,
      max: CANVAS_MOTION_LIMITS.maxTimelineDimension,
      integer: true,
    });
    if (validated !== null) {
      if (key === "width") {
        width = validated;
      } else {
        height = validated;
      }
    }
  }
  let background: string | undefined;
  if (raw.background !== undefined) {
    if (
      typeof raw.background !== "string" ||
      (raw.background !== "transparent" && !isValidCanvasColor(raw.background))
    ) {
      addError(
        errors,
        `${path}.background`,
        'must be "transparent" or a safe allowlisted color.',
      );
    } else {
      background = raw.background;
    }
  }
  const tracks: CanvasMotionTrack[] = [];
  if (!Array.isArray(raw.tracks)) {
    addError(errors, `${path}.tracks`, "must be an array.");
  } else {
    if (raw.tracks.length > CANVAS_MOTION_LIMITS.maxTracks) {
      addError(
        errors,
        `${path}.tracks`,
        `must not exceed ${CANVAS_MOTION_LIMITS.maxTracks} tracks.`,
      );
    }
    const seenTrackIds = new Set<string>();
    const seenKeyframeIds = new Set<string>();
    const seenComposite = new Set<string>();
    for (let index = 0; index < raw.tracks.length; index += 1) {
      const trackRaw = raw.tracks[index];
      const trackPath = `${path}.tracks[${index}]`;
      if (!isPlainRecord(trackRaw)) {
        addError(errors, trackPath, "must be an object.");
        continue;
      }
      const trackUnknown = cloneUnknownFields(
        trackRaw,
        MOTION_TRACK_KNOWN_KEYS,
        trackPath,
        errors,
        0,
        active,
      );
      let trackId: string | undefined;
      if (!isValidCanvasId(trackRaw.id)) {
        addError(errors, `${trackPath}.id`, "must be a valid track id.");
      } else if (seenTrackIds.has(trackRaw.id)) {
        addError(
          errors,
          `${trackPath}.id`,
          `duplicate track id "${trackRaw.id}".`,
        );
      } else {
        seenTrackIds.add(trackRaw.id);
        trackId = trackRaw.id;
      }
      let target: CanvasMotionTarget | undefined;
      if (!isPlainRecord(trackRaw.target)) {
        addError(errors, `${trackPath}.target`, "must be an object.");
      } else {
        const targetRaw = trackRaw.target;
        const targetPath = `${trackPath}.target`;
        const targetUnknown = cloneUnknownFields(
          targetRaw,
          MOTION_TARGET_KNOWN_KEYS,
          targetPath,
          errors,
          0,
          active,
        );
        if (
          typeof targetRaw.kind !== "string" ||
          !MOTION_TARGET_KINDS.has(targetRaw.kind)
        ) {
          addError(
            errors,
            `${targetPath}.kind`,
            "must be node, edge, stroke, layer or camera.",
          );
        } else {
          const kind = targetRaw.kind as CanvasMotionTargetKind;
          if (kind === "camera") {
            if (targetRaw.id !== undefined) {
              addError(
                errors,
                `${targetPath}.id`,
                "must not be set for camera targets.",
              );
            }
            target = { ...targetUnknown, kind } as CanvasMotionTarget;
          } else if (!isValidCanvasId(targetRaw.id)) {
            addError(errors, `${targetPath}.id`, "must be a valid target id.");
          } else {
            const exists =
              kind === "node"
                ? refs.nodeIds.has(targetRaw.id)
                : kind === "edge"
                  ? refs.edgeIds.has(targetRaw.id)
                  : kind === "stroke"
                    ? refs.strokeIds.has(targetRaw.id)
                    : refs.layerIds.has(targetRaw.id);
            if (!exists) {
              addError(
                errors,
                `${targetPath}.id`,
                `references missing ${kind} "${targetRaw.id}".`,
              );
            }
            target = {
              ...targetUnknown,
              kind,
              id: targetRaw.id,
            } as CanvasMotionTarget;
          }
        }
      }
      let property: CanvasMotionProperty | undefined;
      if (
        typeof trackRaw.property !== "string" ||
        (target !== undefined &&
          !isCanvasMotionPropertyValidForTarget(target.kind, trackRaw.property))
      ) {
        addError(
          errors,
          `${trackPath}.property`,
          target !== undefined
            ? `is not an animatable ${target.kind} property.`
            : "must be a supported motion property.",
        );
      } else if (target !== undefined) {
        property = trackRaw.property as CanvasMotionProperty;
        if (property !== undefined) {
          const composite = `${target.kind}\u0000${target.id ?? ""}\u0000${property}`;
          if (seenComposite.has(composite)) {
            addError(
              errors,
              `${trackPath}.property`,
              `duplicates animation track for ${target.kind} "${target.id ?? "camera"}" property "${property}".`,
            );
          } else {
            seenComposite.add(composite);
          }
        }
      }
      const keyframes: CanvasMotionKeyframe[] = [];
      if (!Array.isArray(trackRaw.keyframes)) {
        addError(errors, `${trackPath}.keyframes`, "must be an array.");
      } else {
        if (trackRaw.keyframes.length === 0) {
          addError(
            errors,
            `${trackPath}.keyframes`,
            "must contain at least one keyframe.",
          );
        }
        if (
          trackRaw.keyframes.length > CANVAS_MOTION_LIMITS.maxKeyframesPerTrack
        ) {
          addError(
            errors,
            `${trackPath}.keyframes`,
            `must not exceed ${CANVAS_MOTION_LIMITS.maxKeyframesPerTrack} keyframes.`,
          );
        }
        let previousTime: number | undefined;
        for (
          let kfIndex = 0;
          kfIndex < trackRaw.keyframes.length;
          kfIndex += 1
        ) {
          const kfRaw = trackRaw.keyframes[kfIndex];
          const kfPath = `${trackPath}.keyframes[${kfIndex}]`;
          if (!isPlainRecord(kfRaw)) {
            addError(errors, kfPath, "must be an object.");
            continue;
          }
          const kfUnknown = cloneUnknownFields(
            kfRaw,
            MOTION_KEYFRAME_KNOWN_KEYS,
            kfPath,
            errors,
            0,
            active,
          );
          let kfId: string | undefined;
          if (!isValidCanvasId(kfRaw.id)) {
            addError(errors, `${kfPath}.id`, "must be a valid keyframe id.");
          } else if (seenKeyframeIds.has(kfRaw.id)) {
            addError(
              errors,
              `${kfPath}.id`,
              `duplicate keyframe id "${kfRaw.id}".`,
            );
          } else {
            seenKeyframeIds.add(kfRaw.id);
            kfId = kfRaw.id;
          }
          const timeMs = validateFiniteNumber(
            kfRaw.timeMs,
            `${kfPath}.timeMs`,
            errors,
            { min: 0, max: durationForChecks },
          );
          if (timeMs !== null) {
            if (previousTime !== undefined && timeMs <= previousTime) {
              addError(
                errors,
                `${kfPath}.timeMs`,
                "keyframes must be sorted strictly ascending by timeMs.",
              );
            }
            previousTime = timeMs;
          }
          let kfValue: CanvasMotionValue | undefined;
          if (target !== undefined && property !== undefined) {
            if (
              !isValidCanvasMotionPropertyValue(
                target.kind,
                property,
                kfRaw.value,
              )
            ) {
              addError(
                errors,
                `${kfPath}.value`,
                `is not a valid value for ${target.kind} property "${property}".`,
              );
            } else {
              kfValue = kfRaw.value;
            }
          }
          let easing: CanvasMotionEasing | undefined;
          if (kfRaw.easing !== undefined) {
            easing = validateMotionEasing(
              kfRaw.easing,
              `${kfPath}.easing`,
              errors,
              active,
            );
          }
          if (kfId !== undefined && timeMs !== null && kfValue !== undefined) {
            keyframes.push({
              ...kfUnknown,
              id: kfId,
              timeMs,
              value: kfValue,
              ...(easing !== undefined ? { easing } : {}),
            } as CanvasMotionKeyframe);
          }
        }
      }
      if (
        trackId !== undefined &&
        target !== undefined &&
        property !== undefined
      ) {
        const extensions = validateExtensionObject(
          trackRaw.extensions,
          `${trackPath}.extensions`,
          errors,
          active,
        );
        tracks.push({
          ...trackUnknown,
          id: trackId,
          target,
          property,
          keyframes,
          ...(extensions !== undefined ? { extensions } : {}),
        } as CanvasMotionTrack);
      }
    }
  }
  let markers: CanvasTimelineMarker[] | undefined;
  if (raw.markers !== undefined) {
    if (!Array.isArray(raw.markers)) {
      addError(errors, `${path}.markers`, "must be an array.");
    } else {
      if (raw.markers.length > CANVAS_MOTION_LIMITS.maxMarkers) {
        addError(
          errors,
          `${path}.markers`,
          `must not exceed ${CANVAS_MOTION_LIMITS.maxMarkers} markers.`,
        );
      }
      markers = [];
      const seenMarkerIds = new Set<string>();
      for (let index = 0; index < raw.markers.length; index += 1) {
        const markerRaw = raw.markers[index];
        const markerPath = `${path}.markers[${index}]`;
        if (!isPlainRecord(markerRaw)) {
          addError(errors, markerPath, "must be an object.");
          continue;
        }
        const markerUnknown = cloneUnknownFields(
          markerRaw,
          TIMELINE_MARKER_KNOWN_KEYS,
          markerPath,
          errors,
          0,
          active,
        );
        let markerId: string | undefined;
        if (!isValidCanvasId(markerRaw.id)) {
          addError(errors, `${markerPath}.id`, "must be a valid marker id.");
        } else if (seenMarkerIds.has(markerRaw.id)) {
          addError(
            errors,
            `${markerPath}.id`,
            `duplicate marker id "${markerRaw.id}".`,
          );
        } else {
          seenMarkerIds.add(markerRaw.id);
          markerId = markerRaw.id;
        }
        const timeMs = validateFiniteNumber(
          markerRaw.timeMs,
          `${markerPath}.timeMs`,
          errors,
          { min: 0, max: durationForChecks },
        );
        let label: string | undefined;
        if (markerRaw.label !== undefined) {
          const validated = validateStringValue(
            markerRaw.label,
            `${markerPath}.label`,
            errors,
            { allowEmpty: true, maxChars: CANVAS_LIMITS.maxTitleChars },
          );
          if (validated !== null) {
            label = validated;
          }
        }
        if (markerId !== undefined && timeMs !== null) {
          markers.push({
            ...markerUnknown,
            id: markerId,
            timeMs,
            ...(label !== undefined ? { label } : {}),
          } as CanvasTimelineMarker);
        }
      }
    }
  }
  const extensions = validateExtensionObject(
    raw.extensions,
    `${path}.extensions`,
    errors,
    active,
  );
  return {
    ...unknown,
    schemaVersion: 1,
    fps: fps ?? 30,
    durationMs: durationMs ?? 5000,
    ...(loop !== undefined ? { loop } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(background !== undefined ? { background } : {}),
    tracks,
    ...(markers !== undefined ? { markers } : {}),
    ...(extensions !== undefined ? { extensions } : {}),
  } as CanvasTimeline;
}

/**
 * Strictly validates and clones a `.kvcanvas` document, preserving unknown
 * node types, unknown fields and extension bags.
 *
 * Time complexity: `O(B)` over serialized payload size `B`.
 * Space complexity: `O(B)`.
 *
 * @param raw Candidate document parsed from disk or created in memory.
 * @param options Optional validation context (migration already applied flag).
 * @returns Validation result with normalized document when valid.
 */
export function validateCanvasDocument(
  raw: unknown,
  options: {
    readonly migrated?: boolean;
    readonly warnings?: readonly string[];
  } = {},
): CanvasValidationResult {
  const errors: string[] = [];
  const warnings = [...(options.warnings ?? [])];
  if (!isPlainRecord(raw)) {
    return {
      valid: false,
      errors: ["document: must be a plain object."],
      document: null,
      migrated: options.migrated === true,
      warnings,
    };
  }
  if (raw.format !== CANVAS_FORMAT) {
    addError(errors, "document.format", `must equal "${CANVAS_FORMAT}".`);
  }
  if (raw.schemaVersion !== CANVAS_SCHEMA_VERSION) {
    const message =
      raw.schemaVersion === undefined
        ? `must equal ${CANVAS_SCHEMA_VERSION}.`
        : `unsupported schemaVersion "${String(raw.schemaVersion)}".`;
    addError(errors, "document.schemaVersion", message);
  }
  if (!isValidCanvasId(raw.id)) {
    addError(errors, "document.id", "must be a valid document id.");
  }
  let title: string | undefined;
  if (raw.title !== undefined) {
    const validated = validateStringValue(raw.title, "document.title", errors, {
      allowEmpty: true,
      maxChars: CANVAS_LIMITS.maxTitleChars,
    });
    if (validated !== null) {
      title = validated;
    }
  }
  const active = new WeakSet<object>();
  const unknown = cloneUnknownFields(
    raw,
    new Set([
      "format",
      "schemaVersion",
      "id",
      "title",
      "nodes",
      "edges",
      "layers",
      "resources",
      "strokes",
      "timeline",
      "extensions",
    ]),
    "document",
    errors,
    0,
    active,
  );

  const layers: CanvasLayer[] = [];
  if (!Array.isArray(raw.layers)) {
    addError(errors, "document.layers", "must be an array.");
  } else {
    if (raw.layers.length > CANVAS_LIMITS.maxLayers) {
      addError(
        errors,
        "document.layers",
        `must not exceed ${CANVAS_LIMITS.maxLayers} layers.`,
      );
    }
    const seen = new Set<string>();
    for (let index = 0; index < raw.layers.length; index += 1) {
      const layer = validateLayer(
        raw.layers[index],
        `document.layers[${index}]`,
        errors,
        active,
      );
      if (layer === null) {
        continue;
      }
      if (seen.has(layer.id)) {
        addError(
          errors,
          `document.layers[${index}].id`,
          `duplicate layer id "${layer.id}".`,
        );
        continue;
      }
      seen.add(layer.id);
      layers.push(layer);
    }
  }
  const layerIds = new Set(layers.map((layer) => layer.id));
  const defaultLayerId = layerIds.has(CANVAS_DEFAULT_LAYER_IDS.default)
    ? CANVAS_DEFAULT_LAYER_IDS.default
    : (layers[0]?.id ?? CANVAS_DEFAULT_LAYER_IDS.default);

  const nodes: CanvasNode[] = [];
  let generatorNodeCount = 0;
  if (!Array.isArray(raw.nodes)) {
    addError(errors, "document.nodes", "must be an array.");
  } else {
    if (raw.nodes.length > CANVAS_LIMITS.maxNodes) {
      addError(
        errors,
        "document.nodes",
        `must not exceed ${CANVAS_LIMITS.maxNodes} nodes.`,
      );
    }
    const seen = new Set<string>();
    for (let index = 0; index < raw.nodes.length; index += 1) {
      const node = validateNode(
        raw.nodes[index],
        `document.nodes[${index}]`,
        errors,
        active,
      );
      if (node === null) {
        continue;
      }
      if (node.type === "generator") {
        generatorNodeCount += 1;
      }
      if (seen.has(node.id)) {
        addError(
          errors,
          `document.nodes[${index}].id`,
          `duplicate node id "${node.id}".`,
        );
        continue;
      }
      seen.add(node.id);
      if (node.layerId !== undefined && !layerIds.has(node.layerId)) {
        addError(
          errors,
          `document.nodes[${index}].layerId`,
          `references missing layer "${node.layerId}".`,
        );
      }
      nodes.push(node);
    }
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      if (node === undefined) {
        continue;
      }
      if (node.parentId !== undefined) {
        const parent = nodeById.get(node.parentId);
        if (parent === undefined) {
          addError(
            errors,
            `document.nodes[${index}].parentId`,
            `references missing parent node "${node.parentId}".`,
          );
        } else if (parent.type !== "group") {
          addError(
            errors,
            `document.nodes[${index}].parentId`,
            `parent node "${node.parentId}" must be a group node.`,
          );
        }
      }
    }
    if (generatorNodeCount > CANVAS_MOTION_LIMITS.maxGenerators) {
      addError(
        errors,
        "document.nodes",
        `must not exceed ${CANVAS_MOTION_LIMITS.maxGenerators} generator nodes.`,
      );
    }
    const actorRefs: CanvasActorReferenceSets = {
      nodeIds: new Set(nodes.map((node) => node.id)),
      groupIds: new Set(
        nodes.filter((node) => node.type === "group").map((node) => node.id),
      ),
      generatorIds: new Set(
        nodes
          .filter((node) => node.type === "generator")
          .map((node) => node.id),
      ),
    };
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      if (node === undefined) {
        continue;
      }
      const actorRaw = node.extensions?.[CANVAS_ACTOR_EXTENSION_KEY];
      if (!isPlainRecord(actorRaw)) {
        continue;
      }
      const controlsRaw = actorRaw.controls;
      if (!Array.isArray(controlsRaw)) {
        continue;
      }
      const actorPath = `document.nodes[${index}].extensions.${CANVAS_ACTOR_EXTENSION_KEY}`;
      for (
        let controlIndex = 0;
        controlIndex < controlsRaw.length;
        controlIndex += 1
      ) {
        const control = controlsRaw[controlIndex];
        if (!isPlainRecord(control)) {
          continue;
        }
        const actionRaw = control.action;
        if (!isPlainRecord(actionRaw)) {
          continue;
        }
        appendCanvasActorActionReferenceErrors(
          actionRaw as unknown as CanvasActorAction,
          `${actorPath}.controls[${controlIndex}].action`,
          errors,
          actorRefs,
        );
      }
    }
  }
  const nodeById = new Map(nodes.map((node) => [node.id, node]));

  const edges: CanvasEdge[] = [];
  if (!Array.isArray(raw.edges)) {
    addError(errors, "document.edges", "must be an array.");
  } else {
    if (raw.edges.length > CANVAS_LIMITS.maxEdges) {
      addError(
        errors,
        "document.edges",
        `must not exceed ${CANVAS_LIMITS.maxEdges} edges.`,
      );
    }
    const seen = new Set<string>();
    for (let index = 0; index < raw.edges.length; index += 1) {
      const edge = validateEdge(
        raw.edges[index],
        `document.edges[${index}]`,
        errors,
        active,
        nodeById,
      );
      if (edge === null) {
        continue;
      }
      if (seen.has(edge.id)) {
        addError(
          errors,
          `document.edges[${index}].id`,
          `duplicate edge id "${edge.id}".`,
        );
        continue;
      }
      seen.add(edge.id);
      if (edge.layerId !== undefined && !layerIds.has(edge.layerId)) {
        addError(
          errors,
          `document.edges[${index}].layerId`,
          `references missing layer "${edge.layerId}".`,
        );
      }
      edges.push(edge);
    }
  }

  const resources: CanvasResource[] = [];
  if (raw.resources !== undefined) {
    if (!Array.isArray(raw.resources)) {
      addError(errors, "document.resources", "must be an array.");
    } else {
      if (raw.resources.length > CANVAS_LIMITS.maxResources) {
        addError(
          errors,
          "document.resources",
          `must not exceed ${CANVAS_LIMITS.maxResources} resources.`,
        );
      }
      const seen = new Set<string>();
      for (let index = 0; index < raw.resources.length; index += 1) {
        const resource = validateResource(
          raw.resources[index],
          `document.resources[${index}]`,
          errors,
          active,
        );
        if (resource === null) {
          continue;
        }
        if (seen.has(resource.id)) {
          addError(
            errors,
            `document.resources[${index}].id`,
            `duplicate resource id "${resource.id}".`,
          );
          continue;
        }
        seen.add(resource.id);
        resources.push(resource);
      }
    }
  }

  const strokes: CanvasStroke[] = [];
  if (raw.strokes !== undefined) {
    if (!Array.isArray(raw.strokes)) {
      addError(errors, "document.strokes", "must be an array.");
    } else {
      if (raw.strokes.length > CANVAS_LIMITS.maxStrokes) {
        addError(
          errors,
          "document.strokes",
          `must not exceed ${CANVAS_LIMITS.maxStrokes} strokes.`,
        );
      }
      let totalPoints = 0;
      const seen = new Set<string>();
      for (let index = 0; index < raw.strokes.length; index += 1) {
        const stroke = validateStroke(
          raw.strokes[index],
          `document.strokes[${index}]`,
          errors,
          active,
          layerIds,
        );
        if (stroke === null) {
          continue;
        }
        if (seen.has(stroke.id)) {
          addError(
            errors,
            `document.strokes[${index}].id`,
            `duplicate stroke id "${stroke.id}".`,
          );
          continue;
        }
        seen.add(stroke.id);
        totalPoints += stroke.points.length;
        if (totalPoints > CANVAS_LIMITS.maxTotalStrokePoints) {
          addError(
            errors,
            "document.strokes",
            `total Ink points must not exceed ${CANVAS_LIMITS.maxTotalStrokePoints}.`,
          );
          break;
        }
        strokes.push(stroke);
      }
      if (
        strokes.length > 0 &&
        canvasUtf8ByteLength(JSON.stringify(strokes)) >
          CANVAS_LIMITS.maxStrokeBytes
      ) {
        addError(
          errors,
          "document.strokes",
          `serialized Ink payload must not exceed ${CANVAS_LIMITS.maxStrokeBytes} bytes.`,
        );
      }
    }
  }

  let timeline: CanvasTimeline | undefined;
  if (raw.timeline !== undefined) {
    const validatedTimeline = validateCanvasTimeline(
      raw.timeline,
      "document.timeline",
      errors,
      active,
      {
        nodeIds: new Set(nodes.map((node) => node.id)),
        edgeIds: new Set(edges.map((edge) => edge.id)),
        strokeIds: new Set(strokes.map((stroke) => stroke.id)),
        layerIds,
      },
    );
    if (validatedTimeline !== null) {
      timeline = validatedTimeline;
    }
  }

  let extensions = validateExtensionObject(
    raw.extensions,
    "document.extensions",
    errors,
    active,
  );
  if (extensions !== undefined) {
    if (hasOwnKey(extensions, CANVAS_ACTOR_WORLD_EXTENSION_KEY)) {
      const actorWorld = validateCanvasActorWorldConfigAt(
        extensions[CANVAS_ACTOR_WORLD_EXTENSION_KEY],
        `document.extensions.${CANVAS_ACTOR_WORLD_EXTENSION_KEY}`,
        errors,
        active,
      );
      if (actorWorld !== null) {
        extensions = {
          ...extensions,
          [CANVAS_ACTOR_WORLD_EXTENSION_KEY]:
            actorWorld as unknown as CanvasJsonValue,
        };
      }
    }
    const savedGraphRaw = extensions[CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY];
    if (isPlainGraphViewRecord(savedGraphRaw)) {
      const savedVersion = savedGraphRaw.schemaVersion;
      const isFuture =
        typeof savedVersion === "number" &&
        Number.isInteger(savedVersion) &&
        savedVersion > 1;
      if (!isFuture) {
        validateCanvasSavedGraphViewMetadata(
          savedGraphRaw,
          `document.extensions.${CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY}`,
          errors,
        );
      }
    } else if (savedGraphRaw !== undefined) {
      addError(
        errors,
        `document.extensions.${CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY}`,
        "must be a plain object.",
      );
    }
    const linkedViewRaw = extensions[CANVAS_LINKED_VIEW_EXTENSION_KEY];
    if (isPlainLinkedViewRecord(linkedViewRaw)) {
      const linkedVersion = linkedViewRaw.schemaVersion;
      const isFutureLinked =
        typeof linkedVersion === "number" &&
        Number.isInteger(linkedVersion) &&
        linkedVersion > 1;
      if (!isFutureLinked) {
        validateCanvasLinkedViewMetadata(
          linkedViewRaw,
          `document.extensions.${CANVAS_LINKED_VIEW_EXTENSION_KEY}`,
          errors,
        );
      }
    } else if (linkedViewRaw !== undefined) {
      addError(
        errors,
        `document.extensions.${CANVAS_LINKED_VIEW_EXTENSION_KEY}`,
        "must be a plain object.",
      );
    }
  }
  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      document: null,
      migrated: options.migrated === true,
      warnings,
    };
  }
  void defaultLayerId;
  const document = {
    ...unknown,
    format: CANVAS_FORMAT,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    id: raw.id as string,
    ...(title !== undefined ? { title } : {}),
    nodes,
    edges,
    layers,
    resources,
    strokes,
    ...(timeline !== undefined ? { timeline } : {}),
    ...(extensions !== undefined ? { extensions } : {}),
  } as CanvasDocument;
  return {
    valid: true,
    errors: [],
    document,
    migrated: options.migrated === true,
    warnings,
  };
}

/** Validates a document or throws {@link CanvasDocumentError}. */
export function assertValidCanvasDocument(raw: unknown): CanvasDocument {
  const result = validateCanvasDocument(raw);
  if (!result.valid || result.document === null) {
    throw new CanvasDocumentError(
      "INVALID_DOCUMENT",
      `Invalid .kvcanvas document: ${result.errors[0] ?? "validation failed"}`,
      result.errors,
    );
  }
  return result.document;
}

/** Creates three deterministic default layers for new documents. */
export function createDefaultCanvasLayers(): readonly CanvasLayer[] {
  return [
    {
      id: CANVAS_DEFAULT_LAYER_IDS.background,
      name: "Background",
      order: 0,
      visible: true,
      locked: false,
      opacity: 1,
      kind: "background",
    },
    {
      id: CANVAS_DEFAULT_LAYER_IDS.default,
      name: "Default",
      order: 1,
      visible: true,
      locked: false,
      opacity: 1,
      kind: "default",
    },
    {
      id: CANVAS_DEFAULT_LAYER_IDS.foreground,
      name: "Foreground Ink",
      order: 2,
      visible: true,
      locked: false,
      opacity: 1,
      kind: "foreground",
    },
  ];
}

/**
 * Creates an empty valid `.kvcanvas` document with deterministic default layers.
 *
 * @param options Optional id/title overrides.
 * @returns Valid empty Canvas document.
 */
export function createEmptyCanvasDocument(
  options: { readonly id?: string; readonly title?: string } = {},
): CanvasDocument {
  const id =
    options.id !== undefined && isValidCanvasId(options.id)
      ? options.id
      : `canvas-${Date.now().toString(36)}`;
  return {
    format: CANVAS_FORMAT,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    id,
    ...(options.title !== undefined
      ? {
          title: validateTitleOrEmpty(options.title),
        }
      : {}),
    nodes: [],
    edges: [],
    layers: createDefaultCanvasLayers(),
    resources: [],
    strokes: [],
    extensions: {},
  };
}

function validateTitleOrEmpty(value: string): string {
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .slice(0, CANVAS_LIMITS.maxTitleChars);
  return containsUnsafeMarkup(cleaned) ? "" : cleaned;
}

/** Creates a strongly typed vector export record from a persisted stroke. */
export function buildVectorStrokeExport(
  stroke: CanvasStroke,
  outline: readonly CanvasOutlinePoint[],
  bounds: CanvasBounds,
): CanvasVectorStrokeExport {
  return {
    id: stroke.id,
    layerId: stroke.layerId,
    tool: stroke.tool,
    color: stroke.color,
    width: stroke.width,
    opacity: stroke.opacity,
    points: stroke.points,
    outline,
    bounds,
    ...(stroke.target !== undefined ? { target: stroke.target } : {}),
    ...(stroke.anchor !== undefined ? { anchor: stroke.anchor } : {}),
  };
}

/** Builds an explicit error with a typed Canvas code. */
export function createCanvasError(
  code: CanvasErrorCode,
  message: string,
  errors: readonly string[] = [],
): CanvasDocumentError {
  return new CanvasDocumentError(code, message, errors);
}
