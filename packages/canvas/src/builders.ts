import {
  CANVAS_ACTOR_EXTENSION_KEY,
  CANVAS_BEHAVIOR_DSL_LANGUAGE,
  CANVAS_DEFAULT_LAYER_IDS,
  CANVAS_LIMITS,
} from "./limits.ts";
import type {
  CanvasActorAction,
  CanvasActorBehavior,
  CanvasActorConfig,
  CanvasActorControl,
  CanvasActorDslBehavior,
  CanvasActorLifecycle,
  CanvasActorPluginBehavior,
  CanvasActorWorldConfig,
  CanvasEdge,
  CanvasExtensionBag,
  CanvasGeneratorData,
  CanvasJsonValue,
  CanvasMotionTrack,
  CanvasNode,
  CanvasPortDefinition,
  CanvasResourceRef,
  CanvasStroke,
  CanvasStrokeAnchor,
  CanvasStrokePoint,
  CanvasStrokeTarget,
  CanvasTimeline,
  CanvasTimelineMarker,
} from "./types.ts";
import { CANVAS_NODE_DEFINITIONS } from "./builtin-node-definitions.ts";
import { CANVAS_MOTION_DSL_LANGUAGE } from "./generator-dsl.ts";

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
  readonly latex?: string;
  readonly displayMode?: boolean;
  readonly color?: string;
  readonly generator?: CanvasCreateGeneratorDataOptions;
  /** Optional actor config attached as `extensions["kveria.actor"]`. */
  readonly actor?: CanvasActorConfig;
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
    case "math":
      data.title = options.title ?? "Math";
      data.latex = options.latex ?? "";
      data.displayMode = options.displayMode ?? true;
      break;
    case "group":
      data.title = options.title ?? "Group";
      if (options.color !== undefined) {
        data.color = options.color;
      }
      break;
    case "generator":
      Object.assign(
        data,
        createCanvasGeneratorData({
          ...(options.generator ?? {}),
          ...(options.title !== undefined ? { title: options.title } : {}),
        }),
      );
      break;
    case "control":
      data.title = options.title ?? "Control";
      data.text = options.text ?? "";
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
    ...(options.actor !== undefined
      ? {
          extensions: {
            [CANVAS_ACTOR_EXTENSION_KEY]: options.actor,
          } as unknown as CanvasExtensionBag,
        }
      : {}),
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

/** Options accepted by {@link createCanvasTimeline}. */
export interface CanvasCreateTimelineOptions {
  readonly fps?: number;
  readonly durationMs?: number;
  readonly loop?: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly background?: string;
  readonly tracks?: readonly CanvasMotionTrack[];
  readonly markers?: readonly CanvasTimelineMarker[];
  readonly extensions?: CanvasExtensionBag;
}

/**
 * Creates a schema-v1 Canvas motion timeline with deterministic defaults.
 *
 * @param options Optional timeline overrides.
 * @returns Timeline descriptor ready for `timeline/replace` or document insertion.
 */
export function createCanvasTimeline(
  options: CanvasCreateTimelineOptions = {},
): CanvasTimeline {
  return {
    schemaVersion: 1,
    fps: options.fps ?? 30,
    durationMs: options.durationMs ?? 5000,
    loop: options.loop ?? false,
    ...(options.width !== undefined ? { width: options.width } : {}),
    ...(options.height !== undefined ? { height: options.height } : {}),
    ...(options.background !== undefined
      ? { background: options.background }
      : {}),
    tracks: [...(options.tracks ?? [])],
    ...(options.markers !== undefined ? { markers: [...options.markers] } : {}),
    ...(options.extensions !== undefined
      ? { extensions: options.extensions }
      : {}),
  };
}

/** Options accepted by {@link createCanvasGeneratorData}. */
export interface CanvasCreateGeneratorDataOptions {
  readonly title?: string;
  readonly engine?: "dsl" | "plugin";
  readonly language?: typeof CANVAS_MOTION_DSL_LANGUAGE;
  readonly program?: string;
  readonly mode?: "live" | "bake";
  readonly seed?: number;
  readonly pluginId?: string;
  readonly nodeType?: string;
  readonly typeVersion?: number;
  readonly config?: Readonly<Record<string, unknown>>;
}

/**
 * Creates typed generator node data with deterministic defaults.
 *
 * @param options Optional generator data overrides.
 * @returns Generator node data record.
 */
export function createCanvasGeneratorData(
  options: CanvasCreateGeneratorDataOptions = {},
): CanvasGeneratorData {
  const engine = options.engine ?? "dsl";
  const base = {
    title: options.title ?? "Generator",
    engine,
    mode: options.mode ?? ("live" as const),
    seed: options.seed ?? 1,
  };
  if (engine === "dsl") {
    return {
      ...base,
      engine,
      language: options.language ?? CANVAS_MOTION_DSL_LANGUAGE,
      program: options.program ?? "",
    };
  }
  return {
    ...base,
    engine,
    ...(options.pluginId !== undefined ? { pluginId: options.pluginId } : {}),
    ...(options.nodeType !== undefined ? { nodeType: options.nodeType } : {}),
    typeVersion: options.typeVersion ?? 1,
    config: { ...(options.config ?? {}) },
  };
}

/** Options accepted by {@link createCanvasActorWorldConfig}. */
export interface CanvasCreateActorWorldConfigOptions {
  /** Fixed tick rate (`1..60`). */
  readonly tickRate?: number;
  /** Initial world variables keyed by safe identifier names. */
  readonly variables?: Readonly<Record<string, CanvasJsonValue>>;
  /** Maximum actions processed per tick (`1..128`). */
  readonly maxActionsPerTick?: number;
  /** Maximum events delivered per tick (`1..128`). */
  readonly maxEventsPerTick?: number;
}

/**
 * Creates a top-level actor world extension config with optional fields.
 *
 * @param options Optional world settings.
 * @returns Schema-v1 actor world config ready for `actor-world/set`.
 */
export function createCanvasActorWorldConfig(
  options: CanvasCreateActorWorldConfigOptions = {},
): CanvasActorWorldConfig {
  return {
    schemaVersion: 1,
    ...(options.tickRate !== undefined ? { tickRate: options.tickRate } : {}),
    ...(options.variables !== undefined
      ? { variables: { ...options.variables } }
      : {}),
    ...(options.maxActionsPerTick !== undefined
      ? { maxActionsPerTick: options.maxActionsPerTick }
      : {}),
    ...(options.maxEventsPerTick !== undefined
      ? { maxEventsPerTick: options.maxEventsPerTick }
      : {}),
  };
}

/** Options accepted by {@link createCanvasActorDslBehavior}. */
export interface CanvasCreateActorDslBehaviorOptions {
  /** Optional explicit DSL language (defaults to `kveria-behavior-dsl`). */
  readonly language?: typeof CANVAS_BEHAVIOR_DSL_LANGUAGE;
  /** Optional deterministic PRNG seed. */
  readonly seed?: number;
}

/**
 * Creates a DSL actor behavior descriptor.
 *
 * @param program Behavior DSL source program.
 * @param options Optional language/seed overrides.
 * @returns DSL behavior descriptor.
 */
export function createCanvasActorDslBehavior(
  program: string,
  options: CanvasCreateActorDslBehaviorOptions = {},
): CanvasActorDslBehavior {
  return {
    engine: "dsl",
    language: options.language ?? CANVAS_BEHAVIOR_DSL_LANGUAGE,
    program,
    ...(options.seed !== undefined ? { seed: options.seed } : {}),
  };
}

/** Options accepted by {@link createCanvasActorPluginBehavior}. */
export interface CanvasCreateActorPluginBehaviorOptions {
  /** Safe plugin identifier. */
  readonly pluginId: string;
  /** Safe plugin motion node type token. */
  readonly nodeType: string;
  /** Positive plugin motion node type version (defaults to 1). */
  readonly typeVersion?: number;
  /** Optional bounded safe JSON plugin config object. */
  readonly config?: Readonly<Record<string, CanvasJsonValue>>;
  /** Optional deterministic PRNG seed. */
  readonly seed?: number;
}

/**
 * Creates a plugin-backed actor behavior descriptor.
 *
 * @param options Plugin behavior descriptor fields.
 * @returns Plugin behavior descriptor.
 */
export function createCanvasActorPluginBehavior(
  options: CanvasCreateActorPluginBehaviorOptions,
): CanvasActorPluginBehavior {
  return {
    engine: "plugin",
    pluginId: options.pluginId,
    nodeType: options.nodeType,
    typeVersion: options.typeVersion ?? 1,
    ...(options.config !== undefined ? { config: { ...options.config } } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {}),
  };
}

/** Options accepted by {@link createCanvasActorControl}. */
export interface CanvasCreateActorControlOptions {
  /** Unique control identifier within the node. */
  readonly id: string;
  /** Bounded safe display label. */
  readonly label: string;
  /** Control presentation kind (defaults to `"button"`). */
  readonly kind?: "button" | "toggle";
  /** Declarative action dispatched by the control. */
  readonly action: CanvasActorAction;
  /** Optional world variable name reflecting toggle active state. */
  readonly stateVariable?: string;
}

/**
 * Creates an actor node control descriptor.
 *
 * @param options Control fields.
 * @returns Control descriptor.
 */
export function createCanvasActorControl(
  options: CanvasCreateActorControlOptions,
): CanvasActorControl {
  return {
    id: options.id,
    label: options.label,
    ...(options.kind !== undefined ? { kind: options.kind } : {}),
    action: options.action,
    ...(options.stateVariable !== undefined
      ? { stateVariable: options.stateVariable }
      : {}),
  };
}

/** Options accepted by {@link createCanvasActorConfig}. */
export interface CanvasCreateActorConfigOptions {
  /** Whether the actor is enabled (defaults to true when omitted). */
  readonly enabled?: boolean;
  /** Optional actor tags. */
  readonly tags?: readonly string[];
  /** Optional initial per-actor state object. */
  readonly state?: Readonly<Record<string, CanvasJsonValue>>;
  /** Optional deterministic lifecycle window. */
  readonly lifecycle?: CanvasActorLifecycle;
  /** Optional behavior descriptor. */
  readonly behavior?: CanvasActorBehavior;
  /** Optional interactive controls. */
  readonly controls?: readonly CanvasActorControl[];
}

/**
 * Creates a node actor config extension with optional fields.
 *
 * @param options Optional actor settings.
 * @returns Schema-v1 actor config ready for `actor/set`.
 */
export function createCanvasActorConfig(
  options: CanvasCreateActorConfigOptions = {},
): CanvasActorConfig {
  return {
    schemaVersion: 1,
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
    ...(options.tags !== undefined ? { tags: [...options.tags] } : {}),
    ...(options.state !== undefined ? { state: { ...options.state } } : {}),
    ...(options.lifecycle !== undefined
      ? { lifecycle: { ...options.lifecycle } }
      : {}),
    ...(options.behavior !== undefined ? { behavior: options.behavior } : {}),
    ...(options.controls !== undefined
      ? { controls: [...options.controls] }
      : {}),
  };
}
