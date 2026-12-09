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
import type { VaultDatabase } from "../storage/vault-database.ts";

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
  readonly nowIso?: () => string;
}

/** High-level wrapper binding a live `@kvcs/core` WASM engine to optional SQLite persistence. */
export interface KvcsVaultLedger {
  readonly core: Core;
  readonly engine: KvcsEngine;
  readonly repoId: string;

  /**
   * Validates and commits graph operations into the live WASM engine first,
   * then atomically persists the SHA-256 checksummed commit envelope when a
   * `VaultDatabase` is attached.
   *
   * @param input Commit metadata and ordered `GraphOp` records.
   * @returns Committed and persisted `KvcsCommitEnvelope`.
   * @throws {Error} If commit validation fails or SQLite persistence errors.
   */
  appendCommit(input: AppendKvcsCommitInput): KvcsCommitEnvelope;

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

type PersistedCommitRow = {
  readonly commit_seq: number;
  readonly commit_id: string;
  readonly parent_seq: number | null;
  readonly author: string;
  readonly payload_json: string;
  readonly payload_sha256: string;
  readonly created_at: string;
};

function parseVerifiedEnvelope(
  core: Core,
  row: PersistedCommitRow,
): KvcsCommitEnvelope {
  const payloadJson = String(row.payload_json ?? "");
  const expectedSha256 = String(row.payload_sha256 ?? "");
  const actualSha256 = core.sha256Hex(payloadJson);

  if (actualSha256 !== expectedSha256) {
    throw new Error(
      `KVCS commit integrity check failed at commit_seq=${String(row.commit_seq)} (${String(row.commit_id)}): expected payload_sha256 ${expectedSha256}, computed ${actualSha256}.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadJson);
  } catch (error: unknown) {
    throw new Error(
      `KVCS commit payload JSON parse failed at commit_seq=${String(row.commit_seq)} (${String(row.commit_id)}): ${error instanceof Error ? error.message : String(error)}`,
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
      `KVCS commit envelope at commit_seq=${String(row.commit_seq)} (${String(row.commit_id)}) is malformed.`,
    );
  }

  return parsed as KvcsCommitEnvelope;
}

function replayPersistedCommits(
  core: Core,
  engine: KvcsEngine,
  database: VaultDatabase,
): {
  readonly commits: KvcsCommitEnvelope[];
  readonly commitSeqById: Map<string, number>;
  readonly headCommitSeq: number;
  readonly headCommitId: string | null;
} {
  const rows = database.adapter
    .prepare<PersistedCommitRow>(
      `SELECT
         commit_seq,
         commit_id,
         parent_seq,
         author,
         payload_json,
         payload_sha256,
         created_at
       FROM kvcs_commits
       ORDER BY commit_seq ASC`,
    )
    .all();

  const commits: KvcsCommitEnvelope[] = [];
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
    commitSeqById.set(envelope.commitId, envelope.commitSeq);
    headCommitSeq = envelope.commitSeq;
    headCommitId = envelope.commitId;
  }

  return { commits, commitSeqById, headCommitSeq, headCommitId };
}

/**
 * Loads the `@kvcs/core` WASM runtime, instantiates an isolated `KvcsEngine`,
 * and replays any SHA-256 verified commits persisted in `options.database`.
 * Closes the WASM engine cleanly if verification or replay throws.
 *
 * @param options Repository identifier, optional SQLite `VaultDatabase`, and clock callback.
 * @returns Initialized `KvcsVaultLedger` handle.
 * @throws {Error} If `repoId` is blank, any persisted commit fails SHA-256 verification, or replay fails.
 */
export async function openKvcsVaultLedger(
  options: KvcsVaultLedgerOptions,
): Promise<KvcsVaultLedger> {
  const repoId = options.repoId.trim();
  if (repoId.length === 0) {
    throw new Error("KVCS ledger repoId must be non-empty.");
  }

  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const core = await loadCore();
  const engine = core.createEngine({
    repoId,
    editionKey: options.editionKey ?? repoId,
    mainScopeTitle: options.mainScopeTitle ?? null,
  });

  try {
    const replayed =
      options.database !== undefined
        ? replayPersistedCommits(core, engine, options.database)
        : {
            commits: [] as KvcsCommitEnvelope[],
            commitSeqById: new Map<string, number>(),
            headCommitSeq: 0,
            headCommitId: null as string | null,
          };

    const commits = replayed.commits;
    const commitSeqById = replayed.commitSeqById;
    let headCommitSeq = replayed.headCommitSeq;
    let headCommitId = replayed.headCommitId;
    let closed = false;

    return {
      core,
      engine,
      repoId,

      appendCommit(input: AppendKvcsCommitInput): KvcsCommitEnvelope {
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
          options.database.adapter.transaction(() => {
            options
              .database!.adapter.prepare(
                `INSERT INTO kvcs_commits (
                   commit_seq,
                   commit_id,
                   parent_seq,
                   author,
                   payload_json,
                   payload_sha256,
                   created_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(
                envelope.commitSeq,
                envelope.commitId,
                envelope.parentSeq,
                envelope.author,
                payloadJson,
                payloadSha256,
                envelope.createdAt,
              );
          });
        }

        commits.push(envelope);
        commitSeqById.set(commitId, commitSeq);
        headCommitSeq = commitSeq;
        headCommitId = commitId;
        return envelope;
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
        engine.close();
      },
    };
  } catch (error: unknown) {
    try {
      engine.close();
    } catch {
      // Preserve initial error if closing WASM engine during cleanup also fails.
    }
    throw error;
  }
}
