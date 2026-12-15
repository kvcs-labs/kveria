import { lstatSync, realpathSync, type Stats } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  getSourceRefAccess,
  type EnvMap,
  type VaultManifest,
} from "@kveria/core";
import { resolveVaultMounts } from "@kveria/storage";
import { AcpClientError } from "./types.ts";

/** Options accepted by `resolveVaultScopedAcpCwd`. */
export interface ResolveVaultScopedAcpCwdOptions {
  /** Active Vault manifest whose writable roots and base dir confine ACP execution. */
  readonly manifest: VaultManifest;
  /** Optional Vault base directory (directory holding the active `*.vault.jsonc`). */
  readonly vaultBaseDir?: string;
  /** Optional requested ACP `cwd` (relative to primary root or absolute inside Vault). */
  readonly requestedCwd?: string;
  /** Environment dictionary used for `$KVERIA_*` / `$XDG_*` mount expansion. */
  readonly env?: EnvMap;
  /** Optional mounts override file path forwarded to `resolveVaultMounts`. */
  readonly mountsFilePath?: string;
  /** Optional `SourceRef.id` preferred when selecting the default writable `cwd`. */
  readonly preferredSourceRefId?: string;
  /** Whether `vaultBaseDir` is allowed as a valid `cwd` scope (default `true`). */
  readonly allowVaultBaseDir?: boolean;
}

/** Validated canonical working directory resolved strictly inside an active Vault. */
export interface ResolvedVaultScopedAcpCwd {
  /** Canonical realpath-resolved directory safe to pass to `spawn(..., { cwd })`. */
  readonly cwd: string;
  /** Matched writable `SourceRef.id`, or `null` when scoped to `vaultBaseDir`. */
  readonly sourceRefId: string | null;
  /** Canonical root directory confining `cwd`. */
  readonly canonicalRoot: string;
  /** POSIX path relative to `canonicalRoot` (`""` when equal to root). */
  readonly relativePath: string;
}

interface ScopedDirectoryRoot {
  readonly sourceRefId: string | null;
  readonly rawDir: string;
  readonly canonicalRoot: string;
}

function lstatIfPresent(targetPath: string): Stats | undefined {
  try {
    return lstatSync(targetPath);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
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
  if (rel.length === 0 || rel.startsWith("..") || isAbsolute(rel)) {
    return false;
  }
  const segments = rel.split(/[\\/]+/).filter((seg) => seg.length > 0);
  let cursor = rootDir;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    const stat = lstatIfPresent(cursor);
    if (stat === undefined) {
      return true;
    }
    if (stat.isSymbolicLink()) {
      return true;
    }
  }
  return false;
}

function validateDirectoryCandidate(
  dirPath: string,
  label: string,
): { readonly rawDir: string; readonly canonicalRoot: string } | undefined {
  const resolved = resolve(dirPath);
  const stat = lstatIfPresent(resolved);
  if (stat === undefined) {
    return undefined;
  }
  if (stat.isSymbolicLink()) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      `ACP ${label} must not be a symbolic link.`,
      { label },
    );
  }
  if (!stat.isDirectory()) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      `ACP ${label} must be an existing directory.`,
      { label },
    );
  }
  return {
    rawDir: resolved,
    canonicalRoot: realpathSync(resolved),
  };
}

function collectAllowedAndReadOnlyRoots(
  options: ResolveVaultScopedAcpCwdOptions,
): {
  readonly writableRoots: readonly ScopedDirectoryRoot[];
  readonly readOnlyRoots: readonly ScopedDirectoryRoot[];
  readonly baseRoot: ScopedDirectoryRoot | undefined;
} {
  const env = options.env ?? process.env;
  const vaultBaseDir =
    options.vaultBaseDir !== undefined && options.vaultBaseDir.trim().length > 0
      ? options.vaultBaseDir.trim()
      : undefined;

  const mountReport = resolveVaultMounts({
    manifest: options.manifest,
    vaultBaseDir: vaultBaseDir ?? process.cwd(),
    env,
    ...(options.mountsFilePath !== undefined
      ? { mountsFilePath: options.mountsFilePath }
      : {}),
  });

  const sourceById = new Map(
    options.manifest.sources.map((src) => [src.id, src] as const),
  );
  const writableRoots: ScopedDirectoryRoot[] = [];
  const readOnlyRoots: ScopedDirectoryRoot[] = [];

  for (const mount of mountReport.sources) {
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      continue;
    }
    const source = sourceById.get(mount.sourceRefId);
    if (source === undefined) {
      continue;
    }
    const validated = validateDirectoryCandidate(
      mount.resolvedPath,
      `SourceRef "${source.id}"`,
    );
    if (validated === undefined) {
      continue;
    }
    const entry: ScopedDirectoryRoot = {
      sourceRefId: source.id,
      rawDir: validated.rawDir,
      canonicalRoot: validated.canonicalRoot,
    };
    if (getSourceRefAccess(source) === "read-write") {
      writableRoots.push(entry);
    } else {
      readOnlyRoots.push(entry);
    }
  }

  // Order preferred/default writable source first for deterministic default selection.
  const preferredId =
    options.preferredSourceRefId ?? options.manifest.defaultTargetSourceId;
  if (preferredId !== undefined) {
    writableRoots.sort((a, b) => {
      if (a.sourceRefId === preferredId && b.sourceRefId !== preferredId) {
        return -1;
      }
      if (b.sourceRefId === preferredId && a.sourceRefId !== preferredId) {
        return 1;
      }
      return 0;
    });
  }

  let baseRoot: ScopedDirectoryRoot | undefined;
  if (options.allowVaultBaseDir !== false && vaultBaseDir !== undefined) {
    const validatedBase = validateDirectoryCandidate(
      vaultBaseDir,
      "vaultBaseDir",
    );
    if (validatedBase !== undefined) {
      baseRoot = {
        sourceRefId: null,
        rawDir: validatedBase.rawDir,
        canonicalRoot: validatedBase.canonicalRoot,
      };
    }
  }

  return { writableRoots, readOnlyRoots, baseRoot };
}

function verifyTargetWithinRoot(
  resolvedTarget: string,
  root: ScopedDirectoryRoot,
): ResolvedVaultScopedAcpCwd | undefined {
  const targetStat = lstatIfPresent(resolvedTarget);
  if (targetStat === undefined) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      "ACP cwd directory does not exist.",
    );
  }
  if (targetStat.isSymbolicLink()) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      "ACP cwd must not be a symbolic link.",
    );
  }
  if (!targetStat.isDirectory()) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      "ACP cwd must resolve to an existing directory.",
    );
  }

  const realTarget = realpathSync(resolvedTarget);
  if (!isInsideCanonicalRoot(realTarget, root.canonicalRoot, true)) {
    return undefined;
  }

  // Reject any intermediate symlink between raw/canonical root and target.
  if (
    hasSymlinkBetween(root.rawDir, resolvedTarget) ||
    hasSymlinkBetween(root.canonicalRoot, realTarget)
  ) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      "ACP cwd path traverses a symbolic link inside the Vault.",
    );
  }

  const relativePath = relative(root.canonicalRoot, realTarget).replace(
    /\\/g,
    "/",
  );
  return {
    cwd: realTarget,
    sourceRefId: root.sourceRefId,
    canonicalRoot: root.canonicalRoot,
    relativePath,
  };
}

function assertTargetNotReadOnly(
  realTarget: string,
  writableRoots: readonly ScopedDirectoryRoot[],
  readOnlyRoots: readonly ScopedDirectoryRoot[],
): void {
  let longestReadOnlyMatch: ScopedDirectoryRoot | undefined;
  for (const root of readOnlyRoots) {
    if (isInsideCanonicalRoot(realTarget, root.canonicalRoot, true)) {
      if (
        longestReadOnlyMatch === undefined ||
        root.canonicalRoot.length > longestReadOnlyMatch.canonicalRoot.length
      ) {
        longestReadOnlyMatch = root;
      }
    }
  }
  if (longestReadOnlyMatch === undefined) {
    return;
  }
  const hasMoreSpecificWritable = writableRoots.some(
    (root) =>
      isInsideCanonicalRoot(realTarget, root.canonicalRoot, true) &&
      root.canonicalRoot.length > longestReadOnlyMatch.canonicalRoot.length,
  );
  if (!hasMoreSpecificWritable) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      "ACP cwd cannot target a read-only Vault SourceRef.",
    );
  }
}

/**
 * Validates and resolves an ACP subprocess `cwd` strictly inside an active
 * writable Vault `SourceRef` root or Vault base directory. Fail-closed: rejects
 * `..` traversal segments, symbolic links (`lstatSync().isSymbolicLink()`),
 * read-only SourceRefs, missing directories, and arbitrary external paths.
 *
 * Time Complexity: O(S + D), where S is Vault sources count and D is path depth.
 * Space Complexity: O(S + D).
 *
 * @param options Active Vault manifest, base dir, optional requested `cwd`, and env.
 * @returns Canonical Vault-scoped `cwd` metadata safe for subprocess spawning.
 * @throws {AcpClientError} With `INVALID_CONFIG` on any scope, symlink, or missing-dir violation.
 */
export function resolveVaultScopedAcpCwd(
  options: ResolveVaultScopedAcpCwdOptions,
): ResolvedVaultScopedAcpCwd {
  const { writableRoots, readOnlyRoots, baseRoot } =
    collectAllowedAndReadOnlyRoots(options);

  const allowedRoots: ScopedDirectoryRoot[] = [...writableRoots];
  if (baseRoot !== undefined) {
    allowedRoots.push(baseRoot);
  }

  if (allowedRoots.length === 0) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      `No writable Vault root or Vault base directory is available for ACP execution in Vault "${options.manifest.id}".`,
    );
  }

  if (options.requestedCwd === undefined) {
    const primary = allowedRoots[0]!;
    return {
      cwd: primary.canonicalRoot,
      sourceRefId: primary.sourceRefId,
      canonicalRoot: primary.canonicalRoot,
      relativePath: "",
    };
  }

  const trimmed = options.requestedCwd.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      "ACP cwd must be a non-empty path without NUL bytes.",
    );
  }
  if (trimmed.split(/[\\/]+/).includes("..")) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      "ACP cwd must not contain '..' traversal segments.",
    );
  }

  if (isAbsolute(trimmed)) {
    const resolvedTarget = resolve(trimmed);
    const targetStat = lstatIfPresent(resolvedTarget);
    if (targetStat === undefined) {
      throw new AcpClientError(
        "INVALID_CONFIG",
        "ACP cwd directory does not exist.",
      );
    }
    if (targetStat.isSymbolicLink()) {
      throw new AcpClientError(
        "INVALID_CONFIG",
        "ACP cwd must not be a symbolic link.",
      );
    }
    if (!targetStat.isDirectory()) {
      throw new AcpClientError(
        "INVALID_CONFIG",
        "ACP cwd must be an existing directory.",
      );
    }

    const realTarget = realpathSync(resolvedTarget);
    assertTargetNotReadOnly(realTarget, writableRoots, readOnlyRoots);

    for (const root of allowedRoots) {
      const verified = verifyTargetWithinRoot(resolvedTarget, root);
      if (verified !== undefined) {
        return verified;
      }
    }

    throw new AcpClientError(
      "INVALID_CONFIG",
      "ACP cwd resides outside active writable Vault roots.",
    );
  }

  const primaryRoot = allowedRoots[0]!;
  const resolvedRelative = resolve(primaryRoot.rawDir, trimmed);
  if (!isInsideCanonicalRoot(resolvedRelative, primaryRoot.rawDir, true)) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      "Relative ACP cwd escapes active Vault root.",
    );
  }
  const verified = verifyTargetWithinRoot(resolvedRelative, primaryRoot);
  if (verified === undefined) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      "Relative ACP cwd resolved outside active Vault root.",
    );
  }
  assertTargetNotReadOnly(verified.cwd, writableRoots, readOnlyRoots);
  return verified;
}
