import {
  KvcsError,
  loadCore,
  type ClosureEvidenceItem,
  type Core,
  type DoctorOptions,
  type DoctorReport,
  type EvidenceBundle,
  type ExplainVisibilityOptions,
  type ExplicitJustificationTuple,
  type GraphOp,
  type JustificationRef,
  type KvcsEngine,
  type OpKind,
  type ProjectOptions,
  type ProjectedState,
  type ProjectedSummary,
  type QcceBuildClosureOptions,
  type QcceCompileIrOptions,
  type QueryIr,
  type SourceSpan,
  type StateDiff,
  type TextChunk,
  type TextSpan,
  type TmsImpactOptions,
  type TmsImpactResult,
  type TmsPolicy,
  type VisibilityExplanation,
} from "@kvcs/core";
import {
  acquireInternalKvcsWriterLease,
  KvcsLedgerGuardError,
  type KvcsWriterLease,
  type KvcsWriterLeaseInfo,
} from "../storage/kvcs-ledger-guard.ts";
import type {
  KvcsCitationClosureEntry,
  KvcsCitationClosureOptions,
  KvcsCommitClosureNode,
  KvcsCommitRecord,
  KvcsDagTraversalOptions,
  KvcsMergeCommitRecord,
  VaultDatabase,
} from "../storage/vault-database.ts";

export { KvcsError };

export type {
  ClosureEvidenceItem,
  Core,
  DoctorOptions,
  DoctorReport,
  EvidenceBundle,
  ExplainVisibilityOptions,
  ExplicitJustificationTuple,
  GraphOp,
  JustificationRef,
  KvcsEngine,
  OpKind,
  ProjectOptions,
  ProjectedState,
  ProjectedSummary,
  QcceBuildClosureOptions,
  QcceCompileIrOptions,
  QueryIr,
  SourceSpan,
  StateDiff,
  TextChunk,
  TextSpan,
  TmsImpactOptions,
  TmsImpactResult,
  TmsPolicy,
  VisibilityExplanation,
};

/** Persisted KVCS commit envelope stored in `kvcs_commits.payload_json`. */
export interface KvcsCommitEnvelope {
  readonly commitSeq: number;
  readonly commitId: string;
  readonly parentSeq: number | null;
  readonly parentIds: readonly string[];
  readonly revealOrdinal: number;
  readonly revealCharEnd: number | null;
  readonly branchName: string;
  readonly primaryScopeId: string;
  readonly stage: string;
  readonly author: string;
  readonly manifestHash: string;
  readonly refName: string | null;
  readonly ops: readonly GraphOp[];
  readonly explicitJustifications: readonly ExplicitJustificationTuple[] | null;
  readonly createdAt: string;
}

/** Input payload accepted by `KvcsVaultLedger.appendCommit`. */
export interface AppendKvcsCommitInput {
  readonly commitId?: string;
  readonly parentIds?: readonly string[];
  readonly revealOrdinal?: number;
  readonly revealCharEnd?: number | null;
  readonly branchName?: string;
  readonly primaryScopeId?: string;
  readonly stage?: string;
  readonly author?: string;
  readonly refName?: string | null;
  readonly ops?: readonly GraphOp[];
  readonly explicitJustifications?:
    readonly ExplicitJustificationTuple[] | null;
  readonly createdAt?: string;
}

/** Configuration options for opening a Vault-backed `@kvcs/core` ledger. */
export interface KvcsVaultLedgerOptions {
  readonly repoId: string;
  readonly editionKey?: string;
  readonly mainScopeTitle?: string | null;
  readonly database?: VaultDatabase;
  readonly readonly?: boolean;
  readonly nowIso?: () => string;
}

/** High-level wrapper binding a live `@kvcs/core` WASM engine to optional SQLite persistence. */
export interface KvcsVaultLedger {
  readonly core: Core;
  readonly engine: KvcsEngine;
  readonly repoId: string;
  readonly readonly: boolean;

  /**
   * Validates and commits graph operations into the live WASM engine first,
   * then atomically persists the SHA-256 checksummed commit envelope and
   * ordered `kvcs_commit_parents` edges when a writable `VaultDatabase` is attached.
   *
   * @param input Commit metadata and ordered `GraphOp` records.
   * @returns Committed and persisted `KvcsCommitEnvelope`.
   * @throws {Error} If commit validation fails, the ledger is read-only/closed, or SQLite persistence errors.
   */
  appendCommit(input: AppendKvcsCommitInput): KvcsCommitEnvelope;

  /**
   * Returns metadata for the exclusive writer lease held by this ledger, or `null`
   * for in-memory or read-only ledgers.
   *
   * @returns Active writer lease info or `null`.
   */
  getWriterLeaseInfo(): KvcsWriterLeaseInfo | null;

  /**
   * Returns direct parent commit identifiers for `commitId` in ordinal order.
   *
   * @param commitId Target commit identifier.
   * @returns Ordered parent commit IDs.
   */
  getCommitParents(commitId: string): readonly string[];

  /**
   * Returns bounded causal ancestors of `commitId` using SQL-native recursive CTEs
   * when backed by `VaultDatabase`, or in-memory DAG traversal otherwise.
   *
   * @param commitId Starting commit identifier.
   * @param options Traversal bounds (`maxDepth`, `includeSelf`, `limit`).
   * @returns Ordered ancestor closure nodes.
   */
  getCommitAncestors(
    commitId: string,
    options?: KvcsDagTraversalOptions,
  ): readonly KvcsCommitClosureNode[];

  /**
   * Returns bounded descendants of `commitId` using SQL-native recursive CTEs
   * when backed by `VaultDatabase`, or in-memory DAG traversal otherwise.
   *
   * @param commitId Starting commit identifier.
   * @param options Traversal bounds (`maxDepth`, `includeSelf`, `limit`).
   * @returns Ordered descendant closure nodes.
   */
  getCommitDescendants(
    commitId: string,
    options?: KvcsDagTraversalOptions,
  ): readonly KvcsCommitClosureNode[];

  /**
   * Lists multi-parent merge commits (`>= 2` parents) with ordinal-ordered parent IDs.
   *
   * @returns Merge commit summaries ordered by ascending `commitSeq`.
   */
  listMergeCommits(): readonly KvcsMergeCommitRecord[];

  /**
   * Resolves grounded document chunks and locators reachable along `options.commitId`'s
   * causal ancestor DAG via indexed SQLite joins (without JSON table scans).
   *
   * @param options Target commit ID, traversal depth limit, and retraction filter.
   * @returns Reachable chunk and document locator entries.
   * @throws {Error} If no `VaultDatabase` is attached to this ledger.
   */
  getCitationClosure(
    options: KvcsCitationClosureOptions,
  ): readonly KvcsCitationClosureEntry[];

  /**
   * Projects deterministic KVCS state at the requested revision and horizon.
   *
   * @param options Revision, horizon, and scope filters.
   * @returns Deterministic projected graph state.
   */
  project(options?: ProjectOptions): ProjectedState;

  /**
   * Projects deterministic entity/assertion/document counts and `state_hash`.
   *
   * @param options Revision, horizon, and scope filters.
   * @returns Compact projected state summary.
   */
  projectSummary(options?: ProjectOptions): ProjectedSummary;

  /**
   * Evaluates Doyle Truth Maintenance System (TMS) cascading impact from a root premise.
   *
   * @param options Root premise identity, horizon bounds, and TMS policy.
   * @returns Tiered impact sets (`invalidated_assertion_ids`, `needs_review_assertion_ids`).
   */
  tmsImpact(options: TmsImpactOptions): TmsImpactResult;

  /**
   * Explains why an assertion or document version is visible or hidden under a horizon.
   *
   * @param options Target assertion/document and horizon parameters.
   * @returns Structured visibility explanation with TMS and horizon reasons.
   */
  explainVisibility(options?: ExplainVisibilityOptions): VisibilityExplanation;

  /**
   * Runs zero-LLM kernel integrity and anchor-resolution checks across commits.
   *
   * @param options Verification flags and optional block source text map.
   * @returns Kernel audit report indicating `ok` status and any violations.
   */
  runDoctor(options?: DoctorOptions): DoctorReport;

  /**
   * Returns the highest committed sequence number (`0` when ledger is empty).
   *
   * @returns Head commit sequence number.
   */
  getHeadCommitSeq(): number;

  /**
   * Returns the head commit identifier (`null` when ledger is empty).
   *
   * @returns Head commit ID or `null`.
   */
  getHeadCommitId(): string | null;

  /**
   * Lists all committed envelopes in ascending `commitSeq` order.
   *
   * @returns Snapshot array of committed envelopes.
   */
  listCommits(): readonly KvcsCommitEnvelope[];

  /**
   * Idempotently closes the underlying `@kvcs/core` WASM engine.
   */
  close(): void;
}

function validateCommitParentIds(
  commitId: string,
  parentIds: readonly string[],
): void {
  const seen = new Set<string>();
  for (const parentId of parentIds) {
    if (parentId.trim().length === 0) {
      throw new KvcsLedgerGuardError(
        "INVALID_COMMIT_PARENT",
        `KVCS commit "${commitId}" contains an empty parentId.`,
      );
    }
    if (parentId === commitId) {
      throw new KvcsLedgerGuardError(
        "INVALID_COMMIT_PARENT",
        `KVCS commit "${commitId}" cannot reference itself as a parent.`,
      );
    }
    if (seen.has(parentId)) {
      throw new KvcsLedgerGuardError(
        "INVALID_COMMIT_PARENT",
        `KVCS commit "${commitId}" contains duplicate parentId "${parentId}".`,
      );
    }
    seen.add(parentId);
  }
}

function parentListsMatch(
  actual: readonly string[],
  expected: readonly string[],
): boolean {
  if (actual.length !== expected.length) {
    return false;
  }
  for (let index = 0; index < actual.length; index += 1) {
    if (actual[index] !== expected[index]) {
      return false;
    }
  }
  return true;
}

function parseVerifiedEnvelope(
  core: Core,
  row: KvcsCommitRecord,
): KvcsCommitEnvelope {
  const payloadJson = String(row.payloadJson ?? "");
  const expectedSha256 = String(row.payloadSha256 ?? "");
  const actualSha256 = core.sha256Hex(payloadJson);

  if (actualSha256 !== expectedSha256) {
    throw new Error(
      `KVCS commit integrity check failed at commit_seq=${String(row.commitSeq)} (${String(row.commitId)}): expected payload_sha256 ${expectedSha256}, computed ${actualSha256}.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadJson);
  } catch (error: unknown) {
    throw new Error(
      `KVCS commit payload JSON parse failed at commit_seq=${String(row.commitSeq)} (${String(row.commitId)}): ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  if (
    parsed === null ||
    typeof parsed !== "object" ||
    !Array.isArray((parsed as { ops?: unknown }).ops) ||
    typeof (parsed as { commitId?: unknown }).commitId !== "string"
  ) {
    throw new Error(
      `KVCS commit envelope at commit_seq=${String(row.commitSeq)} (${String(row.commitId)}) is malformed.`,
    );
  }

  const envelope = parsed as KvcsCommitEnvelope;
  if (!parentListsMatch(row.parentIds, envelope.parentIds ?? [])) {
    throw new Error(
      `KVCS commit parent DAG integrity check failed at commit_seq=${String(row.commitSeq)} (${String(row.commitId)}): kvcs_commit_parents [${row.parentIds.join(", ")}] does not match envelope parentIds [${(envelope.parentIds ?? []).join(", ")}].`,
    );
  }

  return envelope;
}

function replayPersistedCommits(
  core: Core,
  engine: KvcsEngine,
  database: VaultDatabase,
): {
  readonly commits: KvcsCommitEnvelope[];
  readonly commitById: Map<string, KvcsCommitEnvelope>;
  readonly commitSeqById: Map<string, number>;
  readonly headCommitSeq: number;
  readonly headCommitId: string | null;
} {
  const rows = database.listKvcsCommits();

  const commits: KvcsCommitEnvelope[] = [];
  const commitById = new Map<string, KvcsCommitEnvelope>();
  const commitSeqById = new Map<string, number>();
  let headCommitSeq = 0;
  let headCommitId: string | null = null;

  for (const row of rows) {
    const envelope = parseVerifiedEnvelope(core, row);
    engine.insertCommit({
      commitId: envelope.commitId,
      parentIds: envelope.parentIds,
      revealOrdinal: envelope.revealOrdinal,
      revealCharEnd: envelope.revealCharEnd,
      branchName: envelope.branchName,
      primaryScopeId: envelope.primaryScopeId,
      stage: envelope.stage,
      manifestHash: envelope.manifestHash,
      ops: envelope.ops,
      refName: envelope.refName,
      explicitJustifications: envelope.explicitJustifications,
    });
    commits.push(envelope);
    commitById.set(envelope.commitId, envelope);
    commitSeqById.set(envelope.commitId, envelope.commitSeq);
    headCommitSeq = envelope.commitSeq;
    headCommitId = envelope.commitId;
  }

  return { commits, commitById, commitSeqById, headCommitSeq, headCommitId };
}

function traverseInMemoryDag(
  commits: readonly KvcsCommitEnvelope[],
  commitById: ReadonlyMap<string, KvcsCommitEnvelope>,
  startCommitId: string,
  direction: "ancestors" | "descendants",
  options?: KvcsDagTraversalOptions,
): readonly KvcsCommitClosureNode[] {
  if (startCommitId.trim().length === 0) {
    throw new Error("KVCS DAG query requires a non-empty commitId.");
  }
  const maxDepth = options?.maxDepth ?? 64;
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw new Error(
      `KVCS DAG traversal maxDepth must be a non-negative integer; received ${String(maxDepth)}.`,
    );
  }
  const limit = options?.limit ?? 512;
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error(
      `KVCS DAG traversal limit must be a positive integer; received ${String(limit)}.`,
    );
  }
  const includeSelf = Boolean(options?.includeSelf);

  const start = commitById.get(startCommitId);
  if (start === undefined) {
    return [];
  }

  const childrenById = new Map<string, string[]>();
  if (direction === "descendants") {
    for (const commit of commits) {
      for (const parentId of commit.parentIds) {
        let children = childrenById.get(parentId);
        if (children === undefined) {
          children = [];
          childrenById.set(parentId, children);
        }
        children.push(commit.commitId);
      }
    }
  }

  const minDepthById = new Map<string, number>([[startCommitId, 0]]);
  const queue: Array<{ readonly commitId: string; readonly depth: number }> = [
    { commitId: startCommitId, depth: 0 },
  ];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= maxDepth) {
      continue;
    }
    const nextIds =
      direction === "ancestors"
        ? (commitById.get(current.commitId)?.parentIds ?? [])
        : (childrenById.get(current.commitId) ?? []);
    for (const nextId of nextIds) {
      if (!commitById.has(nextId) || minDepthById.has(nextId)) {
        continue;
      }
      const nextDepth = current.depth + 1;
      minDepthById.set(nextId, nextDepth);
      queue.push({ commitId: nextId, depth: nextDepth });
    }
  }

  const results: KvcsCommitClosureNode[] = [];
  for (const [id, depth] of minDepthById) {
    if (!includeSelf && depth === 0) {
      continue;
    }
    const commit = commitById.get(id)!;
    results.push({
      commitSeq: commit.commitSeq,
      commitId: commit.commitId,
      parentSeq: commit.parentSeq,
      author: commit.author,
      createdAt: commit.createdAt,
      depth,
    });
  }

  results.sort((a, b) => {
    if (a.depth !== b.depth) {
      return a.depth - b.depth;
    }
    return direction === "ancestors"
      ? b.commitSeq - a.commitSeq
      : a.commitSeq - b.commitSeq;
  });

  return results.slice(0, limit);
}

/**
 * Loads the `@kvcs/core` WASM runtime, instantiates an isolated `KvcsEngine`,
 * acquires an exclusive writer lease when opened in writable mode with a `VaultDatabase`,
 * and replays any SHA-256 verified commits persisted in `options.database`.
 * Closes the WASM engine and releases any acquired writer lease if verification or replay throws.
 *
 * @param options Repository identifier, optional SQLite `VaultDatabase`, read-only flag, and clock callback.
 * @returns Initialized `KvcsVaultLedger` handle.
 * @throws {Error} If `repoId` is blank, writer lease is locked, any persisted commit fails integrity checks, or replay fails.
 */
export async function openKvcsVaultLedger(
  options: KvcsVaultLedgerOptions,
): Promise<KvcsVaultLedger> {
  const repoId = options.repoId.trim();
  if (repoId.length === 0) {
    throw new Error("KVCS ledger repoId must be non-empty.");
  }

  const isReadonly =
    Boolean(options.readonly) || Boolean(options.database?.isReadonly);
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const core = await loadCore();
  const engine = core.createEngine({
    repoId,
    editionKey: options.editionKey ?? repoId,
    mainScopeTitle: options.mainScopeTitle ?? null,
  });

  let writerLease: KvcsWriterLease | undefined;

  try {
    if (!isReadonly && options.database !== undefined) {
      writerLease = acquireInternalKvcsWriterLease({
        database: options.database,
        filename: options.database.filename,
        repoId,
        core,
        engine,
        acquiredAt: nowIso(),
      });
    }

    const replayed =
      options.database !== undefined
        ? replayPersistedCommits(core, engine, options.database)
        : {
            commits: [] as KvcsCommitEnvelope[],
            commitById: new Map<string, KvcsCommitEnvelope>(),
            commitSeqById: new Map<string, number>(),
            headCommitSeq: 0,
            headCommitId: null as string | null,
          };

    const commits = replayed.commits;
    const commitById = replayed.commitById;
    const commitSeqById = replayed.commitSeqById;
    let headCommitSeq = replayed.headCommitSeq;
    let headCommitId = replayed.headCommitId;
    let closed = false;

    return {
      core,
      engine,
      repoId,
      readonly: isReadonly,

      appendCommit(input: AppendKvcsCommitInput): KvcsCommitEnvelope {
        if (closed) {
          throw new KvcsLedgerGuardError(
            "UNAUTHORIZED_WRITE",
            "Cannot appendCommit on a closed KvcsVaultLedger.",
          );
        }
        if (isReadonly) {
          throw new KvcsLedgerGuardError(
            "READONLY_LEDGER",
            "Cannot appendCommit on a read-only KvcsVaultLedger.",
          );
        }
        if (
          options.database !== undefined &&
          (writerLease === undefined || !writerLease.isActive())
        ) {
          throw new KvcsLedgerGuardError(
            "UNAUTHORIZED_WRITE",
            "Cannot appendCommit: exclusive KVCS writer lease is no longer active.",
          );
        }

        const commitSeq = headCommitSeq + 1;
        const commitId = input.commitId ?? `c:${commitSeq}`;
        if (commitId.trim().length === 0) {
          throw new Error("KVCS commitId must be non-empty.");
        }

        const parentIds = input.parentIds
          ? [...input.parentIds]
          : headCommitId !== null
            ? [headCommitId]
            : [];
        validateCommitParentIds(commitId, parentIds);

        const firstParentId = parentIds[0];
        const parentSeq =
          firstParentId !== undefined
            ? (commitSeqById.get(firstParentId) ?? null)
            : null;
        const revealOrdinal = input.revealOrdinal ?? commitSeq;
        const revealCharEnd = input.revealCharEnd ?? null;
        const branchName = input.branchName ?? "main";
        const primaryScopeId = input.primaryScopeId ?? "scope:main";
        const stage = input.stage ?? "";
        const author = input.author ?? "kveria";
        const refName =
          input.refName === undefined ? "refs/heads/main" : input.refName;
        const ops = [...(input.ops ?? [])];
        const explicitJustifications = input.explicitJustifications
          ? [...input.explicitJustifications]
          : null;
        const createdAt = input.createdAt ?? nowIso();

        const manifestHash = core.computeManifestHash({
          repoId,
          branchName,
          primaryScopeId,
          revealOrdinal,
          revealCharEnd,
          stage,
          parentIds,
          ops,
        });

        // Insert into WASM first so invalid DAG/op commits never pollute SQLite.
        engine.insertCommit({
          commitId,
          parentIds,
          revealOrdinal,
          revealCharEnd,
          branchName,
          primaryScopeId,
          stage,
          manifestHash,
          ops,
          refName,
          explicitJustifications,
        });

        const envelope: KvcsCommitEnvelope = {
          commitSeq,
          commitId,
          parentSeq,
          parentIds,
          revealOrdinal,
          revealCharEnd,
          branchName,
          primaryScopeId,
          stage,
          author,
          manifestHash,
          refName,
          ops,
          explicitJustifications,
          createdAt,
        };

        if (options.database !== undefined) {
          const payloadJson = JSON.stringify(envelope);
          const payloadSha256 = core.sha256Hex(payloadJson);
          options.database.appendKvcsCommit(
            {
              commitSeq: envelope.commitSeq,
              commitId: envelope.commitId,
              parentSeq: envelope.parentSeq,
              parentIds: envelope.parentIds,
              author: envelope.author,
              payloadJson,
              payloadSha256,
              createdAt: envelope.createdAt,
            },
            writerLease!,
          );
        }

        commits.push(envelope);
        commitById.set(commitId, envelope);
        commitSeqById.set(commitId, commitSeq);
        headCommitSeq = commitSeq;
        headCommitId = commitId;
        return envelope;
      },

      getWriterLeaseInfo(): KvcsWriterLeaseInfo | null {
        if (writerLease === undefined || !writerLease.isActive()) {
          return null;
        }
        return {
          leaseId: writerLease.leaseId,
          repoId: writerLease.repoId,
          acquiredAt: writerLease.acquiredAt,
        };
      },

      getCommitParents(commitId: string): readonly string[] {
        if (options.database !== undefined) {
          return options.database
            .getKvcsCommitParents(commitId)
            .map((edge) => edge.parentId);
        }
        return [...(commitById.get(commitId)?.parentIds ?? [])];
      },

      getCommitAncestors(
        commitId: string,
        traversalOptions?: KvcsDagTraversalOptions,
      ): readonly KvcsCommitClosureNode[] {
        if (options.database !== undefined) {
          return options.database.getKvcsCommitAncestors(
            commitId,
            traversalOptions,
          );
        }
        return traverseInMemoryDag(
          commits,
          commitById,
          commitId,
          "ancestors",
          traversalOptions,
        );
      },

      getCommitDescendants(
        commitId: string,
        traversalOptions?: KvcsDagTraversalOptions,
      ): readonly KvcsCommitClosureNode[] {
        if (options.database !== undefined) {
          return options.database.getKvcsCommitDescendants(
            commitId,
            traversalOptions,
          );
        }
        return traverseInMemoryDag(
          commits,
          commitById,
          commitId,
          "descendants",
          traversalOptions,
        );
      },

      listMergeCommits(): readonly KvcsMergeCommitRecord[] {
        if (options.database !== undefined) {
          return options.database.listKvcsMergeCommits();
        }
        return commits
          .filter((commit) => commit.parentIds.length >= 2)
          .map((commit) => ({
            commitSeq: commit.commitSeq,
            commitId: commit.commitId,
            parentCount: commit.parentIds.length,
            parentIds: [...commit.parentIds],
            author: commit.author,
            createdAt: commit.createdAt,
          }));
      },

      getCitationClosure(
        citationOptions: KvcsCitationClosureOptions,
      ): readonly KvcsCitationClosureEntry[] {
        if (options.database === undefined) {
          throw new Error(
            "KVCS citation closure lookup requires an attached VaultDatabase.",
          );
        }
        return options.database.getKvcsCitationClosure(citationOptions);
      },

      project(projectOptions?: ProjectOptions): ProjectedState {
        return engine.project(projectOptions);
      },

      projectSummary(projectOptions?: ProjectOptions): ProjectedSummary {
        return engine.projectSummary(projectOptions);
      },

      tmsImpact(impactOptions: TmsImpactOptions): TmsImpactResult {
        return engine.tmsImpact(impactOptions);
      },

      explainVisibility(
        visibilityOptions?: ExplainVisibilityOptions,
      ): VisibilityExplanation {
        return engine.explainVisibility(visibilityOptions ?? {});
      },

      runDoctor(doctorOptions?: DoctorOptions): DoctorReport {
        return engine.runDoctor(doctorOptions);
      },

      getHeadCommitSeq(): number {
        return headCommitSeq;
      },

      getHeadCommitId(): string | null {
        return headCommitId;
      },

      listCommits(): readonly KvcsCommitEnvelope[] {
        return [...commits];
      },

      close(): void {
        if (closed) {
          return;
        }
        closed = true;
        writerLease?.release();
        engine.close();
      },
    };
  } catch (error: unknown) {
    writerLease?.release();
    try {
      engine.close();
    } catch {
      // Preserve initial error if closing WASM engine during cleanup also fails.
    }
    throw error;
  }
}
