/** Forward-only SQLite schema migration unit for a Kveria Vault ledger. */
export interface VaultMigration {
  readonly version: number;
  readonly name: string;
  readonly upSql: readonly string[];
}

/** Current target schema version for Vault SQLite ledgers. */
export const VAULT_SCHEMA_VERSION = 4;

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
  {
    version: 2,
    name: "kvcs_commit_parents_dag_and_ledger_guard",
    upSql: [
      `CREATE TABLE IF NOT EXISTS kvcs_commit_parents (
        commit_id TEXT NOT NULL REFERENCES kvcs_commits(commit_id) ON DELETE CASCADE,
        parent_id TEXT NOT NULL REFERENCES kvcs_commits(commit_id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
        PRIMARY KEY (commit_id, parent_id),
        CHECK (commit_id <> parent_id)
      );`,
      `CREATE INDEX IF NOT EXISTS idx_kvcs_commit_parents_parent
        ON kvcs_commit_parents(parent_id, ordinal);`,
      `CREATE INDEX IF NOT EXISTS idx_kvcs_commit_parents_commit_ordinal
        ON kvcs_commit_parents(commit_id, ordinal);`,
      `CREATE INDEX IF NOT EXISTS idx_source_chunks_commit_seq
        ON source_chunks(commit_seq);`,
      `INSERT OR IGNORE INTO kvcs_commit_parents (commit_id, parent_id, ordinal)
      SELECT
        c.commit_id,
        CAST(je.value AS TEXT) AS parent_id,
        CAST(je.key AS INTEGER) AS ordinal
      FROM kvcs_commits AS c
      JOIN json_each(
        CASE
          WHEN json_valid(c.payload_json)
            AND json_type(c.payload_json, '$.parentIds') = 'array'
            THEN json_extract(c.payload_json, '$.parentIds')
          WHEN json_valid(c.payload_json)
            AND json_type(c.payload_json, '$.parent_commit_ids') = 'array'
            THEN json_extract(c.payload_json, '$.parent_commit_ids')
          WHEN json_valid(c.payload_json)
            AND json_type(c.payload_json, '$.parent_ids') = 'array'
            THEN json_extract(c.payload_json, '$.parent_ids')
          ELSE '[]'
        END
      ) AS je
      JOIN kvcs_commits AS p
        ON p.commit_id = CAST(je.value AS TEXT)
      WHERE je.type = 'text'
        AND CAST(je.value AS TEXT) <> c.commit_id
      ORDER BY c.commit_seq ASC, CAST(je.key AS INTEGER) ASC;`,
      `INSERT OR IGNORE INTO kvcs_commit_parents (commit_id, parent_id, ordinal)
      SELECT
        c.commit_id,
        p.commit_id,
        0
      FROM kvcs_commits AS c
      JOIN kvcs_commits AS p
        ON p.commit_id = COALESCE(
          CASE
            WHEN json_valid(c.payload_json)
              AND json_type(c.payload_json, '$.parentId') = 'text'
              THEN CAST(json_extract(c.payload_json, '$.parentId') AS TEXT)
          END,
          CASE
            WHEN json_valid(c.payload_json)
              AND json_type(c.payload_json, '$.parent_id') = 'text'
              THEN CAST(json_extract(c.payload_json, '$.parent_id') AS TEXT)
          END
        )
      WHERE p.commit_id <> c.commit_id
        AND NOT EXISTS (
          SELECT 1 FROM kvcs_commit_parents AS kcp WHERE kcp.commit_id = c.commit_id
        );`,
      `INSERT OR IGNORE INTO kvcs_commit_parents (commit_id, parent_id, ordinal)
      SELECT
        c.commit_id,
        p.commit_id,
        0
      FROM kvcs_commits AS c
      JOIN kvcs_commits AS p
        ON p.commit_seq = c.parent_seq
      WHERE c.parent_seq IS NOT NULL
        AND p.commit_id <> c.commit_id
        AND (
          NOT json_valid(c.payload_json)
          OR (
            json_type(c.payload_json, '$.parentIds') IS NULL
            AND json_type(c.payload_json, '$.parent_commit_ids') IS NULL
            AND json_type(c.payload_json, '$.parent_ids') IS NULL
          )
        )
        AND NOT EXISTS (
          SELECT 1 FROM kvcs_commit_parents AS kcp WHERE kcp.commit_id = c.commit_id
        );`,
      `CREATE TABLE IF NOT EXISTS kvcs_ledger_guard (
        guard_id INTEGER PRIMARY KEY CHECK (guard_id = 1),
        writer_token TEXT
      );`,
      `INSERT OR IGNORE INTO kvcs_ledger_guard (guard_id, writer_token)
      VALUES (1, NULL);`,
      `CREATE TRIGGER IF NOT EXISTS trg_kvcs_commits_guard_insert
        BEFORE INSERT ON kvcs_commits
        WHEN (SELECT writer_token FROM kvcs_ledger_guard WHERE guard_id = 1) IS NULL
      BEGIN
        SELECT RAISE(ABORT, 'KVCS_LEDGER_GUARD: direct INSERT into kvcs_commits is forbidden; use @kvcs/core KvcsVaultLedger');
      END;`,
      `CREATE TRIGGER IF NOT EXISTS trg_kvcs_commits_guard_update
        BEFORE UPDATE ON kvcs_commits
        WHEN (SELECT writer_token FROM kvcs_ledger_guard WHERE guard_id = 1) IS NULL
      BEGIN
        SELECT RAISE(ABORT, 'KVCS_LEDGER_GUARD: direct UPDATE on kvcs_commits is forbidden; use @kvcs/core KvcsVaultLedger');
      END;`,
      `CREATE TRIGGER IF NOT EXISTS trg_kvcs_commits_guard_delete
        BEFORE DELETE ON kvcs_commits
        WHEN (SELECT writer_token FROM kvcs_ledger_guard WHERE guard_id = 1) IS NULL
      BEGIN
        SELECT RAISE(ABORT, 'KVCS_LEDGER_GUARD: direct DELETE from kvcs_commits is forbidden; use @kvcs/core KvcsVaultLedger');
      END;`,
      `CREATE TRIGGER IF NOT EXISTS trg_kvcs_commit_parents_guard_insert
        BEFORE INSERT ON kvcs_commit_parents
        WHEN (SELECT writer_token FROM kvcs_ledger_guard WHERE guard_id = 1) IS NULL
      BEGIN
        SELECT RAISE(ABORT, 'KVCS_LEDGER_GUARD: direct INSERT into kvcs_commit_parents is forbidden; use @kvcs/core KvcsVaultLedger');
      END;`,
      `CREATE TRIGGER IF NOT EXISTS trg_kvcs_commit_parents_guard_update
        BEFORE UPDATE ON kvcs_commit_parents
        WHEN (SELECT writer_token FROM kvcs_ledger_guard WHERE guard_id = 1) IS NULL
      BEGIN
        SELECT RAISE(ABORT, 'KVCS_LEDGER_GUARD: direct UPDATE on kvcs_commit_parents is forbidden; use @kvcs/core KvcsVaultLedger');
      END;`,
      `CREATE TRIGGER IF NOT EXISTS trg_kvcs_commit_parents_guard_delete
        BEFORE DELETE ON kvcs_commit_parents
        WHEN (SELECT writer_token FROM kvcs_ledger_guard WHERE guard_id = 1) IS NULL
      BEGIN
        SELECT RAISE(ABORT, 'KVCS_LEDGER_GUARD: direct DELETE from kvcs_commit_parents is forbidden; use @kvcs/core KvcsVaultLedger');
      END;`,
    ],
  },
  {
    version: 3,
    name: "kvcs_head_projection_cache",
    upSql: [
      `CREATE TABLE IF NOT EXISTS kvcs_head_projection_meta (
        cache_id INTEGER PRIMARY KEY CHECK (cache_id = 1),
        head_commit_seq INTEGER NOT NULL,
        head_commit_id TEXT,
        state_hash TEXT NOT NULL,
        l0_digest TEXT NOT NULL DEFAULT '',
        coverage TEXT NOT NULL DEFAULT 'L0_ONLY' CHECK (coverage IN ('L0_ONLY', 'L1_PARTIAL', 'L1_COMPLETE')),
        node_count INTEGER NOT NULL DEFAULT 0,
        edge_count INTEGER NOT NULL DEFAULT 0,
        rebuilt_at TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS kvcs_head_nodes (
        node_id TEXT PRIMARY KEY,
        layer TEXT NOT NULL CHECK (layer IN ('L0', 'L1')),
        kind TEXT NOT NULL CHECK (kind IN ('document', 'entity')),
        label TEXT NOT NULL,
        entity_type TEXT,
        doc_id TEXT,
        canonical_path TEXT,
        media_kind TEXT,
        doc_status TEXT,
        scope_id TEXT,
        cluster_id TEXT,
        cluster_ids_json TEXT NOT NULL DEFAULT '[]',
        commit_id TEXT,
        reveal_ordinal INTEGER,
        degree INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );`,
      `CREATE INDEX IF NOT EXISTS idx_head_projection_nodes_layer_degree
        ON kvcs_head_nodes(layer, degree DESC, node_id ASC);`,
      `CREATE INDEX IF NOT EXISTS idx_head_projection_nodes_doc_id
        ON kvcs_head_nodes(doc_id);`,
      `CREATE TABLE IF NOT EXISTS kvcs_head_edges (
        edge_id TEXT PRIMARY KEY,
        layer TEXT NOT NULL CHECK (layer IN ('L0', 'L1')),
        kind TEXT NOT NULL CHECK (kind IN ('doc_link', 'citation', 'assertion', 'identity_link')),
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        predicate TEXT NOT NULL,
        tms_status TEXT NOT NULL CHECK (tms_status IN ('VALID', 'NEEDS_REVIEW', 'INVALIDATED')),
        epistemic_status TEXT,
        scope_id TEXT,
        commit_id TEXT,
        reveal_ordinal INTEGER,
        doc_id TEXT,
        evidence_json TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );`,
      `CREATE INDEX IF NOT EXISTS idx_head_projection_edges_source
        ON kvcs_head_edges(source_id, layer, tms_status);`,
      `CREATE INDEX IF NOT EXISTS idx_head_projection_edges_target
        ON kvcs_head_edges(target_id, layer, tms_status);`,
      `CREATE INDEX IF NOT EXISTS idx_head_projection_edges_layer_status
        ON kvcs_head_edges(layer, tms_status, edge_id);`,
    ],
  },
  {
    version: 4,
    name: "visual_anchors_ocr_provenance_and_fts5",
    upSql: [
      `ALTER TABLE visual_anchors ADD COLUMN page_or_entry TEXT NOT NULL DEFAULT '0';`,
      `ALTER TABLE visual_anchors ADD COLUMN bbox_x REAL NOT NULL DEFAULT 0;`,
      `ALTER TABLE visual_anchors ADD COLUMN bbox_y REAL NOT NULL DEFAULT 0;`,
      `ALTER TABLE visual_anchors ADD COLUMN bbox_w REAL NOT NULL DEFAULT 0;`,
      `ALTER TABLE visual_anchors ADD COLUMN bbox_h REAL NOT NULL DEFAULT 0;`,
      `ALTER TABLE visual_anchors ADD COLUMN page_sha256 TEXT;`,
      `ALTER TABLE visual_anchors ADD COLUMN crop_sha256 TEXT;`,
      `ALTER TABLE visual_anchors ADD COLUMN color TEXT;`,
      `ALTER TABLE visual_anchors ADD COLUMN margin_note TEXT NOT NULL DEFAULT '';`,
      `ALTER TABLE visual_anchors ADD COLUMN machine_ocr_text TEXT NOT NULL DEFAULT '';`,
      `ALTER TABLE visual_anchors ADD COLUMN user_corrected_text TEXT NOT NULL DEFAULT '';`,
      `ALTER TABLE visual_anchors ADD COLUMN ocr_provenance TEXT NOT NULL DEFAULT 'none' CHECK (ocr_provenance IN ('machine-ocr', 'user-verified-ocr', 'none'));`,
      `ALTER TABLE visual_anchors ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';`,
      `UPDATE visual_anchors
       SET
         page_or_entry = CASE
           WHEN page_or_entry = '' OR page_or_entry = '0' THEN CAST(page_index AS TEXT)
           ELSE page_or_entry
         END,
         bbox_x = x,
         bbox_y = y,
         bbox_w = width,
         bbox_h = height,
         margin_note = note,
         updated_at = created_at
       WHERE updated_at = '';`,
      `CREATE INDEX IF NOT EXISTS idx_visual_anchors_doc_entry
        ON visual_anchors(doc_id, page_or_entry, bbox_y, bbox_x);`,
      `CREATE VIRTUAL TABLE IF NOT EXISTS visual_anchors_fts USING fts5(
        margin_note,
        machine_ocr_text,
        user_corrected_text,
        page_or_entry,
        doc_id UNINDEXED,
        anchor_id UNINDEXED,
        content='visual_anchors',
        content_rowid='rowid',
        tokenize='unicode61'
      );`,
      `CREATE TRIGGER IF NOT EXISTS visual_anchors_ai
        AFTER INSERT ON visual_anchors
      BEGIN
        INSERT INTO visual_anchors_fts(
          rowid,
          margin_note,
          machine_ocr_text,
          user_corrected_text,
          page_or_entry,
          doc_id,
          anchor_id
        ) VALUES (
          new.rowid,
          new.margin_note,
          new.machine_ocr_text,
          new.user_corrected_text,
          new.page_or_entry,
          new.doc_id,
          new.anchor_id
        );
      END;`,
      `CREATE TRIGGER IF NOT EXISTS visual_anchors_ad
        AFTER DELETE ON visual_anchors
      BEGIN
        INSERT INTO visual_anchors_fts(
          visual_anchors_fts,
          rowid,
          margin_note,
          machine_ocr_text,
          user_corrected_text,
          page_or_entry,
          doc_id,
          anchor_id
        ) VALUES (
          'delete',
          old.rowid,
          old.margin_note,
          old.machine_ocr_text,
          old.user_corrected_text,
          old.page_or_entry,
          old.doc_id,
          old.anchor_id
        );
      END;`,
      `CREATE TRIGGER IF NOT EXISTS visual_anchors_au
        AFTER UPDATE ON visual_anchors
      BEGIN
        INSERT INTO visual_anchors_fts(
          visual_anchors_fts,
          rowid,
          margin_note,
          machine_ocr_text,
          user_corrected_text,
          page_or_entry,
          doc_id,
          anchor_id
        ) VALUES (
          'delete',
          old.rowid,
          old.margin_note,
          old.machine_ocr_text,
          old.user_corrected_text,
          old.page_or_entry,
          old.doc_id,
          old.anchor_id
        );
        INSERT INTO visual_anchors_fts(
          rowid,
          margin_note,
          machine_ocr_text,
          user_corrected_text,
          page_or_entry,
          doc_id,
          anchor_id
        ) VALUES (
          new.rowid,
          new.margin_note,
          new.machine_ocr_text,
          new.user_corrected_text,
          new.page_or_entry,
          new.doc_id,
          new.anchor_id
        );
      END;`,
      `INSERT INTO visual_anchors_fts(visual_anchors_fts) VALUES ('rebuild');`,
    ],
  },
];
