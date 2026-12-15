import { createHash } from "node:crypto";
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
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  applyMachineOcrResult,
  applyUserOcrCorrection,
  type BuildKveriaAnchorUriInput,
  buildKveriaAnchorUri,
  clampVisualAnnotationBbox,
  type CompanionMarkdownOptions,
  type EnvMap,
  formatAnnotationsAsCompanionMarkdown,
  formatVisualAnnotationSidecarJsonc,
  getEffectiveOcrText,
  type KveriaAnchorUri,
  normalizeVisualAnnotationEntry,
  normalizeVisualAnnotationSidecar,
  parseKveriaAnchorUri,
  parseVisualAnnotationSidecarJsonc,
  resolveKveriaPaths,
  resolveOcrProvenance,
  validateSafeAnchorId,
  validateSafeAnnotationDocId,
  validateVisualAnnotationBbox,
  VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION,
  type VaultManifest,
  type VaultNewFilePlacement,
  type VisualAnnotationBbox,
  type VisualAnnotationEntry,
  type VisualAnnotationInput,
  type VisualAnnotationOcrProvenance,
  type VisualAnnotationSidecar,
} from "@kveria/core";
import type { VaultDatabase } from "../storage/vault-database.ts";
import {
  allocateNonCollidingFileName,
  checkCreatedPathGlobVisibility,
  resolveVaultCreationTarget,
  VaultTargetError,
  validateSafeVaultSegmentName,
  type VaultTargetFallbackReason,
} from "./target-resolver.ts";

export {
  applyMachineOcrResult,
  applyUserOcrCorrection,
  buildKveriaAnchorUri,
  clampVisualAnnotationBbox,
  formatAnnotationsAsCompanionMarkdown,
  formatVisualAnnotationSidecarJsonc,
  getEffectiveOcrText,
  normalizeVisualAnnotationEntry,
  normalizeVisualAnnotationSidecar,
  parseKveriaAnchorUri,
  parseVisualAnnotationSidecarJsonc,
  resolveOcrProvenance,
  validateSafeAnchorId,
  validateSafeAnnotationDocId,
  validateVisualAnnotationBbox,
  VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION,
};
export type {
  BuildKveriaAnchorUriInput,
  CompanionMarkdownOptions,
  KveriaAnchorUri,
  VisualAnnotationBbox,
  VisualAnnotationEntry,
  VisualAnnotationInput,
  VisualAnnotationOcrProvenance,
  VisualAnnotationSidecar,
};

/** Filename suffix for portable per-document visual annotation sidecars. */
export const ANNOTATION_SIDECAR_SUFFIX = ".annotations.jsonc";

/** Options controlling Vault-local `annotations/` directory resolution. */
export interface ResolveVaultAnnotationsDirOptions {
  readonly vaultId: string;
  readonly vaultBaseDir?: string;
  readonly annotationsDir?: string;
  readonly env?: EnvMap;
}

/** Options accepted by `upsertVisualAnnotation`. */
export interface UpsertVisualAnnotationOptions {
  readonly annotationsDir: string;
  readonly docId: string;
  readonly annotation: VisualAnnotationInput;
  readonly nowIso?: () => string;
  readonly database?: VaultDatabase;
}

/** Options accepted by `applyMachineOcrToAnnotation`. */
export interface ApplyMachineOcrOptions {
  readonly annotationsDir: string;
  readonly docId: string;
  readonly anchorId: string;
  readonly machineOcrText: string;
  readonly cropSha256?: string;
  readonly nowIso?: () => string;
  readonly database?: VaultDatabase;
}

/** Options accepted by `applyUserOcrCorrectionToAnnotation`. */
export interface ApplyUserOcrCorrectionOptions {
  readonly annotationsDir: string;
  readonly docId: string;
  readonly anchorId: string;
  readonly userCorrectedText: string;
  readonly nowIso?: () => string;
  readonly database?: VaultDatabase;
}

/** Options accepted by `deleteVisualAnnotation`. */
export interface DeleteVisualAnnotationOptions {
  readonly annotationsDir: string;
  readonly docId: string;
  readonly anchorId: string;
  readonly database?: VaultDatabase;
}

/** Diagnostic entry recorded when discovery safely skips an invalid sidecar file. */
export interface SkippedAnnotationSidecar {
  readonly fileName: string;
  readonly reason: string;
}

/** Result returned by `discoverAnnotationSidecars`. */
export interface DiscoverAnnotationSidecarsResult {
  readonly exists: boolean;
  readonly annotationsDir: string;
  readonly sidecars: readonly VisualAnnotationSidecar[];
  readonly skippedFiles: readonly SkippedAnnotationSidecar[];
}

/** Options accepted by `exportAnnotationsAsCompanionNote`. */
export interface ExportAnnotationsCompanionNoteOptions {
  readonly manifest: VaultManifest;
  readonly vaultBaseDir: string;
  readonly docId: string;
  readonly annotationsDir?: string;
  readonly env?: EnvMap;
  readonly title?: string;
  readonly sourcePath?: string;
  readonly fileName?: string;
  readonly includeMachineOcrWhenVerified?: boolean;
  readonly activePath?: string;
  readonly activeSourceRefId?: string;
  readonly parentDir?: string;
  readonly sourceRefId?: string;
  readonly placement?: VaultNewFilePlacement;
  readonly overwrite?: boolean;
  readonly autoRenameOnCollision?: boolean;
  readonly mountsFilePath?: string;
  readonly nowIso?: () => string;
}

/** Result returned by `exportAnnotationsAsCompanionNote`. */
export interface ExportAnnotationsCompanionNoteResult {
  readonly vaultId: string;
  readonly docId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly filePath: string;
  readonly fileName: string;
  readonly sha256: string;
  readonly byteSize: number;
  readonly content: string;
  readonly annotationCount: number;
  readonly collided: boolean;
  readonly fellBackToDefault: boolean;
  readonly fallbackReason: VaultTargetFallbackReason;
  readonly hiddenByGlob: boolean;
  readonly globWarning?: string;
}

const SAFE_VAULT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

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

function lstatIfPresent(targetPath: string): Stats | undefined {
  try {
    return lstatSync(targetPath);
  } catch (error: unknown) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { readonly code?: unknown }).code === "ENOENT"
    ) {
      return undefined;
    }
    throw error;
  }
}

function assertSafeDirPath(dirPath: string, label: string): string {
  if (
    typeof dirPath !== "string" ||
    dirPath.trim().length === 0 ||
    hasControlCharsOrNul(dirPath) ||
    hasParentTraversalSegment(dirPath)
  ) {
    throw new Error(`${label} must be a valid path without '..' traversal.`);
  }
  const resolved = resolve(dirPath.trim());
  const stat = lstatIfPresent(resolved);
  if (stat !== undefined && (stat.isSymbolicLink() || !stat.isDirectory())) {
    throw new Error(`${label} must be a non-symlink directory: "${resolved}".`);
  }
  return resolved;
}

function isInsideRealRoot(realRoot: string, targetPath: string): boolean {
  const rel = relative(realRoot, targetPath);
  if (rel === "") {
    return true;
  }
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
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

function syncDatabaseVisualAnchorsIfTracked(
  database: VaultDatabase | undefined,
  docId: string,
  annotations: readonly VisualAnnotationEntry[],
): void {
  if (database === undefined || database.isReadonly) {
    return;
  }
  const locator = database.getLocatorByDocId(docId);
  if (locator === undefined || locator.status === "retracted") {
    return;
  }
  database.replaceDocVisualAnchors(docId, annotations);
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Resolves the Vault-local `annotations/` directory where portable
 * `<doc_id>.annotations.jsonc` sidecars live, strictly isolated from external
 * `read-only` media `SourceRef` folders.
 *
 * @param options Vault ID, optional `vaultBaseDir`, explicit `annotationsDir`, and env overrides.
 * @returns Resolved non-symlink `annotations/` directory path.
 * @throws {Error} If `vaultId` or any path argument is invalid or points to a symlink.
 */
export function resolveVaultAnnotationsDir(
  options: ResolveVaultAnnotationsDirOptions,
): string {
  if (options.annotationsDir !== undefined) {
    return assertSafeDirPath(options.annotationsDir, "annotationsDir");
  }

  const trimmedVaultId = options.vaultId.trim();
  if (!SAFE_VAULT_ID_RE.test(trimmedVaultId)) {
    throw new Error(`Invalid Vault identifier: "${options.vaultId}".`);
  }

  if (options.vaultBaseDir !== undefined) {
    const baseDir = assertSafeDirPath(options.vaultBaseDir, "vaultBaseDir");
    let isFlatVaultsRoot: boolean;
    try {
      const paths = resolveKveriaPaths(options.env);
      isFlatVaultsRoot = resolve(baseDir) === resolve(paths.defaultVaultsDir);
    } catch {
      isFlatVaultsRoot = false;
    }
    const targetDir = isFlatVaultsRoot
      ? join(baseDir, trimmedVaultId, "annotations")
      : join(baseDir, "annotations");
    return assertSafeDirPath(targetDir, "annotationsDir");
  }

  const paths = resolveKveriaPaths(options.env);
  return assertSafeDirPath(
    join(paths.defaultVaultsDir, trimmedVaultId, "annotations"),
    "annotationsDir",
  );
}

/**
 * Resolves and validates the sidecar file path `<annotationsDir>/<docId>.annotations.jsonc`,
 * blocking traversal and symlink escapes.
 *
 * @param annotationsDir Vault-local annotations directory.
 * @param docId Document identifier.
 * @returns Confined absolute path to `<docId>.annotations.jsonc`.
 * @throws {Error} If `annotationsDir` or `docId` fails traversal/safety validation.
 */
export function resolveAnnotationSidecarPath(
  annotationsDir: string,
  docId: string,
): string {
  const safeDir = assertSafeDirPath(annotationsDir, "annotationsDir");
  const safeDocId = validateSafeAnnotationDocId(docId);
  const fileName = `${safeDocId}${ANNOTATION_SIDECAR_SUFFIX}`;
  const candidate = resolve(safeDir, fileName);
  const rel = relative(safeDir, candidate);
  if (rel !== fileName || isAbsolute(rel)) {
    throw new Error(
      `Resolved sidecar path escaped annotationsDir for docId "${docId}".`,
    );
  }
  const stat = lstatIfPresent(candidate);
  if (stat !== undefined && stat.isSymbolicLink()) {
    throw new Error(
      `Symbolic link annotation sidecar is forbidden: "${candidate}".`,
    );
  }
  return candidate;
}

/**
 * Reads and validates `<annotationsDir>/<docId>.annotations.jsonc` as JSONC.
 * Returns `undefined` if the sidecar file does not exist.
 *
 * @param annotationsDir Vault-local annotations directory.
 * @param docId Owning document identifier.
 * @returns Normalized `VisualAnnotationSidecar`, or `undefined` when absent.
 * @throws {Error} If the file is a symlink, invalid JSONC, or `sidecar.docId !== docId`.
 */
export function readAnnotationSidecar(
  annotationsDir: string,
  docId: string,
): VisualAnnotationSidecar | undefined {
  const safeDocId = validateSafeAnnotationDocId(docId);
  const filePath = resolveAnnotationSidecarPath(annotationsDir, safeDocId);
  const stat = lstatIfPresent(filePath);
  if (stat === undefined) {
    return undefined;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(
      `Annotation sidecar must be a regular non-symlink file: "${filePath}".`,
    );
  }
  const raw = readFileSync(filePath, "utf8");
  const parsed = parseVisualAnnotationSidecarJsonc(raw);
  if (parsed.docId !== safeDocId) {
    throw new Error(
      `Annotation sidecar docId mismatch: expected "${safeDocId}", got "${parsed.docId}".`,
    );
  }
  return parsed;
}

/**
 * Atomically persists a `VisualAnnotationSidecar` to
 * `<annotationsDir>/<docId>.annotations.jsonc` as line-diffable deterministic JSONC.
 *
 * @param annotationsDir Vault-local annotations directory.
 * @param sidecar Sidecar payload to normalize and persist.
 * @returns Absolute path of the written `.annotations.jsonc` file.
 * @throws {Error} If validation fails or target path is a symlink.
 */
export function writeAnnotationSidecar(
  annotationsDir: string,
  sidecar: VisualAnnotationSidecar,
): string {
  const normalized = normalizeVisualAnnotationSidecar(sidecar);
  const filePath = resolveAnnotationSidecarPath(
    annotationsDir,
    normalized.docId,
  );
  const formatted = formatVisualAnnotationSidecarJsonc(normalized);
  writeFileAtomically(filePath, formatted);
  return filePath;
}

/**
 * Creates or updates a single visual annotation in `docId`'s portable JSONC
 * sidecar without clobbering existing `userCorrectedText` when `userCorrectedText`
 * is omitted, and optionally syncs `VaultDatabase.visual_anchors`.
 *
 * @param options Target directory, `docId`, annotation input, clock, and optional database.
 * @returns Updated canonical `VisualAnnotationSidecar`.
 * @throws {Error} If `annotationsDir`, `docId`, `annotation`, or existing sidecar fails validation.
 */
export function upsertVisualAnnotation(
  options: UpsertVisualAnnotationOptions,
): VisualAnnotationSidecar {
  const safeDocId = validateSafeAnnotationDocId(options.docId);
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const timestamp = nowIso();
  const existingSidecar = readAnnotationSidecar(
    options.annotationsDir,
    safeDocId,
  ) ?? {
    schemaVersion: VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION,
    docId: safeDocId,
    annotations: [],
  };

  const anchorId = validateSafeAnchorId(options.annotation.anchorId);
  const existingEntry = existingSidecar.annotations.find(
    (item) => item.anchorId === anchorId,
  );

  const mergedInput: VisualAnnotationInput =
    existingEntry !== undefined
      ? {
          ...options.annotation,
          anchorId,
          machineOcrText:
            options.annotation.machineOcrText ?? existingEntry.machineOcrText,
          userCorrectedText:
            options.annotation.userCorrectedText ??
            existingEntry.userCorrectedText,
          pageSha256: options.annotation.pageSha256 ?? existingEntry.pageSha256,
          cropSha256: options.annotation.cropSha256 ?? existingEntry.cropSha256,
          color: options.annotation.color ?? existingEntry.color,
          marginNote: options.annotation.marginNote ?? existingEntry.marginNote,
          createdAt: options.annotation.createdAt ?? existingEntry.createdAt,
          updatedAt: options.annotation.updatedAt ?? timestamp,
        }
      : {
          ...options.annotation,
          anchorId,
          createdAt: options.annotation.createdAt ?? timestamp,
          updatedAt: options.annotation.updatedAt ?? timestamp,
        };

  const nextEntry = normalizeVisualAnnotationEntry(mergedInput, timestamp);
  const remaining = existingSidecar.annotations.filter(
    (item) => item.anchorId !== anchorId,
  );
  const nextSidecar = normalizeVisualAnnotationSidecar({
    schemaVersion: VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION,
    docId: safeDocId,
    annotations: [...remaining, nextEntry],
  });

  writeAnnotationSidecar(options.annotationsDir, nextSidecar);
  syncDatabaseVisualAnchorsIfTracked(
    options.database,
    safeDocId,
    nextSidecar.annotations,
  );
  return nextSidecar;
}

/**
 * Re-runs or records machine OCR output for an existing annotation anchor,
 * updating ONLY `machineOcrText` (and optional `cropSha256` / `updatedAt`)
 * while never clobbering a non-empty `userCorrectedText`.
 *
 * @param options Sidecar directory, `docId`, `anchorId`, machine OCR text, and optional database.
 * @returns Updated `VisualAnnotationSidecar`.
 * @throws {Error} If the sidecar or `anchorId` does not exist.
 */
export function applyMachineOcrToAnnotation(
  options: ApplyMachineOcrOptions,
): VisualAnnotationSidecar {
  const safeDocId = validateSafeAnnotationDocId(options.docId);
  const safeAnchorId = validateSafeAnchorId(options.anchorId);
  const sidecar = readAnnotationSidecar(options.annotationsDir, safeDocId);
  if (sidecar === undefined) {
    throw new Error(`Annotation sidecar not found for docId "${safeDocId}".`);
  }

  const target = sidecar.annotations.find(
    (item) => item.anchorId === safeAnchorId,
  );
  if (target === undefined) {
    throw new Error(
      `Visual anchor "${safeAnchorId}" not found in sidecar for "${safeDocId}".`,
    );
  }

  const timestamp = (options.nowIso ?? (() => new Date().toISOString()))();
  const updatedEntry = applyMachineOcrResult(target, {
    machineOcrText: options.machineOcrText,
    cropSha256: options.cropSha256,
    updatedAt: timestamp,
  });

  const nextSidecar = normalizeVisualAnnotationSidecar({
    schemaVersion: VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION,
    docId: safeDocId,
    annotations: sidecar.annotations.map((item) =>
      item.anchorId === safeAnchorId ? updatedEntry : item,
    ),
  });

  writeAnnotationSidecar(options.annotationsDir, nextSidecar);
  syncDatabaseVisualAnchorsIfTracked(
    options.database,
    safeDocId,
    nextSidecar.annotations,
  );
  return nextSidecar;
}

/**
 * Applies a user OCR verification or correction to an existing annotation
 * anchor, updating `userCorrectedText` and setting `ocrProvenance` honestly to
 * `"user-verified-ocr"` (when non-empty) without modifying `machineOcrText`.
 *
 * @param options Sidecar directory, `docId`, `anchorId`, corrected text, and optional database.
 * @returns Updated `VisualAnnotationSidecar`.
 * @throws {Error} If the sidecar or `anchorId` does not exist.
 */
export function applyUserOcrCorrectionToAnnotation(
  options: ApplyUserOcrCorrectionOptions,
): VisualAnnotationSidecar {
  const safeDocId = validateSafeAnnotationDocId(options.docId);
  const safeAnchorId = validateSafeAnchorId(options.anchorId);
  const sidecar = readAnnotationSidecar(options.annotationsDir, safeDocId);
  if (sidecar === undefined) {
    throw new Error(`Annotation sidecar not found for docId "${safeDocId}".`);
  }

  const target = sidecar.annotations.find(
    (item) => item.anchorId === safeAnchorId,
  );
  if (target === undefined) {
    throw new Error(
      `Visual anchor "${safeAnchorId}" not found in sidecar for "${safeDocId}".`,
    );
  }

  const timestamp = (options.nowIso ?? (() => new Date().toISOString()))();
  const updatedEntry = applyUserOcrCorrection(target, {
    userCorrectedText: options.userCorrectedText,
    updatedAt: timestamp,
  });

  const nextSidecar = normalizeVisualAnnotationSidecar({
    schemaVersion: VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION,
    docId: safeDocId,
    annotations: sidecar.annotations.map((item) =>
      item.anchorId === safeAnchorId ? updatedEntry : item,
    ),
  });

  writeAnnotationSidecar(options.annotationsDir, nextSidecar);
  syncDatabaseVisualAnchorsIfTracked(
    options.database,
    safeDocId,
    nextSidecar.annotations,
  );
  return nextSidecar;
}

/**
 * Removes an annotation anchor from `docId`'s sidecar file and optionally
 * updates `VaultDatabase.visual_anchors`.
 *
 * @param options Sidecar directory, `docId`, `anchorId`, and optional database.
 * @returns Updated `VisualAnnotationSidecar`, or `undefined` if no sidecar existed.
 * @throws {Error} If `annotationsDir`, `docId`, `anchorId`, or sidecar parsing fails validation.
 */
export function deleteVisualAnnotation(
  options: DeleteVisualAnnotationOptions,
): VisualAnnotationSidecar | undefined {
  const safeDocId = validateSafeAnnotationDocId(options.docId);
  const safeAnchorId = validateSafeAnchorId(options.anchorId);
  const sidecar = readAnnotationSidecar(options.annotationsDir, safeDocId);
  if (sidecar === undefined) {
    return undefined;
  }

  const nextSidecar = normalizeVisualAnnotationSidecar({
    schemaVersion: VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION,
    docId: safeDocId,
    annotations: sidecar.annotations.filter(
      (item) => item.anchorId !== safeAnchorId,
    ),
  });

  writeAnnotationSidecar(options.annotationsDir, nextSidecar);
  syncDatabaseVisualAnchorsIfTracked(
    options.database,
    safeDocId,
    nextSidecar.annotations,
  );
  return nextSidecar;
}

/**
 * Safely discovers and parses all valid `<doc_id>.annotations.jsonc` sidecars
 * inside `annotationsDir` with strict symlink rejection, traversal validation,
 * and `sidecar.docId === filenameDocId` verification.
 *
 * Complexity: Time `O(S * B + S log S)` where `S` is sidecar file count and
 * `B` is sidecar byte size; Space `O(S * A)`.
 *
 * @param annotationsDir Vault-local annotations directory path.
 * @returns Discovered valid sidecars and diagnostic list of safely skipped files.
 * @throws {Error} If `annotationsDir` itself contains traversal segments or is a symlink.
 */
export function discoverAnnotationSidecars(
  annotationsDir: string,
): DiscoverAnnotationSidecarsResult {
  const resolvedDir = assertSafeDirPath(annotationsDir, "annotationsDir");
  if (!existsSync(resolvedDir)) {
    return {
      exists: false,
      annotationsDir: resolvedDir,
      sidecars: [],
      skippedFiles: [],
    };
  }

  const realRoot = realpathSync(resolvedDir);
  const entries = readdirSync(resolvedDir, { withFileTypes: true }).sort(
    (a, b) => compareStrings(a.name, b.name),
  );

  const sidecars: VisualAnnotationSidecar[] = [];
  const skippedFiles: SkippedAnnotationSidecar[] = [];

  for (const entry of entries) {
    if (!entry.name.endsWith(ANNOTATION_SIDECAR_SUFFIX)) {
      continue;
    }

    const fullPath = join(resolvedDir, entry.name);
    let stat;
    try {
      stat = lstatSync(fullPath);
    } catch (error: unknown) {
      skippedFiles.push({
        fileName: entry.name,
        reason: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    if (stat.isSymbolicLink() || !stat.isFile()) {
      skippedFiles.push({
        fileName: entry.name,
        reason: "Skipped symlink or non-regular file in annotationsDir.",
      });
      continue;
    }

    let realFile: string;
    try {
      realFile = realpathSync(fullPath);
    } catch (error: unknown) {
      skippedFiles.push({
        fileName: entry.name,
        reason: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    if (!isInsideRealRoot(realRoot, realFile)) {
      skippedFiles.push({
        fileName: entry.name,
        reason: "Sidecar realpath escapes annotationsDir.",
      });
      continue;
    }

    const filenameDocId = entry.name.slice(
      0,
      -ANNOTATION_SIDECAR_SUFFIX.length,
    );
    try {
      const safeDocId = validateSafeAnnotationDocId(filenameDocId);
      const raw = readFileSync(fullPath, "utf8");
      const parsed = parseVisualAnnotationSidecarJsonc(raw);
      if (parsed.docId !== safeDocId) {
        skippedFiles.push({
          fileName: entry.name,
          reason: `Sidecar docId "${parsed.docId}" does not match filename docId "${safeDocId}".`,
        });
        continue;
      }
      sidecars.push(parsed);
    } catch (error: unknown) {
      skippedFiles.push({
        fileName: entry.name,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  sidecars.sort((a, b) => compareStrings(a.docId, b.docId));

  return {
    exists: true,
    annotationsDir: resolvedDir,
    sidecars,
    skippedFiles,
  };
}

function stripControlAndIllegalFilenameChars(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      code <= 0x1f ||
      code === 0x7f ||
      ch === "\\" ||
      ch === "/" ||
      ch === ":" ||
      ch === "*" ||
      ch === "?" ||
      ch === '"' ||
      ch === "<" ||
      ch === ">" ||
      ch === "|"
    ) {
      out += "-";
      continue;
    }
    out += ch;
  }
  return out;
}

function normalizeCompanionFilenameBase(raw: string): string {
  const collapsed = stripControlAndIllegalFilenameChars(raw.normalize("NFC"));
  let deduped = "";
  let previous = "";
  for (const ch of collapsed) {
    const next = ch === " " || ch.trim().length === 0 ? " " : ch;
    if ((next === "." || next === "-" || next === " ") && next === previous) {
      continue;
    }
    deduped += next;
    previous = next;
  }
  let start = 0;
  let end = deduped.length;
  const isTrimChar = (ch: string): boolean =>
    ch === "." || ch === "-" || ch === " ";
  while (start < end && isTrimChar(deduped[start] ?? "")) {
    start += 1;
  }
  while (end > start && isTrimChar(deduped[end - 1] ?? "")) {
    end -= 1;
  }
  return deduped.slice(start, end);
}

/**
 * Builds a cross-OS safe single-segment filename for a Companion Markdown note
 * exported from portable visual annotations.
 *
 * @param docId Validated or raw document identifier.
 * @param title Optional human-readable document title.
 * @returns Safe UTF-8 NFC Markdown filename ending with `.md`.
 */
export function buildCompanionNoteFileName(
  docId: string,
  title?: string,
): string {
  const rawSource =
    title !== undefined && title.trim().length > 0 ? title : docId;
  const cleaned = normalizeCompanionFilenameBase(rawSource);
  const base = (cleaned.length > 0 ? cleaned : "document").slice(0, 80);
  const withoutMd = base.toLowerCase().endsWith(".md")
    ? base.slice(0, -3)
    : base;
  const finalBase = withoutMd.length > 0 ? withoutMd : "document";
  return validateSafeVaultSegmentName(
    `${finalBase}-annotations.md`,
    "fileName",
  );
}

/**
 * Exports a document's portable visual annotations into a standard Markdown
 * Companion Note inside the Vault's writable target, preserving portable
 * `kveria://anchor/<doc_id>?page=...&bbox=...` citation links and applying
 * safe collision handling by default.
 *
 * Time Complexity: O(A + M) for `A` annotations and `M` markdown bytes.
 * Space Complexity: O(A + M).
 *
 * @param options Vault manifest, writable target context, sidecar location, and export options.
 * @returns Written Companion Note metadata including relative path, hash, and Markdown content.
 * @throws {Error} If identifiers, filenames, sidecar parsing, or writable target constraints fail.
 */
export function exportAnnotationsAsCompanionNote(
  options: ExportAnnotationsCompanionNoteOptions,
): ExportAnnotationsCompanionNoteResult {
  const safeDocId = validateSafeAnnotationDocId(options.docId);
  const annotationsDir =
    options.annotationsDir !== undefined
      ? assertSafeDirPath(options.annotationsDir, "annotationsDir")
      : resolveVaultAnnotationsDir({
          vaultId: options.manifest.id,
          vaultBaseDir: options.vaultBaseDir,
          env: options.env,
        });
  const existingSidecar = readAnnotationSidecar(annotationsDir, safeDocId);
  const sidecar: VisualAnnotationSidecar = existingSidecar ?? {
    schemaVersion: VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION,
    docId: safeDocId,
    annotations: [],
  };

  const content = formatAnnotationsAsCompanionMarkdown(sidecar, {
    ...(options.title !== undefined ? { title: options.title } : {}),
    ...(options.sourcePath !== undefined
      ? { sourcePath: options.sourcePath }
      : {}),
    ...(options.includeMachineOcrWhenVerified !== undefined
      ? { includeMachineOcrWhenVerified: options.includeMachineOcrWhenVerified }
      : {}),
  });

  const desiredName =
    options.fileName !== undefined
      ? (() => {
          const safe = validateSafeVaultSegmentName(
            options.fileName,
            "fileName",
          );
          return safe.toLowerCase().endsWith(".md") ? safe : `${safe}.md`;
        })()
      : buildCompanionNoteFileName(safeDocId, options.title);

  const target = resolveVaultCreationTarget({
    manifest: options.manifest,
    vaultBaseDir: options.vaultBaseDir,
    env: options.env,
    ...(options.parentDir !== undefined
      ? { parentDir: options.parentDir }
      : {}),
    ...(options.sourceRefId !== undefined
      ? { sourceRefId: options.sourceRefId }
      : {}),
    ...(options.activePath !== undefined
      ? { activePath: options.activePath }
      : {}),
    ...(options.activeSourceRefId !== undefined
      ? { activeSourceRefId: options.activeSourceRefId }
      : {}),
    ...(options.placement !== undefined
      ? { placement: options.placement }
      : {}),
    ...(options.mountsFilePath !== undefined
      ? { mountsFilePath: options.mountsFilePath }
      : {}),
    viewKind: "tree",
  });

  const candidatePath = resolve(target.dirPath, desiredName);
  const relativeCandidate = relative(target.canonicalRoot, candidatePath)
    .replace(/\\/g, "/")
    .normalize("NFC");
  if (
    relativeCandidate.length === 0 ||
    relativeCandidate === ".." ||
    relativeCandidate.startsWith("../") ||
    isAbsolute(relativeCandidate)
  ) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `Companion note target escaped SourceRef "${target.sourceRefId}".`,
      target.sourceRefId,
    );
  }

  const autoRename = options.autoRenameOnCollision !== false;
  let finalFileName = desiredName;
  let collided = false;

  if (existsSync(candidatePath)) {
    if (options.overwrite === true) {
      const stat = lstatSync(candidatePath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new VaultTargetError(
          "VAULT_SCOPE_VIOLATION",
          `Companion note target must be a regular non-symlink file: "${candidatePath}".`,
          target.sourceRefId,
        );
      }
    } else if (autoRename) {
      const allocated = allocateNonCollidingFileName({
        targetDir: target.dirPath,
        desiredName,
        relativeDir: target.relativeDir,
        sourceRefId: target.sourceRefId,
      });
      finalFileName = allocated.fileName;
      collided = allocated.collided;
    } else {
      throw new VaultTargetError(
        "FILE_EXISTS",
        `Companion note already exists: "${candidatePath}".`,
        target.sourceRefId,
      );
    }
  } else if (existsSync(target.dirPath)) {
    const siblings = readdirSync(target.dirPath);
    if (autoRename) {
      const allocated = allocateNonCollidingFileName({
        targetDir: target.dirPath,
        desiredName,
        relativeDir: target.relativeDir,
        sourceRefId: target.sourceRefId,
      });
      finalFileName = allocated.fileName;
      collided = allocated.collided;
    } else if (
      siblings.some((name) => name.toLowerCase() === desiredName.toLowerCase())
    ) {
      throw new VaultTargetError(
        "CASE_COLLISION",
        `Case-only collision for Companion note filename "${desiredName}".`,
        target.sourceRefId,
      );
    }
  }

  const finalFilePath = resolve(target.dirPath, finalFileName);
  const relativePath = relative(target.canonicalRoot, finalFilePath)
    .replace(/\\/g, "/")
    .normalize("NFC");
  if (
    relativePath.length === 0 ||
    relativePath === ".." ||
    relativePath.startsWith("../") ||
    isAbsolute(relativePath)
  ) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `Companion note target escaped SourceRef "${target.sourceRefId}".`,
      target.sourceRefId,
    );
  }

  const existingFinal = lstatIfPresent(finalFilePath);
  if (existingFinal !== undefined && existingFinal.isSymbolicLink()) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `Symbolic link Companion note target is forbidden: "${finalFilePath}".`,
      target.sourceRefId,
    );
  }

  writeFileAtomically(finalFilePath, content);
  const sha256 = createHash("sha256").update(content, "utf8").digest("hex");
  const byteSize = Buffer.byteLength(content, "utf8");
  const visibility = checkCreatedPathGlobVisibility(
    target.sourceRef,
    relativePath,
  );

  return {
    vaultId: options.manifest.id,
    docId: safeDocId,
    sourceRefId: target.sourceRefId,
    relativePath,
    filePath: finalFilePath,
    fileName: finalFileName,
    sha256,
    byteSize,
    content,
    annotationCount: sidecar.annotations.length,
    collided,
    fellBackToDefault: target.fellBackToDefault,
    fallbackReason: target.reason,
    hiddenByGlob: visibility.hiddenByGlob,
    ...(visibility.warningMessage !== undefined
      ? { globWarning: visibility.warningMessage }
      : {}),
  };
}
