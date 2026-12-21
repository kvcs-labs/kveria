import {
  getDefaultCanvasNodeRegistry,
  type CanvasNodeRegistry,
} from "./node-registry.ts";
import type { CanvasDocument } from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import { parseCanvasDocument, serializeCanvasDocument } from "./migrations.ts";
import {
  CANVAS_EXPORT_LIMITS,
  type CanvasExportAdapter,
  type CanvasExportAdapterContext,
  type CanvasExportAdapterOutput,
  type CanvasExportFormatId,
  type CanvasExportRequest,
  type CanvasExportResult,
  type CanvasImportResult,
} from "./export-types.ts";
import {
  assertCanvasExportTextSize,
  assertExportableCanvasDocument,
  buildCanvasExportFileName,
  buildScopedCanvasDocument,
  hasExportableCanvasContent,
  normalizeCanvasExportOptions,
  pushUniqueWarning,
  resolveCanvasExportTitle,
} from "./export-common.ts";
import { serializeCanvasMarkdownExport } from "./export-markdown.ts";
import { serializeCanvasMermaidExport } from "./export-mermaid.ts";
import {
  importJsonCanvasDocument,
  serializeCanvasJsonCanvasExport,
} from "./export-json-canvas.ts";
import {
  serializeCanvasAnimatedSvgExport,
  serializeCanvasSvgExport,
} from "./export-svg.ts";
import { serializeCanvasPngExport } from "./export-png.ts";
import { serializeCanvasVideoExport } from "./export-webm.ts";
import { serializeCanvasPdfExport } from "./export-pdf.ts";
import { serializeCanvasHtmlExport } from "./export-html.ts";
import { serializeCanvasExcalidrawExport } from "./export-excalidraw.ts";
import { serializeCanvasDrawioExport } from "./export-drawio.ts";
import { createCanvasFrameEvaluator } from "./canvas-actors.ts";
/** Adapter registry exposing built-in serializers and future format hooks. */
export class CanvasExportAdapterRegistry {
  private readonly adapters = new Map<string, CanvasExportAdapter>();

  /**
   * Registers an export adapter. Duplicate format ids are rejected.
   *
   * @param adapter Adapter implementation or planned placeholder.
   * @returns Registered adapter.
   * @throws {CanvasDocumentError} If format id is empty or already registered.
   */
  register(adapter: CanvasExportAdapter): CanvasExportAdapter {
    if (adapter.format.trim().length === 0) {
      throw new CanvasDocumentError(
        "INVALID_DOCUMENT",
        "Export adapter format id must be non-empty.",
      );
    }
    if (this.adapters.has(adapter.format)) {
      throw new CanvasDocumentError(
        "EXPORT_CAPABILITY_UNSUPPORTED",
        `Export adapter for format "${adapter.format}" is already registered.`,
      );
    }
    this.adapters.set(adapter.format, adapter);
    return adapter;
  }

  /** Returns an adapter by format id. */
  get(format: CanvasExportFormatId): CanvasExportAdapter | null {
    return this.adapters.get(format) ?? null;
  }

  /** Returns whether an adapter id is registered. */
  has(format: CanvasExportFormatId): boolean {
    return this.adapters.has(format);
  }

  /** Lists registered adapters in deterministic format order. */
  list(): readonly CanvasExportAdapter[] {
    return [...this.adapters.values()].sort((left, right) =>
      left.format.localeCompare(right.format),
    );
  }
}

function wrapAdapterResult(
  context: CanvasExportAdapterContext,
  output: CanvasExportAdapterOutput,
): CanvasExportAdapterOutput {
  for (const warning of output.warnings ?? []) {
    pushUniqueWarning(context.warnings, warning);
  }
  for (const issue of output.skippedNodes ?? []) {
    if (!context.skippedNodes.some((item) => item.nodeId === issue.nodeId)) {
      context.skippedNodes.push(issue);
    }
  }
  return output;
}

/**
 * Creates a fresh adapter registry containing all built-in Canvas adapters
 * (`.kvcanvas`, JSON Canvas, Markdown, Mermaid, SVG, PNG, animated SVG, WebM
 * video, PDF, HTML snapshot, Excalidraw and Draw.io).
 *
 * @returns Populated export adapter registry.
 */
export function createDefaultCanvasExportAdapterRegistry(): CanvasExportAdapterRegistry {
  const registry = new CanvasExportAdapterRegistry();
  registry.register({
    format: "kvcanvas",
    extension: ".kvcanvas",
    mimeType: "application/vnd.kveria.canvas+json",
    fidelity: "lossless",
    implemented: true,
    serialize: (context) => ({
      content: serializeCanvasDocument(context.document),
      encoding: "utf8",
      fidelity: "lossless",
    }),
  });
  registry.register({
    format: "canvas",
    extension: ".canvas",
    mimeType: "application/json",
    fidelity: "lossy",
    implemented: true,
    serialize: (context) => {
      const result = serializeCanvasJsonCanvasExport(context);
      return {
        content: result.content,
        encoding: "utf8",
        fidelity: "lossy",
        warnings: result.warnings,
      };
    },
  });
  registry.register({
    format: "markdown",
    extension: ".md",
    mimeType: "text/markdown",
    fidelity: "lossy",
    implemented: true,
    serialize: (context) => {
      const result = serializeCanvasMarkdownExport(context);
      return {
        content: result.content,
        encoding: "utf8",
        fidelity: "lossy",
      };
    },
  });
  registry.register({
    format: "mermaid",
    extension: ".mmd",
    mimeType: "text/vnd.mermaid",
    fidelity: "lossy",
    implemented: true,
    serialize: (context) => {
      const result = serializeCanvasMermaidExport(context);
      return {
        content: result.content,
        encoding: "utf8",
        fidelity: "lossy",
      };
    },
  });
  registry.register({
    format: "svg",
    extension: ".svg",
    mimeType: "image/svg+xml",
    fidelity: "snapshot",
    implemented: true,
    serialize: (context) => ({
      content: serializeCanvasSvgExport(context).content,
      encoding: "utf8",
      fidelity: "snapshot",
    }),
  });
  registry.register({
    format: "png",
    extension: ".png",
    mimeType: "image/png",
    fidelity: "snapshot",
    implemented: true,
    serialize: async (context) => {
      const result = await serializeCanvasPngExport(context);
      return {
        content: result.content,
        encoding: "base64",
        byteLength: result.byteLength,
        fidelity: "snapshot",
      };
    },
  });
  registry.register({
    format: "animated-svg",
    extension: ".svg",
    mimeType: "image/svg+xml",
    fidelity: "snapshot",
    implemented: true,
    serialize: (context) => ({
      content: serializeCanvasAnimatedSvgExport(context).content,
      encoding: "utf8",
      fidelity: "snapshot",
    }),
  });
  registry.register({
    format: "video",
    extension: ".webm",
    mimeType: "video/webm",
    fidelity: "snapshot",
    implemented: true,
    serialize: async (context) => {
      const result = await serializeCanvasVideoExport(context);
      return {
        content: result.content,
        encoding: "base64",
        byteLength: result.byteLength,
        fidelity: "snapshot",
      };
    },
  });
  registry.register({
    format: "pdf",
    extension: ".pdf",
    mimeType: "application/pdf",
    fidelity: "snapshot",
    implemented: true,
    serialize: (context) => ({
      content: serializeCanvasPdfExport(context).content,
      encoding: "utf8",
      fidelity: "snapshot",
    }),
  });
  registry.register({
    format: "html",
    extension: ".html",
    mimeType: "text/html",
    fidelity: "snapshot",
    implemented: true,
    serialize: (context) => ({
      content: serializeCanvasHtmlExport(context).content,
      encoding: "utf8",
      fidelity: "snapshot",
    }),
  });
  registry.register({
    format: "excalidraw",
    extension: ".excalidraw",
    mimeType: "application/json",
    fidelity: "lossy",
    implemented: true,
    serialize: (context) => ({
      content: serializeCanvasExcalidrawExport(context).content,
      encoding: "utf8",
      fidelity: "lossy",
    }),
  });
  registry.register({
    format: "drawio",
    extension: ".drawio",
    mimeType: "application/xml",
    fidelity: "lossy",
    implemented: true,
    serialize: (context) => ({
      content: serializeCanvasDrawioExport(context).content,
      encoding: "utf8",
      fidelity: "lossy",
    }),
  });
  return registry;
}

let defaultExportRegistry: CanvasExportAdapterRegistry | null = null;

/** Returns the process-wide default export adapter registry. */
export function getDefaultCanvasExportAdapterRegistry(): CanvasExportAdapterRegistry {
  if (defaultExportRegistry === null) {
    defaultExportRegistry = createDefaultCanvasExportAdapterRegistry();
  }
  return defaultExportRegistry;
}

/** Options accepted by the export dispatcher. */
export interface CanvasExportOptions {
  /** Optional custom node definition registry. */
  readonly nodeRegistry?: CanvasNodeRegistry;
  /** Optional custom adapter registry. */
  readonly adapterRegistry?: CanvasExportAdapterRegistry;
}

interface PreparedExport {
  readonly context: CanvasExportAdapterContext;
  readonly adapter: CanvasExportAdapter;
  readonly title: string;
}

function prepareExport(
  document: CanvasDocument,
  request: CanvasExportRequest,
  options: CanvasExportOptions,
): PreparedExport {
  const adapterRegistry =
    options.adapterRegistry ?? getDefaultCanvasExportAdapterRegistry();
  const adapter = adapterRegistry.get(request.format);
  if (adapter === null) {
    throw new CanvasDocumentError(
      "UNSUPPORTED_EXPORT_FORMAT",
      `Export format "${String(request.format)}" is not supported.`,
    );
  }
  if (!adapter.implemented) {
    throw new CanvasDocumentError(
      "UNSUPPORTED_EXPORT_FORMAT",
      `Export format "${String(request.format)}" is a reserved extension point and is not implemented in this build.`,
    );
  }
  const validDocument = assertExportableCanvasDocument(document);
  const normalized = normalizeCanvasExportOptions(request, validDocument);
  let exportDocument = validDocument;
  const motionWarnings: string[] = [];
  if (
    normalized.format === "svg" ||
    normalized.format === "png" ||
    normalized.format === "pdf" ||
    normalized.format === "html"
  ) {
    const evaluator = createCanvasFrameEvaluator(validDocument);
    try {
      const frame = evaluator.evaluate(normalized.timeMs);
      exportDocument = frame.document;
      for (const warning of frame.warnings) {
        pushUniqueWarning(motionWarnings, warning);
      }
      for (const error of frame.generatorErrors) {
        pushUniqueWarning(
          motionWarnings,
          `Generator "${error.nodeId}" failed: ${error.code}: ${error.message}`,
        );
      }
    } finally {
      evaluator.dispose();
    }
  }
  const scoped = buildScopedCanvasDocument(
    exportDocument,
    normalized,
    hasExportableCanvasContent,
  );
  const nodeRegistry = options.nodeRegistry ?? getDefaultCanvasNodeRegistry();
  const context: CanvasExportAdapterContext = {
    document: scoped,
    sourceDocument: validDocument,
    options: normalized,
    registry: nodeRegistry,
    warnings: [...motionWarnings],
    unsupportedNodes: [],
    skippedNodes: [],
  };
  const title = resolveCanvasExportTitle(scoped, normalized.title);
  return { context, adapter, title };
}

function finalizeExport(
  prepared: PreparedExport,
  rawOutput: CanvasExportAdapterOutput,
): CanvasExportResult {
  const output = wrapAdapterResult(prepared.context, rawOutput);
  const byteLength =
    output.byteLength ??
    (output.encoding === "base64"
      ? Math.floor((output.content.length * 3) / 4)
      : assertCanvasExportTextSize(output.content));
  if (output.encoding === "base64") {
    const binaryLimit =
      prepared.context.options.format === "video"
        ? CANVAS_EXPORT_LIMITS.maxVideoBytes
        : CANVAS_EXPORT_LIMITS.maxRasterBytes;
    if (byteLength <= 0 || byteLength > binaryLimit) {
      throw new CanvasDocumentError(
        "EXPORT_TOO_LARGE",
        `Binary export exceeds the ${binaryLimit}-byte limit.`,
      );
    }
  }
  return {
    format: prepared.context.options.format,
    extension: prepared.adapter.extension,
    mimeType: prepared.adapter.mimeType,
    fileName: buildCanvasExportFileName(
      prepared.title,
      prepared.adapter.extension,
    ),
    title: prepared.title,
    content: output.content,
    encoding: output.encoding,
    byteLength,
    fidelity: output.fidelity,
    warnings: [...prepared.context.warnings],
    unsupportedNodes: [...prepared.context.unsupportedNodes],
    skippedNodes: [...prepared.context.skippedNodes],
  };
}

/**
 * Capability-aware Canvas export dispatcher covering `.kvcanvas`, JSON Canvas,
 * Markdown, Mermaid, SVG, PNG, animated SVG, WebM video, PDF, HTML, Excalidraw
 * and Draw.io. Single-frame visual exports evaluate motion at `timeMs`; motion
 * exports evaluate fixed deterministic frame timestamps. Selection scopes are
 * validated before serialization; unsupported renderers are reported with
 * explicit warnings.
 *
 * @param document Canvas document to export.
 * @param request Export format and options.
 * @param options Optional node/adapter registry overrides.
 * @returns Deterministic export payload and fidelity report.
 */
export async function exportCanvasDocument(
  document: CanvasDocument,
  request: CanvasExportRequest,
  options: CanvasExportOptions = {},
): Promise<CanvasExportResult> {
  const prepared = prepareExport(document, request, options);
  const output = await prepared.adapter.serialize(prepared.context);
  return finalizeExport(prepared, output);
}

/**
 * Synchronous export path for text/SVG/PDF/HTML/diagram formats (including
 * animated SVG). Raster/video formats (PNG, WebM video) require the
 * asynchronous `exportCanvasDocument` entry point.
 *
 * @param document Canvas document to export.
 * @param request Export format and options.
 * @param options Optional node/adapter registry overrides.
 * @returns Deterministic export payload and fidelity report.
 */
export function exportCanvasDocumentSync(
  document: CanvasDocument,
  request: CanvasExportRequest,
  options: CanvasExportOptions = {},
): CanvasExportResult {
  const prepared = prepareExport(document, request, options);
  if (
    prepared.context.options.format === "png" ||
    prepared.context.options.format === "video"
  ) {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      `Export format "${request.format}" requires the asynchronous export API.`,
    );
  }
  const raw = prepared.adapter.serialize(prepared.context);
  if (raw instanceof Promise) {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      `Export format "${request.format}" requires the asynchronous export API.`,
    );
  }
  return finalizeExport(prepared, raw);
}

/** Exports a document losslessly as canonical `.kvcanvas` JSON. */
export function exportCanvasKvCanvas(
  document: CanvasDocument,
  request: Partial<CanvasExportRequest> = {},
  options: CanvasExportOptions = {},
): CanvasExportResult {
  return exportCanvasDocumentSync(
    document,
    {
      ...request,
      format: "kvcanvas",
    },
    options,
  );
}

/** Imports a `.kvcanvas` JSON payload with validation and migrations. */
export function importCanvasKvCanvas(serialized: string): CanvasImportResult {
  const parsed = parseCanvasDocument(serialized);
  return {
    valid: parsed.valid,
    format: "kvcanvas",
    document: parsed.document,
    warnings: parsed.warnings,
    errors: parsed.errors,
  };
}

/**
 * Imports a Canvas payload, auto-detecting `.kvcanvas` vs JSON Canvas `.canvas`
 * when `format` is omitted.
 *
 * @param serialized Serialized input text.
 * @param format Explicit format or `"auto"` detection.
 * @returns Validated document or structured import errors/warnings.
 */
export function importCanvasDocument(
  serialized: string,
  format: "kvcanvas" | "canvas" | "auto" = "auto",
): CanvasImportResult {
  if (format === "kvcanvas") {
    return importCanvasKvCanvas(serialized);
  }
  if (format === "canvas") {
    return importJsonCanvasDocument(serialized);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized) as unknown;
  } catch {
    return {
      valid: false,
      format: "unknown",
      document: null,
      warnings: [],
      errors: ["import: invalid JSON."],
    };
  }
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    (parsed as Record<string, unknown>).format === "kveria.canvas"
  ) {
    return importCanvasKvCanvas(serialized);
  }
  return importJsonCanvasDocument(serialized);
}

export { importJsonCanvasDocument, serializeCanvasJsonCanvasExport };
