import type { LocaleId } from "@kveria/core";
import { getWorkbenchTranslations } from "./i18n.ts";

/** Known machine-readable error codes mapped to calm localized messages. */
export type KnownUserErrorCode =
  | "SOURCE_NOT_FOUND"
  | "SOURCE_READ_ONLY"
  | "VAULT_NOT_FOUND"
  | "PLUGIN_BUNDLE_INVALID"
  | "CAPABILITY_DENIED"
  | "RATE_LIMITED"
  | "OFFLINE"
  | "SAVE_CONFLICT";

const KNOWN_ERROR_CODES: readonly KnownUserErrorCode[] = [
  "SOURCE_NOT_FOUND",
  "SOURCE_READ_ONLY",
  "VAULT_NOT_FOUND",
  "PLUGIN_BUNDLE_INVALID",
  "CAPABILITY_DENIED",
  "RATE_LIMITED",
  "OFFLINE",
  "SAVE_CONFLICT",
] as const;

/**
 * Removes standalone JavaScript stack-frame lines while preserving line breaks
 * and surrounding message content in linear time.
 *
 * @param input Raw error message text.
 * @returns Text with matching stack-frame lines emptied.
 */
function stripStackFrameLines(input: string): string {
  const parts = input.split(/(\r\n|\n|\r)/);
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i] ?? "";
    let index = 0;
    while (
      index < line.length &&
      (line[index] === " " || line[index] === "\t")
    ) {
      index += 1;
    }
    if (!line.startsWith("at", index)) {
      continue;
    }
    index += 2;
    if (index >= line.length || (line[index] !== " " && line[index] !== "\t")) {
      continue;
    }
    while (
      index < line.length &&
      (line[index] === " " || line[index] === "\t")
    ) {
      index += 1;
    }
    parts[i] = "";
  }
  return parts.join("");
}

const JS_INLINE_STACK_RE =
  /\bat\s+(?:(?:async|new)\s+)*[A-Za-z0-9_$.<>[\]]+\s*\([^)]*\)/g;
const FILE_URL_RE = /file:\/\/\/[^\s"'`<>)]+/gi;
const UNIX_HOST_PATH_RE =
  /(?:^|[\s("'`=:])(\/(?:Users|home|srv|var|etc|tmp|opt|mnt|root|private|Volumes|usr|nix|run|Applications|Library)(?:\/[^\s"'`:;,<>()[\]]*)?)/g;
const WINDOWS_HOST_PATH_RE =
  /[A-Za-z]:\\(?:[^\s"'`:;,<>()[\]]+\\)*[^\s"'`:;,<>()[\]]*/g;
const UNC_HOST_PATH_RE = /\\\\[^\s"'`:;,<>()[\]]+(?:\\[^\s"'`:;,<>()[\]]+)*/g;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const SECRET_PREFIX_TOKEN_RE =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|gho_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|AIza[0-9A-Za-z_-]{12,}|xox[baprs]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{12,})\b/g;
const CREDENTIAL_ASSIGNMENT_RE =
  /\b(api[_-]?key|token|secret|password|authorization)\s*([=:])\s*(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s,;]+)/gi;
const URL_USERINFO_RE = /(https?:\/\/)([^/\s:@]+:[^/\s@]+@)/gi;

function extractErrorCode(rawError: unknown): KnownUserErrorCode | null {
  if (rawError !== null && typeof rawError === "object") {
    const record = rawError as {
      readonly code?: unknown;
      readonly message?: unknown;
    };
    if (typeof record.code === "string") {
      const upperCode = record.code.trim().toUpperCase();
      for (const known of KNOWN_ERROR_CODES) {
        if (upperCode === known) {
          return known;
        }
      }
    }
  }
  const text = extractRawText(rawError);
  for (const known of KNOWN_ERROR_CODES) {
    if (text.includes(known)) {
      return known;
    }
  }
  return null;
}

function extractRawText(rawError: unknown): string {
  if (rawError === null || rawError === undefined) {
    return "";
  }
  if (typeof rawError === "string") {
    return rawError;
  }
  if (rawError instanceof Error) {
    return rawError.message;
  }
  if (typeof rawError === "object") {
    const maybeMessage = (rawError as { readonly message?: unknown }).message;
    if (typeof maybeMessage === "string") {
      return maybeMessage;
    }
    return "";
  }
  if (
    typeof rawError === "number" ||
    typeof rawError === "boolean" ||
    typeof rawError === "bigint" ||
    typeof rawError === "symbol"
  ) {
    return String(rawError);
  }
  return "";
}

function mapKnownCodeToMessage(
  code: KnownUserErrorCode,
  locale: LocaleId,
): string {
  const t = getWorkbenchTranslations(locale);
  switch (code) {
    case "SOURCE_NOT_FOUND":
      return t.errorCodeSourceNotFound;
    case "SOURCE_READ_ONLY":
      return t.errorCodeSourceReadOnly;
    case "VAULT_NOT_FOUND":
      return t.errorCodeVaultNotFound;
    case "PLUGIN_BUNDLE_INVALID":
      return t.errorCodePluginBundleInvalid;
    case "CAPABILITY_DENIED":
      return t.errorCodeCapabilityDenied;
    case "RATE_LIMITED":
      return t.errorCodeRateLimited;
    case "OFFLINE":
      return t.errorCodeOffline;
    case "SAVE_CONFLICT":
      return t.errorCodeSaveConflict;
  }
}

/**
 * Sanitizes an arbitrary runtime or IPC error into a calm, localized message
 * safe for UI rendering. Known error codes map directly to localized copy, while
 * any fallback message is stripped of JavaScript stack frames (`at ...`), Unix or
 * Windows host paths, and credentials/bearer tokens/API keys.
 *
 * @param rawError Raw thrown error, IPC error object, or diagnostic string.
 * @param locale Active UI locale identifier.
 * @returns Calm user-facing error message with zero stack traces or secrets.
 */
export function sanitizeUserErrorMessage(
  rawError: unknown,
  locale: LocaleId,
): string {
  const t = getWorkbenchTranslations(locale);
  const knownCode = extractErrorCode(rawError);
  if (knownCode !== null) {
    return mapKnownCodeToMessage(knownCode, locale);
  }

  let cleaned = extractRawText(rawError);
  if (cleaned.trim().length === 0) {
    return t.errorFallbackGeneric;
  }

  cleaned = stripStackFrameLines(cleaned);
  cleaned = cleaned
    .replace(JS_INLINE_STACK_RE, "")
    .replace(FILE_URL_RE, "[redacted-path]")
    .replace(WINDOWS_HOST_PATH_RE, "[redacted-path]")
    .replace(UNC_HOST_PATH_RE, "[redacted-path]")
    .replace(UNIX_HOST_PATH_RE, (full, pathPart: string) =>
      full.replace(pathPart, "[redacted-path]"),
    )
    .replace(URL_USERINFO_RE, "$1[redacted]@")
    .replace(BEARER_TOKEN_RE, "Bearer [redacted]")
    .replace(SECRET_PREFIX_TOKEN_RE, "[redacted-token]")
    .replace(
      CREDENTIAL_ASSIGNMENT_RE,
      (_m, key: string, sep: string) => `${key}${sep}[redacted]`,
    );

  cleaned = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^error:?$/i.test(line))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length === 0 || /^[[\]\s.,:;!?-]+$/.test(cleaned)) {
    return t.errorFallbackGeneric;
  }

  if (cleaned.length > 240) {
    return `${cleaned.slice(0, 237)}...`;
  }
  return cleaned;
}
