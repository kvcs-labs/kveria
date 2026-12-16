/**
 * Browser-safe domain contracts, [0..1] bounding-box clamping/validation,
 * deterministic line-diffable JSONC serialization, layered OCR helpers,
 * `kveria://anchor/...` citation URI builder/parser, and Companion Markdown
 * note formatter for portable Visual Annotations (Option 1A).
 *
 * Contains zero `node:*` imports so `@kveria/reader` and browser bundles stay
 * completely portable.
 */

import { parseVaultManifestJsonc } from "./manifest.ts";

/** Current schema version for `<doc_id>.annotations.jsonc` portable sidecars. */
export const VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION = 1 as const;

/** Normalized `[0..1]` bounding box in page or image space. */
export interface VisualAnnotationBbox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Honest OCR provenance classification derived from layered text fields. */
export type VisualAnnotationOcrProvenance =
  "machine-ocr" | "user-verified-ocr" | "none";

/** Canonical normalized visual annotation entry stored in a portable JSONC sidecar. */
export interface VisualAnnotationEntry {
  readonly anchorId: string;
  readonly pageOrEntry: string;
  readonly normalizedBbox: VisualAnnotationBbox;
  readonly pageSha256?: string;
  readonly cropSha256?: string;
  readonly color?: string;
  readonly marginNote: string;
  readonly machineOcrText: string;
  readonly userCorrectedText: string;
  readonly ocrProvenance: VisualAnnotationOcrProvenance;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Input payload accepted when creating or updating a visual annotation entry. */
export interface VisualAnnotationInput {
  readonly anchorId: string;
  readonly pageOrEntry: string | number;
  readonly normalizedBbox: VisualAnnotationBbox;
  readonly pageSha256?: string;
  readonly cropSha256?: string;
  readonly color?: string;
  readonly marginNote?: string;
  readonly machineOcrText?: string;
  readonly userCorrectedText?: string;
  readonly ocrProvenance?: VisualAnnotationOcrProvenance;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

/** Portable per-document JSONC sidecar (`annotations/<doc_id>.annotations.jsonc`). */
export interface VisualAnnotationSidecar {
  readonly schemaVersion: 1;
  readonly docId: string;
  readonly annotations: readonly VisualAnnotationEntry[];
}

/** Parsed fields from a `kveria://anchor/<doc_id>?page=...&bbox=...` visual citation URI. */
export interface KveriaAnchorUri {
  readonly docId: string;
  readonly pageOrEntry: string;
  readonly normalizedBbox: VisualAnnotationBbox;
  readonly anchorId?: string;
}

/** Input accepted by `buildKveriaAnchorUri`. */
export interface BuildKveriaAnchorUriInput {
  readonly docId: string;
  readonly pageOrEntry: string | number;
  readonly normalizedBbox: VisualAnnotationBbox;
  readonly anchorId?: string;
}

/** Formatting options for `formatAnnotationsAsCompanionMarkdown`. */
export interface CompanionMarkdownOptions {
  readonly title?: string;
  readonly sourcePath?: string;
  readonly includeMachineOcrWhenVerified?: boolean;
}

/** Safe preview resolution status for a `kveria://anchor/...` citation link. */
export type VisualAnchorPreviewKind = "image" | "comic" | "pdf" | "unavailable";

/**
 * Safe, renderer-consumable preview descriptor resolved from a
 * `kveria://anchor/<doc_id>?page=...&bbox=...` citation link. Never contains
 * arbitrary filesystem paths; media is served only via scoped `kveria-media://`
 * URLs or sanitized raster data URLs.
 */
export interface VisualAnchorPreview {
  readonly uri: string;
  readonly docId: string;
  readonly pageOrEntry: string;
  readonly pageIndex: number;
  readonly normalizedBbox: VisualAnnotationBbox;
  readonly anchorId?: string;
  readonly kind: VisualAnchorPreviewKind;
  readonly mimeType?: string;
  readonly mediaUrl?: string;
  readonly previewDataUrl?: string;
  readonly imageWidth?: number;
  readonly imageHeight?: number;
  readonly sourceLabel?: string;
  readonly marginNote?: string;
  readonly ocrText?: string;
  readonly ocrProvenance?: VisualAnnotationOcrProvenance;
  readonly reason?: string;
}

const KVERIA_ANCHOR_PREFIX = "kveria://anchor/";
const MAX_KVERIA_ANCHOR_URI_LENGTH = 4096;
const SAFE_DOC_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const STRICT_DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;
const NON_NEGATIVE_INT_RE = /^(?:0|[1-9]\d*)$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const BBOX_PRECISION_SCALE = 1_000_000;
const FORBIDDEN_RECORD_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const DEFAULT_SIDECAR_HEADER_COMMENT =
  "// Kveria portable visual annotations sidecar (Option 1A).";

function hasControlCharsOrNul(raw: string): boolean {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function roundUnit(value: number): number {
  return Math.round(value * BBOX_PRECISION_SCALE) / BBOX_PRECISION_SCALE;
}

function clampUnit(value: number): number {
  if (value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function comparePageOrEntry(a: string, b: string): number {
  const aIsInt = NON_NEGATIVE_INT_RE.test(a);
  const bIsInt = NON_NEGATIVE_INT_RE.test(b);
  if (aIsInt && bIsInt) {
    const diff = Number(a) - Number(b);
    if (diff !== 0) {
      return diff;
    }
  }
  return compareStrings(a, b);
}

/**
 * Validates that `docId` is safe for use in `<doc_id>.annotations.jsonc`
 * filenames and `kveria://anchor/<doc_id>` URIs without path traversal or
 * control characters.
 *
 * @param docId Candidate document identifier.
 * @returns Validated `docId` string.
 * @throws {Error} If `docId` is empty, contains traversal segments, slashes, or illegal characters.
 */
export function validateSafeAnnotationDocId(docId: string): string {
  if (typeof docId !== "string" || hasControlCharsOrNul(docId)) {
    throw new Error(
      "Annotation docId must be a string without control characters.",
    );
  }
  const trimmed = docId.trim();
  if (
    trimmed.length === 0 ||
    trimmed !== docId ||
    trimmed.includes("..") ||
    FORBIDDEN_RECORD_KEYS.has(trimmed) ||
    !SAFE_DOC_ID_RE.test(trimmed)
  ) {
    throw new Error(
      `Invalid annotation docId "${docId}": must match ${SAFE_DOC_ID_RE.source} without '..' traversal.`,
    );
  }
  return trimmed;
}

/**
 * Validates that `anchorId` is a non-empty safe identifier without ASCII
 * control characters or prototype-polluting keys.
 *
 * @param anchorId Candidate visual anchor identifier.
 * @returns Validated `anchorId` string.
 * @throws {Error} If `anchorId` is invalid.
 */
export function validateSafeAnchorId(anchorId: string): string {
  if (typeof anchorId !== "string" || hasControlCharsOrNul(anchorId)) {
    throw new Error(
      "Visual anchorId must be a string without control characters.",
    );
  }
  const trimmed = anchorId.trim();
  if (
    trimmed.length === 0 ||
    trimmed !== anchorId ||
    trimmed.length > 256 ||
    FORBIDDEN_RECORD_KEYS.has(trimmed)
  ) {
    throw new Error(`Invalid visual anchorId: "${anchorId}".`);
  }
  return trimmed;
}

/**
 * Normalizes a page index or archive entry name (`pageOrEntry`) into a clean
 * UTF-8 NFC string.
 *
 * @param pageOrEntry 0-based page index or archive entry name (for example `"003.png"`).
 * @returns Normalized non-empty `pageOrEntry` string.
 * @throws {Error} If `pageOrEntry` is empty, negative, non-integer number, or contains control chars.
 */
export function normalizePageOrEntry(pageOrEntry: string | number): string {
  if (typeof pageOrEntry === "number") {
    if (!Number.isInteger(pageOrEntry) || pageOrEntry < 0) {
      throw new Error(
        `Numeric pageOrEntry must be a non-negative integer; received ${String(pageOrEntry)}.`,
      );
    }
    return String(pageOrEntry);
  }
  if (typeof pageOrEntry !== "string" || hasControlCharsOrNul(pageOrEntry)) {
    throw new Error("pageOrEntry must be a string without control characters.");
  }
  const normalized = pageOrEntry.trim().normalize("NFC");
  if (normalized.length === 0) {
    throw new Error("pageOrEntry must be non-empty.");
  }
  return normalized;
}

/**
 * Converts a `pageOrEntry` descriptor (`"1"`, `"0"`, or archive entry name such
 * as `"pages/003.png"`) into a zero-based page index. Numeric positive values
 * are treated as 1-based page numbers; trailing digits in entry names are used
 * as a fallback.
 *
 * @param pageOrEntry 0-based/1-based page descriptor or archive entry name.
 * @returns Non-negative zero-based page index.
 */
export function parsePageOrEntryIndex(pageOrEntry: string | number): number {
  const normalized = normalizePageOrEntry(pageOrEntry);
  if (NON_NEGATIVE_INT_RE.test(normalized)) {
    const parsed = Number.parseInt(normalized, 10);
    return parsed === 0 ? 0 : Math.max(0, parsed - 1);
  }
  let digitScan = normalized;
  const lastDot = digitScan.lastIndexOf(".");
  if (lastDot > 0 && lastDot < digitScan.length - 1) {
    const suffix = digitScan.slice(lastDot + 1);
    let suffixIsDigits = true;
    for (let i = 0; i < suffix.length; i += 1) {
      const code = suffix.charCodeAt(i);
      if (code < 0x30 || code > 0x39) {
        suffixIsDigits = false;
        break;
      }
    }
    if (!suffixIsDigits) {
      digitScan = digitScan.slice(0, lastDot);
    }
  }
  const end = digitScan.length;
  let start = end;
  while (start > 0) {
    const code = digitScan.charCodeAt(start - 1);
    if (code < 0x30 || code > 0x39) {
      break;
    }
    start -= 1;
  }
  if (start < end) {
    const parsed = Number.parseInt(digitScan.slice(start, end), 10);
    return parsed === 0 ? 0 : Math.max(0, parsed - 1);
  }
  return 0;
}

/**
 * Checks whether `bbox` is a valid normalized bounding box with finite numbers
 * strictly inside `[0..1]`, `width > 0`, `height > 0`, `x + width <= 1`, and
 * `y + height <= 1`.
 *
 * @param bbox Candidate bounding box object.
 * @returns `true` if `bbox` satisfies all `[0..1]` normalized invariants.
 */
export function validateVisualAnnotationBbox(
  bbox: unknown,
): bbox is VisualAnnotationBbox {
  if (!isPlainRecord(bbox)) {
    return false;
  }
  const { x, y, width, height } = bbox;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return false;
  }
  if (x < 0 || y < 0 || x > 1 || y > 1) {
    return false;
  }
  if (width <= 0 || height <= 0) {
    return false;
  }
  if (x + width > 1 || y + height > 1) {
    return false;
  }
  return true;
}

/**
 * Clamps a candidate `{ x, y, width, height }` bounding box into `[0..1]` with
 * deterministic 6-decimal rounding and positive extent checks.
 *
 * @param bbox Candidate bounding box.
 * @returns Clamped `[0..1]` `VisualAnnotationBbox`.
 * @throws {RangeError} If any coordinate is non-finite or the clamped box has zero/negative area.
 */
export function clampVisualAnnotationBbox(
  bbox: VisualAnnotationBbox,
): VisualAnnotationBbox {
  if (!isPlainRecord(bbox)) {
    throw new RangeError("normalizedBbox must be an object.");
  }
  const rawX = bbox.x;
  const rawY = bbox.y;
  const rawW = bbox.width;
  const rawH = bbox.height;
  if (
    typeof rawX !== "number" ||
    typeof rawY !== "number" ||
    typeof rawW !== "number" ||
    typeof rawH !== "number" ||
    !Number.isFinite(rawX) ||
    !Number.isFinite(rawY) ||
    !Number.isFinite(rawW) ||
    !Number.isFinite(rawH)
  ) {
    throw new RangeError(
      "normalizedBbox x, y, width, and height must be finite numbers.",
    );
  }
  if (rawW <= 0 || rawH <= 0) {
    throw new RangeError(
      `normalizedBbox width and height must be positive; received (${rawW}, ${rawH}).`,
    );
  }

  const x1 = roundUnit(clampUnit(rawX));
  const y1 = roundUnit(clampUnit(rawY));
  const x2 = roundUnit(clampUnit(rawX + rawW));
  const y2 = roundUnit(clampUnit(rawY + rawH));

  let width = roundUnit(x2 - x1);
  let height = roundUnit(y2 - y1);

  if (x1 + width > 1) {
    width = roundUnit(1 - x1);
  }
  if (y1 + height > 1) {
    height = roundUnit(1 - y1);
  }

  if (width <= 0 || height <= 0) {
    throw new RangeError(
      `Clamped normalizedBbox has non-positive dimensions inside [0..1]: (${x1}, ${y1}, ${width}, ${height}).`,
    );
  }

  return {
    x: x1,
    y: y1,
    width,
    height,
  };
}

/**
 * Derives honest `ocrProvenance` from layered OCR text fields.
 * Never reports `"user-verified-ocr"` when `userCorrectedText` is blank, and
 * never reports `"machine-ocr"` when `machineOcrText` is blank.
 *
 * @param machineOcrText Raw machine OCR output.
 * @param userCorrectedText User-verified or user-edited OCR text.
 * @returns Honest provenance tag (`"user-verified-ocr"`, `"machine-ocr"`, or `"none"`).
 */
export function resolveOcrProvenance(
  machineOcrText: string,
  userCorrectedText: string,
): VisualAnnotationOcrProvenance {
  if (userCorrectedText.trim().length > 0) {
    return "user-verified-ocr";
  }
  if (machineOcrText.trim().length > 0) {
    return "machine-ocr";
  }
  return "none";
}

/**
 * Returns the effective OCR text preferring non-empty `userCorrectedText` over
 * `machineOcrText`.
 *
 * @param annotation Visual annotation entry or OCR text pair.
 * @returns Preferred OCR string (`""` if both layers are empty).
 */
export function getEffectiveOcrText(annotation: {
  readonly machineOcrText: string;
  readonly userCorrectedText: string;
}): string {
  return annotation.userCorrectedText.trim().length > 0
    ? annotation.userCorrectedText
    : annotation.machineOcrText;
}

function normalizeOptionalSha256(
  raw: unknown,
  fieldName: string,
): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw !== "string" || hasControlCharsOrNul(raw)) {
    throw new Error(`${fieldName} must be a string without control chars.`);
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (!SHA256_HEX_RE.test(trimmed)) {
    throw new Error(`${fieldName} must be a 64-character hex SHA-256 digest.`);
  }
  return trimmed.toLowerCase();
}

function normalizeOptionalColor(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw !== "string" || hasControlCharsOrNul(raw)) {
    throw new Error("Annotation color must be a string without control chars.");
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const lower = trimmed.toLowerCase();
  if (
    trimmed.length > 64 ||
    lower.includes("<") ||
    lower.includes("javascript:")
  ) {
    throw new Error(`Invalid annotation color token: "${trimmed}".`);
  }
  return trimmed;
}

function normalizeOptionalText(raw: unknown, fieldName: string): string {
  if (raw === undefined || raw === null) {
    return "";
  }
  if (typeof raw !== "string") {
    throw new Error(`${fieldName} must be a string.`);
  }
  if (raw.includes("\0")) {
    throw new Error(`${fieldName} must not contain NUL bytes.`);
  }
  return raw.normalize("NFC");
}

function normalizeIsoTimestamp(
  raw: unknown,
  fallback: string,
  fieldName: string,
): string {
  if (raw === undefined || raw === null) {
    return fallback;
  }
  if (typeof raw !== "string" || hasControlCharsOrNul(raw)) {
    throw new Error(`${fieldName} must be an ISO-8601 string.`);
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function sortVisualAnnotationsDeterministically(
  entries: readonly VisualAnnotationEntry[],
): VisualAnnotationEntry[] {
  return [...entries].sort((a, b) => {
    const pageCmp = comparePageOrEntry(a.pageOrEntry, b.pageOrEntry);
    if (pageCmp !== 0) {
      return pageCmp;
    }
    if (a.normalizedBbox.y !== b.normalizedBbox.y) {
      return a.normalizedBbox.y - b.normalizedBbox.y;
    }
    if (a.normalizedBbox.x !== b.normalizedBbox.x) {
      return a.normalizedBbox.x - b.normalizedBbox.x;
    }
    return compareStrings(a.anchorId, b.anchorId);
  });
}

function buildCanonicalAnnotationEntry(
  entry: VisualAnnotationEntry,
): VisualAnnotationEntry {
  return {
    anchorId: entry.anchorId,
    pageOrEntry: entry.pageOrEntry,
    normalizedBbox: {
      x: entry.normalizedBbox.x,
      y: entry.normalizedBbox.y,
      width: entry.normalizedBbox.width,
      height: entry.normalizedBbox.height,
    },
    ...(entry.pageSha256 !== undefined ? { pageSha256: entry.pageSha256 } : {}),
    ...(entry.cropSha256 !== undefined ? { cropSha256: entry.cropSha256 } : {}),
    ...(entry.color !== undefined ? { color: entry.color } : {}),
    marginNote: entry.marginNote,
    machineOcrText: entry.machineOcrText,
    userCorrectedText: entry.userCorrectedText,
    ocrProvenance: entry.ocrProvenance,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

/**
 * Normalizes and validates a `VisualAnnotationInput` into a canonical
 * `VisualAnnotationEntry` with `[0..1]` clamped bounding box and honest
 * `ocrProvenance`.
 *
 * @param input Annotation input payload.
 * @param defaultNowIso Fallback ISO-8601 timestamp when `createdAt` or `updatedAt` is omitted.
 * @returns Canonical `VisualAnnotationEntry` with deterministic key ordering.
 * @throws {Error} If required identifiers or field types are invalid.
 */
export function normalizeVisualAnnotationEntry(
  input: VisualAnnotationInput,
  defaultNowIso: string = new Date().toISOString(),
): VisualAnnotationEntry {
  const anchorId = validateSafeAnchorId(input.anchorId);
  const pageOrEntry = normalizePageOrEntry(input.pageOrEntry);
  const normalizedBbox = clampVisualAnnotationBbox(input.normalizedBbox);
  const pageSha256 = normalizeOptionalSha256(input.pageSha256, "pageSha256");
  const cropSha256 = normalizeOptionalSha256(input.cropSha256, "cropSha256");
  const color = normalizeOptionalColor(input.color);
  const marginNote = normalizeOptionalText(input.marginNote, "marginNote");
  const machineOcrText = normalizeOptionalText(
    input.machineOcrText,
    "machineOcrText",
  );
  const userCorrectedText = normalizeOptionalText(
    input.userCorrectedText,
    "userCorrectedText",
  );
  const ocrProvenance = resolveOcrProvenance(machineOcrText, userCorrectedText);
  const createdAt = normalizeIsoTimestamp(
    input.createdAt,
    defaultNowIso,
    "createdAt",
  );
  const updatedAt = normalizeIsoTimestamp(
    input.updatedAt,
    createdAt,
    "updatedAt",
  );

  return buildCanonicalAnnotationEntry({
    anchorId,
    pageOrEntry,
    normalizedBbox,
    ...(pageSha256 !== undefined ? { pageSha256 } : {}),
    ...(cropSha256 !== undefined ? { cropSha256 } : {}),
    ...(color !== undefined ? { color } : {}),
    marginNote,
    machineOcrText,
    userCorrectedText,
    ocrProvenance,
    createdAt,
    updatedAt,
  });
}

/**
 * Validates and normalizes an untrusted parsed annotation sidecar payload into
 * a canonical `VisualAnnotationSidecar` with deterministic annotation order.
 *
 * @param raw Untrusted parsed sidecar value.
 * @returns Validated `VisualAnnotationSidecar`.
 * @throws {Error} If schema version, `docId`, duplicate `anchorId`s, or entries are invalid.
 */
export function normalizeVisualAnnotationSidecar(
  raw: unknown,
): VisualAnnotationSidecar {
  if (!isPlainRecord(raw)) {
    throw new Error("Visual annotation sidecar must be a JSON object.");
  }
  if (raw.schemaVersion !== VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported visual annotation sidecar schemaVersion: ${String(raw.schemaVersion)}.`,
    );
  }
  if (typeof raw.docId !== "string") {
    throw new Error('Visual annotation sidecar "docId" must be a string.');
  }
  const docId = validateSafeAnnotationDocId(raw.docId);

  if (!Array.isArray(raw.annotations)) {
    throw new Error(
      'Visual annotation sidecar "annotations" must be an array.',
    );
  }

  const seenAnchorIds = new Set<string>();
  const normalizedEntries: VisualAnnotationEntry[] = [];
  const rawAnnotations: readonly unknown[] = raw.annotations;
  for (let i = 0; i < rawAnnotations.length; i += 1) {
    const item = rawAnnotations[i];
    if (!isPlainRecord(item)) {
      throw new Error(`annotations[${i}] must be a JSON object.`);
    }
    const entry = normalizeVisualAnnotationEntry(
      item as unknown as VisualAnnotationInput,
    );
    if (seenAnchorIds.has(entry.anchorId)) {
      throw new Error(
        `Duplicate anchorId "${entry.anchorId}" in sidecar for "${docId}".`,
      );
    }
    seenAnchorIds.add(entry.anchorId);
    normalizedEntries.push(entry);
  }

  return {
    schemaVersion: VISUAL_ANNOTATION_SIDECAR_SCHEMA_VERSION,
    docId,
    annotations: sortVisualAnnotationsDeterministically(normalizedEntries),
  };
}

/**
 * Parses and validates a JSONC visual annotation sidecar string in `O(N)` time.
 *
 * @param raw Raw JSONC sidecar file content.
 * @returns Validated canonical `VisualAnnotationSidecar`.
 * @throws {Error} If JSONC syntax or sidecar schema validation fails.
 */
export function parseVisualAnnotationSidecarJsonc(
  raw: string,
): VisualAnnotationSidecar {
  const parsed = parseVaultManifestJsonc(raw);
  return normalizeVisualAnnotationSidecar(parsed);
}

/**
 * Formats a `VisualAnnotationSidecar` into line-diffable JSONC with
 * deterministic top-level and per-entry key ordering.
 *
 * @param sidecar Sidecar payload to serialize.
 * @param headerComment Optional single-line `//` header comment.
 * @returns Deterministic formatted JSONC text ending with `\n`.
 * @throws {Error} If `sidecar` fails schema or entry validation.
 */
export function formatVisualAnnotationSidecarJsonc(
  sidecar: VisualAnnotationSidecar,
  headerComment: string = DEFAULT_SIDECAR_HEADER_COMMENT,
): string {
  const normalized = normalizeVisualAnnotationSidecar(sidecar);
  const canonicalPayload: VisualAnnotationSidecar = {
    schemaVersion: normalized.schemaVersion,
    docId: normalized.docId,
    annotations: normalized.annotations.map(buildCanonicalAnnotationEntry),
  };
  const body = JSON.stringify(canonicalPayload, null, 2);
  const cleanComment = headerComment.trim();
  if (cleanComment.length === 0) {
    return `${body}\n`;
  }
  const commentLine = cleanComment.startsWith("//")
    ? cleanComment
    : `// ${cleanComment}`;
  return `${commentLine}\n${body}\n`;
}

/**
 * Applies a machine OCR result to an existing annotation entry, updating ONLY
 * `machineOcrText` (and optional `cropSha256` / `updatedAt`) without ever
 * clobbering a non-empty `userCorrectedText`.
 *
 * @param existing Existing canonical annotation entry.
 * @param update Machine OCR text and optional crop SHA-256 / timestamp.
 * @returns Updated `VisualAnnotationEntry` preserving `userCorrectedText`.
 * @throws {Error} If `machineOcrText`, `cropSha256`, or `updatedAt` fails validation.
 */
export function applyMachineOcrResult(
  existing: VisualAnnotationEntry,
  update: {
    readonly machineOcrText: string;
    readonly cropSha256?: string;
    readonly updatedAt?: string;
  },
): VisualAnnotationEntry {
  const nextMachineOcrText = normalizeOptionalText(
    update.machineOcrText,
    "machineOcrText",
  );
  const nextCropSha256 =
    update.cropSha256 !== undefined
      ? normalizeOptionalSha256(update.cropSha256, "cropSha256")
      : existing.cropSha256;
  const nextUpdatedAt = normalizeIsoTimestamp(
    update.updatedAt,
    new Date().toISOString(),
    "updatedAt",
  );

  return buildCanonicalAnnotationEntry({
    ...existing,
    ...(nextCropSha256 !== undefined ? { cropSha256: nextCropSha256 } : {}),
    machineOcrText: nextMachineOcrText,
    userCorrectedText: existing.userCorrectedText,
    ocrProvenance: resolveOcrProvenance(
      nextMachineOcrText,
      existing.userCorrectedText,
    ),
    updatedAt: nextUpdatedAt,
  });
}

/**
 * Applies a user OCR verification or correction to an existing annotation
 * entry, updating ONLY `userCorrectedText`, `ocrProvenance`, and `updatedAt`
 * while preserving raw `machineOcrText`.
 *
 * @param existing Existing canonical annotation entry.
 * @param update Corrected OCR text and optional timestamp.
 * @returns Updated `VisualAnnotationEntry` with honest `ocrProvenance`.
 * @throws {Error} If `userCorrectedText` or `updatedAt` fails validation.
 */
export function applyUserOcrCorrection(
  existing: VisualAnnotationEntry,
  update: {
    readonly userCorrectedText: string;
    readonly updatedAt?: string;
  },
): VisualAnnotationEntry {
  const nextUserCorrectedText = normalizeOptionalText(
    update.userCorrectedText,
    "userCorrectedText",
  );
  const nextUpdatedAt = normalizeIsoTimestamp(
    update.updatedAt,
    new Date().toISOString(),
    "updatedAt",
  );

  return buildCanonicalAnnotationEntry({
    ...existing,
    userCorrectedText: nextUserCorrectedText,
    ocrProvenance: resolveOcrProvenance(
      existing.machineOcrText,
      nextUserCorrectedText,
    ),
    updatedAt: nextUpdatedAt,
  });
}

/**
 * Builds a deterministic `kveria://anchor/<doc_id>?page=...&bbox=...` visual
 * citation link with clamped `[0..1]` coordinates.
 *
 * @param input Target document ID, page/entry, normalized bounding box, and optional anchor ID.
 * @returns Canonical `kveria://anchor/...` URI string.
 * @throws {Error} If `docId`, `pageOrEntry`, `anchorId`, or `normalizedBbox` is invalid.
 */
export function buildKveriaAnchorUri(input: BuildKveriaAnchorUriInput): string {
  const docId = validateSafeAnnotationDocId(input.docId);
  const pageOrEntry = normalizePageOrEntry(input.pageOrEntry);
  const bbox = clampVisualAnnotationBbox(input.normalizedBbox);
  const anchorId =
    input.anchorId !== undefined
      ? validateSafeAnchorId(input.anchorId)
      : undefined;

  const base = `${KVERIA_ANCHOR_PREFIX}${encodeURIComponent(docId)}?page=${encodeURIComponent(pageOrEntry)}&bbox=${bbox.x},${bbox.y},${bbox.width},${bbox.height}`;
  return anchorId !== undefined
    ? `${base}&anchor=${encodeURIComponent(anchorId)}`
    : base;
}

function decodeUriPartSafe(raw: string, label: string): string {
  try {
    return decodeURIComponent(raw);
  } catch (error: unknown) {
    throw new Error(`Malformed percent-encoding in ${label}.`, {
      cause: error,
    });
  }
}

/**
 * Parses and validates a `kveria://anchor/<doc_id>?page=...&bbox=...` visual
 * citation URI in `O(N)` time without backtracking regexes.
 *
 * @param rawUri Candidate `kveria://anchor/...` URI string.
 * @returns Validated `KveriaAnchorUri` descriptor.
 * @throws {Error} If scheme, `docId`, `page`, `bbox`, or coordinate bounds are invalid.
 */
export function parseKveriaAnchorUri(rawUri: string): KveriaAnchorUri {
  if (
    typeof rawUri !== "string" ||
    rawUri.length === 0 ||
    rawUri.length > MAX_KVERIA_ANCHOR_URI_LENGTH ||
    hasControlCharsOrNul(rawUri)
  ) {
    throw new Error("kveria://anchor URI must be a bounded valid string.");
  }

  const trimmed = rawUri.trim();
  if (!trimmed.startsWith(KVERIA_ANCHOR_PREFIX)) {
    throw new Error(
      `Invalid anchor URI scheme: expected prefix "${KVERIA_ANCHOR_PREFIX}".`,
    );
  }
  if (trimmed.includes("#")) {
    throw new Error("kveria://anchor URI must not contain a fragment '#'.");
  }

  const remainder = trimmed.slice(KVERIA_ANCHOR_PREFIX.length);
  const queryStart = remainder.indexOf("?");
  if (queryStart === -1) {
    throw new Error(
      "kveria://anchor URI must include query parameters (?page=...&bbox=...).",
    );
  }

  const rawDocIdSegment = remainder.slice(0, queryStart);
  const rawQuery = remainder.slice(queryStart + 1);
  if (rawDocIdSegment.length === 0 || rawQuery.length === 0) {
    throw new Error(
      "kveria://anchor URI requires non-empty docId and query parameters.",
    );
  }

  const docId = validateSafeAnnotationDocId(
    decodeUriPartSafe(rawDocIdSegment, "docId"),
  );

  let rawPage: string | undefined;
  let rawBbox: string | undefined;
  let rawAnchor: string | undefined;

  const pairs = rawQuery.split("&");
  for (const pair of pairs) {
    if (pair.length === 0) {
      continue;
    }
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) {
      throw new Error(`Malformed query parameter "${pair}" in anchor URI.`);
    }
    const key = decodeUriPartSafe(pair.slice(0, eqIndex), "query key");
    const value = decodeUriPartSafe(pair.slice(eqIndex + 1), `query "${key}"`);
    if (key === "page") {
      if (rawPage !== undefined) {
        throw new Error(
          'kveria://anchor URI contains duplicate "page" parameter.',
        );
      }
      rawPage = value;
    } else if (key === "bbox") {
      if (rawBbox !== undefined) {
        throw new Error(
          'kveria://anchor URI contains duplicate "bbox" parameter.',
        );
      }
      rawBbox = value;
    } else if (key === "anchor") {
      if (rawAnchor !== undefined) {
        throw new Error(
          'kveria://anchor URI contains duplicate "anchor" parameter.',
        );
      }
      rawAnchor = value;
    }
  }

  if (rawPage === undefined) {
    throw new Error(
      'kveria://anchor URI is missing required "page" parameter.',
    );
  }
  if (rawBbox === undefined) {
    throw new Error(
      'kveria://anchor URI is missing required "bbox" parameter.',
    );
  }

  const pageOrEntry = normalizePageOrEntry(rawPage);
  const bboxParts = rawBbox.split(",");
  if (bboxParts.length !== 4) {
    throw new Error(
      `kveria://anchor bbox must contain exactly 4 comma-separated numbers; received "${rawBbox}".`,
    );
  }

  const nums: number[] = [];
  for (const part of bboxParts) {
    if (!STRICT_DECIMAL_RE.test(part)) {
      throw new Error(
        `Invalid numeric bbox coordinate "${part}" in anchor URI.`,
      );
    }
    nums.push(Number(part));
  }

  const normalizedBbox: VisualAnnotationBbox = {
    x: nums[0]!,
    y: nums[1]!,
    width: nums[2]!,
    height: nums[3]!,
  };
  if (!validateVisualAnnotationBbox(normalizedBbox)) {
    throw new Error(
      `kveria://anchor bbox coordinates are outside [0..1] bounds: "${rawBbox}".`,
    );
  }

  const anchorId =
    rawAnchor !== undefined && rawAnchor.length > 0
      ? validateSafeAnchorId(rawAnchor)
      : undefined;

  return {
    docId,
    pageOrEntry,
    normalizedBbox,
    ...(anchorId !== undefined ? { anchorId } : {}),
  };
}

/**
 * Generates a deterministic Companion Markdown (`.md`) summary for a
 * document's portable visual annotations, including `kveria://anchor/...`
 * citation links, margin notes, and layered OCR output.
 *
 * @param sidecar Portable visual annotation sidecar to format.
 * @param options Optional title, source path, and OCR inclusion flags.
 * @returns Deterministic GitHub-flavored Markdown string ending with `\n`.
 */
export function formatAnnotationsAsCompanionMarkdown(
  sidecar: VisualAnnotationSidecar,
  options: CompanionMarkdownOptions = {},
): string {
  const normalized = normalizeVisualAnnotationSidecar(sidecar);
  const headingTitle =
    options.title !== undefined && options.title.trim().length > 0
      ? options.title.trim()
      : `${normalized.docId} Visual Annotations`;

  const lines: string[] = [
    `# ${headingTitle}`,
    "",
    `- **Document ID**: \`${normalized.docId}\``,
  ];

  if (
    options.sourcePath !== undefined &&
    options.sourcePath.trim().length > 0
  ) {
    lines.push(`- **Source**: \`${options.sourcePath.trim()}\``);
  }
  lines.push(`- **Annotations**: ${normalized.annotations.length}`);
  lines.push("");

  if (normalized.annotations.length === 0) {
    lines.push("No visual annotations recorded.");
    lines.push("");
    return lines.join("\n");
  }

  for (const entry of normalized.annotations) {
    const uri = buildKveriaAnchorUri({
      docId: normalized.docId,
      pageOrEntry: entry.pageOrEntry,
      normalizedBbox: entry.normalizedBbox,
      anchorId: entry.anchorId,
    });
    const { x, y, width, height } = entry.normalizedBbox;

    lines.push(`## [${entry.pageOrEntry}] ${entry.anchorId}`);
    lines.push("");
    lines.push(`- **Citation**: [Open visual anchor](${uri})`);
    lines.push(
      `- **Region**: \`x=${x}, y=${y}, width=${width}, height=${height}\``,
    );
    lines.push(`- **OCR Provenance**: \`${entry.ocrProvenance}\``);
    if (entry.color !== undefined) {
      lines.push(`- **Color**: \`${entry.color}\``);
    }
    if (entry.pageSha256 !== undefined) {
      lines.push(`- **Page SHA-256**: \`${entry.pageSha256}\``);
    }
    if (entry.cropSha256 !== undefined) {
      lines.push(`- **Crop SHA-256**: \`${entry.cropSha256}\``);
    }
    lines.push(`- **Updated**: \`${entry.updatedAt}\``);

    if (entry.marginNote.trim().length > 0) {
      lines.push("");
      lines.push("### Margin Note");
      lines.push("");
      lines.push(entry.marginNote);
    }

    if (entry.ocrProvenance === "user-verified-ocr") {
      lines.push("");
      lines.push("### Verified OCR Text");
      lines.push("");
      lines.push(entry.userCorrectedText);
      if (
        options.includeMachineOcrWhenVerified === true &&
        entry.machineOcrText.trim().length > 0
      ) {
        lines.push("");
        lines.push("### Machine OCR Text (Raw)");
        lines.push("");
        lines.push(entry.machineOcrText);
      }
    } else if (entry.ocrProvenance === "machine-ocr") {
      lines.push("");
      lines.push("### Machine OCR Text");
      lines.push("");
      lines.push(entry.machineOcrText);
    }

    lines.push("");
  }

  return lines.join("\n");
}
