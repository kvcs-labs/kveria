import {
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from "node:fs";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  DEFAULT_VAULT_GREP_MAX_MATCHES,
  MAX_VAULT_GREP_CONTEXT_LINES,
  MAX_VAULT_GREP_MAX_MATCHES,
  compareVaultGrepMatches,
  fuzzyMatchItems,
  grepSingleDocumentText,
  resolveKveriaPaths,
  shouldIncludeSourceFile,
  validateSafeRegexPattern,
  type EnvMap,
  type SourceRef,
  type VaultGrepMatch,
  type VaultGrepMode,
  type VaultGrepResult,
  type VaultManifest,
} from "@kveria/core";
import { resolveVaultMounts } from "@kveria/storage";

/** Maximum file size in bytes (4 MiB) scanned by `grepVaultSources`. */
export const MAX_GREP_FILE_BYTES = 4 * 1024 * 1024;

/** Default maximum results returned by `fuzzyFindVaultFiles`. */
export const DEFAULT_FUZZY_FILE_RESULTS = 50;

/** Hard maximum results returned by `fuzzyFindVaultFiles`. */
export const MAX_FUZZY_FILE_RESULTS = 500;

const BINARY_SNIFF_BYTES = 8192;

const KNOWN_BINARY_EXTENSIONS = new Set<string>([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".avif",
  ".bmp",
  ".ico",
  ".pdf",
  ".cbz",
  ".cbr",
  ".zip",
  ".gz",
  ".tar",
  ".7z",
  ".xz",
  ".wasm",
  ".sqlite",
  ".db",
  ".kvpkg",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".mp3",
  ".mp4",
  ".wav",
  ".ogg",
  ".webm",
]);

/** Disk candidate entry discovered inside an online `SourceRef` root. */
export interface VaultSourceFileEntry {
  readonly sourceRefId: string;
  readonly docPath: string;
  readonly relativePath: string;
  readonly realRoot: string;
}

/** Single ranked fuzzy file match returned by `fuzzyFindVaultFiles`. */
export interface FuzzyVaultFileMatch {
  readonly sourceRefId: string;
  readonly docPath: string;
  readonly relativePath: string;
  readonly score: number;
  readonly positions: readonly number[];
}

/** Result returned by `fuzzyFindVaultFiles`. */
export interface FuzzyFindVaultFilesResult {
  readonly matches: readonly FuzzyVaultFileMatch[];
  readonly totalCandidates: number;
  readonly truncated: boolean;
  readonly skippedUnavailableSources?: readonly string[];
}

/** Options accepted by `grepVaultSources`. */
export interface GrepVaultSourcesOptions {
  readonly manifest: VaultManifest;
  readonly pattern: string;
  readonly mode?: VaultGrepMode;
  readonly caseSensitive?: boolean;
  readonly wholeWord?: boolean;
  readonly sourceId?: string;
  readonly includeGlobs?: readonly string[];
  readonly excludeGlobs?: readonly string[];
  readonly allowedSourceRefIds?: readonly string[];
  readonly maxMatches?: number;
  readonly offset?: number;
  readonly contextLines?: number;
  readonly env?: EnvMap;
  readonly vaultBaseDir?: string;
  readonly mountsFilePath?: string;
  readonly rootResolver?: (rootUri: string) => string;
}

/** Options accepted by `fuzzyFindVaultFiles`. */
export interface FuzzyFindVaultFilesOptions {
  readonly manifest: VaultManifest;
  readonly query: string;
  readonly sourceId?: string;
  readonly allowedSourceRefIds?: readonly string[];
  readonly maxResults?: number;
  readonly env?: EnvMap;
  readonly vaultBaseDir?: string;
  readonly mountsFilePath?: string;
  readonly rootResolver?: (rootUri: string) => string;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isInsideRealRoot(realRoot: string, targetPath: string): boolean {
  const rel = relative(realRoot, targetPath);
  if (rel === "") {
    return true;
  }
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function isSensitiveSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  return (
    lower === ".git" ||
    lower === ".ssh" ||
    lower === ".env" ||
    lower.startsWith(".env.") ||
    lower === "node_modules" ||
    lower.startsWith("vault.sqlite") ||
    lower.endsWith(".sqlite") ||
    lower.includes(".sqlite-") ||
    lower.endsWith(".pem") ||
    lower.endsWith(".key")
  );
}

/**
 * Resolves a `SourceRef.rootUri` supporting `$HOME`, `$KVERIA_VAULT_PATH`,
 * `$KVERIA_CONFIG_PATH`, `$KVERIA_DATA_PATH`, `file://`, and filesystem paths.
 *
 * @param rootUri Raw `SourceRef.rootUri`.
 * @param env Environment variable overrides.
 * @returns Resolved absolute directory path.
 * @throws {Error} If `rootUri` is empty or `$HOME` is unresolvable.
 */
export function resolveGrepSourceRootUri(
  rootUri: string,
  env: EnvMap = process.env,
): string {
  const trimmed = rootUri.trim();
  if (trimmed.length === 0) {
    throw new Error("SourceRef rootUri must be non-empty.");
  }

  if (
    trimmed === "$HOME" ||
    trimmed.startsWith("$HOME/") ||
    trimmed.startsWith("$HOME\\")
  ) {
    const homeDir =
      env.HOME !== undefined && env.HOME.trim().length > 0
        ? env.HOME.trim()
        : env.USERPROFILE !== undefined && env.USERPROFILE.trim().length > 0
          ? env.USERPROFILE.trim()
          : undefined;
    if (homeDir === undefined) {
      throw new Error(
        "Cannot resolve $HOME in SourceRef rootUri: HOME and USERPROFILE are unset.",
      );
    }
    return trimmed === "$HOME"
      ? resolve(homeDir)
      : resolve(homeDir, trimmed.slice("$HOME".length + 1));
  }

  const paths = resolveKveriaPaths(env);
  const envBindings: ReadonlyArray<readonly [string, string]> = [
    ["$KVERIA_VAULT_PATH", paths.defaultVaultsDir],
    ["$KVERIA_CONFIG_PATH", paths.configHome],
    ["$KVERIA_DATA_PATH", paths.dataHome],
  ];

  for (const [token, baseDir] of envBindings) {
    if (trimmed === token) {
      return resolve(baseDir);
    }
    if (trimmed.startsWith(`${token}/`) || trimmed.startsWith(`${token}\\`)) {
      return resolve(baseDir, trimmed.slice(token.length + 1));
    }
  }

  if (trimmed.startsWith("file://")) {
    const parsedUrl = new URL(trimmed);
    const decodedPath = decodeURIComponent(parsedUrl.pathname);
    return process.platform === "win32" && /^\/[a-zA-Z]:\//.test(decodedPath)
      ? decodedPath.slice(1)
      : decodedPath;
  }

  return resolve(trimmed);
}

function selectActiveSources(
  manifest: VaultManifest,
  sourceId: string | undefined,
  allowedSourceRefIds: readonly string[] | undefined,
): readonly SourceRef[] {
  return [...manifest.sources]
    .filter((src) => {
      if (sourceId !== undefined && src.id !== sourceId) {
        return false;
      }
      if (
        allowedSourceRefIds !== undefined &&
        !allowedSourceRefIds.includes(src.id)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => compareStrings(a.id, b.id));
}

function walkSourceDirectory(
  sourceRef: SourceRef,
  realRoot: string,
  currentDir: string,
  visitedRealDirs: Set<string>,
  out: VaultSourceFileEntry[],
): void {
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort(
    (a, b) => compareStrings(a.name, b.name),
  );

  for (const entry of entries) {
    if (isSensitiveSegment(entry.name)) {
      continue;
    }

    const candidatePath = join(currentDir, entry.name);
    let realTarget: string;
    try {
      lstatSync(candidatePath);
      realTarget = realpathSync(candidatePath);
    } catch {
      continue;
    }

    if (!isInsideRealRoot(realRoot, realTarget)) {
      continue;
    }

    const realRel = relative(realRoot, realTarget).replace(/\\/g, "/");
    if (
      realRel
        .split("/")
        .some((seg) => seg.length > 0 && isSensitiveSegment(seg))
    ) {
      continue;
    }

    let targetStat: ReturnType<typeof lstatSync>;
    try {
      targetStat = lstatSync(realTarget);
    } catch {
      continue;
    }

    if (targetStat.isDirectory()) {
      if (visitedRealDirs.has(realTarget)) {
        continue;
      }
      visitedRealDirs.add(realTarget);
      walkSourceDirectory(
        sourceRef,
        realRoot,
        realTarget,
        visitedRealDirs,
        out,
      );
      continue;
    }

    if (!targetStat.isFile()) {
      continue;
    }

    const relPosix = relative(realRoot, candidatePath).replace(/\\/g, "/");
    if (
      !shouldIncludeSourceFile(
        relPosix,
        sourceRef.includeGlobs,
        sourceRef.excludeGlobs,
      )
    ) {
      continue;
    }

    out.push({
      sourceRefId: sourceRef.id,
      docPath: realTarget,
      relativePath: relPosix,
      realRoot,
    });
  }
}

/** Options accepted by `collectVaultSourceFiles`. */
export interface CollectVaultSourceFilesOptions {
  readonly sourceId?: string;
  readonly allowedSourceRefIds?: readonly string[];
  readonly env?: EnvMap;
  readonly vaultBaseDir?: string;
  readonly mountsFilePath?: string;
  readonly rootResolver?: (rootUri: string) => string;
}

/** Confined files and unavailable `SourceRef` IDs discovered during source collection. */
export interface CollectedVaultSourceFilesDiagnostics {
  readonly files: readonly VaultSourceFileEntry[];
  readonly skippedUnavailableSources: readonly string[];
}

/**
 * Collects confined, non-sensitive regular files across online `SourceRef`
 * roots alongside any `unmapped` / `missing_on_disk` / symlinked unavailable
 * `SourceRef` IDs (excluding `offline_on_device` intentional partial mounts).
 *
 * @param manifest Active Vault manifest.
 * @param options Optional `sourceId`, `allowedSourceRefIds`, `env`, `vaultBaseDir`, `mountsFilePath`, and `rootResolver`.
 * @returns Deterministically sorted files and unavailable `SourceRef` IDs.
 */
export function collectVaultSourceFilesWithDiagnostics(
  manifest: VaultManifest,
  options: CollectVaultSourceFilesOptions = {},
): CollectedVaultSourceFilesDiagnostics {
  const sources = selectActiveSources(
    manifest,
    options.sourceId,
    options.allowedSourceRefIds,
  );
  const mountById =
    options.rootResolver === undefined && options.vaultBaseDir !== undefined
      ? new Map(
          resolveVaultMounts({
            manifest: { ...manifest, sources },
            vaultBaseDir: options.vaultBaseDir,
            env: options.env,
            mountsFilePath: options.mountsFilePath,
          }).sources.map((item) => [item.sourceRefId, item] as const),
        )
      : undefined;
  const files: VaultSourceFileEntry[] = [];
  const skippedUnavailableSources: string[] = [];

  for (const sourceRef of sources) {
    let resolvedRoot: string;
    if (options.rootResolver !== undefined) {
      resolvedRoot = options.rootResolver(sourceRef.rootUri);
    } else if (mountById !== undefined) {
      const mount = mountById.get(sourceRef.id);
      if (mount?.state === "offline_on_device") {
        // Intentional partial mount on this device: skip quietly.
        continue;
      }
      if (mount?.state !== "resolved" || mount.resolvedPath === undefined) {
        skippedUnavailableSources.push(sourceRef.id);
        continue;
      }
      resolvedRoot = mount.resolvedPath;
    } else {
      resolvedRoot = resolveGrepSourceRootUri(sourceRef.rootUri, options.env);
    }

    if (!existsSync(resolvedRoot)) {
      skippedUnavailableSources.push(sourceRef.id);
      continue;
    }

    let rootStat: ReturnType<typeof lstatSync>;
    try {
      rootStat = lstatSync(resolvedRoot);
    } catch {
      skippedUnavailableSources.push(sourceRef.id);
      continue;
    }
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      skippedUnavailableSources.push(sourceRef.id);
      continue;
    }

    const realRoot = realpathSync(resolvedRoot);
    const visitedRealDirs = new Set<string>([realRoot]);
    walkSourceDirectory(sourceRef, realRoot, realRoot, visitedRealDirs, files);
  }

  files.sort((a, b) => {
    const bySource = compareStrings(a.sourceRefId, b.sourceRefId);
    if (bySource !== 0) {
      return bySource;
    }
    return compareStrings(a.relativePath, b.relativePath);
  });
  skippedUnavailableSources.sort(compareStrings);

  return { files, skippedUnavailableSources };
}

/**
 * Collects confined, non-sensitive regular files across online `SourceRef`
 * roots in deterministic lexicographical order. When `vaultBaseDir` is
 * supplied without a custom `rootResolver`, resolves `./...` relative paths
 * and honors `$KVERIA_STATE_PATH/vault-mounts.json` overrides and
 * `offline_on_device` exclusions.
 *
 * @param manifest Active Vault manifest.
 * @param options Optional `sourceId`, `allowedSourceRefIds`, `env`, `vaultBaseDir`, `mountsFilePath`, and `rootResolver`.
 * @returns Deterministically sorted list of confined source files.
 */
export function collectVaultSourceFiles(
  manifest: VaultManifest,
  options: CollectVaultSourceFilesOptions = {},
): readonly VaultSourceFileEntry[] {
  return collectVaultSourceFilesWithDiagnostics(manifest, options).files;
}

function readExactFileFd(fd: number, totalBytes: number): Buffer {
  const buf = Buffer.allocUnsafe(totalBytes);
  let offset = 0;
  while (offset < totalBytes) {
    const read = readSync(fd, buf, offset, totalBytes - offset, offset);
    if (read <= 0) {
      return buf.subarray(0, offset);
    }
    offset += read;
  }
  return buf;
}

function isLikelyBinaryBuffer(buf: Buffer, extension: string): boolean {
  if (KNOWN_BINARY_EXTENSIONS.has(extension.toLowerCase())) {
    return true;
  }
  const sniffLen = Math.min(buf.length, BINARY_SNIFF_BYTES);
  for (let i = 0; i < sniffLen; i += 1) {
    if (buf[i] === 0) {
      return true;
    }
  }
  return false;
}

/**
 * Searches online Vault `SourceRef` directories on disk using literal or
 * ReDoS-safe regex matching. Enforces `O_NOFOLLOW`, `realpathSync` root
 * containment, binary file skipping, sensitive file skipping, and a 4 MiB per-file limit.
 *
 * Complexity: Time `O(TotalBytes + M log M)` across searchable text files, Space `O(FileBytes + M)`.
 *
 * @param options Vault manifest, search pattern, mode, ACL scope, and bounds.
 * @returns Deterministically sorted matches and search statistics.
 * @throws {Error} If pattern is empty, regex is unsafe/invalid, or `maxMatches` is invalid.
 */
export function grepVaultSources(
  options: GrepVaultSourcesOptions,
): VaultGrepResult {
  const mode: VaultGrepMode = options.mode ?? "literal";
  const caseSensitive = options.caseSensitive ?? false;
  const wholeWord = options.wholeWord ?? false;
  const includeGlobs = (options.includeGlobs ?? [])
    .map((g) => g.trim())
    .filter((g) => g.length > 0);
  const excludeGlobs = (options.excludeGlobs ?? [])
    .map((g) => g.trim())
    .filter((g) => g.length > 0);

  if (options.pattern.length === 0) {
    throw new Error("Search pattern must be non-empty.");
  }
  if (mode === "regex") {
    validateSafeRegexPattern(options.pattern);
  }

  const maxMatches =
    options.maxMatches === undefined
      ? DEFAULT_VAULT_GREP_MAX_MATCHES
      : options.maxMatches;
  if (!Number.isInteger(maxMatches) || maxMatches <= 0) {
    throw new Error(
      `maxMatches must be a positive integer; received ${String(maxMatches)}.`,
    );
  }
  const effectiveMax = Math.min(maxMatches, MAX_VAULT_GREP_MAX_MATCHES);

  const effectiveOffset = options.offset === undefined ? 0 : options.offset;
  if (!Number.isInteger(effectiveOffset) || effectiveOffset < 0) {
    throw new Error(
      `offset must be a non-negative integer; received ${String(effectiveOffset)}.`,
    );
  }

  const rawContext =
    options.contextLines === undefined ? 0 : options.contextLines;
  if (!Number.isInteger(rawContext) || rawContext < 0) {
    throw new Error(
      `contextLines must be a non-negative integer; received ${String(rawContext)}.`,
    );
  }
  const effectiveContextLines = Math.min(
    rawContext,
    MAX_VAULT_GREP_CONTEXT_LINES,
  );
  const collectBudget = effectiveOffset + effectiveMax;

  const { files: candidates, skippedUnavailableSources } =
    collectVaultSourceFilesWithDiagnostics(options.manifest, {
      sourceId: options.sourceId,
      allowedSourceRefIds: options.allowedSourceRefIds,
      env: options.env,
      vaultBaseDir: options.vaultBaseDir,
      mountsFilePath: options.mountsFilePath,
      rootResolver: options.rootResolver,
    });

  const matches: VaultGrepMatch[] = [];
  let totalMatches = 0;
  let searchedFiles = 0;
  let skippedBinaryFiles = 0;
  let skippedOversizeFiles = 0;

  for (const file of candidates) {
    if (
      (includeGlobs.length > 0 || excludeGlobs.length > 0) &&
      !shouldIncludeSourceFile(file.relativePath, includeGlobs, excludeGlobs)
    ) {
      continue;
    }
    const ext = extname(file.relativePath);
    if (KNOWN_BINARY_EXTENSIONS.has(ext.toLowerCase())) {
      skippedBinaryFiles += 1;
      continue;
    }

    let realTarget: string;
    try {
      realTarget = realpathSync(file.docPath);
    } catch {
      continue;
    }
    if (!isInsideRealRoot(file.realRoot, realTarget)) {
      continue;
    }

    let fd: number;
    try {
      fd = openSync(
        realTarget,
        fsConstants.O_RDONLY | fsConstants.O_NONBLOCK | fsConstants.O_NOFOLLOW,
      );
    } catch {
      continue;
    }

    try {
      const fileStat = fstatSync(fd);
      if (!fileStat.isFile()) {
        continue;
      }
      if (fileStat.size > MAX_GREP_FILE_BYTES) {
        skippedOversizeFiles += 1;
        continue;
      }

      const rawBuf =
        fileStat.size === 0
          ? Buffer.alloc(0)
          : readExactFileFd(fd, fileStat.size);
      if (isLikelyBinaryBuffer(rawBuf, ext)) {
        skippedBinaryFiles += 1;
        continue;
      }

      searchedFiles += 1;
      const decodedText = rawBuf.toString("utf8");
      const remaining = Math.max(0, collectBudget - matches.length);
      const docRes = grepSingleDocumentText(
        {
          sourceRefId: file.sourceRefId,
          docPath: realTarget,
          relativePath: file.relativePath,
          text: decodedText,
        },
        {
          pattern: options.pattern,
          mode,
          caseSensitive,
          wholeWord,
          maxMatches: effectiveMax,
          contextLines: effectiveContextLines,
        },
        remaining,
      );
      totalMatches += docRes.totalInDoc;
      for (const hit of docRes.matches) {
        matches.push(hit);
      }
    } finally {
      closeSync(fd);
    }
  }

  matches.sort(compareVaultGrepMatches);
  const capped = matches.slice(effectiveOffset, effectiveOffset + effectiveMax);
  const hasMore = effectiveOffset + capped.length < totalMatches;

  return {
    matches: capped,
    totalMatches,
    truncated: hasMore,
    offset: effectiveOffset,
    hasMore,
    searchedFiles,
    skippedBinaryFiles,
    skippedOversizeFiles,
    skippedUnavailableSources,
  };
}

/**
 * Fuzzy-finds confined files across online Vault `SourceRef` directories using
 * `fzf` extended matching over source-relative POSIX paths.
 *
 * @param options Vault manifest, query string, optional `sourceId` / ACL filter, and `maxResults`.
 * @returns Ranked fuzzy file matches with UTF-16 character highlight positions.
 * @throws {Error} If `maxResults` is not a positive integer.
 */
export function fuzzyFindVaultFiles(
  options: FuzzyFindVaultFilesOptions,
): FuzzyFindVaultFilesResult {
  const rawMax = options.maxResults ?? DEFAULT_FUZZY_FILE_RESULTS;
  if (!Number.isInteger(rawMax) || rawMax <= 0) {
    throw new Error(
      `maxResults must be a positive integer; received ${String(rawMax)}.`,
    );
  }
  const effectiveMax = Math.min(rawMax, MAX_FUZZY_FILE_RESULTS);

  const { files: candidates, skippedUnavailableSources } =
    collectVaultSourceFilesWithDiagnostics(options.manifest, {
      sourceId: options.sourceId,
      allowedSourceRefIds: options.allowedSourceRefIds,
      env: options.env,
      vaultBaseDir: options.vaultBaseDir,
      mountsFilePath: options.mountsFilePath,
      rootResolver: options.rootResolver,
    });

  const ranked = fuzzyMatchItems(candidates, options.query, {
    selector: (item) => item.relativePath,
    limit: effectiveMax,
    extended: true,
    casing: "smart-case",
  });

  return {
    matches: ranked.map((entry) => ({
      sourceRefId: entry.item.sourceRefId,
      docPath: entry.item.docPath,
      relativePath: entry.item.relativePath,
      score: entry.score,
      positions: entry.positions,
    })),
    totalCandidates: candidates.length,
    truncated:
      options.query.trim().length === 0
        ? candidates.length > effectiveMax
        : ranked.length >= effectiveMax && candidates.length > effectiveMax,
    skippedUnavailableSources,
  };
}
