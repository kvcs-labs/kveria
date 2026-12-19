import {
  DEFAULT_PROFILE_APPEARANCE,
  isValidHexColor,
  type ProfileAppearanceConfig,
  type ThemeMode,
} from "@kveria/core";
import { PLUGIN_THEME_CSS_VARIABLE_NAMES } from "@kveria/plugin-sdk";

/** Compiled active plugin theme payload applied through CSSOM custom properties. */
export interface AppliedPluginThemeOptions {
  /** Canonical persisted `plugin:<pluginId>:<themeId>` selection id. */
  readonly selectionId: string;
  /** Concrete light/dark appearance mode used for color-scheme and tokens. */
  readonly mode: "light" | "dark";
  /** Validated allowlisted host CSS custom property overrides. */
  readonly variables: Readonly<Record<string, string>>;
}

/** Options accepted by `applyProfileAppearanceToDocument`. */
export interface ApplyProfileAppearanceOptions {
  readonly theme: ThemeMode;
  readonly appearance?: ProfileAppearanceConfig | null;
  /** Optional compiled active plugin theme overrides applied atop base tokens. */
  readonly pluginTheme?: AppliedPluginThemeOptions | null;
}

function resolveLineWidthCssValue(
  mode: ProfileAppearanceConfig["readableLineWidth"],
): string {
  switch (mode) {
    case "narrow":
      return "42rem";
    case "wide":
      return "72rem";
    case "medium":
    default:
      return "56rem";
  }
}

function linearizeSrgbChannel(channel: number): number {
  return channel <= 0.04045
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4);
}

/**
 * Converts a canonical `#rrggbb` hex color into bounded OKLCH `(hue, chroma)`
 * parameters so Material 3 `light-dark()` tokens preserve WCAG contrast.
 *
 * @param hex Canonical `#rrggbb` hex color string.
 * @returns Bounded `{ hue, chroma }` pair, or `null` if `hex` is invalid.
 */
export function hexToOklchHueChroma(
  hex: string,
): { readonly hue: number; readonly chroma: number } | null {
  if (!isValidHexColor(hex)) {
    return null;
  }
  const r = linearizeSrgbChannel(Number.parseInt(hex.slice(1, 3), 16) / 255);
  const g = linearizeSrgbChannel(Number.parseInt(hex.slice(3, 5), 16) / 255);
  const b = linearizeSrgbChannel(Number.parseInt(hex.slice(5, 7), 16) / 255);

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  const okA = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const okB = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const rawChroma = Math.hypot(okA, okB);
  if (rawChroma < 0.004) {
    return { hue: 250, chroma: 0 };
  }
  const rawHue = (Math.atan2(okB, okA) * 180) / Math.PI;
  const hue = Math.round((rawHue < 0 ? rawHue + 360 : rawHue) * 100) / 100;
  const chroma = Math.round(Math.min(0.22, rawChroma) * 10000) / 10000;
  return { hue, chroma };
}

function resolveMotionScaleCssValue(
  mode: ProfileAppearanceConfig["motionSpeed"],
): string {
  switch (mode) {
    case "snappy":
      return "0.55";
    case "slow":
      return "1.65";
    case "reduced":
      return "0";
    case "standard":
    default:
      return "1";
  }
}

/**
 * Applies theme, Material 3 accent seed, interface density, corner style, and
 * typography CSS custom properties onto `document.documentElement` using strictly
 * CSSOM `style.setProperty` and `dataset` attributes (100% `style-src 'self'`
 * CSP-compliant with zero `<style>` injection).
 *
 * @param options Active `theme` and `ProfileAppearanceConfig`.
 * @param targetDoc Optional Document instance (defaults to global `document`).
 */
export function applyProfileAppearanceToDocument(
  options: ApplyProfileAppearanceOptions,
  targetDoc: Document | undefined = typeof document !== "undefined"
    ? document
    : undefined,
): void {
  if (targetDoc === undefined) {
    return;
  }
  const root = targetDoc.documentElement;
  if (root === null || root === undefined) {
    return;
  }

  const appearance = options.appearance ?? DEFAULT_PROFILE_APPEARANCE;
  const cornerStyle = appearance.cornerStyle ?? "m3";
  const motionSpeed = appearance.motionSpeed ?? "standard";

  const pluginTheme = options.pluginTheme ?? null;
  const allowlistedPluginVariables = new Set(PLUGIN_THEME_CSS_VARIABLE_NAMES);
  for (const variableName of PLUGIN_THEME_CSS_VARIABLE_NAMES) {
    if (typeof root.style?.removeProperty === "function") {
      root.style.removeProperty(variableName);
    }
  }
  if (pluginTheme === null) {
    delete root.dataset.pluginTheme;
  }

  root.dataset.theme = pluginTheme !== null ? pluginTheme.mode : options.theme;
  root.dataset.accent = appearance.accentSeed;
  const customOklch = hexToOklchHueChroma(appearance.accentSeed);
  if (customOklch !== null) {
    root.style.setProperty("--md-primary-hue", String(customOklch.hue));
    root.style.setProperty("--md-primary-chroma", String(customOklch.chroma));
  } else if (typeof root.style.removeProperty === "function") {
    root.style.removeProperty("--md-primary-hue");
    root.style.removeProperty("--md-primary-chroma");
  }
  root.dataset.density = appearance.density;
  root.dataset.cornerStyle = cornerStyle;
  root.dataset.motion = motionSpeed;
  root.style.setProperty(
    "--kveria-motion-scale",
    resolveMotionScaleCssValue(motionSpeed),
  );

  root.style.setProperty("--kveria-font-ui", appearance.uiFontFamily);
  root.style.setProperty(
    "--kveria-font-ui-size",
    `${appearance.uiFontSizePx}px`,
  );
  root.style.setProperty("--kveria-font-editor", appearance.editorFontFamily);
  root.style.setProperty(
    "--kveria-font-editor-size",
    `${appearance.editorFontSizePx}px`,
  );
  root.style.setProperty(
    "--kveria-editor-line-height",
    String(appearance.editorLineHeight),
  );
  root.style.setProperty(
    "--kveria-editor-max-width",
    resolveLineWidthCssValue(appearance.readableLineWidth),
  );
  root.style.setProperty("--kveria-font-mono", appearance.monoFontFamily);
  root.style.setProperty(
    "--kveria-font-mono-size",
    `${appearance.monoFontSizePx}px`,
  );

  if (pluginTheme !== null) {
    root.dataset.pluginTheme = pluginTheme.selectionId;
    for (const [name, value] of Object.entries(pluginTheme.variables)) {
      if (
        allowlistedPluginVariables.has(name) &&
        typeof value === "string" &&
        value.length > 0 &&
        value.length <= 256 &&
        typeof root.style?.setProperty === "function"
      ) {
        root.style.setProperty(name, value);
      }
    }
  }

  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("kveria.theme", options.theme);
      if (pluginTheme !== null) {
        localStorage.setItem("kveria.pluginTheme", pluginTheme.selectionId);
      } else {
        localStorage.removeItem("kveria.pluginTheme");
      }
      localStorage.setItem("kveria.accent", appearance.accentSeed);
      localStorage.setItem("kveria.density", appearance.density);
      localStorage.setItem("kveria.cornerStyle", cornerStyle);
      localStorage.setItem("kveria.motionSpeed", motionSpeed);
    }
  } catch {
    // Ignore storage unavailability under restricted contexts.
  }
}
