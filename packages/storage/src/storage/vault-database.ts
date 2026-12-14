import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  DocLocatorStatus,
  DocMediaKind,
  VisualAnnotationBbox,
  VisualAnnotationEntry,
  VisualAnnotationInput,
  VisualAnnotationOcrProvenance,
} from "@kveria/core";
import {
  createGuardedSqliteAdapter,
  getKvcsWriterLeaseInfoForDatabase,
  KvcsLedgerGuardError,
  type KvcsLedgerGuardErrorCode,
  type KvcsWriterLease,
  type KvcsWriterLeaseInfo,
  releaseKvcsWriterLeaseForDatabase,
  verifyKvcsWriterLeaseForDatabase,
} from "./kvcs-ledger-guard.ts";
import {
  openSqliteAdapter,
  type SqliteAdapter,
  type SqliteDriverKind,
  type SqliteRow,
} from "./sqlite-adapter.ts";
import { VAULT_MIGRATIONS, type VaultMigration } from "./vault-schema.ts";

export { KvcsLedgerGuardError };
export type {
  DocLocatorStatus,
  DocMediaKind,
  KvcsLedgerGuardErrorCode,
  KvcsWriterLease,
  KvcsWriterLeaseInfo,
  VisualAnnotationBbox,
  VisualAnnotationInput,
  VisualAnnotationOcrProvenance,
};

/** Recorded schema migration entry read from `schema_migrations`. */
export interface AppliedMigration {
  readonly version: number;
  readonly name: string;
  readonly appliedAt: string;
}

/** Result of running `PRAGMA integrity_check` on a Vault SQLite ledger. */
export interface SqliteIntegrityReport {
  readonly ok: boolean;
  readonly messages: readonly string[];
}

/** Canonical document identity and path metadata stored in `doc_locators`. */
export interface DocLocatorRecord {
  readonly docId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly canonicalPath: string;
  readonly contentSha256: string;
  readonly byteSize: number;
  readonly mtimeMs: number;
  readonly osFileId: string | null;
  readonly chunkHashes: readonly string[];
  readonly status: DocLocatorStatus;
  readonly mediaKind: DocMediaKind;
  readonly updatedAt: string;
}

/** Input payload for persisting a chunk into `source_chunks` and `source_chunks_fts`. */
export interface SourceChunkInput {
  readonly chunkId: string;
  readonly chunkIndex: number;
  readonly commitSeq?: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly quoteSha256: string;
  readonly content: string;
  readonly tags?: readonly string[];
  readonly createdAt?: string;
}

/** Persisted source chunk row returned from `source_chunks`. */
export interface SourceChunkRecord {
  readonly chunkId: string;
  readonly docId: string;
  readonly chunkIndex: number;
  readonly commitSeq: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly quoteSha256: string;
  readonly content: string;
  readonly tags: readonly string[];
  readonly createdAt: string;
}

/** Full-text search match returned by `VaultDatabase.searchChunksFts`. */
export interface FtsChunkHit {
  readonly chunkId: string;
  readonly docId: string;
  readonly chunkIndex: number;
  readonly content: string;
  readonly tags: readonly string[];
  readonly rank: number;
}

/** Persisted visual anchor record returned from `visual_anchors`. */
export interface VisualAnchorRecord {
  readonly anchorId: string;
  readonly docId: string;
  readonly pageOrEntry: string;
  readonly normalizedBbox: VisualAnnotationBbox;
  readonly pageSha256: string | null;
  readonly cropSha256: string | null;
  readonly color: string | null;
  readonly marginNote: string;
  readonly machineOcrText: string;
  readonly userCorrectedText: string;
  readonly ocrProvenance: VisualAnnotationOcrProvenance;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Full-text search match returned by `VaultDatabase.searchVisualAnchorsFts`. */
export interface FtsVisualAnchorHit {
  readonly anchorId: string;
  readonly docId: string;
  readonly pageOrEntry: string;
  readonly normalizedBbox: VisualAnnotationBbox;
  readonly marginNote: string;
  readonly machineOcrText: string;
  readonly userCorrectedText: string;
  readonly ocrProvenance: VisualAnnotationOcrProvenance;
  readonly rank: number;
}

/** Directed parent edge linking a child KVCS commit to an ordered parent commit. */
export interface KvcsCommitParentEdge {
  readonly commitId: string;
  readonly parentId: string;
  readonly parentSeq: number | null;
  readonly ordinal: number;
}

/** Persisted KVCS commit metadata and ordered parent IDs read from SQLite. */
export interface KvcsCommitRecord {
  readonly commitSeq: number;
  readonly commitId: string;
  readonly parentSeq: number | null;
  readonly parentIds: readonly string[];
  readonly author: string;
  readonly payloadJson: string;
  readonly payloadSha256: string;
  readonly createdAt: string;
}

/** Summary of a multi-parent merge commit stored in `kvcs_commits` and `kvcs_commit_parents`. */
export interface KvcsMergeCommitRecord {
  readonly commitSeq: number;
  readonly commitId: string;
  readonly parentCount: number;
  readonly parentIds: readonly string[];
  readonly author: string;
  readonly createdAt: string;
}

/** Options controlling bounded SQLite recursive CTE traversal across `kvcs_commit_parents`. */
export interface KvcsDagTraversalOptions {
  readonly maxDepth?: number;
  readonly includeSelf?: boolean;
  readonly limit?: number;
}

/** Commit node returned by bounded ancestor or descendant DAG closure queries. */
export interface KvcsCommitClosureNode {
  readonly commitSeq: number;
  readonly commitId: string;
  readonly parentSeq: number | null;
  readonly author: string;
  readonly createdAt: string;
  readonly depth: number;
}

/** Options for SQL-native ancestor citation closure lookup without JSON table scans. */
export interface KvcsCitationClosureOptions {
  readonly commitId: string;
  readonly maxDepth?: number;
  readonly includeRetracted?: boolean;
  readonly limit?: number;
}

/** Grounded chunk and document locator entry reachable in a commit's causal ancestor DAG. */
export interface KvcsCitationClosureEntry {
  readonly commitSeq: number;
  readonly commitId: string;
  readonly depth: number;
  readonly docId: string;
  readonly canonicalPath: string;
  readonly docStatus: DocLocatorStatus;
  readonly chunkId: string;
  readonly chunkIndex: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly quoteSha256: string;
}

/** Verified commit payload persisted atomically to `kvcs_commits` and `kvcs_commit_parents`. */
export interface PersistKvcsCommitInput {
  readonly commitSeq: number;
  readonly commitId: string;
  readonly parentSeq: number | null;
  readonly parentIds: readonly string[];
  readonly author: string;
  readonly payloadJson: string;
  readonly payloadSha256: string;
  readonly createdAt: string;
}

/** Supported SQLite WAL checkpoint modes. */
export type WalCheckpointMode = "PASSIVE" | "FULL" | "RESTART" | "TRUNCATE";

/** Options accepted when opening a Vault SQLite ledger database. */
export interface VaultDatabaseOpenOptions {
  readonly filename: string;
  readonly driver?: SqliteDriverKind;
  readonly readonly?: boolean;
  readonly busyTimeoutMs?: number;
  readonly migrations?: readonly VaultMigration[];
  readonly nowIso?: () => string;
}

/** High-level persistence handle for a Vault's local SQLite ledger. */
export interface VaultDatabase {
  readonly adapter: SqliteAdapter;
  readonly driver: SqliteDriverKind;
  readonly filename: string;
  readonly isReadonly: boolean;

  /**
   * Queries the active SQLite `journal_mode` PRAGMA value.
   *
   * @returns Lowercase journal mode string (for example, `"wal"` or `"memory"`).
   */
  getJournalMode(): string;

  /**
   * Lists all migrations recorded in `schema_migrations` ordered by version.
   *
   * @returns Applied schema migration records.
   */
  getAppliedMigrations(): readonly AppliedMigration[];

  /**
   * Runs `PRAGMA integrity_check` and reports whether the database passed.
   *
   * @returns Integrity report with `ok` status and diagnostic messages.
   */
  checkIntegrity(): SqliteIntegrityReport;

  /**
   * Upserts a metadata key-value entry in `vault_meta`.
   *
   * @param key Metadata key.
   * @param value Metadata value.
   * @throws {Error} If `key` is blank.
   */
  setMeta(key: string, value: string): void;

  /**
   * Reads a metadata value from `vault_meta`.
   *
   * @param key Metadata key.
   * @returns Stored string value or `undefined` if absent.
   */
  getMeta(key: string): string | undefined;

  /**
   * Inserts or updates a document locator record, normalizing `canonicalPath`
   * to Unicode NFC to enforce active path uniqueness across representations.
   *
   * @param record Document locator payload to persist.
   * @throws {Error} If required identity fields are blank or active path uniqueness fails.
   */
  upsertLocator(record: DocLocatorRecord): void;

  /**
   * Fetches a document locator by its stable `docId`.
   *
   * @param docId Document identifier.
   * @returns Matching locator record or `undefined`.
   */
  getLocatorByDocId(docId: string): DocLocatorRecord | undefined;

  /**
   * Lists all document locators registered under a `SourceRef`.
   *
   * @param sourceRefId Source reference identifier.
   * @returns Ordered locator records for `sourceRefId`.
   */
  listLocatorsBySource(sourceRefId: string): readonly DocLocatorRecord[];

  /**
   * Lists all document locators stored across all `SourceRef`s in deterministic order.
   *
   * @returns Ordered locator records across the Vault.
   */
  listAllLocators(): readonly DocLocatorRecord[];

  /**
   * Lists persisted chunks for a single document ordered by `chunk_index ASC`.
   *
   * @param docId Owning document identifier.
   * @returns Ordered chunk records for `docId`.
   */
  listDocChunks(docId: string): readonly SourceChunkRecord[];

  /**
   * Lists all persisted chunks across the Vault ordered by `doc_id ASC, chunk_index ASC`.
   *
   * @returns Ordered chunk records across all tracked documents.
   */
  listAllSourceChunks(): readonly SourceChunkRecord[];

  /**
   * Drops all rows in the disposable materialized `HEAD` semantic projection cache
   * (`kvcs_head_edges`, `kvcs_head_nodes`, `kvcs_head_projection_meta`).
   *
   * @throws {KvcsLedgerGuardError} If the database handle is read-only.
   */
  clearHeadProjectionCache(): void;

  /**
   * Atomically replaces all indexed chunks for `docId` and synchronizes FTS5.
   *
   * @param docId Owning document identifier.
   * @param chunks Replacement chunk records.
   * @throws {Error} If `docId` is blank or any chunk violates span invariants.
   */
  replaceDocChunks(docId: string, chunks: readonly SourceChunkInput[]): void;

  /**
   * Searches indexed chunks using sanitized FTS5 prefix terms ranked by `bm25`.
   *
   * @param query Raw user search input.
   * @param limit Maximum number of hits to return (default `20`).
   * @returns Ranked FTS5 matches; returns `[]` when `query` has no searchable tokens.
   * @throws {Error} If `limit` is not a positive integer.
   */
  searchChunksFts(query: string, limit?: number): readonly FtsChunkHit[];

  /**
   * Atomically replaces all indexed visual anchors for `docId` and synchronizes
   * `visual_anchors_fts`.
   *
   * @param docId Owning document identifier.
   * @param anchors Replacement visual annotation entries.
   * @throws {Error} If `docId` is blank or any anchor violates validation invariants.
   */
  replaceDocVisualAnchors(
    docId: string,
    anchors: readonly VisualAnnotationInput[],
  ): void;

  /**
   * Deletes all indexed visual anchors for `docId` from `visual_anchors` and
   * `visual_anchors_fts`.
   *
   * @param docId Owning document identifier.
   * @throws {Error} If `docId` is blank.
   */
  deleteDocVisualAnchors(docId: string): void;

  /**
   * Lists persisted visual anchors for `docId` ordered by `page_or_entry ASC,
   * bbox_y ASC, bbox_x ASC, anchor_id ASC`.
   *
   * @param docId Owning document identifier.
   * @returns Ordered visual anchor records for `docId`.
   */
  listDocVisualAnchors(docId: string): readonly VisualAnchorRecord[];

  /**
   * Lists all persisted visual anchors across the Vault ordered by
   * `doc_id ASC, page_or_entry ASC, bbox_y ASC, bbox_x ASC, anchor_id ASC`.
   *
   * @returns Ordered visual anchor records across the Vault.
   */
  listAllVisualAnchors(): readonly VisualAnchorRecord[];

  /**
   * Searches indexed visual anchor margin notes and layered OCR texts using
   * sanitized FTS5 prefix terms ranked by `bm25`.
   *
   * @param query Raw user search input.
   * @param limit Maximum number of hits to return (default `20`).
   * @returns Ranked FTS5 visual anchor matches; returns `[]` when `query` has no searchable tokens.
   * @throws {Error} If `limit` is not a positive integer.
   */
  searchVisualAnchorsFts(
    query: string,
    limit?: number,
  ): readonly FtsVisualAnchorHit[];

  /**
   * Returns metadata for the active exclusive `@kvcs/core` writer lease, if any.
   *
   * @returns Active writer lease metadata or `null` when no writer lease is held.
   */
  getKvcsWriterLease(): KvcsWriterLeaseInfo | null;

  /**
   * Atomically persists a `@kvcs/core`-validated commit into `kvcs_commits` and
   * its ordered parent edges into `kvcs_commit_parents`. Requires an active
   * exclusive `KvcsWriterLease` bound to this `VaultDatabase`.
   *
   * @param commit Verified commit record and ordered `parentIds`.
   * @param lease Exclusive writer lease issued to `@kvcs/core` `KvcsVaultLedger`.
   * @throws {KvcsLedgerGuardError} If the database is read-only, the lease is invalid/expired, or parent edges are invalid.
   */
  appendKvcsCommit(
    commit: PersistKvcsCommitInput,
    lease: KvcsWriterLease,
  ): void;

  /**
   * Lists persisted KVCS commits ordered by ascending `commit_seq` with ordered
   * `parentIds` joined from `kvcs_commit_parents`.
   *
   * @returns Ordered commit records.
   */
  listKvcsCommits(): readonly KvcsCommitRecord[];

  /**
   * Fetches a single persisted KVCS commit and its ordered parent IDs by `commitId`.
   *
   * @param commitId Target commit identifier.
   * @returns Commit record or `undefined` when absent.
   */
  getKvcsCommitById(commitId: string): KvcsCommitRecord | undefined;

  /**
   * Returns direct parent edges for `commitId` strictly ordered by `ordinal ASC`.
   *
   * @param commitId Child commit identifier.
   * @returns Ordered parent edge records.
   */
  getKvcsCommitParents(commitId: string): readonly KvcsCommitParentEdge[];

  /**
   * Returns direct child edges referencing `commitId` as a parent.
   *
   * @param commitId Parent commit identifier.
   * @returns Child edge records ordered by child `commit_seq ASC`, `ordinal ASC`.
   */
  getKvcsCommitChildren(commitId: string): readonly KvcsCommitParentEdge[];

  /**
   * Lists all multi-parent merge commits (`>= 2` parents) with parent IDs ordered by `ordinal`.
   *
   * @returns Merge commit summaries ordered by ascending `commitSeq`.
   */
  listKvcsMergeCommits(): readonly KvcsMergeCommitRecord[];

  /**
   * Computes bounded causal ancestor closure for `commitId` via a SQLite
   * `WITH RECURSIVE` query over `kvcs_commit_parents`.
   *
   * @param commitId Starting commit identifier.
   * @param options Traversal bounds (`maxDepth`, `includeSelf`, `limit`).
   * @returns Deduplicated ancestor commits ordered by shortest `depth ASC`, `commitSeq DESC`.
   * @throws {Error} If `commitId` is blank or traversal bounds are invalid.
   */
  getKvcsCommitAncestors(
    commitId: string,
    options?: KvcsDagTraversalOptions,
  ): readonly KvcsCommitClosureNode[];

  /**
   * Computes bounded descendant closure for `commitId` via a SQLite
   * `WITH RECURSIVE` query over `idx_kvcs_commit_parents_parent`.
   *
   * @param commitId Starting commit identifier.
   * @param options Traversal bounds (`maxDepth`, `includeSelf`, `limit`).
   * @returns Deduplicated descendant commits ordered by shortest `depth ASC`, `commitSeq ASC`.
   * @throws {Error} If `commitId` is blank or traversal bounds are invalid.
   */
  getKvcsCommitDescendants(
    commitId: string,
    options?: KvcsDagTraversalOptions,
  ): readonly KvcsCommitClosureNode[];

  /**
   * Resolves grounded document chunks and locators reachable along the causal
   * ancestor DAG of `options.commitId` using indexed SQL joins (no full-table JSON scans).
   *
   * @param options Target commit ID, traversal depth limit, and retraction filter.
   * @returns Reachable chunk and document locator records ordered by `depth ASC`.
   * @throws {Error} If `options.commitId` is blank or bounds are invalid.
   */
  getKvcsCitationClosure(
    options: KvcsCitationClosureOptions,
  ): readonly KvcsCitationClosureEntry[];

  /**
   * Executes a `PRAGMA wal_checkpoint(<mode>)` against the ledger.
   *
   * @param mode Checkpoint mode (default `"TRUNCATE"`).
   */
  checkpointWal(mode?: WalCheckpointMode): void;

  /**
   * Releases any active KVCS writer lease, truncates the WAL (when writable and
   * file-backed), and closes the database.
   */
  close(): void;
}

const DEFAULT_SEARCH_LIMIT = 20;
const DEFAULT_DAG_MAX_DEPTH = 64;
const DEFAULT_DAG_LIMIT = 512;
const FTS_TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;

function parseStringArrayJson(rawJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function mapLocatorRow(row: SqliteRow): DocLocatorRecord {
  return {
    docId: String(row.doc_id),
    sourceRefId: String(row.source_ref_id),
    relativePath: String(row.relative_path),
    canonicalPath: String(row.canonical_path),
    contentSha256: String(row.content_sha256),
    byteSize: Number(row.byte_size),
    mtimeMs: Number(row.mtime_ms),
    osFileId: row.os_file_id === null ? null : String(row.os_file_id),
    chunkHashes: parseStringArrayJson(String(row.chunk_hashes_json ?? "[]")),
    status: String(row.status) as DocLocatorStatus,
    mediaKind: String(row.media_kind) as DocMediaKind,
    updatedAt: String(row.updated_at),
  };
}

function mapSourceChunkRow(row: SqliteRow): SourceChunkRecord {
  return {
    chunkId: String(row.chunk_id),
    docId: String(row.doc_id),
    chunkIndex: Number(row.chunk_index),
    commitSeq: Number(row.commit_seq),
    startOffset: Number(row.start_offset),
    endOffset: Number(row.end_offset),
    quoteSha256: String(row.quote_sha256),
    content: String(row.content),
    tags: parseStringArrayJson(String(row.tags_json ?? "[]")),
    createdAt: String(row.created_at),
  };
}

function mapVisualAnchorRow(row: SqliteRow): VisualAnchorRecord {
  const pageOrEntry =
    typeof row.page_or_entry === "string" && row.page_or_entry.length > 0
      ? row.page_or_entry
      : String(row.page_index ?? 0);
  const createdAt = String(row.created_at);
  const updatedAt =
    typeof row.updated_at === "string" && row.updated_at.length > 0
      ? row.updated_at
      : createdAt;
  return {
    anchorId: String(row.anchor_id),
    docId: String(row.doc_id),
    pageOrEntry,
    normalizedBbox: {
      x: Number(row.bbox_x ?? row.x ?? 0),
      y: Number(row.bbox_y ?? row.y ?? 0),
      width: Number(row.bbox_w ?? row.width ?? 0),
      height: Number(row.bbox_h ?? row.height ?? 0),
    },
    pageSha256:
      row.page_sha256 === null || row.page_sha256 === undefined
        ? null
        : String(row.page_sha256),
    cropSha256:
      row.crop_sha256 === null || row.crop_sha256 === undefined
        ? null
        : String(row.crop_sha256),
    color:
      row.color === null || row.color === undefined ? null : String(row.color),
    marginNote: String(row.margin_note ?? row.note ?? ""),
    machineOcrText: String(row.machine_ocr_text ?? ""),
    userCorrectedText: String(row.user_corrected_text ?? ""),
    ocrProvenance: String(
      row.ocr_provenance ?? "none",
    ) as VisualAnnotationOcrProvenance,
    createdAt,
    updatedAt,
  };
}

function parseNonNegativePageIndex(pageOrEntry: string): number {
  return /^(?:0|[1-9]\d*)$/.test(pageOrEntry) ? Number(pageOrEntry) : 0;
}

function clampUnitInterval(value: number): number {
  if (value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function roundBboxUnit(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function normalizeAnchorRowInput(
  input: VisualAnnotationInput,
  fallbackIso: string,
): VisualAnnotationEntry {
  const anchorId = input.anchorId.trim();
  if (anchorId.length === 0 || anchorId !== input.anchorId) {
    throw new Error(`Invalid visual anchorId: "${input.anchorId}".`);
  }
  const pageOrEntry =
    typeof input.pageOrEntry === "number"
      ? String(input.pageOrEntry)
      : input.pageOrEntry.trim().normalize("NFC");
  if (
    pageOrEntry.length === 0 ||
    (typeof input.pageOrEntry === "number" &&
      (!Number.isInteger(input.pageOrEntry) || input.pageOrEntry < 0))
  ) {
    throw new Error(`Invalid visual anchor pageOrEntry: "${pageOrEntry}".`);
  }

  const { x: rawX, y: rawY, width: rawW, height: rawH } = input.normalizedBbox;
  if (
    !Number.isFinite(rawX) ||
    !Number.isFinite(rawY) ||
    !Number.isFinite(rawW) ||
    !Number.isFinite(rawH) ||
    rawW <= 0 ||
    rawH <= 0
  ) {
    throw new RangeError(
      "Visual anchor normalizedBbox requires finite coordinates with positive width and height.",
    );
  }
  const x = roundBboxUnit(clampUnitInterval(rawX));
  const y = roundBboxUnit(clampUnitInterval(rawY));
  const x2 = roundBboxUnit(clampUnitInterval(rawX + rawW));
  const y2 = roundBboxUnit(clampUnitInterval(rawY + rawH));
  let width = roundBboxUnit(x2 - x);
  let height = roundBboxUnit(y2 - y);
  if (x + width > 1) {
    width = roundBboxUnit(1 - x);
  }
  if (y + height > 1) {
    height = roundBboxUnit(1 - y);
  }
  if (width <= 0 || height <= 0) {
    throw new RangeError(
      "Clamped visual anchor normalizedBbox must have positive dimensions within [0..1].",
    );
  }

  const marginNote = (input.marginNote ?? "").normalize("NFC");
  const machineOcrText = (input.machineOcrText ?? "").normalize("NFC");
  const userCorrectedText = (input.userCorrectedText ?? "").normalize("NFC");
  const ocrProvenance: VisualAnnotationOcrProvenance =
    userCorrectedText.trim().length > 0
      ? "user-verified-ocr"
      : machineOcrText.trim().length > 0
        ? "machine-ocr"
        : "none";
  const createdAt = input.createdAt?.trim() || fallbackIso;
  const updatedAt = input.updatedAt?.trim() || createdAt;

  return {
    anchorId,
    pageOrEntry,
    normalizedBbox: { x, y, width, height },
    ...(input.pageSha256 !== undefined && input.pageSha256.trim().length > 0
      ? { pageSha256: input.pageSha256.trim().toLowerCase() }
      : {}),
    ...(input.cropSha256 !== undefined && input.cropSha256.trim().length > 0
      ? { cropSha256: input.cropSha256.trim().toLowerCase() }
      : {}),
    ...(input.color !== undefined && input.color.trim().length > 0
      ? { color: input.color.trim() }
      : {}),
    marginNote,
    machineOcrText,
    userCorrectedText,
    ocrProvenance,
    createdAt,
    updatedAt,
  };
}

function validateMigrations(migrations: readonly VaultMigration[]): void {
  let previousVersion = 0;
  for (const migration of migrations) {
    if (!Number.isInteger(migration.version) || migration.version <= 0) {
      throw new Error(
        `Migration version must be a positive integer; received ${String(migration.version)}.`,
      );
    }
    if (migration.name.trim().length === 0) {
      throw new Error(
        `Migration ${migration.version} must declare a non-empty name.`,
      );
    }
    if (migration.version <= previousVersion) {
      throw new Error(
        `Migrations must be ordered by strictly ascending version (got ${migration.version} after ${previousVersion}).`,
      );
    }
    previousVersion = migration.version;
  }
}

function resolveWalCheckpointPragma(mode: WalCheckpointMode): string {
  switch (mode) {
    case "PASSIVE":
      return "wal_checkpoint(PASSIVE)";
    case "FULL":
      return "wal_checkpoint(FULL)";
    case "RESTART":
      return "wal_checkpoint(RESTART)";
    case "TRUNCATE":
      return "wal_checkpoint(TRUNCATE)";
    default:
      throw new Error(`Unsupported WAL checkpoint mode: ${String(mode)}`);
  }
}

function validateDagTraversalBounds(
  commitId: string,
  options?: KvcsDagTraversalOptions,
): {
  readonly commitId: string;
  readonly maxDepth: number;
  readonly includeSelf: number;
  readonly limit: number;
} {
  if (commitId.trim().length === 0) {
    throw new Error("KVCS DAG query requires a non-empty commitId.");
  }
  const maxDepth = options?.maxDepth ?? DEFAULT_DAG_MAX_DEPTH;
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw new Error(
      `KVCS DAG traversal maxDepth must be a non-negative integer; received ${String(maxDepth)}.`,
    );
  }
  const limit = options?.limit ?? DEFAULT_DAG_LIMIT;
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error(
      `KVCS DAG traversal limit must be a positive integer; received ${String(limit)}.`,
    );
  }
  return {
    commitId,
    maxDepth,
    includeSelf: options?.includeSelf ? 1 : 0,
    limit,
  };
}

function validatePersistKvcsCommitInput(commit: PersistKvcsCommitInput): void {
  if (!Number.isInteger(commit.commitSeq) || commit.commitSeq <= 0) {
    throw new KvcsLedgerGuardError(
      "INVALID_COMMIT_PARENT",
      `KVCS commitSeq must be a positive integer; received ${String(commit.commitSeq)}.`,
    );
  }
  if (
    commit.commitId.trim().length === 0 ||
    commit.author.trim().length === 0 ||
    commit.payloadSha256.trim().length === 0 ||
    commit.createdAt.trim().length === 0
  ) {
    throw new KvcsLedgerGuardError(
      "INVALID_COMMIT_PARENT",
      "KVCS commit requires non-empty commitId, author, payloadSha256, and createdAt.",
    );
  }
  const seenParents = new Set<string>();
  for (const parentId of commit.parentIds) {
    if (parentId.trim().length === 0) {
      throw new KvcsLedgerGuardError(
        "INVALID_COMMIT_PARENT",
        `KVCS commit "${commit.commitId}" contains an empty parentId.`,
      );
    }
    if (parentId === commit.commitId) {
      throw new KvcsLedgerGuardError(
        "INVALID_COMMIT_PARENT",
        `KVCS commit "${commit.commitId}" cannot list itself as a parent.`,
      );
    }
    if (seenParents.has(parentId)) {
      throw new KvcsLedgerGuardError(
        "INVALID_COMMIT_PARENT",
        `KVCS commit "${commit.commitId}" contains duplicate parentId "${parentId}".`,
      );
    }
    seenParents.add(parentId);
  }
}

/**
 * Sanitizes an untrusted user query into safe quoted FTS5 prefix terms.
 * Strips punctuation, quotes, and operator symbols so malformed inputs never
 * throw SQLite FTS5 syntax errors.
 *
 * @param rawQuery Raw search text entered by a user or caller.
 * @returns Space-separated `"token"*` expression, or `""` when empty.
 */
export function buildSafeFtsQuery(rawQuery: string): string {
  const matches = rawQuery.match(FTS_TOKEN_PATTERN);
  if (matches === null || matches.length === 0) {
    return "";
  }
  return matches.map((token) => `"${token.replace(/"/g, "")}"*`).join(" ");
}

/**
 * Bootstraps `schema_migrations`, validates migration ordering, and applies any
 * pending migrations atomically inside individual database transactions.
 *
 * @param adapter Open writable `SqliteAdapter`.
 * @param migrations Ordered migration definitions (defaults to `VAULT_MIGRATIONS`).
 * @param nowIso Clock callback producing ISO-8601 timestamps.
 * @returns Migrations newly applied during this invocation.
 * @throws {Error} If migration metadata is invalid or any SQL statement fails.
 */
export function applyVaultMigrations(
  adapter: SqliteAdapter,
  migrations: readonly VaultMigration[] = VAULT_MIGRATIONS,
  nowIso: () => string = () => new Date().toISOString(),
): readonly AppliedMigration[] {
  validateMigrations(migrations);

  adapter.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = adapter
    .prepare<{ version: number; name: string; applied_at: string }>(
      "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC",
    )
    .all();
  const appliedVersions = new Set<number>(
    appliedRows.map((row) => Number(row.version)),
  );

  const newlyApplied: AppliedMigration[] = [];
  for (const migration of migrations) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    const applied = adapter.transaction((): AppliedMigration => {
      for (const sql of migration.upSql) {
        adapter.exec(sql);
      }
      const appliedAt = nowIso();
      adapter
        .prepare(
          "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
        )
        .run(migration.version, migration.name, appliedAt);
      return {
        version: migration.version,
        name: migration.name,
        appliedAt,
      };
    });

    appliedVersions.add(migration.version);
    newlyApplied.push(applied);
  }

  return newlyApplied;
}

/**
 * Opens a Vault SQLite ledger, applies recommended reliability PRAGMAs (WAL,
 * `foreign_keys`, `temp_store`), and runs pending forward-only migrations.
 *
 * @param options Connection, runtime driver, and migration options.
 * @returns Initialized `VaultDatabase` handle.
 * @throws {Error} If `filename` is empty, PRAGMA setup fails, or migrations fail.
 */
export async function openVaultDatabase(
  options: VaultDatabaseOpenOptions,
): Promise<VaultDatabase> {
  const filename = options.filename.trim();
  if (filename.length === 0) {
    throw new Error("Vault database filename must be non-empty.");
  }
  const isReadonly = Boolean(options.readonly);
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  if (filename !== ":memory:" && !isReadonly) {
    mkdirSync(dirname(filename), { recursive: true });
  }

  const adapter = await openSqliteAdapter({
    filename,
    driver: options.driver,
    readonly: isReadonly,
    busyTimeoutMs: options.busyTimeoutMs,
  });
  const guardedAdapter = createGuardedSqliteAdapter(adapter);

  let closed = false;

  try {
    adapter.pragma("foreign_keys = ON");
    adapter.pragma("temp_store = MEMORY");

    if (!isReadonly) {
      adapter.pragma("journal_mode = WAL");
      adapter.pragma("synchronous = NORMAL");
      applyVaultMigrations(adapter, options.migrations, nowIso);
    }

    const checkpointWal = (mode: WalCheckpointMode = "TRUNCATE"): void => {
      adapter.pragma(resolveWalCheckpointPragma(mode));
    };

    const vaultDb: VaultDatabase = {
      adapter: guardedAdapter,
      driver: adapter.driver,
      filename: adapter.filename,
      isReadonly,

      getJournalMode(): string {
        const rows = adapter.pragma<{ journal_mode: string }>("journal_mode");
        return String(rows[0]?.journal_mode ?? "").toLowerCase();
      },

      getAppliedMigrations(): readonly AppliedMigration[] {
        const tableExists = adapter
          .prepare<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
          )
          .get();
        if (tableExists === undefined) {
          return [];
        }
        return adapter
          .prepare<{ version: number; name: string; applied_at: string }>(
            "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC",
          )
          .all()
          .map((row) => ({
            version: Number(row.version),
            name: String(row.name),
            appliedAt: String(row.applied_at),
          }));
      },

      checkIntegrity(): SqliteIntegrityReport {
        const rows = adapter.pragma<{ integrity_check: string }>(
          "integrity_check",
        );
        const messages = rows.map((row) => String(row.integrity_check ?? ""));
        return {
          ok: messages.length === 1 && messages[0] === "ok",
          messages,
        };
      },

      setMeta(key: string, value: string): void {
        if (key.trim().length === 0) {
          throw new Error("vault_meta key must be non-empty.");
        }
        adapter
          .prepare(
            `INSERT INTO vault_meta (key, value, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET
               value = excluded.value,
               updated_at = excluded.updated_at`,
          )
          .run(key, value, nowIso());
      },

      getMeta(key: string): string | undefined {
        const row = adapter
          .prepare<{ value: string }>(
            "SELECT value FROM vault_meta WHERE key = ?",
          )
          .get(key);
        return row === undefined ? undefined : String(row.value);
      },

      upsertLocator(record: DocLocatorRecord): void {
        const normalizedCanonicalPath = record.canonicalPath.normalize("NFC");
        if (
          record.docId.trim().length === 0 ||
          record.sourceRefId.trim().length === 0 ||
          record.relativePath.trim().length === 0 ||
          normalizedCanonicalPath.trim().length === 0 ||
          record.contentSha256.trim().length === 0
        ) {
          throw new Error(
            "DocLocatorRecord requires non-empty docId, sourceRefId, relativePath, canonicalPath, and contentSha256.",
          );
        }

        adapter
          .prepare(
            `INSERT INTO doc_locators (
               doc_id,
               source_ref_id,
               relative_path,
               canonical_path,
               content_sha256,
               byte_size,
               mtime_ms,
               os_file_id,
               chunk_hashes_json,
               status,
               media_kind,
               updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(doc_id) DO UPDATE SET
               source_ref_id = excluded.source_ref_id,
               relative_path = excluded.relative_path,
               canonical_path = excluded.canonical_path,
               content_sha256 = excluded.content_sha256,
               byte_size = excluded.byte_size,
               mtime_ms = excluded.mtime_ms,
               os_file_id = excluded.os_file_id,
               chunk_hashes_json = excluded.chunk_hashes_json,
               status = excluded.status,
               media_kind = excluded.media_kind,
               updated_at = excluded.updated_at`,
          )
          .run(
            record.docId,
            record.sourceRefId,
            record.relativePath,
            normalizedCanonicalPath,
            record.contentSha256,
            record.byteSize,
            record.mtimeMs,
            record.osFileId,
            JSON.stringify(record.chunkHashes),
            record.status,
            record.mediaKind,
            record.updatedAt,
          );
      },

      getLocatorByDocId(docId: string): DocLocatorRecord | undefined {
        const row = adapter
          .prepare<SqliteRow>("SELECT * FROM doc_locators WHERE doc_id = ?")
          .get(docId);
        return row === undefined ? undefined : mapLocatorRow(row);
      },

      listLocatorsBySource(sourceRefId: string): readonly DocLocatorRecord[] {
        const rows = adapter
          .prepare<SqliteRow>(
            `SELECT * FROM doc_locators
             WHERE source_ref_id = ?
             ORDER BY canonical_path ASC, doc_id ASC`,
          )
          .all(sourceRefId);
        return rows.map(mapLocatorRow);
      },

      listAllLocators(): readonly DocLocatorRecord[] {
        const rows = adapter
          .prepare<SqliteRow>(
            `SELECT * FROM doc_locators
             ORDER BY canonical_path ASC, doc_id ASC`,
          )
          .all();
        return rows.map(mapLocatorRow);
      },

      listDocChunks(docId: string): readonly SourceChunkRecord[] {
        const rows = adapter
          .prepare<SqliteRow>(
            `SELECT chunk_id, doc_id, chunk_index, commit_seq, start_offset, end_offset, quote_sha256, content, tags_json, created_at
             FROM source_chunks
             WHERE doc_id = ?
             ORDER BY chunk_index ASC`,
          )
          .all(docId);
        return rows.map(mapSourceChunkRow);
      },

      listAllSourceChunks(): readonly SourceChunkRecord[] {
        const rows = adapter
          .prepare<SqliteRow>(
            `SELECT chunk_id, doc_id, chunk_index, commit_seq, start_offset, end_offset, quote_sha256, content, tags_json, created_at
             FROM source_chunks
             ORDER BY doc_id ASC, chunk_index ASC`,
          )
          .all();
        return rows.map(mapSourceChunkRow);
      },

      clearHeadProjectionCache(): void {
        if (isReadonly) {
          throw new KvcsLedgerGuardError(
            "READONLY_LEDGER",
            "Cannot clearHeadProjectionCache on a read-only VaultDatabase.",
          );
        }
        adapter.transaction(() => {
          adapter.prepare("DELETE FROM kvcs_head_edges").run();
          adapter.prepare("DELETE FROM kvcs_head_nodes").run();
          adapter.prepare("DELETE FROM kvcs_head_projection_meta").run();
        });
      },

      replaceDocChunks(
        docId: string,
        chunks: readonly SourceChunkInput[],
      ): void {
        if (docId.trim().length === 0) {
          throw new Error("docId must be non-empty when replacing chunks.");
        }
        for (const chunk of chunks) {
          if (chunk.chunkId.trim().length === 0) {
            throw new Error("SourceChunkInput chunkId must be non-empty.");
          }
          if (!Number.isInteger(chunk.chunkIndex) || chunk.chunkIndex < 0) {
            throw new Error(
              `SourceChunkInput chunkIndex must be a non-negative integer; received ${String(chunk.chunkIndex)}.`,
            );
          }
          if (
            !Number.isInteger(chunk.startOffset) ||
            chunk.startOffset < 0 ||
            !Number.isInteger(chunk.endOffset) ||
            chunk.endOffset <= chunk.startOffset
          ) {
            throw new Error(
              `Invalid chunk span [${String(chunk.startOffset)}, ${String(chunk.endOffset)}] for chunk ${chunk.chunkId}.`,
            );
          }
        }

        adapter.transaction(() => {
          adapter
            .prepare("DELETE FROM source_chunks WHERE doc_id = ?")
            .run(docId);
          const insertStmt = adapter.prepare(
            `INSERT INTO source_chunks (
               chunk_id,
               doc_id,
               chunk_index,
               commit_seq,
               start_offset,
               end_offset,
               quote_sha256,
               content,
               tags_json,
               created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          );
          const fallbackTimestamp = nowIso();
          for (const chunk of chunks) {
            insertStmt.run(
              chunk.chunkId,
              docId,
              chunk.chunkIndex,
              chunk.commitSeq ?? 0,
              chunk.startOffset,
              chunk.endOffset,
              chunk.quoteSha256,
              chunk.content,
              JSON.stringify(chunk.tags ?? []),
              chunk.createdAt ?? fallbackTimestamp,
            );
          }
        });
      },

      searchChunksFts(
        query: string,
        limit: number = DEFAULT_SEARCH_LIMIT,
      ): readonly FtsChunkHit[] {
        if (!Number.isInteger(limit) || limit <= 0) {
          throw new Error(
            `Search limit must be a positive integer; received ${String(limit)}.`,
          );
        }
        const safeQuery = buildSafeFtsQuery(query);
        if (safeQuery.length === 0) {
          return [];
        }
        const rows = adapter
          .prepare<{
            chunk_id: string;
            doc_id: string;
            chunk_index: number;
            content: string;
            tags_json: string;
            rank: number;
          }>(
            `SELECT
               sc.chunk_id,
               sc.doc_id,
               sc.chunk_index,
               sc.content,
               sc.tags_json,
               bm25(source_chunks_fts) AS rank
             FROM source_chunks_fts
             JOIN source_chunks AS sc ON sc.rowid = source_chunks_fts.rowid
             WHERE source_chunks_fts MATCH ?
             ORDER BY rank ASC, sc.chunk_index ASC
             LIMIT ?`,
          )
          .all(safeQuery, limit);

        return rows.map((row) => ({
          chunkId: String(row.chunk_id),
          docId: String(row.doc_id),
          chunkIndex: Number(row.chunk_index),
          content: String(row.content),
          tags: parseStringArrayJson(String(row.tags_json ?? "[]")),
          rank: Number(row.rank),
        }));
      },

      replaceDocVisualAnchors(
        docId: string,
        anchors: readonly VisualAnnotationInput[],
      ): void {
        if (docId.trim().length === 0) {
          throw new Error(
            "docId must be non-empty when replacing visual anchors.",
          );
        }
        if (isReadonly) {
          throw new KvcsLedgerGuardError(
            "READONLY_LEDGER",
            "Cannot replaceDocVisualAnchors on a read-only VaultDatabase.",
          );
        }
        const fallbackIso = nowIso();
        const normalized = anchors.map((anchor) =>
          normalizeAnchorRowInput(anchor, fallbackIso),
        );
        const seenAnchorIds = new Set<string>();
        for (const item of normalized) {
          if (seenAnchorIds.has(item.anchorId)) {
            throw new Error(
              `Duplicate visual anchorId "${item.anchorId}" for docId "${docId}".`,
            );
          }
          seenAnchorIds.add(item.anchorId);
        }

        adapter.transaction(() => {
          adapter
            .prepare("DELETE FROM visual_anchors WHERE doc_id = ?")
            .run(docId);
          if (normalized.length === 0) {
            return;
          }
          const insertStmt = adapter.prepare(
            `INSERT INTO visual_anchors (
               anchor_id,
               doc_id,
               page_index,
               x,
               y,
               width,
               height,
               label,
               note,
               quote_sha256,
               created_at,
               page_or_entry,
               bbox_x,
               bbox_y,
               bbox_w,
               bbox_h,
               page_sha256,
               crop_sha256,
               color,
               margin_note,
               machine_ocr_text,
               user_corrected_text,
               ocr_provenance,
               updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          );
          for (const entry of normalized) {
            const pageIndex = parseNonNegativePageIndex(entry.pageOrEntry);
            insertStmt.run(
              entry.anchorId,
              docId,
              pageIndex,
              entry.normalizedBbox.x,
              entry.normalizedBbox.y,
              entry.normalizedBbox.width,
              entry.normalizedBbox.height,
              entry.pageOrEntry,
              entry.marginNote,
              entry.cropSha256 ?? entry.pageSha256 ?? null,
              entry.createdAt,
              entry.pageOrEntry,
              entry.normalizedBbox.x,
              entry.normalizedBbox.y,
              entry.normalizedBbox.width,
              entry.normalizedBbox.height,
              entry.pageSha256 ?? null,
              entry.cropSha256 ?? null,
              entry.color ?? null,
              entry.marginNote,
              entry.machineOcrText,
              entry.userCorrectedText,
              entry.ocrProvenance,
              entry.updatedAt,
            );
          }
        });
      },

      deleteDocVisualAnchors(docId: string): void {
        if (docId.trim().length === 0) {
          throw new Error(
            "docId must be non-empty when deleting visual anchors.",
          );
        }
        if (isReadonly) {
          throw new KvcsLedgerGuardError(
            "READONLY_LEDGER",
            "Cannot deleteDocVisualAnchors on a read-only VaultDatabase.",
          );
        }
        adapter
          .prepare("DELETE FROM visual_anchors WHERE doc_id = ?")
          .run(docId);
      },

      listDocVisualAnchors(docId: string): readonly VisualAnchorRecord[] {
        const rows = adapter
          .prepare<SqliteRow>(
            `SELECT
               anchor_id,
               doc_id,
               page_index,
               x,
               y,
               width,
               height,
               note,
               created_at,
               page_or_entry,
               bbox_x,
               bbox_y,
               bbox_w,
               bbox_h,
               page_sha256,
               crop_sha256,
               color,
               margin_note,
               machine_ocr_text,
               user_corrected_text,
               ocr_provenance,
               updated_at
             FROM visual_anchors
             WHERE doc_id = ?
             ORDER BY page_or_entry ASC, bbox_y ASC, bbox_x ASC, anchor_id ASC`,
          )
          .all(docId);
        return rows.map(mapVisualAnchorRow);
      },

      listAllVisualAnchors(): readonly VisualAnchorRecord[] {
        const rows = adapter
          .prepare<SqliteRow>(
            `SELECT
               anchor_id,
               doc_id,
               page_index,
               x,
               y,
               width,
               height,
               note,
               created_at,
               page_or_entry,
               bbox_x,
               bbox_y,
               bbox_w,
               bbox_h,
               page_sha256,
               crop_sha256,
               color,
               margin_note,
               machine_ocr_text,
               user_corrected_text,
               ocr_provenance,
               updated_at
             FROM visual_anchors
             ORDER BY doc_id ASC, page_or_entry ASC, bbox_y ASC, bbox_x ASC, anchor_id ASC`,
          )
          .all();
        return rows.map(mapVisualAnchorRow);
      },

      searchVisualAnchorsFts(
        query: string,
        limit: number = DEFAULT_SEARCH_LIMIT,
      ): readonly FtsVisualAnchorHit[] {
        if (!Number.isInteger(limit) || limit <= 0) {
          throw new Error(
            `Search limit must be a positive integer; received ${String(limit)}.`,
          );
        }
        const safeQuery = buildSafeFtsQuery(query);
        if (safeQuery.length === 0) {
          return [];
        }
        const rows = adapter
          .prepare<{
            anchor_id: string;
            doc_id: string;
            page_or_entry: string;
            bbox_x: number;
            bbox_y: number;
            bbox_w: number;
            bbox_h: number;
            margin_note: string;
            machine_ocr_text: string;
            user_corrected_text: string;
            ocr_provenance: string;
            rank: number;
          }>(
            `SELECT
               va.anchor_id,
               va.doc_id,
               va.page_or_entry,
               va.bbox_x,
               va.bbox_y,
               va.bbox_w,
               va.bbox_h,
               va.margin_note,
               va.machine_ocr_text,
               va.user_corrected_text,
               va.ocr_provenance,
               bm25(visual_anchors_fts) AS rank
             FROM visual_anchors_fts
             JOIN visual_anchors AS va ON va.rowid = visual_anchors_fts.rowid
             WHERE visual_anchors_fts MATCH ?
             ORDER BY rank ASC, va.doc_id ASC, va.page_or_entry ASC, va.anchor_id ASC
             LIMIT ?`,
          )
          .all(safeQuery, limit);

        return rows.map((row) => ({
          anchorId: String(row.anchor_id),
          docId: String(row.doc_id),
          pageOrEntry: String(row.page_or_entry),
          normalizedBbox: {
            x: Number(row.bbox_x),
            y: Number(row.bbox_y),
            width: Number(row.bbox_w),
            height: Number(row.bbox_h),
          },
          marginNote: String(row.margin_note),
          machineOcrText: String(row.machine_ocr_text),
          userCorrectedText: String(row.user_corrected_text),
          ocrProvenance: String(
            row.ocr_provenance,
          ) as VisualAnnotationOcrProvenance,
          rank: Number(row.rank),
        }));
      },

      getKvcsWriterLease(): KvcsWriterLeaseInfo | null {
        return getKvcsWriterLeaseInfoForDatabase(vaultDb, adapter.filename);
      },

      appendKvcsCommit(
        commit: PersistKvcsCommitInput,
        lease: KvcsWriterLease,
      ): void {
        if (isReadonly) {
          throw new KvcsLedgerGuardError(
            "READONLY_LEDGER",
            "Cannot appendKvcsCommit on a read-only VaultDatabase.",
          );
        }
        validatePersistKvcsCommitInput(commit);
        const runtimeToken = verifyKvcsWriterLeaseForDatabase(vaultDb, lease);

        adapter.transaction(() => {
          adapter
            .prepare(
              "UPDATE kvcs_ledger_guard SET writer_token = ? WHERE guard_id = 1",
            )
            .run(runtimeToken);
          try {
            adapter
              .prepare(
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
                commit.commitSeq,
                commit.commitId,
                commit.parentSeq,
                commit.author,
                commit.payloadJson,
                commit.payloadSha256,
                commit.createdAt,
              );

            if (commit.parentIds.length > 0) {
              const insertParentStmt = adapter.prepare(
                `INSERT INTO kvcs_commit_parents (
                   commit_id,
                   parent_id,
                   ordinal
                 ) VALUES (?, ?, ?)`,
              );
              for (
                let ordinal = 0;
                ordinal < commit.parentIds.length;
                ordinal += 1
              ) {
                insertParentStmt.run(
                  commit.commitId,
                  commit.parentIds[ordinal]!,
                  ordinal,
                );
              }
            }
          } finally {
            adapter
              .prepare(
                "UPDATE kvcs_ledger_guard SET writer_token = NULL WHERE guard_id = 1",
              )
              .run();
          }
        });
      },

      listKvcsCommits(): readonly KvcsCommitRecord[] {
        const commitRows = adapter
          .prepare<{
            commit_seq: number;
            commit_id: string;
            parent_seq: number | null;
            author: string;
            payload_json: string;
            payload_sha256: string;
            created_at: string;
          }>(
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

        const parentRows = adapter
          .prepare<{
            commit_id: string;
            parent_id: string;
            ordinal: number;
          }>(
            `SELECT commit_id, parent_id, ordinal
             FROM kvcs_commit_parents
             ORDER BY commit_id ASC, ordinal ASC`,
          )
          .all();

        const parentsByCommitId = new Map<string, string[]>();
        for (const row of parentRows) {
          const cid = String(row.commit_id);
          let list = parentsByCommitId.get(cid);
          if (list === undefined) {
            list = [];
            parentsByCommitId.set(cid, list);
          }
          list.push(String(row.parent_id));
        }

        return commitRows.map((row) => {
          const commitId = String(row.commit_id);
          return {
            commitSeq: Number(row.commit_seq),
            commitId,
            parentSeq: row.parent_seq === null ? null : Number(row.parent_seq),
            parentIds: parentsByCommitId.get(commitId) ?? [],
            author: String(row.author),
            payloadJson: String(row.payload_json),
            payloadSha256: String(row.payload_sha256),
            createdAt: String(row.created_at),
          };
        });
      },

      getKvcsCommitById(commitId: string): KvcsCommitRecord | undefined {
        const row = adapter
          .prepare<{
            commit_seq: number;
            commit_id: string;
            parent_seq: number | null;
            author: string;
            payload_json: string;
            payload_sha256: string;
            created_at: string;
          }>(
            `SELECT
               commit_seq,
               commit_id,
               parent_seq,
               author,
               payload_json,
               payload_sha256,
               created_at
             FROM kvcs_commits
             WHERE commit_id = ?`,
          )
          .get(commitId);
        if (row === undefined) {
          return undefined;
        }
        const parentRows = adapter
          .prepare<{ parent_id: string }>(
            `SELECT parent_id
             FROM kvcs_commit_parents
             WHERE commit_id = ?
             ORDER BY ordinal ASC`,
          )
          .all(commitId);
        return {
          commitSeq: Number(row.commit_seq),
          commitId: String(row.commit_id),
          parentSeq: row.parent_seq === null ? null : Number(row.parent_seq),
          parentIds: parentRows.map((p) => String(p.parent_id)),
          author: String(row.author),
          payloadJson: String(row.payload_json),
          payloadSha256: String(row.payload_sha256),
          createdAt: String(row.created_at),
        };
      },

      getKvcsCommitParents(commitId: string): readonly KvcsCommitParentEdge[] {
        const rows = adapter
          .prepare<{
            commit_id: string;
            parent_id: string;
            parent_seq: number | null;
            ordinal: number;
          }>(
            `SELECT
               p.commit_id,
               p.parent_id,
               pc.commit_seq AS parent_seq,
               p.ordinal
             FROM kvcs_commit_parents AS p
             JOIN kvcs_commits AS pc ON pc.commit_id = p.parent_id
             WHERE p.commit_id = ?
             ORDER BY p.ordinal ASC`,
          )
          .all(commitId);
        return rows.map((row) => ({
          commitId: String(row.commit_id),
          parentId: String(row.parent_id),
          parentSeq: row.parent_seq === null ? null : Number(row.parent_seq),
          ordinal: Number(row.ordinal),
        }));
      },

      getKvcsCommitChildren(commitId: string): readonly KvcsCommitParentEdge[] {
        const rows = adapter
          .prepare<{
            commit_id: string;
            parent_id: string;
            parent_seq: number | null;
            ordinal: number;
          }>(
            `SELECT
               p.commit_id,
               p.parent_id,
               pc.commit_seq AS parent_seq,
               p.ordinal
             FROM kvcs_commit_parents AS p
             JOIN kvcs_commits AS cc ON cc.commit_id = p.commit_id
             LEFT JOIN kvcs_commits AS pc ON pc.commit_id = p.parent_id
             WHERE p.parent_id = ?
             ORDER BY cc.commit_seq ASC, p.ordinal ASC`,
          )
          .all(commitId);
        return rows.map((row) => ({
          commitId: String(row.commit_id),
          parentId: String(row.parent_id),
          parentSeq: row.parent_seq === null ? null : Number(row.parent_seq),
          ordinal: Number(row.ordinal),
        }));
      },

      listKvcsMergeCommits(): readonly KvcsMergeCommitRecord[] {
        const rows = adapter
          .prepare<{
            commit_seq: number;
            commit_id: string;
            author: string;
            created_at: string;
            parent_id: string;
            ordinal: number;
          }>(
            `SELECT
               c.commit_seq,
               c.commit_id,
               c.author,
               c.created_at,
               p.parent_id,
               p.ordinal
             FROM kvcs_commits AS c
             JOIN kvcs_commit_parents AS p ON p.commit_id = c.commit_id
             WHERE c.commit_id IN (
               SELECT commit_id
               FROM kvcs_commit_parents
               GROUP BY commit_id
               HAVING COUNT(*) >= 2
             )
             ORDER BY c.commit_seq ASC, p.ordinal ASC`,
          )
          .all();

        const grouped = new Map<
          string,
          {
            readonly commitSeq: number;
            readonly commitId: string;
            readonly author: string;
            readonly createdAt: string;
            readonly parentIds: string[];
          }
        >();

        for (const row of rows) {
          const cid = String(row.commit_id);
          let entry = grouped.get(cid);
          if (entry === undefined) {
            entry = {
              commitSeq: Number(row.commit_seq),
              commitId: cid,
              author: String(row.author),
              createdAt: String(row.created_at),
              parentIds: [],
            };
            grouped.set(cid, entry);
          }
          entry.parentIds.push(String(row.parent_id));
        }

        return [...grouped.values()].map((entry) => ({
          commitSeq: entry.commitSeq,
          commitId: entry.commitId,
          parentCount: entry.parentIds.length,
          parentIds: entry.parentIds,
          author: entry.author,
          createdAt: entry.createdAt,
        }));
      },

      getKvcsCommitAncestors(
        commitId: string,
        traversalOptions?: KvcsDagTraversalOptions,
      ): readonly KvcsCommitClosureNode[] {
        const bounds = validateDagTraversalBounds(commitId, traversalOptions);
        const rows = adapter
          .prepare<{
            commit_seq: number;
            commit_id: string;
            parent_seq: number | null;
            author: string;
            created_at: string;
            depth: number;
          }>(
            `WITH RECURSIVE ancestors(commit_id, depth, path) AS (
               SELECT c.commit_id, 0, char(31) || c.commit_id || char(31)
               FROM kvcs_commits AS c
               WHERE c.commit_id = ?
               UNION ALL
               SELECT p.parent_id, a.depth + 1, a.path || p.parent_id || char(31)
               FROM kvcs_commit_parents AS p
               JOIN ancestors AS a ON a.commit_id = p.commit_id
               WHERE a.depth < ?
                 AND instr(a.path, char(31) || p.parent_id || char(31)) = 0
             ),
             dedup_ancestors AS (
               SELECT commit_id, MIN(depth) AS depth
               FROM ancestors
               WHERE (? = 1 OR depth > 0)
               GROUP BY commit_id
             )
             SELECT
               c.commit_seq,
               c.commit_id,
               c.parent_seq,
               c.author,
               c.created_at,
               da.depth
             FROM dedup_ancestors AS da
             JOIN kvcs_commits AS c ON c.commit_id = da.commit_id
             ORDER BY da.depth ASC, c.commit_seq DESC
             LIMIT ?`,
          )
          .all(
            bounds.commitId,
            bounds.maxDepth,
            bounds.includeSelf,
            bounds.limit,
          );

        return rows.map((row) => ({
          commitSeq: Number(row.commit_seq),
          commitId: String(row.commit_id),
          parentSeq: row.parent_seq === null ? null : Number(row.parent_seq),
          author: String(row.author),
          createdAt: String(row.created_at),
          depth: Number(row.depth),
        }));
      },

      getKvcsCommitDescendants(
        commitId: string,
        traversalOptions?: KvcsDagTraversalOptions,
      ): readonly KvcsCommitClosureNode[] {
        const bounds = validateDagTraversalBounds(commitId, traversalOptions);
        const rows = adapter
          .prepare<{
            commit_seq: number;
            commit_id: string;
            parent_seq: number | null;
            author: string;
            created_at: string;
            depth: number;
          }>(
            `WITH RECURSIVE descendants(commit_id, depth, path) AS (
               SELECT c.commit_id, 0, char(31) || c.commit_id || char(31)
               FROM kvcs_commits AS c
               WHERE c.commit_id = ?
               UNION ALL
               SELECT p.commit_id, d.depth + 1, d.path || p.commit_id || char(31)
               FROM kvcs_commit_parents AS p
               JOIN descendants AS d ON d.commit_id = p.parent_id
               WHERE d.depth < ?
                 AND instr(d.path, char(31) || p.commit_id || char(31)) = 0
             ),
             dedup_descendants AS (
               SELECT commit_id, MIN(depth) AS depth
               FROM descendants
               WHERE (? = 1 OR depth > 0)
               GROUP BY commit_id
             )
             SELECT
               c.commit_seq,
               c.commit_id,
               c.parent_seq,
               c.author,
               c.created_at,
               dd.depth
             FROM dedup_descendants AS dd
             JOIN kvcs_commits AS c ON c.commit_id = dd.commit_id
             ORDER BY dd.depth ASC, c.commit_seq ASC
             LIMIT ?`,
          )
          .all(
            bounds.commitId,
            bounds.maxDepth,
            bounds.includeSelf,
            bounds.limit,
          );

        return rows.map((row) => ({
          commitSeq: Number(row.commit_seq),
          commitId: String(row.commit_id),
          parentSeq: row.parent_seq === null ? null : Number(row.parent_seq),
          author: String(row.author),
          createdAt: String(row.created_at),
          depth: Number(row.depth),
        }));
      },

      getKvcsCitationClosure(
        citationOptions: KvcsCitationClosureOptions,
      ): readonly KvcsCitationClosureEntry[] {
        const bounds = validateDagTraversalBounds(citationOptions.commitId, {
          maxDepth: citationOptions.maxDepth,
          limit: citationOptions.limit,
        });
        const includeRetracted = citationOptions.includeRetracted ? 1 : 0;

        const rows = adapter
          .prepare<{
            commit_seq: number;
            commit_id: string;
            depth: number;
            doc_id: string;
            canonical_path: string;
            doc_status: string;
            chunk_id: string;
            chunk_index: number;
            start_offset: number;
            end_offset: number;
            quote_sha256: string;
          }>(
            `WITH RECURSIVE ancestor_closure(commit_id, depth, path) AS (
               SELECT c.commit_id, 0, char(31) || c.commit_id || char(31)
               FROM kvcs_commits AS c
               WHERE c.commit_id = ?
               UNION ALL
               SELECT p.parent_id, ac.depth + 1, ac.path || p.parent_id || char(31)
               FROM kvcs_commit_parents AS p
               JOIN ancestor_closure AS ac ON ac.commit_id = p.commit_id
               WHERE ac.depth < ?
                 AND instr(ac.path, char(31) || p.parent_id || char(31)) = 0
             ),
             dedup_closure AS (
               SELECT commit_id, MIN(depth) AS depth
               FROM ancestor_closure
               GROUP BY commit_id
             )
             SELECT
               c.commit_seq,
               c.commit_id,
               dc.depth,
               dl.doc_id,
               dl.canonical_path,
               dl.status AS doc_status,
               sc.chunk_id,
               sc.chunk_index,
               sc.start_offset,
               sc.end_offset,
               sc.quote_sha256
             FROM dedup_closure AS dc
             JOIN kvcs_commits AS c ON c.commit_id = dc.commit_id
             JOIN source_chunks AS sc ON sc.commit_seq = c.commit_seq
             JOIN doc_locators AS dl ON dl.doc_id = sc.doc_id
             WHERE (? = 1 OR dl.status <> 'retracted')
             ORDER BY dc.depth ASC, c.commit_seq DESC, dl.canonical_path ASC, sc.chunk_index ASC
             LIMIT ?`,
          )
          .all(
            bounds.commitId,
            bounds.maxDepth,
            includeRetracted,
            bounds.limit,
          );

        return rows.map((row) => ({
          commitSeq: Number(row.commit_seq),
          commitId: String(row.commit_id),
          depth: Number(row.depth),
          docId: String(row.doc_id),
          canonicalPath: String(row.canonical_path),
          docStatus: String(row.doc_status) as DocLocatorStatus,
          chunkId: String(row.chunk_id),
          chunkIndex: Number(row.chunk_index),
          startOffset: Number(row.start_offset),
          endOffset: Number(row.end_offset),
          quoteSha256: String(row.quote_sha256),
        }));
      },

      checkpointWal,

      close(): void {
        if (closed) {
          return;
        }
        closed = true;
        releaseKvcsWriterLeaseForDatabase(vaultDb);
        if (!isReadonly && filename !== ":memory:") {
          try {
            checkpointWal("TRUNCATE");
          } catch {
            // Proceed to close the connection even if checkpointing fails.
          }
        }
        adapter.close();
      },
    };

    return vaultDb;
  } catch (error: unknown) {
    try {
      adapter.close();
    } catch {
      // Preserve initial error if close fails during cleanup.
    }
    throw error;
  }
}
