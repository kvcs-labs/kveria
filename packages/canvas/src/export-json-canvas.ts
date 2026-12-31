import { CANVAS_LIMITS } from "./limits.ts";
import { createCanvasEdge, createCanvasNode } from "./builders.ts";
import type {
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasNodeStyle,
  CanvasResource,
} from "./types.ts";
import {
  canvasUtf8ByteLength,
  isSafeRelativeVaultPath,
  isValidCanvasColor,
  isValidCanvasId,
  createEmptyCanvasDocument,
  validateCanvasDocument,
} from "./validation.ts";
import type {
  CanvasExportAdapterContext,
  CanvasExportNodeIssue,
  CanvasImportResult,
} from "./export-types.ts";
import {
  assertCanvasExportTextSize,
  getCanvasNodeReference,
  getCanvasNodeStringField,
  getCanvasNodeTitle,
  isBuiltinCanvasNodeType,
  pushUniqueWarning,
  resolveCanvasExportPalette,
  resolveExportColor,
} from "./export-common.ts";

/** JSON Canvas 1.0 node record. */
export interface JsonCanvasNodeRecord {
  readonly [key: string]: unknown;
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** JSON Canvas 1.0 edge record. */
export interface JsonCanvasEdgeRecord {
  readonly [key: string]: unknown;
  readonly id: string;
  readonly fromNode: string;
  readonly toNode: string;
}

/** JSON Canvas 1.0 document record. */
export interface JsonCanvasDocumentRecord {
  readonly nodes: readonly JsonCanvasNodeRecord[];
  readonly edges?: readonly JsonCanvasEdgeRecord[];
}

const JSON_CANVAS_SIDES = new Set(["top", "right", "bottom", "left"]);
const JSON_CANVAS_ENDS = new Set(["none", "arrow"]);
const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeJsonCanvasText(value: string, maxChars: number): string {
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/javascript\s*:/gi, "[redacted-url]")
    .replace(/vbscript\s*:/gi, "[redacted-url]")
    .replace(/data\s*:\s*text\/html/gi, "[redacted-url]");
  return cleaned.length > maxChars ? cleaned.slice(0, maxChars) : cleaned;
}

function toJsonCanvasHexColor(
  value: string | undefined,
  palette: ReturnType<typeof resolveCanvasExportPalette>,
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const resolved = resolveExportColor(value, palette, "");
  if (/^#[0-9a-f]{3,8}$/i.test(resolved)) {
    return /^#[0-9a-f]{6}$/i.test(resolved)
      ? resolved.toLowerCase()
      : undefined;
  }
  return undefined;
}

function jsonCanvasTextForNode(
  context: CanvasExportAdapterContext,
  node: CanvasNode,
): string {
  const title = getCanvasNodeTitle(node, context.registry);
  if (!isBuiltinCanvasNodeType(node.type)) {
    return `Unsupported node type: ${node.type}`;
  }
  switch (node.type) {
    case "note": {
      const text = getCanvasNodeStringField(node, "text") ?? "";
      const safeTitle = title;
      return safeTitle.length > 0 && !text.startsWith(safeTitle)
        ? `${safeTitle}\n\n${text}`
        : text;
    }
    case "evidence": {
      const parts = [title];
      const text = getCanvasNodeStringField(node, "text");
      if (text !== null) {
        parts.push(text);
      }
      const citation = getCanvasNodeStringField(node, "citation");
      if (citation !== null) {
        parts.push(`Citation: ${citation}`);
      }
      return parts.join("\n\n");
    }
    case "math": {
      const latex = getCanvasNodeStringField(node, "latex");
      if (latex === null || latex.trim().length === 0) {
        return title;
      }
      return `${title}\n\n$$\n${latex.trim()}\n$$`;
    }
    case "vault-note": {
      const parts = [title];
      const excerpt = getCanvasNodeStringField(node, "excerpt");
      if (excerpt !== null) {
        parts.push(excerpt);
      }
      return parts.join("\n\n");
    }
    case "group":
      return title;
    default:
      return title;
  }
}

/**
 * Serializes a scoped Canvas document into JSON Canvas 1.0 format.
 * Kervia-only metadata, bindings, layers, and Ink are omitted with explicit
 * fidelity warnings.
 *
 * @param context Export adapter context.
 * @returns Deterministic JSON Canvas payload and metadata.
 */
export function serializeCanvasJsonCanvasExport(
  context: CanvasExportAdapterContext,
): { readonly content: string; readonly warnings: string[] } {
  const { document, options, registry } = context;
  const palette = resolveCanvasExportPalette(options.theme);
  const unsupportedIds = new Set<string>();
  for (const node of document.nodes) {
    const resolution = registry.resolveNode(node);
    if (resolution.definition !== null) {
      continue;
    }
    unsupportedIds.add(node.id);
    const reason = resolution.reason ?? "Unknown node type.";
    if (!context.unsupportedNodes.some((item) => item.nodeId === node.id)) {
      context.unsupportedNodes.push({
        nodeId: node.id,
        type: node.type,
        typeVersion: node.typeVersion,
        reason,
      });
    }
    pushUniqueWarning(
      context.warnings,
      `Node "${node.id}" (${node.type}@${node.typeVersion}) cannot be exported as JSON Canvas: ${reason}`,
    );
  }
  const warnings: string[] = [];
  pushUniqueWarning(
    warnings,
    "JSON Canvas uses a reduced schema; Kveria-specific metadata, bindings, resources, layers and Ink are not represented.",
  );
  if (document.strokes.length > 0) {
    pushUniqueWarning(
      warnings,
      `JSON Canvas export omits ${document.strokes.length} Ink stroke(s).`,
    );
  }
  if (document.resources.length > 0) {
    pushUniqueWarning(
      warnings,
      `JSON Canvas export omits ${document.resources.length} Vault resource binding(s) and K-5 span metadata.`,
    );
  }
  if (document.layers.length > 0) {
    pushUniqueWarning(
      warnings,
      "JSON Canvas export flattens layer visibility, lock, ordering and opacity metadata.",
    );
  }
  const nodes: JsonCanvasNodeRecord[] = [];
  const edges: JsonCanvasEdgeRecord[] = [];
  for (const node of document.nodes) {
    const color = toJsonCanvasHexColor(node.style?.fill, palette);
    const base = {
      id: node.id,
      x: node.position.x,
      y: node.position.y,
      width: node.size.width,
      height: node.size.height,
      ...(color !== undefined ? { color } : {}),
    } as const;
    if (node.type === "group") {
      const title = getCanvasNodeTitle(node, registry);
      const groupColor =
        typeof node.data.color === "string"
          ? toJsonCanvasHexColor(node.data.color, palette)
          : color;
      nodes.push({
        ...base,
        ...(groupColor !== undefined ? { color: groupColor } : {}),
        type: "group",
        label: escapeMermaidLikeLabel(title),
      });
      continue;
    }
    if (unsupportedIds.has(node.id) || !isBuiltinCanvasNodeType(node.type)) {
      nodes.push({
        ...base,
        type: "text",
        text: `Unsupported node type: ${node.type}`,
      });
      continue;
    }
    const reference = getCanvasNodeReference(node);
    if (
      reference !== null &&
      (node.type === "image" ||
        node.type === "file" ||
        node.type === "vault-note" ||
        node.type === "visual-reference")
    ) {
      nodes.push({
        ...base,
        type: "file",
        file: reference.path,
      });
      continue;
    }
    if (node.type === "image" || node.type === "visual-reference") {
      nodes.push({
        ...base,
        type: "text",
        text: jsonCanvasTextForNode(context, node),
      });
      continue;
    }
    nodes.push({
      ...base,
      type: "text",
      text: sanitizeJsonCanvasText(
        jsonCanvasTextForNode(context, node),
        CANVAS_LIMITS.maxTextChars,
      ),
    });
  }
  for (const edge of document.edges) {
    const sourceNode = document.nodes.find((node) => node.id === edge.source);
    const targetNode = document.nodes.find((node) => node.id === edge.target);
    if (sourceNode === undefined || targetNode === undefined) {
      continue;
    }
    const strokeColor = toJsonCanvasHexColor(edge.style?.stroke, palette);
    const fromSide = pickJsonCanvasSide(edge.sourcePort);
    const toSide = pickJsonCanvasSide(edge.targetPort);
    if (
      (edge.sourcePort !== undefined && fromSide === undefined) ||
      (edge.targetPort !== undefined && toSide === undefined)
    ) {
      pushUniqueWarning(
        warnings,
        "JSON Canvas export omits typed port bindings on edges; side hints are preserved where possible.",
      );
    }
    const record: Record<string, unknown> = {
      id: edge.id,
      fromNode: edge.source,
      ...(fromSide !== undefined ? { fromSide } : {}),
      fromEnd: "none",
      toNode: edge.target,
      ...(toSide !== undefined ? { toSide } : {}),
      toEnd: "arrow",
    };
    if (edge.label !== undefined && edge.label.trim().length > 0) {
      record.label = sanitizeJsonCanvasText(
        edge.label,
        CANVAS_LIMITS.maxTitleChars,
      );
    }
    if (strokeColor !== undefined) {
      record.color = strokeColor;
    }
    edges.push(record as unknown as JsonCanvasEdgeRecord);
  }
  const payload: JsonCanvasDocumentRecord = {
    nodes,
    edges,
  };
  const content = `${JSON.stringify(payload, null, 2)}\n`;
  assertCanvasExportTextSize(content);
  void context;
  void (null as readonly CanvasExportNodeIssue[] | null);
  for (const warning of warnings) {
    pushUniqueWarning(context.warnings, warning);
  }
  return { content, warnings: [...context.warnings] };
}

function escapeMermaidLikeLabel(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
}

function pickJsonCanvasSide(port: string | undefined): string | undefined {
  if (port === undefined) {
    return undefined;
  }
  const lower = port.toLowerCase();
  if (JSON_CANVAS_SIDES.has(lower)) {
    return lower;
  }
  return undefined;
}

function hasForbiddenJsonKey(value: unknown, depth = 0): boolean {
  if (depth > CANVAS_LIMITS.maxJsonDepth) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenJsonKey(item, depth + 1));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_JSON_KEYS.has(key)) {
      return true;
    }
    if (hasForbiddenJsonKey(child, depth + 1)) {
      return true;
    }
  }
  return false;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function sanitizeImportedJsonCanvasText(
  value: string,
  maxChars: number,
): string {
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/javascript\s*:/gi, "[redacted-url]")
    .replace(/vbscript\s*:/gi, "[redacted-url]")
    .replace(/data\s*:\s*text\/html/gi, "[redacted-url]");
  return cleaned.length > maxChars ? cleaned.slice(0, maxChars) : cleaned;
}

function guessReferenceNodeType(path: string): "image" | "file" {
  const lower = path.toLowerCase();
  return /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/.test(lower)
    ? "image"
    : "file";
}

function suggestedImportTitle(
  nodes: readonly { readonly type: string; readonly label?: string }[],
): string {
  for (const node of nodes) {
    if (
      node.type === "group" &&
      typeof node.label === "string" &&
      node.label.trim().length > 0
    ) {
      return sanitizeImportedJsonCanvasText(
        node.label,
        CANVAS_LIMITS.maxTitleChars,
      );
    }
  }
  return "Imported Canvas";
}

function cloneImportedExtensions(
  value: unknown,
): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  try {
    const cloned = JSON.parse(JSON.stringify(value)) as unknown;
    if (
      typeof cloned !== "object" ||
      cloned === null ||
      Array.isArray(cloned)
    ) {
      return undefined;
    }
    return cloned as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/**
 * Imports a JSON Canvas 1.0 `.canvas` payload into a validated `.kvcanvas`
 * document. The source text is never mutated or written back.
 *
 * @param serialized Raw JSON Canvas text.
 * @param options Optional id/title overrides.
 * @returns Deterministic import result with warnings or validation errors.
 */
export function importJsonCanvasDocument(
  serialized: string,
  options: { readonly id?: string; readonly title?: string } = {},
): CanvasImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (typeof serialized !== "string") {
    return {
      valid: false,
      format: "unknown",
      document: null,
      warnings,
      errors: ["import: serialized content must be a string."],
    };
  }
  if (canvasUtf8ByteLength(serialized) > CANVAS_LIMITS.maxFileBytes) {
    return {
      valid: false,
      format: "canvas",
      document: null,
      warnings,
      errors: [
        `import: file exceeds ${CANVAS_LIMITS.maxFileBytes}-byte limit.`,
      ],
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(serialized) as unknown;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      valid: false,
      format: "canvas",
      document: null,
      warnings,
      errors: [`import: invalid JSON (${message}).`],
    };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {
      valid: false,
      format: "canvas",
      document: null,
      warnings,
      errors: ["import: JSON Canvas root must be an object."],
    };
  }
  if (hasForbiddenJsonKey(raw)) {
    return {
      valid: false,
      format: "canvas",
      document: null,
      warnings,
      errors: ["import: JSON Canvas contains a forbidden prototype key."],
    };
  }
  const root = raw as Record<string, unknown>;
  if (!Array.isArray(root.nodes) && !Array.isArray(root.edges)) {
    return {
      valid: false,
      format: "canvas",
      document: null,
      warnings,
      errors: ["import: JSON Canvas must contain nodes or edges arrays."],
    };
  }
  const rawNodes = Array.isArray(root.nodes) ? root.nodes : [];
  const rawEdges = Array.isArray(root.edges) ? root.edges : [];
  if (rawNodes.length > CANVAS_LIMITS.maxNodes) {
    return {
      valid: false,
      format: "canvas",
      document: null,
      warnings,
      errors: [
        `import: JSON Canvas exceeds ${CANVAS_LIMITS.maxNodes} node limit.`,
      ],
    };
  }
  if (rawEdges.length > CANVAS_LIMITS.maxEdges) {
    return {
      valid: false,
      format: "canvas",
      document: null,
      warnings,
      errors: [
        `import: JSON Canvas exceeds ${CANVAS_LIMITS.maxEdges} edge limit.`,
      ],
    };
  }
  const nodes: CanvasNode[] = [];
  const resources: CanvasResource[] = [];
  const nodeIds = new Set<string>();
  const resourceKeys = new Set<string>();
  let fallbackId = 0;
  const allocateId = (rawId: unknown, used: Set<string>): string => {
    if (isValidCanvasId(rawId) && !used.has(rawId)) {
      used.add(rawId);
      return rawId;
    }
    fallbackId += 1;
    let candidate = `jc-node-${fallbackId}`;
    let seq = 1;
    while (used.has(candidate)) {
      candidate = `jc-node-${fallbackId}-${seq}`;
      seq += 1;
    }
    used.add(candidate);
    return candidate;
  };
  for (let index = 0; index < rawNodes.length; index += 1) {
    const item = rawNodes[index];
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      warnings.push(
        `JSON Canvas node at index ${index} was skipped (not an object).`,
      );
      continue;
    }
    const record = item as Record<string, unknown>;
    const type = typeof record.type === "string" ? record.type : "";
    const x = record.x;
    const y = record.y;
    const width = record.width;
    const height = record.height;
    if (
      !isFiniteNumber(x) ||
      !isFiniteNumber(y) ||
      !isFiniteNumber(width) ||
      !isFiniteNumber(height) ||
      width <= 0 ||
      height <= 0 ||
      Math.abs(x) > CANVAS_LIMITS.maxCoordinate ||
      Math.abs(y) > CANVAS_LIMITS.maxCoordinate ||
      width > CANVAS_LIMITS.maxNodeSize ||
      height > CANVAS_LIMITS.maxNodeSize
    ) {
      warnings.push(
        `JSON Canvas node at index ${index} was skipped (invalid geometry).`,
      );
      continue;
    }
    const id = allocateId(record.id, nodeIds);
    if (record.id !== id) {
      warnings.push(
        `JSON Canvas node at index ${index} used an invalid or duplicate id; assigned "${id}".`,
      );
    }
    const position = { x, y };
    if (type === "group") {
      const label =
        typeof record.label === "string" && record.label.trim().length > 0
          ? sanitizeImportedJsonCanvasText(
              record.label,
              CANVAS_LIMITS.maxTitleChars,
            )
          : "Group";
      const color =
        typeof record.color === "string" && isValidCanvasColor(record.color)
          ? record.color
          : undefined;
      if (record.color !== undefined && color === undefined) {
        warnings.push(
          `JSON Canvas group at index ${index} had an unsupported color; color was omitted.`,
        );
      }
      nodes.push(
        createCanvasNode("group", {
          id,
          position,
          width,
          height,
          title: label,
          ...(color !== undefined ? { color } : {}),
        }),
      );
      continue;
    }
    if (type === "text") {
      const rawText = typeof record.text === "string" ? record.text : "";
      const text = sanitizeImportedJsonCanvasText(
        rawText,
        CANVAS_LIMITS.maxTextChars,
      );
      if (rawText.length > CANVAS_LIMITS.maxTextChars) {
        warnings.push(
          `JSON Canvas text node at index ${index} exceeded text limits and was truncated.`,
        );
      }
      const derivedTitle =
        text
          .split("\n")
          .map((line) => line.replace(/^#+\s*/, "").trim())
          .find((line) => line.length > 0)
          ?.slice(0, CANVAS_LIMITS.maxTitleChars) ?? "";
      nodes.push(
        createCanvasNode("note", {
          id,
          position,
          width,
          height,
          ...(derivedTitle.length > 0 ? { title: derivedTitle } : {}),
          text,
        }),
      );
      continue;
    }
    if (type === "file") {
      const file = record.file;
      if (typeof file !== "string" || !isSafeRelativeVaultPath(file)) {
        warnings.push(
          `JSON Canvas file node at index ${index} had an unsafe or invalid path and was skipped.`,
        );
        continue;
      }
      const nodeType = guessReferenceNodeType(file);
      const reference = { sourceRefId: "imported", path: file };
      const title =
        typeof record.subpath === "string" && record.subpath.length > 0
          ? `${file} (${record.subpath})`
          : (file.split("/").pop() ?? file);
      if (record.subpath !== undefined) {
        warnings.push(
          `JSON Canvas file node at index ${index} subpath metadata is preserved only as a title hint.`,
        );
      }
      nodes.push(
        createCanvasNode(nodeType, {
          id,
          position,
          width,
          height,
          title: sanitizeImportedJsonCanvasText(
            title,
            CANVAS_LIMITS.maxTitleChars,
          ),
          reference,
        }),
      );
      const key = `imported\0${file}`;
      if (!resourceKeys.has(key)) {
        resourceKeys.add(key);
        resources.push({
          id: `resource-${resources.length + 1}`,
          sourceRefId: "imported",
          path: file,
          kind: nodeType === "image" ? "image" : "file",
          title,
        });
      }
      continue;
    }
    if (type === "link") {
      const url = typeof record.url === "string" ? record.url.trim() : "";
      if (isSafeRelativeVaultPath(url)) {
        const reference = { sourceRefId: "imported", path: url };
        nodes.push(
          createCanvasNode("vault-note", {
            id,
            position,
            width,
            height,
            title: url.split("/").pop() ?? url,
            reference,
          }),
        );
        const key = `imported\0${url}`;
        if (!resourceKeys.has(key)) {
          resourceKeys.add(key);
          resources.push({
            id: `resource-${resources.length + 1}`,
            sourceRefId: "imported",
            path: url,
            kind: "note",
            title: url,
          });
        }
        warnings.push(
          `JSON Canvas link node at index ${index} was converted to a Vault-relative reference.`,
        );
      } else if (/^https?:\/\//i.test(url)) {
        const safeUrl = sanitizeImportedJsonCanvasText(
          url,
          CANVAS_LIMITS.maxTitleChars,
        );
        nodes.push(
          createCanvasNode("note", {
            id,
            position,
            width,
            height,
            title: "External link",
            text: sanitizeImportedJsonCanvasText(
              `External link (not interactive): ${safeUrl}`,
              CANVAS_LIMITS.maxTextChars,
            ),
          }),
        );
        warnings.push(
          `JSON Canvas link node at index ${index} was converted to plain text; external links are not embedded as clickable targets.`,
        );
      } else {
        warnings.push(
          `JSON Canvas link node at index ${index} had an unsupported URL scheme and was skipped.`,
        );
      }
      continue;
    }
    const placeholderType =
      type.length > 0 && type.length <= 64
        ? type.replace(/[^A-Za-z0-9._:-]/g, "")
        : "unknown";
    nodes.push(
      createCanvasNode("note", {
        id,
        position,
        width,
        height,
        title: sanitizeImportedJsonCanvasText(
          `Unsupported JSON Canvas node: ${placeholderType || "unknown"}`,
          CANVAS_LIMITS.maxTitleChars,
        ),
        text: sanitizeImportedJsonCanvasText(
          `Unsupported JSON Canvas node type "${placeholderType || "unknown"}" was preserved as a placeholder.`,
          CANVAS_LIMITS.maxTextChars,
        ),
      }),
    );
    warnings.push(
      `JSON Canvas node at index ${index} has unsupported type "${placeholderType || "unknown"}" and was imported as a placeholder note.`,
    );
  }
  const edges: CanvasEdge[] = [];
  const edgeIds = new Set<string>();
  let edgeFallbackId = 0;
  for (let index = 0; index < rawEdges.length; index += 1) {
    const item = rawEdges[index];
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      warnings.push(
        `JSON Canvas edge at index ${index} was skipped (not an object).`,
      );
      continue;
    }
    const record = item as Record<string, unknown>;
    const fromNode = record.fromNode;
    const toNode = record.toNode;
    if (
      typeof fromNode !== "string" ||
      typeof toNode !== "string" ||
      !nodeIds.has(fromNode) ||
      !nodeIds.has(toNode)
    ) {
      warnings.push(
        `JSON Canvas edge at index ${index} references missing nodes and was skipped.`,
      );
      continue;
    }
    let edgeId = isValidCanvasId(record.id) ? record.id : "";
    if (edgeId.length === 0 || edgeIds.has(edgeId)) {
      edgeFallbackId += 1;
      edgeId = `jc-edge-${edgeFallbackId}`;
      while (edgeIds.has(edgeId)) {
        edgeFallbackId += 1;
        edgeId = `jc-edge-${edgeFallbackId}`;
      }
      warnings.push(
        `JSON Canvas edge at index ${index} used an invalid or duplicate id; assigned "${edgeId}".`,
      );
    }
    edgeIds.add(edgeId);
    const styleColor =
      typeof record.color === "string" && isValidCanvasColor(record.color)
        ? record.color
        : undefined;
    const style: CanvasNodeStyle | undefined =
      styleColor !== undefined ? { stroke: styleColor } : undefined;
    const label =
      typeof record.label === "string" && record.label.trim().length > 0
        ? sanitizeImportedJsonCanvasText(
            record.label,
            CANVAS_LIMITS.maxTitleChars,
          )
        : undefined;
    const extensionsRecord = cloneImportedExtensions({
      ...(typeof record.fromSide === "string" &&
      JSON_CANVAS_SIDES.has(record.fromSide)
        ? { fromSide: record.fromSide }
        : {}),
      ...(typeof record.toSide === "string" &&
      JSON_CANVAS_SIDES.has(record.toSide)
        ? { toSide: record.toSide }
        : {}),
      ...(typeof record.fromEnd === "string" &&
      JSON_CANVAS_ENDS.has(record.fromEnd)
        ? { fromEnd: record.fromEnd }
        : {}),
      ...(typeof record.toEnd === "string" && JSON_CANVAS_ENDS.has(record.toEnd)
        ? { toEnd: record.toEnd }
        : {}),
    });
    edges.push(
      createCanvasEdge(fromNode, toNode, {
        id: edgeId,
        type: "default",
        ...(label !== undefined ? { label } : {}),
        ...(style !== undefined ? { style } : {}),
      }),
    );
    if (
      extensionsRecord !== undefined &&
      Object.keys(extensionsRecord).length > 0
    ) {
      const last = edges[edges.length - 1] as CanvasEdge & {
        extensions?: Record<string, unknown>;
      };
      last.extensions = { "json-canvas.edge": extensionsRecord as never };
    }
    if (
      record.fromSide !== undefined &&
      record.toSide !== undefined &&
      (record.fromSide !== "right" || record.toSide !== "left")
    ) {
      warnings.push(
        `JSON Canvas edge at index ${index} side hints were preserved in extensions and simplified to default routing.`,
      );
    }
  }
  const title =
    options.title !== undefined && options.title.trim().length > 0
      ? sanitizeImportedJsonCanvasText(
          options.title,
          CANVAS_LIMITS.maxTitleChars,
        )
      : suggestedImportTitle(
          rawNodes.map((item) => {
            const record =
              typeof item === "object" && item !== null && !Array.isArray(item)
                ? (item as Record<string, unknown>)
                : {};
            return {
              type: typeof record.type === "string" ? record.type : "",
              ...(typeof record.label === "string"
                ? { label: record.label }
                : {}),
            };
          }),
        );
  const base = createEmptyCanvasDocument({
    id:
      options.id !== undefined && isValidCanvasId(options.id)
        ? options.id
        : "canvas-json-import",
    title,
  });
  const document: CanvasDocument = {
    ...base,
    title,
    nodes,
    edges,
    resources,
    strokes: [],
  };
  const validation = validateCanvasDocument(document);
  if (!validation.valid || validation.document === null) {
    return {
      valid: false,
      format: "canvas",
      document: null,
      warnings,
      errors: [...errors, ...validation.errors],
    };
  }
  return {
    valid: true,
    format: "canvas",
    document: validation.document,
    warnings,
    errors,
  };
}
