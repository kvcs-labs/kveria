import type { VaultMigration } from "../storage/vault-schema.ts";

/** Forward-only SQLite schema migration unit for a Vault harness ledger. */
export type HarnessMigration = VaultMigration;

/** Current target schema version for Vault-scoped `harness.sqlite` databases. */
export const HARNESS_SCHEMA_VERSION = 5;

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
  {
    version: 2,
    name: "episodic_decisions_tool_calls_and_fts5",
    upSql: [
      `CREATE TABLE IF NOT EXISTS decisions (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        session_id TEXT NOT NULL,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        agent_id TEXT,
        title TEXT NOT NULL,
        rationale TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('proposed', 'accepted', 'rejected', 'superseded', 'recorded')),
        blob_sha256 TEXT CHECK (blob_sha256 IS NULL OR length(blob_sha256) = 64),
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_decisions_session_created
        ON decisions(session_id, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_decisions_turn
        ON decisions(turn_id, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_decisions_agent
        ON decisions(agent_id, created_at)
        WHERE agent_id IS NOT NULL;`,
      `CREATE INDEX IF NOT EXISTS idx_decisions_blob
        ON decisions(blob_sha256)
        WHERE blob_sha256 IS NOT NULL;`,
      `CREATE TRIGGER IF NOT EXISTS decisions_immutable_update
        BEFORE UPDATE ON decisions
      BEGIN
        SELECT RAISE(ABORT, 'decisions table is append-only; updates are forbidden');
      END;`,
      `CREATE TABLE IF NOT EXISTS tool_calls (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        session_id TEXT NOT NULL,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        agent_id TEXT,
        tool_name TEXT NOT NULL,
        call_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'success', 'error', 'cancelled', 'denied', 'timeout')),
        duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
        input_preview TEXT NOT NULL DEFAULT '',
        output_preview TEXT NOT NULL DEFAULT '',
        blob_sha256 TEXT CHECK (blob_sha256 IS NULL OR length(blob_sha256) = 64),
        error_code TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_tool_calls_session_created
        ON tool_calls(session_id, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_tool_calls_turn
        ON tool_calls(turn_id, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_tool_calls_name_created
        ON tool_calls(tool_name, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_tool_calls_call_id
        ON tool_calls(session_id, call_id);`,
      `CREATE INDEX IF NOT EXISTS idx_tool_calls_agent
        ON tool_calls(agent_id, created_at)
        WHERE agent_id IS NOT NULL;`,
      `CREATE INDEX IF NOT EXISTS idx_tool_calls_blob
        ON tool_calls(blob_sha256)
        WHERE blob_sha256 IS NOT NULL;`,
      `CREATE TRIGGER IF NOT EXISTS tool_calls_immutable_update
        BEFORE UPDATE ON tool_calls
      BEGIN
        SELECT RAISE(ABORT, 'tool_calls table is append-only; updates are forbidden');
      END;`,
      `CREATE TABLE IF NOT EXISTS episode_commit_links (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        episode_kind TEXT NOT NULL CHECK (episode_kind IN ('turn', 'decision', 'tool_call')),
        episode_id TEXT NOT NULL,
        commit_id TEXT NOT NULL,
        commit_seq INTEGER CHECK (commit_seq IS NULL OR commit_seq >= 0),
        ordinal INTEGER NOT NULL DEFAULT 0 CHECK (ordinal >= 0),
        created_at TEXT NOT NULL,
        UNIQUE (episode_kind, episode_id, commit_id)
      );`,
      `CREATE INDEX IF NOT EXISTS idx_episode_commit_links_commit
        ON episode_commit_links(commit_id, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_episode_commit_links_commit_seq
        ON episode_commit_links(commit_seq, created_at)
        WHERE commit_seq IS NOT NULL;`,
      `CREATE INDEX IF NOT EXISTS idx_episode_commit_links_session_turn
        ON episode_commit_links(session_id, turn_id);`,
      `CREATE INDEX IF NOT EXISTS idx_episode_commit_links_episode
        ON episode_commit_links(episode_kind, episode_id, ordinal);`,
      `CREATE TABLE IF NOT EXISTS episode_file_links (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        episode_kind TEXT NOT NULL CHECK (episode_kind IN ('turn', 'decision', 'tool_call')),
        episode_id TEXT NOT NULL,
        touched_path TEXT NOT NULL,
        ordinal INTEGER NOT NULL DEFAULT 0 CHECK (ordinal >= 0),
        created_at TEXT NOT NULL,
        UNIQUE (episode_kind, episode_id, touched_path)
      );`,
      `CREATE INDEX IF NOT EXISTS idx_episode_file_links_path
        ON episode_file_links(touched_path, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_episode_file_links_session_turn
        ON episode_file_links(session_id, turn_id);`,
      `CREATE INDEX IF NOT EXISTS idx_episode_file_links_episode
        ON episode_file_links(episode_kind, episode_id, ordinal);`,
      `CREATE VIRTUAL TABLE IF NOT EXISTS episodic_fts USING fts5(
        episode_kind UNINDEXED,
        episode_id UNINDEXED,
        session_id UNINDEXED,
        turn_id UNINDEXED,
        agent_id UNINDEXED,
        title_or_tool,
        summary_text,
        created_at UNINDEXED,
        tokenize='unicode61'
      );`,
      `CREATE TRIGGER IF NOT EXISTS turns_episodic_ai
        AFTER INSERT ON turns
      BEGIN
        INSERT INTO episodic_fts(
          episode_kind,
          episode_id,
          session_id,
          turn_id,
          agent_id,
          title_or_tool,
          summary_text,
          created_at
        ) VALUES (
          'turn',
          new.id,
          new.session_id,
          new.id,
          '',
          new.role,
          new.content_preview,
          new.created_at
        );
      END;`,
      `CREATE TRIGGER IF NOT EXISTS turns_episodic_ad
        AFTER DELETE ON turns
      BEGIN
        DELETE FROM episodic_fts
        WHERE episode_kind = 'turn' AND episode_id = old.id;
      END;`,
      `CREATE TRIGGER IF NOT EXISTS decisions_episodic_ai
        AFTER INSERT ON decisions
      BEGIN
        INSERT INTO episodic_fts(
          episode_kind,
          episode_id,
          session_id,
          turn_id,
          agent_id,
          title_or_tool,
          summary_text,
          created_at
        ) VALUES (
          'decision',
          new.id,
          new.session_id,
          new.turn_id,
          COALESCE(new.agent_id, ''),
          new.title,
          new.rationale,
          new.created_at
        );
      END;`,
      `CREATE TRIGGER IF NOT EXISTS decisions_episodic_ad
        AFTER DELETE ON decisions
      BEGIN
        DELETE FROM episodic_fts
        WHERE episode_kind = 'decision' AND episode_id = old.id;
      END;`,
      `CREATE TRIGGER IF NOT EXISTS tool_calls_episodic_ai
        AFTER INSERT ON tool_calls
      BEGIN
        INSERT INTO episodic_fts(
          episode_kind,
          episode_id,
          session_id,
          turn_id,
          agent_id,
          title_or_tool,
          summary_text,
          created_at
        ) VALUES (
          'tool_call',
          new.id,
          new.session_id,
          new.turn_id,
          COALESCE(new.agent_id, ''),
          new.tool_name,
          trim(new.input_preview || ' ' || new.output_preview || COALESCE(' ' || new.error_code, '')),
          new.created_at
        );
      END;`,
      `CREATE TRIGGER IF NOT EXISTS tool_calls_episodic_ad
        AFTER DELETE ON tool_calls
      BEGIN
        DELETE FROM episodic_fts
        WHERE episode_kind = 'tool_call' AND episode_id = old.id;
      END;`,
      `INSERT INTO episodic_fts(
        episode_kind,
        episode_id,
        session_id,
        turn_id,
        agent_id,
        title_or_tool,
        summary_text,
        created_at
      )
      SELECT
        'turn',
        t.id,
        t.session_id,
        t.id,
        '',
        t.role,
        t.content_preview,
        t.created_at
      FROM turns AS t
      WHERE NOT EXISTS (
        SELECT 1
        FROM episodic_fts AS f
        WHERE f.episode_kind = 'turn' AND f.episode_id = t.id
      );`,
      `INSERT OR IGNORE INTO episode_commit_links (
        id,
        session_id,
        turn_id,
        episode_kind,
        episode_id,
        commit_id,
        commit_seq,
        ordinal,
        created_at
      )
      SELECT
        'turn:' || t.id || ':' || CAST(je.key AS TEXT),
        t.session_id,
        t.id,
        'turn',
        t.id,
        CAST(je.value AS TEXT),
        CASE
          WHEN CAST(je.value AS TEXT) GLOB '[0-9]*'
            AND CAST(je.value AS TEXT) NOT GLOB '*[^0-9]*'
            AND length(CAST(je.value AS TEXT)) <= 15
            THEN CAST(je.value AS INTEGER)
          ELSE NULL
        END,
        CAST(je.key AS INTEGER),
        t.created_at
      FROM turns AS t
      JOIN json_each(t.produced_commits_json) AS je
      WHERE json_valid(t.produced_commits_json)
        AND je.type = 'text'
        AND length(trim(CAST(je.value AS TEXT))) > 0;`,
      `INSERT OR IGNORE INTO episode_file_links (
        id,
        session_id,
        turn_id,
        episode_kind,
        episode_id,
        touched_path,
        ordinal,
        created_at
      )
      SELECT
        'turn:' || t.id || ':' || CAST(je.key AS TEXT),
        t.session_id,
        t.id,
        'turn',
        t.id,
        CAST(je.value AS TEXT),
        CAST(je.key AS INTEGER),
        t.created_at
      FROM turns AS t
      JOIN json_each(t.touched_paths_json) AS je
      WHERE json_valid(t.touched_paths_json)
        AND je.type = 'text'
        AND length(trim(CAST(je.value AS TEXT))) > 0;`,
    ],
  },
  {
    version: 3,
    name: "session_goals_slot",
    upSql: [
      `CREATE TABLE IF NOT EXISTS session_goals (
        session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
        objective TEXT NOT NULL,
        checklist_json TEXT NOT NULL DEFAULT '[]',
        max_turns INTEGER CHECK (max_turns IS NULL OR max_turns > 0),
        max_cost_usd REAL CHECK (max_cost_usd IS NULL OR max_cost_usd >= 0),
        spent_cost_usd REAL NOT NULL DEFAULT 0 CHECK (spent_cost_usd >= 0),
        turns_used INTEGER NOT NULL DEFAULT 0 CHECK (turns_used >= 0),
        status TEXT NOT NULL DEFAULT 'active' CHECK (
          status IN ('active', 'completed', 'paused_budget', 'paused_approval', 'cancelled')
        ),
        pause_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_session_goals_status
        ON session_goals(status, updated_at DESC);`,
    ],
  },
  {
    version: 4,
    name: "acp_turn_unification_and_billing",
    upSql: [
      `ALTER TABLE turns ADD COLUMN runtime_kind TEXT NOT NULL DEFAULT 'builtin';`,
      `ALTER TABLE turns ADD COLUMN adapter_id TEXT;`,
      `ALTER TABLE turns ADD COLUMN billing_mode TEXT;`,
      `ALTER TABLE turns ADD COLUMN usage_json TEXT NOT NULL DEFAULT '{}';`,
      `CREATE INDEX IF NOT EXISTS idx_turns_runtime_kind
        ON turns(session_id, runtime_kind, created_at);`,
      `ALTER TABLE tool_calls ADD COLUMN runtime_kind TEXT NOT NULL DEFAULT 'builtin';`,
      `CREATE INDEX IF NOT EXISTS idx_tool_calls_runtime_kind
        ON tool_calls(session_id, runtime_kind, created_at);`,
    ],
  },
  {
    version: 5,
    name: "context_snapshots_and_compaction_audit",
    upSql: [
      `CREATE TABLE IF NOT EXISTS context_snapshots (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        turn_id TEXT NOT NULL UNIQUE REFERENCES turns(id) ON DELETE CASCADE,
        runtime_kind TEXT NOT NULL DEFAULT 'builtin',
        adapter_id TEXT,
        zone1a_bytes INTEGER NOT NULL DEFAULT 0 CHECK (zone1a_bytes >= 0),
        zone1b_bytes INTEGER NOT NULL DEFAULT 0 CHECK (zone1b_bytes >= 0),
        zone1_bytes INTEGER NOT NULL DEFAULT 0 CHECK (zone1_bytes >= 0),
        zone2_bytes INTEGER NOT NULL DEFAULT 0 CHECK (zone2_bytes >= 0),
        zone3_bytes INTEGER NOT NULL DEFAULT 0 CHECK (zone3_bytes >= 0),
        zone1_budget_bytes INTEGER CHECK (zone1_budget_bytes IS NULL OR zone1_budget_bytes >= 0),
        zone2_budget_bytes INTEGER CHECK (zone2_budget_bytes IS NULL OR zone2_budget_bytes >= 0),
        zone3_budget_bytes INTEGER CHECK (zone3_budget_bytes IS NULL OR zone3_budget_bytes >= 0),
        zone1_sha256 TEXT CHECK (zone1_sha256 IS NULL OR length(zone1_sha256) = 64),
        pinned_revision_id TEXT REFERENCES prompt_revisions(sha256),
        cited_spans_json TEXT NOT NULL DEFAULT '[]',
        spilled_blob_count INTEGER NOT NULL DEFAULT 0 CHECK (spilled_blob_count >= 0),
        spilled_blob_hashes_json TEXT NOT NULL DEFAULT '[]',
        compaction_action TEXT NOT NULL DEFAULT 'none' CHECK (compaction_action IN ('none', 'compact', 'spill', 'truncate')),
        bytes_before INTEGER NOT NULL DEFAULT 0 CHECK (bytes_before >= 0),
        bytes_after INTEGER NOT NULL DEFAULT 0 CHECK (bytes_after >= 0),
        context_ref_id TEXT,
        preview_blob_sha256 TEXT CHECK (preview_blob_sha256 IS NULL OR length(preview_blob_sha256) = 64),
        estimated_input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (estimated_input_tokens >= 0),
        estimated_cost_usd REAL CHECK (estimated_cost_usd IS NULL OR estimated_cost_usd >= 0),
        input_tokens INTEGER CHECK (input_tokens IS NULL OR input_tokens >= 0),
        output_tokens INTEGER CHECK (output_tokens IS NULL OR output_tokens >= 0),
        cached_tokens INTEGER CHECK (cached_tokens IS NULL OR cached_tokens >= 0),
        actual_cost_usd REAL CHECK (actual_cost_usd IS NULL OR actual_cost_usd >= 0),
        cache_hit_savings_usd REAL CHECK (cache_hit_savings_usd IS NULL OR cache_hit_savings_usd >= 0),
        billing_mode TEXT,
        status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_context_snapshots_session_created
        ON context_snapshots(session_id, created_at ASC, id ASC);`,
      `CREATE INDEX IF NOT EXISTS idx_context_snapshots_turn
        ON context_snapshots(turn_id);`,
      `CREATE INDEX IF NOT EXISTS idx_context_snapshots_preview_blob
        ON context_snapshots(preview_blob_sha256)
        WHERE preview_blob_sha256 IS NOT NULL;`,
      `ALTER TABLE compaction_logs ADD COLUMN compaction_action TEXT NOT NULL DEFAULT 'compact';`,
      `ALTER TABLE compaction_logs ADD COLUMN spilled_blob_count INTEGER NOT NULL DEFAULT 0;`,
      `ALTER TABLE compaction_logs ADD COLUMN bytes_before INTEGER NOT NULL DEFAULT 0;`,
      `ALTER TABLE compaction_logs ADD COLUMN bytes_after INTEGER NOT NULL DEFAULT 0;`,
    ],
  },
];
