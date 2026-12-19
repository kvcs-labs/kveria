import { SUPPORTED_LOCALES, type LocaleId } from "../i18n/index.ts";
import type { CapabilityGrantMode } from "../security/lattice.ts";
import {
  isVaultRelativeRootUri,
  normalizeVaultRelativePath,
} from "./path-utils.ts";
import {
  mergeCanvasSurfaceConfigPatch,
  mergeGraphCanvasConfigPatch,
  normalizeCanvasSurfaceConfigPatch,
  normalizeGraphCanvasConfigPatch,
  type CanvasSurfaceConfigPatch,
  type GraphCanvasConfigPatch,
} from "../config/graph-canvas-config.ts";

/** Prefix used by persisted plugin theme selection identifiers. */
export const PLUGIN_THEME_SELECTION_PREFIX = "plugin:";

const PLUGIN_THEME_SELECTION_RE =
  /^plugin:([a-z0-9]+(?:\.[a-z0-9-]+){1,5}):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/;

/**
 * Tests whether a value is a well-formed `plugin:<pluginId>:<themeId>` theme
 * selection identifier safe to persist in `ProfileAppearanceConfig.themeId`.
 *
 * @param value Candidate persisted plugin theme selection value.
 * @returns `true` when the identifier matches the bounded canonical format.
 */
export function isPluginThemeSelectionId(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.length <= 256 &&
    PLUGIN_THEME_SELECTION_RE.test(value)
  );
}

/**
 * Normalizes an optional persisted plugin theme selection identifier, dropping
 * malformed or out-of-bounds values so legacy/foreign profile files stay safe.
 *
 * @param raw Raw persisted value.
 * @returns Normalized selection id or `undefined` when absent/invalid.
 */
export function normalizePluginThemeSelectionId(
  raw: unknown,
): string | undefined {
  return typeof raw === "string" && isPluginThemeSelectionId(raw)
    ? raw
    : undefined;
}

/** Supported appearance modes in user profiles. */
export type ThemeMode =
  | "system"
  | "light"
  | "dark"
  | "obsidian"
  | "midnight"
  | "sepia"
  | "rose"
  | "nord"
  | "tokyo-night"
  | "gruvbox"
  | "catppuccin"
  | "solarized"
  | "everforest";

/** Ordered list of built-in theme presets used by pickers and theme cycling. */
export const THEME_MODES: readonly ThemeMode[] = [
  "system",
  "light",
  "dark",
  "obsidian",
  "midnight",
  "sepia",
  "rose",
  "nord",
  "tokyo-night",
  "gruvbox",
  "catppuccin",
  "solarized",
  "everforest",
];

/** Theme presets that always render with a dark color scheme. */
export const DARK_THEME_MODES: readonly ThemeMode[] = [
  "dark",
  "obsidian",
  "midnight",
  "nord",
  "tokyo-night",
  "gruvbox",
  "catppuccin",
  "everforest",
];

/** Theme presets that always render with a light color scheme. */
export const LIGHT_THEME_MODES: readonly ThemeMode[] = [
  "light",
  "sepia",
  "rose",
  "solarized",
];

/** Built-in Material 3 preset accent color seeds for desktop theming. */
export type PresetAccentSeedId =
  "indigo" | "blue" | "teal" | "emerald" | "rose" | "amber" | "slate";

/** Supported Material 3 accent color seeds (preset token or `#rrggbb` hex). */
export type AccentSeedId = PresetAccentSeedId | `#${string}`;

/** Canonical `#rrggbb` hex equivalents for each built-in Material 3 preset seed. */
export const PRESET_ACCENT_HEX_MAP: Readonly<
  Record<PresetAccentSeedId, `#${string}`>
> = {
  indigo: "#5b5bd6",
  blue: "#3b6cf5",
  teal: "#0e8d8d",
  emerald: "#149065",
  rose: "#d63858",
  amber: "#c48216",
  slate: "#646978",
};

/** Signature accent seed paired with each theme preset. */
export const DEFAULT_ACCENT_SEED_BY_THEME: Readonly<
  Record<ThemeMode, PresetAccentSeedId>
> = {
  system: "indigo",
  light: "indigo",
  dark: "indigo",
  obsidian: "indigo",
  midnight: "blue",
  sepia: "amber",
  rose: "rose",
  nord: "teal",
  "tokyo-night": "blue",
  gruvbox: "amber",
  catppuccin: "indigo",
  solarized: "blue",
  everforest: "emerald",
};

/**
 * Resolves the signature accent seed for a theme preset.
 *
 * @param theme Active theme mode.
 * @returns Preset accent seed associated with the theme.
 */
export function getDefaultAccentSeedForTheme(
  theme: ThemeMode,
): PresetAccentSeedId {
  return DEFAULT_ACCENT_SEED_BY_THEME[theme];
}

/** Supported workbench interface layout density modes. */
export type InterfaceDensity = "comfortable" | "compact";

/** Supported readable prose line-width presets in the Markdown editor. */
export type LineWidthMode = "narrow" | "medium" | "wide";

/** Supported component corner radius profiles. */
export type CornerStyle = "sharp" | "m3" | "pill";

/** Supported workbench animation / transition speed presets. */
export type MotionSpeedMode = "snappy" | "standard" | "slow" | "reduced";

/** Supported default editor view modes when opening a Markdown note. */
export type EditorDefaultViewMode = "live-preview" | "source" | "reading";

/** Supported modifier key for Hyprland-style workspace pointer gestures. */
export type ProfileWorkspaceModKey = "Alt" | "Meta";

/** Supported left Vault Explorer display modes. */
export type ExplorerViewMode = "tree" | "clusters" | "graph";

/** Profile avatar configuration persisted in a user profile. */
export interface ProfileAvatarConfig {
  readonly kind: "initials" | "emoji" | "image";
  readonly value: string;
  readonly accentSeed?: AccentSeedId;
}

/** Per-file or per-folder Notion-style customization stored in a user profile. */
export interface VaultItemCustomization {
  readonly iconKind?: "emoji" | "image";
  readonly iconValue?: string;
  readonly colorToken?: AccentSeedId | "default";
}

/** Virtual cluster grouping files from arbitrary Vault directories/sources. */
export interface VaultFileGroup {
  readonly id: string;
  readonly name: string;
  readonly colorToken: AccentSeedId;
  readonly iconEmoji?: string;
  readonly collapsed?: boolean;
  readonly memberPaths: readonly string[];
}

/** Workspace window-manager gesture and docking preferences stored in a profile. */
export interface WorkspaceWmConfig {
  readonly modKey: ProfileWorkspaceModKey;
  readonly enableDragToDock: boolean;
}

/** Typography, layout density, and accent customization stored in a user profile. */
export interface ProfileAppearanceConfig {
  readonly accentSeed: AccentSeedId;
  readonly uiFontFamily: string;
  readonly uiFontSizePx: number;
  readonly editorFontFamily: string;
  readonly editorFontSizePx: number;
  readonly editorLineHeight: number;
  readonly monoFontFamily: string;
  readonly monoFontSizePx: number;
  readonly readableLineWidth: LineWidthMode;
  readonly density: InterfaceDensity;
  readonly cornerStyle?: CornerStyle;
  readonly motionSpeed?: MotionSpeedMode;
  /** Sparse Graph appearance, physics and background overrides. */
  readonly graph?: GraphCanvasConfigPatch;
  /** Sparse Canvas surface and Ink brush overrides. */
  readonly canvas?: CanvasSurfaceConfigPatch;
  /** Optional persisted plugin theme selection (`plugin:<pluginId>:<themeId>`). */
  readonly themeId?: string;
}

/** Markdown editor interaction and view defaults stored in a user profile. */
export interface ProfileEditorBehaviorConfig {
  readonly autoSave: boolean;
  readonly spellcheck: boolean;
  readonly showLineNumbers: boolean;
  readonly showInlineTitle: boolean;
  readonly tabSize: number;
  readonly autoPairBrackets: boolean;
  readonly defaultViewMode: EditorDefaultViewMode;
}

/** Baseline Material 3 appearance defaults applied to new or legacy profiles. */
export const DEFAULT_PROFILE_APPEARANCE: ProfileAppearanceConfig = {
  accentSeed: "indigo",
  uiFontFamily: "Inter, system-ui, -apple-system, sans-serif",
  uiFontSizePx: 14,
  editorFontFamily: "Inter, system-ui, -apple-system, sans-serif",
  editorFontSizePx: 15,
  editorLineHeight: 1.65,
  monoFontFamily: "JetBrains Mono, ui-monospace, monospace",
  monoFontSizePx: 13,
  readableLineWidth: "medium",
  density: "comfortable",
  cornerStyle: "m3",
  motionSpeed: "standard",
  graph: {},
  canvas: {},
};

/** Baseline editor behavior defaults applied to new or legacy profiles. */
export const DEFAULT_PROFILE_EDITOR_BEHAVIOR: ProfileEditorBehaviorConfig = {
  autoSave: true,
  spellcheck: false,
  showLineNumbers: false,
  showInlineTitle: true,
  tabSize: 2,
  autoPairBrackets: true,
  defaultViewMode: "live-preview",
};

/** Baseline workspace window-manager defaults applied to new or legacy profiles. */
export const DEFAULT_WORKSPACE_WM_CONFIG: WorkspaceWmConfig = {
  modKey: "Alt",
  enableDragToDock: true,
};

/** Baseline avatar defaults applied to new or legacy profiles. */
export const DEFAULT_PROFILE_AVATAR: ProfileAvatarConfig = {
  kind: "initials",
  value: "KV",
  accentSeed: "indigo",
};

/** Maximum allowed character length for base64 image data URLs (256 KB). */
export const MAX_AVATAR_IMAGE_DATA_URL_LENGTH = 262_144;

/** Access policy governing whether UI, CLI, and Agent/MCP tools may write to a `SourceRef`. */
export type SourceRefAccessMode = "read-write" | "read-only";

/** Placement strategy for top-level file/folder creation inside a Vault. */
export type VaultNewFilePlacement = "active-folder" | "always-default";

/** Policy governing automatic incoming link updates on file rename or move. */
export type VaultLinkUpdatePolicy = "always" | "ask" | "never";

/** Storage policy for pasted images and dropped media attachments inside a Vault. */
export type VaultAttachmentStorageMode =
  "relative-assets" | "same-folder" | "vault-assets";

/** Canonical identifier of the auto-provisioned Managed Vault Home `SourceRef`. */
export const DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID = "notes";

/** External directory reference aggregated into a Vault without file duplication. */
export interface SourceRef {
  readonly id: string;
  readonly label: string;
  readonly rootUri: string;
  readonly includeGlobs: readonly string[];
  readonly excludeGlobs: readonly string[];
  readonly access?: SourceRefAccessMode;
  readonly respectGitignore?: boolean;
  readonly allowBinaryAttachments?: boolean;
  readonly attachmentStorageMode?: VaultAttachmentStorageMode;
}

/** Options for constructing a Managed Vault Home `SourceRef`. */
export interface CreateManagedVaultHomeSourceOptions {
  readonly id?: string;
  readonly label?: string;
  readonly rootUri?: string;
  readonly includeGlobs?: readonly string[];
  readonly excludeGlobs?: readonly string[];
}

/** Recorded user consent baseline for a plugin inside a Profile. */
export interface ProfilePluginConsentRecord {
  /** Capabilities explicitly approved by the user during consent. */
  readonly approvedCapabilities: readonly string[];
  /** Plugin semantic version that was consented to. */
  readonly approvedVersion?: string;
  /** Lowercase SHA-256 hex digest of `manifest.json` when consent was granted. */
  readonly approvedManifestSha256?: string;
  /** ISO-8601 UTC timestamp when user consent was recorded. */
  readonly consentedAt: string;
}

/** Baseline plugin configuration and capability grants stored in a Profile. */
export interface ProfilePluginEntry {
  /** Whether the plugin is enabled by default in this Profile. */
  readonly enabled: boolean;
  /** Per-capability grant postures (`"allow"`, `"prompt"`, or `"deny"`). */
  readonly grants: Readonly<Record<string, CapabilityGrantMode>>;
  /** Optional allowlist of Vault IDs where this plugin may run. */
  readonly allowedVaultIds?: readonly string[];
  /** Optional baseline allowlist of `SourceRef` IDs permitted to this plugin. */
  readonly allowedSourceRefIds?: readonly string[];
  /** Optional pinned `.kvpkg` bundle SHA-256 digest required before activation. */
  readonly pinnedBundleSha256?: string;
  /** Optional pinned `manifest.json` SHA-256 digest required before activation. */
  readonly pinnedManifestSha256?: string;
  /** Previously recorded one-shot user consent metadata for upgrade diffing. */
  readonly consent?: ProfilePluginConsentRecord;
}

/** Per-Vault plugin override strictly narrowing Profile defaults. */
export interface VaultPluginOverride {
  /** Optional Vault-level disable switch (`true` cannot override Profile `false`). */
  readonly enabled?: boolean;
  /** Optional per-capability grant narrowing (`Vault` can only restrict, never escalate). */
  readonly grants?: Readonly<Record<string, CapabilityGrantMode>>;
  /** Optional Vault-specific `SourceRef` ID allowlist confining filesystem access. */
  readonly allowedSourceRefIds?: readonly string[];
}

/** Centralized Vault manifest (`*.vault.jsonc`) descriptor. */
export interface VaultManifest {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly relocationHint: "prompt" | "update-manifest";
  readonly sources: readonly SourceRef[];
  readonly defaultTargetSourceId?: string;
  readonly newFilePlacement?: VaultNewFilePlacement;
  readonly linkUpdatePolicy?: VaultLinkUpdatePolicy;
  readonly attachmentStorageMode?: VaultAttachmentStorageMode;
  readonly compressOversizedImages?: boolean;
  readonly kvcsCommitHorizon?: number;
  readonly pluginOverrides?: Readonly<Record<string, VaultPluginOverride>>;
}

/** Default LLM provider descriptor stored inside a user profile. */
export interface LlmProviderBinding {
  /** Stable provider identifier referenced by `activeProviderId`. */
  readonly id: string;
  /** Provider origin (`builtin` or plugin-contributed `plugin` binding). */
  readonly kind: "builtin" | "plugin";
  /** Optional non-sensitive display label. */
  readonly label?: string;
  /** Model identifier requested from the endpoint. */
  readonly modelId: string;
  /** OpenAI-compatible HTTP(S) endpoint base URL. */
  readonly endpointUrl: string;
  /** Opaque OS keychain credential reference (never a raw secret). */
  readonly credentialKeyRef?: string;
}

/** User profile document persisted under `$KVERIA_CONFIG_PATH/profiles/<id>/profile.json`. */
export interface ProfileConfig {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly vimPreviewEnabled: boolean;
  readonly recentVaultIds: readonly string[];
  /** Identifier of the last active Vault, restored on application restart. */
  readonly activeVaultId?: string;
  /** Canonical manifest path of the last active Vault, restored on restart. */
  readonly activeVaultPath?: string;
  readonly activeProviderId?: string;
  readonly providers: readonly LlmProviderBinding[];
  readonly keymapOverrides: Readonly<Record<string, string>>;
  readonly appearance?: ProfileAppearanceConfig;
  readonly editorBehavior?: ProfileEditorBehaviorConfig;
  readonly workspaceWm?: WorkspaceWmConfig;
  readonly avatar?: ProfileAvatarConfig;
  readonly itemCustomizations?: Readonly<
    Record<string, VaultItemCustomization>
  >;
  readonly fileGroups?: readonly VaultFileGroup[];
  readonly explorerViewMode?: ExplorerViewMode;
  readonly hardwareAcceleration?: boolean;
  readonly airGapped?: boolean;
  readonly globalPluginsEnabled?: boolean;
  readonly plugins?: Readonly<Record<string, ProfilePluginEntry>>;
}

/** Validation outcome for a `VaultManifest` payload. */
export interface VaultValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

/** Input options accepted when creating a new default profile. */
export interface CreateDefaultProfileOptions {
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly createdAt?: string;
  readonly avatar?: ProfileAvatarConfig;
}

const HEX_COLOR_6_RE = /^#[0-9a-fA-F]{6}$/;
const HEX_COLOR_3_RE = /^#[0-9a-fA-F]{3}$/;
const VALID_ACCENT_SEEDS: ReadonlySet<string> = new Set([
  "indigo",
  "blue",
  "teal",
  "emerald",
  "rose",
  "amber",
  "slate",
]);
const VALID_INTERFACE_DENSITIES: ReadonlySet<string> = new Set([
  "comfortable",
  "compact",
]);
const VALID_LINE_WIDTHS: ReadonlySet<string> = new Set([
  "narrow",
  "medium",
  "wide",
]);
const VALID_CORNER_STYLES: ReadonlySet<string> = new Set([
  "sharp",
  "m3",
  "pill",
]);
const VALID_MOTION_SPEEDS: ReadonlySet<string> = new Set([
  "snappy",
  "standard",
  "slow",
  "reduced",
]);
const VALID_VIEW_MODES: ReadonlySet<string> = new Set([
  "live-preview",
  "source",
  "reading",
]);
const VALID_THEME_MODES: ReadonlySet<string> = new Set<string>(THEME_MODES);
const VALID_WORKSPACE_MOD_KEYS: ReadonlySet<string> = new Set(["Alt", "Meta"]);
const VALID_EXPLORER_VIEW_MODES: ReadonlySet<string> = new Set([
  "tree",
  "clusters",
  "graph",
]);
const SAFE_IMAGE_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const SAFE_GROUP_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SAFE_PLUGIN_ID_RE = /^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const VALID_GRANT_MODES: ReadonlySet<string> = new Set([
  "allow",
  "prompt",
  "deny",
]);
const VALID_ATTACHMENT_STORAGE_MODES: ReadonlySet<string> = new Set([
  "relative-assets",
  "same-folder",
  "vault-assets",
]);
const FORBIDDEN_RECORD_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function hasControlCharsOrNul(raw: string): boolean {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function containsUnsafeMarkupOrUrl(raw: string): boolean {
  const lower = raw.toLowerCase();
  return (
    lower.includes("<svg") ||
    lower.includes("javascript:") ||
    lower.includes("data:image/svg")
  );
}

/**
 * Checks whether `value` is a safe bounded raster `data:image/*` base64 URL
 * (`png`, `jpeg`, `webp`, or `gif`), rejecting SVG, script URLs, and oversized payloads.
 *
 * @param value Candidate image data URL string.
 * @returns `true` if `value` is a safe bounded raster image data URL.
 */
export function isSafeRasterImageDataUrl(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  if (
    value.length === 0 ||
    value.length > MAX_AVATAR_IMAGE_DATA_URL_LENGTH ||
    hasControlCharsOrNul(value) ||
    containsUnsafeMarkupOrUrl(value)
  ) {
    return false;
  }
  return SAFE_IMAGE_DATA_URL_RE.test(value);
}

/**
 * Normalizes a 3-digit (`#rgb`) or 6-digit (`#rrggbb`) hex color string to
 * canonical lowercase `#rrggbb`, returning `null` for any invalid input.
 *
 * @param value Candidate hex color string.
 * @returns Normalized lowercase `#rrggbb` hex string, or `null` if invalid.
 */
export function normalizeHexColor(value: unknown): `#${string}` | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (HEX_COLOR_6_RE.test(trimmed)) {
    return trimmed.toLowerCase() as `#${string}`;
  }
  if (HEX_COLOR_3_RE.test(trimmed)) {
    const r = trimmed.charAt(1);
    const g = trimmed.charAt(2);
    const b = trimmed.charAt(3);
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase() as `#${string}`;
  }
  return null;
}

/**
 * Checks whether `value` is a canonical 6-digit `#rrggbb` hex color string.
 *
 * @param value Candidate hex color value.
 * @returns `true` if `value` matches `#rrggbb`.
 */
export function isValidHexColor(value: unknown): value is `#${string}` {
  return typeof value === "string" && HEX_COLOR_6_RE.test(value);
}

/**
 * Checks whether `value` is a valid Material 3 accent seed identifier
 * (either a built-in preset seed or a canonical `#rrggbb` hex color).
 *
 * @param value Candidate accent seed string.
 * @returns `true` when `value` belongs to `AccentSeedId`.
 */
export function isValidAccentSeed(value: unknown): value is AccentSeedId {
  return (
    typeof value === "string" &&
    (VALID_ACCENT_SEEDS.has(value) || HEX_COLOR_6_RE.test(value))
  );
}

/**
 * Normalizes a preset seed or `#rgb`/`#rrggbb` hex color to a canonical `AccentSeedId`.
 *
 * @param value Candidate accent seed or hex string.
 * @param fallback Fallback seed when `value` is invalid (defaults to `"indigo"`).
 * @returns Canonical `AccentSeedId`.
 */
export function normalizeAccentSeed(
  value: unknown,
  fallback: AccentSeedId = "indigo",
): AccentSeedId {
  if (typeof value !== "string") {
    return fallback;
  }
  if (VALID_ACCENT_SEEDS.has(value)) {
    return value as PresetAccentSeedId;
  }
  return normalizeHexColor(value) ?? fallback;
}

function normalizeSafeEmojiOrInitials(
  value: unknown,
  maxLength: number,
  fallback: string,
): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > maxLength ||
    hasControlCharsOrNul(trimmed) ||
    containsUnsafeMarkupOrUrl(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

function normalizeProfileAvatarConfig(raw: unknown): ProfileAvatarConfig {
  if (!isPlainRecord(raw)) {
    return { ...DEFAULT_PROFILE_AVATAR };
  }
  const kind = raw.kind;
  const accentSeed: AccentSeedId = normalizeAccentSeed(
    raw.accentSeed,
    DEFAULT_PROFILE_AVATAR.accentSeed ?? "indigo",
  );

  if (kind === "image") {
    if (isSafeRasterImageDataUrl(raw.value)) {
      return { kind: "image", value: raw.value, accentSeed };
    }
    return { ...DEFAULT_PROFILE_AVATAR, accentSeed };
  }
  if (kind === "emoji") {
    const emoji = normalizeSafeEmojiOrInitials(raw.value, 32, "");
    if (emoji.length > 0) {
      return { kind: "emoji", value: emoji, accentSeed };
    }
    return { ...DEFAULT_PROFILE_AVATAR, accentSeed };
  }
  const initials = normalizeSafeEmojiOrInitials(
    raw.value,
    4,
    DEFAULT_PROFILE_AVATAR.value,
  );
  return { kind: "initials", value: initials, accentSeed };
}

function normalizeItemCustomizations(
  raw: unknown,
): Readonly<Record<string, VaultItemCustomization>> {
  if (!isPlainRecord(raw)) {
    return {};
  }
  const out: Record<string, VaultItemCustomization> = {};
  for (const [itemPath, entry] of Object.entries(raw)) {
    const trimmedPath = itemPath.trim();
    if (
      FORBIDDEN_RECORD_KEYS.has(trimmedPath) ||
      trimmedPath.length === 0 ||
      hasControlCharsOrNul(itemPath) ||
      !isPlainRecord(entry)
    ) {
      continue;
    }
    const iconKind =
      entry.iconKind === "emoji" || entry.iconKind === "image"
        ? entry.iconKind
        : undefined;
    let iconValue: string | undefined;
    if (iconKind === "image") {
      if (isSafeRasterImageDataUrl(entry.iconValue)) {
        iconValue = entry.iconValue;
      }
    } else if (typeof entry.iconValue === "string") {
      const candidate = normalizeSafeEmojiOrInitials(entry.iconValue, 32, "");
      if (candidate.length > 0) {
        iconValue = candidate;
      }
    }
    const colorToken: AccentSeedId | "default" | undefined =
      entry.colorToken === "default"
        ? "default"
        : typeof entry.colorToken === "string" &&
            (VALID_ACCENT_SEEDS.has(entry.colorToken) ||
              normalizeHexColor(entry.colorToken) !== null)
          ? normalizeAccentSeed(entry.colorToken)
          : undefined;

    if (
      (iconKind !== undefined && iconValue !== undefined) ||
      colorToken !== undefined
    ) {
      out[trimmedPath] = {
        ...(iconKind !== undefined && iconValue !== undefined
          ? { iconKind, iconValue }
          : {}),
        ...(colorToken !== undefined ? { colorToken } : {}),
      };
    }
  }
  return out;
}

function normalizeVaultFileGroups(raw: unknown): readonly VaultFileGroup[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seenIds = new Set<string>();
  const out: VaultFileGroup[] = [];
  for (const entry of raw) {
    if (!isPlainRecord(entry)) {
      continue;
    }
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!SAFE_GROUP_ID_RE.test(id) || seenIds.has(id)) {
      continue;
    }
    const name = normalizeSafeEmojiOrInitials(entry.name, 80, "");
    if (name.length === 0) {
      continue;
    }
    const colorToken: AccentSeedId = normalizeAccentSeed(
      entry.colorToken,
      "indigo",
    );
    const iconEmoji =
      typeof entry.iconEmoji === "string"
        ? normalizeSafeEmojiOrInitials(entry.iconEmoji, 32, "")
        : "";
    const collapsed =
      typeof entry.collapsed === "boolean" ? entry.collapsed : false;
    const memberPaths: string[] = [];
    const seenMembers = new Set<string>();
    if (Array.isArray(entry.memberPaths)) {
      for (const mp of entry.memberPaths) {
        if (
          typeof mp === "string" &&
          mp.trim().length > 0 &&
          !hasControlCharsOrNul(mp) &&
          !seenMembers.has(mp.trim())
        ) {
          const cleanMember = mp.trim();
          seenMembers.add(cleanMember);
          memberPaths.push(cleanMember);
        }
      }
    }
    seenIds.add(id);
    out.push({
      id,
      name,
      colorToken,
      ...(iconEmoji.length > 0 ? { iconEmoji } : {}),
      collapsed,
      memberPaths,
    });
  }
  return out;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function isSafeSourceRefId(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    !hasControlCharsOrNul(trimmed) &&
    !FORBIDDEN_RECORD_KEYS.has(trimmed) &&
    !trimmed.includes("/") &&
    !trimmed.includes("\\") &&
    trimmed !== "." &&
    trimmed !== ".."
  );
}

function normalizeSafeStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      continue;
    }
    const trimmed = item.trim();
    if (
      trimmed.length > 0 &&
      !hasControlCharsOrNul(trimmed) &&
      !FORBIDDEN_RECORD_KEYS.has(trimmed) &&
      !seen.has(trimmed)
    ) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function normalizePluginGrants(
  raw: unknown,
): Record<string, CapabilityGrantMode> {
  const out: Record<string, CapabilityGrantMode> = {};
  if (!isPlainRecord(raw)) {
    return out;
  }
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (FORBIDDEN_RECORD_KEYS.has(key)) {
      continue;
    }
    const cleanKey = key.trim();
    if (
      cleanKey.length === 0 ||
      FORBIDDEN_RECORD_KEYS.has(cleanKey) ||
      hasControlCharsOrNul(cleanKey)
    ) {
      continue;
    }
    const mode = raw[key];
    if (typeof mode === "string" && VALID_GRANT_MODES.has(mode)) {
      out[cleanKey] = mode as CapabilityGrantMode;
    }
  }
  return out;
}

function normalizePluginConsentRecord(
  raw: unknown,
): ProfilePluginConsentRecord | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const approvedCapabilities = normalizeSafeStringList(
    raw.approvedCapabilities,
  );
  if (approvedCapabilities === undefined) {
    return undefined;
  }
  const consentedAt =
    typeof raw.consentedAt === "string" &&
    raw.consentedAt.trim().length > 0 &&
    !hasControlCharsOrNul(raw.consentedAt)
      ? raw.consentedAt.trim()
      : new Date(0).toISOString();
  const approvedVersion =
    typeof raw.approvedVersion === "string" &&
    raw.approvedVersion.trim().length > 0 &&
    !hasControlCharsOrNul(raw.approvedVersion)
      ? raw.approvedVersion.trim()
      : undefined;
  const approvedManifestSha256 =
    typeof raw.approvedManifestSha256 === "string" &&
    SHA256_HEX_RE.test(raw.approvedManifestSha256.trim())
      ? raw.approvedManifestSha256.trim().toLowerCase()
      : undefined;
  return {
    approvedCapabilities,
    ...(approvedVersion !== undefined ? { approvedVersion } : {}),
    ...(approvedManifestSha256 !== undefined ? { approvedManifestSha256 } : {}),
    consentedAt,
  };
}

function normalizeProfilePlugins(
  raw: unknown,
): Record<string, ProfilePluginEntry> {
  const out: Record<string, ProfilePluginEntry> = {};
  if (!isPlainRecord(raw)) {
    return out;
  }
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (FORBIDDEN_RECORD_KEYS.has(key)) {
      continue;
    }
    const cleanId = key.trim();
    if (!SAFE_PLUGIN_ID_RE.test(cleanId)) {
      continue;
    }
    const entry = raw[key];
    if (!isPlainRecord(entry)) {
      continue;
    }
    const enabled = typeof entry.enabled === "boolean" ? entry.enabled : false;
    const grants = normalizePluginGrants(entry.grants);
    const allowedVaultIds = normalizeSafeStringList(entry.allowedVaultIds);
    const allowedSourceRefIds = normalizeSafeStringList(
      entry.allowedSourceRefIds,
    );
    const pinnedBundleSha256 =
      typeof entry.pinnedBundleSha256 === "string" &&
      SHA256_HEX_RE.test(entry.pinnedBundleSha256.trim())
        ? entry.pinnedBundleSha256.trim().toLowerCase()
        : undefined;
    const pinnedManifestSha256 =
      typeof entry.pinnedManifestSha256 === "string" &&
      SHA256_HEX_RE.test(entry.pinnedManifestSha256.trim())
        ? entry.pinnedManifestSha256.trim().toLowerCase()
        : undefined;
    const consent = normalizePluginConsentRecord(entry.consent);
    out[cleanId] = {
      enabled,
      grants,
      ...(allowedVaultIds !== undefined ? { allowedVaultIds } : {}),
      ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
      ...(pinnedBundleSha256 !== undefined ? { pinnedBundleSha256 } : {}),
      ...(pinnedManifestSha256 !== undefined ? { pinnedManifestSha256 } : {}),
      ...(consent !== undefined ? { consent } : {}),
    };
  }
  return out;
}

function normalizeVaultPluginOverrides(
  raw: unknown,
  manifestLabel: string,
): Record<string, VaultPluginOverride> {
  if (!isPlainRecord(raw)) {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "pluginOverrides" must be an object.`,
    );
  }
  const out: Record<string, VaultPluginOverride> = {};
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (FORBIDDEN_RECORD_KEYS.has(key)) {
      throw new Error(
        `Invalid vault manifest at ${manifestLabel}: forbidden pluginOverrides key "${key}".`,
      );
    }
    if (!SAFE_PLUGIN_ID_RE.test(key)) {
      throw new Error(
        `Invalid vault manifest at ${manifestLabel}: invalid pluginId "${key}" in pluginOverrides.`,
      );
    }
    const entry = raw[key];
    if (!isPlainRecord(entry)) {
      throw new Error(
        `Invalid vault manifest at ${manifestLabel}: pluginOverrides["${key}"] must be an object.`,
      );
    }
    if (entry.enabled !== undefined && typeof entry.enabled !== "boolean") {
      throw new Error(
        `Invalid vault manifest at ${manifestLabel}: pluginOverrides["${key}"].enabled must be a boolean.`,
      );
    }
    let grants: Record<string, CapabilityGrantMode> | undefined;
    if (entry.grants !== undefined) {
      if (!isPlainRecord(entry.grants)) {
        throw new Error(
          `Invalid vault manifest at ${manifestLabel}: pluginOverrides["${key}"].grants must be an object.`,
        );
      }
      grants = {};
      for (const cap of Object.getOwnPropertyNames(entry.grants)) {
        if (FORBIDDEN_RECORD_KEYS.has(cap)) {
          throw new Error(
            `Invalid vault manifest at ${manifestLabel}: forbidden grant key "${cap}".`,
          );
        }
        const mode = entry.grants[cap];
        if (typeof mode !== "string" || !VALID_GRANT_MODES.has(mode)) {
          throw new Error(
            `Invalid vault manifest at ${manifestLabel}: pluginOverrides["${key}"].grants["${cap}"] must be "allow", "prompt", or "deny".`,
          );
        }
        grants[cap] = mode as CapabilityGrantMode;
      }
    }
    let allowedSourceRefIds: string[] | undefined;
    if (entry.allowedSourceRefIds !== undefined) {
      if (!isStringArray(entry.allowedSourceRefIds)) {
        throw new Error(
          `Invalid vault manifest at ${manifestLabel}: pluginOverrides["${key}"].allowedSourceRefIds must be an array of strings.`,
        );
      }
      for (const id of entry.allowedSourceRefIds) {
        if (!isSafeSourceRefId(id)) {
          throw new Error(
            `Invalid vault manifest at ${manifestLabel}: pluginOverrides["${key}"].allowedSourceRefIds contains invalid identifier "${id}".`,
          );
        }
      }
      allowedSourceRefIds = normalizeSafeStringList(entry.allowedSourceRefIds);
    }
    out[key] = {
      ...(entry.enabled !== undefined ? { enabled: entry.enabled } : {}),
      ...(grants !== undefined ? { grants } : {}),
      ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
    };
  }
  return out;
}

function pickNonEmptyString(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && !trimmed.includes("\0") ? trimmed : fallback;
}

function pickBoundedNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
  integerOnly = false,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  if (integerOnly && !Number.isInteger(value)) {
    return fallback;
  }
  return value >= min && value <= max ? value : fallback;
}

function normalizeAppearanceConfig(raw: unknown): ProfileAppearanceConfig {
  const rec = isPlainRecord(raw) ? raw : {};
  const cornerCandidate = rec.cornerStyle;
  const cornerStyle: CornerStyle =
    typeof cornerCandidate === "string" &&
    VALID_CORNER_STYLES.has(cornerCandidate)
      ? (cornerCandidate as CornerStyle)
      : (DEFAULT_PROFILE_APPEARANCE.cornerStyle ?? "m3");
  const motionCandidate = rec.motionSpeed;
  const motionSpeed: MotionSpeedMode =
    typeof motionCandidate === "string" &&
    VALID_MOTION_SPEEDS.has(motionCandidate)
      ? (motionCandidate as MotionSpeedMode)
      : (DEFAULT_PROFILE_APPEARANCE.motionSpeed ?? "standard");

  return {
    accentSeed: normalizeAccentSeed(
      rec.accentSeed,
      DEFAULT_PROFILE_APPEARANCE.accentSeed,
    ),
    uiFontFamily: pickNonEmptyString(
      rec.uiFontFamily,
      DEFAULT_PROFILE_APPEARANCE.uiFontFamily,
    ),
    uiFontSizePx: pickBoundedNumber(
      rec.uiFontSizePx,
      10,
      32,
      DEFAULT_PROFILE_APPEARANCE.uiFontSizePx,
    ),
    editorFontFamily: pickNonEmptyString(
      rec.editorFontFamily,
      DEFAULT_PROFILE_APPEARANCE.editorFontFamily,
    ),
    editorFontSizePx: pickBoundedNumber(
      rec.editorFontSizePx,
      10,
      36,
      DEFAULT_PROFILE_APPEARANCE.editorFontSizePx,
    ),
    editorLineHeight: pickBoundedNumber(
      rec.editorLineHeight,
      1.0,
      3.0,
      DEFAULT_PROFILE_APPEARANCE.editorLineHeight,
    ),
    monoFontFamily: pickNonEmptyString(
      rec.monoFontFamily,
      DEFAULT_PROFILE_APPEARANCE.monoFontFamily,
    ),
    monoFontSizePx: pickBoundedNumber(
      rec.monoFontSizePx,
      10,
      32,
      DEFAULT_PROFILE_APPEARANCE.monoFontSizePx,
    ),
    readableLineWidth:
      typeof rec.readableLineWidth === "string" &&
      VALID_LINE_WIDTHS.has(rec.readableLineWidth)
        ? (rec.readableLineWidth as LineWidthMode)
        : DEFAULT_PROFILE_APPEARANCE.readableLineWidth,
    density:
      typeof rec.density === "string" &&
      VALID_INTERFACE_DENSITIES.has(rec.density)
        ? (rec.density as InterfaceDensity)
        : DEFAULT_PROFILE_APPEARANCE.density,
    cornerStyle,
    motionSpeed,
    graph: normalizeGraphCanvasConfigPatch(rec.graph),
    canvas: normalizeCanvasSurfaceConfigPatch(rec.canvas),
    ...(normalizePluginThemeSelectionId(rec.themeId) !== undefined
      ? { themeId: normalizePluginThemeSelectionId(rec.themeId) }
      : {}),
  };
}

/**
 * Merges a partial appearance update into an existing profile appearance
 * configuration while preserving sparse Graph/Canvas patches.
 *
 * Empty `graph` or `canvas` patch objects reset those sections to defaults.
 *
 * @param base Existing normalized profile appearance.
 * @param patch Partial appearance update.
 * @returns Merged normalized appearance configuration.
 */
export function mergeProfileAppearancePatch(
  base: ProfileAppearanceConfig | undefined,
  patch: Partial<ProfileAppearanceConfig>,
): ProfileAppearanceConfig {
  const normalizedBase = normalizeAppearanceConfig(base ?? {});
  const graphPatch = patch.graph;
  const canvasPatch = patch.canvas;
  return normalizeAppearanceConfig({
    ...normalizedBase,
    ...patch,
    graph:
      graphPatch !== undefined
        ? Object.keys(normalizeGraphCanvasConfigPatch(graphPatch)).length === 0
          ? {}
          : mergeGraphCanvasConfigPatch(normalizedBase.graph, graphPatch)
        : normalizedBase.graph,
    canvas:
      canvasPatch !== undefined
        ? Object.keys(normalizeCanvasSurfaceConfigPatch(canvasPatch)).length ===
          0
          ? {}
          : mergeCanvasSurfaceConfigPatch(normalizedBase.canvas, canvasPatch)
        : normalizedBase.canvas,
  });
}

function normalizeEditorBehaviorConfig(
  raw: unknown,
): ProfileEditorBehaviorConfig {
  const rec = isPlainRecord(raw) ? raw : {};
  return {
    autoSave:
      typeof rec.autoSave === "boolean"
        ? rec.autoSave
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.autoSave,
    spellcheck:
      typeof rec.spellcheck === "boolean"
        ? rec.spellcheck
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.spellcheck,
    showLineNumbers:
      typeof rec.showLineNumbers === "boolean"
        ? rec.showLineNumbers
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.showLineNumbers,
    showInlineTitle:
      typeof rec.showInlineTitle === "boolean"
        ? rec.showInlineTitle
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.showInlineTitle,
    tabSize: pickBoundedNumber(
      rec.tabSize,
      1,
      8,
      DEFAULT_PROFILE_EDITOR_BEHAVIOR.tabSize,
      true,
    ),
    autoPairBrackets:
      typeof rec.autoPairBrackets === "boolean"
        ? rec.autoPairBrackets
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.autoPairBrackets,
    defaultViewMode:
      typeof rec.defaultViewMode === "string" &&
      VALID_VIEW_MODES.has(rec.defaultViewMode)
        ? (rec.defaultViewMode as EditorDefaultViewMode)
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.defaultViewMode,
  };
}

function normalizeWorkspaceWmConfig(raw: unknown): WorkspaceWmConfig {
  const rec = isPlainRecord(raw) ? raw : {};
  return {
    modKey:
      typeof rec.modKey === "string" && VALID_WORKSPACE_MOD_KEYS.has(rec.modKey)
        ? (rec.modKey as ProfileWorkspaceModKey)
        : DEFAULT_WORKSPACE_WM_CONFIG.modKey,
    enableDragToDock:
      typeof rec.enableDragToDock === "boolean"
        ? rec.enableDragToDock
        : DEFAULT_WORKSPACE_WM_CONFIG.enableDragToDock,
  };
}

function normalizeOptionalActiveVaultId(raw: unknown): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 64 ||
    hasControlCharsOrNul(trimmed) ||
    !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

function normalizeOptionalActiveVaultPath(raw: unknown): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 4096 ||
    hasControlCharsOrNul(trimmed) ||
    !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(trimmed) ||
    trimmed.split(/[\\/]+/).includes("..")
  ) {
    return undefined;
  }
  const lower = trimmed.toLowerCase();
  if (!lower.endsWith(".vault.jsonc") && !lower.endsWith(".jsonc")) {
    return undefined;
  }
  return trimmed;
}

const PROVIDER_BINDING_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const CREDENTIAL_KEY_REF_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

function normalizeProviderBindings(raw: unknown): LlmProviderBinding[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: LlmProviderBinding[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!isPlainRecord(entry)) {
      continue;
    }
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!PROVIDER_BINDING_ID_RE.test(id) || seen.has(id)) {
      continue;
    }
    const kind = entry.kind === "plugin" ? "plugin" : "builtin";
    const modelId =
      typeof entry.modelId === "string" ? entry.modelId.trim() : "";
    const endpointUrl =
      typeof entry.endpointUrl === "string" ? entry.endpointUrl.trim() : "";
    const hasControlChars = (value: string): boolean => {
      for (let i = 0; i < value.length; i += 1) {
        const code = value.charCodeAt(i);
        if (code <= 0x1f || code === 0x7f) {
          return true;
        }
      }
      return false;
    };
    if (
      modelId.length === 0 ||
      hasControlChars(modelId) ||
      endpointUrl.length === 0 ||
      hasControlChars(endpointUrl)
    ) {
      continue;
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(endpointUrl);
    } catch {
      continue;
    }
    if (
      (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") ||
      parsedUrl.username.length > 0 ||
      parsedUrl.password.length > 0
    ) {
      continue;
    }
    const label =
      typeof entry.label === "string" &&
      entry.label.trim().length > 0 &&
      !hasControlChars(entry.label)
        ? entry.label.trim().slice(0, 80)
        : undefined;
    const credentialKeyRef =
      typeof entry.credentialKeyRef === "string" &&
      CREDENTIAL_KEY_REF_RE.test(entry.credentialKeyRef.trim())
        ? entry.credentialKeyRef.trim()
        : undefined;
    seen.add(id);
    out.push({
      id,
      kind,
      ...(label !== undefined ? { label } : {}),
      modelId,
      endpointUrl,
      ...(credentialKeyRef !== undefined ? { credentialKeyRef } : {}),
    });
  }
  return out;
}

/**
 * Normalizes a parsed or partial `ProfileConfig` object, backfilling default
 * appearance, editor behavior, hardware acceleration, air-gap flags, and the
 * restart-restorable active Vault selection for backward-compatible loading.
 *
 * @param raw Raw parsed or partial profile payload.
 * @returns Normalized `ProfileConfig` with all optional customization sections populated.
 * @throws {Error} If `raw` is not a plain object.
 */
export function normalizeProfileConfig(raw: unknown): ProfileConfig {
  if (!isPlainRecord(raw)) {
    throw new Error("Profile configuration must be a JSON object.");
  }

  const locale: LocaleId =
    typeof raw.locale === "string" &&
    (SUPPORTED_LOCALES as readonly string[]).includes(raw.locale)
      ? (raw.locale as LocaleId)
      : "en";
  const theme: ThemeMode =
    typeof raw.theme === "string" && VALID_THEME_MODES.has(raw.theme)
      ? (raw.theme as ThemeMode)
      : "system";
  const id = pickNonEmptyString(raw.id, "default");

  const recentVaultIds: string[] = Array.isArray(raw.recentVaultIds)
    ? raw.recentVaultIds
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item.length > 0 && !item.includes("\0"))
    : [];

  const providers = normalizeProviderBindings(raw.providers);

  const keymapOverrides: Record<string, string> = {};
  if (isPlainRecord(raw.keymapOverrides)) {
    for (const [cmd, chord] of Object.entries(raw.keymapOverrides)) {
      const trimmedCmd = cmd.trim();
      if (
        !FORBIDDEN_RECORD_KEYS.has(trimmedCmd) &&
        trimmedCmd.length > 0 &&
        typeof chord === "string" &&
        chord.trim().length > 0 &&
        !chord.includes("\0")
      ) {
        keymapOverrides[trimmedCmd] = chord.trim();
      }
    }
  }

  const activeProviderId =
    typeof raw.activeProviderId === "string" &&
    raw.activeProviderId.trim().length > 0
      ? raw.activeProviderId.trim()
      : undefined;

  const activeVaultId = normalizeOptionalActiveVaultId(raw.activeVaultId);
  const activeVaultPath = normalizeOptionalActiveVaultPath(raw.activeVaultPath);

  const explorerViewMode: ExplorerViewMode =
    typeof raw.explorerViewMode === "string" &&
    VALID_EXPLORER_VIEW_MODES.has(raw.explorerViewMode)
      ? (raw.explorerViewMode as ExplorerViewMode)
      : "tree";

  return {
    schemaVersion: 1,
    id,
    locale,
    theme,
    vimPreviewEnabled:
      typeof raw.vimPreviewEnabled === "boolean"
        ? raw.vimPreviewEnabled
        : false,
    recentVaultIds,
    ...(activeVaultId !== undefined ? { activeVaultId } : {}),
    ...(activeVaultPath !== undefined ? { activeVaultPath } : {}),
    ...(activeProviderId !== undefined ? { activeProviderId } : {}),
    providers,
    keymapOverrides,
    appearance: normalizeAppearanceConfig(raw.appearance),
    editorBehavior: normalizeEditorBehaviorConfig(raw.editorBehavior),
    workspaceWm: normalizeWorkspaceWmConfig(raw.workspaceWm),
    avatar: normalizeProfileAvatarConfig(raw.avatar),
    itemCustomizations: normalizeItemCustomizations(raw.itemCustomizations),
    fileGroups: normalizeVaultFileGroups(raw.fileGroups),
    explorerViewMode,
    hardwareAcceleration:
      typeof raw.hardwareAcceleration === "boolean"
        ? raw.hardwareAcceleration
        : true,
    airGapped: typeof raw.airGapped === "boolean" ? raw.airGapped : false,
    globalPluginsEnabled:
      typeof raw.globalPluginsEnabled === "boolean"
        ? raw.globalPluginsEnabled
        : true,
    plugins: normalizeProfilePlugins(raw.plugins),
  };
}

/**
 * Builds the zero-config Default Profile created only after onboarding completes.
 * Contains no hardcoded host filesystem paths or API credentials.
 *
 * @param options Initial language and theme selected by the user.
 * @returns Validated `ProfileConfig` ready to persist under `profiles/default/`.
 */
export function createDefaultProfile(
  options: CreateDefaultProfileOptions,
): ProfileConfig {
  return {
    schemaVersion: 1,
    id: "default",
    locale: options.locale,
    theme: options.theme,
    vimPreviewEnabled: false,
    recentVaultIds: [],
    providers: [],
    keymapOverrides: {},
    appearance: {
      ...DEFAULT_PROFILE_APPEARANCE,
      accentSeed: getDefaultAccentSeedForTheme(options.theme),
    },
    editorBehavior: { ...DEFAULT_PROFILE_EDITOR_BEHAVIOR },
    workspaceWm: { ...DEFAULT_WORKSPACE_WM_CONFIG },
    avatar: normalizeProfileAvatarConfig(options.avatar),
    itemCustomizations: {},
    fileGroups: [],
    explorerViewMode: "tree",
    hardwareAcceleration: true,
    airGapped: false,
    globalPluginsEnabled: true,
    plugins: {},
  };
}

/**
 * Returns the effective write access mode for a `SourceRef`, defaulting to
 * `"read-write"` when `access` is omitted for backward compatibility.
 *
 * @param source `SourceRef` descriptor to inspect.
 * @returns `"read-only"` or `"read-write"`.
 */
export function getSourceRefAccess(source: SourceRef): SourceRefAccessMode {
  return source.access === "read-only" ? "read-only" : "read-write";
}

/**
 * Returns whether `.gitignore` filtering is enabled for a `SourceRef`,
 * defaulting to `true` when `respectGitignore` is omitted for backward
 * compatibility.
 *
 * @param source `SourceRef` descriptor to inspect.
 * @returns `true` unless `source.respectGitignore === false`.
 */
export function getSourceRefRespectGitignore(source: SourceRef): boolean {
  return source.respectGitignore !== false;
}

/**
 * Returns whether binary attachments (pasted images / dropped media) may be
 * written inside `source`, defaulting to `true` when `allowBinaryAttachments`
 * is omitted on a writable `SourceRef`.
 *
 * @param source `SourceRef` descriptor to inspect.
 * @returns `true` unless `source.allowBinaryAttachments === false`.
 */
export function getSourceRefAllowBinaryAttachments(source: SourceRef): boolean {
  return source.allowBinaryAttachments !== false;
}

/**
 * Resolves the effective attachment storage mode for a Vault and optional
 * active `SourceRef`, preferring any per-source override over the Vault-level
 * setting and defaulting to `"relative-assets"`.
 *
 * @param manifest Owning `VaultManifest`.
 * @param source Optional active `SourceRef` override.
 * @returns Effective `VaultAttachmentStorageMode`.
 */
export function getVaultAttachmentStorageMode(
  manifest: VaultManifest,
  source?: SourceRef,
): VaultAttachmentStorageMode {
  return (
    source?.attachmentStorageMode ??
    manifest.attachmentStorageMode ??
    "relative-assets"
  );
}

/**
 * Returns whether oversized clipboard bitmap images should be converted to WebP
 * before saving in this Vault (defaults to `false`).
 *
 * @param manifest Owning `VaultManifest`.
 * @returns `true` when `manifest.compressOversizedImages === true`.
 */
export function getVaultCompressOversizedImages(
  manifest: VaultManifest,
): boolean {
  return manifest.compressOversizedImages === true;
}

/**
 * Returns the effective incoming-link rewrite policy when renaming or moving
 * files inside a Vault, defaulting to `"always"`.
 *
 * @param manifest Owning `VaultManifest`.
 * @returns Effective `VaultLinkUpdatePolicy` (`"always"`, `"ask"`, or `"never"`).
 */
export function getVaultLinkUpdatePolicy(
  manifest: VaultManifest,
): VaultLinkUpdatePolicy {
  return manifest.linkUpdatePolicy ?? "always";
}

/**
 * Builds the default writable Managed Vault Home `SourceRef` (`./notes`)
 * provisioned for new or empty Vaults so creation never fails with
 * `SOURCE_NOT_FOUND`.
 *
 * @param options Optional overrides for `id`, `label`, `rootUri`, and globs.
 * @returns Writable `SourceRef` pointing to `./notes` by default.
 */
export function createDefaultManagedVaultHomeSource(
  options: CreateManagedVaultHomeSourceOptions = {},
): SourceRef {
  const cleanId = options.id?.trim();
  const cleanLabel = options.label?.trim();
  const cleanRootUri = options.rootUri?.trim();
  return {
    id:
      cleanId !== undefined && cleanId.length > 0
        ? cleanId
        : DEFAULT_MANAGED_VAULT_HOME_SOURCE_ID,
    label:
      cleanLabel !== undefined && cleanLabel.length > 0 ? cleanLabel : "Notes",
    rootUri:
      cleanRootUri !== undefined && cleanRootUri.length > 0
        ? cleanRootUri
        : "./notes",
    includeGlobs: options.includeGlobs ?? ["**/*.md", "**/*.txt"],
    excludeGlobs: options.excludeGlobs ?? ["**/.git/**", "**/node_modules/**"],
    access: "read-write",
  };
}

/**
 * Generates an optional starter Vault manifest after onboarding completes.
 *
 * @param name Human-friendly display name for the Vault.
 * @param rootUri Parameterized root URI or environment-backed reference (`$KVERIA_VAULT_PATH/quickstart`).
 * @param createdAt Optional ISO-8601 timestamp override for deterministic testing.
 * @returns Initialized `VaultManifest` referencing text and markdown sources.
 * @throws {Error} If `name` or `rootUri` is empty.
 */
export function createQuickstartVaultManifest(
  name: string,
  rootUri: string,
  createdAt = new Date().toISOString(),
): VaultManifest {
  const cleanName = name.trim();
  const cleanUri = rootUri.trim();
  if (cleanName.length === 0 || cleanUri.length === 0) {
    throw new Error("Vault name and rootUri must be non-empty.");
  }
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return {
    schemaVersion: 1,
    id: slug.length > 0 ? slug : "quickstart-vault",
    name: cleanName,
    createdAt,
    relocationHint: "prompt",
    defaultTargetSourceId: "primary-notes",
    newFilePlacement: "active-folder",
    sources: [
      {
        id: "primary-notes",
        label: "Notes",
        rootUri: cleanUri,
        includeGlobs: ["**/*.md", "**/*.txt"],
        excludeGlobs: ["**/.git/**", "**/node_modules/**"],
        access: "read-write",
      },
    ],
  };
}

function isAsciiWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function stripJsoncComments(raw: string): string {
  const input = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const out: string[] = [];
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    if (inString) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push(ch);
      i += 1;
      continue;
    }

    const next = input[i + 1];
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n" && input[i] !== "\r") {
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      let closed = false;
      while (i < input.length) {
        if (input[i] === "*" && input[i + 1] === "/") {
          i += 2;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new Error("Unterminated block comment in JSONC.");
      }
      out.push(" ");
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join("");
}

function stripTrailingCommas(commentFree: string): string {
  const out: string[] = [];
  let inString = false;
  let escaped = false;
  let lastSignificantChar = "";

  for (let i = 0; i < commentFree.length; i += 1) {
    const ch = commentFree[i]!;

    if (inString) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
        lastSignificantChar = '"';
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push(ch);
      continue;
    }

    if (ch === ",") {
      let lookahead = i + 1;
      while (
        lookahead < commentFree.length &&
        isAsciiWhitespace(commentFree[lookahead]!)
      ) {
        lookahead += 1;
      }
      const nextToken = commentFree[lookahead];
      const hasPrecedingValue =
        lastSignificantChar !== "" &&
        lastSignificantChar !== "[" &&
        lastSignificantChar !== "{" &&
        lastSignificantChar !== ",";
      if (hasPrecedingValue && (nextToken === "}" || nextToken === "]")) {
        continue;
      }
    }

    if (!isAsciiWhitespace(ch)) {
      lastSignificantChar = ch;
    }
    out.push(ch);
  }

  return out.join("");
}

/**
 * Parses a JSONC Vault manifest string by stripping `//` line comments,
 * `/* ... *\/` block comments, and trailing commas in linear time.
 *
 * Complexity: Time `O(N)`, Space `O(N)` where `N` is `raw.length`.
 *
 * @param raw Raw JSONC document text.
 * @returns Parsed JSON value.
 * @throws {Error} If a block comment is unterminated or JSON syntax is invalid.
 */
export function parseVaultManifestJsonc(raw: string): unknown {
  const withoutComments = stripJsoncComments(raw);
  const cleanedJson = stripTrailingCommas(withoutComments);
  return JSON.parse(cleanedJson);
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function normalizeParsedSourceRef(raw: unknown, index: number): SourceRef {
  if (!isPlainRecord(raw)) {
    throw new Error(`sources[${index}] must be a JSON object.`);
  }
  if (typeof raw.id !== "string") {
    throw new Error(`sources[${index}].id must be a string.`);
  }
  if (typeof raw.rootUri !== "string") {
    throw new Error(`sources[${index}].rootUri must be a string.`);
  }
  if (raw.label !== undefined && typeof raw.label !== "string") {
    throw new Error(`sources[${index}].label must be a string.`);
  }
  if (raw.includeGlobs !== undefined && !isStringArray(raw.includeGlobs)) {
    throw new Error(
      `sources[${index}].includeGlobs must be an array of strings.`,
    );
  }
  if (raw.excludeGlobs !== undefined && !isStringArray(raw.excludeGlobs)) {
    throw new Error(
      `sources[${index}].excludeGlobs must be an array of strings.`,
    );
  }
  if (
    raw.access !== undefined &&
    raw.access !== "read-write" &&
    raw.access !== "read-only"
  ) {
    throw new Error(
      `sources[${index}].access must be "read-write" or "read-only".`,
    );
  }
  if (
    raw.respectGitignore !== undefined &&
    typeof raw.respectGitignore !== "boolean"
  ) {
    throw new Error(`sources[${index}].respectGitignore must be a boolean.`);
  }
  if (
    raw.allowBinaryAttachments !== undefined &&
    typeof raw.allowBinaryAttachments !== "boolean"
  ) {
    throw new Error(
      `sources[${index}].allowBinaryAttachments must be a boolean.`,
    );
  }
  if (
    raw.attachmentStorageMode !== undefined &&
    (typeof raw.attachmentStorageMode !== "string" ||
      !VALID_ATTACHMENT_STORAGE_MODES.has(raw.attachmentStorageMode))
  ) {
    throw new Error(
      `sources[${index}].attachmentStorageMode must be "relative-assets", "same-folder", or "vault-assets".`,
    );
  }

  return {
    id: raw.id,
    label: typeof raw.label === "string" ? raw.label : raw.id,
    rootUri: raw.rootUri,
    includeGlobs: raw.includeGlobs ?? [],
    excludeGlobs: raw.excludeGlobs ?? [],
    ...(raw.access !== undefined ? { access: raw.access } : {}),
    ...(raw.respectGitignore !== undefined
      ? { respectGitignore: raw.respectGitignore }
      : {}),
    ...(raw.allowBinaryAttachments !== undefined
      ? { allowBinaryAttachments: raw.allowBinaryAttachments }
      : {}),
    ...(raw.attachmentStorageMode !== undefined
      ? {
          attachmentStorageMode:
            raw.attachmentStorageMode as VaultAttachmentStorageMode,
        }
      : {}),
  };
}

/**
 * Validates and normalizes an untrusted parsed JSONC Vault manifest payload
 * into a typed `VaultManifest`, checking top-level structural types before
 * calling `validateVaultManifest`.
 *
 * @param parsed Unknown value returned by `parseVaultManifestJsonc`.
 * @param manifestLabel Display path or identifier included in error messages.
 * @returns Validated `VaultManifest` object.
 * @throws {Error} If top-level fields, `sources` entries, or `validateVaultManifest` invariants fail.
 */
export function parseValidatedVaultManifestRecord(
  parsed: unknown,
  manifestLabel = "manifest",
): VaultManifest {
  if (!isPlainRecord(parsed)) {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: root must be a JSON object.`,
    );
  }
  if (typeof parsed.id !== "string") {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "id" must be a string.`,
    );
  }
  if (typeof parsed.name !== "string") {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "name" must be a string.`,
    );
  }
  if (!Array.isArray(parsed.sources)) {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "sources" must be an array.`,
    );
  }
  if (parsed.createdAt !== undefined && typeof parsed.createdAt !== "string") {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "createdAt" must be a string.`,
    );
  }
  if (
    parsed.relocationHint !== undefined &&
    parsed.relocationHint !== "prompt" &&
    parsed.relocationHint !== "update-manifest"
  ) {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "relocationHint" must be "prompt" or "update-manifest".`,
    );
  }
  if (
    parsed.defaultTargetSourceId !== undefined &&
    typeof parsed.defaultTargetSourceId !== "string"
  ) {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "defaultTargetSourceId" must be a string.`,
    );
  }
  if (
    parsed.newFilePlacement !== undefined &&
    parsed.newFilePlacement !== "active-folder" &&
    parsed.newFilePlacement !== "always-default"
  ) {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "newFilePlacement" must be "active-folder" or "always-default".`,
    );
  }
  if (
    parsed.linkUpdatePolicy !== undefined &&
    parsed.linkUpdatePolicy !== "always" &&
    parsed.linkUpdatePolicy !== "ask" &&
    parsed.linkUpdatePolicy !== "never"
  ) {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "linkUpdatePolicy" must be "always", "ask", or "never".`,
    );
  }
  if (
    parsed.attachmentStorageMode !== undefined &&
    (typeof parsed.attachmentStorageMode !== "string" ||
      !VALID_ATTACHMENT_STORAGE_MODES.has(parsed.attachmentStorageMode))
  ) {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "attachmentStorageMode" must be "relative-assets", "same-folder", or "vault-assets".`,
    );
  }
  if (
    parsed.compressOversizedImages !== undefined &&
    typeof parsed.compressOversizedImages !== "boolean"
  ) {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: "compressOversizedImages" must be a boolean.`,
    );
  }

  let normalizedSources: SourceRef[];
  try {
    normalizedSources = parsed.sources.map((src, idx) =>
      normalizeParsedSourceRef(src, idx),
    );
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid vault manifest at ${manifestLabel}: ${detail}`, {
      cause: error,
    });
  }

  const pluginOverrides =
    parsed.pluginOverrides !== undefined
      ? normalizeVaultPluginOverrides(parsed.pluginOverrides, manifestLabel)
      : undefined;

  const normalizedManifest: VaultManifest = {
    schemaVersion: parsed.schemaVersion as 1,
    id: parsed.id,
    name: parsed.name,
    createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : "",
    relocationHint: parsed.relocationHint ?? "prompt",
    sources: normalizedSources,
    ...(parsed.defaultTargetSourceId !== undefined
      ? { defaultTargetSourceId: parsed.defaultTargetSourceId }
      : {}),
    ...(parsed.newFilePlacement !== undefined
      ? { newFilePlacement: parsed.newFilePlacement }
      : {}),
    ...(parsed.linkUpdatePolicy !== undefined
      ? { linkUpdatePolicy: parsed.linkUpdatePolicy }
      : {}),
    ...(parsed.attachmentStorageMode !== undefined
      ? {
          attachmentStorageMode:
            parsed.attachmentStorageMode as VaultAttachmentStorageMode,
        }
      : {}),
    ...(parsed.compressOversizedImages !== undefined
      ? { compressOversizedImages: parsed.compressOversizedImages }
      : {}),
    ...(parsed.kvcsCommitHorizon !== undefined
      ? { kvcsCommitHorizon: parsed.kvcsCommitHorizon as number }
      : {}),
    ...(pluginOverrides !== undefined ? { pluginOverrides } : {}),
  };

  const validation = validateVaultManifest(normalizedManifest);
  if (!validation.valid) {
    throw new Error(
      `Invalid vault manifest at ${manifestLabel}: ${validation.errors.join("; ")}`,
    );
  }

  return normalizedManifest;
}

/**
 * Validates and normalizes a parsed or partial `VaultManifest` payload,
 * backfilling per-`SourceRef` defaults (`access: "read-write"`,
 * `respectGitignore: true`) for backward-compatible loading.
 *
 * @param raw Raw parsed or partial Vault manifest object.
 * @param manifestLabel Display path or identifier included in error messages.
 * @returns Normalized `VaultManifest` with explicit `SourceRef` defaults populated.
 * @throws {Error} If `raw` fails structural or schema validation.
 */
export function normalizeVaultManifest(
  raw: unknown,
  manifestLabel = "manifest",
): VaultManifest {
  const validated = parseValidatedVaultManifestRecord(raw, manifestLabel);
  return {
    ...validated,
    sources: validated.sources.map((src) => ({
      ...src,
      access: getSourceRefAccess(src),
      respectGitignore: getSourceRefRespectGitignore(src),
    })),
  };
}

/**
 * Validates the structural invariants of a `VaultManifest` object.
 * Ensures schema version, identifiers, non-empty source URI references, and
 * traversal/control-character hygiene for Vault-relative `rootUri` entries.
 *
 * @param input Parsed manifest object to verify.
 * @returns Validation result enumerating all schema violations.
 */
export function validateVaultManifest(
  input: VaultManifest,
): VaultValidationResult {
  const errors: string[] = [];
  if (input.schemaVersion !== 1) {
    errors.push(`Unsupported schemaVersion: ${String(input.schemaVersion)}`);
  }
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(input.id)) {
    errors.push(`Invalid Vault id: ${input.id}`);
  }
  if (input.name.trim().length === 0) {
    errors.push("Vault name must be non-empty.");
  }
  if (input.sources.length === 0) {
    errors.push("Vault manifest must declare at least one SourceRef.");
  }
  const seenSourceIds = new Set<string>();
  for (const src of input.sources) {
    const cleanSourceId = src.id.trim();
    if (
      cleanSourceId.length === 0 ||
      hasControlCharsOrNul(src.id) ||
      FORBIDDEN_RECORD_KEYS.has(cleanSourceId)
    ) {
      errors.push("SourceRef id must be a non-empty safe identifier.");
    } else if (seenSourceIds.has(cleanSourceId)) {
      errors.push(`Duplicate SourceRef id: ${cleanSourceId}`);
    } else {
      seenSourceIds.add(cleanSourceId);
    }
    if (src.rootUri.trim().length === 0) {
      errors.push(`SourceRef ${src.id} must define rootUri.`);
    } else if (hasControlCharsOrNul(src.rootUri)) {
      errors.push(
        `SourceRef ${src.id} rootUri contains illegal control characters.`,
      );
    } else if (isVaultRelativeRootUri(src.rootUri)) {
      try {
        normalizeVaultRelativePath(src.rootUri, { allowRootDot: true });
      } catch (error: unknown) {
        const detail = error instanceof Error ? error.message : String(error);
        errors.push(
          `SourceRef ${src.id} has invalid relative rootUri: ${detail}`,
        );
      }
    }
    if (
      src.access !== undefined &&
      src.access !== "read-write" &&
      src.access !== "read-only"
    ) {
      errors.push(
        `SourceRef ${src.id} access must be "read-write" or "read-only".`,
      );
    }
    if (
      src.respectGitignore !== undefined &&
      typeof src.respectGitignore !== "boolean"
    ) {
      errors.push(`SourceRef ${src.id} respectGitignore must be a boolean.`);
    }
    if (
      src.allowBinaryAttachments !== undefined &&
      typeof src.allowBinaryAttachments !== "boolean"
    ) {
      errors.push(
        `SourceRef ${src.id} allowBinaryAttachments must be a boolean.`,
      );
    }
    if (
      src.attachmentStorageMode !== undefined &&
      !VALID_ATTACHMENT_STORAGE_MODES.has(src.attachmentStorageMode)
    ) {
      errors.push(
        `SourceRef ${src.id} attachmentStorageMode must be "relative-assets", "same-folder", or "vault-assets".`,
      );
    }
  }
  if (input.defaultTargetSourceId !== undefined) {
    if (typeof input.defaultTargetSourceId !== "string") {
      errors.push("defaultTargetSourceId must be a string.");
    } else {
      const cleanDefaultId = input.defaultTargetSourceId.trim();
      if (
        cleanDefaultId.length === 0 ||
        hasControlCharsOrNul(input.defaultTargetSourceId) ||
        FORBIDDEN_RECORD_KEYS.has(cleanDefaultId)
      ) {
        errors.push(
          "defaultTargetSourceId must be a non-empty safe identifier.",
        );
      } else if (
        input.sources.length > 0 &&
        !seenSourceIds.has(cleanDefaultId)
      ) {
        errors.push(
          `defaultTargetSourceId "${cleanDefaultId}" must reference a declared SourceRef id.`,
        );
      }
    }
  }
  if (
    input.newFilePlacement !== undefined &&
    input.newFilePlacement !== "active-folder" &&
    input.newFilePlacement !== "always-default"
  ) {
    errors.push(
      'newFilePlacement must be "active-folder" or "always-default".',
    );
  }
  if (
    input.linkUpdatePolicy !== undefined &&
    input.linkUpdatePolicy !== "always" &&
    input.linkUpdatePolicy !== "ask" &&
    input.linkUpdatePolicy !== "never"
  ) {
    errors.push('linkUpdatePolicy must be "always", "ask", or "never".');
  }
  if (
    input.attachmentStorageMode !== undefined &&
    !VALID_ATTACHMENT_STORAGE_MODES.has(input.attachmentStorageMode)
  ) {
    errors.push(
      'attachmentStorageMode must be "relative-assets", "same-folder", or "vault-assets".',
    );
  }
  if (
    input.compressOversizedImages !== undefined &&
    typeof input.compressOversizedImages !== "boolean"
  ) {
    errors.push("compressOversizedImages must be a boolean.");
  }
  if (
    input.kvcsCommitHorizon !== undefined &&
    (!Number.isInteger(input.kvcsCommitHorizon) || input.kvcsCommitHorizon < 0)
  ) {
    errors.push("kvcsCommitHorizon must be a non-negative integer.");
  }
  if (input.pluginOverrides !== undefined) {
    if (!isPlainRecord(input.pluginOverrides)) {
      errors.push("pluginOverrides must be a plain object.");
    } else {
      for (const pluginId of Object.getOwnPropertyNames(
        input.pluginOverrides,
      )) {
        if (FORBIDDEN_RECORD_KEYS.has(pluginId)) {
          errors.push(`Forbidden pluginOverrides key: ${pluginId}`);
          continue;
        }
        if (!SAFE_PLUGIN_ID_RE.test(pluginId)) {
          errors.push(`Invalid pluginId in pluginOverrides: ${pluginId}`);
          continue;
        }
        const entry = (input.pluginOverrides as Record<string, unknown>)[
          pluginId
        ];
        if (!isPlainRecord(entry)) {
          errors.push(`pluginOverrides.${pluginId} must be an object.`);
          continue;
        }
        if (entry.enabled !== undefined && typeof entry.enabled !== "boolean") {
          errors.push(`pluginOverrides.${pluginId}.enabled must be a boolean.`);
        }
        if (entry.grants !== undefined) {
          if (!isPlainRecord(entry.grants)) {
            errors.push(
              `pluginOverrides.${pluginId}.grants must be an object.`,
            );
          } else {
            for (const cap of Object.getOwnPropertyNames(entry.grants)) {
              if (FORBIDDEN_RECORD_KEYS.has(cap)) {
                errors.push(`Forbidden grant key in pluginOverrides: ${cap}`);
                continue;
              }
              const mode = entry.grants[cap];
              if (typeof mode !== "string" || !VALID_GRANT_MODES.has(mode)) {
                errors.push(
                  `pluginOverrides.${pluginId}.grants.${cap} must be "allow", "prompt", or "deny".`,
                );
              }
            }
          }
        }
        if (entry.allowedSourceRefIds !== undefined) {
          if (!isStringArray(entry.allowedSourceRefIds)) {
            errors.push(
              `pluginOverrides.${pluginId}.allowedSourceRefIds must be an array of strings.`,
            );
          } else {
            for (const sourceId of entry.allowedSourceRefIds) {
              if (!isSafeSourceRefId(sourceId)) {
                errors.push(
                  `pluginOverrides.${pluginId}.allowedSourceRefIds contains invalid identifier "${sourceId}".`,
                );
              }
            }
          }
        }
      }
    }
  }
  return {
    valid: errors.length === 0,
    errors,
  };
}
