import type { CanvasEdge, CanvasNode } from "./types.ts";
import type { CanvasExportAdapterContext } from "./export-types.ts";
import { CANVAS_EXPORT_LIMITS } from "./export-types.ts";
import {
  assertCanvasExportTextSize,
  buildCanvasExportFidelityMetadata,
  buildCanvasExportScene,
  clampCanvasExportOpacity,
  collectNodeExportIssues,
  pushUniqueWarning,
  resolveCanvasExportPalette,
  resolveCanvasExportTitle,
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
import { getCanvasPageRects, readCanvasPaperConfig } from "./paper-layout.ts";

interface PdfStringState {
  replaced: number;
}

function formatPdfNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return "0";
  }
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function pdfLiteralString(value: string, state: PdfStringState): string {
  let out = "(";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "\\" || char === "(" || char === ")") {
      out += `\\${char}`;
      continue;
    }
    if (char === "\n" || char === "\r" || char === "\t") {
      out += " ";
      continue;
    }
    if (code >= 0x20 && code <= 0x7e) {
      out += char;
      continue;
    }
    const mapped =
      code === 0x2013 || code === 0x2014
        ? "-"
        : code === 0x2018 || code === 0x2019
          ? "'"
          : code === 0x201c || code === 0x201d
            ? '"'
            : code === 0x2026
              ? "..."
              : code === 0x00a0
                ? " "
                : code === 0x2022
                  ? "-"
                  : code === 0x2192
                    ? "->"
                    : null;
    if (mapped !== null) {
      out += mapped;
      continue;
    }
    if (code >= 0xa1 && code <= 0xff) {
      out += `\\${code.toString(8).padStart(3, "0")}`;
      continue;
    }
    state.replaced += 1;
    out += "?";
  }
  return `${out})`;
}

type PdfRgb = readonly [number, number, number];

function parsePdfRgb(value: string, fallback: PdfRgb): PdfRgb {
  const trimmed = value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(trimmed);
  if (hex !== null) {
    const digits = hex[1] ?? "";
    const expand = (pair: string): number => {
      const parsed = Number.parseInt(pair, 16);
      return Number.isFinite(parsed) ? parsed / 255 : 0;
    };
    if (digits.length === 3 || digits.length === 4) {
      return [
        expand(`${digits[0] ?? "0"}${digits[0] ?? "0"}`),
        expand(`${digits[1] ?? "0"}${digits[1] ?? "0"}`),
        expand(`${digits[2] ?? "0"}${digits[2] ?? "0"}`),
      ];
    }
    if (digits.length === 6 || digits.length === 8) {
      return [
        expand(digits.slice(0, 2)),
        expand(digits.slice(2, 4)),
        expand(digits.slice(4, 6)),
      ];
    }
    return fallback;
  }
  const rgb =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.exec(
      trimmed,
    );
  if (rgb === null) {
    return fallback;
  }
  const channel = (raw: string | undefined): number => {
    const parsed = Number(raw ?? "0");
    return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed / 255)) : 0;
  };
  return [channel(rgb[1]), channel(rgb[2]), channel(rgb[3])];
}

function pdfRgbOperator(color: PdfRgb, stroke: boolean): string {
  const op = stroke ? "RG" : "rg";
  return `${formatPdfNumber(color[0])} ${formatPdfNumber(color[1])} ${formatPdfNumber(color[2])} ${op}`;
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

function drawNode(
  sceneNode: CanvasExportSceneNode,
  palette: CanvasExportPalette,
  toX: (x: number) => number,
  toY: (y: number) => number,
  scale: number,
  state: PdfStringState,
): string[] {
  const { node, title, isGroup, lines } = sceneNode;
  const colors = resolveCanvasNodeColors(node, palette);
  const x = toX(node.position.x);
  const yTop = toY(node.position.y);
  const width = node.size.width * scale;
  const height = node.size.height * scale;
  const y = yTop - height;
  const out: string[] = [];
  const motion = readCanvasMotionFrameExtension(node.extensions);
  const hasMotion =
    motion !== null &&
    ((motion.rotation !== undefined && motion.rotation !== 0) ||
      (motion.scale !== undefined && motion.scale !== 1));
  if (hasMotion) {
    const rotationDeg = motion?.rotation ?? 0;
    const motionScale = motion?.scale ?? 1;
    const theta = (-rotationDeg * Math.PI) / 180;
    const cos = Math.cos(theta) * motionScale;
    const sin = Math.sin(theta) * motionScale;
    const cx = toX(node.position.x + node.size.width / 2);
    const cy = toY(node.position.y + node.size.height / 2);
    const a = cos;
    const b = sin;
    const c = -sin;
    const d = cos;
    const e = cx - a * cx - c * cy;
    const f = cy - b * cx - d * cy;
    out.push(
      `q ${formatPdfNumber(a)} ${formatPdfNumber(b)} ${formatPdfNumber(c)} ${formatPdfNumber(d)} ${formatPdfNumber(e)} ${formatPdfNumber(f)} cm`,
    );
  }
  const fill = parsePdfRgb(colors.fill, [1, 1, 1]);
  const stroke = parsePdfRgb(colors.stroke, [0.6, 0.6, 0.6]);
  const text = parsePdfRgb(colors.text, [0, 0, 0]);
  out.push("q");
  out.push(pdfRgbOperator(fill, false));
  out.push(pdfRgbOperator(stroke, true));
  out.push(
    `0 j ${formatPdfNumber(Math.max(0.25, colors.strokeWidth * scale))} w`,
  );
  if (isGroup || sceneNode.placeholder) {
    out.push("[6 4] 0 d");
  }
  out.push(
    `${formatPdfNumber(x)} ${formatPdfNumber(y)} ${formatPdfNumber(width)} ${formatPdfNumber(height)} re B`,
  );
  out.push("Q");
  const titleFontPx = isGroup ? 15 : 14;
  const titleFontSize = Math.max(0.5, titleFontPx * scale);
  const safeTitle = sanitizeCanvasExportText(title, 160);
  out.push(
    `BT /F2 ${formatPdfNumber(titleFontSize)} Tf ${pdfRgbOperator(text, false)} 1 0 0 1 ${formatPdfNumber(toX(node.position.x + 12))} ${formatPdfNumber(toY(node.position.y + 23))} Tm ${pdfLiteralString(safeTitle, state)} Tj ET`,
  );
  if (!isGroup) {
    const fontSizePx = Math.min(14, Math.max(8, colors.fontSize));
    const lineHeightPx = fontSizePx * 1.35;
    const bodyWidth = Math.max(20, node.size.width - 24);
    const availableHeight = Math.max(lineHeightPx, node.size.height - 38);
    const maxLines = Math.max(1, Math.floor(availableHeight / lineHeightPx));
    const wrapped: string[] = [];
    for (const line of lines) {
      const chunks = wrapCanvasExportText(
        line,
        fontSizePx,
        bodyWidth,
        maxLines - wrapped.length,
      );
      wrapped.push(...chunks);
      if (wrapped.length >= maxLines) {
        break;
      }
    }
    const bodyFontSize = Math.max(0.5, fontSizePx * scale);
    for (let index = 0; index < wrapped.length; index += 1) {
      const line = sanitizeCanvasExportText(wrapped[index] ?? "", 240);
      if (line.length === 0) {
        continue;
      }
      const worldY = node.position.y + 42 + index * lineHeightPx;
      if (worldY > node.position.y + node.size.height - 8) {
        break;
      }
      out.push(
        `BT /F1 ${formatPdfNumber(bodyFontSize)} Tf ${pdfRgbOperator(text, false)} 1 0 0 1 ${formatPdfNumber(toX(node.position.x + 12))} ${formatPdfNumber(toY(worldY))} Tm ${pdfLiteralString(line, state)} Tj ET`,
      );
    }
  }
  if (hasMotion) {
    out.push("Q");
  }
  return out;
}

function drawEdge(
  edge: CanvasEdge,
  sourceNode: CanvasNode,
  targetNode: CanvasNode,
  palette: CanvasExportPalette,
  scene: CanvasExportScene,
  includeHiddenLayers: boolean,
  toX: (x: number) => number,
  toY: (y: number) => number,
  scale: number,
  state: PdfStringState,
): string[] | null {
  const layer =
    edge.layerId !== undefined ? scene.layerById.get(edge.layerId) : undefined;
  if (!includeHiddenLayers && layer?.visible === false) {
    return null;
  }
  const layerOpacity = clampCanvasExportOpacity(layer?.opacity ?? 1);
  const edgeOpacity = clampCanvasExportOpacity(
    (edge.style?.opacity ?? 1) * layerOpacity,
  );
  if (edgeOpacity <= 0) {
    return null;
  }
  const motion = readCanvasMotionFrameExtension(edge.extensions);
  const progress =
    motion?.drawProgress !== undefined
      ? clampCanvasExportOpacity(motion.drawProgress)
      : 1;
  if (progress <= 0) {
    return null;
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
  const color = parsePdfRgb(
    resolveExportColor(edge.style?.stroke, palette, palette.edge),
    [0.4, 0.4, 0.4],
  );
  const strokeWidth = Math.max(0.1, edge.style?.strokeWidth ?? 1.4);
  const out: string[] = ["q"];
  out.push(pdfRgbOperator(color, true));
  out.push(`0 j ${formatPdfNumber(Math.max(0.25, strokeWidth * scale))} w`);
  const sx = toX(start.x);
  const sy = toY(start.y);
  const ex = toX(end.x);
  const ey = toY(end.y);
  let tailX = sx;
  let tailY = sy;
  if (String(edge.type) === "step") {
    const midX = (sx + ex) / 2;
    tailX = midX;
    tailY = ey;
    out.push(
      `${formatPdfNumber(sx)} ${formatPdfNumber(sy)} m ${formatPdfNumber(midX)} ${formatPdfNumber(sy)} l ${formatPdfNumber(midX)} ${formatPdfNumber(ey)} l ${formatPdfNumber(ex)} ${formatPdfNumber(ey)} l S`,
    );
  } else if (String(edge.type) === "straight") {
    out.push(
      `${formatPdfNumber(sx)} ${formatPdfNumber(sy)} m ${formatPdfNumber(ex)} ${formatPdfNumber(ey)} l S`,
    );
  } else {
    const midX = (sx + ex) / 2;
    tailX = midX;
    tailY = ey;
    out.push(
      `${formatPdfNumber(sx)} ${formatPdfNumber(sy)} m ${formatPdfNumber(midX)} ${formatPdfNumber(sy)} ${formatPdfNumber(midX)} ${formatPdfNumber(ey)} ${formatPdfNumber(ex)} ${formatPdfNumber(ey)} c S`,
    );
  }
  if (progress >= 1) {
    const dx = ex - tailX;
    const dy = ey - tailY;
    const angle =
      Math.hypot(dx, dy) > 1e-6
        ? Math.atan2(dy, dx)
        : Math.atan2(ey - sy, ex - sx);
    const size = Math.max(2, 9 * scale);
    const leftX = ex - Math.cos(angle - Math.PI / 6) * size;
    const leftY = ey - Math.sin(angle - Math.PI / 6) * size;
    const rightX = ex - Math.cos(angle + Math.PI / 6) * size;
    const rightY = ey - Math.sin(angle + Math.PI / 6) * size;
    out.push(pdfRgbOperator(color, false));
    out.push(
      `${formatPdfNumber(ex)} ${formatPdfNumber(ey)} m ${formatPdfNumber(leftX)} ${formatPdfNumber(leftY)} l ${formatPdfNumber(rightX)} ${formatPdfNumber(rightY)} l h f`,
    );
  }
  if (edge.label !== undefined && edge.label.trim().length > 0) {
    const midX = (sx + ex) / 2;
    const midY = (sy + ey) / 2 + 6 * scale;
    const labelFontSize = Math.max(0.5, 11 * scale);
    out.push(
      `BT /F1 ${formatPdfNumber(labelFontSize)} Tf ${pdfRgbOperator(parsePdfRgb(palette.text, [0, 0, 0]), false)} 1 0 0 1 ${formatPdfNumber(midX)} ${formatPdfNumber(midY)} Tm ${pdfLiteralString(sanitizeCanvasExportText(edge.label, 120), state)} Tj ET`,
    );
  }
  out.push("Q");
  return out;
}

/**
 * Serializes a scoped Canvas document into a deterministic, single-page,
 * script-free PDF 1.7 vector snapshot. Node cards, labels, edges, Ink outline
 * polygons and the optional background are rendered with standard Helvetica
 * fonts and bounded to {@link CANVAS_EXPORT_LIMITS.maxPdfPageDimensionPt} and
 * {@link CANVAS_EXPORT_LIMITS.maxPdfBytes}. Text outside the built-in font
 * encoding is replaced with `?` and reported with an explicit warning.
 *
 * @param context Export adapter context.
 * @returns Deterministic ASCII PDF document text.
 * @throws {CanvasDocumentError} With `EMPTY_CANVAS` or `EXPORT_TOO_LARGE`.
 */
export function serializeCanvasPdfExport(context: CanvasExportAdapterContext): {
  readonly content: string;
} {
  const { document, options } = context;
  const palette = resolveCanvasExportPalette(options.theme);
  const title = resolveCanvasExportTitle(document, options.title);
  const issues = collectNodeExportIssues(context, "pdf");
  if (issues.length > 0) {
    pushUniqueWarning(
      context.warnings,
      "Unsupported or unknown node renderers are rendered as labeled PDF placeholders.",
    );
  }
  pushUniqueWarning(
    context.warnings,
    "PDF export is a static vector snapshot; interactive controls, motion timelines, layer opacity, actor state and editor state are not preserved. Use .kvcanvas for lossless export.",
  );
  if (document.resources.length > 0) {
    pushUniqueWarning(
      context.warnings,
      "PDF export flattens Vault resource bindings, K-5 span metadata and visual anchors into static text.",
    );
  }
  const scene = buildCanvasExportScene(context);
  const background = resolveExportBackground(options.background, palette);
  const maxDimension = CANVAS_EXPORT_LIMITS.maxPdfPageDimensionPt;
  const baseScale = 0.75;
  const requestedWidth = scene.width * baseScale;
  const requestedHeight = scene.height * baseScale;
  let scale = baseScale;
  if (Math.max(requestedWidth, requestedHeight) > maxDimension) {
    scale = maxDimension / Math.max(1, Math.max(scene.width, scene.height));
    pushUniqueWarning(
      context.warnings,
      `PDF export was scaled down to fit the ${maxDimension} pt page dimension limit.`,
    );
  }
  const paper = readCanvasPaperConfig(document.extensions);
  if (paper.layout === "a4" || paper.layout === "letter") {
    const pages = getCanvasPageRects({
      mode: paper.layout,
      pageCount: paper.pageCount,
    });
    const ptScale = 0.75;
    const state: PdfStringState = { replaced: 0 };
    const nodeById = new Map(
      scene.nodes.map((item) => [item.node.id, item.node] as const),
    );
    const bg = background !== null ? parsePdfRgb(background, [1, 1, 1]) : null;
    const pageObjects: string[] = [];
    const pageKids: string[] = [];
    for (const page of pages) {
      const pageWidth = Math.max(1, Math.round(page.width * ptScale));
      const pageHeight = Math.max(1, Math.round(page.height * ptScale));
      const toX = (x: number): number => (x - page.x) * ptScale;
      const toY = (y: number): number => pageHeight - (y - page.y) * ptScale;
      const ops: string[] = [];
      ops.push(
        `q 0 0 ${formatPdfNumber(pageWidth)} ${formatPdfNumber(pageHeight)} re W n`,
      );
      if (bg !== null) {
        ops.push(
          `${pdfRgbOperator(bg, false)} 0 0 ${formatPdfNumber(pageWidth)} ${formatPdfNumber(pageHeight)} re f`,
        );
      }
      for (const edge of document.edges) {
        const sourceNode = nodeById.get(edge.source);
        const targetNode = nodeById.get(edge.target);
        if (sourceNode === undefined || targetNode === undefined) {
          continue;
        }
        const edgeMinY = Math.min(sourceNode.position.y, targetNode.position.y);
        const edgeMaxY = Math.max(
          sourceNode.position.y + sourceNode.size.height,
          targetNode.position.y + targetNode.size.height,
        );
        if (edgeMaxY < page.y || edgeMinY > page.y + page.height) {
          continue;
        }
        const markup = drawEdge(
          edge,
          sourceNode,
          targetNode,
          palette,
          scene,
          options.includeHiddenLayers,
          toX,
          toY,
          ptScale,
          state,
        );
        if (markup !== null) {
          ops.push(...markup);
        }
      }
      for (const sceneNode of scene.nodes) {
        const n = sceneNode.node;
        if (
          n.position.y + n.size.height < page.y ||
          n.position.y > page.y + page.height ||
          n.position.x + n.size.width < page.x ||
          n.position.x > page.x + page.width
        ) {
          continue;
        }
        ops.push(...drawNode(sceneNode, palette, toX, toY, ptScale, state));
      }
      for (const entry of scene.strokes) {
        const b = entry.stroke.bounds;
        if (
          b.maxY < page.y ||
          b.minY > page.y + page.height ||
          b.maxX < page.x ||
          b.minX > page.x + page.width
        ) {
          continue;
        }
        const outline = entry.stroke.outline;
        if (outline.length === 0) {
          continue;
        }
        const color = parsePdfRgb(
          resolveExportColor(entry.stroke.color, palette, palette.text),
          [0, 0, 0],
        );
        const first = outline[0]!;
        ops.push(
          `q ${pdfRgbOperator(color, false)} ${formatPdfNumber(toX(first[0]))} ${formatPdfNumber(toY(first[1]))} m ${outline
            .slice(1)
            .map(
              (point) =>
                `${formatPdfNumber(toX(point[0]))} ${formatPdfNumber(toY(point[1]))} l`,
            )
            .join(" ")} h f Q`,
        );
      }
      ops.push("Q");
      const contentStream = `${ops.join("\n")}\n`;
      const pageObjId = 6 + pageObjects.length;
      const contentObjId = pageObjId + 1;
      pageKids.push(`${pageObjId} 0 R`);
      pageObjects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>`,
      );
      pageObjects.push(
        `<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream`,
      );
    }
    const metadata = buildCanvasExportFidelityMetadata(
      context,
      "pdf",
      "snapshot",
    );
    const objects: string[] = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Kids [${pageKids.join(" ")}] /Count ${pages.length} >>`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
      `<< /Title ${pdfLiteralString(title, state)} /Creator (Kveria Canvas) /Producer (Kveria Canvas PDF Export) /CreationDate (D:19700101000000Z) /ModDate (D:19700101000000Z) /KveriaSourceFormat (.kvcanvas) /KveriaSourceSchemaVersion (${String(metadata.sourceSchemaVersion)}) /KveriaDocumentId ${pdfLiteralString(metadata.sourceDocumentId, state)} /KveriaExportFormat (pdf) /KveriaFidelity (snapshot) >>`,
      ...pageObjects,
    ];
    if (state.replaced > 0) {
      pushUniqueWarning(
        context.warnings,
        `PDF export replaced ${state.replaced} character(s) unsupported by the built-in Helvetica encoding with "?".`,
      );
    }
    let pdf = "%PDF-1.7\n%Kveria\n";
    const offsets: number[] = [];
    for (let index = 0; index < objects.length; index += 1) {
      offsets.push(pdf.length);
      pdf += `${index + 1} 0 obj\n${objects[index] ?? ""}\nendobj\n`;
    }
    const xrefOffset = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) {
      pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    assertCanvasExportTextSize(pdf, CANVAS_EXPORT_LIMITS.maxPdfBytes);
    return { content: pdf };
  }

  const pageWidth = Math.max(
    1,
    Math.min(maxDimension, Math.round(scene.width * scale)),
  );
  const pageHeight = Math.max(
    1,
    Math.min(maxDimension, Math.round(scene.height * scale)),
  );
  const offsetX = scene.padding - scene.bounds.minX;
  const offsetY = scene.padding - scene.bounds.minY;
  const toX = (x: number): number => (x + offsetX) * scale;
  const toY = (y: number): number => pageHeight - (y + offsetY) * scale;
  const state: PdfStringState = { replaced: 0 };
  const ops: string[] = [];
  if (background !== null) {
    const bg = parsePdfRgb(background, [1, 1, 1]);
    ops.push(
      `q ${pdfRgbOperator(bg, false)} 0 0 ${formatPdfNumber(pageWidth)} ${formatPdfNumber(pageHeight)} re f Q`,
    );
  }
  const nodeById = new Map(
    scene.nodes.map((item) => [item.node.id, item.node] as const),
  );
  for (const edge of document.edges) {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    if (sourceNode === undefined || targetNode === undefined) {
      continue;
    }
    const markup = drawEdge(
      edge,
      sourceNode,
      targetNode,
      palette,
      scene,
      options.includeHiddenLayers,
      toX,
      toY,
      scale,
      state,
    );
    if (markup !== null) {
      ops.push(...markup);
    }
  }
  for (const sceneNode of scene.nodes) {
    ops.push(...drawNode(sceneNode, palette, toX, toY, scale, state));
  }
  for (const entry of scene.strokes) {
    const outline = entry.stroke.outline;
    if (outline.length === 0) {
      continue;
    }
    const color = parsePdfRgb(
      resolveExportColor(entry.stroke.color, palette, palette.text),
      [0, 0, 0],
    );
    const first = outline[0]!;
    ops.push(
      `q ${pdfRgbOperator(color, false)} ${formatPdfNumber(toX(first[0]))} ${formatPdfNumber(toY(first[1]))} m ${outline
        .slice(1)
        .map(
          (point) =>
            `${formatPdfNumber(toX(point[0]))} ${formatPdfNumber(toY(point[1]))} l`,
        )
        .join(" ")} h f Q`,
    );
  }
  const contentStream = `${ops.join("\n")}\n`;
  const metadata = buildCanvasExportFidelityMetadata(
    context,
    "pdf",
    "snapshot",
  );
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 5 0 R /F2 7 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Title ${pdfLiteralString(title, state)} /Creator (Kveria Canvas) /Producer (Kveria Canvas PDF Export) /CreationDate (D:19700101000000Z) /ModDate (D:19700101000000Z) /KveriaSourceFormat (.kvcanvas) /KveriaSourceSchemaVersion (${String(metadata.sourceSchemaVersion)}) /KveriaDocumentId ${pdfLiteralString(metadata.sourceDocumentId, state)} /KveriaExportFormat (pdf) /KveriaFidelity (snapshot) >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];
  if (state.replaced > 0) {
    pushUniqueWarning(
      context.warnings,
      `PDF export replaced ${state.replaced} character(s) unsupported by the built-in Helvetica encoding with "?".`,
    );
  }
  let pdf = "%PDF-1.7\n%Kveria\n";
  const offsets: number[] = [];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${objects[index] ?? ""}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  assertCanvasExportTextSize(pdf, CANVAS_EXPORT_LIMITS.maxPdfBytes);
  return { content: pdf };
}
