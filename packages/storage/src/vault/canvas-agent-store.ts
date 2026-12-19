import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  getSourceRefAccess,
  type EnvMap,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import {
  CANVAS_LIMITS,
  CanvasAgentToolError,
  isSafeRelativeVaultPath,
  parseCanvasDocument,
  serializeCanvasDocument,
  validateCanvasAgentDocumentForRegistry,
  type CanvasAgentExportPersister,
  type CanvasAgentToolTarget,
  type CanvasDocument,
} from "@kveria/canvas/core";
import { resolveVaultSourceMount } from "./mounts.ts";

/** Resolved writable/readable `.kvcanvas` target bound to a Vault SourceRef. */
export interface ResolvedCanvasAgentTarget {
  /** Declared `SourceRef.id` owning the canvas file. */
  readonly sourceRefId: string;
  /** Normalized POSIX path relative to the SourceRef root. */
  readonly relativePath: string;
  /** Canonical absolute path on disk. */
  readonly filePath: string;
  /** Canonical SourceRef root directory. */
  readonly canonicalRoot: string;
  /** Parsed/validated document. */
  readonly document: CanvasDocument;
  /** Lowercase SHA-256 digest of serialized on-disk content. */
  readonly sha256: string;
  /** Whether writes are forbidden by SourceRef access or host read-only mode. */
  readonly readOnly: boolean;
}

/** Persistence result returned after an atomic `.kvcanvas` write. */
export interface CanvasAgentWriteReceipt {
  /** Declared `SourceRef.id`. */
  readonly sourceRefId: string;
  /** Normalized POSIX path relative to the SourceRef root. */
  readonly relativePath: string;
  /** Canonical absolute path on disk. */
  readonly filePath: string;
  /** New lowercase SHA-256 digest of persisted content. */
  readonly sha256: string;
}

/** Options accepted by `createVaultCanvasAgentStore`. */
export interface VaultCanvasAgentStoreOptions {
  /** Validated active Vault manifest. */
  readonly manifest: VaultManifest;
  /** Absolute directory containing the Vault manifest or resolved Vault base. */
  readonly vaultDir: string;
  /** Environment variable map used for SourceRef mount resolution. */
  readonly env?: EnvMap;
  /** Optional custom SourceRef root resolver overriding default XDG/file resolution. */
  readonly rootResolver?: (rootUri: string) => string;
  /** Optional allowlist of SourceRef IDs (MCP ACL scope). */
  readonly allowedSourceRefIds?: readonly string[];
  /** Force read-only mode across every SourceRef (for example MCP `--read-only`). */
  readonly readOnly?: boolean;
  /** Optional active canvas fallback binding for Built-in Agent sessions. */
  readonly activeTarget?: {
    readonly sourceRefId: string;
    readonly relativePath: string;
  };
}

/** Shared Node filesystem host store for Built-in Agent and Local MCP canvas tools. */
export interface VaultCanvasAgentStore {
  /**
   * Resolves and validates a `.kvcanvas` target, reading and parsing its document.
   *
   * @param target Parsed tool target metadata (`canvasPath`/`sourceRefId`).
   * @param options Optional operation intent (`write` enforces writable SourceRef).
   * @returns Resolved validated canvas target.
   * @throws {CanvasAgentToolError} On invalid paths, traversal, symlink escape, read-only or parse errors.
   */
  resolveTarget(
    target: CanvasAgentToolTarget,
    options?: {
      readonly write?: boolean;
      readonly expectedSha256?: string;
      readonly relativePathOverride?: string;
      readonly sourceRefIdOverride?: string;
    },
  ): Promise<ResolvedCanvasAgentTarget>;
  /**
   * Persists a validated updated document atomically with optional optimistic
   * `expectedSha256` conflict detection.
   *
   * @param resolved Previously resolved target.
   * @param nextDocument Next validated `.kvcanvas` document.
   * @param expectedSha256 Optional expected previous SHA-256 digest.
   * @returns Write receipt with new relative path and SHA-256.
   * @throws {CanvasAgentToolError} On conflict, read-only, oversized or persistence errors.
   */
  persist(
    resolved: ResolvedCanvasAgentTarget,
    nextDocument: CanvasDocument,
    expectedSha256?: string,
  ): Promise<CanvasAgentWriteReceipt>;
  /** Export persistence callback compatible with `CanvasAgentToolContext.exportCanvas`. */
  readonly persistExport: CanvasAgentExportPersister;
}

function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function fail(
  code: ConstructorParameters<typeof CanvasAgentToolError>[0],
  message: string,
  details: Readonly<Record<string, unknown>> = {},
): never {
  throw new CanvasAgentToolError(code, message, details);
}

function isInsideRoot(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${sep}`);
}

function splitRelativePath(relativePath: string): readonly string[] {
  if (!isSafeRelativeVaultPath(relativePath as unknown)) {
    if (
      relativePath.includes("..") ||
      relativePath.startsWith("/") ||
      /^[A-Za-z]:/.test(relativePath)
    ) {
      fail(
        "PATH_TRAVERSAL",
        "Canvas path must not contain traversal, absolute host paths or drive letters.",
        { relativePath: relativePath.slice(0, 200) },
      );
    }
    fail(
      "INVALID_CANVAS_PATH",
      "Canvas path must be a safe Vault-relative POSIX path.",
      { relativePath: relativePath.slice(0, 200) },
    );
  }
  return relativePath.split("/");
}

function assertNoSymlinkAncestors(
  root: string,
  segments: readonly string[],
  options: { readonly allowMissing: boolean },
): void {
  let cursor = root;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    let stat;
    try {
      stat = lstatSync(cursor);
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        if (options.allowMissing) {
          return;
        }
        fail("NOT_FOUND", `Path segment does not exist: ${segment}`, {
          segment,
        });
      }
      throw error;
    }
    if (stat.isSymbolicLink()) {
      fail("SYMLINK_ESCAPE", "Canvas path must not traverse symbolic links.", {
        segment,
      });
    }
  }
}

function resolveSourceRoot(
  options: VaultCanvasAgentStoreOptions,
  source: SourceRef,
): string {
  if (
    options.allowedSourceRefIds !== undefined &&
    !options.allowedSourceRefIds.includes(source.id)
  ) {
    fail(
      "CAPABILITY_DENIED",
      `SourceRef "${source.id}" is outside the allowed Canvas Agent scope.`,
      { sourceRefId: source.id },
    );
  }
  let resolvedRoot: string;
  if (options.rootResolver !== undefined) {
    resolvedRoot = options.rootResolver(source.rootUri);
  } else {
    const mount = resolveVaultSourceMount(
      source,
      options.manifest.id,
      options.vaultDir,
      { env: options.env },
    );
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      fail(
        "NOT_FOUND",
        `SourceRef "${source.id}" root directory is offline or missing.`,
        { sourceRefId: source.id },
      );
    }
    resolvedRoot = mount.resolvedPath;
  }
  if (!existsSync(resolvedRoot) || !statSync(resolvedRoot).isDirectory()) {
    fail(
      "NOT_FOUND",
      `SourceRef "${source.id}" root directory is offline or missing.`,
      { sourceRefId: source.id },
    );
  }
  const rootStat = lstatSync(resolvedRoot);
  if (rootStat.isSymbolicLink()) {
    fail(
      "SYMLINK_ESCAPE",
      `SourceRef "${source.id}" root directory must not be a symbolic link.`,
      { sourceRefId: source.id },
    );
  }
  return realpathSync(resolvedRoot);
}

function inferSourceRefId(
  target: CanvasAgentToolTarget,
  relativePath: string,
): string | undefined {
  if (target.sourceRefId !== undefined) {
    return target.sourceRefId;
  }
  if (isSafeRelativeVaultPath(relativePath) && relativePath.includes("/")) {
    const first = relativePath.split("/")[0];
    if (
      first !== undefined &&
      /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(first)
    ) {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Creates a Vault-confined filesystem store used by Built-in Agent and Local MCP
 * Canvas tools. Paths are strictly relative to declared SourceRef roots;
 * symlinks, traversal, absolute host paths, oversized files and read-only
 * SourceRefs fail closed with structured `CanvasAgentToolError` codes.
 *
 * @param options Active Vault manifest, roots, ACL scope, and read-only mode.
 * @returns Async store with resolve, persist, and export persistence helpers.
 */
export function createVaultCanvasAgentStore(
  options: VaultCanvasAgentStoreOptions,
): VaultCanvasAgentStore {
  const sourceById = new Map(
    options.manifest.sources.map((source) => [source.id, source] as const),
  );

  const resolveRoots = (): readonly {
    readonly source: SourceRef;
    readonly canonicalRoot: string;
  }[] => {
    const roots: {
      readonly source: SourceRef;
      readonly canonicalRoot: string;
    }[] = [];
    for (const source of options.manifest.sources) {
      if (
        options.allowedSourceRefIds !== undefined &&
        !options.allowedSourceRefIds.includes(source.id)
      ) {
        continue;
      }
      try {
        roots.push({
          source,
          canonicalRoot: resolveSourceRoot(options, source),
        });
      } catch (error: unknown) {
        if (error instanceof CanvasAgentToolError) {
          continue;
        }
        throw error;
      }
    }
    return roots;
  };

  const findTargetPath = (
    target: CanvasAgentToolTarget,
    relativePathOverride?: string,
    sourceRefIdOverride?: string,
  ): {
    readonly source: SourceRef;
    readonly relativePath: string;
    readonly canonicalRoot: string;
    readonly filePath: string;
    readonly exists: boolean;
  } => {
    const relativePath =
      relativePathOverride ??
      target.canvasPath ??
      (options.activeTarget !== undefined && target.sourceRefId === undefined
        ? options.activeTarget.relativePath
        : undefined);
    const sourceRefId =
      sourceRefIdOverride ??
      target.sourceRefId ??
      (target.canvasPath === undefined
        ? options.activeTarget?.sourceRefId
        : inferSourceRefId(target, target.canvasPath));
    if (relativePath === undefined || relativePath.length === 0) {
      fail(
        "INVALID_CANVAS_PATH",
        "canvasPath is required when no active canvas context is attached.",
      );
    }
    const normalizedSegments = splitRelativePath(relativePath);
    if (!relativePath.toLowerCase().endsWith(".kvcanvas")) {
      fail(
        "INVALID_CANVAS_PATH",
        "Canvas path must reference a .kvcanvas file.",
        {
          canvasPath: relativePath.slice(0, 200),
        },
      );
    }
    if (sourceRefId !== undefined) {
      const source = sourceById.get(sourceRefId);
      if (source === undefined) {
        fail(
          "NOT_FOUND",
          `SourceRef "${sourceRefId}" is not declared in the active Vault.`,
          {
            sourceRefId,
          },
        );
      }
      const canonicalRoot = resolveSourceRoot(options, source);
      assertNoSymlinkAncestors(canonicalRoot, normalizedSegments.slice(0, -1), {
        allowMissing: false,
      });
      const candidate = resolve(canonicalRoot, ...normalizedSegments);
      if (!isInsideRoot(canonicalRoot, candidate)) {
        fail(
          "PATH_TRAVERSAL",
          `Resolved canvas path escapes SourceRef "${source.id}" root.`,
        );
      }
      const lastStat = lstatSync(candidate, { throwIfNoEntry: false });
      if (lastStat?.isSymbolicLink() === true) {
        fail("SYMLINK_ESCAPE", "Canvas file must not be a symbolic link.");
      }
      const exists = lastStat !== undefined && lastStat.isFile();
      if (lastStat !== undefined && !lastStat.isFile()) {
        fail("INVALID_CANVAS_PATH", "Canvas target is not a regular file.");
      }
      return {
        source,
        relativePath: normalizedSegments.join("/"),
        canonicalRoot,
        filePath: candidate,
        exists,
      };
    }
    // Search allowed roots for an existing file with this relative path.
    const matches: {
      readonly source: SourceRef;
      readonly canonicalRoot: string;
      readonly filePath: string;
    }[] = [];
    for (const root of resolveRoots()) {
      const candidate = resolve(root.canonicalRoot, ...normalizedSegments);
      if (!isInsideRoot(root.canonicalRoot, candidate)) {
        continue;
      }
      const stat = lstatSync(candidate, { throwIfNoEntry: false });
      if (stat === undefined) {
        continue;
      }
      if (stat.isSymbolicLink()) {
        fail("SYMLINK_ESCAPE", "Canvas file must not be a symbolic link.");
      }
      if (stat.isFile()) {
        const parentSegments = normalizedSegments.slice(0, -1);
        assertNoSymlinkAncestors(root.canonicalRoot, parentSegments, {
          allowMissing: false,
        });
        matches.push({
          source: root.source,
          canonicalRoot: root.canonicalRoot,
          filePath: candidate,
        });
      }
    }
    if (matches.length === 0) {
      fail(
        "NOT_FOUND",
        `Canvas file not found: ${normalizedSegments.join("/")}`,
        {
          canvasPath: normalizedSegments.join("/"),
        },
      );
    }
    if (matches.length > 1) {
      fail(
        "INVALID_ARGUMENT",
        "canvasPath is ambiguous across SourceRef roots; provide sourceRefId.",
        { sourceIds: matches.map((match) => match.source.id) },
      );
    }
    const match = matches[0]!;
    return {
      source: match.source,
      relativePath: normalizedSegments.join("/"),
      canonicalRoot: match.canonicalRoot,
      filePath: match.filePath,
      exists: true,
    };
  };

  const resolveTarget: VaultCanvasAgentStore["resolveTarget"] = async (
    target,
    resolveOptions = {},
  ) => {
    const located = findTargetPath(
      target,
      resolveOptions.relativePathOverride,
      resolveOptions.sourceRefIdOverride,
    );
    const readOnly =
      options.readOnly === true ||
      getSourceRefAccess(located.source) === "read-only";
    if (resolveOptions.write === true && readOnly) {
      fail(
        "SOURCE_READ_ONLY",
        `SourceRef "${located.source.id}" is read-only; Canvas Agent writes are forbidden.`,
        { sourceRefId: located.source.id },
      );
    }
    if (!located.exists) {
      fail("NOT_FOUND", `Canvas file not found: ${located.relativePath}`, {
        canvasPath: located.relativePath,
      });
    }
    const preStat = lstatSync(located.filePath);
    if (preStat.isSymbolicLink()) {
      fail("SYMLINK_ESCAPE", "Canvas file must not be a symbolic link.");
    }
    const realFile = realpathSync(located.filePath);
    if (!isInsideRoot(located.canonicalRoot, realFile)) {
      fail(
        "SYMLINK_ESCAPE",
        `Resolved canvas file escapes SourceRef "${located.source.id}" root.`,
      );
    }
    if (preStat.size > CANVAS_LIMITS.maxFileBytes) {
      fail(
        "LIMIT_EXCEEDED",
        `Canvas file exceeds ${CANVAS_LIMITS.maxFileBytes} bytes.`,
      );
    }
    let rawContent: string;
    try {
      rawContent = readFileSync(realFile, "utf8");
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      fail("PERSISTENCE_FAILED", `Unable to read canvas file: ${message}`);
    }
    const sha256 = sha256Hex(rawContent);
    if (
      resolveOptions.expectedSha256 !== undefined &&
      resolveOptions.expectedSha256.toLowerCase() !== sha256
    ) {
      fail(
        "CONFLICT",
        "Canvas file changed on disk since it was read (expectedSha256 mismatch).",
        {
          expectedSha256: resolveOptions.expectedSha256,
          currentSha256: sha256,
        },
      );
    }
    const parsed = parseCanvasDocument(rawContent);
    if (!parsed.valid || parsed.document === null) {
      fail(
        "INVALID_CANVAS",
        `Invalid .kvcanvas document: ${parsed.errors[0] ?? "validation failed"}`,
        { errors: parsed.errors.slice(0, 8) },
      );
    }
    const registryReport = validateCanvasAgentDocumentForRegistry(
      parsed.document,
    );
    if (!registryReport.valid) {
      fail(
        "UNKNOWN_NODE_TYPE",
        `Canvas document contains unknown node types: ${registryReport.errors[0] ?? "invalid node"}`,
        { errors: registryReport.errors.slice(0, 8) },
      );
    }
    return {
      sourceRefId: located.source.id,
      relativePath: located.relativePath,
      filePath: realFile,
      canonicalRoot: located.canonicalRoot,
      document: parsed.document,
      sha256,
      readOnly,
    };
  };

  const persist: VaultCanvasAgentStore["persist"] = async (
    resolvedTarget,
    nextDocument,
    expectedSha256,
  ) => {
    const source = sourceById.get(resolvedTarget.sourceRefId);
    if (source === undefined) {
      fail(
        "NOT_FOUND",
        `SourceRef "${resolvedTarget.sourceRefId}" is not declared.`,
      );
    }
    if (
      options.readOnly === true ||
      getSourceRefAccess(source) === "read-only"
    ) {
      fail(
        "SOURCE_READ_ONLY",
        `SourceRef "${source.id}" is read-only; Canvas Agent writes are forbidden.`,
        { sourceRefId: source.id },
      );
    }
    if (!isInsideRoot(resolvedTarget.canonicalRoot, resolvedTarget.filePath)) {
      fail(
        "PATH_TRAVERSAL",
        "Resolved canvas target escapes its SourceRef root.",
      );
    }
    const segments = splitRelativePath(resolvedTarget.relativePath);
    assertNoSymlinkAncestors(
      resolvedTarget.canonicalRoot,
      segments.slice(0, -1),
      { allowMissing: false },
    );
    const existingStat = lstatSync(resolvedTarget.filePath, {
      throwIfNoEntry: false,
    });
    if (existingStat?.isSymbolicLink() === true) {
      fail("SYMLINK_ESCAPE", "Canvas file must not be a symbolic link.");
    }
    if (expectedSha256 !== undefined) {
      const currentContent = readFileSync(resolvedTarget.filePath, "utf8");
      const currentSha = sha256Hex(currentContent);
      if (currentSha !== expectedSha256.toLowerCase()) {
        fail(
          "CONFLICT",
          "Canvas file changed on disk before write (expectedSha256 mismatch).",
          { expectedSha256, currentSha256: currentSha },
        );
      }
    }
    const registryReport = validateCanvasAgentDocumentForRegistry(nextDocument);
    if (!registryReport.valid) {
      fail(
        "INVALID_CANVAS",
        `Next canvas document failed validation: ${registryReport.errors[0] ?? "invalid"}`,
        { errors: registryReport.errors.slice(0, 8) },
      );
    }
    const serialized = serializeCanvasDocument(nextDocument);
    if (Buffer.byteLength(serialized, "utf8") > CANVAS_LIMITS.maxFileBytes) {
      fail(
        "LIMIT_EXCEEDED",
        `Serialized canvas exceeds ${CANVAS_LIMITS.maxFileBytes} UTF-8 bytes.`,
      );
    }
    const sha256 = sha256Hex(serialized);
    const tempPath = `${resolvedTarget.filePath}.tmp-${process.pid}-${randomUUID()}`;
    try {
      writeFileSync(tempPath, serialized, "utf8");
      renameSync(tempPath, resolvedTarget.filePath);
    } catch (error: unknown) {
      rmSync(tempPath, { force: true });
      const message = error instanceof Error ? error.message : String(error);
      fail("PERSISTENCE_FAILED", `Unable to persist canvas file: ${message}`);
    }
    return {
      sourceRefId: resolvedTarget.sourceRefId,
      relativePath: resolvedTarget.relativePath,
      filePath: resolvedTarget.filePath,
      sha256,
    };
  };

  const persistExport: CanvasAgentExportPersister = async (request) => {
    // Resolve the source canvas root by relative path (explicit from context).
    const sourceMatches = resolveRoots().filter((root) => {
      const candidate = resolve(
        root.canonicalRoot,
        ...splitRelativePath(request.sourceCanvasRelativePath),
      );
      return (
        existsSync(candidate) && isInsideRoot(root.canonicalRoot, candidate)
      );
    });
    if (sourceMatches.length === 0) {
      fail(
        "NOT_FOUND",
        `Unable to resolve the active canvas SourceRef root for "${request.sourceCanvasRelativePath}".`,
      );
    }
    const root = sourceMatches[0]!;
    const source = root.source;
    if (
      options.readOnly === true ||
      getSourceRefAccess(source) === "read-only"
    ) {
      fail(
        "SOURCE_READ_ONLY",
        `SourceRef "${source.id}" is read-only; Canvas Agent exports are forbidden.`,
        { sourceRefId: source.id },
      );
    }
    const fileNameSafe = request.fileName.trim();
    if (
      fileNameSafe.length === 0 ||
      fileNameSafe.includes("/") ||
      fileNameSafe.includes("\\") ||
      fileNameSafe.includes("..") ||
      fileNameSafe.includes(":") ||
      /[\u0000-\u001f\u007f]/.test(fileNameSafe)
    ) {
      fail("PATH_TRAVERSAL", "Export fileName must be a safe base file name.");
    }
    let relativePath: string;
    if (request.requestedPath !== undefined) {
      const segments = splitRelativePath(request.requestedPath);
      relativePath = segments.join("/");
      if (!isSafeRelativeVaultPath(relativePath)) {
        fail("PATH_TRAVERSAL", "Export relativePath must be safe.");
      }
    } else {
      const sourceDir = dirname(request.sourceCanvasRelativePath);
      relativePath =
        sourceDir === "." || sourceDir.length === 0
          ? fileNameSafe
          : `${sourceDir}/${fileNameSafe}`;
      if (!isSafeRelativeVaultPath(relativePath)) {
        fail("PATH_TRAVERSAL", "Export target path must be safe.");
      }
    }
    const sourceNormalized = request.sourceCanvasRelativePath.replace(
      /\\/g,
      "/",
    );
    if (relativePath === sourceNormalized) {
      fail(
        "CONFLICT",
        "Export target must not overwrite the source canvas file.",
      );
    }
    const segments = splitRelativePath(relativePath);
    if (segments.length === 0) {
      fail("INVALID_CANVAS_PATH", "Export target path is empty.");
    }
    // Ensure intermediate directories exist inside the root without symlinks.
    const parentSegments = segments.slice(0, -1);
    assertNoSymlinkAncestors(root.canonicalRoot, parentSegments, {
      allowMissing: true,
    });
    let dirCursor = root.canonicalRoot;
    for (const segment of parentSegments) {
      dirCursor = join(dirCursor, segment);
      const stat = lstatSync(dirCursor, { throwIfNoEntry: false });
      if (stat === undefined) {
        mkdirSync(dirCursor);
      } else if (stat.isSymbolicLink() || !stat.isDirectory()) {
        fail(
          "SYMLINK_ESCAPE",
          "Export target directory must not be a symbolic link.",
        );
      }
    }
    const targetPath = resolve(root.canonicalRoot, ...segments);
    if (!isInsideRoot(root.canonicalRoot, targetPath)) {
      fail("PATH_TRAVERSAL", "Export target escapes the SourceRef root.");
    }
    const existing = lstatSync(targetPath, { throwIfNoEntry: false });
    if (existing !== undefined) {
      if (existing.isSymbolicLink()) {
        fail("SYMLINK_ESCAPE", "Export target must not be a symbolic link.");
      }
      fail("CONFLICT", `Export target already exists: ${relativePath}`, {
        relativePath,
      });
    }
    const bytes =
      request.result.encoding === "base64"
        ? Buffer.from(request.result.content, "base64")
        : Buffer.from(request.result.content, "utf8");
    if (bytes.byteLength > CANVAS_LIMITS.maxFileBytes) {
      fail(
        "LIMIT_EXCEEDED",
        `Export payload exceeds ${CANVAS_LIMITS.maxFileBytes} bytes.`,
      );
    }
    const tempPath = `${targetPath}.tmp-${process.pid}-${randomUUID()}`;
    try {
      writeFileSync(tempPath, bytes);
      renameSync(tempPath, targetPath);
    } catch (error: unknown) {
      rmSync(tempPath, { force: true });
      const message = error instanceof Error ? error.message : String(error);
      fail("PERSISTENCE_FAILED", `Unable to write canvas export: ${message}`);
    }
    return {
      relativePath,
      sourceRefId: source.id,
      filePath: targetPath,
      sha256: sha256Hex(bytes),
      renamed: false,
    };
  };

  return {
    resolveTarget,
    persist,
    persistExport,
  };
}

/**
 * Resolves a Vault-relative or absolute SourceRef-relative `.kvcanvas` path into
 * a safe `relativePath` + `sourceRefId` pair for explicit Agent canvas context.
 *
 * @param manifest Active Vault manifest.
 * @param vaultDir Resolved Vault base directory.
 * @param absolutePath Absolute or relative path reported by the renderer.
 * @param options Optional environment/root resolver overrides.
 * @returns `{ sourceRefId, relativePath }` when confined under a declared SourceRef root.
 */
export function resolveCanvasAgentContextPath(
  manifest: VaultManifest,
  vaultDir: string,
  absolutePath: string,
  options: {
    readonly env?: EnvMap;
    readonly rootResolver?: (rootUri: string) => string;
  } = {},
): { readonly sourceRefId: string; readonly relativePath: string } | null {
  if (isAbsolute(absolutePath) === false) {
    return null;
  }
  const target = resolve(absolutePath);
  for (const source of manifest.sources) {
    let root: string;
    try {
      if (options.rootResolver !== undefined) {
        root = options.rootResolver(source.rootUri);
      } else {
        const mount = resolveVaultSourceMount(source, manifest.id, vaultDir, {
          env: options.env,
        });
        if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
          continue;
        }
        root = mount.resolvedPath;
      }
      if (!existsSync(root) || !statSync(root).isDirectory()) {
        continue;
      }
      if (lstatSync(root).isSymbolicLink()) {
        continue;
      }
      const realRoot = realpathSync(root);
      let realTarget: string;
      try {
        realTarget = realpathSync(target);
      } catch {
        realTarget = target;
      }
      if (
        realTarget !== realRoot &&
        !realTarget.startsWith(`${realRoot}${sep}`)
      ) {
        continue;
      }
      const rel = relative(realRoot, realTarget);
      if (rel.length === 0 || rel.startsWith("..") || isAbsolute(rel)) {
        continue;
      }
      const relativePath = rel.split(sep).join("/");
      if (!relativePath.toLowerCase().endsWith(".kvcanvas")) {
        continue;
      }
      if (!isSafeRelativeVaultPath(relativePath)) {
        continue;
      }
      return { sourceRefId: source.id, relativePath };
    } catch {
      continue;
    }
  }
  return null;
}
