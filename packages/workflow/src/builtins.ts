import { WorkflowError } from "./errors.ts";
import { isPlainWorkflowRecord, workflowJsonEquals } from "./json.ts";
import { WORKFLOW_LIMITS } from "./limits.ts";
import { createWorkflowNodeTypeRegistry } from "./registry.ts";
import type {
  WorkflowGraph,
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowNodeExecutor,
  WorkflowNodeExecutorContext,
  WorkflowNodeTypeRegistration,
  WorkflowNodeTypeRegistry,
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

function invalidInput(message: string, nodeId?: string): WorkflowError {
  return new WorkflowError(
    "INVALID_INPUT",
    message,
    [],
    nodeId !== undefined ? { nodeId, retryable: false } : { retryable: false },
  );
}

function validationError(message: string, nodeId?: string): WorkflowError {
  return new WorkflowError(
    "VALIDATION_ERROR",
    message,
    [],
    nodeId !== undefined ? { nodeId, retryable: false } : { retryable: false },
  );
}

function getInputValue(
  context: WorkflowNodeExecutorContext,
  port: string,
): WorkflowJsonValue {
  return Object.prototype.hasOwnProperty.call(context.inputs, port)
    ? (context.inputs[port] ?? null)
    : null;
}

function getStringConfig(
  config: WorkflowJsonObject,
  field: string,
  nodeId: string,
): string | undefined {
  const value = config[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw validationError(`${field} must be a string.`, nodeId);
  }
  return value;
}

function getBooleanConfig(
  config: WorkflowJsonObject,
  field: string,
  nodeId: string,
): boolean | undefined {
  const value = config[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw validationError(`${field} must be a boolean.`, nodeId);
  }
  return value;
}

function getNumberConfig(
  config: WorkflowJsonObject,
  field: string,
  nodeId: string,
  options: {
    readonly integer?: boolean;
    readonly min?: number;
    readonly max?: number;
  } = {},
): number | undefined {
  const value = config[field];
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
      `${field} must be a finite ${options.integer === true ? "integer" : "number"} within bounds.`,
      nodeId,
    );
  }
  return value;
}

function extractBodyGraph(
  config: WorkflowJsonObject,
  nodeId: string,
  field = "body",
): WorkflowGraph {
  const raw = config[field];
  if (
    !isPlainWorkflowRecord(raw) ||
    !Array.isArray(raw.nodes) ||
    !Array.isArray(raw.edges)
  ) {
    throw validationError(
      `${field} must be an embedded node/edge graph.`,
      nodeId,
    );
  }
  return raw as unknown as WorkflowGraph;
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
      const child = current[segment];
      current = child as WorkflowJsonValue | undefined;
    } else {
      return undefined;
    }
  }
  return current;
}

function toPrimitiveString(value: WorkflowJsonValue, nodeId: string): string {
  if (typeof value === "string") {
    return value;
  }
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null
  ) {
    return String(value);
  }
  throw invalidInput("Operation requires a string or scalar input.", nodeId);
}

function isJsonNumberArray(
  value: WorkflowJsonValue,
): value is readonly number[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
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

/**
 * Executes `core.start`, emitting a configured constant, variable, or implicit
 * subgraph value (`item`, `index`, `iteration`, `accumulator`, `subgraphInput`).
 *
 * @param context Node execution context.
 * @returns Structured `{ out }` output.
 */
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
        `Unsupported core.start source "${source}".`,
        context.nodeId,
      );
  }
  return { outputs: { out: value } };
};

/**
 * Executes `core.end`, forwarding the received value into the run output.
 *
 * @param context Node execution context.
 * @returns Structured `{ out }` output.
 */
const executeEnd: WorkflowNodeExecutor = (context) => ({
  outputs: { out: getInputValue(context, "in") },
});

/**
 * Executes `core.transform` deterministic scalar/collection operations.
 *
 * @param context Node execution context.
 * @returns Structured `{ out }` output.
 */
const executeTransform: WorkflowNodeExecutor = (context) => {
  const config = context.config;
  const operation =
    getStringConfig(config, "operation", context.nodeId) ?? "identity";
  const input = getInputValue(context, "in");
  let result: WorkflowJsonValue;
  switch (operation) {
    case "identity":
      result = input;
      break;
    case "constant":
      result = config.value ?? null;
      break;
    case "uppercase":
      if (typeof input !== "string") {
        throw invalidInput(
          "uppercase requires a string input.",
          context.nodeId,
        );
      }
      result = input.toUpperCase();
      break;
    case "lowercase":
      if (typeof input !== "string") {
        throw invalidInput(
          "lowercase requires a string input.",
          context.nodeId,
        );
      }
      result = input.toLowerCase();
      break;
    case "concat": {
      const prefix = getStringConfig(config, "prefix", context.nodeId) ?? "";
      const suffix = getStringConfig(config, "suffix", context.nodeId) ?? "";
      result = `${prefix}${toPrimitiveString(input, context.nodeId)}${suffix}`;
      break;
    }
    case "sum":
      if (typeof input === "number" && Number.isFinite(input)) {
        result = input;
      } else if (isJsonNumberArray(input)) {
        result = input.reduce((total, value) => total + value, 0);
      } else {
        throw invalidInput(
          "sum requires a finite number or array of finite numbers.",
          context.nodeId,
        );
      }
      break;
    case "length":
      if (typeof input === "string" || Array.isArray(input)) {
        result = input.length;
      } else if (isPlainWorkflowRecord(input)) {
        result = Object.keys(input).length;
      } else {
        throw invalidInput(
          "length requires a string, array, or object input.",
          context.nodeId,
        );
      }
      break;
    case "get": {
      const path = getStringConfig(config, "path", context.nodeId) ?? "";
      result = getPathValue(input, path) ?? null;
      break;
    }
    case "json-parse": {
      if (typeof input !== "string") {
        throw invalidInput(
          "json-parse requires a string input.",
          context.nodeId,
        );
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(input) as unknown;
      } catch {
        throw invalidInput(
          "json-parse input is not valid JSON.",
          context.nodeId,
        );
      }
      try {
        assertSafeWorkflowJsonValue(parsed, {
          path: "json-parse output",
        });
      } catch (error: unknown) {
        throw invalidInput(
          error instanceof Error
            ? error.message
            : "json-parse produced unsafe JSON.",
          context.nodeId,
        );
      }
      result = parsed;
      break;
    }
    case "json-stringify":
      result = JSON.stringify(input);
      break;
    default:
      throw validationError(
        `Unsupported transform operation "${operation}".`,
        context.nodeId,
      );
  }
  return { outputs: { out: result } };
};

/**
 * Executes `core.condition` and activates only the `true` or `false` output
 * port so untaken branch nodes are skipped deterministically.
 *
 * @param context Node execution context.
 * @returns Single active branch output.
 */
const executeCondition: WorkflowNodeExecutor = (context) => {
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

/**
 * Executes `core.wait`, delaying bounded milliseconds with AbortSignal support.
 *
 * @param context Node execution context.
 * @returns Forwarded `{ out }` input after delay.
 */
const executeWait: WorkflowNodeExecutor = async (context) => {
  const delayMs =
    getNumberConfig(context.config, "delayMs", context.nodeId, {
      integer: true,
      min: 0,
      max: WORKFLOW_LIMITS.maxDelayMs,
    }) ?? 0;
  await abortableDelay(delayMs, context.signal);
  return { outputs: { out: getInputValue(context, "in") } };
};

/**
 * Executes `core.approval` stub respecting `runPolicy.approvalMode` and
 * emitting an approval-typed branch value.
 *
 * @param context Node execution context.
 * @returns Single active `approved` or `rejected` output.
 */
const executeApproval: WorkflowNodeExecutor = (context) => {
  if (context.policy.approvalMode === "never") {
    throw new WorkflowError(
      "CAPABILITY_DENIED",
      "Approval nodes are disabled by approvalMode: never.",
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  const rawDecision =
    getStringConfig(context.config, "decision", context.nodeId) ?? "approved";
  if (
    rawDecision !== "approved" &&
    rawDecision !== "rejected" &&
    rawDecision !== "denied"
  ) {
    throw validationError(
      "approval decision must be approved or rejected.",
      context.nodeId,
    );
  }
  const decision = rawDecision === "approved" ? "approved" : "rejected";
  const approvalId =
    getStringConfig(context.config, "approvalId", context.nodeId) ??
    `${context.nodeId}:approval`;
  const value: WorkflowJsonValue = {
    approvalId,
    decision,
    approved: decision === "approved",
  };
  const outputs: Record<string, WorkflowJsonValue> =
    decision === "approved" ? { approved: value } : { rejected: value };
  return { outputs };
};

/**
 * Executes `core.loop` fixed/conditional iterations over an embedded body graph.
 *
 * @param context Node execution context.
 * @returns Final or collected iteration outputs.
 */
const executeLoop: WorkflowNodeExecutor = async (context) => {
  const body = extractBodyGraph(context.config, context.nodeId);
  const maxIterations =
    getNumberConfig(context.config, "maxIterations", context.nodeId, {
      integer: true,
      min: 1,
      max: WORKFLOW_LIMITS.maxLoopIterations,
    }) ?? 1;
  const collect =
    getBooleanConfig(context.config, "collect", context.nodeId) ?? false;
  const stopWhenTruthy =
    getBooleanConfig(context.config, "stopWhenTruthy", context.nodeId) ?? false;
  const hasStopValue = Object.prototype.hasOwnProperty.call(
    context.config,
    "stopValue",
  );
  const stopValue = context.config.stopValue ?? null;
  let current = Object.prototype.hasOwnProperty.call(context.inputs, "in")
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

async function runBoundedIterations<T>(
  count: number,
  concurrency: number,
  worker: (index: number) => Promise<T>,
): Promise<T[]> {
  const results = new Array<T>(count);
  let nextIndex = 0;
  let firstError: unknown;
  const workerCount = Math.max(1, Math.min(concurrency, count));
  const runners: Promise<void>[] = [];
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
      : new WorkflowError(
          "NODE_FAILED",
          typeof firstError === "string"
            ? firstError
            : "Nested graph execution failed.",
        );
  }
  return results;
}

function createLinkedController(parent: AbortSignal): {
  readonly controller: AbortController;
  readonly dispose: () => void;
} {
  const controller = new AbortController();
  if (parent.aborted) {
    controller.abort();
    return { controller, dispose: () => undefined };
  }
  const onAbort = (): void => controller.abort();
  parent.addEventListener("abort", onAbort, { once: true });
  return {
    controller,
    dispose: () => parent.removeEventListener("abort", onAbort),
  };
}

/**
 * Executes `core.foreach` sequentially over an array input with an embedded
 * body graph and collects ordered results.
 *
 * @param context Node execution context.
 * @returns Array of per-item body outputs.
 */
const executeForeach: WorkflowNodeExecutor = async (context) => {
  const body = extractBodyGraph(context.config, context.nodeId);
  const items = getInputValue(context, "items");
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
    const result = await context.runSubgraph(body, items[index] ?? null, {
      item: items[index] ?? null,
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

/**
 * Executes `core.map` concurrently over an array input with bounded
 * concurrency and deterministic result ordering.
 *
 * @param context Node execution context.
 * @returns Ordered array of per-item body outputs.
 */
const executeMap: WorkflowNodeExecutor = async (context) => {
  const body = extractBodyGraph(context.config, context.nodeId);
  const items = getInputValue(context, "items");
  if (!Array.isArray(items)) {
    throw invalidInput("map requires an array input.", context.nodeId);
  }
  if (items.length > WORKFLOW_LIMITS.maxLoopIterations) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `map exceeds ${WORKFLOW_LIMITS.maxLoopIterations} items.`,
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
  const linked = createLinkedController(context.signal);
  const results = await runBoundedIterations(
    items.length,
    concurrency,
    async (index) => {
      const item = items[index] ?? null;
      const result = await context.runSubgraph(body, item, {
        item,
        index,
        iteration: index,
        accumulator: null,
        concurrency: 1,
        signal: linked.controller.signal,
      });
      return result.output;
    },
  ).catch((error: unknown) => {
    linked.controller.abort();
    throw error;
  });
  linked.dispose();
  return { outputs: { out: results } };
};

/**
 * Executes `core.fanout` by running embedded branch graphs in parallel over one
 * shared input with bounded concurrency and deterministic branch ordering.
 *
 * @param context Node execution context.
 * @returns Ordered array of branch outputs.
 */
const executeFanout: WorkflowNodeExecutor = async (context) => {
  const rawBranches = context.config.branches;
  if (!Array.isArray(rawBranches) || rawBranches.length === 0) {
    throw validationError(
      "fanout requires a non-empty branches array.",
      context.nodeId,
    );
  }
  if (rawBranches.length > WORKFLOW_LIMITS.maxFanoutBranches) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `fanout exceeds ${WORKFLOW_LIMITS.maxFanoutBranches} branches.`,
      [],
      { nodeId: context.nodeId, retryable: false },
    );
  }
  const branches = rawBranches.map((branch, index) => {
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
    return branch as unknown as WorkflowGraph;
  });
  const concurrency =
    getNumberConfig(context.config, "concurrency", context.nodeId, {
      integer: true,
      min: 1,
      max: WORKFLOW_LIMITS.maxParallelNodes,
    }) ?? context.policy.maxParallelNodes;
  const input = getInputValue(context, "in");
  const linked = createLinkedController(context.signal);
  const results = await runBoundedIterations(
    branches.length,
    concurrency,
    async (index) => {
      const branch = branches[index];
      if (branch === undefined) {
        return null;
      }
      const result = await context.runSubgraph(branch, input, {
        index,
        iteration: index,
        concurrency: 1,
        signal: linked.controller.signal,
      });
      return result.output;
    },
  ).catch((error: unknown) => {
    linked.controller.abort();
    throw error;
  });
  linked.dispose();
  return { outputs: { out: results } };
};

function shallowMergeObjects(
  values: readonly WorkflowJsonValue[],
  nodeId: string,
): WorkflowJsonObject {
  const merged: Record<string, WorkflowJsonValue> = {};
  for (const value of values) {
    if (!isPlainWorkflowRecord(value)) {
      throw invalidInput("merge requires object inputs.", nodeId);
    }
    for (const [key, child] of Object.entries(value)) {
      merged[key] = child as WorkflowJsonValue;
    }
  }
  return merged;
}

function deepMergeObjects(
  values: readonly WorkflowJsonValue[],
  nodeId: string,
): WorkflowJsonObject {
  const merged: Record<string, WorkflowJsonValue> = {};
  const merge = (
    target: Record<string, WorkflowJsonValue>,
    source: WorkflowJsonObject,
  ): void => {
    for (const [key, value] of Object.entries(source)) {
      const existing = target[key];
      if (isPlainWorkflowRecord(existing) && isPlainWorkflowRecord(value)) {
        const nested: Record<string, WorkflowJsonValue> = { ...existing };
        merge(nested, value as WorkflowJsonObject);
        target[key] = nested;
      } else {
        target[key] = value;
      }
    }
  };
  for (const value of values) {
    if (!isPlainWorkflowRecord(value)) {
      throw invalidInput("merge requires object inputs.", nodeId);
    }
    merge(merged, value as WorkflowJsonObject);
  }
  return merged;
}

/**
 * Executes `core.join`, collecting active inputs from its multi-input port.
 *
 * @param context Node execution context.
 * @returns Joined value (array by default, or first/last/merged object).
 */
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
    case "merge-object":
      output = shallowMergeObjects(values, context.nodeId);
      break;
    default:
      throw validationError(
        `Unsupported join strategy "${strategy}".`,
        context.nodeId,
      );
  }
  return { outputs: { out: output } };
};

/**
 * Executes `core.merge`, combining object inputs using shallow/deep merge or
 * array collection strategies.
 *
 * @param context Node execution context.
 * @returns Merged object or array.
 */
const executeMerge: WorkflowNodeExecutor = (context) => {
  const raw = getInputValue(context, "in");
  const values: readonly WorkflowJsonValue[] = Array.isArray(raw) ? raw : [raw];
  const strategy =
    getStringConfig(context.config, "strategy", context.nodeId) ??
    "shallow-merge";
  let output: WorkflowJsonValue;
  switch (strategy) {
    case "shallow-merge":
      output = shallowMergeObjects(values, context.nodeId);
      break;
    case "deep-merge":
      output = deepMergeObjects(values, context.nodeId);
      break;
    case "array":
      output = values;
      break;
    default:
      throw validationError(
        `Unsupported merge strategy "${strategy}".`,
        context.nodeId,
      );
  }
  return { outputs: { out: output } };
};

/**
 * Executes `core.subflow` by running an embedded subgraph and returning its
 * output.
 *
 * @param context Node execution context.
 * @returns Embedded subgraph output.
 */
const executeSubflow: WorkflowNodeExecutor = async (context) => {
  const body = extractBodyGraph(context.config, context.nodeId);
  const result = await context.runSubgraph(body, getInputValue(context, "in"), {
    concurrency: context.policy.maxParallelNodes,
  });
  return { outputs: { out: result.output } };
};

const TEXT_TRANSFORM_INPUT = inputPort("in", "any", { required: true });
const ANY_OUTPUT = outputPort("out", "any");

/**
 * Built-in runtime contract node registrations for minimal test/control
 * execution: start/end, transform, condition, loop/foreach/map, fan-out/join,
 * merge, wait/delay, approval stub, and subflow.
 */
export const BUILTIN_WORKFLOW_NODE_TYPES: readonly WorkflowNodeTypeRegistration[] =
  [
    {
      type: "core.start",
      typeVersion: 1,
      label: "Start",
      description: "Emits a configured constant, variable, or subgraph value.",
      ports: [ANY_OUTPUT],
      execute: executeStart,
      cacheable: true,
    },
    {
      type: "core.end",
      typeVersion: 1,
      label: "End",
      description: "Terminates a branch and forwards its value as run output.",
      ports: [inputPort("in", "any"), ANY_OUTPUT],
      execute: executeEnd,
      cacheable: true,
    },
    {
      type: "core.transform",
      typeVersion: 1,
      label: "Transform",
      description: "Deterministic scalar/collection transformation.",
      ports: [TEXT_TRANSFORM_INPUT, ANY_OUTPUT],
      execute: executeTransform,
      cacheable: true,
    },
    {
      type: "core.condition",
      typeVersion: 1,
      label: "Condition",
      description: "Branches into one active true/false output port.",
      ports: [
        TEXT_TRANSFORM_INPUT,
        outputPort("true", "any"),
        outputPort("false", "any"),
      ],
      execute: executeCondition,
      cacheable: true,
    },
    {
      type: "core.wait",
      typeVersion: 1,
      label: "Wait",
      description: "Cancellable bounded delay that forwards its input.",
      ports: [inputPort("in", "any"), ANY_OUTPUT],
      execute: executeWait,
      cacheable: false,
    },
    {
      type: "core.approval",
      typeVersion: 1,
      label: "Approval Stub",
      description: "Emits an approval-typed decision branch.",
      ports: [
        inputPort("in", "any"),
        outputPort("approved", "approval"),
        outputPort("rejected", "approval"),
      ],
      execute: executeApproval,
      cacheable: false,
      sideEffectful: true,
      emitsApproval: true,
    },
    {
      type: "core.loop",
      typeVersion: 1,
      label: "Loop",
      description: "Runs an embedded body graph up to bounded iterations.",
      ports: [inputPort("in", "any"), ANY_OUTPUT],
      execute: executeLoop,
      cacheable: false,
      isLoop: true,
    },
    {
      type: "core.foreach",
      typeVersion: 1,
      label: "For Each",
      description: "Sequentially maps array items through an embedded body.",
      ports: [inputPort("items", "any", { required: true }), ANY_OUTPUT],
      execute: executeForeach,
      cacheable: false,
      isLoop: true,
    },
    {
      type: "core.map",
      typeVersion: 1,
      label: "Map",
      description: "Maps array items concurrently through an embedded body.",
      ports: [inputPort("items", "any", { required: true }), ANY_OUTPUT],
      execute: executeMap,
      cacheable: false,
      isLoop: true,
    },
    {
      type: "core.fanout",
      typeVersion: 1,
      label: "Fan Out",
      description: "Runs embedded branch graphs in parallel over one input.",
      ports: [inputPort("in", "any"), ANY_OUTPUT],
      execute: executeFanout,
      cacheable: false,
    },
    {
      type: "core.join",
      typeVersion: 1,
      label: "Join",
      description: "Collects active multi-port upstream values.",
      ports: [
        inputPort("in", "any", { required: true, multiple: true }),
        ANY_OUTPUT,
      ],
      execute: executeJoin,
      cacheable: true,
    },
    {
      type: "core.merge",
      typeVersion: 1,
      label: "Merge",
      description: "Merges multi-port object inputs.",
      ports: [
        inputPort("in", "json", { required: true, multiple: true }),
        outputPort("out", "json"),
      ],
      execute: executeMerge,
      cacheable: true,
    },
    {
      type: "core.subflow",
      typeVersion: 1,
      label: "Subflow",
      description: "Executes an embedded workflow subgraph.",
      ports: [inputPort("in", "any"), ANY_OUTPUT],
      execute: executeSubflow,
      cacheable: false,
    },
  ];

/** Built-in registry instance with all core control/test primitives. */
export const BUILTIN_WORKFLOW_REGISTRY: WorkflowNodeTypeRegistry =
  createWorkflowNodeTypeRegistry(BUILTIN_WORKFLOW_NODE_TYPES);

/** Types of built-in node registrations with embedded graph config schema. */
export const WORKFLOW_EMBEDDED_GRAPH_NODE_TYPES: ReadonlySet<string> = new Set([
  "core.loop",
  "core.foreach",
  "core.map",
  "core.subflow",
]);
