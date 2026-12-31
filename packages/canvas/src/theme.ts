import {
  resolveCanvasTheme,
  type CanvasBackgroundOptions,
  type CanvasTheme,
  type CanvasThemeMode,
  type CanvasThemeTokenSource,
} from "@kveria/canvas-surface";
import {
  resolveGraphConfigColor,
  type CanvasSurfaceConfig,
  type GraphBackgroundConfig,
  type GraphConfigColor,
} from "@kveria/core";
import type { CanvasDocumentPaperConfig } from "./paper-layout.ts";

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
 * Reads active Kveria document theme CSS custom properties into a safe Canvas
 * theme source, falling back to a light palette during SSR/headless rendering.
 */
export function readCanvasPanelThemeSource(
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
    if (view !== null) {
      const computed = view.getComputedStyle(root);
      for (const name of THEME_VARIABLE_NAMES) {
        const value = computed.getPropertyValue(name).trim();
        if (value.length > 0) {
          variables[name] = value;
        }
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

/** Resolves the active Canvas panel theme from document tokens. */
export function resolveCanvasPanelTheme(targetDoc?: Document): CanvasTheme {
  return resolveCanvasTheme(readCanvasPanelThemeSource(targetDoc));
}

/**
 * Observes document theme attributes and system media queries.
 *
 * @param listener Invoked when theme inputs may have changed.
 * @returns Cleanup function removing all observers/listeners.
 */
export function observeCanvasPanelTheme(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => undefined;
  }
  const cleanups: Array<() => void> = [];
  const root = document.documentElement;
  if (typeof MutationObserver !== "undefined") {
    try {
      const observer = new MutationObserver(() => listener());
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
      cleanups.push(() => observer.disconnect());
    } catch {
      // Ignore mutation observer failures.
    }
  }
  for (const query of [
    "(prefers-color-scheme: dark)",
    "(prefers-reduced-motion: reduce)",
  ]) {
    try {
      if (typeof window.matchMedia !== "function") {
        continue;
      }
      const media = window.matchMedia(query);
      const handler = (): void => listener();
      if (typeof media.addEventListener === "function") {
        media.addEventListener("change", handler);
        cleanups.push(() => media.removeEventListener("change", handler));
      } else if (typeof media.addListener === "function") {
        media.addListener(handler);
        cleanups.push(() => media.removeListener(handler));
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

/** Resolves a safe configuration color into concrete CSS color. */
export function resolveCanvasColor(
  color: GraphConfigColor,
  theme: CanvasTheme,
): string {
  return resolveGraphConfigColor(color, theme.paint);
}

/** Maps canvas-surface/graph background defaults to CanvasSurface options. */
export function resolveCanvasBackgroundOptions(
  config: CanvasSurfaceConfig,
  graphBackground: GraphBackgroundConfig | undefined,
  theme: CanvasTheme,
  paper?: CanvasDocumentPaperConfig,
): CanvasBackgroundOptions {
  const pattern = graphBackground?.pattern ?? "grid";
  const reducedMotion =
    graphBackground?.motionPolicy === "reduce"
      ? true
      : graphBackground?.motionPolicy === "full"
        ? false
        : theme.reducedMotion;
  const paperTemplate =
    paper?.template ??
    (config.showGrid && pattern !== "none" ? "grid" : "blank");
  const showGrid =
    paper !== undefined
      ? paper.template !== "blank"
      : config.showGrid && pattern !== "none";
  const showParticles =
    pattern === "decorative" && (graphBackground?.showParticles ?? false);
  return {
    showGrid,
    paperTemplate,
    ...(paper !== undefined
      ? {
          pageLayout: {
            mode: paper.layout,
            pageCount: paper.pageCount,
          },
        }
      : {}),
    showParticles,
    showAstrolabe:
      pattern === "decorative" && (graphBackground?.showAstrolabe ?? false),
    gridSize: config.gridSize,
    majorGridEvery: graphBackground?.majorGridEvery ?? 4,
    particleCount: graphBackground?.particleCount ?? 24,
    particleSize: graphBackground?.particleSize ?? 1.4,
    animateParticles:
      showParticles &&
      (graphBackground?.animateParticles ?? false) &&
      !reducedMotion,
    pointerRepulsion:
      showParticles &&
      (graphBackground?.pointerRepulsion ?? false) &&
      !reducedMotion,
    gridOpacity: showGrid ? (graphBackground?.opacity ?? 1) : 0,
    particleOpacity: showParticles ? (graphBackground?.opacity ?? 1) : 0,
    astrolabeOpacity:
      pattern === "decorative" && (graphBackground?.showAstrolabe ?? false)
        ? (graphBackground?.opacity ?? 1) * 0.22
        : 0,
    seed: 17,
    reducedMotion,
  };
}
