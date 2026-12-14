import type {
  ClosureEvidenceItem,
  KvcsVaultLedger,
  ProjectedState,
  QueryIr,
} from "../kvcs/ledger.ts";
import type { VaultDatabase } from "../storage/vault-database.ts";
import {
  computeQueryCoverage,
  type L1EligibilityPolicy,
  type QueryCoverageMetadata,
} from "./coverage.ts";

/** High-degree structural predicates pruned by default to avoid mega-hub starvation. */
export const STRUCTURAL_HUB_PREDICATES: readonly string[] = [
  "has_topic",
  "has_section",
];

/** Grounded evidence card produced by the 4-stage WASM QCCE closure pipeline. */
export interface GroundedEvidenceCard {
  readonly assertionId: string;
  readonly scopeId: string;
  readonly subjectId: string;
  readonly predicate: string;
  readonly objectRef: string;
  readonly subjectLabel: string | null;
  readonly objectLabel: string | null;
  readonly epistemicStatus: string;
  readonly commitId: string;
  readonly revealOrdinal: number;
  readonly docId: string;
  readonly blockId: string | null;
  readonly charStart: number;
  readonly charEnd: number;
  readonly quote: string;
  readonly quoteSha256: string;
  readonly hopDistance: number;
  readonly needsReview: boolean;
  readonly reviewReasons: readonly string[];
  readonly effectiveFrom: string | null;
  readonly effectiveTo: string | null;
  readonly viaFtsSeed: boolean;
  readonly byteLength: number;
}

/** Input options for `runKvcsQcceQuery`. */
export interface KvcsQcceQueryOptions {
  readonly ledger: KvcsVaultLedger;
  readonly question: string;
  readonly database?: VaultDatabase;
  readonly rev?: string;
  readonly maxRevealOrdinal?: number | null;
  readonly maxCharEnd?: number | null;
  readonly asOf?: string | null;
  readonly scopeId?: string | null;
  readonly scopeFilter?: string | null;
  readonly hops?: number;
  readonly fallbackSeeds?: readonly string[];
  readonly maxClosureItems?: number;
  readonly maxCards?: number;
  readonly maxContextBytes?: number;
  readonly includeStructuralHubs?: boolean;
  readonly includeReviewFlagged?: boolean;
  readonly invalidatedAssertionIds?: ReadonlySet<string> | readonly string[];
  readonly needsReviewAssertionIds?: ReadonlySet<string> | readonly string[];
  readonly allowedDocIds?: ReadonlySet<string> | readonly string[];
  readonly eligibilityPolicy?: L1EligibilityPolicy;
  readonly locale?: "en" | "zh-CN";
}

/** Output structure containing packed evidence cards and explicit rejection counters. */
export interface KvcsQcceQueryResult {
  readonly ir: QueryIr;
  readonly stateHash: string;
  readonly cards: readonly GroundedEvidenceCard[];
  readonly ftsMatchedDocIds: readonly string[];
  readonly seedEntities: readonly string[];
  readonly totalCandidateCount: number;
  readonly rejectedUngroundedCount: number;
  readonly rejectedHubCount: number;
  readonly rejectedInvalidatedCount: number;
  readonly rejectedAclCount: number;
  readonly rejectedOutOfHorizonCount: number;
  readonly totalPackedBytes: number;
  readonly coverage: QueryCoverageMetadata;
}

interface DocBucket {
  readonly docId: string;
  readonly cards: GroundedEvidenceCard[];
}

const DEFAULT_FTS_SEED_LIMIT = 20;
const DEFAULT_MAX_CLOSURE_ITEMS = 512;
const DEFAULT_MAX_CARDS = 8;
const DEFAULT_MAX_CONTEXT_BYTES = 4096;
const QUERY_TOKEN_PATTERN = /[\p{L}\p{N}_-]+/gu;

function toStringSet(
  input: ReadonlySet<string> | readonly string[] | undefined,
): ReadonlySet<string> | null {
  if (input === undefined) {
    return null;
  }
  return input instanceof Set ? input : new Set<string>(input);
}

function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function tokenizeQuery(question: string): string[] {
  const matches = question.toLowerCase().match(QUERY_TOKEN_PATTERN);
  if (matches === null || matches.length === 0) {
    return [];
  }
  const longTokens = matches.filter((token) => token.length >= 2);
  const selected = longTokens.length > 0 ? longTokens : matches;
  return [...new Set(selected)];
}

function collectSeedEntitiesFromState(
  projected: ProjectedState,
  ftsMatchedDocIds: ReadonlySet<string>,
  queryTokens: readonly string[],
  fallbackSeeds: readonly string[] | undefined,
): {
  readonly mergedSeeds: readonly string[];
  readonly ftsSeedEntityIds: ReadonlySet<string>;
} {
  const merged = new Set<string>();
  const ftsSeedEntityIds = new Set<string>();

  if (ftsMatchedDocIds.size > 0) {
    for (const assertion of Object.values(projected.assertions)) {
      const evidence = assertion.evidence as
        { readonly doc_id?: unknown } | undefined;
      const docId = typeof evidence?.doc_id === "string" ? evidence.doc_id : "";
      if (!ftsMatchedDocIds.has(docId)) {
        continue;
      }
      if (
        typeof assertion.subject_id === "string" &&
        assertion.subject_id.length > 0
      ) {
        merged.add(assertion.subject_id);
        ftsSeedEntityIds.add(assertion.subject_id);
      }
      if (
        typeof assertion.object_ref === "string" &&
        assertion.object_ref in projected.entities
      ) {
        merged.add(assertion.object_ref);
        ftsSeedEntityIds.add(assertion.object_ref);
      }
    }

    for (const entityName of Object.values(projected.entity_names)) {
      const evidence = entityName.evidence as
        { readonly doc_id?: unknown } | undefined;
      const docId = typeof evidence?.doc_id === "string" ? evidence.doc_id : "";
      if (!ftsMatchedDocIds.has(docId)) {
        continue;
      }
      if (
        typeof entityName.entity_id === "string" &&
        entityName.entity_id.length > 0
      ) {
        merged.add(entityName.entity_id);
        ftsSeedEntityIds.add(entityName.entity_id);
      }
    }
  }

  if (queryTokens.length > 0) {
    for (const entityName of Object.values(projected.entity_names)) {
      const displayText =
        typeof entityName.display_text === "string"
          ? entityName.display_text.toLowerCase()
          : "";
      const entityId =
        typeof entityName.entity_id === "string" ? entityName.entity_id : "";
      if (displayText.length === 0 || entityId.length === 0) {
        continue;
      }
      if (queryTokens.some((token) => displayText.includes(token))) {
        merged.add(entityId);
      }
    }
  }

  for (const seed of fallbackSeeds ?? []) {
    if (seed.trim().length > 0) {
      merged.add(seed);
    }
  }

  return {
    mergedSeeds: [...merged].sort(compareStrings),
    ftsSeedEntityIds,
  };
}

function isGroundedClosureItem(
  item: ClosureEvidenceItem,
  ledger: KvcsVaultLedger,
): boolean {
  const ev = item.evidence;
  const docId = typeof ev?.doc_id === "string" ? ev.doc_id : "";
  const charStart = ev?.char_start;
  const charEnd = ev?.char_end;
  const quote = typeof ev?.quote === "string" ? ev.quote : "";
  const quoteSha256 =
    typeof ev?.quote_sha256 === "string" ? ev.quote_sha256 : "";

  return (
    docId.trim().length > 0 &&
    typeof charStart === "number" &&
    Number.isInteger(charStart) &&
    charStart >= 0 &&
    typeof charEnd === "number" &&
    Number.isInteger(charEnd) &&
    charEnd > charStart &&
    quote.length > 0 &&
    quoteSha256.trim().toLowerCase() === ledger.core.sha256Hex(quote)
  );
}

function compareCards(
  a: GroundedEvidenceCard,
  b: GroundedEvidenceCard,
): number {
  if (a.hopDistance !== b.hopDistance) {
    return a.hopDistance - b.hopDistance;
  }
  if (a.viaFtsSeed !== b.viaFtsSeed) {
    return a.viaFtsSeed ? -1 : 1;
  }
  if (a.revealOrdinal !== b.revealOrdinal) {
    return b.revealOrdinal - a.revealOrdinal;
  }
  return compareStrings(a.assertionId, b.assertionId);
}

function packCardsRoundRobin(
  validCards: readonly GroundedEvidenceCard[],
  maxCards: number,
  maxContextBytes: number,
): {
  readonly cards: readonly GroundedEvidenceCard[];
  readonly totalPackedBytes: number;
} {
  const bucketsByDoc = new Map<string, GroundedEvidenceCard[]>();
  for (const card of validCards) {
    const existing = bucketsByDoc.get(card.docId);
    if (existing !== undefined) {
      existing.push(card);
    } else {
      bucketsByDoc.set(card.docId, [card]);
    }
  }

  const buckets: DocBucket[] = [];
  for (const [docId, docCards] of bucketsByDoc) {
    docCards.sort(compareCards);
    buckets.push({ docId, cards: docCards });
  }

  buckets.sort((a, b) => {
    const bestA = a.cards[0];
    const bestB = b.cards[0];
    if (bestA === undefined || bestB === undefined) {
      return compareStrings(a.docId, b.docId);
    }
    const cmp = compareCards(bestA, bestB);
    return cmp !== 0 ? cmp : compareStrings(a.docId, b.docId);
  });

  const packed: GroundedEvidenceCard[] = [];
  let totalPackedBytes = 0;
  let round = 0;
  let madeProgress = true;

  while (madeProgress && packed.length < maxCards) {
    madeProgress = false;
    for (const bucket of buckets) {
      const card = bucket.cards[round];
      if (card === undefined) {
        continue;
      }
      madeProgress = true;
      if (totalPackedBytes + card.byteLength <= maxContextBytes) {
        packed.push(card);
        totalPackedBytes += card.byteLength;
        if (packed.length >= maxCards) {
          break;
        }
      }
    }
    round += 1;
  }

  return { cards: packed, totalPackedBytes };
}

/**
 * Executes Kveria's 4-stage hub-free QCCE retrieval pipeline backed by the live
 * `@kvcs/core` WASM engine and optional SQLite FTS5 hybrid seed recall.
 *
 * Stages:
 * 1. Hybrid Seed Recall & IR Compilation: Queries `VaultDatabase.searchChunksFts`,
 *    projects visible state at the requested horizon, resolves matching seeds,
 *    and compiles `QueryIr` via `engine.qcceCompileIr`.
 * 2. Hub-Free Kernel Closure & Horizon Comparison: Invokes `engine.qcceBuildClosure`
 *    and compares against an unfiltered head closure when horizon bounds are active
 *    to count `rejectedOutOfHorizonCount` explicitly (K-6 / K-12).
 * 3. Explicit Invariant Rejection: Enforces K-5 grounding (`doc_id`, span bounds,
 *    UTF-8 SHA-256 `quote_sha256`), mega-hub predicate pruning, TMS invalidation /
 *    review-flagged filtering, and `allowedDocIds` ACL checks.
 * 4. Diversity Round-Robin (`D-RR`) Packing: Buckets valid cards by `docId` and
 *    interleaves 1 card per document until `maxCards` or `maxContextBytes`.
 *
 * Time Complexity: O(M log M), where M is the closure candidate count bounded by `maxClosureItems`.
 * Space Complexity: O(M) for closure validation, document bucketing, and packed cards.
 *
 * @param options Query text, live `KvcsVaultLedger`, horizon bounds, ACLs, and budgets.
 * @returns Packed `GroundedEvidenceCard` list and explicit rejection counters.
 * @throws {Error} If `question` is empty or the underlying WASM engine is closed.
 */
export function runKvcsQcceQuery(
  options: KvcsQcceQueryOptions,
): KvcsQcceQueryResult {
  const question = options.question.trim();
  if (question.length === 0) {
    throw new Error("QCCE query question must be non-empty.");
  }

  const { ledger } = options;
  const rev = options.rev ?? "refs/heads/main";
  const maxRevealOrdinal = options.maxRevealOrdinal ?? null;
  const maxCharEnd = options.maxCharEnd ?? null;
  const asOf = options.asOf ?? null;
  const scopeFilter = options.scopeFilter ?? options.scopeId ?? null;
  const hops = options.hops ?? 2;
  const maxClosureItems = Math.max(
    1,
    Math.floor(options.maxClosureItems ?? DEFAULT_MAX_CLOSURE_ITEMS),
  );
  const maxCards = Math.max(
    1,
    Math.floor(options.maxCards ?? DEFAULT_MAX_CARDS),
  );
  const maxContextBytes = Math.max(
    1,
    Math.floor(options.maxContextBytes ?? DEFAULT_MAX_CONTEXT_BYTES),
  );
  const includeStructuralHubs = options.includeStructuralHubs === true;
  const includeReviewFlagged = options.includeReviewFlagged === true;
  const invalidatedSet =
    toStringSet(options.invalidatedAssertionIds) ?? new Set<string>();
  const needsReviewSet =
    toStringSet(options.needsReviewAssertionIds) ?? new Set<string>();
  const allowedDocSet = toStringSet(options.allowedDocIds);

  // Stage 1: Hybrid FTS5 seed recall + horizon-safe projected seed resolution.
  const ftsMatchedDocIds = new Set<string>();
  if (options.database !== undefined) {
    const ftsHits = options.database.searchChunksFts(
      question,
      DEFAULT_FTS_SEED_LIMIT,
    );
    for (const hit of ftsHits) {
      if (allowedDocSet === null || allowedDocSet.has(hit.docId)) {
        ftsMatchedDocIds.add(hit.docId);
      }
    }
  }

  const projected = ledger.project({
    rev,
    maxRevealOrdinal,
    maxCharEnd,
    asOf,
    scopeFilter,
  });
  const queryTokens = tokenizeQuery(question);
  const { mergedSeeds, ftsSeedEntityIds } = collectSeedEntitiesFromState(
    projected,
    ftsMatchedDocIds,
    queryTokens,
    options.fallbackSeeds,
  );

  const ir = ledger.engine.qcceCompileIr({
    question,
    rev,
    maxRevealOrdinal,
    maxCharEnd,
    asOf,
    hops,
    scopeId: scopeFilter,
    fallbackSeeds: mergedSeeds,
  });

  // Stage 2: Build closure and count out-of-horizon assertions explicitly (K-6 / K-12).
  const bundle = ledger.engine.qcceBuildClosure({
    ir,
    rev,
    maxItems: maxClosureItems,
    includeReviewFlagged: true,
  });

  let rejectedOutOfHorizonCount = 0;
  const hasHorizonFilter =
    maxRevealOrdinal !== null || maxCharEnd !== null || asOf !== null;
  if (hasHorizonFilter) {
    const comparisonSeeds = [
      ...new Set([...mergedSeeds, ...ir.seed_entities]),
    ].sort(compareStrings);
    const unfilteredIr = ledger.engine.qcceCompileIr({
      question,
      rev,
      hops,
      scopeId: scopeFilter,
      fallbackSeeds: comparisonSeeds,
    });
    const unfilteredBundle = ledger.engine.qcceBuildClosure({
      ir: unfilteredIr,
      rev,
      maxItems: maxClosureItems,
      includeReviewFlagged: true,
    });
    const visibleAtHorizonIds = new Set(
      bundle.items.map((item) => item.assertion_id),
    );
    const hiddenAssertionIds = new Set<string>();
    for (const item of unfilteredBundle.items) {
      if (!visibleAtHorizonIds.has(item.assertion_id)) {
        hiddenAssertionIds.add(item.assertion_id);
      }
    }
    rejectedOutOfHorizonCount = hiddenAssertionIds.size;
  }

  // Stage 3: Explicit invariant validation (K-5 grounding, hubs, TMS, ACL).
  let rejectedUngroundedCount = 0;
  let rejectedHubCount = 0;
  let rejectedInvalidatedCount = 0;
  let rejectedAclCount = 0;
  const validCards: GroundedEvidenceCard[] = [];

  for (const item of bundle.items) {
    if (!isGroundedClosureItem(item, ledger)) {
      rejectedUngroundedCount += 1;
      continue;
    }

    if (
      !includeStructuralHubs &&
      STRUCTURAL_HUB_PREDICATES.includes(item.predicate)
    ) {
      rejectedHubCount += 1;
      continue;
    }

    const isInvalidated =
      invalidatedSet.has(item.assertion_id) ||
      item.epistemic_status === "invalidated" ||
      item.epistemic_status === "retracted";
    const isReviewFlagged =
      item.needs_review || needsReviewSet.has(item.assertion_id);
    if (isInvalidated || (!includeReviewFlagged && isReviewFlagged)) {
      rejectedInvalidatedCount += 1;
      continue;
    }

    const docId = item.evidence.doc_id as string;
    if (allowedDocSet !== null && !allowedDocSet.has(docId)) {
      rejectedAclCount += 1;
      continue;
    }

    const quote = item.evidence.quote as string;
    const viaFtsSeed =
      ftsMatchedDocIds.has(docId) ||
      ftsSeedEntityIds.has(item.subject_id) ||
      ftsSeedEntityIds.has(item.object_ref);

    validCards.push({
      assertionId: item.assertion_id,
      scopeId: item.scope_id,
      subjectId: item.subject_id,
      predicate: item.predicate,
      objectRef: item.object_ref,
      subjectLabel: item.subject_label,
      objectLabel: item.object_label,
      epistemicStatus: item.epistemic_status,
      commitId: item.commit_id,
      revealOrdinal: item.reveal_ordinal,
      docId,
      blockId:
        typeof item.evidence.block_id === "string"
          ? item.evidence.block_id
          : null,
      charStart: item.evidence.char_start as number,
      charEnd: item.evidence.char_end as number,
      quote,
      quoteSha256: item.evidence.quote_sha256 as string,
      hopDistance: item.hop_distance,
      needsReview: isReviewFlagged,
      reviewReasons: item.review_reasons,
      effectiveFrom: item.effective_from,
      effectiveTo: item.effective_to,
      viaFtsSeed,
      byteLength: Buffer.byteLength(quote, "utf8"),
    });
  }

  // Stage 4: Diversity Round-Robin (D-RR) packing across distinct docIds.
  const { cards, totalPackedBytes } = packCardsRoundRobin(
    validCards,
    maxCards,
    maxContextBytes,
  );

  const sortedFtsDocIds = [...ftsMatchedDocIds].sort(compareStrings);
  const matchedDocIds = [
    ...new Set([...sortedFtsDocIds, ...cards.map((card) => card.docId)]),
  ].sort(compareStrings);
  const coverage = computeQueryCoverage({
    database: options.database,
    ledger,
    projected,
    matchedDocIds,
    eligibilityPolicy: options.eligibilityPolicy,
    locale: options.locale,
  });

  return {
    ir,
    stateHash: bundle.state_hash,
    cards,
    ftsMatchedDocIds: sortedFtsDocIds,
    seedEntities: [...new Set([...mergedSeeds, ...ir.seed_entities])].sort(
      compareStrings,
    ),
    totalCandidateCount: bundle.items.length,
    rejectedUngroundedCount,
    rejectedHubCount,
    rejectedInvalidatedCount,
    rejectedAclCount,
    rejectedOutOfHorizonCount,
    totalPackedBytes,
    coverage,
  };
}
