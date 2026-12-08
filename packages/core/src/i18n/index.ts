import { EN_CATALOG, type LocaleId, type TranslationCatalog } from "./en.ts";
import { ZH_CN_CATALOG } from "./zh-CN.ts";

export { EN_CATALOG, type LocaleId, type TranslationCatalog } from "./en.ts";
export { ZH_CN_CATALOG } from "./zh-CN.ts";

/** Supported locales in first-release priority order. */
export const SUPPORTED_LOCALES: readonly LocaleId[] = ["en", "zh-CN"] as const;

const CATALOG_BY_LOCALE: Readonly<Record<LocaleId, TranslationCatalog>> = {
  en: EN_CATALOG,
  "zh-CN": ZH_CN_CATALOG,
};

/** Valid translation key within `TranslationCatalog`. */
export type TranslationKey = keyof TranslationCatalog;

/** Named template placeholder values used when interpolating messages. */
export type TranslationParams = Readonly<Record<string, string | number>>;

/** Lookup and interpolation function bound to a locale. */
export type TranslatorFn = (
  key: TranslationKey,
  params?: TranslationParams,
) => string;

/**
 * Resolves a human-input or system locale string onto a supported `LocaleId`.
 *
 * @param rawLocale Arbitrary locale tag (for example, `"zh_CN.UTF-8"` or `"en-US"`).
 * @returns Normalized `LocaleId` (`"en"` when unsupported or omitted).
 */
export function resolveSupportedLocale(rawLocale?: string): LocaleId {
  if (rawLocale === undefined) {
    return "en";
  }
  const baseTag = rawLocale.trim().split(".")[0] ?? "";
  const normalized = baseTag.toLowerCase().replaceAll("_", "-");
  if (normalized === "zh-cn" || normalized.startsWith("zh-hans")) {
    return "zh-CN";
  }
  return "en";
}

/**
 * Creates a deterministic translator function for the requested locale.
 *
 * @param locale Target locale identifier.
 * @returns Interpolation-capable translator backed by immutable locale catalogs.
 */
export function createTranslator(locale: LocaleId): TranslatorFn {
  const catalog = CATALOG_BY_LOCALE[locale] ?? EN_CATALOG;
  return (key: TranslationKey, params?: TranslationParams): string => {
    const template = catalog[key] ?? EN_CATALOG[key];
    if (params === undefined) {
      return template;
    }
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
      const value = params[token];
      return value !== undefined ? String(value) : match;
    });
  };
}
