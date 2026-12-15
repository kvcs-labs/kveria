import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  openSqliteAdapter,
  type SqliteAdapter,
  type SqliteDriverKind,
  type SqliteRow,
  type SqliteValue,
} from "../storage/sqlite-adapter.ts";
import {
  applyVaultMigrations,
  buildSafeFtsQuery,
  type AppliedMigration,
  type SqliteIntegrityReport,
  type WalCheckpointMode,
} from "../storage/vault-database.ts";
import { normalizeSha256Hex } from "./blob-store.ts";
import { HARNESS_MIGRATIONS, type HarnessMigration } from "./schema.ts";

/** Author classification recorded on immutable prompt revisions. */
export type PromptAuthorKind = "human" | "agent" | "migration";

/** Supported dialogue turn roles inside `harness.sqlite`. */
export type HarnessTurnRole = "user" | "assistant" | "tool" | "system";

/** Honest billing and quota classification recorded per turn in `harness.sqlite`. */
export type HarnessBillingMode =
  "api" | "subscription" | "acp-reported" | "local-free" | "intranet-free";

/** Immutable prompt revision snapshot stored in `prompt_revisions`. */
export interface PromptRevisionRecord {
  readonly sha256: string;
  readonly zone1aBytes: number;
  readonly zone1bBytes: number;
  readonly parentRevisionSha256: string | null;
  readonly authorKind: PromptAuthorKind;
  readonly rationale: string;
  readonly rulesBlobSha256: string | null;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly createdAt: string;
}

/** Input payload for recording a new immutable prompt revision. */
export interface CreatePromptRevisionInput {
  readonly sha256: string;
  readonly zone1aBytes: number;
  readonly zone1bBytes: number;
  readonly parentRevisionSha256?: string | null;
  readonly authorKind?: PromptAuthorKind;
  readonly rationale?: string;
  readonly rulesBlobSha256?: string | null;
  readonly approvedBy?: string | null;
  readonly approvedAt?: string | null;
  readonly createdAt?: string;
}

/** Agent session metadata stored in `sessions`. */
export interface HarnessSessionRecord {
  readonly id: string;
  readonly vaultId: string;
  readonly title: string;
  readonly runtimeKind: string;
  readonly headTurnId: string | null;
  readonly pinnedPromptRevisionSha256: string | null;
  readonly forkedFromSessionId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly metadata: Readonly<Record<string, unknown>>;
}

/** Input payload for creating a new agent session. */
export interface CreateSessionInput {
  readonly id: string;
  readonly vaultId: string;
  readonly title?: string;
  readonly runtimeKind: string;
  readonly headTurnId?: string | null;
  readonly pinnedPromptRevisionSha256?: string | null;
  readonly forkedFromSessionId?: string | null;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt?: string;
}

/** Input payload for a zero-copy `/fork` from an existing session turn. */
export interface ForkSessionInput {
  readonly sourceSessionId: string;
  readonly newSessionId: string;
  readonly atTurnId?: string | null;
  readonly title?: string;
  readonly runtimeKind?: string;
  readonly pinnedPromptRevisionSha256?: string | null;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt?: string;
}

/** Input payload for a pointer-move `/rewind` on an existing session. */
export interface RewindSessionInput {
  readonly sessionId: string;
  readonly targetTurnId: string | null;
  readonly updatedAt?: string;
}

/** Lifecycle status for a session-bound lightweight `/goal` slot. */
export type SessionGoalStatus =
  "active" | "completed" | "paused_budget" | "paused_approval" | "cancelled";

/** Single checklist item stored inside a session-bound `Goal`. */
export interface GoalChecklistItem {
  readonly id: string;
  readonly label: string;
  readonly done: boolean;
}

/** Structured session-bound `Goal` slot persisted in `session_goals`. */
export interface SessionGoalRecord {
  readonly sessionId: string;
  readonly objective: string;
  readonly checklist: readonly GoalChecklistItem[];
  readonly maxTurns: number | null;
  readonly maxCostUsd: number | null;
  readonly spentCostUsd: number;
  readonly turnsUsed: number;
  readonly status: SessionGoalStatus;
  readonly pauseReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Input payload for creating or updating a session-bound `Goal` slot. */
export interface UpsertSessionGoalInput {
  readonly sessionId: string;
  readonly objective: string;
  readonly checklist?: readonly GoalChecklistItem[];
  readonly maxTurns?: number | null;
  readonly maxCostUsd?: number | null;
  readonly spentCostUsd?: number;
  readonly turnsUsed?: number;
  readonly status?: SessionGoalStatus;
  readonly pauseReason?: string | null;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

/** Immutable append-only turn node stored in `turns`. */
export interface HarnessTurnRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly parentId: string | null;
  readonly role: HarnessTurnRole;
  readonly runtimeKind: string;
  readonly adapterId: string | null;
  readonly billingMode: HarnessBillingMode | null;
  readonly usage: Readonly<Record<string, unknown>>;
  readonly contentPreview: string;
  readonly contentBlobSha256: string | null;
  readonly contentByteLength: number;
  readonly zone2Snapshot: string | null;
  readonly promptRevisionSha256: string | null;
  readonly producedCommits: readonly string[];
  readonly touchedPaths: readonly string[];
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

/** Input payload for appending a new immutable turn onto a session head. */
export interface AppendTurnInput {
  readonly id: string;
  readonly sessionId: string;
  readonly parentId?: string | null;
  readonly role: HarnessTurnRole;
  readonly runtimeKind?: string;
  readonly adapterId?: string | null;
  readonly billingMode?: HarnessBillingMode | null;
  readonly usage?: Readonly<Record<string, unknown>>;
  readonly contentPreview?: string;
  readonly contentBlobSha256?: string | null;
  readonly contentByteLength?: number;
  readonly zone2Snapshot?: string | null;
  readonly promptRevisionSha256?: string | null;
  readonly producedCommits?: readonly string[];
  readonly touchedPaths?: readonly string[];
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt?: string;
}

/** Full-text search match returned by `HarnessDatabase.searchTurnsFts`. */
export interface HarnessTurnFtsHit {
  readonly id: string;
  readonly sessionId: string;
  readonly contentPreview: string;
  readonly rank: number;
}

/** Bounded `ContextRef` entry persisted in `context_refs`. */
export interface ContextRefRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly kind: string;
  readonly refJson: string;
  readonly byteLength: number;
  readonly blobSha256: string | null;
  readonly createdAt: string;
}

/** Input payload for recording a `ContextRef` entry. */
export interface RecordContextRefInput {
  readonly id: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly kind: string;
  readonly refJson: string;
  readonly byteLength?: number;
  readonly blobSha256?: string | null;
  readonly createdAt?: string;
}

/** Compaction or spill classification recorded on `compaction_logs` and `context_snapshots`. */
export type CompactionAction = "none" | "compact" | "spill" | "truncate";

/** Execution status lifecycle tracked on a turn's `ContextSnapshotRecord`. */
export type ContextSnapshotStatus =
  "running" | "completed" | "failed" | "cancelled";

/** Grounded Vault note span cited during turn context compilation. */
export interface CitedNoteSpan {
  readonly docId: string;
  readonly title: string;
  readonly charStart: number;
  readonly charEnd: number;
  readonly sha256: string;
}

/** Per-turn compiled Three-Zone and telemetry snapshot stored in `context_snapshots`. */
export interface ContextSnapshotRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly runtimeKind: string;
  readonly adapterId: string | null;
  readonly zone1aBytes: number;
  readonly zone1bBytes: number;
  readonly zone1Bytes: number;
  readonly zone2Bytes: number;
  readonly zone3Bytes: number;
  readonly zone1BudgetBytes: number | null;
  readonly zone2BudgetBytes: number | null;
  readonly zone3BudgetBytes: number | null;
  readonly zone1Sha256: string | null;
  readonly pinnedRevisionId: string | null;
  readonly citedSpans: readonly CitedNoteSpan[];
  readonly spilledBlobCount: number;
  readonly spilledBlobHashes: readonly string[];
  readonly compactionAction: CompactionAction;
  readonly bytesBefore: number;
  readonly bytesAfter: number;
  readonly contextRefId: string | null;
  readonly previewBlobSha256: string | null;
  readonly estimatedInputTokens: number;
  readonly estimatedCostUsd: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cachedTokens: number | null;
  readonly actualCostUsd: number | null;
  readonly cacheHitSavingsUsd: number | null;
  readonly billingMode: HarnessBillingMode | null;
  readonly status: ContextSnapshotStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Input payload for persisting a turn's compiled `context_snapshots` row at `turn_start`. */
export interface RecordContextSnapshotStartInput {
  readonly id?: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly runtimeKind?: string;
  readonly adapterId?: string | null;
  readonly zone1aBytes: number;
  readonly zone1bBytes: number;
  readonly zone1Bytes: number;
  readonly zone2Bytes: number;
  readonly zone3Bytes: number;
  readonly zone1BudgetBytes?: number | null;
  readonly zone2BudgetBytes?: number | null;
  readonly zone3BudgetBytes?: number | null;
  readonly zone1Sha256?: string | null;
  readonly pinnedRevisionId?: string | null;
  readonly citedSpans?: readonly CitedNoteSpan[];
  readonly spilledBlobCount?: number;
  readonly spilledBlobHashes?: readonly string[];
  readonly compactionAction?: CompactionAction;
  readonly bytesBefore?: number;
  readonly bytesAfter?: number;
  readonly contextRefId?: string | null;
  readonly previewBlobSha256?: string | null;
  readonly estimatedInputTokens: number;
  readonly estimatedCostUsd?: number | null;
  readonly billingMode?: HarnessBillingMode | null;
  readonly createdAt?: string;
}

/** Input payload for backfilling `context_snapshots` at `turn_end` or termination. */
export interface CompleteContextSnapshotTurnEndInput {
  readonly turnId: string;
  readonly inputTokens?: number | null;
  readonly outputTokens?: number | null;
  readonly cachedTokens?: number | null;
  readonly actualCostUsd?: number | null;
  readonly cacheHitSavingsUsd?: number | null;
  readonly billingMode?: HarnessBillingMode | null;
  readonly status: ContextSnapshotStatus;
  readonly citedSpans?: readonly CitedNoteSpan[];
  readonly spilledBlobCount?: number;
  readonly spilledBlobHashes?: readonly string[];
  readonly compactionAction?: CompactionAction;
  readonly bytesBefore?: number;
  readonly bytesAfter?: number;
  readonly contextRefId?: string | null;
  readonly previewBlobSha256?: string | null;
  readonly updatedAt?: string;
}

/** Head-truncation and zone-byte telemetry row stored in `compaction_logs`. */
export interface CompactionLogRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly droppedFromTurnId: string | null;
  readonly droppedToTurnId: string | null;
  readonly freedBytes: number;
  readonly summaryBlobSha256: string | null;
  readonly zone1Bytes: number;
  readonly zone2Bytes: number;
  readonly zone3Bytes: number;
  readonly cachedTokens: number | null;
  readonly compactionAction: CompactionAction;
  readonly spilledBlobCount: number;
  readonly bytesBefore: number;
  readonly bytesAfter: number;
  readonly createdAt: string;
}

/** Input payload for recording a compaction or spill audit log entry. */
export interface RecordCompactionLogInput {
  readonly id: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly droppedFromTurnId?: string | null;
  readonly droppedToTurnId?: string | null;
  readonly freedBytes: number;
  readonly summaryBlobSha256?: string | null;
  readonly zone1Bytes?: number;
  readonly zone2Bytes?: number;
  readonly zone3Bytes?: number;
  readonly cachedTokens?: number | null;
  readonly compactionAction?: CompactionAction;
  readonly spilledBlobCount?: number;
  readonly bytesBefore?: number;
  readonly bytesAfter?: number;
  readonly createdAt?: string;
}

/** Read-only prepared statement subset exposed inside `withReadOnlyVaultJoin`. */
export interface ReadOnlySqliteStatement<TRow extends SqliteRow = SqliteRow> {
  get(...params: SqliteValue[]): TRow | undefined;
  all(...params: SqliteValue[]): TRow[];
}

/** Options accepted by `HarnessDatabase.withReadOnlyVaultJoin`. */
export interface ReadOnlyVaultJoinOptions {
  /** Schema alias assigned to the attached `vault.sqlite` (default `"vault_ro"`). */
  readonly alias?: string;
}

/** Read-only query context active during `HarnessDatabase.withReadOnlyVaultJoin`. */
export interface ReadOnlyVaultJoinContext {
  readonly alias: string;
  readonly vaultDbPath: string;
  prepare<TRow extends SqliteRow = SqliteRow>(
    sql: string,
  ): ReadOnlySqliteStatement<TRow>;
  query<TRow extends SqliteRow = SqliteRow>(
    sql: string,
    ...params: SqliteValue[]
  ): TRow[];
  get<TRow extends SqliteRow = SqliteRow>(
    sql: string,
    ...params: SqliteValue[]
  ): TRow | undefined;
}

/** Options accepted when opening a Vault-scoped `harness.sqlite` database. */
export interface HarnessDatabaseOpenOptions {
  readonly filename: string;
  readonly driver?: SqliteDriverKind;
  readonly readonly?: boolean;
  readonly busyTimeoutMs?: number;
  readonly migrations?: readonly HarnessMigration[];
  readonly nowIso?: () => string;
}

/** High-level persistence handle for a Vault's isolated `harness.sqlite`. */
export interface HarnessDatabase {
  readonly adapter: SqliteAdapter;
  readonly driver: SqliteDriverKind;
  readonly filename: string;

  /**
   * Queries the active SQLite `journal_mode` PRAGMA value.
   *
   * @returns Lowercase journal mode string (for example, `"wal"` or `"memory"`).
   */
  getJournalMode(): string;

  /**
   * Lists all migrations recorded in `schema_migrations` ordered by version.
   *
   * @returns Applied schema migration records.
   */
  getAppliedMigrations(): readonly AppliedMigration[];

  /**
   * Runs `PRAGMA integrity_check` and reports whether the database passed.
   *
   * @returns Integrity report with `ok` status and diagnostic messages.
   */
  checkIntegrity(): SqliteIntegrityReport;

  /**
   * Inserts an immutable full-snapshot prompt revision keyed by `sha256`.
   *
   * @param input Prompt revision snapshot metadata.
   * @returns Persisted `PromptRevisionRecord`.
   */
  createPromptRevision(input: CreatePromptRevisionInput): PromptRevisionRecord;

  /**
   * Fetches a prompt revision by its `sha256` primary key.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @returns Matching record or `undefined`.
   */
  getPromptRevision(sha256: string): PromptRevisionRecord | undefined;

  /**
   * Approves a pending prompt revision proposal.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @param approvedBy Non-empty approver identifier.
   * @param approvedAt Optional ISO-8601 approval timestamp.
   * @returns Updated `PromptRevisionRecord`.
   */
  approvePromptRevision(
    sha256: string,
    approvedBy: string,
    approvedAt?: string,
  ): PromptRevisionRecord;

  /**
   * Lists prompt revisions ordered newest-first.
   *
   * @param limit Maximum rows to return (default `100`).
   * @returns Ordered prompt revision records.
   */
  listPromptRevisions(limit?: number): readonly PromptRevisionRecord[];

  /**
   * Creates a new agent session row.
   *
   * @param input Session creation attributes.
   * @returns Persisted `HarnessSessionRecord`.
   */
  createSession(input: CreateSessionInput): HarnessSessionRecord;

  /**
   * Fetches a session by identifier.
   *
   * @param sessionId Session identifier.
   * @returns Matching session or `undefined`.
   */
  getSession(sessionId: string): HarnessSessionRecord | undefined;

  /**
   * Lists sessions ordered by `updated_at` descending, optionally filtered by `vaultId`.
   *
   * @param vaultId Optional Vault identifier filter.
   * @returns Ordered session records.
   */
  listSessions(vaultId?: string): readonly HarnessSessionRecord[];

  /**
   * Renames an existing session by updating its `title` and `updated_at` timestamp.
   *
   * @param sessionId Target session identifier.
   * @param title New non-empty session title.
   * @param updatedAt Optional ISO-8601 update timestamp.
   * @returns Updated `HarnessSessionRecord`.
   * @throws {Error} If `sessionId` does not exist or `title` is empty.
   */
  renameSession(
    sessionId: string,
    title: string,
    updatedAt?: string,
  ): HarnessSessionRecord;

  /**
   * Updates `sessions.runtime_kind` and `updated_at` when switching runtimes
   * mid-session (`"builtin"` <-> `"acp"`) without mutating historical turns.
   *
   * @param sessionId Target session identifier.
   * @param runtimeKind Active runtime identifier (`"builtin"`, `"acp"`, etc.).
   * @param updatedAt Optional ISO-8601 update timestamp.
   * @returns Updated `HarnessSessionRecord`.
   * @throws {Error} If `sessionId` does not exist or `runtimeKind` is empty.
   */
  updateSessionRuntimeKind(
    sessionId: string,
    runtimeKind: string,
    updatedAt?: string,
  ): HarnessSessionRecord;

  /**
   * Fetches the structured `Goal` slot bound to `sessionId`, if present.
   *
   * @param sessionId Target session identifier.
   * @returns Persisted `SessionGoalRecord` or `undefined`.
   */
  getSessionGoal(sessionId: string): SessionGoalRecord | undefined;

  /**
   * Creates or replaces the structured `Goal` slot bound to `sessionId`.
   *
   * @param input Goal slot objective, checklist, budget limits, and status.
   * @returns Persisted `SessionGoalRecord`.
   * @throws {Error} If `sessionId` does not exist or goal fields fail validation.
   */
  upsertSessionGoal(input: UpsertSessionGoalInput): SessionGoalRecord;

  /**
   * Deletes the `Goal` slot bound to `sessionId`, if present.
   *
   * @param sessionId Target session identifier.
   * @returns `true` if a goal row was removed, `false` otherwise.
   */
  deleteSessionGoal(sessionId: string): boolean;

  /**
   * Deletes a session and prunes any turns, `context_refs`, and `compaction_logs`
   * no longer reachable from any surviving session's `head_turn_id`.
   *
   * @param sessionId Target session identifier.
   * @returns `true` if the session existed and was deleted, `false` otherwise.
   */
  deleteSession(sessionId: string): boolean;

  /**
   * Appends a new immutable turn onto `sessionId` and advances `head_turn_id`.
   *
   * @param input Turn payload (`parentId` defaults to the session's current `head_turn_id`).
   * @returns Persisted immutable `HarnessTurnRecord`.
   */
  appendTurn(input: AppendTurnInput): HarnessTurnRecord;

  /**
   * Fetches a single turn by identifier.
   *
   * @param turnId Turn identifier.
   * @returns Matching turn or `undefined`.
   */
  getTurn(turnId: string): HarnessTurnRecord | undefined;

  /**
   * Resolves the ordered root-to-head turn lineage for a session via recursive CTE.
   *
   * @param sessionId Session identifier.
   * @returns Ordered turns from root (`index 0`) to `head_turn_id`.
   */
  getSessionLineage(sessionId: string): readonly HarnessTurnRecord[];

  /**
   * Resolves the ordered root-to-turn lineage ending at `headTurnId`.
   *
   * @param headTurnId Target tip turn identifier.
   * @returns Ordered turns from root (`index 0`) to `headTurnId`.
   */
  getTurnLineage(headTurnId: string): readonly HarnessTurnRecord[];

  /**
   * Performs a zero-copy `/fork` creating a new session whose `head_turn_id`
   * points to an existing turn in `sourceSessionId` without duplicating turns.
   *
   * @param input Fork specification.
   * @returns Newly created forked `HarnessSessionRecord`.
   */
  forkSession(input: ForkSessionInput): HarnessSessionRecord;

  /**
   * Performs a pointer-move `/rewind`, updating `head_turn_id` to an ancestor
   * turn (or `null`) without mutating or deleting existing `turns` rows.
   *
   * @param input Rewind specification.
   * @returns Updated `HarnessSessionRecord`.
   */
  rewindSession(input: RewindSessionInput): HarnessSessionRecord;

  /**
   * Updates `sessions.pinned_prompt_revision_sha256` for a session at a task or
   * session boundary (or explicit immediate apply / rollback).
   *
   * @param sessionId Target session identifier.
   * @param promptRevisionSha256 Approved revision SHA-256 to pin, or `null` to unpin.
   * @param updatedAt Optional ISO-8601 update timestamp.
   * @returns Updated `HarnessSessionRecord`.
   * @throws {Error} If the session does not exist or `promptRevisionSha256` is invalid/missing.
   */
  pinSessionPromptRevision(
    sessionId: string,
    promptRevisionSha256: string | null,
    updatedAt?: string,
  ): HarnessSessionRecord;

  /**
   * Persists a `ContextRef` pointer record linked to a session and turn.
   *
   * @param input `ContextRef` payload.
   * @returns Persisted `ContextRefRecord`.
   */
  recordContextRef(input: RecordContextRefInput): ContextRefRecord;

  /**
   * Lists `ContextRef` records for a session, optionally filtered by `turnId`.
   *
   * @param sessionId Session identifier.
   * @param turnId Optional turn filter.
   * @returns Ordered `ContextRefRecord` entries.
   */
  listContextRefs(
    sessionId: string,
    turnId?: string,
  ): readonly ContextRefRecord[];

  /**
   * Persists a compaction or spill audit log entry.
   *
   * @param input Compaction log payload.
   * @returns Persisted `CompactionLogRecord`.
   */
  recordCompactionLog(input: RecordCompactionLogInput): CompactionLogRecord;

  /**
   * Lists compaction logs for a session ordered chronologically.
   *
   * @param sessionId Session identifier.
   * @returns Ordered `CompactionLogRecord` entries.
   */
  listCompactionLogs(sessionId: string): readonly CompactionLogRecord[];

  /**
   * Persists a turn's compiled `context_snapshots` row at `turn_start`.
   *
   * @param input Zone byte counts, budgets, hashes, spans, and cost estimate.
   * @returns Persisted `ContextSnapshotRecord`.
   */
  recordContextSnapshotStart(
    input: RecordContextSnapshotStartInput,
  ): ContextSnapshotRecord;

  /**
   * Backfills measured tokens, actual USD spend, cache-hit savings, and final
   * turn status on an existing `context_snapshots` row at `turn_end`.
   *
   * @param input Measured usage, cost/savings, status, and optional final compaction fields.
   * @returns Updated `ContextSnapshotRecord`.
   * @throws {Error} If no snapshot exists for `input.turnId`.
   */
  completeContextSnapshotTurnEnd(
    input: CompleteContextSnapshotTurnEndInput,
  ): ContextSnapshotRecord;

  /**
   * Lists `ContextSnapshotRecord` entries for `sessionId` ordered chronologically.
   *
   * @param sessionId Target session identifier.
   * @param limit Optional maximum rows to return.
   * @returns Ordered `ContextSnapshotRecord` entries.
   */
  listContextSnapshots(
    sessionId: string,
    limit?: number,
  ): readonly ContextSnapshotRecord[];

  /**
   * Fetches the `ContextSnapshotRecord` associated with `turnId`, if present.
   *
   * @param turnId Target turn identifier.
   * @returns Matching `ContextSnapshotRecord` or `undefined`.
   */
  getContextSnapshot(turnId: string): ContextSnapshotRecord | undefined;

  /**
   * Searches indexed turn previews using sanitized FTS5 prefix queries.
   *
   * @param query Raw user search query.
   * @param limit Maximum results to return (default `20`).
   * @returns Ranked `HarnessTurnFtsHit` matches.
   */
  searchTurnsFts(query: string, limit?: number): readonly HarnessTurnFtsHit[];

  /**
   * Collects all lowercase SHA-256 hex digests currently referenced by live
   * `turns`, `compaction_logs`, `prompt_revisions`, and `context_refs`.
   *
   * @returns Set of live referenced SHA-256 hex digests.
   */
  collectReferencedBlobHashes(): ReadonlySet<string>;

  /**
   * Temporarily attaches `vault.sqlite` read-only using `ATTACH DATABASE` and
   * enforces `PRAGMA query_only = ON` during `fn` so cross-DB reads cannot
   * mutate `vault.sqlite` or start mixed-DB write transactions.
   *
   * @param vaultDbPath Filesystem path to an existing `vault.sqlite` file.
   * @param fn Synchronous callback executing read-only queries.
   * @param options Optional schema alias configuration (default `"vault_ro"`).
   * @returns Value returned by `fn`.
   * @throws {Error} If `vaultDbPath` is invalid/missing, `alias` is unsafe, or `fn` is async.
   */
  withReadOnlyVaultJoin<T>(
    vaultDbPath: string,
    fn: (ctx: ReadOnlyVaultJoinContext) => T,
    options?: ReadOnlyVaultJoinOptions,
  ): T;

  /**
   * Executes a `PRAGMA wal_checkpoint(<mode>)` against `harness.sqlite`.
   *
   * @param mode Checkpoint mode (default `"TRUNCATE"`).
   */
  checkpointWal(mode?: WalCheckpointMode): void;

  /**
   * Truncates the WAL (when writable and file-backed) and closes the database.
   */
  close(): void;
}

const DEFAULT_SEARCH_LIMIT = 20;
const DEFAULT_REVISION_LIST_LIMIT = 100;
const MAX_LINEAGE_DEPTH = 100_000;
const SAFE_ALIAS_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/;
const RESERVED_ALIASES = new Set([
  "main",
  "temp",
  "sqlite_master",
  "sqlite_schema",
  "sqlite_temp_master",
  "sqlite_temp_schema",
]);
const EMBEDDED_SHA256_PATTERN = /\b[0-9a-fA-F]{64}\b/g;

const WAL_CHECKPOINT_PRAGMAS: Record<WalCheckpointMode, string> = {
  PASSIVE: "wal_checkpoint(PASSIVE)",
  FULL: "wal_checkpoint(FULL)",
  RESTART: "wal_checkpoint(RESTART)",
  TRUNCATE: "wal_checkpoint(TRUNCATE)",
};

function assertNonEmpty(value: string, label: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error(`${label} must be non-empty.`);
  }
  return trimmed;
}

function validateNonNegativeInt(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `${label} must be a non-negative integer; received ${String(value)}.`,
    );
  }
  return value;
}

function validatePositiveInt(value: number, label: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(
      `${label} must be a positive integer; received ${String(value)}.`,
    );
  }
  return value;
}

function validateNonNegativeNumber(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(
      `${label} must be a finite non-negative number; received ${String(value)}.`,
    );
  }
  return value;
}

const VALID_GOAL_STATUSES = new Set<SessionGoalStatus>([
  "active",
  "completed",
  "paused_budget",
  "paused_approval",
  "cancelled",
]);

function validateGoalStatus(value: string): SessionGoalStatus {
  if (!VALID_GOAL_STATUSES.has(value as SessionGoalStatus)) {
    throw new Error(`Invalid session goal status: ${value}`);
  }
  return value as SessionGoalStatus;
}

function normalizeChecklistItems(
  items: readonly GoalChecklistItem[] | undefined,
): GoalChecklistItem[] {
  if (items === undefined || items.length === 0) {
    return [];
  }
  const seenIds = new Set<string>();
  const normalized: GoalChecklistItem[] = [];
  for (const item of items) {
    const id = assertNonEmpty(item.id, "checklist item id");
    const label = assertNonEmpty(item.label, "checklist item label");
    if (seenIds.has(id)) {
      throw new Error(`Duplicate goal checklist item id: ${id}`);
    }
    seenIds.add(id);
    normalized.push({
      id,
      label,
      done: Boolean(item.done),
    });
  }
  return normalized;
}

function parseChecklistJson(raw: string): GoalChecklistItem[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const items: GoalChecklistItem[] = [];
    for (const entry of parsed) {
      if (
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as { id?: unknown }).id === "string" &&
        typeof (entry as { label?: unknown }).label === "string"
      ) {
        items.push({
          id: (entry as { id: string }).id,
          label: (entry as { label: string }).label,
          done: Boolean((entry as { done?: unknown }).done),
        });
      }
    }
    return items;
  } catch {
    return [];
  }
}

function normalizeOptionalSha256(
  value: string | null | undefined,
  label: string,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return normalizeSha256Hex(value, label);
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function parseStringArrayJson(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function hasSqliteTable(adapter: SqliteAdapter, tableName: string): boolean {
  const row = adapter
    .prepare<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    )
    .get(tableName);
  return row !== undefined;
}

const VALID_BILLING_MODES = new Set<HarnessBillingMode>([
  "api",
  "subscription",
  "acp-reported",
  "local-free",
  "intranet-free",
]);

const VALID_COMPACTION_ACTIONS = new Set<CompactionAction>([
  "none",
  "compact",
  "spill",
  "truncate",
]);

const VALID_CONTEXT_SNAPSHOT_STATUSES = new Set<ContextSnapshotStatus>([
  "running",
  "completed",
  "failed",
  "cancelled",
]);

function validateCompactionAction(value: string): CompactionAction {
  if (!VALID_COMPACTION_ACTIONS.has(value as CompactionAction)) {
    throw new Error(`Invalid compaction action: ${value}`);
  }
  return value as CompactionAction;
}

function validateContextSnapshotStatus(value: string): ContextSnapshotStatus {
  if (!VALID_CONTEXT_SNAPSHOT_STATUSES.has(value as ContextSnapshotStatus)) {
    throw new Error(`Invalid context snapshot status: ${value}`);
  }
  return value as ContextSnapshotStatus;
}

function normalizeCitedSpans(
  spans: readonly CitedNoteSpan[] | undefined,
): CitedNoteSpan[] {
  if (spans === undefined || spans.length === 0) {
    return [];
  }
  const normalized: CitedNoteSpan[] = [];
  for (const span of spans) {
    const docId = assertNonEmpty(span.docId, "citedSpans.docId");
    const title = span.title;
    const charStart = validateNonNegativeInt(
      span.charStart,
      "citedSpans.charStart",
    );
    const charEnd = validateNonNegativeInt(span.charEnd, "citedSpans.charEnd");
    const sha256 = assertNonEmpty(span.sha256, "citedSpans.sha256");
    normalized.push({
      docId,
      title,
      charStart,
      charEnd,
      sha256,
    });
  }
  return normalized;
}

function normalizeSpilledBlobHashes(
  hashes: readonly string[] | undefined,
): string[] {
  if (hashes === undefined || hashes.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const hash of hashes) {
    const hex = normalizeSha256Hex(hash, "spilledBlobHashes");
    if (!seen.has(hex)) {
      seen.add(hex);
      normalized.push(hex);
    }
  }
  return normalized;
}

function parseCitedSpansJson(raw: string): CitedNoteSpan[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const items: CitedNoteSpan[] = [];
    for (const entry of parsed) {
      if (
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as { docId?: unknown }).docId === "string" &&
        typeof (entry as { title?: unknown }).title === "string" &&
        typeof (entry as { charStart?: unknown }).charStart === "number" &&
        typeof (entry as { charEnd?: unknown }).charEnd === "number" &&
        typeof (entry as { sha256?: unknown }).sha256 === "string"
      ) {
        items.push({
          docId: (entry as { docId: string }).docId,
          title: (entry as { title: string }).title,
          charStart: (entry as { charStart: number }).charStart,
          charEnd: (entry as { charEnd: number }).charEnd,
          sha256: (entry as { sha256: string }).sha256,
        });
      }
    }
    return items;
  } catch {
    return [];
  }
}

function validateOptionalBillingMode(
  value: HarnessBillingMode | null | undefined,
): HarnessBillingMode | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!VALID_BILLING_MODES.has(value)) {
    throw new Error(`Invalid harness billingMode: ${String(value)}`);
  }
  return value;
}

function hasSqliteColumn(
  adapter: SqliteAdapter,
  tableName: string,
  columnName: string,
): boolean {
  const rows = adapter.pragma<{ name: string }>(`table_info(${tableName})`);
  return rows.some((row) => row.name === columnName);
}

function parseOptionalCommitSeq(commitId: string): number | null {
  if (!/^\d{1,15}$/.test(commitId)) {
    return null;
  }
  const parsed = Number(commitId);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function validateSqlAlias(alias: string): string {
  const trimmed = alias.trim();
  if (
    !SAFE_ALIAS_PATTERN.test(trimmed) ||
    RESERVED_ALIASES.has(trimmed.toLowerCase())
  ) {
    throw new Error(`Invalid SQLite ATTACH alias: ${alias}`);
  }
  return trimmed;
}

function validateExistingVaultPath(vaultDbPath: string): string {
  const trimmed = vaultDbPath.trim();
  if (
    trimmed.length === 0 ||
    trimmed === ":memory:" ||
    trimmed.includes("\0")
  ) {
    throw new Error(`Invalid Vault database path for ATTACH: ${vaultDbPath}`);
  }
  const resolvedPath = resolve(trimmed);
  if (!existsSync(resolvedPath) || !statSync(resolvedPath).isFile()) {
    throw new Error(`Vault database file does not exist: ${resolvedPath}`);
  }
  return resolvedPath;
}

function mapPromptRevisionRow(row: SqliteRow): PromptRevisionRecord {
  return {
    sha256: String(row.sha256),
    zone1aBytes: Number(row.zone1a_bytes),
    zone1bBytes: Number(row.zone1b_bytes),
    parentRevisionSha256:
      row.parent_revision_sha256 === null
        ? null
        : String(row.parent_revision_sha256),
    authorKind: String(row.author_kind) as PromptAuthorKind,
    rationale: String(row.rationale),
    rulesBlobSha256:
      row.rules_blob_sha256 === null ? null : String(row.rules_blob_sha256),
    approvedBy: row.approved_by === null ? null : String(row.approved_by),
    approvedAt: row.approved_at === null ? null : String(row.approved_at),
    createdAt: String(row.created_at),
  };
}

function mapSessionRow(row: SqliteRow): HarnessSessionRecord {
  return {
    id: String(row.id),
    vaultId: String(row.vault_id),
    title: String(row.title),
    runtimeKind: String(row.runtime_kind),
    headTurnId: row.head_turn_id === null ? null : String(row.head_turn_id),
    pinnedPromptRevisionSha256:
      row.pinned_prompt_revision_sha256 === null
        ? null
        : String(row.pinned_prompt_revision_sha256),
    forkedFromSessionId:
      row.forked_from_session_id === null
        ? null
        : String(row.forked_from_session_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    metadata: parseJsonObject(String(row.metadata_json ?? "{}")),
  };
}

function mapSessionGoalRow(row: SqliteRow): SessionGoalRecord {
  return {
    sessionId: String(row.session_id),
    objective: String(row.objective),
    checklist: parseChecklistJson(String(row.checklist_json ?? "[]")),
    maxTurns: row.max_turns === null ? null : Number(row.max_turns),
    maxCostUsd: row.max_cost_usd === null ? null : Number(row.max_cost_usd),
    spentCostUsd: Number(row.spent_cost_usd),
    turnsUsed: Number(row.turns_used),
    status: String(row.status) as SessionGoalStatus,
    pauseReason: row.pause_reason === null ? null : String(row.pause_reason),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapTurnRow(row: SqliteRow): HarnessTurnRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    parentId: row.parent_id === null ? null : String(row.parent_id),
    role: String(row.role) as HarnessTurnRole,
    runtimeKind:
      typeof row.runtime_kind === "string" && row.runtime_kind.length > 0
        ? row.runtime_kind
        : "builtin",
    adapterId:
      row.adapter_id === undefined || row.adapter_id === null
        ? null
        : String(row.adapter_id),
    billingMode:
      row.billing_mode === undefined || row.billing_mode === null
        ? null
        : (String(row.billing_mode) as HarnessBillingMode),
    usage:
      typeof row.usage_json === "string" ? parseJsonObject(row.usage_json) : {},
    contentPreview: String(row.content_preview),
    contentBlobSha256:
      row.content_blob_sha256 === null ? null : String(row.content_blob_sha256),
    contentByteLength: Number(row.content_byte_length),
    zone2Snapshot:
      row.zone2_snapshot === null ? null : String(row.zone2_snapshot),
    promptRevisionSha256:
      row.prompt_revision_sha256 === null
        ? null
        : String(row.prompt_revision_sha256),
    producedCommits: parseStringArrayJson(
      String(row.produced_commits_json ?? "[]"),
    ),
    touchedPaths: parseStringArrayJson(String(row.touched_paths_json ?? "[]")),
    metadata: parseJsonObject(String(row.metadata_json ?? "{}")),
    createdAt: String(row.created_at),
  };
}

function mapContextRefRow(row: SqliteRow): ContextRefRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    turnId: String(row.turn_id),
    kind: String(row.kind),
    refJson: String(row.ref_json),
    byteLength: Number(row.byte_length),
    blobSha256: row.blob_sha256 === null ? null : String(row.blob_sha256),
    createdAt: String(row.created_at),
  };
}

function mapCompactionLogRow(row: SqliteRow): CompactionLogRecord {
  const freedBytes = Number(row.freed_bytes);
  const zone3Bytes = Number(row.zone3_bytes);
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    turnId: String(row.turn_id),
    droppedFromTurnId:
      row.dropped_from_turn_id === null
        ? null
        : String(row.dropped_from_turn_id),
    droppedToTurnId:
      row.dropped_to_turn_id === null ? null : String(row.dropped_to_turn_id),
    freedBytes,
    summaryBlobSha256:
      row.summary_blob_sha256 === null ? null : String(row.summary_blob_sha256),
    zone1Bytes: Number(row.zone1_bytes),
    zone2Bytes: Number(row.zone2_bytes),
    zone3Bytes,
    cachedTokens: row.cached_tokens === null ? null : Number(row.cached_tokens),
    compactionAction:
      typeof row.compaction_action === "string" &&
      VALID_COMPACTION_ACTIONS.has(row.compaction_action as CompactionAction)
        ? (row.compaction_action as CompactionAction)
        : freedBytes > 0
          ? "compact"
          : "none",
    spilledBlobCount:
      typeof row.spilled_blob_count === "number"
        ? Number(row.spilled_blob_count)
        : 0,
    bytesBefore:
      typeof row.bytes_before === "number"
        ? Number(row.bytes_before)
        : zone3Bytes + freedBytes,
    bytesAfter:
      typeof row.bytes_after === "number"
        ? Number(row.bytes_after)
        : zone3Bytes,
    createdAt: String(row.created_at),
  };
}

function mapContextSnapshotRow(row: SqliteRow): ContextSnapshotRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    turnId: String(row.turn_id),
    runtimeKind: String(row.runtime_kind),
    adapterId: row.adapter_id === null ? null : String(row.adapter_id),
    zone1aBytes: Number(row.zone1a_bytes),
    zone1bBytes: Number(row.zone1b_bytes),
    zone1Bytes: Number(row.zone1_bytes),
    zone2Bytes: Number(row.zone2_bytes),
    zone3Bytes: Number(row.zone3_bytes),
    zone1BudgetBytes:
      row.zone1_budget_bytes === null ? null : Number(row.zone1_budget_bytes),
    zone2BudgetBytes:
      row.zone2_budget_bytes === null ? null : Number(row.zone2_budget_bytes),
    zone3BudgetBytes:
      row.zone3_budget_bytes === null ? null : Number(row.zone3_budget_bytes),
    zone1Sha256: row.zone1_sha256 === null ? null : String(row.zone1_sha256),
    pinnedRevisionId:
      row.pinned_revision_id === null ? null : String(row.pinned_revision_id),
    citedSpans: parseCitedSpansJson(String(row.cited_spans_json ?? "[]")),
    spilledBlobCount: Number(row.spilled_blob_count),
    spilledBlobHashes: parseStringArrayJson(
      String(row.spilled_blob_hashes_json ?? "[]"),
    ),
    compactionAction: validateCompactionAction(String(row.compaction_action)),
    bytesBefore: Number(row.bytes_before),
    bytesAfter: Number(row.bytes_after),
    contextRefId:
      row.context_ref_id === null ? null : String(row.context_ref_id),
    previewBlobSha256:
      row.preview_blob_sha256 === null ? null : String(row.preview_blob_sha256),
    estimatedInputTokens: Number(row.estimated_input_tokens),
    estimatedCostUsd:
      row.estimated_cost_usd === null ? null : Number(row.estimated_cost_usd),
    inputTokens: row.input_tokens === null ? null : Number(row.input_tokens),
    outputTokens: row.output_tokens === null ? null : Number(row.output_tokens),
    cachedTokens: row.cached_tokens === null ? null : Number(row.cached_tokens),
    actualCostUsd:
      row.actual_cost_usd === null ? null : Number(row.actual_cost_usd),
    cacheHitSavingsUsd:
      row.cache_hit_savings_usd === null
        ? null
        : Number(row.cache_hit_savings_usd),
    billingMode:
      row.billing_mode === null
        ? null
        : (String(row.billing_mode) as HarnessBillingMode),
    status: validateContextSnapshotStatus(String(row.status)),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function isTurnAncestorOrSelf(
  adapter: SqliteAdapter,
  candidateAncestorId: string,
  headTurnId: string,
): boolean {
  const hit = adapter
    .prepare<{ found: number }>(
      `WITH RECURSIVE lineage(id, depth) AS (
         SELECT id, 0 FROM turns WHERE id = ?
         UNION ALL
         SELECT t.parent_id, l.depth + 1
         FROM turns t
         JOIN lineage l ON t.id = l.id
         WHERE t.parent_id IS NOT NULL AND l.depth < ?
       )
       SELECT 1 AS found FROM lineage WHERE id = ? LIMIT 1`,
    )
    .get(headTurnId, MAX_LINEAGE_DEPTH, candidateAncestorId);
  return hit !== undefined;
}

/**
 * Bootstraps `schema_migrations` and applies pending forward-only harness
 * schema migrations atomically.
 *
 * @param adapter Open writable `SqliteAdapter`.
 * @param migrations Ordered migration list (defaults to `HARNESS_MIGRATIONS`).
 * @param nowIso Clock callback returning ISO-8601 timestamps.
 * @returns Newly applied migrations.
 */
export function applyHarnessMigrations(
  adapter: SqliteAdapter,
  migrations: readonly HarnessMigration[] = HARNESS_MIGRATIONS,
  nowIso: () => string = () => new Date().toISOString(),
): readonly AppliedMigration[] {
  return applyVaultMigrations(adapter, migrations, nowIso);
}

/**
 * Opens a Vault-scoped `harness.sqlite` database, enables WAL mode,
 * `foreign_keys = ON`, and `temp_store = MEMORY`, and applies pending migrations.
 *
 * @param options Connection, driver, and migration options.
 * @returns Initialized `HarnessDatabase` handle.
 * @throws {Error} If `filename` is empty or initialization fails.
 */
export async function openHarnessDatabase(
  options: HarnessDatabaseOpenOptions,
): Promise<HarnessDatabase> {
  const filename = options.filename.trim();
  if (filename.length === 0) {
    throw new Error("Harness database filename must be non-empty.");
  }
  const isReadonly = Boolean(options.readonly);
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  if (filename !== ":memory:" && !isReadonly) {
    mkdirSync(dirname(filename), { recursive: true });
  }

  const adapter = await openSqliteAdapter({
    filename,
    driver: options.driver,
    readonly: isReadonly,
    busyTimeoutMs: options.busyTimeoutMs,
  });

  let closed = false;
  let inReadOnlyJoin = false;

  try {
    adapter.pragma("foreign_keys = ON");
    adapter.pragma("temp_store = MEMORY");

    if (!isReadonly) {
      adapter.pragma("journal_mode = WAL");
      adapter.pragma("synchronous = NORMAL");
      applyHarnessMigrations(adapter, options.migrations, nowIso);
    }

    const checkpointWal = (mode: WalCheckpointMode = "TRUNCATE"): void => {
      const pragmaSql = WAL_CHECKPOINT_PRAGMAS[mode];
      if (pragmaSql === undefined) {
        throw new Error(`Unsupported WAL checkpoint mode: ${String(mode)}`);
      }
      adapter.pragma(pragmaSql);
    };

    const getSession = (
      sessionId: string,
    ): HarnessSessionRecord | undefined => {
      const row = adapter
        .prepare<SqliteRow>("SELECT * FROM sessions WHERE id = ?")
        .get(sessionId);
      return row === undefined ? undefined : mapSessionRow(row);
    };

    const getTurn = (turnId: string): HarnessTurnRecord | undefined => {
      const row = adapter
        .prepare<SqliteRow>("SELECT * FROM turns WHERE id = ?")
        .get(turnId);
      return row === undefined ? undefined : mapTurnRow(row);
    };

    const getTurnLineage = (
      headTurnId: string,
    ): readonly HarnessTurnRecord[] => {
      const rows = adapter
        .prepare<SqliteRow>(
          `WITH RECURSIVE chain(id, depth) AS (
             SELECT id, 0 FROM turns WHERE id = ?
             UNION ALL
             SELECT t.parent_id, c.depth + 1
             FROM turns t
             JOIN chain c ON t.id = c.id
             WHERE t.parent_id IS NOT NULL AND c.depth < ?
           )
           SELECT t.*
           FROM chain c
           JOIN turns t ON t.id = c.id
           ORDER BY c.depth DESC`,
        )
        .all(headTurnId, MAX_LINEAGE_DEPTH);
      return rows.map(mapTurnRow);
    };

    const getPromptRevision = (
      sha256: string,
    ): PromptRevisionRecord | undefined => {
      const normalized = normalizeSha256Hex(sha256);
      const row = adapter
        .prepare<SqliteRow>("SELECT * FROM prompt_revisions WHERE sha256 = ?")
        .get(normalized);
      return row === undefined ? undefined : mapPromptRevisionRow(row);
    };

    return {
      adapter,
      driver: adapter.driver,
      filename: adapter.filename,

      getJournalMode(): string {
        const rows = adapter.pragma<{ journal_mode: string }>("journal_mode");
        return String(rows[0]?.journal_mode ?? "").toLowerCase();
      },

      getAppliedMigrations(): readonly AppliedMigration[] {
        const tableExists = adapter
          .prepare<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
          )
          .get();
        if (tableExists === undefined) {
          return [];
        }
        return adapter
          .prepare<{ version: number; name: string; applied_at: string }>(
            "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC",
          )
          .all()
          .map((row) => ({
            version: Number(row.version),
            name: String(row.name),
            appliedAt: String(row.applied_at),
          }));
      },

      checkIntegrity(): SqliteIntegrityReport {
        const rows = adapter.pragma<{ integrity_check: string }>(
          "integrity_check",
        );
        const messages = rows.map((row) => String(row.integrity_check ?? ""));
        return {
          ok: messages.length === 1 && messages[0] === "ok",
          messages,
        };
      },

      createPromptRevision(
        input: CreatePromptRevisionInput,
      ): PromptRevisionRecord {
        const sha256 = normalizeSha256Hex(input.sha256);
        const zone1aBytes = validateNonNegativeInt(
          input.zone1aBytes,
          "zone1aBytes",
        );
        const zone1bBytes = validateNonNegativeInt(
          input.zone1bBytes,
          "zone1bBytes",
        );
        const parentRevisionSha256 = normalizeOptionalSha256(
          input.parentRevisionSha256,
          "parentRevisionSha256",
        );
        const rulesBlobSha256 = normalizeOptionalSha256(
          input.rulesBlobSha256,
          "rulesBlobSha256",
        );
        const authorKind: PromptAuthorKind = input.authorKind ?? "human";
        const rationale = input.rationale ?? "";
        const approvedBy =
          input.approvedBy === undefined || input.approvedBy === null
            ? null
            : assertNonEmpty(input.approvedBy, "approvedBy");
        const createdAt = input.createdAt ?? nowIso();
        const approvedAt =
          approvedBy === null ? null : (input.approvedAt ?? createdAt);

        adapter
          .prepare(
            `INSERT INTO prompt_revisions (
               sha256,
               zone1a_bytes,
               zone1b_bytes,
               parent_revision_sha256,
               author_kind,
               rationale,
               rules_blob_sha256,
               approved_by,
               approved_at,
               created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            sha256,
            zone1aBytes,
            zone1bBytes,
            parentRevisionSha256,
            authorKind,
            rationale,
            rulesBlobSha256,
            approvedBy,
            approvedAt,
            createdAt,
          );

        return getPromptRevision(sha256)!;
      },

      getPromptRevision,

      approvePromptRevision(
        sha256: string,
        approvedBy: string,
        approvedAt?: string,
      ): PromptRevisionRecord {
        const normalized = normalizeSha256Hex(sha256);
        const approver = assertNonEmpty(approvedBy, "approvedBy");
        const timestamp = approvedAt ?? nowIso();

        return adapter.transaction(() => {
          const existing = getPromptRevision(normalized);
          if (existing === undefined) {
            throw new Error(`Prompt revision not found: ${normalized}`);
          }
          if (existing.approvedBy !== null) {
            throw new Error(
              `Prompt revision ${normalized} is already approved by ${existing.approvedBy}.`,
            );
          }
          adapter
            .prepare(
              `UPDATE prompt_revisions
               SET approved_by = ?, approved_at = ?
               WHERE sha256 = ?`,
            )
            .run(approver, timestamp, normalized);
          return getPromptRevision(normalized)!;
        });
      },

      listPromptRevisions(
        limit: number = DEFAULT_REVISION_LIST_LIMIT,
      ): readonly PromptRevisionRecord[] {
        const safeLimit = validatePositiveInt(limit, "limit");
        return adapter
          .prepare<SqliteRow>(
            "SELECT * FROM prompt_revisions ORDER BY created_at DESC, sha256 ASC LIMIT ?",
          )
          .all(safeLimit)
          .map(mapPromptRevisionRow);
      },

      createSession(input: CreateSessionInput): HarnessSessionRecord {
        const id = assertNonEmpty(input.id, "sessionId");
        const vaultId = assertNonEmpty(input.vaultId, "vaultId");
        const runtimeKind = assertNonEmpty(input.runtimeKind, "runtimeKind");
        const title = input.title ?? "";
        const headTurnId =
          input.headTurnId === undefined || input.headTurnId === null
            ? null
            : assertNonEmpty(input.headTurnId, "headTurnId");
        const pinnedSha = normalizeOptionalSha256(
          input.pinnedPromptRevisionSha256,
          "pinnedPromptRevisionSha256",
        );
        const forkedFrom =
          input.forkedFromSessionId === undefined ||
          input.forkedFromSessionId === null
            ? null
            : assertNonEmpty(input.forkedFromSessionId, "forkedFromSessionId");
        const createdAt = input.createdAt ?? nowIso();
        const metadataJson = JSON.stringify(input.metadata ?? {});

        adapter
          .prepare(
            `INSERT INTO sessions (
               id,
               vault_id,
               title,
               runtime_kind,
               head_turn_id,
               pinned_prompt_revision_sha256,
               forked_from_session_id,
               created_at,
               updated_at,
               metadata_json
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            vaultId,
            title,
            runtimeKind,
            headTurnId,
            pinnedSha,
            forkedFrom,
            createdAt,
            createdAt,
            metadataJson,
          );

        return getSession(id)!;
      },

      getSession,

      listSessions(vaultId?: string): readonly HarnessSessionRecord[] {
        if (vaultId !== undefined) {
          const normalizedVaultId = assertNonEmpty(vaultId, "vaultId");
          return adapter
            .prepare<SqliteRow>(
              `SELECT * FROM sessions
               WHERE vault_id = ?
               ORDER BY updated_at DESC, id ASC`,
            )
            .all(normalizedVaultId)
            .map(mapSessionRow);
        }
        return adapter
          .prepare<SqliteRow>(
            "SELECT * FROM sessions ORDER BY updated_at DESC, id ASC",
          )
          .all()
          .map(mapSessionRow);
      },

      renameSession(
        sessionId: string,
        title: string,
        updatedAt?: string,
      ): HarnessSessionRecord {
        const id = assertNonEmpty(sessionId, "sessionId");
        const normalizedTitle = assertNonEmpty(title, "title");
        const timestamp = updatedAt ?? nowIso();

        return adapter.transaction(() => {
          const existing = getSession(id);
          if (existing === undefined) {
            throw new Error(`Session not found: ${id}`);
          }
          adapter
            .prepare(
              "UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?",
            )
            .run(normalizedTitle, timestamp, id);
          return getSession(id)!;
        });
      },

      updateSessionRuntimeKind(
        sessionId: string,
        runtimeKind: string,
        updatedAt?: string,
      ): HarnessSessionRecord {
        const id = assertNonEmpty(sessionId, "sessionId");
        const normalizedRuntime = assertNonEmpty(runtimeKind, "runtimeKind");
        const timestamp = updatedAt ?? nowIso();

        return adapter.transaction(() => {
          const existing = getSession(id);
          if (existing === undefined) {
            throw new Error(`Session not found: ${id}`);
          }
          adapter
            .prepare(
              "UPDATE sessions SET runtime_kind = ?, updated_at = ? WHERE id = ?",
            )
            .run(normalizedRuntime, timestamp, id);
          return getSession(id)!;
        });
      },

      getSessionGoal(sessionId: string): SessionGoalRecord | undefined {
        const id = assertNonEmpty(sessionId, "sessionId");
        if (!hasSqliteTable(adapter, "session_goals")) {
          return undefined;
        }
        const row = adapter
          .prepare<SqliteRow>(
            "SELECT * FROM session_goals WHERE session_id = ?",
          )
          .get(id);
        return row === undefined ? undefined : mapSessionGoalRow(row);
      },

      upsertSessionGoal(input: UpsertSessionGoalInput): SessionGoalRecord {
        const sessionId = assertNonEmpty(input.sessionId, "sessionId");
        const objective = assertNonEmpty(input.objective, "objective");
        const checklist = normalizeChecklistItems(input.checklist);
        const maxTurns =
          input.maxTurns === undefined || input.maxTurns === null
            ? null
            : validatePositiveInt(input.maxTurns, "maxTurns");
        const maxCostUsd =
          input.maxCostUsd === undefined || input.maxCostUsd === null
            ? null
            : validateNonNegativeNumber(input.maxCostUsd, "maxCostUsd");
        const spentCostUsd =
          input.spentCostUsd === undefined
            ? 0
            : validateNonNegativeNumber(input.spentCostUsd, "spentCostUsd");
        const turnsUsed =
          input.turnsUsed === undefined
            ? 0
            : validateNonNegativeInt(input.turnsUsed, "turnsUsed");
        const status = validateGoalStatus(input.status ?? "active");
        const pauseReason =
          input.pauseReason === undefined || input.pauseReason === null
            ? null
            : input.pauseReason.trim() || null;

        return adapter.transaction(() => {
          const session = getSession(sessionId);
          if (session === undefined) {
            throw new Error(`Session not found: ${sessionId}`);
          }
          const existingRow = adapter
            .prepare<SqliteRow>(
              "SELECT * FROM session_goals WHERE session_id = ?",
            )
            .get(sessionId);
          const timestamp = input.updatedAt ?? nowIso();
          const createdAt =
            existingRow !== undefined
              ? String(existingRow.created_at)
              : (input.createdAt ?? timestamp);

          adapter
            .prepare(
              `INSERT INTO session_goals (
                 session_id,
                 objective,
                 checklist_json,
                 max_turns,
                 max_cost_usd,
                 spent_cost_usd,
                 turns_used,
                 status,
                 pause_reason,
                 created_at,
                 updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(session_id) DO UPDATE SET
                 objective = excluded.objective,
                 checklist_json = excluded.checklist_json,
                 max_turns = excluded.max_turns,
                 max_cost_usd = excluded.max_cost_usd,
                 spent_cost_usd = excluded.spent_cost_usd,
                 turns_used = excluded.turns_used,
                 status = excluded.status,
                 pause_reason = excluded.pause_reason,
                 updated_at = excluded.updated_at`,
            )
            .run(
              sessionId,
              objective,
              JSON.stringify(checklist),
              maxTurns,
              maxCostUsd,
              spentCostUsd,
              turnsUsed,
              status,
              pauseReason,
              createdAt,
              timestamp,
            );

          const saved = adapter
            .prepare<SqliteRow>(
              "SELECT * FROM session_goals WHERE session_id = ?",
            )
            .get(sessionId);
          return mapSessionGoalRow(saved!);
        });
      },

      deleteSessionGoal(sessionId: string): boolean {
        const id = assertNonEmpty(sessionId, "sessionId");
        if (!hasSqliteTable(adapter, "session_goals")) {
          return false;
        }
        const res = adapter
          .prepare("DELETE FROM session_goals WHERE session_id = ?")
          .run(id);
        return res.changes > 0;
      },

      deleteSession(sessionId: string): boolean {
        const id = assertNonEmpty(sessionId, "sessionId");
        return adapter.transaction(() => {
          const deleted = adapter
            .prepare("DELETE FROM sessions WHERE id = ?")
            .run(id);
          if (deleted.changes === 0) {
            return false;
          }

          // Clean up episodic rows scoped directly to the deleted session even
          // when attached to a shared ancestor turn retained by another fork.
          if (hasSqliteTable(adapter, "episode_commit_links")) {
            adapter
              .prepare("DELETE FROM episode_commit_links WHERE session_id = ?")
              .run(id);
          }
          if (hasSqliteTable(adapter, "episode_file_links")) {
            adapter
              .prepare("DELETE FROM episode_file_links WHERE session_id = ?")
              .run(id);
          }
          if (hasSqliteTable(adapter, "decisions")) {
            adapter
              .prepare("DELETE FROM decisions WHERE session_id = ?")
              .run(id);
          }
          if (hasSqliteTable(adapter, "tool_calls")) {
            adapter
              .prepare("DELETE FROM tool_calls WHERE session_id = ?")
              .run(id);
          }

          // Preserve shared ancestor turns reachable from any surviving forked session.
          const reachableRows = adapter
            .prepare<{ id: string }>(
              `WITH RECURSIVE reachable(id, depth) AS (
                 SELECT head_turn_id, 0
                 FROM sessions
                 WHERE head_turn_id IS NOT NULL
                 UNION
                 SELECT t.parent_id, r.depth + 1
                 FROM turns t
                 JOIN reachable r ON t.id = r.id
                 WHERE t.parent_id IS NOT NULL AND r.depth < ?
               )
               SELECT DISTINCT id FROM reachable`,
            )
            .all(MAX_LINEAGE_DEPTH);
          const reachableIds = new Set(reachableRows.map((r) => String(r.id)));

          const allTurns = adapter
            .prepare<{ id: string; parent_id: string | null }>(
              "SELECT id, parent_id FROM turns",
            )
            .all();
          const unreachableIds = allTurns
            .map((t) => String(t.id))
            .filter((turnId) => !reachableIds.has(turnId));

          if (unreachableIds.length === 0) {
            return true;
          }

          const deleteCompaction = adapter.prepare(
            "DELETE FROM compaction_logs WHERE turn_id = ?",
          );
          const deleteContextRef = adapter.prepare(
            "DELETE FROM context_refs WHERE turn_id = ?",
          );
          const hasSnapshots = hasSqliteTable(adapter, "context_snapshots");
          const deleteSnapshot = hasSnapshots
            ? adapter.prepare("DELETE FROM context_snapshots WHERE turn_id = ?")
            : null;
          for (const deadId of unreachableIds) {
            deleteCompaction.run(deadId);
            deleteContextRef.run(deadId);
            deleteSnapshot?.run(deadId);
          }

          // Delete unreachable turns bottom-up (leaf-first) to satisfy parent_id FK.
          const remainingDead = new Set(unreachableIds);
          const deleteLeaf = adapter.prepare(
            `DELETE FROM turns
             WHERE id = ?
               AND NOT EXISTS (
                 SELECT 1 FROM turns child WHERE child.parent_id = turns.id
               )`,
          );
          while (remainingDead.size > 0) {
            let progress = 0;
            for (const deadId of [...remainingDead]) {
              const res = deleteLeaf.run(deadId);
              if (res.changes > 0) {
                remainingDead.delete(deadId);
                progress += 1;
              }
            }
            if (progress === 0) {
              break;
            }
          }

          return true;
        });
      },

      appendTurn(input: AppendTurnInput): HarnessTurnRecord {
        const id = assertNonEmpty(input.id, "turnId");
        const sessionId = assertNonEmpty(input.sessionId, "sessionId");
        const runtimeKind =
          input.runtimeKind === undefined
            ? "builtin"
            : assertNonEmpty(input.runtimeKind, "runtimeKind");
        const adapterId =
          input.adapterId === undefined || input.adapterId === null
            ? null
            : assertNonEmpty(input.adapterId, "adapterId");
        const billingMode = validateOptionalBillingMode(input.billingMode);
        const usageJson = JSON.stringify(input.usage ?? {});
        const contentPreview = input.contentPreview ?? "";
        const contentBlobSha256 = normalizeOptionalSha256(
          input.contentBlobSha256,
          "contentBlobSha256",
        );
        const contentByteLength =
          input.contentByteLength === undefined
            ? Buffer.byteLength(contentPreview, "utf8")
            : validateNonNegativeInt(
                input.contentByteLength,
                "contentByteLength",
              );
        const promptRevisionSha256 = normalizeOptionalSha256(
          input.promptRevisionSha256,
          "promptRevisionSha256",
        );
        const producedCommitsJson = JSON.stringify(input.producedCommits ?? []);
        const touchedPathsJson = JSON.stringify(input.touchedPaths ?? []);
        const metadataJson = JSON.stringify(input.metadata ?? {});
        const createdAt = input.createdAt ?? nowIso();

        return adapter.transaction(() => {
          const session = getSession(sessionId);
          if (session === undefined) {
            throw new Error(`Session not found: ${sessionId}`);
          }

          const parentId =
            input.parentId === undefined
              ? session.headTurnId
              : input.parentId === null
                ? null
                : assertNonEmpty(input.parentId, "parentId");

          if (parentId !== null && getTurn(parentId) === undefined) {
            throw new Error(`Parent turn not found: ${parentId}`);
          }

          if (hasSqliteColumn(adapter, "turns", "runtime_kind")) {
            adapter
              .prepare(
                `INSERT INTO turns (
                   id,
                   session_id,
                   parent_id,
                   role,
                   runtime_kind,
                   adapter_id,
                   billing_mode,
                   usage_json,
                   content_preview,
                   content_blob_sha256,
                   content_byte_length,
                   zone2_snapshot,
                   prompt_revision_sha256,
                   produced_commits_json,
                   touched_paths_json,
                   metadata_json,
                   created_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(
                id,
                sessionId,
                parentId,
                input.role,
                runtimeKind,
                adapterId,
                billingMode,
                usageJson,
                contentPreview,
                contentBlobSha256,
                contentByteLength,
                input.zone2Snapshot ?? null,
                promptRevisionSha256,
                producedCommitsJson,
                touchedPathsJson,
                metadataJson,
                createdAt,
              );
          } else {
            adapter
              .prepare(
                `INSERT INTO turns (
                   id,
                   session_id,
                   parent_id,
                   role,
                   content_preview,
                   content_blob_sha256,
                   content_byte_length,
                   zone2_snapshot,
                   prompt_revision_sha256,
                   produced_commits_json,
                   touched_paths_json,
                   metadata_json,
                   created_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(
                id,
                sessionId,
                parentId,
                input.role,
                contentPreview,
                contentBlobSha256,
                contentByteLength,
                input.zone2Snapshot ?? null,
                promptRevisionSha256,
                producedCommitsJson,
                touchedPathsJson,
                metadataJson,
                createdAt,
              );
          }

          adapter
            .prepare(
              "UPDATE sessions SET head_turn_id = ?, updated_at = ? WHERE id = ?",
            )
            .run(id, createdAt, sessionId);

          const producedCommits = input.producedCommits ?? [];
          if (
            producedCommits.length > 0 &&
            hasSqliteTable(adapter, "episode_commit_links")
          ) {
            const insertCommitLink = adapter.prepare(
              `INSERT OR IGNORE INTO episode_commit_links (
                 id,
                 session_id,
                 turn_id,
                 episode_kind,
                 episode_id,
                 commit_id,
                 commit_seq,
                 ordinal,
                 created_at
               ) VALUES (?, ?, ?, 'turn', ?, ?, ?, ?, ?)`,
            );
            for (
              let ordinal = 0;
              ordinal < producedCommits.length;
              ordinal += 1
            ) {
              const commitId = producedCommits[ordinal]!.trim();
              if (commitId.length === 0) {
                continue;
              }
              insertCommitLink.run(
                `turn:${id}:${ordinal}`,
                sessionId,
                id,
                id,
                commitId,
                parseOptionalCommitSeq(commitId),
                ordinal,
                createdAt,
              );
            }
          }

          const touchedPaths = input.touchedPaths ?? [];
          if (
            touchedPaths.length > 0 &&
            hasSqliteTable(adapter, "episode_file_links")
          ) {
            const insertFileLink = adapter.prepare(
              `INSERT OR IGNORE INTO episode_file_links (
                 id,
                 session_id,
                 turn_id,
                 episode_kind,
                 episode_id,
                 touched_path,
                 ordinal,
                 created_at
               ) VALUES (?, ?, ?, 'turn', ?, ?, ?, ?)`,
            );
            for (let ordinal = 0; ordinal < touchedPaths.length; ordinal += 1) {
              const touchedPath = touchedPaths[ordinal]!.trim();
              if (touchedPath.length === 0) {
                continue;
              }
              insertFileLink.run(
                `turn:${id}:${ordinal}`,
                sessionId,
                id,
                id,
                touchedPath,
                ordinal,
                createdAt,
              );
            }
          }

          return getTurn(id)!;
        });
      },

      getTurn,

      getSessionLineage(sessionId: string): readonly HarnessTurnRecord[] {
        const session = getSession(assertNonEmpty(sessionId, "sessionId"));
        if (session === undefined || session.headTurnId === null) {
          return [];
        }
        return getTurnLineage(session.headTurnId);
      },

      getTurnLineage,

      forkSession(input: ForkSessionInput): HarnessSessionRecord {
        const sourceId = assertNonEmpty(
          input.sourceSessionId,
          "sourceSessionId",
        );
        const newId = assertNonEmpty(input.newSessionId, "newSessionId");
        const createdAt = input.createdAt ?? nowIso();

        return adapter.transaction(() => {
          const source = getSession(sourceId);
          if (source === undefined) {
            throw new Error(`Source session not found: ${sourceId}`);
          }

          const targetHeadTurnId =
            input.atTurnId === undefined
              ? source.headTurnId
              : input.atTurnId === null
                ? null
                : assertNonEmpty(input.atTurnId, "atTurnId");

          if (targetHeadTurnId !== null) {
            const targetTurn = getTurn(targetHeadTurnId);
            if (targetTurn === undefined) {
              throw new Error(
                `Fork target turn not found: ${targetHeadTurnId}`,
              );
            }
            const reachableFromHead =
              source.headTurnId !== null &&
              isTurnAncestorOrSelf(
                adapter,
                targetHeadTurnId,
                source.headTurnId,
              );
            if (!reachableFromHead && targetTurn.sessionId !== source.id) {
              throw new Error(
                `Turn ${targetHeadTurnId} does not belong to source session ${source.id}.`,
              );
            }
          }

          const pinnedSha =
            input.pinnedPromptRevisionSha256 === undefined
              ? source.pinnedPromptRevisionSha256
              : normalizeOptionalSha256(
                  input.pinnedPromptRevisionSha256,
                  "pinnedPromptRevisionSha256",
                );

          adapter
            .prepare(
              `INSERT INTO sessions (
                 id,
                 vault_id,
                 title,
                 runtime_kind,
                 head_turn_id,
                 pinned_prompt_revision_sha256,
                 forked_from_session_id,
                 created_at,
                 updated_at,
                 metadata_json
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              newId,
              source.vaultId,
              input.title ?? source.title,
              input.runtimeKind ?? source.runtimeKind,
              targetHeadTurnId,
              pinnedSha,
              source.id,
              createdAt,
              createdAt,
              JSON.stringify(input.metadata ?? source.metadata),
            );

          return getSession(newId)!;
        });
      },

      rewindSession(input: RewindSessionInput): HarnessSessionRecord {
        const sessionId = assertNonEmpty(input.sessionId, "sessionId");
        const targetTurnId =
          input.targetTurnId === null
            ? null
            : assertNonEmpty(input.targetTurnId, "targetTurnId");
        const updatedAt = input.updatedAt ?? nowIso();

        return adapter.transaction(() => {
          const session = getSession(sessionId);
          if (session === undefined) {
            throw new Error(`Session not found: ${sessionId}`);
          }

          if (targetTurnId !== null) {
            if (
              session.headTurnId === null ||
              !isTurnAncestorOrSelf(adapter, targetTurnId, session.headTurnId)
            ) {
              throw new Error(
                `Cannot rewind session ${sessionId}: turn ${targetTurnId} is not an ancestor of current head ${String(session.headTurnId)}.`,
              );
            }
          }

          adapter
            .prepare(
              "UPDATE sessions SET head_turn_id = ?, updated_at = ? WHERE id = ?",
            )
            .run(targetTurnId, updatedAt, sessionId);

          return getSession(sessionId)!;
        });
      },

      pinSessionPromptRevision(
        sessionId: string,
        promptRevisionSha256: string | null,
        updatedAt?: string,
      ): HarnessSessionRecord {
        const normalizedSessionId = assertNonEmpty(sessionId, "sessionId");
        const pinnedSha = normalizeOptionalSha256(
          promptRevisionSha256,
          "promptRevisionSha256",
        );
        const timestamp = updatedAt ?? nowIso();

        return adapter.transaction(() => {
          const session = getSession(normalizedSessionId);
          if (session === undefined) {
            throw new Error(`Session not found: ${normalizedSessionId}`);
          }
          if (
            pinnedSha !== null &&
            getPromptRevision(pinnedSha) === undefined
          ) {
            throw new Error(`Prompt revision not found: ${pinnedSha}`);
          }

          adapter
            .prepare(
              "UPDATE sessions SET pinned_prompt_revision_sha256 = ?, updated_at = ? WHERE id = ?",
            )
            .run(pinnedSha, timestamp, normalizedSessionId);

          return getSession(normalizedSessionId)!;
        });
      },

      recordContextRef(input: RecordContextRefInput): ContextRefRecord {
        const id = assertNonEmpty(input.id, "contextRefId");
        const sessionId = assertNonEmpty(input.sessionId, "sessionId");
        const turnId = assertNonEmpty(input.turnId, "turnId");
        const kind = assertNonEmpty(input.kind, "kind");
        const byteLength =
          input.byteLength === undefined
            ? Buffer.byteLength(input.refJson, "utf8")
            : validateNonNegativeInt(input.byteLength, "byteLength");
        const blobSha256 = normalizeOptionalSha256(
          input.blobSha256,
          "blobSha256",
        );
        const createdAt = input.createdAt ?? nowIso();

        adapter
          .prepare(
            `INSERT INTO context_refs (
               id,
               session_id,
               turn_id,
               kind,
               ref_json,
               byte_length,
               blob_sha256,
               created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            sessionId,
            turnId,
            kind,
            input.refJson,
            byteLength,
            blobSha256,
            createdAt,
          );

        const row = adapter
          .prepare<SqliteRow>("SELECT * FROM context_refs WHERE id = ?")
          .get(id);
        return mapContextRefRow(row!);
      },

      listContextRefs(
        sessionId: string,
        turnId?: string,
      ): readonly ContextRefRecord[] {
        const normalizedSession = assertNonEmpty(sessionId, "sessionId");
        if (turnId !== undefined) {
          const normalizedTurn = assertNonEmpty(turnId, "turnId");
          return adapter
            .prepare<SqliteRow>(
              `SELECT * FROM context_refs
               WHERE session_id = ? AND turn_id = ?
               ORDER BY created_at ASC, id ASC`,
            )
            .all(normalizedSession, normalizedTurn)
            .map(mapContextRefRow);
        }
        return adapter
          .prepare<SqliteRow>(
            `SELECT * FROM context_refs
             WHERE session_id = ?
             ORDER BY created_at ASC, id ASC`,
          )
          .all(normalizedSession)
          .map(mapContextRefRow);
      },

      recordCompactionLog(
        input: RecordCompactionLogInput,
      ): CompactionLogRecord {
        const id = assertNonEmpty(input.id, "compactionLogId");
        const sessionId = assertNonEmpty(input.sessionId, "sessionId");
        const turnId = assertNonEmpty(input.turnId, "turnId");
        const droppedFrom =
          input.droppedFromTurnId === undefined ||
          input.droppedFromTurnId === null
            ? null
            : assertNonEmpty(input.droppedFromTurnId, "droppedFromTurnId");
        const droppedTo =
          input.droppedToTurnId === undefined || input.droppedToTurnId === null
            ? null
            : assertNonEmpty(input.droppedToTurnId, "droppedToTurnId");
        const freedBytes = validateNonNegativeInt(
          input.freedBytes,
          "freedBytes",
        );
        const summaryBlobSha256 = normalizeOptionalSha256(
          input.summaryBlobSha256,
          "summaryBlobSha256",
        );
        const zone1Bytes = validateNonNegativeInt(
          input.zone1Bytes ?? 0,
          "zone1Bytes",
        );
        const zone2Bytes = validateNonNegativeInt(
          input.zone2Bytes ?? 0,
          "zone2Bytes",
        );
        const zone3Bytes = validateNonNegativeInt(
          input.zone3Bytes ?? 0,
          "zone3Bytes",
        );
        const cachedTokens =
          input.cachedTokens === undefined || input.cachedTokens === null
            ? null
            : validateNonNegativeInt(input.cachedTokens, "cachedTokens");
        const compactionAction = validateCompactionAction(
          input.compactionAction ?? (freedBytes > 0 ? "truncate" : "none"),
        );
        const spilledBlobCount = validateNonNegativeInt(
          input.spilledBlobCount ?? 0,
          "spilledBlobCount",
        );
        const bytesBefore = validateNonNegativeInt(
          input.bytesBefore ?? zone3Bytes + freedBytes,
          "bytesBefore",
        );
        const bytesAfter = validateNonNegativeInt(
          input.bytesAfter ?? zone3Bytes,
          "bytesAfter",
        );
        const createdAt = input.createdAt ?? nowIso();

        if (hasSqliteColumn(adapter, "compaction_logs", "compaction_action")) {
          adapter
            .prepare(
              `INSERT INTO compaction_logs (
                 id,
                 session_id,
                 turn_id,
                 dropped_from_turn_id,
                 dropped_to_turn_id,
                 freed_bytes,
                 summary_blob_sha256,
                 zone1_bytes,
                 zone2_bytes,
                 zone3_bytes,
                 cached_tokens,
                 compaction_action,
                 spilled_blob_count,
                 bytes_before,
                 bytes_after,
                 created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              id,
              sessionId,
              turnId,
              droppedFrom,
              droppedTo,
              freedBytes,
              summaryBlobSha256,
              zone1Bytes,
              zone2Bytes,
              zone3Bytes,
              cachedTokens,
              compactionAction,
              spilledBlobCount,
              bytesBefore,
              bytesAfter,
              createdAt,
            );
        } else {
          adapter
            .prepare(
              `INSERT INTO compaction_logs (
                 id,
                 session_id,
                 turn_id,
                 dropped_from_turn_id,
                 dropped_to_turn_id,
                 freed_bytes,
                 summary_blob_sha256,
                 zone1_bytes,
                 zone2_bytes,
                 zone3_bytes,
                 cached_tokens,
                 created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              id,
              sessionId,
              turnId,
              droppedFrom,
              droppedTo,
              freedBytes,
              summaryBlobSha256,
              zone1Bytes,
              zone2Bytes,
              zone3Bytes,
              cachedTokens,
              createdAt,
            );
        }

        const row = adapter
          .prepare<SqliteRow>("SELECT * FROM compaction_logs WHERE id = ?")
          .get(id);
        return mapCompactionLogRow(row!);
      },

      listCompactionLogs(sessionId: string): readonly CompactionLogRecord[] {
        const normalizedSession = assertNonEmpty(sessionId, "sessionId");
        return adapter
          .prepare<SqliteRow>(
            `SELECT * FROM compaction_logs
             WHERE session_id = ?
             ORDER BY created_at ASC, id ASC`,
          )
          .all(normalizedSession)
          .map(mapCompactionLogRow);
      },

      recordContextSnapshotStart(
        input: RecordContextSnapshotStartInput,
      ): ContextSnapshotRecord {
        const sessionId = assertNonEmpty(input.sessionId, "sessionId");
        const turnId = assertNonEmpty(input.turnId, "turnId");
        const id =
          input.id !== undefined
            ? assertNonEmpty(input.id, "contextSnapshotId")
            : `csnap-${randomUUID()}`;
        const runtimeKind =
          input.runtimeKind === undefined
            ? "builtin"
            : assertNonEmpty(input.runtimeKind, "runtimeKind");
        const adapterId =
          input.adapterId === undefined || input.adapterId === null
            ? null
            : assertNonEmpty(input.adapterId, "adapterId");
        const zone1aBytes = validateNonNegativeInt(
          input.zone1aBytes,
          "zone1aBytes",
        );
        const zone1bBytes = validateNonNegativeInt(
          input.zone1bBytes,
          "zone1bBytes",
        );
        const zone1Bytes = validateNonNegativeInt(
          input.zone1Bytes,
          "zone1Bytes",
        );
        const zone2Bytes = validateNonNegativeInt(
          input.zone2Bytes,
          "zone2Bytes",
        );
        const zone3Bytes = validateNonNegativeInt(
          input.zone3Bytes,
          "zone3Bytes",
        );
        const zone1BudgetBytes =
          input.zone1BudgetBytes === undefined ||
          input.zone1BudgetBytes === null
            ? null
            : validateNonNegativeInt(
                input.zone1BudgetBytes,
                "zone1BudgetBytes",
              );
        const zone2BudgetBytes =
          input.zone2BudgetBytes === undefined ||
          input.zone2BudgetBytes === null
            ? null
            : validateNonNegativeInt(
                input.zone2BudgetBytes,
                "zone2BudgetBytes",
              );
        const zone3BudgetBytes =
          input.zone3BudgetBytes === undefined ||
          input.zone3BudgetBytes === null
            ? null
            : validateNonNegativeInt(
                input.zone3BudgetBytes,
                "zone3BudgetBytes",
              );
        const zone1Sha256 = normalizeOptionalSha256(
          input.zone1Sha256,
          "zone1Sha256",
        );
        const pinnedRevisionId = normalizeOptionalSha256(
          input.pinnedRevisionId,
          "pinnedRevisionId",
        );
        const citedSpans = normalizeCitedSpans(input.citedSpans);
        const spilledBlobHashes = normalizeSpilledBlobHashes(
          input.spilledBlobHashes,
        );
        const spilledBlobCount = validateNonNegativeInt(
          input.spilledBlobCount ?? spilledBlobHashes.length,
          "spilledBlobCount",
        );
        const compactionAction = validateCompactionAction(
          input.compactionAction ?? "none",
        );
        const totalCompiledBytes = zone1Bytes + zone2Bytes + zone3Bytes;
        const bytesBefore = validateNonNegativeInt(
          input.bytesBefore ?? totalCompiledBytes,
          "bytesBefore",
        );
        const bytesAfter = validateNonNegativeInt(
          input.bytesAfter ?? totalCompiledBytes,
          "bytesAfter",
        );
        const contextRefId =
          input.contextRefId === undefined || input.contextRefId === null
            ? null
            : assertNonEmpty(input.contextRefId, "contextRefId");
        const previewBlobSha256 = normalizeOptionalSha256(
          input.previewBlobSha256,
          "previewBlobSha256",
        );
        const estimatedInputTokens = validateNonNegativeInt(
          input.estimatedInputTokens,
          "estimatedInputTokens",
        );
        const estimatedCostUsd =
          input.estimatedCostUsd === undefined ||
          input.estimatedCostUsd === null
            ? null
            : validateNonNegativeNumber(
                input.estimatedCostUsd,
                "estimatedCostUsd",
              );
        const billingMode = validateOptionalBillingMode(input.billingMode);
        const createdAt = input.createdAt ?? nowIso();

        return adapter.transaction(() => {
          const session = getSession(sessionId);
          if (session === undefined) {
            throw new Error(`Session not found: ${sessionId}`);
          }
          const turn = getTurn(turnId);
          if (turn === undefined) {
            throw new Error(`Turn not found: ${turnId}`);
          }
          if (turn.sessionId !== sessionId) {
            throw new Error(
              `Turn ${turnId} belongs to session ${turn.sessionId}, expected ${sessionId}.`,
            );
          }

          adapter
            .prepare(
              `INSERT INTO context_snapshots (
                 id,
                 session_id,
                 turn_id,
                 runtime_kind,
                 adapter_id,
                 zone1a_bytes,
                 zone1b_bytes,
                 zone1_bytes,
                 zone2_bytes,
                 zone3_bytes,
                 zone1_budget_bytes,
                 zone2_budget_bytes,
                 zone3_budget_bytes,
                 zone1_sha256,
                 pinned_revision_id,
                 cited_spans_json,
                 spilled_blob_count,
                 spilled_blob_hashes_json,
                 compaction_action,
                 bytes_before,
                 bytes_after,
                 context_ref_id,
                 preview_blob_sha256,
                 estimated_input_tokens,
                 estimated_cost_usd,
                 billing_mode,
                 status,
                 created_at,
                 updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)`,
            )
            .run(
              id,
              sessionId,
              turnId,
              runtimeKind,
              adapterId,
              zone1aBytes,
              zone1bBytes,
              zone1Bytes,
              zone2Bytes,
              zone3Bytes,
              zone1BudgetBytes,
              zone2BudgetBytes,
              zone3BudgetBytes,
              zone1Sha256,
              pinnedRevisionId,
              JSON.stringify(citedSpans),
              spilledBlobCount,
              JSON.stringify(spilledBlobHashes),
              compactionAction,
              bytesBefore,
              bytesAfter,
              contextRefId,
              previewBlobSha256,
              estimatedInputTokens,
              estimatedCostUsd,
              billingMode,
              createdAt,
              createdAt,
            );

          const row = adapter
            .prepare<SqliteRow>("SELECT * FROM context_snapshots WHERE id = ?")
            .get(id);
          return mapContextSnapshotRow(row!);
        });
      },

      completeContextSnapshotTurnEnd(
        input: CompleteContextSnapshotTurnEndInput,
      ): ContextSnapshotRecord {
        const turnId = assertNonEmpty(input.turnId, "turnId");
        const status = validateContextSnapshotStatus(input.status);
        const inputTokens =
          input.inputTokens === undefined || input.inputTokens === null
            ? input.inputTokens
            : validateNonNegativeInt(input.inputTokens, "inputTokens");
        const outputTokens =
          input.outputTokens === undefined || input.outputTokens === null
            ? input.outputTokens
            : validateNonNegativeInt(input.outputTokens, "outputTokens");
        const cachedTokens =
          input.cachedTokens === undefined || input.cachedTokens === null
            ? input.cachedTokens
            : validateNonNegativeInt(input.cachedTokens, "cachedTokens");
        const actualCostUsd =
          input.actualCostUsd === undefined || input.actualCostUsd === null
            ? input.actualCostUsd
            : validateNonNegativeNumber(input.actualCostUsd, "actualCostUsd");
        const cacheHitSavingsUsd =
          input.cacheHitSavingsUsd === undefined ||
          input.cacheHitSavingsUsd === null
            ? input.cacheHitSavingsUsd
            : validateNonNegativeNumber(
                input.cacheHitSavingsUsd,
                "cacheHitSavingsUsd",
              );
        const billingMode =
          input.billingMode === undefined
            ? undefined
            : validateOptionalBillingMode(input.billingMode);
        const citedSpans =
          input.citedSpans !== undefined
            ? normalizeCitedSpans(input.citedSpans)
            : undefined;
        const spilledBlobHashes =
          input.spilledBlobHashes !== undefined
            ? normalizeSpilledBlobHashes(input.spilledBlobHashes)
            : undefined;
        const spilledBlobCount =
          input.spilledBlobCount !== undefined
            ? validateNonNegativeInt(input.spilledBlobCount, "spilledBlobCount")
            : undefined;
        const compactionAction =
          input.compactionAction !== undefined
            ? validateCompactionAction(input.compactionAction)
            : undefined;
        const bytesBefore =
          input.bytesBefore !== undefined
            ? validateNonNegativeInt(input.bytesBefore, "bytesBefore")
            : undefined;
        const bytesAfter =
          input.bytesAfter !== undefined
            ? validateNonNegativeInt(input.bytesAfter, "bytesAfter")
            : undefined;
        const contextRefId =
          input.contextRefId === undefined
            ? undefined
            : input.contextRefId === null
              ? null
              : assertNonEmpty(input.contextRefId, "contextRefId");
        const previewBlobSha256 =
          input.previewBlobSha256 === undefined
            ? undefined
            : normalizeOptionalSha256(
                input.previewBlobSha256,
                "previewBlobSha256",
              );
        const updatedAt = input.updatedAt ?? nowIso();

        return adapter.transaction(() => {
          const existingRow = adapter
            .prepare<SqliteRow>(
              "SELECT * FROM context_snapshots WHERE turn_id = ?",
            )
            .get(turnId);
          if (existingRow === undefined) {
            throw new Error(`Context snapshot not found for turnId: ${turnId}`);
          }
          const existing = mapContextSnapshotRow(existingRow);

          const mergedSpilledHashes =
            spilledBlobHashes !== undefined
              ? normalizeSpilledBlobHashes([
                  ...existing.spilledBlobHashes,
                  ...spilledBlobHashes,
                ])
              : existing.spilledBlobHashes;
          const nextSpilledCount =
            spilledBlobCount !== undefined
              ? Math.max(spilledBlobCount, mergedSpilledHashes.length)
              : Math.max(existing.spilledBlobCount, mergedSpilledHashes.length);

          adapter
            .prepare(
              `UPDATE context_snapshots
               SET input_tokens = ?,
                   output_tokens = ?,
                   cached_tokens = ?,
                   actual_cost_usd = ?,
                   cache_hit_savings_usd = ?,
                   billing_mode = ?,
                   status = ?,
                   cited_spans_json = ?,
                   spilled_blob_count = ?,
                   spilled_blob_hashes_json = ?,
                   compaction_action = ?,
                   bytes_before = ?,
                   bytes_after = ?,
                   context_ref_id = ?,
                   preview_blob_sha256 = ?,
                   updated_at = ?
               WHERE turn_id = ?`,
            )
            .run(
              inputTokens !== undefined ? inputTokens : existing.inputTokens,
              outputTokens !== undefined ? outputTokens : existing.outputTokens,
              cachedTokens !== undefined ? cachedTokens : existing.cachedTokens,
              actualCostUsd !== undefined
                ? actualCostUsd
                : existing.actualCostUsd,
              cacheHitSavingsUsd !== undefined
                ? cacheHitSavingsUsd
                : existing.cacheHitSavingsUsd,
              billingMode !== undefined ? billingMode : existing.billingMode,
              status,
              JSON.stringify(
                citedSpans !== undefined ? citedSpans : existing.citedSpans,
              ),
              nextSpilledCount,
              JSON.stringify(mergedSpilledHashes),
              compactionAction !== undefined
                ? compactionAction
                : existing.compactionAction,
              bytesBefore !== undefined ? bytesBefore : existing.bytesBefore,
              bytesAfter !== undefined ? bytesAfter : existing.bytesAfter,
              contextRefId !== undefined ? contextRefId : existing.contextRefId,
              previewBlobSha256 !== undefined
                ? previewBlobSha256
                : existing.previewBlobSha256,
              updatedAt,
              turnId,
            );

          const updatedRow = adapter
            .prepare<SqliteRow>(
              "SELECT * FROM context_snapshots WHERE turn_id = ?",
            )
            .get(turnId);
          return mapContextSnapshotRow(updatedRow!);
        });
      },

      listContextSnapshots(
        sessionId: string,
        limit?: number,
      ): readonly ContextSnapshotRecord[] {
        const normalizedSession = assertNonEmpty(sessionId, "sessionId");
        if (!hasSqliteTable(adapter, "context_snapshots")) {
          return [];
        }
        if (limit !== undefined) {
          const safeLimit = validatePositiveInt(limit, "limit");
          return adapter
            .prepare<SqliteRow>(
              `SELECT * FROM context_snapshots
               WHERE session_id = ?
               ORDER BY created_at ASC, id ASC
               LIMIT ?`,
            )
            .all(normalizedSession, safeLimit)
            .map(mapContextSnapshotRow);
        }
        return adapter
          .prepare<SqliteRow>(
            `SELECT * FROM context_snapshots
             WHERE session_id = ?
             ORDER BY created_at ASC, id ASC`,
          )
          .all(normalizedSession)
          .map(mapContextSnapshotRow);
      },

      getContextSnapshot(turnId: string): ContextSnapshotRecord | undefined {
        const normalizedTurnId = assertNonEmpty(turnId, "turnId");
        if (!hasSqliteTable(adapter, "context_snapshots")) {
          return undefined;
        }
        const row = adapter
          .prepare<SqliteRow>(
            "SELECT * FROM context_snapshots WHERE turn_id = ?",
          )
          .get(normalizedTurnId);
        return row === undefined ? undefined : mapContextSnapshotRow(row);
      },

      searchTurnsFts(
        query: string,
        limit: number = DEFAULT_SEARCH_LIMIT,
      ): readonly HarnessTurnFtsHit[] {
        const safeLimit = validatePositiveInt(limit, "limit");
        const safeQuery = buildSafeFtsQuery(query);
        if (safeQuery.length === 0) {
          return [];
        }
        const rows = adapter
          .prepare<{
            id: string;
            session_id: string;
            content_preview: string;
            rank: number;
          }>(
            `SELECT
               t.id,
               t.session_id,
               t.content_preview,
               bm25(turns_fts) AS rank
             FROM turns_fts
             JOIN turns AS t ON t.rowid = turns_fts.rowid
             WHERE turns_fts MATCH ?
             ORDER BY rank ASC, t.created_at DESC
             LIMIT ?`,
          )
          .all(safeQuery, safeLimit);

        return rows.map((row) => ({
          id: String(row.id),
          sessionId: String(row.session_id),
          contentPreview: String(row.content_preview),
          rank: Number(row.rank),
        }));
      },

      collectReferencedBlobHashes(): ReadonlySet<string> {
        const referenced = new Set<string>();

        const turnHashes = adapter
          .prepare<{ hash: string }>(
            "SELECT DISTINCT content_blob_sha256 AS hash FROM turns WHERE content_blob_sha256 IS NOT NULL",
          )
          .all();
        for (const row of turnHashes) {
          referenced.add(String(row.hash).toLowerCase());
        }

        const compactionHashes = adapter
          .prepare<{ hash: string }>(
            "SELECT DISTINCT summary_blob_sha256 AS hash FROM compaction_logs WHERE summary_blob_sha256 IS NOT NULL",
          )
          .all();
        for (const row of compactionHashes) {
          referenced.add(String(row.hash).toLowerCase());
        }

        const revisionHashes = adapter
          .prepare<{ hash: string }>(
            "SELECT DISTINCT rules_blob_sha256 AS hash FROM prompt_revisions WHERE rules_blob_sha256 IS NOT NULL",
          )
          .all();
        for (const row of revisionHashes) {
          referenced.add(String(row.hash).toLowerCase());
        }

        const contextRefRows = adapter
          .prepare<{ blob_sha256: string | null; ref_json: string }>(
            "SELECT blob_sha256, ref_json FROM context_refs",
          )
          .all();
        for (const row of contextRefRows) {
          if (row.blob_sha256 !== null) {
            referenced.add(String(row.blob_sha256).toLowerCase());
          }
          const matches = String(row.ref_json).match(EMBEDDED_SHA256_PATTERN);
          if (matches !== null) {
            for (const match of matches) {
              referenced.add(match.toLowerCase());
            }
          }
        }

        if (hasSqliteTable(adapter, "decisions")) {
          const decisionHashes = adapter
            .prepare<{ hash: string }>(
              "SELECT DISTINCT blob_sha256 AS hash FROM decisions WHERE blob_sha256 IS NOT NULL",
            )
            .all();
          for (const row of decisionHashes) {
            referenced.add(String(row.hash).toLowerCase());
          }
        }

        if (hasSqliteTable(adapter, "tool_calls")) {
          const toolCallHashes = adapter
            .prepare<{ hash: string }>(
              "SELECT DISTINCT blob_sha256 AS hash FROM tool_calls WHERE blob_sha256 IS NOT NULL",
            )
            .all();
          for (const row of toolCallHashes) {
            referenced.add(String(row.hash).toLowerCase());
          }
        }

        if (hasSqliteTable(adapter, "context_snapshots")) {
          const snapshotPreviewHashes = adapter
            .prepare<{ hash: string }>(
              "SELECT DISTINCT preview_blob_sha256 AS hash FROM context_snapshots WHERE preview_blob_sha256 IS NOT NULL",
            )
            .all();
          for (const row of snapshotPreviewHashes) {
            referenced.add(String(row.hash).toLowerCase());
          }
          const snapshotSpillRows = adapter
            .prepare<{ spilled_blob_hashes_json: string }>(
              "SELECT spilled_blob_hashes_json FROM context_snapshots",
            )
            .all();
          for (const row of snapshotSpillRows) {
            const hashes = parseStringArrayJson(
              String(row.spilled_blob_hashes_json ?? "[]"),
            );
            for (const hash of hashes) {
              if (/^[0-9a-fA-F]{64}$/.test(hash)) {
                referenced.add(hash.toLowerCase());
              }
            }
          }
        }

        return referenced;
      },

      withReadOnlyVaultJoin<T>(
        vaultDbPath: string,
        fn: (ctx: ReadOnlyVaultJoinContext) => T,
        joinOptions: ReadOnlyVaultJoinOptions = {},
      ): T {
        if (closed) {
          throw new Error("HarnessDatabase connection is closed.");
        }
        if (inReadOnlyJoin) {
          throw new Error(
            "Nested withReadOnlyVaultJoin calls on the same HarnessDatabase are not allowed.",
          );
        }

        const resolvedVaultPath = validateExistingVaultPath(vaultDbPath);
        const alias = validateSqlAlias(joinOptions.alias ?? "vault_ro");

        adapter
          .prepare(`ATTACH DATABASE ? AS "${alias}"`)
          .run(resolvedVaultPath);
        inReadOnlyJoin = true;
        let queryOnlyEnabled = false;

        try {
          if (!isReadonly) {
            adapter.pragma("query_only = ON");
            queryOnlyEnabled = true;
          }

          const ctx: ReadOnlyVaultJoinContext = {
            alias,
            vaultDbPath: resolvedVaultPath,
            prepare<TRow extends SqliteRow = SqliteRow>(
              sql: string,
            ): ReadOnlySqliteStatement<TRow> {
              const stmt = adapter.prepare<TRow>(sql);
              return {
                get(...params: SqliteValue[]): TRow | undefined {
                  return stmt.get(...params);
                },
                all(...params: SqliteValue[]): TRow[] {
                  return stmt.all(...params);
                },
              };
            },
            query<TRow extends SqliteRow = SqliteRow>(
              sql: string,
              ...params: SqliteValue[]
            ): TRow[] {
              return adapter.prepare<TRow>(sql).all(...params);
            },
            get<TRow extends SqliteRow = SqliteRow>(
              sql: string,
              ...params: SqliteValue[]
            ): TRow | undefined {
              return adapter.prepare<TRow>(sql).get(...params);
            },
          };

          const result = fn(ctx);
          if (
            typeof result === "object" &&
            result !== null &&
            "then" in result &&
            typeof (result as { then?: unknown }).then === "function"
          ) {
            throw new Error(
              "withReadOnlyVaultJoin callback must be synchronous and must not return a Promise.",
            );
          }
          return result;
        } finally {
          inReadOnlyJoin = false;
          if (queryOnlyEnabled) {
            try {
              adapter.pragma("query_only = OFF");
            } catch {
              // Ignore cleanup errors if the connection is unwinding.
            }
          }
          try {
            adapter.exec(`DETACH DATABASE "${alias}"`);
          } catch {
            // Preserve the original callback error if DETACH fails.
          }
        }
      },

      checkpointWal,

      close(): void {
        if (closed) {
          return;
        }
        closed = true;
        if (!isReadonly && filename !== ":memory:") {
          try {
            checkpointWal("TRUNCATE");
          } catch {
            // Proceed to close the connection even if checkpointing fails.
          }
        }
        adapter.close();
      },
    };
  } catch (error: unknown) {
    try {
      adapter.close();
    } catch {
      // Preserve initial error if close fails during cleanup.
    }
    throw error;
  }
}
