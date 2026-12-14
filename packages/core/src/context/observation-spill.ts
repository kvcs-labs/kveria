import { createHash } from "node:crypto";
import type { DialogueEntry } from "./three-zone.ts";

/** Structural writer contract satisfied by `VaultBlobStore` without importing `@kveria/storage`. */
export interface ObservationBlobWriter {
  /**
   * Stores `data` under its SHA-256 content address and returns the digest.
   *
   * @param data UTF-8 text or raw bytes to spill.
   * @returns Object containing the 64-character lowercase SHA-256 hex digest.
   */
  put(data: Uint8Array | string): Promise<{ readonly sha256: string }>;
}

/** Default per-observation write-time spill threshold (4 KiB). */
export const DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES = 4096;

/** Default per-turn cumulative observation cap in Zone 3 (16 KiB). */
export const DEFAULT_PER_TURN_OBSERVATION_CAP_BYTES = 16 * 1024;

/** Default bounded UTF-8 preview budget stored inside spilled entries (1 KiB). */
export const DEFAULT_OBSERVATION_PREVIEW_MAX_BYTES = 1024;

const THINKING_FIELD_NAMES = new Set([
  "thinking",
  "reasoning",
  "reasoning_content",
  "reasoningContent",
]);

/** Callback invoked when an oversized observation spills to external blob storage. */
export type ObservationSpillCallback = (input: {
  readonly sha256: string;
  readonly payload: string;
  readonly byteLength: number;
}) => Promise<string | void> | string | void;

/** Structured immutable JSON payload stored in `DialogueEntry.content` when spilled or truncated. */
export interface StructuredObservationEnvelope {
  /** Dialogue role of the bounded entry. */
  readonly role: "user" | "assistant" | "tool";
  /** Originating tool name when `role === "tool"`. */
  readonly toolName?: string;
  /** Provider tool-call identifier when `role === "tool"`. */
  readonly callId?: string;
  /** Execution status of the tool observation. */
  readonly status?: "ok" | "error";
  /** Measured tool execution duration in milliseconds. */
  readonly durationMs?: number;
  /** Content-addressed SHA-256 pointer when spilled to `VaultBlobStore`. */
  readonly blobSha256?: string;
  /** Deterministic SHA-256 hex digest of the sanitized full payload. */
  readonly digestSha256: string;
  /** Original UTF-8 byte length of the sanitized payload before truncation. */
  readonly byteLength: number;
  /** Always `true` when the observation was spilled or truncated at write time. */
  readonly truncated: true;
  /** Bounded UTF-8-safe preview excerpt of the payload. */
  readonly preview: string;
}

/** Input options for write-time observation bounding and optional blob spilling. */
export interface BoundObservationInput {
  /** Unique Zone 3 dialogue entry identifier. */
  readonly id: string;
  /** Dialogue role (`"user"`, `"assistant"`, or `"tool"`). */
  readonly role: "user" | "assistant" | "tool";
  /** Raw observation text or structured JSON tool result. */
  readonly rawContent: string | Record<string, unknown>;
  /** Originating tool function name when `role === "tool"`. */
  readonly toolName?: string;
  /** Provider-assigned tool-call ID when `role === "tool"`. */
  readonly callId?: string;
  /** Tool execution status (`"ok"` or `"error"`). */
  readonly status?: "ok" | "error";
  /** Measured tool execution duration in milliseconds. */
  readonly durationMs?: number;
  /** Whether the entry is flagged important. */
  readonly important?: boolean;
  /** Optional Vault-relative or source paths touched by this observation. */
  readonly touchedPaths?: readonly string[];
  /** Optional KVCS commit identifiers produced by this observation. */
  readonly producedCommits?: readonly string[];
  /** Per-observation spill threshold in UTF-8 bytes (default `4096`). */
  readonly spillThresholdBytes?: number;
  /** Maximum UTF-8 byte length for the embedded `preview` excerpt (default `1024`). */
  readonly previewMaxBytes?: number;
  /** Remaining per-turn observation byte budget; triggers bounding when exceeded. */
  readonly remainingTurnBytes?: number;
  /** Optional Vault-scoped content-addressed blob store for write-time spilling. */
  readonly blobStore?: ObservationBlobWriter;
  /** Optional custom spill callback used when `blobStore` is absent. */
  readonly onSpillBlob?: ObservationSpillCallback;
}

/** Result returned after write-time observation bounding and optional blob spilling. */
export interface BoundObservationResult {
  /** Frozen immutable Zone 3 `DialogueEntry` ready for tail-append. */
  readonly entry: DialogueEntry;
  /** Whether the sanitized payload was spilled to external blob storage. */
  readonly spilled: boolean;
  /** Whether the observation was bounded into a truncated structured envelope. */
  readonly truncated: boolean;
  /** UTF-8 byte length of `entry.content` written into Zone 3. */
  readonly writtenBytes: number;
  /** UTF-8 byte length of the full sanitized payload prior to truncation. */
  readonly originalBytes: number;
  /** Content-addressed SHA-256 hex digest of the spilled blob, if spilled. */
  readonly blobSha256?: string;
  /** Deterministic SHA-256 hex digest of the sanitized full payload. */
  readonly contentSha256: string;
  /** Extracted `<think>`/`<thinking>` text stripped prior to persistence (for live UI only). */
  readonly strippedThinkingText: string;
}

/** Mutable per-turn observation byte budget tracker enforced at write time. */
export interface TurnObservationBudget {
  /** Configured total per-turn observation cap in UTF-8 bytes. */
  readonly capBytes: number;
  /** Cumulative Zone 3 observation bytes written during this turn. */
  readonly usedBytes: number;
  /** Remaining observation bytes before subsequent observations are forced to truncate. */
  readonly remainingBytes: number;
  /**
   * Consumes `bytes` from the remaining turn observation budget.
   *
   * @param bytes Non-negative byte count written into Zone 3.
   * @returns Remaining bytes after deduction (clamped at `0`).
   */
  consume(bytes: number): number;
}

/**
 * Computes the UTF-8 byte length of a string.
 *
 * Time Complexity: O(N), where N is string length.
 * Space Complexity: O(1).
 *
 * @param text Input string.
 * @returns UTF-8 byte length.
 */
export function utf8ByteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/**
 * Computes the lowercase 64-character SHA-256 hex digest of UTF-8 text or raw bytes.
 *
 * Time Complexity: O(N), where N is payload byte length.
 * Space Complexity: O(1).
 *
 * @param content Payload text or bytes.
 * @returns Lowercase SHA-256 hex digest.
 */
export function computeSha256Hex(content: string | Uint8Array): string {
  return typeof content === "string"
    ? createHash("sha256").update(content, "utf8").digest("hex")
    : createHash("sha256").update(content).digest("hex");
}

/**
 * Truncates `text` strictly on Unicode code-point boundaries so its UTF-8 byte
 * length never exceeds `maxBytes` and never introduces U+FFFD replacement chars.
 *
 * Time Complexity: O(N), where N is character count up to `maxBytes`.
 * Space Complexity: O(min(N, maxBytes)).
 *
 * @param text Source UTF-8 string.
 * @param maxBytes Maximum UTF-8 byte budget.
 * @returns Truncated string guaranteed to have `utf8ByteLength <= maxBytes`.
 */
export function truncateUtf8OnCharBoundary(
  text: string,
  maxBytes: number,
): string {
  if (maxBytes <= 0 || text.length === 0) {
    return "";
  }
  if (utf8ByteLength(text) <= maxBytes) {
    return text;
  }
  let out = "";
  let usedBytes = 0;
  for (const ch of text) {
    const chBytes = utf8ByteLength(ch);
    if (usedBytes + chBytes > maxBytes) {
      break;
    }
    out += ch;
    usedBytes += chBytes;
  }
  return out;
}

/**
 * Recursively clones `value` while omitting `thinking`, `reasoning`,
 * `reasoning_content`, and `reasoningContent` properties so provider
 * reasoning traces never enter persisted blobs, Zone 3, or `ContextRef`.
 *
 * Time Complexity: O(V), where V is total JSON nodes visited.
 * Space Complexity: O(V) for the sanitized copy.
 *
 * @param value Arbitrary JSON-compatible value.
 * @returns Copy stripped of all thinking/reasoning fields.
 */
export function stripThinkingFromValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripThinkingFromValue(item));
  }
  if (typeof value === "object" && value !== null) {
    const source = value as Record<string, unknown>;
    const sanitized: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(source)) {
      if (THINKING_FIELD_NAMES.has(key)) {
        continue;
      }
      sanitized[key] = stripThinkingFromValue(entryValue);
    }
    return sanitized;
  }
  return value;
}

/**
 * Extracts `<think>...</think>` and `<thinking>...</thinking>` blocks from text
 * in strict `O(N)` linear time (zero regex backtracking) for optional live UI
 * display while returning clean text free of reasoning tags.
 *
 * Time Complexity: O(N), where N is text length.
 * Space Complexity: O(N).
 *
 * @param text Raw model or observation text.
 * @returns Clean persisted text and extracted live thinking trace.
 */
export function extractAndStripThinkingBlocks(text: string): {
  readonly cleanText: string;
  readonly thinkingText: string;
} {
  const lower = text.toLowerCase();
  if (!lower.includes("<think")) {
    return { cleanText: text, thinkingText: "" };
  }

  const capturedThinking: string[] = [];
  const cleanSegments: string[] = [];
  let copyFrom = 0;
  let searchFrom = 0;
  let hasCloseThink = true;
  let hasCloseThinking = true;

  while (searchFrom < lower.length) {
    const idx = lower.indexOf("<think", searchFrom);
    if (idx === -1) {
      break;
    }

    let openLen: number;
    let closeTag: "</think>" | "</thinking>";
    if (lower.startsWith("<think>", idx)) {
      openLen = 7;
      closeTag = "</think>";
    } else if (lower.startsWith("<thinking>", idx)) {
      openLen = 10;
      closeTag = "</thinking>";
    } else {
      searchFrom = idx + 6;
      continue;
    }

    const canHaveClose =
      closeTag === "</think>" ? hasCloseThink : hasCloseThinking;
    if (!canHaveClose) {
      searchFrom = idx + openLen;
      continue;
    }

    const closeIdx = lower.indexOf(closeTag, idx + openLen);
    if (closeIdx === -1) {
      if (closeTag === "</think>") {
        hasCloseThink = false;
      } else {
        hasCloseThinking = false;
      }
      searchFrom = idx + openLen;
      continue;
    }

    if (idx > copyFrom) {
      cleanSegments.push(text.slice(copyFrom, idx));
    }
    const inner = text.slice(idx + openLen, closeIdx).trim();
    if (inner.length > 0) {
      capturedThinking.push(inner);
    }
    copyFrom = closeIdx + closeTag.length;
    searchFrom = copyFrom;
  }

  if (copyFrom === 0) {
    return { cleanText: text, thinkingText: "" };
  }
  if (copyFrom < text.length) {
    cleanSegments.push(text.slice(copyFrom));
  }

  const stripped = cleanSegments.join("");
  const cleanText =
    capturedThinking.length > 0 ? stripped.trimStart() : stripped;
  return {
    cleanText,
    thinkingText: capturedThinking.join("\n\n"),
  };
}

function containsThinkingKey(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => containsThinkingKey(item));
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, entryValue] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (THINKING_FIELD_NAMES.has(key) || containsThinkingKey(entryValue)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Strips provider `thinking` / `reasoning` / `reasoning_content` fields and
 * `<think>` blocks from either plain text, serialized JSON objects, or structured
 * `Record<string, unknown>` payloads before Zone 3 or blob persistence.
 *
 * Time Complexity: O(N), where N is payload size.
 * Space Complexity: O(N).
 *
 * @param rawContent String or structured record payload.
 * @returns Sanitized UTF-8 string and any extracted thinking trace.
 */
export function stripThinkingForPersistence(
  rawContent: string | Record<string, unknown>,
): {
  readonly cleanText: string;
  readonly thinkingText: string;
} {
  if (typeof rawContent !== "string") {
    const sanitizedObj = stripThinkingFromValue(rawContent);
    return {
      cleanText: JSON.stringify(sanitizedObj),
      thinkingText: "",
    };
  }

  const trimmed = rawContent.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(rawContent);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        containsThinkingKey(parsed)
      ) {
        const sanitized = stripThinkingFromValue(parsed);
        const reserialized = JSON.stringify(sanitized);
        return extractAndStripThinkingBlocks(reserialized);
      }
    } catch {
      // Fall through to plain-text stripping when payload is not valid JSON.
    }
  }

  return extractAndStripThinkingBlocks(rawContent);
}

/**
 * Creates a per-turn observation byte budget tracker enforcing cumulative
 * write-time observation caps across multiple tool calls within a turn.
 *
 * Time Complexity: O(1) per operation.
 * Space Complexity: O(1).
 *
 * @param capBytes Maximum Zone 3 observation bytes permitted per turn (default `16384`).
 * @returns `TurnObservationBudget` tracker instance.
 */
export function createTurnObservationBudget(
  capBytes: number = DEFAULT_PER_TURN_OBSERVATION_CAP_BYTES,
): TurnObservationBudget {
  const safeCap =
    Number.isFinite(capBytes) && capBytes >= 0 ? Math.floor(capBytes) : 0;
  let usedBytes = 0;

  return {
    get capBytes() {
      return safeCap;
    },
    get usedBytes() {
      return usedBytes;
    },
    get remainingBytes() {
      return Math.max(0, safeCap - usedBytes);
    },
    consume(bytes: number): number {
      const delta = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
      usedBytes += delta;
      return Math.max(0, safeCap - usedBytes);
    },
  };
}

function buildFrozenEnvelope(
  base: Omit<StructuredObservationEnvelope, "preview">,
  preview: string,
): StructuredObservationEnvelope {
  const envelope: Record<string, unknown> = {
    role: base.role,
  };
  if (base.toolName !== undefined) {
    envelope.toolName = base.toolName;
  }
  if (base.callId !== undefined) {
    envelope.callId = base.callId;
  }
  if (base.status !== undefined) {
    envelope.status = base.status;
  }
  if (base.durationMs !== undefined) {
    envelope.durationMs = base.durationMs;
  }
  if (base.blobSha256 !== undefined) {
    envelope.blobSha256 = base.blobSha256;
  }
  envelope.digestSha256 = base.digestSha256;
  envelope.byteLength = base.byteLength;
  envelope.truncated = true;
  envelope.preview = preview;
  return envelope as unknown as StructuredObservationEnvelope;
}

function fitStructuredEnvelopeJson(
  base: Omit<StructuredObservationEnvelope, "preview">,
  cleanText: string,
  maxPreviewBytes: number,
  maxTotalContentBytes: number,
): {
  readonly json: string;
  readonly preview: string;
} {
  const minimalJson = JSON.stringify(buildFrozenEnvelope(base, ""));
  const minimalBytes = utf8ByteLength(minimalJson);
  const effectiveTotalCap = Math.max(minimalBytes, maxTotalContentBytes);
  const availableForPreview = Math.min(
    Math.max(0, maxPreviewBytes),
    Math.max(0, effectiveTotalCap - minimalBytes),
  );

  if (availableForPreview === 0 || cleanText.length === 0) {
    return { json: minimalJson, preview: "" };
  }

  let candidatePreview = truncateUtf8OnCharBoundary(
    cleanText,
    availableForPreview,
  );
  let candidateJson = JSON.stringify(
    buildFrozenEnvelope(base, candidatePreview),
  );

  // Shrink cleanly if JSON escaping (`\"`, `\\`, `\n`) pushes serialized bytes over the cap.
  if (utf8ByteLength(candidateJson) > effectiveTotalCap) {
    const codePoints = Array.from(candidatePreview);
    let low = 0;
    let high = codePoints.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const trialPreview = codePoints.slice(0, mid).join("");
      const trialJson = JSON.stringify(buildFrozenEnvelope(base, trialPreview));
      if (utf8ByteLength(trialJson) <= effectiveTotalCap) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    candidatePreview = codePoints.slice(0, low).join("");
    candidateJson = JSON.stringify(buildFrozenEnvelope(base, candidatePreview));
  }

  return { json: candidateJson, preview: candidatePreview };
}

function resolveThreshold(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return Math.floor(value);
}

function freezeDialogueEntry(entry: DialogueEntry): DialogueEntry {
  const frozen: DialogueEntry = {
    id: entry.id,
    role: entry.role,
    content: entry.content,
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
    ...(entry.preview !== undefined ? { preview: entry.preview } : {}),
    ...(entry.touchedPaths !== undefined
      ? { touchedPaths: Object.freeze([...entry.touchedPaths]) }
      : {}),
    ...(entry.producedCommits !== undefined
      ? { producedCommits: Object.freeze([...entry.producedCommits]) }
      : {}),
  };
  return Object.freeze(frozen);
}

function buildBoundResult(
  input: BoundObservationInput,
  cleanText: string,
  thinkingText: string,
  contentSha256: string,
  originalBytes: number,
  blobSha256: string | undefined,
  shouldBound: boolean,
): BoundObservationResult {
  const spillThresholdBytes = resolveThreshold(
    input.spillThresholdBytes,
    DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES,
  );
  const previewMaxBytes = resolveThreshold(
    input.previewMaxBytes,
    DEFAULT_OBSERVATION_PREVIEW_MAX_BYTES,
  );
  const durationMs =
    input.durationMs !== undefined && Number.isFinite(input.durationMs)
      ? Math.max(0, Math.round(input.durationMs))
      : undefined;

  if (!shouldBound) {
    const entry = freezeDialogueEntry({
      id: input.id,
      role: input.role,
      content: cleanText,
      important: input.important,
      toolName: input.toolName,
      callId: input.callId,
      status: input.status,
      durationMs,
      contentSha256,
      byteLength: originalBytes,
      truncated: false,
      touchedPaths: input.touchedPaths,
      producedCommits: input.producedCommits,
    });
    return {
      entry,
      spilled: false,
      truncated: false,
      writtenBytes: originalBytes,
      originalBytes,
      contentSha256,
      strippedThinkingText: thinkingText,
    };
  }

  const maxTotalContentBytes =
    input.remainingTurnBytes !== undefined
      ? Math.min(
          spillThresholdBytes,
          Math.max(0, Math.floor(input.remainingTurnBytes)),
        )
      : spillThresholdBytes;

  const { json, preview } = fitStructuredEnvelopeJson(
    {
      role: input.role,
      toolName: input.toolName,
      callId: input.callId,
      status: input.status,
      durationMs,
      blobSha256,
      digestSha256: contentSha256,
      byteLength: originalBytes,
      truncated: true,
    },
    cleanText,
    Math.min(previewMaxBytes, spillThresholdBytes),
    maxTotalContentBytes,
  );

  const writtenBytes = utf8ByteLength(json);
  const entry = freezeDialogueEntry({
    id: input.id,
    role: input.role,
    content: json,
    important: input.important,
    toolName: input.toolName,
    callId: input.callId,
    status: input.status,
    durationMs,
    blobSha256,
    contentSha256,
    byteLength: originalBytes,
    truncated: true,
    preview,
    touchedPaths: input.touchedPaths,
    producedCommits: input.producedCommits,
  });

  return {
    entry,
    spilled: blobSha256 !== undefined,
    truncated: true,
    writtenBytes,
    originalBytes,
    blobSha256,
    contentSha256,
    strippedThinkingText: thinkingText,
  };
}

/**
 * Synchronously bounds a Zone 3 observation or oversized input at write time
 * without an external blob store. Strips `thinking`/`reasoning` fields and,
 * when exceeding `spillThresholdBytes` (default `4096`) or `remainingTurnBytes`,
 * emits a frozen structured entry with `truncated: true`, `byteLength`,
 * `digestSha256`, and a bounded UTF-8-safe `preview`.
 *
 * Time Complexity: O(N + P log P), where N is payload size and P is preview char length.
 * Space Complexity: O(N) for sanitization and frozen entry creation.
 *
 * @param input Observation payload, metadata, and write-time thresholds.
 * @returns Immutable bounded `DialogueEntry` and accounting metadata.
 */
export function boundZone3ObservationSync(
  input: Omit<BoundObservationInput, "blobStore" | "onSpillBlob">,
): BoundObservationResult {
  const { cleanText, thinkingText } = stripThinkingForPersistence(
    input.rawContent,
  );
  const originalBytes = utf8ByteLength(cleanText);
  const contentSha256 = computeSha256Hex(cleanText);
  const spillThresholdBytes = resolveThreshold(
    input.spillThresholdBytes,
    DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES,
  );
  const exceedsPerObservation = originalBytes > spillThresholdBytes;
  const exceedsTurnCap =
    input.remainingTurnBytes !== undefined &&
    originalBytes > Math.max(0, Math.floor(input.remainingTurnBytes));

  return buildBoundResult(
    input,
    cleanText,
    thinkingText,
    contentSha256,
    originalBytes,
    undefined,
    exceedsPerObservation || exceedsTurnCap,
  );
}

/**
 * Enforces write-time Zone 3 observation bounds and spills oversized payloads
 * to `VaultBlobStore` (or `onSpillBlob`) under SHA-256 content addressing.
 * Strips all `thinking` / `reasoning_content` / `reasoning` traces before writing
 * blobs or Zone 3 entries, and freezes the returned `DialogueEntry`.
 *
 * Time Complexity: O(N + P log P), where N is payload size and P is preview length.
 * Space Complexity: O(N) for payload sanitization and disk spill.
 *
 * @param input Observation payload, optional `VaultBlobStore`, and thresholds.
 * @returns Immutable Zone 3 `DialogueEntry`, spill SHA-256, and stripped thinking trace.
 */
export async function boundAndSpillZone3Observation(
  input: BoundObservationInput,
): Promise<BoundObservationResult> {
  const { cleanText, thinkingText } = stripThinkingForPersistence(
    input.rawContent,
  );
  const originalBytes = utf8ByteLength(cleanText);
  const contentSha256 = computeSha256Hex(cleanText);
  const spillThresholdBytes = resolveThreshold(
    input.spillThresholdBytes,
    DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES,
  );
  const exceedsPerObservation = originalBytes > spillThresholdBytes;
  const exceedsTurnCap =
    input.remainingTurnBytes !== undefined &&
    originalBytes > Math.max(0, Math.floor(input.remainingTurnBytes));
  const shouldBound = exceedsPerObservation || exceedsTurnCap;

  let blobSha256: string | undefined;
  if (shouldBound) {
    if (input.blobStore !== undefined) {
      const putResult = await input.blobStore.put(cleanText);
      blobSha256 = putResult.sha256;
    } else if (input.onSpillBlob !== undefined) {
      const callbackHash = await input.onSpillBlob({
        sha256: contentSha256,
        payload: cleanText,
        byteLength: originalBytes,
      });
      blobSha256 =
        typeof callbackHash === "string" && callbackHash.length === 64
          ? callbackHash.toLowerCase()
          : contentSha256;
    }
  }

  return buildBoundResult(
    input,
    cleanText,
    thinkingText,
    contentSha256,
    originalBytes,
    blobSha256,
    shouldBound,
  );
}

/**
 * Attempts to parse a `StructuredObservationEnvelope` from a Zone 3 `DialogueEntry.content` string.
 *
 * Time Complexity: O(C), where C is content length.
 * Space Complexity: O(C) when valid JSON.
 *
 * @param content Zone 3 dialogue entry content string.
 * @returns Parsed `StructuredObservationEnvelope` or `undefined`.
 */
export function parseStructuredObservation(
  content: string,
): StructuredObservationEnvelope | undefined {
  const trimmed = content.trim();
  if (!trimmed.startsWith("{")) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return undefined;
    }
    const obj = parsed as Record<string, unknown>;
    if (
      obj.truncated === true &&
      typeof obj.byteLength === "number" &&
      typeof obj.digestSha256 === "string" &&
      typeof obj.preview === "string" &&
      (obj.role === "user" || obj.role === "assistant" || obj.role === "tool")
    ) {
      return obj as unknown as StructuredObservationEnvelope;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
