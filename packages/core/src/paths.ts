import { join } from "node:path";

/** Supported XDG-resolved directories used by the Kveria runtime. */
export interface KveriaPaths {
  readonly configHome: string;
  readonly dataHome: string;
  readonly stateHome: string;
  readonly cacheHome: string;
  readonly profilesDir: string;
  readonly defaultVaultsDir: string;
  readonly pluginsDir: string;
  readonly logsDir: string;
}

/** Per-profile configuration and state file paths. */
export interface ProfilePaths {
  readonly profileId: string;
  readonly profileDir: string;
  readonly profileFile: string;
  readonly keybindingsFile: string;
  readonly permissionsFile: string;
}

/** Vault-scoped SQLite ledger and cache directory paths. */
export interface VaultStoragePaths {
  readonly vaultId: string;
  readonly dataDir: string;
  readonly databaseFile: string;
  readonly cacheDir: string;
}

/** Vault-scoped agent harness SQLite ledger and content-addressed blob paths. */
export interface HarnessStoragePaths {
  readonly vaultId: string;
  readonly dataDir: string;
  readonly harnessDatabaseFile: string;
  readonly blobsDir: string;
}

/** Predicate checking whether a file or directory path exists on disk. */
export type PathExistsFn = (targetPath: string) => boolean;

/** Minimal environment dictionary required for XDG directory resolution. */
export type EnvMap = Readonly<Record<string, string | undefined>>;

const APP_DIR_NAME = "kveria";
const SAFE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function normalizeVaultId(vaultId: string): string {
  const normalized = vaultId.trim();
  if (!SAFE_ID_PATTERN.test(normalized)) {
    throw new Error(`Invalid Vault identifier: ${vaultId}`);
  }
  return normalized;
}

function resolveBaseHome(env: EnvMap): string {
  const home = env.HOME ?? env.USERPROFILE ?? "/tmp";
  return home.length > 0 ? home : "/tmp";
}

function resolveXdgDir(
  overrideVar: string | undefined,
  xdgVar: string | undefined,
  fallbackRelative: readonly string[],
  env: EnvMap,
): string {
  if (overrideVar !== undefined && overrideVar.trim().length > 0) {
    return overrideVar.trim();
  }
  const base =
    xdgVar !== undefined && xdgVar.trim().length > 0
      ? xdgVar.trim()
      : join(resolveBaseHome(env), ...fallbackRelative);
  return join(base, APP_DIR_NAME);
}

/**
 * Resolves Kveria XDG-compliant configuration, data, state, and cache paths.
 * Explicitly respects `KVERIA_*_PATH` overrides before `$XDG_*` variables.
 *
 * @param env Environment variable map (defaults to `process.env`).
 * @returns Immutable XDG path descriptor without mutating the filesystem.
 */
export function resolveKveriaPaths(env: EnvMap = process.env): KveriaPaths {
  const configHome = resolveXdgDir(
    env.KVERIA_CONFIG_PATH,
    env.XDG_CONFIG_HOME,
    [".config"],
    env,
  );
  const dataHome = resolveXdgDir(
    env.KVERIA_DATA_PATH,
    env.XDG_DATA_HOME,
    [".local", "share"],
    env,
  );
  const stateHome = resolveXdgDir(
    env.KVERIA_STATE_PATH,
    env.XDG_STATE_HOME,
    [".local", "state"],
    env,
  );
  const cacheHome = resolveXdgDir(
    env.KVERIA_CACHE_PATH,
    env.XDG_CACHE_HOME,
    [".cache"],
    env,
  );

  const defaultVaultsDir =
    env.KVERIA_VAULT_PATH !== undefined &&
    env.KVERIA_VAULT_PATH.trim().length > 0
      ? env.KVERIA_VAULT_PATH.trim()
      : join(configHome, "vaults");

  return {
    configHome,
    dataHome,
    stateHome,
    cacheHome,
    profilesDir: join(configHome, "profiles"),
    defaultVaultsDir,
    pluginsDir: join(dataHome, "plugins"),
    logsDir: join(stateHome, "logs"),
  };
}

/**
 * Resolves profile-scoped file paths for a given profile identifier.
 *
 * @param profileId Target profile identifier (for example, `"default"`).
 * @param env Environment variable map (defaults to `process.env`).
 * @returns Profile-scoped paths under `$KVERIA_CONFIG_PATH/profiles/<id>`.
 * @throws {Error} If `profileId` contains invalid path characters.
 */
export function resolveProfilePaths(
  profileId: string,
  env: EnvMap = process.env,
): ProfilePaths {
  const normalized = profileId.trim();
  if (!SAFE_ID_PATTERN.test(normalized)) {
    throw new Error(`Invalid profile identifier: ${profileId}`);
  }
  const { profilesDir } = resolveKveriaPaths(env);
  const profileDir = join(profilesDir, normalized);
  return {
    profileId: normalized,
    profileDir,
    profileFile: join(profileDir, "profile.json"),
    keybindingsFile: join(profileDir, "keybindings.json"),
    permissionsFile: join(profileDir, "permissions.json"),
  };
}

/**
 * Resolves Vault-scoped local ledger and cache storage paths.
 * Vault manifests remain under `$KVERIA_VAULT_PATH` while mutable SQLite state
 * lives under `$KVERIA_DATA_PATH/vaults/<vaultId>` and disposable caches under
 * `$KVERIA_CACHE_PATH/vaults/<vaultId>`.
 *
 * @param vaultId Target Vault identifier (lowercase alphanumeric, `_`, `-`).
 * @param env Environment variable map (defaults to `process.env`).
 * @returns Vault-scoped data directory, SQLite database file, and cache directory.
 * @throws {Error} If `vaultId` is empty or contains invalid path characters.
 */
export function resolveVaultStoragePaths(
  vaultId: string,
  env: EnvMap = process.env,
): VaultStoragePaths {
  const normalized = normalizeVaultId(vaultId);
  const { dataHome, cacheHome } = resolveKveriaPaths(env);
  const dataDir = join(dataHome, "vaults", normalized);
  return {
    vaultId: normalized,
    dataDir,
    databaseFile: join(dataDir, "vault.sqlite"),
    cacheDir: join(cacheHome, "vaults", normalized),
  };
}

/**
 * Resolves Vault-scoped agent harness SQLite and content-addressed blob paths.
 * Keeps `harness.sqlite` and `blobs/` under `$KVERIA_DATA_PATH/vaults/<vaultId>`
 * isolated from `vault.sqlite` and excluded from publication exports.
 *
 * @param vaultId Target Vault identifier (lowercase alphanumeric, `_`, `-`).
 * @param env Environment variable map (defaults to `process.env`).
 * @returns Vault-scoped data directory, `harness.sqlite` path, and `blobs/` path.
 * @throws {Error} If `vaultId` is empty or contains invalid path characters.
 */
export function resolveHarnessStoragePaths(
  vaultId: string,
  env: EnvMap = process.env,
): HarnessStoragePaths {
  const normalized = normalizeVaultId(vaultId);
  const { dataHome } = resolveKveriaPaths(env);
  const dataDir = join(dataHome, "vaults", normalized);
  return {
    vaultId: normalized,
    dataDir,
    harnessDatabaseFile: join(dataDir, "harness.sqlite"),
    blobsDir: join(dataDir, "blobs"),
  };
}

/**
 * Resolves the non-synced, machine-local Vault mount overrides registry path
 * (`$KVERIA_STATE_PATH/vault-mounts.json`).
 *
 * @param env Environment variable map (defaults to `process.env`).
 * @returns Absolute path to `vault-mounts.json` inside `stateHome`.
 */
export function resolveVaultMountsFilePath(env: EnvMap = process.env): string {
  const { stateHome } = resolveKveriaPaths(env);
  return join(stateHome, "vault-mounts.json");
}

/**
 * Determines whether Kveria is running in a zero-config first-launch state.
 * Zero-config invariant: `$XDG_CONFIG_HOME/kveria` and the default profile do not
 * exist before onboarding completes.
 *
 * @param existsFn Filesystem existence check callback.
 * @param env Environment variable map (defaults to `process.env`).
 * @returns `true` when the default profile manifest has not been created yet.
 */
export function isZeroConfigFirstLaunch(
  existsFn: PathExistsFn,
  env: EnvMap = process.env,
): boolean {
  const defaultProfile = resolveProfilePaths("default", env);
  return !existsFn(defaultProfile.profileFile);
}
