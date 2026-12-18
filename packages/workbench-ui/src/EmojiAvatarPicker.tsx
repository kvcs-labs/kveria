import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import emojiByChar from "unicode-emoji-json/data-by-emoji.json";
import {
  PRESET_ACCENT_HEX_MAP,
  isSafeRasterImageDataUrl,
  isValidHexColor,
  normalizeHexColor,
  type AccentSeedId,
  type LocaleId,
  type PresetAccentSeedId,
  type ProfileAvatarConfig,
} from "@kveria/core";
import { getWorkbenchTranslations } from "@kveria/workbench-state";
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

/** Maximum accepted raw file size (10 MB) for PNG/JPEG/WEBP avatar uploads. */
export const MAX_AVATAR_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Maximum stored output size (180 KB) for compressed raster avatars and GIFs. */
export const MAX_AVATAR_OUTPUT_BYTES = 180 * 1024;

/** Maximum width or height in pixels after avatar offscreen canvas resizing. */
export const MAX_AVATAR_DIMENSION_PX = 256;

/** Supported Material 3 preset accent seed choices shared across pickers. */
export const ACCENT_SEED_LIST: readonly PresetAccentSeedId[] = [
  "indigo",
  "blue",
  "teal",
  "emerald",
  "rose",
  "amber",
  "slate",
] as const;

/** Canonical Unicode emoji group names bundled in `unicode-emoji-json`. */
export const EMOJI_GROUP_LIST: readonly string[] = [
  "Smileys & Emotion",
  "People & Body",
  "Animals & Nature",
  "Food & Drink",
  "Travel & Places",
  "Activities",
  "Objects",
  "Symbols",
  "Flags",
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

/** Minimal 2D canvas interface used for offscreen avatar resizing/compression. */
export interface OffscreenCanvasLike {
  width: number;
  height: number;
  getContext(contextId: "2d"): {
    clearRect(x: number, y: number, w: number, h: number): void;
    drawImage(
      image: unknown,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
    ): void;
  } | null;
  toDataURL(type?: string, quality?: number): string;
}

/** Loaded image dimension descriptor returned by `ImageCompressionDeps.loadImage`. */
export interface LoadedImageDimensions {
  readonly width: number;
  readonly height: number;
  readonly source: unknown;
}

/** Optional dependency overrides enabling deterministic non-DOM unit tests. */
export interface ImageCompressionDeps {
  readonly readAsDataUrl?: (file: File) => Promise<string>;
  readonly loadImage?: (dataUrl: string) => Promise<LoadedImageDimensions>;
  readonly createCanvas?: (
    width: number,
    height: number,
  ) => OffscreenCanvasLike | null;
}

/** Result returned by `compressRasterImageFile`. */
export type ImageCompressionResult =
  | { readonly ok: true; readonly dataUrl: string }
  | {
      readonly ok: false;
      readonly reason:
        "invalid-type" | "too-large" | "dom-unavailable" | "encode-failed";
    };

/**
 * Estimates the decoded byte length of a base64 `data:` URL payload.
 *
 * @param dataUrl Base64 data URL string.
 * @returns Estimated decoded byte count, or `Infinity` when malformed.
 */
export function estimateDataUrlDecodedBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) {
    return Number.POSITIVE_INFINITY;
  }
  const b64 = dataUrl.slice(commaIdx + 1);
  if (b64.length === 0) {
    return 0;
  }
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function defaultReadFileAsDataUrl(file: File): Promise<string> {
  if (typeof FileReader === "function") {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          resolve(reader.result);
        } else {
          reject(new Error("Failed to read file as data URL."));
        }
      };
      reader.onerror = () => {
        reject(new Error("FileReader failed while reading image."));
      };
      reader.readAsDataURL(file);
    });
  }
  if (
    typeof file.arrayBuffer === "function" &&
    typeof btoa === "function" &&
    file.type.length > 0
  ) {
    return file.arrayBuffer().then((buf) => {
      const bytes = new Uint8Array(buf);
      let binary = "";
      for (const byte of bytes) {
        binary += String.fromCharCode(byte);
      }
      return `data:${file.type.toLowerCase()};base64,${btoa(binary)}`;
    });
  }
  return Promise.reject(new Error("FileReader is unavailable."));
}

function defaultLoadImageDimensions(
  dataUrl: string,
): Promise<LoadedImageDimensions> {
  if (typeof Image !== "function") {
    return Promise.reject(new Error("Image constructor is unavailable."));
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width || MAX_AVATAR_DIMENSION_PX,
        height: img.naturalHeight || img.height || MAX_AVATAR_DIMENSION_PX,
        source: img,
      });
    };
    img.onerror = () => {
      reject(new Error("Failed to decode raster image."));
    };
    img.src = dataUrl;
  });
}

function defaultCreateOffscreenCanvas(
  width: number,
  height: number,
): OffscreenCanvasLike | null {
  if (typeof document === "undefined") {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function buildCompressionCandidates(
  mime: string,
): readonly { readonly mime: string; readonly quality?: number }[] {
  if (mime === "image/png") {
    return [
      { mime: "image/png" },
      { mime: "image/webp", quality: 0.9 },
      { mime: "image/webp", quality: 0.78 },
      { mime: "image/webp", quality: 0.62 },
      { mime: "image/webp", quality: 0.48 },
      { mime: "image/jpeg", quality: 0.72 },
      { mime: "image/jpeg", quality: 0.5 },
    ];
  }
  if (mime === "image/webp") {
    return [
      { mime: "image/webp", quality: 0.9 },
      { mime: "image/webp", quality: 0.78 },
      { mime: "image/webp", quality: 0.62 },
      { mime: "image/webp", quality: 0.48 },
      { mime: "image/jpeg", quality: 0.65 },
    ];
  }
  return [
    { mime: "image/jpeg", quality: 0.9 },
    { mime: "image/jpeg", quality: 0.78 },
    { mime: "image/jpeg", quality: 0.62 },
    { mime: "image/jpeg", quality: 0.48 },
    { mime: "image/jpeg", quality: 0.35 },
  ];
}

/**
 * Validates and optimizes an uploaded raster image file for avatars or item icons:
 * - Strictly rejects SVG and non-raster formats (XSS defense).
 * - Preserves GIF animation by enforcing `<= 180 KB` without canvas re-encoding.
 * - Accepts PNG, JPEG, and WEBP up to `10 MB`, resizing to `<= 256x256` and
 *   compressing via offscreen `<canvas>` down to `<= 180 KB`.
 * - Safely guards non-DOM runtimes without throwing.
 *
 * @param file Uploaded `File` selected by the user.
 * @param deps Optional DOM/canvas dependency overrides for deterministic unit tests.
 * @returns Structured compression outcome containing a safe data URL or failure reason.
 */
export async function compressRasterImageFile(
  file: File,
  deps?: ImageCompressionDeps,
): Promise<ImageCompressionResult> {
  const mime = file.type.toLowerCase().trim();
  const lowerName = file.name.toLowerCase();
  if (
    lowerName.endsWith(".svg") ||
    mime.includes("svg") ||
    !ALLOWED_IMAGE_MIME_TYPES.has(mime)
  ) {
    return { ok: false, reason: "invalid-type" };
  }

  const readAsDataUrl = deps?.readAsDataUrl ?? defaultReadFileAsDataUrl;

  if (mime === "image/gif") {
    if (file.size > MAX_AVATAR_OUTPUT_BYTES) {
      return { ok: false, reason: "too-large" };
    }
    try {
      const dataUrl = await readAsDataUrl(file);
      if (
        !isSafeRasterImageDataUrl(dataUrl) ||
        estimateDataUrlDecodedBytes(dataUrl) > MAX_AVATAR_OUTPUT_BYTES
      ) {
        return { ok: false, reason: "invalid-type" };
      }
      return { ok: true, dataUrl };
    } catch {
      return { ok: false, reason: "dom-unavailable" };
    }
  }

  if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
    return { ok: false, reason: "too-large" };
  }

  let rawDataUrl: string;
  try {
    rawDataUrl = await readAsDataUrl(file);
  } catch {
    return { ok: false, reason: "dom-unavailable" };
  }

  const lowerRaw = rawDataUrl.toLowerCase();
  if (
    !lowerRaw.startsWith("data:image/") ||
    lowerRaw.includes("svg") ||
    lowerRaw.includes("javascript:")
  ) {
    return { ok: false, reason: "invalid-type" };
  }

  const loadImage = deps?.loadImage ?? defaultLoadImageDimensions;
  const createCanvas = deps?.createCanvas ?? defaultCreateOffscreenCanvas;

  let loaded: LoadedImageDimensions;
  try {
    loaded = await loadImage(rawDataUrl);
  } catch {
    return { ok: false, reason: "dom-unavailable" };
  }

  const maxSrcDim = Math.max(1, loaded.width, loaded.height);
  const initialScale = Math.min(1, MAX_AVATAR_DIMENSION_PX / maxSrcDim);
  const dimensionScales = [1, 0.75, 0.5, 0.35] as const;
  const encodeSteps = buildCompressionCandidates(mime);

  for (const dimFactor of dimensionScales) {
    const targetW = Math.max(
      1,
      Math.round(loaded.width * initialScale * dimFactor),
    );
    const targetH = Math.max(
      1,
      Math.round(loaded.height * initialScale * dimFactor),
    );
    const canvas = createCanvas(targetW, targetH);
    const ctx = canvas?.getContext("2d") ?? null;
    if (canvas === null || ctx === null) {
      return { ok: false, reason: "dom-unavailable" };
    }
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(loaded.source, 0, 0, targetW, targetH);

    for (const step of encodeSteps) {
      const candidate =
        step.quality !== undefined
          ? canvas.toDataURL(step.mime, step.quality)
          : canvas.toDataURL(step.mime);
      if (
        isSafeRasterImageDataUrl(candidate) &&
        estimateDataUrlDecodedBytes(candidate) <= MAX_AVATAR_OUTPUT_BYTES
      ) {
        return { ok: true, dataUrl: candidate };
      }
    }
  }

  return { ok: false, reason: "encode-failed" };
}

/**
 * Searches the bundled offline `unicode-emoji-json` dataset by emoji character,
 * English name, slug, or Unicode group without any network dependency.
 *
 * Complexity: Time `O(N)` over ~1,914 Unicode emojis, Space `O(N)`.
 *
 * @param query Search query text (empty returns curated quick picks plus catalog).
 * @param limit Optional maximum number of results to return (omit for full catalog).
 * @param group Optional Unicode group filter (`"all"` or omitted searches all groups).
 * @returns Matching `OfflineEmojiEntry` items.
 */
export function searchOfflineEmojis(
  query: string,
  limit?: number,
  group?: string,
): readonly OfflineEmojiEntry[] {
  const safeLimit =
    limit !== undefined ? Math.max(1, limit) : ALL_EMOJI_ENTRIES.length;
  const needle = query.trim().toLowerCase();
  const activeGroup =
    group !== undefined && group !== "all" ? group : undefined;

  if (needle.length === 0) {
    const picked: OfflineEmojiEntry[] = [];
    const seen = new Set<string>();
    if (activeGroup === undefined) {
      for (const ch of CURATED_QUICK_EMOJIS) {
        const entry = EMOJI_BY_CHAR_MAP.get(ch);
        if (entry !== undefined && !seen.has(entry.emoji)) {
          seen.add(entry.emoji);
          picked.push(entry);
          if (picked.length >= safeLimit) {
            return picked;
          }
        }
      }
    }
    for (const entry of ALL_EMOJI_ENTRIES) {
      if (activeGroup !== undefined && entry.group !== activeGroup) {
        continue;
      }
      if (!seen.has(entry.emoji)) {
        seen.add(entry.emoji);
        picked.push(entry);
        if (picked.length >= safeLimit) {
          break;
        }
      }
    }
    return picked;
  }

  const matches: OfflineEmojiEntry[] = [];
  for (const entry of ALL_EMOJI_ENTRIES) {
    if (activeGroup !== undefined && entry.group !== activeGroup) {
      continue;
    }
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

function resolvePaletteHexValue(
  accent: AccentSeedId | "default",
): `#${string}` {
  if (accent === "default") {
    return PRESET_ACCENT_HEX_MAP.indigo;
  }
  if (isValidHexColor(accent)) {
    return accent;
  }
  return PRESET_ACCENT_HEX_MAP[accent] ?? PRESET_ACCENT_HEX_MAP.indigo;
}

/** Props accepted by `AccentColorPalette`. */
export interface AccentColorPaletteProps {
  readonly locale: LocaleId;
  readonly label: string;
  readonly selectedAccent: AccentSeedId | "default";
  readonly allowDefaultAccent?: boolean;
  readonly presetLabels?: Readonly<Partial<Record<PresetAccentSeedId, string>>>;
  readonly swatchTestIdPrefix: string;
  readonly nativePickerTestId?: string;
  readonly hexInputTestId?: string;
  readonly onSelectAccent: (accent: AccentSeedId | "default") => void;
}

/**
 * Reusable accent color palette combining Material 3 preset swatches, a native
 * `<input type="color">` picker, and a validated hex (`#rrggbb`) text input.
 *
 * @param props Current selection, labels, test IDs, and change callback.
 * @returns Accessible preset + custom color palette control group.
 */
export function AccentColorPalette({
  locale,
  label,
  selectedAccent,
  allowDefaultAccent = false,
  presetLabels,
  swatchTestIdPrefix,
  nativePickerTestId = "kveria-accent-color-picker",
  hexInputTestId = "kveria-accent-hex-input",
  onSelectAccent,
}: AccentColorPaletteProps) {
  const t = getWorkbenchTranslations(locale);
  const colorInputId = useId();
  const hexInputId = useId();
  const resolvedHex = resolvePaletteHexValue(selectedAccent);
  const [hexDraft, setHexDraft] = useState<string>(resolvedHex);
  const [hexError, setHexError] = useState<string | null>(null);

  useEffect(() => {
    setHexDraft(resolvedHex);
    setHexError(null);
  }, [resolvedHex]);

  const commitHexDraft = (raw: string): void => {
    const normalized = normalizeHexColor(raw);
    if (normalized !== null) {
      setHexDraft(normalized);
      setHexError(null);
      onSelectAccent(normalized);
      return;
    }
    setHexError(t.colorPaletteHexInvalid);
  };

  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-medium">{label}</div>
      <div className="flex flex-wrap items-center gap-1.5" role="group">
        {allowDefaultAccent && (
          <button
            type="button"
            aria-pressed={selectedAccent === "default"}
            onClick={() => onSelectAccent("default")}
            className="kveria-accent-swatch px-2 py-0.5 text-[11px]"
          >
            <span>{t.explorerAccentDefault}</span>
            {selectedAccent === "default" && <IconCheck size={11} />}
          </button>
        )}
        {ACCENT_SEED_LIST.map((seed) => {
          const pressed = selectedAccent === seed;
          const seedText = presetLabels?.[seed];
          return (
            <button
              key={seed}
              type="button"
              data-testid={`${swatchTestIdPrefix}-${seed}`}
              aria-label={`${label}: ${seedText ?? seed}`}
              aria-pressed={pressed}
              onClick={() => onSelectAccent(seed)}
              className="kveria-accent-swatch px-2 py-0.5 text-[11px]"
            >
              <span
                className="kveria-swatch-dot"
                data-swatch={seed}
                aria-hidden="true"
              />
              {seedText !== undefined && <span>{seedText}</span>}
              {pressed && <IconCheck size={11} />}
            </button>
          );
        })}

        <div className="inline-flex items-center gap-1.5 pl-1">
          <label htmlFor={colorInputId} className="sr-only">
            {t.colorPaletteNativeLabel}
          </label>
          <input
            id={colorInputId}
            data-testid={nativePickerTestId}
            type="color"
            value={resolvedHex}
            aria-label={`${label}: ${t.colorPaletteNativeLabel}`}
            onChange={(event) => {
              const nextHex = normalizeHexColor(event.target.value);
              if (nextHex !== null) {
                setHexDraft(nextHex);
                setHexError(null);
                onSelectAccent(nextHex);
              }
            }}
            className="kveria-color-input"
          />

          <label htmlFor={hexInputId} className="sr-only">
            {t.colorPaletteHexLabel}
          </label>
          <input
            id={hexInputId}
            data-testid={hexInputTestId}
            type="text"
            maxLength={7}
            value={hexDraft}
            placeholder="#5b5bd6"
            aria-label={`${label}: ${t.colorPaletteHexLabel}`}
            aria-invalid={hexError !== null}
            onChange={(event) => {
              const val = event.target.value;
              setHexDraft(val);
              const candidate = normalizeHexColor(val);
              if (candidate !== null) {
                setHexError(null);
                onSelectAccent(candidate);
              }
            }}
            onBlur={() => commitHexDraft(hexDraft)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitHexDraft(hexDraft);
              }
            }}
            className="min-h-7 w-20 rounded-lg border px-2 py-0.5 font-mono text-[11px]"
            style={{
              backgroundColor: "var(--surface-canvas)",
              borderColor:
                hexError !== null
                  ? "var(--status-danger)"
                  : "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          />
        </div>
      </div>

      {hexError !== null && (
        <p
          role="alert"
          className="text-[11px] font-medium"
          style={{ color: "var(--status-danger)" }}
        >
          {hexError}
        </p>
      )}
    </div>
  );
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
  const customTintStyle = isValidHexColor(accent)
    ? ({ "--kveria-tint-color": accent } as CSSProperties)
    : undefined;

  return (
    <span
      aria-hidden="true"
      data-avatar-kind={avatar.kind}
      data-kveria-tint={accent}
      style={customTintStyle}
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

interface EmojiCategoryTab {
  readonly id: string;
  readonly slug: string;
  readonly icon: string;
  readonly label: string;
}

/**
 * Offline-safe Emoji & Raster Image Picker powered by `unicode-emoji-json`,
 * supporting full scrollable catalog rendering, category filter tabs, instant
 * slug/name search, M3 preset + custom hex color palette, and auto-compressed
 * PNG/JPEG/WEBP (up to 10 MB -> `<= 256x256`, `<= 180 KB`) & GIF (`<= 180 KB`)
 * uploads with SVG strictly rejected.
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
  const gridPanelId = useId();
  const [query, setQuery] = useState("");
  const [activeGroup, setActiveGroup] = useState<string>("all");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const categoryTabs: readonly EmojiCategoryTab[] = useMemo(
    () => [
      { id: "all", slug: "all", icon: "✨", label: t.emojiPickerCategoryAll },
      {
        id: "Smileys & Emotion",
        slug: "smileys",
        icon: "😀",
        label: t.emojiPickerCategorySmileys,
      },
      {
        id: "People & Body",
        slug: "people",
        icon: "👋",
        label: t.emojiPickerCategoryPeople,
      },
      {
        id: "Animals & Nature",
        slug: "animals",
        icon: "🌿",
        label: t.emojiPickerCategoryAnimals,
      },
      {
        id: "Food & Drink",
        slug: "food",
        icon: "🍎",
        label: t.emojiPickerCategoryFood,
      },
      {
        id: "Travel & Places",
        slug: "travel",
        icon: "✈️",
        label: t.emojiPickerCategoryTravel,
      },
      {
        id: "Activities",
        slug: "activities",
        icon: "🎯",
        label: t.emojiPickerCategoryActivities,
      },
      {
        id: "Objects",
        slug: "objects",
        icon: "📚",
        label: t.emojiPickerCategoryObjects,
      },
      {
        id: "Symbols",
        slug: "symbols",
        icon: "💎",
        label: t.emojiPickerCategorySymbols,
      },
      {
        id: "Flags",
        slug: "flags",
        icon: "🏁",
        label: t.emojiPickerCategoryFlags,
      },
    ],
    [t],
  );

  const emojiResults = useMemo(
    () => searchOfflineEmojis(query, undefined, activeGroup),
    [query, activeGroup],
  );

  const handleCategoryKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    let nextIndex: number;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % categoryTabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + categoryTabs.length) % categoryTabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = categoryTabs.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextTab = categoryTabs[nextIndex];
    if (nextTab !== undefined) {
      setActiveGroup(nextTab.id);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  const handleImageFileChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) {
      return;
    }
    setUploadError(null);
    setCompressing(true);
    try {
      const outcome = await compressRasterImageFile(file);
      if (!outcome.ok) {
        setUploadError(t.emojiPickerInvalidImageError);
        return;
      }
      onSelectImage(outcome.dataUrl);
    } finally {
      setCompressing(false);
    }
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
        <AccentColorPalette
          locale={locale}
          label={
            mode === "avatar"
              ? t.profileAvatarAccentLabel
              : t.explorerAccentTagLabel
          }
          selectedAccent={accentSeed}
          allowDefaultAccent={allowDefaultAccent}
          swatchTestIdPrefix="kveria-picker-accent"
          nativePickerTestId={
            mode === "avatar"
              ? "kveria-avatar-color-picker"
              : "kveria-item-color-picker"
          }
          hexInputTestId={
            mode === "avatar"
              ? "kveria-avatar-hex-input"
              : "kveria-item-hex-input"
          }
          onSelectAccent={onSelectAccent}
        />
      )}

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label
            htmlFor={searchInputId}
            className="flex items-center gap-1 text-[11px] font-medium"
          >
            <IconSmile size={12} />
            <span>{t.emojiPickerSearchLabel}</span>
          </label>
          <span
            data-testid="kveria-emoji-count"
            className="text-[10px]"
            style={{ color: "var(--text-muted)" }}
          >
            {t.emojiPickerCountFormat.replace(
              "{count}",
              String(emojiResults.length),
            )}
          </span>
        </div>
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

      <div
        role="tablist"
        aria-label={t.emojiPickerCategoryTabsLabel}
        className="flex gap-1 overflow-x-auto pb-1"
      >
        {categoryTabs.map((tab, index) => {
          const isSelected = activeGroup === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[index] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={gridPanelId}
              tabIndex={isSelected ? 0 : -1}
              data-testid={`kveria-emoji-category-${tab.slug}`}
              data-active={isSelected ? "true" : "false"}
              onClick={() => setActiveGroup(tab.id)}
              onKeyDown={(event) => handleCategoryKeyDown(event, index)}
              className="kveria-emoji-category-tab kveria-pill-chip shrink-0 px-2 py-0.5 text-[11px]"
            >
              <span aria-hidden="true">{tab.icon}</span>
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div id={gridPanelId} role="tabpanel">
        {emojiResults.length === 0 ? (
          <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
            {t.emojiPickerEmpty}
          </p>
        ) : (
          <div
            data-testid="kveria-emoji-grid"
            aria-label={t.emojiPickerGridLabel}
            className="grid max-h-48 grid-cols-8 gap-1 overflow-y-auto overscroll-contain pr-1"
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
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <span className="kveria-file-picker-wrap inline-flex">
          <label
            htmlFor={uploadInputId}
            className="kveria-btn min-h-7 cursor-pointer px-2.5 py-1 text-[11px] font-medium"
          >
            <IconUpload size={12} />
            <span>
              {compressing
                ? t.emojiPickerCompressingLabel
                : t.emojiPickerUploadImage}
            </span>
          </label>
          <input
            id={uploadInputId}
            data-testid="kveria-emoji-image-upload"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            onChange={(event) => {
              void handleImageFileChange(event);
            }}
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
