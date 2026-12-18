import { join } from "node:path";
import { resolveKveriaPaths, type EnvMap } from "@kveria/core";

/** Resolved XDG state paths for workflow runs, cache, checkpoints, and artifacts. */
export interface WorkflowStoragePaths {
  readonly stateDir: string;
  readonly databaseFile: string;
  readonly artifactsDir: string;
}

/**
 * Resolves workflow-scoped state paths under `$KVERIA_STATE_PATH` (or XDG state
 * fallback), keeping durable SQLite runs/checkpoints and content-addressed
 * artifacts outside Vault synchronization and renderer storage.
 *
 * @param env Environment variable map (defaults to `process.env`).
 * @returns State directory, SQLite database path, and artifact root directory.
 */
export function resolveWorkflowStoragePaths(
  env: EnvMap = process.env,
): WorkflowStoragePaths {
  const { stateHome } = resolveKveriaPaths(env);
  const stateDir = join(stateHome, "workflows");
  return {
    stateDir,
    databaseFile: join(stateDir, "workflows.sqlite"),
    artifactsDir: join(stateDir, "artifacts"),
  };
}
