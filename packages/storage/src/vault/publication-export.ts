import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  type Dirent,
  type Stats,
} from "node:fs";
import {
  dirname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  sep,
} from "node:path";
import {
  matchesVaultGlob,
  resolveHarnessStoragePaths,
  resolveVaultMountsFilePath,
  resolveVaultStoragePaths,
  shouldIncludeVaultPath,
  type EnvMap,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import { redactSecretsAndPaths } from "../harness/episodic.ts";
import type { HarnessDatabase } from "../harness/harness-database.ts";
import { resolveVaultMounts } from "./mounts.ts";

/** Canonical machine-private filenames strictly excluded from K-9 publication exports. */
export const K9_MACHINE_PRIVATE_FILENAMES: readonly string[] = [
  "harness.sqlite",
  "harness.sqlite-wal",
  "harness.sqlite-shm",
  "harness.sqlite-journal",
  "vault.sqlite",
  "vault.sqlite-wal",
  "vault.sqlite-shm",
  "vault.sqlite-journal",
  "vault-mounts.json",
];

/** Canonical machine-private directory segments strictly excluded from K-9 publication exports. */
export const K9_MACHINE_PRIVATE_DIR_SEGMENTS: readonly string[] = [
  "blobs",
  ".kveria",
  "episodic-logs",
  "harness-logs",
];

/** Standing K-9 machine-private boundary path label for unpromoted episodic records. */
export const K9_UNPROMOTED_EPISODIC_BOUNDARY_PATH =
  "episodic-logs (unpromoted)";

/** Machine-readable reason why an artifact or path was excluded from K-9 publication export. */
export type PublicationExclusionReason =
  | "k9-harness-db"
  | "k9-harness-wal"
  | "k9-harness-shm"
  | "k9-harness-journal"
  | "k9-blob-store"
  | "k9-unpromoted-episodic-logs"
  | "k9-vault-db"
  | "k9-local-mounts"
  | "k9-internal-state"
  | "source-exclude-glob"
  | "additional-exclude-glob"
  | "not-matched-by-include-globs"
  | "symlink-rejected";

/** Single excluded path or standing boundary entry recorded in a K-9 publication audit. */
export interface PublicationExcludedEntry {
  /** Logical K-10 safe relative path or storage boundary identifier. */
  readonly path: string;
  /** Associated `SourceRef.id` when discovered inside a Vault `SourceRef` root. */
  readonly sourceRefId?: string;
  /** Machine-readable K-9 exclusion reason. */
  readonly reason: PublicationExclusionReason;
  /** `true` when the artifact existed on disk at scan time; `false` for standing boundary rules. */
  readonly existedOnDisk: boolean;
}

/** Single Vault document approved for inclusion in a K-9 publication export. */
export interface PublicationIncludedEntry {
  /** Owning `SourceRef.id`. */
  readonly sourceRefId: string;
  /** Source-relative normalized POSIX/NFC path. */
  readonly relativePath: string;
  /** Destination path relative to the publication export root. */
  readonly exportRelativePath: string;
  /** Canonical absolute filesystem path of the source file. */
  readonly absoluteSourcePath: string;
  /** File byte size. */
  readonly byteSize: number;
  /** Lowercase SHA-256 hex digest of the file bytes. */
  readonly contentSha256: string;
}

/** Read-only summary counts of unpromoted episodic records excluded from publication. */
export interface PublicationUnpromotedEpisodicCounts {
  readonly sessions: number;
  readonly turns: number;
  readonly decisions: number;
  readonly toolCalls: number;
}

/** Complete K-9 publication privacy and boundary audit report. */
export interface PublicationExportAuditReport {
  readonly vaultId: string;
  readonly boundaryPolicy: "K-9-strict";
  readonly scannedSourceCount: number;
  readonly offlineSourceIds: readonly string[];
  readonly includedFileCount: number;
  readonly includedByteCount: number;
  readonly excludedPathCount: number;
  readonly excludedPaths: readonly string[];
  readonly excludedEntries: readonly PublicationExcludedEntry[];
  readonly harnessDatabasePresent: boolean;
  readonly blobsDirPresent: boolean;
  readonly unpromotedEpisodicCounts: PublicationUnpromotedEpisodicCounts;
}

/** Options accepted by `buildPublicationExportManifest`. */
export interface BuildPublicationExportManifestOptions {
  /** Validated `VaultManifest` describing the Vault to export. */
  readonly manifest: VaultManifest;
  /** Directory containing `*.vault.jsonc`. */
  readonly vaultBaseDir: string;
  /** Optional environment overrides (defaults to `process.env`). */
  readonly env?: EnvMap;
  /** Optional explicit path overriding `$KVERIA_STATE_PATH/vault-mounts.json`. */
  readonly mountsFilePath?: string;
  /** Optional subset of `SourceRef.id` values to include in the export. */
  readonly sourceIds?: readonly string[];
  /** Optional custom root resolver replacing `resolveVaultMounts` (useful in unit tests). */
  readonly rootResolver?: (rootUri: string) => string;
  /** Optional extra glob patterns to exclude in addition to K-9 defaults. */
  readonly additionalExcludeGlobs?: readonly string[];
  /** Optional already-open `HarnessDatabase` used strictly read-only for audit counts. */
  readonly harnessDb?: HarnessDatabase;
  /** Whether to include `source-exclude-glob` entries in `excludedEntries` (default `true`). */
  readonly recordGlobExclusions?: boolean;
  /** Clock callback producing ISO-8601 timestamps (defaults to `new Date().toISOString()`). */
  readonly nowIso?: () => string;
}

/** Deterministic pre-export plan and K-9 audit returned by `buildPublicationExportManifest`. */
export interface PublicationExportManifest {
  readonly vaultId: string;
  readonly vaultName: string;
  readonly generatedAt: string;
  readonly boundaryPolicy: "K-9-strict";
  readonly includedEntries: readonly PublicationIncludedEntry[];
  readonly excludedPaths: readonly string[];
  readonly excludedEntries: readonly PublicationExcludedEntry[];
  readonly offlineSourceIds: readonly string[];
  readonly exportedManifest: VaultManifest;
  readonly audit: PublicationExportAuditReport;
}

/** Options accepted by `exportVaultForPublication`. */
export interface ExportVaultForPublicationOptions extends BuildPublicationExportManifestOptions {
  /** Destination directory where the sanitized publication bundle will be written. */
  readonly outputDir: string;
  /** Simulates the export without writing any files to disk (default `false`). */
  readonly dryRun?: boolean;
  /** Allows exporting into a non-empty existing `outputDir` (default `false`). */
  readonly overwrite?: boolean;
  /** Writes a portable, host-path-free `<vaultId>.vault.jsonc` at `<outputDir>` (default `true`). */
  readonly includeManifest?: boolean;
  /** Writes `<outputDir>/publication-audit.json` alongside exported files (default `false`). */
  readonly writeAuditReport?: boolean;
}

/** Outcome returned by `exportVaultForPublication`. */
export interface ExportVaultForPublicationResult extends PublicationExportManifest {
  readonly dryRun: boolean;
  readonly outputDir: string;
  readonly writtenFiles: readonly string[];
  readonly exportedManifestPath?: string;
  readonly auditReportPath?: string;
}

const EPISODIC_LOG_SUFFIXES: readonly string[] = [
  ".episode.json",
  ".episodic.json",
  ".turns.jsonl",
  ".harness.jsonl",
];

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizePosixRelative(rawPath: string): string {
  const unified = rawPath.replace(/\\/g, "/");
  const stripped = unified.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
  return posix.normalize(stripped).normalize("NFC");
}

function isPathInsideRealRoot(
  realRoot: string,
  candidatePath: string,
): boolean {
  const rel = relative(realRoot, candidatePath);
  if (rel === "") {
    return true;
  }
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function sha256HexBuffer(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function writeBytesAtomically(filePath: string, bytes: Buffer | string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    if (typeof bytes === "string") {
      writeFileSync(tempPath, bytes, "utf8");
    } else {
      writeFileSync(tempPath, bytes);
    }
    renameSync(tempPath, filePath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

/**
 * Classifies whether a Vault-relative or storage-relative path belongs to a
 * K-9 machine-private store (`harness.sqlite`, `-wal`, `-shm`, `blobs/`,
 * `vault.sqlite*`, `vault-mounts.json`, `.kveria/`, or unpromoted episodic logs).
 *
 * Complexity: Time `O(S)` in path segment count `S`, Space `O(S)`.
 *
 * @param relativePath Candidate relative POSIX or OS path.
 * @returns Structured `PublicationExclusionReason` if machine-private, or `undefined`.
 */
export function classifyK9MachinePrivatePath(
  relativePath: string,
): PublicationExclusionReason | undefined {
  const normalized = normalizePosixRelative(relativePath);
  if (normalized.length === 0 || normalized === ".") {
    return undefined;
  }

  const segments = normalized.split("/").filter((s) => s.length > 0);
  if (segments.length === 0) {
    return undefined;
  }

  for (const seg of segments) {
    const lowerSeg = seg.toLowerCase();
    if (lowerSeg === "blobs") {
      return "k9-blob-store";
    }
    if (lowerSeg === ".kveria") {
      return "k9-internal-state";
    }
    if (lowerSeg === "episodic-logs" || lowerSeg === "harness-logs") {
      return "k9-unpromoted-episodic-logs";
    }
  }

  const basename = segments[segments.length - 1]!.toLowerCase();
  if (basename === "harness.sqlite" || basename.endsWith(".harness.sqlite")) {
    return "k9-harness-db";
  }
  if (
    basename === "harness.sqlite-wal" ||
    basename.endsWith(".harness.sqlite-wal")
  ) {
    return "k9-harness-wal";
  }
  if (
    basename === "harness.sqlite-shm" ||
    basename.endsWith(".harness.sqlite-shm")
  ) {
    return "k9-harness-shm";
  }
  if (
    basename === "harness.sqlite-journal" ||
    basename.endsWith(".harness.sqlite-journal")
  ) {
    return "k9-harness-journal";
  }
  if (
    basename === "vault.sqlite" ||
    basename === "vault.sqlite-wal" ||
    basename === "vault.sqlite-shm" ||
    basename === "vault.sqlite-journal"
  ) {
    return "k9-vault-db";
  }
  if (basename === "vault-mounts.json") {
    return "k9-local-mounts";
  }
  for (const suffix of EPISODIC_LOG_SUFFIXES) {
    if (basename.endsWith(suffix)) {
      return "k9-unpromoted-episodic-logs";
    }
  }

  return undefined;
}

function addExcludedEntry(
  map: Map<string, PublicationExcludedEntry>,
  entry: PublicationExcludedEntry,
): void {
  const key = `${entry.sourceRefId ?? ""}\0${entry.path}\0${entry.reason}`;
  const existing = map.get(key);
  if (
    existing === undefined ||
    (!existing.existedOnDisk && entry.existedOnDisk)
  ) {
    map.set(key, entry);
  }
}

function readUnpromotedEpisodicCounts(
  harnessDb: HarnessDatabase | undefined,
): PublicationUnpromotedEpisodicCounts {
  if (harnessDb === undefined) {
    return { sessions: 0, turns: 0, decisions: 0, toolCalls: 0 };
  }
  const countTable = (tableName: string): number => {
    const exists = harnessDb.adapter
      .prepare<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .get(tableName);
    if (exists === undefined) {
      return 0;
    }
    const row = harnessDb.adapter
      .prepare<{ total: number }>(`SELECT COUNT(*) AS total FROM ${tableName}`)
      .get();
    return row === undefined ? 0 : Number(row.total);
  };

  return {
    sessions: countTable("sessions"),
    turns: countTable("turns"),
    decisions: countTable("decisions"),
    toolCalls: countTable("tool_calls"),
  };
}

function auditStorageBoundaries(
  vaultId: string,
  env: EnvMap,
  mountsFilePath: string | undefined,
  vaultBaseDir: string,
  excludedMap: Map<string, PublicationExcludedEntry>,
): {
  readonly harnessDatabasePresent: boolean;
  readonly blobsDirPresent: boolean;
} {
  const harnessPaths = resolveHarnessStoragePaths(vaultId, env);
  const vaultStorage = resolveVaultStoragePaths(vaultId, env);
  const resolvedMountsFile = mountsFilePath ?? resolveVaultMountsFilePath(env);

  const harnessDbExists = existsSync(harnessPaths.harnessDatabaseFile);
  const harnessWalExists = existsSync(
    `${harnessPaths.harnessDatabaseFile}-wal`,
  );
  const harnessShmExists = existsSync(
    `${harnessPaths.harnessDatabaseFile}-shm`,
  );
  const harnessJournalExists = existsSync(
    `${harnessPaths.harnessDatabaseFile}-journal`,
  );
  const blobsDirExists = existsSync(harnessPaths.blobsDir);

  addExcludedEntry(excludedMap, {
    path: "harness.sqlite",
    reason: "k9-harness-db",
    existedOnDisk: harnessDbExists,
  });
  addExcludedEntry(excludedMap, {
    path: "harness.sqlite-wal",
    reason: "k9-harness-wal",
    existedOnDisk: harnessWalExists,
  });
  addExcludedEntry(excludedMap, {
    path: "harness.sqlite-shm",
    reason: "k9-harness-shm",
    existedOnDisk: harnessShmExists,
  });
  if (harnessJournalExists) {
    addExcludedEntry(excludedMap, {
      path: "harness.sqlite-journal",
      reason: "k9-harness-journal",
      existedOnDisk: true,
    });
  }

  addExcludedEntry(excludedMap, {
    path: "blobs/",
    reason: "k9-blob-store",
    existedOnDisk: blobsDirExists,
  });
  addExcludedEntry(excludedMap, {
    path: K9_UNPROMOTED_EPISODIC_BOUNDARY_PATH,
    reason: "k9-unpromoted-episodic-logs",
    existedOnDisk: harnessDbExists,
  });

  if (existsSync(vaultStorage.databaseFile)) {
    addExcludedEntry(excludedMap, {
      path: "vault.sqlite",
      reason: "k9-vault-db",
      existedOnDisk: true,
    });
  }
  if (existsSync(`${vaultStorage.databaseFile}-wal`)) {
    addExcludedEntry(excludedMap, {
      path: "vault.sqlite-wal",
      reason: "k9-vault-db",
      existedOnDisk: true,
    });
  }
  if (existsSync(`${vaultStorage.databaseFile}-shm`)) {
    addExcludedEntry(excludedMap, {
      path: "vault.sqlite-shm",
      reason: "k9-vault-db",
      existedOnDisk: true,
    });
  }
  if (existsSync(resolvedMountsFile)) {
    addExcludedEntry(excludedMap, {
      path: "vault-mounts.json",
      reason: "k9-local-mounts",
      existedOnDisk: true,
    });
  }

  // Also detect any machine-private artifacts misplaced directly under vaultBaseDir.
  if (existsSync(vaultBaseDir)) {
    let baseEntries: Dirent[];
    try {
      baseEntries = readdirSync(vaultBaseDir, { withFileTypes: true });
    } catch {
      baseEntries = [];
    }
    for (const entry of baseEntries) {
      const k9Reason = classifyK9MachinePrivatePath(entry.name);
      if (k9Reason !== undefined) {
        const displayPath = entry.isDirectory() ? `${entry.name}/` : entry.name;
        addExcludedEntry(excludedMap, {
          path: displayPath,
          reason: k9Reason,
          existedOnDisk: true,
        });
      }
    }
  }

  return {
    harnessDatabasePresent: harnessDbExists,
    blobsDirPresent: blobsDirExists,
  };
}

function scanSourceForPublication(input: {
  readonly source: SourceRef;
  readonly rootDir: string;
  readonly additionalExcludeGlobs: readonly string[];
  readonly recordGlobExclusions: boolean;
  readonly excludedMap: Map<string, PublicationExcludedEntry>;
  readonly included: PublicationIncludedEntry[];
}): void {
  let rootStats: Stats;
  let rootRealDir: string;
  try {
    rootStats = lstatSync(input.rootDir);
    if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
      if (rootStats.isSymbolicLink()) {
        addExcludedEntry(input.excludedMap, {
          path: `${input.source.id}/`,
          sourceRefId: input.source.id,
          reason: "symlink-rejected",
          existedOnDisk: true,
        });
      }
      return;
    }
    rootRealDir = realpathSync(input.rootDir);
  } catch {
    return;
  }

  const visitedRealDirs = new Set<string>([rootRealDir]);
  const pendingDirs: string[] = [input.rootDir];

  while (pendingDirs.length > 0) {
    const currentDir = pendingDirs.pop()!;
    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => compareStrings(a.name, b.name));

    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);
      const relPath = normalizePosixRelative(relative(input.rootDir, fullPath));

      let entryStats: Stats;
      let realTarget: string;
      try {
        entryStats = lstatSync(fullPath);
        if (entryStats.isSymbolicLink()) {
          addExcludedEntry(input.excludedMap, {
            path: relPath,
            sourceRefId: input.source.id,
            reason: "symlink-rejected",
            existedOnDisk: true,
          });
          continue;
        }
        realTarget = realpathSync(fullPath);
      } catch {
        continue;
      }

      if (!isPathInsideRealRoot(rootRealDir, realTarget)) {
        addExcludedEntry(input.excludedMap, {
          path: relPath,
          sourceRefId: input.source.id,
          reason: "symlink-rejected",
          existedOnDisk: true,
        });
        continue;
      }

      const k9Reason = classifyK9MachinePrivatePath(relPath);
      if (k9Reason !== undefined) {
        addExcludedEntry(input.excludedMap, {
          path: entryStats.isDirectory() ? `${relPath}/` : relPath,
          sourceRefId: input.source.id,
          reason: k9Reason,
          existedOnDisk: true,
        });
        continue;
      }

      if (entryStats.isDirectory()) {
        if (!visitedRealDirs.has(realTarget)) {
          visitedRealDirs.add(realTarget);
          pendingDirs.push(fullPath);
        }
        continue;
      }

      if (!entryStats.isFile()) {
        continue;
      }

      if (
        input.additionalExcludeGlobs.some((glob) =>
          matchesVaultGlob(relPath, glob),
        )
      ) {
        if (input.recordGlobExclusions) {
          addExcludedEntry(input.excludedMap, {
            path: relPath,
            sourceRefId: input.source.id,
            reason: "additional-exclude-glob",
            existedOnDisk: true,
          });
        }
        continue;
      }

      if (
        !shouldIncludeVaultPath(
          relPath,
          input.source.includeGlobs,
          input.source.excludeGlobs,
        )
      ) {
        if (input.recordGlobExclusions) {
          const matchedSourceExclude = input.source.excludeGlobs.some((glob) =>
            matchesVaultGlob(relPath, glob),
          );
          addExcludedEntry(input.excludedMap, {
            path: relPath,
            sourceRefId: input.source.id,
            reason: matchedSourceExclude
              ? "source-exclude-glob"
              : "not-matched-by-include-globs",
            existedOnDisk: true,
          });
        }
        continue;
      }

      let rawBytes: Buffer;
      try {
        rawBytes = readFileSync(realTarget);
      } catch {
        continue;
      }

      input.included.push({
        sourceRefId: input.source.id,
        relativePath: relPath,
        exportRelativePath: `sources/${input.source.id}/${relPath}`,
        absoluteSourcePath: realTarget,
        byteSize: entryStats.size,
        contentSha256: sha256HexBuffer(rawBytes),
      });
    }
  }
}

function buildSanitizedExportManifest(
  manifest: VaultManifest,
  exportedSourceIds: ReadonlySet<string>,
): VaultManifest {
  return {
    ...manifest,
    name: redactSecretsAndPaths(manifest.name),
    sources: manifest.sources
      .filter((src) => exportedSourceIds.has(src.id))
      .map((src) => ({
        ...src,
        label: redactSecretsAndPaths(src.label),
        rootUri: `./sources/${src.id}`,
      })),
  };
}

/**
 * Builds a deterministic K-9 publication export manifest and privacy audit
 * report for a Vault without modifying disk state.
 *
 * Guarantees that `harness.sqlite`, `harness.sqlite-wal`, `harness.sqlite-shm`,
 * `blobs/`, `vault.sqlite*`, `vault-mounts.json`, and unpromoted episodic
 * session/turn logs are strictly excluded by default (`excludedPaths` and
 * `excludedEntries`), while explicitly promoted Markdown notes inside Vault
 * `SourceRef` folders participate normally.
 *
 * Complexity: Time `O(F * B + F log F)` in scanned files `F` and bytes `B`;
 * Space `O(F + E)` where `E` is excluded entries.
 *
 * @param options Vault manifest, base directory, optional source filter, and audit options.
 * @returns Deterministic `PublicationExportManifest` with included entries and K-9 audit report.
 * @throws {Error} If a requested `sourceIds` filter references an undeclared `SourceRef.id`.
 */
export function buildPublicationExportManifest(
  options: BuildPublicationExportManifestOptions,
): PublicationExportManifest {
  const env = options.env ?? process.env;
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const additionalExcludeGlobs = options.additionalExcludeGlobs ?? [];
  const recordGlobExclusions = options.recordGlobExclusions ?? true;
  const generatedAt = nowIso();

  let selectedSources: readonly SourceRef[] = options.manifest.sources;
  if (options.sourceIds !== undefined && options.sourceIds.length > 0) {
    const requested = new Set<string>();
    for (const rawId of options.sourceIds) {
      const id = rawId.trim();
      if (id.length === 0) {
        throw new Error("sourceIds entries must be non-empty.");
      }
      if (!options.manifest.sources.some((src) => src.id === id)) {
        throw new Error(
          `SourceRef "${id}" is not declared in Vault "${options.manifest.id}".`,
        );
      }
      requested.add(id);
    }
    selectedSources = options.manifest.sources.filter((src) =>
      requested.has(src.id),
    );
  }

  const excludedMap = new Map<string, PublicationExcludedEntry>();
  const storageAudit = auditStorageBoundaries(
    options.manifest.id,
    env,
    options.mountsFilePath,
    options.vaultBaseDir,
    excludedMap,
  );
  const unpromotedEpisodicCounts = readUnpromotedEpisodicCounts(
    options.harnessDb,
  );

  const mountLookup =
    options.rootResolver === undefined
      ? new Map(
          resolveVaultMounts({
            manifest: options.manifest,
            vaultBaseDir: options.vaultBaseDir,
            env,
            mountsFilePath: options.mountsFilePath,
          }).sources.map((item) => [item.sourceRefId, item] as const),
        )
      : undefined;

  const includedEntries: PublicationIncludedEntry[] = [];
  const offlineSourceIds: string[] = [];
  const exportedSourceIds = new Set<string>();

  for (const source of selectedSources) {
    let resolvedRoot: string | undefined;
    if (options.rootResolver !== undefined) {
      resolvedRoot = options.rootResolver(source.rootUri);
    } else {
      const mount = mountLookup?.get(source.id);
      if (mount?.state === "resolved" && mount.resolvedPath !== undefined) {
        resolvedRoot = mount.resolvedPath;
      }
    }

    if (resolvedRoot === undefined || !existsSync(resolvedRoot)) {
      offlineSourceIds.push(source.id);
      continue;
    }

    exportedSourceIds.add(source.id);
    scanSourceForPublication({
      source,
      rootDir: resolvedRoot,
      additionalExcludeGlobs,
      recordGlobExclusions,
      excludedMap,
      included: includedEntries,
    });
  }

  includedEntries.sort((a, b) =>
    compareStrings(a.exportRelativePath, b.exportRelativePath),
  );

  const excludedEntries = [...excludedMap.values()].sort((a, b) => {
    const byPath = compareStrings(a.path, b.path);
    if (byPath !== 0) {
      return byPath;
    }
    return compareStrings(a.sourceRefId ?? "", b.sourceRefId ?? "");
  });

  const excludedPathSet = new Set<string>();
  for (const entry of excludedEntries) {
    excludedPathSet.add(entry.path);
  }
  const excludedPaths = [...excludedPathSet].sort(compareStrings);

  let includedByteCount = 0;
  for (const item of includedEntries) {
    includedByteCount += item.byteSize;
  }

  const exportedManifest = buildSanitizedExportManifest(
    options.manifest,
    exportedSourceIds,
  );

  const audit: PublicationExportAuditReport = {
    vaultId: options.manifest.id,
    boundaryPolicy: "K-9-strict",
    scannedSourceCount: selectedSources.length,
    offlineSourceIds,
    includedFileCount: includedEntries.length,
    includedByteCount,
    excludedPathCount: excludedPaths.length,
    excludedPaths,
    excludedEntries,
    harnessDatabasePresent: storageAudit.harnessDatabasePresent,
    blobsDirPresent: storageAudit.blobsDirPresent,
    unpromotedEpisodicCounts,
  };

  return {
    vaultId: options.manifest.id,
    vaultName: redactSecretsAndPaths(options.manifest.name),
    generatedAt,
    boundaryPolicy: "K-9-strict",
    includedEntries,
    excludedPaths,
    excludedEntries,
    offlineSourceIds,
    exportedManifest,
    audit,
  };
}

function assertOutputDirSafe(
  outputDir: string,
  manifest: PublicationExportManifest,
  vaultBaseDir: string,
  overwrite: boolean,
  dryRun: boolean,
): string {
  const trimmed = outputDir.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    throw new Error("Publication export outputDir must be non-empty.");
  }
  const resolvedOut = resolve(trimmed);
  const resolvedBase = resolve(vaultBaseDir);

  if (
    resolvedOut === resolvedBase ||
    resolvedOut.startsWith(`${resolvedBase}${sep}`)
  ) {
    throw new Error(
      `Publication export outputDir must not reside inside vaultBaseDir: ${resolvedOut}`,
    );
  }

  const sourceRoots = new Set<string>();
  for (const item of manifest.includedEntries) {
    const suffixDepth = item.relativePath.split("/").length;
    let cursor = item.absoluteSourcePath;
    for (let i = 0; i < suffixDepth; i += 1) {
      cursor = dirname(cursor);
    }
    sourceRoots.add(cursor);
  }
  for (const sourceRoot of sourceRoots) {
    if (
      resolvedOut === sourceRoot ||
      resolvedOut.startsWith(`${sourceRoot}${sep}`)
    ) {
      throw new Error(
        `Publication export outputDir must not reside inside an active SourceRef root: ${resolvedOut}`,
      );
    }
  }

  if (existsSync(resolvedOut)) {
    const stat = lstatSync(resolvedOut);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(
        `Publication export outputDir must be a non-symlink directory: ${resolvedOut}`,
      );
    }
    const realOut = realpathSync(resolvedOut);
    if (!dryRun && !overwrite && readdirSync(realOut).length > 0) {
      throw new Error(
        `Publication export outputDir is non-empty (pass overwrite: true to export into it): ${realOut}`,
      );
    }
    return realOut;
  }

  return resolvedOut;
}

/**
 * Exports a K-9 publication-safe bundle of a Vault's `SourceRef` documents to
 * `options.outputDir` (unless `dryRun: true`), strictly excluding
 * `harness.sqlite`, `harness.sqlite-wal`, `harness.sqlite-shm`, `blobs/`,
 * `vault.sqlite*`, `vault-mounts.json`, and unpromoted episodic session/turn
 * logs while including explicitly promoted Markdown notes.
 *
 * Complexity: Time `O(F * B + F log F)` in exported files `F` and bytes `B`;
 * Space `O(F + E)`.
 *
 * @param options Publication export destination, manifest, and K-9 filtering options.
 * @returns Export manifest, K-9 audit report, and list of written files.
 * @throws {Error} On invalid/unsafe `outputDir`, non-empty destination without `overwrite`, or invalid `sourceIds`.
 */
export function exportVaultForPublication(
  options: ExportVaultForPublicationOptions,
): ExportVaultForPublicationResult {
  const dryRun = options.dryRun ?? false;
  const overwrite = options.overwrite ?? false;
  const includeManifest = options.includeManifest ?? true;
  const writeAuditReport = options.writeAuditReport ?? false;

  const plan = buildPublicationExportManifest(options);
  const safeOutputDir = assertOutputDirSafe(
    options.outputDir,
    plan,
    options.vaultBaseDir,
    overwrite,
    dryRun,
  );

  if (dryRun) {
    return {
      ...plan,
      dryRun: true,
      outputDir: safeOutputDir,
      writtenFiles: [],
    };
  }

  mkdirSync(safeOutputDir, { recursive: true });
  const realOutputDir = realpathSync(safeOutputDir);
  const writtenFiles: string[] = [];

  for (const entry of plan.includedEntries) {
    const destPath = resolve(realOutputDir, entry.exportRelativePath);
    if (!isPathInsideRealRoot(realOutputDir, destPath)) {
      throw new Error(
        `Exported entry escapes outputDir: ${entry.exportRelativePath}`,
      );
    }
    const bytes = readFileSync(entry.absoluteSourcePath);
    writeBytesAtomically(destPath, bytes);
    writtenFiles.push(entry.exportRelativePath);
  }

  let exportedManifestPath: string | undefined;
  if (includeManifest) {
    const manifestRel = `${plan.vaultId}.vault.jsonc`;
    const manifestDest = resolve(realOutputDir, manifestRel);
    writeBytesAtomically(
      manifestDest,
      `${JSON.stringify(plan.exportedManifest, null, 2)}\n`,
    );
    exportedManifestPath = manifestDest;
    writtenFiles.push(manifestRel);
  }

  let auditReportPath: string | undefined;
  if (writeAuditReport) {
    const auditRel = "publication-audit.json";
    const auditDest = resolve(realOutputDir, auditRel);
    writeBytesAtomically(auditDest, `${JSON.stringify(plan.audit, null, 2)}\n`);
    auditReportPath = auditDest;
    writtenFiles.push(auditRel);
  }

  return {
    ...plan,
    dryRun: false,
    outputDir: realOutputDir,
    writtenFiles,
    exportedManifestPath,
    auditReportPath,
  };
}
