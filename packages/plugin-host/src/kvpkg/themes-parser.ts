import { KvpkgError } from "./errors.ts";
import type {
  PluginHostThemeContribution,
  PluginHostThemeEditorSyntax,
  PluginHostThemeFontFamilies,
  PluginHostThemeSyntaxTokens,
  PluginHostThemeTokens,
} from "../host/types.ts";

/** Bounded ceilings enforced by the `.kvpkg` plugin theme parser. */
export const HOST_PLUGIN_THEME_LIMITS = {
  maxThemesPerPlugin: 32,
  maxColorLength: 64,
  maxNameLength: 128,
  maxDescriptionLength: 1024,
  maxAuthorLength: 128,
  maxIdLength: 64,
  maxTokenSetBytes: 16_384,
} as const;

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const THEME_KEYS: ReadonlySet<string> = new Set([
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
const EFFECT_KEYS = [
  "shadowStrength",
  "focusRingWidth",
  "focusRingOpacity",
] as const;
const FONT_KEYS = ["ui", "editor", "mono"] as const;
const SYNTAX_KEYS = [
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
const FONT_FAMILIES: ReadonlySet<string> = new Set([
  "system",
  "sans",
  "serif",
  "mono",
  "rounded",
]);
const THEME_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const DISALLOWED_TEXT_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_RE = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
const RGBA_RE =
  /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0|1|0?\.\d+)\s*\)$/i;
const OKLCH_RE =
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
const SYNTAX_KEY_SET: ReadonlySet<string> = new Set(SYNTAX_KEYS);

interface ParsedColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new KvpkgError("MANIFEST_INVALID", message);
}

function checkObject(
  raw: unknown,
  path: string,
  allowed: ReadonlySet<string>,
): Record<string, unknown> {
  if (!isPlainObject(raw)) {
    fail(`${path} must be a plain object.`);
  }
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) {
      fail(`${path} contains forbidden prototype key "${key}".`);
    }
    if (!allowed.has(key)) {
      fail(`${path} contains unknown key "${key}".`);
    }
  }
  return raw;
}

function parseColor(value: unknown): ParsedColor | null {
  if (typeof value !== "string") {
    return null;
  }
  if (CONTROL_CHAR_RE.test(value)) {
    return null;
  }
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > HOST_PLUGIN_THEME_LIMITS.maxColorLength
  ) {
    return null;
  }
  if (HEX_RE.test(trimmed)) {
    const hex = trimmed.slice(1).toLowerCase();
    const expand = (ch: string): string =>
      ch.length === 1 ? `${ch}${ch}` : ch;
    if (hex.length === 3 || hex.length === 4) {
      return {
        r: Number.parseInt(expand(hex[0] ?? "0"), 16) / 255,
        g: Number.parseInt(expand(hex[1] ?? "0"), 16) / 255,
        b: Number.parseInt(expand(hex[2] ?? "0"), 16) / 255,
        a:
          hex.length === 4
            ? Number.parseInt(expand(hex[3] ?? "f"), 16) / 255
            : 1,
      };
    }
    return {
      r: Number.parseInt(hex.slice(0, 2), 16) / 255,
      g: Number.parseInt(hex.slice(2, 4), 16) / 255,
      b: Number.parseInt(hex.slice(4, 6), 16) / 255,
      a: hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1,
    };
  }
  const rgb = RGB_RE.exec(trimmed);
  if (rgb !== null) {
    const values = [rgb[1], rgb[2], rgb[3]].map(Number);
    if (values.some((channel) => channel < 0 || channel > 255)) {
      return null;
    }
    return {
      r: (values[0] ?? 0) / 255,
      g: (values[1] ?? 0) / 255,
      b: (values[2] ?? 0) / 255,
      a: 1,
    };
  }
  const rgba = RGBA_RE.exec(trimmed);
  if (rgba !== null) {
    const values = [rgba[1], rgba[2], rgba[3]].map(Number);
    const alpha = Number(rgba[4]);
    if (
      values.some((channel) => channel < 0 || channel > 255) ||
      alpha < 0 ||
      alpha > 1
    ) {
      return null;
    }
    return {
      r: (values[0] ?? 0) / 255,
      g: (values[1] ?? 0) / 255,
      b: (values[2] ?? 0) / 255,
      a: alpha,
    };
  }
  const oklch = OKLCH_RE.exec(trimmed);
  if (oklch !== null) {
    const lightRaw = Number(oklch[1]);
    const lightness = oklch[2] === "%" ? lightRaw / 100 : lightRaw;
    const chroma = Number(oklch[3]);
    const hue = Number(oklch[4]);
    const alpha = oklch[5] === undefined ? 1 : Number(oklch[5]);
    if (
      lightness < 0 ||
      lightness > 1 ||
      chroma < 0 ||
      chroma > 0.5 ||
      hue < -360 ||
      hue > 360 ||
      alpha < 0 ||
      alpha > 1
    ) {
      return null;
    }
    const rad = (hue * Math.PI) / 180;
    const okA = chroma * Math.cos(rad);
    const okB = chroma * Math.sin(rad);
    const lp = lightness + 0.3963377774 * okA + 0.2158037573 * okB;
    const mp = lightness - 0.1055613458 * okA - 0.0638541728 * okB;
    const sp = lightness - 0.0894841775 * okA - 1.291485548 * okB;
    const l = lp * lp * lp;
    const m = mp * mp * mp;
    const s = sp * sp * sp;
    const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
    const toSrgb = (channel: number): number => {
      const clamped = Math.min(1, Math.max(0, channel));
      return clamped <= 0.0031308
        ? clamped * 12.92
        : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    };
    return { r: toSrgb(lr), g: toSrgb(lg), b: toSrgb(lb), a: alpha };
  }
  return null;
}

function toLinear(channel: number): number {
  return channel <= 0.04045
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4);
}

function contrast(
  fg: ParsedColor,
  bg: ParsedColor,
  mode: "light" | "dark",
): number {
  const base = mode === "dark" ? { r: 0, g: 0, b: 0 } : { r: 1, g: 1, b: 1 };
  const blend = (
    color: ParsedColor,
    under: { readonly r: number; readonly g: number; readonly b: number },
  ): { readonly r: number; readonly g: number; readonly b: number } =>
    color.a >= 1
      ? { r: color.r, g: color.g, b: color.b }
      : {
          r: color.r * color.a + under.r * (1 - color.a),
          g: color.g * color.a + under.g * (1 - color.a),
          b: color.b * color.a + under.b * (1 - color.a),
        };
  const bgOpaque = blend(bg, base);
  const fgOpaque = blend(fg, bgOpaque);
  const lum = (color: {
    readonly r: number;
    readonly g: number;
    readonly b: number;
  }): number =>
    0.2126 * toLinear(color.r) +
    0.7152 * toLinear(color.g) +
    0.0722 * toLinear(color.b);
  const l1 = lum(fgOpaque);
  const l2 = lum(bgOpaque);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function readColor(
  rec: Record<string, unknown>,
  key: string,
  path: string,
  parsed: Map<string, ParsedColor>,
): string {
  if (!Object.hasOwn(rec, key)) {
    fail(`${path}.${key} is required.`);
  }
  const value = rec[key];
  const color = parseColor(value);
  if (color === null) {
    fail(`${path}.${key} must be a bounded hex/rgb/rgba/oklch color.`);
  }
  parsed.set(path, color);
  return (value as string).trim();
}

function readColorGroup<K extends string>(
  raw: unknown,
  path: string,
  keys: readonly K[],
  parsed: Map<string, ParsedColor>,
): Record<K, string> {
  const rec = checkObject(raw, path, new Set<string>(keys));
  const out = {} as Record<K, string>;
  for (const key of keys) {
    out[key] = readColor(rec, key, `${path}.${key}`, parsed);
  }
  return out;
}

function readNumber(
  rec: Record<string, unknown>,
  key: string,
  path: string,
  min: number,
  max: number,
): number {
  if (!Object.hasOwn(rec, key)) {
    fail(`${path}.${key} is required.`);
  }
  const value = rec[key];
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    fail(`${path}.${key} must be a finite number between ${min} and ${max}.`);
  }
  return value;
}

function readTokens(
  raw: unknown,
  path: string,
  mode: "light" | "dark",
): PluginHostThemeTokens {
  const rec = checkObject(raw, path, TOKEN_KEYS);
  const parsed = new Map<string, ParsedColor>();
  const surfaces = readColorGroup(
    rec.surfaces,
    `${path}.surfaces`,
    SURFACE_KEYS,
    parsed,
  );
  const text = readColorGroup(rec.text, `${path}.text`, TEXT_KEYS, parsed);
  const borders = readColorGroup(
    rec.borders,
    `${path}.borders`,
    BORDER_KEYS,
    parsed,
  );
  const accent = readColorGroup(
    rec.accent,
    `${path}.accent`,
    ACCENT_KEYS,
    parsed,
  );
  const statusRec = checkObject(
    rec.status,
    `${path}.status`,
    new Set<string>(STATUS_KEYS),
  );
  const status = {} as PluginHostThemeTokens["status"];
  for (const statusKey of STATUS_KEYS) {
    const pairPath = `${path}.status.${statusKey}`;
    if (!Object.hasOwn(statusRec, statusKey)) {
      fail(`${pairPath} is required.`);
    }
    const pair = readColorGroup(
      statusRec[statusKey],
      pairPath,
      ["fg", "bg"] as const,
      parsed,
    );
    (status as unknown as Record<string, { fg: string; bg: string }>)[
      statusKey
    ] = pair;
  }
  const effectsRec = checkObject(
    rec.effects,
    `${path}.effects`,
    new Set<string>(EFFECT_KEYS),
  );
  const effects = {
    shadowStrength: readNumber(
      effectsRec,
      "shadowStrength",
      `${path}.effects`,
      0,
      1,
    ),
    focusRingWidth: readNumber(
      effectsRec,
      "focusRingWidth",
      `${path}.effects`,
      1,
      4,
    ),
    focusRingOpacity: readNumber(
      effectsRec,
      "focusRingOpacity",
      `${path}.effects`,
      0.2,
      1,
    ),
  };
  const fontsRec = checkObject(
    rec.fontFamilies,
    `${path}.fontFamilies`,
    new Set<string>(FONT_KEYS),
  );
  const fonts: Record<string, string> = {};
  for (const key of FONT_KEYS) {
    if (!Object.hasOwn(fontsRec, key)) {
      fail(`${path}.fontFamilies.${key} is required.`);
    }
    const candidate = fontsRec[key];
    if (typeof candidate !== "string" || !FONT_FAMILIES.has(candidate)) {
      fail(
        `${path}.fontFamilies.${key} must be one of system, sans, serif, mono, rounded.`,
      );
    }
    fonts[key] = candidate;
  }
  const radiusScale = readNumber(rec, "radiusScale", path, 0, 2);
  const densityScale = readNumber(rec, "densityScale", path, 0.75, 1.5);
  const motionDurationScale = readNumber(
    rec,
    "motionDurationScale",
    path,
    0,
    2,
  );

  const pairs: [string, string, number][] = [];
  for (const key of ["window", "panel", "canvas", "elevated"]) {
    for (const textKey of ["primary", "secondary", "muted", "accent"]) {
      pairs.push([`${path}.text.${textKey}`, `${path}.surfaces.${key}`, 4.5]);
    }
  }
  pairs.push(
    [`${path}.text.inverse`, `${path}.accent.primary`, 4.5],
    [`${path}.text.inverse`, `${path}.accent.hover`, 4.5],
    [`${path}.accent.onContainer`, `${path}.accent.container`, 4.5],
    [`${path}.accent.primary`, `${path}.surfaces.window`, 3],
    [`${path}.accent.primary`, `${path}.surfaces.panel`, 3],
    [`${path}.borders.focus`, `${path}.surfaces.window`, 3],
    [`${path}.borders.focus`, `${path}.surfaces.panel`, 3],
  );
  for (const statusKey of STATUS_KEYS) {
    pairs.push(
      [`${path}.status.${statusKey}.fg`, `${path}.status.${statusKey}.bg`, 4.5],
      [`${path}.status.${statusKey}.fg`, `${path}.surfaces.window`, 3],
      [`${path}.status.${statusKey}.fg`, `${path}.surfaces.panel`, 3],
    );
  }
  for (const [fgPath, bgPath, minRatio] of pairs) {
    const fg = parsed.get(fgPath);
    const bg = parsed.get(bgPath);
    if (fg === undefined || bg === undefined) {
      continue;
    }
    const ratio = contrast(fg, bg, mode);
    if (ratio + 1e-9 < minRatio) {
      fail(
        `${fgPath} contrast ${ratio.toFixed(2)}:1 against ${bgPath} is below required ${minRatio}:1.`,
      );
    }
  }

  return {
    surfaces,
    text,
    borders,
    accent,
    status,
    effects,
    radiusScale,
    densityScale,
    fontFamilies: fonts as unknown as PluginHostThemeFontFamilies,
    motionDurationScale,
  };
}

function readSyntaxTokens(
  raw: unknown,
  path: string,
): PluginHostThemeSyntaxTokens {
  const rec = checkObject(raw, path, SYNTAX_KEY_SET);
  const keys = Object.keys(rec);
  if (keys.length === 0) {
    fail(`${path} must declare at least one syntax token color.`);
  }
  const out: Record<string, string> = {};
  for (const key of keys) {
    const color = parseColor(rec[key]);
    if (color === null) {
      fail(`${path}.${key} must be a bounded hex/rgb/rgba/oklch color.`);
    }
    out[key] = (rec[key] as string).trim();
  }
  return out;
}

function readText(
  value: unknown,
  path: string,
  maxLength: number,
  options: { allowEmpty?: boolean; allowNewlines?: boolean } = {},
): string {
  if (typeof value !== "string" || value.length > maxLength) {
    fail(
      `${path} must be a bounded string of at most ${maxLength} characters.`,
    );
  }
  const pattern =
    options.allowNewlines === true ? CONTROL_CHAR_RE : DISALLOWED_TEXT_RE;
  if (pattern.test(value)) {
    fail(`${path} contains forbidden control characters.`);
  }
  if (options.allowEmpty !== true && value.trim().length === 0) {
    fail(`${path} must not be empty.`);
  }
  return value;
}

/**
 * Validates and normalizes one host plugin theme contribution with parity to
 * the plugin SDK schema, throwing `MANIFEST_INVALID` on the first violation.
 *
 * Time Complexity: O(T), where T is the fixed semantic token count.
 * Space Complexity: O(T).
 *
 * @param raw Raw theme contribution candidate.
 * @param path Diagnostic path prefix.
 * @returns Normalized validated `PluginHostThemeContribution`.
 * @throws {KvpkgError} With `MANIFEST_INVALID` on schema/color/contrast violations.
 */
export function validatePluginHostThemeContribution(
  raw: unknown,
  path = "theme",
): PluginHostThemeContribution {
  const rec = checkObject(raw, path, THEME_KEYS);
  if (typeof rec.id !== "string" || !THEME_ID_RE.test(rec.id)) {
    fail(`${path}.id must be a safe theme token.`);
  }
  if (!Object.hasOwn(rec, "name")) {
    fail(`${path}.name is required.`);
  }
  const name = readText(
    rec.name,
    `${path}.name`,
    HOST_PLUGIN_THEME_LIMITS.maxNameLength,
  );
  let description: string | undefined;
  if (rec.description !== undefined) {
    description = readText(
      rec.description,
      `${path}.description`,
      HOST_PLUGIN_THEME_LIMITS.maxDescriptionLength,
      { allowEmpty: true, allowNewlines: true },
    );
  }
  let author: string | undefined;
  if (rec.author !== undefined) {
    author = readText(
      rec.author,
      `${path}.author`,
      HOST_PLUGIN_THEME_LIMITS.maxAuthorLength,
    );
  }
  let status: "stable" | "preview" | "deprecated" | undefined;
  if (rec.status !== undefined) {
    if (typeof rec.status !== "string" || !VALID_STATUSES.has(rec.status)) {
      fail(`${path}.status must be stable, preview, or deprecated.`);
    }
    status = rec.status as "stable" | "preview" | "deprecated";
  }
  if (
    typeof rec.appearance !== "string" ||
    !VALID_APPEARANCES.has(rec.appearance)
  ) {
    fail(`${path}.appearance must be light, dark, or both.`);
  }
  const appearance = rec.appearance as "light" | "dark" | "both";
  const hasLight = Object.hasOwn(rec, "light") && rec.light !== undefined;
  const hasDark = Object.hasOwn(rec, "dark") && rec.dark !== undefined;
  if (appearance === "light") {
    if (!hasLight) {
      fail(`${path}.light is required when appearance is "light".`);
    }
    if (hasDark) {
      fail(`${path}.dark must be omitted when appearance is "light".`);
    }
  } else if (appearance === "dark") {
    if (!hasDark) {
      fail(`${path}.dark is required when appearance is "dark".`);
    }
    if (hasLight) {
      fail(`${path}.light must be omitted when appearance is "dark".`);
    }
  } else {
    if (!hasLight) {
      fail(`${path}.light is required when appearance is "both".`);
    }
    if (!hasDark) {
      fail(`${path}.dark is required when appearance is "both".`);
    }
  }
  const light = hasLight
    ? readTokens(rec.light, `${path}.light`, "light")
    : undefined;
  const dark = hasDark
    ? readTokens(rec.dark, `${path}.dark`, "dark")
    : undefined;
  let editorSyntax: PluginHostThemeEditorSyntax | undefined;
  if (rec.editorSyntax !== undefined) {
    const syntaxPath = `${path}.editorSyntax`;
    const syntaxRec = checkObject(
      rec.editorSyntax,
      syntaxPath,
      new Set<string>(["light", "dark"]),
    );
    if (syntaxRec.light === undefined && syntaxRec.dark === undefined) {
      fail(`${syntaxPath} must declare light and/or dark syntax tokens.`);
    }
    if (appearance === "light" && syntaxRec.dark !== undefined) {
      fail(`${syntaxPath}.dark must be omitted when appearance is "light".`);
    }
    if (appearance === "dark" && syntaxRec.light !== undefined) {
      fail(`${syntaxPath}.light must be omitted when appearance is "dark".`);
    }
    editorSyntax = {
      ...(syntaxRec.light !== undefined
        ? { light: readSyntaxTokens(syntaxRec.light, `${syntaxPath}.light`) }
        : {}),
      ...(syntaxRec.dark !== undefined
        ? { dark: readSyntaxTokens(syntaxRec.dark, `${syntaxPath}.dark`) }
        : {}),
    };
  }
  const tokenBytes = new TextEncoder().encode(
    JSON.stringify({ light, dark }),
  ).byteLength;
  if (tokenBytes > 2 * HOST_PLUGIN_THEME_LIMITS.maxTokenSetBytes) {
    fail(`${path} exceeds the maximum serialized token byte budget.`);
  }
  return {
    id: rec.id,
    name,
    ...(description !== undefined ? { description } : {}),
    appearance,
    ...(light !== undefined ? { light } : {}),
    ...(dark !== undefined ? { dark } : {}),
    ...(editorSyntax !== undefined ? { editorSyntax } : {}),
    ...(author !== undefined ? { author } : {}),
    ...(status !== undefined ? { status } : {}),
  };
}

/**
 * Parses `manifest.json` `contributes.themes` / `extensions.themes` values with
 * strict capability alignment (`ui:theme`), duplicate rejection, and bounds.
 *
 * Time Complexity: O(N * T), where N is theme count and T is fixed token count.
 * Space Complexity: O(N * T).
 *
 * @param raw Raw `themes` field value.
 * @param fieldName Manifest field label (`contributes` or `extensions`).
 * @param context Optional declared manifest capabilities for alignment checks.
 * @returns Normalized contributions, or `undefined` when omitted.
 * @throws {KvpkgError} With `MANIFEST_INVALID` on malformed or unsafe entries.
 */
export function parsePluginThemesField(
  raw: unknown,
  fieldName: "contributes" | "extensions",
  context?: { readonly declaredCapabilities?: readonly string[] },
): readonly PluginHostThemeContribution[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    fail(`manifest.json ${fieldName}.themes must be an array.`);
  }
  if (raw.length === 0) {
    fail(`manifest.json ${fieldName}.themes must not be empty when present.`);
  }
  if (raw.length > HOST_PLUGIN_THEME_LIMITS.maxThemesPerPlugin) {
    fail(
      `manifest.json ${fieldName}.themes must not exceed ${HOST_PLUGIN_THEME_LIMITS.maxThemesPerPlugin} entries.`,
    );
  }
  if (
    context?.declaredCapabilities !== undefined &&
    !context.declaredCapabilities.includes("ui:theme")
  ) {
    fail(
      `manifest.json ${fieldName}.themes requires manifest.capabilities to declare "ui:theme".`,
    );
  }
  const seenIds = new Set<string>();
  const themes: PluginHostThemeContribution[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const theme = validatePluginHostThemeContribution(
      raw[index],
      `manifest.json ${fieldName}.themes[${index}]`,
    );
    if (seenIds.has(theme.id)) {
      fail(`Duplicate ${fieldName}.themes id "${theme.id}" in manifest.json.`);
    }
    seenIds.add(theme.id);
    themes.push(theme);
  }
  return themes;
}

/**
 * Validates a renderer-bound active plugin theme descriptor array, returning a
 * fresh normalized copy or throwing `MANIFEST_INVALID` on any violation.
 *
 * @param raw Raw active theme descriptors from an IPC catalog.
 * @returns Normalized contributions.
 * @throws {KvpkgError} When any descriptor is unsafe or malformed.
 */
export function parseActivePluginThemeDescriptors(
  raw: unknown,
): readonly PluginHostThemeContribution[] {
  if (!Array.isArray(raw)) {
    fail("Active plugin theme descriptors must be an array.");
  }
  if (raw.length > HOST_PLUGIN_THEME_LIMITS.maxThemesPerPlugin * 32) {
    fail("Active plugin theme descriptors exceed maximum entry count.");
  }
  const seen = new Set<string>();
  const out: PluginHostThemeContribution[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const theme = validatePluginHostThemeContribution(
      raw[index],
      `activeThemes[${index}]`,
    );
    if (seen.has(theme.id)) {
      fail(`Duplicate active plugin theme id "${theme.id}".`);
    }
    seen.add(theme.id);
    out.push(theme);
  }
  return out;
}
