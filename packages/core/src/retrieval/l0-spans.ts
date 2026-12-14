import { posix } from "node:path";
import { estimateUtf8Tokens } from "../agent/cost-estimator.ts";
import type { SnapshotFact } from "../context/three-zone.ts";
import type { KvcsVaultLedger, ProjectedState } from "../kvcs/ledger.ts";
import type { EnvMap } from "../paths.ts";
import type {
  DocLocatorRecord,
  SourceChunkRecord,
  VaultDatabase,
} from "../storage/vault-database.ts";
import type { VaultManifest } from "../vault/manifest.ts";
import {
  classifyL1Eligibility,
  computeQueryCoverage,
  formatCoverageDisclosureForZone2,
  type L1EligibilityPolicy,
  type QueryCoverageMetadata,
} from "./coverage.ts";
import { computeQuoteHash } from "./qcce-pipeline.ts";
import { grepVaultSources } from "./vault-grep.ts";

/** Canonical tag identifying L0-indexed fallback spans not yet extracted into KVCS L1. */
export const UNEXTRACTED_SOURCE_SPAN_TAG = "[unextracted-source-span]" as const;

/** Default maximum number of L0 spans selected for trailing turn injection. */
export const DEFAULT_L0_SPAN_TOP_K = 8;

/** Default maximum UTF-8 byte budget allocated to formatted L0 spans. */
export const DEFAULT_L0_SPAN_MAX_BYTES = 4096;

const QUERY_TOKEN_PATTERN = /[\p{L}\p{N}_-]+/gu;

/** Deterministic L0 span retrieved from FTS5 chunks or `grepVaultSources`. */
export interface L0SourceSpan {
  /** Stable document identifier from `doc_locators` (or `sourceRefId:relativePath` fallback). */
  readonly docId: string;
  /** Source reference identifier owning the document. */
  readonly sourceRefId: string;
  /** Source-relative POSIX path. */
  readonly relativePath: string;
  /** Underlying `source_chunks.chunk_id` when sourced from FTS5, else `null`. */
  readonly chunkId: string | null;
  /** Non-negative span start offset within the source document. */
  readonly startOffset: number;
  /** Exclusive span end offset (`endOffset > startOffset`). */
  readonly endOffset: number;
  /** Exact source excerpt covered by this span. */
  readonly quote: string;
  /** Lowercase SHA-256 hex digest of `quote`. */
  readonly quoteSha256: string;
  /** Retrieval backend that produced this span. */
  readonly source: "fts5" | "vault_grep";
  /** Deterministic relevance score used prior to `(docId, startOffset)` sorting. */
  readonly relevanceScore: number;
  /** Whether the owning document already has up-to-date L1 extraction. */
  readonly extractedToL1: boolean;
  /** Whether the owning document is eligible for default L1 extraction. */
  readonly l1Eligible: boolean;
  /** Epistemic attribution tag surfaced in Zone 2 and trailing user turns. */
  readonly tag: typeof UNEXTRACTED_SOURCE_SPAN_TAG | "[source-span]";
}

/** Options accepted by `selectDeterministicL0Spans`. */
export interface SelectDeterministicL0SpansOptions {
  /** User query or search text. */
  readonly query: string;
  /** Local Vault SQLite database holding `doc_locators` and `source_chunks` / FTS5. */
  readonly database?: VaultDatabase;
  /** Optional Vault manifest enabling `grepVaultSources` lexical fallback. */
  readonly manifest?: VaultManifest;
  /** Optional KVCS ledger used to determine which documents are L1-extracted. */
  readonly ledger?: KvcsVaultLedger;
  /** Optional pre-computed KVCS projected state. */
  readonly projected?: ProjectedState | null;
  /** Optional ACL allowlist of permitted `docId`s. */
  readonly allowedDocIds?: ReadonlySet<string> | readonly string[];
  /** Optional ACL allowlist of permitted `sourceRefId`s. */
  readonly allowedSourceRefIds?: readonly string[];
  /** Maximum number of spans to retain (default `8`). */
  readonly topK?: number;
  /** Strict UTF-8 byte budget for formatted `[unextracted-source-span]` blocks (default `4096`). */
  readonly maxBytes?: number;
  /** Optional strict estimated token budget (via `estimateUtf8Tokens`). */
  readonly maxTokens?: number;
  /** When `true`, excludes spans whose owning documents are already L1-extracted. */
  readonly onlyUnextracted?: boolean;
  /** Whether to supplement FTS5 hits with `grepVaultSources` when `manifest` is provided (default `true`). */
  readonly useVaultGrep?: boolean;
  /** Optional L1 eligibility policy overrides. */
  readonly eligibilityPolicy?: L1EligibilityPolicy;
  /** Optional environment overrides for `grepVaultSources` root resolution. */
  readonly env?: EnvMap;
  /** Optional custom root resolver for `grepVaultSources`. */
  readonly rootResolver?: (rootUri: string) => string;
  /** Optional locale for coverage disclosure text. */
  readonly locale?: "en" | "zh-CN";
}

/** Deterministic Top-K L0 span selection output with budget and coverage telemetry. */
export interface SelectDeterministicL0SpansResult {
  /** Selected spans strictly bounded by `topK`/`maxBytes`/`maxTokens` and sorted by `(docId, startOffset)`. */
  readonly spans: readonly L0SourceSpan[];
  /** Total candidate spans discovered before Top-K and byte-budget capping. */
  readonly totalCandidates: number;
  /** Total UTF-8 bytes occupied by `formatL0SpansForTrailingTurn(spans)`. */
  readonly totalFormattedBytes: number;
  /** Estimated tokens occupied by `formatL0SpansForTrailingTurn(spans)`. */
  readonly totalEstimatedTokens: number;
  /** True when candidate spans were dropped or truncated to respect `topK`/`maxBytes`/`maxTokens`. */
  readonly truncated: boolean;
  /** Query-level 3-tier coverage disclosure across the matched documents. */
  readonly coverage: QueryCoverageMetadata;
}

interface InternalSpanCandidate {
  readonly docId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly chunkId: string | null;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly quote: string;
  readonly quoteSha256: string;
  readonly source: "fts5" | "vault_grep";
  readonly relevanceScore: number;
  readonly extractedToL1: boolean;
  readonly l1Eligible: boolean;
  readonly tag: typeof UNEXTRACTED_SOURCE_SPAN_TAG | "[source-span]";
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeSourceRelativePath(rawPath: string): string {
  const unified = rawPath.replace(/\\/g, "/");
  const stripped = unified.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
  return posix.normalize(stripped).normalize("NFC");
}

function toStringSet(
  input: ReadonlySet<string> | readonly string[] | undefined,
): ReadonlySet<string> | null {
  if (input === undefined) {
    return null;
  }
  return input instanceof Set ? input : new Set<string>(input);
}

function extractQueryTokens(query: string): string[] {
  const matches = query.toLowerCase().match(QUERY_TOKEN_PATTERN);
  if (matches === null || matches.length === 0) {
    return [];
  }
  const longTokens = matches.filter((t) => t.length >= 2);
  const selected = longTokens.length > 0 ? longTokens : matches;
  return [...new Set(selected)];
}

function truncateUtf8OnCharBoundary(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) {
    return "";
  }
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return text;
  }
  let out = "";
  let usedBytes = 0;
  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (usedBytes + chBytes > maxBytes) {
      break;
    }
    out += ch;
    usedBytes += chBytes;
  }
  return out;
}

/**
 * Formats a single `L0SourceSpan` with explicit `[unextracted-source-span]` (or
 * `[source-span]`) tag and `(docId, startOffset, endOffset, quoteSha256)` attribution.
 *
 * Time Complexity: O(N), where N is `span.quote.length`.
 * Space Complexity: O(N).
 *
 * @param span Grounded L0 source span.
 * @returns Deterministically formatted attribution header and quote block.
 */
export function formatL0SpanEntry(span: L0SourceSpan): string {
  const header = `${span.tag} (docId=${span.docId}, startOffset=${span.startOffset}, endOffset=${span.endOffset}, quoteSha256=${span.quoteSha256}, path=${span.relativePath})`;
  return `${header}\n${span.quote}`;
}

/**
 * Formats selected L0 spans for injection into the trailing Zone 2 / user turn.
 *
 * Time Complexity: O(B), where B is total formatted bytes.
 * Space Complexity: O(B).
 *
 * @param spans Deterministically sorted `L0SourceSpan` list.
 * @returns Joined multi-block string, or `""` when `spans` is empty.
 */
export function formatL0SpansForTrailingTurn(
  spans: readonly L0SourceSpan[],
): string {
  if (spans.length === 0) {
    return "";
  }
  return spans.map((span) => formatL0SpanEntry(span)).join("\n\n");
}

function compareByRelevanceThenDeterministicOrder(
  a: InternalSpanCandidate,
  b: InternalSpanCandidate,
): number {
  if (a.relevanceScore !== b.relevanceScore) {
    return b.relevanceScore - a.relevanceScore;
  }
  if (a.source !== b.source) {
    return a.source === "fts5" ? -1 : 1;
  }
  const byDoc = compareStrings(a.docId, b.docId);
  if (byDoc !== 0) {
    return byDoc;
  }
  if (a.startOffset !== b.startOffset) {
    return a.startOffset - b.startOffset;
  }
  if (a.endOffset !== b.endOffset) {
    return a.endOffset - b.endOffset;
  }
  return compareStrings(a.quoteSha256, b.quoteSha256);
}

/**
 * Sorts spans deterministically by `(docId, startOffset)` with deterministic
 * tie-breakers (`endOffset`, `quoteSha256`).
 *
 * Time Complexity: O(K log K), where K is `spans.length`.
 * Space Complexity: O(K).
 *
 * @param a First span.
 * @param b Second span.
 * @returns Comparator ordering value.
 */
export function compareL0SpansByDocAndOffset(
  a: Pick<L0SourceSpan, "docId" | "startOffset" | "endOffset" | "quoteSha256">,
  b: Pick<L0SourceSpan, "docId" | "startOffset" | "endOffset" | "quoteSha256">,
): number {
  const byDoc = compareStrings(a.docId, b.docId);
  if (byDoc !== 0) {
    return byDoc;
  }
  if (a.startOffset !== b.startOffset) {
    return a.startOffset - b.startOffset;
  }
  if (a.endOffset !== b.endOffset) {
    return a.endOffset - b.endOffset;
  }
  return compareStrings(a.quoteSha256, b.quoteSha256);
}

function scoreLineTokens(text: string, tokens: readonly string[]): number {
  if (tokens.length === 0) {
    return 1;
  }
  const lower = text.toLowerCase();
  let hits = 0;
  for (const token of tokens) {
    if (lower.includes(token)) {
      hits += 1;
    }
  }
  return Math.max(0.5, hits);
}

function fitsTokenAndByteCap(
  formattedText: string,
  maxBytes: number,
  maxTokens: number | undefined,
): boolean {
  if (Buffer.byteLength(formattedText, "utf8") > maxBytes) {
    return false;
  }
  if (
    maxTokens !== undefined &&
    estimateUtf8Tokens(formattedText) > maxTokens
  ) {
    return false;
  }
  return true;
}

/**
 * Selects bounded Top-K matching L0 spans from SQLite FTS5 (`source_chunks` +
 * `doc_locators`) and optional `grepVaultSources`, tags unextracted spans with
 * `[unextracted-source-span]` + `(docId, startOffset, endOffset, quoteSha256)`,
 * enforces strict UTF-8 byte / token caps, and sorts final selected spans
 * deterministically by `(docId, startOffset)`.
 *
 * Time Complexity: O(C log C + K log K), where C is candidate hits and K is `topK`.
 * Space Complexity: O(C).
 *
 * @param options Query, database/manifest, ACL scope, budgets, and policy overrides.
 * @returns Deterministically sorted spans, byte/token totals, and coverage disclosure.
 * @throws {Error} If `topK` or `maxBytes` or `maxTokens` is invalid.
 */
export function selectDeterministicL0Spans(
  options: SelectDeterministicL0SpansOptions,
): SelectDeterministicL0SpansResult {
  const topK = options.topK ?? DEFAULT_L0_SPAN_TOP_K;
  if (!Number.isInteger(topK) || topK <= 0) {
    throw new Error(
      `L0 span topK must be a positive integer; received ${String(topK)}.`,
    );
  }
  const maxBytes = options.maxBytes ?? DEFAULT_L0_SPAN_MAX_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new Error(
      `L0 span maxBytes must be a positive integer; received ${String(maxBytes)}.`,
    );
  }
  if (
    options.maxTokens !== undefined &&
    (!Number.isInteger(options.maxTokens) || options.maxTokens <= 0)
  ) {
    throw new Error(
      `L0 span maxTokens must be a positive integer; received ${String(options.maxTokens)}.`,
    );
  }

  const trimmedQuery = options.query.trim();
  const allowedDocSet = toStringSet(options.allowedDocIds);
  const allowedSourceSet =
    options.allowedSourceRefIds !== undefined
      ? new Set<string>(options.allowedSourceRefIds)
      : null;

  const vaultCoverage = computeQueryCoverage({
    database: options.database,
    ledger: options.ledger,
    projected: options.projected,
    matchedDocIds: [],
    eligibilityPolicy: options.eligibilityPolicy,
    locale: options.locale,
  }).vaultCoverage;

  const extractedDocSet = new Set(vaultCoverage.l1ExtractedDocIds);
  const locators = options.database?.listAllLocators() ?? [];
  const locatorByDocId = new Map<string, DocLocatorRecord>();
  const locatorBySourcePath = new Map<string, DocLocatorRecord>();
  const retractedDocIds = new Set<string>();
  const retractedSourcePaths = new Set<string>();
  for (const loc of locators) {
    const normalizedRel = normalizeSourceRelativePath(loc.relativePath);
    const normalizedCanonical = normalizeSourceRelativePath(loc.canonicalPath);
    if (loc.status === "retracted") {
      retractedDocIds.add(loc.docId);
      retractedSourcePaths.add(`${loc.sourceRefId}\0${normalizedRel}`);
      retractedSourcePaths.add(`${loc.sourceRefId}\0${normalizedCanonical}`);
      retractedSourcePaths.add(`${loc.sourceRefId}\0${loc.relativePath}`);
      continue;
    }
    locatorByDocId.set(loc.docId, loc);
    locatorBySourcePath.set(`${loc.sourceRefId}\0${normalizedRel}`, loc);
    locatorBySourcePath.set(`${loc.sourceRefId}\0${normalizedCanonical}`, loc);
    locatorBySourcePath.set(`${loc.sourceRefId}\0${loc.relativePath}`, loc);
  }

  const isDocPermitted = (docId: string, sourceRefId: string): boolean => {
    if (allowedDocSet !== null && !allowedDocSet.has(docId)) {
      return false;
    }
    if (allowedSourceSet !== null && !allowedSourceSet.has(sourceRefId)) {
      return false;
    }
    return true;
  };

  if (trimmedQuery.length === 0) {
    return {
      spans: [],
      totalCandidates: 0,
      totalFormattedBytes: 0,
      totalEstimatedTokens: 0,
      truncated: false,
      coverage: computeQueryCoverage({
        database: options.database,
        ledger: options.ledger,
        projected: options.projected,
        matchedDocIds: [],
        eligibilityPolicy: options.eligibilityPolicy,
        locale: options.locale,
      }),
    };
  }

  const deduped = new Map<string, InternalSpanCandidate>();
  const chunkCache = new Map<string, readonly SourceChunkRecord[]>();
  const candidateLimit = Math.max(topK * 4, 32);

  // 1. SQLite FTS5 + source_chunks + doc_locators
  if (options.database !== undefined) {
    const ftsHits = options.database.searchChunksFts(
      trimmedQuery,
      candidateLimit,
    );
    for (const hit of ftsHits) {
      if (retractedDocIds.has(hit.docId)) {
        continue;
      }
      const loc = locatorByDocId.get(hit.docId);
      const sourceRefId = loc?.sourceRefId ?? "unknown";
      const relativePath = loc?.relativePath ?? hit.docId;
      if (!isDocPermitted(hit.docId, sourceRefId)) {
        continue;
      }

      const extractedToL1 = extractedDocSet.has(hit.docId);
      if (options.onlyUnextracted === true && extractedToL1) {
        continue;
      }

      let chunks = chunkCache.get(hit.docId);
      if (chunks === undefined) {
        chunks = options.database.listDocChunks(hit.docId);
        chunkCache.set(hit.docId, chunks);
      }
      const chunk = chunks.find((c) => c.chunkId === hit.chunkId);
      const startOffset = chunk?.startOffset ?? 0;
      const quote = chunk?.content ?? hit.content;
      if (quote.length === 0) {
        continue;
      }
      const endOffset = chunk?.endOffset ?? startOffset + quote.length;
      const quoteSha256 =
        chunk?.quoteSha256 && chunk.quoteSha256.length > 0
          ? chunk.quoteSha256
          : computeQuoteHash(quote);

      const l1Eligible =
        loc !== undefined
          ? classifyL1Eligibility({
              relativePath: loc.relativePath,
              mediaKind: loc.mediaKind,
              status: loc.status,
              chunkCount: chunks.length,
              policy: options.eligibilityPolicy,
            }).eligible
          : true;

      const tag: InternalSpanCandidate["tag"] = extractedToL1
        ? "[source-span]"
        : UNEXTRACTED_SOURCE_SPAN_TAG;

      const key = `${hit.docId}\0${startOffset}\0${endOffset}`;
      const score = Math.max(0.01, -hit.rank);
      const prev = deduped.get(key);
      if (prev === undefined || score > prev.relevanceScore) {
        deduped.set(key, {
          docId: hit.docId,
          sourceRefId,
          relativePath,
          chunkId: hit.chunkId,
          startOffset,
          endOffset,
          quote,
          quoteSha256,
          source: "fts5",
          relevanceScore: score,
          extractedToL1,
          l1Eligible,
          tag,
        });
      }
    }
  }

  // 2. Optional grepVaultSources fallback / supplement for exact symbols & unchunked files
  if (options.manifest !== undefined && options.useVaultGrep !== false) {
    const queryTokens = extractQueryTokens(trimmedQuery);
    const grepPatterns =
      queryTokens.length > 0
        ? [...queryTokens]
            .sort((a, b) => b.length - a.length || compareStrings(a, b))
            .slice(0, 3)
        : [trimmedQuery];

    for (const pattern of grepPatterns) {
      let grepRes;
      try {
        grepRes = grepVaultSources({
          manifest: options.manifest,
          pattern,
          mode: "literal",
          caseSensitive: false,
          allowedSourceRefIds: options.allowedSourceRefIds,
          maxMatches: candidateLimit,
          env: options.env,
          rootResolver: options.rootResolver,
        });
      } catch {
        continue;
      }

      for (const match of grepRes.matches) {
        const normalizedMatchRel = normalizeSourceRelativePath(
          match.relativePath,
        );
        const sourcePathKey = `${match.sourceRefId}\0${normalizedMatchRel}`;
        if (
          retractedSourcePaths.has(sourcePathKey) ||
          retractedSourcePaths.has(
            `${match.sourceRefId}\0${match.relativePath}`,
          )
        ) {
          continue;
        }
        const loc =
          locatorBySourcePath.get(sourcePathKey) ??
          locatorBySourcePath.get(
            `${match.sourceRefId}\0${match.relativePath}`,
          );
        const docId =
          loc?.docId ?? `${match.sourceRefId}:${match.relativePath}`;
        if (
          retractedDocIds.has(docId) ||
          !isDocPermitted(docId, match.sourceRefId)
        ) {
          continue;
        }
        const extractedToL1 = extractedDocSet.has(docId);
        if (options.onlyUnextracted === true && extractedToL1) {
          continue;
        }
        if (match.lineText.length === 0) {
          continue;
        }

        const prefixCols = Math.max(0, match.column - 1);
        const prefixBytes = Buffer.byteLength(
          match.lineText.slice(0, prefixCols),
          "utf8",
        );
        const startOffset = Math.max(0, match.utf8ByteOffset - prefixBytes);
        const endOffset =
          startOffset + Buffer.byteLength(match.lineText, "utf8");
        const quoteSha256 = computeQuoteHash(match.lineText);
        const l1Eligible =
          loc !== undefined
            ? classifyL1Eligibility({
                relativePath: loc.relativePath,
                mediaKind: loc.mediaKind,
                status: loc.status,
                policy: options.eligibilityPolicy,
              }).eligible
            : classifyL1Eligibility({
                relativePath: match.relativePath,
                mediaKind: "text",
                policy: options.eligibilityPolicy,
              }).eligible;

        const tag: InternalSpanCandidate["tag"] = extractedToL1
          ? "[source-span]"
          : UNEXTRACTED_SOURCE_SPAN_TAG;

        const key = `${docId}\0${startOffset}\0${endOffset}`;
        if (!deduped.has(key)) {
          deduped.set(key, {
            docId,
            sourceRefId: match.sourceRefId,
            relativePath: match.relativePath,
            chunkId: null,
            startOffset,
            endOffset,
            quote: match.lineText,
            quoteSha256,
            source: "vault_grep",
            relevanceScore: scoreLineTokens(match.lineText, queryTokens),
            extractedToL1,
            l1Eligible,
            tag,
          });
        }
      }
    }
  }

  // 3. Rank all candidates by relevance, then enforce Top-K + byte/token budget.
  const rankedCandidates = [...deduped.values()].sort(
    compareByRelevanceThenDeterministicOrder,
  );
  const chosen: L0SourceSpan[] = [];
  let truncated = false;

  for (const candidate of rankedCandidates) {
    if (chosen.length >= topK) {
      truncated = true;
      break;
    }

    const tentativeList = [...chosen, candidate];
    tentativeList.sort(compareL0SpansByDocAndOffset);
    const tentativeText = formatL0SpansForTrailingTurn(tentativeList);

    if (fitsTokenAndByteCap(tentativeText, maxBytes, options.maxTokens)) {
      chosen.push(candidate);
      continue;
    }

    // If even the single highest-ranked span exceeds the budget, try safe UTF-8 truncation
    // while keeping quoteSha256 and endOffset truthful.
    if (chosen.length === 0) {
      const effectiveByteLimit =
        options.maxTokens !== undefined
          ? Math.min(maxBytes, options.maxTokens * 4)
          : maxBytes;
      const quoteSize =
        candidate.source === "vault_grep"
          ? Buffer.byteLength(candidate.quote, "utf8")
          : candidate.quote.length;
      const sampleHeader = `${candidate.tag} (docId=${candidate.docId}, startOffset=${candidate.startOffset}, endOffset=${candidate.startOffset + quoteSize}, quoteSha256=${"0".repeat(64)}, path=${candidate.relativePath})\n`;
      const availableQuoteBytes =
        effectiveByteLimit - Buffer.byteLength(sampleHeader, "utf8");
      if (availableQuoteBytes >= 8) {
        const clippedQuote = truncateUtf8OnCharBoundary(
          candidate.quote,
          availableQuoteBytes,
        );
        if (clippedQuote.length > 0) {
          const clippedEndOffset =
            candidate.source === "vault_grep"
              ? candidate.startOffset + Buffer.byteLength(clippedQuote, "utf8")
              : candidate.startOffset + clippedQuote.length;
          const clippedSpan: L0SourceSpan = {
            ...candidate,
            endOffset: clippedEndOffset,
            quote: clippedQuote,
            quoteSha256: computeQuoteHash(clippedQuote),
          };
          const clippedText = formatL0SpansForTrailingTurn([clippedSpan]);
          if (fitsTokenAndByteCap(clippedText, maxBytes, options.maxTokens)) {
            chosen.push(clippedSpan);
            truncated = true;
            break;
          }
        }
      }
    }

    truncated = true;
  }

  // 4. Deterministic (doc_id, start_offset) final ordering for trailing Zone 2 injection.
  chosen.sort(compareL0SpansByDocAndOffset);

  const finalFormatted = formatL0SpansForTrailingTurn(chosen);
  const totalFormattedBytes = Buffer.byteLength(finalFormatted, "utf8");
  const totalEstimatedTokens = estimateUtf8Tokens(finalFormatted);

  const matchedDocIds = [...new Set(chosen.map((span) => span.docId))].sort(
    compareStrings,
  );
  const coverage = computeQueryCoverage({
    database: options.database,
    ledger: options.ledger,
    projected: options.projected,
    matchedDocIds,
    eligibilityPolicy: options.eligibilityPolicy,
    locale: options.locale,
  });

  return {
    spans: chosen,
    totalCandidates: rankedCandidates.length,
    totalFormattedBytes,
    totalEstimatedTokens,
    truncated,
    coverage,
  };
}

/**
 * Produces Zone 2 `SnapshotFact[]` entries carrying honest 3-tier coverage
 * disclosure and bounded `[unextracted-source-span]` L0 spans for injection into
 * the trailing user turn without mutating Zone 1 or historical dialogue.
 *
 * Time Complexity: O(F + S), where F is existing facts and S is span bytes.
 * Space Complexity: O(F + S).
 *
 * @param options Existing Zone 2 facts and deterministic L0 span selection result.
 * @returns Deterministically updated `SnapshotFact[]` array for `compileThreeZoneContext`.
 */
export function buildZone2SnapshotWithL0Fallback(options: {
  readonly baseFacts?: readonly SnapshotFact[];
  readonly spanResult: SelectDeterministicL0SpansResult;
}): readonly SnapshotFact[] {
  const facts: SnapshotFact[] = [];
  for (const fact of options.baseFacts ?? []) {
    if (
      fact.key !== "coverage_disclosure" &&
      fact.key !== "unextracted_source_spans"
    ) {
      facts.push(fact);
    }
  }

  facts.push({
    key: "coverage_disclosure",
    value: formatCoverageDisclosureForZone2(options.spanResult.coverage),
  });

  const formattedSpans = formatL0SpansForTrailingTurn(options.spanResult.spans);
  if (formattedSpans.length > 0) {
    facts.push({
      key: "unextracted_source_spans",
      value: formattedSpans,
    });
  }

  return facts;
}
