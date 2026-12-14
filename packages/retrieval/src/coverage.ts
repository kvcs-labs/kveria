import {
  buildCoverageDisclosure,
  classifyL1Eligibility,
  DEFAULT_L1_EXCLUDED_CODE_EXTENSIONS,
  DEFAULT_L1_EXCLUDED_EXTENSIONS,
  DEFAULT_L1_EXCLUDED_SPREADSHEET_EXTENSIONS,
  formatCoverageDisclosureForZone2,
  fromProjectionCoverageTier,
  L1_EXTRACTED_DOCS_META_KEY,
  toProjectionCoverageTier,
  type CoverageDisclosureCode,
  type DocLocatorStatus,
  type DocMediaKind,
  type ExcludedL1Document,
  type L1EligibilityInput,
  type L1EligibilityPolicy,
  type L1EligibilityReason,
  type L1EligibilityResult,
  type ProjectionCoverageTier,
  type QueryCoverageMetadata,
  type VaultCoverageDisclosure,
  type VaultCoverageReport,
  type VaultCoverageTier,
} from "@kveria/core";
import type {
  DocLocatorRecord,
  KvcsVaultLedger,
  ProjectedState,
  ReconcileVaultResult,
  VaultDatabase,
} from "@kveria/storage";

export {
  buildCoverageDisclosure,
  classifyL1Eligibility,
  DEFAULT_L1_EXCLUDED_CODE_EXTENSIONS,
  DEFAULT_L1_EXCLUDED_EXTENSIONS,
  DEFAULT_L1_EXCLUDED_SPREADSHEET_EXTENSIONS,
  formatCoverageDisclosureForZone2,
  fromProjectionCoverageTier,
  L1_EXTRACTED_DOCS_META_KEY,
  toProjectionCoverageTier,
  type CoverageDisclosureCode,
  type DocLocatorStatus,
  type DocMediaKind,
  type ExcludedL1Document,
  type L1EligibilityInput,
  type L1EligibilityPolicy,
  type L1EligibilityReason,
  type L1EligibilityResult,
  type ProjectionCoverageTier,
  type QueryCoverageMetadata,
  type VaultCoverageDisclosure,
  type VaultCoverageReport,
  type VaultCoverageTier,
};

/** Options accepted by `computeVaultCoverage`. */
export interface ComputeVaultCoverageOptions {
  /** Local Vault SQLite database holding `doc_locators` and `vault_meta`. */
  readonly database?: VaultDatabase;
  /** Optional `@kvcs/core` ledger used to detect L1-extracted entities and assertions. */
  readonly ledger?: KvcsVaultLedger;
  /** Optional pre-computed KVCS projected state to avoid redundant projections. */
  readonly projected?: ProjectedState | null;
  /** Optional explicit locator list overriding `database.listAllLocators()`. */
  readonly locators?: readonly DocLocatorRecord[];
  /** Optional explicit `reconcileVault` output contributing `llmExtractionNeeded` flags. */
  readonly reconcileResult?: ReconcileVaultResult;
  /** Optional explicit set of extracted `docId`s for in-memory or test callers. */
  readonly extractedDocIds?: ReadonlySet<string> | readonly string[];
  /** Optional L1 eligibility policy overrides. */
  readonly eligibilityPolicy?: L1EligibilityPolicy;
  /** Optional locale override for localized disclosure messages (defaults to `"en"`). */
  readonly locale?: "en" | "zh-CN";
}

/** Options accepted by `computeQueryCoverage`. */
export interface ComputeQueryCoverageOptions extends ComputeVaultCoverageOptions {
  /** Document IDs hit by the query (FTS5, QCCE cards, and/or L0 spans). */
  readonly matchedDocIds: readonly string[];
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Collects all `doc_id`s referenced in L1 entities, entity names, or assertions
 * from a projected `@kvcs/core` state.
 *
 * Time Complexity: O(E + N + A), proportional to projected KVCS records.
 * Space Complexity: O(D), where D is distinct covered document IDs.
 *
 * @param projected Projected KVCS state (or `null`/`undefined` when empty).
 * @returns Set of document IDs with materialized KVCS L1 records.
 */
export function extractL1CoveredDocIdsFromProjectedState(
  projected: ProjectedState | null | undefined,
): Set<string> {
  const covered = new Set<string>();
  if (projected === null || projected === undefined) {
    return covered;
  }

  const addEvidenceDocId = (evidence: unknown): void => {
    if (evidence === null || typeof evidence !== "object") {
      return;
    }
    const rawDocId = (evidence as { readonly doc_id?: unknown }).doc_id;
    if (typeof rawDocId === "string" && rawDocId.trim().length > 0) {
      covered.add(rawDocId);
    }
  };

  for (const assertion of Object.values(projected.assertions)) {
    addEvidenceDocId(assertion.evidence);
  }
  for (const entityName of Object.values(projected.entity_names)) {
    addEvidenceDocId(entityName.evidence);
  }
  for (const entity of Object.values(projected.entities)) {
    addEvidenceDocId((entity as { readonly evidence?: unknown }).evidence);
  }

  return covered;
}

/**
 * Reads the persisted `{ [docId]: contentSha256 }` extraction map from `vault_meta`.
 *
 * Time Complexity: O(K), where K is tracked extracted documents.
 * Space Complexity: O(K).
 *
 * @param database Vault SQLite database handle.
 * @returns Map of `docId` to the last L1-extracted `contentSha256`.
 */
export function readL1ExtractedDocShas(
  database: VaultDatabase,
): Record<string, string> {
  const raw = database.getMeta(L1_EXTRACTED_DOCS_META_KEY);
  if (raw === undefined || raw.trim().length === 0) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [docId, sha] of Object.entries(parsed)) {
      if (typeof sha === "string" && docId.trim().length > 0) {
        result[docId] = sha;
      }
    }
    return result;
  } catch {
    return {};
  }
}

type ExtractedDocShaUpdate = {
  readonly docId: string;
  readonly contentSha256: string;
};

function isExtractedDocShaArray(
  updates: Readonly<Record<string, string>> | readonly ExtractedDocShaUpdate[],
): updates is readonly ExtractedDocShaUpdate[] {
  return Array.isArray(updates);
}

/**
 * Records completed L1 extraction content hashes into `vault_meta` so coverage
 * telemetry accurately detects both extracted documents and stale post-edit documents.
 *
 * Time Complexity: O(K + U), where K is existing entries and U is updates.
 * Space Complexity: O(K + U).
 *
 * @param database Writable Vault SQLite database handle.
 * @param updates Map or list of `{ docId, contentSha256 }` pairs to persist.
 * @returns Updated extracted-doc SHA map.
 * @throws {Error} If the database handle is read-only.
 */
export function recordL1ExtractedDocShas(
  database: VaultDatabase,
  updates: Readonly<Record<string, string>> | readonly ExtractedDocShaUpdate[],
): Record<string, string> {
  if (database.isReadonly) {
    throw new Error(
      "Cannot record L1 extraction hashes on a read-only VaultDatabase.",
    );
  }
  const current = readL1ExtractedDocShas(database);
  if (isExtractedDocShaArray(updates)) {
    for (const entry of updates) {
      if (
        entry.docId.trim().length > 0 &&
        entry.contentSha256.trim().length > 0
      ) {
        current[entry.docId] = entry.contentSha256;
      }
    }
  } else {
    for (const [docId, sha] of Object.entries(updates)) {
      if (
        docId.trim().length > 0 &&
        typeof sha === "string" &&
        sha.length > 0
      ) {
        current[docId] = sha;
      }
    }
  }
  database.setMeta(L1_EXTRACTED_DOCS_META_KEY, JSON.stringify(current));
  return current;
}

/**
 * Computes explicit 3-tier L0/L1 coverage telemetry across a Vault, distinguishing
 * L0-indexed documents, L1-eligible documents, L1-extracted documents, default-excluded
 * raw code/spreadsheet documents, and pending `llmExtractionNeeded` documents.
 *
 * Time Complexity: O(D log D + K), where D is tracked locators and K is KVCS records.
 * Space Complexity: O(D + K).
 *
 * @param options Database, optional KVCS ledger/projection, reconcile output, and policy.
 * @returns Deterministic `VaultCoverageReport` with honest disclosure metadata.
 */
export function computeVaultCoverage(
  options: ComputeVaultCoverageOptions,
): VaultCoverageReport {
  const rawLocators =
    options.locators ?? options.database?.listAllLocators() ?? [];
  const activeLocators = rawLocators
    .filter((loc) => loc.status !== "retracted")
    .sort((a, b) => compareStrings(a.docId, b.docId));

  let projected = options.projected;
  if (
    projected === undefined &&
    options.ledger !== undefined &&
    options.ledger.getHeadCommitSeq() > 0
  ) {
    projected = options.ledger.project();
  }

  const kvcsCoveredDocIds = extractL1CoveredDocIdsFromProjectedState(projected);
  const recordedShas =
    options.database !== undefined
      ? readL1ExtractedDocShas(options.database)
      : {};
  const explicitExtractedSet =
    options.extractedDocIds instanceof Set
      ? options.extractedDocIds
      : new Set<string>(options.extractedDocIds ?? []);

  const reconcileNeededDocIds = new Set<string>();
  if (options.reconcileResult !== undefined) {
    for (const change of options.reconcileResult.changes) {
      if (change.llmExtractionNeeded) {
        reconcileNeededDocIds.add(change.docId);
      }
    }
  }

  const l1ExtractedDocIds: string[] = [];
  const pendingL1DocIds: string[] = [];
  const excludedDocs: ExcludedL1Document[] = [];
  let l1EligibleCount = 0;

  if (
    activeLocators.length === 0 &&
    projected !== null &&
    projected !== undefined
  ) {
    const projectedDocIds = Object.keys(projected.documents).sort(
      compareStrings,
    );
    const l0Count = projectedDocIds.length;
    for (const docId of projectedDocIds) {
      if (kvcsCoveredDocIds.has(docId) || explicitExtractedSet.has(docId)) {
        l1ExtractedDocIds.push(docId);
      } else {
        pendingL1DocIds.push(docId);
      }
    }
    l1EligibleCount = projectedDocIds.length;
    const l1Count = l1ExtractedDocIds.length;
    const pendingL1Count = pendingL1DocIds.length;
    const tier: VaultCoverageTier =
      l1Count === 0
        ? "L0_INDEXED"
        : pendingL1Count === 0
          ? "L1_COMPLETE"
          : "L1_PARTIAL";
    return {
      tier,
      projectionCoverage: toProjectionCoverageTier(tier),
      l0Count,
      l1EligibleCount,
      l1Count,
      excludedCount: 0,
      pendingL1Count,
      llmExtractionNeededCount: pendingL1Count,
      l1ExtractedDocIds,
      pendingL1DocIds,
      excludedDocs,
      disclosure: buildCoverageDisclosure({
        tier,
        l0Count,
        l1EligibleCount,
        l1Count,
        excludedCount: 0,
        pendingL1Count,
        locale: options.locale,
      }),
    };
  }

  for (const loc of activeLocators) {
    const eligibility = classifyL1Eligibility({
      relativePath: loc.relativePath,
      mediaKind: loc.mediaKind,
      status: loc.status,
      chunkCount:
        loc.chunkHashes.length > 0
          ? loc.chunkHashes.length
          : options.database !== undefined
            ? options.database.listDocChunks(loc.docId).length
            : undefined,
      policy: options.eligibilityPolicy,
    });

    if (!eligibility.eligible) {
      if (
        eligibility.reason !== "eligible" &&
        eligibility.reason !== "retracted"
      ) {
        excludedDocs.push({
          docId: loc.docId,
          sourceRefId: loc.sourceRefId,
          relativePath: loc.relativePath,
          mediaKind: loc.mediaKind,
          extension: eligibility.extension,
          reason: eligibility.reason,
        });
      }
      continue;
    }

    l1EligibleCount += 1;

    const recordedSha = recordedShas[loc.docId];
    const hasFreshRecordedSha =
      recordedSha !== undefined && recordedSha === loc.contentSha256;
    const hasStaleRecordedSha =
      recordedSha !== undefined && recordedSha !== loc.contentSha256;

    const isExtracted =
      hasFreshRecordedSha ||
      (!reconcileNeededDocIds.has(loc.docId) &&
        !hasStaleRecordedSha &&
        (kvcsCoveredDocIds.has(loc.docId) ||
          explicitExtractedSet.has(loc.docId)));

    if (isExtracted) {
      l1ExtractedDocIds.push(loc.docId);
    } else {
      pendingL1DocIds.push(loc.docId);
    }
  }

  const l0Count = activeLocators.length;
  const l1Count = l1ExtractedDocIds.length;
  const excludedCount = excludedDocs.length;
  const pendingL1Count = pendingL1DocIds.length;

  const tier: VaultCoverageTier =
    l1Count === 0
      ? "L0_INDEXED"
      : pendingL1Count === 0
        ? "L1_COMPLETE"
        : "L1_PARTIAL";

  const excludedDocIdSet = new Set(excludedDocs.map((doc) => doc.docId));
  const llmExtractionNeededSet = new Set(pendingL1DocIds);
  for (const docId of reconcileNeededDocIds) {
    if (!excludedDocIdSet.has(docId)) {
      llmExtractionNeededSet.add(docId);
    }
  }
  const llmExtractionNeededCount = llmExtractionNeededSet.size;

  return {
    tier,
    projectionCoverage: toProjectionCoverageTier(tier),
    l0Count,
    l1EligibleCount,
    l1Count,
    excludedCount,
    pendingL1Count,
    llmExtractionNeededCount,
    l1ExtractedDocIds,
    pendingL1DocIds,
    excludedDocs,
    disclosure: buildCoverageDisclosure({
      tier,
      l0Count,
      l1EligibleCount,
      l1Count,
      excludedCount,
      pendingL1Count,
      locale: options.locale,
    }),
  };
}

/**
 * Computes query-level L0/L1 coverage attribution by intersecting matched
 * document IDs against the Vault's extracted, pending, and excluded sets.
 *
 * Time Complexity: O(D log D + M log M), where D is Vault docs and M is matched docs.
 * Space Complexity: O(D + M).
 *
 * @param options Vault coverage inputs plus `matchedDocIds` touched by the query.
 * @returns `QueryCoverageMetadata` with hit-scoped unextracted warnings.
 */
export function computeQueryCoverage(
  options: ComputeQueryCoverageOptions,
): QueryCoverageMetadata {
  const vaultCoverage = computeVaultCoverage(options);
  const extractedSet = new Set(vaultCoverage.l1ExtractedDocIds);
  const excludedSet = new Set(
    vaultCoverage.excludedDocs.map((doc) => doc.docId),
  );

  const uniqueMatched = [...new Set(options.matchedDocIds)]
    .filter((docId) => docId.trim().length > 0)
    .sort(compareStrings);

  const extractedMatchedDocIds: string[] = [];
  const unextractedMatchedDocIds: string[] = [];
  const excludedMatchedDocIds: string[] = [];

  for (const docId of uniqueMatched) {
    if (extractedSet.has(docId)) {
      extractedMatchedDocIds.push(docId);
    } else if (excludedSet.has(docId)) {
      excludedMatchedDocIds.push(docId);
    } else {
      unextractedMatchedDocIds.push(docId);
    }
  }

  const unextractedOrExcludedHitCount =
    unextractedMatchedDocIds.length + excludedMatchedDocIds.length;
  const includesUnextractedHits =
    unextractedOrExcludedHitCount > 0 ||
    (uniqueMatched.length === 0 && vaultCoverage.tier === "L0_INDEXED");

  const disclosure =
    unextractedOrExcludedHitCount > 0
      ? buildCoverageDisclosure({
          tier: vaultCoverage.tier,
          l0Count: vaultCoverage.l0Count,
          l1EligibleCount: vaultCoverage.l1EligibleCount,
          l1Count: vaultCoverage.l1Count,
          excludedCount: vaultCoverage.excludedCount,
          pendingL1Count: vaultCoverage.pendingL1Count,
          unextractedHitCount: unextractedOrExcludedHitCount,
          locale: options.locale,
        })
      : vaultCoverage.disclosure;

  return {
    vaultCoverage,
    tier: vaultCoverage.tier,
    matchedDocIds: uniqueMatched,
    extractedMatchedDocIds,
    unextractedMatchedDocIds,
    excludedMatchedDocIds,
    includesUnextractedHits,
    disclosure,
  };
}
