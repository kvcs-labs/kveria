import { computePersistedStrokeOutline } from "./stroke-outline.ts";
import { readCanvasMotionFrameExtension } from "./motion.ts";
import { computePartialStrokeOutline } from "./motion-render.ts";
import type {
  CanvasBounds,
  CanvasDocument,
  CanvasStroke,
  CanvasStrokePoint,
  CanvasVectorStrokeExport,
} from "./types.ts";
import {
  buildVectorStrokeExport,
  validateCanvasDocument,
} from "./validation.ts";
import { serializeCanvasDocument } from "./migrations.ts";

/** Options accepted by {@link exportCanvasInkStrokes}. */
export interface CanvasInkExportOptions {
  /** Include strokes from hidden layers. Defaults to `true`. */
  readonly includeHiddenLayers?: boolean;
  /** Include strokes from locked layers. Defaults to `true`. */
  readonly includeLockedLayers?: boolean;
  /** Optional explicit layer filter. */
  readonly layerIds?: readonly string[];
  /** Optional stroke id filter. */
  readonly strokeIds?: readonly string[];
  /**
   * When true, honor derived `extensions["kveria.motionFrame"]` draw
   * progress by computing partial outlines for animated exports.
   */
  readonly respectMotionFrame?: boolean;
}

/**
 * Produces lossless vector stroke representations for future SVG/PNG/HTML
 * export adapters. Raw stored points are preserved alongside deterministically
 * regenerated outlines and bounds.
 *
 * Time complexity: `O(S * N)` for `S` strokes and `N` points per stroke.
 * Space complexity: `O(S * N)` for the exported outline payload.
 *
 * @param document Canvas document to export.
 * @param options Optional layer/stroke filters.
 * @returns Vector stroke records including raw points and outline polygons.
 */
export function exportCanvasInkStrokes(
  document: CanvasDocument,
  options: CanvasInkExportOptions = {},
): readonly CanvasVectorStrokeExport[] {
  const layerById = new Map(
    document.layers.map((layer) => [layer.id, layer] as const),
  );
  const layerFilter =
    options.layerIds !== undefined ? new Set(options.layerIds) : null;
  const strokeFilter =
    options.strokeIds !== undefined ? new Set(options.strokeIds) : null;
  const out: CanvasVectorStrokeExport[] = [];
  for (const stroke of document.strokes) {
    if (strokeFilter !== null && !strokeFilter.has(stroke.id)) {
      continue;
    }
    if (layerFilter !== null && !layerFilter.has(stroke.layerId)) {
      continue;
    }
    const layer = layerById.get(stroke.layerId);
    if (options.includeHiddenLayers === false && layer?.visible === false) {
      continue;
    }
    if (options.includeLockedLayers === false && layer?.locked === true) {
      continue;
    }
    const motionFrame = options.respectMotionFrame
      ? readCanvasMotionFrameExtension(stroke.extensions)
      : null;
    const outlined =
      motionFrame?.drawProgress !== undefined && motionFrame.drawProgress < 1
        ? computePartialStrokeOutline(stroke, motionFrame.drawProgress)
        : computePersistedStrokeOutline(stroke);
    out.push(
      buildVectorStrokeExport(stroke, outlined.outline, outlined.bounds),
    );
  }
  return out;
}

/** Host-facing export contract for Canvas panels and future adapters. */
export interface CanvasExportHooks {
  /** Returns the current immutable document snapshot. */
  readonly getDocument: () => CanvasDocument;
  /** Serializes the current document deterministically. */
  readonly serialize: () => string;
  /** Returns vector stroke representations for export. */
  readonly getVectorStrokes: (
    options?: CanvasInkExportOptions,
  ) => readonly CanvasVectorStrokeExport[];
}

/**
 * Creates export hooks bound to a document or dynamic document getter.
 *
 * @param source Document snapshot or getter returning current document.
 * @returns Export hooks ready for future export adapters.
 */
export function createCanvasExportHooks(
  source: CanvasDocument | (() => CanvasDocument),
): CanvasExportHooks {
  const getDocument = typeof source === "function" ? source : () => source;
  return {
    getDocument,
    serialize: () => {
      const document = getDocument();
      const validation = validateCanvasDocument(document);
      if (!validation.valid || validation.document === null) {
        throw new Error(
          `Cannot serialize invalid Canvas document: ${validation.errors[0] ?? "validation failed"}`,
        );
      }
      return serializeCanvasDocument(validation.document);
    },
    getVectorStrokes: (options) =>
      exportCanvasInkStrokes(getDocument(), options),
  };
}

/** Deterministic high-level annotation shapes Agents may request. */
export type CanvasAgentAnnotationShape =
  | "freehand"
  | "circle"
  | "box"
  | "arrow"
  | "underline"
  | "highlight"
  | "text-stamp";

/** Structured Agent annotation request (no executable content). */
export interface CanvasAgentAnnotationRequest {
  /** Annotation geometry kind. */
  readonly shape: CanvasAgentAnnotationShape;
  /** Optional explicit stroke/operation identifier. */
  readonly id?: string;
  /** Target layer id; defaults to document default layer. */
  readonly layerId?: string;
  /** World-space points for freehand/freeform shapes. */
  readonly points?: readonly CanvasStrokePoint[];
  /** Optional bounding box for circle/box/arrow/underline/text-stamp geometry. */
  readonly box?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  /** Tool used for generated ink geometry. Defaults to pen. */
  readonly tool?: CanvasStroke["tool"];
  /** Safe allowlisted color. Defaults to `#1f53b8`. */
  readonly color?: string;
  /** Stroke width in world pixels. Defaults to 3. */
  readonly width?: number;
  /** Stroke opacity in `[0, 1]`. Defaults to `1`. */
  readonly opacity?: number;
  /** Optional non-executable text label metadata stored on extensions. */
  readonly label?: string;
  /** Optional annotation target metadata. */
  readonly target?: CanvasStroke["target"];
}

/** Result of generating deterministic Agent annotation commands. */
export interface CanvasAgentAnnotationPlan {
  /** Deterministic strokes to add via `ink/add` commands. */
  readonly strokes: readonly CanvasStroke[];
  /** Corresponding commands in deterministic order. */
  readonly commands: readonly {
    readonly type: "ink/add";
    readonly stroke: CanvasStroke;
  }[];
}

function circlePoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  steps = 32,
): CanvasStrokePoint[] {
  const points: CanvasStrokePoint[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2;
    points.push([
      Math.round((cx + Math.cos(angle) * rx) * 1000) / 1000,
      Math.round((cy + Math.sin(angle) * ry) * 1000) / 1000,
    ]);
  }
  return points;
}

function arrowPoints(box: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}): CanvasStrokePoint[] {
  const startX = box.x;
  const startY = box.y + box.height;
  const endX = box.x + box.width;
  const endY = box.y;
  const angle = Math.atan2(endY - startY, endX - startX);
  const headLength = Math.min(
    18,
    Math.max(8, Math.hypot(box.width, box.height) * 0.2),
  );
  const leftX = endX - Math.cos(angle - Math.PI / 6) * headLength;
  const leftY = endY - Math.sin(angle - Math.PI / 6) * headLength;
  const rightX = endX - Math.cos(angle + Math.PI / 6) * headLength;
  const rightY = endY - Math.sin(angle + Math.PI / 6) * headLength;
  const round = (value: number): number => Math.round(value * 1000) / 1000;
  return [
    [round(startX), round(startY)],
    [round(endX), round(endY)],
    [round(leftX), round(leftY)],
    [round(endX), round(endY)],
    [round(rightX), round(rightY)],
  ];
}

/**
 * Compiles a high-level structured Agent annotation request into deterministic
 * Ink stroke commands. Only safe data/vector geometry is accepted; there is no
 * executable HTML, script or arbitrary code path.
 *
 * @param request Structured annotation request.
 * @param document Current document (used for default layer resolution).
 * @returns Deterministic stroke plan and ready-to-apply `ink/add` commands.
 */
export function buildCanvasAgentAnnotationPlan(
  request: CanvasAgentAnnotationRequest,
  document: CanvasDocument,
): CanvasAgentAnnotationPlan {
  const defaultLayerId =
    document.layers.find((layer) => layer.kind === "default")?.id ??
    document.layers[0]?.id ??
    "layer-default";
  const layerId = request.layerId ?? defaultLayerId;
  let points: readonly CanvasStrokePoint[];
  switch (request.shape) {
    case "freehand":
      points = request.points ?? [];
      break;
    case "circle": {
      const box = request.box;
      if (box === undefined) {
        throw new Error("circle annotation requires a box.");
      }
      points = circlePoints(
        box.x + box.width / 2,
        box.y + box.height / 2,
        Math.max(1, box.width / 2),
        Math.max(1, box.height / 2),
      );
      break;
    }
    case "box": {
      const box = request.box;
      if (box === undefined) {
        throw new Error("box annotation requires a box.");
      }
      points = [
        [box.x, box.y],
        [box.x + box.width, box.y],
        [box.x + box.width, box.y + box.height],
        [box.x, box.y + box.height],
        [box.x, box.y],
      ];
      break;
    }
    case "arrow": {
      const box = request.box;
      if (box === undefined) {
        throw new Error("arrow annotation requires a box.");
      }
      points = arrowPoints(box);
      break;
    }
    case "underline": {
      const box = request.box;
      if (box === undefined) {
        throw new Error("underline annotation requires a box.");
      }
      points = [
        [box.x, box.y + box.height],
        [box.x + box.width, box.y + box.height],
      ];
      break;
    }
    case "highlight": {
      const box = request.box;
      if (box === undefined) {
        throw new Error("highlight annotation requires a box.");
      }
      const midY = box.y + box.height / 2;
      points = [
        [box.x, midY],
        [box.x + box.width, midY],
      ];
      break;
    }
    case "text-stamp": {
      const box = request.box;
      if (box === undefined) {
        throw new Error("text-stamp annotation requires a box.");
      }
      points = [
        [box.x, box.y],
        [box.x + box.width, box.y],
        [box.x + box.width, box.y + box.height],
        [box.x, box.y + box.height],
        [box.x, box.y],
      ];
      break;
    }
    default: {
      const exhaustive: never = request.shape;
      throw new Error(`Unsupported annotation shape: ${String(exhaustive)}`);
    }
  }
  const id = request.id ?? `agent-ink-${document.strokes.length + 1}`;
  const stroke: CanvasStroke = {
    id,
    layerId,
    tool: request.tool ?? "pen",
    points,
    color: request.color ?? "#1f53b8",
    width: request.width ?? 3,
    opacity: request.opacity ?? 1,
    ...(request.target !== undefined ? { target: request.target } : {}),
    ...(request.label !== undefined
      ? {
          extensions: {
            "kveria.agent": {
              label: request.label.slice(0, 512),
              shape: request.shape,
            },
          },
        }
      : { extensions: { "kveria.agent": { shape: request.shape } } }),
  };
  const plan: CanvasAgentAnnotationPlan = {
    strokes: [stroke],
    commands: [{ type: "ink/add", stroke }],
  };
  return plan;
}

/** Re-export type used by export adapters. */
export type { CanvasBounds, CanvasStrokePoint };
