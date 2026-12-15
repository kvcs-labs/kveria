import { randomUUID } from "node:crypto";
import { scrubContextTextK10 } from "@kveria/core";
import type { SqliteRow, SqliteValue } from "../storage/sqlite-adapter.ts";
import { buildSafeFtsQuery } from "../storage/vault-database.ts";
import { normalizeSha256Hex } from "./blob-store.ts";
import type {
  CitedNoteSpan,
  CompactionAction,
  CompactionLogRecord,
  CompleteContextSnapshotTurnEndInput,
  ContextSnapshotRecord,
  ContextSnapshotStatus,
  HarnessBillingMode,
  HarnessDatabase,
  HarnessSessionRecord,
  HarnessTurnRecord,
  HarnessTurnRole,
  RecordContextSnapshotStartInput,
} from "./harness-database.ts";

/** Discriminator for episodic log entries persisted in `harness.sqlite`. */
export type EpisodeKind = "turn" | "decision" | "tool_call";

/** Lifecycle status recorded on an immutable episodic `DecisionRecord`. */
export type DecisionStatus =
  "proposed" | "accepted" | "rejected" | "superseded" | "recorded";

/** Execution outcome recorded on an immutable episodic `ToolCallRecord`. */
export type ToolCallStatus =
  | "pending"
  | "running"
  | "success"
  | "error"
  | "cancelled"
  | "denied"
  | "timeout";

/** Options governing KVCS K-10 secret and host-path redaction. */
export interface EpisodicRedactionOptions {
  /** Scrubs API keys, tokens, headers, userinfo, and private keys (default `true`). */
  readonly redactSecrets?: boolean;
  /** Scrubs absolute host filesystem paths and `file://` URLs (default `true`). */
  readonly redactPaths?: boolean;
  /** Optional explicit secret strings (plus URL/base64 encodings) to scrub. */
  readonly knownSecrets?: readonly string[];
}

/** Configuration options accepted by `createEpisodicMemoryStore`. */
export interface EpisodicMemoryStoreOptions {
  /** Applies K-10 redaction before persisting and indexing into FTS5 (default `true`). */
  readonly redactOnWrite?: boolean;
  /** Applies K-10 redaction when returning records and FTS5 hits (default `true`). */
  readonly redactOnQuery?: boolean;
  /** Default redaction rules used for write/query sanitization. */
  readonly redaction?: EpisodicRedactionOptions;
  /** Clock callback producing ISO-8601 timestamps (defaults to `new Date().toISOString()`). */
  readonly nowIso?: () => string;
}

/** Input payload for recording a redacted turn through `EpisodicMemoryStore`. */
export interface RecordTurnEpisodeInput {
  readonly id?: string;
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

/** Immutable episodic decision row persisted in `decisions`. */
export interface DecisionRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly agentId: string | null;
  readonly title: string;
  readonly rationale: string;
  readonly status: DecisionStatus;
  readonly blobSha256: string | null;
  readonly producedCommits: readonly string[];
  readonly touchedPaths: readonly string[];
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

/** Input payload for appending an immutable episodic `DecisionRecord`. */
export interface RecordDecisionInput {
  readonly id?: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly agentId?: string | null;
  readonly title: string;
  readonly rationale?: string;
  readonly status?: DecisionStatus;
  readonly blobSha256?: string | null;
  readonly producedCommits?: readonly string[];
  readonly touchedPaths?: readonly string[];
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt?: string;
}

/** Immutable episodic tool invocation row persisted in `tool_calls`. */
export interface ToolCallRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly agentId: string | null;
  readonly runtimeKind: string;
  readonly toolName: string;
  readonly callId: string;
  readonly status: ToolCallStatus;
  readonly durationMs: number;
  readonly inputPreview: string;
  readonly outputPreview: string;
  readonly blobSha256: string | null;
  readonly errorCode: string | null;
  readonly producedCommits: readonly string[];
  readonly touchedPaths: readonly string[];
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

/** Input payload for appending an immutable episodic `ToolCallRecord`. */
export interface RecordToolCallInput {
  readonly id?: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly agentId?: string | null;
  readonly runtimeKind?: string;
  readonly toolName: string;
  readonly callId: string;
  readonly status: ToolCallStatus;
  readonly durationMs?: number;
  readonly inputPreview?: string;
  readonly outputPreview?: string;
  readonly blobSha256?: string | null;
  readonly errorCode?: string | null;
  readonly producedCommits?: readonly string[];
  readonly touchedPaths?: readonly string[];
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt?: string;
}

/** Discriminated chronological timeline entry across turns, decisions, and tool calls. */
export type EpisodicTimelineEntry =
  | {
      readonly kind: "turn";
      readonly id: string;
      readonly sessionId: string;
      readonly turnId: string;
      readonly createdAt: string;
      readonly turn: HarnessTurnRecord;
    }
  | {
      readonly kind: "decision";
      readonly id: string;
      readonly sessionId: string;
      readonly turnId: string;
      readonly createdAt: string;
      readonly decision: DecisionRecord;
    }
  | {
      readonly kind: "tool_call";
      readonly id: string;
      readonly sessionId: string;
      readonly turnId: string;
      readonly createdAt: string;
      readonly toolCall: ToolCallRecord;
    };

/** Aggregated timeline view returned by `EpisodicMemoryStore.getSessionTimeline`. */
export interface SessionEpisodeTimeline {
  readonly session: HarnessSessionRecord;
  readonly turns: readonly HarnessTurnRecord[];
  readonly decisions: readonly DecisionRecord[];
  readonly toolCalls: readonly ToolCallRecord[];
  readonly entries: readonly EpisodicTimelineEntry[];
}

/** Structured filter criteria supported by `EpisodicMemoryStore.queryEpisodes`. */
export interface EpisodicQueryFilter {
  readonly sessionId?: string;
  readonly turnId?: string;
  readonly agentId?: string;
  readonly kind?: EpisodeKind | readonly EpisodeKind[];
  readonly toolName?: string;
  readonly status?: string;
  readonly producedCommitId?: string;
  readonly touchedPath?: string;
  readonly sinceIso?: string;
  readonly untilIso?: string;
  readonly order?: "asc" | "desc";
  readonly limit?: number;
}

/** Combined FTS5 and structured filter options for `EpisodicMemoryStore.searchFts`. */
export interface EpisodicSearchFilter {
  readonly sessionId?: string;
  readonly turnId?: string;
  readonly agentId?: string;
  readonly kind?: EpisodeKind | readonly EpisodeKind[];
  readonly toolName?: string;
  readonly producedCommitId?: string;
  readonly touchedPath?: string;
  readonly sinceIso?: string;
  readonly untilIso?: string;
  readonly limit?: number;
}

/** Ranked local FTS5 match returned by `EpisodicMemoryStore.searchFts`. */
export interface EpisodicFtsHit {
  readonly kind: EpisodeKind;
  readonly id: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly agentId: string | null;
  readonly titleOrTool: string;
  readonly summary: string;
  readonly blobSha256: string | null;
  readonly producedCommits: readonly string[];
  readonly touchedPaths: readonly string[];
  readonly createdAt: string;
  readonly rank: number;
}

/** Cross-DB read-only verification row joining `episode_commit_links` to `vault.sqlite`. */
export interface LinkedVaultCommitDescription {
  readonly linkId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly episodeKind: EpisodeKind;
  readonly episodeId: string;
  readonly commitId: string;
  readonly commitSeq: number | null;
  readonly existsInVault: boolean;
  readonly vaultCommitSeq: number | null;
  readonly vaultParentSeq: number | null;
  readonly vaultAuthor: string | null;
  readonly vaultPayloadSha256: string | null;
  readonly vaultCreatedAt: string | null;
}

/** Optional filters and alias configuration for `describeLinkedCommitsWithVault`. */
export interface VerifyVaultCommitLinksOptions {
  readonly sessionId?: string;
  readonly turnId?: string;
  readonly episodeId?: string;
  readonly commitId?: string;
  readonly alias?: string;
}

/** Zone raw prompt preview stored in `VaultBlobStore` for unredacted inspection. */
export interface ContextSnapshotZonePreview {
  readonly zone1aText?: string;
  readonly zone1bText?: string;
  readonly zone2Text?: string;
  readonly zone3Text?: string;
  readonly compiledPromptText?: string;
}

/** Options accepted by `redactContextSnapshotForTransport`. */
export interface RedactContextSnapshotOptions {
  /** Whether to strip raw prompt preview text (default `true`, fail-closed). */
  readonly redactContent?: boolean;
  /** Optional zone raw preview loaded from `VaultBlobStore`. */
  readonly rawPreview?: ContextSnapshotZonePreview | null;
  /** Optional explicit secrets to scrub per KVCS K-10. */
  readonly knownSecrets?: readonly string[];
  /** Optional caller-supplied redactor applied during K-10 scrubbing. */
  readonly extraRedactor?: (raw: string) => string;
}

/** Transport-safe `ContextSnapshot` payload returned across IPC boundaries. */
export interface RedactedContextSnapshot {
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
  readonly contentRedacted: boolean;
  readonly rawPreview?: {
    readonly zone1aText: string;
    readonly zone1bText: string;
    readonly zone2Text: string;
    readonly zone3Text: string;
    readonly compiledPromptText?: string;
  };
}

/** High-level episodic memory service backed exclusively by `harness.sqlite`. */
export interface EpisodicMemoryStore {
  readonly harnessDb: HarnessDatabase;

  /**
   * Appends a turn to `harness.sqlite` with K-10 write-time redaction and
   * normalized commit/file link indexing.
   *
   * @param input Turn payload to persist.
   * @returns Persisted `HarnessTurnRecord`.
   */
  recordTurn(input: RecordTurnEpisodeInput): HarnessTurnRecord;

  /**
   * Appends an immutable `DecisionRecord` linked to a session and turn,
   * indexing `producedCommits`, `touchedPaths`, and FTS5 entries without
   * mutating KVCS semantic tables.
   *
   * @param input Decision payload to persist.
   * @returns Persisted `DecisionRecord`.
   * @throws {Error} If validation fails or the owning session/turn is missing.
   */
  recordDecision(input: RecordDecisionInput): DecisionRecord;

  /**
   * Appends an immutable `ToolCallRecord` linked to a session and turn,
   * indexing `producedCommits`, `touchedPaths`, and FTS5 entries without
   * mutating KVCS semantic tables.
   *
   * @param input Tool call payload to persist.
   * @returns Persisted `ToolCallRecord`.
   * @throws {Error} If validation fails or the owning session/turn is missing.
   */
  recordToolCall(input: RecordToolCallInput): ToolCallRecord;

  /**
   * Fetches a single decision by identifier.
   *
   * @param decisionId Decision identifier.
   * @returns Matching `DecisionRecord` or `undefined`.
   */
  getDecision(decisionId: string): DecisionRecord | undefined;

  /**
   * Fetches a single tool call by identifier.
   *
   * @param toolCallId Tool call row identifier.
   * @returns Matching `ToolCallRecord` or `undefined`.
   */
  getToolCall(toolCallId: string): ToolCallRecord | undefined;

  /**
   * Resolves the full `Session -> Turn / Decision / ToolCall` timeline for a
   * session along its root-to-head turn lineage.
   *
   * @param sessionId Target session identifier.
   * @param options Optional `turnId` filter and `limit` cap.
   * @returns Structured session timeline ordered chronologically.
   * @throws {Error} If `sessionId` does not exist.
   */
  getSessionTimeline(
    sessionId: string,
    options?: { readonly turnId?: string; readonly limit?: number },
  ): SessionEpisodeTimeline;

  /**
   * Queries episodic entries across turns, decisions, and tool calls using
   * structured filters (`sessionId`, `turnId`, `agentId`, `toolName`,
   * `producedCommitId`, `touchedPath`, `sinceIso`, `untilIso`, `limit`).
   *
   * @param filter Structured filter criteria.
   * @returns Matching timeline entries ordered by `createdAt`.
   */
  queryEpisodes(filter?: EpisodicQueryFilter): readonly EpisodicTimelineEntry[];

  /**
   * Lists `DecisionRecord` rows matching structured filters.
   *
   * @param filter Structured filter criteria.
   * @returns Matching `DecisionRecord` entries.
   */
  listDecisions(filter?: EpisodicQueryFilter): readonly DecisionRecord[];

  /**
   * Lists `ToolCallRecord` rows matching structured filters.
   *
   * @param filter Structured filter criteria.
   * @returns Matching `ToolCallRecord` entries.
   */
  listToolCalls(filter?: EpisodicQueryFilter): readonly ToolCallRecord[];

  /**
   * Searches redacted episodic summaries, titles, tool names, and previews via
   * sanitized FTS5 queries combined with optional structured filters.
   *
   * @param query Untrusted search string (safely escaped via `buildSafeFtsQuery`).
   * @param filter Optional structured filters and result limit.
   * @returns Ranked `EpisodicFtsHit` matches.
   */
  searchFts(
    query: string,
    filter?: EpisodicSearchFilter,
  ): readonly EpisodicFtsHit[];

  /**
   * Performs a strictly read-only cross-DB join (`PRAGMA query_only = ON`)
   * linking `harness.sqlite` `episode_commit_links` against `vault.sqlite`
   * `kvcs_commits` to verify and describe referenced commits without mutating
   * either database.
   *
   * @param vaultDbPath Path to an existing Vault SQLite ledger (`vault.sqlite`).
   * @param options Optional filters and SQLite `ATTACH` alias.
   * @returns Verified commit linkage descriptions.
   */
  describeLinkedCommitsWithVault(
    vaultDbPath: string,
    options?: VerifyVaultCommitLinksOptions,
  ): readonly LinkedVaultCommitDescription[];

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
   * Lists compaction audit logs for `sessionId` ordered chronologically.
   *
   * @param sessionId Session identifier.
   * @returns Ordered `CompactionLogRecord` entries.
   */
  listCompactionLogs(sessionId: string): readonly CompactionLogRecord[];
}

const REDACTED_MARKER = "[REDACTED]";
const REDACTED_KEY_MARKER = "[REDACTED_PRIVATE_KEY]";
const REDACTED_PATH_MARKER = "[REDACTED_PATH]";
const DEFAULT_QUERY_LIMIT = 100;
const DEFAULT_FTS_LIMIT = 20;
const MAX_LINEAGE_DEPTH = 100_000;

const VALID_EPISODE_KINDS = new Set<EpisodeKind>([
  "turn",
  "decision",
  "tool_call",
]);

const HEADER_OR_ASSIGNMENT_RE =
  /\b(authorization|proxy-authorization|x-api-key|api-key|x-goog-api-key|x-auth-token|x-access-token|cookie|set-cookie|api_key|apiKey|access_token|refresh_token|client_secret|password|passwd|secret|token)\s*([:=])\s*(?:"[^"]*"|'[^']*'|`[^`]*`|(?:Bearer|Basic|Token)\s+[^\s,;'"|]+|[^\s,;'"|]+)/gi;
const BEARER_OR_BASIC_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi;
const PROVIDER_KEY_RE =
  /(?<![A-Za-z0-9])(?:(?:sk|pk|rk)-[A-Za-z0-9._-]{8,}|(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{10,}|AIza[0-9A-Za-z_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g;
const JWT_TOKEN_RE =
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const SENSITIVE_METADATA_KEY_RE =
  /pass(?:word|phrase)?|secret|token|api[_-]?key|auth/i;
const FILE_URL_RE = /file:\/\/\/[^\s"'`<>)]+/gi;
const WINDOWS_HOST_PATH_RE = /[A-Za-z]:\\[^\s"'`:;,<>()[\]]*/g;
const UNC_HOST_PATH_RE = /\\\\[^\s"'`:;,<>()[\]\\]+\\[^\s"'`:;,<>()[\]]+/g;
const UNIX_HOST_PATH_RE =
  /(^|[\s("'`=:])(\/(?:Users|home|srv|var|etc|tmp|opt|mnt|root|private|Volumes|usr|nix|run|Applications|Library|proc|sys)(?:\/[^\s"'`:;,<>()[\]]*)?)/g;

function isSchemeChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 65 && code <= 90) || // A-Z
    (code >= 48 && code <= 57) || // 0-9
    code === 43 || // +
    code === 45 || // -
    code === 46 // .
  );
}

function isAlphaChar(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
}

function isAuthorityDelimiter(ch: string): boolean {
  return (
    ch === "/" ||
    ch === '"' ||
    ch === "'" ||
    ch === "<" ||
    ch === ">" ||
    /\s/.test(ch)
  );
}

function scrubUrlUserinfo(text: string): string {
  let cursor = 0;
  let result = "";

  while (cursor < text.length) {
    const sepIdx = text.indexOf("://", cursor);
    if (sepIdx === -1) {
      result += text.slice(cursor);
      break;
    }

    let schemeStart = sepIdx;
    while (
      schemeStart > cursor &&
      isSchemeChar(text.charCodeAt(schemeStart - 1))
    ) {
      schemeStart -= 1;
    }
    const hasValidScheme =
      schemeStart < sepIdx && isAlphaChar(text.charCodeAt(schemeStart));

    const authorityStart = sepIdx + 3;
    if (!hasValidScheme) {
      result += text.slice(cursor, authorityStart);
      cursor = authorityStart;
      continue;
    }

    let scan = authorityStart;
    let atIdx = -1;
    while (scan < text.length && !isAuthorityDelimiter(text[scan]!)) {
      if (text[scan] === "@") {
        atIdx = scan;
      }
      scan += 1;
    }

    if (atIdx > authorityStart) {
      result += `${text.slice(cursor, authorityStart)}${REDACTED_MARKER}@`;
      cursor = atIdx + 1;
    } else {
      result += text.slice(cursor, authorityStart);
      cursor = authorityStart;
    }
  }

  return result;
}

function scrubPemPrivateKeys(text: string): string {
  const beginMarker = "-----BEGIN ";
  const endMarkerPrefix = "-----END ";
  let cursor = 0;
  let result = "";

  while (cursor < text.length) {
    const startIdx = text.indexOf(beginMarker, cursor);
    if (startIdx === -1) {
      result += text.slice(cursor);
      break;
    }
    const headerClose = text.indexOf("PRIVATE KEY-----", startIdx);
    if (headerClose === -1) {
      result += text.slice(cursor);
      break;
    }
    const endIdx = text.indexOf(endMarkerPrefix, headerClose);
    if (endIdx === -1) {
      result += text.slice(cursor);
      break;
    }
    const endClose = text.indexOf("-----", endIdx + endMarkerPrefix.length);
    if (endClose === -1) {
      result += text.slice(cursor);
      break;
    }
    result += text.slice(cursor, startIdx) + REDACTED_KEY_MARKER;
    cursor = endClose + 5;
  }

  return result;
}

function expandKnownSecretVariants(knownSecrets: readonly string[]): string[] {
  const variants = new Set<string>();
  for (const raw of knownSecrets) {
    if (typeof raw !== "string" || raw.length === 0) {
      continue;
    }
    variants.add(raw);
    if (raw.length >= 6) {
      const encoded = encodeURIComponent(raw);
      if (encoded !== raw) {
        variants.add(encoded);
      }
      variants.add(Buffer.from(raw, "utf8").toString("base64"));
    }
  }
  return [...variants].sort((a, b) => b.length - a.length);
}

/**
 * Redacts raw credentials, API keys, authorization headers, PEM private keys,
 * URL userinfo, and sensitive host filesystem paths from episodic text to
 * enforce KVCS K-10 telemetry hygiene.
 *
 * Complexity: Time `O(N * S)` in text length `N` and explicit secret count `S`;
 * Space `O(N)`.
 *
 * @param text Raw summary, preview, error, or path string.
 * @param options Redaction toggles and explicit secret values.
 * @returns K-10 sanitized text safe for storage, FTS5 indexing, and logging.
 */
export function redactSecretsAndPaths(
  text: string,
  options: EpisodicRedactionOptions = {},
): string {
  if (text.length === 0) {
    return text;
  }

  const redactSecrets = options.redactSecrets !== false;
  const redactPaths = options.redactPaths !== false;
  let output = text;

  if (redactSecrets) {
    if (options.knownSecrets !== undefined && options.knownSecrets.length > 0) {
      for (const variant of expandKnownSecretVariants(options.knownSecrets)) {
        if (output.includes(variant)) {
          output = output.split(variant).join(REDACTED_MARKER);
        }
      }
    }

    output = scrubPemPrivateKeys(output);
    output = scrubUrlUserinfo(output);
    output = output.replace(
      HEADER_OR_ASSIGNMENT_RE,
      (_match, keyName: string, sep: string) =>
        `${keyName}${sep === ":" ? ": " : "="}${REDACTED_MARKER}`,
    );
    output = output.replace(
      BEARER_OR_BASIC_RE,
      (_match, scheme: string) => `${scheme} ${REDACTED_MARKER}`,
    );
    output = output.replace(PROVIDER_KEY_RE, REDACTED_MARKER);
    output = output.replace(JWT_TOKEN_RE, REDACTED_MARKER);
  }

  if (redactPaths) {
    output = output.replace(FILE_URL_RE, REDACTED_PATH_MARKER);
    output = output.replace(WINDOWS_HOST_PATH_RE, REDACTED_PATH_MARKER);
    output = output.replace(UNC_HOST_PATH_RE, REDACTED_PATH_MARKER);
    output = output.replace(
      UNIX_HOST_PATH_RE,
      (full, prefix: string) => `${prefix}${REDACTED_PATH_MARKER}`,
    );
  }

  return output;
}

/**
 * Formats a `ContextSnapshotRecord` for server-to-renderer IPC transport,
 * enforcing K-10 secret/path scrubbing on all metadata and conditionally
 * stripping raw prompt preview text unless `redactContent === false`.
 *
 * Time Complexity: O(S + P), where S is cited span count and P is preview length.
 * Space Complexity: O(S + P).
 *
 * @param snapshot Persisted `ContextSnapshotRecord` from `harness.sqlite`.
 * @param options Redaction toggle (`redactContent` defaults to `true`), preview, and known secrets.
 * @returns Transport-safe `RedactedContextSnapshot`.
 */
export function redactContextSnapshotForTransport(
  snapshot: ContextSnapshotRecord,
  options: RedactContextSnapshotOptions = {},
): RedactedContextSnapshot {
  const redactContent = options.redactContent !== false;
  const scrub = (raw: string): string => {
    const k10 = scrubContextTextK10(raw, options.extraRedactor);
    return redactSecretsAndPaths(k10, {
      redactSecrets: true,
      redactPaths: true,
      knownSecrets: options.knownSecrets,
    });
  };

  const safeSpans: CitedNoteSpan[] = snapshot.citedSpans.map((span) => ({
    docId: scrub(span.docId),
    title: scrub(span.title),
    charStart: span.charStart,
    charEnd: span.charEnd,
    sha256: span.sha256,
  }));

  const base: RedactedContextSnapshot = {
    id: snapshot.id,
    sessionId: snapshot.sessionId,
    turnId: snapshot.turnId,
    runtimeKind: snapshot.runtimeKind,
    adapterId: snapshot.adapterId,
    zone1aBytes: snapshot.zone1aBytes,
    zone1bBytes: snapshot.zone1bBytes,
    zone1Bytes: snapshot.zone1Bytes,
    zone2Bytes: snapshot.zone2Bytes,
    zone3Bytes: snapshot.zone3Bytes,
    zone1BudgetBytes: snapshot.zone1BudgetBytes,
    zone2BudgetBytes: snapshot.zone2BudgetBytes,
    zone3BudgetBytes: snapshot.zone3BudgetBytes,
    zone1Sha256: snapshot.zone1Sha256,
    pinnedRevisionId: snapshot.pinnedRevisionId,
    citedSpans: safeSpans,
    spilledBlobCount: snapshot.spilledBlobCount,
    spilledBlobHashes: [...snapshot.spilledBlobHashes],
    compactionAction: snapshot.compactionAction,
    bytesBefore: snapshot.bytesBefore,
    bytesAfter: snapshot.bytesAfter,
    contextRefId: snapshot.contextRefId,
    previewBlobSha256: snapshot.previewBlobSha256,
    estimatedInputTokens: snapshot.estimatedInputTokens,
    estimatedCostUsd: snapshot.estimatedCostUsd,
    inputTokens: snapshot.inputTokens,
    outputTokens: snapshot.outputTokens,
    cachedTokens: snapshot.cachedTokens,
    actualCostUsd: snapshot.actualCostUsd,
    cacheHitSavingsUsd: snapshot.cacheHitSavingsUsd,
    billingMode: snapshot.billingMode,
    status: snapshot.status,
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt,
    contentRedacted: redactContent,
  };

  if (
    redactContent ||
    options.rawPreview === undefined ||
    options.rawPreview === null
  ) {
    return base;
  }

  return {
    ...base,
    rawPreview: {
      zone1aText: scrub(options.rawPreview.zone1aText ?? ""),
      zone1bText: scrub(options.rawPreview.zone1bText ?? ""),
      zone2Text: scrub(options.rawPreview.zone2Text ?? ""),
      zone3Text: scrub(options.rawPreview.zone3Text ?? ""),
      ...(options.rawPreview.compiledPromptText !== undefined
        ? { compiledPromptText: scrub(options.rawPreview.compiledPromptText) }
        : {}),
    },
  };
}

function redactMetadataRecord(
  raw: Readonly<Record<string, unknown>>,
  options: EpisodicRedactionOptions,
  seen: WeakSet<object> = new WeakSet(),
): Record<string, unknown> {
  const redactSecrets = options.redactSecrets !== false;
  const sanitized: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    const value = raw[key];
    if (
      redactSecrets &&
      typeof value === "string" &&
      SENSITIVE_METADATA_KEY_RE.test(key)
    ) {
      sanitized[key] = REDACTED_MARKER;
      continue;
    }
    sanitized[key] = redactMetadataValue(value, options, seen);
  }
  return sanitized;
}

function redactMetadataValue(
  value: unknown,
  options: EpisodicRedactionOptions,
  seen: WeakSet<object>,
): unknown {
  if (typeof value === "string") {
    return redactSecretsAndPaths(value, options);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    return value.map((item) => redactMetadataValue(item, options, seen));
  }
  if (typeof value === "object" && value !== null) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    return redactMetadataRecord(
      value as Record<string, unknown>,
      options,
      seen,
    );
  }
  return value;
}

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

function normalizeOptionalSha256(
  value: string | null | undefined,
  label: string,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return normalizeSha256Hex(value, label);
}

function parseOptionalCommitSeq(commitId: string): number | null {
  if (!/^\d{1,15}$/.test(commitId)) {
    return null;
  }
  const parsed = Number(commitId);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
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

function normalizeKindFilter(
  kind: EpisodeKind | readonly EpisodeKind[] | undefined,
): readonly EpisodeKind[] | undefined {
  if (kind === undefined) {
    return undefined;
  }
  const list: readonly EpisodeKind[] = typeof kind === "string" ? [kind] : kind;
  if (list.length === 0) {
    return [];
  }
  const normalized: EpisodeKind[] = [];
  for (const item of list) {
    if (!VALID_EPISODE_KINDS.has(item)) {
      throw new Error(`Unsupported episode kind: ${String(item)}`);
    }
    if (!normalized.includes(item)) {
      normalized.push(item);
    }
  }
  return normalized;
}

function normalizeUniqueStrings(
  values: readonly string[] | undefined,
): string[] {
  if (values === undefined || values.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/**
 * Creates an `EpisodicMemoryStore` backed by a Vault's isolated `harness.sqlite`
 * database. Enforces Three-Store Separation (zero writes to `vault.sqlite` or
 * `kvcs_commits`), K-10 secret/path redaction, and safe FTS5 querying.
 *
 * @param harnessDb Open `HarnessDatabase` handle at schema version 2+.
 * @param options Redaction and clock configuration.
 * @returns Initialized `EpisodicMemoryStore` handle.
 */
export function createEpisodicMemoryStore(
  harnessDb: HarnessDatabase,
  options: EpisodicMemoryStoreOptions = {},
): EpisodicMemoryStore {
  const { adapter } = harnessDb;
  const redactOnWrite = options.redactOnWrite !== false;
  const redactOnQuery = options.redactOnQuery !== false;
  const redactionOptions: EpisodicRedactionOptions = options.redaction ?? {};
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  const maybeRedactText = (value: string, active: boolean): string =>
    active ? redactSecretsAndPaths(value, redactionOptions) : value;

  const maybeRedactPaths = (
    paths: readonly string[],
    active: boolean,
  ): string[] => {
    if (!active) {
      return [...paths];
    }
    return normalizeUniqueStrings(
      paths.map((item) => redactSecretsAndPaths(item, redactionOptions)),
    );
  };

  const hasToolCallRuntimeKindColumn = (): boolean =>
    adapter
      .pragma<{ name: string }>("table_info(tool_calls)")
      .some((col) => col.name === "runtime_kind");

  const redactTurnRecord = (turn: HarnessTurnRecord): HarnessTurnRecord => {
    if (!redactOnQuery) {
      return turn;
    }
    return {
      ...turn,
      contentPreview: redactSecretsAndPaths(
        turn.contentPreview,
        redactionOptions,
      ),
      zone2Snapshot:
        turn.zone2Snapshot === null
          ? null
          : redactSecretsAndPaths(turn.zone2Snapshot, redactionOptions),
      touchedPaths: maybeRedactPaths(turn.touchedPaths, true),
      usage: redactMetadataRecord(turn.usage, redactionOptions),
      metadata: redactMetadataRecord(turn.metadata, redactionOptions),
    };
  };

  const redactDecisionRecord = (decision: DecisionRecord): DecisionRecord => {
    if (!redactOnQuery) {
      return decision;
    }
    return {
      ...decision,
      title: redactSecretsAndPaths(decision.title, redactionOptions),
      rationale: redactSecretsAndPaths(decision.rationale, redactionOptions),
      touchedPaths: maybeRedactPaths(decision.touchedPaths, true),
      metadata: redactMetadataRecord(decision.metadata, redactionOptions),
    };
  };

  const redactToolCallRecord = (toolCall: ToolCallRecord): ToolCallRecord => {
    if (!redactOnQuery) {
      return toolCall;
    }
    return {
      ...toolCall,
      inputPreview: redactSecretsAndPaths(
        toolCall.inputPreview,
        redactionOptions,
      ),
      outputPreview: redactSecretsAndPaths(
        toolCall.outputPreview,
        redactionOptions,
      ),
      errorCode:
        toolCall.errorCode === null
          ? null
          : redactSecretsAndPaths(toolCall.errorCode, redactionOptions),
      touchedPaths: maybeRedactPaths(toolCall.touchedPaths, true),
      metadata: redactMetadataRecord(toolCall.metadata, redactionOptions),
    };
  };

  const assertTurnBelongsToSession = (
    sessionId: string,
    turnId: string,
  ): void => {
    const session = harnessDb.getSession(sessionId);
    if (session === undefined) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    const turn = harnessDb.getTurn(turnId);
    if (turn === undefined) {
      throw new Error(`Turn not found: ${turnId}`);
    }
    if (turn.sessionId === sessionId) {
      return;
    }
    if (session.headTurnId !== null) {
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
        .get(session.headTurnId, MAX_LINEAGE_DEPTH, turnId);
      if (hit !== undefined) {
        return;
      }
    }
    throw new Error(`Turn ${turnId} does not belong to session ${sessionId}.`);
  };

  const insertEpisodeLinks = (
    sessionId: string,
    turnId: string,
    episodeKind: EpisodeKind,
    episodeId: string,
    producedCommits: readonly string[],
    touchedPaths: readonly string[],
    createdAt: string,
  ): void => {
    if (producedCommits.length > 0) {
      const stmt = adapter.prepare(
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
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (let ordinal = 0; ordinal < producedCommits.length; ordinal += 1) {
        const commitId = producedCommits[ordinal]!;
        stmt.run(
          `${episodeKind}:${episodeId}:${ordinal}`,
          sessionId,
          turnId,
          episodeKind,
          episodeId,
          commitId,
          parseOptionalCommitSeq(commitId),
          ordinal,
          createdAt,
        );
      }
    }

    if (touchedPaths.length > 0) {
      const stmt = adapter.prepare(
        `INSERT OR IGNORE INTO episode_file_links (
           id,
           session_id,
           turn_id,
           episode_kind,
           episode_id,
           touched_path,
           ordinal,
           created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (let ordinal = 0; ordinal < touchedPaths.length; ordinal += 1) {
        const touchedPath = touchedPaths[ordinal]!;
        stmt.run(
          `${episodeKind}:${episodeId}:${ordinal}`,
          sessionId,
          turnId,
          episodeKind,
          episodeId,
          touchedPath,
          ordinal,
          createdAt,
        );
      }
    }
  };

  const fetchLinksForEpisode = (
    episodeKind: EpisodeKind,
    episodeId: string,
  ): {
    readonly producedCommits: string[];
    readonly touchedPaths: string[];
  } => {
    const commitRows = adapter
      .prepare<{ commit_id: string }>(
        `SELECT commit_id
         FROM episode_commit_links
         WHERE episode_kind = ? AND episode_id = ?
         ORDER BY ordinal ASC, id ASC`,
      )
      .all(episodeKind, episodeId);
    const fileRows = adapter
      .prepare<{ touched_path: string }>(
        `SELECT touched_path
         FROM episode_file_links
         WHERE episode_kind = ? AND episode_id = ?
         ORDER BY ordinal ASC, id ASC`,
      )
      .all(episodeKind, episodeId);

    return {
      producedCommits: commitRows.map((r) => String(r.commit_id)),
      touchedPaths: fileRows.map((r) => String(r.touched_path)),
    };
  };

  const mapDecisionRow = (row: SqliteRow): DecisionRecord => {
    const id = String(row.id);
    const links = fetchLinksForEpisode("decision", id);
    const record: DecisionRecord = {
      id,
      sessionId: String(row.session_id),
      turnId: String(row.turn_id),
      agentId: row.agent_id === null ? null : String(row.agent_id),
      title: String(row.title),
      rationale: String(row.rationale),
      status: String(row.status) as DecisionStatus,
      blobSha256: row.blob_sha256 === null ? null : String(row.blob_sha256),
      producedCommits: links.producedCommits,
      touchedPaths: links.touchedPaths,
      metadata: parseJsonObject(String(row.metadata_json ?? "{}")),
      createdAt: String(row.created_at),
    };
    return redactDecisionRecord(record);
  };

  const mapToolCallRow = (row: SqliteRow): ToolCallRecord => {
    const id = String(row.id);
    const links = fetchLinksForEpisode("tool_call", id);
    const record: ToolCallRecord = {
      id,
      sessionId: String(row.session_id),
      turnId: String(row.turn_id),
      agentId: row.agent_id === null ? null : String(row.agent_id),
      runtimeKind:
        typeof row.runtime_kind === "string" && row.runtime_kind.length > 0
          ? row.runtime_kind
          : "builtin",
      toolName: String(row.tool_name),
      callId: String(row.call_id),
      status: String(row.status) as ToolCallStatus,
      durationMs: Number(row.duration_ms),
      inputPreview: String(row.input_preview),
      outputPreview: String(row.output_preview),
      blobSha256: row.blob_sha256 === null ? null : String(row.blob_sha256),
      errorCode: row.error_code === null ? null : String(row.error_code),
      producedCommits: links.producedCommits,
      touchedPaths: links.touchedPaths,
      metadata: parseJsonObject(String(row.metadata_json ?? "{}")),
      createdAt: String(row.created_at),
    };
    return redactToolCallRecord(record);
  };

  const getDecision = (decisionId: string): DecisionRecord | undefined => {
    const normalizedId = assertNonEmpty(decisionId, "decisionId");
    const row = adapter
      .prepare<SqliteRow>("SELECT * FROM decisions WHERE id = ?")
      .get(normalizedId);
    return row === undefined ? undefined : mapDecisionRow(row);
  };

  const getToolCall = (toolCallId: string): ToolCallRecord | undefined => {
    const normalizedId = assertNonEmpty(toolCallId, "toolCallId");
    const row = adapter
      .prepare<SqliteRow>("SELECT * FROM tool_calls WHERE id = ?")
      .get(normalizedId);
    return row === undefined ? undefined : mapToolCallRow(row);
  };

  const queryTurns = (
    filter: EpisodicQueryFilter,
    limit: number,
  ): readonly HarnessTurnRecord[] => {
    if (
      filter.agentId !== undefined ||
      filter.toolName !== undefined ||
      filter.status !== undefined
    ) {
      return [];
    }

    const clauses: string[] = [];
    const params: SqliteValue[] = [];

    if (filter.sessionId !== undefined) {
      clauses.push("t.session_id = ?");
      params.push(assertNonEmpty(filter.sessionId, "sessionId"));
    }
    if (filter.turnId !== undefined) {
      clauses.push("t.id = ?");
      params.push(assertNonEmpty(filter.turnId, "turnId"));
    }
    if (filter.sinceIso !== undefined) {
      clauses.push("t.created_at >= ?");
      params.push(assertNonEmpty(filter.sinceIso, "sinceIso"));
    }
    if (filter.untilIso !== undefined) {
      clauses.push("t.created_at <= ?");
      params.push(assertNonEmpty(filter.untilIso, "untilIso"));
    }
    if (filter.producedCommitId !== undefined) {
      const commitId = assertNonEmpty(
        filter.producedCommitId,
        "producedCommitId",
      );
      clauses.push(
        `EXISTS (
           SELECT 1 FROM episode_commit_links l
           WHERE l.episode_kind = 'turn' AND l.episode_id = t.id
             AND (l.commit_id = ? OR (l.commit_seq IS NOT NULL AND CAST(l.commit_seq AS TEXT) = ?))
         )`,
      );
      params.push(commitId, commitId);
    }
    if (filter.touchedPath !== undefined) {
      const touchedPath = assertNonEmpty(filter.touchedPath, "touchedPath");
      clauses.push(
        `EXISTS (
           SELECT 1 FROM episode_file_links f
           WHERE f.episode_kind = 'turn' AND f.episode_id = t.id
             AND f.touched_path = ?
         )`,
      );
      params.push(touchedPath);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const orderDirection = filter.order === "desc" ? "DESC" : "ASC";
    params.push(limit);

    const rows = adapter
      .prepare<SqliteRow>(
        `SELECT t.*
         FROM turns t
         ${whereSql}
         ORDER BY t.created_at ${orderDirection}, t.rowid ${orderDirection}
         LIMIT ?`,
      )
      .all(...params);

    return rows.map((row) => {
      const turn = harnessDb.getTurn(String(row.id))!;
      return redactTurnRecord(turn);
    });
  };

  const queryDecisionsInternal = (
    filter: EpisodicQueryFilter,
    limit: number,
  ): readonly DecisionRecord[] => {
    if (filter.toolName !== undefined) {
      return [];
    }

    const clauses: string[] = [];
    const params: SqliteValue[] = [];

    if (filter.sessionId !== undefined) {
      clauses.push("d.session_id = ?");
      params.push(assertNonEmpty(filter.sessionId, "sessionId"));
    }
    if (filter.turnId !== undefined) {
      clauses.push("d.turn_id = ?");
      params.push(assertNonEmpty(filter.turnId, "turnId"));
    }
    if (filter.agentId !== undefined) {
      clauses.push("d.agent_id = ?");
      params.push(assertNonEmpty(filter.agentId, "agentId"));
    }
    if (filter.status !== undefined) {
      clauses.push("d.status = ?");
      params.push(assertNonEmpty(filter.status, "status"));
    }
    if (filter.sinceIso !== undefined) {
      clauses.push("d.created_at >= ?");
      params.push(assertNonEmpty(filter.sinceIso, "sinceIso"));
    }
    if (filter.untilIso !== undefined) {
      clauses.push("d.created_at <= ?");
      params.push(assertNonEmpty(filter.untilIso, "untilIso"));
    }
    if (filter.producedCommitId !== undefined) {
      const commitId = assertNonEmpty(
        filter.producedCommitId,
        "producedCommitId",
      );
      clauses.push(
        `EXISTS (
           SELECT 1 FROM episode_commit_links l
           WHERE l.episode_kind = 'decision' AND l.episode_id = d.id
             AND (l.commit_id = ? OR (l.commit_seq IS NOT NULL AND CAST(l.commit_seq AS TEXT) = ?))
         )`,
      );
      params.push(commitId, commitId);
    }
    if (filter.touchedPath !== undefined) {
      const touchedPath = assertNonEmpty(filter.touchedPath, "touchedPath");
      clauses.push(
        `EXISTS (
           SELECT 1 FROM episode_file_links f
           WHERE f.episode_kind = 'decision' AND f.episode_id = d.id
             AND f.touched_path = ?
         )`,
      );
      params.push(touchedPath);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const orderDirection = filter.order === "desc" ? "DESC" : "ASC";
    params.push(limit);

    const rows = adapter
      .prepare<SqliteRow>(
        `SELECT d.*
         FROM decisions d
         ${whereSql}
         ORDER BY d.created_at ${orderDirection}, d.rowid ${orderDirection}
         LIMIT ?`,
      )
      .all(...params);

    return rows.map(mapDecisionRow);
  };

  const queryToolCallsInternal = (
    filter: EpisodicQueryFilter,
    limit: number,
  ): readonly ToolCallRecord[] => {
    const clauses: string[] = [];
    const params: SqliteValue[] = [];

    if (filter.sessionId !== undefined) {
      clauses.push("tc.session_id = ?");
      params.push(assertNonEmpty(filter.sessionId, "sessionId"));
    }
    if (filter.turnId !== undefined) {
      clauses.push("tc.turn_id = ?");
      params.push(assertNonEmpty(filter.turnId, "turnId"));
    }
    if (filter.agentId !== undefined) {
      clauses.push("tc.agent_id = ?");
      params.push(assertNonEmpty(filter.agentId, "agentId"));
    }
    if (filter.toolName !== undefined) {
      clauses.push("tc.tool_name = ?");
      params.push(assertNonEmpty(filter.toolName, "toolName"));
    }
    if (filter.status !== undefined) {
      clauses.push("tc.status = ?");
      params.push(assertNonEmpty(filter.status, "status"));
    }
    if (filter.sinceIso !== undefined) {
      clauses.push("tc.created_at >= ?");
      params.push(assertNonEmpty(filter.sinceIso, "sinceIso"));
    }
    if (filter.untilIso !== undefined) {
      clauses.push("tc.created_at <= ?");
      params.push(assertNonEmpty(filter.untilIso, "untilIso"));
    }
    if (filter.producedCommitId !== undefined) {
      const commitId = assertNonEmpty(
        filter.producedCommitId,
        "producedCommitId",
      );
      clauses.push(
        `EXISTS (
           SELECT 1 FROM episode_commit_links l
           WHERE l.episode_kind = 'tool_call' AND l.episode_id = tc.id
             AND (l.commit_id = ? OR (l.commit_seq IS NOT NULL AND CAST(l.commit_seq AS TEXT) = ?))
         )`,
      );
      params.push(commitId, commitId);
    }
    if (filter.touchedPath !== undefined) {
      const touchedPath = assertNonEmpty(filter.touchedPath, "touchedPath");
      clauses.push(
        `EXISTS (
           SELECT 1 FROM episode_file_links f
           WHERE f.episode_kind = 'tool_call' AND f.episode_id = tc.id
             AND f.touched_path = ?
         )`,
      );
      params.push(touchedPath);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const orderDirection = filter.order === "desc" ? "DESC" : "ASC";
    params.push(limit);

    const rows = adapter
      .prepare<SqliteRow>(
        `SELECT tc.*
         FROM tool_calls tc
         ${whereSql}
         ORDER BY tc.created_at ${orderDirection}, tc.rowid ${orderDirection}
         LIMIT ?`,
      )
      .all(...params);

    return rows.map(mapToolCallRow);
  };

  const queryEpisodes = (
    filter: EpisodicQueryFilter = {},
  ): readonly EpisodicTimelineEntry[] => {
    const limit = validatePositiveInt(
      filter.limit ?? DEFAULT_QUERY_LIMIT,
      "limit",
    );
    const kinds = normalizeKindFilter(filter.kind);
    if (kinds !== undefined && kinds.length === 0) {
      return [];
    }

    const includeKind = (k: EpisodeKind): boolean =>
      kinds === undefined || kinds.includes(k);

    const entries: EpisodicTimelineEntry[] = [];
    if (includeKind("turn")) {
      for (const turn of queryTurns(filter, limit)) {
        entries.push({
          kind: "turn",
          id: turn.id,
          sessionId: turn.sessionId,
          turnId: turn.id,
          createdAt: turn.createdAt,
          turn,
        });
      }
    }
    if (includeKind("decision")) {
      for (const decision of queryDecisionsInternal(filter, limit)) {
        entries.push({
          kind: "decision",
          id: decision.id,
          sessionId: decision.sessionId,
          turnId: decision.turnId,
          createdAt: decision.createdAt,
          decision,
        });
      }
    }
    if (includeKind("tool_call")) {
      for (const toolCall of queryToolCallsInternal(filter, limit)) {
        entries.push({
          kind: "tool_call",
          id: toolCall.id,
          sessionId: toolCall.sessionId,
          turnId: toolCall.turnId,
          createdAt: toolCall.createdAt,
          toolCall,
        });
      }
    }

    const dir = filter.order === "desc" ? -1 : 1;
    entries.sort((a, b) => {
      if (a.createdAt !== b.createdAt) {
        return a.createdAt < b.createdAt ? -dir : dir;
      }
      return a.id.localeCompare(b.id) * dir;
    });

    return entries.slice(0, limit);
  };

  return {
    harnessDb,

    recordTurn(input: RecordTurnEpisodeInput): HarnessTurnRecord {
      const id =
        input.id === undefined
          ? randomUUID()
          : assertNonEmpty(input.id, "turnId");
      const contentPreview = maybeRedactText(
        input.contentPreview ?? "",
        redactOnWrite,
      );
      const zone2Snapshot =
        input.zone2Snapshot === undefined || input.zone2Snapshot === null
          ? input.zone2Snapshot
          : maybeRedactText(input.zone2Snapshot, redactOnWrite);
      const touchedPaths =
        input.touchedPaths === undefined
          ? undefined
          : maybeRedactPaths(input.touchedPaths, redactOnWrite);
      const metadata =
        input.metadata === undefined
          ? undefined
          : redactOnWrite
            ? redactMetadataRecord(input.metadata, redactionOptions)
            : input.metadata;
      const usage =
        input.usage === undefined
          ? undefined
          : redactOnWrite
            ? redactMetadataRecord(input.usage, redactionOptions)
            : input.usage;

      const created = harnessDb.appendTurn({
        id,
        sessionId: input.sessionId,
        parentId: input.parentId,
        role: input.role,
        runtimeKind: input.runtimeKind,
        adapterId: input.adapterId,
        billingMode: input.billingMode,
        usage,
        contentPreview,
        contentBlobSha256: input.contentBlobSha256,
        contentByteLength: input.contentByteLength,
        zone2Snapshot,
        promptRevisionSha256: input.promptRevisionSha256,
        producedCommits: input.producedCommits,
        touchedPaths,
        metadata,
        createdAt: input.createdAt,
      });

      return redactTurnRecord(created);
    },

    recordDecision(input: RecordDecisionInput): DecisionRecord {
      const id =
        input.id === undefined
          ? randomUUID()
          : assertNonEmpty(input.id, "decisionId");
      const sessionId = assertNonEmpty(input.sessionId, "sessionId");
      const turnId = assertNonEmpty(input.turnId, "turnId");
      const agentId =
        input.agentId === undefined || input.agentId === null
          ? null
          : assertNonEmpty(input.agentId, "agentId");
      const rawTitle = assertNonEmpty(input.title, "title");
      const title = maybeRedactText(rawTitle, redactOnWrite);
      const rationale = maybeRedactText(input.rationale ?? "", redactOnWrite);
      const status: DecisionStatus = input.status ?? "recorded";
      const blobSha256 = normalizeOptionalSha256(
        input.blobSha256,
        "blobSha256",
      );
      const producedCommits = normalizeUniqueStrings(input.producedCommits);
      const touchedPaths = maybeRedactPaths(
        normalizeUniqueStrings(input.touchedPaths),
        redactOnWrite,
      );
      const metadata =
        input.metadata === undefined
          ? {}
          : redactOnWrite
            ? redactMetadataRecord(input.metadata, redactionOptions)
            : input.metadata;
      const createdAt = input.createdAt ?? nowIso();

      return adapter.transaction(() => {
        assertTurnBelongsToSession(sessionId, turnId);

        adapter
          .prepare(
            `INSERT INTO decisions (
               id,
               session_id,
               turn_id,
               agent_id,
               title,
               rationale,
               status,
               blob_sha256,
               metadata_json,
               created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            sessionId,
            turnId,
            agentId,
            title,
            rationale,
            status,
            blobSha256,
            JSON.stringify(metadata),
            createdAt,
          );

        insertEpisodeLinks(
          sessionId,
          turnId,
          "decision",
          id,
          producedCommits,
          touchedPaths,
          createdAt,
        );

        return getDecision(id)!;
      });
    },

    recordToolCall(input: RecordToolCallInput): ToolCallRecord {
      const id =
        input.id === undefined
          ? randomUUID()
          : assertNonEmpty(input.id, "toolCallRowId");
      const sessionId = assertNonEmpty(input.sessionId, "sessionId");
      const turnId = assertNonEmpty(input.turnId, "turnId");
      const agentId =
        input.agentId === undefined || input.agentId === null
          ? null
          : assertNonEmpty(input.agentId, "agentId");
      const runtimeKind =
        input.runtimeKind === undefined
          ? "builtin"
          : assertNonEmpty(input.runtimeKind, "runtimeKind");
      const toolName = assertNonEmpty(input.toolName, "toolName");
      const callId = assertNonEmpty(input.callId, "callId");
      const durationMs = validateNonNegativeInt(
        input.durationMs ?? 0,
        "durationMs",
      );
      const inputPreview = maybeRedactText(
        input.inputPreview ?? "",
        redactOnWrite,
      );
      const outputPreview = maybeRedactText(
        input.outputPreview ?? "",
        redactOnWrite,
      );
      const blobSha256 = normalizeOptionalSha256(
        input.blobSha256,
        "blobSha256",
      );
      const errorCode =
        input.errorCode === undefined || input.errorCode === null
          ? null
          : maybeRedactText(
              assertNonEmpty(input.errorCode, "errorCode"),
              redactOnWrite,
            );
      const producedCommits = normalizeUniqueStrings(input.producedCommits);
      const touchedPaths = maybeRedactPaths(
        normalizeUniqueStrings(input.touchedPaths),
        redactOnWrite,
      );
      const metadata =
        input.metadata === undefined
          ? {}
          : redactOnWrite
            ? redactMetadataRecord(input.metadata, redactionOptions)
            : input.metadata;
      const createdAt = input.createdAt ?? nowIso();

      return adapter.transaction(() => {
        assertTurnBelongsToSession(sessionId, turnId);

        if (hasToolCallRuntimeKindColumn()) {
          adapter
            .prepare(
              `INSERT INTO tool_calls (
                 id,
                 session_id,
                 turn_id,
                 agent_id,
                 runtime_kind,
                 tool_name,
                 call_id,
                 status,
                 duration_ms,
                 input_preview,
                 output_preview,
                 blob_sha256,
                 error_code,
                 metadata_json,
                 created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              id,
              sessionId,
              turnId,
              agentId,
              runtimeKind,
              toolName,
              callId,
              input.status,
              durationMs,
              inputPreview,
              outputPreview,
              blobSha256,
              errorCode,
              JSON.stringify(metadata),
              createdAt,
            );
        } else {
          adapter
            .prepare(
              `INSERT INTO tool_calls (
                 id,
                 session_id,
                 turn_id,
                 agent_id,
                 tool_name,
                 call_id,
                 status,
                 duration_ms,
                 input_preview,
                 output_preview,
                 blob_sha256,
                 error_code,
                 metadata_json,
                 created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              id,
              sessionId,
              turnId,
              agentId,
              toolName,
              callId,
              input.status,
              durationMs,
              inputPreview,
              outputPreview,
              blobSha256,
              errorCode,
              JSON.stringify(metadata),
              createdAt,
            );
        }

        insertEpisodeLinks(
          sessionId,
          turnId,
          "tool_call",
          id,
          producedCommits,
          touchedPaths,
          createdAt,
        );

        return getToolCall(id)!;
      });
    },

    getDecision,

    getToolCall,

    getSessionTimeline(
      sessionId: string,
      timelineOptions: {
        readonly turnId?: string;
        readonly limit?: number;
      } = {},
    ): SessionEpisodeTimeline {
      const normalizedSessionId = assertNonEmpty(sessionId, "sessionId");
      const session = harnessDb.getSession(normalizedSessionId);
      if (session === undefined) {
        throw new Error(`Session not found: ${normalizedSessionId}`);
      }

      const limit = validatePositiveInt(
        timelineOptions.limit ?? DEFAULT_QUERY_LIMIT,
        "limit",
      );
      const lineage = harnessDb
        .getSessionLineage(normalizedSessionId)
        .map(redactTurnRecord);
      const filteredTurns =
        timelineOptions.turnId === undefined
          ? lineage
          : lineage.filter(
              (turn) =>
                turn.id === assertNonEmpty(timelineOptions.turnId!, "turnId"),
            );

      const turnIds = filteredTurns.map((t) => t.id);
      const decisions: DecisionRecord[] = [];
      const toolCalls: ToolCallRecord[] = [];

      if (turnIds.length > 0) {
        const placeholders = turnIds.map(() => "?").join(", ");
        const decisionRows = adapter
          .prepare<SqliteRow>(
            `SELECT * FROM decisions
             WHERE turn_id IN (${placeholders})
             ORDER BY created_at ASC, rowid ASC`,
          )
          .all(...turnIds);
        for (const row of decisionRows) {
          decisions.push(mapDecisionRow(row));
        }

        const toolRows = adapter
          .prepare<SqliteRow>(
            `SELECT * FROM tool_calls
             WHERE turn_id IN (${placeholders})
             ORDER BY created_at ASC, rowid ASC`,
          )
          .all(...turnIds);
        for (const row of toolRows) {
          toolCalls.push(mapToolCallRow(row));
        }
      }

      const entries: EpisodicTimelineEntry[] = [];
      for (const turn of filteredTurns) {
        entries.push({
          kind: "turn",
          id: turn.id,
          sessionId: turn.sessionId,
          turnId: turn.id,
          createdAt: turn.createdAt,
          turn,
        });
      }
      for (const decision of decisions) {
        entries.push({
          kind: "decision",
          id: decision.id,
          sessionId: decision.sessionId,
          turnId: decision.turnId,
          createdAt: decision.createdAt,
          decision,
        });
      }
      for (const toolCall of toolCalls) {
        entries.push({
          kind: "tool_call",
          id: toolCall.id,
          sessionId: toolCall.sessionId,
          turnId: toolCall.turnId,
          createdAt: toolCall.createdAt,
          toolCall,
        });
      }

      entries.sort((a, b) => {
        if (a.createdAt !== b.createdAt) {
          return a.createdAt < b.createdAt ? -1 : 1;
        }
        return a.id.localeCompare(b.id);
      });

      return {
        session,
        turns: filteredTurns.slice(0, limit),
        decisions: decisions.slice(0, limit),
        toolCalls: toolCalls.slice(0, limit),
        entries: entries.slice(0, limit),
      };
    },

    queryEpisodes,

    listDecisions(filter: EpisodicQueryFilter = {}): readonly DecisionRecord[] {
      const limit = validatePositiveInt(
        filter.limit ?? DEFAULT_QUERY_LIMIT,
        "limit",
      );
      return queryDecisionsInternal(filter, limit);
    },

    listToolCalls(filter: EpisodicQueryFilter = {}): readonly ToolCallRecord[] {
      const limit = validatePositiveInt(
        filter.limit ?? DEFAULT_QUERY_LIMIT,
        "limit",
      );
      return queryToolCallsInternal(filter, limit);
    },

    searchFts(
      query: string,
      filter: EpisodicSearchFilter = {},
    ): readonly EpisodicFtsHit[] {
      const safeLimit = validatePositiveInt(
        filter.limit ?? DEFAULT_FTS_LIMIT,
        "limit",
      );
      const safeQuery = buildSafeFtsQuery(query);
      if (safeQuery.length === 0) {
        return [];
      }

      const kinds = normalizeKindFilter(filter.kind);
      if (kinds !== undefined && kinds.length === 0) {
        return [];
      }

      const clauses: string[] = ["episodic_fts MATCH ?"];
      const params: SqliteValue[] = [safeQuery];

      if (kinds !== undefined) {
        const placeholders = kinds.map(() => "?").join(", ");
        clauses.push(`f.episode_kind IN (${placeholders})`);
        for (const kind of kinds) {
          params.push(kind);
        }
      }
      if (filter.sessionId !== undefined) {
        clauses.push("f.session_id = ?");
        params.push(assertNonEmpty(filter.sessionId, "sessionId"));
      }
      if (filter.turnId !== undefined) {
        clauses.push("f.turn_id = ?");
        params.push(assertNonEmpty(filter.turnId, "turnId"));
      }
      if (filter.agentId !== undefined) {
        clauses.push("f.agent_id = ?");
        params.push(assertNonEmpty(filter.agentId, "agentId"));
      }
      if (filter.toolName !== undefined) {
        clauses.push(
          `f.episode_kind = 'tool_call' AND EXISTS (
             SELECT 1 FROM tool_calls tc
             WHERE tc.id = f.episode_id AND tc.tool_name = ?
           )`,
        );
        params.push(assertNonEmpty(filter.toolName, "toolName"));
      }
      if (filter.sinceIso !== undefined) {
        clauses.push("f.created_at >= ?");
        params.push(assertNonEmpty(filter.sinceIso, "sinceIso"));
      }
      if (filter.untilIso !== undefined) {
        clauses.push("f.created_at <= ?");
        params.push(assertNonEmpty(filter.untilIso, "untilIso"));
      }
      if (filter.producedCommitId !== undefined) {
        const commitId = assertNonEmpty(
          filter.producedCommitId,
          "producedCommitId",
        );
        clauses.push(
          `EXISTS (
             SELECT 1 FROM episode_commit_links l
             WHERE l.episode_kind = f.episode_kind AND l.episode_id = f.episode_id
               AND (l.commit_id = ? OR (l.commit_seq IS NOT NULL AND CAST(l.commit_seq AS TEXT) = ?))
           )`,
        );
        params.push(commitId, commitId);
      }
      if (filter.touchedPath !== undefined) {
        const touchedPath = assertNonEmpty(filter.touchedPath, "touchedPath");
        clauses.push(
          `EXISTS (
             SELECT 1 FROM episode_file_links fl
             WHERE fl.episode_kind = f.episode_kind AND fl.episode_id = f.episode_id
               AND fl.touched_path = ?
           )`,
        );
        params.push(touchedPath);
      }

      params.push(safeLimit);

      const rows = adapter
        .prepare<{
          episode_kind: string;
          episode_id: string;
          session_id: string;
          turn_id: string;
          agent_id: string;
          title_or_tool: string;
          summary_text: string;
          created_at: string;
          blob_sha256: string | null;
          rank: number;
        }>(
          `SELECT
             f.episode_kind,
             f.episode_id,
             f.session_id,
             f.turn_id,
             f.agent_id,
             f.title_or_tool,
             f.summary_text,
             f.created_at,
             COALESCE(t.content_blob_sha256, d.blob_sha256, tc.blob_sha256) AS blob_sha256,
             bm25(episodic_fts) AS rank
           FROM episodic_fts AS f
           LEFT JOIN turns AS t
             ON f.episode_kind = 'turn' AND t.id = f.episode_id
           LEFT JOIN decisions AS d
             ON f.episode_kind = 'decision' AND d.id = f.episode_id
           LEFT JOIN tool_calls AS tc
             ON f.episode_kind = 'tool_call' AND tc.id = f.episode_id
           WHERE ${clauses.join(" AND ")}
           ORDER BY rank ASC, f.created_at DESC, f.episode_id ASC
           LIMIT ?`,
        )
        .all(...params);

      return rows.map((row) => {
        const kind = String(row.episode_kind) as EpisodeKind;
        const id = String(row.episode_id);
        const links = fetchLinksForEpisode(kind, id);
        return {
          kind,
          id,
          sessionId: String(row.session_id),
          turnId: String(row.turn_id),
          agentId:
            row.agent_id === "" || row.agent_id === null
              ? null
              : String(row.agent_id),
          titleOrTool: maybeRedactText(
            String(row.title_or_tool),
            redactOnQuery,
          ),
          summary: maybeRedactText(String(row.summary_text), redactOnQuery),
          blobSha256: row.blob_sha256 === null ? null : String(row.blob_sha256),
          producedCommits: links.producedCommits,
          touchedPaths: maybeRedactPaths(links.touchedPaths, redactOnQuery),
          createdAt: String(row.created_at),
          rank: Number(row.rank),
        };
      });
    },

    describeLinkedCommitsWithVault(
      vaultDbPath: string,
      verifyOptions: VerifyVaultCommitLinksOptions = {},
    ): readonly LinkedVaultCommitDescription[] {
      const clauses: string[] = [];
      const params: SqliteValue[] = [];

      if (verifyOptions.sessionId !== undefined) {
        clauses.push("l.session_id = ?");
        params.push(assertNonEmpty(verifyOptions.sessionId, "sessionId"));
      }
      if (verifyOptions.turnId !== undefined) {
        clauses.push("l.turn_id = ?");
        params.push(assertNonEmpty(verifyOptions.turnId, "turnId"));
      }
      if (verifyOptions.episodeId !== undefined) {
        clauses.push("l.episode_id = ?");
        params.push(assertNonEmpty(verifyOptions.episodeId, "episodeId"));
      }
      if (verifyOptions.commitId !== undefined) {
        const commitId = assertNonEmpty(verifyOptions.commitId, "commitId");
        clauses.push(
          "(l.commit_id = ? OR (l.commit_seq IS NOT NULL AND CAST(l.commit_seq AS TEXT) = ?))",
        );
        params.push(commitId, commitId);
      }

      const whereSql =
        clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

      return harnessDb.withReadOnlyVaultJoin(
        vaultDbPath,
        (ctx) => {
          const rows = ctx.query<{
            link_id: string;
            session_id: string;
            turn_id: string;
            episode_kind: string;
            episode_id: string;
            commit_id: string;
            commit_seq: number | null;
            vault_commit_seq: number | null;
            vault_parent_seq: number | null;
            vault_author: string | null;
            vault_payload_sha256: string | null;
            vault_created_at: string | null;
          }>(
            `SELECT
               l.id AS link_id,
               l.session_id,
               l.turn_id,
               l.episode_kind,
               l.episode_id,
               l.commit_id,
               l.commit_seq,
               c.commit_seq AS vault_commit_seq,
               c.parent_seq AS vault_parent_seq,
               c.author AS vault_author,
               c.payload_sha256 AS vault_payload_sha256,
               c.created_at AS vault_created_at
             FROM episode_commit_links AS l
             LEFT JOIN "${ctx.alias}".kvcs_commits AS c
               ON c.commit_id = l.commit_id
               OR (l.commit_seq IS NOT NULL AND c.commit_seq = l.commit_seq)
             ${whereSql}
             ORDER BY l.created_at ASC, l.ordinal ASC, l.id ASC`,
            ...params,
          );

          return rows.map((row) => ({
            linkId: String(row.link_id),
            sessionId: String(row.session_id),
            turnId: String(row.turn_id),
            episodeKind: String(row.episode_kind) as EpisodeKind,
            episodeId: String(row.episode_id),
            commitId: String(row.commit_id),
            commitSeq: row.commit_seq === null ? null : Number(row.commit_seq),
            existsInVault: row.vault_commit_seq !== null,
            vaultCommitSeq:
              row.vault_commit_seq === null
                ? null
                : Number(row.vault_commit_seq),
            vaultParentSeq:
              row.vault_parent_seq === null
                ? null
                : Number(row.vault_parent_seq),
            vaultAuthor:
              row.vault_author === null ? null : String(row.vault_author),
            vaultPayloadSha256:
              row.vault_payload_sha256 === null
                ? null
                : String(row.vault_payload_sha256),
            vaultCreatedAt:
              row.vault_created_at === null
                ? null
                : String(row.vault_created_at),
          }));
        },
        { alias: verifyOptions.alias },
      );
    },

    recordContextSnapshotStart(
      input: RecordContextSnapshotStartInput,
    ): ContextSnapshotRecord {
      return harnessDb.recordContextSnapshotStart(input);
    },

    completeContextSnapshotTurnEnd(
      input: CompleteContextSnapshotTurnEndInput,
    ): ContextSnapshotRecord {
      return harnessDb.completeContextSnapshotTurnEnd(input);
    },

    listContextSnapshots(
      sessionId: string,
      limit?: number,
    ): readonly ContextSnapshotRecord[] {
      return harnessDb.listContextSnapshots(sessionId, limit);
    },

    getContextSnapshot(turnId: string): ContextSnapshotRecord | undefined {
      return harnessDb.getContextSnapshot(turnId);
    },

    listCompactionLogs(sessionId: string): readonly CompactionLogRecord[] {
      return harnessDb.listCompactionLogs(sessionId);
    },
  };
}
