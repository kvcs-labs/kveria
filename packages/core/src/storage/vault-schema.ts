/** Forward-only SQLite schema migration unit for a Kveria Vault ledger. */
export interface VaultMigration {
  readonly version: number;
  readonly name: string;
  readonly upSql: readonly string[];
}

/** Current target schema version for Vault SQLite ledgers. */
export const VAULT_SCHEMA_VERSION = 1;

/** Ordered list of forward-only migrations applied to Vault SQLite ledgers. */
export const VAULT_MIGRATIONS: readonly VaultMigration[] = [
  {
    version: 1,
    name: "initial_vault_ledger_and_fts5",
    upSql: [
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS vault_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS doc_locators (
        doc_id TEXT PRIMARY KEY,
        source_ref_id TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        canonical_path TEXT NOT NULL,
        content_sha256 TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        mtime_ms INTEGER NOT NULL,
        os_file_id TEXT,
        chunk_hashes_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'offline', 'missing-pending', 'retracted')),
        media_kind TEXT NOT NULL DEFAULT 'text' CHECK (media_kind IN ('text', 'image', 'pdf', 'comic', 'other')),
        updated_at TEXT NOT NULL
      );`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_locators_active_path
        ON doc_locators(source_ref_id, canonical_path)
        WHERE status != 'retracted';`,
      `CREATE INDEX IF NOT EXISTS idx_doc_locators_sha256
        ON doc_locators(content_sha256);`,
      `CREATE INDEX IF NOT EXISTS idx_doc_locators_os_file_id
        ON doc_locators(os_file_id);`,
      `CREATE INDEX IF NOT EXISTS idx_doc_locators_source_status
        ON doc_locators(source_ref_id, status);`,
      `CREATE TABLE IF NOT EXISTS source_chunks (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        chunk_id TEXT NOT NULL UNIQUE,
        doc_id TEXT NOT NULL REFERENCES doc_locators(doc_id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        commit_seq INTEGER NOT NULL DEFAULT 0,
        start_offset INTEGER NOT NULL CHECK (start_offset >= 0),
        end_offset INTEGER NOT NULL CHECK (end_offset > start_offset),
        quote_sha256 TEXT NOT NULL,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_source_chunks_doc_idx
        ON source_chunks(doc_id, chunk_index);`,
      `CREATE INDEX IF NOT EXISTS idx_source_chunks_quote_sha
        ON source_chunks(quote_sha256);`,
      `CREATE VIRTUAL TABLE IF NOT EXISTS source_chunks_fts USING fts5(
        content,
        tags_json,
        doc_id UNINDEXED,
        chunk_id UNINDEXED,
        content='source_chunks',
        content_rowid='rowid',
        tokenize='unicode61'
      );`,
      `CREATE TRIGGER IF NOT EXISTS source_chunks_ai
        AFTER INSERT ON source_chunks
      BEGIN
        INSERT INTO source_chunks_fts(rowid, content, tags_json, doc_id, chunk_id)
        VALUES (new.rowid, new.content, new.tags_json, new.doc_id, new.chunk_id);
      END;`,
      `CREATE TRIGGER IF NOT EXISTS source_chunks_ad
        AFTER DELETE ON source_chunks
      BEGIN
        INSERT INTO source_chunks_fts(source_chunks_fts, rowid, content, tags_json, doc_id, chunk_id)
        VALUES ('delete', old.rowid, old.content, old.tags_json, old.doc_id, old.chunk_id);
      END;`,
      `CREATE TRIGGER IF NOT EXISTS source_chunks_au
        AFTER UPDATE ON source_chunks
      BEGIN
        INSERT INTO source_chunks_fts(source_chunks_fts, rowid, content, tags_json, doc_id, chunk_id)
        VALUES ('delete', old.rowid, old.content, old.tags_json, old.doc_id, old.chunk_id);
        INSERT INTO source_chunks_fts(rowid, content, tags_json, doc_id, chunk_id)
        VALUES (new.rowid, new.content, new.tags_json, new.doc_id, new.chunk_id);
      END;`,
      `CREATE TABLE IF NOT EXISTS visual_anchors (
        anchor_id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL REFERENCES doc_locators(doc_id) ON DELETE CASCADE,
        page_index INTEGER NOT NULL DEFAULT 0 CHECK (page_index >= 0),
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        quote_sha256 TEXT,
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_visual_anchors_doc_page
        ON visual_anchors(doc_id, page_index);`,
      `CREATE TABLE IF NOT EXISTS kvcs_commits (
        commit_seq INTEGER PRIMARY KEY,
        commit_id TEXT NOT NULL UNIQUE,
        parent_seq INTEGER,
        author TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        payload_sha256 TEXT NOT NULL,
        created_at TEXT NOT NULL
      );`,
    ],
  },
];
