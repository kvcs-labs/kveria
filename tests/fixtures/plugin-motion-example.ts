/**
 * Example sandboxed plugin motion/generator node contract used by unit tests
 * and browser E2E fixtures. The executor is a pure stateless function shaped
 * like the isolated plugin runtime RPC payload (no DOM/Node/IPC access).
 */
import type { PluginMotionNodeContribution } from "@kveria/plugin-sdk";

/** Example plugin manifest reverse-DNS id. */
export const EXAMPLE_MOTION_PLUGIN_ID = "com.example.motion";

/** Example generator motion node contribution. */
export const EXAMPLE_GENERATOR_MOTION_NODE: PluginMotionNodeContribution = {
  type: "com.example.motion.particles",
  typeVersion: 1,
  label: "Particles",
  description: "Emits deterministic particle note nodes for the current frame.",
  category: "motion",
  icon: "sparkles",
  configSchema: {
    fields: [
      {
        key: "count",
        kind: "integer",
        label: "Count",
        min: 1,
        max: 16,
        defaultValue: 4,
      },
      {
        key: "color",
        kind: "select",
        label: "Color",
        options: [
          { value: "accent", label: "Accent" },
          { value: "muted", label: "Muted" },
        ],
        defaultValue: "accent",
      },
      {
        key: "label",
        kind: "string",
        label: "Label",
        defaultValue: "Particle",
      },
    ],
  },
  defaultConfig: { count: 4, color: "accent", label: "Particle" },
  requiredCapabilities: ["vault:read"],
  role: "generator",
  executor: {
    method: "motion.node.execute",
    timeoutMs: 500,
    maxConcurrency: 2,
    maxPayloadBytes: 32_768,
    maxCallsPerSecond: 30,
    cancelMethod: "motion.node.cancel",
  },
  exportCapabilities: [
    {
      format: "json",
      kind: "semantic",
      serializer: "com.example.particles-json",
    },
  ],
  agentTool: {
    description: "Deterministic particle generator node example.",
    callable: true,
    readOnly: true,
  },
  status: "stable",
};

/** Example behavior-role motion node contribution. */
export const EXAMPLE_BEHAVIOR_MOTION_NODE: PluginMotionNodeContribution = {
  type: "com.example.motion.counter",
  typeVersion: 1,
  label: "Counter",
  description: "Increments bounded counter state on each behavior tick.",
  category: "motion",
  icon: "dot",
  configSchema: {
    fields: [
      {
        key: "step",
        kind: "integer",
        label: "Step",
        min: 1,
        max: 10,
        defaultValue: 1,
      },
    ],
  },
  defaultConfig: { step: 1 },
  requiredCapabilities: [],
  role: "behavior",
  executor: {
    method: "motion.node.execute",
    timeoutMs: 250,
    maxConcurrency: 1,
    maxPayloadBytes: 4096,
    maxCallsPerSecond: 10,
  },
  status: "preview",
};

/** Bounded request shape received by the example motion executor. */
export interface ExampleMotionNodeRequest {
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly mode?: "generator" | "behavior";
  readonly nodeId: string;
  readonly timeMs: number;
  readonly frame: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly seed: number;
  readonly config?: Readonly<Record<string, unknown>>;
  readonly actor?: Readonly<Record<string, unknown>>;
}

/** Bounded generator/behavior response shape returned by the example executor. */
export type ExampleMotionNodeResponse =
  | {
      readonly output: {
        readonly nodes: readonly unknown[];
        readonly edges: readonly unknown[];
        readonly strokes: readonly unknown[];
        readonly tracks?: readonly unknown[];
      };
      readonly usage: { readonly steps: number };
    }
  | {
      readonly state?: Readonly<Record<string, unknown>>;
      readonly action?: Readonly<Record<string, unknown>>;
      readonly events?: readonly {
        readonly name: string;
        readonly payload?: unknown;
      }[];
    };

/**
 * Pure example executor mirroring the sandboxed plugin RPC contract.
 *
 * @param request Bounded motion node request payload.
 * @returns Generator `{ output, usage }` or behavior `{ state, events }`.
 */
export function runExampleMotionNode(
  request: ExampleMotionNodeRequest,
): ExampleMotionNodeResponse {
  if (request.nodeType === EXAMPLE_BEHAVIOR_MOTION_NODE.type) {
    const step =
      typeof request.config?.step === "number" &&
      Number.isInteger(request.config.step) &&
      request.config.step >= 1 &&
      request.config.step <= 10
        ? request.config.step
        : 1;
    const previous =
      typeof request.actor?.state === "object" && request.actor.state !== null
        ? (request.actor.state as Record<string, unknown>)
        : {};
    const count =
      typeof previous.count === "number" && Number.isFinite(previous.count)
        ? previous.count
        : 0;
    return {
      state: { count: count + step },
      events: [{ name: "counter.tick", payload: { count: count + step } }],
    };
  }
  const countRaw = request.config?.count;
  const count =
    typeof countRaw === "number" &&
    Number.isInteger(countRaw) &&
    countRaw >= 1 &&
    countRaw <= 16
      ? countRaw
      : 4;
  const label =
    typeof request.config?.label === "string" &&
    request.config.label.trim().length > 0
      ? request.config.label.trim().slice(0, 32)
      : "Particle";
  const timeSec = request.timeMs / 1000;
  const nodes = [];
  for (let index = 0; index < count; index += 1) {
    const phase = (index / Math.max(1, count)) * Math.PI * 2;
    const angle = phase + timeSec + (request.seed % 7) * 0.1;
    const x = Math.round((420 + Math.cos(angle) * 120) * 100) / 100;
    const y = Math.round((260 + Math.sin(angle) * 80) * 100) / 100;
    nodes.push({
      id: `p${index + 1}`,
      type: "note",
      x,
      y,
      width: 140,
      height: 88,
      title: `${label} ${index + 1}`,
      text: `frame ${request.frame}`,
      data: { particleIndex: index, seed: request.seed },
    });
  }
  return {
    output: { nodes, edges: [], strokes: [], tracks: [] },
    usage: { steps: count },
  };
}

/** Example manifest contributions for the motion plugin. */
export const EXAMPLE_MOTION_CONTRIBUTIONS = {
  motionNodes: [EXAMPLE_GENERATOR_MOTION_NODE, EXAMPLE_BEHAVIOR_MOTION_NODE],
} as const;
