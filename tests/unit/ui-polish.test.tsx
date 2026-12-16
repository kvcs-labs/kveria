import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_ACCENT_SEED_BY_THEME,
  DEFAULT_PROFILE_APPEARANCE,
  THEME_MODES,
  createDefaultProfile,
  getDefaultAccentSeedForTheme,
  normalizeProfileConfig,
  type ThemeMode,
} from "@kveria/core";
import {
  FileTypeIcon,
  classifyFileKind,
} from "../../apps/desktop/src/workbench/FileTypeIcon.tsx";
import { ThemePicker } from "../../apps/desktop/src/workbench/ThemePicker.tsx";
import { getWorkbenchTranslations } from "../../apps/desktop/src/workbench/i18n.ts";
import { resolvePluginViewerTarget } from "../../apps/desktop/src/workbench/plugin-viewer-helpers.ts";
import type { ActivePluginContributionsUi } from "../../apps/desktop/src/workbench/types.ts";

const CURATED_THEMES: readonly ThemeMode[] = [
  "nord",
  "tokyo-night",
  "gruvbox",
  "catppuccin",
  "solarized",
  "everforest",
];

describe("Desktop UI polish", () => {
  test("classifies common file formats into semantic icon families", () => {
    expect(classifyFileKind("notes/daily.md")).toBe("markdown");
    expect(classifyFileKind("src/app.tsx")).toBe("code");
    expect(classifyFileKind("reports/sales.csv")).toBe("table");
    expect(classifyFileKind("captions/lesson.srt")).toBe("subtitle");
    expect(classifyFileKind("data/config.jsonc")).toBe("json");
    expect(classifyFileKind("deploy/compose.yaml")).toBe("config");
    expect(classifyFileKind("assets/cover.webp")).toBe("image");
    expect(classifyFileKind("papers/main.pdf")).toBe("pdf");
    expect(classifyFileKind("comics/chapter1.cbz")).toBe("comic");
    expect(classifyFileKind("books/novel.epub")).toBe("ebook");
    expect(classifyFileKind("books/novel.mobi")).toBe("ebook");
    expect(classifyFileKind("books/novel.azw3")).toBe("ebook");
    expect(classifyFileKind("books/novel.azw")).toBe("ebook");
    expect(classifyFileKind("archive/backup.tar.gz")).toBe("archive");
    expect(classifyFileKind("audio/theme.flac")).toBe("audio");
    expect(classifyFileKind("video/demo.mp4")).toBe("video");
    expect(classifyFileKind("canvas/architecture.excalidraw")).toBe("diagram");
    expect(classifyFileKind("LICENSE")).toBe("file");
  });

  test("renders decorative format icons with data-file-kind metadata", () => {
    const html = renderToStaticMarkup(
      <FileTypeIcon filePath="reports/sales.csv" size={14} />,
    );
    expect(html).toContain('data-testid="kveria-file-type-icon"');
    expect(html).toContain('data-file-kind="table"');
    expect(html).toContain('aria-hidden="true"');
    const ebookHtml = renderToStaticMarkup(
      <FileTypeIcon filePath="books/novel.epub" size={14} />,
    );
    expect(ebookHtml).toContain('data-file-kind="ebook"');
  });

  test("accepts richer theme presets with signature accents and keeps defaults stable", () => {
    expect(THEME_MODES).toHaveLength(13);
    expect(new Set(THEME_MODES).size).toBe(THEME_MODES.length);
    for (const theme of CURATED_THEMES) {
      expect(THEME_MODES).toContain(theme);
      expect(DEFAULT_ACCENT_SEED_BY_THEME[theme]).toBeDefined();
    }
    for (const theme of THEME_MODES) {
      const profile = createDefaultProfile({ locale: "en", theme });
      expect(profile.theme).toBe(theme);
      expect(profile.appearance?.accentSeed).toBe(
        getDefaultAccentSeedForTheme(theme),
      );
      const normalized = normalizeProfileConfig({
        ...profile,
        appearance: undefined,
      });
      expect(normalized.theme).toBe(theme);
      expect(normalized.appearance?.accentSeed).toBe(
        DEFAULT_PROFILE_APPEARANCE.accentSeed,
      );
      expect(normalizeProfileConfig({ ...profile, theme }).theme).toBe(theme);
    }
    expect(getDefaultAccentSeedForTheme("midnight")).toBe("blue");
    expect(getDefaultAccentSeedForTheme("sepia")).toBe("amber");
    expect(getDefaultAccentSeedForTheme("rose")).toBe("rose");
    expect(getDefaultAccentSeedForTheme("nord")).toBe("teal");
    expect(getDefaultAccentSeedForTheme("tokyo-night")).toBe("blue");
    expect(getDefaultAccentSeedForTheme("gruvbox")).toBe("amber");
    expect(getDefaultAccentSeedForTheme("catppuccin")).toBe("indigo");
    expect(getDefaultAccentSeedForTheme("solarized")).toBe("blue");
    expect(getDefaultAccentSeedForTheme("everforest")).toBe("emerald");
    expect(normalizeProfileConfig({ theme: "unknown-theme" }).theme).toBe(
      "system",
    );
  });

  test("defines complete CSS tokens for every curated theme preset", () => {
    const tokensCss = readFileSync(
      join(import.meta.dir, "../../apps/desktop/src/styles/tokens.css"),
      "utf8",
    );
    const requiredDeclarations = [
      "color-scheme:",
      "--md-primary:",
      "--md-on-primary:",
      "--md-primary-container:",
      "--md-on-primary-container:",
      "--md-secondary-container:",
      "--md-on-secondary-container:",
      "--md-surface:",
      "--md-surface-container-lowest:",
      "--md-surface-container-low:",
      "--md-surface-container:",
      "--md-surface-container-high:",
      "--md-surface-container-highest:",
      "--md-on-surface:",
      "--md-on-surface-variant:",
      "--md-outline:",
      "--md-outline-variant:",
      "--md-shadow-1:",
      "--md-shadow-2:",
      "--status-success:",
      "--status-warning:",
      "--status-danger:",
      "--surface-code:",
      "--surface-k5-highlight:",
      "--border-k5-highlight:",
    ];
    for (const theme of CURATED_THEMES) {
      const start = tokensCss.indexOf(`[data-theme="${theme}"] {`);
      expect(start).toBeGreaterThanOrEqual(0);
      const end = tokensCss.indexOf("}", start);
      const block = tokensCss.slice(start, end);
      for (const declaration of requiredDeclarations) {
        expect(block).toContain(declaration);
      }
      expect(tokensCss).toContain(
        `.kveria-theme-preview[data-preview-theme="${theme}"]`,
      );
    }
  });

  test("applyProfileAppearanceToDocument persists and applies each curated theme", async () => {
    const { applyProfileAppearanceToDocument } =
      await import("../../apps/desktop/src/theme-applier.ts");
    for (const theme of CURATED_THEMES) {
      const fakeDoc = {
        documentElement: {
          dataset: {} as Record<string, string>,
          style: {
            setProperty() {
              // No-op for the fake document.
            },
            removeProperty() {
              // No-op for the fake document.
            },
          },
        },
      } as unknown as Document;
      applyProfileAppearanceToDocument(
        {
          theme,
          appearance: {
            ...DEFAULT_PROFILE_APPEARANCE,
            accentSeed: getDefaultAccentSeedForTheme(theme),
          },
        },
        fakeDoc,
      );
      expect(fakeDoc.documentElement.dataset.theme).toBe(theme);
      expect(fakeDoc.documentElement.dataset.accent).toBe(
        getDefaultAccentSeedForTheme(theme),
      );
    }
  });

  test("pre-paint theme-init restores every built-in theme from localStorage", () => {
    const source = readFileSync(
      join(import.meta.dir, "../../apps/desktop/src/theme-init.ts"),
      "utf8",
    );
    for (const theme of THEME_MODES) {
      const dataset: Record<string, string> = {};
      runInNewContext(source, {
        localStorage: {
          getItem(key: string) {
            return key === "kveria.theme" ? theme : null;
          },
        },
        document: { documentElement: { dataset } },
      });
      expect(dataset.theme).toBe(theme);
    }
    const invalidDataset: Record<string, string> = {};
    runInNewContext(source, {
      localStorage: {
        getItem(key: string) {
          return key === "kveria.theme" ? "not-a-theme" : null;
        },
      },
      document: { documentElement: { dataset: invalidDataset } },
    });
    expect(invalidDataset.theme).toBeUndefined();
  });

  test("pre-paint theme-init restores validated custom hex accents consistently with theme-applier", async () => {
    const { applyProfileAppearanceToDocument, hexToOklchHueChroma } =
      await import("../../apps/desktop/src/theme-applier.ts");
    const source = readFileSync(
      join(import.meta.dir, "../../apps/desktop/src/theme-init.ts"),
      "utf8",
    );
    const customAccents: readonly `#${string}`[] = [
      "#10b981",
      "#FF5500",
      "#3366FF",
      "#808080",
      "#000000",
    ];
    for (const accent of customAccents) {
      const dataset: Record<string, string> = {};
      const styleProps = new Map<string, string>();
      const root = {
        dataset,
        style: {
          setProperty(name: string, value: string) {
            styleProps.set(name, value);
          },
          removeProperty(name: string) {
            styleProps.delete(name);
          },
        },
      };
      runInNewContext(source, {
        localStorage: {
          getItem(key: string) {
            return key === "kveria.accent" ? accent : null;
          },
        },
        document: { documentElement: root },
      });
      expect(dataset.accent).toBe(accent);
      const expected = hexToOklchHueChroma(accent);
      expect(expected).not.toBeNull();
      expect(styleProps.get("--md-primary-hue")).toBe(String(expected?.hue));
      expect(styleProps.get("--md-primary-chroma")).toBe(
        String(expected?.chroma),
      );

      const applierDataset: Record<string, string> = {};
      const applierProps = new Map<string, string>();
      const applierDoc = {
        documentElement: {
          dataset: applierDataset,
          style: {
            setProperty(name: string, value: string) {
              applierProps.set(name, value);
            },
            removeProperty(name: string) {
              applierProps.delete(name);
            },
          },
        },
      } as unknown as Document;
      applyProfileAppearanceToDocument(
        {
          theme: "light",
          appearance: {
            ...DEFAULT_PROFILE_APPEARANCE,
            accentSeed: accent,
          },
        },
        applierDoc,
      );
      expect(dataset.accent).toBe(applierDataset.accent);
      expect(styleProps.get("--md-primary-hue")).toBe(
        applierProps.get("--md-primary-hue"),
      );
      expect(styleProps.get("--md-primary-chroma")).toBe(
        applierProps.get("--md-primary-chroma"),
      );
    }
  });

  test("pre-paint theme-init ignores malformed accent values and preserves presets", () => {
    const source = readFileSync(
      join(import.meta.dir, "../../apps/desktop/src/theme-init.ts"),
      "utf8",
    );
    const malformed = [
      "#12345",
      "#gggggg",
      "rgb(16, 185, 129)",
      "#10b981; background: red",
      "not-a-color",
      "",
    ];
    for (const accent of malformed) {
      const dataset: Record<string, string> = {};
      const styleProps = new Map<string, string>();
      runInNewContext(source, {
        localStorage: {
          getItem(key: string) {
            return key === "kveria.accent" ? accent : null;
          },
        },
        document: {
          documentElement: {
            dataset,
            style: {
              setProperty(name: string, value: string) {
                styleProps.set(name, value);
              },
            },
          },
        },
      });
      expect(dataset.accent).toBeUndefined();
      expect(styleProps.size).toBe(0);
    }

    const presetDataset: Record<string, string> = {};
    const presetStyle = new Map<string, string>();
    runInNewContext(source, {
      localStorage: {
        getItem(key: string) {
          return key === "kveria.accent" ? "emerald" : null;
        },
      },
      document: {
        documentElement: {
          dataset: presetDataset,
          style: {
            setProperty(name: string, value: string) {
              presetStyle.set(name, value);
            },
          },
        },
      },
    });
    expect(presetDataset.accent).toBe("emerald");
    expect(presetStyle.size).toBe(0);
  });

  test("renders visual theme picker cards with accessible selection and localized labels", () => {
    const enLabels = getWorkbenchTranslations("en");
    const zhLabels = getWorkbenchTranslations("zh-CN");
    const enPickerHtml = renderToStaticMarkup(
      <ThemePicker
        locale="en"
        selectedTheme="tokyo-night"
        ariaLabel={enLabels.settingsThemeLabel}
        labels={{
          system: enLabels.settingsThemeSystem,
          light: enLabels.settingsThemeLight,
          dark: enLabels.settingsThemeDark,
          obsidian: enLabels.settingsThemeObsidian,
          midnight: enLabels.settingsThemeMidnight,
          sepia: enLabels.settingsThemeSepia,
          rose: enLabels.settingsThemeRose,
          nord: enLabels.settingsThemeNord,
          "tokyo-night": enLabels.settingsThemeTokyoNight,
          gruvbox: enLabels.settingsThemeGruvbox,
          catppuccin: enLabels.settingsThemeCatppuccin,
          solarized: enLabels.settingsThemeSolarized,
          everforest: enLabels.settingsThemeEverforest,
        }}
        onSelectTheme={() => undefined}
      />,
    );
    expect(enPickerHtml).toContain('role="group"');
    expect(enPickerHtml).toContain('aria-label="Color Theme"');
    expect(enPickerHtml).not.toContain("<style");
    for (const theme of THEME_MODES) {
      expect(enPickerHtml).toContain(
        `data-testid="kveria-theme-option-${theme}"`,
      );
      expect(enPickerHtml).toContain(`data-preview-theme="${theme}"`);
    }
    expect(enPickerHtml).toMatch(
      /data-testid="kveria-theme-option-tokyo-night"[^>]*aria-pressed="true"/,
    );
    expect(enPickerHtml).toMatch(
      /data-testid="kveria-theme-option-nord"[^>]*aria-pressed="false"/,
    );
    expect(enPickerHtml).toContain("Tokyo Night");
    expect(enPickerHtml).toContain("Nord Frost");
    expect(enPickerHtml).toContain("Catppuccin Mocha");
    expect(enPickerHtml.match(/aria-pressed="true"/g)?.length).toBe(1);

    const zhPickerHtml = renderToStaticMarkup(
      <ThemePicker
        locale="zh-CN"
        selectedTheme="everforest"
        ariaLabel={zhLabels.settingsThemeLabel}
        labels={{
          system: zhLabels.settingsThemeSystem,
          light: zhLabels.settingsThemeLight,
          dark: zhLabels.settingsThemeDark,
          obsidian: zhLabels.settingsThemeObsidian,
          midnight: zhLabels.settingsThemeMidnight,
          sepia: zhLabels.settingsThemeSepia,
          rose: zhLabels.settingsThemeRose,
          nord: zhLabels.settingsThemeNord,
          "tokyo-night": zhLabels.settingsThemeTokyoNight,
          gruvbox: zhLabels.settingsThemeGruvbox,
          catppuccin: zhLabels.settingsThemeCatppuccin,
          solarized: zhLabels.settingsThemeSolarized,
          everforest: zhLabels.settingsThemeEverforest,
        }}
        onSelectTheme={() => undefined}
      />,
    );
    expect(zhPickerHtml).toContain('aria-label="配色主题"');
    expect(zhPickerHtml).toContain("东京夜色");
    expect(zhPickerHtml).toContain("常青松林");
    expect(zhPickerHtml).toMatch(
      /data-testid="kveria-theme-option-everforest"[^>]*aria-pressed="true"/,
    );
  });

  test("active plugin FileViewer takes precedence over core text extensions and falls back when disabled", () => {
    const contributions: ActivePluginContributionsUi = {
      llmProviders: [],
      ingestors: [],
      tools: [],
      fileViewers: [
        {
          pluginId: "official.csv-table-viewer",
          pluginName: "CSV Table Viewer",
          pluginVersion: "0.0.1",
          runtime: "js-utility",
          viewer: {
            id: "csv-table",
            label: "CSV Table Viewer",
            extensions: [".csv", ".tsv"],
            panelKind: "file-viewer",
            readOnly: true,
            method: "viewer.render",
          },
        },
      ],
    };
    const active = resolvePluginViewerTarget(
      "/vault/reports/sales.csv",
      contributions,
      [],
      "reports",
    );
    expect(active.mode).toBe("plugin-viewer");
    if (active.mode === "plugin-viewer") {
      expect(active.extension).toBe(".csv");
      expect(active.entry.pluginId).toBe("official.csv-table-viewer");
    }
    const fallback = resolvePluginViewerTarget(
      "/vault/reports/sales.csv",
      { llmProviders: [], fileViewers: [], ingestors: [], tools: [] },
      [],
      "reports",
    );
    expect(fallback.mode).toBe("core-note");
    for (const ebookPath of [
      "/vault/books/novel.epub",
      "/vault/books/novel.mobi",
      "/vault/books/novel.azw3",
      "/vault/books/novel.azw",
    ]) {
      const resolution = resolvePluginViewerTarget(
        ebookPath,
        { llmProviders: [], fileViewers: [], ingestors: [], tools: [] },
        [],
        "books",
      );
      expect(resolution.mode).toBe("core-note");
    }
  });
});
