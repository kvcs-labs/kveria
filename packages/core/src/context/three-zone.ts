import { createHash } from "node:crypto";
import type {
  CompactionLogRecord,
  ContextRefRecord,
  HarnessDatabase,
} from "../harness/harness-database.ts";
import {
  extractAndStripThinkingBlocks,
  parseStructuredObservation,
  stripThinkingForPersistence,
  truncateUtf8OnCharBoundary,
  utf8ByteLength,
} from "./observation-spill.ts";

export * from "./observation-spill.ts";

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

/** Kind tag for a Wheel-TS `ContextRef` pointer summary emitted on head truncation. */
export type ContextRefKind = "head-truncation";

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

/** Deterministic bounded (`<= 12 KiB`) pointer summary emitted on head truncation. */
export interface ContextRef {
  /** Schema version for forward-compatible `ContextRef` decoding. */
  readonly version: 1;
  /** Compaction pointer kind (`"head-truncation"`). */
  readonly kind: ContextRefKind;
  /** Deterministic SHA-256 hex digest of the canonical truncated head entries. */
  readonly spanSha256: string;
  /** Truncated head span bounds, count, freed bytes, and role breakdown. */
  readonly span: ContextRefTurnRange;
  /** Deduplicated sorted tool identifiers invoked within the truncated span. */
  readonly toolNames: readonly string[];
  /** Deduplicated sorted document or file paths touched within the truncated span. */
  readonly touchedDocs: readonly string[];
  /** Deduplicated sorted SHA-256 pointers to spilled blobs from the truncated span. */
  readonly blobSha256s: readonly string[];
  /** Deduplicated sorted KVCS commit identifiers from the truncated span. */
  readonly commitIds: readonly string[];
  /** Optional active session identifier. */
  readonly sessionId?: string;
  /** Optional pinned Zone 1 SHA-256 digest. */
  readonly zone1Sha256?: string;
  /** Bounded plain-text digest of the truncated head turns (never containing thinking). */
  readonly summary: string;
  /** Exact UTF-8 byte length of `refJson` (strictly `<= 12288`). */
  readonly byteLength: number;
  /** Canonical serialized JSON representation (`utf8ByteLength(refJson) <= 12288`). */
  readonly refJson: string;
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
  /** Attached Vault-scoped `HarnessDatabase`. */
  readonly harnessDatabase: HarnessDatabase;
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
  /** Optional deterministic row ID prefix (defaults to `contextRef.spanSha256`). */
  readonly recordIdSeed?: string;
}

/** Persisted SQLite rows returned by `persistCompactionToHarness`. */
export interface PersistedCompactionState {
  /** Persisted `context_refs` row. */
  readonly contextRefRecord: ContextRefRecord;
  /** Persisted `compaction_logs` row. */
  readonly compactionLogRecord: CompactionLogRecord;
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

/** Input structure accepted by the Wheel-TS Three-Zone context compiler. */
export interface ThreeZoneCompileInput {
  /** Immutable protocol and policy rules compiled into Zone 1. */
  readonly frozenSystemRules: readonly string[];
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

/** Compiled Three-Zone context output with deterministic Zone 1 prefix digest. */
export interface CompiledThreeZoneContext {
  /** Immutable Zone 1 system prefix free of per-agent or wall-clock state. */
  readonly zone1FrozenSystemPrefix: string;
  /** Deterministic SHA-256 hex digest of `zone1FrozenSystemPrefix`. */
  readonly zone1Sha256: string;
  /** UTF-8 byte length of `zone1FrozenSystemPrefix`. */
  readonly zone1ByteLength: number;
  /** Deterministically key-sorted ephemeral Zone 2 metadata snapshot. */
  readonly zone2SemiStaticSnapshot: string;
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

/**
 * Validates that Zone 1 `frozenSystemRules` remain strictly peer-invariant and free of
 * per-agent identity (`agentId`, `role`, `sessionId`, `worktree`) or wall-clock timestamps.
 *
 * Time Complexity: O(R), where R is total characters across `frozenSystemRules`.
 * Space Complexity: O(1).
 *
 * @param frozenSystemRules Candidate Zone 1 rule lines.
 * @param agentContext Optional peer-agent metadata checked against literal leakage into Zone 1.
 * @throws {ThreeZoneInvariantError} When per-agent state, template variables, or wall-clock timestamps appear in Zone 1.
 */
export function validateZone1PeerInvariance(
  frozenSystemRules: readonly string[],
  agentContext?: PeerAgentContext,
): void {
  const joined = frozenSystemRules.join("\n");
  const violations: string[] = [];

  if (STRUCTURED_FORBIDDEN_KEY_PATTERN.test(joined)) {
    violations.push(
      "forbidden per-agent or timestamp key-value metadata detected",
    );
  }
  if (STRUCTURED_ROLE_KEY_PATTERN.test(joined)) {
    violations.push("forbidden per-agent role key-value metadata detected");
  }
  if (TEMPLATE_PLACEHOLDER_PATTERN.test(joined)) {
    violations.push(
      "forbidden dynamic agent or timestamp template placeholder detected",
    );
  }
  if (ISO_TIMESTAMP_PATTERN.test(joined)) {
    violations.push("wall-clock ISO-8601 timestamp detected");
  }

  if (agentContext !== undefined) {
    const literalFields: ReadonlyArray<readonly [string, string | undefined]> =
      [
        ["agentId", agentContext.agentId],
        ["sessionId", agentContext.sessionId],
        ["worktree", agentContext.worktree],
      ];
    const lowerJoined = joined.toLowerCase();
    for (const [fieldName, rawValue] of literalFields) {
      const trimmed = rawValue?.trim();
      if (
        trimmed !== undefined &&
        trimmed.length >= 2 &&
        lowerJoined.includes(trimmed.toLowerCase())
      ) {
        violations.push(`per-agent ${fieldName} value leaked into Zone 1`);
      }
    }
    const role = agentContext.role?.trim();
    if (
      role !== undefined &&
      role.length >= 2 &&
      !GENERIC_CHAT_ROLES.has(role.toLowerCase()) &&
      containsWholeTokenCaseInsensitive(joined, role)
    ) {
      violations.push("per-agent role value leaked into Zone 1");
    }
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

  const toolSet = new Set<string>(prior?.toolNames ?? []);
  const docSet = new Set<string>([
    ...(prior?.touchedDocs ?? []),
    ...(input.touchedDocs ?? []),
  ]);
  const blobSet = new Set<string>(prior?.blobSha256s ?? []);
  const commitSet = new Set<string>([
    ...(prior?.commitIds ?? []),
    ...(input.commitIds ?? []),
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
    snippetLines.push(prior.summary);
  }

  for (const entry of cleanEntries) {
    deltaFreedBytes += byteLen(entry.role) + byteLen(entry.content) + 4;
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
        docSet.add(path);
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

    const structured = parseStructuredObservation(entry.content);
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
        extractAndStripThinkingBlocks(structured.preview)
          .cleanText.replace(/\s+/g, " ")
          .trim(),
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
        extractAndStripThinkingBlocks(entry.content)
          .cleanText.replace(/\s+/g, " ")
          .trim(),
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
    hasher.update(entry.content, "utf8");
    hasher.update("\0", "utf8");
    hasher.update(entry.blobSha256 ?? "", "utf8");
    hasher.update("\n", "utf8");
  }

  const spanSha256 = hasher.digest("hex");
  const allBlobs = sortedUniqueBoundedStrings(blobSet, 64);
  const allTools = sortedUniqueBoundedStrings(toolSet, 128);
  const allDocs = sortedUniqueBoundedStrings(docSet, 256);
  const allCommits = sortedUniqueBoundedStrings(commitSet, 128);

  const firstEntry = cleanEntries[0]!;
  const lastEntry = cleanEntries[cleanEntries.length - 1]!;
  const fromEntryId = truncateUtf8OnCharBoundary(
    prior?.span.fromEntryId ?? firstEntry.id,
    128,
  );
  const toEntryId = truncateUtf8OnCharBoundary(lastEntry.id, 128);
  const truncatedCount =
    (prior?.span.truncatedCount ?? 0) + cleanEntries.length;
  const freedBytes = (prior?.span.freedBytes ?? 0) + deltaFreedBytes;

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
    spanSha256,
    span: {
      fromEntryId,
      toEntryId,
      truncatedCount,
      freedBytes,
      roleCounts: {
        user: userCount,
        assistant: assistantCount,
        tool: toolCount,
      },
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
      spanSha256,
      span: {
        fromEntryId: truncateUtf8OnCharBoundary(fromEntryId, 32),
        toEntryId: truncateUtf8OnCharBoundary(toEntryId, 32),
        truncatedCount,
        freedBytes,
        roleCounts: {
          user: userCount,
          assistant: assistantCount,
          tool: toolCount,
        },
      },
      toolNames: [],
      touchedDocs: [],
      blobSha256s: [],
      commitIds: [],
      summary: "",
    };
  }

  // Reserve room for summary & metadata when packing large pointer arrays.
  const summaryReserveBytes =
    effectiveMaxBytes >= 4096 ? 2048 : Math.floor(effectiveMaxBytes / 4);
  const pointerBudgetBytes = Math.max(
    utf8ByteLength(serializeContextRefPayload(basePayload)),
    effectiveMaxBytes - summaryReserveBytes,
  );

  const packArray = (
    current: Omit<ContextRef, "byteLength" | "refJson">,
    field: "blobSha256s" | "toolNames" | "touchedDocs" | "commitIds",
    candidates: readonly string[],
    budgetLimit: number,
  ): Omit<ContextRef, "byteLength" | "refJson"> => {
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
  };

  let packed = packArray(
    basePayload,
    "blobSha256s",
    allBlobs,
    pointerBudgetBytes,
  );
  packed = packArray(packed, "toolNames", allTools, pointerBudgetBytes);
  packed = packArray(packed, "touchedDocs", allDocs, pointerBudgetBytes);
  packed = packArray(packed, "commitIds", allCommits, pointerBudgetBytes);

  const rawSummary = snippetLines.join("\n");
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
 * Compiles prompt state into Wheel-TS Three Zones for KV prefix cache reuse.
 * Zone 1 (`zone1FrozenSystemPrefix`) is validated to remain strictly peer-invariant and
 * byte-identical across turns and peer agents sharing identical protocol rules.
 *
 * Time Complexity: O(R + F log F + N), linear in rules and dialogue, log-linear in Zone 2 facts.
 * Space Complexity: O(R + F + N).
 *
 * @param input Three-Zone compilation inputs, Zone 3 budget, and optional trailing peer context.
 * @returns Deterministic Three-Zone prompt assembly.
 * @throws {ThreeZoneInvariantError} If `frozenSystemRules` embed per-agent or wall-clock state.
 */
export function compileThreeZoneContext(
  input: ThreeZoneCompileInput,
): CompiledThreeZoneContext {
  validateZone1PeerInvariance(input.frozenSystemRules, input.agentContext);

  const zone1FrozenSystemPrefix = input.frozenSystemRules.join("\n");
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
    zone1FrozenSystemPrefix,
    zone1Sha256,
    zone1ByteLength,
    zone2SemiStaticSnapshot,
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
