import { CANVAS_DEFAULT_LAYER_IDS, CANVAS_LIMITS } from "./limits.ts";
import type {
  CanvasEdge,
  CanvasNode,
  CanvasPortDefinition,
  CanvasResourceRef,
  CanvasStroke,
  CanvasStrokeAnchor,
  CanvasStrokePoint,
  CanvasStrokeTarget,
} from "./types.ts";
import { CANVAS_NODE_DEFINITIONS } from "./builtin-node-definitions.ts";

let fallbackIdCounter = 0;

/**
 * Generates a deterministic-enough safe id for interactive creation flows.
 * Callers that need deterministic document diffs should pass explicit ids.
 *
 * @param prefix Short lowercase id prefix.
 * @returns Safe id within schema length limits.
 */
export function createCanvasLocalId(prefix: string): string {
  fallbackIdCounter += 1;
  const safePrefix =
    prefix
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 24) || "item";
  const randomPart =
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
      ? (globalThis.crypto.randomUUID().split("-")[0] ?? "0")
      : Math.random().toString(36).slice(2, 10);
  return `${safePrefix}-${fallbackIdCounter.toString(36)}-${randomPart}`
    .slice(0, CANVAS_LIMITS.maxIdLength)
    .replace(/[^A-Za-z0-9._:-]/g, "");
}

/** Options accepted by node builders. */
export interface CanvasCreateNodeOptions {
  readonly id?: string;
  readonly position?: { readonly x: number; readonly y: number };
  readonly width?: number;
  readonly height?: number;
  readonly zIndex?: number;
  readonly layerId?: string;
  readonly parentId?: string;
  readonly ports?: readonly CanvasPortDefinition[];
  readonly style?: CanvasNode["style"];
  readonly title?: string;
  readonly text?: string;
  readonly excerpt?: string;
  readonly reference?: CanvasResourceRef;
  readonly mimeType?: string;
  readonly alt?: string;
  readonly pageIndex?: number;
  readonly anchorId?: string;
  readonly quote?: string;
  readonly citation?: string;
  readonly color?: string;
}

function defaultPortsForType(
  type: keyof typeof CANVAS_NODE_DEFINITIONS,
): readonly CanvasPortDefinition[] {
  return CANVAS_NODE_DEFINITIONS[type].defaultPorts.map((port) => ({
    ...port,
  }));
}

/**
 * Creates a built-in typed Canvas node with definition defaults.
 *
 * @param type Built-in node type.
 * @param options Position/size/data overrides.
 * @returns Complete node ready for `node/add`.
 */
export function createCanvasNode(
  type: keyof typeof CANVAS_NODE_DEFINITIONS,
  options: CanvasCreateNodeOptions = {},
): CanvasNode {
  const definition = CANVAS_NODE_DEFINITIONS[type];
  const data: Record<string, unknown> = {};
  if (options.title !== undefined) {
    data.title = options.title;
  }
  switch (type) {
    case "note":
      data.text = options.text ?? "";
      break;
    case "vault-note":
      if (options.reference !== undefined) {
        data.reference = options.reference;
      }
      if (options.excerpt !== undefined) {
        data.excerpt = options.excerpt;
      }
      break;
    case "file":
      if (options.reference !== undefined) {
        data.reference = options.reference;
      }
      if (options.mimeType !== undefined) {
        data.mimeType = options.mimeType;
      }
      break;
    case "image":
      if (options.reference !== undefined) {
        data.reference = options.reference;
      }
      if (options.alt !== undefined) {
        data.alt = options.alt;
      }
      break;
    case "visual-reference":
      if (options.reference !== undefined) {
        data.reference = options.reference;
      }
      if (options.pageIndex !== undefined) {
        data.pageIndex = options.pageIndex;
      }
      if (options.anchorId !== undefined) {
        data.anchorId = options.anchorId;
      }
      if (options.quote !== undefined) {
        data.quote = options.quote;
      }
      break;
    case "evidence":
      if (options.text !== undefined) {
        data.text = options.text;
      }
      if (options.citation !== undefined) {
        data.citation = options.citation;
      }
      if (options.reference !== undefined) {
        data.reference = options.reference;
      }
      break;
    case "group":
      data.title = options.title ?? "Group";
      if (options.color !== undefined) {
        data.color = options.color;
      }
      break;
  }
  return {
    id: options.id ?? createCanvasLocalId(type),
    type,
    typeVersion: definition.typeVersion,
    position: options.position ?? { x: 80, y: 80 },
    size: {
      width: options.width ?? definition.defaultWidth,
      height: options.height ?? definition.defaultHeight,
    },
    ...(options.zIndex !== undefined ? { zIndex: options.zIndex } : {}),
    ...(options.layerId !== undefined ? { layerId: options.layerId } : {}),
    ...(options.parentId !== undefined ? { parentId: options.parentId } : {}),
    data,
    ports: options.ports ?? defaultPortsForType(type),
    ...(options.style !== undefined ? { style: options.style } : {}),
  };
}

/** Options accepted by edge builders. */
export interface CanvasCreateEdgeOptions {
  readonly id?: string;
  readonly sourcePort?: string;
  readonly targetPort?: string;
  readonly type?: CanvasEdge["type"];
  readonly label?: string;
  readonly dataType?: string;
  readonly layerId?: string;
  readonly style?: CanvasEdge["style"];
}

/** Creates a typed edge between two node ids/ports. */
export function createCanvasEdge(
  source: string,
  target: string,
  options: CanvasCreateEdgeOptions = {},
): CanvasEdge {
  return {
    id: options.id ?? createCanvasLocalId("edge"),
    typeVersion: 1,
    source,
    target,
    ...(options.sourcePort !== undefined
      ? { sourcePort: options.sourcePort }
      : {}),
    ...(options.targetPort !== undefined
      ? { targetPort: options.targetPort }
      : {}),
    type: options.type ?? "default",
    ...(options.label !== undefined ? { label: options.label } : {}),
    ...(options.dataType !== undefined ? { dataType: options.dataType } : {}),
    ...(options.layerId !== undefined ? { layerId: options.layerId } : {}),
    ...(options.style !== undefined ? { style: options.style } : {}),
  };
}

/** Options accepted by Ink stroke builders. */
export interface CanvasCreateStrokeOptions {
  readonly id?: string;
  readonly layerId?: string;
  readonly tool?: CanvasStroke["tool"];
  readonly color?: string;
  readonly width?: number;
  readonly opacity?: number;
  readonly target?: CanvasStrokeTarget;
  readonly anchor?: CanvasStrokeAnchor;
  readonly extensions?: CanvasStroke["extensions"];
}

/** Creates a persisted vector Ink stroke from raw world points. */
export function createCanvasStroke(
  points: readonly CanvasStrokePoint[],
  options: CanvasCreateStrokeOptions = {},
): CanvasStroke {
  const tool = options.tool ?? "pen";
  return {
    id: options.id ?? createCanvasLocalId("ink"),
    layerId: options.layerId ?? CANVAS_DEFAULT_LAYER_IDS.default,
    tool,
    points,
    color: options.color ?? "#141820",
    width: options.width ?? (tool === "highlighter" ? 14 : 2),
    opacity: options.opacity ?? (tool === "highlighter" ? 0.35 : 1),
    ...(options.target !== undefined ? { target: options.target } : {}),
    ...(options.anchor !== undefined ? { anchor: options.anchor } : {}),
    ...(options.extensions !== undefined
      ? { extensions: options.extensions }
      : {}),
  };
}
