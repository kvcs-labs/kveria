import { useId, useMemo, useState, type ChangeEvent } from "react";
import emojiByChar from "unicode-emoji-json/data-by-emoji.json";
import {
  isSafeRasterImageDataUrl,
  type AccentSeedId,
  type LocaleId,
  type ProfileAvatarConfig,
} from "@kveria/core";
import { getWorkbenchTranslations } from "./i18n.ts";
import {
  IconCheck,
  IconSearch,
  IconSmile,
  IconTrash,
  IconUpload,
} from "./Icons.tsx";

/** Metadata entry for a single offline emoji from `unicode-emoji-json`. */
export interface OfflineEmojiEntry {
  readonly emoji: string;
  readonly name: string;
  readonly slug: string;
  readonly group: string;
}

interface RawEmojiMeta {
  readonly name: string;
  readonly slug: string;
  readonly group: string;
}

/** Supported Material 3 accent seed choices shared across avatar & explorer pickers. */
export const ACCENT_SEED_LIST: readonly AccentSeedId[] = [
  "indigo",
  "blue",
  "teal",
  "emerald",
  "rose",
  "amber",
  "slate",
] as const;

const CURATED_QUICK_EMOJIS: readonly string[] = [
  "📚",
  "📝",
  "🧠",
  "🔬",
  "🦊",
  "🦉",
  "🌿",
  "⚡",
  "🎯",
  "🗂️",
  "🔖",
  "🚀",
  "🧪",
  "🧭",
  "📌",
  "💎",
];

const ALL_EMOJI_ENTRIES: readonly OfflineEmojiEntry[] = Object.entries(
  emojiByChar as Readonly<Record<string, RawEmojiMeta>>,
).map(([emoji, meta]) => ({
  emoji,
  name: meta.name,
  slug: meta.slug,
  group: meta.group,
}));

const EMOJI_BY_CHAR_MAP: ReadonlyMap<string, OfflineEmojiEntry> = new Map(
  ALL_EMOJI_ENTRIES.map((entry) => [entry.emoji, entry]),
);

const ALLOWED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

/**
 * Searches the bundled offline `unicode-emoji-json` dataset by emoji character,
 * English name, slug, or Unicode group without any network dependency.
 *
 * Complexity: Time `O(N)` over ~1,914 Unicode emojis, Space `O(limit)`.
 *
 * @param query Search query text (empty returns curated quick picks plus top emojis).
 * @param limit Maximum number of results to return (defaults to 36).
 * @returns Matching `OfflineEmojiEntry` items.
 */
export function searchOfflineEmojis(
  query: string,
  limit = 36,
): readonly OfflineEmojiEntry[] {
  const safeLimit = Math.max(1, Math.min(limit, 120));
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    const picked: OfflineEmojiEntry[] = [];
    const seen = new Set<string>();
    for (const ch of CURATED_QUICK_EMOJIS) {
      const entry = EMOJI_BY_CHAR_MAP.get(ch);
      if (entry !== undefined && !seen.has(entry.emoji)) {
        seen.add(entry.emoji);
        picked.push(entry);
      }
    }
    for (const entry of ALL_EMOJI_ENTRIES) {
      if (picked.length >= safeLimit) {
        break;
      }
      if (!seen.has(entry.emoji)) {
        seen.add(entry.emoji);
        picked.push(entry);
      }
    }
    return picked;
  }

  const matches: OfflineEmojiEntry[] = [];
  for (const entry of ALL_EMOJI_ENTRIES) {
    if (
      entry.emoji === needle ||
      entry.name.toLowerCase().includes(needle) ||
      entry.slug.toLowerCase().includes(needle) ||
      entry.group.toLowerCase().includes(needle)
    ) {
      matches.push(entry);
      if (matches.length >= safeLimit) {
        break;
      }
    }
  }
  return matches;
}

/** Props accepted by `ProfileAvatarBadge`. */
export interface ProfileAvatarBadgeProps {
  readonly avatar: ProfileAvatarConfig;
  readonly size?: "sm" | "md" | "lg";
}

/**
 * Renders a CSP-safe user profile avatar chip supporting initials, offline
 * Unicode emojis, or bounded raster (`png`/`jpeg`/`webp`/`gif`) base64 images.
 *
 * @param props Avatar configuration and visual size preset.
 * @returns Circular avatar element.
 */
export function ProfileAvatarBadge({
  avatar,
  size = "sm",
}: ProfileAvatarBadgeProps) {
  const sizeClass =
    size === "lg"
      ? "h-12 w-12 text-lg"
      : size === "md"
        ? "h-8 w-8 text-sm"
        : "h-6 w-6 text-[11px]";
  const accent = avatar.accentSeed ?? "indigo";
  const hasSafeImage =
    avatar.kind === "image" && isSafeRasterImageDataUrl(avatar.value);

  return (
    <span
      aria-hidden="true"
      data-avatar-kind={avatar.kind}
      data-kveria-tint={accent}
      className={`kveria-avatar-badge inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border font-bold ${sizeClass}`}
    >
      {hasSafeImage ? (
        <img src={avatar.value} alt="" className="h-full w-full object-cover" />
      ) : (
        <span>{avatar.value}</span>
      )}
    </span>
  );
}

/** Props accepted by `EmojiAvatarPicker`. */
export interface EmojiAvatarPickerProps {
  readonly locale: LocaleId;
  readonly mode: "avatar" | "item-icon";
  readonly selectedEmoji?: string;
  readonly selectedImageDataUrl?: string;
  readonly initialsValue?: string;
  readonly accentSeed?: AccentSeedId | "default";
  readonly allowDefaultAccent?: boolean;
  readonly onSelectEmoji: (emoji: string) => void;
  readonly onSelectImage: (dataUrl: string) => void;
  readonly onChangeInitials?: (initials: string) => void;
  readonly onSelectAccent?: (accent: AccentSeedId | "default") => void;
  readonly onReset?: () => void;
}

/**
 * Offline-safe Emoji & Raster Image Picker powered by `unicode-emoji-json`,
 * supporting instant slug/name filtering, curated quick picks, M3 accent tags,
 * and CSP-safe PNG/JPEG/WEBP/GIF data-URL uploads (SVG strictly rejected).
 *
 * @param props Picker mode, current selection, and update callbacks.
 * @returns Accessible offline emoji/avatar customization surface.
 */
export function EmojiAvatarPicker({
  locale,
  mode,
  selectedEmoji,
  selectedImageDataUrl,
  initialsValue = "KV",
  accentSeed = "indigo",
  allowDefaultAccent = false,
  onSelectEmoji,
  onSelectImage,
  onChangeInitials,
  onSelectAccent,
  onReset,
}: EmojiAvatarPickerProps) {
  const t = getWorkbenchTranslations(locale);
  const searchInputId = useId();
  const initialsInputId = useId();
  const uploadInputId = useId();
  const [query, setQuery] = useState("");
  const [uploadError, setUploadError] = useState<string | null>(null);

  const emojiResults = useMemo(() => searchOfflineEmojis(query, 32), [query]);

  const handleImageFileChange = (
    event: ChangeEvent<HTMLInputElement>,
  ): void => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) {
      return;
    }
    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.type.toLowerCase())) {
      setUploadError(t.emojiPickerInvalidImageError);
      return;
    }
    if (file.size > 180 * 1024) {
      setUploadError(t.emojiPickerInvalidImageError);
      return;
    }
    if (typeof FileReader !== "function") {
      setUploadError(t.emojiPickerInvalidImageError);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      if (!isSafeRasterImageDataUrl(result)) {
        setUploadError(t.emojiPickerInvalidImageError);
        return;
      }
      setUploadError(null);
      onSelectImage(result);
    };
    reader.onerror = () => {
      setUploadError(t.emojiPickerInvalidImageError);
    };
    reader.readAsDataURL(file);
  };

  return (
    <div
      data-testid={
        mode === "avatar"
          ? "kveria-avatar-picker"
          : "kveria-item-customization-picker"
      }
      className="space-y-2.5 rounded-xl border p-3 text-xs"
      style={{
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--border-subtle)",
      }}
    >
      {mode === "avatar" && onChangeInitials !== undefined && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-24 flex-1">
            <label
              htmlFor={initialsInputId}
              className="mb-1 block text-[11px] font-medium"
            >
              {t.profileAvatarInitialsLabel}
            </label>
            <input
              id={initialsInputId}
              data-testid="kveria-avatar-initials-input"
              type="text"
              maxLength={4}
              value={initialsValue}
              onChange={(event) => {
                const next = event.target.value.slice(0, 4);
                onChangeInitials(next);
              }}
              className="min-h-7 w-full rounded-lg border px-2 py-1 text-xs"
              style={{
                backgroundColor: "var(--surface-canvas)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />
          </div>
          {onReset !== undefined && (
            <button
              type="button"
              onClick={onReset}
              className="kveria-btn min-h-7 px-2.5 py-1 text-[11px]"
            >
              <IconTrash size={12} />
              <span>{t.emojiPickerReset}</span>
            </button>
          )}
        </div>
      )}

      {onSelectAccent !== undefined && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium">
            {mode === "avatar"
              ? t.profileAvatarAccentLabel
              : t.explorerAccentTagLabel}
          </div>
          <div className="flex flex-wrap gap-1.5" role="group">
            {allowDefaultAccent && (
              <button
                type="button"
                aria-pressed={accentSeed === "default"}
                onClick={() => onSelectAccent("default")}
                className="kveria-accent-swatch px-2 py-0.5 text-[11px]"
              >
                <span>{t.explorerAccentDefault}</span>
                {accentSeed === "default" && <IconCheck size={11} />}
              </button>
            )}
            {ACCENT_SEED_LIST.map((seed) => {
              const pressed = accentSeed === seed;
              return (
                <button
                  key={seed}
                  type="button"
                  data-testid={`kveria-picker-accent-${seed}`}
                  aria-label={`${mode === "avatar" ? t.profileAvatarAccentLabel : t.explorerAccentTagLabel}: ${seed}`}
                  aria-pressed={pressed}
                  onClick={() => onSelectAccent(seed)}
                  className="kveria-accent-swatch px-2 py-0.5 text-[11px]"
                >
                  <span
                    className="kveria-swatch-dot"
                    data-swatch={seed}
                    aria-hidden="true"
                  />
                  {pressed && <IconCheck size={11} />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div>
        <label
          htmlFor={searchInputId}
          className="mb-1 flex items-center gap-1 text-[11px] font-medium"
        >
          <IconSmile size={12} />
          <span>{t.emojiPickerSearchLabel}</span>
        </label>
        <div className="relative flex items-center">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-2"
            style={{ color: "var(--text-muted)" }}
          >
            <IconSearch size={12} />
          </span>
          <input
            id={searchInputId}
            data-testid="kveria-emoji-search-input"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t.emojiPickerSearchPlaceholder}
            className="min-h-7 w-full rounded-lg border py-1 pr-2 pl-7 text-xs"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          />
        </div>
      </div>

      {emojiResults.length === 0 ? (
        <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          {t.emojiPickerEmpty}
        </p>
      ) : (
        <div
          aria-label={t.emojiPickerQuickPicksLabel}
          className="grid max-h-36 grid-cols-8 gap-1 overflow-y-auto"
        >
          {emojiResults.map((entry) => {
            const isSelected = selectedEmoji === entry.emoji;
            return (
              <button
                key={entry.emoji}
                type="button"
                data-testid={`kveria-emoji-option-${entry.slug}`}
                aria-label={`${entry.emoji} ${entry.name}`}
                aria-pressed={isSelected}
                onClick={() => {
                  setUploadError(null);
                  onSelectEmoji(entry.emoji);
                }}
                className="kveria-btn min-h-7 min-w-7 px-1 py-0.5 text-sm"
                style={{
                  borderColor: isSelected
                    ? "var(--accent-primary)"
                    : "var(--border-subtle)",
                  backgroundColor: isSelected
                    ? "var(--md-primary-container)"
                    : "var(--surface-elevated)",
                }}
              >
                <span aria-hidden="true">{entry.emoji}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <span className="kveria-file-picker-wrap inline-flex">
          <label
            htmlFor={uploadInputId}
            className="kveria-btn min-h-7 cursor-pointer px-2.5 py-1 text-[11px] font-medium"
          >
            <IconUpload size={12} />
            <span>{t.emojiPickerUploadImage}</span>
          </label>
          <input
            id={uploadInputId}
            data-testid="kveria-emoji-image-upload"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            onChange={handleImageFileChange}
          />
        </span>

        {selectedImageDataUrl !== undefined &&
          isSafeRasterImageDataUrl(selectedImageDataUrl) && (
            <img
              src={selectedImageDataUrl}
              alt=""
              className="h-6 w-6 rounded-full border object-cover"
              style={{ borderColor: "var(--border-subtle)" }}
            />
          )}

        {mode === "item-icon" && onReset !== undefined && (
          <button
            type="button"
            onClick={onReset}
            className="kveria-btn min-h-7 px-2 py-0.5 text-[11px]"
          >
            <IconTrash size={11} />
            <span>{t.emojiPickerReset}</span>
          </button>
        )}
      </div>

      {uploadError !== null && (
        <p
          role="alert"
          className="text-[11px] font-medium"
          style={{ color: "var(--status-danger)" }}
        >
          {uploadError}
        </p>
      )}
    </div>
  );
}
