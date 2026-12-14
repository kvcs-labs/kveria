import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  type Stats,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import {
  type EnvMap,
  getSourceRefAccess,
  matchesVaultGlob,
  normalizeVaultRelativePath,
  type RewrittenVaultLink,
  rewriteVaultLinks,
  shouldIncludeVaultPath,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import { resolveVaultMounts, type VaultMountsDocument } from "./mounts.ts";

/** Move or rename mapping scoped by `SourceRef` ID and source-relative POSIX path. */
export interface VaultSourceLinkMove {
  /** Original `SourceRef.id` where the target note previously lived. */
  readonly oldSourceRefId: string;
  /** Original relative path inside `oldSourceRefId`. */
  readonly oldRelativePath: string;
  /** Destination `SourceRef.id` where the target note now lives. */
  readonly newSourceRefId: string;
  /** Destination relative path inside `newSourceRefId`. */
  readonly newRelativePath: string;
}

/** Applied or planned incoming-link rewrite for a single writable Markdown file. */
export interface RewrittenVaultFileEntry {
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly filePath: string;
  readonly written: boolean;
  readonly rewrites: readonly RewrittenVaultLink[];
}

/** Incoming-link match inside a `read-only` `SourceRef` that was strictly skipped. */
export interface SkippedReadOnlyLinkFile {
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly filePath: string;
  readonly reason: "source-read-only";
  readonly rewrites: readonly RewrittenVaultLink[];
}

/** Options accepted by `rewriteVaultIncomingLinks` and `planVaultLinkRewrites`. */
export interface RewriteVaultIncomingLinksOptions {
  /** Vault manifest declaring `sources` and `access` policies. */
  readonly manifest: VaultManifest;
  /** One or more file moves/renames whose incoming links should be updated. */
  readonly moves: readonly VaultSourceLinkMove[];
  /** Directory containing `*.vault.jsonc` for resolving relative `SourceRef.rootUri`s. */
  readonly vaultBaseDir?: string;
  /** Optional environment overrides (defaults to `process.env`). */
  readonly env?: EnvMap;
  /** Optional explicit path overriding `$KVERIA_STATE_PATH/vault-mounts.json`. */
  readonly mountsFilePath?: string;
  /** Optional preloaded mounts document. */
  readonly mountsDocument?: VaultMountsDocument;
  /** Optional custom root resolver overriding `resolveVaultMounts`. */
  readonly rootResolver?: (rootUri: string) => string;
  /** When `true`, plans rewrites without modifying any files on disk (default `false`). */
  readonly dryRun?: boolean;
  /** Whether link path matching is case-insensitive (default `false`). */
  readonly caseInsensitive?: boolean;
  /** Markdown file extensions eligible for rewriting (default `[".md", ".markdown"]`). */
  readonly markdownExtensions?: readonly string[];
}

/** Deterministic report returned by `rewriteVaultIncomingLinks` and `planVaultLinkRewrites`. */
export interface RewriteVaultIncomingLinksResult {
  readonly vaultId: string;
  readonly dryRun: boolean;
  readonly scannedFileCount: number;
  readonly updatedFiles: readonly RewrittenVaultFileEntry[];
  readonly skippedReadOnlyFiles: readonly SkippedReadOnlyLinkFile[];
  readonly skippedSymlinkPaths: readonly string[];
  readonly offlineSourceIds: readonly string[];
  readonly totalRewritesApplied: number;
  readonly totalRewritesSkippedReadOnly: number;
}

interface ScopedSourceRoot {
  readonly sourceRef: SourceRef;
  readonly access: "read-only" | "read-write";
  readonly rootDir: string;
  readonly canonicalRoot: string;
}

interface CollectedMarkdownFile {
  readonly sourceRefId: string;
  readonly access: "read-only" | "read-write";
  readonly canonicalRoot: string;
  readonly relativePath: string;
  readonly realFilePath: string;
}

const DEFAULT_MARKDOWN_EXTENSIONS = [".md", ".markdown"] as const;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function toPosixPath(fsPath: string): string {
  return fsPath.replace(/\\/g, "/").normalize("NFC");
}

function isInsideRealRoot(realRoot: string, targetPath: string): boolean {
  const rel = relative(realRoot, targetPath);
  if (rel === "") {
    return true;
  }
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function hasSymlinkComponentBetween(
  realRoot: string,
  candidatePath: string,
): boolean {
  const rel = relative(realRoot, candidatePath);
  if (rel.length === 0) {
    return false;
  }
  const segments = rel.split(/[\\/]+/).filter((seg) => seg.length > 0);
  let cursor = realRoot;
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

function writeFileAtomicallyConfined(
  canonicalRoot: string,
  targetPath: string,
  content: string,
): void {
  const stat = lstatSync(targetPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(
      `Refusing to rewrite non-regular or symlinked file: ${targetPath}`,
    );
  }
  const realTarget = realpathSync(targetPath);
  if (
    !isInsideRealRoot(canonicalRoot, realTarget) ||
    hasSymlinkComponentBetween(canonicalRoot, targetPath)
  ) {
    throw new Error(
      `Refusing to write outside confined SourceRef root: ${targetPath}`,
    );
  }

  const dir = dirname(realTarget);
  mkdirSync(dir, { recursive: true });
  const tempPath = `${realTarget}.tmp-${process.pid}-${globalThis.crypto.randomUUID()}`;
  try {
    writeFileSync(tempPath, content, "utf8");
    renameSync(tempPath, realTarget);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

function isMarkdownExtension(
  relPath: string,
  extensions: ReadonlySet<string>,
): boolean {
  const dotIdx = relPath.lastIndexOf(".");
  const slashIdx = relPath.lastIndexOf("/");
  if (dotIdx === -1 || dotIdx < slashIdx) {
    return false;
  }
  return extensions.has(relPath.slice(dotIdx).toLowerCase());
}

function resolveSourceRoots(
  options: RewriteVaultIncomingLinksOptions,
  offlineSourceIds: string[],
  skippedSymlinkPaths: string[],
): ReadonlyMap<string, ScopedSourceRoot> {
  const roots = new Map<string, ScopedSourceRoot>();
  const mountLookup =
    options.rootResolver === undefined && options.vaultBaseDir !== undefined
      ? new Map(
          resolveVaultMounts({
            manifest: options.manifest,
            vaultBaseDir: options.vaultBaseDir,
            env: options.env,
            mountsFilePath: options.mountsFilePath,
            mountsDocument: options.mountsDocument,
          }).sources.map((item) => [item.sourceRefId, item] as const),
        )
      : undefined;

  for (const source of options.manifest.sources) {
    let resolvedDir: string | undefined;
    if (options.rootResolver !== undefined) {
      resolvedDir = options.rootResolver(source.rootUri);
    } else if (mountLookup !== undefined) {
      const mount = mountLookup.get(source.id);
      if (mount?.state === "resolved") {
        resolvedDir = mount.resolvedPath;
      }
    } else {
      resolvedDir = source.rootUri;
    }

    if (resolvedDir === undefined || resolvedDir.trim().length === 0) {
      offlineSourceIds.push(source.id);
      continue;
    }

    let rootStats: Stats;
    let canonicalRoot: string;
    try {
      rootStats = lstatSync(resolvedDir);
      if (rootStats.isSymbolicLink()) {
        skippedSymlinkPaths.push(resolvedDir);
        offlineSourceIds.push(source.id);
        continue;
      }
      if (!rootStats.isDirectory()) {
        offlineSourceIds.push(source.id);
        continue;
      }
      canonicalRoot = realpathSync(resolvedDir);
    } catch {
      offlineSourceIds.push(source.id);
      continue;
    }

    roots.set(source.id, {
      sourceRef: source,
      access: getSourceRefAccess(source),
      rootDir: resolvedDir,
      canonicalRoot,
    });
  }

  return roots;
}

function collectMarkdownFilesForRoot(
  scopedRoot: ScopedSourceRoot,
  extensions: ReadonlySet<string>,
  skippedSymlinkPaths: string[],
): CollectedMarkdownFile[] {
  const files: CollectedMarkdownFile[] = [];
  const visitedRealDirs = new Set<string>([scopedRoot.canonicalRoot]);
  const pendingDirs: string[] = [scopedRoot.canonicalRoot];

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
          skippedSymlinkPaths.push(fullPath);
          continue;
        }
        realTarget = realpathSync(fullPath);
      } catch {
        continue;
      }

      if (!isInsideRealRoot(scopedRoot.canonicalRoot, realTarget)) {
        skippedSymlinkPaths.push(fullPath);
        continue;
      }

      const relRaw = relative(scopedRoot.canonicalRoot, realTarget).replace(
        /\\/g,
        "/",
      );
      let relPath: string;
      try {
        relPath = normalizeVaultRelativePath(relRaw, { allowRootDot: false });
      } catch {
        continue;
      }

      if (entryStats.isDirectory()) {
        const dirProbe = `${relPath}/_`;
        const dirExcluded = scopedRoot.sourceRef.excludeGlobs.some(
          (glob) =>
            matchesVaultGlob(relPath, glob) || matchesVaultGlob(dirProbe, glob),
        );
        if (!dirExcluded && !visitedRealDirs.has(realTarget)) {
          visitedRealDirs.add(realTarget);
          pendingDirs.push(realTarget);
        }
        continue;
      }

      if (!entryStats.isFile()) {
        continue;
      }

      if (
        !shouldIncludeVaultPath(
          relPath,
          scopedRoot.sourceRef.includeGlobs,
          scopedRoot.sourceRef.excludeGlobs,
        )
      ) {
        continue;
      }

      if (!isMarkdownExtension(relPath, extensions)) {
        continue;
      }

      files.push({
        sourceRefId: scopedRoot.sourceRef.id,
        access: scopedRoot.access,
        canonicalRoot: scopedRoot.canonicalRoot,
        relativePath: relPath,
        realFilePath: realTarget,
      });
    }
  }

  files.sort((a, b) => compareStrings(a.relativePath, b.relativePath));
  return files;
}

function applyCombinedNonOverlappingEdits(
  text: string,
  edits: readonly RewrittenVaultLink[],
): string {
  if (edits.length === 0) {
    return text;
  }
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  const parts: string[] = [];
  let cursor = 0;
  for (const edit of sorted) {
    if (edit.start < cursor) {
      continue;
    }
    parts.push(text.slice(cursor, edit.start));
    parts.push(edit.rewrittenMatch);
    cursor = edit.end;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
}

/**
 * Scans all online Vault `SourceRef`s with strict `lstatSync` symlink rejection
 * and `realpathSync` root confinement, rewriting incoming Markdown relative
 * links/images and Obsidian wikilinks/embeds across `read-write` `SourceRef`s
 * while **strictly skipping `read-only` `SourceRef`s** (and reporting any
 * skipped read-only files cleanly).
 *
 * Complexity: Time `O(F + T)` where `F` is online Markdown files and `T` is
 * total Markdown bytes scanned; Space `O(F + M)`.
 *
 * @param options Vault manifest, move descriptors, root resolution, and `dryRun` flag.
 * @returns Deterministic rewrite report listing updated files, skipped read-only files, and skipped symlinks.
 */
export function rewriteVaultIncomingLinks(
  options: RewriteVaultIncomingLinksOptions,
): RewriteVaultIncomingLinksResult {
  const dryRun = options.dryRun ?? false;
  const caseInsensitive = options.caseInsensitive ?? false;
  const extensions = new Set(
    (options.markdownExtensions ?? DEFAULT_MARKDOWN_EXTENSIONS).map((ext) =>
      ext.toLowerCase(),
    ),
  );

  const offlineSourceIds: string[] = [];
  const skippedSymlinkPaths: string[] = [];
  const roots = resolveSourceRoots(
    options,
    offlineSourceIds,
    skippedSymlinkPaths,
  );

  const allFiles: CollectedMarkdownFile[] = [];
  for (const source of options.manifest.sources) {
    const scopedRoot = roots.get(source.id);
    if (scopedRoot === undefined) {
      continue;
    }
    const rootFiles = collectMarkdownFilesForRoot(
      scopedRoot,
      extensions,
      skippedSymlinkPaths,
    );
    for (const file of rootFiles) {
      allFiles.push(file);
    }
  }

  if (options.moves.length === 0) {
    return {
      vaultId: options.manifest.id,
      dryRun,
      scannedFileCount: allFiles.length,
      updatedFiles: [],
      skippedReadOnlyFiles: [],
      skippedSymlinkPaths: skippedSymlinkPaths.sort(compareStrings),
      offlineSourceIds,
      totalRewritesApplied: 0,
      totalRewritesSkippedReadOnly: 0,
    };
  }

  const normalizedMoves: VaultSourceLinkMove[] = [];
  const absMoves: Array<{
    readonly oldPath: string;
    readonly newPath: string;
  }> = [];
  const moveByNewLocation = new Map<string, VaultSourceLinkMove>();

  for (const move of options.moves) {
    const oldRel = normalizeVaultRelativePath(move.oldRelativePath, {
      allowRootDot: false,
    });
    const newRel = normalizeVaultRelativePath(move.newRelativePath, {
      allowRootDot: false,
    });
    const normalizedMove: VaultSourceLinkMove = {
      oldSourceRefId: move.oldSourceRefId,
      oldRelativePath: oldRel,
      newSourceRefId: move.newSourceRefId,
      newRelativePath: newRel,
    };
    normalizedMoves.push(normalizedMove);
    moveByNewLocation.set(`${move.newSourceRefId}\0${newRel}`, normalizedMove);

    const oldRoot = roots.get(move.oldSourceRefId);
    const newRoot = roots.get(move.newSourceRefId);
    if (oldRoot !== undefined && newRoot !== undefined) {
      absMoves.push({
        oldPath: toPosixPath(join(oldRoot.canonicalRoot, oldRel)),
        newPath: toPosixPath(join(newRoot.canonicalRoot, newRel)),
      });
    }
  }

  // Build known paths across the vault for wikilink disambiguation.
  const docsBySourceAndRel = new Set<string>(
    allFiles.map((f) => `${f.sourceRefId}\0${f.relativePath}`),
  );
  const allKnownRelPaths = allFiles.map((file) => file.relativePath);
  const knownAbsPaths = allFiles.map((file) => toPosixPath(file.realFilePath));

  const updatedFiles: RewrittenVaultFileEntry[] = [];
  const skippedReadOnlyFiles: SkippedReadOnlyLinkFile[] = [];
  let totalRewritesApplied = 0;
  let totalRewritesSkippedReadOnly = 0;

  for (const file of allFiles) {
    let originalText: string;
    try {
      const stat = lstatSync(file.realFilePath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        skippedSymlinkPaths.push(file.realFilePath);
        continue;
      }
      originalText = readFileSync(file.realFilePath, "utf8");
    } catch {
      continue;
    }

    const selfMove = moveByNewLocation.get(
      `${file.sourceRefId}\0${file.relativePath}`,
    );

    // 1. Wikilinks and SourceRef-root-anchored Markdown links (`/dir/note.md`) use SourceRef-relative paths.
    // If another SourceRef moved a path that collides with an unmoved file in this file's own SourceRef, skip that move for logical wikilinks.
    const logicalMovesForFile = normalizedMoves
      .filter(
        (m) =>
          m.oldSourceRefId === file.sourceRefId ||
          !docsBySourceAndRel.has(`${file.sourceRefId}\0${m.oldRelativePath}`),
      )
      .map((m) => ({
        oldPath: m.oldRelativePath,
        newPath: m.newRelativePath,
      }));
    const logicalPrevSourcePath =
      selfMove !== undefined && selfMove.oldSourceRefId === file.sourceRefId
        ? selfMove.oldRelativePath
        : file.relativePath;
    const logicalResult = rewriteVaultLinks(originalText, {
      sourcePath: file.relativePath,
      previousSourcePath: logicalPrevSourcePath,
      moves: logicalMovesForFile,
      knownPaths: allKnownRelPaths,
      caseInsensitive,
    });
    const wikilinkEdits = logicalResult.rewrites.filter(
      (r) => r.syntax === "wikilink",
    );
    const sameSourceRootAnchoredIds = new Set<string>(
      normalizedMoves
        .filter(
          (m) =>
            m.oldSourceRefId === file.sourceRefId &&
            m.newSourceRefId === file.sourceRefId,
        )
        .map((m) => `/${m.oldRelativePath}`),
    );
    const rootAnchoredMarkdownEdits = logicalResult.rewrites.filter((r) => {
      if (r.syntax !== "markdown" || !r.oldTarget.startsWith("/")) {
        return false;
      }
      let decodedTarget = r.oldTarget;
      if (decodedTarget.includes("%")) {
        try {
          decodedTarget = decodeURIComponent(decodedTarget);
        } catch {
          // Keep raw target if percent escape is malformed.
        }
      }
      return (
        sameSourceRootAnchoredIds.has(decodedTarget) ||
        sameSourceRootAnchoredIds.has(`${decodedTarget}.md`) ||
        sameSourceRootAnchoredIds.has(`${decodedTarget}.markdown`)
      );
    });

    // 2. Relative Markdown links use real POSIX filesystem paths (supports same-SourceRef, cross-SourceRef, and moved-file outgoing links).
    const selfOldRoot =
      selfMove !== undefined ? roots.get(selfMove.oldSourceRefId) : undefined;
    const absPrevSourcePath =
      selfMove !== undefined && selfOldRoot !== undefined
        ? toPosixPath(join(selfOldRoot.canonicalRoot, selfMove.oldRelativePath))
        : toPosixPath(file.realFilePath);
    const absResult =
      absMoves.length > 0
        ? rewriteVaultLinks(originalText, {
            sourcePath: toPosixPath(file.realFilePath),
            previousSourcePath: absPrevSourcePath,
            moves: absMoves,
            knownPaths: knownAbsPaths,
            caseInsensitive,
          })
        : undefined;
    const relativeMarkdownEdits =
      absResult !== undefined
        ? absResult.rewrites.filter(
            (r) => r.syntax === "markdown" && !r.oldTarget.startsWith("/"),
          )
        : [];

    const combinedEdits = [
      ...wikilinkEdits,
      ...rootAnchoredMarkdownEdits,
      ...relativeMarkdownEdits,
    ].sort((a, b) => a.start - b.start || a.end - b.end);
    if (combinedEdits.length === 0) {
      continue;
    }

    if (file.access === "read-only") {
      skippedReadOnlyFiles.push({
        sourceRefId: file.sourceRefId,
        relativePath: file.relativePath,
        filePath: file.realFilePath,
        reason: "source-read-only",
        rewrites: combinedEdits,
      });
      totalRewritesSkippedReadOnly += combinedEdits.length;
      continue;
    }

    const nextText = applyCombinedNonOverlappingEdits(
      originalText,
      combinedEdits,
    );
    if (nextText === originalText) {
      continue;
    }

    let written = false;
    if (!dryRun) {
      writeFileAtomicallyConfined(
        file.canonicalRoot,
        file.realFilePath,
        nextText,
      );
      written = true;
    }

    updatedFiles.push({
      sourceRefId: file.sourceRefId,
      relativePath: file.relativePath,
      filePath: file.realFilePath,
      written,
      rewrites: combinedEdits,
    });
    totalRewritesApplied += combinedEdits.length;
  }

  return {
    vaultId: options.manifest.id,
    dryRun,
    scannedFileCount: allFiles.length,
    updatedFiles,
    skippedReadOnlyFiles,
    skippedSymlinkPaths: [...new Set(skippedSymlinkPaths)].sort(compareStrings),
    offlineSourceIds,
    totalRewritesApplied,
    totalRewritesSkippedReadOnly,
  };
}

/**
 * Convenience dry-run planner that inspects incoming links across the Vault
 * without writing any files on disk.
 *
 * @param options Vault manifest, move descriptors, and root resolution options.
 * @returns Deterministic rewrite plan with `dryRun: true`.
 */
export function planVaultLinkRewrites(
  options: Omit<RewriteVaultIncomingLinksOptions, "dryRun">,
): RewriteVaultIncomingLinksResult {
  return rewriteVaultIncomingLinks({
    ...options,
    dryRun: true,
  });
}
