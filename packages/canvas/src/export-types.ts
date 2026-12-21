import type { CanvasNodeRegistry } from "./node-registry.ts";
import type { CanvasDocument, CanvasNode, CanvasNodeType } from "./types.ts";

/** Export/import formats implemented by the built-in Canvas adapters. */
export const CANVAS_EXPORT_FORMATS = [
  "kvcanvas",
  "canvas",
  "markdown",
  "mermaid",
  "svg",
  "png",
  "animated-svg",
  "video",
  "pdf",
  "html",
  "excalidraw",
  "drawio",
] as const;

/** Built-in Canvas export/import format identifier. */
export type CanvasExportFormat = (typeof CANVAS_EXPORT_FORMATS)[number];

/**
 * Export formats reserved as documented future adapter extension points.
 * All previously planned formats are implemented by built-in adapters.
 */
export const CANVAS_PLANNED_EXPORT_FORMATS = [] as const;

/** Planned export format identifier reserved for future adapters. */
export type CanvasPlannedExportFormat =
  (typeof CANVAS_PLANNED_EXPORT_FORMATS)[number];

/** Open export format identifier accepted by the adapter registry. */
export type CanvasExportFormatId = CanvasExportFormat | (string & {});

/** Encoding used for serialized export payload content. */
export const CANVAS_EXPORT_ENCODINGS = ["utf8", "base64"] as const;

/** Export payload encoding identifier. */
export type CanvasExportEncoding = (typeof CANVAS_EXPORT_ENCODINGS)[number];

/** Fidelity tier reported by an export result. */
export const CANVAS_EXPORT_FIDELITIES = [
  "lossless",
  "lossy",
  "snapshot",
] as const;

/** Export fidelity tier identifier. */
export type CanvasExportFidelity = (typeof CANVAS_EXPORT_FIDELITIES)[number];

/** Export scope identifier. */
export type CanvasExportScope = "canvas" | "selection";

/** Explicit export theme mode. */
export type CanvasExportThemeMode = "light" | "dark" | "auto";

/** Explicit export background mode or safe color value. */
export type CanvasExportBackground = string;

/** Hard bounds applied to deterministic Canvas export adapters. */
export const CANVAS_EXPORT_LIMITS = {
  /** Maximum bytes for a text-based export payload (16 MiB). */
  maxTextBytes: 16 * 1024 * 1024,
  /** Maximum binary bytes for a PNG raster snapshot (16 MiB). */
  maxRasterBytes: 16 * 1024 * 1024,
  /** Maximum SVG width or height in CSS pixels. */
  maxSvgDimension: 32768,
  /** Maximum PNG raster width or height before scaling. */
  maxRasterDimension: 8192,
  /** Maximum total PNG pixels (`width * height`). */
  maxRasterPixels: 16_777_216,
  /** Maximum number of frames in an animated SVG export. */
  maxAnimatedFrames: 300,
  /** Maximum bytes for an animated SVG export payload (16 MiB). */
  maxAnimatedSvgBytes: 16 * 1024 * 1024,
  /** Maximum bytes for a self-contained HTML snapshot export (8 MiB). */
  maxHtmlBytes: 8 * 1024 * 1024,
  /** Maximum bytes for a deterministic vector PDF snapshot export (16 MiB). */
  maxPdfBytes: 16 * 1024 * 1024,
  /** Maximum PDF MediaBox width or height in PDF points (14400 pt = 200 in). */
  maxPdfPageDimensionPt: 14400,
  /** Maximum bytes for an Excalidraw JSON export (8 MiB). */
  maxExcalidrawBytes: 8 * 1024 * 1024,
  /** Maximum number of elements emitted by an Excalidraw export. */
  maxExcalidrawElements: 10_000,
  /** Maximum bytes for a Draw.io XML export (8 MiB). */
  maxDrawioBytes: 8 * 1024 * 1024,
  /** Maximum number of mxCells emitted by a Draw.io export. */
  maxDrawioCells: 5_000,
  /** Maximum WebM video duration in milliseconds (120 seconds). */
  maxVideoDurationMs: 120_000,
  /** Default motion export frame rate used when no timeline exists. */
  defaultMotionFps: 30,
  /** Minimum motion export frame rate in frames per second. */
  minMotionFps: 1,
  /** Maximum motion/video export frame rate in frames per second. */
  maxVideoFps: 60,
  /** Maximum number of frames in a WebM video export. */
  maxVideoFrames: 1800,
  /** Maximum binary bytes for a WebM video export (64 MiB). */
  maxVideoBytes: 64 * 1024 * 1024,
  /** Minimum encoder bitrate in bits per second. */
  minVideoBitrateBps: 100_000,
  /** Maximum encoder bitrate in bits per second. */
  maxVideoBitrateBps: 20_000_000,
  /** Regular keyframe interval for video encoding in frames. */
  videoKeyframeIntervalFrames: 30,
  /** Export layout padding in world pixels. */
  paddingPx: 32,
} as const;

/** Explicit subset of document ids exported for `scope: "selection"`. */
export interface CanvasExportSelection {
  /** Selected node ids. */
  readonly nodeIds?: readonly string[];
  /** Selected edge ids. */
  readonly edgeIds?: readonly string[];
  /** Selected Ink stroke ids. */
  readonly strokeIds?: readonly string[];
}

/** Options accepted by the capability-aware export dispatcher. */
export interface CanvasExportRequest {
  /** Target export format. */
  readonly format: CanvasExportFormat;
  /** Whole canvas (default) or current selection scope. */
  readonly scope?: CanvasExportScope;
  /** Explicit selection ids used when `scope` is `"selection"`. */
  readonly selection?: CanvasExportSelection;
  /** Theme used for SVG/PNG snapshot colors. */
  readonly theme?: CanvasExportThemeMode;
  /** Background mode or safe explicit color for SVG/PNG snapshots. */
  readonly background?: CanvasExportBackground;
  /** PNG/video raster scale multiplier (`1` or `2`). */
  readonly scale?: 1 | 2;
  /** Include strokes on hidden layers (defaults to `false` for snapshots). */
  readonly includeHiddenLayers?: boolean;
  /** Optional title override used for document headings/file names. */
  readonly title?: string;
  /** Wrap Mermaid output in a Markdown `mermaid` fenced block when true. */
  readonly mermaidFence?: boolean;
  /** Single-frame SVG/PNG timeline time in milliseconds (defaults to `0`). */
  readonly timeMs?: number;
  /**
   * Motion/video frame rate in frames per second (`1..60`). Defaults to the
   * timeline frame rate clamped to the supported range.
   */
  readonly frameRate?: number;
  /**
   * Motion/video duration in milliseconds. Defaults to the timeline duration
   * and is clamped to {@link CANVAS_EXPORT_LIMITS.maxVideoDurationMs}.
   */
  readonly durationMs?: number;
}

/** Node-level compatibility issue reported for an export. */
export interface CanvasExportNodeIssue {
  /** Persisted node id. */
  readonly nodeId: string;
  /** Persisted node type. */
  readonly type: string;
  /** Persisted node type version. */
  readonly typeVersion: number;
  /** Human-readable explanation. */
  readonly reason: string;
}

/** Normalized export configuration passed to low-level adapters. */
export interface CanvasResolvedExportOptions {
  /** Target export format. */
  readonly format: CanvasExportFormat;
  /** Normalized scope. */
  readonly scope: CanvasExportScope;
  /** Normalized selection ids. */
  readonly selection: CanvasExportSelection;
  /** Effective theme mode (`auto` resolves to `light` in headless contexts). */
  readonly theme: "light" | "dark";
  /** Effective background option. */
  readonly background: CanvasExportBackground;
  /** PNG raster scale. */
  readonly scale: 1 | 2;
  /** Whether hidden layers are included in visual snapshots. */
  readonly includeHiddenLayers: boolean;
  /** Optional title override. */
  readonly title?: string;
  /** Whether Mermaid export is wrapped in a Markdown fence. */
  readonly mermaidFence: boolean;
  /** Single-frame snapshot time in milliseconds. */
  readonly timeMs: number;
  /** Effective motion/video frame rate in frames per second. */
  readonly frameRate: number;
  /** Effective motion/video duration in milliseconds. */
  readonly durationMs: number;
}

/** Context passed into a registered export adapter. */
export interface CanvasExportAdapterContext {
  /** Scoped and validated document to serialize. */
  readonly document: CanvasDocument;
  /** Original validated document before selection filtering. */
  readonly sourceDocument: CanvasDocument;
  /** Normalized export request options. */
  readonly options: CanvasResolvedExportOptions;
  /** Node definition registry used for capability resolution. */
  readonly registry: CanvasNodeRegistry;
  /** Mutable warning collector pre-populated with capability warnings. */
  readonly warnings: string[];
  /** Mutable unsupported-node collector. */
  readonly unsupportedNodes: CanvasExportNodeIssue[];
  /** Mutable skipped-node collector. */
  readonly skippedNodes: CanvasExportNodeIssue[];
}

/** Adapter result payload before dispatcher normalization. */
export interface CanvasExportAdapterOutput {
  /** UTF-8 text or base64-encoded binary content. */
  readonly content: string;
  /** Encoding for `content`. */
  readonly encoding: CanvasExportEncoding;
  /** Optional format-specific byte length override. */
  readonly byteLength?: number;
  /** Fidelity tier for this format. */
  readonly fidelity: CanvasExportFidelity;
  /** Optional warning additions. */
  readonly warnings?: readonly string[];
  /** Optional skipped-node additions. */
  readonly skippedNodes?: readonly CanvasExportNodeIssue[];
}

/** Pluggable export adapter contract for built-in and future formats. */
export interface CanvasExportAdapter {
  /** Format identifier handled by this adapter. */
  readonly format: CanvasExportFormatId;
  /** File extension including the leading dot. */
  readonly extension: string;
  /** MIME type for the exported payload. */
  readonly mimeType: string;
  /** Default fidelity tier advertised by the adapter. */
  readonly fidelity: CanvasExportFidelity;
  /** Whether the adapter is implemented (planned extension points return false). */
  readonly implemented: boolean;
  /**
   * Serializes a scoped document.
   *
   * @param context Export context with normalized options and collectors.
   * @returns Serialized content and fidelity metadata.
   */
  readonly serialize: (
    context: CanvasExportAdapterContext,
  ) => CanvasExportAdapterOutput | Promise<CanvasExportAdapterOutput>;
}

/** Complete export result returned to UI and persistence layers. */
export interface CanvasExportResult {
  /** Export format. */
  readonly format: CanvasExportFormat;
  /** File extension including the leading dot. */
  readonly extension: string;
  /** MIME type of the exported content. */
  readonly mimeType: string;
  /** Suggested deterministic file name. */
  readonly fileName: string;
  /** Document title used for headings/metadata. */
  readonly title: string;
  /** UTF-8 text or base64-encoded binary payload. */
  readonly content: string;
  /** Encoding for `content`. */
  readonly encoding: CanvasExportEncoding;
  /** Serialized byte length of the payload. */
  readonly byteLength: number;
  /** Fidelity tier for the export. */
  readonly fidelity: CanvasExportFidelity;
  /** Explicit warnings describing lossy or unsupported data. */
  readonly warnings: readonly string[];
  /** Nodes whose renderer lacks a declared capability for this format. */
  readonly unsupportedNodes: readonly CanvasExportNodeIssue[];
  /** Nodes intentionally skipped/approximated with an explicit warning. */
  readonly skippedNodes: readonly CanvasExportNodeIssue[];
}

/** Result of importing a `.canvas` or `.kvcanvas` payload. */
export interface CanvasImportResult {
  /** Whether import succeeded and produced a validated document. */
  readonly valid: boolean;
  /** Imported/source format when detected. */
  readonly format: "kvcanvas" | "canvas" | "unknown";
  /** Validated `.kvcanvas` document when import succeeds. */
  readonly document: CanvasDocument | null;
  /** Explicit lossy/migration warnings. */
  readonly warnings: readonly string[];
  /** Validation errors when import fails. */
  readonly errors: readonly string[];
}

/** Source metadata internal to JSON Canvas node conversion. */
export interface CanvasJsonCanvasExportNode {
  /** JSON Canvas node record. */
  readonly [key: string]: unknown;
  /** JSON Canvas node id. */
  readonly id: string;
  /** JSON Canvas node type. */
  readonly type: "text" | "file" | "link" | "group";
}

/** Resolved node metadata used by and adapters. */
export interface CanvasExportNodeSummary {
  /** Persisted node. */
  readonly node: CanvasNode;
  /** Best-effort safe title. */
  readonly title: string;
  /** Known built-in node type or null for custom/unknown nodes. */
  readonly builtinType: CanvasNodeType | null;
}
