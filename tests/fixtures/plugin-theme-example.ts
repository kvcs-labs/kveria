/**
 * Example safe token-only desktop theme contribution used by unit tests and
 * browser E2E fixtures. No raw CSS, selectors, URLs, external fonts, or
 * executable plugin code are present; only bounded semantic tokens.
 */
import type {
  PluginThemeContribution,
  PluginThemeTokens,
} from "@kveria/plugin-sdk";

/** Example theme plugin reverse-DNS identifier. */
export const EXAMPLE_THEME_PLUGIN_ID = "com.example.theme";

/** Example light appearance semantic token set. */
export const EXAMPLE_LIGHT_THEME_TOKENS: PluginThemeTokens = {
  surfaces: {
    window: "#f7f8fb",
    panel: "#eef1f6",
    canvas: "#ffffff",
    elevated: "#ffffff",
    hover: "#e8ecf4",
    active: "#dde4f0",
  },
  text: {
    primary: "#1a1d24",
    secondary: "#3c4350",
    muted: "#4d5666",
    inverse: "#ffffff",
    accent: "#1d4ed8",
  },
  borders: {
    subtle: "#cfd6e3",
    strong: "#8a94a6",
    focus: "#0b5fff",
  },
  accent: {
    primary: "#1d4ed8",
    hover: "#1e40af",
    active: "#1e3a8a",
    container: "#dbeafe",
    onContainer: "#172554",
  },
  status: {
    success: { fg: "#166534", bg: "#dcfce7" },
    warning: { fg: "#92400e", bg: "#fef3c7" },
    danger: { fg: "#991b1b", bg: "#fee2e2" },
    info: { fg: "#1e40af", bg: "#dbeafe" },
  },
  effects: {
    shadowStrength: 0.35,
    focusRingWidth: 2,
    focusRingOpacity: 0.9,
  },
  radiusScale: 1,
  densityScale: 1,
  fontFamilies: {
    ui: "sans",
    editor: "serif",
    mono: "mono",
  },
  motionDurationScale: 1.1,
};

/** Example dark appearance semantic token set. */
export const EXAMPLE_DARK_THEME_TOKENS: PluginThemeTokens = {
  surfaces: {
    window: "#0e1116",
    panel: "#141922",
    canvas: "#0a0d12",
    elevated: "#1a202b",
    hover: "#222a37",
    active: "#2b3545",
  },
  text: {
    primary: "#f3f6fb",
    secondary: "#cbd5e1",
    muted: "#a7b3c4",
    inverse: "#0e1116",
    accent: "#93c5fd",
  },
  borders: {
    subtle: "#2c3644",
    strong: "#64748b",
    focus: "#7dd3fc",
  },
  accent: {
    primary: "#60a5fa",
    hover: "#93c5fd",
    active: "#3b82f6",
    container: "#1e3a8a",
    onContainer: "#dbeafe",
  },
  status: {
    success: { fg: "#86efac", bg: "#14532d" },
    warning: { fg: "#fde68a", bg: "#78350f" },
    danger: { fg: "#fca5a5", bg: "#7f1d1d" },
    info: { fg: "#93c5fd", bg: "#1e3a8a" },
  },
  effects: {
    shadowStrength: 0.6,
    focusRingWidth: 2,
    focusRingOpacity: 0.95,
  },
  radiusScale: 1.15,
  densityScale: 1,
  fontFamilies: {
    ui: "sans",
    editor: "serif",
    mono: "mono",
  },
  motionDurationScale: 0.85,
};

/** Example dual-appearance token-only plugin theme contribution. */
export const EXAMPLE_THEME_CONTRIBUTION: PluginThemeContribution = {
  id: "aurora",
  name: "Aurora Paper",
  description:
    "Example token-only light and dark theme contributed by a sandboxed plugin.",
  appearance: "both",
  light: EXAMPLE_LIGHT_THEME_TOKENS,
  dark: EXAMPLE_DARK_THEME_TOKENS,
  editorSyntax: {
    light: {
      keyword: "#7c3aed",
      string: "#166534",
      comment: "#4d5666",
    },
    dark: {
      keyword: "#c4b5fd",
      string: "#86efac",
      comment: "#a7b3c4",
    },
  },
  author: "Kveria Example Plugin",
  status: "stable",
};

/** Example plugin manifest contribution section for the theme plugin. */
export const EXAMPLE_THEME_CONTRIBUTIONS = {
  themes: [EXAMPLE_THEME_CONTRIBUTION],
} as const;
