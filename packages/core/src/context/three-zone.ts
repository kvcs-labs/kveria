import { createHash } from "node:crypto";
import {
  extractAndStripThinkingBlocks,
  parseStructuredObservation,
  stripThinkingForPersistence,
  truncateUtf8OnCharBoundary,
  utf8ByteLength,
} from "./observation-spill.ts";

export * from "./observation-spill.ts";

/** Structural `context_refs` row returned by `HarnessContextRefWriter`. */
export interface HarnessContextRefRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly kind: string;
  readonly refJson: string;
  readonly byteLength: number;
  readonly blobSha256: string | null;
  readonly createdAt: string;
}

/** Compaction action recorded on `compaction_logs` and `context_snapshots`. */
export type HarnessCompactionAction = "none" | "compact" | "spill" | "truncate";

/** Structural `compaction_logs` row returned by `HarnessContextRefWriter`. */
export interface HarnessCompactionLogRecord {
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
  readonly compactionAction: HarnessCompactionAction;
  readonly spilledBlobCount: number;
  readonly bytesBefore: number;
  readonly bytesAfter: number;
  readonly createdAt: string;
}

/** Structural writer contract satisfied by `HarnessDatabase` without importing `@kveria/storage`. */
export interface HarnessContextRefWriter {
  /**
   * Resolves an existing turn record if present, or `undefined`.
   *
   * @param turnId Target turn identifier.
   * @returns Existing turn record if found, otherwise `undefined`.
   */
  getTurn(turnId: string): unknown;
  /**
   * Persists a `ContextRef` pointer row and returns the stored record.
   *
   * @param input Context reference metadata and payload pointer fields.
   * @returns Stored `HarnessContextRefRecord`.
   */
  recordContextRef(input: {
    readonly id: string;
    readonly sessionId: string;
    readonly turnId: string;
    readonly kind: string;
    readonly refJson: string;
    readonly byteLength?: number;
    readonly blobSha256?: string | null;
    readonly createdAt?: string;
  }): HarnessContextRefRecord;
  /**
   * Persists a compaction log row and returns the stored record.
   *
   * @param input Compaction span and Three-Zone byte telemetry fields.
   * @returns Stored `HarnessCompactionLogRecord`.
   */
  recordCompactionLog(input: {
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
    readonly compactionAction?: HarnessCompactionAction;
    readonly spilledBlobCount?: number;
    readonly bytesBefore?: number;
    readonly bytesAfter?: number;
    readonly createdAt?: string;
  }): HarnessCompactionLogRecord;
}

/** Strict 12 KiB (12,288 bytes) UTF-8 JSON ceiling for a single `ContextRef`. */
export const MAX_CONTEXT_REF_BYTES = 12 * 1024;

/** Semi-static metadata line inserted into Zone 2 without invalidating Zone 1. */
export interface SnapshotFact {
  readonly key: string;
  readonly value: string;
}

/** Single dialogue or tool-result message inside Zone 3. */
export interface DialogueEntry {
  readonly id: string;
  readonly role: "user" | "assistant" | "tool";
  readonly content: string;
  readonly important?: boolean;
  /** Originating tool function name for structured tool observations. */
  readonly toolName?: string;
  /** Provider-assigned tool-call identifier for structured tool observations. */
  readonly callId?: string;
  /** Tool execution status when recorded by the runtime. */
  readonly status?: "ok" | "error";
  /** Measured tool execution duration in milliseconds. */
  readonly durationMs?: number;
  /** Content-addressed SHA-256 pointer when payload spilled to `VaultBlobStore`. */
  readonly blobSha256?: string;
  /** Deterministic SHA-256 digest of the sanitized full payload. */
  readonly contentSha256?: string;
  /** Original UTF-8 byte length of the sanitized payload before truncation. */
  readonly byteLength?: number;
  /** Whether this entry was spilled or truncated at write time. */
  readonly truncated?: boolean;
  /** Bounded UTF-8-safe preview excerpt when `truncated === true`. */
  readonly preview?: string;
  /** Optional document or file paths touched by this entry. */
  readonly touchedPaths?: readonly string[];
  /** Optional KVCS commit identifiers produced by this entry. */
  readonly producedCommits?: readonly string[];
}

/** Kind tag for a Wheel-TS `ContextRef` pointer summary emitted on compaction or runtime switch. */
export type ContextRefKind = "head-truncation" | "runtime-handoff";

/** Content-addressed `VaultBlobStore` pointer attached when a `ContextRef` spills overflow text. */
export interface ContextRefOverflowBlob {
  /** Content-addressed blob identifier in `VaultBlobStore` (lowercase SHA-256 hex). */
  readonly blobId: string;
  /** Lowercase 64-character SHA-256 hex digest of the spilled overflow payload. */
  readonly sha256: string;
  /** Exact UTF-8 byte size of the spilled overflow payload. */
  readonly byteSize: number;
}

/** Truncated Zone 3 turn range and byte savings summary inside `ContextRef`. */
export interface ContextRefTurnRange {
  /** First truncated entry identifier in chronological order. */
  readonly fromEntryId: string;
  /** Last truncated entry identifier in chronological order. */
  readonly toEntryId: string;
  /** Total number of whole Zone 3 entries dropped across the summarized span. */
  readonly truncatedCount: number;
  /** Total Zone 3 UTF-8 bytes freed across the truncated head span. */
  readonly freedBytes: number;
  /** Role counts across the truncated entries. */
  readonly roleCounts: Readonly<{
    readonly user: number;
    readonly assistant: number;
    readonly tool: number;
  }>;
}

/** Deterministic bounded (`<= 12 KiB`) pointer summary emitted on head truncation or runtime handoff. */
export interface ContextRef {
  /** Schema version for forward-compatible `ContextRef` decoding. */
  readonly version: 1;
  /** Compaction or handoff pointer kind (`"head-truncation"` or `"runtime-handoff"`). */
  readonly kind: ContextRefKind;
  /** Deterministic SHA-256 hex digest of the canonical summarized entries. */
  readonly spanSha256: string;
  /** Summarized span bounds, count, freed bytes, and role breakdown. */
  readonly span: ContextRefTurnRange;
  /** Deduplicated sorted tool identifiers invoked within the span. */
  readonly toolNames: readonly string[];
  /** Deduplicated sorted document or file paths touched within the span. */
  readonly touchedDocs: readonly string[];
  /** Deduplicated sorted SHA-256 pointers to spilled blobs from the span. */
  readonly blobSha256s: readonly string[];
  /** Deduplicated sorted KVCS commit identifiers from the span. */
  readonly commitIds: readonly string[];
  /** Optional deduplicated sorted Vault document IDs associated with the span. */
  readonly docIds?: readonly string[];
  /** Optional bounded list of key session decisions carried in a runtime handoff. */
  readonly decisions?: readonly string[];
  /** Optional source runtime identifier when `kind === "runtime-handoff"`. */
  readonly fromRuntime?: string;
  /** Optional destination runtime identifier when `kind === "runtime-handoff"`. */
  readonly toRuntime?: string;
  /** Optional `VaultBlobStore` pointer when full handoff context spilled beyond `<= 12 KiB`. */
  readonly overflowBlob?: ContextRefOverflowBlob;
  /** Optional active session identifier. */
  readonly sessionId?: string;
  /** Optional pinned Zone 1 SHA-256 digest. */
  readonly zone1Sha256?: string;
  /** Bounded plain-text digest of the summarized turns (never containing thinking). */
  readonly summary: string;
  /** Exact UTF-8 byte length of `refJson` (strictly `<= 12288`). */
  readonly byteLength: number;
  /** Canonical serialized JSON representation (`utf8ByteLength(refJson) <= 12288`). */
  readonly refJson: string;
}

/** Bounded redacted tool outcome entry included in a mid-session runtime handoff. */
export interface RuntimeHandoffToolOutcome {
  /** Tool function or ACP tool title/name. */
  readonly toolName: string;
  /** Execution status (`"success"`, `"error"`, `"denied"`, etc.). */
  readonly status: string;
  /** Concise K-10 redacted outcome summary. */
  readonly summary?: string;
}

/** Input options for building a deterministic `<= 12 KiB` runtime-switch `ContextRef` handoff. */
export interface BuildRuntimeHandoffContextRefInput {
  /** Active harness session identifier. */
  readonly sessionId: string;
  /** Runtime kind handing off context (`"builtin"` or `"acp"` or adapter label). */
  readonly fromRuntime: string;
  /** Target runtime kind receiving the bounded handoff (`"builtin"` or `"acp"`). */
  readonly toRuntime: string;
  /** Ordered prior turns converted to Zone 3 `DialogueEntry` items. */
  readonly entries: readonly DialogueEntry[];
  /** Optional recorded decisions to surface in the handoff. */
  readonly decisions?: readonly string[];
  /** Optional tool execution summaries to surface in the handoff. */
  readonly toolOutcomes?: readonly RuntimeHandoffToolOutcome[];
  /** Optional deduplicated KVCS commit identifiers produced in prior turns. */
  readonly commitIds?: readonly string[];
  /** Optional deduplicated Vault document IDs touched/produced in prior turns. */
  readonly docIds?: readonly string[];
  /** Optional deduplicated touched document paths. */
  readonly touchedDocs?: readonly string[];
  /** Optional prior `ContextRef` carried forward across chained switches. */
  readonly priorContextRef?: ContextRef;
  /** Optional pinned Zone 1 SHA-256 digest. */
  readonly zone1Sha256?: string;
  /** Optional overflow blob pointer when the full redacted transcript spilled to `VaultBlobStore`. */
  readonly overflowBlob?: ContextRefOverflowBlob;
  /** Optional caller-supplied K-10 redactor (e.g. `redactSecretsAndPaths`). */
  readonly redactText?: (text: string) => string;
  /** Optional strict JSON byte limit (clamped to `<= 12288`, default `12288`). */
  readonly maxBytes?: number;
}

/** Input options for building a deterministic `<= 12 KiB` `ContextRef`. */
export interface BuildContextRefInput {
  /** Contiguous head entries dropped during Zone 3 compaction. */
  readonly truncatedHeadEntries: readonly DialogueEntry[];
  /** Optional prior active `ContextRef` merged forward across sequential compactions. */
  readonly priorContextRef?: ContextRef;
  /** Optional active session identifier. */
  readonly sessionId?: string;
  /** Optional pinned Zone 1 SHA-256 digest. */
  readonly zone1Sha256?: string;
  /** Optional additional KVCS commit identifiers associated with the span. */
  readonly commitIds?: readonly string[];
  /** Optional additional touched document identifiers associated with the span. */
  readonly touchedDocs?: readonly string[];
  /** Optional strict JSON byte limit (clamped to `<= 12288`, default `12288`). */
  readonly maxBytes?: number;
}

/** Optional metadata controlling `ContextRef` emission during `compactDialogueZone`. */
export interface DialogueCompactionOptions {
  /** Optional active session identifier embedded in `ContextRef`. */
  readonly sessionId?: string;
  /** Optional pinned Zone 1 SHA-256 digest embedded in `ContextRef`. */
  readonly zone1Sha256?: string;
  /** Optional prior `ContextRef` carried forward when head truncation chains. */
  readonly priorContextRef?: ContextRef;
  /** Optional strict JSON byte limit for emitted `ContextRef` (default `12288`). */
  readonly maxContextRefBytes?: number;
  /** Optional KVCS commit identifiers associated with the dialogue span. */
  readonly commitIds?: readonly string[];
  /** Optional touched document identifiers associated with the dialogue span. */
  readonly touchedDocs?: readonly string[];
}

/** Input parameters for persisting compaction `ContextRef` and `CompactionLog` records. */
export interface PersistCompactionStateInput {
  /** Attached Vault-scoped `HarnessDatabase` or compatible structural writer. */
  readonly harnessDatabase: HarnessContextRefWriter;
  /** Active harness session identifier. */
  readonly sessionId: string;
  /** Persisted `turns.id` anchoring the `ContextRef` and `CompactionLog` rows. */
  readonly turnId: string;
  /** Emitted `ContextRef` summarizing the truncated head span. */
  readonly contextRef: ContextRef;
  /** Zone 1 byte count recorded on the compaction audit row. */
  readonly zone1Bytes: number;
  /** Zone 2 byte count recorded on the compaction audit row. */
  readonly zone2Bytes: number;
  /** Surviving Zone 3 byte count recorded on the compaction audit row. */
  readonly zone3Bytes: number;
  /** Optional persisted `turns.id` for the first dropped head entry. */
  readonly droppedFromTurnId?: string | null;
  /** Optional persisted `turns.id` for the last dropped head entry. */
  readonly droppedToTurnId?: string | null;
  /** Optional provider-reported cached prompt token count. */
  readonly cachedTokens?: number | null;
  /** Optional compaction action classification (defaults to `"truncate"`). */
  readonly compactionAction?: HarnessCompactionAction;
  /** Optional count of oversized payloads spilled during the turn (defaults to `0`). */
  readonly spilledBlobCount?: number;
  /** Optional Zone 3 or total context bytes before compaction. */
  readonly bytesBefore?: number;
  /** Optional Zone 3 or total context bytes after compaction. */
  readonly bytesAfter?: number;
  /** Optional deterministic row ID prefix (defaults to `contextRef.spanSha256`). */
  readonly recordIdSeed?: string;
}

/** Persisted SQLite rows returned by `persistCompactionToHarness`. */
export interface PersistedCompactionState {
  /** Persisted `context_refs` row. */
  readonly contextRefRecord: HarnessContextRefRecord;
  /** Persisted `compaction_logs` row. */
  readonly compactionLogRecord: HarnessCompactionLogRecord;
}

/** Per-agent identity metadata carried in the ephemeral trailing message rather than Zone 1. */
export interface PeerAgentContext {
  /** Stable identifier of the executing agent instance. */
  readonly agentId?: string;
  /** Assigned peer-team role (for example `"worker-core"` or `"reviewer"`). */
  readonly role?: string;
  /** Active session identifier. */
  readonly sessionId?: string;
  /** Isolated worktree path or branch identifier. */
  readonly worktree?: string;
}

/** Provider-reported prompt cache telemetry attached to a compiled Three-Zone context. */
export interface ThreeZoneCacheTelemetry {
  /** Total prompt tokens reported by the provider for this compiled context. */
  readonly promptTokens?: number;
  /** Prompt tokens served from the provider KV/prefix cache. */
  readonly cachedTokens: number;
  /** Prompt tokens written into the provider cache when reported (Anthropic-style). */
  readonly cacheWriteTokens?: number;
  /** Measured fraction of prompt tokens satisfied by cache reads (`[0, 1]`). */
  readonly cacheReadRatio?: number;
}

/** Provider-agnostic chat message emitted by `buildOpenAiMessagesFromThreeZone`. */
export interface ThreeZoneProviderMessage {
  /** Chat message role. */
  readonly role: "system" | "user" | "assistant" | "tool";
  /** Message text content (`null` when an assistant message carries tool calls only). */
  readonly content: string | null;
}

/** Deterministic tool schema descriptor compiled into Zone 1a for cache-pool sharing. */
export interface Zone1ToolSchemaDescriptor {
  /** Unique tool function identifier. */
  readonly name: string;
  /** Concise description guiding model invocation. */
  readonly description: string;
  /** JSON Schema describing accepted parameters. */
  readonly parametersSchema: Record<string, unknown>;
}

/** Input structure accepted by the Wheel-TS Three-Zone context compiler. */
export interface ThreeZoneCompileInput {
  /**
   * Static protocol rules compiled into Zone 1a when `zone1aProtocolRules` is
   * omitted. Preserved for backward compatibility with single-array callers.
   */
  readonly frozenSystemRules?: readonly string[];
  /** Explicit static Zone 1a protocol rules (defaults to `frozenSystemRules`). */
  readonly zone1aProtocolRules?: readonly string[];
  /** Optional deterministic tool schemas compiled into Zone 1a after protocol rules. */
  readonly zone1aToolSchemas?: readonly Zone1ToolSchemaDescriptor[];
  /** Optional versioned Zone 1b policy rules compiled immediately after Zone 1a. */
  readonly zone1bPolicyRules?: readonly string[];
  /** Optional pinned revision SHA-256 associated with Zone 1b policy rules. */
  readonly zone1bRevisionSha256?: string;
  /** Semi-static metadata facts compiled deterministically into ephemeral Zone 2. */
  readonly semiStaticFacts: readonly SnapshotFact[];
  /** Ordered append-only dialogue history (optionally ending with the current user turn). */
  readonly dialogue: readonly DialogueEntry[];
  /** Maximum UTF-8 byte budget allocated to Zone 3 dialogue retention. */
  readonly dialogueBudgetBytes: number;
  /** Optional per-agent identity metadata carried exclusively in the trailing user message. */
  readonly agentContext?: PeerAgentContext;
  /** Optional provider-reported cache telemetry for this compiled context. */
  readonly observedCacheTelemetry?: ThreeZoneCacheTelemetry;
  /** Optional active `ContextRef` retained from an earlier head-truncation compaction. */
  readonly priorContextRef?: ContextRef;
  /** Optional active session identifier forwarded into emitted `ContextRef`s. */
  readonly sessionId?: string;
  /** Optional strict JSON byte limit for emitted `ContextRef` (default `12288`). */
  readonly maxContextRefBytes?: number;
  /** Optional KVCS commit identifiers associated with the session span. */
  readonly commitIds?: readonly string[];
  /** Optional touched document paths associated with the session span. */
  readonly touchedDocs?: readonly string[];
}

/** Result returned by `compactDialogueZone` after whole-span head truncation. */
export interface DialogueCompactionResult {
  /** Surviving Zone 3 dialogue entries in original order without byte mutation. */
  readonly entries: readonly DialogueEntry[];
  /** Compaction indicator (`0` = none, `1` = whole-span head truncation). */
  readonly tier: 0 | 1 | 2 | 3;
  /** Applied compaction strategy (`"none"` or `"head-truncation"`). */
  readonly compactionStrategy: "none" | "head-truncation";
  /** Contiguous prefix entries dropped from the head during truncation. */
  readonly truncatedHeadEntries: readonly DialogueEntry[];
  /** Number of entries dropped from the head (`truncatedHeadEntries.length`). */
  readonly truncatedCount: number;
  /** Measured UTF-8 byte length of the surviving entries. */
  readonly totalBytes: number;
  /** Total UTF-8 bytes freed from the truncated head span in this compaction. */
  readonly freedBytes: number;
  /** Deterministic `<= 12 KiB` `ContextRef` emitted when `truncatedCount > 0`. */
  readonly contextRef?: ContextRef;
}

/** Compiled Three-Zone context output with deterministic Zone 1a/1b prefix digests. */
export interface CompiledThreeZoneContext {
  /** Immutable Zone 1a static protocol and tool-schema prefix. */
  readonly zone1aProtocolPrefix: string;
  /** Deterministic SHA-256 hex digest of `zone1aProtocolPrefix`. */
  readonly zone1aSha256: string;
  /** UTF-8 byte length of `zone1aProtocolPrefix`. */
  readonly zone1aByteLength: number;
  /** Versioned Zone 1b policy rules prefix serialized immediately after Zone 1a. */
  readonly zone1bPolicyPrefix: string;
  /** Deterministic SHA-256 hex digest of `zone1bPolicyPrefix`. */
  readonly zone1bSha256: string;
  /** UTF-8 byte length of `zone1bPolicyPrefix`. */
  readonly zone1bByteLength: number;
  /** Active Zone 1b prompt revision SHA-256 when versioned policy rules are pinned. */
  readonly zone1bRevisionSha256?: string;
  /** Immutable combined Zone 1 system prefix (`Zone 1a + "\n" + Zone 1b`). */
  readonly zone1FrozenSystemPrefix: string;
  /** Deterministic SHA-256 hex digest of `zone1FrozenSystemPrefix`. */
  readonly zone1Sha256: string;
  /** UTF-8 byte length of `zone1FrozenSystemPrefix`. */
  readonly zone1ByteLength: number;
  /** Deterministically key-sorted ephemeral Zone 2 metadata snapshot. */
  readonly zone2SemiStaticSnapshot: string;
  /** UTF-8 byte length of `zone2SemiStaticSnapshot`. */
  readonly zone2ByteLength?: number;
  /** Unmutated append-only dialogue entries surviving whole-span head truncation. */
  readonly zone3AppendOnlyDialogue: readonly DialogueEntry[];
  /** Compaction tier triggered (`0` = untouched, `1` = head truncation). */
  readonly appliedCompactionTier: 0 | 1 | 2 | 3;
  /** Compaction strategy applied to Zone 3 (`"none"` or `"head-truncation"`). */
  readonly compactionStrategy: "none" | "head-truncation";
  /** Number of whole entries dropped from the head of Zone 3. */
  readonly truncatedHeadCount: number;
  /** Contiguous head entries dropped during this compile pass, if any. */
  readonly truncatedHeadEntries?: readonly DialogueEntry[];
  /** UTF-8 bytes freed by head truncation during this compile pass. */
  readonly freedZone3Bytes?: number;
  /** Deterministic `<= 12 KiB` `ContextRef` active for post-compaction prefix emission. */
  readonly contextRef?: ContextRef;
  /** UTF-8 byte length of `zone3AppendOnlyDialogue`. */
  readonly totalZone3Bytes: number;
  /** Optional per-agent context emitted solely inside the trailing user message. */
  readonly trailingAgentContext?: PeerAgentContext;
  /** Provider-reported cached read tokens when telemetry has been attached. */
  readonly cachedTokens?: number;
  /** Provider-reported cache write/creation tokens when available. */
  readonly cacheWriteTokens?: number;
  /** Measured cache read ratio (`cachedTokens / promptTokens`) in `[0, 1]`. */
  readonly cacheReadRatio?: number;
}

/** Error thrown when per-agent or wall-clock state violates Zone 1 peer invariance. */
export class ThreeZoneInvariantError extends Error {
  /** Machine-readable invariant violation code. */
  readonly code = "ZONE1_PEER_INVARIANCE_VIOLATION" as const;
  /** Human-readable descriptions of every Zone 1 violation detected. */
  readonly violations: readonly string[];

  /**
   * Constructs a `ThreeZoneInvariantError`.
   *
   * @param violations Detected Zone 1 peer-invariance violations.
   */
  constructor(violations: readonly string[]) {
    super(
      `Zone 1 frozen system prefix violates peer invariance: ${violations.join("; ")}`,
    );
    this.name = "ThreeZoneInvariantError";
    this.violations = [...violations];
  }
}

const STRUCTURED_FORBIDDEN_KEY_PATTERN =
  /(?:^|[\n\r\s,{])["']?(?:agent[\s_-]?id|agent[\s_-]?role|session[\s_-]?id|worktree(?:[\s_-]?path)?|wall[\s_-]?clock|current[\s_-]?(?:time|timestamp|date)|timestamp)["']?\s*[:=]/i;
const STRUCTURED_ROLE_KEY_PATTERN = /(?:^|[\n\r\s,{])["']?role["']?\s*[:=]/i;
const TEMPLATE_PLACEHOLDER_PATTERN =
  /(?:\{\{|\$\{)\s*(?:agent[\s_-]?id|agent[\s_-]?role|role|session[\s_-]?id|worktree(?:[\s_-]?path)?|timestamp|now|current[\s_-]?time)\s*(?:\}\}|\})/i;
const ISO_TIMESTAMP_PATTERN =
  /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/;
const GENERIC_CHAT_ROLES = new Set(["user", "assistant", "system", "agent"]);

function byteLen(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function isTokenBoundaryChar(ch: string | undefined): boolean {
  if (ch === undefined) {
    return true;
  }
  return !/[a-z0-9_-]/i.test(ch);
}

function containsWholeTokenCaseInsensitive(
  haystack: string,
  needle: string,
): boolean {
  const lowerHaystack = haystack.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  let searchFrom = 0;
  while (searchFrom <= lowerHaystack.length - lowerNeedle.length) {
    const idx = lowerHaystack.indexOf(lowerNeedle, searchFrom);
    if (idx === -1) {
      return false;
    }
    const before = idx > 0 ? lowerHaystack[idx - 1] : undefined;
    const afterIdx = idx + lowerNeedle.length;
    const after =
      afterIdx < lowerHaystack.length ? lowerHaystack[afterIdx] : undefined;
    if (isTokenBoundaryChar(before) && isTokenBoundaryChar(after)) {
      return true;
    }
    searchFrom = idx + 1;
  }
  return false;
}

function normalizeCacheTelemetry(
  telemetry: ThreeZoneCacheTelemetry | undefined,
): ThreeZoneCacheTelemetry | undefined {
  if (telemetry === undefined) {
    return undefined;
  }
  if (!Number.isFinite(telemetry.cachedTokens) || telemetry.cachedTokens < 0) {
    return undefined;
  }
  const cachedTokens = telemetry.cachedTokens;
  const promptTokens =
    telemetry.promptTokens !== undefined &&
    Number.isFinite(telemetry.promptTokens) &&
    telemetry.promptTokens >= 0
      ? telemetry.promptTokens
      : undefined;
  const cacheWriteTokens =
    telemetry.cacheWriteTokens !== undefined &&
    Number.isFinite(telemetry.cacheWriteTokens) &&
    telemetry.cacheWriteTokens >= 0
      ? telemetry.cacheWriteTokens
      : undefined;
  let cacheReadRatio: number | undefined;
  if (
    telemetry.cacheReadRatio !== undefined &&
    Number.isFinite(telemetry.cacheReadRatio) &&
    telemetry.cacheReadRatio >= 0
  ) {
    cacheReadRatio = Math.min(1, telemetry.cacheReadRatio);
  } else if (promptTokens !== undefined) {
    cacheReadRatio =
      promptTokens > 0 ? Math.min(1, cachedTokens / promptTokens) : 0;
  }
  return {
    promptTokens,
    cachedTokens,
    cacheWriteTokens,
    cacheReadRatio,
  };
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        continue;
      }
      const entry = record[key];
      if (entry !== undefined) {
        Object.defineProperty(sorted, key, {
          value: sortJsonValue(entry),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    }
    return sorted;
  }
  return value;
}

function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(sortJsonValue(value));
}

/**
 * Serializes static tool schema descriptors into a deterministic, key-sorted
 * Zone 1a block so peer agents sharing a cache pool emit identical bytes.
 *
 * Time Complexity: O(T log T + S log S), where T is tool count and S is total schema keys.
 * Space Complexity: O(S).
 *
 * @param toolSchemas Static tool descriptors compiled into Zone 1a.
 * @returns Deterministic multi-line `[Zone 1a Tool Schemas]` block, or `""` when empty.
 */
export function formatZone1aToolSchemas(
  toolSchemas?: readonly Zone1ToolSchemaDescriptor[],
): string {
  if (toolSchemas === undefined || toolSchemas.length === 0) {
    return "";
  }
  const sortedTools = [...toolSchemas].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const lines = sortedTools.map((tool) =>
    canonicalJsonStringify({
      name: tool.name,
      description: tool.description,
      parametersSchema: tool.parametersSchema,
    }),
  );
  return `[Zone 1a Tool Schemas]\n${lines.join("\n")}`;
}

function collectDynamicAndAgentLeakViolations(
  text: string,
  segmentLabel: string,
  agentContext: PeerAgentContext | undefined,
  violations: string[],
): void {
  if (text.length === 0) {
    return;
  }
  if (TEMPLATE_PLACEHOLDER_PATTERN.test(text)) {
    violations.push(
      `${segmentLabel}: forbidden dynamic agent or timestamp template placeholder detected`,
    );
  }
  if (ISO_TIMESTAMP_PATTERN.test(text)) {
    violations.push(`${segmentLabel}: wall-clock ISO-8601 timestamp detected`);
  }
  if (agentContext === undefined) {
    return;
  }
  const literalFields: ReadonlyArray<readonly [string, string | undefined]> = [
    ["agentId", agentContext.agentId],
    ["sessionId", agentContext.sessionId],
    ["worktree", agentContext.worktree],
  ];
  const lowerText = text.toLowerCase();
  for (const [fieldName, rawValue] of literalFields) {
    const trimmed = rawValue?.trim();
    if (
      trimmed !== undefined &&
      trimmed.length >= 2 &&
      lowerText.includes(trimmed.toLowerCase())
    ) {
      violations.push(
        `${segmentLabel}: per-agent ${fieldName} value leaked into Zone 1`,
      );
    }
  }
  const role = agentContext.role?.trim();
  if (
    role !== undefined &&
    role.length >= 2 &&
    !GENERIC_CHAT_ROLES.has(role.toLowerCase()) &&
    containsWholeTokenCaseInsensitive(text, role)
  ) {
    violations.push(`${segmentLabel}: per-agent role value leaked into Zone 1`);
  }
}

function collectRuleSegmentViolations(
  rules: readonly string[],
  segmentLabel: string,
  agentContext: PeerAgentContext | undefined,
  violations: string[],
): void {
  if (rules.length === 0) {
    return;
  }
  const joined = rules.join("\n");
  if (STRUCTURED_FORBIDDEN_KEY_PATTERN.test(joined)) {
    violations.push(
      `${segmentLabel}: forbidden per-agent or timestamp key-value metadata detected`,
    );
  }
  if (STRUCTURED_ROLE_KEY_PATTERN.test(joined)) {
    violations.push(
      `${segmentLabel}: forbidden per-agent role key-value metadata detected`,
    );
  }
  collectDynamicAndAgentLeakViolations(
    joined,
    segmentLabel,
    agentContext,
    violations,
  );
}

/**
 * Validates that Zone 1 (`Zone 1a` protocol/tool schemas and `Zone 1b` policy rules)
 * remains strictly peer-invariant and free of per-agent identity (`agentId`, `role`,
 * `sessionId`, `worktree`) or wall-clock timestamps.
 *
 * Time Complexity: O(R + S), where R is characters across rules and S is serialized tool schema size.
 * Space Complexity: O(S) when tool schemas are supplied, O(1) otherwise.
 *
 * @param frozenSystemRules Candidate Zone 1a protocol rule lines.
 * @param agentContext Optional peer-agent metadata checked against literal leakage into Zone 1.
 * @param zone1bPolicyRules Optional Zone 1b versioned policy rule lines.
 * @param zone1aToolSchemas Optional deterministic tool schemas compiled into Zone 1a.
 * @throws {ThreeZoneInvariantError} When per-agent state, template variables, or wall-clock timestamps appear in Zone 1a or Zone 1b.
 */
export function validateZone1PeerInvariance(
  frozenSystemRules: readonly string[],
  agentContext?: PeerAgentContext,
  zone1bPolicyRules?: readonly string[],
  zone1aToolSchemas?: readonly Zone1ToolSchemaDescriptor[],
): void {
  const violations: string[] = [];

  collectRuleSegmentViolations(
    frozenSystemRules,
    "Zone 1a",
    agentContext,
    violations,
  );
  if (zone1bPolicyRules !== undefined && zone1bPolicyRules.length > 0) {
    collectRuleSegmentViolations(
      zone1bPolicyRules,
      "Zone 1b",
      agentContext,
      violations,
    );
  }
  if (zone1aToolSchemas !== undefined && zone1aToolSchemas.length > 0) {
    const serializedTools = formatZone1aToolSchemas(zone1aToolSchemas);
    collectDynamicAndAgentLeakViolations(
      serializedTools,
      "Zone 1a tool schemas",
      agentContext,
      violations,
    );
  }

  if (violations.length > 0) {
    throw new ThreeZoneInvariantError(violations);
  }
}

/**
 * Formats optional per-agent identity context into a deterministic preamble block
 * suitable only for the ephemeral trailing user message.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param agentContext Optional peer-agent identity metadata.
 * @returns Deterministic multi-line `[Agent Context]` block, or `""` when empty.
 */
export function formatTrailingAgentContext(
  agentContext?: PeerAgentContext,
): string {
  if (agentContext === undefined) {
    return "";
  }
  const fields: ReadonlyArray<readonly [string, string | undefined]> = [
    ["agent_id", agentContext.agentId],
    ["role", agentContext.role],
    ["session_id", agentContext.sessionId],
    ["worktree", agentContext.worktree],
  ];
  const lines: string[] = [];
  for (const [key, value] of fields) {
    const trimmed = value?.trim();
    if (trimmed !== undefined && trimmed.length > 0) {
      lines.push(`${key}: ${trimmed}`);
    }
  }
  if (lines.length === 0) {
    return "";
  }
  return `[Agent Context]\n${lines.join("\n")}`;
}

function formatTrailingUserContent(
  userInput: string,
  zone2Snapshot: string,
  agentContext?: PeerAgentContext,
): string {
  const sections: string[] = [];
  if (userInput.length > 0) {
    sections.push(userInput);
  }
  const agentBlock = formatTrailingAgentContext(agentContext);
  if (agentBlock.length > 0) {
    sections.push(agentBlock);
  }
  if (zone2Snapshot.length > 0) {
    sections.push(`[Zone 2 Snapshot]\n${zone2Snapshot}`);
  }
  return sections.join("\n\n");
}

/**
 * Attaches provider-reported cache telemetry (`cachedTokens`, `cacheWriteTokens`,
 * and `cacheReadRatio`) onto a compiled Three-Zone context without altering Zone 1–3 bytes.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param compiled Compiled Three-Zone context.
 * @param telemetry Provider-reported cache counters.
 * @returns Updated `CompiledThreeZoneContext` carrying measured cache telemetry.
 */
export function attachThreeZoneCacheTelemetry(
  compiled: CompiledThreeZoneContext,
  telemetry: ThreeZoneCacheTelemetry,
): CompiledThreeZoneContext {
  const normalized = normalizeCacheTelemetry(telemetry);
  if (normalized === undefined) {
    return compiled;
  }
  return {
    ...compiled,
    cachedTokens: normalized.cachedTokens,
    cacheWriteTokens: normalized.cacheWriteTokens,
    cacheReadRatio: normalized.cacheReadRatio,
  };
}

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const CONTEXT_REF_THINKING_KEYS = new Set([
  "thinking",
  "reasoning",
  "reasoning_content",
  "reasoningContent",
]);

function hasThinkingProperties(entry: DialogueEntry): boolean {
  const record = entry as unknown as Record<string, unknown>;
  for (const key of CONTEXT_REF_THINKING_KEYS) {
    if (key in record) {
      return true;
    }
  }
  return false;
}

/**
 * Strips any provider `thinking` / `reasoning_content` / `reasoning` properties
 * or `<think>` tags from a `DialogueEntry` without mutating the input object.
 * Clean entries without reasoning artifacts are returned unchanged.
 *
 * Time Complexity: O(C), where C is content length.
 * Space Complexity: O(C) only when sanitization is required.
 *
 * @param entry Candidate Zone 3 dialogue entry.
 * @returns Sanitized `DialogueEntry` safe for Zone 3 and `ContextRef` persistence.
 */
export function sanitizeDialogueEntryForPersistence(
  entry: DialogueEntry,
): DialogueEntry {
  const dirtyProps = hasThinkingProperties(entry);
  const mayContainThinkTag = entry.content.toLowerCase().includes("<think");
  let cleanContent = entry.content;
  if (mayContainThinkTag || entry.role === "assistant") {
    const stripped = stripThinkingForPersistence(entry.content);
    cleanContent = stripped.cleanText;
  }

  let cleanPreview = entry.preview;
  if (
    cleanPreview !== undefined &&
    cleanPreview.toLowerCase().includes("<think")
  ) {
    cleanPreview = extractAndStripThinkingBlocks(cleanPreview).cleanText;
  }

  if (
    !dirtyProps &&
    cleanContent === entry.content &&
    cleanPreview === entry.preview
  ) {
    return entry;
  }

  return Object.freeze({
    id: entry.id,
    role: entry.role,
    content: cleanContent,
    ...(entry.important !== undefined ? { important: entry.important } : {}),
    ...(entry.toolName !== undefined ? { toolName: entry.toolName } : {}),
    ...(entry.callId !== undefined ? { callId: entry.callId } : {}),
    ...(entry.status !== undefined ? { status: entry.status } : {}),
    ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
    ...(entry.blobSha256 !== undefined ? { blobSha256: entry.blobSha256 } : {}),
    ...(entry.contentSha256 !== undefined
      ? { contentSha256: entry.contentSha256 }
      : {}),
    ...(entry.byteLength !== undefined ? { byteLength: entry.byteLength } : {}),
    ...(entry.truncated !== undefined ? { truncated: entry.truncated } : {}),
    ...(cleanPreview !== undefined ? { preview: cleanPreview } : {}),
    ...(entry.touchedPaths !== undefined
      ? { touchedPaths: entry.touchedPaths }
      : {}),
    ...(entry.producedCommits !== undefined
      ? { producedCommits: entry.producedCommits }
      : {}),
  });
}

function sortedUniqueBoundedStrings(
  values: Iterable<string>,
  maxItemBytes: number,
): string[] {
  const set = new Set<string>();
  for (const raw of values) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      continue;
    }
    set.add(truncateUtf8OnCharBoundary(trimmed, maxItemBytes));
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

function serializeContextRefPayload(
  payload: Omit<ContextRef, "byteLength" | "refJson">,
): string {
  return JSON.stringify(payload);
}

function fitStringWithinJsonCap(
  basePayload: Omit<ContextRef, "byteLength" | "refJson">,
  rawSummary: string,
  maxBytes: number,
): string {
  if (rawSummary.length === 0) {
    return "";
  }
  const fullTrial = serializeContextRefPayload({
    ...basePayload,
    summary: rawSummary,
  });
  if (utf8ByteLength(fullTrial) <= maxBytes) {
    return rawSummary;
  }

  const codePoints = Array.from(rawSummary);
  let low = 0;
  let high = codePoints.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const trialSummary = codePoints.slice(0, mid).join("");
    const trialJson = serializeContextRefPayload({
      ...basePayload,
      summary: trialSummary,
    });
    if (utf8ByteLength(trialJson) <= maxBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return codePoints.slice(0, low).join("");
}

/**
 * Builds a deterministic, strictly bounded (`<= 12 KiB`) `ContextRef` summarizing
 * a whole-span head truncation event, touched document/tool identifiers, spilled
 * `blobSha256` pointers, and optional commit/session metadata. Never includes
 * provider `thinking` or `reasoning` traces.
 *
 * Time Complexity: O(T log T + M), where T is truncated entries and M is summary length.
 * Space Complexity: O(T) bounded strictly to `<= 12 KiB` serialized JSON.
 *
 * @param input Truncated head entries and optional prior `ContextRef` / session metadata.
 * @returns Deterministic `ContextRef` guaranteed to satisfy `byteLength <= 12288`.
 * @throws {Error} If `truncatedHeadEntries` is empty and no `priorContextRef` is provided.
 */
export function buildContextRef(input: BuildContextRefInput): ContextRef {
  if (input.truncatedHeadEntries.length === 0) {
    if (input.priorContextRef !== undefined) {
      return input.priorContextRef;
    }
    throw new Error(
      "buildContextRef requires at least one truncated head entry.",
    );
  }

  const effectiveMaxBytes = Math.min(
    MAX_CONTEXT_REF_BYTES,
    Math.max(256, Math.floor(input.maxBytes ?? MAX_CONTEXT_REF_BYTES)),
  );

  const cleanEntries = input.truncatedHeadEntries.map((entry) =>
    sanitizeDialogueEntryForPersistence(entry),
  );
  const prior = input.priorContextRef;

  const collected = collectSpanMetadata(cleanEntries, prior, {
    commitIds: input.commitIds,
    touchedDocs: input.touchedDocs,
  });

  const firstEntry = cleanEntries[0]!;
  const lastEntry = cleanEntries[cleanEntries.length - 1]!;
  const fromEntryId = truncateUtf8OnCharBoundary(
    prior?.span.fromEntryId ?? firstEntry.id,
    128,
  );
  const toEntryId = truncateUtf8OnCharBoundary(lastEntry.id, 128);
  const truncatedCount =
    (prior?.span.truncatedCount ?? 0) + cleanEntries.length;
  const freedBytes = (prior?.span.freedBytes ?? 0) + collected.deltaFreedBytes;

  const sessionId =
    input.sessionId !== undefined && input.sessionId.trim().length > 0
      ? truncateUtf8OnCharBoundary(input.sessionId.trim(), 128)
      : prior?.sessionId;
  const zone1Sha256 =
    input.zone1Sha256 !== undefined && input.zone1Sha256.trim().length > 0
      ? truncateUtf8OnCharBoundary(input.zone1Sha256.trim(), 64)
      : prior?.zone1Sha256;

  let basePayload: Omit<ContextRef, "byteLength" | "refJson"> = {
    version: 1,
    kind: "head-truncation",
    spanSha256: collected.spanSha256,
    span: {
      fromEntryId,
      toEntryId,
      truncatedCount,
      freedBytes,
      roleCounts: collected.roleCounts,
    },
    toolNames: [],
    touchedDocs: [],
    blobSha256s: [],
    commitIds: [],
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(zone1Sha256 !== undefined ? { zone1Sha256 } : {}),
    summary: "",
  };

  if (
    utf8ByteLength(serializeContextRefPayload(basePayload)) > effectiveMaxBytes
  ) {
    basePayload = {
      version: 1,
      kind: "head-truncation",
      spanSha256: collected.spanSha256,
      span: {
        fromEntryId: truncateUtf8OnCharBoundary(fromEntryId, 32),
        toEntryId: truncateUtf8OnCharBoundary(toEntryId, 32),
        truncatedCount,
        freedBytes,
        roleCounts: collected.roleCounts,
      },
      toolNames: [],
      touchedDocs: [],
      blobSha256s: [],
      commitIds: [],
      summary: "",
    };
  }

  return finalizeBoundedContextRef(
    basePayload,
    {
      blobSha256s: collected.allBlobs,
      toolNames: collected.allTools,
      touchedDocs: collected.allDocs,
      commitIds: collected.allCommits,
    },
    collected.snippetLines.join("\n"),
    effectiveMaxBytes,
  );
}

const HANDOFF_SECRET_HEADER_RE =
  /\b(authorization|proxy-authorization|x-api-key|api-key|x-goog-api-key|x-auth-token|x-access-token|cookie|set-cookie|api_key|apiKey|access_token|refresh_token|client_secret|password|passwd|secret|token)\s*([:=])\s*(?:"[^"]*"|'[^']*'|`[^`]*`|(?:Bearer|Basic|Token)\s+[^\s,;'"|]+|[^\s,;'"|]+)/gi;
const HANDOFF_BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi;
const HANDOFF_PROVIDER_KEY_RE =
  /(?<![A-Za-z0-9])(?:(?:sk|pk|rk)-[A-Za-z0-9._-]{8,}|(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{10,}|AIza[0-9A-Za-z_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g;
const HANDOFF_JWT_RE =
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;

function scrubUrlUserinfoLinear(text: string): string {
  let cursor = 0;
  let result = "";
  while (cursor < text.length) {
    const sepIdx = text.indexOf("://", cursor);
    if (sepIdx === -1) {
      result += text.slice(cursor);
      break;
    }
    let schemeStart = sepIdx;
    while (schemeStart > cursor) {
      const code = text.charCodeAt(schemeStart - 1);
      const valid =
        (code >= 97 && code <= 122) ||
        (code >= 65 && code <= 90) ||
        (code >= 48 && code <= 57) ||
        code === 43 ||
        code === 45 ||
        code === 46;
      if (!valid) {
        break;
      }
      schemeStart -= 1;
    }
    const firstCode = schemeStart < sepIdx ? text.charCodeAt(schemeStart) : 0;
    const hasAlphaStart =
      (firstCode >= 97 && firstCode <= 122) ||
      (firstCode >= 65 && firstCode <= 90);
    const authorityStart = sepIdx + 3;
    if (!hasAlphaStart) {
      result += text.slice(cursor, authorityStart);
      cursor = authorityStart;
      continue;
    }
    let scan = authorityStart;
    let atIdx = -1;
    while (scan < text.length) {
      const ch = text[scan]!;
      if (
        ch === "/" ||
        ch === '"' ||
        ch === "'" ||
        ch === "<" ||
        ch === ">" ||
        /\s/.test(ch)
      ) {
        break;
      }
      if (ch === "@") {
        atIdx = scan;
      }
      scan += 1;
    }
    if (atIdx > authorityStart) {
      result += `${text.slice(cursor, authorityStart)}[REDACTED]@`;
      cursor = atIdx + 1;
    } else {
      result += text.slice(cursor, authorityStart);
      cursor = authorityStart;
    }
  }
  return result;
}

/**
 * Scrubs `<think>` blocks, URL userinfo, PEM private keys, API keys, bearer
 * tokens, and JWTs from context or preview text per KVCS K-10.
 *
 * Time Complexity: O(N), where N is text length.
 * Space Complexity: O(N).
 *
 * @param text Raw context or prompt preview text.
 * @param extraRedactor Optional caller-supplied redaction pass (for example known secrets).
 * @returns K-10 sanitized string.
 */
export function scrubContextTextK10(
  text: string,
  extraRedactor?: (raw: string) => string,
): string {
  const cleanThinking = extractAndStripThinkingBlocks(text).cleanText;
  let output =
    extraRedactor !== undefined ? extraRedactor(cleanThinking) : cleanThinking;
  output = scrubUrlUserinfoLinear(output);
  // Linear PEM private key scrub
  const beginMarker = "-----BEGIN ";
  const endMarker = "-----END ";
  let cursor = 0;
  let pemScrubbed = "";
  while (cursor < output.length) {
    const startIdx = output.indexOf(beginMarker, cursor);
    if (startIdx === -1) {
      pemScrubbed += output.slice(cursor);
      break;
    }
    const keyHeader = output.indexOf("PRIVATE KEY-----", startIdx);
    const endIdx = keyHeader === -1 ? -1 : output.indexOf(endMarker, keyHeader);
    const endClose =
      endIdx === -1 ? -1 : output.indexOf("-----", endIdx + endMarker.length);
    if (keyHeader === -1 || endIdx === -1 || endClose === -1) {
      pemScrubbed += output.slice(cursor);
      break;
    }
    pemScrubbed += `${output.slice(cursor, startIdx)}[REDACTED_PRIVATE_KEY]`;
    cursor = endClose + 5;
  }
  output = pemScrubbed
    .replace(
      HANDOFF_SECRET_HEADER_RE,
      (_m, keyName: string, sep: string) =>
        `${keyName}${sep === ":" ? ": " : "="}[REDACTED]`,
    )
    .replace(HANDOFF_BEARER_RE, (_m, scheme: string) => `${scheme} [REDACTED]`)
    .replace(HANDOFF_PROVIDER_KEY_RE, "[REDACTED]")
    .replace(HANDOFF_JWT_RE, "[REDACTED]");
  return output;
}

function collectSpanMetadata(
  cleanEntries: readonly DialogueEntry[],
  prior: ContextRef | undefined,
  extra: {
    readonly commitIds?: readonly string[];
    readonly touchedDocs?: readonly string[];
    readonly redact?: (text: string) => string;
  },
): {
  readonly spanSha256: string;
  readonly roleCounts: ContextRefTurnRange["roleCounts"];
  readonly deltaFreedBytes: number;
  readonly allBlobs: string[];
  readonly allTools: string[];
  readonly allDocs: string[];
  readonly allCommits: string[];
  readonly snippetLines: string[];
} {
  const applyRedact = (s: string): string =>
    extra.redact !== undefined ? extra.redact(s) : s;
  const toolSet = new Set<string>(prior?.toolNames ?? []);
  const docSet = new Set<string>([
    ...(prior?.touchedDocs ?? []),
    ...(extra.touchedDocs ?? []).map(applyRedact),
  ]);
  const blobSet = new Set<string>(prior?.blobSha256s ?? []);
  const commitSet = new Set<string>([
    ...(prior?.commitIds ?? []),
    ...(extra.commitIds ?? []),
  ]);

  let userCount = prior?.span.roleCounts.user ?? 0;
  let assistantCount = prior?.span.roleCounts.assistant ?? 0;
  let toolCount = prior?.span.roleCounts.tool ?? 0;
  let deltaFreedBytes = 0;

  const hasher = createHash("sha256");
  if (prior !== undefined) {
    hasher.update(prior.spanSha256, "utf8");
    hasher.update("\n", "utf8");
  }

  const snippetLines: string[] = [];
  if (prior !== undefined && prior.summary.length > 0) {
    snippetLines.push(applyRedact(prior.summary));
  }

  for (const entry of cleanEntries) {
    const safeContent = applyRedact(entry.content);
    deltaFreedBytes += byteLen(entry.role) + byteLen(safeContent) + 4;
    if (entry.role === "user") {
      userCount += 1;
    } else if (entry.role === "assistant") {
      assistantCount += 1;
    } else {
      toolCount += 1;
    }

    if (entry.toolName !== undefined && entry.toolName.trim().length > 0) {
      toolSet.add(entry.toolName.trim());
    }
    if (entry.touchedPaths !== undefined) {
      for (const path of entry.touchedPaths) {
        docSet.add(applyRedact(path));
      }
    }
    if (entry.producedCommits !== undefined) {
      for (const commitId of entry.producedCommits) {
        commitSet.add(commitId);
      }
    }
    if (
      entry.blobSha256 !== undefined &&
      SHA256_HEX_PATTERN.test(entry.blobSha256.toLowerCase())
    ) {
      blobSet.add(entry.blobSha256.toLowerCase());
    }

    const structured = parseStructuredObservation(safeContent);
    if (structured !== undefined) {
      if (
        structured.toolName !== undefined &&
        structured.toolName.trim().length > 0
      ) {
        toolSet.add(structured.toolName.trim());
      }
      if (
        structured.blobSha256 !== undefined &&
        SHA256_HEX_PATTERN.test(structured.blobSha256.toLowerCase())
      ) {
        blobSet.add(structured.blobSha256.toLowerCase());
      }
      const label = structured.toolName ?? entry.id;
      const previewExcerpt = truncateUtf8OnCharBoundary(
        applyRedact(
          extractAndStripThinkingBlocks(structured.preview)
            .cleanText.replace(/\s+/g, " ")
            .trim(),
        ),
        120,
      );
      const refTag =
        structured.blobSha256 !== undefined
          ? `blob:${structured.blobSha256.slice(0, 12)}`
          : `sha256:${structured.digestSha256.slice(0, 12)}`;
      snippetLines.push(
        previewExcerpt.length > 0
          ? `${entry.role}[${label}] (${refTag}): ${previewExcerpt}`
          : `${entry.role}[${label}] (${refTag}, ${structured.byteLength}B)`,
      );
    } else {
      const compactBody = truncateUtf8OnCharBoundary(
        applyRedact(
          extractAndStripThinkingBlocks(safeContent)
            .cleanText.replace(/\s+/g, " ")
            .trim(),
        ),
        140,
      );
      const label = entry.toolName ?? entry.id;
      if (compactBody.length > 0) {
        snippetLines.push(`${entry.role}[${label}]: ${compactBody}`);
      }
    }

    hasher.update(entry.id, "utf8");
    hasher.update("\0", "utf8");
    hasher.update(entry.role, "utf8");
    hasher.update("\0", "utf8");
    hasher.update(safeContent, "utf8");
    hasher.update("\0", "utf8");
    hasher.update(entry.blobSha256 ?? "", "utf8");
    hasher.update("\n", "utf8");
  }

  return {
    spanSha256: hasher.digest("hex"),
    roleCounts: {
      user: userCount,
      assistant: assistantCount,
      tool: toolCount,
    },
    deltaFreedBytes,
    allBlobs: sortedUniqueBoundedStrings(blobSet, 64),
    allTools: sortedUniqueBoundedStrings(toolSet, 128),
    allDocs: sortedUniqueBoundedStrings(docSet, 256),
    allCommits: sortedUniqueBoundedStrings(commitSet, 128),
    snippetLines,
  };
}

function packContextRefArray(
  current: Omit<ContextRef, "byteLength" | "refJson">,
  field:
    | "blobSha256s"
    | "toolNames"
    | "touchedDocs"
    | "commitIds"
    | "docIds"
    | "decisions",
  candidates: readonly string[],
  budgetLimit: number,
): Omit<ContextRef, "byteLength" | "refJson"> {
  if (candidates.length === 0) {
    return current;
  }
  const accepted: string[] = [];
  for (const item of candidates) {
    const trial = {
      ...current,
      [field]: [...accepted, item],
    };
    if (utf8ByteLength(serializeContextRefPayload(trial)) > budgetLimit) {
      break;
    }
    accepted.push(item);
  }
  return {
    ...current,
    [field]: accepted,
  };
}

function finalizeBoundedContextRef(
  basePayload: Omit<ContextRef, "byteLength" | "refJson">,
  arrays: {
    readonly blobSha256s: readonly string[];
    readonly toolNames: readonly string[];
    readonly touchedDocs: readonly string[];
    readonly commitIds: readonly string[];
    readonly docIds?: readonly string[];
    readonly decisions?: readonly string[];
  },
  rawSummary: string,
  effectiveMaxBytes: number,
): ContextRef {
  const summaryReserveBytes =
    effectiveMaxBytes >= 4096 ? 2048 : Math.floor(effectiveMaxBytes / 4);
  const pointerBudgetBytes = Math.max(
    utf8ByteLength(serializeContextRefPayload(basePayload)),
    effectiveMaxBytes - summaryReserveBytes,
  );

  let packed = packContextRefArray(
    basePayload,
    "blobSha256s",
    arrays.blobSha256s,
    pointerBudgetBytes,
  );
  packed = packContextRefArray(
    packed,
    "toolNames",
    arrays.toolNames,
    pointerBudgetBytes,
  );
  packed = packContextRefArray(
    packed,
    "touchedDocs",
    arrays.touchedDocs,
    pointerBudgetBytes,
  );
  packed = packContextRefArray(
    packed,
    "commitIds",
    arrays.commitIds,
    pointerBudgetBytes,
  );
  if (arrays.docIds !== undefined && arrays.docIds.length > 0) {
    packed = packContextRefArray(
      packed,
      "docIds",
      arrays.docIds,
      pointerBudgetBytes,
    );
  }
  if (arrays.decisions !== undefined && arrays.decisions.length > 0) {
    packed = packContextRefArray(
      packed,
      "decisions",
      arrays.decisions,
      pointerBudgetBytes,
    );
  }

  const boundedSummary = fitStringWithinJsonCap(
    packed,
    rawSummary,
    effectiveMaxBytes,
  );
  const finalPayload: Omit<ContextRef, "byteLength" | "refJson"> = {
    ...packed,
    summary: boundedSummary,
  };
  const refJson = serializeContextRefPayload(finalPayload);
  const byteLength = utf8ByteLength(refJson);

  return Object.freeze({
    ...finalPayload,
    byteLength,
    refJson,
  });
}

/**
 * Formats the complete, K-10 redacted canonical handoff transcript payload used
 * to compute deterministic handoff digests and spill overflow context into
 * `VaultBlobStore` when mid-session history exceeds the `12 KiB` `ContextRef` cap.
 *
 * Time Complexity: O(T + D + O), over turns, decisions, and tool outcomes.
 * Space Complexity: O(N) in total redacted transcript bytes.
 *
 * @param input Runtime switch handoff context fields.
 * @returns K-10 redacted canonical UTF-8 handoff document without `<think>` traces.
 */
export function formatRuntimeHandoffOverflowPayload(
  input: BuildRuntimeHandoffContextRefInput,
): string {
  const redact = (text: string): string =>
    scrubContextTextK10(text, input.redactText);
  const sections: string[] = [
    `[Kveria Runtime Handoff] session=${redact(input.sessionId)} from=${redact(input.fromRuntime)} to=${redact(input.toRuntime)}`,
  ];

  const commits = sortedUniqueBoundedStrings(input.commitIds ?? [], 128);
  if (commits.length > 0) {
    sections.push(`Commits: ${commits.join(", ")}`);
  }
  const docIds = sortedUniqueBoundedStrings(input.docIds ?? [], 128);
  if (docIds.length > 0) {
    sections.push(`DocIDs: ${docIds.join(", ")}`);
  }
  const touchedDocs = sortedUniqueBoundedStrings(
    (input.touchedDocs ?? []).map(redact),
    256,
  );
  if (touchedDocs.length > 0) {
    sections.push(`TouchedDocs: ${touchedDocs.join(", ")}`);
  }
  if (input.decisions !== undefined && input.decisions.length > 0) {
    sections.push("Decisions:");
    for (const dec of input.decisions) {
      const clean = redact(dec).replace(/\s+/g, " ").trim();
      if (clean.length > 0) {
        sections.push(`- ${clean}`);
      }
    }
  }
  if (input.toolOutcomes !== undefined && input.toolOutcomes.length > 0) {
    sections.push("Tool Outcomes:");
    for (const outcome of input.toolOutcomes) {
      const name = redact(outcome.toolName).trim();
      const status = redact(outcome.status).trim();
      const summary =
        outcome.summary !== undefined
          ? redact(outcome.summary).replace(/\s+/g, " ").trim()
          : "";
      sections.push(
        summary.length > 0
          ? `- ${name} [${status}]: ${summary}`
          : `- ${name} [${status}]`,
      );
    }
  }
  if (input.entries.length > 0) {
    sections.push("Prior Turns:");
    for (const entry of input.entries) {
      const sanitized = sanitizeDialogueEntryForPersistence(entry);
      const cleanBody = redact(sanitized.content).replace(/\s+/g, " ").trim();
      const blobTag =
        sanitized.blobSha256 !== undefined
          ? ` (blob:${sanitized.blobSha256})`
          : "";
      sections.push(
        `- ${sanitized.role}[${sanitized.id}]${blobTag}: ${cleanBody}`,
      );
    }
  }

  return sections.join("\n");
}

/**
 * Builds a deterministic, strictly bounded (`<= 12 KiB`) `ContextRef` with
 * `kind: "runtime-handoff"` when switching runtimes mid-session (`builtin -> acp`,
 * `acp -> builtin`, or launching ACP on an existing session). Summarizes prior
 * turns, key `producedCommits[]` / `docIds` / `decisions`, redacted tool
 * outcomes, and any `VaultBlobStore` `overflowBlob` pointer (`sha256`,
 * `byteSize`, `blobId`).
 *
 * Time Complexity: O(T log T + M), where T is entries and M is bounded summary length.
 * Space Complexity: O(T) bounded strictly to `<= 12 KiB` serialized JSON.
 *
 * @param input Runtime handoff inputs, redacted outcomes, commits, docIds, and optional overflow pointer.
 * @returns Deterministic `ContextRef` guaranteed to satisfy `byteLength <= 12288`.
 */
export function buildRuntimeHandoffContextRef(
  input: BuildRuntimeHandoffContextRefInput,
): ContextRef {
  const effectiveMaxBytes = Math.min(
    MAX_CONTEXT_REF_BYTES,
    Math.max(256, Math.floor(input.maxBytes ?? MAX_CONTEXT_REF_BYTES)),
  );
  const redact = (text: string): string =>
    scrubContextTextK10(text, input.redactText);

  const cleanEntries = input.entries.map((entry) =>
    sanitizeDialogueEntryForPersistence(entry),
  );
  const collected = collectSpanMetadata(cleanEntries, input.priorContextRef, {
    commitIds: input.commitIds,
    touchedDocs: input.touchedDocs,
    redact,
  });

  const toolSet = new Set<string>(collected.allTools);
  const outcomeLines: string[] = [];
  for (const outcome of input.toolOutcomes ?? []) {
    const toolName = redact(outcome.toolName).trim();
    const status = redact(outcome.status).trim();
    if (toolName.length > 0) {
      toolSet.add(toolName);
    }
    const detail =
      outcome.summary !== undefined
        ? truncateUtf8OnCharBoundary(
            redact(outcome.summary).replace(/\s+/g, " ").trim(),
            120,
          )
        : "";
    outcomeLines.push(
      detail.length > 0
        ? `tool[${toolName}:${status}]: ${detail}`
        : `tool[${toolName}:${status}]`,
    );
  }

  const normalizedDecisions = sortedUniqueBoundedStrings(
    (input.decisions ?? []).map((d) => redact(d).replace(/\s+/g, " ").trim()),
    200,
  );
  const normalizedDocIds = sortedUniqueBoundedStrings(
    [
      ...(input.priorContextRef?.docIds ?? []),
      ...(input.docIds ?? []).map((id) => redact(id).trim()),
    ],
    128,
  );

  const blobSet = new Set<string>(collected.allBlobs);
  let overflowBlob: ContextRefOverflowBlob | undefined;
  if (input.overflowBlob !== undefined) {
    const normalizedSha = input.overflowBlob.sha256.toLowerCase();
    const normalizedBlobId = input.overflowBlob.blobId.toLowerCase();
    overflowBlob = {
      blobId: normalizedBlobId,
      sha256: normalizedSha,
      byteSize: Math.max(0, Math.floor(input.overflowBlob.byteSize)),
    };
    if (SHA256_HEX_PATTERN.test(normalizedSha)) {
      blobSet.add(normalizedSha);
    }
  }

  const firstId = cleanEntries[0]?.id ?? "empty";
  const lastId = cleanEntries.at(-1)?.id ?? firstId;
  const fromEntryId = truncateUtf8OnCharBoundary(
    input.priorContextRef?.span.fromEntryId ?? firstId,
    128,
  );
  const toEntryId = truncateUtf8OnCharBoundary(lastId, 128);
  const truncatedCount =
    (input.priorContextRef?.span.truncatedCount ?? 0) + cleanEntries.length;
  const sessionId = truncateUtf8OnCharBoundary(
    redact(input.sessionId.trim()),
    128,
  );
  const fromRuntime = truncateUtf8OnCharBoundary(
    redact(input.fromRuntime.trim()),
    64,
  );
  const toRuntime = truncateUtf8OnCharBoundary(
    redact(input.toRuntime.trim()),
    64,
  );
  const zone1Sha256 =
    input.zone1Sha256 !== undefined && input.zone1Sha256.trim().length > 0
      ? truncateUtf8OnCharBoundary(input.zone1Sha256.trim(), 64)
      : input.priorContextRef?.zone1Sha256;

  // Deterministic digest folds runtime switch metadata + entries + outcomes.
  const handoffHasher = createHash("sha256");
  handoffHasher.update(collected.spanSha256, "utf8");
  handoffHasher.update(`\n${fromRuntime}->${toRuntime}\n`, "utf8");
  if (overflowBlob !== undefined) {
    handoffHasher.update(
      `${overflowBlob.sha256}:${overflowBlob.byteSize}\n`,
      "utf8",
    );
  }
  const spanSha256 = handoffHasher.digest("hex");

  const summaryParts: string[] = [
    `Handoff ${fromRuntime} -> ${toRuntime}`,
    ...normalizedDecisions.map((d) => `decision: ${d}`),
    ...outcomeLines,
    ...collected.snippetLines,
  ];
  const rawSummary = summaryParts.join("\n");

  let basePayload: Omit<ContextRef, "byteLength" | "refJson"> = {
    version: 1,
    kind: "runtime-handoff",
    spanSha256,
    span: {
      fromEntryId,
      toEntryId,
      truncatedCount,
      freedBytes: collected.deltaFreedBytes,
      roleCounts: collected.roleCounts,
    },
    toolNames: [],
    touchedDocs: [],
    blobSha256s: [],
    commitIds: [],
    ...(normalizedDocIds.length > 0 ? { docIds: [] } : {}),
    ...(normalizedDecisions.length > 0 ? { decisions: [] } : {}),
    fromRuntime,
    toRuntime,
    ...(overflowBlob !== undefined ? { overflowBlob } : {}),
    ...(sessionId.length > 0 ? { sessionId } : {}),
    ...(zone1Sha256 !== undefined ? { zone1Sha256 } : {}),
    summary: "",
  };

  if (
    utf8ByteLength(serializeContextRefPayload(basePayload)) > effectiveMaxBytes
  ) {
    basePayload = {
      version: 1,
      kind: "runtime-handoff",
      spanSha256,
      span: {
        fromEntryId: truncateUtf8OnCharBoundary(fromEntryId, 32),
        toEntryId: truncateUtf8OnCharBoundary(toEntryId, 32),
        truncatedCount,
        freedBytes: collected.deltaFreedBytes,
        roleCounts: collected.roleCounts,
      },
      toolNames: [],
      touchedDocs: [],
      blobSha256s: [],
      commitIds: [],
      fromRuntime,
      toRuntime,
      ...(overflowBlob !== undefined ? { overflowBlob } : {}),
      summary: "",
    };
  }

  return finalizeBoundedContextRef(
    basePayload,
    {
      blobSha256s: sortedUniqueBoundedStrings(blobSet, 64),
      toolNames: sortedUniqueBoundedStrings(toolSet, 128),
      touchedDocs: collected.allDocs,
      commitIds: collected.allCommits,
      docIds: normalizedDocIds,
      decisions: normalizedDecisions,
    },
    rawSummary,
    effectiveMaxBytes,
  );
}

/**
 * Persists a `ContextRef` pointer and `CompactionLog` telemetry row into an
 * attached Vault-scoped `HarnessDatabase` with safe foreign-key resolution.
 *
 * Time Complexity: O(1) SQLite writes.
 * Space Complexity: O(1).
 *
 * @param input `HarnessDatabase`, session/turn IDs, emitted `ContextRef`, and zone byte counts.
 * @returns Persisted `ContextRefRecord` and `CompactionLogRecord`.
 */
export function persistCompactionToHarness(
  input: PersistCompactionStateInput,
): PersistedCompactionState {
  const { harnessDatabase, sessionId, turnId, contextRef } = input;
  const seed =
    input.recordIdSeed ?? `${turnId}-${contextRef.spanSha256.slice(0, 12)}`;
  const contextRefRecord = harnessDatabase.recordContextRef({
    id: `cref-${seed}`,
    sessionId,
    turnId,
    kind: contextRef.kind,
    refJson: contextRef.refJson,
    byteLength: contextRef.byteLength,
    blobSha256: null,
  });

  const droppedFromTurnId =
    input.droppedFromTurnId !== undefined &&
    input.droppedFromTurnId !== null &&
    harnessDatabase.getTurn(input.droppedFromTurnId) !== undefined
      ? input.droppedFromTurnId
      : null;
  const droppedToTurnId =
    input.droppedToTurnId !== undefined &&
    input.droppedToTurnId !== null &&
    harnessDatabase.getTurn(input.droppedToTurnId) !== undefined
      ? input.droppedToTurnId
      : null;

  const compactionAction = input.compactionAction ?? "truncate";
  const spilledBlobCount = input.spilledBlobCount ?? 0;
  const bytesAfter = input.bytesAfter ?? input.zone3Bytes;
  const bytesBefore =
    input.bytesBefore ?? input.zone3Bytes + contextRef.span.freedBytes;

  const compactionLogRecord = harnessDatabase.recordCompactionLog({
    id: `clog-${seed}`,
    sessionId,
    turnId,
    droppedFromTurnId,
    droppedToTurnId,
    freedBytes: contextRef.span.freedBytes,
    summaryBlobSha256: null,
    zone1Bytes: input.zone1Bytes,
    zone2Bytes: input.zone2Bytes,
    zone3Bytes: input.zone3Bytes,
    cachedTokens: input.cachedTokens ?? null,
    compactionAction,
    spilledBlobCount,
    bytesBefore,
    bytesAfter,
  });

  return {
    contextRefRecord,
    compactionLogRecord,
  };
}

/**
 * Compacts Zone 3 dialogue strictly via whole-span head truncation when total UTF-8
 * bytes exceed `budgetBytes`. Never mutates surviving tool or dialogue entries in place,
 * keeping retained historical prefixes byte-identical for provider KV-cache reuse, and
 * emits a deterministic `<= 12 KiB` `ContextRef` summarizing any dropped head span.
 *
 * Time Complexity: O(N + T log T), where N is entries count and T is truncated entries.
 * Space Complexity: O(N) for the sliced output, truncated head list, and bounded `ContextRef`.
 *
 * @param entries Ordered append-only dialogue turns.
 * @param budgetBytes Maximum UTF-8 byte budget allocated to Zone 3.
 * @param options Optional session/Zone 1 metadata and prior `ContextRef` chaining options.
 * @returns Surviving unmutated tail entries, dropped head span, freed bytes, and optional `ContextRef`.
 */
export function compactDialogueZone(
  entries: readonly DialogueEntry[],
  budgetBytes: number,
  options?: DialogueCompactionOptions,
): DialogueCompactionResult {
  const sanitizedEntries = entries.map((entry) =>
    sanitizeDialogueEntryForPersistence(entry),
  );
  const safeBudget = Math.max(64, budgetBytes);
  const entrySizes = sanitizedEntries.map(
    (entry) => byteLen(entry.role) + byteLen(entry.content) + 4,
  );
  let totalBytes = 0;
  for (const size of entrySizes) {
    totalBytes += size;
  }

  if (totalBytes <= safeBudget) {
    return {
      entries: [...sanitizedEntries],
      tier: 0,
      compactionStrategy: "none",
      truncatedHeadEntries: [],
      truncatedCount: 0,
      totalBytes,
      freedBytes: 0,
    };
  }

  const initialBytes = totalBytes;
  let startIndex = 0;
  while (startIndex < sanitizedEntries.length && totalBytes > safeBudget) {
    totalBytes -= entrySizes[startIndex] ?? 0;
    startIndex += 1;
  }

  // Never leave an orphaned trailing `tool` message detached from its originating turn.
  while (
    startIndex < sanitizedEntries.length &&
    sanitizedEntries[startIndex]?.role === "tool"
  ) {
    totalBytes -= entrySizes[startIndex] ?? 0;
    startIndex += 1;
  }

  const kept = sanitizedEntries.slice(startIndex);
  const truncatedHeadEntries = sanitizedEntries.slice(0, startIndex);
  const freedBytes = Math.max(0, initialBytes - totalBytes);
  const contextRef =
    truncatedHeadEntries.length > 0
      ? buildContextRef({
          truncatedHeadEntries,
          priorContextRef: options?.priorContextRef,
          sessionId: options?.sessionId,
          zone1Sha256: options?.zone1Sha256,
          commitIds: options?.commitIds,
          touchedDocs: options?.touchedDocs,
          maxBytes: options?.maxContextRefBytes,
        })
      : undefined;

  return {
    entries: kept,
    tier: 1,
    compactionStrategy: "head-truncation",
    truncatedHeadEntries,
    truncatedCount: truncatedHeadEntries.length,
    totalBytes,
    freedBytes,
    contextRef,
  };
}

/**
 * Compiles prompt state into Wheel-TS Three Zones for KV prefix cache reuse,
 * partitioning Zone 1 into static Zone 1a (protocol + deterministic tool schemas)
 * followed by versioned Zone 1b (policy rules) so policy updates preserve the
 * cached Zone 1a prefix bytes. Both Zone 1a and Zone 1b are validated to remain
 * strictly peer-invariant.
 *
 * Time Complexity: O(R + S log S + F log F + N), linear in rules and dialogue,
 * log-linear in tool schemas and Zone 2 facts.
 * Space Complexity: O(R + S + F + N).
 *
 * @param input Three-Zone compilation inputs, Zone 3 budget, and optional trailing peer context.
 * @returns Deterministic Three-Zone prompt assembly with Zone 1a/1b split metadata.
 * @throws {ThreeZoneInvariantError} If Zone 1a or Zone 1b embed per-agent or wall-clock state.
 */
export function compileThreeZoneContext(
  input: ThreeZoneCompileInput,
): CompiledThreeZoneContext {
  const zone1aRules =
    input.zone1aProtocolRules ?? input.frozenSystemRules ?? [];
  const zone1bRules = input.zone1bPolicyRules ?? [];

  validateZone1PeerInvariance(
    zone1aRules,
    input.agentContext,
    zone1bRules,
    input.zone1aToolSchemas,
  );

  const toolSchemasBlock = formatZone1aToolSchemas(input.zone1aToolSchemas);
  const zone1aParts = [...zone1aRules];
  if (toolSchemasBlock.length > 0) {
    zone1aParts.push(toolSchemasBlock);
  }
  const zone1aProtocolPrefix = zone1aParts.join("\n");
  const zone1aSha256 = createHash("sha256")
    .update(zone1aProtocolPrefix, "utf8")
    .digest("hex");
  const zone1aByteLength = byteLen(zone1aProtocolPrefix);

  const zone1bPolicyPrefix = zone1bRules.join("\n");
  const zone1bSha256 = createHash("sha256")
    .update(zone1bPolicyPrefix, "utf8")
    .digest("hex");
  const zone1bByteLength = byteLen(zone1bPolicyPrefix);
  const zone1bRevisionSha256 =
    input.zone1bRevisionSha256 ??
    (input.zone1bPolicyRules !== undefined ? zone1bSha256 : undefined);

  const zone1Segments: string[] = [];
  if (zone1aProtocolPrefix.length > 0) {
    zone1Segments.push(zone1aProtocolPrefix);
  }
  if (zone1bPolicyPrefix.length > 0) {
    zone1Segments.push(zone1bPolicyPrefix);
  }
  const zone1FrozenSystemPrefix = zone1Segments.join("\n");
  const zone1Sha256 = createHash("sha256")
    .update(zone1FrozenSystemPrefix, "utf8")
    .digest("hex");
  const zone1ByteLength = byteLen(zone1FrozenSystemPrefix);

  const sortedFacts = [...input.semiStaticFacts].sort((a, b) =>
    a.key.localeCompare(b.key),
  );
  const zone2SemiStaticSnapshot = sortedFacts
    .map((fact) => `${fact.key}: ${fact.value}`)
    .join("\n");

  const compacted = compactDialogueZone(
    input.dialogue,
    input.dialogueBudgetBytes,
    {
      sessionId: input.sessionId ?? input.agentContext?.sessionId,
      zone1Sha256,
      priorContextRef: input.priorContextRef,
      maxContextRefBytes: input.maxContextRefBytes,
      commitIds: input.commitIds,
      touchedDocs: input.touchedDocs,
    },
  );

  const activeContextRef = compacted.contextRef ?? input.priorContextRef;

  const normalizedTelemetry = normalizeCacheTelemetry(
    input.observedCacheTelemetry,
  );

  return {
    zone1aProtocolPrefix,
    zone1aSha256,
    zone1aByteLength,
    zone1bPolicyPrefix,
    zone1bSha256,
    zone1bByteLength,
    ...(zone1bRevisionSha256 !== undefined ? { zone1bRevisionSha256 } : {}),
    zone1FrozenSystemPrefix,
    zone1Sha256,
    zone1ByteLength,
    zone2SemiStaticSnapshot,
    zone2ByteLength: byteLen(zone2SemiStaticSnapshot),
    zone3AppendOnlyDialogue: compacted.entries,
    appliedCompactionTier: compacted.tier,
    compactionStrategy: compacted.compactionStrategy,
    truncatedHeadCount: compacted.truncatedCount,
    truncatedHeadEntries:
      compacted.truncatedHeadEntries.length > 0
        ? compacted.truncatedHeadEntries
        : undefined,
    freedZone3Bytes:
      compacted.freedBytes > 0 ? compacted.freedBytes : undefined,
    contextRef: activeContextRef,
    totalZone3Bytes: compacted.totalBytes,
    trailingAgentContext: input.agentContext,
    cachedTokens: normalizedTelemetry?.cachedTokens,
    cacheWriteTokens: normalizedTelemetry?.cacheWriteTokens,
    cacheReadRatio: normalizedTelemetry?.cacheReadRatio,
  };
}

/**
 * Serializes a compiled Three-Zone context under Option 1A (Ephemeral Trailing Zone 2)
 * and Option 3A (`ContextRef` head-truncation pointer):
 * `system(Zone 1 frozen prefix) -> [optional ContextRef] -> clean historical dialogue -> trailing user message (current input + agent context + Zone 2)`.
 * Never emits Zone 2 as a second `system` message ahead of dialogue.
 *
 * Time Complexity: O(N), where N is the number of Zone 3 dialogue entries.
 * Space Complexity: O(N) for the emitted message array.
 *
 * @param compiled Compiled Three-Zone context produced by `compileThreeZoneContext`.
 * @param fallbackUserInput Optional current user prompt used when `zone3AppendOnlyDialogue` has no trailing `user` entry.
 * @returns Ordered OpenAI-compatible chat messages preserving historical prefix byte-identity.
 */
export function buildOpenAiMessagesFromThreeZone(
  compiled: CompiledThreeZoneContext,
  fallbackUserInput?: string,
): ThreeZoneProviderMessage[] {
  const messages: ThreeZoneProviderMessage[] = [];
  if (compiled.zone1FrozenSystemPrefix.length > 0) {
    messages.push({
      role: "system",
      content: compiled.zone1FrozenSystemPrefix,
    });
  }

  if (compiled.contextRef !== undefined) {
    messages.push({
      role: "user",
      content: `[ContextRef]\n${compiled.contextRef.refJson}`,
    });
  }

  const dialogue = compiled.zone3AppendOnlyDialogue;
  const lastEntry = dialogue.at(-1);
  if (lastEntry !== undefined && lastEntry.role === "user") {
    for (let i = 0; i < dialogue.length - 1; i += 1) {
      const entry = dialogue[i];
      if (entry === undefined) {
        continue;
      }
      messages.push({
        role: entry.role,
        content: entry.content,
      });
    }
    messages.push({
      role: "user",
      content: formatTrailingUserContent(
        lastEntry.content,
        compiled.zone2SemiStaticSnapshot,
        compiled.trailingAgentContext,
      ),
    });
    return messages;
  }

  for (const entry of dialogue) {
    messages.push({
      role: entry.role,
      content: entry.content,
    });
  }

  const userInput = fallbackUserInput ?? "";
  const trailingContent = formatTrailingUserContent(
    userInput,
    compiled.zone2SemiStaticSnapshot,
    compiled.trailingAgentContext,
  );
  if (trailingContent.length > 0) {
    messages.push({
      role: "user",
      content: trailingContent,
    });
  }

  return messages;
}
