import type { ThemeMode } from "@kveria/core";

/** Maximum number of theme contributions permitted per plugin manifest. */
export const PLUGIN_THEME_MAX_THEMES_PER_PLUGIN = 32;

/** Maximum number of characters in a normalized plugin theme color token. */
export const PLUGIN_THEME_MAX_COLOR_LENGTH = 64;

/** Maximum number of characters in a plugin theme display name. */
export const PLUGIN_THEME_MAX_NAME_LENGTH = 128;

/** Maximum number of characters in a plugin theme description. */
export const PLUGIN_THEME_MAX_DESCRIPTION_LENGTH = 1024;

/** Maximum number of characters in a plugin theme identifier. */
export const PLUGIN_THEME_MAX_ID_LENGTH = 64;

/** Maximum number of characters in a plugin theme author label. */
export const PLUGIN_THEME_MAX_AUTHOR_LENGTH = 128;

/** Maximum serialized UTF-8 byte size of one light/dark token set. */
export const PLUGIN_THEME_MAX_TOKEN_SET_BYTES = 16_384;

/** Allowlisted syntax token keys available to optional `editorSyntax` themes. */
export const PLUGIN_THEME_SYNTAX_TOKEN_KEYS = [
  "keyword",
  "string",
  "number",
  "comment",
  "function",
  "type",
  "variable",
  "constant",
  "operator",
  "punctuation",
  "heading",
  "link",
] as const;

/** Allowlisted editor syntax token identifier. */
export type PluginThemeSyntaxTokenKey =
  (typeof PLUGIN_THEME_SYNTAX_TOKEN_KEYS)[number];

/** Allowlisted host font family identifiers that plugin themes may select. */
export const PLUGIN_THEME_FONT_FAMILY_IDS = [
  "system",
  "sans",
  "serif",
  "mono",
  "rounded",
] as const;

/** Allowlisted host font family identifier. */
export type PluginThemeFontFamilyId =
  (typeof PLUGIN_THEME_FONT_FAMILY_IDS)[number];

/** Host-defined CSS font stacks mapped from {@link PLUGIN_THEME_FONT_FAMILY_IDS}. */
export const PLUGIN_THEME_FONT_FAMILY_STACKS: Readonly<
  Record<PluginThemeFontFamilyId, string>
> = {
  system:
    "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
  sans: "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif",
  serif: 'Georgia, Cambria, "Times New Roman", Times, serif',
  mono: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace",
  rounded: 'ui-rounded, "SF Pro Rounded", "Segoe UI", system-ui, sans-serif',
};

/** Supported light/dark appearance declaration for a plugin theme. */
export type PluginThemeAppearance = "light" | "dark" | "both";

/** Lifecycle status metadata accepted on a plugin theme contribution. */
export type PluginThemeStatus = "stable" | "preview" | "deprecated";

/** Surface color tokens for a plugin theme. */
export interface PluginThemeSurfaceTokens {
  /** Primary application window background. */
  readonly window: string;
  /** Sidebar/panel container background. */
  readonly panel: string;
  /** Main canvas/editor surface background. */
  readonly canvas: string;
  /** Elevated dialog/card/menu background. */
  readonly elevated: string;
  /** Hovered interactive surface background. */
  readonly hover: string;
  /** Pressed/active interactive surface background. */
  readonly active: string;
}

/** Text color tokens for a plugin theme. */
export interface PluginThemeTextTokens {
  /** High-emphasis primary text color. */
  readonly primary: string;
  /** Medium-emphasis secondary text color. */
  readonly secondary: string;
  /** Muted helper/caption text color. */
  readonly muted: string;
  /** Inverse text color used on accent surfaces. */
  readonly inverse: string;
  /** Accent-colored text color. */
  readonly accent: string;
}

/** Border token colors for a plugin theme. */
export interface PluginThemeBorderTokens {
  /** Subtle divider and container border color. */
  readonly subtle: string;
  /** Strong active/input border color. */
  readonly strong: string;
  /** High-contrast focus ring color. */
  readonly focus: string;
}

/** Accent color tokens for a plugin theme. */
export interface PluginThemeAccentTokens {
  /** Primary accent color. */
  readonly primary: string;
  /** Accent hover state color. */
  readonly hover: string;
  /** Accent pressed/active state color. */
  readonly active: string;
  /** Tonal container background derived from the accent. */
  readonly container: string;
  /** Foreground text color placed on {@link container}. */
  readonly onContainer: string;
}

/** Foreground/background status pair used by a plugin theme. */
export interface PluginThemeStatusColorPair {
  /** Status foreground color. */
  readonly fg: string;
  /** Status subtle background color. */
  readonly bg: string;
}

/** Status color tokens for a plugin theme. */
export interface PluginThemeStatusTokens {
  /** Success status colors. */
  readonly success: PluginThemeStatusColorPair;
  /** Warning status colors. */
  readonly warning: PluginThemeStatusColorPair;
  /** Danger/error status colors. */
  readonly danger: PluginThemeStatusColorPair;
  /** Informational status colors. */
  readonly info: PluginThemeStatusColorPair;
}

/** Shadow and focus-ring effect tokens for a plugin theme. */
export interface PluginThemeEffectTokens {
  /** Shadow strength from `0` (none) to `1` (strong). */
  readonly shadowStrength: number;
  /** Focus ring outline width in pixels (`1..4`). */
  readonly focusRingWidth: number;
  /** Focus ring opacity (`0.2..1`). */
  readonly focusRingOpacity: number;
}

/** Host-allowlisted font family selection for a plugin theme. */
export interface PluginThemeFontFamilies {
  /** UI font family identifier. */
  readonly ui: PluginThemeFontFamilyId;
  /** Editor prose font family identifier. */
  readonly editor: PluginThemeFontFamilyId;
  /** Monospace/terminal font family identifier. */
  readonly mono: PluginThemeFontFamilyId;
}

/** Closed, bounded semantic token set for a plugin theme appearance. */
export interface PluginThemeTokens {
  /** Surface background colors. */
  readonly surfaces: PluginThemeSurfaceTokens;
  /** Text colors. */
  readonly text: PluginThemeTextTokens;
  /** Border colors. */
  readonly borders: PluginThemeBorderTokens;
  /** Accent colors. */
  readonly accent: PluginThemeAccentTokens;
  /** Status foreground/background pairs. */
  readonly status: PluginThemeStatusTokens;
  /** Shadow and focus-ring effect tokens. */
  readonly effects: PluginThemeEffectTokens;
  /** Corner radius scale (`0..2`). */
  readonly radiusScale: number;
  /** Spacing/density scale (`0.75..1.5`). */
  readonly densityScale: number;
  /** Font family identifiers restricted to the host allowlist. */
  readonly fontFamilies: PluginThemeFontFamilies;
  /** Motion duration scale (`0..2`) applied while reduced motion is inactive. */
  readonly motionDurationScale: number;
}

/** Partial optional editor syntax tokens for one light/dark appearance. */
export type PluginThemeSyntaxTokens = Readonly<
  Partial<Record<PluginThemeSyntaxTokenKey, string>>
>;

/** Optional light/dark allowlisted editor syntax token colors. */
export interface PluginThemeEditorSyntax {
  /** Syntax token colors used for light appearances. */
  readonly light?: PluginThemeSyntaxTokens;
  /** Syntax token colors used for dark appearances. */
  readonly dark?: PluginThemeSyntaxTokens;
}

/** Validated plugin theme contribution declared in `contributes.themes`. */
export interface PluginThemeContribution {
  /** Stable theme identifier unique within the owning plugin. */
  readonly id: string;
  /** Human-readable theme display name. */
  readonly name: string;
  /** Optional bounded theme description. */
  readonly description?: string;
  /** Light/dark appearance support declared by this theme. */
  readonly appearance: PluginThemeAppearance;
  /** Required when `appearance` is `"light"` or `"both"`. */
  readonly light?: PluginThemeTokens;
  /** Required when `appearance` is `"dark"` or `"both"`. */
  readonly dark?: PluginThemeTokens;
  /** Optional allowlisted editor syntax token colors. */
  readonly editorSyntax?: PluginThemeEditorSyntax;
  /** Optional bounded author attribution. */
  readonly author?: string;
  /** Optional lifecycle status metadata. */
  readonly status?: PluginThemeStatus;
}

/** Validation report returned by plugin theme validators. */
export interface PluginThemeValidationReport {
  /** `true` when no validation errors were found. */
  readonly valid: boolean;
  /** Deterministic validation error messages. */
  readonly errors: readonly string[];
  /** Normalized theme contribution when valid. */
  readonly theme?: PluginThemeContribution;
}

/** Validation report returned by {@link validatePluginThemeTokens}. */
export interface PluginThemeTokensValidationReport {
  /** `true` when no validation errors were found. */
  readonly valid: boolean;
  /** Deterministic validation error messages. */
  readonly errors: readonly string[];
  /** Normalized token set when valid. */
  readonly tokens?: PluginThemeTokens;
}

/** Validation report returned by {@link validatePluginThemesContribution}. */
export interface PluginThemesContributionValidationReport {
  /** `true` when no validation errors were found. */
  readonly valid: boolean;
  /** Deterministic validation error messages. */
  readonly errors: readonly string[];
  /** Normalized theme contributions when valid. */
  readonly themes?: readonly PluginThemeContribution[];
}

/** Parsed sRGB color used for deterministic WCAG contrast validation. */
export interface ParsedPluginThemeColor {
  /** Red channel in the sRGB `0..1` range. */
  readonly r: number;
  /** Green channel in the sRGB `0..1` range. */
  readonly g: number;
  /** Blue channel in the sRGB `0..1` range. */
  readonly b: number;
  /** Alpha channel in the `0..1` range. */
  readonly a: number;
}

/** Minimal active theme entry shape accepted by selection resolution helpers. */
export interface PluginThemeSelectionEntry {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin display name when available. */
  readonly pluginName?: string;
  /** Active semantic plugin version when available. */
  readonly pluginVersion?: string;
  /** Validated theme contribution descriptor. */
  readonly theme: PluginThemeContribution;
}

/** Result of resolving a persisted plugin theme selection against active entries. */
export interface PluginThemeSelectionResolution<
  T extends PluginThemeSelectionEntry = PluginThemeSelectionEntry,
> {
  /** Original persisted selection identifier (`undefined` when none selected). */
  readonly selectionId?: string;
  /** Resolution outcome (`active` with entry, `none`, `missing`, or `invalid`). */
  readonly status: "none" | "active" | "missing" | "invalid";
  /** Matching active entry when `status === "active"`. */
  readonly entry?: T;
}

/** Parsed components of a persisted `plugin:<pluginId>:<themeId>` selection id. */
export interface ParsedPluginThemeSelectionId {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Theme identifier within the owning plugin. */
  readonly themeId: string;
}

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const THEME_CONTRIBUTION_KEYS: ReadonlySet<string> = new Set([
  "id",
  "name",
  "description",
  "appearance",
  "light",
  "dark",
  "editorSyntax",
  "author",
  "status",
]);

const TOKEN_KEYS: ReadonlySet<string> = new Set([
  "surfaces",
  "text",
  "borders",
  "accent",
  "status",
  "effects",
  "radiusScale",
  "densityScale",
  "fontFamilies",
  "motionDurationScale",
]);

const SURFACE_KEYS = [
  "window",
  "panel",
  "canvas",
  "elevated",
  "hover",
  "active",
] as const;
const TEXT_KEYS = [
  "primary",
  "secondary",
  "muted",
  "inverse",
  "accent",
] as const;
const BORDER_KEYS = ["subtle", "strong", "focus"] as const;
const ACCENT_KEYS = [
  "primary",
  "hover",
  "active",
  "container",
  "onContainer",
] as const;
const STATUS_KEYS = ["success", "warning", "danger", "info"] as const;
const STATUS_PAIR_KEYS = ["fg", "bg"] as const;
const EFFECT_KEYS = [
  "shadowStrength",
  "focusRingWidth",
  "focusRingOpacity",
] as const;
const FONT_FAMILY_KEYS = ["ui", "editor", "mono"] as const;
const EDITOR_SYNTAX_KEYS: ReadonlySet<string> = new Set(["light", "dark"]);

const THEME_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SELECTION_ID_RE =
  /^plugin:([a-z0-9]+(?:\.[a-z0-9-]+){1,5}):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const DISALLOWED_TEXT_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_COLOR_RE =
  /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
const RGBA_COLOR_RE =
  /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0|1|0?\.\d+)\s*\)$/i;
const OKLCH_COLOR_RE =
  /^oklch\(\s*(\d+(?:\.\d+)?)(%?)\s+(\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)(?:\s*\/\s*(0|1|0?\.\d+))?\s*\)$/i;
const VALID_APPEARANCES: ReadonlySet<string> = new Set([
  "light",
  "dark",
  "both",
]);
const VALID_STATUSES: ReadonlySet<string> = new Set([
  "stable",
  "preview",
  "deprecated",
]);
const VALID_FONT_FAMILIES: ReadonlySet<string> = new Set(
  PLUGIN_THEME_FONT_FAMILY_IDS,
);
const VALID_SYNTAX_TOKEN_KEYS: ReadonlySet<string> = new Set(
  PLUGIN_THEME_SYNTAX_TOKEN_KEYS,
);

/** Ordered list of every host CSS custom property emitted by the theme compiler. */
export const PLUGIN_THEME_CSS_VARIABLE_NAMES: readonly string[] = [
  "--md-primary",
  "--md-on-primary",
  "--md-primary-container",
  "--md-on-primary-container",
  "--md-secondary-container",
  "--md-on-secondary-container",
  "--md-surface",
  "--md-surface-container-lowest",
  "--md-surface-container-low",
  "--md-surface-container",
  "--md-surface-container-high",
  "--md-surface-container-highest",
  "--md-on-surface",
  "--md-on-surface-variant",
  "--md-outline",
  "--md-outline-variant",
  "--md-shadow-1",
  "--md-shadow-2",
  "--surface-canvas",
  "--surface-panel",
  "--surface-elevated",
  "--surface-code",
  "--text-primary",
  "--text-secondary",
  "--text-muted",
  "--text-accent",
  "--text-inverse",
  "--accent-primary",
  "--accent-hover",
  "--accent-active",
  "--border-subtle",
  "--border-strong",
  "--border-focus",
  "--status-success",
  "--status-warning",
  "--status-danger",
  "--kveria-status-success-bg",
  "--kveria-status-warning-bg",
  "--kveria-status-danger-bg",
  "--kveria-status-info-fg",
  "--kveria-status-info-bg",
  "--kveria-surface-hover",
  "--kveria-surface-active",
  "--kveria-focus-ring-color",
  "--kveria-focus-ring-width",
  "--kveria-focus-ring-opacity",
  "--kveria-radius-sm",
  "--kveria-radius-md",
  "--kveria-radius-lg",
  "--kveria-radius-pill",
  "--kveria-space-unit",
  "--kveria-font-ui",
  "--kveria-font-editor",
  "--kveria-font-mono",
  "--kveria-motion-scale",
  ...PLUGIN_THEME_SYNTAX_TOKEN_KEYS.map((key) => `--kveria-syntax-${key}`),
];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkClosedObject(
  raw: unknown,
  path: string,
  allowedKeys: ReadonlySet<string>,
  errors: string[],
): raw is Record<string, unknown> {
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be a plain object.`);
    return false;
  }
  const keys = Object.keys(raw);
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key)) {
      errors.push(`${path} contains forbidden prototype key "${key}".`);
      return false;
    }
    if (!allowedKeys.has(key)) {
      errors.push(`${path} contains unknown key "${key}".`);
    }
  }
  return true;
}

function readBoundedText(
  value: unknown,
  path: string,
  maxLength: number,
  errors: string[],
  options: {
    readonly allowEmpty?: boolean;
    readonly allowNewlines?: boolean;
  } = {},
): string | undefined {
  if (typeof value !== "string" || value.length > maxLength) {
    errors.push(
      `${path} must be a bounded string of at most ${maxLength} characters.`,
    );
    return undefined;
  }
  const pattern =
    options.allowNewlines === true ? CONTROL_CHAR_RE : DISALLOWED_TEXT_RE;
  if (pattern.test(value)) {
    errors.push(`${path} contains forbidden control characters.`);
    return undefined;
  }
  if (options.allowEmpty !== true && value.trim().length === 0) {
    errors.push(`${path} must not be empty.`);
    return undefined;
  }
  return value;
}

/* c8 ignore start -- color math is covered by theme validation unit tests. */
function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function linearToSrgb(channel: number): number {
  const clamped = clamp01(channel);
  return clamped <= 0.0031308
    ? clamped * 12.92
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

function srgbToLinear(channel: number): number {
  return channel <= 0.04045
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4);
}
/* c8 ignore stop */

/**
 * Parses a bounded CSS color expression restricted to `#hex`, `rgb()`,
 * `rgba()`, or space-separated `oklch()` syntax with optional numeric alpha.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param value Candidate color string.
 * @returns Parsed sRGB color channels, or `null` when rejected.
 */
export function parsePluginThemeColor(
  value: unknown,
): ParsedPluginThemeColor | null {
  if (typeof value !== "string") {
    return null;
  }
  if (CONTROL_CHAR_RE.test(value)) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > PLUGIN_THEME_MAX_COLOR_LENGTH) {
    return null;
  }
  if (HEX_COLOR_RE.test(trimmed)) {
    const hex = trimmed.slice(1).toLowerCase();
    const expand = (input: string): string =>
      input.length === 1 ? `${input}${input}` : input;
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(expand(hex[0] ?? "0"), 16) / 255;
      const g = Number.parseInt(expand(hex[1] ?? "0"), 16) / 255;
      const b = Number.parseInt(expand(hex[2] ?? "0"), 16) / 255;
      const a =
        hex.length === 4 ? Number.parseInt(expand(hex[3] ?? "f"), 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
    const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
    const b = Number.parseInt(hex.slice(4, 6), 16) / 255;
    const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const rgb = RGB_COLOR_RE.exec(trimmed);
  if (rgb !== null) {
    const channels = [rgb[1], rgb[2], rgb[3]].map((part) => Number(part));
    if (channels.some((channel) => channel < 0 || channel > 255)) {
      return null;
    }
    return {
      r: (channels[0] ?? 0) / 255,
      g: (channels[1] ?? 0) / 255,
      b: (channels[2] ?? 0) / 255,
      a: 1,
    };
  }
  const rgba = RGBA_COLOR_RE.exec(trimmed);
  if (rgba !== null) {
    const channels = [rgba[1], rgba[2], rgba[3]].map((part) => Number(part));
    const alpha = Number(rgba[4]);
    if (
      channels.some((channel) => channel < 0 || channel > 255) ||
      !Number.isFinite(alpha) ||
      alpha < 0 ||
      alpha > 1
    ) {
      return null;
    }
    return {
      r: (channels[0] ?? 0) / 255,
      g: (channels[1] ?? 0) / 255,
      b: (channels[2] ?? 0) / 255,
      a: alpha,
    };
  }
  const oklch = OKLCH_COLOR_RE.exec(trimmed);
  if (oklch !== null) {
    const lightnessRaw = Number(oklch[1]);
    const lightness = oklch[2] === "%" ? lightnessRaw / 100 : lightnessRaw;
    const chroma = Number(oklch[3]);
    const hue = Number(oklch[4]);
    const alpha = oklch[5] === undefined ? 1 : Number(oklch[5]);
    if (
      !Number.isFinite(lightness) ||
      lightness < 0 ||
      lightness > 1 ||
      !Number.isFinite(chroma) ||
      chroma < 0 ||
      chroma > 0.5 ||
      !Number.isFinite(hue) ||
      hue < -360 ||
      hue > 360 ||
      !Number.isFinite(alpha) ||
      alpha < 0 ||
      alpha > 1
    ) {
      return null;
    }
    const hueRad = (hue * Math.PI) / 180;
    const okA = chroma * Math.cos(hueRad);
    const okB = chroma * Math.sin(hueRad);
    const lPrime = lightness + 0.3963377774 * okA + 0.2158037573 * okB;
    const mPrime = lightness - 0.1055613458 * okA - 0.0638541728 * okB;
    const sPrime = lightness - 0.0894841775 * okA - 1.291485548 * okB;
    const l = lPrime * lPrime * lPrime;
    const m = mPrime * mPrime * mPrime;
    const s = sPrime * sPrime * sPrime;
    const linearR = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const linearG = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const linearB = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
    return {
      r: linearToSrgb(linearR),
      g: linearToSrgb(linearG),
      b: linearToSrgb(linearB),
      a: alpha,
    };
  }
  return null;
}

/**
 * Tests whether a string is a bounded, allowlisted CSS color token.
 *
 * @param value Candidate color string.
 * @returns `true` when parsed by {@link parsePluginThemeColor}.
 */
export function isValidPluginThemeColor(value: unknown): value is string {
  return parsePluginThemeColor(value) !== null;
}

function compositeOverOpaqueBase(
  color: ParsedPluginThemeColor,
  base: { readonly r: number; readonly g: number; readonly b: number },
): { readonly r: number; readonly g: number; readonly b: number } {
  if (color.a >= 1) {
    return { r: color.r, g: color.g, b: color.b };
  }
  return {
    r: color.r * color.a + base.r * (1 - color.a),
    g: color.g * color.a + base.g * (1 - color.a),
    b: color.b * color.a + base.b * (1 - color.a),
  };
}

function relativeLuminance(color: {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}): number {
  const r = srgbToLinear(color.r);
  const g = srgbToLinear(color.g);
  const b = srgbToLinear(color.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Computes the WCAG 2.x contrast ratio between two parsed theme colors,
 * compositing translucent colors over the supplied appearance base.
 *
 * @param foreground Foreground parsed color.
 * @param background Background parsed color.
 * @param mode Appearance mode used to choose the opaque compositing base.
 * @returns Contrast ratio in the `1..21` range.
 */
export function computePluginThemeContrastRatio(
  foreground: ParsedPluginThemeColor,
  background: ParsedPluginThemeColor,
  mode: "light" | "dark",
): number {
  const base = mode === "dark" ? { r: 0, g: 0, b: 0 } : { r: 1, g: 1, b: 1 };
  const opaqueBg = compositeOverOpaqueBase(background, base);
  const opaqueFg = compositeOverOpaqueBase(foreground, opaqueBg);
  const l1 = relativeLuminance(opaqueFg);
  const l2 = relativeLuminance(opaqueBg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function readColorField(
  record: Record<string, unknown>,
  key: string,
  path: string,
  errors: string[],
  parsed: Map<string, ParsedPluginThemeColor>,
): string | undefined {
  const value = record[key];
  if (typeof value !== "string") {
    errors.push(`${path} must be a bounded color string.`);
    return undefined;
  }
  const color = parsePluginThemeColor(value);
  if (color === null) {
    errors.push(
      `${path} must be a bounded hex/rgb/rgba/oklch color (got "${value.slice(0, 32)}").`,
    );
    return undefined;
  }
  parsed.set(path, color);
  return value.trim();
}

function readColorGroup<K extends string>(
  raw: unknown,
  path: string,
  keys: readonly K[],
  errors: string[],
  parsed: Map<string, ParsedPluginThemeColor>,
): Record<K, string> | undefined {
  const allowed = new Set<string>(keys);
  if (!checkClosedObject(raw, path, allowed, errors)) {
    return undefined;
  }
  const out = {} as Record<K, string>;
  let complete = true;
  for (const key of keys) {
    if (!Object.hasOwn(raw, key)) {
      errors.push(`${path}.${key} is required.`);
      complete = false;
      continue;
    }
    const color = readColorField(raw, key, `${path}.${key}`, errors, parsed);
    if (color === undefined) {
      complete = false;
    } else {
      out[key] = color;
    }
  }
  return complete ? out : undefined;
}

function readStatusGroup(
  raw: unknown,
  path: string,
  errors: string[],
  parsed: Map<string, ParsedPluginThemeColor>,
): PluginThemeStatusTokens | undefined {
  const allowed = new Set<string>(STATUS_KEYS);
  if (!checkClosedObject(raw, path, allowed, errors)) {
    return undefined;
  }
  const result: Record<string, PluginThemeStatusColorPair> = {};
  let complete = true;
  for (const statusKey of STATUS_KEYS) {
    const pathKey = `${path}.${statusKey}`;
    if (!Object.hasOwn(raw, statusKey)) {
      errors.push(`${pathKey} is required.`);
      complete = false;
      continue;
    }
    const pair = readColorGroup(
      raw[statusKey],
      pathKey,
      STATUS_PAIR_KEYS,
      errors,
      parsed,
    );
    if (pair === undefined) {
      complete = false;
    } else {
      result[statusKey] = pair;
    }
  }
  return complete ? (result as unknown as PluginThemeStatusTokens) : undefined;
}

function readBoundedNumber(
  value: unknown,
  path: string,
  min: number,
  max: number,
  errors: string[],
): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    errors.push(`${path} must be a finite number between ${min} and ${max}.`);
    return undefined;
  }
  return value;
}

function readEffectsGroup(
  raw: unknown,
  path: string,
  errors: string[],
): PluginThemeEffectTokens | undefined {
  const allowed = new Set<string>(EFFECT_KEYS);
  if (!checkClosedObject(raw, path, allowed, errors)) {
    return undefined;
  }
  const shadowStrength = Object.hasOwn(raw, "shadowStrength")
    ? readBoundedNumber(
        raw.shadowStrength,
        `${path}.shadowStrength`,
        0,
        1,
        errors,
      )
    : (errors.push(`${path}.shadowStrength is required.`), undefined);
  const focusRingWidth = Object.hasOwn(raw, "focusRingWidth")
    ? readBoundedNumber(
        raw.focusRingWidth,
        `${path}.focusRingWidth`,
        1,
        4,
        errors,
      )
    : (errors.push(`${path}.focusRingWidth is required.`), undefined);
  const focusRingOpacity = Object.hasOwn(raw, "focusRingOpacity")
    ? readBoundedNumber(
        raw.focusRingOpacity,
        `${path}.focusRingOpacity`,
        0.2,
        1,
        errors,
      )
    : (errors.push(`${path}.focusRingOpacity is required.`), undefined);
  if (
    shadowStrength === undefined ||
    focusRingWidth === undefined ||
    focusRingOpacity === undefined
  ) {
    return undefined;
  }
  return { shadowStrength, focusRingWidth, focusRingOpacity };
}

function readFontFamilies(
  raw: unknown,
  path: string,
  errors: string[],
): PluginThemeFontFamilies | undefined {
  const allowed = new Set<string>(FONT_FAMILY_KEYS);
  if (!checkClosedObject(raw, path, allowed, errors)) {
    return undefined;
  }
  const out: Record<string, PluginThemeFontFamilyId> = {};
  let complete = true;
  for (const key of FONT_FAMILY_KEYS) {
    if (!Object.hasOwn(raw, key)) {
      errors.push(`${path}.${key} is required.`);
      complete = false;
      continue;
    }
    const candidate = raw[key];
    if (typeof candidate !== "string" || !VALID_FONT_FAMILIES.has(candidate)) {
      errors.push(
        `${path}.${key} must be one of ${PLUGIN_THEME_FONT_FAMILY_IDS.join(", ")}.`,
      );
      complete = false;
      continue;
    }
    out[key] = candidate as PluginThemeFontFamilyId;
  }
  return complete ? (out as unknown as PluginThemeFontFamilies) : undefined;
}

function validateSyntaxTokens(
  raw: unknown,
  path: string,
  errors: string[],
  parsed: Map<string, ParsedPluginThemeColor>,
): PluginThemeSyntaxTokens | undefined {
  if (!checkClosedObject(raw, path, VALID_SYNTAX_TOKEN_KEYS, errors)) {
    return undefined;
  }
  const keys = Object.keys(raw);
  if (keys.length === 0) {
    errors.push(`${path} must declare at least one syntax token color.`);
    return undefined;
  }
  const out: Record<string, string> = {};
  let complete = true;
  for (const key of keys) {
    const color = readColorField(raw, key, `${path}.${key}`, errors, parsed);
    if (color === undefined) {
      complete = false;
    } else {
      out[key] = color;
    }
  }
  return complete ? out : undefined;
}

interface ContrastRequirement {
  readonly label: string;
  readonly fg: string;
  readonly bg: string;
  readonly minRatio: number;
}

function contrastRequirements(): readonly ContrastRequirement[] {
  const surfaceKeys = [
    "surfaces.window",
    "surfaces.panel",
    "surfaces.canvas",
    "surfaces.elevated",
  ];
  const requirements: ContrastRequirement[] = [];
  for (const textKey of [
    "text.primary",
    "text.secondary",
    "text.muted",
    "text.accent",
  ]) {
    for (const surfaceKey of surfaceKeys) {
      requirements.push({
        label: `${textKey} vs ${surfaceKey}`,
        fg: textKey,
        bg: surfaceKey,
        minRatio: 4.5,
      });
    }
  }
  requirements.push(
    {
      label: "text.inverse vs accent.primary",
      fg: "text.inverse",
      bg: "accent.primary",
      minRatio: 4.5,
    },
    {
      label: "text.inverse vs accent.hover",
      fg: "text.inverse",
      bg: "accent.hover",
      minRatio: 4.5,
    },
    {
      label: "accent.onContainer vs accent.container",
      fg: "accent.onContainer",
      bg: "accent.container",
      minRatio: 4.5,
    },
    {
      label: "accent.primary vs surfaces.window",
      fg: "accent.primary",
      bg: "surfaces.window",
      minRatio: 3,
    },
    {
      label: "accent.primary vs surfaces.panel",
      fg: "accent.primary",
      bg: "surfaces.panel",
      minRatio: 3,
    },
    {
      label: "borders.focus vs surfaces.window",
      fg: "borders.focus",
      bg: "surfaces.window",
      minRatio: 3,
    },
    {
      label: "borders.focus vs surfaces.panel",
      fg: "borders.focus",
      bg: "surfaces.panel",
      minRatio: 3,
    },
  );
  for (const statusKey of STATUS_KEYS) {
    requirements.push(
      {
        label: `status.${statusKey}.fg vs status.${statusKey}.bg`,
        fg: `status.${statusKey}.fg`,
        bg: `status.${statusKey}.bg`,
        minRatio: 4.5,
      },
      {
        label: `status.${statusKey}.fg vs surfaces.window`,
        fg: `status.${statusKey}.fg`,
        bg: "surfaces.window",
        minRatio: 3,
      },
      {
        label: `status.${statusKey}.fg vs surfaces.panel`,
        fg: `status.${statusKey}.fg`,
        bg: "surfaces.panel",
        minRatio: 3,
      },
    );
  }
  return requirements;
}

function validateContrast(
  parsed: Map<string, ParsedPluginThemeColor>,
  mode: "light" | "dark",
  path: string,
  errors: string[],
): void {
  for (const requirement of contrastRequirements()) {
    const fg = parsed.get(`${path}.${requirement.fg}`);
    const bg = parsed.get(`${path}.${requirement.bg}`);
    if (fg === undefined || bg === undefined) {
      continue;
    }
    const ratio = computePluginThemeContrastRatio(fg, bg, mode);
    if (ratio + 1e-9 < requirement.minRatio) {
      errors.push(
        `${path}: ${requirement.label} contrast ${ratio.toFixed(2)}:1 is below required ${requirement.minRatio}:1.`,
      );
    }
  }
}

/**
 * Validates a closed semantic token set for one light/dark plugin theme
 * appearance, rejecting unknown keys, unsafe colors, out-of-bounds scales, and
 * WCAG contrast violations against surface/status/focus pairs.
 *
 * Time Complexity: O(T), where T is the fixed semantic token count.
 * Space Complexity: O(T).
 *
 * @param raw Raw token object from a manifest or IPC payload.
 * @param path Diagnostic path prefix for validation errors.
 * @param mode Appearance mode used for translucent color contrast compositing.
 * @returns Validation report with normalized tokens when valid.
 */
export function validatePluginThemeTokens(
  raw: unknown,
  path = "tokens",
  mode: "light" | "dark" = "light",
): PluginThemeTokensValidationReport {
  const errors: string[] = [];
  if (!checkClosedObject(raw, path, TOKEN_KEYS, errors)) {
    return { valid: false, errors };
  }
  const parsed = new Map<string, ParsedPluginThemeColor>();
  const surfaces = readColorGroup(
    raw.surfaces,
    `${path}.surfaces`,
    SURFACE_KEYS,
    errors,
    parsed,
  );
  const text = readColorGroup(
    raw.text,
    `${path}.text`,
    TEXT_KEYS,
    errors,
    parsed,
  );
  const borders = readColorGroup(
    raw.borders,
    `${path}.borders`,
    BORDER_KEYS,
    errors,
    parsed,
  );
  const accent = readColorGroup(
    raw.accent,
    `${path}.accent`,
    ACCENT_KEYS,
    errors,
    parsed,
  );
  const status = readStatusGroup(raw.status, `${path}.status`, errors, parsed);
  const effects = readEffectsGroup(raw.effects, `${path}.effects`, errors);
  const fontFamilies = readFontFamilies(
    raw.fontFamilies,
    `${path}.fontFamilies`,
    errors,
  );
  const radiusScale = Object.hasOwn(raw, "radiusScale")
    ? readBoundedNumber(raw.radiusScale, `${path}.radiusScale`, 0, 2, errors)
    : (errors.push(`${path}.radiusScale is required.`), undefined);
  const densityScale = Object.hasOwn(raw, "densityScale")
    ? readBoundedNumber(
        raw.densityScale,
        `${path}.densityScale`,
        0.75,
        1.5,
        errors,
      )
    : (errors.push(`${path}.densityScale is required.`), undefined);
  const motionDurationScale = Object.hasOwn(raw, "motionDurationScale")
    ? readBoundedNumber(
        raw.motionDurationScale,
        `${path}.motionDurationScale`,
        0,
        2,
        errors,
      )
    : (errors.push(`${path}.motionDurationScale is required.`), undefined);

  if (errors.length === 0) {
    validateContrast(parsed, mode, path, errors);
  }

  if (
    errors.length > 0 ||
    surfaces === undefined ||
    text === undefined ||
    borders === undefined ||
    accent === undefined ||
    status === undefined ||
    effects === undefined ||
    fontFamilies === undefined ||
    radiusScale === undefined ||
    densityScale === undefined ||
    motionDurationScale === undefined
  ) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    tokens: {
      surfaces,
      text,
      borders,
      accent,
      status,
      effects,
      radiusScale,
      densityScale,
      fontFamilies,
      motionDurationScale,
    },
  };
}

/**
 * Validates one `contributes.themes` entry including closed schema keys,
 * appearance light/dark completeness, bounded limits, and token validation.
 *
 * Time Complexity: O(T), where T is the fixed semantic token count.
 * Space Complexity: O(T).
 *
 * @param raw Raw theme contribution object.
 * @param path Diagnostic path prefix for validation errors.
 * @returns Validation report with normalized theme contribution when valid.
 */
export function validatePluginThemeContribution(
  raw: unknown,
  path = "theme",
): PluginThemeValidationReport {
  const errors: string[] = [];
  if (!checkClosedObject(raw, path, THEME_CONTRIBUTION_KEYS, errors)) {
    return { valid: false, errors };
  }

  let id: string | undefined;
  if (typeof raw.id !== "string" || !THEME_ID_RE.test(raw.id)) {
    errors.push(
      `${path}.id must match /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/ (safe token).`,
    );
  } else {
    id = raw.id;
  }

  const name = readBoundedText(
    raw.name,
    `${path}.name`,
    PLUGIN_THEME_MAX_NAME_LENGTH,
    errors,
  );

  let description: string | undefined;
  if (raw.description !== undefined) {
    description = readBoundedText(
      raw.description,
      `${path}.description`,
      PLUGIN_THEME_MAX_DESCRIPTION_LENGTH,
      errors,
      { allowEmpty: true, allowNewlines: true },
    );
  }

  let author: string | undefined;
  if (raw.author !== undefined) {
    author = readBoundedText(
      raw.author,
      `${path}.author`,
      PLUGIN_THEME_MAX_AUTHOR_LENGTH,
      errors,
    );
  }

  let status: PluginThemeStatus | undefined;
  if (raw.status !== undefined) {
    if (typeof raw.status !== "string" || !VALID_STATUSES.has(raw.status)) {
      errors.push(
        `${path}.status must be "stable", "preview", or "deprecated".`,
      );
    } else {
      status = raw.status as PluginThemeStatus;
    }
  }

  let appearance: PluginThemeAppearance | undefined;
  if (
    typeof raw.appearance !== "string" ||
    !VALID_APPEARANCES.has(raw.appearance)
  ) {
    errors.push(`${path}.appearance must be "light", "dark", or "both".`);
  } else {
    appearance = raw.appearance as PluginThemeAppearance;
  }

  const hasLight = Object.hasOwn(raw, "light") && raw.light !== undefined;
  const hasDark = Object.hasOwn(raw, "dark") && raw.dark !== undefined;
  if (appearance === "light") {
    if (!hasLight) {
      errors.push(`${path}.light is required when appearance is "light".`);
    }
    if (hasDark) {
      errors.push(`${path}.dark must be omitted when appearance is "light".`);
    }
  } else if (appearance === "dark") {
    if (!hasDark) {
      errors.push(`${path}.dark is required when appearance is "dark".`);
    }
    if (hasLight) {
      errors.push(`${path}.light must be omitted when appearance is "dark".`);
    }
  } else if (appearance === "both") {
    if (!hasLight) {
      errors.push(`${path}.light is required when appearance is "both".`);
    }
    if (!hasDark) {
      errors.push(`${path}.dark is required when appearance is "both".`);
    }
  }

  let light: PluginThemeTokens | undefined;
  let dark: PluginThemeTokens | undefined;
  const lightReport = hasLight
    ? validatePluginThemeTokens(raw.light, `${path}.light`, "light")
    : undefined;
  if (lightReport !== undefined) {
    errors.push(...lightReport.errors);
    light = lightReport.tokens;
  }
  const darkReport = hasDark
    ? validatePluginThemeTokens(raw.dark, `${path}.dark`, "dark")
    : undefined;
  if (darkReport !== undefined) {
    errors.push(...darkReport.errors);
    dark = darkReport.tokens;
  }

  let editorSyntax: PluginThemeEditorSyntax | undefined;
  if (raw.editorSyntax !== undefined) {
    const syntaxPath = `${path}.editorSyntax`;
    if (
      checkClosedObject(
        raw.editorSyntax,
        syntaxPath,
        EDITOR_SYNTAX_KEYS,
        errors,
      )
    ) {
      const syntaxRaw = raw.editorSyntax;
      const syntaxLightRaw = syntaxRaw.light;
      const syntaxDarkRaw = syntaxRaw.dark;
      let syntaxLight: PluginThemeSyntaxTokens | undefined;
      let syntaxDark: PluginThemeSyntaxTokens | undefined;
      if (syntaxLightRaw !== undefined) {
        const syntaxParsed = new Map<string, ParsedPluginThemeColor>();
        syntaxLight = validateSyntaxTokens(
          syntaxLightRaw,
          `${syntaxPath}.light`,
          errors,
          syntaxParsed,
        );
      }
      if (syntaxDarkRaw !== undefined) {
        const syntaxParsed = new Map<string, ParsedPluginThemeColor>();
        syntaxDark = validateSyntaxTokens(
          syntaxDarkRaw,
          `${syntaxPath}.dark`,
          errors,
          syntaxParsed,
        );
      }
      if (appearance === "light" && syntaxDarkRaw !== undefined) {
        errors.push(
          `${syntaxPath}.dark must be omitted when appearance is "light".`,
        );
      }
      if (appearance === "dark" && syntaxLightRaw !== undefined) {
        errors.push(
          `${syntaxPath}.light must be omitted when appearance is "dark".`,
        );
      }
      if (syntaxLightRaw === undefined && syntaxDarkRaw === undefined) {
        errors.push(
          `${syntaxPath} must declare "light" and/or "dark" syntax tokens.`,
        );
      }
      if (
        syntaxLight !== undefined ||
        syntaxDark !== undefined ||
        syntaxLightRaw !== undefined ||
        syntaxDarkRaw !== undefined
      ) {
        editorSyntax = {
          ...(syntaxLight !== undefined ? { light: syntaxLight } : {}),
          ...(syntaxDark !== undefined ? { dark: syntaxDark } : {}),
        };
      }
    }
  }

  if (
    errors.length > 0 ||
    id === undefined ||
    name === undefined ||
    appearance === undefined
  ) {
    return { valid: false, errors };
  }
  const theme: PluginThemeContribution = {
    id,
    name,
    ...(description !== undefined ? { description } : {}),
    appearance,
    ...(light !== undefined ? { light } : {}),
    ...(dark !== undefined ? { dark } : {}),
    ...(editorSyntax !== undefined ? { editorSyntax } : {}),
    ...(author !== undefined ? { author } : {}),
    ...(status !== undefined ? { status } : {}),
  };
  if (
    new TextEncoder().encode(JSON.stringify({ light, dark })).byteLength >
    2 * PLUGIN_THEME_MAX_TOKEN_SET_BYTES
  ) {
    return {
      valid: false,
      errors: [`${path} exceeds the maximum serialized token byte budget.`],
    };
  }
  return { valid: true, errors: [], theme };
}

/**
 * Validates a `contributes.themes` (or `extensions.themes`) array, enforcing
 * non-empty bounds, duplicate id rejection, and manifest `ui:theme` capability
 * declaration alignment.
 *
 * Time Complexity: O(N * T), where N is theme count and T is fixed token count.
 * Space Complexity: O(N * T).
 *
 * @param raw Raw `themes` field value.
 * @param fieldName Manifest section label (`contributes` or `extensions`).
 * @param declaredCapabilities Declared manifest capability names for alignment.
 * @returns Validation report with normalized contributions when valid.
 */
export function validatePluginThemesContribution(
  raw: unknown,
  fieldName: "contributes" | "extensions",
  declaredCapabilities: ReadonlySet<string>,
): PluginThemesContributionValidationReport {
  const errors: string[] = [];
  const path = `${fieldName}.themes`;
  if (raw === undefined) {
    return { valid: true, errors };
  }
  if (!Array.isArray(raw)) {
    return { valid: false, errors: [`${path} must be an array.`] };
  }
  if (raw.length === 0) {
    return {
      valid: false,
      errors: [`${path} must not be empty when present.`],
    };
  }
  if (raw.length > PLUGIN_THEME_MAX_THEMES_PER_PLUGIN) {
    errors.push(
      `${path} must not exceed ${PLUGIN_THEME_MAX_THEMES_PER_PLUGIN} entries.`,
    );
  }
  if (!declaredCapabilities.has("ui:theme")) {
    errors.push(
      `${path} requires manifest.capabilities to declare "ui:theme".`,
    );
  }
  const seenIds = new Set<string>();
  const themes: PluginThemeContribution[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const itemPath = `${path}[${index}]`;
    const report = validatePluginThemeContribution(raw[index], itemPath);
    if (!report.valid || report.theme === undefined) {
      errors.push(...report.errors);
      continue;
    }
    if (seenIds.has(report.theme.id)) {
      errors.push(`${itemPath} duplicates theme id "${report.theme.id}".`);
      continue;
    }
    seenIds.add(report.theme.id);
    themes.push(report.theme);
  }
  if (errors.length > 0) {
    return { valid: false, errors };
  }
  return { valid: true, errors: [], themes };
}

/**
 * Formats the canonical persisted selection identifier (`plugin:<pluginId>:<themeId>`).
 *
 * @param pluginId Owning reverse-DNS plugin identifier.
 * @param themeId Theme contribution identifier.
 * @returns Canonical selection id string.
 */
export function formatPluginThemeSelectionId(
  pluginId: string,
  themeId: string,
): string {
  return `plugin:${pluginId}:${themeId}`;
}

/**
 * Parses a canonical persisted plugin theme selection identifier.
 *
 * @param selectionId Candidate selection identifier.
 * @returns Parsed plugin/theme components, or `null` when malformed.
 */
export function parsePluginThemeSelectionId(
  selectionId: string,
): ParsedPluginThemeSelectionId | null {
  if (
    selectionId.length > 256 ||
    CONTROL_CHAR_RE.test(selectionId) ||
    !selectionId.startsWith("plugin:")
  ) {
    return null;
  }
  const match = SELECTION_ID_RE.exec(selectionId);
  if (match === null) {
    return null;
  }
  const pluginId = match[1];
  const themeId = match[2];
  if (pluginId === undefined || themeId === undefined) {
    return null;
  }
  return { pluginId, themeId };
}

/**
 * Resolves a persisted plugin theme selection against the active plugin theme
 * entries exposed by the host, failing closed when the selection is malformed,
 * missing, or points at an invalid contribution.
 *
 * Time Complexity: O(E * T), where E is active theme entries.
 * Space Complexity: O(1).
 *
 * @param selectionId Persisted selection identifier from Profile appearance.
 * @param entries Active plugin theme entries currently granted `ui:theme`.
 * @returns Resolution status and matching entry when active.
 */
export function resolvePluginThemeSelection<
  T extends PluginThemeSelectionEntry = PluginThemeSelectionEntry,
>(
  selectionId: string | undefined,
  entries: readonly T[] | undefined,
): PluginThemeSelectionResolution<T> {
  if (selectionId === undefined || selectionId.length === 0) {
    return { status: "none" };
  }
  const parsed = parsePluginThemeSelectionId(selectionId);
  if (parsed === null) {
    return { selectionId, status: "invalid" };
  }
  if (entries === undefined) {
    return { selectionId, status: "missing" };
  }
  for (const entry of entries) {
    if (
      entry.pluginId !== parsed.pluginId ||
      entry.theme.id !== parsed.themeId
    ) {
      continue;
    }
    const validation = validatePluginThemeContribution(entry.theme);
    if (!validation.valid || validation.theme === undefined) {
      return { selectionId, status: "invalid" };
    }
    return { selectionId, status: "active", entry };
  }
  return { selectionId, status: "missing" };
}

/**
 * Resolves the concrete light/dark mode for a validated plugin theme given the
 * persisted base built-in theme and system preference.
 *
 * @param theme Validated plugin theme contribution.
 * @param baseTheme Built-in fallback theme mode.
 * @param prefersDark Whether the host prefers a dark color scheme for `system`.
 * @returns Concrete appearance mode (`"light"` or `"dark"`).
 */
export function resolvePluginThemeMode(
  theme: Pick<PluginThemeContribution, "appearance">,
  baseTheme: ThemeMode,
  prefersDark = false,
): "light" | "dark" {
  if (theme.appearance === "light" || theme.appearance === "dark") {
    return theme.appearance;
  }
  const darkModes = new Set([
    "dark",
    "obsidian",
    "midnight",
    "nord",
    "tokyo-night",
    "gruvbox",
    "catppuccin",
    "everforest",
  ]);
  if (darkModes.has(baseTheme)) {
    return "dark";
  }
  if (baseTheme === "system") {
    return prefersDark ? "dark" : "light";
  }
  return "light";
}

function formatScaledRem(value: number): string {
  return `${Math.round(value * 10000) / 10000}rem`;
}

function buildShadow(strength: number): {
  readonly one: string;
  readonly two: string;
} {
  const alphaOne = Math.round((0.08 + strength * 0.24) * 1000) / 1000;
  const alphaTwo = Math.round((0.14 + strength * 0.38) * 1000) / 1000;
  return {
    one: `0 1px 3px rgba(0, 0, 0, ${alphaOne})`,
    two: `0 10px 28px rgba(0, 0, 0, ${alphaTwo})`,
  };
}

/**
 * Compiles a validated plugin theme into a closed map of existing host theme
 * CSS custom properties, emitting only canonical parsed color strings and
 * bounded numeric/allowlisted values (no raw CSS or plugin runtime code).
 *
 * Time Complexity: O(T), where T is the fixed semantic token count.
 * Space Complexity: O(T).
 *
 * @param theme Plugin theme contribution to compile.
 * @param options Concrete appearance mode and reduced-motion posture.
 * @returns Safe host CSS custom property map keyed by allowlisted `--*` names.
 * @throws {Error} When the theme contribution or tokens are invalid.
 */
export function compilePluginThemeToHostVariables(
  theme: PluginThemeContribution,
  options: {
    readonly mode: "light" | "dark";
    readonly reducedMotion?: boolean;
  },
): Readonly<Record<string, string>> {
  const validation = validatePluginThemeContribution(theme);
  if (!validation.valid || validation.theme === undefined) {
    throw new Error(
      `Invalid plugin theme "${String(theme?.id ?? "unknown")}": ${validation.errors.join("; ")}`,
    );
  }
  const normalized = validation.theme;
  const tokens =
    options.mode === "light"
      ? (normalized.light ?? normalized.dark)
      : (normalized.dark ?? normalized.light);
  if (tokens === undefined) {
    throw new Error(`Plugin theme "${normalized.id}" has no tokens for mode.`);
  }
  const shadow = buildShadow(tokens.effects.shadowStrength);
  const radius = tokens.radiusScale;
  const variables: Record<string, string> = {
    "--md-primary": tokens.accent.primary,
    "--md-on-primary": tokens.text.inverse,
    "--md-primary-container": tokens.accent.container,
    "--md-on-primary-container": tokens.accent.onContainer,
    "--md-secondary-container": tokens.accent.container,
    "--md-on-secondary-container": tokens.accent.onContainer,
    "--md-surface": tokens.surfaces.window,
    "--md-surface-container-lowest": tokens.surfaces.elevated,
    "--md-surface-container-low": tokens.surfaces.panel,
    "--md-surface-container": tokens.surfaces.canvas,
    "--md-surface-container-high": tokens.surfaces.hover,
    "--md-surface-container-highest": tokens.surfaces.active,
    "--md-on-surface": tokens.text.primary,
    "--md-on-surface-variant": tokens.text.secondary,
    "--md-outline": tokens.borders.strong,
    "--md-outline-variant": tokens.borders.subtle,
    "--md-shadow-1": shadow.one,
    "--md-shadow-2": shadow.two,
    "--surface-canvas": tokens.surfaces.canvas,
    "--surface-panel": tokens.surfaces.panel,
    "--surface-elevated": tokens.surfaces.elevated,
    "--surface-code": tokens.surfaces.panel,
    "--text-primary": tokens.text.primary,
    "--text-secondary": tokens.text.secondary,
    "--text-muted": tokens.text.muted,
    "--text-accent": tokens.text.accent,
    "--text-inverse": tokens.text.inverse,
    "--accent-primary": tokens.accent.primary,
    "--accent-hover": tokens.accent.hover,
    "--accent-active": tokens.accent.active,
    "--border-subtle": tokens.borders.subtle,
    "--border-strong": tokens.borders.strong,
    "--border-focus": tokens.borders.focus,
    "--status-success": tokens.status.success.fg,
    "--status-warning": tokens.status.warning.fg,
    "--status-danger": tokens.status.danger.fg,
    "--kveria-status-success-bg": tokens.status.success.bg,
    "--kveria-status-warning-bg": tokens.status.warning.bg,
    "--kveria-status-danger-bg": tokens.status.danger.bg,
    "--kveria-status-info-fg": tokens.status.info.fg,
    "--kveria-status-info-bg": tokens.status.info.bg,
    "--kveria-surface-hover": tokens.surfaces.hover,
    "--kveria-surface-active": tokens.surfaces.active,
    "--kveria-focus-ring-color": tokens.borders.focus,
    "--kveria-focus-ring-width": `${tokens.effects.focusRingWidth}px`,
    "--kveria-focus-ring-opacity": String(tokens.effects.focusRingOpacity),
    "--kveria-radius-sm": formatScaledRem(0.5 * radius),
    "--kveria-radius-md": formatScaledRem(0.75 * radius),
    "--kveria-radius-lg": formatScaledRem(1.25 * radius),
    "--kveria-radius-pill": "9999px",
    "--kveria-space-unit": formatScaledRem(0.25 * tokens.densityScale),
    "--kveria-font-ui": PLUGIN_THEME_FONT_FAMILY_STACKS[tokens.fontFamilies.ui],
    "--kveria-font-editor":
      PLUGIN_THEME_FONT_FAMILY_STACKS[tokens.fontFamilies.editor],
    "--kveria-font-mono":
      PLUGIN_THEME_FONT_FAMILY_STACKS[tokens.fontFamilies.mono],
    "--kveria-motion-scale":
      options.reducedMotion === true ? "0" : String(tokens.motionDurationScale),
  };
  const syntax =
    options.mode === "light"
      ? normalized.editorSyntax?.light
      : normalized.editorSyntax?.dark;
  if (syntax !== undefined) {
    for (const key of PLUGIN_THEME_SYNTAX_TOKEN_KEYS) {
      const color = syntax[key];
      if (color !== undefined) {
        variables[`--kveria-syntax-${key}`] = color;
      }
    }
  }
  return variables;
}
