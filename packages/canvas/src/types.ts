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
  | CanvasGroupNodeData;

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
  | "INVALID_JSON";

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

/** Deterministic node/port definitions exposed to renderers and Agents. */
export const CANVAS_NODE_DEFINITIONS: Readonly<
  Record<CanvasNodeType, CanvasNodeTypeDefinition>
> = {
  note: {
    type: "note",
    typeVersion: 1,
    defaultWidth: 260,
    defaultHeight: 168,
    defaultPorts: [
      { id: "in", direction: "input", dataType: "any" },
      { id: "out", direction: "output", dataType: "any" },
    ],
    acceptsInput: true,
    acceptsOutput: true,
  },
  "vault-note": {
    type: "vault-note",
    typeVersion: 1,
    defaultWidth: 280,
    defaultHeight: 152,
    defaultPorts: [
      { id: "in", direction: "input", dataType: "note" },
      { id: "out", direction: "output", dataType: "note" },
    ],
    acceptsInput: true,
    acceptsOutput: true,
  },
  file: {
    type: "file",
    typeVersion: 1,
    defaultWidth: 240,
    defaultHeight: 128,
    defaultPorts: [
      { id: "in", direction: "input", dataType: "file" },
      { id: "out", direction: "output", dataType: "file" },
    ],
    acceptsInput: true,
    acceptsOutput: true,
  },
  image: {
    type: "image",
    typeVersion: 1,
    defaultWidth: 280,
    defaultHeight: 220,
    defaultPorts: [
      { id: "in", direction: "input", dataType: "image" },
      { id: "out", direction: "output", dataType: "image" },
    ],
    acceptsInput: true,
    acceptsOutput: true,
  },
  "visual-reference": {
    type: "visual-reference",
    typeVersion: 1,
    defaultWidth: 280,
    defaultHeight: 160,
    defaultPorts: [
      { id: "in", direction: "input", dataType: "visual" },
      { id: "out", direction: "output", dataType: "visual" },
    ],
    acceptsInput: true,
    acceptsOutput: true,
  },
  evidence: {
    type: "evidence",
    typeVersion: 1,
    defaultWidth: 280,
    defaultHeight: 148,
    defaultPorts: [
      { id: "in", direction: "input", dataType: "evidence" },
      { id: "out", direction: "output", dataType: "evidence" },
    ],
    acceptsInput: true,
    acceptsOutput: true,
  },
  group: {
    type: "group",
    typeVersion: 1,
    defaultWidth: 420,
    defaultHeight: 280,
    defaultPorts: [
      { id: "in", direction: "input", dataType: "group" },
      { id: "out", direction: "output", dataType: "group" },
    ],
    acceptsInput: true,
    acceptsOutput: true,
  },
};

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
  "select" | "pan" | "pen" | "highlighter" | "eraser" | "lasso";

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
