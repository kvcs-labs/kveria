import { randomUUID } from "node:crypto";
import type {
  HarnessSessionRecord,
  HarnessTurnRecord,
} from "../harness/harness-database.ts";
import { CommandExecutionError } from "./catalog.ts";
import type { CoreCommandContext } from "./types.ts";

/**
 * Resolves the target session ID from an explicit command argument or the active
 * surface session accessor on `CoreCommandContext`.
 *
 * @param context Execution context.
 * @param explicitSessionId Optional explicit session ID argument.
 * @returns Non-empty session ID.
 * @throws {CommandExecutionError} If no session ID is provided or active.
 */
export function resolveTargetSessionId(
  context: CoreCommandContext,
  explicitSessionId?: unknown,
): string {
  if (typeof explicitSessionId === "string") {
    const trimmed = explicitSessionId.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  const active =
    context.getActiveSessionId !== undefined
      ? context.getActiveSessionId()
      : context.activeSessionId;
  if (typeof active === "string" && active.trim().length > 0) {
    return active.trim();
  }
  throw new CommandExecutionError(
    "No active session selected. Create or switch a session first via /session.",
    "MISSING_REQUIRED",
    "sessionId",
  );
}

/**
 * Returns the latest active session ID if one is currently selected, or `null`.
 *
 * @param context Execution context.
 * @returns Active session ID or `null`.
 */
export function getOptionalActiveSessionId(
  context: CoreCommandContext,
): string | null {
  const active =
    context.getActiveSessionId !== undefined
      ? context.getActiveSessionId()
      : context.activeSessionId;
  return typeof active === "string" && active.trim().length > 0
    ? active.trim()
    : null;
}

/**
 * Fetches an existing session from `HarnessDatabase` or throws a structured error.
 *
 * @param context Execution context.
 * @param sessionId Target session identifier.
 * @returns Persisted `HarnessSessionRecord`.
 * @throws {CommandExecutionError} If `sessionId` does not exist.
 */
export function requireSession(
  context: CoreCommandContext,
  sessionId: string,
): HarnessSessionRecord {
  const session = context.harnessDatabase.getSession(sessionId);
  if (session === undefined) {
    throw new CommandExecutionError(
      `Session not found: ${sessionId}`,
      "VALIDATION_FAILED",
      "sessionId",
    );
  }
  return session;
}

/**
 * Generates a prefixed identifier using `context.createId` when supplied or `crypto.randomUUID`.
 *
 * @param context Execution context.
 * @param prefix Short prefix (for example `"sess"`, `"compact"`).
 * @returns Unique identifier string.
 */
export function nextCommandId(
  context: CoreCommandContext,
  prefix: string,
): string {
  return context.createId !== undefined
    ? context.createId(prefix)
    : `${prefix}-${randomUUID()}`;
}

/**
 * Returns the current ISO-8601 timestamp using `context.nowIso` when supplied.
 *
 * @param context Execution context.
 * @returns ISO-8601 timestamp string.
 */
export function currentTimestamp(context: CoreCommandContext): string {
  return context.nowIso !== undefined
    ? context.nowIso()
    : new Date().toISOString();
}

/**
 * Resolves a user-supplied turn reference (either an exact turn ID in lineage
 * or a 1-based ordinal index `"1"..N"`, with `"0"` mapping to `null` when allowed).
 *
 * @param lineage Ordered root-to-head turns for the target session.
 * @param rawTurn User-supplied turn ID or ordinal string.
 * @param allowZeroAsNull Whether `"0"` resolves to `null` (pre-first-turn head).
 * @returns Target turn ID or `null`.
 * @throws {CommandExecutionError} If the turn reference is unknown or out of range.
 */
export function resolveTurnTarget(
  lineage: readonly HarnessTurnRecord[],
  rawTurn: string,
  allowZeroAsNull: boolean,
): string | null {
  const trimmed = rawTurn.trim();
  if (trimmed.length === 0) {
    throw new CommandExecutionError(
      "Turn reference must not be empty.",
      "MISSING_REQUIRED",
      "turn",
    );
  }

  const exact = lineage.find((turn) => turn.id === trimmed);
  if (exact !== undefined) {
    return exact.id;
  }

  if (/^\d+$/.test(trimmed)) {
    const ordinal = Number(trimmed);
    if (ordinal === 0) {
      if (allowZeroAsNull) {
        return null;
      }
      throw new CommandExecutionError(
        "Turn index 0 is only valid for resetting to an empty head.",
        "OUT_OF_RANGE",
        "turn",
      );
    }
    if (ordinal >= 1 && ordinal <= lineage.length) {
      return lineage[ordinal - 1]!.id;
    }
    throw new CommandExecutionError(
      `Turn index ${ordinal} is out of range (session has ${lineage.length} turn(s)).`,
      "OUT_OF_RANGE",
      "turn",
    );
  }

  throw new CommandExecutionError(
    `Turn '${trimmed}' was not found in the active session lineage.`,
    "VALIDATION_FAILED",
    "turn",
  );
}
