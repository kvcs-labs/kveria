import type { VaultMigration } from "../storage/vault-schema.ts";

/** Forward-only SQLite schema migration unit for a Vault harness ledger. */
export type HarnessMigration = VaultMigration;

/** Current target schema version for Vault-scoped `harness.sqlite` databases. */
export const HARNESS_SCHEMA_VERSION = 1;

/**
 * Ordered forward-only migrations applied to `harness.sqlite`.
 * Implements ADR-0011 Option 2A (isolated per-Vault harness ledger) and
 * Option 3A (immutable append-only pointer-tree turns without 3-way merge).
 */
export const HARNESS_MIGRATIONS: readonly HarnessMigration[] = [
  {
    version: 1,
    name: "initial_harness_pointer_tree",
    upSql: [
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS prompt_revisions (
        sha256 TEXT PRIMARY KEY CHECK (length(sha256) = 64),
        zone1a_bytes INTEGER NOT NULL CHECK (zone1a_bytes >= 0),
        zone1b_bytes INTEGER NOT NULL CHECK (zone1b_bytes >= 0),
        parent_revision_sha256 TEXT REFERENCES prompt_revisions(sha256),
        author_kind TEXT NOT NULL DEFAULT 'human' CHECK (author_kind IN ('human', 'agent', 'migration')),
        rationale TEXT NOT NULL DEFAULT '',
        rules_blob_sha256 TEXT CHECK (rules_blob_sha256 IS NULL OR length(rules_blob_sha256) = 64),
        approved_by TEXT,
        approved_at TEXT,
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_prompt_revisions_created
        ON prompt_revisions(created_at DESC);`,
      `CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        vault_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        runtime_kind TEXT NOT NULL,
        head_turn_id TEXT REFERENCES turns(id),
        pinned_prompt_revision_sha256 TEXT REFERENCES prompt_revisions(sha256),
        forked_from_session_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_vault_updated
        ON sessions(vault_id, updated_at DESC);`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_head_turn
        ON sessions(head_turn_id)
        WHERE head_turn_id IS NOT NULL;`,
      `CREATE TABLE IF NOT EXISTS turns (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        session_id TEXT NOT NULL,
        parent_id TEXT REFERENCES turns(id),
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool', 'system')),
        content_preview TEXT NOT NULL DEFAULT '',
        content_blob_sha256 TEXT CHECK (content_blob_sha256 IS NULL OR length(content_blob_sha256) = 64),
        content_byte_length INTEGER NOT NULL DEFAULT 0 CHECK (content_byte_length >= 0),
        zone2_snapshot TEXT,
        prompt_revision_sha256 TEXT REFERENCES prompt_revisions(sha256),
        produced_commits_json TEXT NOT NULL DEFAULT '[]',
        touched_paths_json TEXT NOT NULL DEFAULT '[]',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_turns_session_created
        ON turns(session_id, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_turns_parent
        ON turns(parent_id);`,
      `CREATE INDEX IF NOT EXISTS idx_turns_blob
        ON turns(content_blob_sha256)
        WHERE content_blob_sha256 IS NOT NULL;`,
      `CREATE TRIGGER IF NOT EXISTS turns_immutable_update
        BEFORE UPDATE ON turns
      BEGIN
        SELECT RAISE(ABORT, 'turns table is append-only; updates are forbidden');
      END;`,
      `CREATE VIRTUAL TABLE IF NOT EXISTS turns_fts USING fts5(
        content_preview,
        session_id UNINDEXED,
        id UNINDEXED,
        content='turns',
        content_rowid='rowid',
        tokenize='unicode61'
      );`,
      `CREATE TRIGGER IF NOT EXISTS turns_ai
        AFTER INSERT ON turns
      BEGIN
        INSERT INTO turns_fts(rowid, content_preview, session_id, id)
        VALUES (new.rowid, new.content_preview, new.session_id, new.id);
      END;`,
      `CREATE TRIGGER IF NOT EXISTS turns_ad
        AFTER DELETE ON turns
      BEGIN
        INSERT INTO turns_fts(turns_fts, rowid, content_preview, session_id, id)
        VALUES ('delete', old.rowid, old.content_preview, old.session_id, old.id);
      END;`,
      `CREATE TABLE IF NOT EXISTS context_refs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        ref_json TEXT NOT NULL,
        byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
        blob_sha256 TEXT CHECK (blob_sha256 IS NULL OR length(blob_sha256) = 64),
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_context_refs_session
        ON context_refs(session_id, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_context_refs_turn
        ON context_refs(turn_id);`,
      `CREATE INDEX IF NOT EXISTS idx_context_refs_blob
        ON context_refs(blob_sha256)
        WHERE blob_sha256 IS NOT NULL;`,
      `CREATE TABLE IF NOT EXISTS compaction_logs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        dropped_from_turn_id TEXT REFERENCES turns(id),
        dropped_to_turn_id TEXT REFERENCES turns(id),
        freed_bytes INTEGER NOT NULL CHECK (freed_bytes >= 0),
        summary_blob_sha256 TEXT CHECK (summary_blob_sha256 IS NULL OR length(summary_blob_sha256) = 64),
        zone1_bytes INTEGER NOT NULL DEFAULT 0 CHECK (zone1_bytes >= 0),
        zone2_bytes INTEGER NOT NULL DEFAULT 0 CHECK (zone2_bytes >= 0),
        zone3_bytes INTEGER NOT NULL DEFAULT 0 CHECK (zone3_bytes >= 0),
        cached_tokens INTEGER,
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_compaction_logs_session
        ON compaction_logs(session_id, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_compaction_logs_summary_blob
        ON compaction_logs(summary_blob_sha256)
        WHERE summary_blob_sha256 IS NOT NULL;`,
    ],
  },
];
