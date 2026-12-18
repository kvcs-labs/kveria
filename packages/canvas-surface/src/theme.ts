/** Resolved light/dark color scheme used for canvas paint values. */
export type CanvasThemeMode = "light" | "dark";

/** Theme mode including automatic system-scheme resolution. */
export type CanvasThemeModeInput = CanvasThemeMode | "auto";

/** Semantic paint roles exposed by a resolved {@link CanvasTheme}. */
export type CanvasThemePaintRole =
  | "background"
  | "surface"
  | "surfaceElevated"
  | "surfaceOverlay"
  | "text"
  | "textMuted"
  | "accent"
  | "onAccent"
  | "border"
  | "statusSuccess"
  | "statusWarning"
  | "statusDanger"
  | "selection"
  | "focusRing"
  | "gridLine"
  | "gridMajorLine"
  | "particle"
  | "particleHighlight";

/** Concrete semantic paint values resolved for Canvas 2D/SVG drawing. */
export interface CanvasThemePaint {
  /** Primary canvas background fill. */
  readonly background: string;
  /** Panel-level surface fill. */
  readonly surface: string;
  /** Elevated card/drawer surface fill. */
  readonly surfaceElevated: string;
  /** Translucent or raised overlay surface fill. */
  readonly surfaceOverlay: string;
  /** Primary text/foreground color. */
  readonly text: string;
  /** Secondary/muted text color. */
  readonly textMuted: string;
  /** Brand/accent color. */
  readonly accent: string;
  /** Foreground color intended to sit on top of {@link accent}. */
  readonly onAccent: string;
  /** Subtle border/divider color. */
  readonly border: string;
  /** Success status color. */
  readonly statusSuccess: string;
  /** Warning status color. */
  readonly statusWarning: string;
  /** Danger/error status color. */
  readonly statusDanger: string;
  /** Selection highlight color. */
  readonly selection: string;
  /** Keyboard focus ring color. */
  readonly focusRing: string;
  /** Minor background grid line color. */
  readonly gridLine: string;
  /** Major background grid line color. */
  readonly gridMajorLine: string;
  /** Decorative particle fill color. */
  readonly particle: string;
  /** Highlighted decorative particle fill color. */
  readonly particleHighlight: string;
}

/** Canvas font stack and resolved CSS shorthand values. */
export interface CanvasThemeFonts {
  /** UI font family stack. */
  readonly uiFamily: string;
  /** Monospace font family stack. */
  readonly monoFamily: string;
  /** UI base font size in CSS pixels. */
  readonly uiSizePx: number;
  /** Monospace font size in CSS pixels. */
  readonly monoSizePx: number;
  /** Resolved UI CSS font shorthand. */
  readonly uiFont: string;
  /** Resolved monospace CSS font shorthand. */
  readonly monoFont: string;
}

/** Immutable resolved theme snapshot consumed by canvas entities and layers. */
export interface CanvasTheme {
  /** Effective resolved light/dark mode. */
  readonly mode: CanvasThemeMode;
  /** Effective device pixel ratio after optional clamping. */
  readonly dpr: number;
  /** Semantic paint roles resolved to concrete Canvas paint values. */
  readonly paint: CanvasThemePaint;
  /** Resolved font families, sizes and CSS shorthands. */
  readonly fonts: CanvasThemeFonts;
  /** Whether reduced-motion behavior is active. */
  readonly reducedMotion: boolean;
  /** Motion duration multiplier (`0` when reduced motion is requested). */
  readonly motionScale: number;
  /** Stable cache key derived from all resolved theme inputs. */
  readonly tokenKey: string;
}

/** CSS custom-property or token map accepted by the theme resolver. */
export type CanvasThemeVariableMap = Readonly<
  Record<string, string | number | undefined>
>;

/** Partial font overrides accepted by theme token sources. */
export interface CanvasThemeFontInput {
  /** UI font family stack override. */
  readonly uiFamily?: string;
  /** Monospace font family stack override. */
  readonly monoFamily?: string;
  /** UI font size in CSS pixels. */
  readonly uiSizePx?: number;
  /** Monospace font size in CSS pixels. */
  readonly monoSizePx?: number;
}

/** Inputs accepted by {@link resolveCanvasTheme} and {@link ThemeAdapter}. */
export interface CanvasThemeTokenSource {
  /** Explicit mode or `'auto'` (defaults to system resolution). */
  readonly mode?: CanvasThemeModeInput;
  /** CSS custom properties such as `--md-surface` or `--surface-canvas`. */
  readonly variables?: CanvasThemeVariableMap;
  /** Direct semantic paint overrides. CSS colors, `light-dark()` and OKLCH are accepted. */
  readonly palette?: Partial<CanvasThemePaint>;
  /** Typography overrides. */
  readonly fonts?: CanvasThemeFontInput;
  /** Raw device pixel ratio. Defaults to guarded `window.devicePixelRatio` or `1`. */
  readonly dpr?: number;
  /** Optional upper clamp for {@link CanvasTheme.dpr}. */
  readonly maxDpr?: number;
  /** Explicit reduced-motion state. */
  readonly reducedMotion?: boolean;
  /** Explicit motion scale multiplier. Defaults to `--kveria-motion-scale` or `1`. */
  readonly motionScale?: number;
  /** Explicit system color-scheme used when `mode` is `'auto'`. */
  readonly systemMode?: CanvasThemeMode;
}

/** Options accepted by {@link ThemeAdapter}. */
export interface ThemeAdapterOptions extends CanvasThemeTokenSource {
  /** Notified after resolved theme values change. */
  readonly onChange?: (theme: CanvasTheme) => void;
}

/** Listener notified when a {@link ThemeAdapter} produces a new theme snapshot. */
export type CanvasThemeListener = (theme: CanvasTheme) => void;

const DEFAULT_UI_FONT_FAMILY =
  "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif";
const DEFAULT_MONO_FONT_FAMILY =
  "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace";
const DEFAULT_UI_FONT_SIZE_PX = 14;
const DEFAULT_MONO_FONT_SIZE_PX = 13;

/**
 * Fallback semantic paint palettes aligned with Kveria's Material 3 tokens.
 *
 * The fallback is used only when neither `variables` nor `palette` supplies a
 * value for a semantic role.
 */
export const DEFAULT_CANVAS_THEME_PALETTES: Readonly<
  Record<CanvasThemeMode, CanvasThemePaint>
> = {
  light: {
    background: "#f6f9fe",
    surface: "#eff3f9",
    surfaceElevated: "#feffff",
    surfaceOverlay: "#dce3ef",
    text: "#141820",
    textMuted: "#4c535f",
    accent: "#1f53b8",
    onAccent: "#fcfcfc",
    border: "#c0c8d5",
    statusSuccess: "#006c24",
    statusWarning: "#a45a00",
    statusDanger: "#c21725",
    selection: "#c8e2ff",
    focusRing: "rgba(31, 83, 184, 0.9)",
    gridLine: "rgba(76, 83, 95, 0.14)",
    gridMajorLine: "rgba(76, 83, 95, 0.24)",
    particle: "rgba(31, 83, 184, 0.28)",
    particleHighlight: "rgba(31, 83, 184, 0.58)",
  },
  dark: {
    background: "#060a12",
    surface: "#0b111a",
    surfaceElevated: "#03050a",
    surfaceOverlay: "#192232",
    text: "#e7eaef",
    textMuted: "#aab1c0",
    accent: "#79afff",
    onAccent: "#0a111f",
    border: "#2f3848",
    statusSuccess: "#60bc71",
    statusWarning: "#e4a339",
    statusDanger: "#ff6f69",
    selection: "#052970",
    focusRing: "rgba(121, 175, 255, 0.9)",
    gridLine: "rgba(231, 234, 239, 0.1)",
    gridMajorLine: "rgba(231, 234, 239, 0.18)",
    particle: "rgba(121, 175, 255, 0.28)",
    particleHighlight: "rgba(121, 175, 255, 0.6)",
  },
};

const ROLE_VARIABLE_CANDIDATES: Readonly<
  Record<
    Exclude<
      CanvasThemePaintRole,
      | "gridLine"
      | "gridMajorLine"
      | "particle"
      | "particleHighlight"
      | "focusRing"
    >,
    readonly string[]
  >
> = {
  background: ["--surface-canvas", "--md-surface"],
  surface: ["--surface-panel", "--md-surface-container-low"],
  surfaceElevated: ["--surface-elevated", "--md-surface-container-lowest"],
  surfaceOverlay: ["--md-surface-container-high"],
  text: ["--text-primary", "--md-on-surface"],
  textMuted: ["--text-muted", "--md-on-surface-variant"],
  accent: ["--accent-primary", "--md-primary"],
  onAccent: ["--md-on-primary"],
  border: ["--border-subtle", "--md-outline-variant"],
  statusSuccess: ["--status-success"],
  statusWarning: ["--status-warning"],
  statusDanger: ["--status-danger"],
  selection: ["--canvas-selection", "--md-primary-container"],
};

function clampUnit(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function splitTopLevel(value: string, delimiter: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let index = 0; index < value.length; index++) {
    const char = value[index] ?? "";
    if (quote !== null) {
      if (char === quote && value[index - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "(") {
      depth++;
    } else if (char === ")") {
      if (depth > 0) {
        depth--;
      }
    } else if (char === delimiter && depth === 0) {
      parts.push(value.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

function splitTopLevelWhitespace(value: string): string[] {
  const tokens: string[] = [];
  let depth = 0;
  let current = "";
  for (let index = 0; index < value.length; index++) {
    const char = value[index] ?? "";
    if (char === "(") {
      depth++;
      current += char;
    } else if (char === ")") {
      if (depth > 0) {
        depth--;
      }
      current += char;
    } else if (/\s/.test(char) && depth === 0) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += char;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function findMatchingParen(value: string, openIndex: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let index = openIndex; index < value.length; index++) {
    const char = value[index] ?? "";
    if (quote !== null) {
      if (char === quote && value[index - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "(") {
      depth++;
    } else if (char === ")") {
      depth--;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

function resolveCssVariablesInString(
  value: string,
  variables: CanvasThemeVariableMap,
  stack: Set<string>,
  depth = 0,
): string | null {
  if (depth > 32) {
    return null;
  }
  let result = "";
  let index = 0;
  while (index < value.length) {
    if (value.startsWith("var(", index)) {
      const close = findMatchingParen(value, index + 3);
      if (close === -1) {
        return null;
      }
      const inner = value.slice(index + 4, close);
      const parts = splitTopLevel(inner, ",");
      const name = (parts[0] ?? "").trim();
      const fallback = parts.slice(1).join(",").trim();
      let replacement: string | null = null;
      if (name.startsWith("--") && !stack.has(name)) {
        const raw = variables[name];
        if (raw !== undefined) {
          stack.add(name);
          replacement = resolveCssVariablesInString(
            String(raw),
            variables,
            stack,
            depth + 1,
          );
          stack.delete(name);
        }
      }
      if (replacement === null && fallback.length > 0) {
        replacement = resolveCssVariablesInString(
          fallback,
          variables,
          stack,
          depth + 1,
        );
      }
      if (replacement === null) {
        return null;
      }
      result += replacement;
      index = close + 1;
      continue;
    }
    result += value[index] ?? "";
    index++;
  }
  return result;
}

function evaluateCalc(input: string): number | null {
  const source = input.trim();
  let index = 0;
  const skipWhitespace = (): void => {
    while (index < source.length && /\s/.test(source[index] ?? "")) {
      index++;
    }
  };
  const parseFactor = (): number | null => {
    skipWhitespace();
    if (source.startsWith("calc(", index)) {
      index += 5;
      const value = parseExpression();
      skipWhitespace();
      if (value === null || source[index] !== ")") {
        return null;
      }
      index++;
      return value;
    }
    if (source[index] === "(") {
      index++;
      const value = parseExpression();
      skipWhitespace();
      if (value === null || source[index] !== ")") {
        return null;
      }
      index++;
      return value;
    }
    if (source[index] === "+" || source[index] === "-") {
      const sign = source[index] === "-" ? -1 : 1;
      index++;
      const value = parseFactor();
      return value === null ? null : sign * value;
    }
    const match = /^\d+(?:\.\d+)?(?:e[+-]?\d+)?/i.exec(source.slice(index));
    if (match === null) {
      return null;
    }
    index += match[0].length;
    return Number(match[0]);
  };
  const parseTerm = (): number | null => {
    let value = parseFactor();
    if (value === null) {
      return null;
    }
    while (true) {
      skipWhitespace();
      const operator = source[index];
      if (operator !== "*" && operator !== "/") {
        return value;
      }
      index++;
      const right = parseFactor();
      if (right === null) {
        return null;
      }
      value = operator === "*" ? value * right : value / right;
    }
  };
  const parseExpression = (): number | null => {
    let value = parseTerm();
    if (value === null) {
      return null;
    }
    while (true) {
      skipWhitespace();
      const operator = source[index];
      if (operator !== "+" && operator !== "-") {
        return value;
      }
      index++;
      const right = parseTerm();
      if (right === null) {
        return null;
      }
      value = operator === "+" ? value + right : value - right;
    }
  };
  const value = parseExpression();
  skipWhitespace();
  if (value === null || index !== source.length || !Number.isFinite(value)) {
    return null;
  }
  return value;
}

function evaluateNumericComponent(
  component: string,
  percentScale: number,
): number | null {
  const trimmed = component.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.startsWith("calc(")) {
    return evaluateCalc(trimmed);
  }
  const match =
    /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/i.exec(
      trimmed,
    );
  if (match === null) {
    return null;
  }
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  if (match[2] === "%") {
    return (numeric / 100) * percentScale;
  }
  return numeric;
}

function parseHueComponent(component: string): number | null {
  const trimmed = component.trim();
  if (trimmed.startsWith("calc(")) {
    const value = evaluateCalc(trimmed);
    return value === null ? null : normalizeHue(value);
  }
  const match =
    /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)?$/i.exec(
      trimmed,
    );
  if (match === null) {
    return null;
  }
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  switch ((match[2] ?? "deg").toLowerCase()) {
    case "rad":
      return normalizeHue((numeric * 180) / Math.PI);
    case "grad":
      return normalizeHue(numeric * 0.9);
    case "turn":
      return normalizeHue(numeric * 360);
    default:
      return normalizeHue(numeric);
  }
}

function normalizeHue(hue: number): number {
  return ((hue % 360) + 360) % 360;
}

function linearToSrgbByte(channel: number): number {
  const clamped = clampUnit(channel);
  const gamma =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(clampUnit(gamma) * 255);
}

function parseAlphaComponent(component: string | undefined): number {
  if (component === undefined) {
    return 1;
  }
  const trimmed = component.trim();
  if (trimmed.startsWith("calc(")) {
    const value = evaluateCalc(trimmed);
    return value === null ? 1 : clampUnit(value);
  }
  if (trimmed.endsWith("%")) {
    const numeric = Number(trimmed.slice(0, -1));
    return Number.isFinite(numeric) ? clampUnit(numeric / 100) : 1;
  }
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) ? clampUnit(numeric) : 1;
}

/**
 * Converts a CSS `oklch()` color (including simple `calc()` components) into
 * a concrete `#rrggbb` or `rgba(...)` Canvas paint value.
 *
 * Time complexity: `O(n)` in token length. Space complexity: `O(1)`.
 *
 * @param value Raw CSS `oklch(...)` value.
 * @returns Concrete color string, or `null` when the value is not valid OKLCH.
 */
export function convertOklchToCss(value: string): string | null {
  const trimmed = value.trim();
  if (!/^oklch\(/i.test(trimmed) || !trimmed.endsWith(")")) {
    return null;
  }
  const openIndex = trimmed.indexOf("(");
  if (
    openIndex === -1 ||
    findMatchingParen(trimmed, openIndex) !== trimmed.length - 1
  ) {
    return null;
  }
  const inner = trimmed.slice(openIndex + 1, trimmed.length - 1).trim();
  const slashParts = splitTopLevel(inner, "/");
  if (slashParts.length > 2) {
    return null;
  }
  const components = splitTopLevelWhitespace(slashParts[0] ?? "");
  if (components.length < 3) {
    return null;
  }
  const lightness = evaluateNumericComponent(components[0] ?? "", 1);
  const chroma = evaluateNumericComponent(components[1] ?? "", 0.4);
  const hue = parseHueComponent(components[2] ?? "");
  if (lightness === null || chroma === null || hue === null) {
    return null;
  }
  const alpha = parseAlphaComponent(slashParts[1]);
  const l = clampUnit(lightness);
  const c = Math.max(0, chroma);
  const hRad = (hue * Math.PI) / 180;
  const okA = c * Math.cos(hRad);
  const okB = c * Math.sin(hRad);
  const lPrime = l + 0.3963377774 * okA + 0.2158037573 * okB;
  const mPrime = l - 0.1055613458 * okA - 0.0638541728 * okB;
  const sPrime = l - 0.0894841775 * okA - 1.291485548 * okB;
  const lCube = lPrime * lPrime * lPrime;
  const mCube = mPrime * mPrime * mPrime;
  const sCube = sPrime * sPrime * sPrime;
  const linearR =
    4.0767416621 * lCube - 3.3077115913 * mCube + 0.2309699292 * sCube;
  const linearG =
    -1.2684380046 * lCube + 2.6097574011 * mCube - 0.3413193965 * sCube;
  const linearB =
    -0.0041960863 * lCube - 0.7034186147 * mCube + 1.707614701 * sCube;
  const r = linearToSrgbByte(linearR);
  const g = linearToSrgbByte(linearG);
  const b = linearToSrgbByte(linearB);
  if (alpha < 1) {
    return `rgba(${r}, ${g}, ${b}, ${Math.round(alpha * 1000) / 1000})`;
  }
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Selects the active branch of a CSS `light-dark(light, dark)` value.
 *
 * Nested `light-dark()` calls are resolved recursively.
 *
 * @param value Raw CSS color or `light-dark()` expression.
 * @param mode Active light/dark mode.
 * @returns Selected branch value, or the trimmed input when not `light-dark()`.
 */
export function resolveLightDarkColor(
  value: string,
  mode: CanvasThemeMode,
): string {
  const trimmed = value.trim();
  if (!/^light-dark\(/i.test(trimmed)) {
    return trimmed;
  }
  const openIndex = trimmed.indexOf("(");
  const closeIndex = findMatchingParen(trimmed, openIndex);
  if (closeIndex !== trimmed.length - 1) {
    return trimmed;
  }
  const inner = trimmed.slice(openIndex + 1, closeIndex);
  const branches = splitTopLevel(inner, ",");
  if (branches.length < 2) {
    return trimmed;
  }
  const selected = mode === "dark" ? (branches[1] ?? "") : (branches[0] ?? "");
  return resolveLightDarkColor(selected, mode);
}

/**
 * Normalizes a CSS color expression into a concrete Canvas paint value.
 *
 * Resolves `light-dark()` for the supplied mode and converts `oklch()`
 * expressions to sRGB. Other valid CSS color strings pass through trimmed.
 *
 * @param value Raw CSS color value.
 * @param mode Active light/dark mode.
 * @returns Concrete color string, or `null` for empty/unresolved values.
 */
export function resolveCanvasColor(
  value: string,
  mode: CanvasThemeMode,
): string | null {
  const selected = resolveLightDarkColor(value, mode).trim();
  if (selected.length === 0) {
    return null;
  }
  if (/\bvar\(/i.test(selected) || /\blight-dark\(/i.test(selected)) {
    return null;
  }
  if (/^oklch\(/i.test(selected)) {
    return convertOklchToCss(selected);
  }
  return selected;
}

interface RgbaChannels {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

function parseRgbColor(color: string): RgbaChannels | null {
  const trimmed = color.trim();
  const hexMatch = /^#([0-9a-f]{3,8})$/i.exec(trimmed);
  if (hexMatch !== null) {
    const hex = hexMatch[1] ?? "";
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(`${hex[0]}${hex[0] ?? ""}`, 16);
      const g = Number.parseInt(`${hex[1]}${hex[1] ?? ""}`, 16);
      const b = Number.parseInt(`${hex[2]}${hex[2] ?? ""}`, 16);
      const a =
        hex.length === 4
          ? Number.parseInt(`${hex[3]}${hex[3] ?? ""}`, 16) / 255
          : 1;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      const a =
        hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a };
    }
    return null;
  }
  const rgbMatch = /^rgba?\(([\s\S]*)\)$/i.exec(trimmed);
  if (rgbMatch === null) {
    return null;
  }
  const inner = rgbMatch[1] ?? "";
  const slashParts = inner.split("/");
  const channelText = slashParts[0] ?? "";
  const tokens = channelText.includes(",")
    ? channelText.split(",").map((part) => part.trim())
    : channelText.trim().split(/\s+/);
  if (tokens.length < 3) {
    return null;
  }
  const channels = tokens.slice(0, 3).map((token) => {
    if (token.endsWith("%")) {
      const numeric = Number(token.slice(0, -1));
      return Number.isFinite(numeric) ? Math.round((numeric / 100) * 255) : NaN;
    }
    return Number(token);
  });
  if (channels.some((channel) => !Number.isFinite(channel))) {
    return null;
  }
  const alphaToken = slashParts[1]?.trim() ?? tokens[3]?.trim();
  const alpha =
    alphaToken === undefined
      ? 1
      : alphaToken.endsWith("%")
        ? Number(alphaToken.slice(0, -1)) / 100
        : Number(alphaToken);
  const [r, g, b] = channels as [number, number, number];
  return {
    r: Math.max(0, Math.min(255, Math.round(r))),
    g: Math.max(0, Math.min(255, Math.round(g))),
    b: Math.max(0, Math.min(255, Math.round(b))),
    a: Number.isFinite(alpha) ? clampUnit(alpha) : 1,
  };
}

function applyColorAlpha(color: string, alpha: number): string {
  const parsed = parseRgbColor(color);
  if (parsed === null) {
    return color;
  }
  const effectiveAlpha = clampUnit(parsed.a * alpha);
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${Math.round(effectiveAlpha * 1000) / 1000})`;
}

function readVariable(
  variables: CanvasThemeVariableMap | undefined,
  name: string,
): string | undefined {
  if (variables === undefined) {
    return undefined;
  }
  const raw = variables[name];
  if (raw === undefined) {
    return undefined;
  }
  return typeof raw === "number" ? String(raw) : raw;
}

function resolveVariableColor(
  variables: CanvasThemeVariableMap | undefined,
  candidates: readonly string[],
  mode: CanvasThemeMode,
): string | null {
  if (variables === undefined) {
    return null;
  }
  for (const candidate of candidates) {
    const raw = readVariable(variables, candidate);
    if (raw === undefined || raw.trim().length === 0) {
      continue;
    }
    const resolvedVariables = resolveCssVariablesInString(
      raw,
      variables,
      new Set([candidate]),
    );
    if (resolvedVariables === null) {
      continue;
    }
    const resolvedColor = resolveCanvasColor(resolvedVariables, mode);
    if (resolvedColor !== null) {
      return resolvedColor;
    }
  }
  return null;
}

function resolveRawColorValue(
  raw: string,
  variables: CanvasThemeVariableMap | undefined,
  mode: CanvasThemeMode,
): string | null {
  const withVariables =
    variables === undefined
      ? raw
      : (resolveCssVariablesInString(raw, variables, new Set()) ?? raw);
  return resolveCanvasColor(withVariables, mode);
}

function resolveSystemMode(source: CanvasThemeTokenSource): CanvasThemeMode {
  if (source.mode === "light" || source.mode === "dark") {
    return source.mode;
  }
  if (source.systemMode === "light" || source.systemMode === "dark") {
    return source.systemMode;
  }
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    } catch {
      return "light";
    }
  }
  return "light";
}

function resolveBrowserDpr(): number {
  if (typeof window !== "undefined") {
    const raw = (window as unknown as { devicePixelRatio?: number })
      .devicePixelRatio;
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
      return raw;
    }
  }
  return 1;
}

function resolveEffectiveDpr(source: CanvasThemeTokenSource): number {
  const raw =
    typeof source.dpr === "number" &&
    Number.isFinite(source.dpr) &&
    source.dpr > 0
      ? source.dpr
      : resolveBrowserDpr();
  if (
    typeof source.maxDpr === "number" &&
    Number.isFinite(source.maxDpr) &&
    source.maxDpr > 0
  ) {
    return Math.min(raw, source.maxDpr);
  }
  return raw;
}

function resolveFontSizePx(raw: string | undefined, fallback: number): number {
  if (raw === undefined) {
    return fallback;
  }
  const trimmed = raw.trim();
  const match = /^(-?\d+(?:\.\d+)?)(?:px)?$/i.exec(trimmed);
  if (match === null) {
    return fallback;
  }
  const numeric = Number(match[1]);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
}

function resolveMotionScale(
  source: CanvasThemeTokenSource,
  variables: CanvasThemeVariableMap | undefined,
  reducedMotion: boolean,
): number {
  if (reducedMotion) {
    return 0;
  }
  let raw = source.motionScale;
  if (raw === undefined) {
    const fromVariable = readVariable(variables, "--kveria-motion-scale");
    raw = fromVariable === undefined ? 1 : Number.parseFloat(fromVariable);
  }
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : 1;
}

function buildThemeKey(
  mode: CanvasThemeMode,
  dpr: number,
  paint: CanvasThemePaint,
  fonts: CanvasThemeFonts,
  reducedMotion: boolean,
  motionScale: number,
): string {
  const paintKey = Object.entries(paint)
    .map(([role, value]) => `${role}=${value}`)
    .join(";");
  return [
    `mode=${mode}`,
    `dpr=${dpr}`,
    `reduced=${reducedMotion ? "1" : "0"}`,
    `motion=${motionScale}`,
    `ui=${fonts.uiFont}`,
    `mono=${fonts.monoFont}`,
    `paint=${paintKey}`,
  ].join("|");
}

function resolveRoles(
  source: CanvasThemeTokenSource,
  mode: CanvasThemeMode,
): CanvasThemePaint {
  const variables = source.variables;
  const palette = source.palette;
  const defaults = DEFAULT_CANVAS_THEME_PALETTES[mode];

  const resolveCore = (
    role: Exclude<
      CanvasThemePaintRole,
      | "gridLine"
      | "gridMajorLine"
      | "particle"
      | "particleHighlight"
      | "focusRing"
    >,
  ): string => {
    const override = palette?.[role];
    if (typeof override === "string") {
      const resolved = resolveRawColorValue(override, variables, mode);
      if (resolved !== null) {
        return resolved;
      }
    }
    const fromVariables = resolveVariableColor(
      variables,
      ROLE_VARIABLE_CANDIDATES[role],
      mode,
    );
    return fromVariables ?? defaults[role];
  };

  const resolveOverriddenOrDerived = (
    role:
      | "gridLine"
      | "gridMajorLine"
      | "particle"
      | "particleHighlight"
      | "focusRing",
    variableNames: readonly string[],
    derive: () => string,
  ): string => {
    const override = palette?.[role];
    if (typeof override === "string") {
      const resolved = resolveRawColorValue(override, variables, mode);
      if (resolved !== null) {
        return resolved;
      }
    }
    const fromVariables = resolveVariableColor(variables, variableNames, mode);
    if (fromVariables !== null) {
      return fromVariables;
    }
    return derive();
  };

  const background = resolveCore("background");
  const surface = resolveCore("surface");
  const surfaceElevated = resolveCore("surfaceElevated");
  const surfaceOverlay = resolveCore("surfaceOverlay");
  const text = resolveCore("text");
  const textMuted = resolveCore("textMuted");
  const accent = resolveCore("accent");
  const onAccent = resolveCore("onAccent");
  const border = resolveCore("border");
  const statusSuccess = resolveCore("statusSuccess");
  const statusWarning = resolveCore("statusWarning");
  const statusDanger = resolveCore("statusDanger");
  const selection = resolveCore("selection");
  const focusRing = resolveOverriddenOrDerived(
    "focusRing",
    ["--canvas-focus-ring"],
    () => applyColorAlpha(accent, 0.9),
  );
  const gridLine = resolveOverriddenOrDerived(
    "gridLine",
    ["--canvas-grid-line"],
    () => applyColorAlpha(border, 0.45),
  );
  const gridMajorLine = resolveOverriddenOrDerived(
    "gridMajorLine",
    ["--canvas-grid-major-line"],
    () => applyColorAlpha(border, 0.75),
  );
  const particle = resolveOverriddenOrDerived(
    "particle",
    ["--canvas-particle"],
    () => applyColorAlpha(accent, 0.3),
  );
  const particleHighlight = resolveOverriddenOrDerived(
    "particleHighlight",
    ["--canvas-particle-highlight"],
    () => applyColorAlpha(accent, 0.65),
  );

  return {
    background,
    surface,
    surfaceElevated,
    surfaceOverlay,
    text,
    textMuted,
    accent,
    onAccent,
    border,
    statusSuccess,
    statusWarning,
    statusDanger,
    selection,
    focusRing,
    gridLine,
    gridMajorLine,
    particle,
    particleHighlight,
  };
}

function resolveFonts(source: CanvasThemeTokenSource): CanvasThemeFonts {
  const variables = source.variables;
  const uiFamily =
    source.fonts?.uiFamily ??
    readVariable(variables, "--kveria-font-ui") ??
    DEFAULT_UI_FONT_FAMILY;
  const monoFamily =
    source.fonts?.monoFamily ??
    readVariable(variables, "--kveria-font-mono") ??
    DEFAULT_MONO_FONT_FAMILY;
  const uiSizePx =
    source.fonts?.uiSizePx !== undefined &&
    Number.isFinite(source.fonts.uiSizePx) &&
    source.fonts.uiSizePx > 0
      ? source.fonts.uiSizePx
      : resolveFontSizePx(
          readVariable(variables, "--kveria-font-ui-size"),
          DEFAULT_UI_FONT_SIZE_PX,
        );
  const monoSizePx =
    source.fonts?.monoSizePx !== undefined &&
    Number.isFinite(source.fonts.monoSizePx) &&
    source.fonts.monoSizePx > 0
      ? source.fonts.monoSizePx
      : resolveFontSizePx(
          readVariable(variables, "--kveria-font-mono-size"),
          DEFAULT_MONO_FONT_SIZE_PX,
        );
  return {
    uiFamily,
    monoFamily,
    uiSizePx,
    monoSizePx,
    uiFont: `${uiSizePx}px ${uiFamily}`,
    monoFont: `${monoSizePx}px ${monoFamily}`,
  };
}

/**
 * Resolves Kveria theme tokens into concrete Canvas paint values, fonts and
 * DPR metadata without touching the DOM.
 *
 * Supports CSS custom-property chains (`var()`), `light-dark()`, `oklch()`
 * (including simple `calc()` chroma/hue math), semantic role overrides and
 * default Material 3 aligned fallbacks.
 *
 * @param source Theme token source, variables and overrides.
 * @returns Immutable resolved theme snapshot.
 */
export function resolveCanvasTheme(
  source: CanvasThemeTokenSource = {},
): CanvasTheme {
  const mode = resolveSystemMode(source);
  const dpr = resolveEffectiveDpr(source);
  const paint = resolveRoles(source, mode);
  const fonts = resolveFonts(source);
  const reducedMotion =
    source.reducedMotion === true ||
    (source.reducedMotion !== false &&
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      (() => {
        try {
          return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        } catch {
          return false;
        }
      })());
  const motionScale = resolveMotionScale(
    source,
    source.variables,
    reducedMotion,
  );
  return {
    mode,
    dpr,
    paint,
    fonts,
    reducedMotion,
    motionScale,
    tokenKey: buildThemeKey(
      mode,
      dpr,
      paint,
      fonts,
      reducedMotion,
      motionScale,
    ),
  };
}

function cloneSource(source: CanvasThemeTokenSource): CanvasThemeTokenSource {
  return {
    ...source,
    ...(source.variables !== undefined
      ? { variables: { ...source.variables } }
      : {}),
    ...(source.palette !== undefined ? { palette: { ...source.palette } } : {}),
    ...(source.fonts !== undefined ? { fonts: { ...source.fonts } } : {}),
  };
}

/**
 * Stateful browser-safe theme adapter that resolves Kveria tokens and notifies
 * subscribers whenever the resolved canvas paint values change.
 */
export class ThemeAdapter {
  private source: CanvasThemeTokenSource;
  private readonly listeners = new Set<CanvasThemeListener>();
  private readonly onChange: ((theme: CanvasTheme) => void) | undefined;
  private current: CanvasTheme;
  private disposed = false;

  /**
   * Creates a theme adapter.
   *
   * @param options Initial token source and optional change callback.
   */
  constructor(options: ThemeAdapterOptions = {}) {
    const { onChange, ...source } = options;
    this.onChange = onChange;
    this.source = cloneSource(source);
    this.current = resolveCanvasTheme(this.source);
  }

  /** Current resolved theme snapshot. */
  get theme(): CanvasTheme {
    return this.current;
  }

  /**
   * Returns the current resolved theme snapshot.
   *
   * @returns Immutable resolved theme.
   */
  getTheme(): CanvasTheme {
    return this.current;
  }

  /**
   * Merges token source updates and notifies listeners if resolved values change.
   *
   * @param patch Partial theme token source to merge.
   * @returns Updated resolved theme.
   */
  setOptions(patch: Partial<CanvasThemeTokenSource>): CanvasTheme {
    this.source = cloneSource({
      ...this.source,
      ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
      ...(patch.variables !== undefined ? { variables: patch.variables } : {}),
      ...(patch.palette !== undefined ? { palette: patch.palette } : {}),
      ...(patch.fonts !== undefined ? { fonts: patch.fonts } : {}),
      ...(patch.dpr !== undefined ? { dpr: patch.dpr } : {}),
      ...(patch.maxDpr !== undefined ? { maxDpr: patch.maxDpr } : {}),
      ...(patch.reducedMotion !== undefined
        ? { reducedMotion: patch.reducedMotion }
        : {}),
      ...(patch.motionScale !== undefined
        ? { motionScale: patch.motionScale }
        : {}),
      ...(patch.systemMode !== undefined
        ? { systemMode: patch.systemMode }
        : {}),
    });
    return this.refresh();
  }

  /**
   * Updates the light/dark/auto theme mode.
   *
   * @param mode New theme mode input.
   * @returns Updated resolved theme.
   */
  setMode(mode: CanvasThemeModeInput): CanvasTheme {
    return this.setOptions({ mode });
  }

  /**
   * Replaces the CSS custom-property token map.
   *
   * @param variables Token map keyed by CSS custom-property names.
   * @returns Updated resolved theme.
   */
  setTokens(variables: CanvasThemeVariableMap): CanvasTheme {
    return this.setOptions({ variables });
  }

  /**
   * Merges semantic paint overrides.
   *
   * @param palette Partial semantic paint overrides, or `null` to clear them.
   * @returns Updated resolved theme.
   */
  setPalette(palette: Partial<CanvasThemePaint> | null): CanvasTheme {
    if (palette === null) {
      const nextSource: CanvasThemeTokenSource = { ...this.source };
      delete (nextSource as { palette?: Partial<CanvasThemePaint> }).palette;
      this.source = nextSource;
      return this.refresh();
    }
    return this.setOptions({
      palette: { ...this.source.palette, ...palette },
    });
  }

  /**
   * Merges font overrides.
   *
   * @param fonts Partial font overrides.
   * @returns Updated resolved theme.
   */
  setFonts(fonts: CanvasThemeFontInput): CanvasTheme {
    return this.setOptions({
      fonts: { ...this.source.fonts, ...fonts },
    });
  }

  /**
   * Updates the raw device pixel ratio used for canvas paint resolution.
   *
   * @param dpr Positive device pixel ratio.
   * @returns Updated resolved theme.
   */
  setDpr(dpr: number): CanvasTheme {
    return this.setOptions({
      dpr: Number.isFinite(dpr) && dpr > 0 ? dpr : 1,
    });
  }

  /**
   * Updates reduced-motion state.
   *
   * @param reducedMotion Whether reduced motion is requested.
   * @returns Updated resolved theme.
   */
  setReducedMotion(reducedMotion: boolean): CanvasTheme {
    return this.setOptions({ reducedMotion });
  }

  /**
   * Sets the explicit system color scheme used when mode is `'auto'`.
   *
   * @param systemMode Resolved system mode, or `undefined` to use media query.
   * @returns Updated resolved theme.
   */
  setSystemMode(systemMode: CanvasThemeMode | undefined): CanvasTheme {
    const nextSource: CanvasThemeTokenSource = { ...this.source };
    if (systemMode === undefined) {
      delete (nextSource as { systemMode?: CanvasThemeMode }).systemMode;
    } else {
      (nextSource as { systemMode?: CanvasThemeMode }).systemMode = systemMode;
    }
    this.source = nextSource;
    return this.refresh();
  }

  /**
   * Resolves a single semantic paint role from the current theme.
   *
   * @param role Semantic paint role name.
   * @returns Concrete paint color string.
   */
  resolve(role: CanvasThemePaintRole): string {
    return this.current.paint[role];
  }

  /**
   * Subscribes to resolved theme changes.
   *
   * @param listener Callback invoked with the new theme snapshot.
   * @returns Unsubscribe function.
   */
  subscribe(listener: CanvasThemeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Clears subscribers and disables further notifications.
   */
  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }

  private refresh(): CanvasTheme {
    const next = resolveCanvasTheme(this.source);
    if (next.tokenKey === this.current.tokenKey) {
      this.current = next;
      return next;
    }
    this.current = next;
    if (this.disposed) {
      return next;
    }
    const snapshot = this.current;
    for (const listener of [...this.listeners]) {
      listener(snapshot);
    }
    this.onChange?.(snapshot);
    return snapshot;
  }
}
