/** Canonical `.kvcanvas` document format identifier. */
export const CANVAS_FORMAT = "kveria.canvas" as const;

/** Current `.kvcanvas` schema version. */
export const CANVAS_SCHEMA_VERSION = 1 as const;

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
  maxStrokes: 10000,
  /** Maximum points accepted per stroke. */
  maxPointsPerStroke: 4096,
  /** Maximum total points across all persisted strokes. */
  maxTotalStrokePoints: 500000,
  /** Maximum total serialized stroke payload bytes. */
  maxStrokeBytes: 4 * 1024 * 1024,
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
  "group",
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
