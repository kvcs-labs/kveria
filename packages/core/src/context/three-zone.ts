import { createHash } from "node:crypto";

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

/**
 * Compacts Zone 3 dialogue strictly via whole-span head truncation when total UTF-8
 * bytes exceed `budgetBytes`. Never mutates surviving tool or dialogue entries in place,
 * keeping retained historical prefixes byte-identical for provider KV-cache reuse.
 *
 * Time Complexity: O(N), where N is the number of entries in `entries`.
 * Space Complexity: O(N) for the sliced output and truncated head list.
 *
 * @param entries Ordered append-only dialogue turns.
 * @param budgetBytes Maximum UTF-8 byte budget allocated to Zone 3.
 * @returns Surviving unmutated tail entries, dropped head span, and byte count.
 */
export function compactDialogueZone(
  entries: readonly DialogueEntry[],
  budgetBytes: number,
): DialogueCompactionResult {
  const safeBudget = Math.max(64, budgetBytes);
  const entrySizes = entries.map(
    (entry) => byteLen(entry.role) + byteLen(entry.content) + 4,
  );
  let totalBytes = 0;
  for (const size of entrySizes) {
    totalBytes += size;
  }

  if (totalBytes <= safeBudget) {
    return {
      entries: [...entries],
      tier: 0,
      compactionStrategy: "none",
      truncatedHeadEntries: [],
      truncatedCount: 0,
      totalBytes,
    };
  }

  let startIndex = 0;
  while (startIndex < entries.length && totalBytes > safeBudget) {
    totalBytes -= entrySizes[startIndex] ?? 0;
    startIndex += 1;
  }

  // Never leave an orphaned trailing `tool` message detached from its originating turn.
  while (startIndex < entries.length && entries[startIndex]?.role === "tool") {
    totalBytes -= entrySizes[startIndex] ?? 0;
    startIndex += 1;
  }

  const kept = entries.slice(startIndex);
  const truncatedHeadEntries = entries.slice(0, startIndex);
  return {
    entries: kept,
    tier: 1,
    compactionStrategy: "head-truncation",
    truncatedHeadEntries,
    truncatedCount: truncatedHeadEntries.length,
    totalBytes,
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
  );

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
    totalZone3Bytes: compacted.totalBytes,
    trailingAgentContext: input.agentContext,
    cachedTokens: normalizedTelemetry?.cachedTokens,
    cacheWriteTokens: normalizedTelemetry?.cacheWriteTokens,
    cacheReadRatio: normalizedTelemetry?.cacheReadRatio,
  };
}

/**
 * Serializes a compiled Three-Zone context under Option 1A (Ephemeral Trailing Zone 2):
 * `system(Zone 1 frozen prefix) -> clean historical dialogue (0..t-1) -> trailing user message (current input + agent context + Zone 2)`.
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
