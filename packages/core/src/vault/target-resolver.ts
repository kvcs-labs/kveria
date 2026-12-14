import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { type EnvMap, resolveKveriaPaths } from "../paths.ts";
import {
  createDefaultManagedVaultHomeSource,
  type CreateManagedVaultHomeSourceOptions,
  DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID,
  getSourceRefAccess,
  type SourceRef,
  type VaultManifest,
  type VaultNewFilePlacement,
} from "./manifest.ts";
import {
  resolveVaultMounts,
  resolveVaultSourceMount,
  type VaultMountsDocument,
} from "./mounts.ts";
import {
  checkCaseOnlyPathCollision,
  matchesVaultGlob,
  normalizeVaultRelativePath,
  shouldIncludeVaultPath,
} from "./path-utils.ts";

/** Machine-readable error codes emitted by `@kveria/core` target resolution and write policy checks. */
export type VaultTargetErrorCode =
  | "SOURCE_READ_ONLY"
  | "SOURCE_NOT_FOUND"
  | "SOURCE_OFFLINE"
  | "VAULT_SCOPE_VIOLATION"
  | "INVALID_FILENAME"
  | "CASE_COLLISION"
  | "FILE_EXISTS";

/** Structured error thrown when a creation or write target violates policy, scope, or naming invariants. */
export class VaultTargetError extends Error {
  /** Machine-readable target error code. */
  readonly code: VaultTargetErrorCode;
  /** Associated `SourceRef.id` when applicable. */
  readonly sourceRefId?: string;

  /**
   * Constructs a `VaultTargetError`.
   *
   * @param code Machine-readable failure code.
   * @param message Human-readable diagnostic message.
   * @param sourceRefId Optional owning `SourceRef` identifier.
   */
  constructor(
    code: VaultTargetErrorCode,
    message: string,
    sourceRefId?: string,
  ) {
    super(message);
    this.name = "VaultTargetError";
    this.code = code;
    this.sourceRefId = sourceRefId;
  }
}

/** Supported Explorer view modes influencing context-first target resolution. */
export type VaultCreationViewKind =
  "tree" | "clusters" | "graph" | "file-group";

/** Reason describing how `resolveVaultCreationTarget` chose the destination folder. */
export type VaultTargetFallbackReason =
  | "none"
  | "always-default"
  | "virtual-view"
  | "unselected"
  | "read-only-context"
  | "offline-context";

/** Options accepted by `ensureManagedVaultHome`. */
export interface EnsureManagedVaultHomeOptions {
  /** Vault manifest to inspect and optionally augment with Managed Vault Home `./notes`. */
  readonly manifest: VaultManifest;
  /** Directory containing `*.vault.jsonc` (typically `$KVERIA_VAULT_PATH/<vault-id>`). */
  readonly vaultBaseDir: string;
  /** Optional environment overrides (defaults to `process.env`). */
  readonly env?: EnvMap;
  /** Optional explicit path overriding `$KVERIA_STATE_PATH/vault-mounts.json`. */
  readonly mountsFilePath?: string;
  /** Whether to create the Managed Vault Home directory on disk if missing (default `true`). */
  readonly createDirOnDisk?: boolean;
  /** Optional overrides passed to `createDefaultManagedVaultHomeSource`. */
  readonly sourceOptions?: CreateManagedVaultHomeSourceOptions;
}

/** Result returned by `ensureManagedVaultHome`. */
export interface EnsureManagedVaultHomeResult {
  /** Resulting `VaultManifest` (augmented with `notes` and `defaultTargetSourceId` when needed). */
  readonly manifest: VaultManifest;
  /** Effective `defaultTargetSourceId`. */
  readonly defaultTargetSourceId: string;
  /** Resolved writable `SourceRef` backing `defaultTargetSourceId`. */
  readonly source: SourceRef;
  /** Local filesystem directory path for the Managed Vault Home. */
  readonly dirPath: string;
  /** `true` when `manifest` was updated to add the Managed Vault Home source or `defaultTargetSourceId`. */
  readonly manifestUpdated: boolean;
  /** `true` when the directory on disk was newly created by this call. */
  readonly dirCreated: boolean;
}

/** Options accepted by `resolveVaultCreationTarget`. */
export interface ResolveVaultCreationTargetOptions {
  /** Validated `VaultManifest` governing `sources`, `defaultTargetSourceId`, and `newFilePlacement`. */
  readonly manifest: VaultManifest;
  /** Directory containing `*.vault.jsonc`. */
  readonly vaultBaseDir: string;
  /** Optional environment overrides (defaults to `process.env`). */
  readonly env?: EnvMap;
  /** Optional explicit path overriding `$KVERIA_STATE_PATH/vault-mounts.json`. */
  readonly mountsFilePath?: string;
  /** Optional preloaded mounts document. */
  readonly mountsDocument?: VaultMountsDocument;
  /** Explicit destination directory (e.g. tree right-click target or IPC `parentDir`). */
  readonly parentDir?: string;
  /** Explicit destination `SourceRef.id`. */
  readonly sourceRefId?: string;
  /** Currently focused folder or note path used for context-first creation. */
  readonly activePath?: string;
  /** Currently focused `SourceRef.id` used when `activePath` is absent. */
  readonly activeSourceRefId?: string;
  /** Active Explorer view mode (`"tree"` by default). */
  readonly viewKind?: VaultCreationViewKind;
  /**
   * When `true` (default when `parentDir` or `sourceRefId` is supplied), targeting
   * a `read-only` `SourceRef` fails closed with `SOURCE_READ_ONLY`.
   * Set to `false` for `parentDir` context-first UI calls that should auto-fallback
   * to `defaultTargetSourceId`. Explicit `sourceRefId` targeting a `read-only`
   * source always fails closed.
   */
  readonly strictExplicitTarget?: boolean;
  /** Override `manifest.newFilePlacement` (`"active-folder"` | `"always-default"`). */
  readonly placement?: VaultNewFilePlacement;
  /** Target OS platform override for mount resolution. */
  readonly platform?: NodeJS.Platform;
  /** Optional directory existence probe override. */
  readonly isDirectoryFn?: (targetPath: string) => boolean;
}

/** Resolved creation target directory, owning `SourceRef`, and fallback telemetry. */
export interface ResolvedVaultCreationTarget {
  /** Owning writable `SourceRef`. */
  readonly sourceRef: SourceRef;
  /** Owning `SourceRef.id`. */
  readonly sourceRefId: string;
  /** Canonical absolute directory path where the new file or folder should be created. */
  readonly dirPath: string;
  /** Canonical realpath of the `SourceRef` root directory. */
  readonly canonicalRoot: string;
  /** Normalized POSIX relative directory inside `sourceRef` (`""` for source root). */
  readonly relativeDir: string;
  /** `true` when resolution fell back from the active context to `defaultTargetSourceId`. */
  readonly fellBackToDefault: boolean;
  /** Reason explaining why `defaultTargetSourceId` was chosen or `none` for direct context. */
  readonly reason: VaultTargetFallbackReason;
}

/** Options accepted by `allocateNonCollidingFileName`. */
export interface AllocateNonCollidingFileNameOptions {
  /** Target directory on disk (inspected when `existingNames` is omitted). */
  readonly targetDir?: string;
  /** Optional pre-collected entry names inside `targetDir`. */
  readonly existingNames?: readonly string[];
  /** Desired filename (for example `"Untitled.md"` or `"diagram.excalidraw"`). */
  readonly desiredName: string;
  /** Normalized POSIX relative directory prefix within `sourceRefId` (default `""`). */
  readonly relativeDir?: string;
  /** Logical `SourceRef.id` attached to case-collision checks. */
  readonly sourceRefId?: string;
  /** Maximum numeric suffix attempts before throwing (default `10_000`). */
  readonly maxAttempts?: number;
}

/** Allocated collision-free filename returned by `allocateNonCollidingFileName`. */
export interface AllocatedFileNameResult {
  /** Non-colliding filename in NFC form (for example `"Untitled 1.md"`). */
  readonly fileName: string;
  /** Normalized POSIX relative path inside the `SourceRef`. */
  readonly relativePath: string;
  /** `true` if `desiredName` collided and a numbered suffix was allocated. */
  readonly collided: boolean;
  /** Collision cause when `collided` is `true`. */
  readonly collisionReason?: "exact" | "case-only";
}

/** Reason why a created path will be hidden from the Vault Explorer or index. */
export type GlobHiddenReason =
  "not-matched-by-include-globs" | "matched-by-exclude-globs";

/** Options controlling `checkCreatedPathGlobVisibility`. */
export interface CheckCreatedPathGlobVisibilityOptions {
  /** Set `true` when checking a newly created folder rather than a file. */
  readonly isDirectory?: boolean;
}

/** Glob visibility check outcome returned by `checkCreatedPathGlobVisibility`. */
export interface CreatedPathGlobVisibilityResult {
  /** `true` when the created item matches `includeGlobs` and avoids `excludeGlobs`. */
  readonly visible: boolean;
  /** Convenience inverse of `visible` (`!visible`). */
  readonly hiddenByGlob: boolean;
  /** Normalized POSIX relative path evaluated against globs. */
  readonly relativePath: string;
  /** Machine-readable reason when `hiddenByGlob` is `true`. */
  readonly reason?: GlobHiddenReason;
  /** Matching exclude glob pattern when `reason === "matched-by-exclude-globs"`. */
  readonly matchedExcludeGlob?: string;
  /** Effective `includeGlobs` from the target `SourceRef`. */
  readonly includeGlobs: readonly string[];
  /** Effective `excludeGlobs` from the target `SourceRef`. */
  readonly excludeGlobs: readonly string[];
  /** Human-readable warning suitable for UI notices or CLI output when hidden. */
  readonly warningMessage?: string;
}

interface ScopedTargetRoot {
  readonly sourceRef: SourceRef;
  readonly canonicalRoot: string;
}

const WINDOWS_ILLEGAL_CHARS_RE = /[<>:"|?*]/;

function hasControlCharsOrNul(raw: string): boolean {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function hasParentTraversalSegment(filePath: string): boolean {
  return filePath.split(/[\\/]+/).includes("..");
}

function isInsideCanonicalRoot(
  candidatePath: string,
  canonicalRoot: string,
  allowEqual: boolean,
): boolean {
  if (allowEqual && candidatePath === canonicalRoot) {
    return true;
  }
  return candidatePath.startsWith(`${canonicalRoot}${sep}`);
}

function hasSymlinkBetween(rootDir: string, targetPath: string): boolean {
  const rel = relative(rootDir, targetPath);
  if (rel.length === 0) {
    return false;
  }
  const segments = rel.split(/[\\/]+/).filter((s) => s.length > 0);
  let cursor = rootDir;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    if (!existsSync(cursor)) {
      break;
    }
    if (lstatSync(cursor).isSymbolicLink()) {
      return true;
    }
  }
  return false;
}

function toPosixRelative(canonicalRoot: string, dirPath: string): string {
  const rel = relative(canonicalRoot, dirPath).replace(/\\/g, "/");
  return rel.length === 0 || rel === "." ? "" : rel.normalize("NFC");
}

function resolveConfinedPathInsideRoots(
  rawPath: string,
  roots: readonly ScopedTargetRoot[],
  allowFileTarget: boolean,
): {
  readonly canonicalPath: string;
  readonly root: ScopedTargetRoot;
  readonly isExistingFile: boolean;
} {
  if (
    hasControlCharsOrNul(rawPath) ||
    rawPath.trim().length === 0 ||
    hasParentTraversalSegment(rawPath)
  ) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `Target path contains invalid characters or traversal: "${rawPath}".`,
    );
  }

  const resolvedTarget = resolve(rawPath);

  if (existsSync(resolvedTarget)) {
    const existingStat = lstatSync(resolvedTarget);
    if (existingStat.isSymbolicLink()) {
      throw new VaultTargetError(
        "VAULT_SCOPE_VIOLATION",
        `Symbolic link target is forbidden inside Vault scope: "${rawPath}".`,
      );
    }
    if (!existingStat.isDirectory() && !allowFileTarget) {
      throw new VaultTargetError(
        "INVALID_FILENAME",
        `Target path is not a directory: "${rawPath}".`,
      );
    }

    const realExisting = realpathSync(resolvedTarget);
    for (const root of roots) {
      const inRoot = isInsideCanonicalRoot(
        realExisting,
        root.canonicalRoot,
        true,
      );
      if (inRoot && !hasSymlinkBetween(root.canonicalRoot, realExisting)) {
        return {
          canonicalPath: realExisting,
          root,
          isExistingFile: existingStat.isFile(),
        };
      }
    }

    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `Target path "${rawPath}" resides outside active Vault SourceRef roots.`,
    );
  }

  let cursor = resolvedTarget;
  const missingSegments: string[] = [];
  while (!existsSync(cursor)) {
    const parent = resolve(cursor, "..");
    if (parent === cursor) {
      throw new VaultTargetError(
        "VAULT_SCOPE_VIOLATION",
        `No existing ancestor directory for "${rawPath}".`,
      );
    }
    missingSegments.unshift(relative(parent, cursor));
    cursor = parent;
  }

  const ancestorStat = lstatSync(cursor);
  if (ancestorStat.isSymbolicLink() || !ancestorStat.isDirectory()) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `Unsafe ancestor directory for "${rawPath}".`,
    );
  }

  const canonicalAncestor = realpathSync(cursor);
  const canonicalTarget =
    missingSegments.length > 0
      ? join(canonicalAncestor, ...missingSegments)
      : canonicalAncestor;

  for (const root of roots) {
    const inRoot = isInsideCanonicalRoot(
      canonicalTarget,
      root.canonicalRoot,
      true,
    );
    if (inRoot && !hasSymlinkBetween(root.canonicalRoot, canonicalAncestor)) {
      return {
        canonicalPath: canonicalTarget,
        root,
        isExistingFile: false,
      };
    }
  }

  throw new VaultTargetError(
    "VAULT_SCOPE_VIOLATION",
    `Target path "${rawPath}" resides outside active Vault SourceRef roots.`,
  );
}

/**
 * Validates that `rawName` is a single safe filename or folder segment without
 * slashes, `..` traversal, ASCII control bytes, or cross-OS illegal characters.
 *
 * @param rawName Candidate filename or folder segment.
 * @param label Field label used in diagnostic errors.
 * @returns Trimmed UTF-8 NFC segment name.
 * @throws {VaultTargetError} With `INVALID_FILENAME` if invalid.
 */
export function validateSafeVaultSegmentName(
  rawName: string,
  label = "fileName",
): string {
  if (typeof rawName !== "string" || hasControlCharsOrNul(rawName)) {
    throw new VaultTargetError(
      "INVALID_FILENAME",
      `${label} must be a string without ASCII control characters or NUL bytes.`,
    );
  }
  const trimmed = rawName.trim();
  if (
    trimmed.length === 0 ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("..") ||
    WINDOWS_ILLEGAL_CHARS_RE.test(trimmed)
  ) {
    throw new VaultTargetError(
      "INVALID_FILENAME",
      `${label} must be a single valid filename without slashes, '..', or reserved symbols: "${rawName}".`,
    );
  }
  return trimmed.normalize("NFC");
}

/**
 * Enforces `SourceRef.access` write policy, failing closed with
 * `VaultTargetError("SOURCE_READ_ONLY")` whenever `source.access === "read-only"`.
 *
 * @param source Target `SourceRef` declaration.
 * @param action Optional human-readable operation description for diagnostics.
 * @returns The validated writable `SourceRef`.
 * @throws {VaultTargetError} With `SOURCE_READ_ONLY` when `source` is read-only.
 */
export function assertSourceRefWritable(
  source: SourceRef,
  action?: string,
): SourceRef {
  if (getSourceRefAccess(source) === "read-only") {
    const suffix = action !== undefined ? ` during ${action}` : "";
    throw new VaultTargetError(
      "SOURCE_READ_ONLY",
      `SOURCE_READ_ONLY: SourceRef "${source.id}" is read-only; write operations are forbidden${suffix}.`,
      source.id,
    );
  }
  return source;
}

/**
 * Looks up `sourceRefId` inside `manifest.sources` and enforces
 * `assertSourceRefWritable`.
 *
 * @param manifest Owning `VaultManifest`.
 * @param sourceRefId Target `SourceRef.id`.
 * @param action Optional operation description.
 * @returns Matching writable `SourceRef`.
 * @throws {VaultTargetError} With `SOURCE_NOT_FOUND` or `SOURCE_READ_ONLY`.
 */
export function requireWritableSourceRef(
  manifest: VaultManifest,
  sourceRefId: string,
  action?: string,
): SourceRef {
  const source = manifest.sources.find((src) => src.id === sourceRefId);
  if (source === undefined) {
    throw new VaultTargetError(
      "SOURCE_NOT_FOUND",
      `SourceRef "${sourceRefId}" is not declared in Vault "${manifest.id}".`,
      sourceRefId,
    );
  }
  return assertSourceRefWritable(source, action);
}

function pickUniqueManagedHomeId(sources: readonly SourceRef[]): string {
  const taken = new Set(sources.map((src) => src.id));
  if (!taken.has(DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID)) {
    return DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID;
  }
  let idx = 1;
  while (taken.has(`${DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID}-${idx}`)) {
    idx += 1;
  }
  return `${DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID}-${idx}`;
}

/**
 * Ensures a Vault has a writable Managed Vault Home (`./notes` by default)
 * bound as `defaultTargetSourceId` and provisioned on disk under
 * `$KVERIA_VAULT_PATH/<vault-id>/notes`, eliminating `SOURCE_NOT_FOUND` on
 * empty or read-only-only Vaults.
 *
 * @param options Vault manifest, `vaultBaseDir`, environment, and directory creation options.
 * @returns Updated manifest (when modified), home `SourceRef`, resolved disk path, and status flags.
 * @throws {VaultTargetError} If `vaultBaseDir` or the target notes directory is a symlink or invalid.
 */
export function ensureManagedVaultHome(
  options: EnsureManagedVaultHomeOptions,
): EnsureManagedVaultHomeResult {
  const env = options.env ?? process.env;
  const createDirOnDisk = options.createDirOnDisk ?? true;
  const baseDir = resolve(options.vaultBaseDir);
  const paths = resolveKveriaPaths(env);

  let updatedManifest = options.manifest;
  let manifestUpdated = false;
  let homeSource: SourceRef | undefined;

  if (updatedManifest.defaultTargetSourceId !== undefined) {
    const existingDefault = updatedManifest.sources.find(
      (src) => src.id === updatedManifest.defaultTargetSourceId,
    );
    if (
      existingDefault !== undefined &&
      getSourceRefAccess(existingDefault) === "read-write"
    ) {
      homeSource = existingDefault;
    }
  }

  if (homeSource === undefined) {
    const existingWritableNotes = updatedManifest.sources.find(
      (src) =>
        src.id === DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID &&
        getSourceRefAccess(src) === "read-write",
    );
    if (existingWritableNotes !== undefined) {
      homeSource = existingWritableNotes;
      updatedManifest = {
        ...updatedManifest,
        defaultTargetSourceId: existingWritableNotes.id,
      };
      manifestUpdated = true;
    }
  }

  if (homeSource === undefined) {
    // When called on a legacy flat manifest placed directly inside $KVERIA_VAULT_PATH,
    // keep the managed notes folder isolated under $KVERIA_VAULT_PATH/<vault-id>/notes.
    const isFlatVaultsRoot =
      resolve(baseDir) === resolve(paths.defaultVaultsDir);
    const defaultRootUri =
      options.sourceOptions?.rootUri ??
      (isFlatVaultsRoot ? `./${updatedManifest.id}/notes` : "./notes");
    const homeId =
      options.sourceOptions?.id ??
      pickUniqueManagedHomeId(updatedManifest.sources);
    homeSource = createDefaultManagedVaultHomeSource({
      ...options.sourceOptions,
      id: homeId,
      rootUri: defaultRootUri,
    });
    updatedManifest = {
      ...updatedManifest,
      defaultTargetSourceId: homeSource.id,
      newFilePlacement: updatedManifest.newFilePlacement ?? "active-folder",
      sources: [...updatedManifest.sources, homeSource],
    };
    manifestUpdated = true;
  }

  const initialMount = resolveVaultSourceMount(
    homeSource,
    updatedManifest.id,
    baseDir,
    {
      env,
      mountsFilePath: options.mountsFilePath,
    },
  );
  if (initialMount.resolvedPath === undefined) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      initialMount.reason ??
        `Unable to resolve Managed Vault Home directory for "${homeSource.id}".`,
      homeSource.id,
    );
  }

  let dirCreated = false;
  let resolvedDir = initialMount.resolvedPath;
  if (createDirOnDisk) {
    if (existsSync(resolvedDir)) {
      const stat = lstatSync(resolvedDir);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new VaultTargetError(
          "VAULT_SCOPE_VIOLATION",
          `Managed Vault Home must be a non-symlink directory: ${resolvedDir}`,
          homeSource.id,
        );
      }
    } else {
      mkdirSync(resolvedDir, { recursive: true });
      dirCreated = true;
    }
    resolvedDir = realpathSync(resolvedDir);
  }

  return {
    manifest: updatedManifest,
    defaultTargetSourceId: homeSource.id,
    source: homeSource,
    dirPath: resolvedDir,
    manifestUpdated,
    dirCreated,
  };
}

function buildScopedRoots(
  options: ResolveVaultCreationTargetOptions,
): readonly ScopedTargetRoot[] {
  const report = resolveVaultMounts({
    manifest: options.manifest,
    vaultBaseDir: options.vaultBaseDir,
    env: options.env,
    mountsFilePath: options.mountsFilePath,
    mountsDocument: options.mountsDocument,
    isDirectoryFn: options.isDirectoryFn,
    platform: options.platform,
  });

  const sourceById = new Map(
    options.manifest.sources.map((src) => [src.id, src] as const),
  );
  const roots: ScopedTargetRoot[] = [];

  for (const mount of report.sources) {
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      continue;
    }
    const sourceRef = sourceById.get(mount.sourceRefId);
    if (sourceRef === undefined) {
      continue;
    }
    if (options.isDirectoryFn !== undefined) {
      if (!options.isDirectoryFn(mount.resolvedPath)) {
        continue;
      }
      roots.push({
        sourceRef,
        canonicalRoot: resolve(mount.resolvedPath),
      });
      continue;
    }
    if (!existsSync(mount.resolvedPath)) {
      continue;
    }
    const stat = lstatSync(mount.resolvedPath);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      continue;
    }
    roots.push({
      sourceRef,
      canonicalRoot: realpathSync(mount.resolvedPath),
    });
  }

  return roots;
}

function resolveDefaultWritableRoot(
  manifest: VaultManifest,
  roots: readonly ScopedTargetRoot[],
): ScopedTargetRoot {
  const rootById = new Map(
    roots.map((root) => [root.sourceRef.id, root] as const),
  );

  if (manifest.defaultTargetSourceId !== undefined) {
    const declared = manifest.sources.find(
      (src) => src.id === manifest.defaultTargetSourceId,
    );
    if (declared === undefined) {
      throw new VaultTargetError(
        "SOURCE_NOT_FOUND",
        `Default target SourceRef "${manifest.defaultTargetSourceId}" is not declared in Vault "${manifest.id}".`,
        manifest.defaultTargetSourceId,
      );
    }
    assertSourceRefWritable(declared, "default creation target");
    const onlineRoot = rootById.get(declared.id);
    if (onlineRoot === undefined) {
      throw new VaultTargetError(
        "SOURCE_OFFLINE",
        `Default target SourceRef "${declared.id}" is offline or missing on disk in Vault "${manifest.id}".`,
        declared.id,
      );
    }
    return onlineRoot;
  }

  const managedNotesRoot = rootById.get(DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID);
  if (
    managedNotesRoot !== undefined &&
    getSourceRefAccess(managedNotesRoot.sourceRef) === "read-write"
  ) {
    return managedNotesRoot;
  }

  const firstWritableOnline = roots.find(
    (root) => getSourceRefAccess(root.sourceRef) === "read-write",
  );
  if (firstWritableOnline !== undefined) {
    return firstWritableOnline;
  }

  if (
    manifest.sources.some((src) => getSourceRefAccess(src) === "read-only") &&
    manifest.sources.every((src) => getSourceRefAccess(src) === "read-only")
  ) {
    throw new VaultTargetError(
      "SOURCE_READ_ONLY",
      `SOURCE_READ_ONLY: Vault "${manifest.id}" has no writable SourceRef; all declared sources are read-only.`,
    );
  }

  throw new VaultTargetError(
    "SOURCE_NOT_FOUND",
    `Vault "${manifest.id}" has no online writable SourceRef directory.`,
  );
}

/**
 * Centralizes Vault file/folder creation target resolution across Desktop IPC,
 * CLI, and MCP tools with strict `SourceRef.access` enforcement and
 * context-first Vault fallback:
 *
 * 1. Explicit `sourceRefId` -> requires that `SourceRef` to be online and
 *    `"read-write"`, failing closed with `SOURCE_READ_ONLY` when read-only.
 * 2. Explicit `parentDir` -> confines inside Vault roots (blocking traversal
 *    and symlinks). Fails closed with `SOURCE_READ_ONLY` in strict mode, or
 *    auto-falls back to `defaultTargetSourceId` when `strictExplicitTarget: false`.
 * 3. Top-level context-first creation -> ignores context when `viewKind` is
 *    `"clusters" | "graph" | "file-group"` or `placement === "always-default"`,
 *    otherwise uses `activePath` / `activeSourceRefId` if writable and online,
 *    cleanly falling back to `defaultTargetSourceId` when read-only, offline,
 *    or unselected.
 *
 * @param options Vault manifest, base dir, explicit or context targets, and placement mode.
 * @returns Resolved writable destination directory and fallback telemetry.
 * @throws {VaultTargetError} On `SOURCE_READ_ONLY`, `SOURCE_NOT_FOUND`, `SOURCE_OFFLINE`, or `VAULT_SCOPE_VIOLATION`.
 */
export function resolveVaultCreationTarget(
  options: ResolveVaultCreationTargetOptions,
): ResolvedVaultCreationTarget {
  const roots = buildScopedRoots(options);
  const rootById = new Map(
    roots.map((root) => [root.sourceRef.id, root] as const),
  );
  const explicitParentDir = options.parentDir?.trim() || undefined;
  const explicitSourceRefId = options.sourceRefId?.trim() || undefined;
  const activePath = options.activePath?.trim() || undefined;
  const activeSourceRefId = options.activeSourceRefId?.trim() || undefined;
  const viewKind = options.viewKind ?? "tree";
  const placement =
    options.placement ?? options.manifest.newFilePlacement ?? "active-folder";
  const strictExplicitTarget = options.strictExplicitTarget ?? true;

  if (explicitSourceRefId !== undefined) {
    const declared = options.manifest.sources.find(
      (src) => src.id === explicitSourceRefId,
    );
    if (declared === undefined) {
      throw new VaultTargetError(
        "SOURCE_NOT_FOUND",
        `SourceRef "${explicitSourceRefId}" is missing in Vault "${options.manifest.id}".`,
        explicitSourceRefId,
      );
    }
    assertSourceRefWritable(declared, "explicit target creation");
    const explicitRoot = rootById.get(explicitSourceRefId);
    if (explicitRoot === undefined) {
      throw new VaultTargetError(
        "SOURCE_OFFLINE",
        `SourceRef "${explicitSourceRefId}" is missing or offline in Vault "${options.manifest.id}".`,
        explicitSourceRefId,
      );
    }

    if (explicitParentDir === undefined) {
      return {
        sourceRef: explicitRoot.sourceRef,
        sourceRefId: explicitRoot.sourceRef.id,
        dirPath: explicitRoot.canonicalRoot,
        canonicalRoot: explicitRoot.canonicalRoot,
        relativeDir: "",
        fellBackToDefault: false,
        reason: "none",
      };
    }
  }

  if (explicitParentDir !== undefined) {
    const checked = resolveConfinedPathInsideRoots(
      explicitParentDir,
      roots,
      false,
    );
    if (
      explicitSourceRefId !== undefined &&
      checked.root.sourceRef.id !== explicitSourceRefId
    ) {
      throw new VaultTargetError(
        "VAULT_SCOPE_VIOLATION",
        `parentDir "${explicitParentDir}" belongs to SourceRef "${checked.root.sourceRef.id}", not "${explicitSourceRefId}".`,
        checked.root.sourceRef.id,
      );
    }

    if (getSourceRefAccess(checked.root.sourceRef) === "read-only") {
      if (strictExplicitTarget || explicitSourceRefId !== undefined) {
        assertSourceRefWritable(
          checked.root.sourceRef,
          "explicit parentDir creation",
        );
      }
      const fallback = resolveDefaultWritableRoot(options.manifest, roots);
      return {
        sourceRef: fallback.sourceRef,
        sourceRefId: fallback.sourceRef.id,
        dirPath: fallback.canonicalRoot,
        canonicalRoot: fallback.canonicalRoot,
        relativeDir: "",
        fellBackToDefault: true,
        reason: "read-only-context",
      };
    }

    return {
      sourceRef: checked.root.sourceRef,
      sourceRefId: checked.root.sourceRef.id,
      dirPath: checked.canonicalPath,
      canonicalRoot: checked.root.canonicalRoot,
      relativeDir: toPosixRelative(
        checked.root.canonicalRoot,
        checked.canonicalPath,
      ),
      fellBackToDefault: false,
      reason: "none",
    };
  }

  if (
    viewKind === "clusters" ||
    viewKind === "graph" ||
    viewKind === "file-group"
  ) {
    const fallback = resolveDefaultWritableRoot(options.manifest, roots);
    return {
      sourceRef: fallback.sourceRef,
      sourceRefId: fallback.sourceRef.id,
      dirPath: fallback.canonicalRoot,
      canonicalRoot: fallback.canonicalRoot,
      relativeDir: "",
      fellBackToDefault: true,
      reason: "virtual-view",
    };
  }

  if (placement === "always-default") {
    const fallback = resolveDefaultWritableRoot(options.manifest, roots);
    return {
      sourceRef: fallback.sourceRef,
      sourceRefId: fallback.sourceRef.id,
      dirPath: fallback.canonicalRoot,
      canonicalRoot: fallback.canonicalRoot,
      relativeDir: "",
      fellBackToDefault: true,
      reason: "always-default",
    };
  }

  if (activePath !== undefined) {
    const checked = resolveConfinedPathInsideRoots(activePath, roots, true);
    const activeDir = checked.isExistingFile
      ? dirname(checked.canonicalPath)
      : checked.canonicalPath;
    if (getSourceRefAccess(checked.root.sourceRef) === "read-only") {
      const fallback = resolveDefaultWritableRoot(options.manifest, roots);
      return {
        sourceRef: fallback.sourceRef,
        sourceRefId: fallback.sourceRef.id,
        dirPath: fallback.canonicalRoot,
        canonicalRoot: fallback.canonicalRoot,
        relativeDir: "",
        fellBackToDefault: true,
        reason: "read-only-context",
      };
    }
    return {
      sourceRef: checked.root.sourceRef,
      sourceRefId: checked.root.sourceRef.id,
      dirPath: activeDir,
      canonicalRoot: checked.root.canonicalRoot,
      relativeDir: toPosixRelative(checked.root.canonicalRoot, activeDir),
      fellBackToDefault: false,
      reason: "none",
    };
  }

  if (activeSourceRefId !== undefined) {
    const declared = options.manifest.sources.find(
      (src) => src.id === activeSourceRefId,
    );
    const activeRoot = rootById.get(activeSourceRefId);
    if (
      declared !== undefined &&
      getSourceRefAccess(declared) === "read-only"
    ) {
      const fallback = resolveDefaultWritableRoot(options.manifest, roots);
      return {
        sourceRef: fallback.sourceRef,
        sourceRefId: fallback.sourceRef.id,
        dirPath: fallback.canonicalRoot,
        canonicalRoot: fallback.canonicalRoot,
        relativeDir: "",
        fellBackToDefault: true,
        reason: "read-only-context",
      };
    }
    if (activeRoot === undefined) {
      const fallback = resolveDefaultWritableRoot(options.manifest, roots);
      return {
        sourceRef: fallback.sourceRef,
        sourceRefId: fallback.sourceRef.id,
        dirPath: fallback.canonicalRoot,
        canonicalRoot: fallback.canonicalRoot,
        relativeDir: "",
        fellBackToDefault: true,
        reason: "offline-context",
      };
    }
    return {
      sourceRef: activeRoot.sourceRef,
      sourceRefId: activeRoot.sourceRef.id,
      dirPath: activeRoot.canonicalRoot,
      canonicalRoot: activeRoot.canonicalRoot,
      relativeDir: "",
      fellBackToDefault: false,
      reason: "none",
    };
  }

  const defaultRoot = resolveDefaultWritableRoot(options.manifest, roots);
  return {
    sourceRef: defaultRoot.sourceRef,
    sourceRefId: defaultRoot.sourceRef.id,
    dirPath: defaultRoot.canonicalRoot,
    canonicalRoot: defaultRoot.canonicalRoot,
    relativeDir: "",
    fellBackToDefault: false,
    reason: "unselected",
  };
}

function splitFileNameExtension(fileName: string): {
  readonly base: string;
  readonly ext: string;
} {
  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === fileName.length - 1) {
    return { base: fileName, ext: "" };
  }
  return {
    base: fileName.slice(0, dotIdx),
    ext: fileName.slice(dotIdx),
  };
}

function joinRelativeDir(relativeDir: string, fileName: string): string {
  const trimmed = relativeDir.trim();
  let start = 0;
  let end = trimmed.length;
  while (start < end && trimmed[start] === "/") {
    start += 1;
  }
  while (end > start && trimmed[end - 1] === "/") {
    end -= 1;
  }
  const cleanDir = trimmed.slice(start, end);
  return cleanDir.length === 0 ? fileName : `${cleanDir}/${fileName}`;
}

/**
 * Allocates a collision-free filename (`Untitled.md` -> `Untitled 1.md` ->
 * `Untitled 2.md`, or `<base> N.<ext>`) inside `targetDir` / `existingNames`,
 * preventing both exact overwrites and cross-OS case-only path collisions
 * via `checkCaseOnlyPathCollision`.
 *
 * Complexity: Time `O(K * N)` where `K` is collision attempts and `N` is entry count.
 *
 * @param options Target directory or explicit sibling list, desired filename, and collision bounds.
 * @returns Non-colliding UTF-8 NFC filename, source-relative path, and collision metadata.
 * @throws {VaultTargetError} On invalid filename or exceeding `maxAttempts`.
 */
export function allocateNonCollidingFileName(
  options: AllocateNonCollidingFileNameOptions,
): AllocatedFileNameResult {
  const desired = validateSafeVaultSegmentName(
    options.desiredName,
    "desiredName",
  );
  const relativeDir = options.relativeDir ?? "";
  const sourceRefId = options.sourceRefId ?? "default";
  const maxAttempts = options.maxAttempts ?? 10_000;

  let existingNames: readonly string[];
  if (options.existingNames !== undefined) {
    existingNames = options.existingNames;
  } else if (options.targetDir !== undefined && existsSync(options.targetDir)) {
    existingNames = readdirSync(options.targetDir);
  } else {
    existingNames = [];
  }

  const exactSet = new Set(existingNames.map((n) => n.normalize("NFC")));
  const existingRelPaths = existingNames.map((n) =>
    joinRelativeDir(relativeDir, n.normalize("NFC")),
  );

  const checkCandidate = (
    candidateName: string,
  ): {
    readonly collided: boolean;
    readonly reason?: "exact" | "case-only";
  } => {
    if (exactSet.has(candidateName)) {
      return { collided: true, reason: "exact" };
    }
    const candidateRel = joinRelativeDir(relativeDir, candidateName);
    const caseCollision = checkCaseOnlyPathCollision(
      candidateRel,
      existingRelPaths,
      sourceRefId,
    );
    if (caseCollision !== undefined) {
      return { collided: true, reason: "case-only" };
    }
    return { collided: false };
  };

  const initialCheck = checkCandidate(desired);
  if (!initialCheck.collided) {
    return {
      fileName: desired,
      relativePath: joinRelativeDir(relativeDir, desired),
      collided: false,
    };
  }

  const { base, ext } = splitFileNameExtension(desired);
  for (let i = 1; i <= maxAttempts; i += 1) {
    const candidate = `${base} ${i}${ext}`.normalize("NFC");
    const check = checkCandidate(candidate);
    if (!check.collided) {
      return {
        fileName: candidate,
        relativePath: joinRelativeDir(relativeDir, candidate),
        collided: true,
        collisionReason: initialCheck.reason,
      };
    }
  }

  throw new VaultTargetError(
    "FILE_EXISTS",
    `Unable to allocate a non-colliding filename for "${desired}" within ${maxAttempts} attempts.`,
    sourceRefId,
  );
}

/**
 * Checks whether creating a file or folder at `relativePath` inside `source`
 * will be hidden by `source.includeGlobs` or `source.excludeGlobs` so UI, CLI,
 * and agent callers can surface an immediate visibility warning.
 *
 * @param source Target `SourceRef` declaration.
 * @param relativePath Source-relative POSIX path of the newly created file or folder.
 * @param options Optional directory indicator (`isDirectory: true` tests `excludeGlobs` only).
 * @returns Visibility result with `hiddenByGlob`, reason, and human-readable warning when hidden.
 */
export function checkCreatedPathGlobVisibility(
  source: SourceRef,
  relativePath: string,
  options: CheckCreatedPathGlobVisibilityOptions = {},
): CreatedPathGlobVisibilityResult {
  const normalized = normalizeVaultRelativePath(relativePath, {
    allowRootDot: false,
  });

  if (options.isDirectory === true) {
    const dirProbe = `${normalized}/_`;
    for (const glob of source.excludeGlobs) {
      if (
        matchesVaultGlob(normalized, glob) ||
        matchesVaultGlob(dirProbe, glob)
      ) {
        return {
          visible: false,
          hiddenByGlob: true,
          relativePath: normalized,
          reason: "matched-by-exclude-globs",
          matchedExcludeGlob: glob,
          includeGlobs: source.includeGlobs,
          excludeGlobs: source.excludeGlobs,
          warningMessage: `Created folder "${normalized}" is hidden by SourceRef "${source.id}" excludeGlobs (${glob}).`,
        };
      }
    }
    return {
      visible: true,
      hiddenByGlob: false,
      relativePath: normalized,
      includeGlobs: source.includeGlobs,
      excludeGlobs: source.excludeGlobs,
    };
  }

  for (const glob of source.excludeGlobs) {
    if (matchesVaultGlob(normalized, glob)) {
      return {
        visible: false,
        hiddenByGlob: true,
        relativePath: normalized,
        reason: "matched-by-exclude-globs",
        matchedExcludeGlob: glob,
        includeGlobs: source.includeGlobs,
        excludeGlobs: source.excludeGlobs,
        warningMessage: `Created file "${normalized}" is hidden by SourceRef "${source.id}" excludeGlobs (${glob}).`,
      };
    }
  }

  if (
    !shouldIncludeVaultPath(
      normalized,
      source.includeGlobs,
      source.excludeGlobs,
    )
  ) {
    return {
      visible: false,
      hiddenByGlob: true,
      relativePath: normalized,
      reason: "not-matched-by-include-globs",
      includeGlobs: source.includeGlobs,
      excludeGlobs: source.excludeGlobs,
      warningMessage: `Created file "${normalized}" does not match SourceRef "${source.id}" includeGlobs (${source.includeGlobs.join(", ")}) and will not be indexed.`,
    };
  }

  return {
    visible: true,
    hiddenByGlob: false,
    relativePath: normalized,
    includeGlobs: source.includeGlobs,
    excludeGlobs: source.excludeGlobs,
  };
}
