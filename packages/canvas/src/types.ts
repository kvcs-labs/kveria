import type {
  CANVAS_EDGE_TYPES,
  CANVAS_FORMAT,
  CANVAS_NODE_TYPES,
  CANVAS_SCHEMA_VERSION,
  CANVAS_STROKE_TOOLS,
} from "./limits.ts";

/** JSON-compatible primitive value preserved in extensions/unknown fields. */
export type CanvasJsonPrimitive = string | number | boolean | null;

/** Recursive JSON-compatible value preserved by forward-compatible validation. */
export type CanvasJsonValue =
  | CanvasJsonPrimitive
  | readonly CanvasJsonValue[]
  | { readonly [key: string]: CanvasJsonValue };

/** Generic extension bag preserved across load/save/round-trip. */
export type CanvasExtensionBag = Readonly<Record<string, CanvasJsonValue>>;

/** Supported built-in semantic node types. */
export type CanvasNodeType = (typeof CANVAS_NODE_TYPES)[number];

/** Edge routing types supported by the React Flow renderer. */
export type CanvasEdgeType = (typeof CANVAS_EDGE_TYPES)[number];

/** Persisted Ink stroke tool identifiers. */
export type CanvasStrokeTool = (typeof CANVAS_STROKE_TOOLS)[number];

/** World-space point tuple with optional pressure `[x, y, pressure?]`. */
export type CanvasStrokePoint = readonly [number, number, number?];

/** Normalized visual bounding box `[0..1]` in page/image space. */
export interface CanvasNormalizedBbox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Optional K-5 citation span metadata attached to Vault resource refs. */
export interface CanvasSpanRef {
  readonly charStart: number;
  readonly charEnd: number;
  readonly quote?: string;
  readonly quoteSha256?: string;
  readonly blockId?: string | null;
}

/** Optional visual anchor metadata attached to Vault resource refs. */
export interface CanvasVisualAnchorRef {
  readonly anchorId: string;
  readonly pageOrEntry?: string | number;
  readonly bbox?: CanvasNormalizedBbox;
}

/**
 * Safe relative Vault resource reference.
 *
 * `path` is always a normalized Vault-relative POSIX path. Absolute host
 * paths, drive letters, URL schemes, `..` traversal and symlink escapes are
 * rejected by validation.
 */
export interface CanvasResourceRef {
  readonly sourceRefId: string;
  readonly path: string;
  readonly docId?: string;
  readonly sha256?: string;
  readonly span?: CanvasSpanRef;
  readonly visualAnchor?: CanvasVisualAnchorRef;
}

/** Persisted Vault resource registry entry. */
export interface CanvasResource extends CanvasResourceRef {
  readonly id: string;
  readonly kind?:
    "note" | "file" | "image" | "pdf" | "ebook" | "visual" | "other";
  readonly title?: string;
  readonly mimeType?: string;
}

/** Port direction accepted by typed node/edge definitions. */
export type CanvasPortDirection = "input" | "output" | "inout";

/** Typed node port definition. */
export interface CanvasPortDefinition {
  readonly id: string;
  readonly label?: string;
  readonly direction: CanvasPortDirection;
  readonly dataType?: string;
  readonly multiple?: boolean;
}

/** Safe color/style values accepted in persisted node and stroke styles. */
export interface CanvasNodeStyle {
  readonly fill?: string;
  readonly stroke?: string;
  readonly textColor?: string;
  readonly opacity?: number;
  readonly strokeWidth?: number;
  readonly fontSize?: number;
}

/** Optional persisted grouping/annotation target metadata for an Ink stroke. */
export interface CanvasStrokeTarget {
  readonly kind: "node" | "edge" | "layer" | "resource";
  readonly id: string;
}

/** Optional persisted world-space and/or resource anchor metadata for Ink. */
export interface CanvasStrokeAnchor {
  readonly x: number;
  readonly y: number;
  readonly resource?: CanvasResourceRef;
}

/** Persisted freehand Ink stroke storing raw world points only. */
export interface CanvasStroke {
  readonly id: string;
  readonly layerId: string;
  readonly tool: CanvasStrokeTool;
  readonly points: readonly CanvasStrokePoint[];
  readonly color: string;
  readonly width: number;
  readonly opacity: number;
  readonly target?: CanvasStrokeTarget;
  readonly anchor?: CanvasStrokeAnchor;
  readonly extensions?: CanvasExtensionBag;
}

/** Typed data payload for built-in Canvas node kinds. */
export interface CanvasNoteNodeData {
  readonly title?: string;
  readonly text: string;
}

/** Typed data payload for Vault note reference cards. */
export interface CanvasVaultNoteNodeData {
  readonly title?: string;
  readonly excerpt?: string;
  readonly reference: CanvasResourceRef;
}

/** Typed data payload for generic file cards. */
export interface CanvasFileNodeData {
  readonly title?: string;
  readonly mimeType?: string;
  readonly reference: CanvasResourceRef;
}

/** Typed data payload for image cards. */
export interface CanvasImageNodeData {
  readonly title?: string;
  readonly alt?: string;
  readonly reference: CanvasResourceRef;
}

/** Typed data payload for PDF/ebook/visual-anchor reference cards. */
export interface CanvasVisualReferenceNodeData {
  readonly title?: string;
  readonly pageIndex?: number;
  readonly anchorId?: string;
  readonly quote?: string;
  readonly reference: CanvasResourceRef;
}

/** Typed data payload for evidence cards. */
export interface CanvasEvidenceNodeData {
  readonly title?: string;
  readonly text?: string;
  readonly citation?: string;
  readonly reference?: CanvasResourceRef;
}

/** Typed data payload for LaTeX math cards rendered via `@vectojs/tex`. */
export interface CanvasMathNodeData {
  readonly title?: string;
  readonly latex: string;
  readonly displayMode?: boolean;
}

/** Typed data payload for generator nodes. */
export interface CanvasGeneratorData {
  readonly title: string;
  readonly engine: "dsl" | "plugin";
  readonly language?: string;
  readonly program?: string;
  readonly mode: "live" | "bake";
  readonly seed?: number;
  readonly pluginId?: string;
  readonly nodeType?: string;
  readonly typeVersion?: number;
  readonly config?: Readonly<Record<string, unknown>>;
}

/** Target kinds addressable by Canvas motion tracks. */
export type CanvasMotionTargetKind =
  "node" | "edge" | "stroke" | "layer" | "camera";

/** Animatable node properties. */
export type CanvasNodeMotionProperty =
  | "position.x"
  | "position.y"
  | "width"
  | "height"
  | "rotation"
  | "scale"
  | "opacity"
  | "fill"
  | "stroke"
  | "textColor"
  | "fontSize"
  | "visible";

/** Animatable edge properties. */
export type CanvasEdgeMotionProperty =
  "opacity" | "stroke" | "strokeWidth" | "drawProgress";

/** Animatable Ink stroke properties. */
export type CanvasStrokeMotionProperty = "opacity" | "drawProgress" | "width";

/** Animatable layer properties. */
export type CanvasLayerMotionProperty = "opacity" | "visible";

/** Animatable camera properties. */
export type CanvasCameraMotionProperty = "panX" | "panY" | "zoom";

/** Union of all animatable motion track properties. */
export type CanvasMotionProperty =
  | CanvasNodeMotionProperty
  | CanvasEdgeMotionProperty
  | CanvasStrokeMotionProperty
  | CanvasLayerMotionProperty
  | CanvasCameraMotionProperty;

/** Keyframe value kinds accepted by motion tracks. */
export type CanvasMotionValue = number | string | boolean;

/** Supported keyframe easing identifiers. */
export type CanvasMotionEasingType =
  "linear" | "easeIn" | "easeOut" | "easeInOut" | "hold" | "cubicBezier";

/** Keyframe easing descriptor (`bezier` required for `cubicBezier`). */
export interface CanvasMotionEasing {
  readonly type: CanvasMotionEasingType;
  readonly bezier?: readonly [number, number, number, number];
}

/** One time-ordered keyframe in a Canvas motion track. */
export interface CanvasMotionKeyframe {
  readonly id: string;
  readonly timeMs: number;
  readonly value: CanvasMotionValue;
  readonly easing?: CanvasMotionEasing;
}

/** Motion track target descriptor (`id` required except for camera). */
export interface CanvasMotionTarget {
  readonly kind: CanvasMotionTargetKind;
  readonly id?: string;
}

/** Persisted animation track for one target property. */
export interface CanvasMotionTrack {
  readonly id: string;
  readonly target: CanvasMotionTarget;
  readonly property: CanvasMotionProperty;
  readonly keyframes: readonly CanvasMotionKeyframe[];
  readonly extensions?: CanvasExtensionBag;
}

/** Timeline marker entry. */
export interface CanvasTimelineMarker {
  readonly id: string;
  readonly timeMs: number;
  readonly label?: string;
}

/** Persisted schema-v1 motion timeline attached to a `.kvcanvas` document. */
export interface CanvasTimeline {
  readonly schemaVersion: 1;
  readonly fps: number;
  readonly durationMs: number;
  readonly loop?: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly background?: string;
  readonly tracks: readonly CanvasMotionTrack[];
  readonly markers?: readonly CanvasTimelineMarker[];
  readonly extensions?: CanvasExtensionBag;
}

/** Normalized deterministic output emitted by a generator node. */
export interface CanvasGeneratorOutput {
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
  readonly strokes: readonly CanvasStroke[];
  readonly tracks: readonly CanvasMotionTrack[];
}

/** Provenance extension stored under `extensions["kveria.generated"]`. */
export interface CanvasGeneratedProvenance {
  readonly generatorNodeId: string;
  readonly engine: "dsl" | "plugin";
  readonly mode: "live" | "bake";
  readonly seed: number;
  readonly timeMs: number;
  readonly frame?: number;
}

/** Structured error reported by a live generator evaluation. */
export interface CanvasGeneratorError {
  readonly nodeId: string;
  readonly code: string;
  readonly message: string;
}

/** Persisted top-level actor world configuration (`extensions["kveria.actorWorld"]`). */
export interface CanvasActorWorldConfig {
  /** Schema version (must equal 1). */
  readonly schemaVersion: 1;
  /** Fixed simulation tick rate within `1..60` (defaults to timeline fps clamped, else 30). */
  readonly tickRate?: number;
  /** Initial safe JSON world variables keyed by safe identifier names. */
  readonly variables?: Readonly<Record<string, CanvasJsonValue>>;
  /** Maximum actions processed per tick (defaults to 32, max 128). */
  readonly maxActionsPerTick?: number;
  /** Maximum events delivered per tick (defaults to 32, max 128). */
  readonly maxEventsPerTick?: number;
}

/** Deterministic active time window for an actor node. */
export interface CanvasActorLifecycle {
  /** Inclusive activation timestamp in milliseconds. */
  readonly spawnAtMs?: number;
  /** Exclusive deactivation timestamp in milliseconds. */
  readonly despawnAtMs?: number;
}

/** DSL-authored actor behavior descriptor (`kveria-behavior-dsl` v1). */
export interface CanvasActorDslBehavior {
  /** Behavior execution engine. */
  readonly engine: "dsl";
  /** Optional DSL language identifier (must equal `kveria-behavior-dsl`). */
  readonly language?: "kveria-behavior-dsl";
  /** Bounded behavior DSL source program. */
  readonly program: string;
  /** Optional deterministic PRNG seed (defaults to 1). */
  readonly seed?: number;
}

/** Plugin-authored actor behavior descriptor executed by the host plugin bridge. */
export interface CanvasActorPluginBehavior {
  /** Behavior execution engine. */
  readonly engine: "plugin";
  /** Safe plugin identifier. */
  readonly pluginId: string;
  /** Safe plugin motion node type token. */
  readonly nodeType: string;
  /** Positive plugin motion node type version. */
  readonly typeVersion: number;
  /** Optional bounded safe JSON plugin config object. */
  readonly config?: Readonly<Record<string, CanvasJsonValue>>;
  /** Optional deterministic PRNG seed (defaults to 1). */
  readonly seed?: number;
}

/** Actor behavior descriptor (DSL or sandboxed plugin). */
export type CanvasActorBehavior =
  CanvasActorDslBehavior | CanvasActorPluginBehavior;

/** Node properties assignable by `node.setProperty` actor actions. */
export type CanvasActorNodeProperty =
  | "position.x"
  | "position.y"
  | "rotation"
  | "scale"
  | "opacity"
  | "visible"
  | "fill"
  | "stroke"
  | "textColor"
  | "width"
  | "height"
  | "fontSize";

/** Typed primitive value accepted by `node.setProperty`. */
export type CanvasActorNodePropertyValue = number | string | boolean;

/** Closed declarative actor action union (no code or document mutations). */
export type CanvasActorAction =
  | {
      readonly type: "node.show" | "node.hide" | "node.toggle";
      readonly target: string;
    }
  | {
      readonly type: "node.setProperty";
      readonly target: string;
      readonly property: CanvasActorNodeProperty;
      readonly value: CanvasActorNodePropertyValue;
    }
  | {
      readonly type: "node.setData";
      readonly target: string;
      readonly patch: Readonly<Record<string, CanvasJsonValue>>;
    }
  | { readonly type: "node.clearOverride"; readonly target: string }
  | {
      readonly type: "group.expand" | "group.collapse" | "group.toggle";
      readonly target: string;
    }
  | { readonly type: "timeline.play" | "timeline.pause" | "timeline.toggle" }
  | { readonly type: "timeline.seek"; readonly timeMs: number }
  | { readonly type: "timeline.gotoFrame"; readonly frame: number }
  | {
      readonly type: "world.set";
      readonly name: string;
      readonly value: CanvasJsonValue;
    }
  | { readonly type: "world.toggle"; readonly name: string }
  | {
      readonly type: "world.increment";
      readonly name: string;
      readonly delta: number;
    }
  | {
      readonly type: "event.emit";
      readonly name: string;
      readonly payload?: CanvasJsonValue;
    }
  | { readonly type: "generator.rerun"; readonly target: string }
  | {
      readonly type: "camera.focus";
      readonly target: string;
      readonly zoom?: number;
      readonly durationMs?: number;
    }
  | {
      readonly type: "sequence";
      readonly actions: readonly CanvasActorAction[];
    };

/** Interactive control descriptor attached to an actor node. */
export interface CanvasActorControl {
  /** Unique control identifier within the node. */
  readonly id: string;
  /** Bounded safe display label. */
  readonly label: string;
  /** Control presentation kind (defaults to `"button"`). */
  readonly kind?: "button" | "toggle";
  /** Declarative action dispatched when the control is activated. */
  readonly action: CanvasActorAction;
  /** Optional world variable name reflecting toggle active state. */
  readonly stateVariable?: string;
}

/** Persisted per-node actor configuration (`extensions["kveria.actor"]`). */
export interface CanvasActorConfig {
  /** Schema version (must equal 1). */
  readonly schemaVersion: 1;
  /** Whether the actor is enabled (defaults to true). */
  readonly enabled?: boolean;
  /** Up to 16 safe actor tags. */
  readonly tags?: readonly string[];
  /** Bounded initial safe JSON per-actor state object. */
  readonly state?: Readonly<Record<string, CanvasJsonValue>>;
  /** Deterministic activation window in milliseconds. */
  readonly lifecycle?: CanvasActorLifecycle;
  /** Optional behavior DSL/plugin descriptor. */
  readonly behavior?: CanvasActorBehavior;
  /** Up to 32 interactive control descriptors. */
  readonly controls?: readonly CanvasActorControl[];
}

/** Camera overrides resolved from camera motion tracks. */
export interface CanvasMotionFrameCamera {
  readonly panX?: number;
  readonly panY?: number;
  readonly zoom?: number;
}

/** Derived deterministic frame returned by {@link evaluateCanvasMotion}. */
export interface CanvasMotionFrame {
  readonly timeMs: number;
  readonly frame: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly loop: boolean;
  readonly document: CanvasDocument;
  readonly camera?: CanvasMotionFrameCamera;
  readonly generatorErrors: readonly CanvasGeneratorError[];
  readonly warnings: readonly string[];
}

/** Typed data payload for interactive control nodes. */
export interface CanvasControlNodeData {
  readonly title?: string;
  readonly text?: string;
}

/** Typed data payload for group/frame containers. */
export interface CanvasGroupNodeData {
  readonly title: string;
  readonly color?: string;
  readonly collapsed?: boolean;
}

/** Union of built-in node data payloads. */
export type CanvasKnownNodeData =
  | CanvasNoteNodeData
  | CanvasVaultNoteNodeData
  | CanvasFileNodeData
  | CanvasImageNodeData
  | CanvasVisualReferenceNodeData
  | CanvasEvidenceNodeData
  | CanvasMathNodeData
  | CanvasGroupNodeData
  | CanvasGeneratorData
  | CanvasControlNodeData;

/** Forward-compatible node record. Unknown fields and node types are preserved. */
export interface CanvasNode {
  readonly id: string;
  readonly type: string;
  readonly typeVersion: number;
  readonly position: { readonly x: number; readonly y: number };
  readonly size: { readonly width: number; readonly height: number };
  readonly zIndex?: number;
  readonly layerId?: string;
  readonly parentId?: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly ports?: readonly CanvasPortDefinition[];
  readonly style?: CanvasNodeStyle;
  readonly extensions?: CanvasExtensionBag;
  readonly [key: string]: unknown;
}

/** Persisted Canvas edge connecting node ports/nodes. */
export interface CanvasEdge {
  readonly id: string;
  readonly typeVersion: number;
  readonly source: string;
  readonly target: string;
  readonly sourcePort?: string;
  readonly targetPort?: string;
  readonly type: CanvasEdgeType | string;
  readonly label?: string;
  readonly dataType?: string;
  readonly layerId?: string;
  readonly style?: CanvasNodeStyle;
  readonly extensions?: CanvasExtensionBag;
  readonly [key: string]: unknown;
}

/** Persisted layer metadata (visibility, locking, opacity, ordering). */
export interface CanvasLayer {
  readonly id: string;
  readonly name: string;
  readonly order: number;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly opacity: number;
  readonly kind?: "background" | "default" | "foreground";
  readonly extensions?: CanvasExtensionBag;
  readonly [key: string]: unknown;
}

/** Complete deterministic `.kvcanvas` document model. */
export interface CanvasDocument {
  readonly format: typeof CANVAS_FORMAT;
  readonly schemaVersion: typeof CANVAS_SCHEMA_VERSION;
  readonly id: string;
  readonly title?: string;
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
  readonly layers: readonly CanvasLayer[];
  readonly resources: readonly CanvasResource[];
  readonly strokes: readonly CanvasStroke[];
  readonly timeline?: CanvasTimeline;
  readonly extensions?: CanvasExtensionBag;
  readonly [key: string]: unknown;
}

/** Structured error codes emitted by Canvas validation and command execution. */
export type CanvasErrorCode =
  | "INVALID_DOCUMENT"
  | "UNSUPPORTED_SCHEMA_VERSION"
  | "INVALID_ID"
  | "INVALID_COORDINATE"
  | "INVALID_COLOR"
  | "INVALID_PATH"
  | "UNSAFE_CONTENT"
  | "PROTOTYPE_POLLUTION"
  | "LIMIT_EXCEEDED"
  | "DUPLICATE_ID"
  | "MISSING_REFERENCE"
  | "INVALID_PORT"
  | "INVALID_EDGE"
  | "INVALID_LAYER"
  | "INVALID_STROKE"
  | "INVALID_COMMAND"
  | "FILE_TOO_LARGE"
  | "INVALID_JSON"
  | "INVALID_NODE_DEFINITION"
  | "NODE_DEFINITION_CONFLICT"
  | "UNKNOWN_NODE_TYPE"
  | "UNSUPPORTED_NODE_VERSION"
  | "EXPORT_CAPABILITY_UNSUPPORTED"
  | "EMPTY_CANVAS"
  | "EMPTY_SELECTION"
  | "UNSUPPORTED_EXPORT_FORMAT"
  | "EXPORT_TOO_LARGE"
  | "RASTER_UNAVAILABLE"
  | "INVALID_IMPORT_DATA";

/** Error thrown for invalid Canvas documents, commands and resources. */
export class CanvasDocumentError extends Error {
  readonly code: CanvasErrorCode;
  readonly errors: readonly string[];

  /**
   * Creates a structured Canvas error.
   *
   * @param code Machine-readable error code.
   * @param message Human-readable summary.
   * @param errors Optional detailed validation errors.
   */
  constructor(
    code: CanvasErrorCode,
    message: string,
    errors: readonly string[] = [],
  ) {
    super(message);
    this.name = "CanvasDocumentError";
    this.code = code;
    this.errors = errors;
  }
}

/** Result returned by runtime document validation/parsing. */
export interface CanvasValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly document: CanvasDocument | null;
  readonly migrated: boolean;
  readonly warnings: readonly string[];
}

/** Built-in node definition metadata (default size/ports/label). */
export interface CanvasNodeTypeDefinition {
  readonly type: CanvasNodeType;
  readonly typeVersion: number;
  readonly defaultWidth: number;
  readonly defaultHeight: number;
  readonly defaultPorts: readonly CanvasPortDefinition[];
  readonly acceptsInput: boolean;
  readonly acceptsOutput: boolean;
}

/** Vector outline point in world coordinates. */
export type CanvasOutlinePoint = readonly [number, number];

/** Axis-aligned world bounds. */
export interface CanvasBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
}

/** Ink tool mode selected in the Canvas panel. */
export type CanvasToolMode =
  "select" | "pan" | "pen" | "highlighter" | "shape" | "eraser" | "lasso";

/** Deterministic vector stroke representation returned by export hooks. */
export interface CanvasVectorStrokeExport {
  readonly id: string;
  readonly layerId: string;
  readonly tool: CanvasStrokeTool;
  readonly color: string;
  readonly width: number;
  readonly opacity: number;
  readonly points: readonly CanvasStrokePoint[];
  readonly outline: readonly CanvasOutlinePoint[];
  readonly bounds: CanvasBounds;
  readonly target?: CanvasStrokeTarget;
  readonly anchor?: CanvasStrokeAnchor;
}
