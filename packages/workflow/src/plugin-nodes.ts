import { WorkflowError } from "./errors.ts";
import { isPlainWorkflowRecord } from "./json.ts";
import { mergeWorkflowNodeTypeRegistries } from "./registry.ts";
import type {
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowNodeCategory,
  WorkflowNodeConfigField,
  WorkflowNodeConfigFieldKind,
  WorkflowNodeExecutorContext,
  WorkflowNodeTypeRegistration,
  WorkflowNodeTypeRegistry,
  WorkflowPortDefinition,
  WorkflowUsage,
} from "./types.ts";
import { assertSafeWorkflowJsonValue } from "./variables.ts";

/** Structural port descriptor matching `PluginHostWorkflowNodePortContribution`. */
export interface WorkflowPluginNodePort {
  readonly id: string;
  readonly direction: "input" | "output";
  readonly dataType: string;
  readonly label?: string;
  readonly required?: boolean;
  readonly multiple?: boolean;
  readonly description?: string;
}

/** Structural config field descriptor matching plugin-host contributions. */
export interface WorkflowPluginNodeConfigField {
  readonly key: string;
  readonly kind:
    "string" | "text" | "number" | "integer" | "boolean" | "select" | "json";
  readonly label: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly defaultValue?: WorkflowJsonValue;
  readonly options?: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly min?: number;
  readonly max?: number;
  readonly placeholder?: string;
}

/** Structural executor descriptor matching plugin-host workflow nodes. */
export interface WorkflowPluginNodeExecutor {
  readonly method: string;
  readonly timeoutMs?: number;
  readonly maxConcurrency?: number;
  readonly maxPayloadBytes?: number;
  readonly maxCallsPerRun?: number;
  readonly cancelMethod?: string;
}

/** Structural plugin workflow node descriptor matching active plugin catalog entries. */
export interface WorkflowPluginNodeContribution {
  readonly type: string;
  readonly typeVersion: number;
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  readonly icon?: string;
  readonly ports: readonly WorkflowPluginNodePort[];
  readonly configSchema: {
    readonly fields: readonly WorkflowPluginNodeConfigField[];
  };
  readonly defaultConfig?: Readonly<Record<string, WorkflowJsonValue>>;
  readonly requiredCapabilities: readonly string[];
  readonly requiresApproval?: boolean;
  readonly executor: WorkflowPluginNodeExecutor;
  readonly exportCapabilities: readonly {
    readonly format: string;
    readonly kind: string;
    readonly serializer?: string;
  }[];
  readonly agentTool?: {
    readonly description?: string;
    readonly callable?: boolean;
    readonly readOnly?: boolean;
  };
  readonly triggers?: {
    readonly manual?: boolean;
    readonly agent?: boolean;
    readonly mcp?: boolean;
    readonly cli?: boolean;
    readonly schedule?: boolean;
    readonly "file-watch"?: boolean;
    readonly webhook?: boolean;
  };
  readonly status?: "stable" | "preview" | "deprecated";
}

/** Active plugin workflow node catalog entry consumed by the registry builder. */
export interface WorkflowPluginNodeCatalogEntry {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly node: WorkflowPluginNodeContribution;
  readonly grantedCapabilities: readonly string[];
  readonly allowedSourceRefIds?: readonly string[];
}

/** Normalized execution result returned by a plugin workflow node bridge. */
export interface WorkflowPluginNodeInvocationResult {
  readonly output: unknown;
  readonly usage?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly totalTokens?: number;
    readonly costUsd?: number;
  };
}

/** Invoker contract implemented by the sandboxed plugin-host executor bridge. */
export type WorkflowPluginNodeInvoker = (request: {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly runId: string;
  readonly nodeId: string;
  readonly attempt: number;
  readonly config: Readonly<Record<string, unknown>>;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly signal: AbortSignal;
  readonly approvedCapabilities?: readonly string[];
  readonly approvalGranted?: boolean;
  readonly timeoutMs?: number;
}) => Promise<WorkflowPluginNodeInvocationResult>;

const PLUGIN_CAPABILITY_TO_WORKFLOW_CAPABILITY: Readonly<
  Record<string, string>
> = {
  "vault:read": "vault.read",
  "vault:write": "vault.write",
  "llm:complete": "llm",
  "llm:embed": "llm",
  "network:outbound": "network.outbound",
  "process:spawn": "process.spawn",
  "pty:spawn": "process.spawn",
  "ui:panel": "ui.panel",
  "ui:theme": "ui.theme",
};

const FIELD_KIND_TO_WORKFLOW: Readonly<
  Record<WorkflowPluginNodeConfigField["kind"], WorkflowNodeConfigFieldKind>
> = {
  string: "string",
  text: "text",
  number: "number",
  integer: "integer",
  boolean: "boolean",
  select: "select",
  json: "json",
};

function mapCategory(raw: string | undefined): WorkflowNodeCategory {
  if (
    raw === "control" ||
    raw === "ai" ||
    raw === "data" ||
    raw === "vault" ||
    raw === "canvas" ||
    raw === "integration" ||
    raw === "export" ||
    raw === "test"
  ) {
    return raw;
  }
  return "custom";
}

function mapPorts(
  ports: readonly WorkflowPluginNodePort[],
): readonly WorkflowPortDefinition[] {
  return ports.map((port) => ({
    id: port.id,
    direction: port.direction,
    dataType: port.dataType,
    ...(port.label !== undefined ? { label: port.label } : {}),
    ...(port.required === true ? { required: true } : {}),
    ...(port.multiple === true ? { multiple: true } : {}),
  }));
}

function mapConfigSchema(fields: readonly WorkflowPluginNodeConfigField[]): {
  readonly fields: readonly WorkflowNodeConfigField[];
} {
  return {
    fields: fields.map((field) => ({
      key: field.key,
      kind: FIELD_KIND_TO_WORKFLOW[field.kind],
      label: field.label,
      ...(field.description !== undefined
        ? { description: field.description }
        : {}),
      ...(field.required === true ? { required: true } : {}),
      ...(field.defaultValue !== undefined
        ? { defaultValue: field.defaultValue }
        : {}),
      ...(field.options !== undefined
        ? {
            options: field.options.map((option) => ({
              value: option.value,
              label: option.label,
            })),
          }
        : {}),
      ...(field.min !== undefined ? { min: field.min } : {}),
      ...(field.max !== undefined ? { max: field.max } : {}),
      ...(field.placeholder !== undefined
        ? { placeholder: field.placeholder }
        : {}),
    })),
  };
}

function pluginErrorToWorkflowError(
  error: unknown,
  context: WorkflowNodeExecutorContext,
): WorkflowError {
  if (error instanceof WorkflowError) {
    return error;
  }
  const record =
    typeof error === "object" && error !== null
      ? (error as Record<string, unknown>)
      : {};
  const rawCode = typeof record.code === "string" ? record.code : "";
  const message =
    error instanceof Error ? error.message : "Plugin workflow node failed.";
  const mapCode = (
    code: string,
  ):
    | "CAPABILITY_DENIED"
    | "APPROVAL_REQUIRED"
    | "TIMEOUT"
    | "CANCELLED"
    | "LIMIT_EXCEEDED"
    | "NODE_FAILED" => {
    switch (code) {
      case "CAPABILITY_DENIED":
      case "NETWORK_NOT_ALLOWED":
        return "CAPABILITY_DENIED";
      case "CAPABILITY_APPROVAL_REQUIRED":
        return "APPROVAL_REQUIRED";
      case "RUNTIME_TIMEOUT":
        return "TIMEOUT";
      case "CANCELLED":
      case "HOST_DISPOSED":
        return "CANCELLED";
      case "LIMIT_EXCEEDED":
      case "PAYLOAD_TOO_LARGE":
        return "LIMIT_EXCEEDED";
      default:
        return "NODE_FAILED";
    }
  };
  return new WorkflowError(mapCode(rawCode), message, [], {
    nodeId: context.nodeId,
    retryable: false,
    ...(Object.keys(record).length > 0
      ? { details: { pluginCode: rawCode || "PLUGIN_NODE_FAILED" } }
      : {}),
    cause: error,
  });
}

function validateConfigAgainstSchema(
  contribution: WorkflowPluginNodeContribution,
  config: WorkflowJsonObject,
  nodeId: string,
): WorkflowJsonObject {
  const knownKeys = new Set(
    contribution.configSchema.fields.map((field) => field.key),
  );
  for (const key of Object.keys(config)) {
    if (knownKeys.size > 0 && !knownKeys.has(key)) {
      throw new WorkflowError(
        "INVALID_CONFIG",
        `Plugin node "${contribution.type}" config contains unknown field "${key}".`,
        [],
        { nodeId, retryable: false },
      );
    }
  }
  for (const field of contribution.configSchema.fields) {
    const value = config[field.key];
    if (value === undefined) {
      if (field.required === true && field.defaultValue === undefined) {
        throw new WorkflowError(
          "INVALID_CONFIG",
          `Plugin node "${contribution.type}" requires config field "${field.key}".`,
          [],
          { nodeId, retryable: false },
        );
      }
      continue;
    }
    const fail = (expected: string): never => {
      throw new WorkflowError(
        "INVALID_CONFIG",
        `Plugin node "${contribution.type}" config.${field.key} must be ${expected}.`,
        [],
        { nodeId, retryable: false },
      );
    };
    switch (field.kind) {
      case "string":
      case "text":
        if (typeof value !== "string") {
          fail("a string");
        }
        break;
      case "number":
      case "integer":
        if (
          typeof value !== "number" ||
          !Number.isFinite(value) ||
          (field.kind === "integer" && !Number.isInteger(value))
        ) {
          fail(field.kind === "integer" ? "an integer" : "a number");
        }
        const numericValue = value as number;
        if (field.min !== undefined && numericValue < field.min) {
          fail(`>= ${field.min}`);
        }
        if (field.max !== undefined && numericValue > field.max) {
          fail(`<= ${field.max}`);
        }
        break;
      case "boolean":
        if (typeof value !== "boolean") {
          fail("a boolean");
        }
        break;
      case "select":
        if (
          typeof value !== "string" ||
          (field.options !== undefined &&
            field.options.length > 0 &&
            !field.options.some((option) => option.value === value))
        ) {
          fail("a declared select option");
        }
        break;
      case "json":
        assertSafeWorkflowJsonValue(value, {
          path: `config.${field.key}`,
        });
        break;
    }
  }
  const merged: Record<string, WorkflowJsonValue> = {
    ...(contribution.defaultConfig ?? {}),
    ...config,
  };
  const unknownAfterMerge = Object.keys(merged).filter(
    (key) => knownKeys.size > 0 && !knownKeys.has(key),
  );
  if (unknownAfterMerge.length > 0) {
    throw new WorkflowError(
      "INVALID_CONFIG",
      `Plugin node "${contribution.type}" defaultConfig contains undeclared field "${unknownAfterMerge[0]}".`,
      [],
      { nodeId, retryable: false },
    );
  }
  return merged;
}

function normalizeUsage(
  raw: WorkflowPluginNodeInvocationResult["usage"],
  nodeId: string,
): Partial<WorkflowUsage> | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const inputTokens = raw.inputTokens ?? 0;
  const outputTokens = raw.outputTokens ?? 0;
  const totalTokens = raw.totalTokens ?? inputTokens + outputTokens;
  const costUsd = raw.costUsd ?? 0;
  for (const value of [inputTokens, outputTokens, totalTokens]) {
    if (!Number.isInteger(value) || value < 0) {
      throw new WorkflowError(
        "INVALID_OUTPUT",
        "Plugin workflow node usage tokens must be non-negative integers.",
        [],
        { nodeId, retryable: false },
      );
    }
  }
  if (!Number.isFinite(costUsd) || costUsd < 0) {
    throw new WorkflowError(
      "INVALID_OUTPUT",
      "Plugin workflow node usage costUsd must be a non-negative finite number.",
      [],
      { nodeId, retryable: false },
    );
  }
  return { inputTokens, outputTokens, totalTokens, costUsd };
}

/**
 * Compiles active plugin workflow node contributions into versioned workflow
 * node registrations that execute through a sandboxed plugin-host invoker with
 * bounded config validation and capability mapping.
 *
 * Time Complexity: O(N * (P + F)) over contributed nodes, ports, and fields.
 * Space Complexity: O(N * (P + F)).
 *
 * @param entries Active plugin workflow node catalog entries.
 * @param invoker Sandboxed plugin-host executor bridge callback.
 * @returns Deterministic node registrations sorted by plugin/type/version.
 */
export function createPluginWorkflowNodeRegistrations(
  entries: readonly WorkflowPluginNodeCatalogEntry[],
  invoker: WorkflowPluginNodeInvoker,
): readonly WorkflowNodeTypeRegistration[] {
  const sorted = [...entries].sort((left, right) => {
    if (left.pluginId !== right.pluginId) {
      return left.pluginId < right.pluginId ? -1 : 1;
    }
    if (left.node.type !== right.node.type) {
      return left.node.type < right.node.type ? -1 : 1;
    }
    return left.node.typeVersion - right.node.typeVersion;
  });
  return sorted.map((entry) => {
    const node = entry.node;
    const mappedCapabilities = [
      ...new Set(
        node.requiredCapabilities.map(
          (capability) =>
            PLUGIN_CAPABILITY_TO_WORKFLOW_CAPABILITY[capability] ?? capability,
        ),
      ),
    ];

    const sideEffectful =
      node.requiresApproval === true ||
      node.requiredCapabilities.some(
        (capability) =>
          capability === "vault:write" ||
          capability === "network:outbound" ||
          capability === "process:spawn" ||
          capability === "pty:spawn",
      );
    const registration: WorkflowNodeTypeRegistration = {
      type: node.type,
      typeVersion: node.typeVersion,
      ports: mapPorts(node.ports),
      configSchema: mapConfigSchema(node.configSchema.fields),
      label: node.label,
      description:
        node.description ??
        `Sandboxed plugin workflow node from ${entry.pluginName} (${entry.pluginId}).`,
      category: mapCategory(node.category),
      ...(node.icon !== undefined ? { icon: node.icon } : {}),
      cacheable: false,
      sideEffectful,
      emitsApproval: node.requiresApproval === true,
      ...(mappedCapabilities.length > 0
        ? { requiredCapabilities: mappedCapabilities }
        : {}),
      async execute(context) {
        if (context.signal.aborted) {
          throw new WorkflowError(
            "CANCELLED",
            `Plugin workflow node "${node.type}" was cancelled.`,
            [],
            { nodeId: context.nodeId, retryable: false },
          );
        }
        const config = validateConfigAgainstSchema(
          node,
          context.config,
          context.nodeId,
        );
        assertSafeWorkflowJsonValue(context.inputs as WorkflowJsonValue, {
          path: "pluginNode.inputs",
        });
        let approvalGranted = false;
        if (node.requiresApproval === true) {
          if (context.host?.requestApproval === undefined) {
            throw new WorkflowError(
              "APPROVAL_REQUIRED",
              `Plugin workflow node "${node.type}" requires explicit host approval.`,
              [],
              { nodeId: context.nodeId, retryable: false },
            );
          }
          const decision = await context.host.requestApproval({
            runId: context.runId,
            nodeId: context.nodeId,
            prompt: `Approve plugin workflow node "${entry.pluginName}" (${node.type}@${node.typeVersion}) for run ${context.runId}.`,
            signal: context.signal,
          });
          if (decision.decision !== "approved") {
            throw new WorkflowError(
              "APPROVAL_DENIED",
              `Plugin workflow node "${node.type}" approval was ${decision.decision}${decision.reason !== undefined ? `: ${decision.reason}` : "."}`,
              [],
              { nodeId: context.nodeId, retryable: false },
            );
          }
          approvalGranted = true;
        }
        try {
          const result = await invoker({
            pluginId: entry.pluginId,
            nodeType: node.type,
            typeVersion: node.typeVersion,
            runId: context.runId,
            nodeId: context.nodeId,
            attempt: context.attempt,
            config: config as unknown as Readonly<Record<string, unknown>>,
            inputs: context.inputs as unknown as Readonly<
              Record<string, unknown>
            >,
            variables: context.variables as unknown as Readonly<
              Record<string, unknown>
            >,
            signal: context.signal,
            approvedCapabilities: [...entry.grantedCapabilities],
            ...(approvalGranted ? { approvalGranted: true } : {}),
            ...(node.executor.timeoutMs !== undefined
              ? { timeoutMs: node.executor.timeoutMs }
              : {}),
          });
          if (!isPlainWorkflowRecord(result)) {
            throw new WorkflowError(
              "INVALID_OUTPUT",
              "Plugin workflow node bridge returned a malformed result.",
              [],
              { nodeId: context.nodeId, retryable: false },
            );
          }
          assertSafeWorkflowJsonValue(result.output as WorkflowJsonValue, {
            path: "pluginNode.output",
          });
          const usage = normalizeUsage(result.usage, context.nodeId);
          return {
            outputs: { out: result.output as WorkflowJsonValue },
            ...(usage !== undefined ? { usage } : {}),
          };
        } catch (error: unknown) {
          throw pluginErrorToWorkflowError(error, context);
        }
      },
    };
    return registration;
  });
}

/**
 * Merges built-in workflow node types with deterministic active plugin workflow
 * node registrations, rejecting duplicate `(type, typeVersion)` definitions.
 *
 * @param base Base registry (asserted workflow registry).
 * @param entries Active plugin workflow node catalog entries.
 * @param invoker Sandboxed plugin-host executor bridge callback.
 * @returns Combined registry containing built-in and plugin workflow nodes.
 */
export function mergePluginWorkflowNodeRegistry(
  base: WorkflowNodeTypeRegistry,
  entries: readonly WorkflowPluginNodeCatalogEntry[],
  invoker: WorkflowPluginNodeInvoker,
): WorkflowNodeTypeRegistry {
  if (entries.length === 0) {
    return base;
  }
  const additions = createPluginWorkflowNodeRegistrations(entries, invoker);
  return mergeWorkflowNodeTypeRegistries(base, additions);
}
