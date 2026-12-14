import { normalizeVaultRelativePath } from "./path-utils.ts";

/** Maximum permitted attachment binary payload size (25 MiB). */
export const MAX_ATTACHMENT_BINARY_BYTES = 25 * 1024 * 1024;

/** Strict allowlist mapping safe attachment file extensions to MIME types (matching `media-protocol.ts`). */
export const SAFE_ATTACHMENT_MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
} as const;

/** Union of all safe attachment MIME types. */
export type SafeAttachmentMimeType =
  (typeof SAFE_ATTACHMENT_MIME_TYPES)[keyof typeof SAFE_ATTACHMENT_MIME_TYPES];

/** Canonical file extension (without leading dot) for each safe attachment MIME type. */
export const SAFE_ATTACHMENT_MIME_TO_EXT: Readonly<
  Record<SafeAttachmentMimeType, string>
> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
};

/** Set of lowercase file extensions (with leading dot) recognized as attachments. */
export const SAFE_ATTACHMENT_EXTENSIONS: ReadonlySet<string> = new Set(
  Object.keys(SAFE_ATTACHMENT_MIME_TYPES),
);

/** Parsed components of a portable `kveria-media://<vaultId>/<sourceId>/<relativePath>` URL. */
export interface ParsedKveriaMediaUrl {
  readonly vaultId: string;
  readonly sourceId: string;
  readonly relativePath: string;
  readonly relativeSegments: readonly string[];
}

/** Single unreferenced attachment file descriptor returned by `findUnusedVaultAttachments`. */
export interface UnusedVaultAttachmentItem {
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly filePath: string;
  readonly byteSize: number;
  readonly mediaKind: "image" | "pdf" | "comic" | "other";
  readonly sourceAccess: "read-write" | "read-only";
}

/** Non-destructive report returned by `findUnusedVaultAttachments`. */
export interface FindUnusedVaultAttachmentsResult {
  readonly vaultId: string;
  readonly unusedAttachments: readonly UnusedVaultAttachmentItem[];
  readonly scannedAttachmentCount: number;
  readonly scannedNoteCount: number;
  readonly totalReclaimableBytes: number;
  readonly offlineSourceIds: readonly string[];
}

/** Input options for deterministic attachment filename construction. */
export interface BuildAttachmentFilenameInput {
  readonly sha256Hex: string;
  readonly extension: string;
  readonly fileName?: string;
  readonly isClipboardPaste?: boolean;
  readonly now?: Date | string;
}

const VAULT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SOURCE_REF_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const GENERIC_CLIPBOARD_NAMES = new Set([
  "image",
  "blob",
  "clipboard",
  "pasted-image",
  "screenshot",
]);
const SAFE_RASTER_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=]+$/i;
const URI_SCHEME_PREFIX_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

function hasControlCharsOrNul(raw: string): boolean {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Formats a `Date` or ISO timestamp string into UTC `YYYYMMDD-HHmmss` for
 * deterministic pasted attachment filenames.
 *
 * @param now Optional `Date` or ISO-8601 timestamp string (defaults to current time).
 * @returns UTC `YYYYMMDD-HHmmss` timestamp string.
 */
export function formatUtcAttachmentTimestamp(now?: Date | string): string {
  const date =
    now instanceof Date
      ? now
      : typeof now === "string"
        ? new Date(now)
        : new Date();
  const valid = Number.isNaN(date.getTime()) ? new Date(0) : date;
  const year = valid.getUTCFullYear();
  const month = pad2(valid.getUTCMonth() + 1);
  const day = pad2(valid.getUTCDate());
  const hour = pad2(valid.getUTCHours());
  const minute = pad2(valid.getUTCMinutes());
  const second = pad2(valid.getUTCSeconds());
  return `${year}${month}${day}-${hour}${minute}${second}`;
}

/**
 * Looks up a safe attachment MIME type from a filename or extension.
 *
 * @param fileNameOrExt Filename or `.ext` string.
 * @returns Canonical safe MIME type or `null` if disallowed.
 */
export function lookupAttachmentMimeType(
  fileNameOrExt: string,
): SafeAttachmentMimeType | null {
  const clean = fileNameOrExt.trim().toLowerCase();
  const dotIdx = clean.lastIndexOf(".");
  const ext =
    dotIdx === -1
      ? clean.startsWith(".")
        ? clean
        : `.${clean}`
      : clean.slice(dotIdx);
  if (Object.hasOwn(SAFE_ATTACHMENT_MIME_TYPES, ext)) {
    return SAFE_ATTACHMENT_MIME_TYPES[
      ext as keyof typeof SAFE_ATTACHMENT_MIME_TYPES
    ];
  }
  return null;
}

/**
 * Checks whether `mimeType` is in the strict attachment MIME allowlist.
 *
 * @param mimeType Candidate MIME type string.
 * @returns `true` if `mimeType` is an allowed safe attachment MIME type.
 */
export function isSupportedAttachmentMimeType(
  mimeType: string,
): mimeType is SafeAttachmentMimeType {
  const normalized = normalizeMimeType(mimeType);
  return Object.hasOwn(SAFE_ATTACHMENT_MIME_TO_EXT, normalized);
}

function normalizeMimeType(rawMime: string): string {
  const semi = rawMime.indexOf(";");
  const base = semi === -1 ? rawMime : rawMime.slice(0, semi);
  const lower = base.trim().toLowerCase();
  if (lower === "image/jpg") {
    return "image/jpeg";
  }
  return lower;
}

/**
 * Resolves the canonical lowercase attachment extension (without leading dot)
 * and verified safe MIME type from an optional `mimeType` and `fileName`.
 *
 * @param mimeType Optional MIME type reported by browser clipboard/drop.
 * @param fileName Optional original filename.
 * @returns Verified `{ mimeType, extension }` or `null` when unsupported/mismatched.
 */
export function resolveSafeAttachmentType(
  mimeType?: string,
  fileName?: string,
): {
  readonly mimeType: SafeAttachmentMimeType;
  readonly extension: string;
} | null {
  const cleanMime =
    typeof mimeType === "string" && mimeType.trim().length > 0
      ? normalizeMimeType(mimeType)
      : undefined;
  const fromName =
    typeof fileName === "string" && fileName.trim().length > 0
      ? lookupAttachmentMimeType(fileName)
      : null;

  if (cleanMime !== undefined) {
    if (!isSupportedAttachmentMimeType(cleanMime)) {
      return null;
    }
    if (fromName !== null && fromName !== cleanMime) {
      return null;
    }
    const rawExt =
      typeof fileName === "string"
        ? extractLowerExtensionNoDot(fileName)
        : undefined;
    const canonicalExt =
      rawExt !== undefined &&
      lookupAttachmentMimeType(`.${rawExt}`) === cleanMime
        ? rawExt
        : SAFE_ATTACHMENT_MIME_TO_EXT[cleanMime];
    return { mimeType: cleanMime, extension: canonicalExt };
  }

  if (fromName !== null) {
    const rawExt = extractLowerExtensionNoDot(fileName ?? "");
    return {
      mimeType: fromName,
      extension: rawExt ?? SAFE_ATTACHMENT_MIME_TO_EXT[fromName],
    };
  }

  return null;
}

function extractLowerExtensionNoDot(fileName: string): string | undefined {
  const base = fileName.trim().split(/[\\/]/).pop() ?? "";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) {
    return undefined;
  }
  return base.slice(dotIdx + 1).toLowerCase();
}

/**
 * Sanitizes a user-supplied filename into a portable cross-OS stem without
 * path separators, traversal segments, control bytes, or reserved characters.
 *
 * @param rawFileName Raw filename or stem.
 * @returns Sanitized non-empty stem (falls back to `"attachment"`).
 */
export function sanitizeAttachmentStem(rawFileName: string): string {
  const base = rawFileName.trim().split(/[\\/]/).pop() ?? "";
  const dotIdx = base.lastIndexOf(".");
  const rawStem = dotIdx >= 0 ? base.slice(0, dotIdx) : base;
  const normalized = rawStem.normalize("NFC");
  const cleaned = normalized
    .replaceAll("..", "-")
    .replace(/[^a-zA-Z0-9\u00A0-\uFFFF._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/\.+$/g, "");
  if (cleaned.length === 0 || cleaned === "." || cleaned === "..") {
    return "attachment";
  }
  return cleaned.slice(0, 96);
}

/**
 * Builds primary and hash-suffixed candidate filenames according to Option 3A:
 * - Clipboard / unnamed images -> `img-YYYYMMDD-HHmmss-<hash6>.<ext>`
 * - Named dropped files -> `<stem>.<ext>` primary, `<stem>-<hash6>.<ext>` on hash collision
 *
 * @param input Hash digest, extension, optional filename, paste flag, and clock.
 * @returns Primary candidate filename and hash-disambiguated fallback filename.
 */
export function buildAttachmentCandidateFilenames(
  input: BuildAttachmentFilenameInput,
): {
  readonly primaryFileName: string;
  readonly hashedFallbackFileName: string;
  readonly isGeneratedTimestampName: boolean;
} {
  const hash6 = input.sha256Hex.slice(0, 6).toLowerCase();
  const ext = input.extension.replace(/^\.+/, "").toLowerCase();
  const stemFromName =
    input.fileName !== undefined ? sanitizeAttachmentStem(input.fileName) : "";
  const isGenericName =
    input.fileName === undefined ||
    input.fileName.trim().length === 0 ||
    (input.isClipboardPaste === true &&
      GENERIC_CLIPBOARD_NAMES.has(stemFromName.toLowerCase()));

  if (isGenericName) {
    const stamp = formatUtcAttachmentTimestamp(input.now);
    const generated = `img-${stamp}-${hash6}.${ext}`;
    return {
      primaryFileName: generated,
      hashedFallbackFileName: generated,
      isGeneratedTimestampName: true,
    };
  }

  return {
    primaryFileName: `${stemFromName}.${ext}`,
    hashedFallbackFileName: `${stemFromName}-${hash6}.${ext}`,
    isGeneratedTimestampName: false,
  };
}

/**
 * Builds a portable `SourceRef.id`-scoped `kveria-media://` URL without any
 * host filesystem paths.
 *
 * @param vaultId Target Vault identifier.
 * @param sourceId Target `SourceRef` identifier.
 * @param relativePath Normalized POSIX relative path inside `sourceId`.
 * @returns Canonical `kveria-media://<vaultId>/<sourceId>/<relativePath>` URL.
 * @throws {Error} If identifiers or relative path are invalid.
 */
export function buildKveriaMediaUrl(
  vaultId: string,
  sourceId: string,
  relativePath: string,
): string {
  if (!VAULT_ID_RE.test(vaultId)) {
    throw new Error(`Invalid vaultId for kveria-media URL: "${vaultId}".`);
  }
  if (!SOURCE_REF_ID_RE.test(sourceId)) {
    throw new Error(`Invalid sourceId for kveria-media URL: "${sourceId}".`);
  }
  const normalizedRel = normalizeVaultRelativePath(relativePath, {
    allowRootDot: false,
  });
  const encoded = normalizedRel
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `kveria-media://${vaultId}/${sourceId}/${encoded}`;
}

/**
 * Parses a portable `kveria-media://<vaultId>/<sourceId>/<relativePath>` URL,
 * rejecting traversal segments, backslashes, and malformed encodings.
 *
 * @param rawUrl Candidate `kveria-media://` URL string.
 * @returns Parsed `ParsedKveriaMediaUrl` or `null` if invalid or not `kveria-media://`.
 */
export function parseKveriaMediaUrl(
  rawUrl: string,
): ParsedKveriaMediaUrl | null {
  if (
    typeof rawUrl !== "string" ||
    hasControlCharsOrNul(rawUrl) ||
    rawUrl.includes("\\")
  ) {
    return null;
  }
  const trimmed = rawUrl.trim();
  const prefix = "kveria-media://";
  if (!trimmed.toLowerCase().startsWith(prefix)) {
    return null;
  }
  let remainder = trimmed.slice(prefix.length);
  const queryIdx = remainder.indexOf("?");
  const hashIdx = remainder.indexOf("#");
  let cutIdx = remainder.length;
  if (queryIdx !== -1 && queryIdx < cutIdx) {
    cutIdx = queryIdx;
  }
  if (hashIdx !== -1 && hashIdx < cutIdx) {
    cutIdx = hashIdx;
  }
  remainder = remainder.slice(0, cutIdx);
  const parts = remainder.split("/");
  if (parts.length < 3) {
    return null;
  }
  const vaultId = parts[0] ?? "";
  const sourceId = parts[1] ?? "";
  if (!VAULT_ID_RE.test(vaultId) || !SOURCE_REF_ID_RE.test(sourceId)) {
    return null;
  }
  const segments: string[] = [];
  for (let i = 2; i < parts.length; i += 1) {
    const rawSeg = parts[i] ?? "";
    if (rawSeg.length === 0) {
      return null;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      return null;
    }
    if (
      decoded.length === 0 ||
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      hasControlCharsOrNul(decoded)
    ) {
      return null;
    }
    segments.push(decoded.normalize("NFC"));
  }
  return {
    vaultId,
    sourceId,
    relativePath: segments.join("/"),
    relativeSegments: segments,
  };
}

function stripControlChars(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      if (code === 0x09 || code === 0x0a || code === 0x0d) {
        out += " ";
      }
      continue;
    }
    out += raw[i]!;
  }
  return out;
}

/**
 * Sanitizes Markdown image alt text by stripping control characters and
 * escaping square brackets so alt text cannot break `![alt](target)`.
 *
 * @param rawAlt Raw alt text or filename.
 * @returns Safe single-line Markdown alt label.
 */
export function sanitizeMarkdownAltText(rawAlt: string): string {
  const cleaned = stripControlChars(rawAlt)
    .replaceAll("[", "\\[")
    .replaceAll("]", "\\]")
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 180) : "image";
}

/**
 * Formats a portable Markdown embed or link for a saved attachment.
 *
 * @param input Alt text, link target (`./assets/...` or `kveria-media://...`), and media flag.
 * @returns Portable Markdown embed string (`![alt](target)`).
 */
export function formatAttachmentMarkdownLink(input: {
  readonly altText: string;
  readonly linkTarget: string;
}): string {
  const alt = sanitizeMarkdownAltText(input.altText);
  const target = input.linkTarget.trim();
  const needsAngleBrackets = /[\s()]/.test(target);
  const formattedTarget = needsAngleBrackets ? `<${target}>` : target;
  return `![${alt}](${formattedTarget})`;
}

/**
 * Checks whether an image `src` attribute is safe for inline preview rendering
 * inside `@kveria/editor` and Reading View, strictly rejecting `javascript:`,
 * `vbscript:`, `data:image/svg+xml`, `data:text/*`, `file://`, and remote HTTP(S)
 * URLs while permitting relative paths, `kveria-media://`, `blob:`, and safe
 * bounded raster `data:image/*;base64,...` URLs.
 *
 * @param rawSrc Candidate image `src` string.
 * @returns `true` if `rawSrc` is safe to assign to `<img src>`.
 */
export function isSafeEditorImageSrc(rawSrc: string): boolean {
  if (typeof rawSrc !== "string") {
    return false;
  }
  const trimmed = rawSrc.trim();
  if (
    trimmed.length === 0 ||
    hasControlCharsOrNul(trimmed) ||
    trimmed.includes("\\")
  ) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("kveria-media://")) {
    return parseKveriaMediaUrl(trimmed) !== null;
  }
  if (lower.startsWith("blob:")) {
    return !lower.includes("javascript:") && !lower.includes("<script");
  }
  if (lower.startsWith("data:")) {
    return SAFE_RASTER_DATA_IMAGE_RE.test(trimmed);
  }
  if (lower.startsWith("//")) {
    return false;
  }
  const schemeMatch = URI_SCHEME_PREFIX_RE.exec(trimmed);
  if (schemeMatch !== null) {
    return false;
  }
  return true;
}
