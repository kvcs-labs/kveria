import type { CanvasEdge, CanvasNode } from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import type {
  CanvasExportAdapterContext,
  CanvasExportNodeIssue,
} from "./export-types.ts";
import { CANVAS_EXPORT_LIMITS } from "./export-types.ts";
import { createCanvasFrameEvaluator } from "./canvas-actors.ts";
import {
  assertCanvasExportTextSize,
  buildCanvasExportScene,
  clampCanvasExportOpacity,
  collectNodeExportIssues,
  computeCanvasExportSceneUnionBounds,
  escapeCanvasXml,
  pushUniqueWarning,
  resolveCanvasExportPalette,
  resolveCanvasExportTitle,
  resolveCanvasNodeColors,
  resolveExportBackground,
  resolveExportColor,
  sanitizeCanvasExportText,
  strokeOutlineToPath,
  tryBuildCanvasExportScene,
  wrapCanvasExportText,
  type CanvasExportPalette,
  type CanvasExportScene,
  type CanvasExportSceneNode,
} from "./export-common.ts";
import { readCanvasMotionFrameExtension } from "./motion.ts";

function formatNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function formatCssNumber(value: number): string {
  const rounded = Math.round(value * 10000) / 10000;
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

function nodeMotionTransform(node: CanvasNode): string | null {
  const motion = readCanvasMotionFrameExtension(node.extensions);
  if (motion === null) {
    return null;
  }
  const parts: string[] = [];
  const cx = node.position.x + node.size.width / 2;
  const cy = node.position.y + node.size.height / 2;
  if (motion.rotation !== undefined && motion.rotation !== 0) {
    parts.push(
      `rotate(${formatNumber(motion.rotation)} ${formatNumber(cx)} ${formatNumber(cy)})`,
    );
  }
  if (motion.scale !== undefined && motion.scale !== 1) {
    parts.push(
      `translate(${formatNumber(cx)} ${formatNumber(cy)}) scale(${formatNumber(motion.scale)}) translate(${formatNumber(-cx)} ${formatNumber(-cy)})`,
    );
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

function buildNodeSvg(
  sceneNode: CanvasExportSceneNode,
  palette: CanvasExportPalette,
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
  const transform = nodeMotionTransform(node);
  if (transform !== null) {
    attrs.push(`transform="${transform}"`);
  }
  const effectiveOpacity = colors.opacity * sceneNode.layerOpacity;
  attrs.push(
    `opacity="${formatNumber(clampCanvasExportOpacity(effectiveOpacity))}"`,
  );
  const out: string[] = [];
  out.push(
    `  <g ${attrs.join(" ")}>`,
    `    <title>${escapeCanvasXml(sanitizeCanvasExportText(title))}</title>`,
    `    <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}" fill="${escapeAttr(colors.fill)}" fill-opacity="${formatNumber(isGroup ? 0.65 : 1)}" stroke="${escapeAttr(colors.stroke)}" stroke-width="${formatNumber(colors.strokeWidth)}"${placeholder || isGroup ? ' stroke-dasharray="6 4"' : ""} />`,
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
  return out.join("\n");
}

function buildEdgeSvg(
  edge: CanvasEdge,
  sourceNode: CanvasNode,
  targetNode: CanvasNode,
  palette: CanvasExportPalette,
  scene: CanvasExportScene,
  includeHiddenLayers: boolean,
): string | null {
  const layer =
    edge.layerId !== undefined ? scene.layerById.get(edge.layerId) : undefined;
  if (!includeHiddenLayers && layer?.visible === false) {
    return null;
  }
  const layerOpacity = clampCanvasExportOpacity(layer?.opacity ?? 1);
  const edgeOpacity = clampCanvasExportOpacity(
    (edge.style?.opacity ?? 1) * layerOpacity,
  );
  const motion = readCanvasMotionFrameExtension(edge.extensions);
  const progress =
    motion?.drawProgress !== undefined
      ? clampCanvasExportOpacity(motion.drawProgress)
      : 1;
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
  const color = resolveExportColor(edge.style?.stroke, palette, palette.edge);
  const strokeWidth = Math.max(0.1, edge.style?.strokeWidth ?? 1.4);
  const dashAttr =
    progress < 1
      ? ` pathLength="1" stroke-dasharray="${formatNumber(progress)} 1"`
      : "";
  const out: string[] = [
    `      <g data-edge-id="${escapeAttr(sanitizeCanvasExportText(edge.id, 128))}" data-draw-progress="${formatNumber(progress)}" opacity="${formatNumber(edgeOpacity)}">`,
    `        <path d="${d}" fill="none" stroke="${escapeAttr(color)}" stroke-width="${formatNumber(strokeWidth)}" stroke-linecap="round"${dashAttr} />`,
  ];
  if (progress >= 1) {
    out.push(
      `        <polygon points="${arrowHeadPoints(pointer, end)}" fill="${escapeAttr(color)}" />`,
    );
  }
  if (edge.label !== undefined && edge.label.trim().length > 0) {
    const midX = (start.x + end.x) / 2;
    const midY = (start.y + end.y) / 2 - 6;
    out.push(
      `        <text x="${formatNumber(midX)}" y="${formatNumber(midY)}" text-anchor="middle" fill="${escapeAttr(palette.text)}" stroke="${escapeAttr(palette.background)}" stroke-width="3" paint-order="stroke" font-family="sans-serif" font-size="11">${escapeCanvasXml(sanitizeCanvasExportText(edge.label, 120))}</text>`,
    );
  }
  out.push("      </g>");
  return out.join("\n");
}

function renderSvgSceneGroups(
  context: CanvasExportAdapterContext,
  scene: CanvasExportScene,
  palette: CanvasExportPalette,
  offsetX: number,
  offsetY: number,
  indent: string,
): string[] {
  const out: string[] = [];
  out.push(
    `${indent}<g data-layer="scene" transform="translate(${formatNumber(offsetX)} ${formatNumber(offsetY)})">`,
  );
  const nodeById = new Map(
    scene.nodes.map((item) => [item.node.id, item.node] as const),
  );
  out.push(`${indent}  <g data-layer="edges">`);
  for (const edge of context.document.edges) {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    if (sourceNode === undefined || targetNode === undefined) {
      continue;
    }
    const markup = buildEdgeSvg(
      edge,
      sourceNode,
      targetNode,
      palette,
      scene,
      context.options.includeHiddenLayers,
    );
    if (markup !== null) {
      const indented = markup
        .split("\n")
        .map((line) => `${indent}    ${line}`)
        .join("\n");
      out.push(indented);
    }
  }
  out.push(`${indent}  </g>`);
  out.push(`${indent}  <g data-layer="nodes">`);
  for (const sceneNode of scene.nodes) {
    const markup = buildNodeSvg(sceneNode, palette)
      .split("\n")
      .map((line) => `${indent}    ${line}`)
      .join("\n");
    out.push(markup);
  }
  out.push(`${indent}  </g>`);
  out.push(`${indent}  <g data-layer="ink">`);
  for (const entry of scene.strokes) {
    const path = strokeOutlineToPath(entry.stroke.outline);
    if (path.length === 0) {
      continue;
    }
    const color = resolveExportColor(entry.stroke.color, palette, palette.text);
    const opacity = clampCanvasExportOpacity(
      entry.stroke.opacity * entry.layerOpacity,
    );
    out.push(
      `${indent}    <path data-stroke-id="${escapeAttr(sanitizeCanvasExportText(entry.stroke.id, 128))}" data-tool="${escapeAttr(entry.stroke.tool)}" d="${path}" fill="${escapeAttr(color)}" fill-opacity="${formatNumber(opacity)}" stroke="none" />`,
    );
  }
  out.push(`${indent}  </g>`);
  out.push(`${indent}</g>`);
  return out;
}

function collectSvgIssues(context: CanvasExportAdapterContext): void {
  const issues = collectNodeExportIssues(context, "svg");
  if (issues.length > 0) {
    pushUniqueWarning(
      context.warnings,
      "Unsupported or unknown node renderers are rendered as labeled SVG placeholders.",
    );
  }
}

function assertSvgDimensions(width: number, height: number): void {
  if (
    width > CANVAS_EXPORT_LIMITS.maxSvgDimension ||
    height > CANVAS_EXPORT_LIMITS.maxSvgDimension
  ) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `SVG dimensions ${width}x${height} exceed the ${CANVAS_EXPORT_LIMITS.maxSvgDimension}px snapshot limit.`,
    );
  }
}

/**
 * Renders a deterministic single-frame SVG snapshot from a prepared scene.
 *
 * @param context Export adapter context.
 * @param scene Deterministic visual scene.
 * @param palette Resolved export palette.
 * @param title Sanitized document title.
 * @param background Safe background fill or `null` for transparent.
 * @param extraSvgAttrs Optional safe extra root SVG attributes.
 * @returns Sanitized SVG markup.
 * @throws {CanvasDocumentError} With `EXPORT_TOO_LARGE` when dimensions exceed bounds.
 */
export function renderCanvasSingleFrameSvg(
  context: CanvasExportAdapterContext,
  scene: CanvasExportScene,
  palette: CanvasExportPalette,
  title: string,
  background: string | null,
  extraSvgAttrs = "",
): string {
  assertSvgDimensions(scene.width, scene.height);
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${scene.width}" height="${scene.height}" viewBox="0 0 ${scene.width} ${scene.height}" role="img" aria-label="${escapeAttr(sanitizeCanvasExportText(title))}"${extraSvgAttrs}>`,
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
    ...renderSvgSceneGroups(context, scene, palette, offsetX, offsetY, "  "),
  );
  out.push("</svg>");
  return `${out.join("\n")}\n`;
}

/**
 * Serializes a scoped Canvas document into a deterministic, sanitized SVG 1.1
 * snapshot including nodes, labels, groups, edges, and Ink outline polygons.
 *
 * Motion-derived `extensions["kveria.motionFrame"]` transforms, opacity, width,
 * and draw progress are honored when present on the document frame.
 *
 * @param context Export adapter context.
 * @returns Sanitized SVG text.
 */
export function serializeCanvasSvgExport(context: CanvasExportAdapterContext): {
  readonly content: string;
} {
  const { document, options } = context;
  const palette = resolveCanvasExportPalette(options.theme);
  const title = resolveCanvasExportTitle(document, options.title);
  collectSvgIssues(context);
  const scene = buildCanvasExportScene(context);
  const background = resolveExportBackground(options.background, palette);
  const content = renderCanvasSingleFrameSvg(
    context,
    scene,
    palette,
    title,
    background,
  );
  assertCanvasExportTextSize(content);
  return { content };
}

function resolveAnimatedSvgFrameCount(
  durationMs: number,
  frameRate: number,
): {
  readonly requested: number;
  readonly frames: number;
  readonly clamped: boolean;
} {
  const requested =
    durationMs <= 0
      ? 1
      : Math.max(1, Math.ceil((durationMs * frameRate) / 1000 - 1e-9));
  const frames = Math.min(requested, CANVAS_EXPORT_LIMITS.maxAnimatedFrames);
  return {
    requested,
    frames,
    clamped: requested > frames,
  };
}

/**
 * Serializes a scoped Canvas document into a deterministic, self-contained,
 * script-free animated SVG. Frames are evaluated at fixed `i / frameRate`
 * timestamps and toggled via generated CSS keyframes. Without a timeline or
 * explicit duration, a single frame is rendered with an explicit warning.
 *
 * @param context Export adapter context.
 * @returns Sanitized animated SVG text.
 */
export function serializeCanvasAnimatedSvgExport(
  context: CanvasExportAdapterContext,
): { readonly content: string } {
  const { document, options } = context;
  const palette = resolveCanvasExportPalette(options.theme);
  const title = resolveCanvasExportTitle(document, options.title);
  collectSvgIssues(context);
  const background = resolveExportBackground(options.background, palette);
  const frameRate = options.frameRate;
  const durationMs = options.durationMs;
  if (durationMs <= 0) {
    pushUniqueWarning(
      context.warnings,
      "Animated SVG requires a timeline or explicit duration; rendered a single frame.",
    );
    const evaluator = createCanvasFrameEvaluator(document);
    const derived = evaluator.evaluate(options.timeMs);
    evaluator.dispose();
    for (const warning of derived.warnings) {
      pushUniqueWarning(context.warnings, warning);
    }
    for (const error of derived.generatorErrors) {
      pushUniqueWarning(
        context.warnings,
        `Generator "${error.nodeId}" failed: ${error.code}: ${error.message}`,
      );
    }
    const frameContext: CanvasExportAdapterContext = {
      ...context,
      document: derived.document,
    };
    const scene = buildCanvasExportScene(frameContext);
    const content = renderCanvasSingleFrameSvg(
      frameContext,
      scene,
      palette,
      title,
      background,
      ' data-export-animated="false" data-export-frames="1"',
    );
    assertCanvasExportTextSize(
      content,
      CANVAS_EXPORT_LIMITS.maxAnimatedSvgBytes,
    );
    return { content };
  }
  const frameInfo = resolveAnimatedSvgFrameCount(durationMs, frameRate);
  if (frameInfo.clamped) {
    pushUniqueWarning(
      context.warnings,
      `Animated SVG was limited to ${CANVAS_EXPORT_LIMITS.maxAnimatedFrames} frames.`,
    );
  }
  const loop = document.timeline?.loop === true;
  const frameContexts: CanvasExportAdapterContext[] = [];
  const scenes: CanvasExportScene[] = [];
  const frameTimes: number[] = [];
  const evaluator = createCanvasFrameEvaluator(document);
  try {
    for (let index = 0; index < frameInfo.frames; index += 1) {
      const timeMs = (index * 1000) / frameRate;
      const derived = evaluator.evaluate(timeMs);
      for (const warning of derived.warnings) {
        pushUniqueWarning(context.warnings, warning);
      }
      for (const error of derived.generatorErrors) {
        pushUniqueWarning(
          context.warnings,
          `Generator "${error.nodeId}" failed: ${error.code}: ${error.message}`,
        );
      }
      const frameContext: CanvasExportAdapterContext = {
        ...context,
        document: derived.document,
      };
      const scene = tryBuildCanvasExportScene(frameContext, {
        allowEmpty: true,
      });
      frameContexts.push(frameContext);
      scenes.push(
        scene ?? {
          bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
          width: 0,
          height: 0,
          padding: CANVAS_EXPORT_LIMITS.paddingPx,
          nodes: [],
          strokes: [],
          layerById: new Map(),
          layerOrder: new Map(),
        },
      );
      frameTimes.push(timeMs);
    }
  } finally {
    evaluator.dispose();
  }
  const unionBounds = computeCanvasExportSceneUnionBounds(scenes);
  if (unionBounds === null) {
    throw new CanvasDocumentError(
      "EMPTY_CANVAS",
      "Canvas has no visible content to render.",
    );
  }
  const padding = CANVAS_EXPORT_LIMITS.paddingPx;
  const width = Math.ceil(unionBounds.width + padding * 2);
  const height = Math.ceil(unionBounds.height + padding * 2);
  const offsetX = padding - unionBounds.minX;
  const offsetY = padding - unionBounds.minY;
  assertSvgDimensions(width, height);
  const frameCount = frameInfo.frames;
  const durationSec = frameCount / frameRate;
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeAttr(sanitizeCanvasExportText(title))}" data-export-animated="true" data-export-frames="${frameCount}" data-export-fps="${formatCssNumber(frameRate)}" data-export-loop="${loop ? "true" : "false"}">`,
    `  <title>${escapeCanvasXml(sanitizeCanvasExportText(title))}</title>`,
  );
  if (frameCount > 1) {
    const windowEnd = 100 / frameCount;
    const windowFade = windowEnd + Math.min(0.0001, windowEnd / 10);
    const iteration = loop ? "infinite" : "1";
    out.push(
      "  <style>",
      `    @keyframes kveria-frame{0%{opacity:1}${formatCssNumber(windowEnd)}%{opacity:1}${formatCssNumber(windowFade)}%{opacity:0}100%{opacity:0}}`,
      "    @keyframes kveria-frame-end{0%{opacity:1}100%{opacity:1}}",
      "    .kveria-frame{opacity:0}",
      `    .kveria-frame-anim{animation-name:kveria-frame;animation-duration:${formatCssNumber(durationSec)}s;animation-timing-function:linear;animation-iteration-count:${iteration};animation-fill-mode:forwards}`,
      `    .kveria-frame-last{animation-name:kveria-frame-end;animation-duration:${formatCssNumber(durationSec)}s;animation-timing-function:linear;animation-iteration-count:1;animation-fill-mode:forwards}`,
      "  </style>",
    );
  }
  if (background !== null) {
    out.push(
      `  <rect data-export-background="true" x="0" y="0" width="${width}" height="${height}" fill="${escapeAttr(background)}" />`,
    );
  }
  for (let index = 0; index < frameCount; index += 1) {
    const frameContext = frameContexts[index];
    const scene = scenes[index];
    if (frameContext === undefined || scene === undefined) {
      continue;
    }
    const isLast = index === frameCount - 1;
    const frameClass =
      frameCount === 1
        ? "kveria-frame"
        : !loop && isLast
          ? "kveria-frame kveria-frame-last"
          : "kveria-frame kveria-frame-anim";
    const delaySec = index / frameRate;
    const styleAttr =
      frameCount > 1
        ? ` style="animation-delay:${formatCssNumber(delaySec)}s"`
        : "";
    out.push(
      `  <g class="${frameClass}" data-frame-index="${index}" data-frame-time-ms="${formatCssNumber(frameTimes[index] ?? 0)}"${styleAttr}>`,
    );
    if (scene.nodes.length > 0 || scene.strokes.length > 0) {
      const groups = renderSvgSceneGroups(
        frameContext,
        scene,
        palette,
        offsetX,
        offsetY,
        "    ",
      );
      out.push(...groups);
    }
    out.push("  </g>");
  }
  out.push("</svg>");
  const content = `${out.join("\n")}\n`;
  assertCanvasExportTextSize(content, CANVAS_EXPORT_LIMITS.maxAnimatedSvgBytes);
  return { content };
}

/** Re-export awareness for callers importing scene node/svg issue types. */
export type CanvasSvgExportIssue = CanvasExportNodeIssue;
