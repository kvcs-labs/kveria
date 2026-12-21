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
  computeCanvasExportBounds,
  escapeCanvasXml,
  getCanvasNodeTitle,
  normalizeCanvasExportHexColor,
  pushUniqueWarning,
  resolveCanvasExportPalette,
  resolveCanvasExportTitle,
  resolveCanvasNodeColors,
  resolveExportBackground,
  resolveExportColor,
  sanitizeCanvasExportText,
} from "./export-common.ts";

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

function nodeCellValue(
  context: CanvasExportAdapterContext,
  node: CanvasNode,
): string {
  const title = getCanvasNodeTitle(node, context.registry);
  const lines = [
    title,
    ...buildCanvasNodeVisualLines(node, title, context.registry),
  ]
    .map((line) => sanitizeCanvasExportText(line, 512))
    .filter((line) => line.length > 0)
    .slice(0, 48);
  return (
    lines.length > 0 ? lines : [sanitizeCanvasExportText(node.id, 128)]
  ).join("\n");
}

function edgeStyleForType(edgeType: string): string {
  if (edgeType === "straight") {
    return "edgeStyle=none;rounded=0;html=0;";
  }
  if (edgeType === "default" || edgeType === "bezier") {
    return "edgeStyle=orthogonalEdgeStyle;rounded=1;curved=1;html=0;";
  }
  return "edgeStyle=orthogonalEdgeStyle;rounded=1;html=0;";
}

/**
 * Serializes a scoped Canvas document into a deterministic Draw.io
 * (`mxfile`) XML diagram. Built-in and capability-declared nodes map to
 * editable vertex cells, edges map to connected edge cells, and unsupported
 * nodes are skipped with explicit warnings. Ink strokes, layers, motion,
 * actor controls, K-5 metadata and Vault resource bindings are omitted with
 * explicit warnings and `.kvcanvas` fidelity metadata is embedded on the root
 * elements.
 *
 * @param context Export adapter context.
 * @returns Deterministic sanitized Draw.io XML text.
 * @throws {CanvasDocumentError} With `EMPTY_CANVAS` or `EXPORT_TOO_LARGE`.
 */
export function serializeCanvasDrawioExport(
  context: CanvasExportAdapterContext,
): { readonly content: string } {
  const { document, options } = context;
  const palette = resolveCanvasExportPalette(options.theme);
  const title = resolveCanvasExportTitle(document, options.title);
  const issues = collectNodeExportIssues(context, "drawio");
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
    "Draw.io uses a reduced editable diagram schema; Kveria-specific metadata, layers, motion timelines, actor controls, styles and Vault resource bindings are not fully represented. Use .kvcanvas for lossless export.",
  );
  if (document.strokes.length > 0) {
    pushUniqueWarning(
      context.warnings,
      `Draw.io export skipped ${document.strokes.length} Ink stroke(s); Ink cannot be represented in Draw.io.`,
    );
  }
  if (document.resources.length > 0) {
    pushUniqueWarning(
      context.warnings,
      `Draw.io export flattens ${document.resources.length} Vault resource binding(s), K-5 span metadata and visual anchors into static text.`,
    );
  }
  if (document.timeline !== undefined) {
    pushUniqueWarning(
      context.warnings,
      "Draw.io export omits the Canvas motion timeline and exports the static document.",
    );
  }
  const layerById = new Map(
    document.layers.map((layer) => [layer.id, layer] as const),
  );
  const nodeById = new Map<string, CanvasNode>();
  for (const node of document.nodes) {
    nodeById.set(node.id, node);
  }
  const cellIdByNodeId = new Map<string, string>();
  const cells: string[] = [];
  let nodeIndex = 0;
  for (const node of document.nodes) {
    if (skippedIds.has(node.id)) {
      continue;
    }
    const cellId = `n${nodeIndex}`;
    nodeIndex += 1;
    cellIdByNodeId.set(node.id, cellId);
    const colors = resolveCanvasNodeColors(node, palette);
    const layerOpacity = clampCanvasExportOpacity(
      layerById.get(node.layerId ?? "")?.opacity ?? 1,
    );
    const opacity = clampCanvasExportOpacity(colors.opacity * layerOpacity);
    const isGroup = node.type === "group";
    const fill = normalizeCanvasExportHexColor(
      colors.fill,
      isGroup ? palette.groupFill : palette.surface,
    );
    const stroke = normalizeCanvasExportHexColor(colors.stroke, palette.border);
    const textColor = normalizeCanvasExportHexColor(colors.text, palette.text);
    const styleParts = [
      "rounded=1",
      "whiteSpace=wrap",
      "html=0",
      `fillColor=${fill}`,
      `strokeColor=${stroke}`,
      `fontColor=${textColor}`,
      `strokeWidth=${Math.max(1, Math.min(16, Math.round(colors.strokeWidth)))}`,
      `fontSize=${Math.min(14, Math.max(8, Math.round(colors.fontSize)))}`,
    ];
    if (isGroup) {
      styleParts.push("dashed=1");
    }
    if (opacity < 1) {
      styleParts.push(`opacity=${Math.round(opacity * 100)}`);
    }
    const value = nodeCellValue(context, node);
    cells.push(
      `        <mxCell id="${cellId}" value="${escapeCanvasXml(value)}" style="${escapeCanvasXml(`${styleParts.join(";")};`)}" vertex="1" parent="1" data-kveria-node-id="${escapeCanvasXml(sanitizeCanvasExportText(node.id, 128))}" data-kveria-node-type="${escapeCanvasXml(sanitizeCanvasExportText(node.type, 64))}">`,
    );
    cells.push(
      `          <mxGeometry x="${String(Math.round(node.position.x * 100) / 100)}" y="${String(Math.round(node.position.y * 100) / 100)}" width="${String(Math.round(node.size.width * 100) / 100)}" height="${String(Math.round(node.size.height * 100) / 100)}" as="geometry" />`,
    );
    cells.push("        </mxCell>");
  }
  if (skipped.length > 0) {
    const detail = skipped
      .slice(0, 12)
      .map((item) => `${item.nodeId} (${item.type})`)
      .join(", ");
    const suffix = skipped.length > 12 ? ", …" : "";
    pushUniqueWarning(
      context.warnings,
      `Draw.io export skipped ${skipped.length} unsupported node(s): ${detail}${suffix}.`,
    );
  }
  let edgeIndex = 0;
  let skippedEdges = 0;
  for (const edge of document.edges) {
    const sourceId = cellIdByNodeId.get(edge.source);
    const targetId = cellIdByNodeId.get(edge.target);
    if (
      sourceId === undefined ||
      targetId === undefined ||
      !nodeById.has(edge.source) ||
      !nodeById.has(edge.target)
    ) {
      skippedEdges += 1;
      continue;
    }
    const layerOpacity = clampCanvasExportOpacity(
      layerById.get(edge.layerId ?? "")?.opacity ?? 1,
    );
    const opacity = clampCanvasExportOpacity(
      (edge.style?.opacity ?? 1) * layerOpacity,
    );
    const stroke = normalizeCanvasExportHexColor(
      resolveExportColor(edge.style?.stroke, palette, palette.edge),
      palette.edge,
    );
    const styleParts = [
      edgeStyleForType(String(edge.type)).replace(/;$/, ""),
      `strokeColor=${stroke}`,
      `fontColor=${normalizeCanvasExportHexColor(palette.text, palette.text)}`,
      `strokeWidth=${Math.max(1, Math.min(16, Math.round(edge.style?.strokeWidth ?? 1.4)))}`,
      "endArrow=block",
      "endFill=1",
    ];
    if (opacity < 1) {
      styleParts.push(`opacity=${Math.round(opacity * 100)}`);
    }
    const label =
      edge.label !== undefined && edge.label.trim().length > 0
        ? sanitizeCanvasExportText(edge.label, 256)
        : "";
    cells.push(
      `        <mxCell id="e${edgeIndex}" value="${escapeCanvasXml(label)}" style="${escapeCanvasXml(`${styleParts.join(";")};`)}" edge="1" parent="1" source="${sourceId}" target="${targetId}" data-kveria-edge-id="${escapeCanvasXml(sanitizeCanvasExportText(edge.id, 128))}">`,
    );
    cells.push('          <mxGeometry relative="1" as="geometry" />');
    cells.push("        </mxCell>");
    edgeIndex += 1;
  }
  if (skippedEdges > 0) {
    pushUniqueWarning(
      context.warnings,
      `Draw.io export skipped ${skippedEdges} edge(s) attached to unsupported nodes.`,
    );
  }
  const totalCells =
    cells.filter((line) => line.includes("<mxCell ")).length + 2;
  if (totalCells > CANVAS_EXPORT_LIMITS.maxDrawioCells) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `Draw.io export requires ${totalCells} cells, exceeding the ${CANVAS_EXPORT_LIMITS.maxDrawioCells}-cell limit.`,
    );
  }
  const bounds = computeCanvasExportBounds(document.nodes, []);
  const padding = CANVAS_EXPORT_LIMITS.paddingPx;
  const pageWidth = Math.min(
    CANVAS_EXPORT_LIMITS.maxSvgDimension,
    Math.max(1, Math.ceil(bounds.width + padding * 2)),
  );
  const pageHeight = Math.min(
    CANVAS_EXPORT_LIMITS.maxSvgDimension,
    Math.max(1, Math.ceil(bounds.height + padding * 2)),
  );
  const background = resolveExportBackground(options.background, palette);
  const backgroundAttr =
    background === null
      ? ""
      : ` background="${escapeCanvasXml(normalizeCanvasExportHexColor(background, palette.background))}"`;
  const metadata = buildCanvasExportFidelityMetadata(
    context,
    "drawio",
    "lossy",
  );
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<mxfile host="kveria" agent="Kveria Canvas" version="24.0.0" type="device" compressed="false" data-kveria-source-format="${escapeCanvasXml(metadata.sourceFormat)}" data-kveria-source-schema-version="${String(metadata.sourceSchemaVersion)}" data-kveria-source-document-id="${escapeCanvasXml(metadata.sourceDocumentId)}" data-kveria-export-format="${escapeCanvasXml(metadata.exportFormat)}" data-kveria-fidelity="${escapeCanvasXml(metadata.fidelity)}" data-kveria-lossless-format="${escapeCanvasXml(metadata.losslessFormat)}">`,
    `  <diagram id="kveria-canvas" name="${escapeCanvasXml(sanitizeCanvasExportText(title, 256))}">`,
    `    <mxGraphModel dx="${pageWidth}" dy="${pageHeight}" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${pageWidth}" pageHeight="${pageHeight}" math="0" shadow="0"${backgroundAttr} data-kveria-source-format="${escapeCanvasXml(metadata.sourceFormat)}" data-kveria-fidelity="${escapeCanvasXml(metadata.fidelity)}">`,
    "      <root>",
    '        <mxCell id="0" />',
    '        <mxCell id="1" parent="0" />',
    ...cells,
    "      </root>",
    "    </mxGraphModel>",
    "  </diagram>",
    "</mxfile>",
  ];
  const content = `${lines.join("\n")}\n`;
  assertCanvasExportTextSize(content, CANVAS_EXPORT_LIMITS.maxDrawioBytes);
  return { content };
}
