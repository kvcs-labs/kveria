/** Canonical `.kvcanvas` document format identifier. */
export const CANVAS_FORMAT = "kveria.canvas" as const;

/** Current `.kvcanvas` schema version. */
export const CANVAS_SCHEMA_VERSION = 2 as const;

/** MIME type associated with `.kvcanvas` files. */
export const KVCANVAS_MIME_TYPE = "application/vnd.kveria.canvas+json" as const;

/** Canonical file extension for Kveria Canvas documents. */
export const KVCANVAS_EXTENSION = ".kvcanvas" as const;

/** Hard runtime bounds applied to `.kvcanvas` documents and Ink data. */
export const CANVAS_LIMITS = {
  /** Maximum serialized `.kvcanvas` file size in UTF-8 bytes (16 MiB). */
  maxFileBytes: 16 * 1024 * 1024,
  /** Maximum node count per document. */
  maxNodes: 2000,
  /** Maximum edge count per document. */
  maxEdges: 4000,
  /** Maximum layer count per document. */
  maxLayers: 64,
  /** Maximum resource count per document. */
  maxResources: 512,
  /** Maximum persisted Ink stroke count. */
  maxStrokes: 25000,
  /** Maximum points accepted per stroke. */
  maxPointsPerStroke: 4096,
  /** Maximum total points across all persisted strokes. */
  maxTotalStrokePoints: 1500000,
  /** Maximum total serialized stroke payload bytes. */
  maxStrokeBytes: 8 * 1024 * 1024,
  /** Maximum ports declared per node. */
  maxPortsPerNode: 32,
  /** Maximum characters in titles, labels and short strings. */
  maxTitleChars: 512,
  /** Maximum characters in note/excerpt/card body text. */
  maxTextChars: 100000,
  /** Maximum object depth accepted in extensions/unknown fields. */
  maxJsonDepth: 24,
  /** Maximum entries in arbitrary extension arrays/objects. */
  maxJsonEntries: 2048,
  /** Maximum absolute world coordinate for finite bounds. */
  maxCoordinate: 100000000,
  /** Maximum node dimensions in world pixels. */
  maxNodeSize: 1000000,
  /** Maximum stroke width / brush diameter in world pixels. */
  maxStrokeWidth: 512,
  /** Minimum stroke width / brush diameter in world pixels. */
  minStrokeWidth: 0.1,
  /** Maximum undo history depth retained in memory. */
  maxHistoryEntries: 100,
  /** Identifier maximum length. */
  maxIdLength: 128,
} as const;

/** Hard runtime bounds applied to Canvas motion timelines and generators. */
export const CANVAS_MOTION_LIMITS = {
  /** Maximum motion tracks in a timeline. */
  maxTracks: 512,
  /** Maximum keyframes per motion track. */
  maxKeyframesPerTrack: 256,
  /** Maximum timeline markers. */
  maxMarkers: 128,
  /** Maximum generator nodes per document. */
  maxGenerators: 64,
  /** Maximum generator DSL program length in characters. */
  maxProgramChars: 32768,
  /** Maximum interpreter steps per generator execution. */
  maxSteps: 100000,
  /** Maximum interpreter nesting/call depth. */
  maxDepth: 32,
  /** Maximum aggregate loop iterations per generator execution. */
  maxLoopIterations: 20000,
  /** Maximum nodes emitted by one generator. */
  maxOutputNodes: 256,
  /** Maximum edges emitted by one generator. */
  maxOutputEdges: 512,
  /** Maximum Ink strokes emitted by one generator. */
  maxOutputStrokes: 128,
  /** Maximum tracks emitted by one generator. */
  maxOutputTracks: 256,
  /** Maximum keyframes emitted across all tracks of one generator. */
  maxOutputKeyframes: 2048,
  /** Maximum serialized UTF-8 bytes of one generator output. */
  maxOutputBytes: 2 * 1024 * 1024,
  /** Minimum timeline frame rate. */
  minFps: 1,
  /** Maximum timeline frame rate. */
  maxFps: 120,
  /** Minimum timeline duration in milliseconds. */
  minDurationMs: 1,
  /** Maximum timeline duration in milliseconds. */
  maxDurationMs: 3_600_000,
  /** Maximum timeline raster dimension (width or height). */
  maxTimelineDimension: 8192,
  /** Minimum motion scale value. */
  minScale: 0.001,
  /** Maximum motion scale value. */
  maxScale: 1000,
  /** Minimum camera zoom value. */
  minCameraZoom: 0.05,
  /** Maximum camera zoom value. */
  maxCameraZoom: 8,
  /** Minimum animated font size. */
  minFontSize: 1,
  /** Maximum animated font size. */
  maxFontSize: 512,
  /** Maximum absolute rotation in degrees. */
  maxRotation: 360000,
  /** Concise aliases matching the shared motion limits table. */
  tracks: 512,
  keyframesPerTrack: 256,
  markers: 128,
  generators: 64,
  programChars: 32768,
  steps: 100000,
  depth: 32,
  loopIterations: 20000,
  outputNodes: 256,
  outputEdges: 512,
  outputStrokes: 128,
  outputTracks: 256,
  outputKeyframes: 2048,
  outputBytes: 2 * 1024 * 1024,
} as const;

/** Top-level document extension key storing actor world configuration. */
export const CANVAS_ACTOR_WORLD_EXTENSION_KEY = "kveria.actorWorld" as const;

/** Node extension key storing per-node actor configuration. */
export const CANVAS_ACTOR_EXTENSION_KEY = "kveria.actor" as const;

/** Canonical actor behavior DSL language identifier. */
export const CANVAS_BEHAVIOR_DSL_LANGUAGE = "kveria-behavior-dsl" as const;

/** Canonical actor behavior DSL language version. */
export const CANVAS_BEHAVIOR_DSL_VERSION = 1 as const;

/** Hard runtime bounds applied to Canvas actors, behaviors, actions and world simulation. */
export const CANVAS_ACTOR_LIMITS = {
  /** Minimum actor world tick rate in ticks per second. */
  minTickRate: 1,
  /** Maximum actor world tick rate in ticks per second. */
  maxTickRate: 60,
  /** Default actor world tick rate when no timeline/config rate is set. */
  defaultTickRate: 30,
  /** Maximum controls attached to one actor node. */
  maxControlsPerNode: 32,
  /** Maximum tags attached to one actor node. */
  maxTagsPerNode: 16,
  /** Maximum behavior DSL program length in characters. */
  maxBehaviorProgramChars: 32768,
  /** Maximum interpreter steps per behavior execution. */
  maxSteps: 100000,
  /** Maximum interpreter nesting/call depth. */
  maxDepth: 32,
  /** Maximum aggregate loop iterations per behavior execution. */
  maxLoopIterations: 20000,
  /** Maximum serialized UTF-8 bytes of one actor state object. */
  maxStateBytes: 64 * 1024,
  /** Maximum serialized UTF-8 bytes of world variables. */
  maxWorldBytes: 256 * 1024,
  /** Maximum serialized UTF-8 bytes of one event payload. */
  maxEventPayloadBytes: 16 * 1024,
  /** Maximum serialized UTF-8 bytes of one node data patch. */
  maxDataPatchBytes: 32 * 1024,
  /** Maximum serialized UTF-8 bytes of plugin behavior config. */
  maxPluginConfigBytes: 64 * 1024,
  /** Maximum actions emitted by one behavior execution. */
  maxActionsPerExecution: 64,
  /** Maximum events emitted by one behavior execution. */
  maxEventsPerExecution: 64,
  /** Default maximum actions processed per simulation tick. */
  defaultMaxActionsPerTick: 32,
  /** Maximum actions processed per simulation tick. */
  maxActionsPerTick: 128,
  /** Default maximum events delivered per simulation tick. */
  defaultMaxEventsPerTick: 32,
  /** Maximum events delivered per simulation tick. */
  maxEventsPerTick: 128,
  /** Maximum nested sequence depth inside one declarative action. */
  maxActionSequenceDepth: 4,
  /** Maximum direct children of one sequence action. */
  maxActionSequenceLength: 16,
  /** Maximum total actions in one expanded sequence tree. */
  maxSequenceActions: 512,
  /** Maximum retained external action log entries. */
  maxActionLogEntries: 1024,
  /** Maximum simulation ticks before limit errors are returned. */
  maxSimulationTicks: 18000,
  /** Maximum pending host effects retained before draining. */
  maxPendingEffects: 512,
  /** Maximum actor diagnostics retained in memory. */
  maxDiagnostics: 256,
  /** Maximum absolute world variable number magnitude. */
  maxWorldNumberMagnitude: 1_000_000_000_000,
  /** Maximum timeline seek/focus/lifecycle time in milliseconds. */
  maxTimelineSeekMs: 3_600_000,
  /** Maximum timeline frame index accepted by `timeline.gotoFrame`. */
  maxFrameIndex: 100_000_000,
  /** Maximum label characters for actor controls. */
  maxLabelChars: 128,
  /** Maximum variable/tag/event token length. */
  maxTokenChars: 64,
} as const;

/** Stable layer identifiers created for new documents. */
export const CANVAS_DEFAULT_LAYER_IDS = {
  background: "layer-background",
  default: "layer-default",
  foreground: "layer-foreground",
} as const;

/** Supported semantic canvas node types. */
export const CANVAS_NODE_TYPES = [
  "note",
  "vault-note",
  "file",
  "image",
  "visual-reference",
  "evidence",
  "math",
  "group",
  "generator",
  "control",
] as const;

/** Supported canvas edge route types. */
export const CANVAS_EDGE_TYPES = [
  "default",
  "straight",
  "step",
  "smoothstep",
  "bezier",
] as const;

/** Supported ink stroke tool identifiers. */
export const CANVAS_STROKE_TOOLS = ["pen", "highlighter"] as const;
