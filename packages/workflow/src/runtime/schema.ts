import type { VaultMigration } from "@kveria/storage";

/** Current SQLite schema version for `$KVERIA_STATE_PATH/workflows/workflows.sqlite`. */
export const WORKFLOW_DB_SCHEMA_VERSION = 3;

/** Forward-only SQLite schema migrations for durable workflow runtime state. */
export const WORKFLOW_DB_MIGRATIONS: readonly VaultMigration[] = [
  {
    version: 1,
    name: "initial_workflow_runs_traces_logs_checkpoints_cache_artifacts",
    upSql: [
      `CREATE TABLE IF NOT EXISTS workflow_runs (
        run_id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        workflow_name TEXT NOT NULL,
        document_sha256 TEXT NOT NULL,
        document_json TEXT NOT NULL,
        engine_version INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('running', 'paused', 'completed', 'failed', 'cancelled')),
        seed INTEGER NOT NULL,
        inputs_json TEXT NOT NULL DEFAULT '{}',
        variables_json TEXT NOT NULL DEFAULT '{}',
        policy_json TEXT NOT NULL DEFAULT '{}',
        started_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
        total_input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_input_tokens >= 0),
        total_output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_output_tokens >= 0),
        total_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
        total_cost_usd REAL NOT NULL DEFAULT 0 CHECK (total_cost_usd >= 0),
        error_code TEXT,
        error_message TEXT,
        error_json TEXT,
        output_json TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_runs_updated
        ON workflow_runs(updated_at DESC, run_id DESC);`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_runs_status_updated
        ON workflow_runs(status, updated_at ASC);`,
      `CREATE TABLE IF NOT EXISTS workflow_node_traces (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL REFERENCES workflow_runs(run_id) ON DELETE CASCADE,
        node_id TEXT NOT NULL,
        node_type TEXT NOT NULL,
        node_type_version INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed', 'skipped', 'cancelled')),
        attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        cache_hit INTEGER NOT NULL DEFAULT 0 CHECK (cache_hit IN (0, 1)),
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
        input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
        output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
        total_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
        cost_usd REAL NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
        output_preview TEXT NOT NULL DEFAULT '',
        artifacts_json TEXT NOT NULL DEFAULT '[]',
        error_json TEXT,
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_node_traces_run
        ON workflow_node_traces(run_id, id ASC);`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_node_traces_run_node
        ON workflow_node_traces(run_id, node_id, id ASC);`,
      `CREATE TABLE IF NOT EXISTS workflow_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL REFERENCES workflow_runs(run_id) ON DELETE CASCADE,
        node_id TEXT,
        level TEXT NOT NULL CHECK (level IN ('debug', 'info', 'warn', 'error')),
        message TEXT NOT NULL,
        data_json TEXT,
        timestamp TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_logs_run
        ON workflow_logs(run_id, id ASC);`,
      `CREATE TABLE IF NOT EXISTS workflow_checkpoints (
        run_id TEXT PRIMARY KEY REFERENCES workflow_runs(run_id) ON DELETE CASCADE,
        checkpoint_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS workflow_cache_entries (
        cache_key TEXT PRIMARY KEY,
        node_type TEXT NOT NULL,
        node_type_version INTEGER NOT NULL,
        node_id TEXT NOT NULL,
        config_hash TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        output_json TEXT NOT NULL,
        artifacts_json TEXT NOT NULL DEFAULT '[]',
        ttl_ms INTEGER,
        created_at TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        last_used_at TEXT NOT NULL,
        hits INTEGER NOT NULL DEFAULT 0 CHECK (hits >= 0)
      );`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_cache_node
        ON workflow_cache_entries(node_id);`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_cache_created
        ON workflow_cache_entries(created_at_ms ASC);`,
      `CREATE TABLE IF NOT EXISTS workflow_artifacts (
        sha256 TEXT PRIMARY KEY,
        ref TEXT NOT NULL,
        byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
        mime_type TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_used_at TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS workflow_artifact_refs (
        run_id TEXT NOT NULL REFERENCES workflow_runs(run_id) ON DELETE CASCADE,
        node_id TEXT NOT NULL,
        artifact_sha256 TEXT NOT NULL,
        ref TEXT NOT NULL,
        byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
        mime_type TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (run_id, node_id, artifact_sha256)
      );`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_artifact_refs_sha
        ON workflow_artifact_refs(artifact_sha256);`,
    ],
  },
  {
    version: 2,
    name: "workflow_node_traces_input_preview",
    upSql: [
      `ALTER TABLE workflow_node_traces ADD COLUMN input_preview TEXT NOT NULL DEFAULT '';`,
    ],
  },
  {
    version: 3,
    name: "workflow_triggers_and_events",
    upSql: [
      `CREATE TABLE IF NOT EXISTS workflow_triggers (
        trigger_id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        workflow_name TEXT NOT NULL,
        document_sha256 TEXT NOT NULL,
        document_json TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('schedule', 'file-watch', 'webhook')),
        name TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('active', 'paused', 'error')),
        config_json TEXT NOT NULL,
        secret_hash TEXT,
        inputs_json TEXT NOT NULL DEFAULT '{}',
        max_concurrency INTEGER NOT NULL DEFAULT 1 CHECK (max_concurrency >= 1),
        max_runs_per_minute INTEGER NOT NULL DEFAULT 60 CHECK (max_runs_per_minute >= 1),
        next_fire_at_ms INTEGER,
        last_fired_at TEXT,
        last_error_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_triggers_workflow
        ON workflow_triggers(workflow_id, trigger_id ASC);`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_triggers_kind_state
        ON workflow_triggers(kind, state);`,
      `CREATE TABLE IF NOT EXISTS workflow_trigger_events (
        event_id TEXT PRIMARY KEY,
        trigger_id TEXT NOT NULL REFERENCES workflow_triggers(trigger_id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('schedule', 'file-watch', 'webhook')),
        idempotency_key TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('started', 'failed', 'denied', 'throttled', 'rate_limited')),
        run_id TEXT,
        error_code TEXT,
        error_message TEXT,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(trigger_id, idempotency_key)
      );`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_trigger_events_trigger_created
        ON workflow_trigger_events(trigger_id, created_at DESC, event_id DESC);`,
      `CREATE INDEX IF NOT EXISTS idx_workflow_trigger_events_created
        ON workflow_trigger_events(created_at ASC);`,
    ],
  },
];
