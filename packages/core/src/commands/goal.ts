import type {
  GoalChecklistItem,
  SessionGoalRecord,
  SessionGoalStatus,
} from "../harness/harness-database.ts";
import { CommandExecutionError } from "./catalog.ts";
import {
  currentTimestamp,
  requireSession,
  resolveTargetSessionId,
} from "./helpers.ts";
import type {
  CommandDefinition,
  CoreCommandContext,
  GoalBudgetEvaluation,
  GoalCommandResult,
} from "./types.ts";

const COST_EPSILON = 1e-9;

/** Options accepted by `evaluateGoalBudget`. */
export interface EvaluateGoalBudgetOptions {
  /** Additional turns anticipated for the next execution step (default `0`). */
  readonly additionalTurns?: number;
  /** Additional estimated USD cost for the next execution step (default `0`). */
  readonly additionalCostUsd?: number;
}

/** Options accepted by `formatGoalForZone2`. */
export interface FormatGoalForZone2Options {
  /** When `true`, renders paused/completed/cancelled goals as well as active ones (default `false`). */
  readonly includeInactive?: boolean;
}

/**
 * Evaluates whether a session-bound `Goal` slot remains within its configured
 * turn and USD cost caps, optionally projecting an upcoming turn or cost delta.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param goal Persisted `SessionGoalRecord` to evaluate.
 * @param options Optional turn and cost deltas for pre-flight budget gating.
 * @returns Structured `GoalBudgetEvaluation` with remaining budget and status.
 */
export function evaluateGoalBudget(
  goal: SessionGoalRecord,
  options?: EvaluateGoalBudgetOptions,
): GoalBudgetEvaluation {
  const additionalTurns = options?.additionalTurns ?? 0;
  const additionalCostUsd = options?.additionalCostUsd ?? 0;

  if (!Number.isInteger(additionalTurns) || additionalTurns < 0) {
    throw new Error(
      `additionalTurns must be a non-negative integer; received ${String(additionalTurns)}.`,
    );
  }
  if (!Number.isFinite(additionalCostUsd) || additionalCostUsd < 0) {
    throw new Error(
      `additionalCostUsd must be a finite non-negative number; received ${String(additionalCostUsd)}.`,
    );
  }

  const projectedTurnsUsed = goal.turnsUsed + additionalTurns;
  const projectedSpentCostUsd = Number(
    (goal.spentCostUsd + additionalCostUsd).toFixed(8),
  );
  const remainingTurns =
    goal.maxTurns === null
      ? null
      : Math.max(0, goal.maxTurns - projectedTurnsUsed);
  const remainingCostUsd =
    goal.maxCostUsd === null
      ? null
      : Math.max(
          0,
          Number((goal.maxCostUsd - projectedSpentCostUsd).toFixed(8)),
        );

  if (goal.status !== "active") {
    return {
      allowed: false,
      effectiveStatus: goal.status,
      reasonCode: "goal_inactive",
      reason:
        goal.pauseReason ??
        `Goal is ${goal.status} and cannot execute additional turns.`,
      projectedTurnsUsed,
      projectedSpentCostUsd,
      remainingTurns,
      remainingCostUsd,
    };
  }

  if (goal.maxTurns !== null) {
    const turnsExceeded =
      additionalTurns > 0
        ? projectedTurnsUsed > goal.maxTurns
        : goal.turnsUsed >= goal.maxTurns;
    if (turnsExceeded) {
      return {
        allowed: false,
        effectiveStatus: "paused_budget",
        reasonCode: "max_turns_reached",
        reason: `Turn budget reached (${projectedTurnsUsed}/${goal.maxTurns} turns).`,
        projectedTurnsUsed,
        projectedSpentCostUsd,
        remainingTurns,
        remainingCostUsd,
      };
    }
  }

  if (goal.maxCostUsd !== null) {
    const costExceeded =
      goal.maxCostUsd === 0
        ? additionalCostUsd > COST_EPSILON || goal.spentCostUsd > COST_EPSILON
        : additionalCostUsd > 0
          ? projectedSpentCostUsd > goal.maxCostUsd + COST_EPSILON
          : goal.spentCostUsd >= goal.maxCostUsd - COST_EPSILON;
    if (costExceeded) {
      return {
        allowed: false,
        effectiveStatus: "paused_budget",
        reasonCode: "max_cost_reached",
        reason: `Cost budget reached ($${projectedSpentCostUsd.toFixed(4)} / $${goal.maxCostUsd.toFixed(4)}).`,
        projectedTurnsUsed,
        projectedSpentCostUsd,
        remainingTurns,
        remainingCostUsd,
      };
    }
  }

  return {
    allowed: true,
    effectiveStatus: "active",
    reasonCode: "ok",
    reason: "Within goal turn and cost budget.",
    projectedTurnsUsed,
    projectedSpentCostUsd,
    remainingTurns,
    remainingCostUsd,
  };
}

/**
 * Formats a session-bound `Goal` slot into a deterministic trailing Zone 2
 * projection block. By default, returns `""` once the goal is completed,
 * cancelled, or paused (`ADR-0012` Goal Option 3A).
 *
 * Time Complexity: O(C), where C is the number of checklist items.
 * Space Complexity: O(C).
 *
 * @param goal Persisted `SessionGoalRecord` or `null`/`undefined`.
 * @param options Optional projection flags.
 * @returns Deterministic Zone 2 text block or `""`.
 */
export function formatGoalForZone2(
  goal: SessionGoalRecord | null | undefined,
  options?: FormatGoalForZone2Options,
): string {
  if (goal === null || goal === undefined) {
    return "";
  }
  if (!options?.includeInactive && goal.status !== "active") {
    return "";
  }

  const lines: string[] = [
    `goal_status: ${goal.status}`,
    `goal_objective: ${goal.objective}`,
  ];

  if (goal.maxTurns !== null) {
    lines.push(`goal_budget_turns: ${goal.turnsUsed}/${goal.maxTurns}`);
  } else {
    lines.push(`goal_turns_used: ${goal.turnsUsed}`);
  }

  if (goal.maxCostUsd !== null) {
    lines.push(
      `goal_budget_cost_usd: ${goal.spentCostUsd.toFixed(4)}/${goal.maxCostUsd.toFixed(4)}`,
    );
  } else if (goal.spentCostUsd > 0) {
    lines.push(`goal_spent_cost_usd: ${goal.spentCostUsd.toFixed(4)}`);
  }

  if (goal.pauseReason !== null) {
    lines.push(`goal_pause_reason: ${goal.pauseReason}`);
  }

  if (goal.checklist.length > 0) {
    lines.push("goal_checklist:");
    for (const item of goal.checklist) {
      const marker = item.done ? "x" : " ";
      lines.push(`- [${marker}] (${item.id}) ${item.label}`);
    }
  }

  return lines.join("\n");
}

function parseChecklistEntries(
  rawItems: readonly string[] | undefined,
): GoalChecklistItem[] {
  if (rawItems === undefined || rawItems.length === 0) {
    return [];
  }
  const items: GoalChecklistItem[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]!.trim();
    if (raw.length === 0) {
      continue;
    }
    let done = false;
    let label = raw;
    if (raw.startsWith("[x]") || raw.startsWith("[X]")) {
      done = true;
      label = raw.slice(3).trim();
    } else if (raw.startsWith("[ ]")) {
      done = false;
      label = raw.slice(3).trim();
    } else if (raw.toLowerCase().startsWith("done:")) {
      done = true;
      label = raw.slice(5).trim();
    }
    if (label.length === 0) {
      throw new CommandExecutionError(
        `Checklist item ${i + 1} label must not be empty.`,
        "VALIDATION_FAILED",
        "items",
      );
    }
    items.push({
      id: `item-${i + 1}`,
      label,
      done,
    });
  }
  return items;
}

function requireGoal(
  context: CoreCommandContext,
  sessionId: string,
): SessionGoalRecord {
  const goal = context.harnessDatabase.getSessionGoal(sessionId);
  if (goal === undefined) {
    throw new CommandExecutionError(
      `No goal configured for session '${sessionId}'. Set one with /goal set.`,
      "VALIDATION_FAILED",
      "goal",
    );
  }
  return goal;
}

function resolveChecklistTargetIndex(
  checklist: readonly GoalChecklistItem[],
  itemRef: string,
): number {
  const trimmed = itemRef.trim();
  const byId = checklist.findIndex((item) => item.id === trimmed);
  if (byId >= 0) {
    return byId;
  }
  if (/^\d+$/.test(trimmed)) {
    const ordinal = Number(trimmed);
    if (ordinal >= 1 && ordinal <= checklist.length) {
      return ordinal - 1;
    }
  }
  throw new CommandExecutionError(
    `Checklist item '${trimmed}' not found on the current goal.`,
    "VALIDATION_FAILED",
    "itemId",
  );
}

/**
 * Creates the schema-validated `/goal` command definition (`set`, `check`,
 * `status`, `pause`, `resume`, `cancel`) backed by `harness.sqlite`
 * `session_goals` (`HARNESS_SCHEMA_VERSION = 3`).
 *
 * @returns `CommandDefinition` for `/goal`.
 */
export function createGoalCommandDefinition(): CommandDefinition<
  CoreCommandContext,
  GoalCommandResult
> {
  return {
    name: "goal",
    description:
      "Bind, inspect, check, pause, resume, or cancel a session-bound Goal with turn and cost budgets.",
    category: "goal",
    surfaces: ["chat", "palette", "cli"],
    mutatesDiskFiles: false,
    defaultSubcommand: "status",
    usage: "/goal <set|check|status|pause|resume|cancel> [options]",
    examples: [
      '/goal set "Audit ADR-0012 invariants" --item "Review schema" --item "Run tests" --max-turns 6 --max-cost 0.25',
      "/goal check item-1",
      "/goal status",
      '/goal pause "Awaiting user approval"',
      "/goal resume --max-turns 10",
      "/goal cancel",
    ],
    subcommands: [
      {
        name: "set",
        description:
          "Create or replace the active session Goal with optional checklist and turn/cost budget.",
        args: [
          {
            name: "objective",
            type: "string",
            description: "Plain-language goal objective.",
            required: true,
            positionalIndex: 0,
            flag: "objective",
            shortFlag: "o",
            placeholder: "Objective",
          },
          {
            name: "items",
            type: "string",
            description:
              "Checklist item label (repeatable; prefix with '[x]' or 'done:' to mark complete).",
            flag: "item",
            shortFlag: "c",
            multiple: true,
            placeholder: "Checklist step",
          },
          {
            name: "maxTurns",
            type: "int",
            description: "Maximum autonomous turns allowed before pausing.",
            flag: "max-turns",
            shortFlag: "n",
            min: 1,
          },
          {
            name: "maxCostUsd",
            type: "number",
            description: "Maximum USD budget allowed before pausing.",
            flag: "max-cost",
            shortFlag: "m",
            min: 0,
          },
          {
            name: "sessionId",
            type: "string",
            description: "Target session ID (defaults to active session).",
            flag: "session",
            shortFlag: "s",
          },
        ],
        handler(args, context) {
          const sessionId = resolveTargetSessionId(context, args.sessionId);
          requireSession(context, sessionId);
          const objective = String(args.objective);
          const checklist = parseChecklistEntries(
            args.items as readonly string[] | undefined,
          );
          const maxTurns =
            typeof args.maxTurns === "number" ? args.maxTurns : null;
          const maxCostUsd =
            typeof args.maxCostUsd === "number" ? args.maxCostUsd : null;
          const now = currentTimestamp(context);

          const saved = context.harnessDatabase.upsertSessionGoal({
            sessionId,
            objective,
            checklist,
            maxTurns,
            maxCostUsd,
            spentCostUsd: 0,
            turnsUsed: 0,
            status: "active",
            pauseReason: null,
            createdAt: now,
            updatedAt: now,
          });
          const budgetEvaluation = evaluateGoalBudget(saved);
          const zone2Projection = formatGoalForZone2(saved);

          return {
            command: "goal",
            action: "set",
            mutatesDiskFiles: false,
            sessionId,
            goal: saved,
            budgetEvaluation,
            zone2Projection,
            summary: `Set active goal for session '${sessionId}': ${saved.objective}.`,
          };
        },
      },
      {
        name: "check",
        description:
          "Update a checklist item, record turn/cost progress, or mark the goal completed.",
        args: [
          {
            name: "itemId",
            type: "string",
            description:
              "Checklist item ID (e.g. 'item-1') or 1-based ordinal index.",
            positionalIndex: 0,
            flag: "item",
            shortFlag: "i",
          },
          {
            name: "done",
            type: "boolean",
            description: "Target completion state for the checklist item.",
            flag: "done",
            defaultValue: true,
          },
          {
            name: "addTurns",
            type: "int",
            description: "Increment turns used and re-evaluate turn budget.",
            flag: "add-turns",
            min: 0,
          },
          {
            name: "addCostUsd",
            type: "number",
            description:
              "Increment USD cost spent and re-evaluate cost budget.",
            flag: "add-cost",
            min: 0,
          },
          {
            name: "complete",
            type: "boolean",
            description: "Mark the overall goal as completed.",
            flag: "complete",
            defaultValue: false,
          },
          {
            name: "sessionId",
            type: "string",
            description: "Target session ID (defaults to active session).",
            flag: "session",
            shortFlag: "s",
          },
        ],
        handler(args, context) {
          const sessionId = resolveTargetSessionId(context, args.sessionId);
          requireSession(context, sessionId);
          const existing = requireGoal(context, sessionId);

          const checklist = [...existing.checklist];
          if (typeof args.itemId === "string") {
            const idx = resolveChecklistTargetIndex(checklist, args.itemId);
            const target = checklist[idx]!;
            checklist[idx] = {
              id: target.id,
              label: target.label,
              done: Boolean(args.done ?? true),
            };
          }

          const addTurns =
            typeof args.addTurns === "number" ? args.addTurns : 0;
          const addCostUsd =
            typeof args.addCostUsd === "number" ? args.addCostUsd : 0;
          const nextTurnsUsed = existing.turnsUsed + addTurns;
          const nextSpentCostUsd = Number(
            (existing.spentCostUsd + addCostUsd).toFixed(8),
          );

          let nextStatus: SessionGoalStatus = existing.status;
          let nextPauseReason = existing.pauseReason;

          if (args.complete === true) {
            nextStatus = "completed";
            nextPauseReason = null;
          } else if (existing.status === "active") {
            const candidate: SessionGoalRecord = {
              ...existing,
              checklist,
              turnsUsed: nextTurnsUsed,
              spentCostUsd: nextSpentCostUsd,
            };
            const evalResult = evaluateGoalBudget(candidate);
            if (
              !evalResult.allowed &&
              evalResult.effectiveStatus === "paused_budget"
            ) {
              nextStatus = "paused_budget";
              nextPauseReason = evalResult.reason;
            }
          }

          const updated = context.harnessDatabase.upsertSessionGoal({
            sessionId,
            objective: existing.objective,
            checklist,
            maxTurns: existing.maxTurns,
            maxCostUsd: existing.maxCostUsd,
            spentCostUsd: nextSpentCostUsd,
            turnsUsed: nextTurnsUsed,
            status: nextStatus,
            pauseReason: nextPauseReason,
            updatedAt: currentTimestamp(context),
          });
          const budgetEvaluation = evaluateGoalBudget(updated);
          const zone2Projection = formatGoalForZone2(updated);

          return {
            command: "goal",
            action: "check",
            mutatesDiskFiles: false,
            sessionId,
            goal: updated,
            budgetEvaluation,
            zone2Projection,
            summary:
              updated.status === "completed"
                ? `Goal completed for session '${sessionId}'.`
                : updated.status === "paused_budget"
                  ? `Goal paused on budget limit for session '${sessionId}': ${updated.pauseReason ?? "budget reached"}.`
                  : `Updated goal progress for session '${sessionId}' (${updated.checklist.filter((i) => i.done).length}/${updated.checklist.length} checklist done).`,
          };
        },
      },
      {
        name: "status",
        description:
          "Inspect the current session Goal, checklist progress, budget evaluation, and Zone 2 projection.",
        args: [
          {
            name: "sessionId",
            type: "string",
            description: "Target session ID (defaults to active session).",
            positionalIndex: 0,
            flag: "session",
            shortFlag: "s",
          },
        ],
        handler(args, context) {
          const sessionId = resolveTargetSessionId(context, args.sessionId);
          requireSession(context, sessionId);
          const goal =
            context.harnessDatabase.getSessionGoal(sessionId) ?? null;
          const budgetEvaluation =
            goal !== null ? evaluateGoalBudget(goal) : null;
          const zone2Projection = formatGoalForZone2(goal);

          return {
            command: "goal",
            action: "status",
            mutatesDiskFiles: false,
            sessionId,
            goal,
            budgetEvaluation,
            zone2Projection,
            summary:
              goal === null
                ? `No goal is currently set for session '${sessionId}'.`
                : `Goal '${goal.objective}' is ${goal.status} (${budgetEvaluation?.reason ?? ""}).`,
          };
        },
      },
      {
        name: "pause",
        description:
          "Pause the active session Goal for approval or budget review and remove it from active Zone 2 projection.",
        args: [
          {
            name: "reason",
            type: "string",
            description: "Optional plain-language pause reason.",
            positionalIndex: 0,
            flag: "reason",
            shortFlag: "r",
          },
          {
            name: "kind",
            type: "enum",
            description: "Pause classification ('approval' or 'budget').",
            values: ["approval", "budget"],
            flag: "kind",
            defaultValue: "approval",
          },
          {
            name: "sessionId",
            type: "string",
            description: "Target session ID (defaults to active session).",
            flag: "session",
            shortFlag: "s",
          },
        ],
        handler(args, context) {
          const sessionId = resolveTargetSessionId(context, args.sessionId);
          requireSession(context, sessionId);
          const existing = requireGoal(context, sessionId);
          if (
            existing.status === "completed" ||
            existing.status === "cancelled"
          ) {
            throw new CommandExecutionError(
              `Cannot pause goal in terminal status '${existing.status}'.`,
              "VALIDATION_FAILED",
              "status",
            );
          }

          const kind =
            args.kind === "budget" ? "paused_budget" : "paused_approval";
          const reason =
            typeof args.reason === "string"
              ? args.reason
              : kind === "paused_budget"
                ? "Paused on budget guardrail."
                : "Paused awaiting approval.";

          const updated = context.harnessDatabase.upsertSessionGoal({
            sessionId,
            objective: existing.objective,
            checklist: existing.checklist,
            maxTurns: existing.maxTurns,
            maxCostUsd: existing.maxCostUsd,
            spentCostUsd: existing.spentCostUsd,
            turnsUsed: existing.turnsUsed,
            status: kind,
            pauseReason: reason,
            updatedAt: currentTimestamp(context),
          });
          const budgetEvaluation = evaluateGoalBudget(updated);

          return {
            command: "goal",
            action: "pause",
            mutatesDiskFiles: false,
            sessionId,
            goal: updated,
            budgetEvaluation,
            zone2Projection: formatGoalForZone2(updated),
            summary: `Paused goal for session '${sessionId}' (${kind}): ${reason}`,
          };
        },
      },
      {
        name: "resume",
        description:
          "Resume a paused session Goal, optionally raising its turn or cost budget.",
        args: [
          {
            name: "maxTurns",
            type: "int",
            description: "Optional updated maximum turn cap.",
            flag: "max-turns",
            shortFlag: "n",
            min: 1,
          },
          {
            name: "maxCostUsd",
            type: "number",
            description: "Optional updated maximum USD cost cap.",
            flag: "max-cost",
            shortFlag: "m",
            min: 0,
          },
          {
            name: "sessionId",
            type: "string",
            description: "Target session ID (defaults to active session).",
            flag: "session",
            shortFlag: "s",
          },
        ],
        handler(args, context) {
          const sessionId = resolveTargetSessionId(context, args.sessionId);
          requireSession(context, sessionId);
          const existing = requireGoal(context, sessionId);
          if (
            existing.status === "completed" ||
            existing.status === "cancelled"
          ) {
            throw new CommandExecutionError(
              `Cannot resume goal in terminal status '${existing.status}'. Set a new goal with /goal set.`,
              "VALIDATION_FAILED",
              "status",
            );
          }

          const nextMaxTurns =
            typeof args.maxTurns === "number"
              ? args.maxTurns
              : existing.maxTurns;
          const nextMaxCostUsd =
            typeof args.maxCostUsd === "number"
              ? args.maxCostUsd
              : existing.maxCostUsd;

          const candidate: SessionGoalRecord = {
            ...existing,
            maxTurns: nextMaxTurns,
            maxCostUsd: nextMaxCostUsd,
            status: "active",
            pauseReason: null,
          };
          const preCheck = evaluateGoalBudget(candidate);
          if (!preCheck.allowed) {
            throw new CommandExecutionError(
              `Cannot resume goal: ${preCheck.reason} Increase --max-turns or --max-cost first.`,
              "OUT_OF_RANGE",
              "budget",
            );
          }

          const updated = context.harnessDatabase.upsertSessionGoal({
            sessionId,
            objective: existing.objective,
            checklist: existing.checklist,
            maxTurns: nextMaxTurns,
            maxCostUsd: nextMaxCostUsd,
            spentCostUsd: existing.spentCostUsd,
            turnsUsed: existing.turnsUsed,
            status: "active",
            pauseReason: null,
            updatedAt: currentTimestamp(context),
          });
          const budgetEvaluation = evaluateGoalBudget(updated);

          return {
            command: "goal",
            action: "resume",
            mutatesDiskFiles: false,
            sessionId,
            goal: updated,
            budgetEvaluation,
            zone2Projection: formatGoalForZone2(updated),
            summary: `Resumed goal for session '${sessionId}'.`,
          };
        },
      },
      {
        name: "cancel",
        description:
          "Cancel the current session Goal and clear its Zone 2 projection.",
        args: [
          {
            name: "reason",
            type: "string",
            description: "Optional cancellation reason.",
            positionalIndex: 0,
            flag: "reason",
            shortFlag: "r",
          },
          {
            name: "sessionId",
            type: "string",
            description: "Target session ID (defaults to active session).",
            flag: "session",
            shortFlag: "s",
          },
        ],
        handler(args, context) {
          const sessionId = resolveTargetSessionId(context, args.sessionId);
          requireSession(context, sessionId);
          const existing = requireGoal(context, sessionId);
          const reason =
            typeof args.reason === "string"
              ? args.reason
              : "Cancelled by user.";

          const updated = context.harnessDatabase.upsertSessionGoal({
            sessionId,
            objective: existing.objective,
            checklist: existing.checklist,
            maxTurns: existing.maxTurns,
            maxCostUsd: existing.maxCostUsd,
            spentCostUsd: existing.spentCostUsd,
            turnsUsed: existing.turnsUsed,
            status: "cancelled",
            pauseReason: reason,
            updatedAt: currentTimestamp(context),
          });
          const budgetEvaluation = evaluateGoalBudget(updated);

          return {
            command: "goal",
            action: "cancel",
            mutatesDiskFiles: false,
            sessionId,
            goal: updated,
            budgetEvaluation,
            zone2Projection: formatGoalForZone2(updated),
            summary: `Cancelled goal for session '${sessionId}'.`,
          };
        },
      },
    ],
  };
}
