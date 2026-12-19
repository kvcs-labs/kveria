import {
  CANVAS_EXPORT_LIMITS,
  CANVAS_MOTION_LIMITS,
  CanvasDocumentError,
  getDefaultCanvasNodeRegistry,
  normalizeCanvasExportOptions,
  serializeCanvasMarkdownExport,
  serializeCanvasSvgExport,
  validateCanvasDocument,
  type CanvasExportAdapterContext,
  type CanvasDocument,
} from "@kveria/canvas/core";
import { WorkflowError, type WorkflowErrorCode } from "./errors.ts";
import { isPlainWorkflowRecord, workflowJsonEquals } from "./json.ts";
import { WORKFLOW_LIMITS } from "./limits.ts";
import type {
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowNodeConfigField,
  WorkflowNodeConfigSchema,
  WorkflowNodeExecutor,
  WorkflowNodeExecutorContext,
  WorkflowNodeHostResult,
  WorkflowNodeTypeRegistration,
  WorkflowPortDefinition,
} from "./types.ts";
import { assertSafeWorkflowJsonValue } from "./variables.ts";

function inputPort(
  id: string,
  dataType = "any",
  extra: Partial<WorkflowPortDefinition> = {},
): WorkflowPortDefinition {
  return { id, direction: "input", dataType, ...extra };
}

function outputPort(
  id: string,
  dataType = "any",
  extra: Partial<WorkflowPortDefinition> = {},
): WorkflowPortDefinition {
  return { id, direction: "output", dataType, ...extra };
}

function field(
  key: string,
  kind: WorkflowNodeConfigField["kind"],
  label: string,
  labelZhCn: string,
  extra: Partial<WorkflowNodeConfigField> = {},
): WorkflowNodeConfigField {
  return { key, kind, label, labelZhCn, ...extra };
}

function schema(
  ...fields: readonly WorkflowNodeConfigField[]
): WorkflowNodeConfigSchema {
  return { fields };
}

function validationError(message: string, nodeId: string): WorkflowError {
  return new WorkflowError("VALIDATION_ERROR", message, [], {
    nodeId,
    retryable: false,
  });
}

function invalidInput(message: string, nodeId: string): WorkflowError {
  return new WorkflowError("INVALID_INPUT", message, [], {
    nodeId,
    retryable: false,
  });
}

function capabilityDenied(message: string, nodeId: string): WorkflowError {
  return new WorkflowError("CAPABILITY_DENIED", message, [], {
    nodeId,
    retryable: false,
  });
}

function getInputValue(
  context: WorkflowNodeExecutorContext,
  port: string,
): WorkflowJsonValue {
  return Object.prototype.hasOwnProperty.call(context.inputs, port)
    ? (context.inputs[port] ?? null)
    : null;
}

function hasInput(context: WorkflowNodeExecutorContext, port: string): boolean {
  return Object.prototype.hasOwnProperty.call(context.inputs, port);
}

function getStringConfig(
  config: WorkflowJsonObject,
  key: string,
  nodeId: string,
  options: { readonly allowEmpty?: boolean; readonly max?: number } = {},
): string | undefined {
  const value = config[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw validationError(`${key} must be a string.`, nodeId);
  }
  if (options.allowEmpty !== true && value.trim().length === 0) {
    throw validationError(`${key} must not be empty.`, nodeId);
  }
  const max = options.max ?? 65_536;
  if (value.length > max) {
    throw validationError(`${key} exceeds ${max} characters.`, nodeId);
  }
  return value;
}

function getBooleanConfig(
  config: WorkflowJsonObject,
  key: string,
  nodeId: string,
): boolean | undefined {
  const value = config[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw validationError(`${key} must be a boolean.`, nodeId);
  }
  return value;
}

function getNumberConfig(
  config: WorkflowJsonObject,
  key: string,
  nodeId: string,
  options: {
    readonly integer?: boolean;
    readonly min?: number;
    readonly max?: number;
  } = {},
): number | undefined {
  const value = config[key];
  if (value === undefined) {
    return undefined;
  }
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    (options.integer === true && !Number.isInteger(value)) ||
    (options.min !== undefined && value < options.min) ||
    (options.max !== undefined && value > options.max)
  ) {
    throw validationError(
      `${key} must be a finite ${options.integer === true ? "integer" : "number"} within bounds.`,
      nodeId,
    );
  }
  return value;
}

function getJsonObjectConfig(
  config: WorkflowJsonObject,
  key: string,
  nodeId: string,
): WorkflowJsonObject | undefined {
  const value = config[key];
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainWorkflowRecord(value)) {
    throw validationError(`${key} must be a plain JSON object.`, nodeId);
  }
  return value as WorkflowJsonObject;
}

function extractBody(context: WorkflowNodeExecutorContext) {
  const body = context.config.body;
  if (
    !isPlainWorkflowRecord(body) ||
    !Array.isArray(body.nodes) ||
    !Array.isArray(body.edges)
  ) {
    throw validationError(
      "body must be an embedded node/edge graph.",
      context.nodeId,
    );
  }
  return body as unknown as {
    readonly nodes: readonly unknown[];
    readonly edges: readonly unknown[];
  };
}

function getPathValue(
  root: WorkflowJsonValue,
  path: string,
): WorkflowJsonValue | undefined {
  let current: WorkflowJsonValue | undefined = root;
  for (const segment of path.split(".")) {
    if (segment.length === 0) {
      continue;
    }
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return undefined;
      }
      current = current[index];
    } else if (isPlainWorkflowRecord(current)) {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) {
        return undefined;
      }
      current = current[segment] as WorkflowJsonValue | undefined;
    } else {
      return undefined;
    }
  }
  return current;
}

function stringifyTemplateValue(value: WorkflowJsonValue | undefined): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

function buildTemplateScope(
  context: WorkflowNodeExecutorContext,
  input: WorkflowJsonValue,
): WorkflowJsonObject {
  const scope: Record<string, WorkflowJsonValue> = {
    input,
    in: input,
    variables: { ...context.variables },
  };
  for (const [name, value] of Object.entries(context.variables)) {
    if (!Object.prototype.hasOwnProperty.call(scope, name)) {
      scope[name] = value;
    }
  }
  return scope;
}

function renderTemplateValue(
  template: string,
  scope: WorkflowJsonObject,
  nodeId: string,
): string {
  const rendered = template.replace(
    /\{\{\s*([A-Za-z0-9_.:-]+)\s*\}\}/g,
    (_match, rawPath: string) => {
      const path = rawPath.trim();
      if (path.length === 0) {
        return "";
      }
      return stringifyTemplateValue(getPathValue(scope, path));
    },
  );
  if (rendered.length > WORKFLOW_LIMITS.maxStringChars) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `Rendered template exceeds ${WORKFLOW_LIMITS.maxStringChars} characters.`,
      [],
      { nodeId, retryable: false },
    );
  }
  return rendered;
}

function renderArgValue(
  value: WorkflowJsonValue,
  scope: WorkflowJsonObject,
  nodeId: string,
): WorkflowJsonValue {
  if (typeof value === "string") {
    return value.includes("{{")
      ? renderTemplateValue(value, scope, nodeId)
      : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderArgValue(item, scope, nodeId));
  }
  if (!isPlainWorkflowRecord(value)) {
    return value;
  }
  const out: Record<string, WorkflowJsonValue> = {};
  for (const [key, child] of Object.entries(value)) {
    out[key] = renderArgValue(child as WorkflowJsonValue, scope, nodeId);
  }
  return out;
}

function jsonTruthy(value: WorkflowJsonValue): boolean {
  if (value === null || value === false || value === "") {
    return false;
  }
  if (typeof value === "number") {
    return value !== 0;
  }
  return true;
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(
      new WorkflowError("CANCELLED", "Workflow node was cancelled.", [], {
        retryable: false,
      }),
    );
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(
        new WorkflowError("CANCELLED", "Workflow node was cancelled.", [], {
          retryable: false,
        }),
      );
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function getHostMethod<
  K extends keyof NonNullable<WorkflowNodeExecutorContext["host"]>,
>(
  context: WorkflowNodeExecutorContext,
  method: K,
): NonNullable<NonNullable<WorkflowNodeExecutorContext["host"]>[K]> {
  const host = context.host;
  const fn = host?.[method];
  if (typeof fn !== "function") {
    throw capabilityDenied(
      `Node "${context.nodeId}" requires an injected host adapter for ${String(method)}.`,
      context.nodeId,
    );
  }
  return fn.bind(host) as NonNullable<
    NonNullable<WorkflowNodeExecutorContext["host"]>[K]
  >;
}

const PRESERVED_HOST_ERROR_CODES: ReadonlySet<WorkflowErrorCode> = new Set([
  "CAPABILITY_DENIED",
  "APPROVAL_REQUIRED",
  "APPROVAL_DENIED",
  "INVALID_INPUT",
  "INVALID_OUTPUT",
  "INVALID_CONFIG",
  "INVALID_STATE",
  "LIMIT_EXCEEDED",
  "UNSAFE_CONTENT",
  "CONFLICT",
  "WORKFLOW_NOT_FOUND",
  "NODE_FAILED",
  "CANCELLED",
  "TIMEOUT",
  "BUDGET_EXCEEDED",
]);

function normalizeHostResult(
  result: WorkflowNodeHostResult,
  nodeId: string,
): WorkflowNodeHostResult {
  if (!isPlainWorkflowRecord(result)) {
    throw new WorkflowError(
      "INVALID_OUTPUT",
      "Host adapter returned a malformed result.",
      [],
      { nodeId, retryable: false },
    );
  }
  assertSafeWorkflowJsonValue(result.output, {
    path: "host.output",
    maxBytes: WORKFLOW_LIMITS.maxArtifactBytes,
  });
  return result;
}

function normalizeHostFailure(error: unknown, nodeId: string): WorkflowError {
  if (error instanceof WorkflowError) {
    return error;
  }
  const rawCode =
    typeof error === "object" && error !== null
      ? (error as { readonly code?: unknown }).code
      : undefined;
  const code: WorkflowErrorCode =
    typeof rawCode === "string" &&
    PRESERVED_HOST_ERROR_CODES.has(rawCode as WorkflowErrorCode)
      ? (rawCode as WorkflowErrorCode)
      : "NODE_FAILED";
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Host adapter failed.";
  return new WorkflowError(code, message, [], {
    nodeId,
    retryable: false,
  });
}

/** Checks whether a Vault-relative path is confined and free of traversal. */
export function isSafeWorkflowVaultPath(value: string): boolean {
  if (
    value.length === 0 ||
    value.length > 1024 ||
    value.startsWith("/") ||
    value.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    /^[A-Za-z]:/.test(value)
  ) {
    return false;
  }
  const segments = value.split("/");
  return segments.every(
    (segment) => segment.length > 0 && segment !== "." && segment !== "..",
  );
}

function requireVaultPath(
  config: WorkflowJsonObject,
  key: string,
  nodeId: string,
): string {
  const value = getStringConfig(config, key, nodeId);
  if (value === undefined) {
    throw validationError(`${key} is required.`, nodeId);
  }
  if (!isSafeWorkflowVaultPath(value)) {
    throw validationError(
      `${key} must be a confined Vault-relative path without traversal.`,
      nodeId,
    );
  }
  return value;
}

function requireStringConfig(
  config: WorkflowJsonObject,
  key: string,
  nodeId: string,
): string {
  const value = getStringConfig(config, key, nodeId);
  if (value === undefined) {
    throw validationError(`${key} is required.`, nodeId);
  }
  return value;
}

function approvalIsGranted(value: WorkflowJsonValue | undefined): boolean {
  if (value === true) {
    return true;
  }
  if (value === "approved") {
    return true;
  }
  if (isPlainWorkflowRecord(value)) {
    return (
      value.approved === true ||
      value.decision === "approved" ||
      value.status === "approved"
    );
  }
  return false;
}

const executeStart: WorkflowNodeExecutor = (context) => {
  const config = context.config;
  const variableName = getStringConfig(config, "variable", context.nodeId);
  if (variableName !== undefined) {
    return {
      outputs: {
        out: Object.prototype.hasOwnProperty.call(
          context.variables,
          variableName,
        )
          ? (context.variables[variableName] ?? null)
          : null,
      },
    };
  }
  const source = getStringConfig(config, "source", context.nodeId) ?? "value";
  let value: WorkflowJsonValue;
  switch (source) {
    case "value":
      value = config.value ?? null;
      break;
    case "subgraphInput":
      value = context.subgraphInput ?? config.value ?? null;
      break;
    case "item":
      value = context.subgraphItem ?? null;
      break;
    case "index":
      value = context.subgraphIndex ?? null;
      break;
    case "iteration":
      value = context.subgraphIteration ?? null;
      break;
    case "accumulator":
      value = context.subgraphAccumulator ?? null;
      break;
    default:
      throw validationError(
        `Unsupported start source "${source}".`,
        context.nodeId,
      );
  }
  return { outputs: { out: value } };
};

const executeEnd: WorkflowNodeExecutor = (context) => ({
  outputs: { out: getInputValue(context, "in") },
});

const executeBranch: WorkflowNodeExecutor = (context) => {
  const config = context.config;
  const operator =
    getStringConfig(config, "operator", context.nodeId) ?? "truthy";
  let operand = getInputValue(context, "in");
  const path = getStringConfig(config, "path", context.nodeId);
  if (path !== undefined) {
    operand = getPathValue(operand, path) ?? null;
  }
  const compare = config.value ?? null;
  let pass: boolean;
  switch (operator) {
    case "truthy":
      pass = jsonTruthy(operand);
      break;
    case "falsy":
      pass = !jsonTruthy(operand);
      break;
    case "equals":
      pass = workflowJsonEquals(operand, compare);
      break;
    case "not-equals":
      pass = !workflowJsonEquals(operand, compare);
      break;
    case "exists":
      pass = operand !== null && operand !== undefined;
      break;
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      if (
        typeof operand !== "number" ||
        !Number.isFinite(operand) ||
        typeof compare !== "number" ||
        !Number.isFinite(compare)
      ) {
        throw invalidInput(
          `${operator} requires finite numeric input and value.`,
          context.nodeId,
        );
      }
      if (operator === "gt") {
        pass = operand > compare;
      } else if (operator === "gte") {
        pass = operand >= compare;
      } else if (operator === "lt") {
        pass = operand < compare;
      } else {
        pass = operand <= compare;
      }
      break;
    }
    case "contains": {
      if (typeof operand === "string" && typeof compare === "string") {
        pass = operand.includes(compare);
      } else if (Array.isArray(operand)) {
        pass = operand.some((item) => workflowJsonEquals(item, compare));
      } else {
        throw invalidInput(
          "contains requires a string substring or array item value.",
          context.nodeId,
        );
      }
      break;
    }
    default:
      throw validationError(
        `Unsupported condition operator "${operator}".`,
        context.nodeId,
      );
  }
  const outputs: Record<string, WorkflowJsonValue> = pass
    ? { true: operand }
    : { false: operand };
  return { outputs };
};

const executeDelay: WorkflowNodeExecutor = async (context) => {
  const delayMs =
    getNumberConfig(context.config, "delayMs", context.nodeId, {
      integer: true,
      min: 0,
      max: WORKFLOW_LIMITS.maxDelayMs,
    }) ?? 0;
  await abortableDelay(delayMs, context.signal);
  return { outputs: { out: getInputValue(context, "in") } };
};

const executeLoop: WorkflowNodeExecutor = async (context) => {
  const body = extractBody(context) as never;
  const maxIterations =
    getNumberConfig(context.config, "maxIterations", context.nodeId, {
      integer: true,
      min: 1,
      max: WORKFLOW_LIMITS.maxLoopIterations,
    }) ?? 3;
  const collect =
    getBooleanConfig(context.config, "collect", context.nodeId) ?? false;
  const stopWhenTruthy =
    getBooleanConfig(context.config, "stopWhenTruthy", context.nodeId) ?? false;
  const hasStopValue = Object.prototype.hasOwnProperty.call(
    context.config,
    "stopValue",
  );
  const stopValue = context.config.stopValue ?? null;
  let current = hasInput(context, "in")
    ? getInputValue(context, "in")
    : (context.config.initial ?? null);
  const collected: WorkflowJsonValue[] = [];
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const result = await context.runSubgraph(body, current, {
      iteration,
      index: iteration,
      accumulator: current,
      concurrency: 1,
    });
    current = result.output;
    if (collect) {
      collected.push(result.output);
    }
    if (stopWhenTruthy && jsonTruthy(result.output)) {
      break;
    }
    if (hasStopValue && workflowJsonEquals(result.output, stopValue)) {
      break;
    }
  }
  return { outputs: { out: collect ? collected : current } };
};

async function runBounded<T>(
  count: number,
  concurrency: number,
  worker: (index: number) => Promise<T>,
): Promise<T[]> {
  const results = new Array<T>(count);
  let nextIndex = 0;
  let firstError: unknown;
  const runners: Promise<void>[] = [];
  const workerCount = Math.max(1, Math.min(concurrency, count));
  for (let slot = 0; slot < workerCount; slot += 1) {
    runners.push(
      (async () => {
        while (true) {
          if (firstError !== undefined) {
            return;
          }
          const index = nextIndex;
          nextIndex += 1;
          if (index >= count) {
            return;
          }
          try {
            results[index] = await worker(index);
          } catch (error: unknown) {
            if (firstError === undefined) {
              firstError = error;
            }
            return;
          }
        }
      })(),
    );
  }
  await Promise.all(runners);
  if (firstError !== undefined) {
    throw firstError instanceof Error
      ? firstError
      : new WorkflowError("NODE_FAILED", "Parallel body execution failed.");
  }
  return results;
}

const executeForeach: WorkflowNodeExecutor = async (context) => {
  const body = extractBody(context) as never;
  const items = hasInput(context, "items")
    ? getInputValue(context, "items")
    : getInputValue(context, "in");
  if (!Array.isArray(items)) {
    throw invalidInput("foreach requires an array input.", context.nodeId);
  }
  if (items.length > WORKFLOW_LIMITS.maxLoopIterations) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `foreach exceeds ${WORKFLOW_LIMITS.maxLoopIterations} items.`,
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  const outputs: WorkflowJsonValue[] = [];
  let accumulator: WorkflowJsonValue = null;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index] ?? null;
    const result = await context.runSubgraph(body, item, {
      item,
      index,
      iteration: index,
      accumulator,
      concurrency: 1,
    });
    accumulator = result.output;
    outputs.push(result.output);
  }
  return { outputs: { out: outputs } };
};

const executeParallel: WorkflowNodeExecutor = async (context) => {
  const body = extractBody(context) as never;
  const rawItems = hasInput(context, "items")
    ? getInputValue(context, "items")
    : getInputValue(context, "in");
  const items: readonly WorkflowJsonValue[] = Array.isArray(rawItems)
    ? rawItems
    : [rawItems];
  if (items.length > WORKFLOW_LIMITS.maxLoopIterations) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `parallel exceeds ${WORKFLOW_LIMITS.maxLoopIterations} items.`,
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  const concurrency =
    getNumberConfig(context.config, "concurrency", context.nodeId, {
      integer: true,
      min: 1,
      max: WORKFLOW_LIMITS.maxParallelNodes,
    }) ?? context.policy.maxParallelNodes;
  const results = await runBounded(items.length, concurrency, async (index) => {
    const item = items[index] ?? null;
    const result = await context.runSubgraph(body, item, {
      item,
      index,
      iteration: index,
      accumulator: null,
      concurrency: 1,
    });
    return result.output;
  });
  return { outputs: { out: results } };
};

const executeFanout: WorkflowNodeExecutor = async (context) => {
  const branches = context.config.branches;
  if (!Array.isArray(branches) || branches.length === 0) {
    throw validationError(
      "fanout requires a non-empty branches array.",
      context.nodeId,
    );
  }
  if (branches.length > WORKFLOW_LIMITS.maxFanoutBranches) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `fanout exceeds ${WORKFLOW_LIMITS.maxFanoutBranches} branches.`,
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  const graphs = branches.map((branch, index) => {
    if (
      !isPlainWorkflowRecord(branch) ||
      !Array.isArray(branch.nodes) ||
      !Array.isArray(branch.edges)
    ) {
      throw validationError(
        `fanout branches[${index}] must be an embedded graph.`,
        context.nodeId,
      );
    }
    return branch as never;
  });
  const concurrency =
    getNumberConfig(context.config, "concurrency", context.nodeId, {
      integer: true,
      min: 1,
      max: WORKFLOW_LIMITS.maxParallelNodes,
    }) ?? context.policy.maxParallelNodes;
  const input = getInputValue(context, "in");
  const results = await runBounded(
    graphs.length,
    concurrency,
    async (index) => {
      const result = await context.runSubgraph(graphs[index] as never, input, {
        index,
        iteration: index,
        concurrency: 1,
      });
      return result.output;
    },
  );
  return { outputs: { out: results } };
};

const executeJoin: WorkflowNodeExecutor = (context) => {
  const raw = getInputValue(context, "in");
  const values: readonly WorkflowJsonValue[] = Array.isArray(raw) ? raw : [raw];
  const strategy =
    getStringConfig(context.config, "strategy", context.nodeId) ?? "array";
  let output: WorkflowJsonValue;
  switch (strategy) {
    case "array":
      output = values;
      break;
    case "first":
      output = values[0] ?? null;
      break;
    case "last":
      output = values[values.length - 1] ?? null;
      break;
    case "merge-object": {
      const merged: Record<string, WorkflowJsonValue> = {};
      for (const value of values) {
        if (!isPlainWorkflowRecord(value)) {
          throw invalidInput(
            "merge-object requires object inputs.",
            context.nodeId,
          );
        }
        for (const [key, child] of Object.entries(value)) {
          merged[key] = child as WorkflowJsonValue;
        }
      }
      output = merged;
      break;
    }
    default:
      throw validationError(
        `Unsupported join strategy "${strategy}".`,
        context.nodeId,
      );
  }
  return { outputs: { out: output } };
};

const executeSubflow: WorkflowNodeExecutor = async (context) => {
  const body = extractBody(context) as never;
  const result = await context.runSubgraph(body, getInputValue(context, "in"), {
    concurrency: context.policy.maxParallelNodes,
  });
  return { outputs: { out: result.output } };
};

const executeApproval: WorkflowNodeExecutor = async (context) => {
  if (context.policy.approvalMode === "never") {
    throw capabilityDenied(
      "Approval nodes are disabled by approvalMode: never.",
      context.nodeId,
    );
  }
  let decision: "approved" | "rejected" | "denied";
  if (context.policy.approvalMode === "allow") {
    decision = "approved";
  } else {
    const configured = getStringConfig(
      context.config,
      "decision",
      context.nodeId,
    );
    if (
      configured === "approved" ||
      configured === "rejected" ||
      configured === "denied"
    ) {
      decision = configured;
    } else if (context.host?.requestApproval !== undefined) {
      const prompt =
        getStringConfig(context.config, "prompt", context.nodeId, {
          allowEmpty: true,
        }) ?? "Approve workflow step";
      const resolved = await context.host.requestApproval({
        runId: context.runId,
        nodeId: context.nodeId,
        prompt,
        signal: context.signal,
      });
      decision = resolved.decision;
    } else {
      throw new WorkflowError(
        "INVALID_STATE",
        `Approval node "${context.nodeId}" requires an explicit decision, host approval adapter, or approvalMode allow.`,
        [],
        { nodeId: context.nodeId, retryable: false },
      );
    }
  }
  const approvalId =
    getStringConfig(context.config, "approvalId", context.nodeId) ??
    `${context.nodeId}:approval`;
  const value: WorkflowJsonValue = {
    approvalId,
    decision,
    approved: decision === "approved",
    ...(context.inputs.in !== undefined
      ? { input: context.inputs.in as WorkflowJsonValue }
      : {}),
  };
  const outputs: Record<string, WorkflowJsonValue> =
    decision === "approved" ? { approved: value } : { rejected: value };
  return { outputs };
};

const executeAgent: WorkflowNodeExecutor = async (context) => {
  const kind =
    context.node.type === "agent.acp" ? "agent.acp" : "agent.builtin";
  const input = getInputValue(context, "in");
  const promptTemplate =
    getStringConfig(context.config, "prompt", context.nodeId, {
      allowEmpty: true,
    }) ?? "{{input}}";
  const prompt = renderTemplateValue(
    promptTemplate,
    buildTemplateScope(context, input),
    context.nodeId,
  );
  const sessionId = getStringConfig(
    context.config,
    "sessionId",
    context.nodeId,
  );
  const agentId = getStringConfig(context.config, "agentId", context.nodeId);
  const runAgent = getHostMethod(context, "runAgent");
  const result = await runAgent({
    kind,
    runId: context.runId,
    nodeId: context.nodeId,
    config: context.config,
    inputs: context.inputs,
    variables: context.variables,
    signal: context.signal,
    prompt,
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(agentId !== undefined ? { agentId } : {}),
  });
  const normalized = normalizeHostResult(result, context.nodeId);
  return {
    outputs: { out: normalized.output },
    ...(normalized.usage !== undefined ? { usage: normalized.usage } : {}),
  };
};

const executeLlmComplete: WorkflowNodeExecutor = async (context) => {
  const input = getInputValue(context, "in");
  const promptTemplate =
    getStringConfig(context.config, "prompt", context.nodeId, {
      allowEmpty: true,
    }) ?? "{{input}}";
  const prompt = renderTemplateValue(
    promptTemplate,
    buildTemplateScope(context, input),
    context.nodeId,
  );
  const system = getStringConfig(context.config, "system", context.nodeId, {
    allowEmpty: true,
  });
  const providerId = getStringConfig(
    context.config,
    "providerId",
    context.nodeId,
  );
  const model = getStringConfig(context.config, "model", context.nodeId);
  const credentialRef = getStringConfig(
    context.config,
    "credentialRef",
    context.nodeId,
  );
  if (
    credentialRef !== undefined &&
    !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(credentialRef)
  ) {
    throw validationError(
      "credentialRef must be a bounded credential reference token, never raw secret material.",
      context.nodeId,
    );
  }
  const maxTokens = getNumberConfig(
    context.config,
    "maxTokens",
    context.nodeId,
    {
      integer: true,
      min: 1,
      max: WORKFLOW_LIMITS.maxTokens,
    },
  );
  const maxCostUsd = getNumberConfig(
    context.config,
    "maxCostUsd",
    context.nodeId,
    { min: 0, max: WORKFLOW_LIMITS.maxCostUsd },
  );
  if (maxTokens !== undefined && maxTokens > context.policy.maxTokens) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `maxTokens ${maxTokens} exceeds run budget ${context.policy.maxTokens}.`,
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  if (maxCostUsd !== undefined && maxCostUsd > context.policy.maxCostUsd) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `maxCostUsd ${maxCostUsd} exceeds run budget ${context.policy.maxCostUsd}.`,
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  const completeLlm = getHostMethod(context, "completeLlm");
  const result = await completeLlm({
    runId: context.runId,
    nodeId: context.nodeId,
    config: context.config,
    inputs: context.inputs,
    variables: context.variables,
    signal: context.signal,
    prompt,
    ...(system !== undefined ? { system } : {}),
    ...(providerId !== undefined ? { providerId } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(credentialRef !== undefined ? { credentialRef } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(maxCostUsd !== undefined ? { maxCostUsd } : {}),
  });
  const normalized = normalizeHostResult(result, context.nodeId);
  const usage = normalized.usage;
  if (
    maxTokens !== undefined &&
    usage?.totalTokens !== undefined &&
    usage.totalTokens > maxTokens
  ) {
    throw new WorkflowError(
      "BUDGET_EXCEEDED",
      `LLM node exceeded maxTokens cap ${maxTokens}.`,
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  if (
    maxCostUsd !== undefined &&
    usage?.costUsd !== undefined &&
    usage.costUsd > maxCostUsd
  ) {
    throw new WorkflowError(
      "BUDGET_EXCEEDED",
      `LLM node exceeded maxCostUsd cap ${maxCostUsd}.`,
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  return {
    outputs: { out: normalized.output },
    ...(usage !== undefined ? { usage } : {}),
  };
};

const executeSearchNode: WorkflowNodeExecutor = async (context) => {
  const input = getInputValue(context, "in");
  const queryTemplate =
    getStringConfig(context.config, "query", context.nodeId, {
      allowEmpty: true,
    }) ?? (typeof input === "string" ? input : "{{input}}");
  const query = renderTemplateValue(
    queryTemplate,
    buildTemplateScope(context, input),
    context.nodeId,
  );
  const limit = getNumberConfig(context.config, "limit", context.nodeId, {
    integer: true,
    min: 1,
    max: 100,
  });
  const method =
    context.node.type === "qcce.query" ? "queryQcce" : "searchVault";
  const callHost = getHostMethod(context, method);
  const result = await callHost({
    runId: context.runId,
    nodeId: context.nodeId,
    config: context.config,
    inputs: context.inputs,
    variables: context.variables,
    signal: context.signal,
    query,
    ...(limit !== undefined ? { limit } : {}),
  });
  const normalized = normalizeHostResult(result, context.nodeId);
  return {
    outputs: { out: normalized.output },
    ...(normalized.usage !== undefined ? { usage: normalized.usage } : {}),
  };
};

const executeVaultRead: WorkflowNodeExecutor = async (context) => {
  const path = requireVaultPath(context.config, "path", context.nodeId);
  const readNote = getHostMethod(context, "readNote");
  const result = await readNote({
    runId: context.runId,
    nodeId: context.nodeId,
    config: context.config,
    inputs: context.inputs,
    variables: context.variables,
    signal: context.signal,
    path,
  });
  const normalized = normalizeHostResult(result, context.nodeId);
  return { outputs: { out: normalized.output } };
};

const executeVaultWrite: WorkflowNodeExecutor = async (context) => {
  const path = requireVaultPath(context.config, "path", context.nodeId);
  const approvalInput = hasInput(context, "approval")
    ? getInputValue(context, "approval")
    : undefined;
  if (
    context.policy.approvalMode !== "allow" &&
    !approvalIsGranted(approvalInput)
  ) {
    throw capabilityDenied(
      "vault.write_note requires an approved human.approval input unless approvalMode is allow.",
      context.nodeId,
    );
  }
  if (
    approvalInput !== undefined &&
    approvalInput !== null &&
    !approvalIsGranted(approvalInput)
  ) {
    throw capabilityDenied(
      "vault.write_note approval input was rejected.",
      context.nodeId,
    );
  }
  const input = getInputValue(context, "in");
  let content: string;
  const configuredContent = getStringConfig(
    context.config,
    "content",
    context.nodeId,
    { allowEmpty: true },
  );
  if (configuredContent !== undefined && configuredContent.length > 0) {
    content = renderTemplateValue(
      configuredContent,
      buildTemplateScope(context, input),
      context.nodeId,
    );
  } else if (typeof input === "string") {
    content = input;
  } else if (
    isPlainWorkflowRecord(input) &&
    typeof input.content === "string"
  ) {
    content = input.content;
  } else {
    throw invalidInput(
      "vault.write_note requires string input or content template.",
      context.nodeId,
    );
  }
  if (content.length > WORKFLOW_LIMITS.maxArtifactBytes) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      "vault.write_note content exceeds maximum length.",
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  const writeNote = getHostMethod(context, "writeNote");
  const result = await writeNote({
    runId: context.runId,
    nodeId: context.nodeId,
    config: context.config,
    inputs: context.inputs,
    variables: context.variables,
    signal: context.signal,
    path,
    content,
    ...(approvalInput !== undefined ? { approval: approvalInput } : {}),
  });
  const normalized = normalizeHostResult(result, context.nodeId);
  return { outputs: { out: normalized.output } };
};

const executeCanvasEvidence: WorkflowNodeExecutor = async (context) => {
  const canvasPath = requireVaultPath(
    context.config,
    "canvasPath",
    context.nodeId,
  );
  if (!canvasPath.toLowerCase().endsWith(".kvcanvas")) {
    throw validationError(
      "canvasPath must reference a .kvcanvas file.",
      context.nodeId,
    );
  }
  const input = getInputValue(context, "in");
  const textTemplate =
    getStringConfig(context.config, "text", context.nodeId, {
      allowEmpty: true,
    }) ?? "{{input}}";
  const text = renderTemplateValue(
    textTemplate,
    buildTemplateScope(context, input),
    context.nodeId,
  );
  const title =
    getStringConfig(context.config, "title", context.nodeId, {
      allowEmpty: true,
    }) ?? "Workflow Evidence";
  const citation = getStringConfig(context.config, "citation", context.nodeId, {
    allowEmpty: true,
  });
  const sourcePath = getStringConfig(
    context.config,
    "sourcePath",
    context.nodeId,
  );
  if (sourcePath !== undefined && !isSafeWorkflowVaultPath(sourcePath)) {
    throw validationError(
      "sourcePath must be a confined Vault-relative path.",
      context.nodeId,
    );
  }
  const addCanvasEvidence = getHostMethod(context, "addCanvasEvidence");
  const result = await addCanvasEvidence({
    runId: context.runId,
    nodeId: context.nodeId,
    config: context.config,
    inputs: context.inputs,
    variables: context.variables,
    signal: context.signal,
    canvasPath,
    title,
    text,
    ...(citation !== undefined && citation.length > 0 ? { citation } : {}),
    ...(sourcePath !== undefined ? { sourcePath } : {}),
  });
  const normalized = normalizeHostResult(result, context.nodeId);
  return { outputs: { out: normalized.output } };
};

const executeCanvasGenerateNodes: WorkflowNodeExecutor = async (context) => {
  const canvasPath = requireVaultPath(
    context.config,
    "canvasPath",
    context.nodeId,
  );
  if (!canvasPath.toLowerCase().endsWith(".kvcanvas")) {
    throw validationError(
      "canvasPath must reference a .kvcanvas file.",
      context.nodeId,
    );
  }
  const sourceNodeId = requireStringConfig(
    context.config,
    "sourceNodeId",
    context.nodeId,
  );
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(sourceNodeId)) {
    throw validationError(
      "sourceNodeId must be a valid Canvas node identifier.",
      context.nodeId,
    );
  }
  const timeMs = getNumberConfig(context.config, "timeMs", context.nodeId, {
    min: 0,
    max: CANVAS_MOTION_LIMITS.maxDurationMs,
  });
  const expectedSha256 = getStringConfig(
    context.config,
    "expectedSha256",
    context.nodeId,
  );
  if (
    expectedSha256 !== undefined &&
    !/^[0-9a-fA-F]{64}$/.test(expectedSha256)
  ) {
    throw validationError(
      "expectedSha256 must be a 64-character hex SHA-256 digest.",
      context.nodeId,
    );
  }
  const generateCanvasNodes = getHostMethod(context, "generateCanvasNodes");
  let result: WorkflowNodeHostResult;
  try {
    result = await generateCanvasNodes({
      runId: context.runId,
      nodeId: context.nodeId,
      config: context.config,
      inputs: context.inputs,
      variables: context.variables,
      signal: context.signal,
      canvasPath,
      sourceNodeId,
      ...(timeMs !== undefined ? { timeMs } : {}),
      ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
    });
  } catch (error: unknown) {
    throw normalizeHostFailure(error, context.nodeId);
  }
  const normalized = normalizeHostResult(result, context.nodeId);
  return { outputs: { out: normalized.output } };
};

const executeCanvasRenderMotion: WorkflowNodeExecutor = async (context) => {
  const canvasPath = requireVaultPath(
    context.config,
    "canvasPath",
    context.nodeId,
  );
  if (!canvasPath.toLowerCase().endsWith(".kvcanvas")) {
    throw validationError(
      "canvasPath must reference a .kvcanvas file.",
      context.nodeId,
    );
  }
  const format = requireStringConfig(context.config, "format", context.nodeId);
  if (format !== "svg" && format !== "animated-svg") {
    throw validationError(
      'format must be "svg" or "animated-svg"; raster and video formats require the main-process Canvas2D renderer and are unavailable in workflow rendering.',
      context.nodeId,
    );
  }
  const timeMs = getNumberConfig(context.config, "timeMs", context.nodeId, {
    min: 0,
    max: CANVAS_MOTION_LIMITS.maxDurationMs,
  });
  const frameRate = getNumberConfig(
    context.config,
    "frameRate",
    context.nodeId,
    {
      integer: true,
      min: 1,
      max: CANVAS_EXPORT_LIMITS.maxVideoFps,
    },
  );
  const durationMs = getNumberConfig(
    context.config,
    "durationMs",
    context.nodeId,
    {
      min: 1,
      max: CANVAS_EXPORT_LIMITS.maxVideoDurationMs,
    },
  );
  const theme = getStringConfig(context.config, "theme", context.nodeId);
  if (
    theme !== undefined &&
    theme !== "light" &&
    theme !== "dark" &&
    theme !== "auto"
  ) {
    throw validationError(
      'theme must be "light", "dark" or "auto".',
      context.nodeId,
    );
  }
  const renderCanvasMotion = getHostMethod(context, "renderCanvasMotion");
  let result: WorkflowNodeHostResult;
  try {
    result = await renderCanvasMotion({
      runId: context.runId,
      nodeId: context.nodeId,
      config: context.config,
      inputs: context.inputs,
      variables: context.variables,
      signal: context.signal,
      canvasPath,
      format,
      ...(timeMs !== undefined ? { timeMs } : {}),
      ...(frameRate !== undefined ? { frameRate } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(theme !== undefined ? { theme } : {}),
    });
  } catch (error: unknown) {
    throw normalizeHostFailure(error, context.nodeId);
  }
  const normalized = normalizeHostResult(result, context.nodeId);
  return { outputs: { out: normalized.output } };
};

const executeTool: WorkflowNodeExecutor = async (context) => {
  const tool = requireStringConfig(context.config, "tool", context.nodeId);
  const rawArgs =
    getJsonObjectConfig(context.config, "args", context.nodeId) ?? {};
  const inputValue = getInputValue(context, "in");
  const renderedArgs = renderArgValue(
    rawArgs,
    buildTemplateScope(context, inputValue),
    context.nodeId,
  );
  const args = isPlainWorkflowRecord(renderedArgs)
    ? (renderedArgs as WorkflowJsonObject)
    : {};
  const isMcp = context.node.type === "mcp.tool";
  const server = isMcp
    ? getStringConfig(context.config, "server", context.nodeId)
    : undefined;
  const pluginId = isMcp
    ? undefined
    : requireStringConfig(context.config, "pluginId", context.nodeId);
  const callHost = getHostMethod(
    context,
    isMcp ? "callMcpTool" : "callPluginTool",
  );
  const result = await callHost({
    kind: isMcp ? "mcp.tool" : "plugin.tool",
    runId: context.runId,
    nodeId: context.nodeId,
    config: context.config,
    inputs: context.inputs,
    variables: context.variables,
    signal: context.signal,
    tool,
    args,
    ...(server !== undefined ? { server } : {}),
    ...(pluginId !== undefined ? { pluginId } : {}),
  });
  const normalized = normalizeHostResult(result, context.nodeId);
  return {
    outputs: { out: normalized.output },
    ...(normalized.usage !== undefined ? { usage: normalized.usage } : {}),
  };
};

const executeDataTemplate: WorkflowNodeExecutor = (context) => {
  const template = requireStringConfig(
    context.config,
    "template",
    context.nodeId,
  );
  const input = getInputValue(context, "in");
  const output = renderTemplateValue(
    template,
    buildTemplateScope(context, input),
    context.nodeId,
  );
  return { outputs: { out: output } };
};

function mapJsonValue(
  value: WorkflowJsonValue,
  scope: WorkflowJsonObject,
  nodeId: string,
): WorkflowJsonValue {
  if (typeof value === "string") {
    if (value.startsWith("$$")) {
      return value.slice(1);
    }
    if (value.startsWith("$.")) {
      return getPathValue(scope, value.slice(2)) ?? null;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapJsonValue(item, scope, nodeId));
  }
  if (!isPlainWorkflowRecord(value)) {
    return value;
  }
  if (typeof value.$path === "string") {
    return getPathValue(scope, value.$path) ?? null;
  }
  if (Object.prototype.hasOwnProperty.call(value, "$literal")) {
    return value.$literal as WorkflowJsonValue;
  }
  if (typeof value.$template === "string") {
    return renderTemplateValue(value.$template, scope, nodeId);
  }
  const out: Record<string, WorkflowJsonValue> = {};
  for (const [key, child] of Object.entries(value)) {
    out[key] = mapJsonValue(child as WorkflowJsonValue, scope, nodeId);
  }
  return out;
}

const executeDataTransform: WorkflowNodeExecutor = (context) => {
  const input = getInputValue(context, "in");
  const scope = buildTemplateScope(context, input);
  const path = getStringConfig(context.config, "path", context.nodeId);
  if (path !== undefined) {
    return { outputs: { out: getPathValue(scope, path) ?? null } };
  }
  const mapping = getJsonObjectConfig(
    context.config,
    "mapping",
    context.nodeId,
  );
  if (mapping === undefined) {
    return { outputs: { out: input } };
  }
  return {
    outputs: {
      out: mapJsonValue(mapping, scope, context.nodeId),
    },
  };
};

function tableCell(value: WorkflowJsonValue): string {
  const text = stringifyTemplateValue(value);
  const singleLine = text
    .replace(/\r?\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|");
  return singleLine.length > 240
    ? `${singleLine.slice(0, 237)}...`
    : singleLine;
}

const executeDataTable: WorkflowNodeExecutor = (context) => {
  const input = getInputValue(context, "in");
  if (!Array.isArray(input)) {
    throw invalidInput("data.table requires an array input.", context.nodeId);
  }
  if (input.length > WORKFLOW_LIMITS.maxLoopIterations) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `data.table exceeds ${WORKFLOW_LIMITS.maxLoopIterations} rows.`,
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  const rawColumns = context.config.columns;
  let columns: string[];
  if (rawColumns !== undefined) {
    if (
      !Array.isArray(rawColumns) ||
      rawColumns.some(
        (item) => typeof item !== "string" || item.length === 0,
      ) ||
      rawColumns.length > 128
    ) {
      throw validationError(
        "columns must be an array of column names.",
        context.nodeId,
      );
    }
    columns = rawColumns as string[];
  } else {
    const first = input[0];
    if (isPlainWorkflowRecord(first)) {
      columns = Object.keys(first);
    } else {
      const width = Array.isArray(first) ? first.length : 1;
      columns = Array.from(
        { length: width },
        (_item, index) => `Column ${index + 1}`,
      );
    }
  }
  const header = `| ${columns.map((column) => tableCell(column)).join(" | ")} |`;
  const divider = `| ${columns.map(() => "---").join(" | ")} |`;
  const rows = input.map((row) => {
    const cells = columns.map((column, index) => {
      if (isPlainWorkflowRecord(row)) {
        return tableCell((row[column] ?? null) as WorkflowJsonValue);
      }
      if (Array.isArray(row)) {
        return tableCell(row[index] ?? null);
      }
      return index === 0 ? tableCell(row) : "";
    });
    return `| ${cells.join(" | ")} |`;
  });
  return { outputs: { out: [header, divider, ...rows].join("\n") } };
};

function resolveCanvasDocumentInput(
  input: WorkflowJsonValue,
  nodeId: string,
): CanvasDocument {
  const candidate =
    isPlainWorkflowRecord(input) &&
    input.format !== "kveria.canvas" &&
    isPlainWorkflowRecord(input.document)
      ? input.document
      : input;
  const validation = validateCanvasDocument(candidate);
  if (!validation.valid || validation.document === null) {
    throw invalidInput(
      `Canvas export requires a valid .kvcanvas document input (${validation.errors[0] ?? "validation failed"}).`,
      nodeId,
    );
  }
  return validation.document;
}

function buildCanvasExportContext(
  document: CanvasDocument,
  format: "markdown" | "svg",
  title: string | undefined,
): CanvasExportAdapterContext {
  const options = normalizeCanvasExportOptions({
    format,
    ...(title !== undefined ? { title } : {}),
  });
  return {
    document,
    sourceDocument: document,
    options,
    registry: getDefaultCanvasNodeRegistry(),
    warnings: [],
    unsupportedNodes: [],
    skippedNodes: [],
  };
}

const executeExportMarkdown: WorkflowNodeExecutor = (context) => {
  const input = getInputValue(context, "in");
  const source =
    typeof input === "string"
      ? input
      : (() => {
          const document = resolveCanvasDocumentInput(input, context.nodeId);
          const title = getStringConfig(
            context.config,
            "title",
            context.nodeId,
            { allowEmpty: true },
          );
          try {
            return serializeCanvasMarkdownExport(
              buildCanvasExportContext(document, "markdown", title),
            ).content;
          } catch (error: unknown) {
            if (error instanceof CanvasDocumentError) {
              throw new WorkflowError("INVALID_INPUT", error.message, [], {
                nodeId: context.nodeId,
                retryable: false,
              });
            }
            throw error;
          }
        })();
  const prefix = getStringConfig(context.config, "prefix", context.nodeId, {
    allowEmpty: true,
  });
  const heading = getStringConfig(context.config, "heading", context.nodeId, {
    allowEmpty: true,
  });
  const output =
    heading !== undefined && heading.length > 0
      ? `# ${heading}\n\n${source}`
      : `${prefix ?? ""}${source}`;
  return { outputs: { out: output } };
};

const executeExportSvg: WorkflowNodeExecutor = (context) => {
  const input = getInputValue(context, "in");
  const document = resolveCanvasDocumentInput(input, context.nodeId);
  const title = getStringConfig(context.config, "title", context.nodeId, {
    allowEmpty: true,
  });
  try {
    const result = serializeCanvasSvgExport(
      buildCanvasExportContext(document, "svg", title),
    );
    return { outputs: { out: result.content } };
  } catch (error: unknown) {
    if (error instanceof CanvasDocumentError) {
      throw new WorkflowError("INVALID_INPUT", error.message, [], {
        nodeId: context.nodeId,
        retryable: false,
      });
    }
    throw error;
  }
};

const ANY_OUT = outputPort("out", "any");

const BRANCH_PORTS: readonly WorkflowPortDefinition[] = [
  inputPort("in", "any"),
  outputPort("true", "any"),
  outputPort("false", "any"),
];

const BRANCH_SCHEMA = schema(
  field("operator", "select", "Operator", "运算符", {
    defaultValue: "truthy",
    options: [
      { value: "truthy", label: "Truthy", labelZhCn: "为真" },
      { value: "falsy", label: "Falsy", labelZhCn: "为假" },
      { value: "equals", label: "Equals", labelZhCn: "等于" },
      { value: "not-equals", label: "Not equals", labelZhCn: "不等于" },
      { value: "exists", label: "Exists", labelZhCn: "存在" },
      { value: "gt", label: "Greater than", labelZhCn: "大于" },
      { value: "gte", label: "Greater or equal", labelZhCn: "大于等于" },
      { value: "lt", label: "Less than", labelZhCn: "小于" },
      { value: "lte", label: "Less or equal", labelZhCn: "小于等于" },
      { value: "contains", label: "Contains", labelZhCn: "包含" },
    ],
  }),
  field("path", "string", "Input path", "输入路径", {
    placeholder: "e.g. data.status",
  }),
  field("value", "json", "Compare value", "比较值"),
);

const LOOP_SCHEMA = schema(
  field("maxIterations", "integer", "Max iterations", "最大迭代次数", {
    defaultValue: 3,
    min: 1,
    max: WORKFLOW_LIMITS.maxLoopIterations,
  }),
  field("collect", "boolean", "Collect outputs", "收集输出", {
    defaultValue: false,
  }),
  field("body", "json", "Embedded body graph", "内嵌主体图"),
);

const SEARCH_SCHEMA = schema(
  field("query", "text", "Query template", "查询模板", {
    placeholder: "{{input}}",
  }),
  field("limit", "integer", "Result limit", "结果数量", {
    defaultValue: 5,
    min: 1,
    max: 100,
  }),
);

const NOTE_PATH_SCHEMA = schema(
  field("path", "string", "Vault-relative path", "仓库相对路径", {
    required: true,
    placeholder: "notes/summary.md",
  }),
);

/**
 * Core workflow node pack v1 registrations covering control-flow primitives,
 * human approvals, Agent/LLM/QCCE/Vault/Canvas/MCP/plugin adapters, and pure
 * data/export transforms.
 */
export const CORE_WORKFLOW_NODE_TYPES: readonly WorkflowNodeTypeRegistration[] =
  [
    {
      type: "start",
      typeVersion: 1,
      label: "Start",
      description: "Emits a workflow variable, constant, or subgraph input.",
      category: "control",
      icon: "play",
      ports: [ANY_OUT],
      configSchema: schema(
        field("variable", "variable", "Variable", "变量"),
        field("source", "select", "Source", "来源", {
          defaultValue: "value",
          options: [
            { value: "value", label: "Constant", labelZhCn: "常量" },
            {
              value: "subgraphInput",
              label: "Subgraph input",
              labelZhCn: "子图输入",
            },
            { value: "item", label: "Item", labelZhCn: "元素" },
            { value: "index", label: "Index", labelZhCn: "索引" },
            { value: "iteration", label: "Iteration", labelZhCn: "迭代" },
            { value: "accumulator", label: "Accumulator", labelZhCn: "累积值" },
          ],
        }),
        field("value", "json", "Value", "值"),
      ),
      execute: executeStart,
      cacheable: true,
    },
    {
      type: "end",
      typeVersion: 1,
      label: "End",
      description: "Terminates a branch and forwards the run output.",
      category: "control",
      icon: "square",
      ports: [inputPort("in", "any"), ANY_OUT],
      execute: executeEnd,
      cacheable: true,
    },
    {
      type: "flow.branch",
      typeVersion: 1,
      label: "Branch",
      description: "Routes the input into an active true/false output port.",
      category: "control",
      icon: "git-branch",
      ports: BRANCH_PORTS,
      configSchema: BRANCH_SCHEMA,
      execute: executeBranch,
      cacheable: true,
    },
    {
      type: "flow.condition",
      typeVersion: 1,
      label: "Condition",
      description: "Alias condition node branching true/false outputs.",
      category: "control",
      icon: "git-branch",
      ports: BRANCH_PORTS,
      configSchema: BRANCH_SCHEMA,
      execute: executeBranch,
      cacheable: true,
    },
    {
      type: "flow.loop",
      typeVersion: 1,
      label: "Loop",
      description: "Runs an embedded body graph up to bounded iterations.",
      category: "control",
      icon: "repeat",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: LOOP_SCHEMA,
      execute: executeLoop,
      cacheable: false,
      isLoop: true,
    },
    {
      type: "flow.foreach",
      typeVersion: 1,
      label: "For Each",
      description: "Maps array items sequentially through an embedded body.",
      category: "control",
      icon: "list",
      ports: [inputPort("items", "any"), inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("body", "json", "Embedded body graph", "内嵌主体图"),
      ),
      execute: executeForeach,
      cacheable: false,
      isLoop: true,
    },
    {
      type: "flow.parallel",
      typeVersion: 1,
      label: "Parallel",
      description: "Maps items concurrently through an embedded body graph.",
      category: "control",
      icon: "columns",
      ports: [inputPort("items", "any"), inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("concurrency", "integer", "Concurrency", "并发数", {
          min: 1,
          max: WORKFLOW_LIMITS.maxParallelNodes,
        }),
        field("body", "json", "Embedded body graph", "内嵌主体图"),
      ),
      execute: executeParallel,
      cacheable: false,
    },
    {
      type: "flow.fanout",
      typeVersion: 1,
      label: "Fan Out",
      description: "Runs embedded branch graphs in parallel over one input.",
      category: "control",
      icon: "columns",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("concurrency", "integer", "Concurrency", "并发数", {
          min: 1,
          max: WORKFLOW_LIMITS.maxParallelNodes,
        }),
        field("branches", "json", "Branch graphs", "分支图"),
      ),
      execute: executeFanout,
      cacheable: false,
    },
    {
      type: "flow.join",
      typeVersion: 1,
      label: "Join",
      description: "Collects active multi-port upstream values.",
      category: "control",
      icon: "merge",
      ports: [inputPort("in", "any", { multiple: true }), ANY_OUT],
      configSchema: schema(
        field("strategy", "select", "Strategy", "策略", {
          defaultValue: "array",
          options: [
            { value: "array", label: "Array", labelZhCn: "数组" },
            { value: "first", label: "First", labelZhCn: "首个" },
            { value: "last", label: "Last", labelZhCn: "最后一个" },
            {
              value: "merge-object",
              label: "Merge objects",
              labelZhCn: "合并对象",
            },
          ],
        }),
      ),
      execute: executeJoin,
      cacheable: true,
    },
    {
      type: "flow.subflow",
      typeVersion: 1,
      label: "Subflow",
      description: "Executes an embedded workflow subgraph.",
      category: "control",
      icon: "boxes",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("body", "json", "Embedded body graph", "内嵌主体图"),
      ),
      execute: executeSubflow,
      cacheable: false,
    },
    {
      type: "human.approval",
      typeVersion: 1,
      label: "Human Approval",
      description: "Requests an approval decision and emits approval branches.",
      category: "control",
      icon: "shield-check",
      ports: [
        inputPort("in", "any"),
        outputPort("approved", "approval"),
        outputPort("rejected", "approval"),
      ],
      configSchema: schema(
        field("prompt", "text", "Approval prompt", "审批说明", {
          placeholder: "Approve writing this note?",
        }),
        field("decision", "select", "Decision", "决定", {
          options: [
            { value: "approved", label: "Approved", labelZhCn: "批准" },
            { value: "rejected", label: "Rejected", labelZhCn: "拒绝" },
            { value: "denied", label: "Denied", labelZhCn: "拒绝" },
          ],
        }),
        field("approvalId", "string", "Approval id", "审批标识"),
      ),
      execute: executeApproval,
      cacheable: false,
      sideEffectful: true,
      emitsApproval: true,
    },
    {
      type: "flow.delay",
      typeVersion: 1,
      label: "Delay",
      description: "Cancellable bounded delay that forwards its input.",
      category: "control",
      icon: "clock",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("delayMs", "integer", "Delay (ms)", "延迟（毫秒）", {
          defaultValue: 0,
          min: 0,
          max: WORKFLOW_LIMITS.maxDelayMs,
        }),
      ),
      execute: executeDelay,
      cacheable: false,
    },
    {
      type: "agent.builtin",
      typeVersion: 1,
      label: "Built-in Agent",
      description: "Runs the built-in Kveria agent through the host adapter.",
      category: "ai",
      icon: "bot",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("prompt", "text", "Prompt template", "提示词模板", {
          placeholder: "{{input}}",
        }),
        field("agentId", "string", "Agent id", "代理标识"),
        field("sessionId", "string", "Session id", "会话标识"),
      ),
      execute: executeAgent,
      cacheable: false,
      requiredCapabilities: ["agent"],
    },
    {
      type: "agent.acp",
      typeVersion: 1,
      label: "ACP Agent",
      description:
        "Runs an external ACP agent session through the host adapter.",
      category: "ai",
      icon: "bot",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("prompt", "text", "Prompt template", "提示词模板", {
          placeholder: "{{input}}",
        }),
        field("sessionId", "string", "ACP session id", "ACP 会话标识"),
      ),
      execute: executeAgent,
      cacheable: false,
      requiredCapabilities: ["agent", "agent.acp"],
    },
    {
      type: "llm.complete",
      typeVersion: 1,
      label: "LLM Complete",
      description:
        "Completes a prompt using a provider/model and credential ref.",
      category: "ai",
      icon: "sparkles",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("prompt", "text", "Prompt template", "提示词模板", {
          placeholder: "{{input}}",
        }),
        field("system", "text", "System prompt", "系统提示词"),
        field("providerId", "string", "Provider id", "提供商标识"),
        field("model", "string", "Model", "模型"),
        field("credentialRef", "string", "Credential reference", "凭据引用", {
          placeholder: "provider:openai:default",
          description:
            "Reference to a stored credential; never paste raw secrets.",
          descriptionZhCn: "引用已保存的凭据，切勿填入原始密钥。",
        }),
        field("maxTokens", "integer", "Max tokens", "最大 Token", {
          min: 1,
          max: WORKFLOW_LIMITS.maxTokens,
        }),
        field("maxCostUsd", "number", "Max cost (USD)", "最大成本（美元）", {
          min: 0,
          max: WORKFLOW_LIMITS.maxCostUsd,
        }),
      ),
      execute: executeLlmComplete,
      cacheable: false,
      requiredCapabilities: ["llm"],
    },
    {
      type: "qcce.query",
      typeVersion: 1,
      label: "QCCE Query",
      description: "Queries the QCCE evidence index through the host adapter.",
      category: "vault",
      icon: "shield",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: SEARCH_SCHEMA,
      execute: executeSearchNode,
      cacheable: false,
      requiredCapabilities: ["qcce.query"],
    },
    {
      type: "vault.search",
      typeVersion: 1,
      label: "Vault Search",
      description:
        "Searches Vault notes and evidence through the host adapter.",
      category: "vault",
      icon: "search",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: SEARCH_SCHEMA,
      execute: executeSearchNode,
      cacheable: false,
      requiredCapabilities: ["vault.read"],
    },
    {
      type: "vault.read_note",
      typeVersion: 1,
      label: "Read Vault Note",
      description: "Reads a confined Vault-relative note.",
      category: "vault",
      icon: "file-text",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: NOTE_PATH_SCHEMA,
      execute: executeVaultRead,
      cacheable: false,
      requiredCapabilities: ["vault.read"],
    },
    {
      type: "vault.write_note",
      typeVersion: 1,
      label: "Write Vault Note",
      description: "Writes a confined Vault-relative note gated by approval.",
      category: "vault",
      icon: "save",
      ports: [
        inputPort("in", "any"),
        inputPort("approval", "approval"),
        ANY_OUT,
      ],
      configSchema: schema(
        field("path", "string", "Vault-relative path", "仓库相对路径", {
          required: true,
          placeholder: "notes/summary.md",
        }),
        field("content", "text", "Content template", "内容模板", {
          placeholder: "{{input}}",
        }),
      ),
      execute: executeVaultWrite,
      cacheable: false,
      sideEffectful: true,
      requiredCapabilities: ["vault.write"],
    },
    {
      type: "canvas.add_evidence",
      typeVersion: 1,
      label: "Add Canvas Evidence",
      description:
        "Writes an evidence node to a canvas via validated commands.",
      category: "canvas",
      icon: "palette",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("canvasPath", "string", "Canvas path", "画布路径", {
          required: true,
          placeholder: "boards/research.kvcanvas",
        }),
        field("title", "string", "Evidence title", "证据标题"),
        field("text", "text", "Evidence text template", "证据文本模板", {
          placeholder: "{{input}}",
        }),
        field("citation", "string", "Citation", "引用"),
        field("sourcePath", "string", "Source note path", "来源笔记路径"),
      ),
      execute: executeCanvasEvidence,
      cacheable: false,
      sideEffectful: true,
      requiredCapabilities: ["canvas.write"],
    },
    {
      type: "canvas.generate_nodes",
      typeVersion: 1,
      label: "Generate Canvas Nodes",
      description:
        "Bakes a Canvas generator node's output into a .kvcanvas file.",
      category: "canvas",
      icon: "palette",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("canvasPath", "string", "Canvas path", "画布路径", {
          required: true,
          placeholder: "boards/animation.kvcanvas",
        }),
        field("sourceNodeId", "string", "Generator node id", "生成器节点 ID", {
          required: true,
          placeholder: "gen-1",
        }),
        field("timeMs", "number", "Bake time (ms)", "烘焙时间（毫秒）", {
          defaultValue: 0,
          min: 0,
          max: CANVAS_MOTION_LIMITS.maxDurationMs,
        }),
        field("expectedSha256", "string", "Expected SHA-256", "预期 SHA-256", {
          description:
            "Optional optimistic concurrency digest of the target canvas.",
          descriptionZhCn: "可选的目标画布乐观并发摘要。",
          placeholder: "64-character hex digest",
        }),
      ),
      execute: executeCanvasGenerateNodes,
      cacheable: false,
      sideEffectful: true,
      requiredCapabilities: ["canvas.write"],
    },
    {
      type: "canvas.render_motion",
      typeVersion: 1,
      label: "Render Canvas Motion",
      description:
        "Renders a .kvcanvas motion timeline as sanitized SVG or animated SVG.",
      category: "canvas",
      icon: "image",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("canvasPath", "string", "Canvas path", "画布路径", {
          required: true,
          placeholder: "boards/animation.kvcanvas",
        }),
        field("format", "select", "Format", "格式", {
          required: true,
          defaultValue: "svg",
          options: [
            { value: "svg", label: "SVG", labelZhCn: "SVG" },
            {
              value: "animated-svg",
              label: "Animated SVG",
              labelZhCn: "动画 SVG",
            },
          ],
        }),
        field("timeMs", "number", "Time (ms)", "时间（毫秒）", {
          defaultValue: 0,
          min: 0,
          max: CANVAS_MOTION_LIMITS.maxDurationMs,
        }),
        field("frameRate", "integer", "Frame rate (fps)", "帧率（FPS）", {
          min: 1,
          max: CANVAS_EXPORT_LIMITS.maxVideoFps,
        }),
        field("durationMs", "number", "Duration (ms)", "时长（毫秒）", {
          min: 1,
          max: CANVAS_EXPORT_LIMITS.maxVideoDurationMs,
        }),
        field("theme", "select", "Theme", "主题", {
          defaultValue: "light",
          options: [
            { value: "light", label: "Light", labelZhCn: "浅色" },
            { value: "dark", label: "Dark", labelZhCn: "深色" },
            { value: "auto", label: "Auto", labelZhCn: "自动" },
          ],
        }),
      ),
      execute: executeCanvasRenderMotion,
      cacheable: true,
      sideEffectful: false,
      requiredCapabilities: ["vault.read"],
    },
    {
      type: "mcp.tool",
      typeVersion: 1,
      label: "MCP Tool",
      description: "Invokes a capability-gated MCP server tool.",
      category: "integration",
      icon: "plug",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("server", "string", "MCP server", "MCP 服务器"),
        field("tool", "string", "Tool name", "工具名称", { required: true }),
        field("args", "json", "Tool arguments", "工具参数"),
      ),
      execute: executeTool,
      cacheable: false,
      sideEffectful: true,
      requiredCapabilities: ["mcp.tool"],
    },
    {
      type: "plugin.tool",
      typeVersion: 1,
      label: "Plugin Tool",
      description: "Invokes a capability-gated plugin tool.",
      category: "integration",
      icon: "plug",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("pluginId", "string", "Plugin id", "插件标识", {
          required: true,
        }),
        field("tool", "string", "Tool name", "工具名称", { required: true }),
        field("args", "json", "Tool arguments", "工具参数"),
      ),
      execute: executeTool,
      cacheable: false,
      sideEffectful: true,
      requiredCapabilities: ["plugin.tool"],
    },
    {
      type: "data.template",
      typeVersion: 1,
      label: "Template",
      description: "Renders a safe {{path}} template from input and variables.",
      category: "data",
      icon: "braces",
      ports: [inputPort("in", "any"), outputPort("out", "string")],
      configSchema: schema(
        field("template", "text", "Template", "模板", {
          required: true,
          placeholder: "{{input}}",
        }),
      ),
      execute: executeDataTemplate,
      cacheable: true,
    },
    {
      type: "data.transform",
      typeVersion: 1,
      label: "Transform",
      description: "Maps JSON paths and literals into a structured output.",
      category: "data",
      icon: "shuffle",
      ports: [inputPort("in", "any"), ANY_OUT],
      configSchema: schema(
        field("path", "string", "Input path", "输入路径", {
          placeholder: "data.items",
        }),
        field("mapping", "json", "Mapping", "映射", {
          description:
            "Object values starting with $. resolve input paths; $literal/$template/$path are supported.",
          descriptionZhCn:
            "以 $. 开头的值解析输入路径；支持 $literal/$template/$path。",
        }),
      ),
      execute: executeDataTransform,
      cacheable: true,
    },
    {
      type: "data.table",
      typeVersion: 1,
      label: "Table",
      description: "Renders array rows as a deterministic Markdown table.",
      category: "data",
      icon: "table",
      ports: [inputPort("in", "any"), outputPort("out", "string")],
      configSchema: schema(
        field("columns", "json", "Columns", "列", {
          description: "Optional explicit column names.",
          descriptionZhCn: "可选的显式列名数组。",
        }),
      ),
      execute: executeDataTable,
      cacheable: true,
    },
    {
      type: "export.markdown",
      typeVersion: 1,
      label: "Export Markdown",
      description: "Exports a canvas document or text as Markdown.",
      category: "export",
      icon: "file-text",
      ports: [inputPort("in", "any"), outputPort("out", "string")],
      configSchema: schema(
        field("title", "string", "Title override", "标题覆盖"),
        field("heading", "string", "Heading", "标题"),
        field("prefix", "string", "Prefix", "前缀"),
      ),
      execute: executeExportMarkdown,
      cacheable: true,
    },
    {
      type: "export.svg",
      typeVersion: 1,
      label: "Export SVG",
      description: "Exports a canvas document as sanitized SVG.",
      category: "export",
      icon: "image",
      ports: [inputPort("in", "any"), outputPort("out", "string")],
      configSchema: schema(
        field("title", "string", "Title override", "标题覆盖"),
      ),
      execute: executeExportSvg,
      cacheable: true,
    },
  ];

/**
 * Convenience lookup of core node pack registrations by canonical type.
 *
 * @param type Canonical workflow node type name.
 * @returns Registration or `undefined` when unknown.
 */
export function findCoreWorkflowNodeType(
  type: string,
): WorkflowNodeTypeRegistration | undefined {
  return CORE_WORKFLOW_NODE_TYPES.find(
    (registration) =>
      registration.type === type && registration.typeVersion === 1,
  );
}
