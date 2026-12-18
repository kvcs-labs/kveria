import { WorkflowError } from "./errors.ts";
import { WORKFLOW_LIMITS } from "./limits.ts";
import type {
  ResolvedWorkflowRunPolicy,
  WorkflowApprovalMode,
  WorkflowRunPolicy,
} from "./types.ts";

/** Default resolved run policy materialized for documents omitting optional fields. */
export const DEFAULT_WORKFLOW_RUN_POLICY: ResolvedWorkflowRunPolicy = {
  maxDurationMs: 300_000,
  maxCostUsd: 10,
  maxTokens: 1_000_000,
  maxParallelNodes: 4,
  approvalMode: "prompt",
  defaultNodeTimeoutMs: 60_000,
  defaultMaxAttempts: 1,
  defaultRetryBackoffMs: 100,
  defaultRetryBackoffMultiplier: 2,
  failFast: true,
  cacheEnabled: true,
};

const APPROVAL_MODES: ReadonlySet<string> = new Set<WorkflowApprovalMode>([
  "never",
  "prompt",
  "allow",
]);

function isIntegerInRange(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function assertFiniteNumberRange(
  value: unknown,
  name: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw new WorkflowError(
      "INVALID_RUN_POLICY",
      `${name} must be a finite number between ${min} and ${max}.`,
    );
  }
  return value;
}

function assertIntegerRange(
  value: unknown,
  name: string,
  min: number,
  max: number,
): number {
  if (!isIntegerInRange(value, min, max)) {
    throw new WorkflowError(
      "INVALID_RUN_POLICY",
      `${name} must be an integer between ${min} and ${max}.`,
    );
  }
  return value;
}

/**
 * Resolves and validates optional run policy fields with deterministic safe
 * defaults for `maxDurationMs`, budgets, concurrency, approval, and retries.
 *
 * Complexity: Time `O(1)`, Space `O(1)`.
 *
 * @param policy Optional raw or validated run policy object.
 * @returns Normalized policy with every field materialized.
 * @throws {WorkflowError} If any supplied field violates bounds or types.
 */
export function resolveWorkflowRunPolicy(
  policy: WorkflowRunPolicy | undefined = undefined,
): ResolvedWorkflowRunPolicy {
  const source = policy ?? {};
  const maxDurationMs =
    source.maxDurationMs === undefined
      ? DEFAULT_WORKFLOW_RUN_POLICY.maxDurationMs
      : assertIntegerRange(
          source.maxDurationMs,
          "runPolicy.maxDurationMs",
          1,
          WORKFLOW_LIMITS.maxRunDurationMs,
        );
  const maxCostUsd =
    source.maxCostUsd === undefined
      ? DEFAULT_WORKFLOW_RUN_POLICY.maxCostUsd
      : assertFiniteNumberRange(
          source.maxCostUsd,
          "runPolicy.maxCostUsd",
          0,
          WORKFLOW_LIMITS.maxCostUsd,
        );
  const maxTokens =
    source.maxTokens === undefined
      ? DEFAULT_WORKFLOW_RUN_POLICY.maxTokens
      : assertIntegerRange(
          source.maxTokens,
          "runPolicy.maxTokens",
          0,
          WORKFLOW_LIMITS.maxTokens,
        );
  const maxParallelNodes =
    source.maxParallelNodes === undefined
      ? DEFAULT_WORKFLOW_RUN_POLICY.maxParallelNodes
      : assertIntegerRange(
          source.maxParallelNodes,
          "runPolicy.maxParallelNodes",
          1,
          WORKFLOW_LIMITS.maxParallelNodes,
        );
  let approvalMode: WorkflowApprovalMode =
    DEFAULT_WORKFLOW_RUN_POLICY.approvalMode;
  if (source.approvalMode !== undefined) {
    if (
      typeof source.approvalMode !== "string" ||
      !APPROVAL_MODES.has(source.approvalMode)
    ) {
      throw new WorkflowError(
        "INVALID_RUN_POLICY",
        "runPolicy.approvalMode must be never, prompt, or allow.",
      );
    }
    approvalMode = source.approvalMode;
  }
  const defaultNodeTimeoutMs =
    source.defaultNodeTimeoutMs === undefined
      ? DEFAULT_WORKFLOW_RUN_POLICY.defaultNodeTimeoutMs
      : assertIntegerRange(
          source.defaultNodeTimeoutMs,
          "runPolicy.defaultNodeTimeoutMs",
          1,
          WORKFLOW_LIMITS.maxNodeTimeoutMs,
        );
  const defaultMaxAttempts =
    source.defaultMaxAttempts === undefined
      ? DEFAULT_WORKFLOW_RUN_POLICY.defaultMaxAttempts
      : assertIntegerRange(
          source.defaultMaxAttempts,
          "runPolicy.defaultMaxAttempts",
          1,
          WORKFLOW_LIMITS.maxAttempts,
        );
  const defaultRetryBackoffMs =
    source.defaultRetryBackoffMs === undefined
      ? DEFAULT_WORKFLOW_RUN_POLICY.defaultRetryBackoffMs
      : assertIntegerRange(
          source.defaultRetryBackoffMs,
          "runPolicy.defaultRetryBackoffMs",
          0,
          WORKFLOW_LIMITS.maxRetryBackoffMs,
        );
  const defaultRetryBackoffMultiplier =
    source.defaultRetryBackoffMultiplier === undefined
      ? DEFAULT_WORKFLOW_RUN_POLICY.defaultRetryBackoffMultiplier
      : assertFiniteNumberRange(
          source.defaultRetryBackoffMultiplier,
          "runPolicy.defaultRetryBackoffMultiplier",
          1,
          WORKFLOW_LIMITS.maxRetryBackoffMultiplier,
        );
  let failFast = DEFAULT_WORKFLOW_RUN_POLICY.failFast;
  if (source.failFast !== undefined) {
    if (typeof source.failFast !== "boolean") {
      throw new WorkflowError(
        "INVALID_RUN_POLICY",
        "runPolicy.failFast must be a boolean.",
      );
    }
    failFast = source.failFast;
  }
  let cacheEnabled = DEFAULT_WORKFLOW_RUN_POLICY.cacheEnabled;
  if (source.cacheEnabled !== undefined) {
    if (typeof source.cacheEnabled !== "boolean") {
      throw new WorkflowError(
        "INVALID_RUN_POLICY",
        "runPolicy.cacheEnabled must be a boolean.",
      );
    }
    cacheEnabled = source.cacheEnabled;
  }
  return {
    maxDurationMs,
    maxCostUsd,
    maxTokens,
    maxParallelNodes,
    approvalMode,
    defaultNodeTimeoutMs,
    defaultMaxAttempts,
    defaultRetryBackoffMs,
    defaultRetryBackoffMultiplier,
    failFast,
    cacheEnabled,
  };
}
