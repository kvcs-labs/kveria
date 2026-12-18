import { CanvasDocumentError } from "./types.ts";
import type { CanvasExportAdapterContext } from "./export-types.ts";
import { CANVAS_EXPORT_LIMITS } from "./export-types.ts";
import {
  buildCanvasExportScene,
  bytesToBase64,
  collectNodeExportIssues,
  getCanvasNodeTitle,
  pushUniqueWarning,
  resolveCanvasExportPalette,
  resolveCanvasNodeColors,
  resolveExportBackground,
  resolveExportColor,
  sanitizeCanvasExportText,
  strokeOutlineToPath,
  wrapCanvasExportText,
  type CanvasExportScene,
  type CanvasExportSceneNode,
} from "./export-common.ts";

interface Canvas2DContextLike {
  setTransform(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
  ): void;
  translate(x: number, y: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void;
  stroke(): void;
  fill(): void;
  save(): void;
  restore(): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  globalAlpha: number;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textAlign: "left" | "center" | "right";
  textBaseline: "top" | "middle" | "bottom" | "alphabetic";
}

interface RasterCanvasLike {
  readonly width: number;
  readonly height: number;
  getContext(contextId: "2d"): Canvas2DContextLike | null;
  toBlob?(callback: (blob: Blob | null) => void, type?: string): void;
  convertToBlob?(options?: { readonly type?: string }): Promise<Blob>;
  toDataURL?(type?: string): string;
}

function createRasterCanvas(width: number, height: number): RasterCanvasLike {
  const globals = globalThis as unknown as {
    readonly OffscreenCanvas?: new (
      width: number,
      height: number,
    ) => RasterCanvasLike;
    readonly document?: {
      createElement(tag: string): RasterCanvasLike;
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
    (canvas as unknown as { width: number; height: number }).width = width;
    (canvas as unknown as { width: number; height: number }).height = height;
    return canvas;
  }
  throw new CanvasDocumentError(
    "RASTER_UNAVAILABLE",
    "PNG raster export requires a browser Canvas2D or OffscreenCanvas environment.",
  );
}

function roundedRectPath(
  ctx: Canvas2DContextLike,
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

function drawEdge(
  ctx: Canvas2DContextLike,
  edgeType: string,
  start: { readonly x: number; readonly y: number },
  end: { readonly x: number; readonly y: number },
  color: string,
  strokeWidth: number,
): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  let pointerX = start.x;
  let pointerY = start.y;
  if (edgeType === "straight") {
    ctx.lineTo(end.x, end.y);
  } else if (edgeType === "step") {
    const midX = (start.x + end.x) / 2;
    ctx.lineTo(midX, start.y);
    ctx.lineTo(midX, end.y);
    ctx.lineTo(end.x, end.y);
    pointerX = midX;
    pointerY = end.y;
  } else {
    const midX = (start.x + end.x) / 2;
    ctx.bezierCurveTo(midX, start.y, midX, end.y, end.x, end.y);
    pointerX = midX;
    pointerY = end.y;
  }
  ctx.stroke();
  const angle = Math.atan2(end.y - pointerY, end.x - pointerX);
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

function clippedEdgePoint(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  node: CanvasExportSceneNode["node"],
  gap: number,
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

function drawSceneNode(
  ctx: Canvas2DContextLike,
  sceneNode: CanvasExportSceneNode,
  palette: ReturnType<typeof resolveCanvasExportPalette>,
): void {
  const { node, title, isGroup, lines } = sceneNode;
  const colors = resolveCanvasNodeColors(node, palette);
  const x = node.position.x;
  const y = node.position.y;
  const width = node.size.width;
  const height = node.size.height;
  ctx.save();
  ctx.globalAlpha = isGroup ? 0.65 : colors.opacity;
  roundedRectPath(ctx, x, y, width, height, isGroup ? 18 : 12);
  ctx.fillStyle = colors.fill;
  ctx.fill();
  ctx.globalAlpha = 1;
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

function drawScene(
  ctx: Canvas2DContextLike,
  scene: CanvasExportScene,
  context: CanvasExportAdapterContext,
  background: string | null,
  scale: number,
): void {
  const palette = resolveCanvasExportPalette(context.options.theme);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, scene.width * scale, scene.height * scale);
  if (background !== null) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, scene.width * scale, scene.height * scale);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const offsetX = scene.padding - scene.bounds.minX;
  const offsetY = scene.padding - scene.bounds.minY;
  ctx.save();
  ctx.translate(offsetX, offsetY);
  const nodeById = new Map(
    scene.nodes.map((item) => [item.node.id, item.node] as const),
  );
  for (const edge of context.document.edges) {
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
    const color = resolveExportColor(edge.style?.stroke, palette, palette.edge);
    drawEdge(
      ctx,
      String(edge.type),
      start,
      end,
      color,
      Math.max(1, edge.style?.strokeWidth ?? 1.4),
    );
    if (edge.label !== undefined && edge.label.trim().length > 0) {
      ctx.save();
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
  for (const sceneNode of scene.nodes) {
    drawSceneNode(ctx, sceneNode, palette);
  }
  for (const entry of scene.strokes) {
    const path = strokeOutlineToPath(entry.stroke.outline);
    if (path.length === 0) {
      continue;
    }
    ctx.save();
    ctx.globalAlpha = Math.max(
      0,
      Math.min(1, entry.stroke.opacity * entry.layerOpacity),
    );
    ctx.fillStyle = resolveExportColor(
      entry.stroke.color,
      palette,
      palette.text,
    );
    ctx.beginPath();
    const outline = entry.stroke.outline;
    if (outline.length > 0) {
      ctx.moveTo(outline[0]![0], outline[0]![1]);
      for (let index = 1; index < outline.length; index += 1) {
        ctx.lineTo(outline[index]![0], outline[index]![1]);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    void path;
  }
  ctx.restore();
}

async function canvasToPngBytes(canvas: RasterCanvasLike): Promise<Uint8Array> {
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
  const { options, warnings } = context;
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
  const canvas = createRasterCanvas(pixelWidth, pixelHeight);
  (canvas as unknown as { width: number }).width = pixelWidth;
  (canvas as unknown as { height: number }).height = pixelHeight;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    throw new CanvasDocumentError(
      "RASTER_UNAVAILABLE",
      "Canvas2D context is unavailable for PNG export.",
    );
  }
  drawScene(ctx, scene, context, background, options.scale);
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
  void warnings;
  void getCanvasNodeTitle;
  return {
    content: bytesToBase64(bytes),
    byteLength: bytes.byteLength,
  };
}
