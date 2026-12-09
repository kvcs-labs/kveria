import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  openSqliteAdapter,
  type SqliteAdapter,
  type SqliteDriverKind,
  type SqliteRow,
} from "./sqlite-adapter.ts";
import { VAULT_MIGRATIONS, type VaultMigration } from "./vault-schema.ts";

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

/** Lifecycle state of a tracked document locator inside a Vault. */
export type DocLocatorStatus =
  "active" | "offline" | "missing-pending" | "retracted";

/** Broad media classification stored on a document locator record. */
export type DocMediaKind = "text" | "image" | "pdf" | "comic" | "other";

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

/** Full-text search match returned by `VaultDatabase.searchChunksFts`. */
export interface FtsChunkHit {
  readonly chunkId: string;
  readonly docId: string;
  readonly chunkIndex: number;
  readonly content: string;
  readonly tags: readonly string[];
  readonly rank: number;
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
   * Executes a `PRAGMA wal_checkpoint(<mode>)` against the ledger.
   *
   * @param mode Checkpoint mode (default `"TRUNCATE"`).
   */
  checkpointWal(mode?: WalCheckpointMode): void;

  /**
   * Truncates the WAL (when writable and file-backed) and closes the database.
   */
  close(): void;
}

const DEFAULT_SEARCH_LIMIT = 20;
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

    return {
      adapter,
      driver: adapter.driver,
      filename: adapter.filename,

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

      checkpointWal,

      close(): void {
        if (closed) {
          return;
        }
        closed = true;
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
  } catch (error: unknown) {
    try {
      adapter.close();
    } catch {
      // Preserve initial error if close fails during cleanup.
    }
    throw error;
  }
}
