import type { CanvasEdge } from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import type { CanvasExportAdapterContext } from "./export-types.ts";
import { CANVAS_EXPORT_LIMITS } from "./export-types.ts";
import {
  buildCanvasExportScene,
  bytesToBase64,
  clampCanvasExportOpacity,
  collectNodeExportIssues,
  pushUniqueWarning,
  resolveCanvasExportPalette,
  resolveCanvasNodeColors,
  resolveExportBackground,
  resolveExportColor,
  sanitizeCanvasExportText,
  wrapCanvasExportText,
  type CanvasExportPalette,
  type CanvasExportScene,
  type CanvasExportSceneNode,
} from "./export-common.ts";
import { readCanvasMotionFrameExtension } from "./motion.ts";

/** Minimal Canvas2D context surface used by deterministic raster exports. */
export interface CanvasExport2DContext {
  /** Sets the current transform matrix. */
  setTransform(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
  ): void;
  /** Translates the current transform. */
  translate(x: number, y: number): void;
  /** Rotates the current transform by radians. */
  rotate?(angle: number): void;
  /** Scales the current transform. */
  scale?(x: number, y: number): void;
  /** Clears a rectangle. */
  clearRect(x: number, y: number, w: number, h: number): void;
  /** Fills a rectangle. */
  fillRect(x: number, y: number, w: number, h: number): void;
  /** Starts a new path. */
  beginPath(): void;
  /** Closes the current path. */
  closePath(): void;
  /** Moves to a point. */
  moveTo(x: number, y: number): void;
  /** Adds a line to a point. */
  lineTo(x: number, y: number): void;
  /** Adds a quadratic curve. */
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  /** Adds a cubic bezier curve. */
  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void;
  /** Strokes the current path. */
  stroke(): void;
  /** Fills the current path. */
  fill(): void;
  /** Saves context state. */
  save(): void;
  /** Restores context state. */
  restore(): void;
  /** Draws text. */
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  /** Current global alpha. */
  globalAlpha: number;
  /** Current fill style. */
  fillStyle: string;
  /** Current stroke style. */
  strokeStyle: string;
  /** Current line width. */
  lineWidth: number;
  /** Current font shorthand. */
  font: string;
  /** Current text alignment. */
  textAlign: "left" | "center" | "right";
  /** Current text baseline. */
  textBaseline: "top" | "middle" | "bottom" | "alphabetic";
}

/** Minimal raster canvas surface used by PNG and WebM export adapters. */
export interface CanvasExportRasterCanvas {
  /** Canvas width in pixels. */
  width: number;
  /** Canvas height in pixels. */
  height: number;
  /** Returns a 2D rendering context when available. */
  getContext(contextId: "2d"): CanvasExport2DContext | null;
  /** Encodes the canvas as a blob when supported. */
  toBlob?(callback: (blob: Blob | null) => void, type?: string): void;
  /** Encodes the canvas as a blob asynchronously when supported. */
  convertToBlob?(options?: { readonly type?: string }): Promise<Blob>;
  /** Encodes the canvas as a data URL when supported. */
  toDataURL?(type?: string): string;
}

/**
 * Creates a local OffscreenCanvas or DOM canvas for deterministic raster
 * export. Throws a structured `RASTER_UNAVAILABLE` error when neither exists.
 *
 * @param width Canvas width in pixels.
 * @param height Canvas height in pixels.
 * @returns Raster canvas handle.
 */
export function createCanvasExportRasterCanvas(
  width: number,
  height: number,
): CanvasExportRasterCanvas {
  const globals = globalThis as unknown as {
    readonly OffscreenCanvas?: new (
      width: number,
      height: number,
    ) => CanvasExportRasterCanvas;
    readonly document?: {
      createElement(tag: string): CanvasExportRasterCanvas;
    };
  };
  if (typeof globals.OffscreenCanvas === "function") {
    return new globals.OffscreenCanvas(width, height);
  }
  if (
    typeof globals.document !== "undefined" &&
    typeof globals.document.createElement === "function"
  ) {
    const canvas = globals.document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  throw new CanvasDocumentError(
    "RASTER_UNAVAILABLE",
    "Raster export requires a browser Canvas2D or OffscreenCanvas environment.",
  );
}

function roundedRectPath(
  ctx: CanvasExport2DContext,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

interface Point {
  readonly x: number;
  readonly y: number;
}

function edgeSamplePoints(edgeType: string, start: Point, end: Point): Point[] {
  if (edgeType === "straight") {
    return [start, end];
  }
  if (edgeType === "step") {
    const midX = (start.x + end.x) / 2;
    return [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end];
  }
  const midX = (start.x + end.x) / 2;
  const control1 = { x: midX, y: start.y };
  const control2 = { x: midX, y: end.y };
  const samples: Point[] = [];
  const steps = 24;
  for (let index = 0; index <= steps; index += 1) {
    const t = index / steps;
    const inverse = 1 - t;
    const a = inverse * inverse * inverse;
    const b = 3 * inverse * inverse * t;
    const c = 3 * inverse * t * t;
    const d = t * t * t;
    samples.push({
      x: a * start.x + b * control1.x + c * control2.x + d * end.x,
      y: a * start.y + b * control1.y + c * control2.y + d * end.y,
    });
  }
  return samples;
}

function slicePolyline(points: readonly Point[], progress: number): Point[] {
  if (points.length <= 1 || progress >= 1) {
    return [...points];
  }
  if (progress <= 0) {
    return [];
  }
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (a !== undefined && b !== undefined) {
      total += Math.hypot(b.x - a.x, b.y - a.y);
    }
  }
  if (total <= 1e-9) {
    return [points[0]!];
  }
  const target = total * progress;
  const out: Point[] = [points[0]!];
  let accumulated = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (a === undefined || b === undefined) {
      continue;
    }
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length <= 1e-9) {
      continue;
    }
    if (accumulated + length <= target + 1e-9) {
      accumulated += length;
      out.push(b);
      if (accumulated >= target - 1e-9) {
        return out;
      }
      continue;
    }
    const ratio = Math.max(0, Math.min(1, (target - accumulated) / length));
    out.push({
      x: a.x + (b.x - a.x) * ratio,
      y: a.y + (b.y - a.y) * ratio,
    });
    return out;
  }
  return out;
}

function edgePointer(edgeType: string, start: Point, end: Point): Point {
  if (edgeType === "straight") {
    return start;
  }
  const midX = (start.x + end.x) / 2;
  return { x: midX, y: end.y };
}

function drawEdge(
  ctx: CanvasExport2DContext,
  edgeType: string,
  start: Point,
  end: Point,
  color: string,
  strokeWidth: number,
  opacity: number,
  progress: number,
): void {
  if (progress <= 0 || opacity <= 0) {
    return;
  }
  const points = slicePolyline(
    edgeSamplePoints(edgeType, start, end),
    progress,
  );
  if (points.length === 0) {
    return;
  }
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.beginPath();
  const first = points[0]!;
  ctx.moveTo(first.x, first.y);
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index]!;
    ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
  if (progress >= 1) {
    const pointer = edgePointer(edgeType, start, end);
    const angle = Math.atan2(end.y - pointer.y, end.x - pointer.x);
    const size = 9;
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(
      end.x - Math.cos(angle - Math.PI / 6) * size,
      end.y - Math.sin(angle - Math.PI / 6) * size,
    );
    ctx.lineTo(
      end.x - Math.cos(angle + Math.PI / 6) * size,
      end.y - Math.sin(angle + Math.PI / 6) * size,
    );
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function clippedEdgePoint(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  node: CanvasExportSceneNode["node"],
  gap: number,
): Point {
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

function drawSceneNode(
  ctx: CanvasExport2DContext,
  sceneNode: CanvasExportSceneNode,
  palette: CanvasExportPalette,
): void {
  const { node, title, isGroup, lines } = sceneNode;
  const colors = resolveCanvasNodeColors(node, palette);
  const x = node.position.x;
  const y = node.position.y;
  const width = node.size.width;
  const height = node.size.height;
  const effectiveOpacity = clampCanvasExportOpacity(
    colors.opacity * sceneNode.layerOpacity,
  );
  if (effectiveOpacity <= 0) {
    return;
  }
  const cx = x + width / 2;
  const cy = y + height / 2;
  ctx.save();
  if (
    (sceneNode.motionRotation !== undefined &&
      sceneNode.motionRotation !== 0) ||
    (sceneNode.motionScale !== undefined && sceneNode.motionScale !== 1)
  ) {
    if (typeof ctx.translate === "function") {
      ctx.translate(cx, cy);
      if (
        sceneNode.motionRotation !== undefined &&
        sceneNode.motionRotation !== 0 &&
        typeof ctx.rotate === "function"
      ) {
        ctx.rotate((sceneNode.motionRotation * Math.PI) / 180);
      }
      if (
        sceneNode.motionScale !== undefined &&
        sceneNode.motionScale !== 1 &&
        typeof ctx.scale === "function"
      ) {
        ctx.scale(sceneNode.motionScale, sceneNode.motionScale);
      }
      ctx.translate(-cx, -cy);
    }
  }
  ctx.globalAlpha = isGroup ? effectiveOpacity * 0.65 : effectiveOpacity;
  roundedRectPath(ctx, x, y, width, height, isGroup ? 18 : 12);
  ctx.fillStyle = colors.fill;
  ctx.fill();
  ctx.globalAlpha = effectiveOpacity;
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = colors.strokeWidth;
  ctx.stroke();
  ctx.fillStyle = colors.text;
  const titleFontSize = isGroup ? 15 : 14;
  ctx.font = `700 ${titleFontSize}px sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(
    sanitizeCanvasExportText(title, 160),
    x + 12,
    y + 23,
    Math.max(20, width - 24),
  );
  if (!isGroup) {
    const fontSize = Math.min(14, Math.max(8, colors.fontSize));
    const lineHeight = fontSize * 1.35;
    ctx.font = `400 ${fontSize}px sans-serif`;
    const bodyWidth = Math.max(20, width - 24);
    const availableHeight = Math.max(lineHeight, height - 38);
    const maxLines = Math.max(1, Math.floor(availableHeight / lineHeight));
    const wrapped: string[] = [];
    for (const line of lines) {
      wrapped.push(
        ...wrapCanvasExportText(
          line,
          fontSize,
          bodyWidth,
          maxLines - wrapped.length,
        ),
      );
      if (wrapped.length >= maxLines) {
        break;
      }
    }
    for (let index = 0; index < wrapped.length; index += 1) {
      const line = sanitizeCanvasExportText(wrapped[index] ?? "", 240);
      if (line.length === 0) {
        continue;
      }
      const ly = y + 42 + index * lineHeight;
      if (ly > y + height - 8) {
        break;
      }
      ctx.fillText(line, x + 12, ly, bodyWidth);
    }
  }
  ctx.restore();
}

function drawEdges(
  ctx: CanvasExport2DContext,
  scene: CanvasExportScene,
  context: CanvasExportAdapterContext,
  palette: CanvasExportPalette,
): void {
  const nodeById = new Map(
    scene.nodes.map((item) => [item.node.id, item.node] as const),
  );
  for (const edge of context.document.edges) {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    if (sourceNode === undefined || targetNode === undefined) {
      continue;
    }
    const layer =
      edge.layerId !== undefined
        ? scene.layerById.get(edge.layerId)
        : undefined;
    if (
      context.options.includeHiddenLayers !== true &&
      layer?.visible === false
    ) {
      continue;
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
    const color = resolveExportColor(edge.style?.stroke, palette, palette.edge);
    const strokeWidth = Math.max(0.1, edge.style?.strokeWidth ?? 1.4);
    drawEdge(
      ctx,
      String(edge.type),
      start,
      end,
      color,
      strokeWidth,
      edgeOpacity,
      progress,
    );
    if (
      progress > 0 &&
      edge.label !== undefined &&
      edge.label.trim().length > 0
    ) {
      ctx.save();
      ctx.globalAlpha = edgeOpacity;
      ctx.fillStyle = palette.text;
      ctx.font = "400 11px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(
        sanitizeCanvasExportText(edge.label, 120),
        (start.x + end.x) / 2,
        (start.y + end.y) / 2 - 6,
        180,
      );
      ctx.restore();
    }
  }
}

/**
 * Draws a prepared deterministic export scene onto a Canvas2D context with
 * scale, background, motion transforms, edge draw progress, and Ink outlines.
 *
 * @param ctx Canvas2D context to draw into.
 * @param scene Prepared visual scene with frame bounds.
 * @param context Export adapter context providing the frame document.
 * @param background Concrete background color or `null` for transparent.
 * @param scale Raster scale multiplier (`1` or `2`).
 */
export function drawCanvasExportScene(
  ctx: CanvasExport2DContext,
  scene: CanvasExportScene,
  context: CanvasExportAdapterContext,
  background: string | null,
  scale: number,
): void {
  const palette = resolveCanvasExportPalette(context.options.theme);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, scene.width * scale, scene.height * scale);
  if (background !== null) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, scene.width * scale, scene.height * scale);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const offsetX = scene.padding - scene.bounds.minX;
  const offsetY = scene.padding - scene.bounds.minY;
  ctx.save();
  ctx.translate(offsetX, offsetY);
  drawEdges(ctx, scene, context, palette);
  for (const sceneNode of scene.nodes) {
    drawSceneNode(ctx, sceneNode, palette);
  }
  for (const entry of scene.strokes) {
    if (entry.stroke.outline.length === 0) {
      continue;
    }
    ctx.save();
    const alpha = clampCanvasExportOpacity(
      entry.stroke.opacity * entry.layerOpacity,
    );
    if (alpha <= 0) {
      ctx.restore();
      continue;
    }
    ctx.globalAlpha = alpha;
    ctx.fillStyle = resolveExportColor(
      entry.stroke.color,
      palette,
      palette.text,
    );
    ctx.beginPath();
    const outline = entry.stroke.outline;
    const first = outline[0]!;
    ctx.moveTo(first[0], first[1]);
    for (let index = 1; index < outline.length; index += 1) {
      const point = outline[index]!;
      ctx.lineTo(point[0], point[1]);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

async function canvasToPngBytes(
  canvas: CanvasExportRasterCanvas,
): Promise<Uint8Array> {
  if (typeof canvas.convertToBlob === "function") {
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof canvas.toBlob === "function") {
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob!((value) => resolve(value), "image/png");
    });
    if (blob === null) {
      throw new CanvasDocumentError(
        "RASTER_UNAVAILABLE",
        "PNG raster encoder returned no data.",
      );
    }
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof canvas.toDataURL === "function") {
    const dataUrl = canvas.toDataURL("image/png");
    const prefix = "data:image/png;base64,";
    if (!dataUrl.startsWith(prefix)) {
      throw new CanvasDocumentError(
        "RASTER_UNAVAILABLE",
        "PNG raster encoder returned an unexpected data URL.",
      );
    }
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const clean = dataUrl.slice(prefix.length);
    const out: number[] = [];
    for (let index = 0; index < clean.length; index += 4) {
      const c0 = alphabet.indexOf(clean[index] ?? "");
      const c1 = alphabet.indexOf(clean[index + 1] ?? "");
      const c2 =
        clean[index + 2] === "=" ? 0 : alphabet.indexOf(clean[index + 2] ?? "");
      const c3 =
        clean[index + 3] === "=" ? 0 : alphabet.indexOf(clean[index + 3] ?? "");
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
  throw new CanvasDocumentError(
    "RASTER_UNAVAILABLE",
    "Canvas implementation cannot encode PNG bytes.",
  );
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/**
 * Renders a scoped Canvas document to a deterministic PNG raster snapshot via
 * local Canvas2D/OffscreenCanvas APIs only (no network, no external assets).
 *
 * @param context Export adapter context.
 * @returns Base64-encoded PNG payload and byte metadata.
 */
export async function serializeCanvasPngExport(
  context: CanvasExportAdapterContext,
): Promise<{ readonly content: string; readonly byteLength: number }> {
  const { options } = context;
  const palette = resolveCanvasExportPalette(options.theme);
  const issues = collectNodeExportIssues(context, "png");
  if (issues.length > 0) {
    pushUniqueWarning(
      context.warnings,
      "Unsupported or unknown node renderers are rasterized as labeled PNG placeholders.",
    );
  }
  const scene = buildCanvasExportScene(context);
  const pixelWidth = Math.ceil(scene.width * options.scale);
  const pixelHeight = Math.ceil(scene.height * options.scale);
  if (
    pixelWidth > CANVAS_EXPORT_LIMITS.maxRasterDimension ||
    pixelHeight > CANVAS_EXPORT_LIMITS.maxRasterDimension ||
    pixelWidth * pixelHeight > CANVAS_EXPORT_LIMITS.maxRasterPixels
  ) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `PNG dimensions ${pixelWidth}x${pixelHeight} exceed the raster snapshot limits (${CANVAS_EXPORT_LIMITS.maxRasterDimension}px, ${CANVAS_EXPORT_LIMITS.maxRasterPixels} pixels).`,
    );
  }
  const background = resolveExportBackground(options.background, palette);
  const canvas = createCanvasExportRasterCanvas(pixelWidth, pixelHeight);
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      "Canvas2D context is unavailable for PNG export.",
    );
  }
  drawCanvasExportScene(ctx, scene, context, background, options.scale);
  const bytes = await canvasToPngBytes(canvas);
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) {
      throw new CanvasDocumentError(
        "RASTER_UNAVAILABLE",
        "PNG raster encoder returned invalid PNG bytes.",
      );
    }
  }
  if (bytes.byteLength > CANVAS_EXPORT_LIMITS.maxRasterBytes) {
    throw new CanvasDocumentError(
      "EXPORT_TOO_LARGE",
      `PNG export exceeds the ${CANVAS_EXPORT_LIMITS.maxRasterBytes}-byte limit.`,
    );
  }
  return {
    content: bytesToBase64(bytes),
    byteLength: bytes.byteLength,
  };
}

/** Re-exported edge type for raster helpers. */
export type CanvasRasterEdge = CanvasEdge;
