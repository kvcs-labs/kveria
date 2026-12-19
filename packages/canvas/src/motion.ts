/**
 * Deterministic Canvas motion evaluation, easing, color interpolation and
 * generator provenance helpers.
 *
 * All evaluation operates on immutable derived copies; the canonical document
 * is never mutated.
 */
import { CANVAS_MOTION_LIMITS } from "./limits.ts";
import type {
  CanvasDocument,
  CanvasEdge,
  CanvasEdgeMotionProperty,
  CanvasExtensionBag,
  CanvasGeneratedProvenance,
  CanvasGeneratorData,
  CanvasGeneratorError,
  CanvasLayer,
  CanvasMotionEasing,
  CanvasMotionFrame,
  CanvasMotionKeyframe,
  CanvasMotionProperty,
  CanvasMotionTrack,
  CanvasMotionValue,
  CanvasNode,
  CanvasNodeStyle,
  CanvasStroke,
} from "./types.ts";
import {
  assertValidCanvasDocument,
  isValidCanvasMotionEasing,
} from "./validation.ts";
import {
  executeCanvasGeneratorProgram,
  normalizeCanvasGeneratorOutput,
} from "./generator-dsl.ts";

/** Extension key storing derived per-frame motion overrides. */
export const CANVAS_MOTION_FRAME_EXTENSION_KEY = "kveria.motionFrame" as const;

/** Extension key storing deterministic generator provenance. */
export const CANVAS_GENERATED_EXTENSION_KEY = "kveria.generated" as const;

/**
 * Reads and validates the derived `extensions["kveria.motionFrame"]` payload.
 *
 * @param extensions Element extension bag.
 * @returns Validated motion frame extension, or `null` when absent/invalid.
 */
export function readCanvasMotionFrameExtension(
  extensions?: CanvasExtensionBag | Readonly<Record<string, unknown>>,
): CanvasMotionFrameExtension | null {
  if (!isPlainRecord(extensions)) {
    return null;
  }
  const raw = extensions[CANVAS_MOTION_FRAME_EXTENSION_KEY];
  if (!isPlainRecord(raw)) {
    return null;
  }
  const rotation =
    typeof raw.rotation === "number" && Number.isFinite(raw.rotation)
      ? raw.rotation
      : undefined;
  const scale =
    typeof raw.scale === "number" && Number.isFinite(raw.scale)
      ? raw.scale
      : undefined;
  const hidden = typeof raw.hidden === "boolean" ? raw.hidden : undefined;
  const drawProgress =
    typeof raw.drawProgress === "number" && Number.isFinite(raw.drawProgress)
      ? raw.drawProgress
      : undefined;
  if (
    rotation === undefined &&
    scale === undefined &&
    hidden === undefined &&
    drawProgress === undefined
  ) {
    return null;
  }
  return {
    ...(rotation !== undefined ? { rotation } : {}),
    ...(scale !== undefined ? { scale } : {}),
    ...(hidden !== undefined ? { hidden } : {}),
    ...(drawProgress !== undefined ? { drawProgress } : {}),
  };
}

/** Options accepted by {@link evaluateCanvasMotion}. */
export interface CanvasMotionEvaluateOptions {
  /** Optional plugin generator outputs keyed by generator node id. */
  readonly pluginOutputs?: Readonly<Record<string, unknown>>;
}

/** Motion frame extension payload attached to derived elements. */
export interface CanvasMotionFrameExtension {
  readonly rotation?: number;
  readonly scale?: number;
  readonly hidden?: boolean;
  readonly drawProgress?: number;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function cubicBezierCoordinate(s: number, p1: number, p2: number): number {
  const inverse = 1 - s;
  return 3 * inverse * inverse * s * p1 + 3 * inverse * s * s * p2 + s * s * s;
}

/**
 * Resolves normalized easing progress for a motion easing descriptor.
 *
 * `linear` returns `progress`; `easeIn`/`easeOut` use quadratic curves;
 * `easeInOut` uses symmetric quadratic easing; `hold` holds the start value;
 * `cubicBezier` solves the timing curve with bounded deterministic bisection.
 *
 * @param easing Easing descriptor (defaults to linear).
 * @param progress Raw normalized progress in `[0, 1]`.
 * @returns Eased progress in `[0, 1]`.
 */
export function resolveCanvasEasing(
  easing: CanvasMotionEasing | undefined,
  progress: number,
): number {
  const t = clamp01(progress);
  if (easing === undefined || !isValidCanvasMotionEasing(easing)) {
    return t;
  }
  switch (easing.type) {
    case "linear":
      return t;
    case "easeIn":
      return t * t;
    case "easeOut":
      return 1 - (1 - t) * (1 - t);
    case "easeInOut":
      return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    case "hold":
      return 0;
    case "cubicBezier": {
      const bezier = easing.bezier;
      if (bezier === undefined) {
        return t;
      }
      const [x1, y1, x2, y2] = bezier;
      if (t === 0 || t === 1) {
        return t;
      }
      let low = 0;
      let high = 1;
      for (let iteration = 0; iteration < 48; iteration += 1) {
        const mid = (low + high) / 2;
        const x = cubicBezierCoordinate(mid, x1, x2);
        if (x < t) {
          low = mid;
        } else {
          high = mid;
        }
      }
      return cubicBezierCoordinate((low + high) / 2, y1, y2);
    }
    default:
      return t;
  }
}

interface ParsedRgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

function parseCanvasColorToRgba(color: string): ParsedRgba | null {
  const trimmed = color.trim();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(`${hex[0] ?? "0"}${hex[0] ?? "0"}`, 16);
      const g = Number.parseInt(`${hex[1] ?? "0"}${hex[1] ?? "0"}`, 16);
      const b = Number.parseInt(`${hex[2] ?? "0"}${hex[2] ?? "0"}`, 16);
      const a =
        hex.length === 4
          ? Number.parseInt(`${hex[3] ?? "f"}${hex[3] ?? "f"}`, 16) / 255
          : 1;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      const a =
        hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a };
    }
    return null;
  }
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(
    trimmed,
  );
  if (rgb !== null) {
    return {
      r: Number(rgb[1]),
      g: Number(rgb[2]),
      b: Number(rgb[3]),
      a: 1,
    };
  }
  const rgba =
    /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0|1|0?\.\d+)\s*\)$/i.exec(
      trimmed,
    );
  if (rgba !== null) {
    return {
      r: Number(rgba[1]),
      g: Number(rgba[2]),
      b: Number(rgba[3]),
      a: Number(rgba[4]),
    };
  }
  return null;
}

function formatAlpha(alpha: number): string {
  return String(Number(clamp01(alpha).toFixed(4)));
}

function interpolateColor(
  from: string,
  to: string,
  eased: number,
  rawProgress: number,
): string {
  if (from === to) {
    return from;
  }
  const left = parseCanvasColorToRgba(from);
  const right = parseCanvasColorToRgba(to);
  if (left === null || right === null) {
    return clamp01(rawProgress) >= 1 ? to : from;
  }
  const mix = (a: number, b: number): number => a + (b - a) * eased;
  return `rgba(${Math.round(mix(left.r, right.r))}, ${Math.round(
    mix(left.g, right.g),
  )}, ${Math.round(mix(left.b, right.b))}, ${formatAlpha(
    mix(left.a, right.a),
  )})`;
}

/**
 * Interpolates a motion value between two keyframe values.
 *
 * Numbers interpolate linearly after easing; colors interpolate RGBA channels
 * (allowlisted `token:` colors step); booleans hold the previous value until
 * the next keyframe boundary.
 *
 * @param from Start keyframe value.
 * @param to End keyframe value.
 * @param progress Raw segment progress in `[0, 1]`.
 * @param easing Optional easing descriptor.
 * @returns Interpolated value.
 */
export function interpolateCanvasMotionValue(
  from: CanvasMotionValue,
  to: CanvasMotionValue,
  progress: number,
  easing?: CanvasMotionEasing,
): CanvasMotionValue {
  const raw = clamp01(progress);
  if (raw >= 1) {
    return to;
  }
  if (typeof from === "boolean" || typeof to === "boolean") {
    return raw >= 1 ? to : from;
  }
  const eased = resolveCanvasEasing(easing, raw);
  if (typeof from === "number" && typeof to === "number") {
    return from + (to - from) * eased;
  }
  if (typeof from === "string" && typeof to === "string") {
    return interpolateColor(from, to, eased, raw);
  }
  return from;
}

/**
 * Evaluates one motion track at a time in milliseconds.
 *
 * @param track Valid motion track with sorted keyframes.
 * @param timeMs Evaluation time in milliseconds.
 * @returns Interpolated value at the clamped keyframe segment.
 */
export function evaluateCanvasMotionTrack(
  track: CanvasMotionTrack,
  timeMs: number,
): CanvasMotionValue {
  const keyframes = track.keyframes;
  const first = keyframes[0];
  if (first === undefined) {
    return 0;
  }
  const last = keyframes[keyframes.length - 1] ?? first;
  const time = Number.isFinite(timeMs) ? timeMs : 0;
  if (time <= first.timeMs) {
    return first.value;
  }
  if (time >= last.timeMs) {
    return last.value;
  }
  for (let index = 0; index < keyframes.length - 1; index += 1) {
    const left = keyframes[index];
    const right = keyframes[index + 1];
    if (left === undefined || right === undefined) {
      continue;
    }
    if (time >= left.timeMs && time < right.timeMs) {
      const span = right.timeMs - left.timeMs;
      const progress = span <= 0 ? 1 : (time - left.timeMs) / span;
      return interpolateCanvasMotionValue(
        left.value,
        right.value,
        progress,
        left.easing,
      );
    }
  }
  return last.value;
}

/**
 * Reads and validates `extensions["kveria.generated"]` provenance metadata.
 *
 * @param extensions Element extension bag.
 * @returns Provenance record, or `null` when absent/invalid.
 */
export function readCanvasGeneratedProvenance(
  extensions?: CanvasExtensionBag | Readonly<Record<string, unknown>>,
): CanvasGeneratedProvenance | null {
  if (!isPlainRecord(extensions)) {
    return null;
  }
  const raw = extensions[CANVAS_GENERATED_EXTENSION_KEY];
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    typeof raw.generatorNodeId !== "string" ||
    (raw.engine !== "dsl" && raw.engine !== "plugin") ||
    (raw.mode !== "live" && raw.mode !== "bake") ||
    typeof raw.seed !== "number" ||
    !Number.isFinite(raw.seed) ||
    typeof raw.timeMs !== "number" ||
    !Number.isFinite(raw.timeMs)
  ) {
    return null;
  }
  if (
    raw.frame !== undefined &&
    (typeof raw.frame !== "number" ||
      !Number.isFinite(raw.frame) ||
      raw.frame < 0)
  ) {
    return null;
  }
  return {
    generatorNodeId: raw.generatorNodeId,
    engine: raw.engine,
    mode: raw.mode,
    seed: raw.seed,
    timeMs: raw.timeMs,
    ...(typeof raw.frame === "number" ? { frame: raw.frame } : {}),
  };
}

/**
 * Checks whether an element's provenance belongs to a generator node.
 *
 * @param extensions Element extension bag.
 * @param generatorNodeId Expected source generator node id.
 * @returns True when the element is generated by that generator.
 */
export function isCanvasGeneratedBy(
  extensions:
    CanvasExtensionBag | Readonly<Record<string, unknown>> | undefined,
  generatorNodeId: string,
): boolean {
  return (
    readCanvasGeneratedProvenance(extensions)?.generatorNodeId ===
    generatorNodeId
  );
}

type MutableNode = {
  -readonly [Key in keyof CanvasNode]: CanvasNode[Key];
} & {
  position: { x: number; y: number };
  size: { width: number; height: number };
  style?: CanvasNodeStyle;
  extensions?: Record<string, unknown>;
};

type MutableEdge = {
  -readonly [Key in keyof CanvasEdge]: CanvasEdge[Key];
} & {
  style?: CanvasNodeStyle;
  extensions?: Record<string, unknown>;
};

type MutableStroke = {
  -readonly [Key in keyof CanvasStroke]: CanvasStroke[Key];
} & {
  extensions?: Record<string, unknown>;
};

type MutableLayer = {
  -readonly [Key in keyof CanvasLayer]: CanvasLayer[Key];
} & {
  extensions?: Record<string, unknown>;
};

function cloneNode(node: CanvasNode): MutableNode {
  return {
    ...node,
    position: { x: node.position.x, y: node.position.y },
    size: { width: node.size.width, height: node.size.height },
    ...(node.style !== undefined ? { style: { ...node.style } } : {}),
    ...(node.extensions !== undefined
      ? { extensions: { ...node.extensions } }
      : {}),
  } as MutableNode;
}

function cloneEdge(edge: CanvasEdge): MutableEdge {
  return {
    ...edge,
    ...(edge.style !== undefined ? { style: { ...edge.style } } : {}),
    ...(edge.extensions !== undefined
      ? { extensions: { ...edge.extensions } }
      : {}),
  } as MutableEdge;
}

function cloneStroke(stroke: CanvasStroke): MutableStroke {
  return {
    ...stroke,
    ...(stroke.extensions !== undefined
      ? { extensions: { ...stroke.extensions } }
      : {}),
  } as MutableStroke;
}

function cloneLayer(layer: CanvasLayer): MutableLayer {
  return {
    ...layer,
    ...(layer.extensions !== undefined
      ? { extensions: { ...layer.extensions } }
      : {}),
  } as MutableLayer;
}

type MotionElement = MutableNode | MutableEdge | MutableStroke | MutableLayer;

type MotionExtensionKey = keyof CanvasMotionFrameExtension;

function readMotionFrameExtension(
  element: MotionElement,
): Record<string, unknown> {
  const extensions = element.extensions;
  if (!isPlainRecord(extensions)) {
    return {};
  }
  const frame = extensions[CANVAS_MOTION_FRAME_EXTENSION_KEY];
  return isPlainRecord(frame) ? { ...frame } : {};
}

function writeMotionFrameExtension(
  element: MotionElement,
  key: MotionExtensionKey,
  value: number | boolean,
): void {
  const extensions = isPlainRecord(element.extensions)
    ? { ...element.extensions }
    : {};
  const frame = readMotionFrameExtension(element);
  const nextFrame = { ...frame, [key]: value };
  element.extensions = {
    ...extensions,
    [CANVAS_MOTION_FRAME_EXTENSION_KEY]: nextFrame,
  } as unknown as CanvasExtensionBag;
}

function deleteMotionFrameExtension(
  element: MotionElement,
  key: MotionExtensionKey,
): void {
  if (!isPlainRecord(element.extensions)) {
    return;
  }
  const frame = readMotionFrameExtension(element);
  if (!(key in frame)) {
    return;
  }
  const nextFrame: Record<string, unknown> = {};
  for (const [entryKey, entryValue] of Object.entries(frame)) {
    if (entryKey !== key) {
      nextFrame[entryKey] = entryValue;
    }
  }
  const nextExtensions: Record<string, unknown> = {
    ...element.extensions,
  };
  if (Object.keys(nextFrame).length > 0) {
    nextExtensions[CANVAS_MOTION_FRAME_EXTENSION_KEY] = nextFrame;
  } else {
    delete nextExtensions[CANVAS_MOTION_FRAME_EXTENSION_KEY];
  }
  element.extensions = nextExtensions as unknown as CanvasExtensionBag;
}

interface DerivedState {
  readonly nodes: MutableNode[];
  readonly edges: MutableEdge[];
  readonly strokes: MutableStroke[];
  readonly layers: MutableLayer[];
  readonly nodeById: Map<string, MutableNode>;
  readonly edgeById: Map<string, MutableEdge>;
  readonly strokeById: Map<string, MutableStroke>;
  readonly layerById: Map<string, MutableLayer>;
  readonly camera: {
    panX?: number;
    panY?: number;
    zoom?: number;
  };
}

function updateStyle(
  element: { style?: CanvasNodeStyle },
  property: string,
  value: number | string,
): void {
  element.style = {
    ...(element.style ?? {}),
    [property]: value,
  } as CanvasNodeStyle;
}

function applyMotionTrackToState(
  state: DerivedState,
  track: CanvasMotionTrack,
  value: CanvasMotionValue,
): void {
  const { target, property } = track;
  if (target.kind === "camera") {
    if (
      (property === "panX" || property === "panY" || property === "zoom") &&
      typeof value === "number"
    ) {
      state.camera[property] = value;
    }
    return;
  }
  if (target.id === undefined) {
    return;
  }
  if (target.kind === "node") {
    const node = state.nodeById.get(target.id);
    if (node === undefined) {
      return;
    }
    switch (property) {
      case "position.x":
        if (typeof value === "number") {
          node.position = { x: value, y: node.position.y };
        }
        break;
      case "position.y":
        if (typeof value === "number") {
          node.position = { x: node.position.x, y: value };
        }
        break;
      case "width":
        if (typeof value === "number") {
          node.size = { width: value, height: node.size.height };
        }
        break;
      case "height":
        if (typeof value === "number") {
          node.size = { width: node.size.width, height: value };
        }
        break;
      case "rotation":
        if (typeof value === "number") {
          writeMotionFrameExtension(node, "rotation", value);
        }
        break;
      case "scale":
        if (typeof value === "number") {
          writeMotionFrameExtension(node, "scale", value);
        }
        break;
      case "opacity":
      case "fontSize":
        if (typeof value === "number") {
          updateStyle(node, property, value);
        }
        break;
      case "fill":
      case "stroke":
      case "textColor":
        if (typeof value === "string") {
          updateStyle(node, property, value);
        }
        break;
      case "visible":
        if (typeof value === "boolean") {
          if (value) {
            deleteMotionFrameExtension(node, "hidden");
          } else {
            writeMotionFrameExtension(node, "hidden", true);
          }
        }
        break;
      default:
        break;
    }
    return;
  }
  if (target.kind === "edge") {
    const edge = state.edgeById.get(target.id);
    if (edge === undefined) {
      return;
    }
    if (property === "opacity" || property === "strokeWidth") {
      if (typeof value === "number") {
        updateStyle(edge, property, value);
      }
    } else if (property === "stroke") {
      if (typeof value === "string") {
        updateStyle(edge, property, value);
      }
    } else if (property === "drawProgress" && typeof value === "number") {
      writeMotionFrameExtension(edge, "drawProgress", value);
    }
    return;
  }
  if (target.kind === "stroke") {
    const stroke = state.strokeById.get(target.id);
    if (stroke === undefined) {
      return;
    }
    if (property === "opacity" && typeof value === "number") {
      stroke.opacity = value;
    } else if (property === "width" && typeof value === "number") {
      stroke.width = value;
    } else if (property === "drawProgress" && typeof value === "number") {
      writeMotionFrameExtension(stroke, "drawProgress", value);
    }
    return;
  }
  if (target.kind === "layer") {
    const layer = state.layerById.get(target.id);
    if (layer === undefined) {
      return;
    }
    if (property === "opacity" && typeof value === "number") {
      layer.opacity = value;
    } else if (property === "visible" && typeof value === "boolean") {
      layer.visible = value;
    }
  }
}

function hasCollisionForOutput(
  state: DerivedState,
  output: {
    readonly nodes: readonly CanvasNode[];
    readonly edges: readonly CanvasEdge[];
    readonly strokes: readonly CanvasStroke[];
    readonly tracks: readonly CanvasMotionTrack[];
  },
  existingComposite: Set<string>,
  existingTrackIds: Set<string>,
  existingKeyframeIds: Set<string>,
): string | null {
  for (const node of output.nodes) {
    if (state.nodeById.has(node.id)) {
      return `Generated node id "${node.id}" collides with an existing node.`;
    }
  }
  for (const edge of output.edges) {
    if (state.edgeById.has(edge.id)) {
      return `Generated edge id "${edge.id}" collides with an existing edge.`;
    }
  }
  for (const stroke of output.strokes) {
    if (state.strokeById.has(stroke.id)) {
      return `Generated stroke id "${stroke.id}" collides with an existing stroke.`;
    }
  }
  const pendingComposites = new Set<string>();
  const pendingKeyframeIds = new Set<string>();
  for (const track of output.tracks) {
    if (existingTrackIds.has(track.id)) {
      return `Generated track id "${track.id}" collides with an existing track.`;
    }
    const composite = `${track.target.kind}\u0000${track.target.id ?? ""}\u0000${track.property}`;
    if (existingComposite.has(composite) || pendingComposites.has(composite)) {
      return `Generated track duplicates animation target/property "${track.target.kind}:${track.target.id ?? "camera"}:${track.property}".`;
    }
    pendingComposites.add(composite);
    for (const keyframe of track.keyframes) {
      if (
        existingKeyframeIds.has(keyframe.id) ||
        pendingKeyframeIds.has(keyframe.id)
      ) {
        return `Generated keyframe id "${keyframe.id}" collides with an existing keyframe.`;
      }
      pendingKeyframeIds.add(keyframe.id);
    }
  }
  for (const composite of pendingComposites) {
    existingComposite.add(composite);
  }
  for (const track of output.tracks) {
    existingTrackIds.add(track.id);
    for (const keyframe of track.keyframes) {
      existingKeyframeIds.add(keyframe.id);
    }
  }
  return null;
}

function generatorProvenance(
  nodeId: string,
  engine: "dsl" | "plugin",
  seed: number,
  timeMs: number,
  frame: number,
): CanvasGeneratedProvenance {
  return {
    generatorNodeId: nodeId,
    engine,
    mode: "live",
    seed,
    timeMs,
    frame,
  };
}

function withGeneratedExtension<
  T extends CanvasNode | CanvasEdge | CanvasStroke | CanvasMotionTrack,
>(element: T, provenance: CanvasGeneratedProvenance): T {
  const extensions: Record<string, unknown> =
    element.extensions !== undefined ? { ...element.extensions } : {};
  extensions[CANVAS_GENERATED_EXTENSION_KEY] = provenance;
  return {
    ...element,
    extensions: extensions as CanvasExtensionBag,
  };
}

/**
 * Evaluates a `.kvcanvas` motion timeline at a timestamp and returns a fresh
 * derived document frame. Canonical document input is never mutated.
 *
 * @param document Valid Canvas document.
 * @param timeMs Requested time in milliseconds (clamped to timeline duration).
 * @param options Optional live plugin generator outputs.
 * @returns Derived motion frame with document, camera and generator diagnostics.
 */
export function evaluateCanvasMotion(
  document: CanvasDocument,
  timeMs: number,
  options: CanvasMotionEvaluateOptions = {},
): CanvasMotionFrame {
  const canonical = assertValidCanvasDocument(document);
  const timeline = canonical.timeline;
  const durationMs = timeline?.durationMs ?? 0;
  const fps = timeline?.fps ?? 30;
  const loop = timeline?.loop === true;
  const clampedTime =
    typeof timeMs === "number" && Number.isFinite(timeMs)
      ? Math.min(durationMs, Math.max(0, timeMs))
      : 0;
  const frame = Math.floor((clampedTime * fps) / 1000 + 1e-9);

  const nodes = canonical.nodes.map(cloneNode);
  const edges = canonical.edges.map(cloneEdge);
  const strokes = canonical.strokes.map(cloneStroke);
  const layers = canonical.layers.map(cloneLayer);
  const state: DerivedState = {
    nodes,
    edges,
    strokes,
    layers,
    nodeById: new Map(nodes.map((node) => [node.id, node])),
    edgeById: new Map(edges.map((edge) => [edge.id, edge])),
    strokeById: new Map(strokes.map((stroke) => [stroke.id, stroke])),
    layerById: new Map(layers.map((layer) => [layer.id, layer])),
    camera: {},
  };
  const existingComposite = new Set<string>();
  const existingTrackIds = new Set<string>();
  const existingKeyframeIds = new Set<string>();
  if (timeline !== undefined) {
    for (const track of timeline.tracks) {
      existingTrackIds.add(track.id);
      existingComposite.add(
        `${track.target.kind}\u0000${track.target.id ?? ""}\u0000${track.property}`,
      );
      for (const keyframe of track.keyframes) {
        existingKeyframeIds.add(keyframe.id);
      }
      const value = evaluateCanvasMotionTrack(track, clampedTime);
      applyMotionTrackToState(state, track, value);
    }
  }
  const generatorErrors: CanvasGeneratorError[] = [];
  const warnings: string[] = [];
  const emittedTracks: CanvasMotionTrack[] = [];
  const canonicalNodeIds = canonical.nodes.map((node) => node.id);
  for (const canonicalNode of canonical.nodes) {
    if (canonicalNode.type !== "generator") {
      continue;
    }
    const data = canonicalNode.data as unknown as CanvasGeneratorData;
    if (data.mode !== "live") {
      continue;
    }
    const engine = data.engine;
    const seed = typeof data.seed === "number" ? data.seed : 1;
    if (engine !== "dsl" && engine !== "plugin") {
      generatorErrors.push({
        nodeId: canonicalNode.id,
        code: "INVALID_GENERATOR",
        message: `Generator node "${canonicalNode.id}" has an unsupported engine.`,
      });
      continue;
    }
    let normalizedOutput;
    if (engine === "dsl") {
      const execution = executeCanvasGeneratorProgram(data.program ?? "", {
        sourceNodeId: canonicalNode.id,
        timeMs: clampedTime,
        frame,
        fps,
        durationMs,
        seed,
        existingNodeIds: canonicalNodeIds,
      });
      if (!execution.ok) {
        for (const item of execution.diagnostics) {
          generatorErrors.push({
            nodeId: canonicalNode.id,
            code: item.code,
            message: item.message,
          });
        }
        continue;
      }
      normalizedOutput = execution.output;
    } else {
      const rawPluginOutput =
        options.pluginOutputs !== undefined &&
        Object.prototype.hasOwnProperty.call(
          options.pluginOutputs,
          canonicalNode.id,
        )
          ? options.pluginOutputs[canonicalNode.id]
          : undefined;
      if (rawPluginOutput === undefined) {
        warnings.push(
          `Generator node "${canonicalNode.id}" has no plugin output and was skipped.`,
        );
        continue;
      }
      const normalized = normalizeCanvasGeneratorOutput(rawPluginOutput, {
        sourceNodeId: canonicalNode.id,
        document: canonical,
      });
      if (!normalized.ok) {
        for (const item of normalized.errors) {
          generatorErrors.push({
            nodeId: canonicalNode.id,
            code: item.code,
            message: item.message,
          });
        }
        continue;
      }
      normalizedOutput = normalized.output;
    }
    const collision = hasCollisionForOutput(
      state,
      normalizedOutput,
      existingComposite,
      existingTrackIds,
      existingKeyframeIds,
    );
    if (collision !== null) {
      generatorErrors.push({
        nodeId: canonicalNode.id,
        code: "DUPLICATE_ID",
        message: collision,
      });
      continue;
    }
    const provenance = generatorProvenance(
      canonicalNode.id,
      engine,
      seed,
      clampedTime,
      frame,
    );
    for (const generatedNode of normalizedOutput.nodes) {
      const node = cloneNode(withGeneratedExtension(generatedNode, provenance));
      state.nodes.push(node);
      state.nodeById.set(node.id, node);
    }
    for (const generatedEdge of normalizedOutput.edges) {
      const edge = cloneEdge(withGeneratedExtension(generatedEdge, provenance));
      state.edges.push(edge);
      state.edgeById.set(edge.id, edge);
    }
    for (const generatedStroke of normalizedOutput.strokes) {
      const stroke = cloneStroke(
        withGeneratedExtension(generatedStroke, provenance),
      );
      state.strokes.push(stroke);
      state.strokeById.set(stroke.id, stroke);
    }
    for (const generatedTrack of normalizedOutput.tracks) {
      emittedTracks.push(withGeneratedExtension(generatedTrack, provenance));
    }
  }
  for (const track of emittedTracks) {
    const value = evaluateCanvasMotionTrack(track, clampedTime);
    applyMotionTrackToState(state, track, value);
  }
  const camera: { panX?: number; panY?: number; zoom?: number } = {};
  if (state.camera.panX !== undefined) {
    camera.panX = state.camera.panX;
  }
  if (state.camera.panY !== undefined) {
    camera.panY = state.camera.panY;
  }
  if (state.camera.zoom !== undefined) {
    camera.zoom = state.camera.zoom;
  }
  const derivedDocument: CanvasDocument = {
    ...canonical,
    nodes: state.nodes as unknown as readonly CanvasNode[],
    edges: state.edges as unknown as readonly CanvasEdge[],
    strokes: state.strokes as unknown as readonly CanvasStroke[],
    layers: state.layers as unknown as readonly CanvasLayer[],
  };
  const hasCamera =
    camera.panX !== undefined ||
    camera.panY !== undefined ||
    camera.zoom !== undefined;
  return {
    timeMs: clampedTime,
    frame,
    fps,
    durationMs,
    loop,
    document: derivedDocument,
    ...(hasCamera ? { camera } : {}),
    generatorErrors,
    warnings,
  };
}

/** Default evaluation helper exported for future motion players. */
export const CANVAS_MOTION_DEFAULT_FPS = 30;

/** Maximum camera zoom bound re-exported for consumers. */
export const CANVAS_MOTION_MAX_CAMERA_ZOOM = CANVAS_MOTION_LIMITS.maxCameraZoom;

/** Type guard narrowing a property to a supported edge property. */
export function isCanvasEdgeMotionProperty(
  property: string,
): property is CanvasEdgeMotionProperty {
  return (
    property === "opacity" ||
    property === "stroke" ||
    property === "strokeWidth" ||
    property === "drawProgress"
  );
}

/** Type guard narrowing a generic property to a supported motion property. */
export function isCanvasMotionProperty(
  property: string,
): property is CanvasMotionProperty {
  return (
    property === "position.x" ||
    property === "position.y" ||
    property === "width" ||
    property === "height" ||
    property === "rotation" ||
    property === "scale" ||
    property === "opacity" ||
    property === "fill" ||
    property === "stroke" ||
    property === "textColor" ||
    property === "fontSize" ||
    property === "visible" ||
    property === "strokeWidth" ||
    property === "drawProgress" ||
    property === "panX" ||
    property === "panY" ||
    property === "zoom"
  );
}

/** Type guard for keyframe records. */
export function isCanvasMotionKeyframe(
  value: unknown,
): value is CanvasMotionKeyframe {
  return (
    isPlainRecord(value) &&
    typeof value.id === "string" &&
    typeof value.timeMs === "number" &&
    (typeof value.value === "number" ||
      typeof value.value === "string" ||
      typeof value.value === "boolean")
  );
}
