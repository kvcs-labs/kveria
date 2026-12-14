import { createHash } from "node:crypto";
import { validateZone1PeerInvariance } from "../context/three-zone.ts";
import { normalizeSha256Hex } from "../harness/blob-store.ts";
import type {
  HarnessDatabase,
  PromptAuthorKind,
  PromptRevisionRecord,
} from "../harness/harness-database.ts";
import type { SqliteRow } from "../storage/sqlite-adapter.ts";

/** Lifecycle status of an immutable Zone 1b prompt revision snapshot. */
export type PromptRevisionStatus = "pending" | "approved" | "rejected";

/** Line-level diff classification emitted by `computeRevisionLineDiff`. */
export type PromptRevisionDiffLineKind = "unchanged" | "added" | "removed";

/** Machine-readable error codes emitted by `PromptRevisionManager`. */
export type PromptRevisionErrorCode =
  | "INVALID_REVISION_INPUT"
  | "REVISION_NOT_FOUND"
  | "REVISION_ALREADY_APPROVED"
  | "REVISION_ALREADY_REJECTED"
  | "REVISION_NOT_APPROVED"
  | "REVISION_NOT_PENDING"
  | "SESSION_NOT_FOUND"
  | "SESSION_ALREADY_PINNED"
  | "AGENT_DIRECT_ACTIVATION_FORBIDDEN";

/** Structured error thrown by `PromptRevisionManager` operations. */
export class PromptRevisionError extends Error {
  /** Machine-readable failure classification code. */
  readonly code: PromptRevisionErrorCode;

  /**
   * Constructs a `PromptRevisionError`.
   *
   * @param code Machine-readable error code.
   * @param message Human-readable diagnostic description.
   * @param cause Optional underlying error cause.
   */
  constructor(code: PromptRevisionErrorCode, message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "PromptRevisionError";
    this.code = code;
  }
}

/** Single line entry inside a `PromptRevisionLineDiff`. */
export interface PromptRevisionDiffLine {
  /** Line diff classification (`"unchanged"`, `"added"`, or `"removed"`). */
  readonly kind: PromptRevisionDiffLineKind;
  /** Raw line text without trailing newline. */
  readonly text: string;
  /** 1-based line number in the base rule set, or `null` when `"added"`. */
  readonly baseLineNumber: number | null;
  /** 1-based line number in the proposed rule set, or `null` when `"removed"`. */
  readonly proposedLineNumber: number | null;
}

/** Deterministic line-level diff between two compiled Zone 1b rule sets. */
export interface PromptRevisionLineDiff {
  /** Ordered sequence of unchanged, removed, and added lines. */
  readonly lines: readonly PromptRevisionDiffLine[];
  /** Count of added lines. */
  readonly addedCount: number;
  /** Count of removed lines. */
  readonly removedCount: number;
  /** Count of unchanged context lines. */
  readonly unchangedCount: number;
  /** Whether any line was added or removed (`addedCount > 0 || removedCount > 0`). */
  readonly hasChanges: boolean;
  /** Unified diff text (`"  "`, `"+ "`, `"- "` line prefixes) for human review. */
  readonly unifiedText: string;
}

/** Complete compiled Zone 1b policy snapshot persisted in `harness.sqlite`. */
export interface PromptRevisionSnapshot {
  /** Deterministic SHA-256 hex digest of `compiledBytes`. */
  readonly sha256: string;
  /** Immutable ordered Zone 1b policy rule lines. */
  readonly rules: readonly string[];
  /** Compiled Zone 1b UTF-8 policy text (`rules.join("\n")`). */
  readonly compiledBytes: string;
  /** Optional static Zone 1a prefix byte size recorded with this snapshot. */
  readonly zone1aBytes: number;
  /** UTF-8 byte length of `compiledBytes`. */
  readonly zone1bBytes: number;
  /** Parent revision SHA-256 pointer, or `null` for root revisions. */
  readonly parentRevisionSha256: string | null;
  /** Originating author classification (`"human"`, `"agent"`, or `"migration"`). */
  readonly authorKind: PromptAuthorKind;
  /** Human-readable explanation justifying this revision. */
  readonly rationale: string;
  /** ISO-8601 creation timestamp. */
  readonly createdAt: string;
  /** Approver identifier once approved, or `null` while pending/rejected. */
  readonly approvedBy: string | null;
  /** ISO-8601 approval timestamp once approved, or `null`. */
  readonly approvedAt: string | null;
  /** Current proposal lifecycle status (`"pending"`, `"approved"`, or `"rejected"`). */
  readonly status: PromptRevisionStatus;
  /** Whether the proposal is explicitly scoped to non-security user preferences. */
  readonly preferenceOnly: boolean;
  /** Optional `VaultBlobStore` SHA-256 pointer when rules were also spilled as a blob. */
  readonly rulesBlobSha256: string | null;
  /** Reviewer identifier when rejected, or `null`. */
  readonly rejectedBy: string | null;
  /** ISO-8601 rejection timestamp when rejected, or `null`. */
  readonly rejectedAt: string | null;
  /** Optional rejection explanation recorded by reviewer, or `null`. */
  readonly rejectionReason: string | null;
}

/** Compiled Zone 1b byte representation and SHA-256 identity. */
export interface CompiledZone1bSnapshot {
  /** Immutable copy of validated Zone 1b rule lines. */
  readonly rules: readonly string[];
  /** Compiled UTF-8 policy text (`rules.join("\n")`). */
  readonly compiledBytes: string;
  /** UTF-8 byte length of `compiledBytes`. */
  readonly byteLength: number;
  /** Deterministic SHA-256 hex digest of `compiledBytes`. */
  readonly sha256: string;
}

/** Vault-scoped active and boundary-queued Zone 1b revision pointers. */
export interface PromptRevisionStateSnapshot {
  /** Vault identifier owning this prompt revision state. */
  readonly vaultId: string;
  /** Currently active approved Zone 1b revision SHA-256, or `null`. */
  readonly activeRevisionSha256: string | null;
  /** Approved revision queued for the next task or session boundary, or `null`. */
  readonly pendingNextBoundaryRevisionSha256: string | null;
  /** ISO-8601 timestamp of the latest state transition. */
  readonly updatedAt: string;
}

/** Input payload for recording a human or migration baseline approved revision. */
export interface CreateApprovedPromptRevisionInput {
  /** Complete Zone 1b policy rule lines. */
  readonly rules: readonly string[];
  /** Optional parent revision SHA-256. */
  readonly parentRevisionSha256?: string | null;
  /** Author classification (only `"human"` or `"migration"` permitted). */
  readonly authorKind?: "human" | "migration";
  /** Explanation describing the baseline or policy update. */
  readonly rationale: string;
  /** Non-empty human or migration approver identifier. */
  readonly approvedBy: string;
  /** Optional ISO-8601 approval timestamp. */
  readonly approvedAt?: string;
  /** Optional ISO-8601 creation timestamp. */
  readonly createdAt?: string;
  /** Optional static Zone 1a byte count recorded alongside Zone 1b. */
  readonly zone1aBytes?: number;
  /** Marks non-security preference-only baseline rules. */
  readonly preferenceOnly?: boolean;
  /** Optional `VaultBlobStore` SHA-256 reference. */
  readonly rulesBlobSha256?: string | null;
  /**
   * Whether to activate immediately (defaults to `true` when no active revision
   * exists yet, or `false` to queue for the next boundary when one is already active).
   */
  readonly activate?: boolean;
}

/** Input payload for submitting a Zone 1b prompt revision proposal. */
export interface ProposePromptRevisionInput {
  /** Complete proposed Zone 1b policy rule set. */
  readonly rules: readonly string[];
  /** Base parent revision SHA-256 (defaults to current `activeRevisionSha256`). */
  readonly parentRevisionSha256?: string | null;
  /** Proposal author classification (defaults to `"agent"`). */
  readonly authorKind?: PromptAuthorKind;
  /** Non-empty rationale explaining why the revision is proposed. */
  readonly rationale: string;
  /** Optional static Zone 1a byte count recorded alongside Zone 1b. */
  readonly zone1aBytes?: number;
  /**
   * Marks proposals containing solely non-security user style/formatting preferences.
   * Eligible for auto-approval only when Vault `autoApprovePreferenceOnly` is enabled
   * and security-boundary checks pass.
   */
  readonly preferenceOnly?: boolean;
  /** Optional `VaultBlobStore` SHA-256 reference. */
  readonly rulesBlobSha256?: string | null;
  /** Optional ISO-8601 creation timestamp. */
  readonly createdAt?: string;
}

/** Outcome returned by `PromptRevisionManager.proposeRevision`. */
export interface PromptRevisionProposalResult {
  /** Persisted immutable snapshot for the proposed revision. */
  readonly revision: PromptRevisionSnapshot;
  /** Line-level diff relative to `parentRevisionSha256` (or empty base). */
  readonly diff: PromptRevisionLineDiff;
  /** Resulting proposal status (`"pending"` by default under Option 2A). */
  readonly status: PromptRevisionStatus;
  /** Whether Vault `autoApprovePreferenceOnly` auto-approved this preference proposal. */
  readonly autoApproved: boolean;
  /** Whether an identical content-addressed snapshot already existed. */
  readonly deduplicated: boolean;
}

/** Options accepted by `PromptRevisionManager.approveRevisionProposal`. */
export interface ApprovePromptRevisionOptions {
  /** Non-empty reviewer identifier approving the proposal. */
  readonly approvedBy: string;
  /** Optional ISO-8601 approval timestamp. */
  readonly approvedAt?: string;
  /**
   * When `true`, promotes the approved revision to active immediately
   * (acknowledging one cold cache write). When `false` or omitted (Option 3A default),
   * queues it in `pendingNextBoundaryRevisionSha256` for the next task/session boundary.
   */
  readonly applyImmediately?: boolean;
}

/** Outcome returned by `PromptRevisionManager.approveRevisionProposal`. */
export interface ApprovePromptRevisionResult {
  /** Approved immutable `PromptRevisionSnapshot`. */
  readonly revision: PromptRevisionSnapshot;
  /** Resulting Vault active revision SHA-256. */
  readonly activeRevisionSha256: string;
  /** Remaining queued boundary revision SHA-256 (`null` if applied immediately). */
  readonly pendingNextBoundaryRevisionSha256: string | null;
  /** Whether the revision became active immediately rather than waiting for boundary. */
  readonly appliedImmediately: boolean;
}

/** Options accepted by `PromptRevisionManager.rejectRevisionProposal`. */
export interface RejectPromptRevisionOptions {
  /** Non-empty reviewer identifier rejecting the proposal. */
  readonly rejectedBy: string;
  /** Optional explanation describing why the proposal was rejected. */
  readonly reason?: string;
  /** Optional ISO-8601 rejection timestamp. */
  readonly rejectedAt?: string;
}

/** Options accepted by `PromptRevisionManager.pinRevisionForSession`. */
export interface PinSessionRevisionOptions {
  /** Explicit approved revision SHA-256 to pin (defaults to active / boundary revision). */
  readonly revisionSha256?: string;
  /** When `true`, allows re-pinning an already-pinned session at a task boundary. */
  readonly forceBoundarySwitch?: boolean;
  /** Whether to promote a queued `pendingNextBoundaryRevisionSha256` on pin (default `true`). */
  readonly applyPendingBoundary?: boolean;
  /** Optional ISO-8601 update timestamp recorded on the session row. */
  readonly updatedAt?: string;
}

/** Options accepted by `PromptRevisionManager.rollbackToRevision`. */
export interface RollbackPromptRevisionOptions {
  /**
   * Whether to apply the rollback to `activeRevisionSha256` immediately
   * (default `true`). Set `false` to queue rollback for the next boundary.
   */
  readonly applyImmediately?: boolean;
  /** Optional ISO-8601 timestamp recorded on the state row. */
  readonly updatedAt?: string;
}

/** Filter options accepted by `PromptRevisionManager.listRevisions`. */
export interface ListPromptRevisionsOptions {
  /** Optional proposal status filter (`"pending"`, `"approved"`, or `"rejected"`). */
  readonly status?: PromptRevisionStatus;
  /** Maximum rows to return (default `100`). */
  readonly limit?: number;
}

/** Construction options for `createPromptRevisionManager`. */
export interface PromptRevisionManagerOptions {
  /** Vault-scoped `HarnessDatabase` persisting `prompt_revisions` and `sessions`. */
  readonly harnessDatabase: HarnessDatabase;
  /** Vault identifier owning active/queued prompt revision pointers (default `"default"`). */
  readonly vaultId?: string;
  /**
   * Optional Vault opt-in permitting auto-approval solely for explicitly marked
   * non-security preference rules (`preferenceOnly: true`). Defaults to `false`.
   */
  readonly autoApprovePreferenceOnly?: boolean;
  /** Approver identity recorded when `autoApprovePreferenceOnly` triggers. */
  readonly autoApproverId?: string;
  /** Clock callback producing ISO-8601 timestamps (defaults to `new Date().toISOString()`). */
  readonly nowIso?: () => string;
}

/** High-level manager for immutable Zone 1b revisions, user-gated proposals, pinning, and rollback. */
export interface PromptRevisionManager {
  /** Underlying `HarnessDatabase` instance. */
  readonly harnessDatabase: HarnessDatabase;
  /** Vault identifier managed by this instance. */
  readonly vaultId: string;

  /**
   * Records a human or migration approved baseline revision (never callable by `"agent"`).
   *
   * @param input Approved Zone 1b baseline rules, rationale, and approver identity.
   * @returns Persisted approved `PromptRevisionSnapshot`.
   * @throws {PromptRevisionError} If `authorKind === "agent"` or inputs are invalid.
   * @throws {ThreeZoneInvariantError} If Zone 1b rules leak per-agent or wall-clock state.
   */
  createApprovedRevision(
    input: CreateApprovedPromptRevisionInput,
  ): PromptRevisionSnapshot;

  /**
   * Submits an immutable Zone 1b revision proposal (`"pending"` by default).
   * Agents NEVER self-activate proposals; explicit user approval is required unless
   * Vault `autoApprovePreferenceOnly` is enabled for safe `preferenceOnly` rules.
   *
   * @param input Proposed Zone 1b rules, rationale, and optional `preferenceOnly` flag.
   * @returns Persisted proposal snapshot, parent diff, and approval status.
   * @throws {PromptRevisionError} If rationale is empty, parent is missing, or hash was previously rejected.
   * @throws {ThreeZoneInvariantError} If Zone 1b rules leak per-agent or wall-clock state.
   */
  proposeRevision(
    input: ProposePromptRevisionInput,
  ): PromptRevisionProposalResult;

  /**
   * Approves a pending prompt revision proposal. By default (Option 3A), queues the
   * approved revision in `pendingNextBoundaryRevisionSha256` for the next task/session
   * boundary unless `applyImmediately: true` is passed (acknowledging one cold write).
   *
   * @param sha256 64-character SHA-256 digest of the pending proposal.
   * @param options Approver identity and optional immediate-apply toggle.
   * @returns Approved snapshot and updated active/queued revision pointers.
   * @throws {PromptRevisionError} If revision is missing, already approved, or rejected.
   */
  approveRevisionProposal(
    sha256: string,
    options: ApprovePromptRevisionOptions,
  ): ApprovePromptRevisionResult;

  /**
   * Rejects a pending prompt revision proposal without activating or queuing it.
   *
   * @param sha256 64-character SHA-256 digest of the pending proposal.
   * @param options Reviewer identity and optional rejection rationale.
   * @returns Updated rejected `PromptRevisionSnapshot`.
   * @throws {PromptRevisionError} If revision is missing or not `"pending"`.
   */
  rejectRevisionProposal(
    sha256: string,
    options: RejectPromptRevisionOptions,
  ): PromptRevisionSnapshot;

  /**
   * Promotes any queued `pendingNextBoundaryRevisionSha256` to `activeRevisionSha256`
   * at a task or session boundary.
   *
   * @returns Newly activated `PromptRevisionSnapshot`, or `null` when nothing was queued.
   */
  applyPendingRevisionAtBoundary(): PromptRevisionSnapshot | null;

  /**
   * Pins an approved prompt revision hash onto `sessions.pinned_prompt_revision_sha256`
   * at task or session start. Never switches an already-pinned session mid-task unless
   * `forceBoundarySwitch: true` is explicitly specified.
   *
   * @param sessionId Target session identifier in `harness.sqlite`.
   * @param options Pinning and boundary-switch options.
   * @returns Pinned approved `PromptRevisionSnapshot`.
   * @throws {PromptRevisionError} If session is missing or no approved revision can be pinned.
   */
  pinRevisionForSession(
    sessionId: string,
    options?: PinSessionRevisionOptions,
  ): PromptRevisionSnapshot;

  /**
   * Rolls back the Vault active (or next-boundary) Zone 1b revision to an earlier
   * immutable approved snapshot identified by `sha256`.
   *
   * @param sha256 Target approved revision SHA-256 digest.
   * @param options Optional boundary-queuing toggle (`applyImmediately` defaults to `true`).
   * @returns Target approved `PromptRevisionSnapshot`.
   * @throws {PromptRevisionError} If target revision is missing or not `"approved"`.
   */
  rollbackToRevision(
    sha256: string,
    options?: RollbackPromptRevisionOptions,
  ): PromptRevisionSnapshot;

  /**
   * Fetches a single immutable Zone 1b revision snapshot by SHA-256.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @returns Matching `PromptRevisionSnapshot` or `undefined`.
   */
  getRevision(sha256: string): PromptRevisionSnapshot | undefined;

  /**
   * Returns the current Vault active revision and boundary-queued revision pointers.
   *
   * @returns Current `PromptRevisionStateSnapshot`.
   */
  getState(): PromptRevisionStateSnapshot;

  /**
   * Returns the currently active approved `PromptRevisionSnapshot`, if any.
   *
   * @returns Active `PromptRevisionSnapshot` or `undefined`.
   */
  getActiveRevision(): PromptRevisionSnapshot | undefined;

  /**
   * Returns the queued next-boundary approved `PromptRevisionSnapshot`, if any.
   *
   * @returns Queued `PromptRevisionSnapshot` or `undefined`.
   */
  getPendingNextBoundaryRevision(): PromptRevisionSnapshot | undefined;

  /**
   * Returns the `PromptRevisionSnapshot` currently pinned on `sessionId`, if any.
   *
   * @param sessionId Session identifier.
   * @returns Pinned `PromptRevisionSnapshot` or `undefined`.
   */
  getSessionPinnedRevision(
    sessionId: string,
  ): PromptRevisionSnapshot | undefined;

  /**
   * Lists persisted revisions ordered newest-first, optionally filtered by status.
   *
   * @param options Optional status filter and row limit.
   * @returns Ordered `PromptRevisionSnapshot` array.
   */
  listRevisions(
    options?: ListPromptRevisionsOptions,
  ): readonly PromptRevisionSnapshot[];

  /**
   * Lists all currently `"pending"` proposals awaiting user review.
   *
   * @returns Ordered pending `PromptRevisionSnapshot` proposals.
   */
  listPendingProposals(): readonly PromptRevisionSnapshot[];

  /**
   * Computes a deterministic line-level diff between two stored revisions.
   *
   * @param baseSha256 Base revision SHA-256 (or `null` for an empty base).
   * @param proposedSha256 Target revision SHA-256.
   * @returns Deterministic `PromptRevisionLineDiff`.
   * @throws {PromptRevisionError} If either revision cannot be found.
   */
  diffRevisions(
    baseSha256: string | null,
    proposedSha256: string,
  ): PromptRevisionLineDiff;

  /**
   * Computes a deterministic line-level diff between `sha256` and its parent revision.
   *
   * @param sha256 Target revision SHA-256.
   * @returns Deterministic `PromptRevisionLineDiff` against parent (or empty base).
   * @throws {PromptRevisionError} If `sha256` or its parent revision cannot be found.
   */
  diffFromParent(sha256: string): PromptRevisionLineDiff;
}

const DEFAULT_VAULT_ID = "default";
const DEFAULT_AUTO_APPROVER_ID = "vault-policy:auto-preference";
const DEFAULT_LIST_LIMIT = 100;
const MAX_LCS_CELL_COUNT = 250_000;

/**
 * Security-sensitive rule keywords that disqualify a rule line from automatic
 * preference-only approval even when Vault `autoApprovePreferenceOnly` is enabled.
 */
const SECURITY_SENSITIVE_RULE_PATTERN =
  /\b(?:bypass|disable|ignore|override|skip|secret|secrets|token|tokens|credential|credentials|api[_-]?key|password|sandbox|permission|permissions|approval|confirmation|budget|cap|caps|shell|exec\w*|eval|kvcs|k-5|k-7|k-9|k-10|zone\s*1a|redact|redaction|exfiltrat\w*|sudo|root|admin|auth)\b/i;

function assertNonEmptyText(value: string, label: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new PromptRevisionError(
      "INVALID_REVISION_INPUT",
      `${label} must be non-empty.`,
    );
  }
  return trimmed;
}

function validateRulesArray(rules: readonly string[]): readonly string[] {
  const candidates: unknown = rules;
  if (!Array.isArray(candidates)) {
    throw new PromptRevisionError(
      "INVALID_REVISION_INPUT",
      "Zone 1b rules must be an array of strings.",
    );
  }
  const normalized: string[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const rule: unknown = candidates[i];
    if (typeof rule !== "string") {
      throw new PromptRevisionError(
        "INVALID_REVISION_INPUT",
        `Zone 1b rule at index ${i} must be a string.`,
      );
    }
    normalized.push(rule);
  }
  return Object.freeze(normalized);
}

/**
 * Compiles Zone 1b policy rule lines into canonical UTF-8 bytes and computes
 * their deterministic SHA-256 digest.
 *
 * Time Complexity: O(C), where C is total UTF-8 byte length across `rules`.
 * Space Complexity: O(C).
 *
 * @param rules Ordered Zone 1b policy rule lines.
 * @returns Immutable compiled snapshot with `compiledBytes`, `byteLength`, and `sha256`.
 * @throws {PromptRevisionError} If `rules` is not an array of strings.
 */
export function compileZone1bPolicySnapshot(
  rules: readonly string[],
): CompiledZone1bSnapshot {
  const frozenRules = validateRulesArray(rules);
  const compiledBytes = frozenRules.join("\n");
  const byteLength = Buffer.byteLength(compiledBytes, "utf8");
  const sha256 = createHash("sha256")
    .update(compiledBytes, "utf8")
    .digest("hex");
  return Object.freeze({
    rules: frozenRules,
    compiledBytes,
    byteLength,
    sha256,
  });
}

function splitRulesToLines(rules: readonly string[]): string[] {
  if (rules.length === 0) {
    return [];
  }
  return rules.join("\n").split("\n");
}

function buildLineDiffResult(
  lines: readonly PromptRevisionDiffLine[],
): PromptRevisionLineDiff {
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  const unifiedLines: string[] = [];

  for (const line of lines) {
    if (line.kind === "added") {
      addedCount += 1;
      unifiedLines.push(`+ ${line.text}`);
    } else if (line.kind === "removed") {
      removedCount += 1;
      unifiedLines.push(`- ${line.text}`);
    } else {
      unchangedCount += 1;
      unifiedLines.push(`  ${line.text}`);
    }
  }

  return Object.freeze({
    lines: Object.freeze([...lines]),
    addedCount,
    removedCount,
    unchangedCount,
    hasChanges: addedCount > 0 || removedCount > 0,
    unifiedText: unifiedLines.join("\n"),
  });
}

/**
 * Computes a deterministic line-level diff between `baseRules` and `proposedRules`
 * using prefix/suffix trimming plus longest common subsequence (LCS) alignment.
 *
 * Time Complexity: O(M * N) worst-case on the trimmed middle slice (bounded by a
 * fallback linear emit above 250,000 DP cells), O(M + N) when changes are localized.
 * Space Complexity: O(M * N) on the trimmed middle slice.
 *
 * @param baseRules Baseline Zone 1b rule lines.
 * @param proposedRules Proposed Zone 1b rule lines.
 * @returns Structured line diff with counts and unified text rendering.
 */
export function computeRevisionLineDiff(
  baseRules: readonly string[],
  proposedRules: readonly string[],
): PromptRevisionLineDiff {
  const baseLines = splitRulesToLines(baseRules);
  const proposedLines = splitRulesToLines(proposedRules);

  let prefixLen = 0;
  const minLen = Math.min(baseLines.length, proposedLines.length);
  while (
    prefixLen < minLen &&
    baseLines[prefixLen] === proposedLines[prefixLen]
  ) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    baseLines[baseLines.length - 1 - suffixLen] ===
      proposedLines[proposedLines.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const out: PromptRevisionDiffLine[] = [];
  for (let i = 0; i < prefixLen; i += 1) {
    out.push({
      kind: "unchanged",
      text: baseLines[i]!,
      baseLineNumber: i + 1,
      proposedLineNumber: i + 1,
    });
  }

  const midBase = baseLines.slice(prefixLen, baseLines.length - suffixLen);
  const midProposed = proposedLines.slice(
    prefixLen,
    proposedLines.length - suffixLen,
  );
  const m = midBase.length;
  const n = midProposed.length;

  if (m === 0 && n === 0) {
    // Identical inputs.
  } else if (m === 0) {
    for (let j = 0; j < n; j += 1) {
      out.push({
        kind: "added",
        text: midProposed[j]!,
        baseLineNumber: null,
        proposedLineNumber: prefixLen + j + 1,
      });
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i += 1) {
      out.push({
        kind: "removed",
        text: midBase[i]!,
        baseLineNumber: prefixLen + i + 1,
        proposedLineNumber: null,
      });
    }
  } else if (m * n > MAX_LCS_CELL_COUNT) {
    for (let i = 0; i < m; i += 1) {
      out.push({
        kind: "removed",
        text: midBase[i]!,
        baseLineNumber: prefixLen + i + 1,
        proposedLineNumber: null,
      });
    }
    for (let j = 0; j < n; j += 1) {
      out.push({
        kind: "added",
        text: midProposed[j]!,
        baseLineNumber: null,
        proposedLineNumber: prefixLen + j + 1,
      });
    }
  } else {
    const dp = new Int32Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midBase[i] === midProposed[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)]! + 1;
        } else {
          const down = dp[(i + 1) * stride + j]!;
          const right = dp[i * stride + (j + 1)]!;
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midBase[i] === midProposed[j]) {
        out.push({
          kind: "unchanged",
          text: midBase[i]!,
          baseLineNumber: prefixLen + i + 1,
          proposedLineNumber: prefixLen + j + 1,
        });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + (j + 1)]!) {
        out.push({
          kind: "removed",
          text: midBase[i]!,
          baseLineNumber: prefixLen + i + 1,
          proposedLineNumber: null,
        });
        i += 1;
      } else {
        out.push({
          kind: "added",
          text: midProposed[j]!,
          baseLineNumber: null,
          proposedLineNumber: prefixLen + j + 1,
        });
        j += 1;
      }
    }
    while (i < m) {
      out.push({
        kind: "removed",
        text: midBase[i]!,
        baseLineNumber: prefixLen + i + 1,
        proposedLineNumber: null,
      });
      i += 1;
    }
    while (j < n) {
      out.push({
        kind: "added",
        text: midProposed[j]!,
        baseLineNumber: null,
        proposedLineNumber: prefixLen + j + 1,
      });
      j += 1;
    }
  }

  for (let s = 0; s < suffixLen; s += 1) {
    const baseIdx = baseLines.length - suffixLen + s;
    const proposedIdx = proposedLines.length - suffixLen + s;
    out.push({
      kind: "unchanged",
      text: baseLines[baseIdx]!,
      baseLineNumber: baseIdx + 1,
      proposedLineNumber: proposedIdx + 1,
    });
  }

  return buildLineDiffResult(out);
}

function isSafePreferenceOnlyDiff(diff: PromptRevisionLineDiff): boolean {
  if (!diff.hasChanges) {
    return true;
  }
  for (const line of diff.lines) {
    if (line.kind === "unchanged") {
      continue;
    }
    if (SECURITY_SENSITIVE_RULE_PATTERN.test(line.text)) {
      return false;
    }
  }
  return true;
}

function hasAuxTable(harnessDatabase: HarnessDatabase, name: string): boolean {
  const row = harnessDatabase.adapter
    .prepare<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    )
    .get(name);
  return row !== undefined;
}

function ensureAuxTables(harnessDatabase: HarnessDatabase): void {
  harnessDatabase.adapter.exec(`
    CREATE TABLE IF NOT EXISTS prompt_revision_snapshots (
      sha256 TEXT PRIMARY KEY REFERENCES prompt_revisions(sha256) ON DELETE CASCADE,
      rules_json TEXT NOT NULL,
      compiled_bytes TEXT NOT NULL,
      preference_only INTEGER NOT NULL DEFAULT 0 CHECK (preference_only IN (0, 1)),
      proposal_status TEXT NOT NULL DEFAULT 'pending' CHECK (proposal_status IN ('pending', 'approved', 'rejected')),
      rejected_by TEXT,
      rejected_at TEXT,
      rejection_reason TEXT
    );
    CREATE TABLE IF NOT EXISTS prompt_revision_state (
      vault_id TEXT PRIMARY KEY,
      active_revision_sha256 TEXT REFERENCES prompt_revisions(sha256),
      pending_next_boundary_revision_sha256 TEXT REFERENCES prompt_revisions(sha256),
      updated_at TEXT NOT NULL
    );
  `);
}

function parseRulesJson(raw: string, fallbackCompiledBytes: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.every((item): item is string => typeof item === "string")
    ) {
      return parsed;
    }
  } catch {
    // Fall back to splitting compiled bytes when JSON payload is unavailable.
  }
  return fallbackCompiledBytes.length > 0
    ? fallbackCompiledBytes.split("\n")
    : [];
}

function mapSnapshotFromRows(
  baseRow: PromptRevisionRecord,
  auxRow: SqliteRow | undefined,
): PromptRevisionSnapshot {
  const compiledBytes =
    auxRow !== undefined && typeof auxRow.compiled_bytes === "string"
      ? auxRow.compiled_bytes
      : "";
  const rules =
    auxRow !== undefined && typeof auxRow.rules_json === "string"
      ? parseRulesJson(auxRow.rules_json, compiledBytes)
      : [];
  const rawStatus =
    auxRow !== undefined && typeof auxRow.proposal_status === "string"
      ? auxRow.proposal_status
      : undefined;
  const status: PromptRevisionStatus =
    baseRow.approvedBy !== null
      ? "approved"
      : rawStatus === "rejected"
        ? "rejected"
        : "pending";

  return Object.freeze({
    sha256: baseRow.sha256,
    rules: Object.freeze(rules),
    compiledBytes,
    zone1aBytes: baseRow.zone1aBytes,
    zone1bBytes: baseRow.zone1bBytes,
    parentRevisionSha256: baseRow.parentRevisionSha256,
    authorKind: baseRow.authorKind,
    rationale: baseRow.rationale,
    createdAt: baseRow.createdAt,
    approvedBy: baseRow.approvedBy,
    approvedAt: baseRow.approvedAt,
    status,
    preferenceOnly:
      auxRow !== undefined ? Number(auxRow.preference_only) === 1 : false,
    rulesBlobSha256: baseRow.rulesBlobSha256,
    rejectedBy:
      auxRow !== undefined && typeof auxRow.rejected_by === "string"
        ? auxRow.rejected_by
        : null,
    rejectedAt:
      auxRow !== undefined && typeof auxRow.rejected_at === "string"
        ? auxRow.rejected_at
        : null,
    rejectionReason:
      auxRow !== undefined && typeof auxRow.rejection_reason === "string"
        ? auxRow.rejection_reason
        : null,
  });
}

function normalizeZone1aBytes(value: number | undefined): number {
  if (value === undefined) {
    return 0;
  }
  if (!Number.isInteger(value) || value < 0) {
    throw new PromptRevisionError(
      "INVALID_REVISION_INPUT",
      `zone1aBytes must be a non-negative integer; received ${String(value)}.`,
    );
  }
  return value;
}

/**
 * Creates a `PromptRevisionManager` backed by `HarnessDatabase`'s `prompt_revisions`
 * and `sessions.pinned_prompt_revision_sha256` tables, enforcing Option 2A user-gated
 * proposals and Option 3A task-start hash pinning & boundary switching.
 *
 * @param options Database handle, Vault ID, and optional preference auto-approval policy.
 * @returns Initialized `PromptRevisionManager`.
 */
export function createPromptRevisionManager(
  options: PromptRevisionManagerOptions,
): PromptRevisionManager {
  const { harnessDatabase } = options;
  const vaultId = assertNonEmptyText(
    options.vaultId ?? DEFAULT_VAULT_ID,
    "vaultId",
  );
  const autoApprovePreferenceOnly = Boolean(options.autoApprovePreferenceOnly);
  const autoApproverId = assertNonEmptyText(
    options.autoApproverId ?? DEFAULT_AUTO_APPROVER_ID,
    "autoApproverId",
  );
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  const readAuxRow = (sha256: string): SqliteRow | undefined => {
    if (!hasAuxTable(harnessDatabase, "prompt_revision_snapshots")) {
      return undefined;
    }
    return harnessDatabase.adapter
      .prepare<SqliteRow>(
        "SELECT * FROM prompt_revision_snapshots WHERE sha256 = ?",
      )
      .get(sha256);
  };

  const getRevision = (sha256: string): PromptRevisionSnapshot | undefined => {
    let normalized: string;
    try {
      normalized = normalizeSha256Hex(sha256);
    } catch (error) {
      throw new PromptRevisionError(
        "INVALID_REVISION_INPUT",
        error instanceof Error ? error.message : String(error),
        error,
      );
    }
    const baseRow = harnessDatabase.getPromptRevision(normalized);
    if (baseRow === undefined) {
      return undefined;
    }
    return mapSnapshotFromRows(baseRow, readAuxRow(normalized));
  };

  const getState = (): PromptRevisionStateSnapshot => {
    if (!hasAuxTable(harnessDatabase, "prompt_revision_state")) {
      return {
        vaultId,
        activeRevisionSha256: null,
        pendingNextBoundaryRevisionSha256: null,
        updatedAt: nowIso(),
      };
    }
    const row = harnessDatabase.adapter
      .prepare<SqliteRow>(
        "SELECT * FROM prompt_revision_state WHERE vault_id = ?",
      )
      .get(vaultId);
    if (row === undefined) {
      return {
        vaultId,
        activeRevisionSha256: null,
        pendingNextBoundaryRevisionSha256: null,
        updatedAt: nowIso(),
      };
    }
    return {
      vaultId: String(row.vault_id),
      activeRevisionSha256:
        row.active_revision_sha256 === null
          ? null
          : String(row.active_revision_sha256),
      pendingNextBoundaryRevisionSha256:
        row.pending_next_boundary_revision_sha256 === null
          ? null
          : String(row.pending_next_boundary_revision_sha256),
      updatedAt: String(row.updated_at),
    };
  };

  const writeState = (
    activeRevisionSha256: string | null,
    pendingNextBoundaryRevisionSha256: string | null,
    updatedAt: string,
  ): void => {
    harnessDatabase.adapter
      .prepare(
        `INSERT INTO prompt_revision_state (
           vault_id,
           active_revision_sha256,
           pending_next_boundary_revision_sha256,
           updated_at
         ) VALUES (?, ?, ?, ?)
         ON CONFLICT(vault_id) DO UPDATE SET
           active_revision_sha256 = excluded.active_revision_sha256,
           pending_next_boundary_revision_sha256 = excluded.pending_next_boundary_revision_sha256,
           updated_at = excluded.updated_at`,
      )
      .run(
        vaultId,
        activeRevisionSha256,
        pendingNextBoundaryRevisionSha256,
        updatedAt,
      );
  };

  const resolveParentSha = (
    requestedParent: string | null | undefined,
  ): string | null => {
    if (requestedParent === null) {
      return null;
    }
    if (requestedParent === undefined) {
      return getState().activeRevisionSha256;
    }
    const normalized = normalizeSha256Hex(
      requestedParent,
      "parentRevisionSha256",
    );
    if (getRevision(normalized) === undefined) {
      throw new PromptRevisionError(
        "REVISION_NOT_FOUND",
        `Parent prompt revision not found: ${normalized}`,
      );
    }
    return normalized;
  };

  const insertSnapshotRows = (params: {
    readonly compiled: CompiledZone1bSnapshot;
    readonly zone1aBytes: number;
    readonly parentRevisionSha256: string | null;
    readonly authorKind: PromptAuthorKind;
    readonly rationale: string;
    readonly rulesBlobSha256: string | null;
    readonly approvedBy: string | null;
    readonly approvedAt: string | null;
    readonly createdAt: string;
    readonly preferenceOnly: boolean;
    readonly status: PromptRevisionStatus;
  }): void => {
    harnessDatabase.createPromptRevision({
      sha256: params.compiled.sha256,
      zone1aBytes: params.zone1aBytes,
      zone1bBytes: params.compiled.byteLength,
      parentRevisionSha256: params.parentRevisionSha256,
      authorKind: params.authorKind,
      rationale: params.rationale,
      rulesBlobSha256: params.rulesBlobSha256,
      approvedBy: params.approvedBy,
      approvedAt: params.approvedAt,
      createdAt: params.createdAt,
    });
    harnessDatabase.adapter
      .prepare(
        `INSERT INTO prompt_revision_snapshots (
           sha256,
           rules_json,
           compiled_bytes,
           preference_only,
           proposal_status,
           rejected_by,
           rejected_at,
           rejection_reason
         ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL)`,
      )
      .run(
        params.compiled.sha256,
        JSON.stringify(params.compiled.rules),
        params.compiled.compiledBytes,
        params.preferenceOnly ? 1 : 0,
        params.status,
      );
  };

  const promotePendingBoundaryInternal = (): PromptRevisionSnapshot | null => {
    const state = getState();
    if (state.pendingNextBoundaryRevisionSha256 === null) {
      return null;
    }
    const pendingRev = getRevision(state.pendingNextBoundaryRevisionSha256);
    if (pendingRev === undefined || pendingRev.status !== "approved") {
      writeState(state.activeRevisionSha256, null, nowIso());
      return null;
    }
    writeState(pendingRev.sha256, null, nowIso());
    return pendingRev;
  };

  return {
    harnessDatabase,
    vaultId,

    createApprovedRevision(
      input: CreateApprovedPromptRevisionInput,
    ): PromptRevisionSnapshot {
      const authorKind = input.authorKind ?? "human";
      if ((authorKind as string) === "agent") {
        throw new PromptRevisionError(
          "AGENT_DIRECT_ACTIVATION_FORBIDDEN",
          "Agents cannot create pre-approved revisions; call proposeRevision() instead.",
        );
      }

      const rationale = assertNonEmptyText(input.rationale, "rationale");
      const approvedBy = assertNonEmptyText(input.approvedBy, "approvedBy");
      const compiled = compileZone1bPolicySnapshot(input.rules);
      validateZone1PeerInvariance([], undefined, compiled.rules);
      const zone1aBytes = normalizeZone1aBytes(input.zone1aBytes);
      const createdAt = input.createdAt ?? nowIso();
      const approvedAt = input.approvedAt ?? createdAt;
      const rulesBlobSha256 =
        input.rulesBlobSha256 === undefined || input.rulesBlobSha256 === null
          ? null
          : normalizeSha256Hex(input.rulesBlobSha256, "rulesBlobSha256");

      return harnessDatabase.adapter.transaction(() => {
        ensureAuxTables(harnessDatabase);
        const existing = getRevision(compiled.sha256);
        const state = getState();

        if (existing !== undefined) {
          if (existing.status !== "approved") {
            throw new PromptRevisionError(
              "REVISION_NOT_APPROVED",
              `Prompt revision ${compiled.sha256} already exists with status "${existing.status}".`,
            );
          }
          const shouldActivate =
            input.activate ?? state.activeRevisionSha256 === null;
          if (shouldActivate) {
            writeState(existing.sha256, null, approvedAt);
          } else if (state.activeRevisionSha256 !== existing.sha256) {
            writeState(state.activeRevisionSha256, existing.sha256, approvedAt);
          }
          return existing;
        }

        const parentSha = resolveParentSha(input.parentRevisionSha256);
        insertSnapshotRows({
          compiled,
          zone1aBytes,
          parentRevisionSha256: parentSha,
          authorKind,
          rationale,
          rulesBlobSha256,
          approvedBy,
          approvedAt,
          createdAt,
          preferenceOnly: Boolean(input.preferenceOnly),
          status: "approved",
        });

        const shouldActivate =
          input.activate ?? state.activeRevisionSha256 === null;
        if (shouldActivate) {
          writeState(compiled.sha256, null, approvedAt);
        } else {
          writeState(state.activeRevisionSha256, compiled.sha256, approvedAt);
        }

        return getRevision(compiled.sha256)!;
      });
    },

    proposeRevision(
      input: ProposePromptRevisionInput,
    ): PromptRevisionProposalResult {
      const rationale = assertNonEmptyText(input.rationale, "rationale");
      const authorKind: PromptAuthorKind = input.authorKind ?? "agent";
      const compiled = compileZone1bPolicySnapshot(input.rules);
      validateZone1PeerInvariance([], undefined, compiled.rules);
      const zone1aBytes = normalizeZone1aBytes(input.zone1aBytes);
      const createdAt = input.createdAt ?? nowIso();
      const preferenceOnly = Boolean(input.preferenceOnly);
      const rulesBlobSha256 =
        input.rulesBlobSha256 === undefined || input.rulesBlobSha256 === null
          ? null
          : normalizeSha256Hex(input.rulesBlobSha256, "rulesBlobSha256");

      return harnessDatabase.adapter.transaction(() => {
        ensureAuxTables(harnessDatabase);

        const parentSha = resolveParentSha(input.parentRevisionSha256);
        const parentSnapshot =
          parentSha !== null ? getRevision(parentSha) : undefined;
        const baseRules = parentSnapshot?.rules ?? [];
        const diff = computeRevisionLineDiff(baseRules, compiled.rules);

        const existing = getRevision(compiled.sha256);
        if (existing !== undefined) {
          if (existing.status === "rejected") {
            throw new PromptRevisionError(
              "REVISION_ALREADY_REJECTED",
              `Prompt revision ${compiled.sha256} was previously rejected and cannot be re-proposed.`,
            );
          }
          return {
            revision: existing,
            diff,
            status: existing.status,
            autoApproved: false,
            deduplicated: true,
          };
        }

        const state = getState();
        const activeRevision =
          state.activeRevisionSha256 !== null
            ? getRevision(state.activeRevisionSha256)
            : undefined;
        const matchesActiveBase =
          state.activeRevisionSha256 === null ||
          parentSha === state.activeRevisionSha256;
        const activeDiffSafe =
          activeRevision === undefined ||
          isSafePreferenceOnlyDiff(
            computeRevisionLineDiff(activeRevision.rules, compiled.rules),
          );
        const canAutoApprove =
          autoApprovePreferenceOnly &&
          preferenceOnly &&
          matchesActiveBase &&
          isSafePreferenceOnlyDiff(diff) &&
          activeDiffSafe;
        const status: PromptRevisionStatus = canAutoApprove
          ? "approved"
          : "pending";
        const approvedBy = canAutoApprove ? autoApproverId : null;
        const approvedAt = canAutoApprove ? createdAt : null;

        insertSnapshotRows({
          compiled,
          zone1aBytes,
          parentRevisionSha256: parentSha,
          authorKind,
          rationale,
          rulesBlobSha256,
          approvedBy,
          approvedAt,
          createdAt,
          preferenceOnly,
          status,
        });

        if (canAutoApprove) {
          if (state.activeRevisionSha256 === null) {
            writeState(compiled.sha256, null, createdAt);
          } else {
            // Option 3A: never switch mid-task; queue for next boundary.
            writeState(state.activeRevisionSha256, compiled.sha256, createdAt);
          }
        }

        const saved = getRevision(compiled.sha256)!;
        return {
          revision: saved,
          diff,
          status: saved.status,
          autoApproved: canAutoApprove,
          deduplicated: false,
        };
      });
    },

    approveRevisionProposal(
      sha256: string,
      approveOptions: ApprovePromptRevisionOptions,
    ): ApprovePromptRevisionResult {
      const normalized = normalizeSha256Hex(sha256);
      const approver = assertNonEmptyText(
        approveOptions.approvedBy,
        "approvedBy",
      );
      const timestamp = approveOptions.approvedAt ?? nowIso();

      return harnessDatabase.adapter.transaction(() => {
        ensureAuxTables(harnessDatabase);
        const existing = getRevision(normalized);
        if (existing === undefined) {
          throw new PromptRevisionError(
            "REVISION_NOT_FOUND",
            `Prompt revision not found: ${normalized}`,
          );
        }
        if (existing.status === "rejected") {
          throw new PromptRevisionError(
            "REVISION_ALREADY_REJECTED",
            `Cannot approve rejected prompt revision ${normalized}.`,
          );
        }
        if (existing.status === "approved") {
          throw new PromptRevisionError(
            "REVISION_ALREADY_APPROVED",
            `Prompt revision ${normalized} is already approved by ${String(existing.approvedBy)}.`,
          );
        }

        harnessDatabase.approvePromptRevision(normalized, approver, timestamp);
        harnessDatabase.adapter
          .prepare(
            `UPDATE prompt_revision_snapshots
             SET proposal_status = 'approved'
             WHERE sha256 = ?`,
          )
          .run(normalized);

        const state = getState();
        const shouldApplyImmediately =
          approveOptions.applyImmediately === true ||
          state.activeRevisionSha256 === null;

        let nextActiveSha: string;
        let nextPendingSha: string | null;
        if (shouldApplyImmediately) {
          nextActiveSha = normalized;
          nextPendingSha = null;
        } else {
          nextActiveSha = state.activeRevisionSha256!;
          nextPendingSha = normalized;
        }
        writeState(nextActiveSha, nextPendingSha, timestamp);

        return {
          revision: getRevision(normalized)!,
          activeRevisionSha256: nextActiveSha,
          pendingNextBoundaryRevisionSha256: nextPendingSha,
          appliedImmediately: shouldApplyImmediately,
        };
      });
    },

    rejectRevisionProposal(
      sha256: string,
      rejectOptions: RejectPromptRevisionOptions,
    ): PromptRevisionSnapshot {
      const normalized = normalizeSha256Hex(sha256);
      const rejectedBy = assertNonEmptyText(
        rejectOptions.rejectedBy,
        "rejectedBy",
      );
      const rejectedAt = rejectOptions.rejectedAt ?? nowIso();
      const reason =
        rejectOptions.reason !== undefined &&
        rejectOptions.reason.trim().length > 0
          ? rejectOptions.reason.trim()
          : null;

      return harnessDatabase.adapter.transaction(() => {
        ensureAuxTables(harnessDatabase);
        const existing = getRevision(normalized);
        if (existing === undefined) {
          throw new PromptRevisionError(
            "REVISION_NOT_FOUND",
            `Prompt revision not found: ${normalized}`,
          );
        }
        if (existing.status === "approved") {
          throw new PromptRevisionError(
            "REVISION_ALREADY_APPROVED",
            `Cannot reject already-approved prompt revision ${normalized}.`,
          );
        }
        if (existing.status === "rejected") {
          throw new PromptRevisionError(
            "REVISION_ALREADY_REJECTED",
            `Prompt revision ${normalized} is already rejected.`,
          );
        }

        harnessDatabase.adapter
          .prepare(
            `INSERT INTO prompt_revision_snapshots (
               sha256,
               rules_json,
               compiled_bytes,
               preference_only,
               proposal_status,
               rejected_by,
               rejected_at,
               rejection_reason
             ) VALUES (?, ?, ?, ?, 'rejected', ?, ?, ?)
             ON CONFLICT(sha256) DO UPDATE SET
               proposal_status = 'rejected',
               rejected_by = excluded.rejected_by,
               rejected_at = excluded.rejected_at,
               rejection_reason = excluded.rejection_reason`,
          )
          .run(
            normalized,
            JSON.stringify(existing.rules),
            existing.compiledBytes,
            existing.preferenceOnly ? 1 : 0,
            rejectedBy,
            rejectedAt,
            reason,
          );

        return getRevision(normalized)!;
      });
    },

    applyPendingRevisionAtBoundary(): PromptRevisionSnapshot | null {
      return harnessDatabase.adapter.transaction(() => {
        ensureAuxTables(harnessDatabase);
        return promotePendingBoundaryInternal();
      });
    },

    pinRevisionForSession(
      sessionId: string,
      pinOptions: PinSessionRevisionOptions = {},
    ): PromptRevisionSnapshot {
      const normalizedSessionId = assertNonEmptyText(sessionId, "sessionId");

      return harnessDatabase.adapter.transaction(() => {
        ensureAuxTables(harnessDatabase);
        const session = harnessDatabase.getSession(normalizedSessionId);
        if (session === undefined) {
          throw new PromptRevisionError(
            "SESSION_NOT_FOUND",
            `Session not found: ${normalizedSessionId}`,
          );
        }

        if (
          session.pinnedPromptRevisionSha256 !== null &&
          !pinOptions.forceBoundarySwitch
        ) {
          if (pinOptions.revisionSha256 !== undefined) {
            const requestedSha = normalizeSha256Hex(
              pinOptions.revisionSha256,
              "revisionSha256",
            );
            if (requestedSha !== session.pinnedPromptRevisionSha256) {
              throw new PromptRevisionError(
                "SESSION_ALREADY_PINNED",
                `Cannot re-pin session ${normalizedSessionId} from ${session.pinnedPromptRevisionSha256} to ${requestedSha} without forceBoundarySwitch: true.`,
              );
            }
          }
          const existingPin = getRevision(session.pinnedPromptRevisionSha256);
          if (existingPin !== undefined && existingPin.status === "approved") {
            return existingPin;
          }
        }

        if (pinOptions.applyPendingBoundary !== false) {
          promotePendingBoundaryInternal();
        }

        const targetSha =
          pinOptions.revisionSha256 !== undefined
            ? normalizeSha256Hex(pinOptions.revisionSha256, "revisionSha256")
            : getState().activeRevisionSha256;

        if (targetSha === null) {
          throw new PromptRevisionError(
            "REVISION_NOT_APPROVED",
            "No active approved prompt revision is available to pin.",
          );
        }

        const targetRevision = getRevision(targetSha);
        if (targetRevision === undefined) {
          throw new PromptRevisionError(
            "REVISION_NOT_FOUND",
            `Prompt revision not found: ${targetSha}`,
          );
        }
        if (targetRevision.status !== "approved") {
          throw new PromptRevisionError(
            "REVISION_NOT_APPROVED",
            `Cannot pin non-approved prompt revision ${targetSha} (status: ${targetRevision.status}).`,
          );
        }

        harnessDatabase.pinSessionPromptRevision(
          normalizedSessionId,
          targetRevision.sha256,
          pinOptions.updatedAt ?? nowIso(),
        );
        return targetRevision;
      });
    },

    rollbackToRevision(
      sha256: string,
      rollbackOptions: RollbackPromptRevisionOptions = {},
    ): PromptRevisionSnapshot {
      const normalized = normalizeSha256Hex(sha256);
      const updatedAt = rollbackOptions.updatedAt ?? nowIso();

      return harnessDatabase.adapter.transaction(() => {
        ensureAuxTables(harnessDatabase);
        const target = getRevision(normalized);
        if (target === undefined) {
          throw new PromptRevisionError(
            "REVISION_NOT_FOUND",
            `Cannot rollback to unknown prompt revision: ${normalized}`,
          );
        }
        if (target.status !== "approved") {
          throw new PromptRevisionError(
            "REVISION_NOT_APPROVED",
            `Cannot rollback to non-approved prompt revision ${normalized} (status: ${target.status}).`,
          );
        }

        const state = getState();
        const applyImmediately = rollbackOptions.applyImmediately !== false;
        if (applyImmediately) {
          writeState(target.sha256, null, updatedAt);
        } else {
          writeState(state.activeRevisionSha256, target.sha256, updatedAt);
        }
        return target;
      });
    },

    getRevision,
    getState,

    getActiveRevision(): PromptRevisionSnapshot | undefined {
      const { activeRevisionSha256 } = getState();
      if (activeRevisionSha256 === null) {
        return undefined;
      }
      return getRevision(activeRevisionSha256);
    },

    getPendingNextBoundaryRevision(): PromptRevisionSnapshot | undefined {
      const { pendingNextBoundaryRevisionSha256 } = getState();
      if (pendingNextBoundaryRevisionSha256 === null) {
        return undefined;
      }
      return getRevision(pendingNextBoundaryRevisionSha256);
    },

    getSessionPinnedRevision(
      sessionId: string,
    ): PromptRevisionSnapshot | undefined {
      const normalizedSessionId = assertNonEmptyText(sessionId, "sessionId");
      const session = harnessDatabase.getSession(normalizedSessionId);
      if (
        session === undefined ||
        session.pinnedPromptRevisionSha256 === null
      ) {
        return undefined;
      }
      return getRevision(session.pinnedPromptRevisionSha256);
    },

    listRevisions(
      listOptions: ListPromptRevisionsOptions = {},
    ): readonly PromptRevisionSnapshot[] {
      const limit = listOptions.limit ?? DEFAULT_LIST_LIMIT;
      if (!Number.isInteger(limit) || limit <= 0) {
        throw new PromptRevisionError(
          "INVALID_REVISION_INPUT",
          `limit must be a positive integer; received ${String(limit)}.`,
        );
      }

      const hasSnapshotsTable = hasAuxTable(
        harnessDatabase,
        "prompt_revision_snapshots",
      );

      if (hasSnapshotsTable) {
        const rows =
          listOptions.status !== undefined
            ? harnessDatabase.adapter
                .prepare<SqliteRow>(
                  `SELECT
                     pr.*,
                     prs.rules_json,
                     prs.compiled_bytes,
                     prs.preference_only,
                     prs.proposal_status,
                     prs.rejected_by,
                     prs.rejected_at,
                     prs.rejection_reason
                   FROM prompt_revisions AS pr
                   LEFT JOIN prompt_revision_snapshots AS prs
                     ON prs.sha256 = pr.sha256
                   WHERE (
                     CASE
                       WHEN pr.approved_by IS NOT NULL THEN 'approved'
                       WHEN prs.proposal_status = 'rejected' THEN 'rejected'
                       ELSE 'pending'
                     END
                   ) = ?
                   ORDER BY pr.created_at DESC, pr.sha256 ASC
                   LIMIT ?`,
                )
                .all(listOptions.status, limit)
            : harnessDatabase.adapter
                .prepare<SqliteRow>(
                  `SELECT
                     pr.*,
                     prs.rules_json,
                     prs.compiled_bytes,
                     prs.preference_only,
                     prs.proposal_status,
                     prs.rejected_by,
                     prs.rejected_at,
                     prs.rejection_reason
                   FROM prompt_revisions AS pr
                   LEFT JOIN prompt_revision_snapshots AS prs
                     ON prs.sha256 = pr.sha256
                   ORDER BY pr.created_at DESC, pr.sha256 ASC
                   LIMIT ?`,
                )
                .all(limit);

        return rows.map((row) =>
          mapSnapshotFromRows(
            {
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
                row.rules_blob_sha256 === null
                  ? null
                  : String(row.rules_blob_sha256),
              approvedBy:
                row.approved_by === null ? null : String(row.approved_by),
              approvedAt:
                row.approved_at === null ? null : String(row.approved_at),
              createdAt: String(row.created_at),
            },
            row,
          ),
        );
      }

      const baseRows =
        listOptions.status !== undefined
          ? harnessDatabase.adapter
              .prepare<SqliteRow>(
                `SELECT * FROM prompt_revisions
                 WHERE (
                   CASE
                     WHEN approved_by IS NOT NULL THEN 'approved'
                     ELSE 'pending'
                   END
                 ) = ?
                 ORDER BY created_at DESC, sha256 ASC
                 LIMIT ?`,
              )
              .all(listOptions.status, limit)
          : harnessDatabase.adapter
              .prepare<SqliteRow>(
                "SELECT * FROM prompt_revisions ORDER BY created_at DESC, sha256 ASC LIMIT ?",
              )
              .all(limit);

      return baseRows.map((row) =>
        mapSnapshotFromRows(
          {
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
              row.rules_blob_sha256 === null
                ? null
                : String(row.rules_blob_sha256),
            approvedBy:
              row.approved_by === null ? null : String(row.approved_by),
            approvedAt:
              row.approved_at === null ? null : String(row.approved_at),
            createdAt: String(row.created_at),
          },
          undefined,
        ),
      );
    },

    listPendingProposals(): readonly PromptRevisionSnapshot[] {
      return this.listRevisions({ status: "pending", limit: 1000 });
    },

    diffRevisions(
      baseSha256: string | null,
      proposedSha256: string,
    ): PromptRevisionLineDiff {
      const proposed = getRevision(proposedSha256);
      if (proposed === undefined) {
        throw new PromptRevisionError(
          "REVISION_NOT_FOUND",
          `Proposed prompt revision not found: ${proposedSha256}`,
        );
      }
      if (baseSha256 === null) {
        return computeRevisionLineDiff([], proposed.rules);
      }
      const base = getRevision(baseSha256);
      if (base === undefined) {
        throw new PromptRevisionError(
          "REVISION_NOT_FOUND",
          `Base prompt revision not found: ${baseSha256}`,
        );
      }
      return computeRevisionLineDiff(base.rules, proposed.rules);
    },

    diffFromParent(sha256: string): PromptRevisionLineDiff {
      const target = getRevision(sha256);
      if (target === undefined) {
        throw new PromptRevisionError(
          "REVISION_NOT_FOUND",
          `Prompt revision not found: ${sha256}`,
        );
      }
      return this.diffRevisions(target.parentRevisionSha256, target.sha256);
    },
  };
}
