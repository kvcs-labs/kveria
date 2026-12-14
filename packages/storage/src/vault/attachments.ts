import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
  type Stats,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  buildAttachmentCandidateFilenames,
  buildKveriaMediaUrl,
  computePosixRelativePath,
  DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID,
  type EnvMap,
  extractVaultLinks,
  type FindUnusedVaultAttachmentsResult,
  formatAttachmentMarkdownLink,
  getPosixDirname,
  getSourceRefAccess,
  getSourceRefAllowBinaryAttachments,
  getVaultAttachmentStorageMode,
  MAX_ATTACHMENT_BINARY_BYTES,
  normalizePosixPath,
  normalizeVaultRelativePath,
  parseKveriaMediaUrl,
  resolvePosixPath,
  resolveSafeAttachmentType,
  type SafeAttachmentMimeType,
  SAFE_ATTACHMENT_EXTENSIONS,
  sanitizeSvgBytes,
  shouldIncludeVaultPath,
  type SourceRef,
  type UnusedVaultAttachmentItem,
  type VaultAttachmentStorageMode,
  type VaultManifest,
} from "@kveria/core";
import type {
  DocLocatorRecord,
  VaultDatabase,
} from "../storage/vault-database.ts";
import { resolveVaultMounts, type VaultMountsDocument } from "./mounts.ts";
import { classifyMediaKind } from "./reconciler.ts";
import {
  allocateNonCollidingFileName,
  ensureManagedVaultHome,
  VaultTargetError,
} from "./target-resolver.ts";
import {
  HEAVY_EXCLUDED_DIR_NAMES,
  isPathIgnoredByGitignore,
  parseGitignoreRules,
  type GitignoreRule,
} from "./watcher.ts";

/** Options accepted by `saveVaultAttachment`. */
export interface SaveVaultAttachmentOptions {
  readonly manifest: VaultManifest;
  readonly vaultBaseDir: string;
  readonly bytes: Uint8Array;
  readonly mimeType?: string;
  readonly fileName?: string;
  readonly isClipboardPaste?: boolean;
  readonly altText?: string;
  readonly activeNotePath?: string;
  readonly activeSourceRefId?: string;
  readonly storageMode?: VaultAttachmentStorageMode;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly mountsDocument?: VaultMountsDocument;
  readonly database?: VaultDatabase;
  readonly now?: Date;
  readonly nowIso?: () => string;
  readonly idGenerator?: () => string;
}

/** Result returned by `saveVaultAttachment`. */
export interface SaveVaultAttachmentResult {
  readonly vaultId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly filePath: string;
  readonly fileName: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly mimeType: SafeAttachmentMimeType;
  readonly linkTarget: string;
  readonly markdown: string;
  readonly mediaUrl: string;
  readonly deduplicated: boolean;
  readonly fellBackToManagedHome: boolean;
  readonly manifest: VaultManifest;
  readonly manifestUpdated: boolean;
  readonly docId?: string;
  readonly registeredL0: boolean;
}

/** Options accepted by `findUnusedVaultAttachments`. */
export interface FindUnusedVaultAttachmentsOptions {
  readonly manifest: VaultManifest;
  readonly vaultBaseDir: string;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly mountsDocument?: VaultMountsDocument;
  readonly rootResolver?: (rootUri: string) => string;
  readonly caseInsensitive?: boolean;
}

interface ScopedOnlineRoot {
  readonly sourceRef: SourceRef;
  readonly canonicalRoot: string;
}

const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown"]);

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function hasControlCharsOrNul(raw: string): boolean {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function hasParentTraversalSegment(rawPath: string): boolean {
  return rawPath.split(/[\\/]+/).includes("..");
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

function buildOsFileId(stats: Stats): string | null {
  if (typeof stats.dev !== "number" || typeof stats.ino !== "number") {
    return null;
  }
  return `${String(stats.dev)}:${String(stats.ino)}`;
}

function sha256HexBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function listOnlineScopedRoots(options: {
  readonly manifest: VaultManifest;
  readonly vaultBaseDir: string;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly mountsDocument?: VaultMountsDocument;
}): readonly ScopedOnlineRoot[] {
  const report = resolveVaultMounts({
    manifest: options.manifest,
    vaultBaseDir: options.vaultBaseDir,
    env: options.env,
    mountsFilePath: options.mountsFilePath,
    mountsDocument: options.mountsDocument,
  });
  const sourceById = new Map(
    options.manifest.sources.map((src) => [src.id, src] as const),
  );
  const roots: ScopedOnlineRoot[] = [];
  for (const mount of report.sources) {
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      continue;
    }
    const sourceRef = sourceById.get(mount.sourceRefId);
    if (sourceRef === undefined || !existsSync(mount.resolvedPath)) {
      continue;
    }
    let stat: Stats;
    try {
      stat = lstatSync(mount.resolvedPath);
    } catch {
      continue;
    }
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

function resolveActiveNoteContext(
  activeNotePath: string,
  roots: readonly ScopedOnlineRoot[],
): {
  readonly root: ScopedOnlineRoot;
  readonly noteDir: string;
  readonly noteRelDir: string;
} {
  if (
    hasControlCharsOrNul(activeNotePath) ||
    activeNotePath.trim().length === 0 ||
    hasParentTraversalSegment(activeNotePath)
  ) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `activeNotePath contains invalid characters or traversal: "${activeNotePath}".`,
    );
  }

  const resolvedTarget = resolve(activeNotePath);

  if (existsSync(resolvedTarget)) {
    const stat = lstatSync(resolvedTarget);
    if (stat.isSymbolicLink()) {
      throw new VaultTargetError(
        "VAULT_SCOPE_VIOLATION",
        `Symbolic link activeNotePath is forbidden inside Vault scope: "${activeNotePath}".`,
      );
    }
    const realTarget = realpathSync(resolvedTarget);
    for (const root of roots) {
      if (
        isInsideCanonicalRoot(realTarget, root.canonicalRoot, true) &&
        !hasSymlinkBetween(root.canonicalRoot, realTarget)
      ) {
        const noteDir = stat.isDirectory() ? realTarget : dirname(realTarget);
        const relDir = relative(root.canonicalRoot, noteDir)
          .replace(/\\/g, "/")
          .normalize("NFC");
        return {
          root,
          noteDir,
          noteRelDir: relDir === "." ? "" : relDir,
        };
      }
    }
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `activeNotePath "${activeNotePath}" resides outside active Vault SourceRef roots.`,
    );
  }

  let cursor = resolvedTarget;
  const missingSegments: string[] = [];
  while (!existsSync(cursor)) {
    const parent = resolve(cursor, "..");
    if (parent === cursor) {
      throw new VaultTargetError(
        "VAULT_SCOPE_VIOLATION",
        `No existing ancestor directory for "${activeNotePath}".`,
      );
    }
    missingSegments.unshift(relative(parent, cursor));
    cursor = parent;
  }

  const ancestorStat = lstatSync(cursor);
  if (ancestorStat.isSymbolicLink() || !ancestorStat.isDirectory()) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `Unsafe ancestor directory for "${activeNotePath}".`,
    );
  }

  const canonicalAncestor = realpathSync(cursor);
  const canonicalTarget =
    missingSegments.length > 0
      ? join(canonicalAncestor, ...missingSegments)
      : canonicalAncestor;

  for (const root of roots) {
    if (
      isInsideCanonicalRoot(canonicalTarget, root.canonicalRoot, false) &&
      !hasSymlinkBetween(root.canonicalRoot, canonicalAncestor)
    ) {
      const noteDir = dirname(canonicalTarget);
      const relDir = relative(root.canonicalRoot, noteDir)
        .replace(/\\/g, "/")
        .normalize("NFC");
      return {
        root,
        noteDir,
        noteRelDir: relDir === "." ? "" : relDir,
      };
    }
  }

  throw new VaultTargetError(
    "VAULT_SCOPE_VIOLATION",
    `activeNotePath "${activeNotePath}" resides outside active Vault SourceRef roots.`,
  );
}

function ensureConfinedDirectoryNoSymlinks(
  canonicalRoot: string,
  targetDir: string,
  sourceRefId: string,
): string {
  if (!isInsideCanonicalRoot(targetDir, canonicalRoot, true)) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `Attachment target directory escapes SourceRef "${sourceRefId}" root.`,
      sourceRefId,
    );
  }

  const rel = relative(canonicalRoot, targetDir);
  if (rel.length > 0) {
    const segments = rel.split(/[\\/]+/).filter((seg) => seg.length > 0);
    let cursor = canonicalRoot;
    for (const seg of segments) {
      cursor = join(cursor, seg);
      if (existsSync(cursor)) {
        const stat = lstatSync(cursor);
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          throw new VaultTargetError(
            "VAULT_SCOPE_VIOLATION",
            `Attachment directory segment cannot be a symlink or non-directory: "${cursor}".`,
            sourceRefId,
          );
        }
      } else {
        mkdirSync(cursor, { recursive: false });
      }
    }
  }

  const realTargetDir = realpathSync(targetDir);
  if (!isInsideCanonicalRoot(realTargetDir, canonicalRoot, true)) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `Resolved attachment directory escapes SourceRef "${sourceRefId}" root.`,
      sourceRefId,
    );
  }
  return realTargetDir;
}

function writeBinaryFileAtomicallyNoFollow(
  targetDir: string,
  fileName: string,
  bytes: Uint8Array,
): string {
  const destination = join(targetDir, fileName);
  if (existsSync(destination)) {
    const existingStat = lstatSync(destination);
    if (existingStat.isSymbolicLink()) {
      throw new VaultTargetError(
        "VAULT_SCOPE_VIOLATION",
        `Refusing to overwrite symbolic link destination: "${destination}".`,
      );
    }
  }

  const tempPath = join(
    targetDir,
    `.kveria-att-${process.pid}-${randomUUID()}.tmp`,
  );
  const openFlags =
    fsConstants.O_CREAT |
    fsConstants.O_EXCL |
    fsConstants.O_WRONLY |
    (fsConstants.O_NOFOLLOW ?? 0);

  let fd: number | undefined;
  try {
    fd = openSync(tempPath, openFlags, 0o600);
    let offset = 0;
    while (offset < bytes.byteLength) {
      const written = writeSync(
        fd,
        bytes,
        offset,
        bytes.byteLength - offset,
        offset,
      );
      if (written <= 0) {
        throw new Error("Short write while persisting attachment bytes.");
      }
      offset += written;
    }
    closeSync(fd);
    fd = undefined;
    renameSync(tempPath, destination);
    return realpathSync(destination);
  } catch (error: unknown) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore secondary close error during cleanup.
      }
    }
    rmSync(tempPath, { force: true });
    throw error;
  }
}

function findExactSha256MatchInDir(
  targetDir: string,
  targetBytes: Uint8Array,
  targetSha256: string,
): { readonly fileName: string; readonly filePath: string } | null {
  let entries: string[];
  try {
    entries = readdirSync(targetDir).sort(compareStrings);
  } catch {
    return null;
  }

  for (const entryName of entries) {
    const fullPath = join(targetDir, entryName);
    let stat: Stats;
    try {
      stat = lstatSync(fullPath);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      continue;
    }
    if (stat.size !== targetBytes.byteLength) {
      continue;
    }
    let existingBytes: Buffer;
    try {
      existingBytes = readFileSync(fullPath);
    } catch {
      continue;
    }
    if (sha256HexBytes(existingBytes) === targetSha256) {
      return {
        fileName: entryName.normalize("NFC"),
        filePath: realpathSync(fullPath),
      };
    }
  }
  return null;
}

function isWritableBinarySource(source: SourceRef): boolean {
  return (
    getSourceRefAccess(source) === "read-write" &&
    getSourceRefAllowBinaryAttachments(source)
  );
}

function pickUniqueAssetsSourceId(sources: readonly SourceRef[]): string {
  const taken = new Set(sources.map((src) => src.id));
  if (!taken.has("assets")) {
    return "assets";
  }
  let idx = 1;
  while (taken.has(`assets-${idx}`)) {
    idx += 1;
  }
  return `assets-${idx}`;
}

function resolveManagedAssetsFallbackTarget(options: {
  readonly manifest: VaultManifest;
  readonly vaultBaseDir: string;
  readonly env?: EnvMap;
  readonly mountsFilePath?: string;
  readonly mountsDocument?: VaultMountsDocument;
  readonly roots: readonly ScopedOnlineRoot[];
}): {
  readonly manifest: VaultManifest;
  readonly manifestUpdated: boolean;
  readonly sourceRef: SourceRef;
  readonly canonicalRoot: string;
  readonly targetDir: string;
} {
  const rootById = new Map(
    options.roots.map((root) => [root.sourceRef.id, root] as const),
  );

  // 1. Prefer an explicit writable `assets` SourceRef when declared and binary-enabled.
  const explicitAssetsRoot = rootById.get("assets");
  if (
    explicitAssetsRoot !== undefined &&
    isWritableBinarySource(explicitAssetsRoot.sourceRef)
  ) {
    return {
      manifest: options.manifest,
      manifestUpdated: false,
      sourceRef: explicitAssetsRoot.sourceRef,
      canonicalRoot: explicitAssetsRoot.canonicalRoot,
      targetDir: explicitAssetsRoot.canonicalRoot,
    };
  }

  // 2. Next prefer `defaultTargetSourceId` if writable and binary-enabled.
  if (options.manifest.defaultTargetSourceId !== undefined) {
    const defaultRoot = rootById.get(options.manifest.defaultTargetSourceId);
    if (
      defaultRoot !== undefined &&
      isWritableBinarySource(defaultRoot.sourceRef)
    ) {
      const targetDir = ensureConfinedDirectoryNoSymlinks(
        defaultRoot.canonicalRoot,
        join(defaultRoot.canonicalRoot, "assets"),
        defaultRoot.sourceRef.id,
      );
      return {
        manifest: options.manifest,
        manifestUpdated: false,
        sourceRef: defaultRoot.sourceRef,
        canonicalRoot: defaultRoot.canonicalRoot,
        targetDir,
      };
    }
  }

  // 3. Next prefer Managed Vault Home `notes` if writable and binary-enabled.
  const notesRoot = rootById.get(DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID);
  if (notesRoot !== undefined && isWritableBinarySource(notesRoot.sourceRef)) {
    const targetDir = ensureConfinedDirectoryNoSymlinks(
      notesRoot.canonicalRoot,
      join(notesRoot.canonicalRoot, "assets"),
      notesRoot.sourceRef.id,
    );
    return {
      manifest: options.manifest,
      manifestUpdated: false,
      sourceRef: notesRoot.sourceRef,
      canonicalRoot: notesRoot.canonicalRoot,
      targetDir,
    };
  }

  // 4. Next use any other online writable binary-enabled SourceRef.
  const firstWritableBinary = options.roots.find((root) =>
    isWritableBinarySource(root.sourceRef),
  );
  if (firstWritableBinary !== undefined) {
    const targetDir = ensureConfinedDirectoryNoSymlinks(
      firstWritableBinary.canonicalRoot,
      join(firstWritableBinary.canonicalRoot, "assets"),
      firstWritableBinary.sourceRef.id,
    );
    return {
      manifest: options.manifest,
      manifestUpdated: false,
      sourceRef: firstWritableBinary.sourceRef,
      canonicalRoot: firstWritableBinary.canonicalRoot,
      targetDir,
    };
  }

  // 5. All declared sources are read-only or opt out of binary attachments.
  const hasWritableNonBinaryDefault = options.manifest.sources.some(
    (src) =>
      getSourceRefAccess(src) === "read-write" &&
      !getSourceRefAllowBinaryAttachments(src),
  );

  if (!hasWritableNonBinaryDefault) {
    const ensured = ensureManagedVaultHome({
      manifest: options.manifest,
      vaultBaseDir: options.vaultBaseDir,
      env: options.env,
      mountsFilePath: options.mountsFilePath,
      createDirOnDisk: true,
    });
    const canonicalHome = realpathSync(ensured.dirPath);
    const targetDir = ensureConfinedDirectoryNoSymlinks(
      canonicalHome,
      join(canonicalHome, "assets"),
      ensured.source.id,
    );
    return {
      manifest: ensured.manifest,
      manifestUpdated: ensured.manifestUpdated,
      sourceRef: ensured.source,
      canonicalRoot: canonicalHome,
      targetDir,
    };
  }

  // Provision a dedicated Managed Vault `assets` SourceRef when existing writable
  // sources explicitly disabled binary attachments (`allowBinaryAttachments: false`).
  const assetsId = pickUniqueAssetsSourceId(options.manifest.sources);
  const assetsRootPath = resolve(options.vaultBaseDir, "assets");
  if (existsSync(assetsRootPath)) {
    const stat = lstatSync(assetsRootPath);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new VaultTargetError(
        "VAULT_SCOPE_VIOLATION",
        `Managed Vault assets directory must be a non-symlink directory: "${assetsRootPath}".`,
        assetsId,
      );
    }
  } else {
    mkdirSync(assetsRootPath, { recursive: true });
  }
  const canonicalAssetsRoot = realpathSync(assetsRootPath);
  const newAssetsSource: SourceRef = {
    id: assetsId,
    label: "Assets",
    rootUri: "./assets",
    includeGlobs: ["**/*"],
    excludeGlobs: ["**/.git/**", "**/node_modules/**"],
    access: "read-write",
    allowBinaryAttachments: true,
  };
  const nextManifest: VaultManifest = {
    ...options.manifest,
    sources: [...options.manifest.sources, newAssetsSource],
  };
  return {
    manifest: nextManifest,
    manifestUpdated: true,
    sourceRef: newAssetsSource,
    canonicalRoot: canonicalAssetsRoot,
    targetDir: canonicalAssetsRoot,
  };
}

function stripFileExtension(fileName: string): string {
  const dotIdx = fileName.lastIndexOf(".");
  return dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
}

/**
 * Saves a pasted image or dropped media attachment inside a multi-source Vault
 * using Option 1A (`./assets/` next to the active note in `read-write` sources,
 * `same-folder`, or Vault-managed `assets/` fallback when the active `SourceRef`
 * is `read-only` or has `allowBinaryAttachments === false`) and Option 3A
 * (deterministic timestamp/clean naming + exact-byte SHA-256 deduplication).
 *
 * Registers the saved attachment immediately at **L0** (`doc_locators`) in
 * `vault.sqlite` when `options.database` is supplied, at `$0` LLM/OCR cost.
 *
 * @param options Vault manifest, binary bytes, active note context, and optional DB handle.
 * @returns Saved attachment metadata, portable Markdown link, and L0 status.
 * @throws {VaultTargetError} On traversal, symlink, disallowed MIME/extension, or scope violation.
 */
export function saveVaultAttachment(
  options: SaveVaultAttachmentOptions,
): SaveVaultAttachmentResult {
  if (!(options.bytes instanceof Uint8Array)) {
    throw new VaultTargetError(
      "INVALID_FILENAME",
      "Attachment bytes must be a Uint8Array.",
    );
  }
  if (options.bytes.byteLength === 0) {
    throw new VaultTargetError(
      "INVALID_FILENAME",
      "Attachment payload must be non-empty.",
    );
  }
  if (options.bytes.byteLength > MAX_ATTACHMENT_BINARY_BYTES) {
    throw new VaultTargetError(
      "INVALID_FILENAME",
      `Attachment payload exceeds ${MAX_ATTACHMENT_BINARY_BYTES} bytes.`,
    );
  }

  const resolvedType = resolveSafeAttachmentType(
    options.mimeType,
    options.fileName,
  );
  if (resolvedType === null) {
    throw new VaultTargetError(
      "INVALID_FILENAME",
      `Unsupported or mismatched attachment type (${options.mimeType ?? "unknown"} / ${options.fileName ?? "unnamed"}).`,
    );
  }

  const finalBytes =
    resolvedType.mimeType === "image/svg+xml"
      ? sanitizeSvgBytes(options.bytes)
      : options.bytes;
  if (finalBytes.byteLength === 0) {
    throw new VaultTargetError(
      "INVALID_FILENAME",
      "Sanitized SVG attachment payload is empty.",
    );
  }

  const sha256 = sha256HexBytes(finalBytes);
  const initialRoots = listOnlineScopedRoots({
    manifest: options.manifest,
    vaultBaseDir: options.vaultBaseDir,
    env: options.env,
    mountsFilePath: options.mountsFilePath,
    mountsDocument: options.mountsDocument,
  });

  let activeContext:
    | {
        readonly root: ScopedOnlineRoot;
        readonly noteDir: string;
        readonly noteRelDir: string;
      }
    | undefined;

  if (options.activeNotePath !== undefined) {
    activeContext = resolveActiveNoteContext(
      options.activeNotePath,
      initialRoots,
    );
  } else if (options.activeSourceRefId !== undefined) {
    const matchedRoot = initialRoots.find(
      (r) => r.sourceRef.id === options.activeSourceRefId,
    );
    if (matchedRoot !== undefined) {
      activeContext = {
        root: matchedRoot,
        noteDir: matchedRoot.canonicalRoot,
        noteRelDir: "",
      };
    }
  }

  const effectiveMode =
    options.storageMode ??
    getVaultAttachmentStorageMode(
      options.manifest,
      activeContext?.root.sourceRef,
    );

  const canWriteToActiveSource =
    effectiveMode !== "vault-assets" &&
    activeContext !== undefined &&
    isWritableBinarySource(activeContext.root.sourceRef);

  let workingManifest = options.manifest;
  let manifestUpdated = false;
  let targetSource: SourceRef;
  let targetCanonicalRoot: string;
  let targetDir: string;
  let fellBackToManagedHome = false;

  if (canWriteToActiveSource && activeContext !== undefined) {
    targetSource = activeContext.root.sourceRef;
    targetCanonicalRoot = activeContext.root.canonicalRoot;
    const rawTargetDir =
      effectiveMode === "same-folder"
        ? activeContext.noteDir
        : join(activeContext.noteDir, "assets");
    targetDir = ensureConfinedDirectoryNoSymlinks(
      targetCanonicalRoot,
      rawTargetDir,
      targetSource.id,
    );
  } else {
    fellBackToManagedHome =
      activeContext !== undefined &&
      (!isWritableBinarySource(activeContext.root.sourceRef) ||
        getSourceRefAccess(activeContext.root.sourceRef) === "read-only");
    const fallback = resolveManagedAssetsFallbackTarget({
      manifest: workingManifest,
      vaultBaseDir: options.vaultBaseDir,
      env: options.env,
      mountsFilePath: options.mountsFilePath,
      mountsDocument: options.mountsDocument,
      roots: initialRoots,
    });
    workingManifest = fallback.manifest;
    manifestUpdated = fallback.manifestUpdated;
    targetSource = fallback.sourceRef;
    targetCanonicalRoot = fallback.canonicalRoot;
    targetDir = fallback.targetDir;
  }

  const exactMatch = findExactSha256MatchInDir(targetDir, finalBytes, sha256);
  let finalFileName: string;
  let finalFilePath: string;
  let deduplicated = false;

  if (exactMatch !== null) {
    finalFileName = exactMatch.fileName;
    finalFilePath = exactMatch.filePath;
    deduplicated = true;
  } else {
    const candidates = buildAttachmentCandidateFilenames({
      sha256Hex: sha256,
      extension: resolvedType.extension,
      fileName: options.fileName,
      isClipboardPaste: options.isClipboardPaste,
      now: options.now ?? options.nowIso?.(),
    });
    const relTargetDir = relative(targetCanonicalRoot, targetDir)
      .replace(/\\/g, "/")
      .normalize("NFC");
    const cleanRelDir = relTargetDir === "." ? "" : relTargetDir;
    const primaryAlloc = allocateNonCollidingFileName({
      targetDir,
      desiredName: candidates.primaryFileName,
      relativeDir: cleanRelDir,
      sourceRefId: targetSource.id,
    });
    if (!primaryAlloc.collided) {
      finalFileName = primaryAlloc.fileName;
    } else if (!candidates.isGeneratedTimestampName) {
      finalFileName = allocateNonCollidingFileName({
        targetDir,
        desiredName: candidates.hashedFallbackFileName,
        relativeDir: cleanRelDir,
        sourceRefId: targetSource.id,
      }).fileName;
    } else {
      finalFileName = primaryAlloc.fileName;
    }
    finalFilePath = writeBinaryFileAtomicallyNoFollow(
      targetDir,
      finalFileName,
      finalBytes,
    );
  }

  const relPosix = normalizeVaultRelativePath(
    relative(targetCanonicalRoot, finalFilePath).replace(/\\/g, "/"),
    { allowRootDot: false },
  );
  const mediaUrl = buildKveriaMediaUrl(
    workingManifest.id,
    targetSource.id,
    relPosix,
  );

  let linkTarget: string;
  if (
    activeContext !== undefined &&
    activeContext.root.sourceRef.id === targetSource.id
  ) {
    const computedRel = computePosixRelativePath(
      activeContext.noteRelDir,
      relPosix,
    );
    linkTarget =
      computedRel.startsWith("./") || computedRel.startsWith("../")
        ? computedRel
        : `./${computedRel}`;
  } else {
    linkTarget = mediaUrl;
  }

  const altText =
    options.altText !== undefined && options.altText.trim().length > 0
      ? options.altText
      : stripFileExtension(finalFileName);
  const markdown = formatAttachmentMarkdownLink({
    altText,
    linkTarget,
  });

  let docId: string | undefined;
  let registeredL0 = false;
  if (options.database !== undefined) {
    const existing = options.database.getActiveLocatorByPath(
      targetSource.id,
      relPosix,
    );
    docId = existing?.docId ?? options.idGenerator?.() ?? `doc:${randomUUID()}`;
    const fileStat = statSync(finalFilePath);
    const updatedAt =
      options.nowIso?.() ??
      (options.now !== undefined
        ? options.now.toISOString()
        : new Date().toISOString());
    const record: DocLocatorRecord = {
      docId,
      sourceRefId: targetSource.id,
      relativePath: relPosix,
      canonicalPath: relPosix,
      contentSha256: sha256,
      byteSize: finalBytes.byteLength,
      mtimeMs: fileStat.mtimeMs,
      osFileId: buildOsFileId(fileStat),
      chunkHashes: existing?.chunkHashes ?? [],
      status: "active",
      mediaKind: classifyMediaKind(relPosix),
      updatedAt,
    };
    options.database.upsertLocator(record);
    registeredL0 = true;
  }

  return {
    vaultId: workingManifest.id,
    sourceRefId: targetSource.id,
    relativePath: relPosix,
    filePath: finalFilePath,
    fileName: finalFileName,
    sha256,
    byteSize: finalBytes.byteLength,
    mimeType: resolvedType.mimeType,
    linkTarget,
    markdown,
    mediaUrl,
    deduplicated,
    fellBackToManagedHome,
    manifest: workingManifest,
    manifestUpdated,
    ...(docId !== undefined ? { docId } : {}),
    registeredL0,
  };
}

function getLowerExtension(filePath: string): string {
  const dotIdx = filePath.lastIndexOf(".");
  const slashIdx = filePath.lastIndexOf("/");
  if (dotIdx === -1 || dotIdx < slashIdx) {
    return "";
  }
  return filePath.slice(dotIdx).toLowerCase();
}

function buildAttachmentLookupKey(
  sourceRefId: string,
  canonicalPath: string,
  caseInsensitive: boolean,
): string {
  const norm = normalizePosixPath(canonicalPath);
  return `${sourceRefId}\0${caseInsensitive ? norm.toLowerCase() : norm}`;
}

function safeDecodeUri(raw: string): string {
  if (!raw.includes("%")) {
    return raw;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Non-destructive maintenance scanner inspecting attachment assets across all
 * online Vault `SourceRef` roots, parsing Markdown links and `[[wikilinks]]`
 * across all Vault notes via `@kveria/core`'s `extractVaultLinks`, and
 * reporting unreferenced attachments without deleting or modifying any file.
 *
 * Complexity: Time `O(N_notes * L + N_files)`, Space `O(N_files)`.
 *
 * @param options Vault manifest, `vaultBaseDir`, and optional mount/root overrides.
 * @returns Non-destructive `FindUnusedVaultAttachmentsResult`.
 */
export function findUnusedVaultAttachments(
  options: FindUnusedVaultAttachmentsOptions,
): FindUnusedVaultAttachmentsResult {
  const caseInsensitive = options.caseInsensitive ?? false;
  const offlineSourceIds: string[] = [];

  const mountLookup =
    options.rootResolver === undefined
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

  interface ScannedAttachment {
    readonly item: UnusedVaultAttachmentItem;
    readonly key: string;
    readonly basenameKey: string;
  }
  interface ScannedNote {
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly content: string;
  }

  const attachments: ScannedAttachment[] = [];
  const notes: ScannedNote[] = [];

  for (const source of options.manifest.sources) {
    let rawRoot: string | undefined;
    if (options.rootResolver !== undefined) {
      rawRoot = options.rootResolver(source.rootUri);
    } else {
      const mount = mountLookup?.get(source.id);
      if (mount?.state === "resolved") {
        rawRoot = mount.resolvedPath;
      }
    }

    if (rawRoot === undefined || rawRoot.trim().length === 0) {
      offlineSourceIds.push(source.id);
      continue;
    }

    let rootStat: Stats;
    let canonicalRoot: string;
    try {
      rootStat = lstatSync(rawRoot);
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
        offlineSourceIds.push(source.id);
        continue;
      }
      canonicalRoot = realpathSync(rawRoot);
    } catch {
      offlineSourceIds.push(source.id);
      continue;
    }

    const respectGitignore = source.respectGitignore !== false;
    const visitedRealDirs = new Set<string>([canonicalRoot]);
    const pendingDirs: string[] = [canonicalRoot];
    const gitignoreRules: GitignoreRule[] = [];
    const sourceAccess = getSourceRefAccess(source);

    while (pendingDirs.length > 0) {
      const currentDir = pendingDirs.shift()!;
      if (respectGitignore) {
        const relDir =
          currentDir === canonicalRoot
            ? ""
            : normalizePosixPath(
                relative(canonicalRoot, currentDir).replace(/\\/g, "/"),
              );
        const giPath = join(currentDir, ".gitignore");
        try {
          const giStat = lstatSync(giPath);
          if (!giStat.isSymbolicLink() && giStat.isFile()) {
            const giText = readFileSync(giPath, "utf8");
            gitignoreRules.push(...parseGitignoreRules(giText, relDir));
          }
        } catch {
          // Ignore absent or unreadable .gitignore.
        }
      }

      let dirEntries;
      try {
        dirEntries = readdirSync(currentDir, { withFileTypes: true });
      } catch {
        continue;
      }
      dirEntries.sort((a, b) => compareStrings(a.name, b.name));

      for (const entry of dirEntries) {
        if (HEAVY_EXCLUDED_DIR_NAMES.has(entry.name)) {
          continue;
        }
        const fullPath = join(currentDir, entry.name);
        let entryStat: Stats;
        try {
          entryStat = lstatSync(fullPath);
        } catch {
          continue;
        }
        if (entryStat.isSymbolicLink()) {
          continue;
        }
        const realEntry = realpathSync(fullPath);
        if (!isInsideCanonicalRoot(realEntry, canonicalRoot, false)) {
          continue;
        }
        const relPosix = normalizePosixPath(
          relative(canonicalRoot, realEntry).replace(/\\/g, "/"),
        );

        if (entryStat.isDirectory()) {
          if (
            respectGitignore &&
            isPathIgnoredByGitignore(relPosix, gitignoreRules, true)
          ) {
            continue;
          }
          if (!visitedRealDirs.has(realEntry)) {
            visitedRealDirs.add(realEntry);
            pendingDirs.push(realEntry);
          }
          continue;
        }

        if (!entryStat.isFile()) {
          continue;
        }
        if (
          respectGitignore &&
          isPathIgnoredByGitignore(relPosix, gitignoreRules, false)
        ) {
          continue;
        }
        if (!shouldIncludeVaultPath(relPosix, [], source.excludeGlobs)) {
          continue;
        }

        const ext = getLowerExtension(relPosix);
        if (MARKDOWN_EXTENSIONS.has(ext)) {
          try {
            notes.push({
              sourceRefId: source.id,
              relativePath: relPosix,
              content: readFileSync(realEntry, "utf8"),
            });
          } catch {
            // Skip unreadable note files without aborting scan.
          }
          continue;
        }

        if (SAFE_ATTACHMENT_EXTENSIONS.has(ext)) {
          const mediaKindRaw = classifyMediaKind(relPosix);
          const mediaKind: UnusedVaultAttachmentItem["mediaKind"] =
            mediaKindRaw === "text" ? "other" : mediaKindRaw;
          const baseName = relPosix.includes("/")
            ? relPosix.slice(relPosix.lastIndexOf("/") + 1)
            : relPosix;
          attachments.push({
            item: {
              sourceRefId: source.id,
              relativePath: relPosix,
              filePath: realEntry,
              byteSize: entryStat.size,
              mediaKind,
              sourceAccess,
            },
            key: buildAttachmentLookupKey(source.id, relPosix, caseInsensitive),
            basenameKey: caseInsensitive ? baseName.toLowerCase() : baseName,
          });
        }
      }
    }
  }

  const referencedKeys = new Set<string>();
  const referencedPathAcrossSources = new Set<string>();
  const referencedBasenames = new Set<string>();

  for (const note of notes) {
    const noteDir = getPosixDirname(note.relativePath);
    const links = extractVaultLinks(note.content, {
      includeKveriaMedia: true,
    });
    for (const link of links) {
      const trimmedTarget = link.rawTarget.trim();
      if (trimmedTarget.toLowerCase().startsWith("kveria-media://")) {
        const parsedMedia = parseKveriaMediaUrl(trimmedTarget);
        if (
          parsedMedia !== null &&
          parsedMedia.vaultId === options.manifest.id
        ) {
          referencedKeys.add(
            buildAttachmentLookupKey(
              parsedMedia.sourceId,
              parsedMedia.relativePath,
              caseInsensitive,
            ),
          );
        }
        continue;
      }

      const decoded = safeDecodeUri(trimmedTarget.replace(/\\/g, "/"));
      if (link.syntax === "markdown") {
        const resolvedRel = decoded.startsWith("/")
          ? normalizePosixPath(decoded.slice(1))
          : resolvePosixPath(noteDir, decoded);
        if (resolvedRel.length > 0 && !resolvedRel.startsWith("..")) {
          referencedKeys.add(
            buildAttachmentLookupKey(
              note.sourceRefId,
              resolvedRel,
              caseInsensitive,
            ),
          );
        }
      } else {
        if (decoded.startsWith("./") || decoded.startsWith("../")) {
          const resolvedRel = resolvePosixPath(noteDir, decoded);
          if (resolvedRel.length > 0 && !resolvedRel.startsWith("..")) {
            referencedKeys.add(
              buildAttachmentLookupKey(
                note.sourceRefId,
                resolvedRel,
                caseInsensitive,
              ),
            );
          }
        } else if (decoded.includes("/")) {
          const rootRel = normalizePosixPath(decoded);
          const localRel = resolvePosixPath(noteDir, decoded);
          if (rootRel.length > 0) {
            referencedKeys.add(
              buildAttachmentLookupKey(
                note.sourceRefId,
                rootRel,
                caseInsensitive,
              ),
            );
            referencedPathAcrossSources.add(
              caseInsensitive ? rootRel.toLowerCase() : rootRel,
            );
          }
          if (localRel.length > 0 && !localRel.startsWith("..")) {
            referencedKeys.add(
              buildAttachmentLookupKey(
                note.sourceRefId,
                localRel,
                caseInsensitive,
              ),
            );
          }
        } else {
          referencedBasenames.add(
            caseInsensitive ? decoded.toLowerCase() : decoded,
          );
        }
      }
    }
  }

  const unusedAttachments: UnusedVaultAttachmentItem[] = [];
  let totalReclaimableBytes = 0;

  for (const att of attachments) {
    const pathKey = caseInsensitive
      ? att.item.relativePath.toLowerCase()
      : att.item.relativePath;
    const isReferenced =
      referencedKeys.has(att.key) ||
      referencedPathAcrossSources.has(pathKey) ||
      referencedBasenames.has(att.basenameKey);
    if (!isReferenced) {
      unusedAttachments.push(att.item);
      totalReclaimableBytes += att.item.byteSize;
    }
  }

  unusedAttachments.sort((a, b) => {
    const srcCmp = compareStrings(a.sourceRefId, b.sourceRefId);
    if (srcCmp !== 0) {
      return srcCmp;
    }
    return compareStrings(a.relativePath, b.relativePath);
  });

  return {
    vaultId: options.manifest.id,
    unusedAttachments,
    scannedAttachmentCount: attachments.length,
    scannedNoteCount: notes.length,
    totalReclaimableBytes,
    offlineSourceIds,
  };
}
