import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  watch,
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
  getSourceRefRespectGitignore,
  shouldIncludeVaultPath,
  type EnvMap,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import { resolveSourceRootUri, resolveVaultMounts } from "./mounts.ts";
import {
  coalesceFilesystemEvents,
  type CoalescedFilesystemEvent,
  type FilesystemWatchEvent,
  type ReconcileVaultResult,
} from "./reconciler.ts";

/**
 * Heavy VCS and build artifact directory names always excluded BEFORE
 * descending during preflight enumeration, scanning, and filesystem watching.
 */
export const HEAVY_EXCLUDED_DIR_NAMES: ReadonlySet<string> = new Set([
  ".git",
  "node_modules",
  "target",
  ".venv",
  "dist",
  ".worktrees",
]);

/** Default sliding quiet window in milliseconds before flushing watcher batches. */
export const DEFAULT_WATCHER_DEBOUNCE_MS = 250;

/** Default maximum batch delay in milliseconds under continuous burst traffic. */
export const DEFAULT_WATCHER_MAX_BATCH_MS = 2000;

/** Returns true for Kveria Canvas/Workflow files always eligible for watcher events. */
function isCanvasPath(relativePath: string): boolean {
  const lower = relativePath.toLowerCase();
  return lower.endsWith(".kvcanvas") || lower.endsWith(".kvflow");
}

/** Default burst coalescing window in milliseconds passed to `coalesceFilesystemEvents`. */
export const DEFAULT_WATCHER_COALESCE_WINDOW_MS = 400;

/** Default per-`SourceRef` watched file count ceiling before degrading gracefully. */
export const DEFAULT_MAX_WATCHED_FILES = 50_000;

/** Default TTL in milliseconds for `(canonicalPath, sha256)` self-write echo entries. */
export const DEFAULT_SELF_WRITE_TTL_MS = 5_000;

const DEFAULT_MAX_SELF_WRITE_ENTRIES = 4096;

/** Parsed representation of a single `.gitignore` rule scoped to `baseDir`. */
export interface GitignoreRule {
  readonly baseDir: string;
  readonly pattern: string;
  readonly negated: boolean;
  readonly directoryOnly: boolean;
  readonly anchored: boolean;
  readonly patternSegments: readonly string[];
}

/** Raw event type emitted by `node:fs` or an injected watcher handle. */
export type FsWatchEventType = "rename" | "change";

/** Minimal filesystem watcher handle required by `SourceRefWatcherManager`. */
export interface FsWatcherHandle {
  close(): void;
  unref?(): void;
  on?(event: "error", listener: (error: Error) => void): void;
}

/** Injectable filesystem watcher factory matching `node:fs` `watch` semantics. */
export type FsWatchFactory = (
  rootDir: string,
  options: { readonly recursive: boolean },
  listener: (
    eventType: FsWatchEventType,
    filename: string | Buffer | null,
  ) => void,
) => FsWatcherHandle;

/** Operational state of a single `SourceRef` inside `SourceRefWatcherManager`. */
export type SourceRefWatcherState = "watching" | "degraded" | "offline";

/** Machine-readable reason explaining why a `SourceRef` watcher is degraded or offline. */
export type SourceRefWatcherDegradedReason =
  "tree_too_large" | "watcher_error" | "source_offline";

/** Status snapshot for one `SourceRef` managed by `SourceRefWatcherManager`. */
export interface SourceRefWatcherStatus {
  readonly sourceRefId: string;
  readonly rootDir: string;
  readonly canonicalRoot?: string;
  readonly state: SourceRefWatcherState;
  readonly reason?: SourceRefWatcherDegradedReason;
  readonly fileCount?: number;
  readonly maxWatchedFiles?: number;
  readonly errorMessage?: string;
}

/** Coalesced filesystem change batch emitted after debounce or max-batch flush. */
export interface WatcherCoalescedBatch {
  readonly vaultId: string;
  readonly events: readonly CoalescedFilesystemEvent[];
  readonly affectedSourceRefIds: readonly string[];
  readonly reconcile?: ReconcileVaultResult;
}

/** Preflight enumeration summary for a single `SourceRef` directory tree. */
export interface SourcePreflightResult {
  readonly online: boolean;
  readonly rootDir: string;
  readonly canonicalRoot?: string;
  readonly fileCount: number;
  readonly exceededMaxFiles: boolean;
  readonly gitignoreRules: readonly GitignoreRule[];
}

/** Root resolution context accepted by `SourceRefWatcherManager.start` / `reload`. */
export interface SourceRefWatcherContext {
  readonly vaultBaseDir?: string;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly rootResolver?: (rootUri: string) => string;
}

/** Configuration options accepted by `SourceRefWatcherManager`. */
export interface SourceRefWatcherManagerOptions {
  readonly debounceMs?: number;
  readonly maxBatchMs?: number;
  readonly coalesceWindowMs?: number;
  readonly maxWatchedFiles?: number;
  readonly selfWriteTtlMs?: number;
  readonly fsWatchFactory?: FsWatchFactory;
  readonly nowMs?: () => number;
  readonly onBatch?: (batch: WatcherCoalescedBatch) => Promise<void> | void;
  readonly onStatusChange?: (
    statuses: readonly SourceRefWatcherStatus[],
  ) => void;
  readonly onError?: (error: Error) => void;
  readonly reconcileRunner?: (
    manifest: VaultManifest,
    affectedSourceRefIds: readonly string[],
    events: readonly CoalescedFilesystemEvent[],
  ) => Promise<ReconcileVaultResult> | ReconcileVaultResult;
}

type SegmentToken =
  | { readonly kind: "star" }
  | { readonly kind: "any1" }
  | { readonly kind: "literal"; readonly ch: string }
  | {
      readonly kind: "class";
      readonly negated: boolean;
      readonly chars: ReadonlySet<string>;
      readonly ranges: readonly {
        readonly start: number;
        readonly end: number;
      }[];
    };

function isAtomicTempArtifact(relativePath: string): boolean {
  const slashIdx = relativePath.lastIndexOf("/");
  const leafName =
    slashIdx === -1 ? relativePath : relativePath.slice(slashIdx + 1);
  return leafName.includes(".tmp-");
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizePosixRelative(rawPath: string): string {
  const unified = rawPath.replace(/\\/g, "/").trim();
  let start = 0;
  while (start < unified.length) {
    if (unified[start] === "/") {
      start += 1;
    } else if (unified[start] === "." && unified[start + 1] === "/") {
      start += 2;
    } else {
      break;
    }
  }
  const stripped = unified.slice(start);
  if (stripped.length === 0 || stripped === ".") {
    return "";
  }
  const normalized = posix.normalize(stripped);
  let end = normalized.length;
  while (end > 0 && normalized[end - 1] === "/") {
    end -= 1;
  }
  const trimmed = normalized.slice(0, end);
  return trimmed === "." || trimmed.length === 0
    ? ""
    : trimmed.normalize("NFC");
}

function trimTrailingUnescapedSpaces(line: string): string {
  let end = line.length;
  while (end > 0 && line[end - 1] === " ") {
    let slashCount = 0;
    let idx = end - 2;
    while (idx >= 0 && line[idx] === "\\") {
      slashCount += 1;
      idx -= 1;
    }
    if (slashCount % 2 === 1) {
      break;
    }
    end -= 1;
  }
  return line.slice(0, end);
}

function unescapeNonGlobChars(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1]!;
      // Preserve wildcards/brackets/backslash escapes for the segment tokenizer.
      if (
        next === "*" ||
        next === "?" ||
        next === "[" ||
        next === "]" ||
        next === "\\"
      ) {
        out += `\\${next}`;
      } else {
        out += next;
      }
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

function splitUnescapedSlashes(raw: string): string[] {
  const segments: string[] = [];
  let current = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === "\\" && i + 1 < raw.length) {
      current += `${ch}${raw[i + 1]!}`;
      i += 1;
      continue;
    }
    if (ch === "/") {
      segments.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  segments.push(current);
  return segments;
}

function tokenizeGitignoreSegment(pattern: string): readonly SegmentToken[] {
  const tokens: SegmentToken[] = [];
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === "\\" && i + 1 < pattern.length) {
      tokens.push({ kind: "literal", ch: pattern[i + 1]! });
      i += 2;
      continue;
    }
    if (ch === "*") {
      if (tokens[tokens.length - 1]?.kind !== "star") {
        tokens.push({ kind: "star" });
      }
      i += 1;
      continue;
    }
    if (ch === "?") {
      tokens.push({ kind: "any1" });
      i += 1;
      continue;
    }
    if (ch === "[") {
      let closeIdx = -1;
      for (let j = i + 1; j < pattern.length; j += 1) {
        if (pattern[j] === "\\" && j + 1 < pattern.length) {
          j += 1;
          continue;
        }
        if (pattern[j] === "]" && j > i + 1) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        let bodyStart = i + 1;
        let negated = false;
        if (pattern[bodyStart] === "!" || pattern[bodyStart] === "^") {
          negated = true;
          bodyStart += 1;
        }
        const chars = new Set<string>();
        const ranges: { readonly start: number; readonly end: number }[] = [];
        let k = bodyStart;
        while (k < closeIdx) {
          let cur = pattern[k]!;
          if (cur === "\\" && k + 1 < closeIdx) {
            cur = pattern[k + 1]!;
            k += 2;
          } else {
            k += 1;
          }
          if (k < closeIdx && pattern[k] === "-" && k + 1 < closeIdx) {
            let endCh = pattern[k + 1]!;
            if (endCh === "\\" && k + 2 < closeIdx) {
              endCh = pattern[k + 2]!;
              k += 3;
            } else {
              k += 2;
            }
            const startCode = cur.charCodeAt(0);
            const endCode = endCh.charCodeAt(0);
            if (startCode <= endCode) {
              ranges.push({ start: startCode, end: endCode });
            } else {
              chars.add(cur);
              chars.add("-");
              chars.add(endCh);
            }
          } else {
            chars.add(cur);
          }
        }
        tokens.push({ kind: "class", negated, chars, ranges });
        i = closeIdx + 1;
        continue;
      }
    }
    tokens.push({ kind: "literal", ch });
    i += 1;
  }
  return tokens;
}

function tokenMatchesChar(
  token: Exclude<SegmentToken, { readonly kind: "star" }>,
  ch: string,
): boolean {
  if (token.kind === "any1") {
    return true;
  }
  if (token.kind === "literal") {
    return token.ch === ch;
  }
  const code = ch.charCodeAt(0);
  let matched = token.chars.has(ch);
  if (!matched) {
    for (const range of token.ranges) {
      if (code >= range.start && code <= range.end) {
        matched = true;
        break;
      }
    }
  }
  return token.negated ? !matched : matched;
}

/**
 * Deterministic `O(|pattern| * |text|)` single-segment glob matcher supporting
 * `*`, `?`, character classes (`[a-z]`, `[!0-9]`), and backslash escapes
 * without `RegExp` construction (ReDoS-free).
 */
function matchGitignoreSegment(pattern: string, text: string): boolean {
  const tokens = tokenizeGitignoreSegment(pattern);
  let prev = new Array<boolean>(text.length + 1).fill(false);
  prev[0] = true;

  for (const token of tokens) {
    const next = new Array<boolean>(text.length + 1).fill(false);
    if (token.kind === "star") {
      let seenTrue = false;
      for (let j = 0; j <= text.length; j += 1) {
        if (prev[j]) {
          seenTrue = true;
        }
        next[j] = seenTrue;
      }
    } else {
      for (let j = 1; j <= text.length; j += 1) {
        if (prev[j - 1] && tokenMatchesChar(token, text[j - 1]!)) {
          next[j] = true;
        }
      }
    }
    prev = next;
  }

  return prev[text.length] ?? false;
}

function matchAnchoredSegments(
  patternSegments: readonly string[],
  targetSegments: readonly string[],
): boolean {
  let prev = new Array<boolean>(targetSegments.length + 1).fill(false);
  prev[0] = true;

  for (const pSeg of patternSegments) {
    const next = new Array<boolean>(targetSegments.length + 1).fill(false);
    if (pSeg === "**") {
      let seenTrue = false;
      for (let j = 0; j <= targetSegments.length; j += 1) {
        if (prev[j]) {
          seenTrue = true;
        }
        next[j] = seenTrue;
      }
    } else {
      for (let j = 1; j <= targetSegments.length; j += 1) {
        if (
          prev[j - 1] &&
          matchGitignoreSegment(pSeg, targetSegments[j - 1]!)
        ) {
          next[j] = true;
        }
      }
    }
    prev = next;
  }

  return prev[targetSegments.length] ?? false;
}

function ruleMatchesSinglePath(
  rule: GitignoreRule,
  targetSegments: readonly string[],
  isDirectory: boolean,
): boolean {
  if (rule.directoryOnly && !isDirectory) {
    return false;
  }

  let scopedSegments: readonly string[];
  if (rule.baseDir.length > 0) {
    const baseSegments = rule.baseDir.split("/");
    if (targetSegments.length <= baseSegments.length) {
      return false;
    }
    for (let i = 0; i < baseSegments.length; i += 1) {
      if (targetSegments[i] !== baseSegments[i]) {
        return false;
      }
    }
    scopedSegments = targetSegments.slice(baseSegments.length);
  } else {
    scopedSegments = targetSegments;
  }

  if (scopedSegments.length === 0) {
    return false;
  }

  if (rule.anchored) {
    return matchAnchoredSegments(rule.patternSegments, scopedSegments);
  }

  const singlePattern = rule.patternSegments[0];
  if (singlePattern === undefined) {
    return false;
  }
  const leaf = scopedSegments[scopedSegments.length - 1]!;
  return matchGitignoreSegment(singlePattern, leaf);
}

function evaluateRulesAtPath(
  targetSegments: readonly string[],
  rules: readonly GitignoreRule[],
  isDirectory: boolean,
): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (ruleMatchesSinglePath(rule, targetSegments, isDirectory)) {
      ignored = !rule.negated;
    }
  }
  return ignored;
}

/**
 * Checks whether any path segment in `relativePath` matches one of
 * `HEAVY_EXCLUDED_DIR_NAMES` (`.git`, `node_modules`, `target`, `.venv`,
 * `dist`, `.worktrees`).
 *
 * Complexity: Time `O(N)`, Space `O(N)` where `N` is `relativePath.length`.
 *
 * @param relativePath Source-relative POSIX or OS path.
 * @returns `true` when any segment belongs to `HEAVY_EXCLUDED_DIR_NAMES`.
 */
export function hasHeavyExcludedDirectorySegment(
  relativePath: string,
): boolean {
  const normalized = normalizePosixRelative(relativePath);
  if (normalized.length === 0) {
    return false;
  }
  for (const seg of normalized.split("/")) {
    if (HEAVY_EXCLUDED_DIR_NAMES.has(seg)) {
      return true;
    }
  }
  return false;
}

/**
 * Parses `.gitignore` file contents into deterministic, ReDoS-free rules
 * scoped to `baseDir` (empty string for root `.gitignore`, or relative POSIX
 * subpath for nested `.gitignore` files).
 *
 * Complexity: Time `O(N)`, Space `O(N)` where `N` is `content.length`.
 *
 * @param content Raw UTF-8 `.gitignore` document text.
 * @param baseDir Source-relative directory containing this `.gitignore` (default `""`).
 * @returns Ordered `GitignoreRule` array.
 */
export function parseGitignoreRules(
  content: string,
  baseDir = "",
): readonly GitignoreRule[] {
  const cleanBaseDir = normalizePosixRelative(baseDir);
  const lines = content.split(/\r?\n/);
  const rules: GitignoreRule[] = [];

  for (const rawLine of lines) {
    let body = trimTrailingUnescapedSpaces(rawLine);
    if (body.length === 0) {
      continue;
    }
    if (body.startsWith("#")) {
      continue;
    }

    let negated = false;
    if (body.startsWith("!")) {
      negated = true;
      body = body.slice(1);
    } else if (body.startsWith("\\#") || body.startsWith("\\!")) {
      body = body.slice(1);
    }

    if (body.length === 0) {
      continue;
    }

    let directoryOnly = false;
    while (
      body.endsWith("/") &&
      !(body.length >= 2 && body[body.length - 2] === "\\")
    ) {
      directoryOnly = true;
      body = body.slice(0, -1);
    }

    if (body.length === 0) {
      continue;
    }

    const hadLeadingSlash = body.startsWith("/");
    while (body.startsWith("/")) {
      body = body.slice(1);
    }

    if (body.length === 0) {
      continue;
    }

    const rawSegments = splitUnescapedSlashes(body).filter(
      (seg) => seg.length > 0 && seg !== ".",
    );
    if (rawSegments.length === 0) {
      continue;
    }

    const anchored = hadLeadingSlash || rawSegments.length > 1;
    const patternSegments: string[] = [];
    for (const seg of rawSegments) {
      const normalizedSeg = unescapeNonGlobChars(seg).normalize("NFC");
      if (
        normalizedSeg === "**" &&
        patternSegments[patternSegments.length - 1] === "**"
      ) {
        continue;
      }
      patternSegments.push(normalizedSeg);
    }

    if (patternSegments.length === 0) {
      continue;
    }

    // `**/foo` is anchored across arbitrary depth via leading `**`.
    const effectiveAnchored = anchored || patternSegments[0] === "**";

    rules.push({
      baseDir: cleanBaseDir,
      pattern: body.normalize("NFC"),
      negated,
      directoryOnly,
      anchored: effectiveAnchored,
      patternSegments,
    });
  }

  return rules;
}

/**
 * Evaluates whether `relativePath` (or any of its ancestor directories) is
 * ignored by an ordered sequence of `GitignoreRule` entries using linear
 * segment dynamic programming with zero `RegExp` evaluation.
 *
 * Complexity: Time `O(D * R * S)` where `D` is path depth, `R` is rule count,
 * and `S` is average segment length; Space `O(S)`.
 *
 * @param relativePath Source-relative POSIX or OS path.
 * @param rules Ordered root-to-nested `GitignoreRule` array.
 * @param isDirectory Whether `relativePath` refers to a directory (default `false`).
 * @returns `true` if `relativePath` or an ancestor directory is ignored.
 */
export function isPathIgnoredByGitignore(
  relativePath: string,
  rules: readonly GitignoreRule[],
  isDirectory = false,
): boolean {
  if (rules.length === 0) {
    return false;
  }
  const normalized = normalizePosixRelative(relativePath);
  if (normalized.length === 0) {
    return false;
  }
  const segments = normalized.split("/").filter((seg) => seg.length > 0);
  if (segments.length === 0) {
    return false;
  }

  // If any ancestor directory is ignored, descendants remain excluded per Git semantics.
  for (let prefixLen = 1; prefixLen < segments.length; prefixLen += 1) {
    if (evaluateRulesAtPath(segments.slice(0, prefixLen), rules, true)) {
      return true;
    }
  }

  return evaluateRulesAtPath(segments, rules, isDirectory);
}

function isPathInsideRealRoot(realRoot: string, targetPath: string): boolean {
  const rel = relative(realRoot, targetPath);
  if (rel === "") {
    return true;
  }
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Walks `rootDir` in sorted breadth-first order to collect root + nested
 * `.gitignore` rules while excluding `HEAVY_EXCLUDED_DIR_NAMES`, symlinks, and
 * ignored directories before descending.
 *
 * Complexity: Time `O(D log D + F)` in non-ignored directories/files, Space `O(D + R)`.
 *
 * @param rootDir Local directory root of a `SourceRef`.
 * @param respectGitignore Whether `.gitignore` parsing is enabled (default `true`).
 * @returns Ordered `GitignoreRule` entries from root to nested directories.
 */
export function collectGitignoreRulesForRoot(
  rootDir: string,
  respectGitignore = true,
): readonly GitignoreRule[] {
  if (!respectGitignore) {
    return [];
  }
  const result = enumerateSourceTreeInternal(rootDir, {
    respectGitignore: true,
    excludeGlobs: [],
    maxWatchedFiles: Number.POSITIVE_INFINITY,
    countFiles: false,
  });
  return result.gitignoreRules;
}

interface InternalEnumerateOptions {
  readonly respectGitignore: boolean;
  readonly excludeGlobs: readonly string[];
  readonly maxWatchedFiles: number;
  readonly countFiles: boolean;
  readonly collectDirs?: string[];
}

function enumerateSourceTreeInternal(
  rootDir: string,
  options: InternalEnumerateOptions,
): SourcePreflightResult {
  let rootStats: Stats;
  let canonicalRoot: string;
  try {
    rootStats = lstatSync(rootDir);
    if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
      return {
        online: false,
        rootDir,
        fileCount: 0,
        exceededMaxFiles: false,
        gitignoreRules: [],
      };
    }
    canonicalRoot = realpathSync(rootDir);
  } catch {
    return {
      online: false,
      rootDir,
      fileCount: 0,
      exceededMaxFiles: false,
      gitignoreRules: [],
    };
  }

  const visitedRealDirs = new Set<string>([canonicalRoot]);
  const dirQueue: string[] = [canonicalRoot];
  const rules: GitignoreRule[] = [];
  let fileCount = 0;
  let exceededMaxFiles = false;

  if (options.collectDirs !== undefined) {
    options.collectDirs.push(canonicalRoot);
  }

  while (dirQueue.length > 0 && !exceededMaxFiles) {
    const currentDir = dirQueue.shift()!;
    const relDir = normalizePosixRelative(relative(canonicalRoot, currentDir));

    if (options.respectGitignore) {
      const gitignorePath = join(currentDir, ".gitignore");
      try {
        const giStat = lstatSync(gitignorePath);
        if (!giStat.isSymbolicLink() && giStat.isFile()) {
          const giContent = readFileSync(gitignorePath, "utf8");
          rules.push(...parseGitignoreRules(giContent, relDir));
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

      if (!isPathInsideRealRoot(canonicalRoot, realTarget)) {
        continue;
      }

      const relPath = normalizePosixRelative(relative(canonicalRoot, fullPath));
      if (relPath.length === 0) {
        continue;
      }

      if (entryStats.isDirectory()) {
        if (
          options.respectGitignore &&
          isPathIgnoredByGitignore(relPath, rules, true)
        ) {
          continue;
        }
        if (
          options.excludeGlobs.length > 0 &&
          !shouldIncludeVaultPath(relPath, [], options.excludeGlobs)
        ) {
          continue;
        }
        if (!visitedRealDirs.has(realTarget)) {
          visitedRealDirs.add(realTarget);
          dirQueue.push(realTarget);
          if (options.collectDirs !== undefined) {
            options.collectDirs.push(realTarget);
          }
        }
        continue;
      }

      if (!entryStats.isFile()) {
        continue;
      }

      if (
        options.respectGitignore &&
        isPathIgnoredByGitignore(relPath, rules, false)
      ) {
        continue;
      }

      if (
        options.excludeGlobs.length > 0 &&
        !shouldIncludeVaultPath(relPath, [], options.excludeGlobs)
      ) {
        continue;
      }

      if (options.countFiles) {
        fileCount += 1;
        if (fileCount > options.maxWatchedFiles) {
          exceededMaxFiles = true;
          break;
        }
      }
    }
  }

  return {
    online: true,
    rootDir,
    canonicalRoot,
    fileCount,
    exceededMaxFiles,
    gitignoreRules: rules,
  };
}

/**
 * Performs preflight enumeration of a `SourceRef` root directory, skipping
 * `HEAVY_EXCLUDED_DIR_NAMES`, symlinks, and `.gitignore`-ignored subtrees before
 * counting watched files against `maxWatchedFiles` (default `50_000`).
 *
 * Complexity: Time `O(min(F, maxWatchedFiles) * log D)`, Space `O(D + R)`.
 *
 * @param source `SourceRef` descriptor providing `respectGitignore` and `excludeGlobs`.
 * @param rootDir Resolved local filesystem directory path.
 * @param options Optional `maxWatchedFiles` override.
 * @returns `SourcePreflightResult` indicating online state, count, and collected rules.
 */
export function enumerateWatchedSourceFiles(
  source: SourceRef,
  rootDir: string,
  options: { readonly maxWatchedFiles?: number } = {},
): SourcePreflightResult {
  const maxWatchedFiles = options.maxWatchedFiles ?? DEFAULT_MAX_WATCHED_FILES;
  return enumerateSourceTreeInternal(rootDir, {
    respectGitignore: getSourceRefRespectGitignore(source),
    excludeGlobs: source.excludeGlobs,
    maxWatchedFiles,
    countFiles: true,
  });
}

function canonicalizeTargetPath(targetPath: string): string {
  const absPath = resolve(targetPath);
  if (existsSync(absPath)) {
    try {
      return realpathSync(absPath).normalize("NFC");
    } catch {
      return absPath.normalize("NFC");
    }
  }

  let cursor = absPath;
  const trailingSegments: string[] = [];
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) {
      return absPath.normalize("NFC");
    }
    trailingSegments.unshift(relative(parent, cursor));
    cursor = parent;
  }

  try {
    const realAncestor = realpathSync(cursor);
    return join(realAncestor, ...trailingSegments).normalize("NFC");
  } catch {
    return absPath.normalize("NFC");
  }
}

function buildOsFileId(stats: Stats): string | null {
  if (typeof stats.dev !== "number" || typeof stats.ino !== "number") {
    return null;
  }
  return `${String(stats.dev)}:${String(stats.ino)}`;
}

function sha256FileHex(filePath: string): string | null {
  try {
    const buf = readFileSync(filePath);
    return createHash("sha256").update(buf).digest("hex");
  } catch {
    return null;
  }
}

interface SelfWriteEntry {
  readonly sha256: string;
  readonly expiresAtMs: number;
}

interface WatchedSourceEntry {
  readonly source: SourceRef;
  readonly rootDir: string;
  readonly canonicalRoot: string;
  readonly respectGitignore: boolean;
  gitignoreRules: readonly GitignoreRule[];
  readonly handles: FsWatcherHandle[];
}

function defaultFsWatchFactory(
  rootDir: string,
  options: { readonly recursive: boolean },
  listener: (
    eventType: FsWatchEventType,
    filename: string | Buffer | null,
  ) => void,
): FsWatcherHandle {
  const watcher = watch(
    rootDir,
    { recursive: options.recursive, persistent: false },
    (eventType, filename) => {
      listener(eventType === "change" ? "change" : "rename", filename);
    },
  );
  return watcher;
}

function isUnsupportedRecursiveWatchError(error: unknown): boolean {
  if (error === null || typeof error !== "object") {
    return false;
  }
  const code = (error as { readonly code?: unknown }).code;
  return code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM";
}

/**
 * Manages `.gitignore`-aware, heavy-tree-guarded filesystem watchers per online
 * `SourceRef` with sliding debounce (`250ms`), max batch cap (`2000ms`),
 * burst coalescing, and `(canonicalPath, sha256)` self-write echo suppression.
 */
export class SourceRefWatcherManager {
  private readonly debounceMs: number;
  private readonly maxBatchMs: number;
  private readonly coalesceWindowMs: number;
  private readonly maxWatchedFiles: number;
  private readonly selfWriteTtlMs: number;
  private readonly fsWatchFactory: FsWatchFactory;
  private readonly nowMs: () => number;
  private readonly onBatch?: (
    batch: WatcherCoalescedBatch,
  ) => Promise<void> | void;
  private readonly onStatusChange?: (
    statuses: readonly SourceRefWatcherStatus[],
  ) => void;
  private readonly onError?: (error: Error) => void;
  private readonly reconcileRunner?: (
    manifest: VaultManifest,
    affectedSourceRefIds: readonly string[],
    events: readonly CoalescedFilesystemEvent[],
  ) => Promise<ReconcileVaultResult> | ReconcileVaultResult;

  private activeManifest: VaultManifest | null = null;
  private readonly watchedSources = new Map<string, WatchedSourceEntry>();
  private readonly statuses = new Map<string, SourceRefWatcherStatus>();
  private readonly selfWrites = new Map<string, SelfWriteEntry>();
  private pendingEvents: FilesystemWatchEvent[] = [];
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private maxBatchTimer: ReturnType<typeof setTimeout> | null = null;
  private flushChain: Promise<void> = Promise.resolve();
  private disposed = false;

  /**
   * Constructs a `SourceRefWatcherManager` with configurable timing, tree-size
   * guard, echo-suppression TTL, and injectable `fs.watch` factory.
   *
   * @param options Timing, watcher factory, and batch callback options.
   * @throws {Error} If any numeric threshold or duration is invalid.
   */
  constructor(options: SourceRefWatcherManagerOptions = {}) {
    this.debounceMs = options.debounceMs ?? DEFAULT_WATCHER_DEBOUNCE_MS;
    this.maxBatchMs = options.maxBatchMs ?? DEFAULT_WATCHER_MAX_BATCH_MS;
    this.coalesceWindowMs =
      options.coalesceWindowMs ?? DEFAULT_WATCHER_COALESCE_WINDOW_MS;
    this.maxWatchedFiles = options.maxWatchedFiles ?? DEFAULT_MAX_WATCHED_FILES;
    this.selfWriteTtlMs = options.selfWriteTtlMs ?? DEFAULT_SELF_WRITE_TTL_MS;
    this.fsWatchFactory = options.fsWatchFactory ?? defaultFsWatchFactory;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.onBatch = options.onBatch;
    this.onStatusChange = options.onStatusChange;
    this.onError = options.onError;
    this.reconcileRunner = options.reconcileRunner;

    if (!Number.isFinite(this.debounceMs) || this.debounceMs < 0) {
      throw new Error(
        `debounceMs must be a non-negative finite number; received ${String(this.debounceMs)}.`,
      );
    }
    if (!Number.isFinite(this.maxBatchMs) || this.maxBatchMs < 0) {
      throw new Error(
        `maxBatchMs must be a non-negative finite number; received ${String(this.maxBatchMs)}.`,
      );
    }
    if (!Number.isInteger(this.maxWatchedFiles) || this.maxWatchedFiles < 0) {
      throw new Error(
        `maxWatchedFiles must be a non-negative integer; received ${String(this.maxWatchedFiles)}.`,
      );
    }
    if (!Number.isFinite(this.selfWriteTtlMs) || this.selfWriteTtlMs < 0) {
      throw new Error(
        `selfWriteTtlMs must be a non-negative finite number; received ${String(this.selfWriteTtlMs)}.`,
      );
    }
  }

  /**
   * Starts watching all online `SourceRef` roots declared in `manifest`,
   * performing preflight enumeration and degrading cleanly when a source exceeds
   * `maxWatchedFiles`.
   *
   * @param manifest Active `VaultManifest`.
   * @param context Optional mount/root resolution context.
   * @returns Deterministic array of `SourceRefWatcherStatus` entries.
   */
  start(
    manifest: VaultManifest,
    context: SourceRefWatcherContext = {},
  ): readonly SourceRefWatcherStatus[] {
    this.disposed = false;
    return this.reload(manifest, context);
  }

  /**
   * Replaces active watchers with the `SourceRef` declarations in `manifest`,
   * closing any prior OS handles and resetting pending batch timers.
   *
   * @param manifest Updated `VaultManifest`.
   * @param context Optional mount/root resolution context.
   * @returns Updated `SourceRefWatcherStatus` list across all declared sources.
   */
  reload(
    manifest: VaultManifest,
    context: SourceRefWatcherContext = {},
  ): readonly SourceRefWatcherStatus[] {
    this.stopWatchersAndTimers();
    if (this.disposed) {
      return [];
    }

    this.activeManifest = manifest;

    const mountLookup =
      context.rootResolver === undefined && context.vaultBaseDir !== undefined
        ? new Map(
            resolveVaultMounts({
              manifest,
              vaultBaseDir: context.vaultBaseDir,
              env: context.env,
              mountsFilePath: context.mountsFilePath,
            }).sources.map((item) => [item.sourceRefId, item] as const),
          )
        : undefined;

    for (const source of manifest.sources) {
      let resolvedRoot: string | undefined;
      if (context.rootResolver !== undefined) {
        resolvedRoot = context.rootResolver(source.rootUri);
      } else if (mountLookup !== undefined) {
        const mount = mountLookup.get(source.id);
        if (mount?.state === "resolved") {
          resolvedRoot = mount.resolvedPath;
        }
      } else {
        try {
          resolvedRoot = resolveSourceRootUri(
            source.rootUri,
            context.env,
            context.vaultBaseDir,
          );
        } catch {
          resolvedRoot = undefined;
        }
      }

      if (resolvedRoot === undefined) {
        this.statuses.set(source.id, {
          sourceRefId: source.id,
          rootDir: source.rootUri,
          state: "offline",
          reason: "source_offline",
        });
        continue;
      }

      const preflight = enumerateWatchedSourceFiles(source, resolvedRoot, {
        maxWatchedFiles: this.maxWatchedFiles,
      });

      if (!preflight.online || preflight.canonicalRoot === undefined) {
        this.statuses.set(source.id, {
          sourceRefId: source.id,
          rootDir: resolvedRoot,
          state: "offline",
          reason: "source_offline",
        });
        continue;
      }

      if (preflight.exceededMaxFiles) {
        this.statuses.set(source.id, {
          sourceRefId: source.id,
          rootDir: resolvedRoot,
          canonicalRoot: preflight.canonicalRoot,
          state: "degraded",
          reason: "tree_too_large",
          fileCount: preflight.fileCount,
          maxWatchedFiles: this.maxWatchedFiles,
        });
        continue;
      }

      const entry: WatchedSourceEntry = {
        source,
        rootDir: resolvedRoot,
        canonicalRoot: preflight.canonicalRoot,
        respectGitignore: getSourceRefRespectGitignore(source),
        gitignoreRules: preflight.gitignoreRules,
        handles: [],
      };

      const attachOutcome = this.attachOsWatchers(entry);
      if (!attachOutcome.ok) {
        this.closeHandles(entry.handles);
        this.statuses.set(source.id, {
          sourceRefId: source.id,
          rootDir: resolvedRoot,
          canonicalRoot: preflight.canonicalRoot,
          state: "degraded",
          reason: "watcher_error",
          fileCount: preflight.fileCount,
          maxWatchedFiles: this.maxWatchedFiles,
          errorMessage: attachOutcome.errorMessage,
        });
        continue;
      }

      this.watchedSources.set(source.id, entry);
      this.statuses.set(source.id, {
        sourceRefId: source.id,
        rootDir: resolvedRoot,
        canonicalRoot: preflight.canonicalRoot,
        state: "watching",
        fileCount: preflight.fileCount,
        maxWatchedFiles: this.maxWatchedFiles,
      });
    }

    const nextStatuses = this.getStatuses();
    this.onStatusChange?.(nextStatuses);
    return nextStatuses;
  }

  /**
   * Returns current watcher statuses ordered identically to the active manifest's
   * `sources` array.
   *
   * @returns Immutable array of `SourceRefWatcherStatus`.
   */
  getStatuses(): readonly SourceRefWatcherStatus[] {
    if (this.activeManifest === null) {
      return [...this.statuses.values()];
    }
    const out: SourceRefWatcherStatus[] = [];
    for (const src of this.activeManifest.sources) {
      const status = this.statuses.get(src.id);
      if (status !== undefined) {
        out.push(status);
      }
    }
    return out;
  }

  /**
   * Registers a `(canonicalPath, sha256)` self-write echo suppression entry
   * with bounded TTL so Kveria's own atomic writes do not trigger reload loops.
   *
   * @param filePath Target file path written by Kveria.
   * @param sha256 Expected 64-char hex SHA-256 of the written file bytes.
   * @param ttlMs Optional TTL override in milliseconds.
   */
  recordSelfWrite(
    filePath: string,
    sha256: string,
    ttlMs: number = this.selfWriteTtlMs,
  ): void {
    const now = this.nowMs();
    this.pruneExpiredSelfWrites(now);
    const canonicalPath = canonicalizeTargetPath(filePath);
    const normalizedHash = sha256.trim().toLowerCase();

    if (this.selfWrites.size >= DEFAULT_MAX_SELF_WRITE_ENTRIES) {
      const oldestKey = this.selfWrites.keys().next().value;
      if (oldestKey !== undefined) {
        this.selfWrites.delete(oldestKey);
      }
    }

    // Re-insert so insertion order tracks recency.
    this.selfWrites.delete(canonicalPath);
    this.selfWrites.set(canonicalPath, {
      sha256: normalizedHash,
      expiresAtMs: now + Math.max(0, ttlMs),
    });
  }

  /**
   * Checks whether `(filePath, sha256)` matches an active unexpired self-write
   * echo suppression entry.
   *
   * @param filePath Candidate file path.
   * @param sha256 Current disk SHA-256 hex digest.
   * @returns `true` if the write matches a recent self-write entry.
   */
  hasSelfWrite(filePath: string, sha256: string): boolean {
    const now = this.nowMs();
    this.pruneExpiredSelfWrites(now);
    const canonicalPath = canonicalizeTargetPath(filePath);
    const entry = this.selfWrites.get(canonicalPath);
    if (entry === undefined) {
      return false;
    }
    if (entry.expiresAtMs < now) {
      this.selfWrites.delete(canonicalPath);
      return false;
    }
    return entry.sha256 === sha256.trim().toLowerCase();
  }

  /**
   * Processes one raw filesystem watch event for `sourceRefId`, applying heavy
   * directory exclusion, `.gitignore` filtering, symlink confinement,
   * `(canonicalPath, sha256)` echo suppression, and burst timer scheduling.
   *
   * @param sourceRefId Identifier of the watched `SourceRef`.
   * @param eventType Raw watch event kind (`"rename"` or `"change"`).
   * @param filename Relative path reported by the OS watcher.
   */
  handleRawWatchEvent(
    sourceRefId: string,
    eventType: FsWatchEventType,
    filename: string | Buffer | null,
  ): void {
    if (this.disposed || filename === null) {
      return;
    }

    const entry = this.watchedSources.get(sourceRefId);
    if (entry === undefined) {
      return;
    }

    const rawName = Buffer.isBuffer(filename)
      ? filename.toString("utf8")
      : filename;
    if (rawName.includes("\0") || rawName.trim().length === 0) {
      return;
    }

    const unified = rawName.replace(/\\/g, "/").trim();
    if (unified.split("/").includes("..")) {
      return;
    }

    const relPath = normalizePosixRelative(unified);
    if (relPath.length === 0) {
      return;
    }

    if (
      hasHeavyExcludedDirectorySegment(relPath) ||
      isAtomicTempArtifact(relPath)
    ) {
      return;
    }

    if (
      entry.respectGitignore &&
      (relPath === ".gitignore" || relPath.endsWith("/.gitignore"))
    ) {
      entry.gitignoreRules = collectGitignoreRulesForRoot(
        entry.canonicalRoot,
        true,
      );
    }

    const absPath = join(entry.canonicalRoot, relPath);
    let stat: Stats | undefined;
    try {
      stat = lstatSync(absPath);
    } catch {
      stat = undefined;
    }

    if (stat !== undefined) {
      if (stat.isSymbolicLink()) {
        return;
      }
      let realTarget: string;
      try {
        realTarget = realpathSync(absPath);
      } catch {
        return;
      }
      if (!isPathInsideRealRoot(entry.canonicalRoot, realTarget)) {
        return;
      }

      const isDir = stat.isDirectory();
      if (
        entry.respectGitignore &&
        isPathIgnoredByGitignore(relPath, entry.gitignoreRules, isDir)
      ) {
        return;
      }

      if (isDir) {
        return;
      }

      if (
        !shouldIncludeVaultPath(
          relPath,
          isCanvasPath(relPath)
            ? [...entry.source.includeGlobs, "**/*.kvcanvas", "**/*.kvflow"]
            : entry.source.includeGlobs,
          entry.source.excludeGlobs,
        )
      ) {
        return;
      }

      const diskSha256 = sha256FileHex(realTarget);
      if (diskSha256 !== null && this.hasSelfWrite(realTarget, diskSha256)) {
        return;
      }

      this.enqueueEvent({
        sourceRefId,
        relativePath: relPath,
        kind: eventType === "change" ? "change" : "rename",
        timestampMs: this.nowMs(),
        osFileId: buildOsFileId(stat),
      });
      return;
    }

    if (
      entry.respectGitignore &&
      isPathIgnoredByGitignore(relPath, entry.gitignoreRules, false)
    ) {
      return;
    }

    if (
      !shouldIncludeVaultPath(
        relPath,
        isCanvasPath(relPath)
          ? [...entry.source.includeGlobs, "**/*.kvcanvas"]
          : entry.source.includeGlobs,
        entry.source.excludeGlobs,
      )
    ) {
      return;
    }

    this.enqueueEvent({
      sourceRefId,
      relativePath: relPath,
      kind: "unlink",
      timestampMs: this.nowMs(),
      osFileId: null,
    });
  }

  /**
   * Immediately flushes any buffered filesystem events through burst coalescing,
   * optional `reconcileRunner`, and `onBatch`, awaiting any active flush.
   *
   * @returns Promise resolving once the drained batch has been reconciled and emitted.
   */
  async flush(): Promise<void> {
    this.clearTimers();
    const nextFlush = this.flushChain
      .catch(() => undefined)
      .then(async () => {
        if (this.disposed || this.activeManifest === null) {
          this.pendingEvents = [];
          return;
        }
        if (this.pendingEvents.length === 0) {
          return;
        }

        const drained = this.pendingEvents;
        this.pendingEvents = [];

        const coalesced = coalesceFilesystemEvents(
          drained,
          this.coalesceWindowMs,
        );
        if (coalesced.length === 0) {
          return;
        }

        const affectedSet = new Set<string>();
        for (const item of coalesced) {
          affectedSet.add(item.sourceRefId);
        }
        const affectedSourceRefIds = [...affectedSet].sort(compareStrings);

        const manifest = this.activeManifest;
        let reconcile: ReconcileVaultResult | undefined;
        if (this.reconcileRunner !== undefined) {
          reconcile = await this.reconcileRunner(
            manifest,
            affectedSourceRefIds,
            coalesced,
          );
        }

        if (this.disposed) {
          return;
        }

        await this.onBatch?.({
          vaultId: manifest.id,
          events: coalesced,
          affectedSourceRefIds,
          ...(reconcile !== undefined ? { reconcile } : {}),
        });
      });

    this.flushChain = nextFlush;
    await nextFlush;
  }

  /**
   * Stops all active OS filesystem watchers, clears pending debounce/batch
   * timers, and clears internal state idempotently.
   */
  close(): void {
    this.disposed = true;
    this.stopWatchersAndTimers();
    this.activeManifest = null;
    this.selfWrites.clear();
  }

  /** Alias for `close()` matching disposable lifecycle conventions. */
  dispose(): void {
    this.close();
  }

  private enqueueEvent(event: FilesystemWatchEvent): void {
    if (this.disposed) {
      return;
    }
    this.pendingEvents.push(event);

    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    const runScheduledFlush = (): void => {
      void this.flush().catch((error: unknown) => {
        if (this.disposed) {
          return;
        }
        const err = error instanceof Error ? error : new Error(String(error));
        this.onError?.(err);
      });
    };

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      runScheduledFlush();
    }, this.debounceMs);
    this.debounceTimer.unref?.();

    if (this.maxBatchTimer === null) {
      this.maxBatchTimer = setTimeout(() => {
        this.maxBatchTimer = null;
        runScheduledFlush();
      }, this.maxBatchMs);
      this.maxBatchTimer.unref?.();
    }
  }

  private attachOsWatchers(entry: WatchedSourceEntry): {
    readonly ok: boolean;
    readonly errorMessage?: string;
  } {
    const wireHandle = (handle: FsWatcherHandle, subDirRel: string): void => {
      handle.unref?.();
      handle.on?.("error", (err) => {
        this.markSourceWatcherError(entry.source.id, err);
      });
      entry.handles.push(handle);
      void subDirRel;
    };

    try {
      const recursiveHandle = this.fsWatchFactory(
        entry.canonicalRoot,
        { recursive: true },
        (eventType, filename) => {
          this.handleRawWatchEvent(entry.source.id, eventType, filename);
        },
      );
      wireHandle(recursiveHandle, "");
      return { ok: true };
    } catch (error: unknown) {
      if (!isUnsupportedRecursiveWatchError(error)) {
        const msg = error instanceof Error ? error.message : String(error);
        return { ok: false, errorMessage: msg };
      }
    }

    // Safe per-directory fallback when recursive fs.watch is unavailable.
    const dirsToWatch: string[] = [];
    const collected = enumerateSourceTreeInternal(entry.canonicalRoot, {
      respectGitignore: entry.respectGitignore,
      excludeGlobs: entry.source.excludeGlobs,
      maxWatchedFiles: this.maxWatchedFiles,
      countFiles: true,
      collectDirs: dirsToWatch,
    });
    if (collected.exceededMaxFiles) {
      return {
        ok: false,
        errorMessage: `Directory tree exceeded maxWatchedFiles (${this.maxWatchedFiles}) during fallback enumeration.`,
      };
    }

    try {
      for (const dirPath of dirsToWatch) {
        const relDir = normalizePosixRelative(
          relative(entry.canonicalRoot, dirPath),
        );
        const dirHandle = this.fsWatchFactory(
          dirPath,
          { recursive: false },
          (eventType, filename) => {
            if (filename === null) {
              return;
            }
            const nameStr = Buffer.isBuffer(filename)
              ? filename.toString("utf8")
              : filename;
            const joinedRel =
              relDir.length > 0 ? `${relDir}/${nameStr}` : nameStr;
            this.handleRawWatchEvent(entry.source.id, eventType, joinedRel);
          },
        );
        wireHandle(dirHandle, relDir);
      }
      return { ok: true };
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      return { ok: false, errorMessage: msg };
    }
  }

  private markSourceWatcherError(sourceRefId: string, error: Error): void {
    if (this.disposed) {
      return;
    }
    const existing = this.watchedSources.get(sourceRefId);
    if (existing !== undefined) {
      this.closeHandles(existing.handles);
      this.watchedSources.delete(sourceRefId);
      const prevStatus = this.statuses.get(sourceRefId);
      this.statuses.set(sourceRefId, {
        sourceRefId,
        rootDir: existing.rootDir,
        canonicalRoot: existing.canonicalRoot,
        state: "degraded",
        reason: "watcher_error",
        ...(prevStatus?.fileCount !== undefined
          ? { fileCount: prevStatus.fileCount }
          : {}),
        ...(prevStatus?.maxWatchedFiles !== undefined
          ? { maxWatchedFiles: prevStatus.maxWatchedFiles }
          : {}),
        errorMessage: error.message,
      });
      this.onStatusChange?.(this.getStatuses());
    }
  }

  private clearTimers(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.maxBatchTimer !== null) {
      clearTimeout(this.maxBatchTimer);
      this.maxBatchTimer = null;
    }
  }

  private closeHandles(handles: FsWatcherHandle[]): void {
    for (const handle of handles) {
      try {
        handle.close();
      } catch {
        // Ignore already-closed watcher errors during cleanup.
      }
    }
    handles.length = 0;
  }

  private stopWatchersAndTimers(): void {
    this.clearTimers();
    this.pendingEvents = [];
    for (const entry of this.watchedSources.values()) {
      this.closeHandles(entry.handles);
    }
    this.watchedSources.clear();
    this.statuses.clear();
  }

  private pruneExpiredSelfWrites(now: number): void {
    for (const [pathKey, entry] of this.selfWrites.entries()) {
      if (entry.expiresAtMs < now) {
        this.selfWrites.delete(pathKey);
      }
    }
  }
}
