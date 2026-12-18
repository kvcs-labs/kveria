import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  type Stats,
} from "node:fs";
import { isAbsolute, join, posix, relative, sep, extname } from "node:path";
import {
  classifyL1Eligibility,
  computeQuoteHash,
  getSourceRefRespectGitignore,
  type EnvMap,
  matchesVaultGlob,
  normalizeVaultRelativePath,
  shouldIncludeVaultPath,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import type { GraphOp, KvcsVaultLedger, SourceSpan } from "../kvcs/ledger.ts";
import type {
  DocLocatorRecord,
  DocMediaKind,
  SourceChunkInput,
  VaultDatabase,
} from "../storage/vault-database.ts";
import {
  discoverAnnotationSidecars,
  type DiscoverAnnotationSidecarsResult,
  resolveVaultAnnotationsDir,
  type SkippedAnnotationSidecar,
} from "./annotations.ts";
import { resolveVaultMounts, resolveVaultSourceMount } from "./mounts.ts";
import {
  HEAVY_EXCLUDED_DIR_NAMES,
  isPathIgnoredByGitignore,
  parseGitignoreRules,
  type GitignoreRule,
} from "./watcher.ts";

/** Stable fingerprint metadata tracked for a single document inside a Vault. */
export interface FileFingerprint {
  readonly docId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly canonicalPath: string;
  readonly contentSha256: string;
  readonly byteSize: number;
  readonly mtimeMs: number;
  readonly osFileId: string | null;
  readonly chunkHashes: readonly string[];
}

/** Normalized filesystem entry produced by scanning an online `SourceRef` root. */
export interface ScannedFileEntry {
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly contentSha256: string;
  readonly byteSize: number;
  readonly mtimeMs: number;
  readonly osFileId: string | null;
  readonly mediaKind: DocMediaKind;
  readonly chunkHashes: readonly string[];
  readonly chunks?: readonly SourceChunkInput[];
  readonly textContent?: string;
}

/** Snapshot result of scanning one `SourceRef` root directory. */
export interface SourceScanResult {
  readonly sourceRefId: string;
  readonly rootDir: string;
  readonly online: boolean;
  readonly files: readonly ScannedFileEntry[];
}

/** Raw filesystem watcher event before burst coalescing. */
export interface FilesystemWatchEvent {
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly kind: "add" | "change" | "unlink" | "rename";
  readonly timestampMs: number;
  readonly osFileId?: string | null;
}

/** Coalesced filesystem event after merging rapid atomic-save bursts. */
export interface CoalescedFilesystemEvent {
  readonly sourceRefId: string;
  readonly canonicalPath: string;
  readonly action: "modified" | "added" | "removed";
  readonly osFileId: string | null;
  readonly firstTimestampMs: number;
  readonly lastTimestampMs: number;
}

/** Reconciliation outcome classification for a tracked or discovered file. */
export type ReconcileActionKind =
  | "unchanged"
  | "added"
  | "edited"
  | "relocated"
  | "moved-and-edited"
  | "source-offline"
  | "missing-pending"
  | "retracted"
  | "restored";

/** Per-document change record emitted by `reconcileVault`. */
export interface ReconcileChangeItem {
  readonly action: ReconcileActionKind;
  readonly docId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly previousSourceRefId?: string;
  readonly previousRelativePath?: string;
  readonly changedChunkIndices?: readonly number[];
  readonly skippedChunkCount: number;
  readonly llmExtractionNeeded: boolean;
  readonly kvcsCommitId?: string;
}

/** Aggregate counters summarizing a `reconcileVault` execution. */
export interface ReconcileSummary {
  readonly unchangedCount: number;
  readonly addedCount: number;
  readonly editedCount: number;
  readonly relocatedCount: number;
  readonly movedAndEditedCount: number;
  readonly sourceOfflineCount: number;
  readonly missingPendingCount: number;
  readonly retractedCount: number;
  readonly restoredCount: number;
  readonly skippedChunkTotal: number;
  readonly kvcsCommitsAppended: number;
  readonly llmCallsSavedByRelocation: number;
}

/** Caller-supplied `(oldPath, newPath)` rename or move hint for `O(1)` targeted reconciliation. */
export interface RenameMoveHint {
  /** SourceRef ID where the document previously resided. */
  readonly oldSourceRefId: string;
  /** Previous relative path inside `oldSourceRefId`. */
  readonly oldRelativePath: string;
  /** Destination SourceRef ID where the document now resides. */
  readonly newSourceRefId: string;
  /** New relative path inside `newSourceRefId`. */
  readonly newRelativePath: string;
  /** Optional caller-observed SHA-256 hex digest to verify before applying. */
  readonly expectedSha256?: string;
}

/** Reason why a `RenameMoveHint` fell back instead of applying as an `O(1)` targeted relocation. */
export type TargetedHintFallbackReason =
  | "invalid-path"
  | "locator-not-found"
  | "source-not-found"
  | "source-offline"
  | "symlink-rejected"
  | "scope-violation"
  | "excluded-by-glob"
  | "target-missing"
  | "target-not-file"
  | "content-sha256-mismatch"
  | "path-conflict";

/** Per-hint diagnostic outcome produced by `reconcileTargetedRenameOrMove` and hint-aware `reconcileVault`. */
export interface TargetedHintOutcome {
  readonly hint: RenameMoveHint;
  readonly status: "relocated" | "unchanged" | "fallback";
  readonly docId?: string;
  readonly fallbackReason?: TargetedHintFallbackReason;
  readonly observedSha256?: string;
  readonly expectedSha256?: string;
}

/** Configuration options accepted by `reconcileVault`. */
export interface ReconcileVaultOptions {
  readonly manifest: VaultManifest;
  readonly database: VaultDatabase;
  readonly ledger?: KvcsVaultLedger;
  readonly rootResolver?: (rootUri: string) => string;
  readonly vaultBaseDir?: string;
  readonly annotationsDir?: string;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly scannedSources?: Readonly<Record<string, SourceScanResult>>;
  readonly renameMoveHints?: readonly RenameMoveHint[];
  readonly targetedHintsOnly?: boolean;
  readonly dryRun?: boolean;
  readonly confirmMissing?: boolean;
  readonly jaccardThreshold?: number;
  readonly caseInsensitive?: boolean;
  readonly nowIso?: () => string;
  readonly idGenerator?: () => string;
}

/** Grounded K-5 evidence span returned by a plugin ingestor hook. */
export interface PluginIngestorSpanInput {
  readonly sourceId: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly quoteHash: string;
  readonly excerpt: string;
  readonly tags: readonly string[];
}

/** Async hook invoked by `reconcileVaultWithPlugins` to ingest non-core files via active plugins. */
export type ReconcilePluginIngestorHook = (input: {
  readonly vaultId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly extension: string;
  readonly mediaType: string;
  readonly mediaKind: DocMediaKind;
  readonly rawBytes: Uint8Array;
  readonly textContent?: string;
}) =>
  | Promise<readonly PluginIngestorSpanInput[] | undefined>
  | readonly PluginIngestorSpanInput[]
  | undefined;

/** Options accepted by `reconcileVaultWithPlugins`. */
export interface ReconcileVaultWithPluginsOptions extends ReconcileVaultOptions {
  readonly pluginIngestor?: ReconcilePluginIngestorHook;
  readonly shouldIngestFile?: (input: {
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly extension: string;
    readonly mediaType: string;
    readonly mediaKind: DocMediaKind;
  }) => boolean;
}

/** Options accepted by `reconcileTargetedRenameOrMove`. */
export interface ReconcileTargetedRenameOrMoveOptions {
  readonly manifest: VaultManifest;
  readonly database: VaultDatabase;
  readonly hints: readonly RenameMoveHint[];
  readonly ledger?: KvcsVaultLedger;
  readonly rootResolver?: (rootUri: string) => string;
  readonly vaultBaseDir?: string;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly dryRun?: boolean;
  readonly fallbackToFullReconcile?: boolean;
  readonly nowIso?: () => string;
  readonly idGenerator?: () => string;
}

/** Summary of portable JSONC visual annotation sidecar indexing during reconciliation. */
export interface ReconcileAnnotationsReport {
  readonly annotationsDir: string;
  readonly sidecarsDiscovered: number;
  readonly anchorsIndexed: number;
  readonly skippedFiles: readonly SkippedAnnotationSidecar[];
}

/** Complete deterministic report returned by `reconcileVault`. */
export interface ReconcileVaultResult {
  readonly vaultId: string;
  readonly dryRun: boolean;
  readonly offlineSourceIds: readonly string[];
  readonly changes: readonly ReconcileChangeItem[];
  readonly summary: ReconcileSummary;
  readonly annotations?: ReconcileAnnotationsReport;
  readonly targetedFastPathUsed?: boolean;
  readonly targetedHintOutcomes?: readonly TargetedHintOutcome[];
}

/** Result returned by `reconcileTargetedRenameOrMove`. */
export interface ReconcileTargetedRenameOrMoveResult extends ReconcileVaultResult {
  readonly targeted: boolean;
  readonly hintsApplied: number;
  readonly hintsFallbackCount: number;
  readonly fallbackTriggered: boolean;
  readonly fullReconcileFallbackRan: boolean;
  readonly hintOutcomes: readonly TargetedHintOutcome[];
}

const DEFAULT_CHUNK_MAX_CHARS = 1000;
const DEFAULT_COALESCE_WINDOW_MS = 400;
const DEFAULT_JACCARD_THRESHOLD = 0.55;

const TEXT_EXTENSIONS = new Set<string>([
  ".md",
  ".markdown",
  ".txt",
  ".json",
  ".jsonc",
  ".yaml",
  ".yml",
  ".toml",
  ".csv",
  ".tsv",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".py",
  ".rs",
  ".go",
  ".c",
  ".cc",
  ".cpp",
  ".cxx",
  ".h",
  ".hpp",
]);

const IMAGE_EXTENSIONS = new Set<string>([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".avif",
  ".svg",
  ".bmp",
]);

const PDF_EXTENSIONS = new Set<string>([".pdf"]);
const COMIC_EXTENSIONS = new Set<string>([".cbz", ".cbr"]);

function sha256HexBuffer(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function toPosixRelativePath(rawPath: string): string {
  const unified = rawPath.replace(/\\/g, "/");
  const stripped = unified.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
  return posix.normalize(stripped);
}

function normalizeCanonicalPath(relativePath: string): string {
  return toPosixRelativePath(relativePath).normalize("NFC");
}

function posixParentDir(canonicalPath: string): string {
  const idx = canonicalPath.lastIndexOf("/");
  return idx === -1 ? "" : canonicalPath.slice(0, idx);
}

function buildPathMatchKey(
  sourceRefId: string,
  canonicalPath: string,
  caseInsensitive: boolean,
): string {
  const normalized = caseInsensitive
    ? canonicalPath.toLowerCase()
    : canonicalPath;
  return `${sourceRefId}\0${normalized}`;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildDeterministicTextChunks(
  chunkPrefix: string,
  textContent: string,
  maxChars: number = DEFAULT_CHUNK_MAX_CHARS,
): readonly SourceChunkInput[] {
  if (textContent.length === 0) {
    return [];
  }

  const chunks: SourceChunkInput[] = [];
  const minSplitOffset = Math.floor(maxChars * 0.5);
  let start = 0;
  let chunkIndex = 0;

  while (start < textContent.length) {
    let end = Math.min(start + maxChars, textContent.length);

    if (end < textContent.length) {
      const windowSlice = textContent.slice(start, end);
      const doubleNewlineOffset = windowSlice.lastIndexOf("\n\n");
      if (doubleNewlineOffset >= minSplitOffset) {
        end = start + doubleNewlineOffset + 2;
      } else {
        const newlineOffset = windowSlice.lastIndexOf("\n");
        if (newlineOffset >= minSplitOffset) {
          end = start + newlineOffset + 1;
        } else {
          // Avoid splitting a UTF-16 surrogate pair across chunk boundaries.
          const lastCode = textContent.charCodeAt(end - 1);
          if (lastCode >= 0xd800 && lastCode <= 0xdbff && end > start + 1) {
            end -= 1;
          }
        }
      }
    }

    const content = textContent.slice(start, end);
    const quoteSha256 = sha256HexBuffer(content);
    chunks.push({
      chunkId: `${chunkPrefix}#${chunkIndex}`,
      chunkIndex,
      startOffset: start,
      endOffset: end,
      quoteSha256,
      content,
    });

    start = end;
    chunkIndex += 1;
  }

  return chunks;
}

function computeChunkDiff(
  previousHashes: readonly string[],
  nextHashes: readonly string[],
): {
  readonly changedChunkIndices: readonly number[];
  readonly skippedChunkCount: number;
} {
  const remainingCounts = new Map<string, number>();
  for (const hash of previousHashes) {
    remainingCounts.set(hash, (remainingCounts.get(hash) ?? 0) + 1);
  }

  const changedChunkIndices: number[] = [];
  let skippedChunkCount = 0;

  for (let i = 0; i < nextHashes.length; i += 1) {
    const hash = nextHashes[i]!;
    const available = remainingCounts.get(hash) ?? 0;
    if (available > 0) {
      remainingCounts.set(hash, available - 1);
      skippedChunkCount += 1;
    } else {
      changedChunkIndices.push(i);
    }
  }

  return { changedChunkIndices, skippedChunkCount };
}

function buildOsFileId(stats: Stats): string | null {
  if (typeof stats.dev !== "number" || typeof stats.ino !== "number") {
    return null;
  }
  return `${String(stats.dev)}:${String(stats.ino)}`;
}

/**
 * Classifies a file's broad `DocMediaKind` from its relative path extension.
 *
 * @param relativePath Relative POSIX or OS path of the document.
 * @returns Classified `DocMediaKind` (`"text"`, `"image"`, `"pdf"`, `"comic"`, or `"other"`).
 */
export function classifyMediaKind(relativePath: string): DocMediaKind {
  const normalized = toPosixRelativePath(relativePath);
  const dotIdx = normalized.lastIndexOf(".");
  const slashIdx = normalized.lastIndexOf("/");
  if (dotIdx === -1 || dotIdx < slashIdx) {
    return "other";
  }
  const ext = normalized.slice(dotIdx).toLowerCase();
  if (TEXT_EXTENSIONS.has(ext)) {
    return "text";
  }
  if (IMAGE_EXTENSIONS.has(ext)) {
    return "image";
  }
  if (PDF_EXTENSIONS.has(ext)) {
    return "pdf";
  }
  if (COMIC_EXTENSIONS.has(ext)) {
    return "comic";
  }
  return "other";
}

/**
 * Computes the Jaccard similarity coefficient (`|A ∩ B| / |A ∪ B|`) over two
 * collections of chunk SHA-256 hashes. Returns `0` when both sets are empty.
 *
 * Complexity: Time `O(|a| + |b|)`, Space `O(|a| + |b|)`.
 *
 * @param a First chunk hash sequence.
 * @param b Second chunk hash sequence.
 * @returns Similarity score in `[0, 1]`.
 */
export function computeChunkJaccardSimilarity(
  a: readonly string[],
  b: readonly string[],
): number {
  const setA = new Set<string>(a);
  const setB = new Set<string>(b);
  if (setA.size === 0 && setB.size === 0) {
    return 0;
  }

  let intersectionCount = 0;
  for (const hash of setA) {
    if (setB.has(hash)) {
      intersectionCount += 1;
    }
  }
  const unionCount = setA.size + setB.size - intersectionCount;
  return unionCount === 0 ? 0 : intersectionCount / unionCount;
}

/**
 * Computes the Levenshtein edit distance between two normalized path strings
 * using a rolling 1D dynamic programming vector.
 *
 * Complexity: Time `O(|a| * |b|)`, Space `O(min(|a|, |b|))`.
 *
 * @param a First path string.
 * @param b Second path string.
 * @returns Minimum single-character insertion, deletion, or substitution distance.
 */
export function computePathEditDistance(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  const longer = a.length >= b.length ? a : b;
  const shorter = a.length >= b.length ? b : a;
  if (shorter.length === 0) {
    return longer.length;
  }

  let prev = new Array<number>(shorter.length + 1);
  let curr = new Array<number>(shorter.length + 1);
  for (let j = 0; j <= shorter.length; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= longer.length; i += 1) {
    curr[0] = i;
    const chLonger = longer.charCodeAt(i - 1);
    for (let j = 1; j <= shorter.length; j += 1) {
      const cost = chLonger === shorter.charCodeAt(j - 1) ? 0 : 1;
      const deletion = prev[j]! + 1;
      const insertion = curr[j - 1]! + 1;
      const substitution = prev[j - 1]! + cost;
      curr[j] = Math.min(deletion, insertion, substitution);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  return prev[shorter.length]!;
}

interface EventCoalesceBucket {
  readonly sourceRefId: string;
  canonicalPath: string;
  osFileId: string | null;
  firstTimestampMs: number;
  lastTimestampMs: number;
  readonly kinds: FilesystemWatchEvent["kind"][];
}

function resolveCoalescedAction(
  kinds: readonly FilesystemWatchEvent["kind"][],
): CoalescedFilesystemEvent["action"] {
  let sawUnlink = false;
  let sawAdd = false;
  let sawRename = false;
  let sawChange = false;
  let sawWriteAfterUnlink = false;

  for (const kind of kinds) {
    if (kind === "unlink") {
      sawUnlink = true;
    } else {
      if (kind === "add") {
        sawAdd = true;
      } else if (kind === "rename") {
        sawRename = true;
      } else if (kind === "change") {
        sawChange = true;
      }
      if (sawUnlink) {
        sawWriteAfterUnlink = true;
      }
    }
  }

  const lastKind = kinds[kinds.length - 1];
  if (sawUnlink && sawWriteAfterUnlink) {
    return "modified";
  }
  if (lastKind === "unlink") {
    return "removed";
  }
  if (sawRename || sawChange) {
    return sawAdd && !sawRename && !sawUnlink ? "added" : "modified";
  }
  if (sawAdd) {
    return "added";
  }
  return "modified";
}

/**
 * Coalesces rapid atomic-save watcher bursts (`unlink` followed by `add`,
 * `rename`, or `change`) within `windowMs`, matching by `(sourceRefId,
 * canonicalPath)` or non-null `osFileId`.
 *
 * Complexity: Time `O(N log N + N * B)` where `B` is active buckets inside
 * `windowMs` (typically `O(1)` per path), Space `O(N)`.
 *
 * @param events Raw filesystem watcher events.
 * @param windowMs Burst coalescing window in milliseconds (default `400`).
 * @returns Deterministically ordered coalesced events.
 * @throws {Error} If `windowMs` is negative or non-finite.
 */
export function coalesceFilesystemEvents(
  events: readonly FilesystemWatchEvent[],
  windowMs: number = DEFAULT_COALESCE_WINDOW_MS,
): readonly CoalescedFilesystemEvent[] {
  if (!Number.isFinite(windowMs) || windowMs < 0) {
    throw new Error(
      `coalesceFilesystemEvents windowMs must be a non-negative finite number; received ${String(windowMs)}.`,
    );
  }

  const indexed = events.map((event, index) => ({
    event,
    index,
    canonicalPath: normalizeCanonicalPath(event.relativePath),
    osFileId: event.osFileId ?? null,
  }));

  indexed.sort(
    (a, b) => a.event.timestampMs - b.event.timestampMs || a.index - b.index,
  );

  const buckets: EventCoalesceBucket[] = [];

  for (const item of indexed) {
    const { event, canonicalPath, osFileId } = item;
    let matchedBucket: EventCoalesceBucket | undefined;

    for (let i = buckets.length - 1; i >= 0; i -= 1) {
      const candidate = buckets[i]!;
      if (event.timestampMs - candidate.lastTimestampMs > windowMs) {
        continue;
      }
      if (candidate.sourceRefId !== event.sourceRefId) {
        continue;
      }
      const samePath = candidate.canonicalPath === canonicalPath;
      const sameInode =
        osFileId !== null &&
        candidate.osFileId !== null &&
        candidate.osFileId === osFileId;
      if (samePath || sameInode) {
        matchedBucket = candidate;
        break;
      }
    }

    if (matchedBucket !== undefined) {
      matchedBucket.lastTimestampMs = event.timestampMs;
      matchedBucket.canonicalPath = canonicalPath;
      if (osFileId !== null) {
        matchedBucket.osFileId = osFileId;
      }
      matchedBucket.kinds.push(event.kind);
    } else {
      buckets.push({
        sourceRefId: event.sourceRefId,
        canonicalPath,
        osFileId,
        firstTimestampMs: event.timestampMs,
        lastTimestampMs: event.timestampMs,
        kinds: [event.kind],
      });
    }
  }

  return buckets.map((bucket) => ({
    sourceRefId: bucket.sourceRefId,
    canonicalPath: bucket.canonicalPath,
    action: resolveCoalescedAction(bucket.kinds),
    osFileId: bucket.osFileId,
    firstTimestampMs: bucket.firstTimestampMs,
    lastTimestampMs: bucket.lastTimestampMs,
  }));
}

/**
 * Recursively scans a single `SourceRef` directory root with symlink cycle
 * protection, glob filtering, SHA-256 content hashing, and deterministic text
 * chunking. Returns `{ online: false, files: [] }` when `rootDir` is missing
 * or not a directory.
 *
 * Complexity: Time `O(F * B + F log F)` where `F` is matched files and `B` is
 * total file bytes read/hashed, Space `O(D + F * C)` where `D` is visited real
 * directories and `C` is chunks per file.
 *
 * @param source `SourceRef` declaration providing `id`, `includeGlobs`, and `excludeGlobs`.
 * @param rootDir Resolved local filesystem directory path for `source`.
 * @returns `SourceScanResult` with `online` state and deterministically sorted file entries.
 */
export function scanVaultSourceRoot(
  source: SourceRef,
  rootDir: string,
): SourceScanResult {
  let rootStats: Stats;
  let rootRealDir: string;
  try {
    rootStats = statSync(rootDir);
    if (!rootStats.isDirectory()) {
      return {
        sourceRefId: source.id,
        rootDir,
        online: false,
        files: [],
      };
    }
    rootRealDir = realpathSync(rootDir);
  } catch {
    return {
      sourceRefId: source.id,
      rootDir,
      online: false,
      files: [],
    };
  }

  const respectGitignore = getSourceRefRespectGitignore(source);
  const visitedRealDirs = new Set<string>([rootRealDir]);
  const pendingDirs: string[] = [rootDir];
  const gitignoreRules: GitignoreRule[] = [];
  const files: ScannedFileEntry[] = [];

  while (pendingDirs.length > 0) {
    const currentDir = pendingDirs.shift()!;
    if (respectGitignore) {
      const relCurrentDir =
        currentDir === rootDir
          ? ""
          : normalizeCanonicalPath(relative(rootDir, currentDir));
      const gitignorePath = join(currentDir, ".gitignore");
      try {
        const giStat = lstatSync(gitignorePath);
        if (!giStat.isSymbolicLink() && giStat.isFile()) {
          const giContent = readFileSync(gitignorePath, "utf8");
          gitignoreRules.push(...parseGitignoreRules(giContent, relCurrentDir));
        }
      } catch {
        // Absent or unreadable .gitignore is skipped cleanly.
      }
    }

    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => compareStrings(a.name, b.name));

    for (const entry of entries) {
      if (HEAVY_EXCLUDED_DIR_NAMES.has(entry.name)) {
        continue;
      }

      const fullPath = join(currentDir, entry.name);
      let entryStats: Stats;
      try {
        entryStats = statSync(fullPath);
      } catch {
        continue;
      }

      const relPath = normalizeCanonicalPath(relative(rootDir, fullPath));

      if (entryStats.isDirectory()) {
        if (
          respectGitignore &&
          isPathIgnoredByGitignore(relPath, gitignoreRules, true)
        ) {
          continue;
        }
        let realSubdir: string;
        try {
          realSubdir = realpathSync(fullPath);
        } catch {
          continue;
        }
        if (!visitedRealDirs.has(realSubdir)) {
          visitedRealDirs.add(realSubdir);
          pendingDirs.push(fullPath);
        }
        continue;
      }

      if (!entryStats.isFile()) {
        continue;
      }

      if (
        respectGitignore &&
        isPathIgnoredByGitignore(relPath, gitignoreRules, false)
      ) {
        continue;
      }

      if (
        !shouldIncludeVaultPath(
          relPath,
          source.includeGlobs,
          source.excludeGlobs,
        )
      ) {
        continue;
      }

      let rawBuffer: Buffer;
      try {
        rawBuffer = readFileSync(fullPath);
      } catch {
        continue;
      }

      const contentSha256 = sha256HexBuffer(rawBuffer);
      const mediaKind = classifyMediaKind(relPath);
      const osFileId = buildOsFileId(entryStats);

      if (mediaKind === "text") {
        const textContent = rawBuffer.toString("utf8");
        const chunks = buildDeterministicTextChunks(
          `${source.id}:${relPath}`,
          textContent,
        );
        const chunkHashes = chunks.map((chunk) => chunk.quoteSha256);
        files.push({
          sourceRefId: source.id,
          relativePath: relPath,
          contentSha256,
          byteSize: entryStats.size,
          mtimeMs: entryStats.mtimeMs,
          osFileId,
          mediaKind,
          chunkHashes,
          chunks,
          textContent,
        });
      } else {
        files.push({
          sourceRefId: source.id,
          relativePath: relPath,
          contentSha256,
          byteSize: entryStats.size,
          mtimeMs: entryStats.mtimeMs,
          osFileId,
          mediaKind,
          chunkHashes: [],
        });
      }
    }
  }

  files.sort((a, b) =>
    compareStrings(
      normalizeCanonicalPath(a.relativePath),
      normalizeCanonicalPath(b.relativePath),
    ),
  );

  return {
    sourceRefId: source.id,
    rootDir,
    online: true,
    files,
  };
}

/** Relative path entry collected during case-collision scanning of a `SourceRef` root. */
export interface CollectedSourceRelativePath {
  readonly relativePath: string;
  readonly kind: "file" | "dir";
}

function isPathInsideRealRoot(realRoot: string, targetPath: string): boolean {
  const rel = relative(realRoot, targetPath);
  if (rel === "") {
    return true;
  }
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Lists non-excluded relative POSIX/NFC file and directory paths under `rootDir`
 * with strict `lstatSync` symlink rejection and `realpathSync` root confinement.
 * Used by `kveria doctor --vault` for deterministic case-only collision detection
 * (including empty sibling directories such as `Notes` vs `notes`).
 *
 * Complexity: Time `O(F log F)` in walked entries, Space `O(D + F)`.
 *
 * @param source `SourceRef` declaration providing `excludeGlobs`.
 * @param rootDir Resolved local filesystem directory path for `source`.
 * @returns Deterministically sorted relative path entries, or `[]` when `rootDir` is inaccessible or a symlink.
 */
export function collectVaultSourceRelativePaths(
  source: SourceRef,
  rootDir: string,
): readonly CollectedSourceRelativePath[] {
  let rootStats: Stats;
  let rootRealDir: string;
  try {
    rootStats = lstatSync(rootDir);
    if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
      return [];
    }
    rootRealDir = realpathSync(rootDir);
  } catch {
    return [];
  }

  const visitedRealDirs = new Set<string>([rootRealDir]);
  const pendingDirs: string[] = [rootDir];
  const collected: CollectedSourceRelativePath[] = [];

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
      let entryStats: Stats;
      let realTarget: string;
      try {
        entryStats = lstatSync(fullPath);
        if (entryStats.isSymbolicLink()) {
          continue;
        }
        realTarget = realpathSync(fullPath);
      } catch {
        continue;
      }

      if (!isPathInsideRealRoot(rootRealDir, realTarget)) {
        continue;
      }

      const relPath = normalizeCanonicalPath(relative(rootDir, fullPath));
      if (source.excludeGlobs.some((glob) => matchesVaultGlob(relPath, glob))) {
        continue;
      }

      if (entryStats.isDirectory()) {
        collected.push({ relativePath: relPath, kind: "dir" });
        if (!visitedRealDirs.has(realTarget)) {
          visitedRealDirs.add(realTarget);
          pendingDirs.push(fullPath);
        }
        continue;
      }

      if (entryStats.isFile()) {
        collected.push({ relativePath: relPath, kind: "file" });
      }
    }
  }

  collected.sort((a, b) => {
    const byPath = compareStrings(a.relativePath, b.relativePath);
    return byPath !== 0 ? byPath : compareStrings(a.kind, b.kind);
  });
  return collected;
}

interface CandidateMatchPair {
  readonly fileIdx: number;
  readonly locatorIdx: number;
  readonly osFileIdMatch: number;
  readonly jaccardSimilarity: number;
  readonly localityScore: number;
  readonly editDistance: number;
  readonly mtimeDelta: number;
  readonly docId: string;
  readonly fileSortKey: string;
}

function computeLocalityScore(
  fileSourceRefId: string,
  fileCanonicalPath: string,
  locatorSourceRefId: string,
  locatorCanonicalPath: string,
): number {
  if (fileSourceRefId !== locatorSourceRefId) {
    return 0;
  }
  return posixParentDir(fileCanonicalPath) ===
    posixParentDir(locatorCanonicalPath)
    ? 2
    : 1;
}

function compareCandidatePairs(
  a: CandidateMatchPair,
  b: CandidateMatchPair,
  prioritizeJaccard: boolean,
): number {
  if (a.osFileIdMatch !== b.osFileIdMatch) {
    return b.osFileIdMatch - a.osFileIdMatch;
  }
  if (prioritizeJaccard && a.jaccardSimilarity !== b.jaccardSimilarity) {
    return b.jaccardSimilarity - a.jaccardSimilarity;
  }
  if (a.localityScore !== b.localityScore) {
    return b.localityScore - a.localityScore;
  }
  if (a.editDistance !== b.editDistance) {
    return a.editDistance - b.editDistance;
  }
  if (a.mtimeDelta !== b.mtimeDelta) {
    return a.mtimeDelta - b.mtimeDelta;
  }
  const docCmp = compareStrings(a.docId, b.docId);
  if (docCmp !== 0) {
    return docCmp;
  }
  return compareStrings(a.fileSortKey, b.fileSortKey);
}

function pairBySha256TieBreaker(
  files: readonly ScannedFileEntry[],
  unmatchedFileIndices: Set<number>,
  locators: readonly DocLocatorRecord[],
  unmatchedLocatorIndices: Set<number>,
  caseInsensitive: boolean,
): Array<{ readonly fileIdx: number; readonly locatorIdx: number }> {
  const locatorsBySha = new Map<string, number[]>();
  for (const locIdx of unmatchedLocatorIndices) {
    const loc = locators[locIdx]!;
    const bucket = locatorsBySha.get(loc.contentSha256);
    if (bucket !== undefined) {
      bucket.push(locIdx);
    } else {
      locatorsBySha.set(loc.contentSha256, [locIdx]);
    }
  }

  const candidates: CandidateMatchPair[] = [];
  for (const fileIdx of unmatchedFileIndices) {
    const file = files[fileIdx]!;
    const locIndices = locatorsBySha.get(file.contentSha256);
    if (locIndices === undefined) {
      continue;
    }
    const fileCanonical = normalizeCanonicalPath(file.relativePath);
    const cmpFilePath = caseInsensitive
      ? fileCanonical.toLowerCase()
      : fileCanonical;

    for (const locIdx of locIndices) {
      const loc = locators[locIdx]!;
      const cmpLocPath = caseInsensitive
        ? loc.canonicalPath.toLowerCase()
        : loc.canonicalPath;
      const osFileIdMatch =
        file.osFileId !== null &&
        loc.osFileId !== null &&
        file.osFileId === loc.osFileId
          ? 1
          : 0;
      candidates.push({
        fileIdx,
        locatorIdx: locIdx,
        osFileIdMatch,
        jaccardSimilarity: 1,
        localityScore: computeLocalityScore(
          file.sourceRefId,
          cmpFilePath,
          loc.sourceRefId,
          cmpLocPath,
        ),
        editDistance: computePathEditDistance(cmpFilePath, cmpLocPath),
        mtimeDelta: Math.abs(file.mtimeMs - loc.mtimeMs),
        docId: loc.docId,
        fileSortKey: `${file.sourceRefId}\0${fileCanonical}`,
      });
    }
  }

  candidates.sort((a, b) => compareCandidatePairs(a, b, false));

  const paired: Array<{
    readonly fileIdx: number;
    readonly locatorIdx: number;
  }> = [];
  for (const cand of candidates) {
    if (
      !unmatchedFileIndices.has(cand.fileIdx) ||
      !unmatchedLocatorIndices.has(cand.locatorIdx)
    ) {
      continue;
    }
    unmatchedFileIndices.delete(cand.fileIdx);
    unmatchedLocatorIndices.delete(cand.locatorIdx);
    paired.push({ fileIdx: cand.fileIdx, locatorIdx: cand.locatorIdx });
  }
  return paired;
}

function pairMoveAndEditCandidates(
  files: readonly ScannedFileEntry[],
  unmatchedFileIndices: Set<number>,
  locators: readonly DocLocatorRecord[],
  unmatchedLocatorIndices: Set<number>,
  jaccardThreshold: number,
  caseInsensitive: boolean,
): Array<{ readonly fileIdx: number; readonly locatorIdx: number }> {
  const candidates: CandidateMatchPair[] = [];

  for (const fileIdx of unmatchedFileIndices) {
    const file = files[fileIdx]!;
    const fileCanonical = normalizeCanonicalPath(file.relativePath);
    const cmpFilePath = caseInsensitive
      ? fileCanonical.toLowerCase()
      : fileCanonical;

    for (const locIdx of unmatchedLocatorIndices) {
      const loc = locators[locIdx]!;
      const osFileIdMatch =
        file.osFileId !== null &&
        loc.osFileId !== null &&
        file.osFileId === loc.osFileId
          ? 1
          : 0;
      const jaccardSimilarity = computeChunkJaccardSimilarity(
        file.chunkHashes,
        loc.chunkHashes,
      );
      if (osFileIdMatch === 0 && jaccardSimilarity < jaccardThreshold) {
        continue;
      }

      const cmpLocPath = caseInsensitive
        ? loc.canonicalPath.toLowerCase()
        : loc.canonicalPath;
      candidates.push({
        fileIdx,
        locatorIdx: locIdx,
        osFileIdMatch,
        jaccardSimilarity,
        localityScore: computeLocalityScore(
          file.sourceRefId,
          cmpFilePath,
          loc.sourceRefId,
          cmpLocPath,
        ),
        editDistance: computePathEditDistance(cmpFilePath, cmpLocPath),
        mtimeDelta: Math.abs(file.mtimeMs - loc.mtimeMs),
        docId: loc.docId,
        fileSortKey: `${file.sourceRefId}\0${fileCanonical}`,
      });
    }
  }

  candidates.sort((a, b) => compareCandidatePairs(a, b, true));

  const paired: Array<{
    readonly fileIdx: number;
    readonly locatorIdx: number;
  }> = [];
  for (const cand of candidates) {
    if (
      !unmatchedFileIndices.has(cand.fileIdx) ||
      !unmatchedLocatorIndices.has(cand.locatorIdx)
    ) {
      continue;
    }
    unmatchedFileIndices.delete(cand.fileIdx);
    unmatchedLocatorIndices.delete(cand.locatorIdx);
    paired.push({ fileIdx: cand.fileIdx, locatorIdx: cand.locatorIdx });
  }
  return paired;
}

function toDocChunks(
  docId: string,
  scannedChunks: readonly SourceChunkInput[] | undefined,
  commitSeq: number,
  createdAt: string,
): readonly SourceChunkInput[] {
  if (scannedChunks === undefined || scannedChunks.length === 0) {
    return [];
  }
  return scannedChunks.map((chunk) => ({
    ...chunk,
    chunkId: `${docId}#${chunk.chunkIndex}`,
    commitSeq,
    createdAt,
  }));
}

interface DocumentVersionLookup {
  readonly registeredCount: number;
  readonly activeVersion: string | null;
}

function inspectLedgerDocVersions(
  ledger: KvcsVaultLedger | undefined,
  docId: string,
  cachedVersions: Record<string, readonly Record<string, unknown>[]>,
  cachedDocuments: Record<string, Record<string, unknown>>,
): DocumentVersionLookup {
  if (ledger === undefined) {
    return { registeredCount: 0, activeVersion: null };
  }
  const versions = cachedVersions[docId] ?? [];
  const activeRecord = cachedDocuments[docId];
  if (
    activeRecord !== undefined &&
    typeof activeRecord.version === "string" &&
    activeRecord.version.length > 0
  ) {
    return {
      registeredCount: versions.length,
      activeVersion: activeRecord.version,
    };
  }
  for (let i = versions.length - 1; i >= 0; i -= 1) {
    const ver = versions[i]!;
    if (ver.retracted !== true && typeof ver.version === "string") {
      return {
        registeredCount: versions.length,
        activeVersion: ver.version,
      };
    }
  }
  return {
    registeredCount: versions.length,
    activeVersion: null,
  };
}

function resolveRelocationEvidenceSpan(
  database: VaultDatabase,
  docId: string,
  canonicalPath: string,
  file: ScannedFileEntry,
): SourceSpan {
  const existingChunk = database.adapter
    .prepare<{ chunk_id: string; content: string; quote_sha256: string }>(
      `SELECT chunk_id, content, quote_sha256
       FROM source_chunks
       WHERE doc_id = ?
       ORDER BY chunk_index ASC
       LIMIT 1`,
    )
    .get(docId);

  if (existingChunk !== undefined && existingChunk.content.length > 0) {
    return {
      doc_id: docId,
      block_id: existingChunk.chunk_id,
      char_start: 0,
      char_end: existingChunk.content.length,
      quote_sha256: sha256HexBuffer(existingChunk.content),
      quote: existingChunk.content,
    };
  }

  const scannedFirstChunk = file.chunks?.[0];
  if (scannedFirstChunk !== undefined && scannedFirstChunk.content.length > 0) {
    return {
      doc_id: docId,
      block_id: `${docId}#${scannedFirstChunk.chunkIndex}`,
      char_start: 0,
      char_end: scannedFirstChunk.content.length,
      quote_sha256: scannedFirstChunk.quoteSha256,
      quote: scannedFirstChunk.content,
    };
  }

  return {
    doc_id: docId,
    block_id: `locator:${docId}`,
    char_start: 0,
    char_end: canonicalPath.length,
    quote_sha256: sha256HexBuffer(canonicalPath),
    quote: canonicalPath,
  };
}

interface PlannedLocatorUpdate {
  readonly record: DocLocatorRecord;
  readonly replaceChunks?: readonly SourceChunkInput[];
  readonly changeIndex: number;
  readonly emitsKvcsOps: boolean;
}

function summarizeReconcileChanges(
  changes: readonly ReconcileChangeItem[],
  kvcsCommitsAppended: number,
): ReconcileSummary {
  let unchangedCount = 0;
  let addedCount = 0;
  let editedCount = 0;
  let relocatedCount = 0;
  let movedAndEditedCount = 0;
  let sourceOfflineCount = 0;
  let missingPendingCount = 0;
  let retractedCount = 0;
  let restoredCount = 0;
  let skippedChunkTotal = 0;
  let llmCallsSavedByRelocation = 0;

  for (const change of changes) {
    skippedChunkTotal += change.skippedChunkCount;
    switch (change.action) {
      case "unchanged":
        unchangedCount += 1;
        break;
      case "added":
        addedCount += 1;
        break;
      case "edited":
        editedCount += 1;
        break;
      case "relocated":
        relocatedCount += 1;
        llmCallsSavedByRelocation += 1;
        break;
      case "moved-and-edited":
        movedAndEditedCount += 1;
        break;
      case "source-offline":
        sourceOfflineCount += 1;
        break;
      case "missing-pending":
        missingPendingCount += 1;
        break;
      case "retracted":
        retractedCount += 1;
        break;
      case "restored":
        restoredCount += 1;
        break;
    }
  }

  return {
    unchangedCount,
    addedCount,
    editedCount,
    relocatedCount,
    movedAndEditedCount,
    sourceOfflineCount,
    missingPendingCount,
    retractedCount,
    restoredCount,
    skippedChunkTotal,
    kvcsCommitsAppended,
    llmCallsSavedByRelocation,
  };
}

function appendRelocationKvcsOpsForLocator(params: {
  readonly database: VaultDatabase;
  readonly ledger: KvcsVaultLedger;
  readonly loc: DocLocatorRecord;
  readonly targetCanonicalPath: string;
  readonly targetContentSha256: string;
  readonly firstScannedChunk?: SourceChunkInput;
  readonly nextCommitSeq: number;
  readonly effectiveDate: string;
  readonly cachedVersions: Record<string, readonly Record<string, unknown>[]>;
  readonly cachedDocuments: Record<string, Record<string, unknown>>;
  readonly kvcsOps: GraphOp[];
  readonly pushKvcsOp: (op: Omit<GraphOp, "op_order">) => void;
}): void {
  const {
    database,
    ledger,
    loc,
    targetCanonicalPath,
    targetContentSha256,
    firstScannedChunk,
    nextCommitSeq,
    effectiveDate,
    cachedVersions,
    cachedDocuments,
    kvcsOps,
    pushKvcsOp,
  } = params;

  const versionInfo = inspectLedgerDocVersions(
    ledger,
    loc.docId,
    cachedVersions,
    cachedDocuments,
  );
  let fromVersion = versionInfo.activeVersion;
  let nextNum = versionInfo.registeredCount + 1;
  if (fromVersion === null) {
    fromVersion = `v${nextNum}`;
    nextNum += 1;
    pushKvcsOp({
      op_id: `op:c${nextCommitSeq}:reg-prior:${loc.docId}`,
      op_kind: "REGISTER_DOCUMENT",
      scope_id: "scope:main",
      target_id: loc.docId,
      payload: {
        doc_id: loc.docId,
        version: fromVersion,
        effective_from: effectiveDate,
        content_sha256: loc.contentSha256,
      },
    });
  }
  const toVersion = `v${nextNum}`;
  const evidenceSpan = resolveRelocationEvidenceSpan(
    database,
    loc.docId,
    targetCanonicalPath,
    {
      sourceRefId: loc.sourceRefId,
      relativePath: targetCanonicalPath,
      contentSha256: targetContentSha256,
      byteSize: loc.byteSize,
      mtimeMs: loc.mtimeMs,
      osFileId: loc.osFileId,
      mediaKind: loc.mediaKind,
      chunkHashes: loc.chunkHashes,
      ...(firstScannedChunk !== undefined
        ? { chunks: [firstScannedChunk] }
        : {}),
    },
  );
  const nameId = `name:${loc.docId}:c${nextCommitSeq}:${kvcsOps.length}`;

  pushKvcsOp({
    op_id: `op:c${nextCommitSeq}:reg-reloc:${loc.docId}`,
    op_kind: "REGISTER_DOCUMENT",
    scope_id: "scope:main",
    target_id: loc.docId,
    payload: {
      doc_id: loc.docId,
      version: toVersion,
      effective_from: effectiveDate,
      content_sha256: targetContentSha256,
    },
  });
  pushKvcsOp({
    op_id: `op:c${nextCommitSeq}:sup-reloc:${loc.docId}`,
    op_kind: "SUPERSEDE_DOCUMENT",
    scope_id: "scope:main",
    target_id: loc.docId,
    payload: {
      doc_id: loc.docId,
      from_version: fromVersion,
      to_version: toVersion,
      reason: "relocated",
      effective_from: effectiveDate,
    },
  });
  pushKvcsOp({
    op_id: `op:c${nextCommitSeq}:name-reloc:${loc.docId}`,
    op_kind: "ADD_NAME",
    scope_id: "scope:main",
    target_id: nameId,
    payload: {
      name_id: nameId,
      entity_id: `ent:${loc.docId}`,
      display_text: targetCanonicalPath,
      name_kind: "alias",
    },
    evidence: evidenceSpan,
  });
}

function hasSymlinkComponentBetween(
  rootDir: string,
  targetPath: string,
): boolean {
  const rel = relative(rootDir, targetPath);
  if (rel.length === 0) {
    return false;
  }
  const segments = rel.split(/[\\/]+/).filter((seg) => seg.length > 0);
  let cursor = rootDir;
  for (const seg of segments) {
    cursor = join(cursor, seg);
    if (!existsSync(cursor)) {
      return false;
    }
    if (lstatSync(cursor).isSymbolicLink()) {
      return true;
    }
  }
  return false;
}

interface ResolvedTargetedRoot {
  readonly ok: boolean;
  readonly rootDir?: string;
  readonly rootRealDir?: string;
  readonly reason?: TargetedHintFallbackReason;
}

interface InspectedTargetedFile {
  readonly contentSha256: string;
  readonly byteSize: number;
  readonly mtimeMs: number;
  readonly osFileId: string | null;
  readonly mediaKind: DocMediaKind;
}

function resolveTargetedSourceRoot(
  source: SourceRef,
  options: {
    readonly manifest: VaultManifest;
    readonly rootResolver?: (rootUri: string) => string;
    readonly vaultBaseDir?: string;
    readonly env?: EnvMap;
    readonly mountsFilePath?: string;
  },
): ResolvedTargetedRoot {
  let rootDir: string | undefined;
  if (options.rootResolver !== undefined) {
    rootDir = options.rootResolver(source.rootUri);
  } else if (options.vaultBaseDir !== undefined) {
    const mount = resolveVaultSourceMount(
      source,
      options.manifest.id,
      options.vaultBaseDir,
      {
        env: options.env,
        mountsFilePath: options.mountsFilePath,
      },
    );
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      return { ok: false, reason: "source-offline" };
    }
    rootDir = mount.resolvedPath;
  } else {
    rootDir = source.rootUri;
  }

  if (rootDir.trim().length === 0 || !existsSync(rootDir)) {
    return { ok: false, reason: "source-offline" };
  }

  try {
    const rootStats = lstatSync(rootDir);
    if (rootStats.isSymbolicLink()) {
      return { ok: false, reason: "symlink-rejected" };
    }
    if (!rootStats.isDirectory()) {
      return { ok: false, reason: "source-offline" };
    }
    const rootRealDir = realpathSync(rootDir);
    return { ok: true, rootDir, rootRealDir };
  } catch {
    return { ok: false, reason: "source-offline" };
  }
}

function inspectTargetedFileOnDisk(
  source: SourceRef,
  resolvedRoot: ResolvedTargetedRoot,
  canonicalPath: string,
):
  | { readonly ok: true; readonly file: InspectedTargetedFile }
  | { readonly ok: false; readonly reason: TargetedHintFallbackReason } {
  if (!resolvedRoot.ok || !resolvedRoot.rootDir || !resolvedRoot.rootRealDir) {
    return { ok: false, reason: resolvedRoot.reason ?? "source-offline" };
  }
  if (
    !shouldIncludeVaultPath(
      canonicalPath,
      source.includeGlobs,
      source.excludeGlobs,
    )
  ) {
    return { ok: false, reason: "excluded-by-glob" };
  }

  const targetPath = join(resolvedRoot.rootDir, canonicalPath);
  if (!existsSync(targetPath)) {
    return { ok: false, reason: "target-missing" };
  }

  try {
    const linkStats = lstatSync(targetPath);
    if (
      linkStats.isSymbolicLink() ||
      hasSymlinkComponentBetween(resolvedRoot.rootDir, targetPath)
    ) {
      return { ok: false, reason: "symlink-rejected" };
    }
    const realTarget = realpathSync(targetPath);
    if (!isPathInsideRealRoot(resolvedRoot.rootRealDir, realTarget)) {
      return { ok: false, reason: "scope-violation" };
    }
    const fileStats = statSync(realTarget);
    if (!fileStats.isFile()) {
      return { ok: false, reason: "target-not-file" };
    }
    const rawBuffer = readFileSync(realTarget);
    return {
      ok: true,
      file: {
        contentSha256: sha256HexBuffer(rawBuffer),
        byteSize: fileStats.size,
        mtimeMs: fileStats.mtimeMs,
        osFileId: buildOsFileId(fileStats),
        mediaKind: classifyMediaKind(canonicalPath),
      },
    };
  } catch {
    return { ok: false, reason: "target-missing" };
  }
}

interface TargetedPlanExecution {
  readonly hintOutcomes: TargetedHintOutcome[];
  readonly changes: ReconcileChangeItem[];
  readonly plannedMoves: Array<{
    readonly oldLocator: DocLocatorRecord;
    readonly nextRecord: DocLocatorRecord;
    readonly changeIndex: number;
    readonly targetCanonicalPath: string;
  }>;
  readonly offlineSourceIds: string[];
  readonly hintsApplied: number;
  readonly hintsFallbackCount: number;
}

function planTargetedHints(options: {
  readonly manifest: VaultManifest;
  readonly database: VaultDatabase;
  readonly hints: readonly RenameMoveHint[];
  readonly rootResolver?: (rootUri: string) => string;
  readonly vaultBaseDir?: string;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly now: string;
}): TargetedPlanExecution {
  const sourceById = new Map<string, SourceRef>(
    options.manifest.sources.map((src) => [src.id, src] as const),
  );
  const rootCache = new Map<string, ResolvedTargetedRoot>();
  const offlineSet = new Set<string>();

  const getCachedRoot = (source: SourceRef): ResolvedTargetedRoot => {
    const existing = rootCache.get(source.id);
    if (existing !== undefined) {
      return existing;
    }
    const resolved = resolveTargetedSourceRoot(source, options);
    rootCache.set(source.id, resolved);
    if (!resolved.ok && resolved.reason === "source-offline") {
      offlineSet.add(source.id);
    }
    return resolved;
  };

  interface ValidatedHintCandidate {
    readonly index: number;
    readonly hint: RenameMoveHint;
    readonly oldLocator: DocLocatorRecord;
    readonly newSource: SourceRef;
    readonly newCanonicalPath: string;
    readonly inspected: InspectedTargetedFile;
    readonly isSamePath: boolean;
  }

  const outcomeSlots = new Array<TargetedHintOutcome | undefined>(
    options.hints.length,
  );
  const candidates: ValidatedHintCandidate[] = [];
  const claimedOldDocIds = new Set<string>();
  const claimedDestinations = new Set<string>();

  for (let i = 0; i < options.hints.length; i += 1) {
    const hint = options.hints[i]!;
    const oldSource = sourceById.get(hint.oldSourceRefId);
    const newSource = sourceById.get(hint.newSourceRefId);
    if (oldSource === undefined || newSource === undefined) {
      outcomeSlots[i] = {
        hint,
        status: "fallback",
        fallbackReason: "source-not-found",
      };
      continue;
    }

    let oldCanonical: string;
    let newCanonical: string;
    try {
      oldCanonical = normalizeVaultRelativePath(hint.oldRelativePath, {
        allowRootDot: false,
      });
      newCanonical = normalizeVaultRelativePath(hint.newRelativePath, {
        allowRootDot: false,
      });
    } catch {
      outcomeSlots[i] = {
        hint,
        status: "fallback",
        fallbackReason: "invalid-path",
      };
      continue;
    }

    const oldLocator = options.database.getActiveLocatorByPath(
      hint.oldSourceRefId,
      oldCanonical,
    );
    if (oldLocator === undefined) {
      outcomeSlots[i] = {
        hint,
        status: "fallback",
        fallbackReason: "locator-not-found",
      };
      continue;
    }

    if (claimedOldDocIds.has(oldLocator.docId)) {
      outcomeSlots[i] = {
        hint,
        status: "fallback",
        docId: oldLocator.docId,
        fallbackReason: "path-conflict",
      };
      continue;
    }

    const destKey = `${newSource.id}\0${newCanonical}`;
    if (claimedDestinations.has(destKey)) {
      outcomeSlots[i] = {
        hint,
        status: "fallback",
        docId: oldLocator.docId,
        fallbackReason: "path-conflict",
      };
      continue;
    }

    const resolvedRoot = getCachedRoot(newSource);
    const inspected = inspectTargetedFileOnDisk(
      newSource,
      resolvedRoot,
      newCanonical,
    );
    if (!inspected.ok) {
      outcomeSlots[i] = {
        hint,
        status: "fallback",
        docId: oldLocator.docId,
        fallbackReason: inspected.reason,
      };
      continue;
    }

    if (
      inspected.file.contentSha256 !== oldLocator.contentSha256 ||
      (hint.expectedSha256 !== undefined &&
        inspected.file.contentSha256 !== hint.expectedSha256)
    ) {
      outcomeSlots[i] = {
        hint,
        status: "fallback",
        docId: oldLocator.docId,
        fallbackReason: "content-sha256-mismatch",
        observedSha256: inspected.file.contentSha256,
        expectedSha256: hint.expectedSha256 ?? oldLocator.contentSha256,
      };
      continue;
    }

    claimedOldDocIds.add(oldLocator.docId);
    claimedDestinations.add(destKey);
    candidates.push({
      index: i,
      hint,
      oldLocator,
      newSource,
      newCanonicalPath: newCanonical,
      inspected: inspected.file,
      isSamePath:
        hint.oldSourceRefId === newSource.id &&
        oldLocator.canonicalPath === newCanonical,
    });
  }

  // Fixed-point pruning: iteratively drop any candidate whose destination is occupied by a locator
  // that is not actually vacating in the surviving move set (e.g. multi-hop B -> C -> D where D is occupied).
  const destLookupCache = new Map<string, DocLocatorRecord | undefined>();
  const getExistingAtDest = (
    sourceRefId: string,
    canonicalPath: string,
  ): DocLocatorRecord | undefined => {
    const key = `${sourceRefId}\0${canonicalPath}`;
    if (destLookupCache.has(key)) {
      return destLookupCache.get(key);
    }
    const found = options.database.getActiveLocatorByPath(
      sourceRefId,
      canonicalPath,
    );
    destLookupCache.set(key, found);
    return found;
  };

  const vacatingDocIds = new Set<string>(
    candidates
      .filter((cand) => !cand.isSamePath)
      .map((cand) => cand.oldLocator.docId),
  );
  const prunedCandidateIndices = new Set<number>();

  let prunedAny = true;
  while (prunedAny) {
    prunedAny = false;
    for (const cand of candidates) {
      if (cand.isSamePath || prunedCandidateIndices.has(cand.index)) {
        continue;
      }
      const existingAtDest = getExistingAtDest(
        cand.newSource.id,
        cand.newCanonicalPath,
      );
      if (
        existingAtDest !== undefined &&
        !vacatingDocIds.has(existingAtDest.docId)
      ) {
        prunedCandidateIndices.add(cand.index);
        vacatingDocIds.delete(cand.oldLocator.docId);
        outcomeSlots[cand.index] = {
          hint: cand.hint,
          status: "fallback",
          docId: cand.oldLocator.docId,
          fallbackReason: "path-conflict",
        };
        prunedAny = true;
      }
    }
  }

  const changes: ReconcileChangeItem[] = [];
  const plannedMoves: TargetedPlanExecution["plannedMoves"] = [];
  let hintsApplied = 0;

  for (const cand of candidates) {
    if (prunedCandidateIndices.has(cand.index)) {
      continue;
    }

    if (cand.isSamePath) {
      outcomeSlots[cand.index] = {
        hint: cand.hint,
        status: "unchanged",
        docId: cand.oldLocator.docId,
        observedSha256: cand.inspected.contentSha256,
        expectedSha256: cand.oldLocator.contentSha256,
      };
      changes.push({
        action: "unchanged",
        docId: cand.oldLocator.docId,
        sourceRefId: cand.newSource.id,
        relativePath: cand.newCanonicalPath,
        skippedChunkCount: cand.oldLocator.chunkHashes.length,
        llmExtractionNeeded: false,
      });
      continue;
    }

    const changeIndex = changes.length;
    changes.push({
      action: "relocated",
      docId: cand.oldLocator.docId,
      sourceRefId: cand.newSource.id,
      relativePath: cand.newCanonicalPath,
      previousSourceRefId: cand.oldLocator.sourceRefId,
      previousRelativePath: cand.oldLocator.relativePath,
      skippedChunkCount: cand.oldLocator.chunkHashes.length,
      llmExtractionNeeded: false,
    });

    plannedMoves.push({
      oldLocator: cand.oldLocator,
      nextRecord: {
        ...cand.oldLocator,
        sourceRefId: cand.newSource.id,
        relativePath: cand.newCanonicalPath,
        canonicalPath: cand.newCanonicalPath,
        byteSize: cand.inspected.byteSize,
        mtimeMs: cand.inspected.mtimeMs,
        osFileId: cand.inspected.osFileId,
        mediaKind: cand.inspected.mediaKind,
        status: "active",
        updatedAt: options.now,
      },
      changeIndex,
      targetCanonicalPath: cand.newCanonicalPath,
    });

    outcomeSlots[cand.index] = {
      hint: cand.hint,
      status: "relocated",
      docId: cand.oldLocator.docId,
      observedSha256: cand.inspected.contentSha256,
      expectedSha256: cand.oldLocator.contentSha256,
    };
    hintsApplied += 1;
  }

  const hintOutcomes = outcomeSlots.map(
    (slot, idx) =>
      slot ?? {
        hint: options.hints[idx]!,
        status: "fallback" as const,
        fallbackReason: "locator-not-found" as const,
      },
  );
  const hintsFallbackCount = hintOutcomes.filter(
    (item) => item.status === "fallback",
  ).length;

  return {
    hintOutcomes,
    changes,
    plannedMoves,
    offlineSourceIds: [...offlineSet].sort(compareStrings),
    hintsApplied,
    hintsFallbackCount,
  };
}

function commitTargetedPlan(params: {
  readonly manifest: VaultManifest;
  readonly database: VaultDatabase;
  readonly ledger?: KvcsVaultLedger;
  readonly dryRun: boolean;
  readonly now: string;
  readonly plan: TargetedPlanExecution;
}): {
  readonly changes: ReconcileChangeItem[];
  readonly kvcsCommitsAppended: number;
} {
  const { database, ledger, dryRun, now, plan } = params;
  const changes = [...plan.changes];
  const kvcsOps: GraphOp[] = [];
  let kvcsCommitsAppended = 0;

  if (!dryRun && plan.plannedMoves.length > 0) {
    const nextCommitSeq =
      ledger !== undefined ? ledger.getHeadCommitSeq() + 1 : 0;
    const effectiveDate = now.slice(0, 10);
    const projectedState =
      ledger !== undefined && ledger.getHeadCommitSeq() > 0
        ? ledger.project()
        : undefined;
    const cachedVersions = projectedState?.document_versions ?? {};
    const cachedDocuments = projectedState?.documents ?? {};

    const pushKvcsOp = (op: Omit<GraphOp, "op_order">): void => {
      kvcsOps.push({
        ...op,
        op_order: kvcsOps.length,
      });
    };

    if (ledger !== undefined) {
      for (const move of plan.plannedMoves) {
        appendRelocationKvcsOpsForLocator({
          database,
          ledger,
          loc: move.oldLocator,
          targetCanonicalPath: move.targetCanonicalPath,
          targetContentSha256: move.nextRecord.contentSha256,
          nextCommitSeq,
          effectiveDate,
          cachedVersions,
          cachedDocuments,
          kvcsOps,
          pushKvcsOp,
        });
      }
    }

    let committedId: string | undefined;
    database.adapter.transaction(() => {
      for (const move of plan.plannedMoves) {
        database.upsertLocator({
          ...move.oldLocator,
          status: "retracted",
          updatedAt: now,
        });
      }
      for (const move of plan.plannedMoves) {
        database.upsertLocator(move.nextRecord);
      }
      if (ledger !== undefined && kvcsOps.length > 0) {
        const envelope = ledger.appendCommit({
          createdAt: now,
          ops: kvcsOps,
        });
        committedId = envelope.commitId;
        kvcsCommitsAppended = 1;
      }
    });

    if (committedId !== undefined) {
      for (const move of plan.plannedMoves) {
        if (ledger !== undefined) {
          const prev = changes[move.changeIndex]!;
          changes[move.changeIndex] = {
            ...prev,
            kvcsCommitId: committedId,
          };
        }
      }
    }
  }

  return { changes, kvcsCommitsAppended };
}

/**
 * Reconciles caller-supplied `(oldSourceRefId, oldRelativePath, newSourceRefId, newRelativePath)`
 * rename/move hints in **`O(1)` per hint** via indexed SQLite path lookup
 * (`idx_doc_locators_active_path`) and direct single-file inspection, preserving
 * immutable `docId` and K-5 `source_chunks` anchors and emitting KVCS relocation
 * ops without rescanning unrelated directories or sibling files on disk.
 *
 * Complexity: Time `O(H)` in `hints.length` when hints resolve directly; Space `O(H)`.
 *
 * @param options Manifest, SQLite database, rename/move hints, and optional KVCS ledger / fallback flags.
 * @returns Deterministic `ReconcileTargetedRenameOrMoveResult` with per-hint outcomes and fallback status.
 */
export function reconcileTargetedRenameOrMove(
  options: ReconcileTargetedRenameOrMoveOptions,
): ReconcileTargetedRenameOrMoveResult {
  const dryRun = options.dryRun ?? false;
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const now = nowIso();

  const plan = planTargetedHints({
    manifest: options.manifest,
    database: options.database,
    hints: options.hints,
    rootResolver: options.rootResolver,
    vaultBaseDir: options.vaultBaseDir,
    env: options.env,
    mountsFilePath: options.mountsFilePath,
    now,
  });

  if (plan.hintsFallbackCount > 0 && options.fallbackToFullReconcile === true) {
    const fallbackResult = reconcileVault({
      manifest: options.manifest,
      database: options.database,
      ledger: options.ledger,
      rootResolver: options.rootResolver,
      vaultBaseDir: options.vaultBaseDir,
      env: options.env,
      mountsFilePath: options.mountsFilePath,
      renameMoveHints: options.hints,
      targetedHintsOnly: false,
      dryRun,
      nowIso: () => now,
      idGenerator: options.idGenerator,
    });
    return {
      ...fallbackResult,
      targeted: false,
      hintsApplied: plan.hintsApplied,
      hintsFallbackCount: plan.hintsFallbackCount,
      fallbackTriggered: true,
      fullReconcileFallbackRan: true,
      hintOutcomes: plan.hintOutcomes,
    };
  }

  const { changes, kvcsCommitsAppended } = commitTargetedPlan({
    manifest: options.manifest,
    database: options.database,
    ledger: options.ledger,
    dryRun,
    now,
    plan,
  });

  return {
    vaultId: options.manifest.id,
    dryRun,
    offlineSourceIds: plan.offlineSourceIds,
    changes,
    summary: summarizeReconcileChanges(changes, kvcsCommitsAppended),
    targetedFastPathUsed: true,
    targetedHintOutcomes: plan.hintOutcomes,
    targeted: true,
    hintsApplied: plan.hintsApplied,
    hintsFallbackCount: plan.hintsFallbackCount,
    fallbackTriggered: plan.hintsFallbackCount > 0,
    fullReconcileFallbackRan: false,
    hintOutcomes: plan.hintOutcomes,
  };
}

/**
 * Reconciles all `SourceRef` roots declared in `options.manifest` against the
 * Vault SQLite ledger (`doc_locators`, `source_chunks`, FTS5) and optional
 * `@kvcs/core` WASM ledger, implementing the 5-case reconciliation state
 * machine (path match, zero-LLM relocation, move+edit, offline source
 * preservation, two-phase deletion, and trash restore).
 *
 * Complexity: Time `O(F * L + F log F)` in the worst case for unmatched
 * move+edit Jaccard matching (where `F` is unmatched online files and `L` is
 * unmatched online locators), and `O(F + L)` when paths or SHA-256 match;
 * Space `O(F + L)`.
 *
 * @param options Manifest, SQLite database, optional KVCS ledger, and tuning flags.
 * @returns Deterministic `ReconcileVaultResult` with per-file actions and summary counters.
 * @throws {Error} If `jaccardThreshold` is outside `[0, 1]` or persistence fails.
 */
export function reconcileVault(
  options: ReconcileVaultOptions,
): ReconcileVaultResult {
  const dryRun = options.dryRun ?? false;
  const confirmMissing = options.confirmMissing ?? false;
  const jaccardThreshold =
    options.jaccardThreshold ?? DEFAULT_JACCARD_THRESHOLD;
  const caseInsensitive = options.caseInsensitive ?? false;
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const idGenerator = options.idGenerator ?? (() => `doc:${randomUUID()}`);
  const rootResolver = options.rootResolver ?? ((uri: string) => uri);

  if (
    !Number.isFinite(jaccardThreshold) ||
    jaccardThreshold < 0 ||
    jaccardThreshold > 1
  ) {
    throw new Error(
      `jaccardThreshold must be a finite number in [0, 1]; received ${String(jaccardThreshold)}.`,
    );
  }

  const now = nowIso();
  const effectiveDate = now.slice(0, 10);

  let targetedHintOutcomes: TargetedHintOutcome[] | undefined;

  if (
    options.renameMoveHints !== undefined &&
    options.renameMoveHints.length > 0 &&
    options.scannedSources === undefined
  ) {
    const targetedPlan = planTargetedHints({
      manifest: options.manifest,
      database: options.database,
      hints: options.renameMoveHints,
      rootResolver: options.rootResolver,
      vaultBaseDir: options.vaultBaseDir,
      env: options.env,
      mountsFilePath: options.mountsFilePath,
      now,
    });
    targetedHintOutcomes = targetedPlan.hintOutcomes;

    if (
      options.targetedHintsOnly === true ||
      targetedPlan.hintsFallbackCount === 0
    ) {
      const { changes: targetedChanges, kvcsCommitsAppended } =
        commitTargetedPlan({
          manifest: options.manifest,
          database: options.database,
          ledger: options.ledger,
          dryRun,
          now,
          plan: targetedPlan,
        });
      return {
        vaultId: options.manifest.id,
        dryRun,
        offlineSourceIds: targetedPlan.offlineSourceIds,
        changes: targetedChanges,
        summary: summarizeReconcileChanges(
          targetedChanges,
          kvcsCommitsAppended,
        ),
        targetedFastPathUsed: true,
        targetedHintOutcomes,
      };
    }
  }

  const nextCommitSeq =
    options.ledger !== undefined ? options.ledger.getHeadCommitSeq() + 1 : 0;

  const scanResults: SourceScanResult[] = [];
  const onlineSourceIds = new Set<string>();
  const offlineSourceIds: string[] = [];

  const mountLookup =
    options.rootResolver === undefined && options.vaultBaseDir !== undefined
      ? new Map(
          resolveVaultMounts({
            manifest: options.manifest,
            vaultBaseDir: options.vaultBaseDir,
            env: options.env,
            mountsFilePath: options.mountsFilePath,
          }).sources.map((item) => [item.sourceRefId, item] as const),
        )
      : undefined;

  for (const source of options.manifest.sources) {
    const preScanned = options.scannedSources?.[source.id];
    let scan: SourceScanResult;
    if (preScanned !== undefined) {
      scan = preScanned;
    } else if (mountLookup !== undefined) {
      const mount = mountLookup.get(source.id);
      if (mount?.state === "resolved" && mount.resolvedPath !== undefined) {
        scan = scanVaultSourceRoot(source, mount.resolvedPath);
      } else {
        scan = {
          sourceRefId: source.id,
          rootDir: mount?.resolvedPath ?? "",
          online: false,
          files: [],
        };
      }
    } else {
      scan = scanVaultSourceRoot(source, rootResolver(source.rootUri));
    }
    scanResults.push(scan);
    if (scan.online) {
      onlineSourceIds.add(source.id);
    } else {
      offlineSourceIds.push(source.id);
    }
  }

  const onlineLocators: DocLocatorRecord[] = [];
  const retractedLocators: DocLocatorRecord[] = [];
  const offlineLocators: DocLocatorRecord[] = [];

  for (const source of options.manifest.sources) {
    const sourceLocators = options.database.listLocatorsBySource(source.id);
    if (!onlineSourceIds.has(source.id)) {
      for (const loc of sourceLocators) {
        if (loc.status !== "retracted") {
          offlineLocators.push(loc);
        }
      }
      continue;
    }

    for (const loc of sourceLocators) {
      if (loc.status === "retracted") {
        retractedLocators.push(loc);
      } else {
        onlineLocators.push(loc);
      }
    }
  }

  const scannedOnlineFiles: ScannedFileEntry[] = [];
  for (const scan of scanResults) {
    if (scan.online) {
      for (const file of scan.files) {
        scannedOnlineFiles.push(file);
      }
    }
  }
  scannedOnlineFiles.sort((a, b) => {
    const srcCmp = compareStrings(a.sourceRefId, b.sourceRefId);
    if (srcCmp !== 0) {
      return srcCmp;
    }
    return compareStrings(
      normalizeCanonicalPath(a.relativePath),
      normalizeCanonicalPath(b.relativePath),
    );
  });

  const changes: ReconcileChangeItem[] = [];
  const plannedUpdates: PlannedLocatorUpdate[] = [];
  const plannedRetractions: PlannedLocatorUpdate[] = [];
  const kvcsOps: GraphOp[] = [];

  const projectedState =
    options.ledger !== undefined && options.ledger.getHeadCommitSeq() > 0
      ? options.ledger.project()
      : undefined;
  const cachedVersions = projectedState?.document_versions ?? {};
  const cachedDocuments = projectedState?.documents ?? {};

  const pushKvcsOp = (op: Omit<GraphOp, "op_order">): void => {
    kvcsOps.push({
      ...op,
      op_order: kvcsOps.length,
    });
  };

  // Case 4: Offline SourceRefs preserve locators and chunks with zero retractions.
  for (const loc of offlineLocators) {
    const changeIndex = changes.length;
    changes.push({
      action: "source-offline",
      docId: loc.docId,
      sourceRefId: loc.sourceRefId,
      relativePath: loc.relativePath,
      skippedChunkCount: loc.chunkHashes.length,
      llmExtractionNeeded: false,
    });
    if (loc.status !== "offline") {
      plannedUpdates.push({
        record: {
          ...loc,
          status: "offline",
          updatedAt: now,
        },
        changeIndex,
        emitsKvcsOps: false,
      });
    }
  }

  // Build Case 1 exact path lookup over non-retracted online locators.
  const locatorByPathKey = new Map<string, number>();
  const unmatchedLocatorIndices = new Set<number>();
  for (let i = 0; i < onlineLocators.length; i += 1) {
    const loc = onlineLocators[i]!;
    unmatchedLocatorIndices.add(i);
    const exactKey = buildPathMatchKey(
      loc.sourceRefId,
      loc.canonicalPath,
      false,
    );
    if (!locatorByPathKey.has(exactKey)) {
      locatorByPathKey.set(exactKey, i);
    }
    if (caseInsensitive) {
      const ciKey = buildPathMatchKey(loc.sourceRefId, loc.canonicalPath, true);
      if (!locatorByPathKey.has(ciKey)) {
        locatorByPathKey.set(ciKey, i);
      }
    }
  }

  const unmatchedFileIndices = new Set<number>();
  for (let i = 0; i < scannedOnlineFiles.length; i += 1) {
    unmatchedFileIndices.add(i);
  }

  // Case 1: Path match (exact NFC or case-insensitive when enabled).
  for (let fileIdx = 0; fileIdx < scannedOnlineFiles.length; fileIdx += 1) {
    const file = scannedOnlineFiles[fileIdx]!;
    const fileCanonical = normalizeCanonicalPath(file.relativePath);
    const exactKey = buildPathMatchKey(file.sourceRefId, fileCanonical, false);
    let locIdx = locatorByPathKey.get(exactKey);
    if (locIdx === undefined && caseInsensitive) {
      locIdx = locatorByPathKey.get(
        buildPathMatchKey(file.sourceRefId, fileCanonical, true),
      );
    }
    if (locIdx === undefined || !unmatchedLocatorIndices.has(locIdx)) {
      continue;
    }

    const loc = onlineLocators[locIdx]!;
    unmatchedFileIndices.delete(fileIdx);
    unmatchedLocatorIndices.delete(locIdx);

    if (file.contentSha256 === loc.contentSha256) {
      const needsMetadataUpdate =
        loc.status !== "active" ||
        loc.relativePath !== file.relativePath ||
        loc.canonicalPath !== fileCanonical ||
        loc.osFileId !== file.osFileId ||
        loc.byteSize !== file.byteSize ||
        loc.mtimeMs !== file.mtimeMs ||
        loc.mediaKind !== file.mediaKind;

      const changeIndex = changes.length;
      changes.push({
        action: "unchanged",
        docId: loc.docId,
        sourceRefId: file.sourceRefId,
        relativePath: file.relativePath,
        skippedChunkCount: file.chunkHashes.length,
        llmExtractionNeeded: false,
      });

      if (needsMetadataUpdate) {
        plannedUpdates.push({
          record: {
            ...loc,
            relativePath: file.relativePath,
            canonicalPath: fileCanonical,
            byteSize: file.byteSize,
            mtimeMs: file.mtimeMs,
            osFileId: file.osFileId,
            mediaKind: file.mediaKind,
            status: "active",
            updatedAt: now,
          },
          changeIndex,
          emitsKvcsOps: false,
        });
      }
    } else {
      const diff = computeChunkDiff(loc.chunkHashes, file.chunkHashes);
      const l1Eligible = classifyL1Eligibility({
        relativePath: file.relativePath,
        mediaKind: file.mediaKind,
        chunkCount: file.chunkHashes.length,
      }).eligible;
      const llmExtractionNeeded =
        l1Eligible && diff.changedChunkIndices.length > 0;

      const changeIndex = changes.length;
      changes.push({
        action: "edited",
        docId: loc.docId,
        sourceRefId: file.sourceRefId,
        relativePath: file.relativePath,
        changedChunkIndices: diff.changedChunkIndices,
        skippedChunkCount: diff.skippedChunkCount,
        llmExtractionNeeded,
      });

      let emitsKvcsOps = false;
      if (options.ledger !== undefined && !dryRun) {
        emitsKvcsOps = true;
        const versionInfo = inspectLedgerDocVersions(
          options.ledger,
          loc.docId,
          cachedVersions,
          cachedDocuments,
        );
        let fromVersion = versionInfo.activeVersion;
        let nextNum = versionInfo.registeredCount + 1;
        if (fromVersion === null) {
          fromVersion = `v${nextNum}`;
          nextNum += 1;
          pushKvcsOp({
            op_id: `op:c${nextCommitSeq}:reg-prior:${loc.docId}`,
            op_kind: "REGISTER_DOCUMENT",
            scope_id: "scope:main",
            target_id: loc.docId,
            payload: {
              doc_id: loc.docId,
              version: fromVersion,
              effective_from: effectiveDate,
              content_sha256: loc.contentSha256,
            },
          });
        }
        const toVersion = `v${nextNum}`;
        pushKvcsOp({
          op_id: `op:c${nextCommitSeq}:reg-edit:${loc.docId}`,
          op_kind: "REGISTER_DOCUMENT",
          scope_id: "scope:main",
          target_id: loc.docId,
          payload: {
            doc_id: loc.docId,
            version: toVersion,
            effective_from: effectiveDate,
            content_sha256: file.contentSha256,
          },
        });
        pushKvcsOp({
          op_id: `op:c${nextCommitSeq}:sup-edit:${loc.docId}`,
          op_kind: "SUPERSEDE_DOCUMENT",
          scope_id: "scope:main",
          target_id: loc.docId,
          payload: {
            doc_id: loc.docId,
            from_version: fromVersion,
            to_version: toVersion,
            reason: "content_edited",
            effective_from: effectiveDate,
          },
        });
      }

      plannedUpdates.push({
        record: {
          ...loc,
          relativePath: file.relativePath,
          canonicalPath: fileCanonical,
          contentSha256: file.contentSha256,
          byteSize: file.byteSize,
          mtimeMs: file.mtimeMs,
          osFileId: file.osFileId,
          chunkHashes: file.chunkHashes,
          mediaKind: file.mediaKind,
          status: "active",
          updatedAt: now,
        },
        replaceChunks: toDocChunks(loc.docId, file.chunks, nextCommitSeq, now),
        changeIndex,
        emitsKvcsOps,
      });
    }
  }

  // Case 2: Caller-supplied hint fast pairings followed by SHA-256 tie-breaker ($0 LLM cost).
  const relocatedPairs: Array<{
    readonly fileIdx: number;
    readonly locatorIdx: number;
  }> = [];

  if (
    options.renameMoveHints !== undefined &&
    options.renameMoveHints.length > 0
  ) {
    const fileIndexByPathKey = new Map<string, number>();
    for (const fileIdx of unmatchedFileIndices) {
      const file = scannedOnlineFiles[fileIdx]!;
      const fileCanonical = normalizeCanonicalPath(file.relativePath);
      fileIndexByPathKey.set(
        buildPathMatchKey(file.sourceRefId, fileCanonical, false),
        fileIdx,
      );
      if (caseInsensitive) {
        fileIndexByPathKey.set(
          buildPathMatchKey(file.sourceRefId, fileCanonical, true),
          fileIdx,
        );
      }
    }

    const hintOutcomeList: TargetedHintOutcome[] = [];
    for (const hint of options.renameMoveHints) {
      let oldCanonical: string;
      let newCanonical: string;
      try {
        oldCanonical = normalizeVaultRelativePath(hint.oldRelativePath, {
          allowRootDot: false,
        });
        newCanonical = normalizeVaultRelativePath(hint.newRelativePath, {
          allowRootDot: false,
        });
      } catch {
        hintOutcomeList.push({
          hint,
          status: "fallback",
          fallbackReason: "invalid-path",
        });
        continue;
      }

      const oldKeyExact = buildPathMatchKey(
        hint.oldSourceRefId,
        oldCanonical,
        false,
      );
      const locIdx =
        locatorByPathKey.get(oldKeyExact) ??
        (caseInsensitive
          ? locatorByPathKey.get(
              buildPathMatchKey(hint.oldSourceRefId, oldCanonical, true),
            )
          : undefined);
      if (locIdx === undefined || !unmatchedLocatorIndices.has(locIdx)) {
        hintOutcomeList.push({
          hint,
          status: "fallback",
          fallbackReason: "locator-not-found",
        });
        continue;
      }

      const loc = onlineLocators[locIdx]!;
      const newKeyExact = buildPathMatchKey(
        hint.newSourceRefId,
        newCanonical,
        false,
      );
      const fileIdx =
        fileIndexByPathKey.get(newKeyExact) ??
        (caseInsensitive
          ? fileIndexByPathKey.get(
              buildPathMatchKey(hint.newSourceRefId, newCanonical, true),
            )
          : undefined);
      if (fileIdx === undefined || !unmatchedFileIndices.has(fileIdx)) {
        hintOutcomeList.push({
          hint,
          status: "fallback",
          docId: loc.docId,
          fallbackReason: "target-missing",
        });
        continue;
      }

      const file = scannedOnlineFiles[fileIdx]!;
      if (
        file.contentSha256 !== loc.contentSha256 ||
        (hint.expectedSha256 !== undefined &&
          file.contentSha256 !== hint.expectedSha256)
      ) {
        hintOutcomeList.push({
          hint,
          status: "fallback",
          docId: loc.docId,
          fallbackReason: "content-sha256-mismatch",
          observedSha256: file.contentSha256,
          expectedSha256: hint.expectedSha256 ?? loc.contentSha256,
        });
        continue;
      }

      unmatchedFileIndices.delete(fileIdx);
      unmatchedLocatorIndices.delete(locIdx);
      relocatedPairs.push({ fileIdx, locatorIdx: locIdx });
      hintOutcomeList.push({
        hint,
        status: "relocated",
        docId: loc.docId,
        observedSha256: file.contentSha256,
        expectedSha256: loc.contentSha256,
      });
    }
    if (targetedHintOutcomes === undefined) {
      targetedHintOutcomes = hintOutcomeList;
    }
  }

  for (const pair of pairBySha256TieBreaker(
    scannedOnlineFiles,
    unmatchedFileIndices,
    onlineLocators,
    unmatchedLocatorIndices,
    caseInsensitive,
  )) {
    relocatedPairs.push(pair);
  }

  for (const { fileIdx, locatorIdx } of relocatedPairs) {
    const file = scannedOnlineFiles[fileIdx]!;
    const loc = onlineLocators[locatorIdx]!;
    const fileCanonical = normalizeCanonicalPath(file.relativePath);
    const changeIndex = changes.length;

    changes.push({
      action: "relocated",
      docId: loc.docId,
      sourceRefId: file.sourceRefId,
      relativePath: file.relativePath,
      previousSourceRefId: loc.sourceRefId,
      previousRelativePath: loc.relativePath,
      skippedChunkCount: loc.chunkHashes.length,
      llmExtractionNeeded: false,
    });

    let emitsKvcsOps = false;
    if (options.ledger !== undefined && !dryRun) {
      emitsKvcsOps = true;
      appendRelocationKvcsOpsForLocator({
        database: options.database,
        ledger: options.ledger,
        loc,
        targetCanonicalPath: fileCanonical,
        targetContentSha256: file.contentSha256,
        firstScannedChunk: file.chunks?.[0],
        nextCommitSeq,
        effectiveDate,
        cachedVersions,
        cachedDocuments,
        kvcsOps,
        pushKvcsOp,
      });
    }

    plannedUpdates.push({
      record: {
        ...loc,
        sourceRefId: file.sourceRefId,
        relativePath: file.relativePath,
        canonicalPath: fileCanonical,
        byteSize: file.byteSize,
        mtimeMs: file.mtimeMs,
        osFileId: file.osFileId,
        mediaKind: file.mediaKind,
        status: "active",
        updatedAt: now,
      },
      changeIndex,
      emitsKvcsOps,
    });
  }

  // Case 3: Move + Content Edit (osFileId or Jaccard >= jaccardThreshold).
  const movedAndEditedPairs = pairMoveAndEditCandidates(
    scannedOnlineFiles,
    unmatchedFileIndices,
    onlineLocators,
    unmatchedLocatorIndices,
    jaccardThreshold,
    caseInsensitive,
  );

  for (const { fileIdx, locatorIdx } of movedAndEditedPairs) {
    const file = scannedOnlineFiles[fileIdx]!;
    const loc = onlineLocators[locatorIdx]!;
    const fileCanonical = normalizeCanonicalPath(file.relativePath);
    const diff = computeChunkDiff(loc.chunkHashes, file.chunkHashes);
    const l1Eligible = classifyL1Eligibility({
      relativePath: file.relativePath,
      mediaKind: file.mediaKind,
      chunkCount: file.chunkHashes.length,
    }).eligible;
    const llmExtractionNeeded =
      l1Eligible && diff.changedChunkIndices.length > 0;

    const changeIndex = changes.length;
    changes.push({
      action: "moved-and-edited",
      docId: loc.docId,
      sourceRefId: file.sourceRefId,
      relativePath: file.relativePath,
      previousSourceRefId: loc.sourceRefId,
      previousRelativePath: loc.relativePath,
      changedChunkIndices: diff.changedChunkIndices,
      skippedChunkCount: diff.skippedChunkCount,
      llmExtractionNeeded,
    });

    let emitsKvcsOps = false;
    if (options.ledger !== undefined && !dryRun) {
      emitsKvcsOps = true;
      const versionInfo = inspectLedgerDocVersions(
        options.ledger,
        loc.docId,
        cachedVersions,
        cachedDocuments,
      );
      let fromVersion = versionInfo.activeVersion;
      let nextNum = versionInfo.registeredCount + 1;
      if (fromVersion === null) {
        fromVersion = `v${nextNum}`;
        nextNum += 1;
        pushKvcsOp({
          op_id: `op:c${nextCommitSeq}:reg-prior:${loc.docId}`,
          op_kind: "REGISTER_DOCUMENT",
          scope_id: "scope:main",
          target_id: loc.docId,
          payload: {
            doc_id: loc.docId,
            version: fromVersion,
            effective_from: effectiveDate,
            content_sha256: loc.contentSha256,
          },
        });
      }
      const toVersion = `v${nextNum}`;
      pushKvcsOp({
        op_id: `op:c${nextCommitSeq}:reg-me:${loc.docId}`,
        op_kind: "REGISTER_DOCUMENT",
        scope_id: "scope:main",
        target_id: loc.docId,
        payload: {
          doc_id: loc.docId,
          version: toVersion,
          effective_from: effectiveDate,
          content_sha256: file.contentSha256,
        },
      });
      pushKvcsOp({
        op_id: `op:c${nextCommitSeq}:sup-me:${loc.docId}`,
        op_kind: "SUPERSEDE_DOCUMENT",
        scope_id: "scope:main",
        target_id: loc.docId,
        payload: {
          doc_id: loc.docId,
          from_version: fromVersion,
          to_version: toVersion,
          reason: "moved_and_edited",
          effective_from: effectiveDate,
        },
      });
    }

    plannedUpdates.push({
      record: {
        ...loc,
        sourceRefId: file.sourceRefId,
        relativePath: file.relativePath,
        canonicalPath: fileCanonical,
        contentSha256: file.contentSha256,
        byteSize: file.byteSize,
        mtimeMs: file.mtimeMs,
        osFileId: file.osFileId,
        chunkHashes: file.chunkHashes,
        mediaKind: file.mediaKind,
        status: "active",
        updatedAt: now,
      },
      replaceChunks: toDocChunks(loc.docId, file.chunks, nextCommitSeq, now),
      changeIndex,
      emitsKvcsOps,
    });
  }

  // Trash / git checkout restore: match remaining online files to retracted locators.
  const unmatchedRetractedIndices = new Set<number>();
  for (let i = 0; i < retractedLocators.length; i += 1) {
    unmatchedRetractedIndices.add(i);
  }
  const restoredPairs = pairBySha256TieBreaker(
    scannedOnlineFiles,
    unmatchedFileIndices,
    retractedLocators,
    unmatchedRetractedIndices,
    caseInsensitive,
  );

  for (const { fileIdx, locatorIdx } of restoredPairs) {
    const file = scannedOnlineFiles[fileIdx]!;
    const loc = retractedLocators[locatorIdx]!;
    const fileCanonical = normalizeCanonicalPath(file.relativePath);
    const changeIndex = changes.length;

    changes.push({
      action: "restored",
      docId: loc.docId,
      sourceRefId: file.sourceRefId,
      relativePath: file.relativePath,
      previousSourceRefId: loc.sourceRefId,
      previousRelativePath: loc.relativePath,
      skippedChunkCount: file.chunkHashes.length,
      llmExtractionNeeded: false,
    });

    let emitsKvcsOps = false;
    if (options.ledger !== undefined && !dryRun) {
      emitsKvcsOps = true;
      const versionInfo = inspectLedgerDocVersions(
        options.ledger,
        loc.docId,
        cachedVersions,
        cachedDocuments,
      );
      const nextVersion = `v${versionInfo.registeredCount + 1}`;
      pushKvcsOp({
        op_id: `op:c${nextCommitSeq}:reg-restore:${loc.docId}`,
        op_kind: "REGISTER_DOCUMENT",
        scope_id: "scope:main",
        target_id: loc.docId,
        payload: {
          doc_id: loc.docId,
          version: nextVersion,
          effective_from: effectiveDate,
          content_sha256: file.contentSha256,
        },
      });
    }

    plannedUpdates.push({
      record: {
        ...loc,
        sourceRefId: file.sourceRefId,
        relativePath: file.relativePath,
        canonicalPath: fileCanonical,
        contentSha256: file.contentSha256,
        byteSize: file.byteSize,
        mtimeMs: file.mtimeMs,
        osFileId: file.osFileId,
        chunkHashes: file.chunkHashes,
        mediaKind: file.mediaKind,
        status: "active",
        updatedAt: now,
      },
      replaceChunks: toDocChunks(loc.docId, file.chunks, nextCommitSeq, now),
      changeIndex,
      emitsKvcsOps,
    });
  }

  // Remaining unmatched online files are newly discovered documents ("added").
  const remainingFileIndices = [...unmatchedFileIndices].sort((a, b) => a - b);
  for (const fileIdx of remainingFileIndices) {
    const file = scannedOnlineFiles[fileIdx]!;
    const docId = idGenerator();
    const fileCanonical = normalizeCanonicalPath(file.relativePath);
    const changeIndex = changes.length;

    changes.push({
      action: "added",
      docId,
      sourceRefId: file.sourceRefId,
      relativePath: file.relativePath,
      changedChunkIndices: file.chunkHashes.map((_, idx) => idx),
      skippedChunkCount: 0,
      llmExtractionNeeded:
        classifyL1Eligibility({
          relativePath: file.relativePath,
          mediaKind: file.mediaKind,
          chunkCount: file.chunkHashes.length,
        }).eligible && file.chunkHashes.length > 0,
    });

    let emitsKvcsOps = false;
    if (options.ledger !== undefined && !dryRun) {
      emitsKvcsOps = true;
      pushKvcsOp({
        op_id: `op:c${nextCommitSeq}:reg-add:${docId}`,
        op_kind: "REGISTER_DOCUMENT",
        scope_id: "scope:main",
        target_id: docId,
        payload: {
          doc_id: docId,
          version: "v1",
          effective_from: effectiveDate,
          content_sha256: file.contentSha256,
        },
      });
    }

    plannedUpdates.push({
      record: {
        docId,
        sourceRefId: file.sourceRefId,
        relativePath: file.relativePath,
        canonicalPath: fileCanonical,
        contentSha256: file.contentSha256,
        byteSize: file.byteSize,
        mtimeMs: file.mtimeMs,
        osFileId: file.osFileId,
        chunkHashes: file.chunkHashes,
        status: "active",
        mediaKind: file.mediaKind,
        updatedAt: now,
      },
      replaceChunks: toDocChunks(docId, file.chunks, nextCommitSeq, now),
      changeIndex,
      emitsKvcsOps,
    });
  }

  // Case 5: Unmatched non-retracted locators in ONLINE roots -> missing-pending / retracted.
  // First preserve tracked non-text attachments (e.g. ./assets/img-*.png) that
  // still exist on disk when excluded solely by text-focused includeGlobs.
  const scanBySourceId = new Map<string, SourceScanResult>(
    scanResults.map((s) => [s.sourceRefId, s] as const),
  );
  const sourceById = new Map<string, SourceRef>(
    options.manifest.sources.map((src) => [src.id, src] as const),
  );
  const remainingLocatorIndices = [...unmatchedLocatorIndices].sort(
    (a, b) => a - b,
  );
  for (const locIdx of remainingLocatorIndices) {
    const loc = onlineLocators[locIdx]!;
    if (options.scannedSources === undefined && loc.mediaKind !== "text") {
      const scanInfo = scanBySourceId.get(loc.sourceRefId);
      const sourceDecl = sourceById.get(loc.sourceRefId);
      if (
        scanInfo !== undefined &&
        scanInfo.online &&
        scanInfo.rootDir.length > 0 &&
        sourceDecl !== undefined &&
        shouldIncludeVaultPath(loc.canonicalPath, [], sourceDecl.excludeGlobs)
      ) {
        const diskPath = join(scanInfo.rootDir, loc.canonicalPath);
        try {
          const rootReal = realpathSync(scanInfo.rootDir);
          const lstat = lstatSync(diskPath);
          if (!lstat.isSymbolicLink() && lstat.isFile()) {
            const fileReal = realpathSync(diskPath);
            if (isPathInsideRealRoot(rootReal, fileReal)) {
              const rawBuf = readFileSync(fileReal);
              const diskSha = sha256HexBuffer(rawBuf);
              const osFileId = buildOsFileId(lstat);
              const mediaKind = classifyMediaKind(loc.canonicalPath);
              const changeIndex = changes.length;
              if (diskSha === loc.contentSha256) {
                changes.push({
                  action: "unchanged",
                  docId: loc.docId,
                  sourceRefId: loc.sourceRefId,
                  relativePath: loc.relativePath,
                  skippedChunkCount: 0,
                  llmExtractionNeeded: false,
                });
                if (
                  loc.status !== "active" ||
                  loc.byteSize !== lstat.size ||
                  loc.mtimeMs !== lstat.mtimeMs ||
                  loc.osFileId !== osFileId
                ) {
                  plannedUpdates.push({
                    record: {
                      ...loc,
                      byteSize: lstat.size,
                      mtimeMs: lstat.mtimeMs,
                      osFileId,
                      mediaKind,
                      status: "active",
                      updatedAt: now,
                    },
                    changeIndex,
                    emitsKvcsOps: false,
                  });
                }
              } else {
                changes.push({
                  action: "edited",
                  docId: loc.docId,
                  sourceRefId: loc.sourceRefId,
                  relativePath: loc.relativePath,
                  skippedChunkCount: 0,
                  llmExtractionNeeded: false,
                });
                plannedUpdates.push({
                  record: {
                    ...loc,
                    contentSha256: diskSha,
                    byteSize: lstat.size,
                    mtimeMs: lstat.mtimeMs,
                    osFileId,
                    mediaKind,
                    status: "active",
                    updatedAt: now,
                  },
                  changeIndex,
                  emitsKvcsOps: false,
                });
              }
              continue;
            }
          }
        } catch {
          // Missing or inaccessible file falls through to missing-pending / retracted.
        }
      }
    }
    const shouldRetract = loc.status === "missing-pending" || confirmMissing;
    const changeIndex = changes.length;

    if (!shouldRetract) {
      changes.push({
        action: "missing-pending",
        docId: loc.docId,
        sourceRefId: loc.sourceRefId,
        relativePath: loc.relativePath,
        skippedChunkCount: 0,
        llmExtractionNeeded: false,
      });
      plannedUpdates.push({
        record: {
          ...loc,
          status: "missing-pending",
          updatedAt: now,
        },
        changeIndex,
        emitsKvcsOps: false,
      });
      continue;
    }

    changes.push({
      action: "retracted",
      docId: loc.docId,
      sourceRefId: loc.sourceRefId,
      relativePath: loc.relativePath,
      skippedChunkCount: 0,
      llmExtractionNeeded: false,
    });

    let emitsKvcsOps = false;
    if (options.ledger !== undefined && !dryRun) {
      emitsKvcsOps = true;
      const versionInfo = inspectLedgerDocVersions(
        options.ledger,
        loc.docId,
        cachedVersions,
        cachedDocuments,
      );
      let retractVersion = versionInfo.activeVersion;
      if (retractVersion === null) {
        retractVersion = `v${versionInfo.registeredCount + 1}`;
        pushKvcsOp({
          op_id: `op:c${nextCommitSeq}:reg-ret:${loc.docId}`,
          op_kind: "REGISTER_DOCUMENT",
          scope_id: "scope:main",
          target_id: loc.docId,
          payload: {
            doc_id: loc.docId,
            version: retractVersion,
            effective_from: effectiveDate,
            content_sha256: loc.contentSha256,
          },
        });
      }
      pushKvcsOp({
        op_id: `op:c${nextCommitSeq}:ret:${loc.docId}`,
        op_kind: "RETRACT_DOCUMENT",
        scope_id: "scope:main",
        target_id: loc.docId,
        payload: {
          doc_id: loc.docId,
          version: retractVersion,
          reason: "file_deleted",
          content_removed: false,
        },
      });
    }

    plannedRetractions.push({
      record: {
        ...loc,
        status: "retracted",
        updatedAt: now,
      },
      replaceChunks: [],
      changeIndex,
      emitsKvcsOps,
    });
  }

  let kvcsCommitsAppended = 0;

  let resolvedAnnotationsDir: string | undefined;
  if (options.annotationsDir !== undefined) {
    resolvedAnnotationsDir = resolveVaultAnnotationsDir({
      vaultId: options.manifest.id,
      annotationsDir: options.annotationsDir,
      env: options.env,
    });
  } else if (options.vaultBaseDir !== undefined) {
    resolvedAnnotationsDir = resolveVaultAnnotationsDir({
      vaultId: options.manifest.id,
      vaultBaseDir: options.vaultBaseDir,
      env: options.env,
    });
  } else {
    try {
      resolvedAnnotationsDir = resolveVaultAnnotationsDir({
        vaultId: options.manifest.id,
        env: options.env,
      });
    } catch {
      resolvedAnnotationsDir = undefined;
    }
  }

  const discoveredAnnotations: DiscoverAnnotationSidecarsResult | undefined =
    resolvedAnnotationsDir !== undefined
      ? discoverAnnotationSidecars(resolvedAnnotationsDir)
      : undefined;
  let annotationsReport: ReconcileAnnotationsReport | undefined;

  if (!dryRun) {
    let committedId: string | undefined;
    let anchorsIndexed = 0;

    options.database.adapter.transaction(() => {
      // Apply retractions first to release active canonical_path slots.
      for (const item of plannedRetractions) {
        options.database.upsertLocator(item.record);
        if (item.replaceChunks !== undefined) {
          options.database.replaceDocChunks(
            item.record.docId,
            item.replaceChunks,
          );
        }
      }

      // Park moved active locators briefly if any paths swap or collide within this batch.
      const existingByDocId = new Map<string, DocLocatorRecord>();
      for (const loc of onlineLocators) {
        existingByDocId.set(loc.docId, loc);
      }
      for (const item of plannedUpdates) {
        const prev = existingByDocId.get(item.record.docId);
        if (
          prev !== undefined &&
          (prev.sourceRefId !== item.record.sourceRefId ||
            prev.canonicalPath !== item.record.canonicalPath)
        ) {
          options.database.upsertLocator({
            ...prev,
            status: "retracted",
            updatedAt: now,
          });
        }
      }

      for (const item of plannedUpdates) {
        options.database.upsertLocator(item.record);
        if (item.replaceChunks !== undefined) {
          options.database.replaceDocChunks(
            item.record.docId,
            item.replaceChunks,
          );
        }
      }

      if (discoveredAnnotations !== undefined && discoveredAnnotations.exists) {
        const nonRetractedDocIds = new Set<string>(
          options.database
            .listAllLocators()
            .filter((loc) => loc.status !== "retracted")
            .map((loc) => loc.docId),
        );
        const existingAnchorDocIds = new Set<string>(
          options.database.adapter
            .prepare<{ doc_id: string }>(
              "SELECT DISTINCT doc_id FROM visual_anchors",
            )
            .all()
            .map((row) => String(row.doc_id)),
        );
        const sidecarDocIds = new Set<string>();

        for (const sidecar of discoveredAnnotations.sidecars) {
          sidecarDocIds.add(sidecar.docId);
          if (nonRetractedDocIds.has(sidecar.docId)) {
            options.database.replaceDocVisualAnchors(
              sidecar.docId,
              sidecar.annotations,
            );
            anchorsIndexed += sidecar.annotations.length;
          } else if (existingAnchorDocIds.has(sidecar.docId)) {
            options.database.deleteDocVisualAnchors(sidecar.docId);
          }
        }

        for (const existingDocId of existingAnchorDocIds) {
          if (!sidecarDocIds.has(existingDocId)) {
            options.database.deleteDocVisualAnchors(existingDocId);
          }
        }
      }

      if (options.ledger !== undefined && kvcsOps.length > 0) {
        const envelope = options.ledger.appendCommit({
          createdAt: now,
          ops: kvcsOps,
        });
        committedId = envelope.commitId;
        kvcsCommitsAppended = 1;
      }
    });

    if (
      discoveredAnnotations !== undefined &&
      (discoveredAnnotations.exists || options.annotationsDir !== undefined)
    ) {
      annotationsReport = {
        annotationsDir: discoveredAnnotations.annotationsDir,
        sidecarsDiscovered: discoveredAnnotations.sidecars.length,
        anchorsIndexed,
        skippedFiles: discoveredAnnotations.skippedFiles,
      };
    }

    if (committedId !== undefined) {
      for (const item of [...plannedUpdates, ...plannedRetractions]) {
        if (item.emitsKvcsOps) {
          const prev = changes[item.changeIndex]!;
          changes[item.changeIndex] = {
            ...prev,
            kvcsCommitId: committedId,
          };
        }
      }
    }
  } else if (
    discoveredAnnotations !== undefined &&
    (discoveredAnnotations.exists || options.annotationsDir !== undefined)
  ) {
    const prospectiveNonRetracted = new Set<string>(
      options.database
        .listAllLocators()
        .filter((loc) => loc.status !== "retracted")
        .map((loc) => loc.docId),
    );
    for (const item of plannedRetractions) {
      prospectiveNonRetracted.delete(item.record.docId);
    }
    for (const item of plannedUpdates) {
      if (item.record.status === "retracted") {
        prospectiveNonRetracted.delete(item.record.docId);
      } else {
        prospectiveNonRetracted.add(item.record.docId);
      }
    }
    let prospectiveAnchorsIndexed = 0;
    for (const sidecar of discoveredAnnotations.sidecars) {
      if (prospectiveNonRetracted.has(sidecar.docId)) {
        prospectiveAnchorsIndexed += sidecar.annotations.length;
      }
    }
    annotationsReport = {
      annotationsDir: discoveredAnnotations.annotationsDir,
      sidecarsDiscovered: discoveredAnnotations.sidecars.length,
      anchorsIndexed: prospectiveAnchorsIndexed,
      skippedFiles: discoveredAnnotations.skippedFiles,
    };
  }

  return {
    vaultId: options.manifest.id,
    dryRun,
    offlineSourceIds,
    changes,
    summary: summarizeReconcileChanges(changes, kvcsCommitsAppended),
    ...(annotationsReport !== undefined
      ? { annotations: annotationsReport }
      : {}),
    ...(targetedHintOutcomes !== undefined
      ? {
          targetedFastPathUsed: false,
          targetedHintOutcomes,
        }
      : {}),
  };
}

const KNOWN_PLUGIN_MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".excalidraw": "application/vnd.excalidraw+json",
  ".kvcanvas": "application/vnd.kveria.canvas+json",
  ".kvflow": "application/vnd.kveria.workflow+json",
  ".xmind": "application/vnd.xmind.workbook",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".pdf": "application/pdf",
  ".cbz": "application/vnd.comicbook+zip",
  ".cbr": "application/vnd.comicbook-rar",
  ".epub": "application/epub+zip",
  ".md": "text/markdown",
  ".txt": "text/plain",
};

function inferPluginMediaTypeFromExtension(ext: string): string {
  return (
    KNOWN_PLUGIN_MEDIA_TYPES[ext.toLowerCase()] ?? "application/octet-stream"
  );
}

function validateAndConvertPluginSpans(
  sourceKey: string,
  spans: readonly PluginIngestorSpanInput[],
): {
  readonly chunks: readonly SourceChunkInput[];
  readonly chunkHashes: readonly string[];
} | null {
  if (spans.length === 0) {
    return null;
  }
  const chunks: SourceChunkInput[] = [];
  const chunkHashes: string[] = [];
  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i]!;
    if (
      typeof span.sourceId !== "string" ||
      span.sourceId.trim() !== sourceKey ||
      !Number.isInteger(span.startOffset) ||
      !Number.isInteger(span.endOffset) ||
      span.startOffset < 0 ||
      span.endOffset <= span.startOffset ||
      typeof span.excerpt !== "string" ||
      span.excerpt.length === 0
    ) {
      return null;
    }
    const expectedHash = computeQuoteHash(span.excerpt);
    if (span.quoteHash.trim().toLowerCase() !== expectedHash) {
      return null;
    }
    chunks.push({
      chunkId: `${sourceKey}#${i}`,
      chunkIndex: i,
      startOffset: span.startOffset,
      endOffset: span.endOffset,
      quoteSha256: expectedHash,
      content: span.excerpt,
      tags: [...span.tags],
    });
    chunkHashes.push(expectedHash);
  }
  return { chunks, chunkHashes };
}

/**
 * Asynchronous wrapper around `reconcileVault` that invokes active `Ingestor`
 * plugins for non-core or custom-format files, validates returned spans
 * strictly against KVCS K-5 (`quoteHash === computeQuoteHash(...)` and valid
 * `[startOffset, endOffset)`), and commits grounded chunks into `source_chunks`
 * and `source_chunks_fts`.
 *
 * Complexity: Time `O(F * B + F * L)` plus plugin ingestor execution latency,
 * Space `O(F * C)`.
 *
 * @param options Reconciliation options plus optional `pluginIngestor` hook.
 * @returns Deterministic `ReconcileVaultResult`.
 */
export async function reconcileVaultWithPlugins(
  options: ReconcileVaultWithPluginsOptions,
): Promise<ReconcileVaultResult> {
  if (options.pluginIngestor === undefined) {
    return reconcileVault(options);
  }

  const rootResolver = options.rootResolver ?? ((uri: string) => uri);
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const mountLookup =
    options.rootResolver === undefined && options.vaultBaseDir !== undefined
      ? new Map(
          resolveVaultMounts({
            manifest: options.manifest,
            vaultBaseDir: options.vaultBaseDir,
            env: options.env,
            mountsFilePath: options.mountsFilePath,
          }).sources.map((item) => [item.sourceRefId, item] as const),
        )
      : undefined;

  const scannedSources: Record<string, SourceScanResult> = {};
  const backfilledChunksByKey = new Map<
    string,
    {
      readonly chunks: readonly SourceChunkInput[];
      readonly chunkHashes: readonly string[];
    }
  >();

  for (const source of options.manifest.sources) {
    const preScanned = options.scannedSources?.[source.id];
    let scan: SourceScanResult;
    if (preScanned !== undefined) {
      scan = preScanned;
    } else if (mountLookup !== undefined) {
      const mount = mountLookup.get(source.id);
      if (mount?.state === "resolved" && mount.resolvedPath !== undefined) {
        scan = scanVaultSourceRoot(source, mount.resolvedPath);
      } else {
        scan = {
          sourceRefId: source.id,
          rootDir: mount?.resolvedPath ?? "",
          online: false,
          files: [],
        };
      }
    } else {
      scan = scanVaultSourceRoot(source, rootResolver(source.rootUri));
    }

    if (!scan.online) {
      scannedSources[source.id] = scan;
      continue;
    }

    const existingByPath = new Map<string, DocLocatorRecord>();
    for (const loc of options.database.listLocatorsBySource(source.id)) {
      if (loc.status !== "retracted") {
        existingByPath.set(loc.canonicalPath, loc);
      }
    }

    const enrichedFiles: ScannedFileEntry[] = [];
    for (const file of scan.files) {
      const ext = extname(file.relativePath).toLowerCase();
      const mediaType = inferPluginMediaTypeFromExtension(ext);
      const existingLoc = existingByPath.get(
        normalizeCanonicalPath(file.relativePath),
      );
      const alreadyIndexedSameHash =
        existingLoc !== undefined &&
        existingLoc.contentSha256 === file.contentSha256 &&
        existingLoc.chunkHashes.length > 0;
      const eligible =
        options.shouldIngestFile !== undefined
          ? options.shouldIngestFile({
              sourceRefId: source.id,
              relativePath: file.relativePath,
              extension: ext,
              mediaType,
              mediaKind: file.mediaKind,
            })
          : file.chunks === undefined || file.chunks.length === 0;

      if (!eligible || alreadyIndexedSameHash) {
        enrichedFiles.push(file);
        continue;
      }

      let rawBytes: Uint8Array = new Uint8Array(0);
      if (scan.rootDir.length > 0) {
        const candidatePath = join(scan.rootDir, file.relativePath);
        try {
          const st = lstatSync(candidatePath);
          if (!st.isSymbolicLink() && st.isFile()) {
            const realRoot = realpathSync(scan.rootDir);
            const realFile = realpathSync(candidatePath);
            if (isPathInsideRealRoot(realRoot, realFile)) {
              rawBytes = new Uint8Array(readFileSync(realFile));
            }
          }
        } catch {
          rawBytes = new Uint8Array(0);
        }
      } else if (file.textContent !== undefined) {
        rawBytes = new TextEncoder().encode(file.textContent);
      }

      try {
        const spans = await options.pluginIngestor({
          vaultId: options.manifest.id,
          sourceRefId: source.id,
          relativePath: file.relativePath,
          extension: ext,
          mediaType,
          mediaKind: file.mediaKind,
          rawBytes,
          ...(file.textContent !== undefined
            ? { textContent: file.textContent }
            : {}),
        });
        if (spans !== undefined && spans.length > 0) {
          const converted = validateAndConvertPluginSpans(
            `${source.id}:${file.relativePath}`,
            spans,
          );
          if (converted !== null) {
            if (
              existingLoc !== undefined &&
              existingLoc.contentSha256 === file.contentSha256 &&
              existingLoc.chunkHashes.length === 0
            ) {
              backfilledChunksByKey.set(
                `${source.id}:${normalizeCanonicalPath(file.relativePath)}`,
                converted,
              );
            }
            enrichedFiles.push({
              ...file,
              chunks: converted.chunks,
              chunkHashes: converted.chunkHashes,
            });
            continue;
          }
        }
      } catch {
        // Isolate per-file ingestor faults so reconciliation completes cleanly.
      }
      enrichedFiles.push(file);
    }

    scannedSources[source.id] = {
      ...scan,
      files: enrichedFiles,
    };
  }

  const result = reconcileVault({
    ...options,
    scannedSources,
  });

  if (options.dryRun !== true && backfilledChunksByKey.size > 0) {
    const now = nowIso();
    const commitSeq =
      options.ledger !== undefined ? options.ledger.getHeadCommitSeq() : 0;
    options.database.adapter.transaction(() => {
      for (const change of result.changes) {
        if (change.action !== "unchanged") {
          continue;
        }
        const key = `${change.sourceRefId}:${normalizeCanonicalPath(change.relativePath)}`;
        const backfilled = backfilledChunksByKey.get(key);
        if (backfilled === undefined) {
          continue;
        }
        const loc = options.database.getLocatorByDocId(change.docId);
        if (loc === undefined) {
          continue;
        }
        options.database.upsertLocator({
          ...loc,
          chunkHashes: backfilled.chunkHashes,
          updatedAt: now,
        });
        options.database.replaceDocChunks(
          change.docId,
          toDocChunks(change.docId, backfilled.chunks, commitSeq, now),
        );
      }
    });
  }

  return result;
}
