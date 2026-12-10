import {
  DEFAULT_PROFILE_APPEARANCE,
  type ProfileAppearanceConfig,
  type ThemeMode,
} from "@kveria/core";

/** Options accepted by `applyProfileAppearanceToDocument`. */
export interface ApplyProfileAppearanceOptions {
  readonly theme: ThemeMode;
  readonly appearance?: ProfileAppearanceConfig | null;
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

  root.dataset.theme = options.theme;
  root.dataset.accent = appearance.accentSeed;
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

  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("kveria.theme", options.theme);
      localStorage.setItem("kveria.accent", appearance.accentSeed);
      localStorage.setItem("kveria.density", appearance.density);
      localStorage.setItem("kveria.cornerStyle", cornerStyle);
      localStorage.setItem("kveria.motionSpeed", motionSpeed);
    }
  } catch {
    // Ignore storage unavailability under restricted contexts.
  }
}
