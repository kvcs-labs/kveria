import {
  resolveCanvasTheme,
  type CanvasBackgroundOptions,
  type CanvasTheme,
  type CanvasThemeMode,
  type CanvasThemeTokenSource,
} from "@kveria/canvas-surface";
import {
  resolveGraphConfigColor,
  type GraphBackgroundConfig,
  type GraphCanvasConfig,
  type GraphConfigColor,
  type GraphStyleRole,
} from "@kveria/core";

const THEME_VARIABLE_NAMES: readonly string[] = [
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
  "--surface-canvas",
  "--surface-panel",
  "--surface-elevated",
  "--surface-code",
  "--text-primary",
  "--text-muted",
  "--accent-primary",
  "--border-subtle",
  "--status-success",
  "--status-warning",
  "--status-danger",
  "--canvas-selection",
  "--canvas-focus-ring",
  "--canvas-grid-line",
  "--canvas-grid-major-line",
  "--canvas-particle",
  "--canvas-particle-highlight",
  "--kveria-font-ui",
  "--kveria-font-ui-size",
  "--kveria-font-mono",
  "--kveria-font-mono-size",
  "--kveria-motion-scale",
];

const DARK_THEME_NAMES: ReadonlySet<string> = new Set([
  "dark",
  "obsidian",
  "midnight",
  "nord",
  "tokyo-night",
  "gruvbox",
  "catppuccin",
  "everforest",
]);

const LIGHT_THEME_NAMES: ReadonlySet<string> = new Set([
  "light",
  "sepia",
  "rose",
  "solarized",
]);

function resolveDocumentMode(targetDoc: Document | undefined): CanvasThemeMode {
  if (targetDoc === undefined) {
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
  const root = targetDoc.documentElement;
  const themeName = root.dataset.theme?.trim().toLowerCase() ?? "";
  if (DARK_THEME_NAMES.has(themeName)) {
    return "dark";
  }
  if (LIGHT_THEME_NAMES.has(themeName)) {
    return "light";
  }
  try {
    const view =
      targetDoc.defaultView ?? (typeof window !== "undefined" ? window : null);
    const colorScheme =
      view !== null && typeof view.getComputedStyle === "function"
        ? view.getComputedStyle(root).colorScheme
        : "";
    if (colorScheme.includes("dark") && !colorScheme.includes("light")) {
      return "dark";
    }
    if (colorScheme.includes("light") && !colorScheme.includes("dark")) {
      return "light";
    }
  } catch {
    // Fall through to media query / light fallback.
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

/**
 * Reads the active Kveria document theme tokens from computed CSS custom
 * properties and resolves them into a Canvas 2D token source.
 *
 * Works in SSR/headless environments by falling back to a light token source
 * with no DOM variables; browser/Electron hosts receive the active theme
 * preset, custom accent hue/chroma, typography and motion tokens.
 *
 * @param targetDoc Optional document override (defaults to global `document`).
 * @returns Canvas theme token source suitable for `resolveCanvasTheme` or `ThemeAdapter`.
 */
export function readVaultGraphThemeSource(
  targetDoc: Document | undefined = typeof document !== "undefined"
    ? document
    : undefined,
): CanvasThemeTokenSource {
  if (targetDoc === undefined) {
    return { mode: resolveDocumentMode(undefined) };
  }
  const root = targetDoc.documentElement;
  const view =
    targetDoc.defaultView ?? (typeof window !== "undefined" ? window : null);
  const variables: Record<string, string> = {};
  try {
    if (view === null) {
      return { mode: resolveDocumentMode(targetDoc) };
    }
    const computed = view.getComputedStyle(root);
    for (const name of THEME_VARIABLE_NAMES) {
      const value = computed.getPropertyValue(name).trim();
      if (value.length > 0) {
        variables[name] = value;
      }
    }
  } catch {
    // Ignore computed-style failures under constrained embeddings.
  }
  const mode = resolveDocumentMode(targetDoc);
  return {
    mode,
    ...(Object.keys(variables).length > 0 ? { variables } : {}),
  };
}

/**
 * Resolves a safe graph configuration color against the active canvas theme.
 *
 * @param value Safe `token:<role>` reference or allowlisted color value.
 * @param theme Resolved canvas theme snapshot.
 * @returns Concrete theme paint color or allowlisted color string.
 */
export function resolveGraphThemeColor(
  value: GraphConfigColor,
  theme: CanvasTheme,
): string {
  return resolveGraphConfigColor(value, theme.paint);
}

/**
 * Resolves a semantic graph style role through the resolved canvas theme.
 *
 * @param role Semantic graph style role.
 * @param config Graph appearance configuration.
 * @param theme Resolved canvas theme snapshot.
 * @returns Concrete paint color string.
 */
export function resolveGraphRoleColor(
  role: GraphStyleRole,
  config: Pick<GraphCanvasConfig, "styles">,
  theme: CanvasTheme,
): string {
  return resolveGraphThemeColor(config.styles.roles[role], theme);
}

/** Resolved CanvasSurface background options plus effective reduced-motion state. */
export interface ResolvedVaultGraphBackgroundOptions extends CanvasBackgroundOptions {
  /** Whether reduced motion is effective for the background layer. */
  readonly reducedMotion: boolean;
}

/**
 * Maps normalized Graph background configuration onto CanvasSurface background
 * options, honoring pattern composition and the motion/reduced-motion policy.
 *
 * @param config Graph background configuration.
 * @param theme Active resolved canvas theme.
 * @returns Concrete CanvasSurface background options.
 */
export function resolveVaultGraphBackgroundOptions(
  config: GraphBackgroundConfig,
  theme: CanvasTheme,
): ResolvedVaultGraphBackgroundOptions {
  const pattern = config.pattern;
  const reducedMotion =
    config.motionPolicy === "reduce"
      ? true
      : config.motionPolicy === "full"
        ? false
        : theme.reducedMotion;
  const showGrid = pattern !== "none" && config.showGrid;
  const showParticles = pattern === "decorative" && config.showParticles;
  const showAstrolabe = pattern === "decorative" && config.showAstrolabe;
  const motionAllowed = !reducedMotion;
  return {
    showGrid,
    showParticles,
    showAstrolabe,
    gridSize: config.gridSize,
    majorGridEvery: config.majorGridEvery,
    particleCount: config.particleCount,
    particleSize: config.particleSize,
    animateParticles: showParticles && config.animateParticles && motionAllowed,
    pointerRepulsion: showParticles && config.pointerRepulsion && motionAllowed,
    gridOpacity: showGrid ? config.opacity : 0,
    particleOpacity: showParticles ? config.opacity : 0,
    astrolabeOpacity: showAstrolabe ? config.opacity * 0.22 : 0,
    seed: 11,
    reducedMotion,
  };
}

/**
 * Resolves the active Vault Graph canvas theme from document tokens.
 *
 * @param targetDoc Optional document override.
 * @returns Resolved canvas theme snapshot.
 */
export function resolveVaultGraphTheme(targetDoc?: Document): CanvasTheme {
  return resolveCanvasTheme(readVaultGraphThemeSource(targetDoc));
}

/**
 * Observes document theme changes (data-theme, accent, style custom properties,
 * CSS variables) and system color-scheme / reduced-motion media queries.
 *
 * @param listener Callback invoked when the resolved theme may have changed.
 * @returns Cleanup function removing every observer/listener.
 */
export function observeVaultGraphTheme(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => undefined;
  }
  const cleanups: Array<() => void> = [];
  const root = document.documentElement;
  if (typeof MutationObserver !== "undefined") {
    try {
      const observer = new MutationObserver(() => {
        listener();
      });
      observer.observe(root, {
        attributes: true,
        attributeFilter: [
          "data-theme",
          "data-accent",
          "data-density",
          "data-corner-style",
          "data-motion",
          "class",
          "style",
        ],
      });
      cleanups.push(() => {
        observer.disconnect();
      });
    } catch {
      // Ignore mutation observer failures.
    }
  }
  const mediaQueries: string[] = [
    "(prefers-color-scheme: dark)",
    "(prefers-reduced-motion: reduce)",
  ];
  for (const query of mediaQueries) {
    try {
      if (typeof window.matchMedia !== "function") {
        continue;
      }
      const media = window.matchMedia(query);
      const handler = (): void => {
        listener();
      };
      if (typeof media.addEventListener === "function") {
        media.addEventListener("change", handler);
        cleanups.push(() => {
          media.removeEventListener("change", handler);
        });
      } else if (typeof media.addListener === "function") {
        media.addListener(handler);
        cleanups.push(() => {
          media.removeListener(handler);
        });
      }
    } catch {
      // Ignore media query listener failures.
    }
  }
  return () => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
  };
}
