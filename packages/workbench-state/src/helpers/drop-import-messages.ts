import type { LocaleId } from "@kveria/core";
import type { VaultImportDroppedItemErrorUi } from "../types.ts";
import { getWorkbenchTranslations } from "./i18n.ts";

/**
 * Builds a localized success summary for imported files and attached folders.
 *
 * @param locale Active UI locale.
 * @param importedCount Number of regular files copied into the Vault.
 * @param attachedCount Number of folders attached as SourceRefs.
 * @returns Localized summary or `null` when nothing succeeded.
 */
export function buildDropImportSuccessMessage(
  locale: LocaleId,
  importedCount: number,
  attachedCount: number,
): string | null {
  if (importedCount <= 0 && attachedCount <= 0) {
    return null;
  }
  const t = getWorkbenchTranslations(locale);
  if (importedCount > 0 && attachedCount > 0) {
    return t.dropImportSuccessMixed
      .replace("{files}", String(importedCount))
      .replace("{folders}", String(attachedCount));
  }
  if (importedCount > 0) {
    return t.dropImportSuccessFiles.replace("{count}", String(importedCount));
  }
  return t.dropImportSuccessFolders.replace("{count}", String(attachedCount));
}

function messageForDropImportErrorCode(code: string, locale: LocaleId): string {
  const t = getWorkbenchTranslations(locale);
  switch (code) {
    case "INVALID_PATH":
      return t.dropImportErrorInvalid;
    case "NOT_FOUND":
    case "UNREADABLE":
      return t.dropImportErrorNotFound;
    case "UNSUPPORTED_TYPE":
      return t.dropImportErrorUnsupported;
    case "FILE_TOO_LARGE":
    case "LIMIT_EXCEEDED":
      return t.dropImportErrorTooLarge;
    case "READ_ONLY":
    case "SOURCE_READ_ONLY":
      return t.dropImportErrorReadOnly;
    case "VAULT_NOT_FOUND":
      return t.dropImportErrorNoVault;
    case "VAULT_SCOPE_VIOLATION":
    case "INVALID_PAYLOAD":
      return t.dropImportErrorInvalid;
    default:
      return t.dropImportErrorFallback;
  }
}

/**
 * Summarizes per-item import failures into unique localized messages.
 *
 * @param locale Active UI locale.
 * @param errors Structured per-item errors.
 * @returns Localized error summary or `null` when there are no errors.
 */
export function summarizeDropImportErrors(
  locale: LocaleId,
  errors: readonly VaultImportDroppedItemErrorUi[],
): string | null {
  if (errors.length === 0) {
    return null;
  }
  const seen = new Set<string>();
  const messages: string[] = [];
  for (const error of errors) {
    const message = messageForDropImportErrorCode(error.code, locale);
    if (!seen.has(message)) {
      seen.add(message);
      messages.push(message);
    }
  }
  return messages.join(" ");
}

/**
 * Maps an IPC/preload import rejection into a calm localized error message.
 *
 * @param error Raw thrown error from the bridge.
 * @param locale Active UI locale.
 * @returns Localized error message.
 */
export function localizeDropImportBridgeError(
  error: unknown,
  locale: LocaleId,
): string {
  const t = getWorkbenchTranslations(locale);
  const code =
    typeof error === "object" &&
    error !== null &&
    typeof (error as { readonly code?: unknown }).code === "string"
      ? (error as { readonly code: string }).code
      : "";
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const combined = `${code} ${message}`;
  if (combined.includes("SOURCE_READ_ONLY")) {
    return t.dropImportErrorReadOnly;
  }
  if (combined.includes("VAULT_NOT_FOUND")) {
    return t.dropImportErrorNoVault;
  }
  if (
    combined.includes("FILE_TOO_LARGE") ||
    combined.includes("LIMIT_EXCEEDED")
  ) {
    return t.dropImportErrorTooLarge;
  }
  if (
    combined.includes("INVALID_PAYLOAD") ||
    combined.includes("VAULT_SCOPE_VIOLATION")
  ) {
    return t.dropImportErrorInvalid;
  }
  if (combined.includes("UNSUPPORTED_TYPE")) {
    return t.dropImportErrorUnsupported;
  }
  return t.dropImportErrorFallback;
}
