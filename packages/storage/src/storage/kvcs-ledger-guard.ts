import { randomBytes, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import type { Core, KvcsEngine } from "@kvcs/core";
import type {
  SqliteAdapter,
  SqliteRow,
  SqliteStatement,
} from "./sqlite-adapter.ts";

/** Error codes emitted by the single-writer `@kvcs/core` Vault ledger guard. */
export type KvcsLedgerGuardErrorCode =
  | "WRITER_LOCKED"
  | "UNAUTHORIZED_WRITE"
  | "READONLY_LEDGER"
  | "DIRECT_MUTATION_BLOCKED"
  | "INVALID_COMMIT_PARENT";

/** Error thrown when an uncoordinated or unauthorized KVCS ledger mutation is attempted. */
export class KvcsLedgerGuardError extends Error {
  readonly code: KvcsLedgerGuardErrorCode;

  /**
   * Constructs a typed KVCS ledger guard error.
   *
   * @param code Machine-readable guard error classification.
   * @param message Human-readable diagnostic description.
   */
  constructor(code: KvcsLedgerGuardErrorCode, message: string) {
    super(message);
    this.name = "KvcsLedgerGuardError";
    this.code = code;
  }
}

/** Public read-only metadata describing the currently active KVCS writer lease. */
export interface KvcsWriterLeaseInfo {
  readonly leaseId: string;
  readonly repoId: string;
  readonly acquiredAt: string;
}

/** Opaque exclusive writer lease authorizing `@kvcs/core` SQLite ledger commits. */
export interface KvcsWriterLease {
  readonly leaseId: string;
  readonly repoId: string;
  readonly acquiredAt: string;

  /**
   * Reports whether this writer lease is still active and bound to its database.
   *
   * @returns `true` if the lease has not been released or invalidated.
   */
  isActive(): boolean;

  /**
   * Idempotently releases this writer lease so another ledger writer can acquire it.
   */
  release(): void;
}

interface InternalLeaseRecord {
  readonly leaseId: string;
  readonly repoId: string;
  readonly acquiredAt: string;
  readonly runtimeToken: string;
  readonly database: object;
  readonly canonicalPath: string | null;
  active: boolean;
}

/** Parameters required internally to mint an exclusive `@kvcs/core` writer lease. */
export interface AcquireKvcsWriterLeaseParams {
  readonly database: object;
  readonly filename: string;
  readonly repoId: string;
  readonly core: Core;
  readonly engine: KvcsEngine;
  readonly acquiredAt: string;
}

const activeByDatabase = new WeakMap<object, InternalLeaseRecord>();
const activeByPath = new Map<string, InternalLeaseRecord>();
const leaseRecordsByHandle = new WeakMap<
  KvcsWriterLease,
  InternalLeaseRecord
>();

const GUARDED_DIRECT_DML_PATTERNS: readonly RegExp[] = [
  /\bINSERT(?:\s+OR\s+[A-Z]+)?\s+INTO\s+(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?["`[]?(?:kvcs_commits|kvcs_commit_parents|kvcs_ledger_guard)\b/i,
  /\bREPLACE\s+INTO\s+(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?["`[]?(?:kvcs_commits|kvcs_commit_parents|kvcs_ledger_guard)\b/i,
  /\bUPDATE(?:\s+OR\s+[A-Z]+)?\s+(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?["`[]?(?:kvcs_commits|kvcs_commit_parents|kvcs_ledger_guard)\b/i,
  /\bDELETE\s+FROM\s+(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?["`[]?(?:kvcs_commits|kvcs_commit_parents|kvcs_ledger_guard)\b/i,
  /\b(?:DROP|ALTER)\s+(?:TABLE|TRIGGER|INDEX)\s+(?:IF\s+EXISTS\s+)?(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?["`[]?(?:kvcs_commits|kvcs_commit_parents|kvcs_ledger_guard|trg_kvcs_[a-zA-Z0-9_]*|idx_kvcs_[a-zA-Z0-9_]*)\b/i,
  /\bCREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TRIGGER\s+.*\bON\s+(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?["`[]?(?:kvcs_commits|kvcs_commit_parents|kvcs_ledger_guard)\b/i,
];

const GUARDED_PRAGMA_PATTERN = /\bwritable_schema\b/i;

function resolveCanonicalDatabasePath(filename: string): string | null {
  const trimmed = filename.trim();
  if (trimmed === ":memory:" || trimmed.startsWith("file::memory:")) {
    return null;
  }
  try {
    return realpathSync(trimmed);
  } catch {
    return resolve(trimmed);
  }
}

function stripSqlCommentsAndLiterals(sql: string): string {
  let out = "";
  let index = 0;

  while (index < sql.length) {
    const ch = sql[index]!;
    const next = sql[index + 1];

    if (ch === "-" && next === "-") {
      const newlineIndex = sql.indexOf("\n", index + 2);
      index = newlineIndex === -1 ? sql.length : newlineIndex + 1;
      out += " ";
      continue;
    }

    if (ch === "/" && next === "*") {
      const closeIndex = sql.indexOf("*/", index + 2);
      index = closeIndex === -1 ? sql.length : closeIndex + 2;
      out += " ";
      continue;
    }

    if (ch === "'") {
      index += 1;
      while (index < sql.length) {
        if (sql[index] === "'") {
          if (sql[index + 1] === "'") {
            index += 2;
            continue;
          }
          index += 1;
          break;
        }
        index += 1;
      }
      out += " '' ";
      continue;
    }

    out += ch;
    index += 1;
  }

  return out;
}

function assertValidKvcsRuntime(core: Core, engine: KvcsEngine): void {
  if (
    core === null ||
    typeof core !== "object" ||
    typeof core.sha256Hex !== "function" ||
    typeof core.computeManifestHash !== "function" ||
    engine === null ||
    typeof engine !== "object" ||
    typeof engine.insertCommit !== "function"
  ) {
    throw new KvcsLedgerGuardError(
      "UNAUTHORIZED_WRITE",
      "KVCS writer lease requires an initialized @kvcs/core runtime and KvcsEngine.",
    );
  }
}

function releaseLeaseRecord(record: InternalLeaseRecord): void {
  if (!record.active) {
    return;
  }
  record.active = false;
  if (activeByDatabase.get(record.database) === record) {
    activeByDatabase.delete(record.database);
  }
  if (
    record.canonicalPath !== null &&
    activeByPath.get(record.canonicalPath) === record
  ) {
    activeByPath.delete(record.canonicalPath);
  }
}

/**
 * Acquires an exclusive in-process KVCS writer lease bound to both the
 * `VaultDatabase` instance and (for file-backed databases) its canonical path.
 *
 * @param params Database handle, `@kvcs/core` runtime objects, and repository metadata.
 * @returns Exclusive `KvcsWriterLease` token.
 * @throws {KvcsLedgerGuardError} If another active writer already holds the lease or runtime proof is invalid.
 */
export function acquireInternalKvcsWriterLease(
  params: AcquireKvcsWriterLeaseParams,
): KvcsWriterLease {
  assertValidKvcsRuntime(params.core, params.engine);

  const existingForDb = activeByDatabase.get(params.database);
  if (existingForDb !== undefined && existingForDb.active) {
    throw new KvcsLedgerGuardError(
      "WRITER_LOCKED",
      `KVCS ledger writer lease is already held on this VaultDatabase by repo "${existingForDb.repoId}" (lease ${existingForDb.leaseId}).`,
    );
  }

  const canonicalPath = resolveCanonicalDatabasePath(params.filename);
  if (canonicalPath !== null) {
    const existingForPath = activeByPath.get(canonicalPath);
    if (existingForPath !== undefined && existingForPath.active) {
      throw new KvcsLedgerGuardError(
        "WRITER_LOCKED",
        `KVCS ledger writer lease is already held for database path by repo "${existingForPath.repoId}" (lease ${existingForPath.leaseId}).`,
      );
    }
  }

  const record: InternalLeaseRecord = {
    leaseId: randomUUID(),
    repoId: params.repoId,
    acquiredAt: params.acquiredAt,
    runtimeToken: randomBytes(16).toString("hex"),
    database: params.database,
    canonicalPath,
    active: true,
  };

  activeByDatabase.set(params.database, record);
  if (canonicalPath !== null) {
    activeByPath.set(canonicalPath, record);
  }

  const handle: KvcsWriterLease = {
    leaseId: record.leaseId,
    repoId: record.repoId,
    acquiredAt: record.acquiredAt,
    isActive(): boolean {
      return record.active;
    },
    release(): void {
      releaseLeaseRecord(record);
    },
  };

  leaseRecordsByHandle.set(handle, record);
  return handle;
}

/**
 * Releases any active KVCS writer lease associated with `database` (used on close).
 *
 * @param database `VaultDatabase` instance being closed.
 */
export function releaseKvcsWriterLeaseForDatabase(database: object): void {
  const existing = activeByDatabase.get(database);
  if (existing !== undefined) {
    releaseLeaseRecord(existing);
  }
}

/**
 * Inspects the active writer lease metadata for `database` or its file path.
 *
 * @param database `VaultDatabase` instance.
 * @param filename Logical database filename or `":memory:"`.
 * @returns Active lease metadata, or `null` when unlocked.
 */
export function getKvcsWriterLeaseInfoForDatabase(
  database: object,
  filename: string,
): KvcsWriterLeaseInfo | null {
  const direct = activeByDatabase.get(database);
  if (direct !== undefined && direct.active) {
    return {
      leaseId: direct.leaseId,
      repoId: direct.repoId,
      acquiredAt: direct.acquiredAt,
    };
  }
  const canonicalPath = resolveCanonicalDatabasePath(filename);
  if (canonicalPath !== null) {
    const byPath = activeByPath.get(canonicalPath);
    if (byPath !== undefined && byPath.active) {
      return {
        leaseId: byPath.leaseId,
        repoId: byPath.repoId,
        acquiredAt: byPath.acquiredAt,
      };
    }
  }
  return null;
}

/**
 * Validates that `lease` is an authentic, active lease issued for `database`.
 *
 * @param database Target `VaultDatabase` instance.
 * @param lease Caller-supplied writer lease handle.
 * @returns Internal non-null SQLite guard token for the duration of the commit transaction.
 * @throws {KvcsLedgerGuardError} If `lease` is forged, released, or bound to a different database.
 */
export function verifyKvcsWriterLeaseForDatabase(
  database: object,
  lease: KvcsWriterLease,
): string {
  const record = leaseRecordsByHandle.get(lease);
  if (record === undefined || !record.active) {
    throw new KvcsLedgerGuardError(
      "UNAUTHORIZED_WRITE",
      "KVCS ledger write rejected: writer lease is invalid or has been released.",
    );
  }
  if (
    record.database !== database ||
    activeByDatabase.get(database) !== record
  ) {
    throw new KvcsLedgerGuardError(
      "UNAUTHORIZED_WRITE",
      "KVCS ledger write rejected: writer lease is not bound to this VaultDatabase.",
    );
  }
  return record.runtimeToken;
}

/**
 * Rejects uncoordinated SQL DML/DDL statements targeting `kvcs_commits`,
 * `kvcs_commit_parents`, `kvcs_ledger_guard`, or their guard triggers/indexes.
 *
 * @param sql Candidate SQL statement or batch.
 * @throws {KvcsLedgerGuardError} When a direct mutation to guarded ledger tables is detected.
 */
export function assertSafeLedgerAdapterSql(sql: string): void {
  const normalized = stripSqlCommentsAndLiterals(sql);
  for (const pattern of GUARDED_DIRECT_DML_PATTERNS) {
    if (pattern.test(normalized)) {
      throw new KvcsLedgerGuardError(
        "DIRECT_MUTATION_BLOCKED",
        "Direct SQLite mutations to kvcs_commits, kvcs_commit_parents, or kvcs_ledger_guard are blocked; use @kvcs/core KvcsVaultLedger.",
      );
    }
  }
}

/**
 * Wraps a raw `SqliteAdapter` to block uncoordinated direct DML/DDL against
 * guarded KVCS ledger tables while permitting all read queries and unrelated tables.
 *
 * @param rawAdapter Underlying `SqliteAdapter` instance.
 * @returns Guarded `SqliteAdapter` facade.
 */
export function createGuardedSqliteAdapter(
  rawAdapter: SqliteAdapter,
): SqliteAdapter {
  return {
    driver: rawAdapter.driver,
    filename: rawAdapter.filename,
    exec(sql: string): void {
      assertSafeLedgerAdapterSql(sql);
      rawAdapter.exec(sql);
    },
    prepare<TRow extends SqliteRow = SqliteRow>(
      sql: string,
    ): SqliteStatement<TRow> {
      assertSafeLedgerAdapterSql(sql);
      return rawAdapter.prepare<TRow>(sql);
    },
    transaction<T>(fn: () => T): T {
      return rawAdapter.transaction(fn);
    },
    pragma<T extends SqliteRow = SqliteRow>(pragmaSql: string): T[] {
      if (GUARDED_PRAGMA_PATTERN.test(pragmaSql)) {
        throw new KvcsLedgerGuardError(
          "DIRECT_MUTATION_BLOCKED",
          "PRAGMA writable_schema is blocked on guarded VaultDatabase handles.",
        );
      }
      return rawAdapter.pragma<T>(pragmaSql);
    },
    close(): void {
      rawAdapter.close();
    },
  };
}
