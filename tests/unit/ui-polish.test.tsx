import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_PROFILE_APPEARANCE,
  createDefaultProfile,
  getDefaultAccentSeedForTheme,
  normalizeProfileConfig,
  type ThemeMode,
} from "@kveria/core";
import {
  FileTypeIcon,
  classifyFileKind,
} from "../../apps/desktop/src/workbench/FileTypeIcon.tsx";
import { resolvePluginViewerTarget } from "../../apps/desktop/src/workbench/plugin-viewer-helpers.ts";
import type { ActivePluginContributionsUi } from "../../apps/desktop/src/workbench/types.ts";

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
  });

  test("accepts richer theme presets with signature accents and keeps defaults stable", () => {
    const presets: readonly ThemeMode[] = [
      "system",
      "light",
      "dark",
      "obsidian",
      "midnight",
      "sepia",
      "rose",
    ];
    for (const theme of presets) {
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
    }
    expect(getDefaultAccentSeedForTheme("midnight")).toBe("blue");
    expect(getDefaultAccentSeedForTheme("sepia")).toBe("amber");
    expect(getDefaultAccentSeedForTheme("rose")).toBe("rose");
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
  });
});
