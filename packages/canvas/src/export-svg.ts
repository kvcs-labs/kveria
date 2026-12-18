import type { CanvasNode } from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import type {
  CanvasExportAdapterContext,
  CanvasExportNodeIssue,
} from "./export-types.ts";
import { CANVAS_EXPORT_LIMITS } from "./export-types.ts";
import {
  assertCanvasExportTextSize,
  buildCanvasExportScene,
  collectNodeExportIssues,
  escapeCanvasXml,
  getCanvasNodeTitle,
  pushUniqueWarning,
  resolveCanvasExportPalette,
  resolveCanvasExportTitle,
  resolveCanvasNodeColors,
  resolveExportBackground,
  resolveExportColor,
  sanitizeCanvasExportText,
  strokeOutlineToPath,
  wrapCanvasExportText,
  type CanvasExportScene,
  type CanvasExportSceneNode,
} from "./export-common.ts";

function formatNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function escapeAttr(value: string): string {
  return escapeCanvasXml(value);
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
  const startX = cx + dx * t;
  const startY = cy + dy * t;
  const length = Math.hypot(dx, dy);
  return {
    x: startX - (dx / length) * gap,
    y: startY - (dy / length) * gap,
  };
}

function edgePathData(
  edgeType: string,
  start: { readonly x: number; readonly y: number },
  end: { readonly x: number; readonly y: number },
): {
  readonly d: string;
  readonly pointer: { readonly x: number; readonly y: number };
} {
  if (edgeType === "straight") {
    return {
      d: `M ${formatNumber(start.x)} ${formatNumber(start.y)} L ${formatNumber(end.x)} ${formatNumber(end.y)}`,
      pointer: start,
    };
  }
  if (edgeType === "step") {
    const midX = (start.x + end.x) / 2;
    return {
      d: `M ${formatNumber(start.x)} ${formatNumber(start.y)} H ${formatNumber(midX)} V ${formatNumber(end.y)} H ${formatNumber(end.x)}`,
      pointer: { x: midX, y: end.y },
    };
  }
  const midX = (start.x + end.x) / 2;
  return {
    d: `M ${formatNumber(start.x)} ${formatNumber(start.y)} C ${formatNumber(midX)} ${formatNumber(start.y)} ${formatNumber(midX)} ${formatNumber(end.y)} ${formatNumber(end.x)} ${formatNumber(end.y)}`,
    pointer: { x: midX, y: end.y },
  };
}

function arrowHeadPoints(
  pointer: { readonly x: number; readonly y: number },
  end: { readonly x: number; readonly y: number },
): string {
  const angle = Math.atan2(end.y - pointer.y, end.x - pointer.x);
  const size = 9;
  const leftX = end.x - Math.cos(angle - Math.PI / 6) * size;
  const leftY = end.y - Math.sin(angle - Math.PI / 6) * size;
  const rightX = end.x - Math.cos(angle + Math.PI / 6) * size;
  const rightY = end.y - Math.sin(angle + Math.PI / 6) * size;
  return `${formatNumber(end.x)},${formatNumber(end.y)} ${formatNumber(leftX)},${formatNumber(leftY)} ${formatNumber(rightX)},${formatNumber(rightY)}`;
}

function buildNodeSvg(
  context: CanvasExportAdapterContext,
  sceneNode: CanvasExportSceneNode,
  palette: ReturnType<typeof resolveCanvasExportPalette>,
): string {
  const { node, title, isGroup, placeholder, lines } = sceneNode;
  const colors = resolveCanvasNodeColors(node, palette);
  const x = formatNumber(node.position.x);
  const y = formatNumber(node.position.y);
  const width = formatNumber(node.size.width);
  const height = formatNumber(node.size.height);
  const rx = isGroup ? 18 : 12;
  const attrs: string[] = [
    `data-node-id="${escapeAttr(sanitizeCanvasExportText(node.id, 128))}"`,
    `data-node-type="${escapeAttr(sanitizeCanvasExportText(node.type, 64))}"`,
  ];
  if (placeholder) {
    attrs.push('data-export-placeholder="true"');
  }
  const out: string[] = [];
  out.push(
    `  <g ${attrs.join(" ")}>`,
    `    <title>${escapeCanvasXml(sanitizeCanvasExportText(title))}</title>`,
    `    <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}" fill="${escapeAttr(colors.fill)}" fill-opacity="${formatNumber(isGroup ? 0.65 : colors.opacity)}" stroke="${escapeAttr(colors.stroke)}" stroke-width="${formatNumber(colors.strokeWidth)}"${placeholder || isGroup ? ' stroke-dasharray="6 4"' : ""} />`,
  );
  const titleText = sanitizeCanvasExportText(title, 160);
  const titleY = node.position.y + 23;
  out.push(
    `    <text x="${formatNumber(node.position.x + 12)}" y="${formatNumber(titleY)}" fill="${escapeAttr(colors.text)}" font-family="sans-serif" font-size="${formatNumber(isGroup ? 15 : 14)}" font-weight="700">${escapeCanvasXml(titleText)}</text>`,
  );
  if (!isGroup) {
    const fontSize = Math.min(14, Math.max(8, colors.fontSize));
    const lineHeight = fontSize * 1.35;
    const bodyWidth = Math.max(20, node.size.width - 24);
    const availableHeight = Math.max(lineHeight, node.size.height - 38);
    const maxLines = Math.max(1, Math.floor(availableHeight / lineHeight));
    const wrapped: string[] = [];
    for (const line of lines) {
      const chunks = wrapCanvasExportText(
        line,
        fontSize,
        bodyWidth,
        maxLines - wrapped.length,
      );
      wrapped.push(...chunks);
      if (wrapped.length >= maxLines) {
        break;
      }
    }
    for (let index = 0; index < wrapped.length; index += 1) {
      const line = sanitizeCanvasExportText(wrapped[index] ?? "", 240);
      if (line.length === 0) {
        continue;
      }
      const ly = node.position.y + 42 + index * lineHeight;
      if (ly > node.position.y + node.size.height - 8) {
        break;
      }
      out.push(
        `    <text x="${formatNumber(node.position.x + 12)}" y="${formatNumber(ly)}" fill="${escapeAttr(colors.text)}" font-family="sans-serif" font-size="${formatNumber(fontSize)}">${escapeCanvasXml(line)}</text>`,
      );
    }
  }
  out.push("  </g>");
  void context;
  return out.join("\n");
}

/**
 * Serializes a scoped Canvas document into a deterministic, sanitized SVG 1.1
 * snapshot including nodes, labels, groups, edges, and Ink outline polygons.
 *
 * @param context Export adapter context.
 * @returns Sanitized SVG text.
 */
export function serializeCanvasSvgExport(context: CanvasExportAdapterContext): {
  readonly content: string;
} {
  const { document, options, registry, warnings } = context;
  const palette = resolveCanvasExportPalette(options.theme);
  const title = resolveCanvasExportTitle(document, options.title);
  const issues = collectNodeExportIssues(context, "svg");
  if (issues.length > 0) {
    pushUniqueWarning(
      context.warnings,
      "Unsupported or unknown node renderers are rendered as labeled SVG placeholders.",
    );
  }
  const scene = buildCanvasExportScene(context);
  if (
    scene.width > CANVAS_EXPORT_LIMITS.maxSvgDimension ||
    scene.height > CANVAS_EXPORT_LIMITS.maxSvgDimension
  ) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `SVG dimensions ${scene.width}x${scene.height} exceed the ${CANVAS_EXPORT_LIMITS.maxSvgDimension}px snapshot limit.`,
    );
  }
  const background = resolveExportBackground(options.background, palette);
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${scene.width}" height="${scene.height}" viewBox="0 0 ${scene.width} ${scene.height}" role="img" aria-label="${escapeAttr(sanitizeCanvasExportText(title))}">`,
    `  <title>${escapeCanvasXml(sanitizeCanvasExportText(title))}</title>`,
  );
  if (background !== null) {
    out.push(
      `  <rect data-export-background="true" x="0" y="0" width="${scene.width}" height="${scene.height}" fill="${escapeAttr(background)}" />`,
    );
  }
  const offsetX = scene.padding - scene.bounds.minX;
  const offsetY = scene.padding - scene.bounds.minY;
  out.push(
    `  <g data-layer="scene" transform="translate(${formatNumber(offsetX)} ${formatNumber(offsetY)})">`,
  );
  const nodeById = new Map(
    scene.nodes.map((item) => [item.node.id, item.node] as const),
  );
  const edgeColor = palette.edge;
  out.push('    <g data-layer="edges">');
  for (const edge of document.edges) {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    if (sourceNode === undefined || targetNode === undefined) {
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
    const { d, pointer } = edgePathData(String(edge.type), start, end);
    const color = resolveExportColor(edge.style?.stroke, palette, edgeColor);
    out.push(
      `      <g data-edge-id="${escapeAttr(sanitizeCanvasExportText(edge.id, 128))}">`,
      `        <path d="${d}" fill="none" stroke="${escapeAttr(color)}" stroke-width="${formatNumber(Math.max(1, edge.style?.strokeWidth ?? 1.4))}" stroke-linecap="round" />`,
      `        <polygon points="${arrowHeadPoints(pointer, end)}" fill="${escapeAttr(color)}" />`,
    );
    if (edge.label !== undefined && edge.label.trim().length > 0) {
      const midX = (start.x + end.x) / 2;
      const midY = (start.y + end.y) / 2 - 6;
      out.push(
        `        <text x="${formatNumber(midX)}" y="${formatNumber(midY)}" text-anchor="middle" fill="${escapeAttr(palette.text)}" stroke="${escapeAttr(palette.background)}" stroke-width="3" paint-order="stroke" font-family="sans-serif" font-size="11">${escapeCanvasXml(sanitizeCanvasExportText(edge.label, 120))}</text>`,
      );
    }
    out.push("      </g>");
  }
  out.push("    </g>");

  out.push('    <g data-layer="nodes">');
  for (const sceneNode of scene.nodes) {
    out.push(buildNodeSvg(context, sceneNode, palette));
  }
  out.push("    </g>");

  out.push('    <g data-layer="ink">');
  for (const entry of scene.strokes) {
    const path = strokeOutlineToPath(entry.stroke.outline);
    if (path.length === 0) {
      continue;
    }
    const color = resolveExportColor(entry.stroke.color, palette, palette.text);
    const opacity = Math.max(
      0,
      Math.min(1, entry.stroke.opacity * entry.layerOpacity),
    );
    out.push(
      `      <path data-stroke-id="${escapeAttr(sanitizeCanvasExportText(entry.stroke.id, 128))}" data-tool="${escapeAttr(entry.stroke.tool)}" d="${path}" fill="${escapeAttr(color)}" fill-opacity="${formatNumber(opacity)}" stroke="none" />`,
    );
  }
  out.push("    </g>");
  out.push("  </g>", "</svg>");
  const content = `${out.join("\n")}\n`;
  assertCanvasExportTextSize(content);
  void registry;
  void warnings;
  void getCanvasNodeTitle;
  void (issues as readonly CanvasExportNodeIssue[]);
  void ({} as CanvasExportScene);
  return { content };
}
