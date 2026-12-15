import {
  AgentRuntimeError,
  compileThreeZoneContext,
  estimateAgentTurnCost,
  type AgentProviderConfig,
  type AgentProviderKind,
  type StratifiedCostEstimate,
} from "@kveria/core";
import type {
  DocLocatorRecord,
  GraphOp,
  KvcsVaultLedger,
  ReconcileVaultResult,
  SourceChunkRecord,
  VaultDatabase,
} from "@kveria/storage";
import {
  classifyL1Eligibility,
  computeVaultCoverage,
  recordL1ExtractedDocShas,
  type ExcludedL1Document,
  type L1EligibilityPolicy,
} from "./coverage.ts";

const DEFAULT_EXTRACTION_PROMPT_RULES: readonly string[] = [
  "Extract grounded entities, canonical names, and verifiable assertions from the provided source chunks.",
  "Every extracted assertion must carry exact character offsets and SHA-256 quote hashes.",
];

const DEFAULT_CONFIRMATION_THRESHOLD_USD = 0.000_001;
const DEFAULT_MAX_OUTPUT_TOKENS_PER_DOC = 1024;
const MIN_OUTPUT_TOKENS_PER_DOC = 256;
const DEFAULT_QUEUE_CONCURRENCY = 2;
const MICRO_USD_SCALE = 1_000_000;

/** Origin of an L1 extraction request governing Option 2A zero-surprise-cost checks. */
export type L1ExtractionJobTrigger = "batch" | "on-demand" | "auto";

/** Reason a candidate document is scheduled for L1 extraction. */
export type L1ExtractionCandidateReason = "new" | "edited" | "unextracted";

/** Lifecycle status of an extraction job inside `L1ExtractionQueue`. */
export type L1ExtractionJobStatus =
  "queued" | "running" | "completed" | "cancelled" | "failed";

/** Candidate document eligible for L1 semantic extraction. */
export interface L1ExtractionCandidate {
  /** Stable document identifier. */
  readonly docId: string;
  /** Source reference identifier owning the document. */
  readonly sourceRefId: string;
  /** Source-relative POSIX path. */
  readonly relativePath: string;
  /** NFC-normalized canonical relative path. */
  readonly canonicalPath: string;
  /** Lowercase SHA-256 hex digest of the indexed document content. */
  readonly contentSha256: string;
  /** File size in bytes. */
  readonly byteSize: number;
  /** Indexed chunk count for this document. */
  readonly chunkCount: number;
  /** Loaded L0 `SourceChunkRecord` entries for this document. */
  readonly chunks: readonly SourceChunkRecord[];
  /** Reason this document entered the extraction candidate set. */
  readonly reason: L1ExtractionCandidateReason;
}

/** Per-document token and USD estimate inside `L1ExtractionBatchPlan`. */
export interface L1ExtractionPlanDocument {
  /** Stable document identifier. */
  readonly docId: string;
  /** Source reference identifier owning the document. */
  readonly sourceRefId: string;
  /** Source-relative POSIX path. */
  readonly relativePath: string;
  /** NFC-normalized canonical relative path. */
  readonly canonicalPath: string;
  /** Lowercase SHA-256 hex digest of the indexed document content. */
  readonly contentSha256: string;
  /** File size in bytes. */
  readonly byteSize: number;
  /** Indexed chunk count for this document. */
  readonly chunkCount: number;
  /** Estimated prompt input tokens for extracting this document. */
  readonly estimatedInputTokens: number;
  /** Estimated completion output tokens budgeted for extracting this document. */
  readonly estimatedOutputTokens: number;
  /** Estimated minimum USD spend (input only). */
  readonly estimatedMinUsd: number;
  /** Estimated worst-case USD spend (input + max output). */
  readonly estimatedWorstCaseUsd: number;
  /** Reason this document entered the extraction plan. */
  readonly reason: L1ExtractionCandidateReason;
}

/** Complete `--dry-run` cost & token plan produced by `estimateL1ExtractionBatch`. */
export interface L1ExtractionBatchPlan {
  /** Always `true` indicating an upfront dry-run plan prior to execution. */
  readonly dryRun: true;
  /** Configured provider identifier. */
  readonly providerId: string;
  /** Provider deployment kind (`"cloud"`, `"intranet"`, or `"local"`). */
  readonly providerKind: AgentProviderKind;
  /** Target model identifier. */
  readonly model: string;
  /** True when the configured model is a zero-cost local or intranet endpoint. */
  readonly isFreeLocalModel: boolean;
  /** True when executing this plan requires explicit user confirmation. */
  readonly requiresConfirmation: boolean;
  /** Human-readable cost badge (`"$0 (Local / Intranet)"` or USD range). */
  readonly displayBadge: string;
  /** Deterministically sorted list of planned documents with per-doc estimates. */
  readonly documents: readonly L1ExtractionPlanDocument[];
  /** L0-indexed documents excluded from L1 extraction by default policy. */
  readonly excludedDocuments: readonly ExcludedL1Document[];
  /** Count of L0-indexed documents excluded from this extraction scope. */
  readonly excludedCount: number;
  /** Total L1-eligible documents scheduled in this plan. */
  readonly totalDocuments: number;
  /** Total L0 chunks across all planned documents. */
  readonly totalChunks: number;
  /** Total UTF-8 bytes across all planned document chunks. */
  readonly totalEstimatedBytes: number;
  /** Total estimated input tokens across the batch. */
  readonly totalEstimatedInputTokens: number;
  /** Total estimated output tokens across the batch. */
  readonly totalEstimatedOutputTokens: number;
  /** Total estimated minimum USD spend across the batch. */
  readonly estimatedMinUsd: number;
  /** Total estimated worst-case USD spend across the batch. */
  readonly estimatedWorstCaseUsd: number;
}

/** Policy governing automatic L1 extraction after file reconciliation (Option 2A). */
export interface L1AutoExtractPolicy {
  /** Opt-in toggle permitting automatic L1 extraction strictly for free local/intranet models. */
  readonly allowAutoExtractLocalOnly: boolean;
}

/** Structured decision returned by `evaluateAutoExtractPolicy`. */
export interface AutoExtractPolicyDecision {
  /** Whether automatic file-drop extraction is permitted without user confirmation. */
  readonly allowed: boolean;
  /** Structured explanation code for telemetry and UI disclosure. */
  readonly reason:
    | "allowed_local_free"
    | "disabled_by_policy"
    | "blocked_paid_or_cloud_provider";
  /** True when the configured provider is a zero-cost local or intranet endpoint. */
  readonly isFreeLocalModel: boolean;
}

/** Options accepted by `collectL1ExtractionCandidates` and `estimateL1ExtractionBatch`. */
export interface PlanL1ExtractionOptions {
  /** Local Vault SQLite database holding `doc_locators` and `source_chunks`. */
  readonly database: VaultDatabase;
  /** Target provider configuration used for cost estimation. */
  readonly provider: AgentProviderConfig;
  /** Optional KVCS ledger used to identify already-extracted documents. */
  readonly ledger?: KvcsVaultLedger;
  /** Optional `reconcileVault` output supplying `llmExtractionNeeded` changes. */
  readonly reconcileResult?: ReconcileVaultResult;
  /** Optional explicit document ID allowlist (e.g. query hit subset for on-demand extraction). */
  readonly docIds?: readonly string[];
  /** Optional `SourceRef` ID filter for scoped batch extraction (single-source compatibility). */
  readonly sourceRefId?: string;
  /** Optional multi-`SourceRef` scope filter. */
  readonly sourceRefIds?: readonly string[];
  /** Optional folder scope filters (Vault-relative POSIX directory prefixes). */
  readonly parentDirs?: readonly string[];
  /** Optional explicit Vault-relative file path allowlist (file groups / selection). */
  readonly relativePaths?: readonly string[];
  /** Optional absolute or relative item paths (folders/files) resolved by suffix or relative prefix. */
  readonly itemPaths?: readonly string[];
  /** Optional L1 eligibility policy overrides. */
  readonly eligibilityPolicy?: L1EligibilityPolicy;
  /** Optional Zone 1 extraction rules used for token estimation. */
  readonly systemRules?: readonly string[];
  /** Optional cap on estimated completion tokens per document (default `1024`). */
  readonly maxOutputTokensPerDoc?: number;
  /** Optional USD confirmation threshold forwarded to `estimateAgentTurnCost`. */
  readonly confirmationThresholdUsd?: number;
}

/** Work item passed to the caller-supplied `L1DocumentExtractor`. */
export interface L1ExtractionWorkItem {
  /** Stable document identifier. */
  readonly docId: string;
  /** Source reference identifier owning the document. */
  readonly sourceRefId: string;
  /** Source-relative POSIX path. */
  readonly relativePath: string;
  /** NFC-normalized canonical relative path. */
  readonly canonicalPath: string;
  /** Lowercase SHA-256 hex digest of the indexed document content. */
  readonly contentSha256: string;
  /** Loaded L0 `SourceChunkRecord` entries to extract from. */
  readonly chunks: readonly SourceChunkRecord[];
  /** Per-document token and USD cost estimate from the batch plan. */
  readonly estimatedCost: L1ExtractionPlanDocument;
}

/** Outcome returned by `L1DocumentExtractor` for a single document. */
export interface L1ExtractionDocOutcome {
  /** Optional KVCS graph operations to append atomically when a `ledger` is supplied. */
  readonly kvcsOps?: readonly Omit<GraphOp, "op_order">[];
  /** Optional measured provider USD spend reported for this document. */
  readonly actualUsd?: number;
  /** Optional count of extracted assertions when extractor commits directly to KVCS. */
  readonly assertionsAdded?: number;
}

/** Callback executing L1 extraction for one document under an abort signal. */
export type L1DocumentExtractor = (
  item: L1ExtractionWorkItem,
  signal: AbortSignal,
) => Promise<L1ExtractionDocOutcome | void>;

/** Progress snapshot emitted while an extraction job executes. */
export interface L1ExtractionProgressEvent {
  /** Unique job identifier. */
  readonly jobId: string;
  /** Origin trigger (`"batch"`, `"on-demand"`, or `"auto"`). */
  readonly trigger: L1ExtractionJobTrigger;
  /** Current lifecycle status of the job. */
  readonly status: L1ExtractionJobStatus;
  /** Total documents originally scheduled in the job plan. */
  readonly totalCount: number;
  /** Number of documents completed successfully. */
  readonly completedCount: number;
  /** Number of documents that failed extraction. */
  readonly failedCount: number;
  /** Number of documents cancelled before completion. */
  readonly cancelledCount: number;
  /** Number of documents currently executing in parallel. */
  readonly activeCount: number;
  /** Optional document ID associated with this transition event. */
  readonly currentDocId?: string;
  /** Cumulative measured USD spend accrued so far for this job. */
  readonly actualUsd: number;
}

/** Per-document error summary recorded when extraction fails for a document. */
export interface L1ExtractionDocFailure {
  /** Document identifier that failed extraction. */
  readonly docId: string;
  /** Human-readable error message. */
  readonly error: string;
}

/** Final outcome returned when an `L1ExtractionJob` settles. */
export interface L1ExtractionJobResult {
  /** Unique job identifier. */
  readonly jobId: string;
  /** Origin trigger (`"batch"`, `"on-demand"`, or `"auto"`). */
  readonly trigger: L1ExtractionJobTrigger;
  /** Terminal job status (`"completed"`, `"cancelled"`, or `"failed"`). */
  readonly status: L1ExtractionJobStatus;
  /** Dry-run cost & document plan approved for this job. */
  readonly plan: L1ExtractionBatchPlan;
  /** Document IDs successfully extracted during this job. */
  readonly processedDocIds: readonly string[];
  /** Document IDs skipped because the same `(docId, contentSha256)` was already in flight. */
  readonly skippedDuplicateDocIds: readonly string[];
  /** Per-document failure records. */
  readonly failedDocs: readonly L1ExtractionDocFailure[];
  /** Document IDs cancelled prior to completion. */
  readonly cancelledDocIds: readonly string[];
  /** Total measured USD spend reported across processed documents. */
  readonly actualUsd: number;
  /** ISO-8601 timestamp when the job was enqueued. */
  readonly startedAt: string;
  /** ISO-8601 timestamp when the job settled. */
  readonly finishedAt: string;
}

/** Live handle representing a queued, running, or settled extraction job. */
export interface L1ExtractionJob {
  /** Unique job identifier. */
  readonly jobId: string;
  /** Origin trigger (`"batch"`, `"on-demand"`, or `"auto"`). */
  readonly trigger: L1ExtractionJobTrigger;
  /** Upfront dry-run cost & document plan associated with this job. */
  readonly plan: L1ExtractionBatchPlan;
  /**
   * Returns the latest progress snapshot for this job.
   *
   * @returns Immutable `L1ExtractionProgressEvent`.
   */
  getStatus(): L1ExtractionProgressEvent;
  /**
   * Cancels queued and in-flight documents belonging to this job.
   *
   * @returns Nothing.
   */
  cancel(): void;
  /** Promise resolving to the terminal `L1ExtractionJobResult`. */
  readonly promise: Promise<L1ExtractionJobResult>;
}

/** Aggregate status snapshot across the entire `L1ExtractionQueue`. */
export interface L1ExtractionQueueStatus {
  /** Configured maximum concurrent document extractions. */
  readonly concurrency: number;
  /** Number of jobs currently queued. */
  readonly queuedJobs: number;
  /** Number of jobs currently executing. */
  readonly runningJobs: number;
  /** Number of completed jobs. */
  readonly completedJobs: number;
  /** Number of cancelled jobs. */
  readonly cancelledJobs: number;
  /** Number of failed jobs. */
  readonly failedJobs: number;
  /** Sorted list of document IDs currently running across active jobs. */
  readonly activeDocIds: readonly string[];
  /** Per-job progress snapshots across all tracked jobs. */
  readonly jobs: readonly L1ExtractionProgressEvent[];
}

/** Options accepted by `createL1ExtractionQueue`. */
export interface L1ExtractionQueueOptions {
  /** Local Vault SQLite database handle. */
  readonly database: VaultDatabase;
  /** Target provider configuration governing `$0` local vs. paid confirmation rules. */
  readonly provider: AgentProviderConfig;
  /** Async document extractor callback. */
  readonly extractor: L1DocumentExtractor;
  /** Optional `@kvcs/core` ledger to persist returned `kvcsOps`. */
  readonly ledger?: KvcsVaultLedger;
  /** Maximum concurrent document extractions (default `2`). */
  readonly concurrency?: number;
  /** Optional clock callback for deterministic timestamps in tests. */
  readonly nowIso?: () => string;
  /** Optional ID generator for deterministic job IDs in tests. */
  readonly idGenerator?: () => string;
  /** Optional global progress listener notified on job and document transitions. */
  readonly onProgress?: (event: L1ExtractionProgressEvent) => void;
}

/** Options accepted by `L1ExtractionQueue.enqueue` / `enqueueL1Extraction`. */
export interface EnqueueL1ExtractionOptions {
  /** Extraction trigger origin (`"batch"`, `"on-demand"`, or `"auto"`). */
  readonly trigger: L1ExtractionJobTrigger;
  /** Optional `reconcileVault` output supplying `llmExtractionNeeded` changes. */
  readonly reconcileResult?: ReconcileVaultResult;
  /** Optional explicit document ID subset (e.g. query hit docs for on-demand extraction). */
  readonly docIds?: readonly string[];
  /** Optional `SourceRef` ID filter (single-source compatibility). */
  readonly sourceRefId?: string;
  /** Optional multi-`SourceRef` scope filter. */
  readonly sourceRefIds?: readonly string[];
  /** Optional folder scope filters (Vault-relative POSIX directory prefixes). */
  readonly parentDirs?: readonly string[];
  /** Optional explicit Vault-relative file path allowlist. */
  readonly relativePaths?: readonly string[];
  /** Optional absolute or relative item paths (folders/files). */
  readonly itemPaths?: readonly string[];
  /** Optional L1 eligibility policy overrides. */
  readonly eligibilityPolicy?: L1EligibilityPolicy;
  /** Explicit confirmation flag required for paid/cloud batch or on-demand extraction. */
  readonly confirmed?: boolean;
  /** Async confirmation hook invoked with the upfront `L1ExtractionBatchPlan` when paid/cloud. */
  readonly onConfirmCost?: (
    plan: L1ExtractionBatchPlan,
  ) => Promise<boolean> | boolean;
  /** Optional hard maximum worst-case USD cap for this job. */
  readonly maxBudgetUsd?: number;
  /** Optional auto-extract policy required when `trigger === "auto"`. */
  readonly autoExtractPolicy?: L1AutoExtractPolicy;
  /** Optional caller cancellation signal. */
  readonly signal?: AbortSignal;
  /** Optional job-level progress callback. */
  readonly onProgress?: (event: L1ExtractionProgressEvent) => void;
}

/** Bounded concurrent L1 extraction queue with strict cost gating and cancellation. */
export interface L1ExtractionQueue {
  /**
   * Computes a `--dry-run` extraction plan without enqueueing work or spending tokens.
   *
   * @param options Scoping filters and optional reconcile changes.
   * @returns Upfront token and USD cost plan.
   */
  estimateBatch(
    options?: Omit<PlanL1ExtractionOptions, "database" | "provider" | "ledger">,
  ): L1ExtractionBatchPlan;
  /**
   * Enqueues a batch, on-demand, or policy-gated auto extraction job.
   *
   * @param options Trigger, scope, confirmation, budget cap, and abort signal.
   * @returns Trackable `L1ExtractionJob` handle.
   */
  enqueue(options: EnqueueL1ExtractionOptions): Promise<L1ExtractionJob>;
  /**
   * Cancels a specific active or queued job by ID.
   *
   * @param jobId Target job identifier.
   * @returns True if a matching unfinished job was cancelled.
   */
  cancelJob(jobId: string): boolean;
  /**
   * Cancels all queued and running extraction jobs on this queue.
   *
   * @returns Number of unfinished jobs cancelled.
   */
  cancelAll(): number;
  /**
   * Returns a snapshot of queue concurrency, job counters, and active documents.
   *
   * @returns Immutable `L1ExtractionQueueStatus`.
   */
  getStatus(): L1ExtractionQueueStatus;
  /**
   * Resolves once all currently queued and running jobs settle.
   *
   * @returns Nothing.
   */
  waitForIdle(): Promise<void>;
}

/** Options accepted by `handleReconcileL1Extraction`. */
export interface HandleReconcileL1ExtractionOptions {
  /** Local Vault SQLite database handle. */
  readonly database: VaultDatabase;
  /** Configured model provider. */
  readonly provider: AgentProviderConfig;
  /** Output returned by `reconcileVault`. */
  readonly reconcileResult: ReconcileVaultResult;
  /** Option 2A auto-extract policy (`allowAutoExtractLocalOnly`). */
  readonly autoExtractPolicy: L1AutoExtractPolicy;
  /** Extraction queue used only when policy permits free local auto-extraction. */
  readonly queue?: L1ExtractionQueue;
  /** Optional `@kvcs/core` ledger. */
  readonly ledger?: KvcsVaultLedger;
  /** Optional eligibility policy overrides. */
  readonly eligibilityPolicy?: L1EligibilityPolicy;
  /** Optional abort signal forwarded to auto-enqueued job. */
  readonly signal?: AbortSignal;
}

/** Outcome of evaluating post-reconcile L1 extraction under Option 2A rules. */
export interface HandleReconcileL1ExtractionResult {
  /** Whether an extraction job was automatically enqueued. */
  readonly autoEnqueued: boolean;
  /** Policy decision explaining why auto-extract was allowed or blocked. */
  readonly policyDecision: AutoExtractPolicyDecision;
  /** Dry-run cost & document plan for pending L1-eligible documents. */
  readonly plan: L1ExtractionBatchPlan;
  /** Live job handle present only when `autoEnqueued === true`. */
  readonly job?: L1ExtractionJob;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function roundMicroUsd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value * MICRO_USD_SCALE) / MICRO_USD_SCALE;
}

function formatUsdAmount(value: number): string {
  const safe = roundMicroUsd(value);
  if (safe === 0) {
    return "$0.00";
  }
  if (safe < 0.0001) {
    return `$${safe.toFixed(6)}`;
  }
  if (safe < 0.1) {
    return `$${safe.toFixed(4)}`;
  }
  return `$${safe.toFixed(2)}`;
}

/**
 * Returns `true` strictly when `provider` is a `"local"` or `"intranet"`
 * deployment with zero configured token pricing (`$0`). Cloud providers always
 * return `false`.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param provider Configured agent/extraction provider.
 * @returns True if invoking `provider` incurs zero metered USD cost.
 */
export function isFreeLocalProvider(provider: AgentProviderConfig): boolean {
  if (provider.kind !== "local" && provider.kind !== "intranet") {
    return false;
  }
  if (provider.pricing === undefined) {
    return true;
  }
  return (
    provider.pricing.inputUsdPerMillion === 0 &&
    provider.pricing.outputUsdPerMillion === 0 &&
    (provider.pricing.cachedInputUsdPerMillion ?? 0) === 0 &&
    (provider.pricing.cacheWriteInputUsdPerMillion ?? 0) === 0
  );
}

/**
 * Evaluates Option 2A zero-surprise-cost policy for automatic L1 extraction
 * on file drop / reconciliation: never auto-spends paid or cloud tokens, and
 * allows auto-extraction ONLY when `allowAutoExtractLocalOnly` is `true` AND
 * `isFreeLocalProvider(provider)` is `true`.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param provider Configured model provider.
 * @param policy Auto-extract toggle configuration.
 * @returns Structured `AutoExtractPolicyDecision`.
 */
export function evaluateAutoExtractPolicy(
  provider: AgentProviderConfig,
  policy: L1AutoExtractPolicy,
): AutoExtractPolicyDecision {
  const freeLocal = isFreeLocalProvider(provider);
  if (!policy.allowAutoExtractLocalOnly) {
    return {
      allowed: false,
      reason: "disabled_by_policy",
      isFreeLocalModel: freeLocal,
    };
  }
  if (!freeLocal) {
    return {
      allowed: false,
      reason: "blocked_paid_or_cloud_provider",
      isFreeLocalModel: false,
    };
  }
  return {
    allowed: true,
    reason: "allowed_local_free",
    isFreeLocalModel: true,
  };
}

function normalizeRelativeScopePath(value: string): string {
  const posix = value.trim().replace(/\\/g, "/");
  let start = 0;
  while (
    start + 1 < posix.length &&
    posix[start] === "." &&
    posix[start + 1] === "/"
  ) {
    start += 2;
  }
  let end = posix.length;
  while (end > start && posix[end - 1] === "/") {
    end -= 1;
  }
  return posix.slice(start, end);
}

function normalizeScopeList(
  values: readonly string[] | undefined,
): readonly string[] | null {
  if (values === undefined) {
    return null;
  }
  const normalized = values
    .map((value) => normalizeRelativeScopePath(value))
    .filter((value) => value.length > 0);
  return normalized.length > 0 ? normalized : null;
}

function scopeRecordMatches(
  record: {
    readonly docId: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly canonicalPath?: string;
  },
  scope: {
    readonly docIds: ReadonlySet<string> | null;
    readonly sourceRefIds: ReadonlySet<string> | null;
    readonly legacySourceRefId: string | undefined;
    readonly parentDirs: readonly string[] | null;
    readonly relativePaths: ReadonlySet<string> | null;
    readonly itemPaths: readonly string[] | null;
  },
): boolean {
  if (scope.docIds !== null && !scope.docIds.has(record.docId)) {
    return false;
  }
  if (
    scope.legacySourceRefId !== undefined &&
    record.sourceRefId !== scope.legacySourceRefId
  ) {
    return false;
  }
  if (
    scope.sourceRefIds !== null &&
    !scope.sourceRefIds.has(record.sourceRefId)
  ) {
    return false;
  }
  const rel = normalizeRelativeScopePath(record.relativePath);
  const canonical =
    record.canonicalPath !== undefined
      ? normalizeRelativeScopePath(record.canonicalPath)
      : rel;
  if (scope.parentDirs !== null) {
    const matchesDir = scope.parentDirs.some(
      (dir) =>
        rel === dir ||
        rel.startsWith(`${dir}/`) ||
        canonical === dir ||
        canonical.startsWith(`${dir}/`),
    );
    if (!matchesDir) {
      return false;
    }
  }
  if (scope.relativePaths !== null) {
    const matchesPath =
      scope.relativePaths.has(rel) || scope.relativePaths.has(canonical);
    if (!matchesPath) {
      return false;
    }
  }
  if (scope.itemPaths !== null) {
    const matchesItem = scope.itemPaths.some((item) => {
      if (item === rel || item === canonical) {
        return true;
      }
      if (item.endsWith(`/${rel}`) || item.endsWith(`/${canonical}`)) {
        return true;
      }
      return rel.startsWith(`${item}/`) || canonical.startsWith(`${item}/`);
    });
    if (!matchesItem) {
      return false;
    }
  }
  return true;
}

/**
 * Collects L1-eligible documents needing extraction from `reconcileVault`
 * `llmExtractionNeeded` flags and/or unextracted `doc_locators` in `database`.
 *
 * Time Complexity: O(D log D + C), where D is tracked docs and C is loaded chunks.
 * Space Complexity: O(D + C).
 *
 * @param options Database, optional ledger, reconcile result, and scope filters.
 * @returns Eligible extraction candidates and excluded documents.
 */
export function collectL1ExtractionCandidates(
  options: Omit<
    PlanL1ExtractionOptions,
    | "provider"
    | "systemRules"
    | "maxOutputTokensPerDoc"
    | "confirmationThresholdUsd"
  >,
): {
  readonly candidates: readonly L1ExtractionCandidate[];
  readonly excludedDocuments: readonly ExcludedL1Document[];
} {
  const coverage = computeVaultCoverage({
    database: options.database,
    ledger: options.ledger,
    reconcileResult: options.reconcileResult,
    eligibilityPolicy: options.eligibilityPolicy,
  });

  const locators = options.database.listAllLocators();
  const locatorByDocId = new Map<string, DocLocatorRecord>();
  for (const loc of locators) {
    if (loc.status !== "retracted") {
      locatorByDocId.set(loc.docId, loc);
    }
  }

  const scope = {
    docIds:
      options.docIds !== undefined ? new Set<string>(options.docIds) : null,
    sourceRefIds:
      options.sourceRefIds !== undefined && options.sourceRefIds.length > 0
        ? new Set<string>(options.sourceRefIds)
        : null,
    legacySourceRefId: options.sourceRefId,
    parentDirs: normalizeScopeList(options.parentDirs),
    relativePaths: (() => {
      const normalized = normalizeScopeList(options.relativePaths);
      return normalized !== null ? new Set<string>(normalized) : null;
    })(),
    itemPaths: normalizeScopeList(options.itemPaths),
  };

  const pendingSet = new Set<string>(coverage.pendingL1DocIds);
  const reasonByDocId = new Map<string, L1ExtractionCandidateReason>();
  if (options.reconcileResult !== undefined) {
    for (const change of options.reconcileResult.changes) {
      if (!change.llmExtractionNeeded || !pendingSet.has(change.docId)) {
        continue;
      }
      const loc = locatorByDocId.get(change.docId);
      if (loc === undefined) {
        continue;
      }
      const eligibility = classifyL1Eligibility({
        relativePath: loc.relativePath,
        mediaKind: loc.mediaKind,
        status: loc.status,
        chunkCount:
          loc.chunkHashes.length > 0
            ? loc.chunkHashes.length
            : options.database.listDocChunks(loc.docId).length,
        policy: options.eligibilityPolicy,
      });
      if (eligibility.eligible) {
        reasonByDocId.set(
          change.docId,
          change.action === "added" ? "new" : "edited",
        );
      }
    }
  }

  for (const pendingDocId of coverage.pendingL1DocIds) {
    if (!reasonByDocId.has(pendingDocId)) {
      reasonByDocId.set(pendingDocId, "unextracted");
    }
  }

  const candidates: L1ExtractionCandidate[] = [];
  for (const [docId, reason] of [...reasonByDocId.entries()].sort(([a], [b]) =>
    compareStrings(a, b),
  )) {
    const loc = locatorByDocId.get(docId);
    if (loc === undefined) {
      continue;
    }
    if (!scopeRecordMatches(loc, scope)) {
      continue;
    }
    const chunks = options.database.listDocChunks(docId);
    const chunkCount =
      chunks.length > 0 ? chunks.length : loc.chunkHashes.length;
    if (chunkCount === 0) {
      continue;
    }
    candidates.push({
      docId: loc.docId,
      sourceRefId: loc.sourceRefId,
      relativePath: loc.relativePath,
      canonicalPath: loc.canonicalPath,
      contentSha256: loc.contentSha256,
      byteSize: loc.byteSize,
      chunkCount,
      chunks,
      reason,
    });
  }

  const excludedDocuments = coverage.excludedDocs.filter((doc) =>
    scopeRecordMatches(doc, scope),
  );

  return { candidates, excludedDocuments };
}

/**
 * Builds a `--dry-run` L1 extraction batch plan with per-document token counts
 * and upfront USD cost estimates using `cost-estimator.ts`. Surfaces `$0 (Local / Intranet)`
 * when configured with a free local or intranet model.
 *
 * Time Complexity: O(D log D + B), where D is candidate docs and B is chunk bytes.
 * Space Complexity: O(D).
 *
 * @param options Database, provider pricing config, optional filters, and token limits.
 * @returns `L1ExtractionBatchPlan` suitable for CLI `--dry-run` or UI confirmation cards.
 * @throws {AgentRuntimeError} With `INVALID_CONFIG` if provider pricing or token limits are invalid.
 */
export function estimateL1ExtractionBatch(
  options: PlanL1ExtractionOptions,
): L1ExtractionBatchPlan {
  const maxOutputPerDoc =
    options.maxOutputTokensPerDoc ?? DEFAULT_MAX_OUTPUT_TOKENS_PER_DOC;
  if (!Number.isFinite(maxOutputPerDoc) || maxOutputPerDoc < 0) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      "maxOutputTokensPerDoc must be a finite non-negative number.",
    );
  }
  const confirmationThresholdUsd =
    options.confirmationThresholdUsd ?? DEFAULT_CONFIRMATION_THRESHOLD_USD;
  const systemRules = options.systemRules ?? DEFAULT_EXTRACTION_PROMPT_RULES;

  const { candidates, excludedDocuments } =
    collectL1ExtractionCandidates(options);

  const isFreeLocal = isFreeLocalProvider(options.provider);
  const documents: L1ExtractionPlanDocument[] = [];
  let totalChunks = 0;
  let totalEstimatedBytes = 0;
  let totalEstimatedInputTokens = 0;
  let totalEstimatedOutputTokens = 0;
  let totalMinUsd = 0;
  let totalWorstCaseUsd = 0;
  let previousZone1Sha256: string | undefined;

  for (const candidate of candidates) {
    const chunkText =
      candidate.chunks.length > 0
        ? candidate.chunks.map((c) => c.content).join("\n\n")
        : "x".repeat(Math.max(0, candidate.byteSize));
    const docBytes =
      candidate.chunks.length > 0
        ? Buffer.byteLength(chunkText, "utf8")
        : candidate.byteSize;
    const approxDocTokens = Math.ceil(docBytes / 4);
    const estOutputTokens =
      maxOutputPerDoc === 0
        ? 0
        : Math.min(
            Math.floor(maxOutputPerDoc),
            Math.max(
              MIN_OUTPUT_TOKENS_PER_DOC,
              Math.ceil(approxDocTokens * 0.4),
            ),
          );

    const compiled = compileThreeZoneContext({
      frozenSystemRules: systemRules,
      semiStaticFacts: [
        { key: "doc_id", value: candidate.docId },
        { key: "relative_path", value: candidate.relativePath },
      ],
      dialogue: [
        {
          id: `extract-${candidate.docId}`,
          role: "user",
          content: chunkText,
        },
      ],
      dialogueBudgetBytes: Math.max(4096, docBytes + 1024),
    });

    const estimate: StratifiedCostEstimate = estimateAgentTurnCost({
      compiledContext: compiled,
      previousZone1Sha256,
      provider: options.provider,
      maxOutputTokens: estOutputTokens,
      confirmationThresholdUsd,
      isBatchBuild: true,
    });
    previousZone1Sha256 = compiled.zone1Sha256;

    totalChunks += candidate.chunkCount;
    totalEstimatedBytes += docBytes;
    totalEstimatedInputTokens += estimate.estimatedInputTokens;
    totalEstimatedOutputTokens += estimate.estimatedOutputTokens;
    totalMinUsd = roundMicroUsd(totalMinUsd + estimate.estimatedMinUsd);
    totalWorstCaseUsd = roundMicroUsd(
      totalWorstCaseUsd + estimate.estimatedWorstCaseUsd,
    );

    documents.push({
      docId: candidate.docId,
      sourceRefId: candidate.sourceRefId,
      relativePath: candidate.relativePath,
      canonicalPath: candidate.canonicalPath,
      contentSha256: candidate.contentSha256,
      byteSize: candidate.byteSize,
      chunkCount: candidate.chunkCount,
      estimatedInputTokens: estimate.estimatedInputTokens,
      estimatedOutputTokens: estimate.estimatedOutputTokens,
      estimatedMinUsd: estimate.estimatedMinUsd,
      estimatedWorstCaseUsd: estimate.estimatedWorstCaseUsd,
      reason: candidate.reason,
    });
  }

  // Validate provider pricing even when candidate list is empty on cloud providers.
  if (candidates.length === 0 && !isFreeLocal) {
    const emptyCompiled = compileThreeZoneContext({
      frozenSystemRules: systemRules,
      semiStaticFacts: [],
      dialogue: [],
      dialogueBudgetBytes: 1024,
    });
    estimateAgentTurnCost({
      compiledContext: emptyCompiled,
      provider: options.provider,
      maxOutputTokens: 0,
      confirmationThresholdUsd,
      isBatchBuild: true,
    });
  }

  const displayBadge = isFreeLocal
    ? "$0 (Local / Intranet)"
    : `~${formatUsdAmount(totalMinUsd)}–${formatUsdAmount(totalWorstCaseUsd)}`;

  return {
    dryRun: true,
    providerId: options.provider.id,
    providerKind: options.provider.kind,
    model: options.provider.model,
    isFreeLocalModel: isFreeLocal,
    requiresConfirmation: !isFreeLocal && documents.length > 0,
    displayBadge,
    documents,
    excludedDocuments,
    excludedCount: excludedDocuments.length,
    totalDocuments: documents.length,
    totalChunks,
    totalEstimatedBytes,
    totalEstimatedInputTokens,
    totalEstimatedOutputTokens,
    estimatedMinUsd: totalMinUsd,
    estimatedWorstCaseUsd: totalWorstCaseUsd,
  };
}

/**
 * Creates a bounded-concurrency L1 extraction queue with upfront cost gating,
 * duplicate document coalescing, per-document progress telemetry, and explicit
 * job/queue cancellation.
 *
 * Time Complexity: O(D log D) scheduling overhead across D queued documents.
 * Space Complexity: O(D + J) for active jobs and tracked document states.
 *
 * @param options Database, provider, extractor callback, concurrency, and hooks.
 * @returns `L1ExtractionQueue` instance.
 * @throws {AgentRuntimeError} With `INVALID_CONFIG` if `concurrency` is invalid.
 */
export function createL1ExtractionQueue(
  options: L1ExtractionQueueOptions,
): L1ExtractionQueue {
  const concurrency = options.concurrency ?? DEFAULT_QUEUE_CONCURRENCY;
  if (!Number.isInteger(concurrency) || concurrency <= 0) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `L1 extraction queue concurrency must be a positive integer; received ${String(concurrency)}.`,
    );
  }
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  let jobSeq = 0;
  const idGenerator =
    options.idGenerator ??
    (() => {
      jobSeq += 1;
      return `l1job-${jobSeq}`;
    });

  interface InternalTask {
    readonly jobId: string;
    readonly item: L1ExtractionWorkItem;
    readonly run: () => Promise<void>;
  }

  interface InternalJobState {
    readonly jobId: string;
    readonly trigger: L1ExtractionJobTrigger;
    readonly plan: L1ExtractionBatchPlan;
    status: L1ExtractionJobStatus;
    readonly processedDocIds: string[];
    readonly skippedDuplicateDocIds: string[];
    readonly failedDocs: L1ExtractionDocFailure[];
    readonly cancelledDocIds: string[];
    readonly activeDocIds: Set<string>;
    readonly abortController: AbortController;
    actualUsd: number;
    readonly startedAt: string;
    finishedAt?: string;
    readonly onProgress?: (event: L1ExtractionProgressEvent) => void;
    readonly resolvePromise: (result: L1ExtractionJobResult) => void;
    remainingDocs: number;
    settled: boolean;
  }

  const jobsById = new Map<string, InternalJobState>();
  const inFlightKeys = new Set<string>();
  const pendingTasks: InternalTask[] = [];
  let runningWorkers = 0;
  const idleWaiters: Array<() => void> = [];

  function snapshotJob(job: InternalJobState): L1ExtractionProgressEvent {
    return {
      jobId: job.jobId,
      trigger: job.trigger,
      status: job.status,
      totalCount: job.plan.totalDocuments,
      completedCount: job.processedDocIds.length,
      failedCount: job.failedDocs.length,
      cancelledCount: job.cancelledDocIds.length,
      activeCount: job.activeDocIds.size,
      actualUsd: job.actualUsd,
    };
  }

  function emitProgress(job: InternalJobState, currentDocId?: string): void {
    const event: L1ExtractionProgressEvent = {
      ...snapshotJob(job),
      ...(currentDocId !== undefined ? { currentDocId } : {}),
    };
    job.onProgress?.(event);
    options.onProgress?.(event);
  }

  function maybeNotifyIdle(): void {
    if (runningWorkers > 0 || pendingTasks.length > 0) {
      return;
    }
    const anyActiveJob = [...jobsById.values()].some(
      (job) => job.status === "queued" || job.status === "running",
    );
    if (anyActiveJob) {
      return;
    }
    while (idleWaiters.length > 0) {
      const resolve = idleWaiters.shift();
      resolve?.();
    }
  }

  function settleJobIfDone(job: InternalJobState): void {
    if (job.settled || job.remainingDocs > 0) {
      return;
    }
    job.settled = true;
    job.finishedAt = nowIso();
    if (job.abortController.signal.aborted) {
      job.status = "cancelled";
    } else if (job.failedDocs.length > 0 && job.processedDocIds.length === 0) {
      job.status = "failed";
    } else {
      job.status = "completed";
    }
    emitProgress(job);
    job.resolvePromise({
      jobId: job.jobId,
      trigger: job.trigger,
      status: job.status,
      plan: job.plan,
      processedDocIds: [...job.processedDocIds],
      skippedDuplicateDocIds: [...job.skippedDuplicateDocIds],
      failedDocs: [...job.failedDocs],
      cancelledDocIds: [...job.cancelledDocIds],
      actualUsd: job.actualUsd,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    });
    maybeNotifyIdle();
  }

  function pumpQueue(): void {
    while (runningWorkers < concurrency && pendingTasks.length > 0) {
      const task = pendingTasks.shift();
      if (task === undefined) {
        break;
      }
      runningWorkers += 1;
      void task.run().finally(() => {
        runningWorkers -= 1;
        pumpQueue();
        maybeNotifyIdle();
      });
    }
  }

  function cancelJobInternal(job: InternalJobState): boolean {
    if (
      job.settled ||
      job.status === "completed" ||
      job.status === "cancelled" ||
      job.status === "failed"
    ) {
      return false;
    }
    job.abortController.abort(
      new DOMException("L1 extraction job cancelled.", "AbortError"),
    );

    // Drain queued tasks belonging to this job immediately.
    for (let i = pendingTasks.length - 1; i >= 0; i -= 1) {
      const task = pendingTasks[i]!;
      if (task.jobId === job.jobId) {
        pendingTasks.splice(i, 1);
        inFlightKeys.delete(`${task.item.docId}\0${task.item.contentSha256}`);
        job.cancelledDocIds.push(task.item.docId);
        job.remainingDocs -= 1;
      }
    }
    settleJobIfDone(job);
    return true;
  }

  return {
    estimateBatch(scopeOptions = {}) {
      return estimateL1ExtractionBatch({
        database: options.database,
        provider: options.provider,
        ledger: options.ledger,
        ...scopeOptions,
      });
    },

    async enqueue(
      enqueueOptions: EnqueueL1ExtractionOptions,
    ): Promise<L1ExtractionJob> {
      if (enqueueOptions.signal?.aborted) {
        throw new AgentRuntimeError(
          "ABORTED",
          "L1 extraction enqueue aborted by caller.",
        );
      }

      const plan = estimateL1ExtractionBatch({
        database: options.database,
        provider: options.provider,
        ledger: options.ledger,
        reconcileResult: enqueueOptions.reconcileResult,
        docIds: enqueueOptions.docIds,
        sourceRefId: enqueueOptions.sourceRefId,
        sourceRefIds: enqueueOptions.sourceRefIds,
        parentDirs: enqueueOptions.parentDirs,
        relativePaths: enqueueOptions.relativePaths,
        itemPaths: enqueueOptions.itemPaths,
        eligibilityPolicy: enqueueOptions.eligibilityPolicy,
      });

      // Strict Option 2A zero-surprise-cost rule:
      // never auto-extract with paid or cloud models.
      if (enqueueOptions.trigger === "auto") {
        const policy = enqueueOptions.autoExtractPolicy ?? {
          allowAutoExtractLocalOnly: false,
        };
        const decision = evaluateAutoExtractPolicy(options.provider, policy);
        if (!decision.allowed) {
          throw new AgentRuntimeError(
            "COST_CONFIRMATION_DECLINED",
            `Automatic L1 extraction blocked (${decision.reason}) for provider "${options.provider.id}".`,
          );
        }
      }

      if (
        enqueueOptions.maxBudgetUsd !== undefined &&
        (!Number.isFinite(enqueueOptions.maxBudgetUsd) ||
          enqueueOptions.maxBudgetUsd < 0)
      ) {
        throw new AgentRuntimeError(
          "INVALID_CONFIG",
          "maxBudgetUsd must be a finite non-negative number.",
        );
      }
      if (
        enqueueOptions.maxBudgetUsd !== undefined &&
        plan.estimatedWorstCaseUsd > enqueueOptions.maxBudgetUsd
      ) {
        throw new AgentRuntimeError(
          "BUDGET_CAP_EXCEEDED",
          `Estimated extraction cost ${plan.displayBadge} exceeds maxBudgetUsd ($${enqueueOptions.maxBudgetUsd}).`,
        );
      }

      if (plan.requiresConfirmation) {
        let approved = enqueueOptions.confirmed === true;
        if (!approved && enqueueOptions.onConfirmCost !== undefined) {
          approved = await enqueueOptions.onConfirmCost(plan);
        }
        if (enqueueOptions.signal?.aborted) {
          throw new AgentRuntimeError(
            "ABORTED",
            "L1 extraction enqueue aborted by caller.",
          );
        }
        if (!approved) {
          throw new AgentRuntimeError(
            "COST_CONFIRMATION_DECLINED",
            `Paid L1 extraction (${plan.displayBadge}) requires explicit user confirmation.`,
          );
        }
      }

      const jobId = idGenerator();
      const abortController = new AbortController();
      const startedAt = nowIso();

      let resolvePromiseFn: (result: L1ExtractionJobResult) => void = () => {};
      const promise = new Promise<L1ExtractionJobResult>((resolve) => {
        resolvePromiseFn = resolve;
      });

      const jobState: InternalJobState = {
        jobId,
        trigger: enqueueOptions.trigger,
        plan,
        status: plan.totalDocuments === 0 ? "completed" : "queued",
        processedDocIds: [],
        skippedDuplicateDocIds: [],
        failedDocs: [],
        cancelledDocIds: [],
        activeDocIds: new Set<string>(),
        abortController,
        actualUsd: 0,
        startedAt,
        onProgress: enqueueOptions.onProgress,
        resolvePromise: resolvePromiseFn,
        remainingDocs: plan.totalDocuments,
        settled: false,
      };
      jobsById.set(jobId, jobState);

      if (enqueueOptions.signal !== undefined) {
        enqueueOptions.signal.addEventListener(
          "abort",
          () => {
            cancelJobInternal(jobState);
          },
          { once: true },
        );
      }

      if (plan.totalDocuments === 0) {
        settleJobIfDone(jobState);
      } else {
        const chunkLookup = new Map<string, readonly SourceChunkRecord[]>();
        for (const docPlan of plan.documents) {
          chunkLookup.set(
            docPlan.docId,
            options.database.listDocChunks(docPlan.docId),
          );
        }

        for (const docPlan of plan.documents) {
          const dedupKey = `${docPlan.docId}\0${docPlan.contentSha256}`;
          if (inFlightKeys.has(dedupKey)) {
            jobState.skippedDuplicateDocIds.push(docPlan.docId);
            jobState.remainingDocs -= 1;
            continue;
          }
          inFlightKeys.add(dedupKey);

          const workItem: L1ExtractionWorkItem = {
            docId: docPlan.docId,
            sourceRefId: docPlan.sourceRefId,
            relativePath: docPlan.relativePath,
            canonicalPath: docPlan.canonicalPath,
            contentSha256: docPlan.contentSha256,
            chunks: chunkLookup.get(docPlan.docId) ?? [],
            estimatedCost: docPlan,
          };

          pendingTasks.push({
            jobId,
            item: workItem,
            run: async () => {
              if (jobState.abortController.signal.aborted) {
                inFlightKeys.delete(dedupKey);
                jobState.cancelledDocIds.push(workItem.docId);
                jobState.remainingDocs -= 1;
                settleJobIfDone(jobState);
                return;
              }

              jobState.status = "running";
              jobState.activeDocIds.add(workItem.docId);
              emitProgress(jobState, workItem.docId);

              try {
                const outcome = await options.extractor(
                  workItem,
                  jobState.abortController.signal,
                );
                if (jobState.abortController.signal.aborted) {
                  jobState.cancelledDocIds.push(workItem.docId);
                } else {
                  if (
                    outcome !== undefined &&
                    outcome.kvcsOps !== undefined &&
                    outcome.kvcsOps.length > 0 &&
                    options.ledger !== undefined
                  ) {
                    const opsWithOrder: GraphOp[] = outcome.kvcsOps.map(
                      (op, idx) => ({
                        ...op,
                        op_order: idx,
                      }),
                    );
                    options.ledger.appendCommit({
                      createdAt: nowIso(),
                      ops: opsWithOrder,
                    });
                  }
                  if (!options.database.isReadonly) {
                    recordL1ExtractedDocShas(options.database, [
                      {
                        docId: workItem.docId,
                        contentSha256: workItem.contentSha256,
                      },
                    ]);
                  }
                  if (
                    outcome !== undefined &&
                    outcome.actualUsd !== undefined &&
                    Number.isFinite(outcome.actualUsd) &&
                    outcome.actualUsd >= 0
                  ) {
                    jobState.actualUsd = roundMicroUsd(
                      jobState.actualUsd + outcome.actualUsd,
                    );
                  }
                  jobState.processedDocIds.push(workItem.docId);
                }
              } catch (error: unknown) {
                const isAbort =
                  jobState.abortController.signal.aborted ||
                  (error instanceof DOMException &&
                    error.name === "AbortError") ||
                  (error instanceof Error && error.name === "AbortError");
                if (isAbort) {
                  jobState.cancelledDocIds.push(workItem.docId);
                } else {
                  const message =
                    error instanceof Error ? error.message : String(error);
                  jobState.failedDocs.push({
                    docId: workItem.docId,
                    error: message,
                  });
                }
              } finally {
                inFlightKeys.delete(dedupKey);
                jobState.activeDocIds.delete(workItem.docId);
                jobState.remainingDocs -= 1;
                emitProgress(jobState, workItem.docId);
                settleJobIfDone(jobState);
              }
            },
          });
        }

        settleJobIfDone(jobState);
        pumpQueue();
      }

      return {
        jobId,
        trigger: enqueueOptions.trigger,
        plan,
        getStatus: () => snapshotJob(jobState),
        cancel: () => {
          cancelJobInternal(jobState);
        },
        promise,
      };
    },

    cancelJob(jobId: string): boolean {
      const job = jobsById.get(jobId);
      if (job === undefined) {
        return false;
      }
      return cancelJobInternal(job);
    },

    cancelAll(): number {
      let count = 0;
      for (const job of jobsById.values()) {
        if (cancelJobInternal(job)) {
          count += 1;
        }
      }
      return count;
    },

    getStatus(): L1ExtractionQueueStatus {
      let queuedJobs = 0;
      let runningJobs = 0;
      let completedJobs = 0;
      let cancelledJobs = 0;
      let failedJobs = 0;
      const activeDocIds: string[] = [];
      const jobs: L1ExtractionProgressEvent[] = [];

      for (const job of jobsById.values()) {
        jobs.push(snapshotJob(job));
        for (const docId of job.activeDocIds) {
          activeDocIds.push(docId);
        }
        switch (job.status) {
          case "queued":
            queuedJobs += 1;
            break;
          case "running":
            runningJobs += 1;
            break;
          case "completed":
            completedJobs += 1;
            break;
          case "cancelled":
            cancelledJobs += 1;
            break;
          case "failed":
            failedJobs += 1;
            break;
        }
      }

      activeDocIds.sort(compareStrings);
      return {
        concurrency,
        queuedJobs,
        runningJobs,
        completedJobs,
        cancelledJobs,
        failedJobs,
        activeDocIds,
        jobs,
      };
    },

    waitForIdle(): Promise<void> {
      const hasWork =
        runningWorkers > 0 ||
        pendingTasks.length > 0 ||
        [...jobsById.values()].some(
          (job) => job.status === "queued" || job.status === "running",
        );
      if (!hasWork) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        idleWaiters.push(resolve);
      });
    },
  };
}

/**
 * Convenience wrapper matching `enqueueL1Extraction(queue, options)` ergonomics.
 *
 * Time Complexity: O(D log D) scheduling overhead.
 * Space Complexity: O(D).
 *
 * @param queue Active `L1ExtractionQueue` instance.
 * @param options Enqueue trigger, scope, confirmation, and cancellation options.
 * @returns Live `L1ExtractionJob` handle.
 */
export function enqueueL1Extraction(
  queue: L1ExtractionQueue,
  options: EnqueueL1ExtractionOptions,
): Promise<L1ExtractionJob> {
  return queue.enqueue(options);
}

/**
 * Evaluates post-reconciliation file-drop extraction under strict Option 2A rules:
 * never triggers paid/cloud LLM extraction automatically; returns the upfront
 * dry-run cost plan and only enqueues when `allowAutoExtractLocalOnly === true`
 * AND the configured model is free local/intranet.
 *
 * Time Complexity: O(D log D + B).
 * Space Complexity: O(D).
 *
 * @param options Database, provider, reconcile result, policy, and optional queue.
 * @returns Auto-enqueue decision, upfront batch plan, and optional live job.
 */
export async function handleReconcileL1Extraction(
  options: HandleReconcileL1ExtractionOptions,
): Promise<HandleReconcileL1ExtractionResult> {
  const plan = estimateL1ExtractionBatch({
    database: options.database,
    provider: options.provider,
    ledger: options.ledger,
    reconcileResult: options.reconcileResult,
    eligibilityPolicy: options.eligibilityPolicy,
  });

  const policyDecision = evaluateAutoExtractPolicy(
    options.provider,
    options.autoExtractPolicy,
  );

  if (
    !policyDecision.allowed ||
    plan.totalDocuments === 0 ||
    options.queue === undefined
  ) {
    return {
      autoEnqueued: false,
      policyDecision,
      plan,
    };
  }

  const job = await options.queue.enqueue({
    trigger: "auto",
    reconcileResult: options.reconcileResult,
    eligibilityPolicy: options.eligibilityPolicy,
    autoExtractPolicy: options.autoExtractPolicy,
    signal: options.signal,
  });

  return {
    autoEnqueued: true,
    policyDecision,
    plan,
    job,
  };
}
