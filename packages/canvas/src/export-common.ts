import { CANVAS_LIMITS, CANVAS_SCHEMA_VERSION } from "./limits.ts";
import type {
  CanvasNodeExportFormat,
  CanvasNodeRegistry,
} from "./node-registry.ts";
import type {
  CanvasBounds,
  CanvasDocument,
  CanvasLayer,
  CanvasNode,
  CanvasNodeStyle,
  CanvasNodeType,
  CanvasResourceRef,
  CanvasStroke,
  CanvasStrokePoint,
  CanvasVectorStrokeExport,
} from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import {
  canvasUtf8ByteLength,
  isSafeRelativeVaultPath,
  isValidCanvasColor,
  validateCanvasDocument,
} from "./validation.ts";
import { exportCanvasInkStrokes } from "./export-hooks.ts";
import { readCanvasMotionFrameExtension } from "./motion.ts";
import {
  CANVAS_EXPORT_LIMITS,
  type CanvasExportAdapterContext,
  type CanvasExportBackground,
  type CanvasExportFidelity,
  type CanvasExportFormat,
  type CanvasExportNodeIssue,
  type CanvasExportRequest,
  type CanvasResolvedExportOptions,
} from "./export-types.ts";

/** Safe concrete color palette used by deterministic SVG/PNG snapshots. */
export interface CanvasExportPalette {
  readonly background: string;
  readonly surface: string;
  readonly groupFill: string;
  readonly border: string;
  readonly text: string;
  readonly muted: string;
  readonly accent: string;
  readonly edge: string;
}

const LIGHT_EXPORT_PALETTE: CanvasExportPalette = {
  background: "#ffffff",
  surface: "#f8fafc",
  groupFill: "#f1f5f9",
  border: "#cbd5e1",
  text: "#0f172a",
  muted: "#64748b",
  accent: "#2563eb",
  edge: "#64748b",
};

const DARK_EXPORT_PALETTE: CanvasExportPalette = {
  background: "#0b1220",
  surface: "#111827",
  groupFill: "#172033",
  border: "#334155",
  text: "#f8fafc",
  muted: "#94a3b8",
  accent: "#60a5fa",
  edge: "#94a3b8",
};

/** Deterministic `.kvcanvas` fidelity metadata embedded in lossy/snapshot exports. */
export interface CanvasExportFidelityMetadata {
  /** Lossless source format identifier. */
  readonly sourceFormat: ".kvcanvas";
  /** Source `.kvcanvas` schema version. */
  readonly sourceSchemaVersion: number;
  /** Source document identifier. */
  readonly sourceDocumentId: string;
  /** Target export format identifier. */
  readonly exportFormat: CanvasExportFormat;
  /** Fidelity tier of this export. */
  readonly fidelity: CanvasExportFidelity;
  /** Lossless fallback format preserving full document fidelity. */
  readonly losslessFormat: ".kvcanvas";
}

/**
 * Builds deterministic `.kvcanvas` fidelity metadata for an export payload.
 *
 * @param context Export adapter context.
 * @param exportFormat Target export format identifier.
 * @param fidelity Fidelity tier of the target export.
 * @returns Fidelity metadata safe for JSON, XML and HTML embedding.
 */
export function buildCanvasExportFidelityMetadata(
  context: CanvasExportAdapterContext,
  exportFormat: CanvasExportFormat,
  fidelity: CanvasExportFidelity,
): CanvasExportFidelityMetadata {
  return {
    sourceFormat: ".kvcanvas",
    sourceSchemaVersion: CANVAS_SCHEMA_VERSION,
    sourceDocumentId: sanitizeCanvasExportText(context.sourceDocument.id, 128),
    exportFormat,
    fidelity,
    losslessFormat: ".kvcanvas",
  };
}

const HOST_PATH_PATTERNS: readonly RegExp[] = [
  /file:\/\/\/[^\s"'`<>)]+/gi,
  /(?:^|[\s("'`=:])\/(?:Users|home|srv|var|etc|tmp|opt|mnt|root|private|Volumes|usr|nix|run|Applications|Library|media|data)(?:\/[^\s"'`<>)]*)?/g,
  /\b[A-Za-z]:\\(?:[^\s"'`<>)]+\\)*[^\s"'`<>)]*/g,
  /\\\\[^\s"'`<>)]+(?:\\[^\s"'`<>)]+)*/g,
  /\b~\/[^\s"'`<>)]+/g,
];

const DANGEROUS_PROTOCOL_RE =
  /\b(?:javascript|vbscript|data|file):[^\s"'`<>)]*/gi;
const EXTERNAL_URL_RE = /\bhttps?:\/\/[^\s"'`<>)]+/gi;

/** Resolves a deterministic export palette for the requested theme mode. */
export function resolveCanvasExportPalette(
  theme: "light" | "dark",
): CanvasExportPalette {
  return theme === "dark" ? DARK_EXPORT_PALETTE : LIGHT_EXPORT_PALETTE;
}

/** Strips control characters and collapses excessive whitespace in one line. */
function normalizeOneLine(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\t ]+/g, " ")
    .trim();
}

/** Replaces unsafe protocols, external URLs and absolute host paths in text. */
function redactUnsafeExportText(value: string): string {
  let out = value;
  out = out.replace(DANGEROUS_PROTOCOL_RE, "[redacted-url]");
  out = out.replace(EXTERNAL_URL_RE, "[redacted-url]");
  for (const pattern of HOST_PATH_PATTERNS) {
    out = out.replace(pattern, (match) => {
      const prefix =
        match.length > 0 &&
        !match.startsWith("/") &&
        !match.startsWith("\\") &&
        !match.startsWith("~")
          ? (match[0] ?? "")
          : "";
      if (prefix.length === 1 && /[\s("'`=:]/.test(prefix)) {
        return `${prefix}[redacted-path]`;
      }
      return "[redacted-path]";
    });
  }
  return out;
}

/**
 * Sanitizes free-form text for SVG/PNG/attribute embedding: removes control
 * characters, redacts external URLs and absolute host paths, and truncates.
 *
 * @param value Raw text value.
 * @param maxChars Maximum output characters.
 * @returns Sanitized single-line plain text.
 */
export function sanitizeCanvasExportText(
  value: string,
  maxChars = 512,
): string {
  const single = normalizeOneLine(value);
  const redacted = redactUnsafeExportText(single);
  return redacted.length > maxChars
    ? `${redacted.slice(0, Math.max(0, maxChars - 1))}…`
    : redacted;
}

/**
 * Escapes text for XML/SVG text nodes and quoted attribute values.
 *
 * @param value Raw text.
 * @returns XML-safe text.
 */
export function escapeCanvasXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Escapes Markdown inline text without emitting raw HTML.
 *
 * @param value Raw text value.
 * @returns Plain escaped Markdown text.
 */
export function escapeCanvasMarkdownText(value: string): string {
  return normalizeOneLine(value)
    .replace(/\\/g, "\\\\")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([`*_[\]|])/g, "\\$1");
}

/**
 * Escapes a Markdown code-span token.
 *
 * @param value Raw token.
 * @returns Safe backtick code span.
 */
export function formatCanvasMarkdownCode(value: string): string {
  const clean = normalizeOneLine(value)
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`");
  return clean.length > 0 ? `\`${clean}\`` : "``";
}

/**
 * Formats a safe relative Vault path as a Markdown link.
 *
 * @param path Candidate Vault-relative path.
 * @returns Markdown link target or `null` when unsafe.
 */
export function formatSafeCanvasMarkdownPath(path: string): string | null {
  if (!isSafeRelativeVaultPath(path)) {
    return null;
  }
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Escapes a label for Mermaid double-quoted node/edge labels.
 *
 * @param value Raw label text.
 * @param maxChars Maximum label characters.
 * @returns Single-line Mermaid-safe label.
 */
export function escapeCanvasMermaidLabel(
  value: string,
  maxChars = 160,
): string {
  const clean = redactUnsafeExportText(normalizeOneLine(value));
  const truncated =
    clean.length > maxChars
      ? `${clean.slice(0, Math.max(0, maxChars - 1))}…`
      : clean;
  return truncated
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "#quot;");
}

/**
 * Resolves an allowlisted persisted color against the export palette.
 *
 * @param value Persisted color value.
 * @param palette Active export palette.
 * @param fallback Fallback concrete color.
 * @returns Concrete safe color.
 */
export function resolveExportColor(
  value: string | undefined,
  palette: CanvasExportPalette,
  fallback: string,
): string {
  if (value === undefined || !isValidCanvasColor(value)) {
    return fallback;
  }
  if (value.startsWith("token:")) {
    const role = value.slice("token:".length);
    switch (role) {
      case "background":
      case "surface":
        return palette.background;
      case "surface-container":
      case "surface-elevated":
        return palette.surface;
      case "border":
      case "outline":
        return palette.border;
      case "text-primary":
      case "on-surface":
        return palette.text;
      case "text-muted":
      case "on-surface-variant":
        return palette.muted;
      case "accent":
      case "primary":
        return palette.accent;
      default:
        return fallback;
    }
  }
  return value;
}

/**
 * Normalizes an allowlisted persisted CSS color into a lowercase `#rrggbb`
 * color for JSON/XML diagram targets, ignoring alpha channels.
 *
 * @param value Persisted or resolved CSS color.
 * @param fallback Safe fallback color.
 * @returns Lowercase `#rrggbb` color.
 */
export function normalizeCanvasExportHexColor(
  value: string | undefined,
  fallback: string,
): string {
  const normalizedFallback = /^#[0-9a-f]{6}$/i.test(fallback)
    ? fallback.toLowerCase()
    : "#000000";
  if (value === undefined) {
    return normalizedFallback;
  }
  const trimmed = value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(trimmed);
  if (hex !== null) {
    const digits = hex[1] ?? "";
    if (digits.length === 3 || digits.length === 4) {
      const r = digits[0] ?? "0";
      const g = digits[1] ?? "0";
      const b = digits[2] ?? "0";
      return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    if (digits.length === 6 || digits.length === 8) {
      return `#${digits.slice(0, 6)}`.toLowerCase();
    }
    return normalizedFallback;
  }
  const rgb =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.exec(
      trimmed,
    );
  if (rgb === null) {
    return normalizedFallback;
  }
  const channels = [rgb[1], rgb[2], rgb[3]].map((part) => {
    const parsed = Number(part ?? "0");
    const clamped = Number.isFinite(parsed)
      ? Math.min(255, Math.max(0, Math.round(parsed)))
      : 0;
    return clamped.toString(16).padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

/**
 * Resolves and validates the requested export background.
 *
 * @param background Requested option.
 * @param palette Active export palette.
 * @returns Safe concrete fill or `null` for transparent.
 */
export function resolveExportBackground(
  background: CanvasExportBackground | undefined,
  palette: CanvasExportPalette,
): string | null {
  if (background === undefined || background === "theme") {
    return palette.background;
  }
  if (background === "transparent") {
    return null;
  }
  if (!isValidCanvasColor(background)) {
    throw new CanvasDocumentError(
      "INVALID_COLOR",
      "Export background must be a safe allowlisted color or transparent.",
    );
  }
  return resolveExportColor(background, palette, palette.background);
}

function clampFinite(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Normalizes a raw export request into concrete options.
 *
 * Motion frame rate and duration default to the optional document timeline and
 * are clamped to the deterministic export limits.
 *
 * @param request Raw export request.
 * @param document Optional validated document used for timeline defaults.
 * @returns Concrete export options for adapters.
 */
export function normalizeCanvasExportOptions(
  request: CanvasExportRequest,
  document?: CanvasDocument,
): CanvasResolvedExportOptions {
  const scope = request.scope ?? "canvas";
  const selection = request.selection ?? {};
  const theme = request.theme === "dark" ? "dark" : "light";
  const scale = request.scale === 2 ? 2 : 1;
  const timeline = document?.timeline;
  const defaultFrameRate =
    timeline !== undefined
      ? clampFinite(
          timeline.fps,
          CANVAS_EXPORT_LIMITS.minMotionFps,
          CANVAS_EXPORT_LIMITS.maxVideoFps,
        )
      : CANVAS_EXPORT_LIMITS.defaultMotionFps;
  const frameRate =
    typeof request.frameRate === "number" && Number.isFinite(request.frameRate)
      ? clampFinite(
          request.frameRate,
          CANVAS_EXPORT_LIMITS.minMotionFps,
          CANVAS_EXPORT_LIMITS.maxVideoFps,
        )
      : defaultFrameRate;
  const defaultDurationMs =
    timeline !== undefined
      ? clampFinite(
          timeline.durationMs,
          1,
          CANVAS_EXPORT_LIMITS.maxVideoDurationMs,
        )
      : 0;
  const durationMs =
    typeof request.durationMs === "number" &&
    Number.isFinite(request.durationMs)
      ? clampFinite(
          request.durationMs,
          0,
          CANVAS_EXPORT_LIMITS.maxVideoDurationMs,
        )
      : defaultDurationMs;
  const timeMs =
    typeof request.timeMs === "number" &&
    Number.isFinite(request.timeMs) &&
    request.timeMs >= 0
      ? request.timeMs
      : 0;
  return {
    format: request.format,
    scope,
    selection: {
      ...(selection.nodeIds !== undefined
        ? { nodeIds: [...selection.nodeIds] }
        : {}),
      ...(selection.edgeIds !== undefined
        ? { edgeIds: [...selection.edgeIds] }
        : {}),
      ...(selection.strokeIds !== undefined
        ? { strokeIds: [...selection.strokeIds] }
        : {}),
    },
    theme,
    background: request.background ?? "theme",
    scale,
    includeHiddenLayers: request.includeHiddenLayers === true,
    ...(request.title !== undefined
      ? {
          title: sanitizeCanvasExportText(
            request.title,
            CANVAS_LIMITS.maxTitleChars,
          ),
        }
      : {}),
    mermaidFence: request.mermaidFence === true,
    timeMs,
    frameRate,
    durationMs,
  };
}

/** Resolves a deterministic human-readable document title. */
export function resolveCanvasExportTitle(
  document: CanvasDocument,
  requestTitle?: string,
): string {
  const candidate =
    requestTitle !== undefined && requestTitle.trim().length > 0
      ? requestTitle
      : document.title;
  if (candidate !== undefined && candidate.trim().length > 0) {
    return sanitizeCanvasExportText(candidate, CANVAS_LIMITS.maxTitleChars);
  }
  return "Canvas";
}

/** Builds a collision-safe deterministic suggested file name. */
export function buildCanvasExportFileName(
  title: string,
  extension: string,
): string {
  let base = title
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 96);
  let end = base.length;
  while (end > 0 && base[end - 1] === ".") {
    end -= 1;
  }
  base = base.slice(0, end);
  return `${base.length > 0 ? base : "Canvas"}${extension}`;
}

/** Validates and returns a document or throws a structured error. */
export function assertExportableCanvasDocument(
  document: CanvasDocument,
): CanvasDocument {
  const result = validateCanvasDocument(document);
  if (!result.valid || result.document === null) {
    throw new CanvasDocumentError(
      "INVALID_DOCUMENT",
      `Cannot export invalid Canvas document: ${result.errors[0] ?? "validation failed"}`,
      result.errors,
    );
  }
  return result.document;
}

/**
 * Builds a validated selection-scoped document for `scope: "selection"`.
 *
 * Edges explicitly selected pull in their endpoints so relationship and visual
 * exports remain meaningful. Internal edges between selected nodes are kept.
 */
export function buildScopedCanvasDocument(
  document: CanvasDocument,
  options: CanvasResolvedExportOptions,
  hasContent: (document: CanvasDocument) => boolean,
): CanvasDocument {
  if (!hasContent(document)) {
    throw new CanvasDocumentError(
      "EMPTY_CANVAS",
      "Canvas has no content to export.",
    );
  }
  if (options.scope === "canvas") {
    return document;
  }
  const selection = options.selection;
  const selectedNodeIds = new Set(selection.nodeIds ?? []);
  const selectedEdgeIds = new Set(selection.edgeIds ?? []);
  const selectedStrokeIds = new Set(selection.strokeIds ?? []);
  if (
    selectedNodeIds.size === 0 &&
    selectedEdgeIds.size === 0 &&
    selectedStrokeIds.size === 0
  ) {
    throw new CanvasDocumentError(
      "EMPTY_SELECTION",
      "Selection is empty; select nodes, edges or Ink strokes before exporting a selection.",
    );
  }
  for (const edge of document.edges) {
    if (!selectedEdgeIds.has(edge.id)) {
      continue;
    }
    selectedNodeIds.add(edge.source);
    selectedNodeIds.add(edge.target);
  }
  const nodes = document.nodes.filter((node) => selectedNodeIds.has(node.id));
  const presentNodeIds = new Set(nodes.map((node) => node.id));
  const edges = document.edges.filter((edge) => {
    if (!presentNodeIds.has(edge.source) || !presentNodeIds.has(edge.target)) {
      return false;
    }
    return (
      selectedEdgeIds.has(edge.id) ||
      (selectedNodeIds.has(edge.source) && selectedNodeIds.has(edge.target))
    );
  });
  const strokes = document.strokes.filter((stroke) =>
    selectedStrokeIds.has(stroke.id),
  );
  if (nodes.length === 0 && edges.length === 0 && strokes.length === 0) {
    throw new CanvasDocumentError(
      "EMPTY_SELECTION",
      "Selection did not match any exportable nodes, edges or Ink strokes.",
    );
  }
  const referencedPaths = new Set<string>();
  for (const node of nodes) {
    const reference = getCanvasNodeReference(node);
    if (reference !== null) {
      referencedPaths.add(`${reference.sourceRefId}\0${reference.path}`);
    }
  }
  const resources = document.resources.filter((resource) =>
    referencedPaths.has(`${resource.sourceRefId}\0${resource.path}`),
  );
  const scoped: CanvasDocument = {
    ...document,
    title: document.title,
    nodes,
    edges,
    resources,
    strokes,
  };
  const validated = validateCanvasDocument(scoped);
  if (!validated.valid || validated.document === null) {
    throw new CanvasDocumentError(
      "INVALID_DOCUMENT",
      `Selection produced an invalid Canvas document: ${validated.errors[0] ?? "validation failed"}`,
      validated.errors,
    );
  }
  return validated.document;
}

/** Checks whether a parsed `.canvas`/`.kvcanvas` payload has seedable content. */
export function hasExportableCanvasContent(document: CanvasDocument): boolean {
  return (
    document.nodes.length > 0 ||
    document.edges.length > 0 ||
    document.strokes.length > 0
  );
}

/** Extracts a safe resource reference from known node data shapes. */
export function getCanvasNodeReference(
  node: CanvasNode,
): CanvasResourceRef | null {
  const raw = node.data.reference;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const sourceRefId =
    typeof record.sourceRefId === "string" ? record.sourceRefId : "";
  const path = typeof record.path === "string" ? record.path : "";
  if (sourceRefId.length === 0 || !isSafeRelativeVaultPath(path)) {
    return null;
  }
  return {
    sourceRefId,
    path,
    ...(typeof record.docId === "string" ? { docId: record.docId } : {}),
    ...(typeof record.sha256 === "string" ? { sha256: record.sha256 } : {}),
  };
}

/** Returns a safe best-effort title for a node. */
export function getCanvasNodeTitle(
  node: CanvasNode,
  registry: CanvasNodeRegistry,
): string {
  const title = node.data.title;
  if (typeof title === "string" && title.trim().length > 0) {
    return sanitizeCanvasExportText(title, CANVAS_LIMITS.maxTitleChars);
  }
  const definition = registry.resolveNode(node).definition;
  if (definition !== null) {
    const localized =
      definition.label["zh-CN"] ?? definition.label.en ?? definition.type;
    return sanitizeCanvasExportText(localized, CANVAS_LIMITS.maxTitleChars);
  }
  return `${sanitizeCanvasExportText(node.type, 64)} ${node.id}`;
}

/** Returns a safe string data field. */
export function getCanvasNodeStringField(
  node: CanvasNode,
  field: string,
): string | null {
  const value = node.data[field];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/** Records a warning once in a collector. */
export function pushUniqueWarning(warnings: string[], message: string): void {
  if (!warnings.includes(message)) {
    warnings.push(message);
  }
}

/**
 * Collects node capability issues for a built-in export format using the node
 * registry, deduplicating by node id.
 */
export function collectNodeExportIssues(
  context: CanvasExportAdapterContext,
  format: CanvasNodeExportFormat,
): CanvasExportNodeIssue[] {
  const report = context.registry.resolveExportCapabilities(
    context.document,
    format,
  );
  for (const warning of report.warnings) {
    pushUniqueWarning(context.warnings, warning);
  }
  const issues: CanvasExportNodeIssue[] = [];
  for (const item of report.unsupportedNodes) {
    const issue: CanvasExportNodeIssue = {
      nodeId: item.nodeId,
      type: item.type,
      typeVersion: item.typeVersion,
      reason: item.reason,
    };
    issues.push(issue);
    if (
      !context.unsupportedNodes.some(
        (existing) => existing.nodeId === item.nodeId,
      )
    ) {
      context.unsupportedNodes.push(issue);
    }
  }
  return issues;
}

/** Checks a text payload byte size against the configured export bounds. */
export function assertCanvasExportTextSize(
  content: string,
  maxBytes = CANVAS_EXPORT_LIMITS.maxTextBytes,
): number {
  const bytes = canvasUtf8ByteLength(content);
  if (bytes > maxBytes) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `Export content exceeds the ${maxBytes}-byte limit (${bytes} bytes).`,
    );
  }
  return bytes;
}

/** Encodes bytes to canonical base64 without relying on host globals. */
export function bytesToBase64(bytes: Uint8Array): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const b0 = bytes[index] ?? 0;
    const b1 = index + 1 < bytes.length ? (bytes[index + 1] ?? 0) : 0;
    const b2 = index + 2 < bytes.length ? (bytes[index + 2] ?? 0) : 0;
    const chunk = (b0 << 16) | (b1 << 8) | b2;
    out += alphabet[(chunk >> 18) & 63] ?? "=";
    out += alphabet[(chunk >> 12) & 63] ?? "=";
    out +=
      index + 1 < bytes.length ? (alphabet[(chunk >> 6) & 63] ?? "=") : "=";
    out += index + 2 < bytes.length ? (alphabet[chunk & 63] ?? "=") : "=";
  }
  return out;
}

/** Decodes base64 text to bytes. */
export function base64ToBytes(value: string): Uint8Array {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = value.replace(/\s+/g, "");
  const out: number[] = [];
  for (let index = 0; index < clean.length; index += 4) {
    const c0 = alphabet.indexOf(clean[index] ?? "");
    const c1 = alphabet.indexOf(clean[index + 1] ?? "");
    const c2 =
      clean[index + 2] === "=" ? 0 : alphabet.indexOf(clean[index + 2] ?? "");
    const c3 =
      clean[index + 3] === "=" ? 0 : alphabet.indexOf(clean[index + 3] ?? "");
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new CanvasDocumentError(
        "INVALID_IMPORT_DATA",
        "Invalid base64 payload.",
      );
    }
    const chunk = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out.push((chunk >> 16) & 255);
    if (clean[index + 2] !== undefined && clean[index + 2] !== "=") {
      out.push((chunk >> 8) & 255);
    }
    if (clean[index + 3] !== undefined && clean[index + 3] !== "=") {
      out.push(chunk & 255);
    }
  }
  return new Uint8Array(out);
}

/** A node drawn in a deterministic visual export scene. */
export interface CanvasExportSceneNode {
  /** Persisted node. */
  readonly node: CanvasNode;
  /** Safe title. */
  readonly title: string;
  /** Whether the node is rendered as a group frame. */
  readonly isGroup: boolean;
  /** Whether the node renderer is unknown or unsupported visually. */
  readonly placeholder: boolean;
  /** Wrap-ready body lines. */
  readonly lines: readonly string[];
  /** Deterministic draw order. */
  readonly order: number;
  /** Effective layer opacity in `[0, 1]`. */
  readonly layerOpacity: number;
  /** Derived motion rotation in degrees applied around the node center. */
  readonly motionRotation?: number;
  /** Derived motion scale applied around the node center. */
  readonly motionScale?: number;
}

/** A stroke drawn in a deterministic visual export scene. */
export interface CanvasExportSceneStroke {
  /** Exported outline/bounds vector stroke. */
  readonly stroke: CanvasVectorStrokeExport;
  /** Effective layer opacity. */
  readonly layerOpacity: number;
  /** Deterministic draw order. */
  readonly order: number;
}

/** Shared deterministic visual scene consumed by SVG and PNG adapters. */
export interface CanvasExportScene {
  /** Bounding box in world coordinates. */
  readonly bounds: CanvasBounds;
  /** Output width in CSS pixels including padding. */
  readonly width: number;
  /** Output height in CSS pixels including padding. */
  readonly height: number;
  /** Padding in world/CSS pixels. */
  readonly padding: number;
  /** Layered nodes in deterministic draw order. */
  readonly nodes: readonly CanvasExportSceneNode[];
  /** Layered strokes in deterministic draw order. */
  readonly strokes: readonly CanvasExportSceneStroke[];
  /** Layer lookup by id. */
  readonly layerById: ReadonlyMap<string, CanvasLayer>;
  /** Layer draw order by id. */
  readonly layerOrder: ReadonlyMap<string, number>;
}

/** Computes deterministic bounds for a list of nodes, strokes and edges. */
export function computeCanvasExportBounds(
  nodes: readonly CanvasNode[],
  strokes: readonly CanvasVectorStrokeExport[],
): CanvasBounds {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const node of nodes) {
    const motion = readCanvasMotionFrameExtension(node.extensions);
    const scale =
      motion?.scale !== undefined && Number.isFinite(motion.scale)
        ? Math.abs(motion.scale)
        : 1;
    const rotationDeg =
      motion?.rotation !== undefined && Number.isFinite(motion.rotation)
        ? motion.rotation
        : 0;
    if (scale === 1 && rotationDeg === 0) {
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + node.size.width);
      maxY = Math.max(maxY, node.position.y + node.size.height);
      continue;
    }
    const cx = node.position.x + node.size.width / 2;
    const cy = node.position.y + node.size.height / 2;
    const halfWidth = (node.size.width / 2) * scale;
    const halfHeight = (node.size.height / 2) * scale;
    if (rotationDeg === 0) {
      minX = Math.min(minX, cx - halfWidth);
      minY = Math.min(minY, cy - halfHeight);
      maxX = Math.max(maxX, cx + halfWidth);
      maxY = Math.max(maxY, cy + halfHeight);
      continue;
    }
    const radians = (rotationDeg * Math.PI) / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));
    const extentX = halfWidth * cos + halfHeight * sin;
    const extentY = halfWidth * sin + halfHeight * cos;
    minX = Math.min(minX, cx - extentX);
    minY = Math.min(minY, cy - extentY);
    maxX = Math.max(maxX, cx + extentX);
    maxY = Math.max(maxY, cy + extentY);
  }
  for (const stroke of strokes) {
    if (!Number.isFinite(stroke.bounds.minX)) {
      continue;
    }
    minX = Math.min(minX, stroke.bounds.minX);
    minY = Math.min(minY, stroke.bounds.minY);
    maxX = Math.max(maxX, stroke.bounds.maxX);
    maxY = Math.max(maxY, stroke.bounds.maxY);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { minX: 0, minY: 0, maxX: 640, maxY: 480, width: 640, height: 480 };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/** Wraps text into deterministic lines based on approximate character width. */
export function wrapCanvasExportText(
  text: string,
  fontSize: number,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  const approxCharWidth = Math.max(4, fontSize * 0.58);
  const maxChars = Math.max(8, Math.floor(maxWidth / approxCharWidth));
  const out: string[] = [];
  for (const paragraph of cleaned.split("\n")) {
    const safeParagraph = redactUnsafeExportText(paragraph.trim());
    if (safeParagraph.length === 0) {
      if (out.length > 0 && out[out.length - 1] !== "") {
        out.push("");
      }
      continue;
    }
    let remaining = safeParagraph;
    while (remaining.length > 0 && out.length < maxLines) {
      if (remaining.length <= maxChars) {
        out.push(remaining);
        remaining = "";
      } else {
        let cut = maxChars;
        const space = remaining.lastIndexOf(" ", maxChars);
        if (space > maxChars * 0.5) {
          cut = space;
        }
        out.push(remaining.slice(0, cut).trimEnd());
        remaining = remaining.slice(cut).trimStart();
      }
    }
    if (out.length >= maxLines) {
      break;
    }
  }
  return out.slice(0, maxLines);
}

/** Builds body lines for visual node rendering from typed/unknown data. */
export function buildCanvasNodeVisualLines(
  node: CanvasNode,
  title: string,
  registry: CanvasNodeRegistry,
): string[] {
  const definition = registry.resolveNode(node).definition;
  const placeholder = definition === null;
  if (placeholder) {
    const lines = [`Unsupported renderer: ${node.type}`];
    const text = getCanvasNodeStringField(node, "text");
    if (text !== null) {
      lines.push(text);
    }
    return lines;
  }
  const lines: string[] = [];
  switch (node.type) {
    case "note": {
      const text = getCanvasNodeStringField(node, "text");
      if (text !== null) {
        lines.push(text);
      }
      break;
    }
    case "vault-note": {
      const excerpt = getCanvasNodeStringField(node, "excerpt");
      if (excerpt !== null) {
        lines.push(excerpt);
      }
      const reference = getCanvasNodeReference(node);
      if (reference !== null) {
        lines.push(reference.path);
      }
      break;
    }
    case "file": {
      const mime = getCanvasNodeStringField(node, "mimeType");
      if (mime !== null) {
        lines.push(mime);
      }
      const reference = getCanvasNodeReference(node);
      if (reference !== null) {
        lines.push(reference.path);
      }
      break;
    }
    case "image": {
      const alt = getCanvasNodeStringField(node, "alt");
      if (alt !== null) {
        lines.push(alt);
      }
      const reference = getCanvasNodeReference(node);
      if (reference !== null) {
        lines.push(reference.path);
      } else {
        lines.push("Image reference unavailable");
      }
      break;
    }
    case "visual-reference": {
      const quote = getCanvasNodeStringField(node, "quote");
      if (quote !== null) {
        lines.push(quote);
      }
      if (typeof node.data.pageIndex === "number") {
        lines.push(`Page ${node.data.pageIndex}`);
      }
      const reference = getCanvasNodeReference(node);
      if (reference !== null) {
        lines.push(reference.path);
      }
      break;
    }
    case "evidence": {
      const text = getCanvasNodeStringField(node, "text");
      if (text !== null) {
        lines.push(text);
      }
      const citation = getCanvasNodeStringField(node, "citation");
      if (citation !== null) {
        lines.push(`Citation: ${citation}`);
      }
      break;
    }
    case "math": {
      const latex = getCanvasNodeStringField(node, "latex");
      if (latex !== null) {
        lines.push(latex);
      }
      break;
    }
    case "group": {
      break;
    }
    case "control": {
      const text = getCanvasNodeStringField(node, "text");
      if (text !== null) {
        lines.push(text);
      }
      break;
    }
    default: {
      for (const field of ["text", "excerpt", "quote", "alt", "citation"]) {
        const value = getCanvasNodeStringField(node, field);
        if (value !== null) {
          lines.push(value);
          break;
        }
      }
      break;
    }
  }
  if (lines.length === 0 && node.type !== "group") {
    lines.push(title);
  }
  return lines;
}

/** Resolves node fill/stroke/text colors from persisted style and palette. */
export function resolveCanvasNodeColors(
  node: CanvasNode,
  palette: CanvasExportPalette,
): {
  readonly fill: string;
  readonly stroke: string;
  readonly text: string;
  readonly opacity: number;
  readonly strokeWidth: number;
  readonly fontSize: number;
} {
  const style: CanvasNodeStyle = node.style ?? {};
  const isGroup = node.type === "group";
  const groupColor =
    typeof node.data.color === "string"
      ? resolveExportColor(node.data.color, palette, palette.border)
      : palette.border;
  return {
    fill: resolveExportColor(
      style.fill,
      palette,
      isGroup ? palette.groupFill : palette.surface,
    ),
    stroke: resolveExportColor(
      style.stroke,
      palette,
      isGroup ? groupColor : palette.border,
    ),
    text: resolveExportColor(style.textColor, palette, palette.text),
    opacity:
      style.opacity !== undefined && Number.isFinite(style.opacity)
        ? Math.min(1, Math.max(0, style.opacity))
        : 1,
    strokeWidth:
      style.strokeWidth !== undefined && Number.isFinite(style.strokeWidth)
        ? Math.min(64, Math.max(0.5, style.strokeWidth))
        : isGroup
          ? 1.5
          : 1,
    fontSize:
      style.fontSize !== undefined && Number.isFinite(style.fontSize)
        ? Math.min(200, Math.max(6, style.fontSize))
        : 13,
  };
}

/** Options accepted by {@link tryBuildCanvasExportScene}. */
export interface BuildCanvasExportSceneOptions {
  /** Return an empty scene instead of throwing when no visible content exists. */
  readonly allowEmpty?: boolean;
}

/**
 * Builds the shared deterministic visual scene for SVG/PNG adapters, honoring
 * derived motion-frame transforms, hidden flags, layer opacity and Ink draw
 * progress. Returns `null` for empty content unless `allowEmpty` is true.
 *
 * @param context Export adapter context with the resolved frame document.
 * @param options Optional empty-scene behavior.
 * @returns Deterministic visual scene or `null` when nothing is visible.
 */
export function tryBuildCanvasExportScene(
  context: CanvasExportAdapterContext,
  options: BuildCanvasExportSceneOptions = {},
): CanvasExportScene | null {
  const { document, options: exportOptions, registry } = context;
  const layerOrderEntries = [...document.layers]
    .sort((left, right) => left.order - right.order)
    .map((layer, index) => [layer.id, index] as const);
  const layerOrder = new Map(layerOrderEntries);
  const layerById = new Map(
    document.layers.map((layer) => [layer.id, layer] as const),
  );
  const visibleNodes = document.nodes.filter((node) => {
    const motion = readCanvasMotionFrameExtension(node.extensions);
    if (motion?.hidden === true) {
      return false;
    }
    if (exportOptions.includeHiddenLayers) {
      return true;
    }
    const layer =
      node.layerId !== undefined ? layerById.get(node.layerId) : undefined;
    return layer === undefined || layer.visible;
  });
  const vectorStrokes = exportCanvasInkStrokes(document, {
    includeHiddenLayers: exportOptions.includeHiddenLayers,
    includeLockedLayers: true,
    respectMotionFrame: true,
  });
  if (visibleNodes.length === 0 && vectorStrokes.length === 0) {
    if (options.allowEmpty !== true) {
      return null;
    }
    const emptyBounds: CanvasBounds = {
      minX: 0,
      minY: 0,
      maxX: 0,
      maxY: 0,
      width: 0,
      height: 0,
    };
    return {
      bounds: emptyBounds,
      width: 0,
      height: 0,
      padding: CANVAS_EXPORT_LIMITS.paddingPx,
      nodes: [],
      strokes: [],
      layerById,
      layerOrder,
    };
  }
  const bounds = computeCanvasExportBounds(visibleNodes, vectorStrokes);
  const padding = CANVAS_EXPORT_LIMITS.paddingPx;
  const width = Math.ceil(bounds.width + padding * 2);
  const height = Math.ceil(bounds.height + padding * 2);
  const orderedNodes = visibleNodes
    .map((node, index) => ({ node, index }))
    .sort((left, right) => {
      const leftGroup = left.node.type === "group" ? 0 : 1;
      const rightGroup = right.node.type === "group" ? 0 : 1;
      if (leftGroup !== rightGroup) {
        return leftGroup - rightGroup;
      }
      const leftLayer =
        left.node.layerId !== undefined
          ? (layerOrder.get(left.node.layerId) ?? -1)
          : -1;
      const rightLayer =
        right.node.layerId !== undefined
          ? (layerOrder.get(right.node.layerId) ?? -1)
          : -1;
      if (leftLayer !== rightLayer) {
        return leftLayer - rightLayer;
      }
      const leftZ = left.node.zIndex ?? 0;
      const rightZ = right.node.zIndex ?? 0;
      if (leftZ !== rightZ) {
        return leftZ - rightZ;
      }
      return left.index - right.index;
    })
    .map(({ node }, order): CanvasExportSceneNode => {
      const resolution = registry.resolveNode(node);
      const title = getCanvasNodeTitle(node, registry);
      const motion = readCanvasMotionFrameExtension(node.extensions);
      const layerOpacity = Math.min(
        1,
        Math.max(0, layerById.get(node.layerId ?? "")?.opacity ?? 1),
      );
      return {
        node,
        title,
        isGroup: node.type === "group",
        placeholder: resolution.definition === null,
        lines: buildCanvasNodeVisualLines(node, title, registry),
        order,
        layerOpacity,
        ...(motion?.rotation !== undefined
          ? { motionRotation: motion.rotation }
          : {}),
        ...(motion?.scale !== undefined ? { motionScale: motion.scale } : {}),
      };
    });
  const orderedStrokes = vectorStrokes
    .map((stroke, index) => ({ stroke, index }))
    .sort((left, right) => {
      const leftOrder = layerOrder.get(left.stroke.layerId) ?? -1;
      const rightOrder = layerOrder.get(right.stroke.layerId) ?? -1;
      if (leftOrder !== rightOrder) {
        return leftOrder - rightOrder;
      }
      return left.index - right.index;
    })
    .map(({ stroke }, order): CanvasExportSceneStroke => ({
      stroke,
      layerOpacity: Math.min(
        1,
        Math.max(0, layerById.get(stroke.layerId)?.opacity ?? 1),
      ),
      order,
    }));
  return {
    bounds,
    width,
    height,
    padding,
    nodes: orderedNodes,
    strokes: orderedStrokes,
    layerById,
    layerOrder,
  };
}

/**
 * Builds the shared deterministic visual scene for SVG/PNG adapters.
 *
 * @param context Export adapter context.
 * @returns Deterministic visual scene.
 * @throws {CanvasDocumentError} With `EMPTY_CANVAS` when nothing is visible.
 */
export function buildCanvasExportScene(
  context: CanvasExportAdapterContext,
): CanvasExportScene {
  const scene = tryBuildCanvasExportScene(context);
  if (scene === null) {
    throw new CanvasDocumentError(
      "EMPTY_CANVAS",
      "Canvas has no visible content to render.",
    );
  }
  return scene;
}

/**
 * Computes the union bounds across multiple scenes for stable animated frames.
 *
 * @param scenes Visible scenes contributing to the union.
 * @returns Union bounds, or `null` when no scene has content.
 */
export function computeCanvasExportSceneUnionBounds(
  scenes: readonly CanvasExportScene[],
): CanvasBounds | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let found = false;
  for (const scene of scenes) {
    if (scene.nodes.length === 0 && scene.strokes.length === 0) {
      continue;
    }
    found = true;
    minX = Math.min(minX, scene.bounds.minX);
    minY = Math.min(minY, scene.bounds.minY);
    maxX = Math.max(maxX, scene.bounds.maxX);
    maxY = Math.max(maxY, scene.bounds.maxY);
  }
  if (!found) {
    return null;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Clamps a layer color opacity to the deterministic `[0, 1]` range.
 *
 * @param value Opacity value.
 * @returns Clamped opacity.
 */
export function clampCanvasExportOpacity(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.min(1, Math.max(0, value));
}

/** Converts a stroke's outline points to a deterministic path string. */
export function strokeOutlineToPath(
  points: readonly (readonly [number, number])[],
): string {
  if (points.length === 0) {
    return "";
  }
  const round = (value: number): string => {
    const rounded = Math.round(value * 100) / 100;
    return Object.is(rounded, -0) ? "0" : String(rounded);
  };
  const first = points[0]!;
  let out = `M ${round(first[0])} ${round(first[1])}`;
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index]!;
    out += ` L ${round(point[0])} ${round(point[1])}`;
  }
  return `${out} Z`;
}

/** Converts stroke world points to a polyline path for PNG drawing. */
export function strokePointsToPath(
  points: readonly CanvasStrokePoint[],
): Array<readonly [number, number]> {
  return points.map((point) => [point[0], point[1]] as const);
}

/** Resolves a node-like label for edge targets from a document. */
export function resolveDocumentNodeTitle(
  document: CanvasDocument,
  nodeId: string,
  registry: CanvasNodeRegistry,
): string {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (node === undefined) {
    return sanitizeCanvasExportText(nodeId, 128);
  }
  return getCanvasNodeTitle(node, registry);
}

/** Determines whether a stroke belongs to a visible layer. */
export function isStrokeOnVisibleLayer(
  stroke: CanvasStroke,
  layerById: ReadonlyMap<string, CanvasLayer>,
): boolean {
  const layer = layerById.get(stroke.layerId);
  return layer === undefined || layer.visible;
}

/** Type-safe node type guard for built-in types. */
export function isBuiltinCanvasNodeType(type: string): type is CanvasNodeType {
  return (
    type === "note" ||
    type === "vault-note" ||
    type === "file" ||
    type === "image" ||
    type === "visual-reference" ||
    type === "evidence" ||
    type === "group"
  );
}
