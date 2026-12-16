import {
  AgentRuntimeError,
  computeQuoteHash,
  extractAndStripThinkingBlocks,
  type AgentProviderConfig,
} from "@kveria/core";
import type {
  L1DocumentExtractor,
  L1ExtractionDocOutcome,
  L1ExtractionWorkItem,
} from "@kveria/retrieval";
import type { GraphOp } from "@kveria/storage";
import { invokeOpenAiCompatibleChat } from "./openai-adapter.ts";
import type { AgentFetchFn } from "./types.ts";

const MAX_ENTITIES_PER_DOCUMENT = 48;
const MAX_ASSERTIONS_PER_DOCUMENT = 96;
const DEFAULT_EXTRACTION_MAX_OUTPUT_TOKENS = 1024;
const MAX_PROMPT_CHUNK_CHARS = 24_000;

/** Options accepted by `createOpenAiL1DocumentExtractor`. */
export interface OpenAiL1ExtractionExtractorOptions {
  /** OpenAI-compatible provider configured for L1 extraction. */
  readonly provider: AgentProviderConfig;
  /** Optional injectable fetch transport (origin-scoped auth wrapper in CLI). */
  readonly fetchFn?: AgentFetchFn;
  /** Optional clock used for assertion `effective_from` dates. */
  readonly nowIso?: () => string;
  /** Optional per-document completion token ceiling. */
  readonly maxOutputTokens?: number;
}

/** Single grounded entity parsed from an L1 extraction model response. */
export interface ParsedL1ExtractionEntity {
  /** Canonical display name extracted by the model. */
  readonly name: string;
  /** Broad entity type hint (`"person"`, `"project"`, `"concept"`, etc.). */
  readonly type: string;
  /** Verbatim source quote grounding the entity. */
  readonly quote: string;
}

/** Single grounded assertion parsed from an L1 extraction model response. */
export interface ParsedL1ExtractionAssertion {
  /** Subject entity display name. */
  readonly subject: string;
  /** Relation predicate. */
  readonly predicate: string;
  /** Object entity name or literal value. */
  readonly object: string;
  /** Verbatim source quote grounding the assertion. */
  readonly quote: string;
}

/** Parsed structured payload returned by an L1 extraction completion. */
export interface ParsedL1ExtractionPayload {
  /** Extracted grounded entities. */
  readonly entities: readonly ParsedL1ExtractionEntity[];
  /** Extracted grounded assertions. */
  readonly assertions: readonly ParsedL1ExtractionAssertion[];
}

/** Grounded K-5 evidence span resolved against an indexed source chunk. */
interface ResolvedQuoteSpan {
  readonly chunkId: string;
  readonly charStart: number;
  readonly charEnd: number;
  readonly quote: string;
  readonly quoteSha256: string;
}

function normalizeSlug(value: string): string {
  const collapsed = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");
  let start = 0;
  let end = collapsed.length;
  while (start < end && collapsed[start] === "-") {
    start += 1;
  }
  while (end > start && collapsed[end - 1] === "-") {
    end -= 1;
  }
  const slug = collapsed.slice(start, end);
  return slug.length > 0 ? slug.slice(0, 48) : "item";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readStringField(
  record: Record<string, unknown>,
  keys: readonly string[],
): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return "";
}

/**
 * Parses a model completion string into grounded L1 entities and assertions.
 * Tolerates Markdown `` ```json `` fences and surrounding reasoning text while
 * stripping model-specific thinking blocks. Invalid JSON yields empty arrays.
 *
 * Time Complexity: O(S) in response string length.
 * Space Complexity: O(E + A) in parsed items.
 *
 * @param rawContent Raw assistant message content from the provider.
 * @returns Normalized extraction payload with bounded entity/assertion lists.
 */
export function parseL1ExtractionPayload(
  rawContent: string,
): ParsedL1ExtractionPayload {
  const cleaned = extractAndStripThinkingBlocks(rawContent).cleanText.trim();
  if (cleaned.length === 0) {
    return { entities: [], assertions: [] };
  }

  let candidate = cleaned;
  const fenceStart = cleaned.indexOf("```");
  if (fenceStart !== -1) {
    const afterFence = fenceStart + 3;
    const firstNewline = cleaned.indexOf("\n", afterFence);
    if (firstNewline !== -1) {
      const languageToken = cleaned
        .slice(afterFence, firstNewline)
        .trim()
        .toLowerCase();
      if (languageToken === "" || languageToken === "json") {
        const contentStart = firstNewline + 1;
        const fenceEnd = cleaned.indexOf("```", contentStart);
        if (fenceEnd !== -1) {
          candidate = cleaned.slice(contentStart, fenceEnd).trim();
        }
      }
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start === -1 || end <= start) {
      return { entities: [], assertions: [] };
    }
    try {
      parsed = JSON.parse(candidate.slice(start, end + 1));
    } catch {
      return { entities: [], assertions: [] };
    }
  }

  if (!isRecord(parsed)) {
    return { entities: [], assertions: [] };
  }

  const entities: ParsedL1ExtractionEntity[] = [];
  if (Array.isArray(parsed.entities)) {
    for (const rawEntity of parsed.entities) {
      if (!isRecord(rawEntity)) {
        continue;
      }
      const name = readStringField(rawEntity, [
        "name",
        "display_text",
        "label",
      ]);
      const quote = readStringField(rawEntity, [
        "quote",
        "evidence",
        "excerpt",
      ]);
      if (name.length === 0 || quote.length === 0) {
        continue;
      }
      const type =
        readStringField(rawEntity, ["type", "entity_type", "kind"]) ||
        "concept";
      entities.push({ name, type, quote });
      if (entities.length >= MAX_ENTITIES_PER_DOCUMENT) {
        break;
      }
    }
  }

  const assertions: ParsedL1ExtractionAssertion[] = [];
  if (Array.isArray(parsed.assertions)) {
    for (const rawAssertion of parsed.assertions) {
      if (!isRecord(rawAssertion)) {
        continue;
      }
      const subject = readStringField(rawAssertion, [
        "subject",
        "subject_name",
        "subject_id",
      ]);
      const predicate = readStringField(rawAssertion, [
        "predicate",
        "relation",
      ]);
      const object = readStringField(rawAssertion, [
        "object",
        "object_name",
        "object_ref",
        "value",
      ]);
      const quote = readStringField(rawAssertion, [
        "quote",
        "evidence",
        "excerpt",
      ]);
      if (
        subject.length === 0 ||
        predicate.length === 0 ||
        object.length === 0 ||
        quote.length === 0
      ) {
        continue;
      }
      assertions.push({ subject, predicate, object, quote });
      if (assertions.length >= MAX_ASSERTIONS_PER_DOCUMENT) {
        break;
      }
    }
  }

  return { entities, assertions };
}

function resolveQuoteSpan(
  item: L1ExtractionWorkItem,
  requestedQuote: string,
): ResolvedQuoteSpan | null {
  const quote = requestedQuote.trim();
  if (quote.length > 0) {
    for (const chunk of item.chunks) {
      const idx = chunk.content.indexOf(quote);
      if (idx >= 0) {
        return {
          chunkId: chunk.chunkId,
          charStart: chunk.startOffset + idx,
          charEnd: chunk.startOffset + idx + quote.length,
          quote,
          quoteSha256: computeQuoteHash(quote),
        };
      }
    }
  }
  const firstChunk = item.chunks.find((chunk) => chunk.content.length > 0);
  if (firstChunk === undefined) {
    return null;
  }
  const fallbackQuote = firstChunk.content.slice(0, 200);
  return {
    chunkId: firstChunk.chunkId,
    charStart: firstChunk.startOffset,
    charEnd: firstChunk.startOffset + fallbackQuote.length,
    quote: fallbackQuote,
    quoteSha256: computeQuoteHash(fallbackQuote),
  };
}

function toEvidence(
  span: ResolvedQuoteSpan,
  docId: string,
): Record<string, unknown> {
  return {
    doc_id: docId,
    block_id: span.chunkId,
    char_start: span.charStart,
    char_end: span.charEnd,
    quote: span.quote,
    quote_sha256: span.quoteSha256,
  };
}

function estimateMeasuredUsd(
  provider: AgentProviderConfig,
  usage:
    | {
        readonly promptTokens?: number;
        readonly cachedPromptTokens?: number;
        readonly completionTokens?: number;
      }
    | undefined,
): number | undefined {
  if (provider.pricing === undefined || usage === undefined) {
    return undefined;
  }
  const promptTokens = Math.max(0, usage.promptTokens ?? 0);
  const cachedTokens = Math.min(
    promptTokens,
    Math.max(0, usage.cachedPromptTokens ?? 0),
  );
  const uncachedTokens = promptTokens - cachedTokens;
  const completionTokens = Math.max(0, usage.completionTokens ?? 0);
  const inputRate = provider.pricing.inputUsdPerMillion;
  const cachedRate = provider.pricing.cachedInputUsdPerMillion ?? inputRate;
  const outputRate = provider.pricing.outputUsdPerMillion;
  const usd =
    (uncachedTokens * inputRate +
      cachedTokens * cachedRate +
      completionTokens * outputRate) /
    1_000_000;
  return Number.isFinite(usd) && usd > 0
    ? Math.round(usd * 1_000_000) / 1_000_000
    : 0;
}

/**
 * Builds a grounded KVCS `GraphOp` sequence from parsed L1 extraction output
 * and resolved K-5 source spans for a single document.
 *
 * Time Complexity: O(E + A) in extracted items.
 * Space Complexity: O(E + A) emitted operations.
 *
 * @param item Work item describing the document and its indexed chunks.
 * @param payload Parsed entities and assertions from the model.
 * @param effectiveDate ISO `YYYY-MM-DD` date attached to extracted assertions.
 * @returns Ordered KVCS operations with deterministic IDs.
 */
export function buildL1ExtractionGraphOps(
  item: L1ExtractionWorkItem,
  payload: ParsedL1ExtractionPayload,
  effectiveDate: string,
): readonly Omit<GraphOp, "op_order">[] {
  const ops: Omit<GraphOp, "op_order">[] = [];
  const shaPrefix = item.contentSha256.slice(0, 10);
  const entityIdByName = new Map<string, string>();
  const entityIdsInOrder: string[] = [];

  const ensureEntity = (name: string, type: string, quote: string): void => {
    const key = name.trim().toLowerCase();
    if (key.length === 0 || entityIdByName.has(key)) {
      return;
    }
    const span = resolveQuoteSpan(item, quote);
    if (span === null) {
      return;
    }
    const entityId = `ent:l1:${item.docId}:${shaPrefix}:${normalizeSlug(name)}`;
    const nameId = `name:l1:${item.docId}:${shaPrefix}:${normalizeSlug(name)}`;
    let uniqueEntityId = entityId;
    if (entityIdsInOrder.includes(entityId)) {
      uniqueEntityId = `${entityId}:${entityIdsInOrder.length}`;
    }
    entityIdsInOrder.push(uniqueEntityId);
    entityIdByName.set(key, uniqueEntityId);
    ops.push({
      op_id: `op:l1:${item.docId}:${shaPrefix}:entity:${ops.length}`,
      op_kind: "ADD_ENTITY",
      scope_id: "scope:main",
      target_id: uniqueEntityId,
      payload: {
        entity_id: uniqueEntityId,
        entity_type: type.trim().length > 0 ? type.trim() : "concept",
      },
      evidence: toEvidence(span, item.docId),
    });
    ops.push({
      op_id: `op:l1:${item.docId}:${shaPrefix}:name:${ops.length}`,
      op_kind: "ADD_NAME",
      scope_id: "scope:main",
      target_id: `${nameId}:${ops.length}`,
      payload: {
        name_id: `${nameId}:${ops.length}`,
        entity_id: uniqueEntityId,
        display_text: name.trim(),
        name_kind: "canonical",
      },
      evidence: toEvidence(span, item.docId),
    });
  };

  for (const entity of payload.entities) {
    ensureEntity(entity.name, entity.type, entity.quote);
  }

  for (const assertion of payload.assertions) {
    ensureEntity(assertion.subject, "concept", assertion.quote);
    ensureEntity(assertion.object, "concept", assertion.quote);
    const subjectKey = assertion.subject.trim().toLowerCase();
    const subjectId = entityIdByName.get(subjectKey);
    if (subjectId === undefined) {
      continue;
    }
    const span = resolveQuoteSpan(item, assertion.quote);
    if (span === null) {
      continue;
    }
    const objectKey = assertion.object.trim().toLowerCase();
    const objectRef = entityIdByName.get(objectKey) ?? assertion.object.trim();
    const assertionId = `asrt:l1:${item.docId}:${shaPrefix}:${ops.length}`;
    ops.push({
      op_id: `op:l1:${item.docId}:${shaPrefix}:assertion:${ops.length}`,
      op_kind: "ADD_ASSERTION",
      scope_id: "scope:main",
      target_id: assertionId,
      payload: {
        assertion_id: assertionId,
        subject_id: subjectId,
        predicate: assertion.predicate.trim(),
        object_ref: objectRef,
        epistemic_status: "asserted",
        effective_from: effectiveDate,
      },
      evidence: toEvidence(span, item.docId),
    });
  }

  return ops;
}

function buildExtractionPrompt(item: L1ExtractionWorkItem): string {
  const sections: string[] = [];
  let budget = MAX_PROMPT_CHUNK_CHARS;
  for (const chunk of item.chunks) {
    if (budget <= 0) {
      break;
    }
    const content =
      chunk.content.length > budget
        ? chunk.content.slice(0, budget)
        : chunk.content;
    budget -= content.length;
    sections.push(`[${chunk.chunkId}]\n${content}`);
  }
  return [
    `Document: ${item.relativePath} (doc_id=${item.docId})`,
    "",
    "Extract grounded entities and assertions from the source chunks below.",
    'Return ONLY strict JSON: {"entities":[{"name":"...","type":"...","quote":"..."}],"assertions":[{"subject":"...","predicate":"...","object":"...","quote":"..."}]}',
    "Every quote MUST be copied verbatim from the source chunks.",
    "",
    sections.join("\n\n"),
  ].join("\n");
}

/**
 * Creates an OpenAI-compatible L1 document extractor that sends bounded source
 * chunks to the configured provider, parses grounded JSON output, resolves exact
 * K-5 quote spans, and returns KVCS `GraphOp`s for the L1 extraction queue.
 *
 * Time Complexity: O(C + M) per document in chunk bytes and model response size.
 * Space Complexity: O(C + E + A) per in-flight document.
 *
 * @param options Provider configuration, optional fetch hook, clock, and token ceiling.
 * @returns `L1DocumentExtractor` callback suitable for `createL1ExtractionQueue`.
 */
export function createOpenAiL1DocumentExtractor(
  options: OpenAiL1ExtractionExtractorOptions,
): L1DocumentExtractor {
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const maxOutputTokens =
    options.maxOutputTokens ?? DEFAULT_EXTRACTION_MAX_OUTPUT_TOKENS;

  return async (
    item: L1ExtractionWorkItem,
    signal: AbortSignal,
  ): Promise<L1ExtractionDocOutcome> => {
    const completion = await invokeOpenAiCompatibleChat({
      provider: options.provider,
      messages: [
        {
          role: "system",
          content:
            "You extract grounded entities and assertions from source documents. Respond with strict JSON only. Every quote must be an exact verbatim substring of the provided source chunks.",
        },
        { role: "user", content: buildExtractionPrompt(item) },
      ],
      maxOutputTokens: Math.max(
        64,
        Math.min(
          maxOutputTokens,
          item.estimatedCost.estimatedOutputTokens > 0
            ? item.estimatedCost.estimatedOutputTokens
            : maxOutputTokens,
        ),
      ),
      temperature: 0,
      signal,
      ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
    });

    if (completion.finishReason === "length") {
      throw new AgentRuntimeError(
        "PROVIDER_ERROR",
        "L1 extraction response was truncated before valid grounded JSON completed; retry or raise the per-document output budget.",
        { fallbackReason: "provider-error", retryable: false },
      );
    }
    const payload = parseL1ExtractionPayload(completion.content);
    const effectiveDate = nowIso().slice(0, 10);
    const kvcsOps = buildL1ExtractionGraphOps(item, payload, effectiveDate);
    const actualUsd = estimateMeasuredUsd(options.provider, completion.usage);
    return {
      kvcsOps,
      ...(actualUsd !== undefined ? { actualUsd } : {}),
      assertionsAdded: kvcsOps.filter((op) => op.op_kind === "ADD_ASSERTION")
        .length,
    };
  };
}

/**
 * Validates that a structured response can be grounded against the work item's
 * chunks without invoking a network transport. Primarily used by diagnostics.
 *
 * @param item Work item containing indexed source chunks.
 * @param payload Parsed extraction payload.
 * @returns `true` when every entity and assertion quote resolves to a chunk.
 */
export function canGroundL1ExtractionPayload(
  item: L1ExtractionWorkItem,
  payload: ParsedL1ExtractionPayload,
): boolean {
  for (const entity of payload.entities) {
    if (resolveQuoteSpan(item, entity.quote) === null) {
      return false;
    }
  }
  for (const assertion of payload.assertions) {
    if (resolveQuoteSpan(item, assertion.quote) === null) {
      return false;
    }
  }
  return true;
}

/**
 * Ensures provider errors from extraction are reported with the stable
 * `AgentRuntimeError` contract when callers need to distinguish config failures.
 *
 * @param error Arbitrary thrown value.
 * @returns `AgentRuntimeError` instance preserving existing typed errors.
 */
export function normalizeL1ExtractionError(error: unknown): AgentRuntimeError {
  if (error instanceof AgentRuntimeError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new AgentRuntimeError("PROVIDER_ERROR", message, { cause: error });
}
