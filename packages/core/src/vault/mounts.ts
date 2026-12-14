import {
  closeSync,
  constants as fsConstants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import {
  type EnvMap,
  resolveKveriaPaths,
  resolveVaultMountsFilePath,
} from "../paths.ts";
import {
  parseValidatedVaultManifestRecord,
  parseVaultManifestJsonc,
  type SourceRef,
  type VaultManifest,
  validateVaultManifest,
} from "./manifest.ts";

import {
  DEFAULT_VAULT_INTERNAL_DIRS,
  checkCaseOnlyPathCollision,
  detectCaseOnlyPathCollisions,
  isVaultRelativeRootUri,
  normalizeVaultRelativePath,
  toVaultRelativeRootUri,
  type CaseOnlyPathCollision,
  type NormalizeVaultRelativePathOptions,
  type VaultRelativePathEntry,
} from "./path-utils.ts";

export {
  DEFAULT_VAULT_INTERNAL_DIRS,
  checkCaseOnlyPathCollision,
  detectCaseOnlyPathCollisions,
  isVaultRelativeRootUri,
  normalizeVaultRelativePath,
  toVaultRelativeRootUri,
  type CaseOnlyPathCollision,
  type NormalizeVaultRelativePathOptions,
  type VaultRelativePathEntry,
};

/** Local mount resolution state for a single `SourceRef` on the active device. */
export type VaultMountResolutionState =
  "resolved" | "unmapped" | "offline_on_device" | "missing_on_disk";

/** Origin of the effective location used to resolve a `SourceRef`. */
export type VaultMountOrigin =
  "vault-relative" | "local-override" | "manifest" | "offline-override";

/** Per-`SourceRef` machine-local mount override stored in `$KVERIA_STATE_PATH/vault-mounts.json`. */
export interface VaultSourceMountOverride {
  readonly localRootUriOrPath?: string;
  readonly offlineOnDevice?: boolean;
  readonly updatedAt: string;
}

/** Root JSON document persisted at `$KVERIA_STATE_PATH/vault-mounts.json`. */
export interface VaultMountsDocument {
  readonly schemaVersion: 1;
  readonly vaults: Readonly<
    Record<string, Readonly<Record<string, VaultSourceMountOverride>>>
  >;
}

/** Resolved mount descriptor for a single `SourceRef` on the active device. */
export interface ResolvedVaultSourceMount {
  readonly sourceRefId: string;
  readonly label: string;
  readonly manifestRootUri: string;
  readonly state: VaultMountResolutionState;
  readonly origin: VaultMountOrigin;
  readonly resolvedPath?: string;
  readonly override?: VaultSourceMountOverride;
  readonly reason?: string;
}

/** Aggregate mount resolution summary across all `SourceRef`s in a Vault. */
export interface VaultMountResolutionReport {
  readonly vaultId: string;
  readonly vaultBaseDir: string;
  readonly mountsFilePath: string;
  readonly sources: readonly ResolvedVaultSourceMount[];
  readonly resolvedCount: number;
  readonly unmappedCount: number;
  readonly offlineOnDeviceCount: number;
  readonly missingOnDiskCount: number;
  readonly needsMapping: boolean;
}

/** Options accepted by `resolveVaultSourceMount` and `resolveVaultMounts`. */
export interface ResolveVaultMountsOptions {
  readonly manifest: VaultManifest;
  readonly vaultBaseDir: string;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly mountsDocument?: VaultMountsDocument;
  readonly isDirectoryFn?: (targetPath: string) => boolean;
  readonly platform?: NodeJS.Platform;
}

/** Options for updating a local mount override in `$KVERIA_STATE_PATH/vault-mounts.json`. */
export interface SetVaultSourceMountOverrideOptions {
  readonly vaultId: string;
  readonly sourceRefId: string;
  readonly localRootUriOrPath?: string;
  readonly offlineOnDevice?: boolean;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly nowIso?: () => string;
}

/** Options for removing a local mount override from `$KVERIA_STATE_PATH/vault-mounts.json`. */
export interface ClearVaultSourceMountOverrideOptions {
  readonly vaultId: string;
  readonly sourceRefId: string;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
}

/**
 * Options for mapping or marking a `SourceRef` offline on this device, with
 * non-synced local overrides by default and an explicit opt-in flag when
 * updating the shared `*.vault.jsonc` manifest is intended.
 */
export interface MapVaultSourceOptions {
  readonly manifestPath: string;
  readonly sourceRefId: string;
  readonly localRootUriOrPath?: string;
  readonly offlineOnDevice?: boolean;
  /** Explicit opt-in to also rewrite `SourceRef.rootUri` in `*.vault.jsonc` (default `false`). */
  readonly updateSharedManifest?: boolean;
  /** Replacement `rootUri` written to `*.vault.jsonc` when `updateSharedManifest` is `true`. */
  readonly sharedManifestRootUri?: string;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly nowIso?: () => string;
}

/** Outcome returned by `mapVaultSource`. */
export interface MapVaultSourceResult {
  readonly vaultId: string;
  readonly sourceRefId: string;
  readonly mountsFilePath: string;
  readonly manifestUpdated: boolean;
  readonly manifest: VaultManifest;
  readonly override?: VaultSourceMountOverride;
}

const FORBIDDEN_RECORD_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const WINDOWS_DRIVE_RE = /^[A-Za-z]:(?:[\\/]|$)/;
const URI_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const ENV_TOKEN_RE =
  /\$(?:\{(KVERIA_VAULT_PATH|KVERIA_CONFIG_PATH|KVERIA_DATA_PATH|KVERIA_STATE_PATH|KVERIA_CACHE_PATH|HOME)\}|(KVERIA_VAULT_PATH|KVERIA_CONFIG_PATH|KVERIA_DATA_PATH|KVERIA_STATE_PATH|KVERIA_CACHE_PATH|HOME)\b)/g;
const ANY_ENV_TOKEN_RE =
  /\$(?:\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*)/g;
const KNOWN_ENV_TOKENS: ReadonlySet<string> = new Set([
  "KVERIA_VAULT_PATH",
  "KVERIA_CONFIG_PATH",
  "KVERIA_DATA_PATH",
  "KVERIA_STATE_PATH",
  "KVERIA_CACHE_PATH",
  "HOME",
]);

function hasControlCharsOrNul(raw: string): boolean {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWindowsAbsolutePath(raw: string): boolean {
  return raw.startsWith("\\\\") || WINDOWS_DRIVE_RE.test(raw);
}

type DirectoryProbeResult = "directory" | "symlink" | "missing";

function probeMountDirectory(targetPath: string): DirectoryProbeResult {
  try {
    const lst = lstatSync(targetPath);
    if (lst.isSymbolicLink()) {
      return "symlink";
    }
    return lst.isDirectory() ? "directory" : "missing";
  } catch {
    return "missing";
  }
}

const MOUNTS_LOCK_TIMEOUT_MS = 5_000;
const MOUNTS_LOCK_STALE_MS = 30_000;
let lazyLockWaitBuffer: Int32Array | undefined;

function sleepMsSync(ms: number): void {
  if (typeof SharedArrayBuffer === "function" && typeof Atomics === "object") {
    lazyLockWaitBuffer ??= new Int32Array(new SharedArrayBuffer(4));
    Atomics.wait(lazyLockWaitBuffer, 0, 0, ms);
    return;
  }
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // Fallback spin when SharedArrayBuffer is unavailable.
  }
}

function withMountsFileLock<T>(mountsFilePath: string, action: () => T): T {
  const dir = dirname(mountsFilePath);
  mkdirSync(dir, { recursive: true });
  const lockPath = `${mountsFilePath}.lock`;
  const deadline = Date.now() + MOUNTS_LOCK_TIMEOUT_MS;
  let lockFd: number | undefined;

  while (lockFd === undefined) {
    try {
      lockFd = openSync(
        lockPath,
        fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
        0o600,
      );
    } catch (error: unknown) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { readonly code?: unknown }).code)
          : "";
      if (code !== "EEXIST") {
        throw error;
      }
      try {
        const lockStat = statSync(lockPath);
        if (Date.now() - lockStat.mtimeMs > MOUNTS_LOCK_STALE_MS) {
          rmSync(lockPath, { force: true });
          continue;
        }
      } catch {
        // Lock was released concurrently; retry immediately.
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lock on ${mountsFilePath}.`, {
          cause: error,
        });
      }
      sleepMsSync(10);
    }
  }

  try {
    return action();
  } finally {
    try {
      closeSync(lockFd);
    } finally {
      rmSync(lockPath, { force: true });
    }
  }
}

function writeFileAtomically(filePath: string, content: string): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${globalThis.crypto.randomUUID()}`;
  try {
    writeFileSync(tempPath, content, "utf8");
    renameSync(tempPath, filePath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

function assertSafeIdentifier(value: string, label: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    hasControlCharsOrNul(value) ||
    FORBIDDEN_RECORD_KEYS.has(trimmed)
  ) {
    throw new Error(`${label} must be a non-empty safe identifier.`);
  }
  return trimmed;
}

/**
 * Resolves a Vault-relative path (`./notes`, `./assets`, `./annotations`, `./...`)
 * against `vaultBaseDir` without escaping `vaultBaseDir`.
 *
 * @param vaultBaseDir Directory containing the Vault manifest (`*.vault.jsonc`).
 * @param relativePath Vault-relative path to resolve.
 * @param options Normalization options (`allowRootDot`).
 * @returns Resolved absolute filesystem path inside `vaultBaseDir`.
 * @throws {Error} If `vaultBaseDir` is invalid or `relativePath` violates traversal/path hygiene.
 */
export function resolveVaultRelativePath(
  vaultBaseDir: string,
  relativePath: string,
  options: NormalizeVaultRelativePathOptions = { allowRootDot: true },
): string {
  if (hasControlCharsOrNul(vaultBaseDir) || vaultBaseDir.trim().length === 0) {
    throw new Error("vaultBaseDir must be a non-empty valid directory path.");
  }
  const normalized = normalizeVaultRelativePath(relativePath, options);
  const base = resolve(vaultBaseDir.trim());
  return normalized === "." ? base : resolve(base, normalized);
}

/**
 * Converts `targetPath` into a portable `./...` Vault-relative `rootUri` when it
 * lies within `vaultBaseDir`, or returns `undefined` when outside `vaultBaseDir`.
 *
 * @param targetPath Candidate filesystem path.
 * @param vaultBaseDir Vault directory containing `*.vault.jsonc`.
 * @returns Canonical `./...` (or `"."`) string when contained inside `vaultBaseDir`, otherwise `undefined`.
 */
export function toVaultRelativeUriIfInside(
  targetPath: string,
  vaultBaseDir: string,
): string | undefined {
  if (
    hasControlCharsOrNul(targetPath) ||
    hasControlCharsOrNul(vaultBaseDir) ||
    targetPath.trim().length === 0 ||
    vaultBaseDir.trim().length === 0
  ) {
    return undefined;
  }
  const base = resolve(vaultBaseDir.trim());
  const absTarget = resolve(targetPath.trim());
  const rel = relative(base, absTarget);
  if (rel.length === 0) {
    return ".";
  }
  if (
    rel === ".." ||
    rel.startsWith("../") ||
    rel.startsWith("..\\") ||
    isAbsolute(rel) ||
    isWindowsAbsolutePath(rel)
  ) {
    return undefined;
  }
  return `./${normalizeVaultRelativePath(rel)}`;
}

type RootCandidateResolution =
  | {
      readonly kind: "local";
      readonly path: string;
      readonly isVaultRelative: boolean;
    }
  | {
      readonly kind: "unmapped";
      readonly reason: string;
    };

function extractTokenName(tokenExpr: string): string {
  return tokenExpr.startsWith("${")
    ? tokenExpr.slice(2, -1)
    : tokenExpr.slice(1);
}

function decodeFileUriToPath(
  rawFileUri: string,
  platform: NodeJS.Platform,
): RootCandidateResolution {
  let parsed: URL;
  try {
    parsed = new URL(rawFileUri);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      kind: "unmapped",
      reason: `Invalid file:// URI "${rawFileUri}": ${detail}`,
    };
  }

  if (parsed.protocol !== "file:") {
    return {
      kind: "unmapped",
      reason: `Unsupported non-file URI "${rawFileUri}".`,
    };
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      kind: "unmapped",
      reason: `Invalid percent-encoding in file:// URI "${rawFileUri}": ${detail}`,
    };
  }

  if (hasControlCharsOrNul(decodedPath)) {
    return {
      kind: "unmapped",
      reason: `Decoded file:// URI "${rawFileUri}" contains illegal control characters.`,
    };
  }

  const hostname = parsed.hostname;
  if (hostname.length > 0 && hostname.toLowerCase() !== "localhost") {
    if (platform === "win32") {
      const uncSuffix = decodedPath.replace(/\//g, "\\");
      return {
        kind: "local",
        path: `\\\\${hostname}${uncSuffix}`,
        isVaultRelative: false,
      };
    }
    return {
      kind: "unmapped",
      reason: `Remote/UNC file URI "${rawFileUri}" requires a local mount override on ${platform}.`,
    };
  }

  if (/^\/[A-Za-z]:(?:\/|$)/.test(decodedPath)) {
    if (platform === "win32") {
      return {
        kind: "local",
        path: decodedPath.slice(1).replace(/\//g, "\\"),
        isVaultRelative: false,
      };
    }
    return {
      kind: "unmapped",
      reason: `Windows file URI "${rawFileUri}" requires a local mount override on ${platform}.`,
    };
  }

  if (platform === "win32" && decodedPath.startsWith("/")) {
    return {
      kind: "unmapped",
      reason: `POSIX file URI "${rawFileUri}" requires a local mount override on win32.`,
    };
  }

  return {
    kind: "local",
    path: resolve(decodedPath),
    isVaultRelative: false,
  };
}

function resolveRootUriCandidate(
  rawUriOrPath: string,
  env: EnvMap,
  vaultBaseDir: string | undefined,
  platform: NodeJS.Platform,
): RootCandidateResolution {
  if (hasControlCharsOrNul(rawUriOrPath)) {
    return {
      kind: "unmapped",
      reason: "Path contains illegal ASCII control characters.",
    };
  }

  const trimmed = rawUriOrPath.trim();
  if (trimmed.length === 0) {
    return {
      kind: "unmapped",
      reason: "SourceRef rootUri or override path must be non-empty.",
    };
  }

  if (trimmed.startsWith("file://")) {
    return decodeFileUriToPath(trimmed, platform);
  }

  if (URI_SCHEME_RE.test(trimmed)) {
    return {
      kind: "unmapped",
      reason: `External URI "${trimmed}" requires a local folder mapping on this device.`,
    };
  }

  // Detect unknown env tokens in the raw string before single-pass expansion so
  // literal `$` characters inside env values cannot trigger false positives.
  const rawTokens = trimmed.match(ANY_ENV_TOKEN_RE) ?? [];
  for (const tokenExpr of rawTokens) {
    const tokenName = extractTokenName(tokenExpr);
    if (!KNOWN_ENV_TOKENS.has(tokenName)) {
      return {
        kind: "unmapped",
        reason: `Unrecognized environment variable token "${tokenExpr}" in "${trimmed}".`,
      };
    }
    if (tokenName === "HOME") {
      const homeDir =
        env.HOME !== undefined && env.HOME.trim().length > 0
          ? env.HOME.trim()
          : env.USERPROFILE !== undefined && env.USERPROFILE.trim().length > 0
            ? env.USERPROFILE.trim()
            : undefined;
      if (homeDir === undefined) {
        return {
          kind: "unmapped",
          reason:
            "Cannot resolve $HOME in SourceRef rootUri: neither HOME nor USERPROFILE is set.",
        };
      }
    }
  }

  const paths = resolveKveriaPaths(env);
  const envTokenMap: Readonly<Record<string, string>> = {
    KVERIA_VAULT_PATH: paths.defaultVaultsDir,
    KVERIA_CONFIG_PATH: paths.configHome,
    KVERIA_DATA_PATH: paths.dataHome,
    KVERIA_STATE_PATH: paths.stateHome,
    KVERIA_CACHE_PATH: paths.cacheHome,
    HOME:
      env.HOME !== undefined && env.HOME.trim().length > 0
        ? env.HOME.trim()
        : env.USERPROFILE !== undefined && env.USERPROFILE.trim().length > 0
          ? env.USERPROFILE.trim()
          : "",
  };

  const expandEnvTemplate = (rawTemplate: string): string => {
    const out: string[] = [];
    let lastIndex = 0;
    const normalizeLiteral = (segment: string): string =>
      platform === "win32" ? segment : segment.replace(/\\/g, "/");

    ENV_TOKEN_RE.lastIndex = 0;
    let match = ENV_TOKEN_RE.exec(rawTemplate);
    while (match !== null) {
      out.push(normalizeLiteral(rawTemplate.slice(lastIndex, match.index)));
      const name = match[1] ?? match[2];
      out.push(name !== undefined ? (envTokenMap[name] ?? match[0]) : match[0]);
      lastIndex = match.index + match[0].length;
      match = ENV_TOKEN_RE.exec(rawTemplate);
    }
    out.push(normalizeLiteral(rawTemplate.slice(lastIndex)));
    return out.join("");
  };

  const expanded = expandEnvTemplate(trimmed);

  if (isWindowsAbsolutePath(expanded)) {
    if (platform === "win32") {
      return {
        kind: "local",
        path: expanded,
        isVaultRelative: false,
      };
    }
    return {
      kind: "unmapped",
      reason: `Windows path "${trimmed}" requires a local mount override on ${platform}.`,
    };
  }

  if (expanded.startsWith("/")) {
    if (platform === "win32") {
      return {
        kind: "unmapped",
        reason: `POSIX path "${trimmed}" requires a local mount override on win32.`,
      };
    }
    return {
      kind: "local",
      path: resolve(expanded),
      isVaultRelative: false,
    };
  }

  if (expanded.startsWith("\\")) {
    return {
      kind: "unmapped",
      reason: `Uncertain rooted path "${trimmed}" requires a local mount override.`,
    };
  }

  if (vaultBaseDir === undefined || vaultBaseDir.trim().length === 0) {
    return {
      kind: "unmapped",
      reason: `Vault-relative rootUri "${trimmed}" requires vaultBaseDir.`,
    };
  }

  try {
    const resolvedRel = resolveVaultRelativePath(vaultBaseDir, expanded, {
      allowRootDot: true,
    });
    return {
      kind: "local",
      path: resolvedRel,
      isVaultRelative: true,
    };
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      kind: "unmapped",
      reason: detail,
    };
  }
}

/**
 * Resolves a `SourceRef.rootUri` (Vault-relative `./...`, `$KVERIA_*`, `$HOME`,
 * `file://`, or absolute path) into an absolute local filesystem path.
 *
 * @param rootUri Raw `SourceRef.rootUri` declared in a Vault manifest or local mount override.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param vaultBaseDir Vault base directory required when `rootUri` is Vault-relative (`./notes`, etc.).
 * @param platform Target OS platform identifier (defaults to `process.platform`).
 * @returns Resolved absolute local directory path.
 * @throws {Error} If `rootUri` is empty, cannot be mapped locally, or lacks `vaultBaseDir` for a Vault-relative path.
 */
export function resolveSourceRootUri(
  rootUri: string,
  env: EnvMap = process.env,
  vaultBaseDir?: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (rootUri.trim().length === 0) {
    throw new Error("SourceRef rootUri must be non-empty.");
  }
  const result = resolveRootUriCandidate(rootUri, env, vaultBaseDir, platform);
  if (result.kind === "unmapped") {
    throw new Error(result.reason);
  }
  return result.path;
}

function normalizeParsedOverride(
  raw: unknown,
): VaultSourceMountOverride | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const updatedAt =
    typeof raw.updatedAt === "string" &&
    raw.updatedAt.trim().length > 0 &&
    !hasControlCharsOrNul(raw.updatedAt)
      ? raw.updatedAt.trim()
      : new Date(0).toISOString();

  const localRootUriOrPath =
    typeof raw.localRootUriOrPath === "string" &&
    raw.localRootUriOrPath.trim().length > 0 &&
    !hasControlCharsOrNul(raw.localRootUriOrPath)
      ? raw.localRootUriOrPath.trim()
      : undefined;

  const offlineOnDevice =
    typeof raw.offlineOnDevice === "boolean" ? raw.offlineOnDevice : undefined;

  if (localRootUriOrPath === undefined && offlineOnDevice === undefined) {
    return undefined;
  }

  return {
    ...(localRootUriOrPath !== undefined ? { localRootUriOrPath } : {}),
    ...(offlineOnDevice !== undefined ? { offlineOnDevice } : {}),
    updatedAt,
  };
}

/**
 * Reads and normalizes the non-synced local mount overrides file at
 * `$KVERIA_STATE_PATH/vault-mounts.json` (or `mountsFilePath`).
 * Returns `{ schemaVersion: 1, vaults: {} }` when the file does not yet exist.
 *
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param mountsFilePath Optional explicit path overriding `resolveVaultMountsFilePath(env)`.
 * @returns Normalized `VaultMountsDocument`.
 * @throws {Error} If an existing `vault-mounts.json` file contains malformed JSON or an unsupported schema.
 */
export function readVaultMountsDocument(
  env: EnvMap = process.env,
  mountsFilePath: string = resolveVaultMountsFilePath(env),
): VaultMountsDocument {
  if (!existsSync(mountsFilePath)) {
    return { schemaVersion: 1, vaults: {} };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(mountsFilePath, "utf8")) as unknown;
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to parse vault-mounts.json at ${mountsFilePath}: ${detail}`,
      { cause: error },
    );
  }

  if (
    !isPlainRecord(parsed) ||
    parsed.schemaVersion !== 1 ||
    !isPlainRecord(parsed.vaults)
  ) {
    throw new Error(
      `Invalid vault-mounts.json at ${mountsFilePath}: expected schemaVersion 1 JSON object with a "vaults" object.`,
    );
  }

  const vaults: Record<string, Record<string, VaultSourceMountOverride>> = {};
  for (const [vaultId, rawSources] of Object.entries(parsed.vaults)) {
    const cleanVaultId = vaultId.trim();
    if (
      FORBIDDEN_RECORD_KEYS.has(cleanVaultId) ||
      cleanVaultId.length === 0 ||
      hasControlCharsOrNul(vaultId) ||
      !isPlainRecord(rawSources)
    ) {
      continue;
    }
    const sourceEntries: Record<string, VaultSourceMountOverride> = {};
    for (const [sourceRefId, rawOverride] of Object.entries(rawSources)) {
      const cleanSourceId = sourceRefId.trim();
      if (
        FORBIDDEN_RECORD_KEYS.has(cleanSourceId) ||
        cleanSourceId.length === 0 ||
        hasControlCharsOrNul(sourceRefId)
      ) {
        continue;
      }
      const normalized = normalizeParsedOverride(rawOverride);
      if (normalized !== undefined) {
        sourceEntries[cleanSourceId] = normalized;
      }
    }
    if (Object.keys(sourceEntries).length > 0) {
      vaults[cleanVaultId] = sourceEntries;
    }
  }

  return {
    schemaVersion: 1,
    vaults,
  };
}

/**
 * Atomically writes a `VaultMountsDocument` to `$KVERIA_STATE_PATH/vault-mounts.json`
 * (or `mountsFilePath`).
 *
 * @param doc Mounts document to persist.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param mountsFilePath Optional explicit destination path.
 * @returns Absolute path of the written mounts file.
 */
export function writeVaultMountsDocument(
  doc: VaultMountsDocument,
  env: EnvMap = process.env,
  mountsFilePath: string = resolveVaultMountsFilePath(env),
): string {
  writeFileAtomically(mountsFilePath, `${JSON.stringify(doc, null, 2)}\n`);
  return mountsFilePath;
}

/**
 * Reads a single machine-local mount override for `(vaultId, sourceRefId)`.
 *
 * @param vaultId Target Vault identifier.
 * @param sourceRefId Target `SourceRef` identifier.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param mountsFilePath Optional explicit path overriding `resolveVaultMountsFilePath(env)`.
 * @returns Stored `VaultSourceMountOverride` or `undefined` when unmapped locally.
 * @throws {Error} If `vaultId` or `sourceRefId` is invalid, or `vault-mounts.json` is malformed.
 */
export function getVaultSourceMountOverride(
  vaultId: string,
  sourceRefId: string,
  env: EnvMap = process.env,
  mountsFilePath: string = resolveVaultMountsFilePath(env),
): VaultSourceMountOverride | undefined {
  const cleanVaultId = assertSafeIdentifier(vaultId, "vaultId");
  const cleanSourceId = assertSafeIdentifier(sourceRefId, "sourceRefId");
  const doc = readVaultMountsDocument(env, mountsFilePath);
  const vaultMap = Object.hasOwn(doc.vaults, cleanVaultId)
    ? doc.vaults[cleanVaultId]
    : undefined;
  if (vaultMap === undefined || !Object.hasOwn(vaultMap, cleanSourceId)) {
    return undefined;
  }
  return vaultMap[cleanSourceId];
}

/**
 * Inserts or updates a machine-local mount override for `(vaultId, sourceRefId)`
 * inside `$KVERIA_STATE_PATH/vault-mounts.json` without modifying `*.vault.jsonc`.
 *
 * @param options Override target identifiers and local path or offline flag.
 * @returns Updated override entry and persisted file path.
 * @throws {Error} If identifiers are invalid or neither `localRootUriOrPath` nor `offlineOnDevice` is set.
 */
export function setVaultSourceMountOverride(
  options: SetVaultSourceMountOverrideOptions,
): {
  readonly mountsFilePath: string;
  readonly override: VaultSourceMountOverride;
  readonly document: VaultMountsDocument;
} {
  const env = options.env ?? process.env;
  const mountsFilePath =
    options.mountsFilePath ?? resolveVaultMountsFilePath(env);
  const cleanVaultId = assertSafeIdentifier(options.vaultId, "vaultId");
  const cleanSourceId = assertSafeIdentifier(
    options.sourceRefId,
    "sourceRefId",
  );

  let cleanLocalPath: string | undefined;
  if (options.localRootUriOrPath !== undefined) {
    if (hasControlCharsOrNul(options.localRootUriOrPath)) {
      throw new Error(
        "localRootUriOrPath must not contain ASCII control characters.",
      );
    }
    const trimmed = options.localRootUriOrPath.trim();
    if (trimmed.length === 0) {
      throw new Error("localRootUriOrPath must be non-empty when provided.");
    }
    cleanLocalPath = trimmed;
  }

  return withMountsFileLock(mountsFilePath, () => {
    const existingDoc = readVaultMountsDocument(env, mountsFilePath);
    const existingVaultMap = Object.hasOwn(existingDoc.vaults, cleanVaultId)
      ? existingDoc.vaults[cleanVaultId]!
      : {};
    const previousOverride = Object.hasOwn(existingVaultMap, cleanSourceId)
      ? existingVaultMap[cleanSourceId]
      : undefined;

    const effectiveLocalPath =
      cleanLocalPath ?? previousOverride?.localRootUriOrPath;
    const effectiveOffline =
      options.offlineOnDevice !== undefined
        ? options.offlineOnDevice
        : cleanLocalPath !== undefined
          ? undefined
          : previousOverride?.offlineOnDevice;

    if (effectiveLocalPath === undefined && effectiveOffline === undefined) {
      throw new Error(
        "Mount override requires localRootUriOrPath or offlineOnDevice.",
      );
    }

    const nextOverride: VaultSourceMountOverride = {
      ...(effectiveLocalPath !== undefined
        ? { localRootUriOrPath: effectiveLocalPath }
        : {}),
      ...(effectiveOffline !== undefined
        ? { offlineOnDevice: effectiveOffline }
        : {}),
      updatedAt: (options.nowIso ?? (() => new Date().toISOString()))(),
    };

    const nextVaults: Record<
      string,
      Record<string, VaultSourceMountOverride>
    > = {
      ...existingDoc.vaults,
      [cleanVaultId]: {
        ...existingVaultMap,
        [cleanSourceId]: nextOverride,
      },
    };

    const nextDoc: VaultMountsDocument = {
      schemaVersion: 1,
      vaults: nextVaults,
    };
    writeVaultMountsDocument(nextDoc, env, mountsFilePath);

    return {
      mountsFilePath,
      override: nextOverride,
      document: nextDoc,
    };
  });
}

/**
 * Removes a machine-local mount override for `(vaultId, sourceRefId)` from
 * `$KVERIA_STATE_PATH/vault-mounts.json`.
 *
 * @param options Target Vault and `SourceRef` identifiers.
 * @returns `true` if an override existed and was removed, `false` otherwise.
 * @throws {Error} If `vaultId` or `sourceRefId` is invalid, or `vault-mounts.json` is malformed.
 */
export function clearVaultSourceMountOverride(
  options: ClearVaultSourceMountOverrideOptions,
): boolean {
  const env = options.env ?? process.env;
  const mountsFilePath =
    options.mountsFilePath ?? resolveVaultMountsFilePath(env);
  const cleanVaultId = assertSafeIdentifier(options.vaultId, "vaultId");
  const cleanSourceId = assertSafeIdentifier(
    options.sourceRefId,
    "sourceRefId",
  );

  if (!existsSync(mountsFilePath)) {
    return false;
  }

  return withMountsFileLock(mountsFilePath, () => {
    if (!existsSync(mountsFilePath)) {
      return false;
    }

    const doc = readVaultMountsDocument(env, mountsFilePath);
    if (!Object.hasOwn(doc.vaults, cleanVaultId)) {
      return false;
    }

    const vaultMap = doc.vaults[cleanVaultId]!;
    if (!Object.hasOwn(vaultMap, cleanSourceId)) {
      return false;
    }

    const nextVaultMap: Record<string, VaultSourceMountOverride> = {};
    for (const [key, value] of Object.entries(vaultMap)) {
      if (key !== cleanSourceId) {
        nextVaultMap[key] = value;
      }
    }

    const nextVaults: Record<
      string,
      Record<string, VaultSourceMountOverride>
    > = {};
    for (const [key, value] of Object.entries(doc.vaults)) {
      if (key === cleanVaultId) {
        if (Object.keys(nextVaultMap).length > 0) {
          nextVaults[key] = nextVaultMap;
        }
      } else {
        nextVaults[key] = { ...value };
      }
    }

    writeVaultMountsDocument(
      {
        schemaVersion: 1,
        vaults: nextVaults,
      },
      env,
      mountsFilePath,
    );
    return true;
  });
}

/**
 * Resolves a single `SourceRef` using the two-layer portability model:
 * 1. `$KVERIA_STATE_PATH/vault-mounts.json` local overrides (`offlineOnDevice` or `localRootUriOrPath`)
 * 2. Shared `*.vault.jsonc` `SourceRef.rootUri` (Vault-relative `./...`, `$KVERIA_*`, `$HOME`, `file://`, or local path)
 *
 * @param source Manifest `SourceRef` declaration.
 * @param vaultId Owning Vault identifier.
 * @param vaultBaseDir Vault directory used to resolve Vault-relative `./...` paths.
 * @param options Optional environment, preloaded mounts document, and filesystem probe overrides.
 * @returns Resolved mount state (`resolved`, `unmapped`, `offline_on_device`, or `missing_on_disk`).
 */
export function resolveVaultSourceMount(
  source: SourceRef,
  vaultId: string,
  vaultBaseDir: string,
  options: Omit<ResolveVaultMountsOptions, "manifest" | "vaultBaseDir"> = {},
): ResolvedVaultSourceMount {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const probeDir = (targetPath: string): DirectoryProbeResult => {
    if (options.isDirectoryFn !== undefined) {
      return options.isDirectoryFn(targetPath) ? "directory" : "missing";
    }
    return probeMountDirectory(targetPath);
  };
  const mountsFilePath =
    options.mountsFilePath ?? resolveVaultMountsFilePath(env);
  const mountsDoc =
    options.mountsDocument ?? readVaultMountsDocument(env, mountsFilePath);

  const lookupVaultId = vaultId.trim();
  const lookupSourceId = source.id.trim();
  const vaultOverrides =
    !FORBIDDEN_RECORD_KEYS.has(lookupVaultId) &&
    Object.hasOwn(mountsDoc.vaults, lookupVaultId)
      ? mountsDoc.vaults[lookupVaultId]
      : undefined;
  const override =
    vaultOverrides !== undefined &&
    !FORBIDDEN_RECORD_KEYS.has(lookupSourceId) &&
    Object.hasOwn(vaultOverrides, lookupSourceId)
      ? vaultOverrides[lookupSourceId]
      : undefined;

  if (override?.offlineOnDevice === true) {
    return {
      sourceRefId: source.id,
      label: source.label,
      manifestRootUri: source.rootUri,
      state: "offline_on_device",
      origin: "offline-override",
      override,
      reason: "Marked offline on this device in vault-mounts.json.",
    };
  }

  if (override?.localRootUriOrPath !== undefined) {
    const candidate = resolveRootUriCandidate(
      override.localRootUriOrPath,
      env,
      vaultBaseDir,
      platform,
    );
    if (candidate.kind === "unmapped") {
      return {
        sourceRefId: source.id,
        label: source.label,
        manifestRootUri: source.rootUri,
        state: "unmapped",
        origin: "local-override",
        override,
        reason: candidate.reason,
      };
    }

    const probe = probeDir(candidate.path);
    if (probe === "symlink") {
      return {
        sourceRefId: source.id,
        label: source.label,
        manifestRootUri: source.rootUri,
        state: "unmapped",
        origin: "local-override",
        override,
        reason: `Mapped local directory is a symbolic link and rejected for Vault confinement: ${candidate.path}`,
      };
    }
    const existsOnDisk = probe === "directory";
    return {
      sourceRefId: source.id,
      label: source.label,
      manifestRootUri: source.rootUri,
      state: existsOnDisk ? "resolved" : "missing_on_disk",
      origin: "local-override",
      resolvedPath: candidate.path,
      override,
      ...(existsOnDisk
        ? {}
        : {
            reason: `Mapped local directory not found on disk: ${candidate.path}`,
          }),
    };
  }

  const candidate = resolveRootUriCandidate(
    source.rootUri,
    env,
    vaultBaseDir,
    platform,
  );
  if (candidate.kind === "unmapped") {
    return {
      sourceRefId: source.id,
      label: source.label,
      manifestRootUri: source.rootUri,
      state: "unmapped",
      origin: "manifest",
      reason: candidate.reason,
    };
  }

  const origin: VaultMountOrigin = candidate.isVaultRelative
    ? "vault-relative"
    : "manifest";
  const probe = probeDir(candidate.path);
  if (probe === "symlink") {
    return {
      sourceRefId: source.id,
      label: source.label,
      manifestRootUri: source.rootUri,
      state: "unmapped",
      origin,
      reason: `Source directory is a symbolic link and rejected for Vault confinement: ${candidate.path}`,
    };
  }
  const existsOnDisk = probe === "directory";
  return {
    sourceRefId: source.id,
    label: source.label,
    manifestRootUri: source.rootUri,
    state: existsOnDisk ? "resolved" : "missing_on_disk",
    origin,
    resolvedPath: candidate.path,
    ...(existsOnDisk
      ? {}
      : {
          reason: `Source directory not found on disk: ${candidate.path}`,
        }),
  };
}

/**
 * Resolves all `SourceRef` mounts for a `VaultManifest` against `vaultBaseDir`
 * and `$KVERIA_STATE_PATH/vault-mounts.json` in a single pass.
 *
 * Complexity: Time `O(S)` in number of sources, Space `O(S)`.
 *
 * @param options Manifest, `vaultBaseDir`, environment, and optional probes.
 * @returns Summary `VaultMountResolutionReport` with per-source states and counts.
 */
export function resolveVaultMounts(
  options: ResolveVaultMountsOptions,
): VaultMountResolutionReport {
  const env = options.env ?? process.env;
  const mountsFilePath =
    options.mountsFilePath ?? resolveVaultMountsFilePath(env);
  const mountsDocument =
    options.mountsDocument ?? readVaultMountsDocument(env, mountsFilePath);

  const sources: ResolvedVaultSourceMount[] = [];
  let resolvedCount = 0;
  let unmappedCount = 0;
  let offlineOnDeviceCount = 0;
  let missingOnDiskCount = 0;

  for (const source of options.manifest.sources) {
    const resolved = resolveVaultSourceMount(
      source,
      options.manifest.id,
      options.vaultBaseDir,
      {
        env,
        mountsFilePath,
        mountsDocument,
        isDirectoryFn: options.isDirectoryFn,
        platform: options.platform,
      },
    );
    sources.push(resolved);
    if (resolved.state === "resolved") {
      resolvedCount += 1;
    } else if (resolved.state === "unmapped") {
      unmappedCount += 1;
    } else if (resolved.state === "offline_on_device") {
      offlineOnDeviceCount += 1;
    } else {
      missingOnDiskCount += 1;
    }
  }

  return {
    vaultId: options.manifest.id,
    vaultBaseDir: resolve(options.vaultBaseDir),
    mountsFilePath,
    sources,
    resolvedCount,
    unmappedCount,
    offlineOnDeviceCount,
    missingOnDiskCount,
    needsMapping: unmappedCount > 0 || missingOnDiskCount > 0,
  };
}

/**
 * Maps or marks a `SourceRef` offline on this device. Writes only to the
 * non-synced `$KVERIA_STATE_PATH/vault-mounts.json` by default; mutates the
 * shared `*.vault.jsonc` manifest only when `updateSharedManifest: true` is
 * explicitly passed.
 *
 * @param options Mapping target, local path or offline flag, and opt-in manifest flag.
 * @returns Resulting override, manifest state, and whether `*.vault.jsonc` was modified.
 * @throws {Error} If the manifest is missing/invalid, `sourceRefId` does not exist, or `updateSharedManifest` is combined with `offlineOnDevice: true`.
 */
export function mapVaultSource(
  options: MapVaultSourceOptions,
): MapVaultSourceResult {
  const env = options.env ?? process.env;
  const mountsFilePath =
    options.mountsFilePath ?? resolveVaultMountsFilePath(env);
  const manifestPath = resolve(options.manifestPath);

  if (!existsSync(manifestPath)) {
    throw new Error(`Vault manifest not found: ${manifestPath}`);
  }

  const rawManifest = readFileSync(manifestPath, "utf8");
  const parsed = parseVaultManifestJsonc(rawManifest);
  const manifest = parseValidatedVaultManifestRecord(parsed, manifestPath);

  const cleanSourceId = assertSafeIdentifier(
    options.sourceRefId,
    "sourceRefId",
  );
  if (!manifest.sources.some((src) => src.id === cleanSourceId)) {
    throw new Error(
      `SourceRef "${cleanSourceId}" not found in Vault "${manifest.id}".`,
    );
  }

  if (options.updateSharedManifest === true) {
    if (options.offlineOnDevice === true) {
      throw new Error(
        "offlineOnDevice is machine-local and cannot be written into shared *.vault.jsonc.",
      );
    }
    const nextRootUri = (
      options.sharedManifestRootUri ?? options.localRootUriOrPath
    )?.trim();
    if (nextRootUri === undefined || nextRootUri.length === 0) {
      throw new Error(
        "Updating shared manifest requires sharedManifestRootUri or localRootUriOrPath.",
      );
    }

    const updatedSources: SourceRef[] = manifest.sources.map((src) =>
      src.id.trim() === cleanSourceId ? { ...src, rootUri: nextRootUri } : src,
    );
    const updatedManifest: VaultManifest = {
      ...manifest,
      sources: updatedSources,
    };
    const updatedValidation = validateVaultManifest(updatedManifest);
    if (!updatedValidation.valid) {
      throw new Error(
        `Invalid updated vault manifest: ${updatedValidation.errors.join("; ")}`,
      );
    }

    if (options.localRootUriOrPath !== undefined) {
      if (hasControlCharsOrNul(options.localRootUriOrPath)) {
        throw new Error(
          "localRootUriOrPath must not contain ASCII control characters.",
        );
      }
      const cleanLocalPath = options.localRootUriOrPath.trim();
      if (cleanLocalPath.length === 0) {
        throw new Error("localRootUriOrPath must be non-empty when provided.");
      }

      return withMountsFileLock(mountsFilePath, () => {
        const existingDoc = readVaultMountsDocument(env, mountsFilePath);
        const existingVaultMap = Object.hasOwn(
          existingDoc.vaults,
          updatedManifest.id,
        )
          ? existingDoc.vaults[updatedManifest.id]!
          : {};
        const nextOverride: VaultSourceMountOverride = {
          localRootUriOrPath: cleanLocalPath,
          offlineOnDevice: false,
          updatedAt: (options.nowIso ?? (() => new Date().toISOString()))(),
        };
        const nextDoc: VaultMountsDocument = {
          schemaVersion: 1,
          vaults: {
            ...existingDoc.vaults,
            [updatedManifest.id]: {
              ...existingVaultMap,
              [cleanSourceId]: nextOverride,
            },
          },
        };

        writeFileAtomically(
          manifestPath,
          `${JSON.stringify(updatedManifest, null, 2)}\n`,
        );
        try {
          writeVaultMountsDocument(nextDoc, env, mountsFilePath);
        } catch (error) {
          writeFileAtomically(manifestPath, rawManifest);
          throw error;
        }

        return {
          vaultId: updatedManifest.id,
          sourceRefId: cleanSourceId,
          mountsFilePath,
          manifestUpdated: true,
          manifest: updatedManifest,
          override: nextOverride,
        };
      });
    }

    writeFileAtomically(
      manifestPath,
      `${JSON.stringify(updatedManifest, null, 2)}\n`,
    );

    return {
      vaultId: updatedManifest.id,
      sourceRefId: cleanSourceId,
      mountsFilePath,
      manifestUpdated: true,
      manifest: updatedManifest,
    };
  }

  const overrideResult = setVaultSourceMountOverride({
    vaultId: manifest.id,
    sourceRefId: cleanSourceId,
    localRootUriOrPath: options.localRootUriOrPath,
    offlineOnDevice: options.offlineOnDevice,
    env,
    mountsFilePath,
    nowIso: options.nowIso,
  });

  return {
    vaultId: manifest.id,
    sourceRefId: cleanSourceId,
    mountsFilePath,
    manifestUpdated: false,
    manifest,
    override: overrideResult.override,
  };
}
