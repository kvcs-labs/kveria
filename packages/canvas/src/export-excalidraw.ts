import type { CanvasNode } from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import type {
  CanvasExportAdapterContext,
  CanvasExportNodeIssue,
} from "./export-types.ts";
import { CANVAS_EXPORT_LIMITS } from "./export-types.ts";
import {
  assertCanvasExportTextSize,
  buildCanvasExportFidelityMetadata,
  buildCanvasNodeVisualLines,
  clampCanvasExportOpacity,
  collectNodeExportIssues,
  getCanvasNodeTitle,
  normalizeCanvasExportHexColor,
  pushUniqueWarning,
  resolveCanvasExportPalette,
  resolveCanvasNodeColors,
  resolveExportBackground,
  resolveExportColor,
  sanitizeCanvasExportText,
} from "./export-common.ts";

const EXCALIDRAW_UPDATED_AT = 1_700_000_000_000;

function fnv1aSeed(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash & 0x7fffffff || 1;
}

interface ExcalidrawElementBase {
  readonly [key: string]: unknown;
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function baseElement(
  id: string,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
): ExcalidrawElementBase {
  return {
    id,
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: "#000000",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 1,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: fnv1aSeed(id),
    version: 1,
    versionNonce: fnv1aSeed(`${id}:nonce`),
    isDeleted: false,
    boundElements: null,
    updated: EXCALIDRAW_UPDATED_AT,
    link: null,
    locked: false,
  };
}

function nodeTextLines(
  context: CanvasExportAdapterContext,
  node: CanvasNode,
): string[] {
  const title = getCanvasNodeTitle(node, context.registry);
  const body = buildCanvasNodeVisualLines(node, title, context.registry);
  const lines = [title, ...body]
    .map((line) => sanitizeCanvasExportText(line, 512))
    .filter((line) => line.length > 0);
  return lines.length > 0 ? lines : [sanitizeCanvasExportText(node.id, 128)];
}

function clippedEdgePoint(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  node: CanvasNode,
  gap = 0,
): { readonly x: number; readonly y: number } {
  const cx = node.position.x + node.size.width / 2;
  const cy = node.position.y + node.size.height / 2;
  const dx = toX - fromX;
  const dy = toY - fromY;
  if (dx === 0 && dy === 0) {
    return { x: cx, y: cy };
  }
  const tx =
    dx === 0 ? Number.POSITIVE_INFINITY : node.size.width / 2 / Math.abs(dx);
  const ty =
    dy === 0 ? Number.POSITIVE_INFINITY : node.size.height / 2 / Math.abs(dy);
  const t = Math.min(tx, ty);
  const length = Math.hypot(dx, dy);
  return {
    x: cx + dx * t - (dx / length) * gap,
    y: cy + dy * t - (dy / length) * gap,
  };
}

function pushSkippedNode(
  context: CanvasExportAdapterContext,
  issue: CanvasExportNodeIssue,
): void {
  if (
    !context.skippedNodes.some((existing) => existing.nodeId === issue.nodeId)
  ) {
    context.skippedNodes.push(issue);
  }
}

/**
 * Serializes a scoped Canvas document into a deterministic Excalidraw JSON
 * document (`type: "excalidraw"`). Built-in and capability-declared nodes map
 * to editable rectangles with text labels, edges map to arrows, and Ink
 * strokes map to editable polylines. Unsupported nodes are skipped with
 * explicit warnings; layers, motion, actor controls, K-5 metadata and Vault
 * resource bindings are flattened with `.kvcanvas` fidelity metadata embedded
 * under the top-level `kveria` key.
 *
 * @param context Export adapter context.
 * @returns Deterministic Excalidraw JSON text.
 * @throws {CanvasDocumentError} With `EMPTY_CANVAS` or `EXPORT_TOO_LARGE`.
 */
export function serializeCanvasExcalidrawExport(
  context: CanvasExportAdapterContext,
): { readonly content: string } {
  const { document, options } = context;
  const palette = resolveCanvasExportPalette(options.theme);
  const issues = collectNodeExportIssues(context, "excalidraw");
  const skippedIds = new Set<string>();
  const skipped: CanvasExportNodeIssue[] = [];
  for (const issue of issues) {
    if (!skippedIds.has(issue.nodeId)) {
      skippedIds.add(issue.nodeId);
      skipped.push(issue);
      pushSkippedNode(context, issue);
    }
  }
  pushUniqueWarning(
    context.warnings,
    "Excalidraw uses a reduced editable schema; Kveria-specific metadata, layers, motion timelines, actor controls, styles and Vault resource bindings are not fully represented. Use .kvcanvas for lossless export.",
  );
  if (document.strokes.length > 0) {
    pushUniqueWarning(
      context.warnings,
      `Excalidraw export approximates ${document.strokes.length} Ink stroke(s) as editable polyline elements; brush pressure and outline smoothing are not preserved.`,
    );
  }
  if (document.resources.length > 0) {
    pushUniqueWarning(
      context.warnings,
      `Excalidraw export flattens ${document.resources.length} Vault resource binding(s), K-5 span metadata and visual anchors into static text.`,
    );
  }
  if (document.timeline !== undefined) {
    pushUniqueWarning(
      context.warnings,
      "Excalidraw export omits the Canvas motion timeline and exports the static document.",
    );
  }
  const layerById = new Map(
    document.layers.map((layer) => [layer.id, layer] as const),
  );
  const elements: ExcalidrawElementBase[] = [];
  const idByNodeId = new Map<string, string>();
  const nodeById = new Map<string, CanvasNode>();
  for (const node of document.nodes) {
    nodeById.set(node.id, node);
  }
  let nodeIndex = 0;
  for (const node of document.nodes) {
    if (skippedIds.has(node.id)) {
      continue;
    }
    const shapeId = `kveria-node-${nodeIndex}`;
    const textId = `kveria-text-${nodeIndex}`;
    nodeIndex += 1;
    idByNodeId.set(node.id, shapeId);
    const colors = resolveCanvasNodeColors(node, palette);
    const layerOpacity = clampCanvasExportOpacity(
      layerById.get(node.layerId ?? "")?.opacity ?? 1,
    );
    const opacity = Math.round(
      clampCanvasExportOpacity(colors.opacity * layerOpacity) * 100,
    );
    const isGroup = node.type === "group";
    const fill = normalizeCanvasExportHexColor(
      colors.fill,
      isGroup ? palette.groupFill : palette.surface,
    );
    const stroke = normalizeCanvasExportHexColor(colors.stroke, palette.border);
    const textColor = normalizeCanvasExportHexColor(colors.text, palette.text);
    const strokeStyle = isGroup ? "dashed" : "solid";
    const fillStyle = isGroup ? "solid" : "solid";
    const shape = {
      ...baseElement(
        shapeId,
        "rectangle",
        node.position.x,
        node.position.y,
        node.size.width,
        node.size.height,
      ),
      strokeColor: stroke,
      backgroundColor: fill,
      fillStyle,
      strokeWidth: Math.max(1, Math.min(16, Math.round(colors.strokeWidth))),
      strokeStyle,
      opacity,
      roundness: { type: 3 },
      customData: {
        kveriaNodeId: sanitizeCanvasExportText(node.id, 128),
        kveriaNodeType: sanitizeCanvasExportText(node.type, 64),
        kveriaTypeVersion: node.typeVersion,
        kveriaFidelitySource: ".kvcanvas",
      },
    };
    elements.push(shape);
    const lines = nodeTextLines(context, node);
    const fontSize = Math.min(14, Math.max(8, colors.fontSize));
    const lineHeight = fontSize * 1.25;
    const maxLines = isGroup
      ? 1
      : Math.max(1, Math.floor((node.size.height - 34) / lineHeight));
    const visibleLines = lines.slice(0, maxLines);
    const text = visibleLines.join("\n");
    const textWidth = Math.max(20, node.size.width - 24);
    const textHeight = Math.max(lineHeight, visibleLines.length * lineHeight);
    const textElement = {
      ...baseElement(
        textId,
        "text",
        node.position.x + 12,
        node.position.y + 10,
        textWidth,
        textHeight,
      ),
      strokeColor: textColor,
      backgroundColor: "transparent",
      opacity,
      fontSize,
      fontFamily: 1,
      textAlign: "left",
      verticalAlign: "top",
      containerId: null,
      originalText: text,
      text,
      lineHeight: 1.25,
      autoResize: true,
      customData: {
        kveriaNodeId: sanitizeCanvasExportText(node.id, 128),
        kveriaTextRole: "label",
      },
    };
    elements.push(textElement);
  }
  if (skipped.length > 0) {
    const detail = skipped
      .slice(0, 12)
      .map((item) => `${item.nodeId} (${item.type})`)
      .join(", ");
    const suffix = skipped.length > 12 ? ", …" : "";
    pushUniqueWarning(
      context.warnings,
      `Excalidraw export skipped ${skipped.length} unsupported node(s): ${detail}${suffix}.`,
    );
  }
  let edgeIndex = 0;
  let skippedEdges = 0;
  for (const edge of document.edges) {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    const sourceId = idByNodeId.get(edge.source);
    const targetId = idByNodeId.get(edge.target);
    if (
      sourceNode === undefined ||
      targetNode === undefined ||
      sourceId === undefined ||
      targetId === undefined
    ) {
      skippedEdges += 1;
      continue;
    }
    const sourceCenter = {
      x: sourceNode.position.x + sourceNode.size.width / 2,
      y: sourceNode.position.y + sourceNode.size.height / 2,
    };
    const targetCenter = {
      x: targetNode.position.x + targetNode.size.width / 2,
      y: targetNode.position.y + targetNode.size.height / 2,
    };
    const start = clippedEdgePoint(
      targetCenter.x,
      targetCenter.y,
      sourceCenter.x,
      sourceCenter.y,
      sourceNode,
      2,
    );
    const end = clippedEdgePoint(
      sourceCenter.x,
      sourceCenter.y,
      targetCenter.x,
      targetCenter.y,
      targetNode,
      8,
    );
    const minX = Math.min(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const width = Math.abs(end.x - start.x);
    const height = Math.abs(end.y - start.y);
    const layerOpacity = clampCanvasExportOpacity(
      layerById.get(edge.layerId ?? "")?.opacity ?? 1,
    );
    const opacity = Math.round(
      clampCanvasExportOpacity((edge.style?.opacity ?? 1) * layerOpacity) * 100,
    );
    const stroke = normalizeCanvasExportHexColor(
      resolveExportColor(edge.style?.stroke, palette, palette.edge),
      palette.edge,
    );
    const label =
      edge.label !== undefined && edge.label.trim().length > 0
        ? sanitizeCanvasExportText(edge.label, 256)
        : "";
    const edgeElement = {
      ...baseElement(
        `kveria-edge-${edgeIndex}`,
        "arrow",
        minX,
        minY,
        width,
        height,
      ),
      strokeColor: stroke,
      backgroundColor: "transparent",
      strokeWidth: Math.max(
        1,
        Math.min(16, Math.round(edge.style?.strokeWidth ?? 1.4)),
      ),
      strokeStyle: "solid",
      opacity,
      points: [
        [start.x - minX, start.y - minY],
        [end.x - minX, end.y - minY],
      ],
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: "arrow",
      elbowed: false,
      customData: {
        kveriaEdgeId: sanitizeCanvasExportText(edge.id, 128),
        kveriaSourceNodeId: sanitizeCanvasExportText(edge.source, 128),
        kveriaTargetNodeId: sanitizeCanvasExportText(edge.target, 128),
        kveriaEdgeType: sanitizeCanvasExportText(String(edge.type), 32),
        ...(label.length > 0 ? { kveriaLabel: label } : {}),
      },
    };
    edgeIndex += 1;
    elements.push(edgeElement);
  }
  if (skippedEdges > 0) {
    pushUniqueWarning(
      context.warnings,
      `Excalidraw export skipped ${skippedEdges} edge(s) attached to unsupported nodes.`,
    );
  }
  let strokeIndex = 0;
  for (const stroke of document.strokes) {
    if (stroke.points.length === 0) {
      continue;
    }
    const layerOpacity = clampCanvasExportOpacity(
      layerById.get(stroke.layerId)?.opacity ?? 1,
    );
    const opacity = Math.round(
      clampCanvasExportOpacity(stroke.opacity * layerOpacity) * 100,
    );
    if (opacity <= 0) {
      continue;
    }
    const points = stroke.points.map((point) => [point[0], point[1]] as const);
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    const strokeColor = normalizeCanvasExportHexColor(
      stroke.color,
      palette.text,
    );
    const lineElement = {
      ...baseElement(
        `kveria-stroke-${strokeIndex}`,
        "line",
        minX,
        minY,
        Math.max(0, maxX - minX),
        Math.max(0, maxY - minY),
      ),
      strokeColor,
      backgroundColor: "transparent",
      strokeWidth: Math.max(1, Math.min(64, Math.round(stroke.width))),
      strokeStyle: "solid",
      opacity,
      points: points.map((point) => [point[0] - minX, point[1] - minY]),
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: null,
      polygon: false,
      customData: {
        kveriaStrokeId: sanitizeCanvasExportText(stroke.id, 128),
        kveriaStrokeTool: sanitizeCanvasExportText(stroke.tool, 32),
      },
    };
    strokeIndex += 1;
    elements.push(lineElement);
  }
  if (elements.length > CANVAS_EXPORT_LIMITS.maxExcalidrawElements) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `Excalidraw export requires ${elements.length} elements, exceeding the ${CANVAS_EXPORT_LIMITS.maxExcalidrawElements}-element limit.`,
    );
  }
  const background = resolveExportBackground(options.background, palette);
  const metadata = buildCanvasExportFidelityMetadata(
    context,
    "excalidraw",
    "lossy",
  );
  const payload = {
    type: "excalidraw",
    version: 2,
    source: "Kveria Canvas",
    elements,
    appState: {
      gridSize: null,
      viewBackgroundColor:
        background === null
          ? "transparent"
          : normalizeCanvasExportHexColor(background, palette.background),
      theme: options.theme,
    },
    files: {},
    kveria: metadata,
  };
  const content = `${JSON.stringify(payload, null, 2)}\n`;
  assertCanvasExportTextSize(content, CANVAS_EXPORT_LIMITS.maxExcalidrawBytes);
  return { content };
}
