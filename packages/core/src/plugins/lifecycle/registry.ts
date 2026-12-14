import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { resolveKveriaPaths } from "../../paths.ts";
import { KvpkgError } from "../kvpkg/errors.ts";
import { installKvpkgAtomically } from "../kvpkg/kvpkg.ts";
import {
  parseInstalledPluginManifest,
  parseKvpkgLockRecord,
  sanitizePluginDiagnosticMessage,
} from "./integrity.ts";
import type {
  CorruptedPluginInstallation,
  GlobalPluginRegistryInterface,
  GlobalPluginRegistryOptions,
  InstalledPluginRecord,
  PluginRegistryScanResult,
  RegistryInstallOptions,
} from "./types.ts";

const SAFE_PLUGIN_ID_RE = /^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/;
const SAFE_SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([a-z0-9.-]+))?$/;

interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: string | undefined;
}

function parseSemver(version: string): ParsedSemver | null {
  const match = SAFE_SEMVER_RE.exec(version);
  if (match === null) {
    return null;
  }
  return {
    major: Number.parseInt(match[1] ?? "0", 10),
    minor: Number.parseInt(match[2] ?? "0", 10),
    patch: Number.parseInt(match[3] ?? "0", 10),
    prerelease: match[4],
  };
}

/**
 * Compares two semantic version strings (`major.minor.patch[-pre]`).
 * Stable releases sort higher than prereleases with matching core numbers.
 *
 * Time Complexity: O(L), where L is version string length.
 * Space Complexity: O(L).
 *
 * @param a First semver string.
 * @param b Second semver string.
 * @returns Negative if `a < b`, positive if `a > b`, `0` if equal.
 */
export function comparePluginSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa === null || pb === null) {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (pa.major !== pb.major) {
    return pa.major - pb.major;
  }
  if (pa.minor !== pb.minor) {
    return pa.minor - pb.minor;
  }
  if (pa.patch !== pb.patch) {
    return pa.patch - pb.patch;
  }
  if (pa.prerelease === pb.prerelease) {
    return 0;
  }
  if (pa.prerelease === undefined) {
    return 1;
  }
  if (pb.prerelease === undefined) {
    return -1;
  }
  return pa.prerelease < pb.prerelease ? -1 : 1;
}

function assertValidPluginId(pluginId: string): string {
  const trimmed = pluginId.trim();
  if (!SAFE_PLUGIN_ID_RE.test(trimmed)) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Invalid plugin identifier for registry operation: ${pluginId}`,
    );
  }
  return trimmed;
}

function assertValidVersion(version: string): string {
  const trimmed = version.trim();
  if (!SAFE_SEMVER_RE.test(trimmed)) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Invalid semantic version for registry operation: ${version}`,
    );
  }
  return trimmed;
}

function resolveConfinedDir(baseDir: string, ...segments: string[]): string {
  const resolvedBase = realpathSync(baseDir);
  const basePrefix = resolvedBase.endsWith(sep)
    ? resolvedBase
    : resolvedBase + sep;
  const target = resolve(resolvedBase, ...segments);
  if (!target.startsWith(basePrefix)) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Registry path escapes pluginsDir: ${segments.join("/")}`,
    );
  }
  return target;
}

function readInstalledRecordFromVersionDir(
  versionDir: string,
): InstalledPluginRecord {
  const resolvedVersionDir = realpathSync(versionDir);
  const manifestPath = join(resolvedVersionDir, "manifest.json");
  const lockFilePath = join(resolvedVersionDir, ".kvpkg-lock.json");
  const checksumsFilePath = join(resolvedVersionDir, "CHECKSUMS.sha256");

  if (!existsSync(lockFilePath) || lstatSync(lockFilePath).isSymbolicLink()) {
    throw new KvpkgError(
      "MANIFEST_MISSING",
      `Missing or symlinked .kvpkg-lock.json in ${resolvedVersionDir}`,
    );
  }
  if (!existsSync(manifestPath) || lstatSync(manifestPath).isSymbolicLink()) {
    throw new KvpkgError(
      "MANIFEST_MISSING",
      `Missing or symlinked manifest.json in ${resolvedVersionDir}`,
    );
  }

  const lockRecord = parseKvpkgLockRecord(readFileSync(lockFilePath, "utf8"));
  const manifest = parseInstalledPluginManifest(
    readFileSync(manifestPath, "utf8"),
  );

  return {
    pluginId: manifest.id,
    version: manifest.version,
    installDir: resolvedVersionDir,
    manifestPath,
    lockFilePath,
    checksumsFilePath,
    manifest,
    lockRecord,
  };
}

/**
 * Global plugin installation registry managing `.kvpkg` installations under
 * `$KVERIA_DATA_PATH/plugins/<id>/<version>/` without mutating disk on read.
 */
export class GlobalPluginRegistry implements GlobalPluginRegistryInterface {
  private readonly pluginsDir: string;

  /**
   * Creates a `GlobalPluginRegistry` instance.
   *
   * @param options Optional explicit `pluginsDir` or `env` map for XDG resolution.
   */
  constructor(options: GlobalPluginRegistryOptions = {}) {
    this.pluginsDir =
      options.pluginsDir !== undefined
        ? resolve(options.pluginsDir)
        : resolve(resolveKveriaPaths(options.env).pluginsDir);
  }

  /**
   * Returns the resolved global plugins base directory (`$KVERIA_DATA_PATH/plugins`).
   *
   * @returns Absolute plugins directory path.
   */
  getPluginsDir(): string {
    return this.pluginsDir;
  }

  /**
   * Verifies a `.kvpkg` bundle offline and atomically installs it into
   * `<pluginsDir>/<id>/<version>/`.
   *
   * Time Complexity: O(N + B), where N is entry count and B is uncompressed bytes.
   * Space Complexity: O(N + B).
   *
   * @param options Bundle bytes, optional pinned SHA-256 digest, and overwrite flags.
   * @returns Installed plugin metadata record.
   * @throws {KvpkgError} If bundle verification or atomic staging fails.
   */
  async installFromKvpkg(
    options: RegistryInstallOptions,
  ): Promise<InstalledPluginRecord> {
    const result = await installKvpkgAtomically({
      bundleBytes: options.bundleBytes,
      pluginsDir: this.pluginsDir,
      expectedBundleSha256: options.expectedBundleSha256,
      trustLevel: options.trustLevel,
      overwrite: options.overwrite,
      limits: options.limits,
      validateManifest: options.validateManifest,
    });

    return readInstalledRecordFromVersionDir(result.installDir);
  }

  /**
   * Safely removes an installed plugin version (or all installed versions of
   * `pluginId` when `version` is omitted) strictly within `pluginsDir`.
   *
   * Time Complexity: O(F), where F is files removed.
   * Space Complexity: O(1).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param version Optional semantic version to remove (omitting removes all versions).
   * @throws {KvpkgError} If `pluginId` or `version` fails path confinement checks.
   */
  uninstall(pluginId: string, version?: string): void {
    const cleanId = assertValidPluginId(pluginId);
    const cleanVersion =
      version !== undefined ? assertValidVersion(version) : undefined;

    if (!existsSync(this.pluginsDir)) {
      return;
    }

    const pluginDir = resolveConfinedDir(this.pluginsDir, cleanId);
    if (!existsSync(pluginDir)) {
      return;
    }

    if (cleanVersion !== undefined) {
      const versionDir = resolveConfinedDir(pluginDir, cleanVersion);
      if (existsSync(versionDir)) {
        rmSync(versionDir, { recursive: true, force: true });
      }
      if (existsSync(pluginDir) && readdirSync(pluginDir).length === 0) {
        rmSync(pluginDir, { recursive: true, force: true });
      }
      return;
    }

    rmSync(pluginDir, { recursive: true, force: true });
  }

  /**
   * Lists all installed semantic versions for a specific `pluginId`, sorted
   * from highest to lowest semver.
   *
   * Time Complexity: O(V log V), where V is installed versions for `pluginId`.
   * Space Complexity: O(V).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @returns Sorted array of `InstalledPluginRecord` entries.
   */
  listPluginVersions(pluginId: string): readonly InstalledPluginRecord[] {
    const cleanId = assertValidPluginId(pluginId);
    if (!existsSync(this.pluginsDir)) {
      return [];
    }

    const pluginDir = resolveConfinedDir(this.pluginsDir, cleanId);
    if (!existsSync(pluginDir) || !statSync(pluginDir).isDirectory()) {
      return [];
    }

    const records: InstalledPluginRecord[] = [];
    for (const entryName of readdirSync(pluginDir)) {
      if (entryName.startsWith(".") || !SAFE_SEMVER_RE.test(entryName)) {
        continue;
      }
      const versionDir = resolveConfinedDir(pluginDir, entryName);
      if (
        lstatSync(versionDir).isSymbolicLink() ||
        !statSync(versionDir).isDirectory()
      ) {
        continue;
      }
      try {
        records.push(readInstalledRecordFromVersionDir(versionDir));
      } catch {
        // Corrupted entries are surfaced via scanInstalledPlugins().
      }
    }

    records.sort((a, b) => comparePluginSemver(b.version, a.version));
    return records;
  }

  /**
   * Returns the requested version (or highest installed semver) for `pluginId`,
   * or `undefined` when not installed.
   *
   * Time Complexity: O(V log V) when version is omitted, O(1) when specified.
   * Space Complexity: O(V).
   *
   * @param pluginId Reverse-DNS plugin identifier.
   * @param version Optional exact semantic version to retrieve.
   * @returns Matching `InstalledPluginRecord` or `undefined`.
   */
  getInstalledPlugin(
    pluginId: string,
    version?: string,
  ): InstalledPluginRecord | undefined {
    const cleanId = assertValidPluginId(pluginId);
    if (version === undefined) {
      return this.listPluginVersions(cleanId)[0];
    }

    const cleanVersion = assertValidVersion(version);
    if (!existsSync(this.pluginsDir)) {
      return undefined;
    }
    const pluginDir = resolveConfinedDir(this.pluginsDir, cleanId);
    if (!existsSync(pluginDir)) {
      return undefined;
    }
    const versionDir = resolveConfinedDir(pluginDir, cleanVersion);
    if (
      !existsSync(versionDir) ||
      lstatSync(versionDir).isSymbolicLink() ||
      !statSync(versionDir).isDirectory()
    ) {
      return undefined;
    }
    return readInstalledRecordFromVersionDir(versionDir);
  }

  /**
   * Scans `$KVERIA_DATA_PATH/plugins/` cleanly without mutating disk, selecting
   * the latest semver per plugin ID and isolating corrupted installations.
   *
   * Time Complexity: O(P * V log V), where P is plugin count and V is versions per plugin.
   * Space Complexity: O(P).
   *
   * @returns Valid installed plugins and per-plugin corruption records.
   */
  scanInstalledPlugins(): PluginRegistryScanResult {
    if (
      !existsSync(this.pluginsDir) ||
      !statSync(this.pluginsDir).isDirectory()
    ) {
      return { installed: [], corrupted: [] };
    }

    const installed: InstalledPluginRecord[] = [];
    const corrupted: CorruptedPluginInstallation[] = [];
    const pluginDirNames = readdirSync(this.pluginsDir).sort();

    for (const pluginIdDirName of pluginDirNames) {
      if (pluginIdDirName.startsWith(".")) {
        continue;
      }

      const pluginDir = join(this.pluginsDir, pluginIdDirName);
      if (
        lstatSync(pluginDir).isSymbolicLink() ||
        !statSync(pluginDir).isDirectory()
      ) {
        continue;
      }

      if (!SAFE_PLUGIN_ID_RE.test(pluginIdDirName)) {
        corrupted.push({
          pluginId: pluginIdDirName,
          version: "unknown",
          installDir: pluginDir,
          errorCode: "INVALID_PLUGIN_CONFIG",
          errorMessage: `Invalid plugin directory name: ${pluginIdDirName}`,
        });
        continue;
      }

      const versionNames = readdirSync(pluginDir)
        .filter((name) => !name.startsWith("."))
        .sort((a, b) => comparePluginSemver(b, a));

      if (versionNames.length === 0) {
        continue;
      }

      let selectedRecord: InstalledPluginRecord | undefined;
      let latestCorruption: CorruptedPluginInstallation | undefined;

      for (const versionName of versionNames) {
        const versionDir = join(pluginDir, versionName);
        if (
          lstatSync(versionDir).isSymbolicLink() ||
          !statSync(versionDir).isDirectory()
        ) {
          continue;
        }
        try {
          selectedRecord = readInstalledRecordFromVersionDir(versionDir);
          break;
        } catch (error) {
          if (latestCorruption === undefined) {
            latestCorruption = {
              pluginId: pluginIdDirName,
              version: versionName,
              installDir: versionDir,
              errorCode:
                error instanceof KvpkgError ? error.code : "MANIFEST_INVALID",
              errorMessage: sanitizePluginDiagnosticMessage(
                error instanceof Error ? error.message : String(error),
              ),
            };
          }
        }
      }

      if (selectedRecord !== undefined) {
        installed.push(selectedRecord);
      } else if (latestCorruption !== undefined) {
        corrupted.push(latestCorruption);
      }
    }

    return { installed, corrupted };
  }
}

/**
 * Convenience factory creating a `GlobalPluginRegistry` instance.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param options Optional explicit `pluginsDir` or `env` map.
 * @returns Configured `GlobalPluginRegistry` instance.
 */
export function createGlobalPluginRegistry(
  options?: GlobalPluginRegistryOptions,
): GlobalPluginRegistry {
  return new GlobalPluginRegistry(options);
}
