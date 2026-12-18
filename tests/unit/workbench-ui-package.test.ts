import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { THEME_MODES, type ThemeMode } from "@kveria/core";
import {
  DropImportStatusBanner,
  ExternalDropOverlay,
  FileTypeIcon,
  InlineL1ExtractionPrompt,
  RecoveryBar,
  ThemePicker,
  configureWorkbenchUiHost,
  getWorkbenchUiBridge,
  openWorkbenchUiExternalUrl,
  renderGrepLineHighlight,
  resolveDroppedFileEntries,
} from "@kveria/workbench-ui";
import type { KveriaRendererBridge } from "@kveria/workbench-state";
import {
  getKveriaBridge,
  openExternalUrlSafely,
} from "../../apps/desktop/src/workbench/types.ts";

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  configureWorkbenchUiHost({});
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

describe("@kveria/workbench-ui portable package", () => {
  test("SSR renders portable workbench components without desktop globals", () => {
    const themeLabels = Object.fromEntries(
      THEME_MODES.map((theme) => [theme, `Theme ${theme}`]),
    ) as Record<ThemeMode, string>;

    const themeHtml = renderToStaticMarkup(
      createElement(ThemePicker, {
        locale: "en",
        selectedTheme: "nord",
        labels: themeLabels,
        ariaLabel: "Color Theme",
        onSelectTheme: () => undefined,
      }),
    );
    expect(themeHtml).toContain('role="group"');
    expect(themeHtml).toContain('data-testid="kveria-theme-option-nord"');
    expect(themeHtml).toContain('aria-pressed="true"');

    const fileIconHtml = renderToStaticMarkup(
      createElement(FileTypeIcon, { filePath: "notes/welcome.md" }),
    );
    expect(fileIconHtml).toContain('data-testid="kveria-file-type-icon"');
    expect(fileIconHtml).toContain('data-file-kind="markdown"');

    const promptHtml = renderToStaticMarkup(
      createElement(InlineL1ExtractionPrompt, {
        locale: "en",
        hitDocCount: 2,
        estimateBadge: "$0",
        onAnswerNow: () => undefined,
        onExtractHits: () => undefined,
      }),
    );
    expect(promptHtml).toContain(
      'data-testid="kveria-l1-extract-inline-prompt"',
    );
    expect(promptHtml).toContain('data-hit-count="2"');

    const bannerHtml = renderToStaticMarkup(
      createElement(DropImportStatusBanner, {
        locale: "en",
        notice: "Imported 1 file(s) into the Vault.",
        error: null,
        onDismiss: () => undefined,
      }),
    );
    expect(bannerHtml).toContain('data-testid="kveria-drop-import-status"');

    const overlayHtml = renderToStaticMarkup(
      createElement(ExternalDropOverlay, { locale: "en" }),
    );
    expect(overlayHtml).toContain('data-testid="kveria-drop-overlay"');

    const recoveryHtml = renderToStaticMarkup(
      createElement(RecoveryBar, {
        locale: "en",
        notice: null,
        error: null,
        onRunAction: () => undefined,
        onDismissBanner: () => undefined,
      }),
    );
    expect(recoveryHtml).toContain('data-testid="kveria-recovery-bar"');

    const highlightHtml = renderToStaticMarkup(
      createElement(
        "div",
        null,
        renderGrepLineHighlight("alpha beta gamma", 7, 4),
      ),
    );
    expect(highlightHtml).toContain('data-testid="kveria-grep-highlight"');
  });

  test("injects host bridge callbacks and fails closed when unconfigured", async () => {
    configureWorkbenchUiHost({});
    expect(getWorkbenchUiBridge()).toBeUndefined();
    openWorkbenchUiExternalUrl("https://example.com/ignored");
    expect(resolveDroppedFileEntries([new File(["x"], "ignored.md")])).toBe(
      null,
    );

    const openedUrls: string[] = [];
    const bridge: KveriaRendererBridge = {
      getPathForFile: (file) => `/virtual/${file.name}`,
      openExternalUrl: (request) => {
        openedUrls.push(request.url);
        return Promise.resolve({ opened: true });
      },
    };
    (globalThis as { window?: unknown }).window = { kveria: bridge };

    expect(getKveriaBridge()).toBe(bridge);
    configureWorkbenchUiHost({
      getBridge: getKveriaBridge,
      openExternalUrl: openExternalUrlSafely,
    });
    expect(getWorkbenchUiBridge()).toBe(bridge);

    const entries = resolveDroppedFileEntries([
      new File(["# Drop"], "dropped-note.md", { type: "text/markdown" }),
    ]);
    expect(entries).toEqual([
      {
        name: "dropped-note.md",
        path: "/virtual/dropped-note.md",
        isDirectory: false,
      },
    ]);

    openWorkbenchUiExternalUrl("https://example.com/docs");
    openWorkbenchUiExternalUrl("javascript:alert(1)");
    openWorkbenchUiExternalUrl("kveria://anchor/doc");
    await Promise.resolve();
    expect(openedUrls).toEqual(["https://example.com/docs"]);

    const customOpened: string[] = [];
    configureWorkbenchUiHost({
      openExternalUrl: (url) => {
        customOpened.push(url);
      },
    });
    expect(getWorkbenchUiBridge()).toBeUndefined();
    openWorkbenchUiExternalUrl("https://example.org/host");
    expect(customOpened).toEqual(["https://example.org/host"]);
  });

  test("keeps package sources free of desktop app imports", () => {
    const packageRoot = join(import.meta.dir, "../../packages/workbench-ui");
    const sourceDir = join(packageRoot, "src");
    const sourceFiles = readdirSync(sourceDir).filter(
      (name) => name.endsWith(".ts") || name.endsWith(".tsx"),
    );
    expect(sourceFiles.length).toBeGreaterThan(0);
    for (const fileName of sourceFiles) {
      const source = readFileSync(join(sourceDir, fileName), "utf8");
      expect(source).not.toMatch(/from\s+["'](?:@kveria\/desktop|apps\/)/);
      expect(source).not.toMatch(/from\s+["']\.\.\//);
    }

    const manifest = JSON.parse(
      readFileSync(join(packageRoot, "package.json"), "utf8"),
    ) as {
      readonly name: string;
      readonly license: string;
      readonly dependencies: Record<string, string>;
    };
    expect(manifest.name).toBe("@kveria/workbench-ui");
    expect(manifest.license).toBe("GPL-3.0-or-later");
    expect(manifest.dependencies.react).toBe("19.3.1");
    expect(manifest.dependencies["lucide-react"]).toBe("1.89.0");
    expect(manifest.dependencies["@kveria/workbench-state"]).toBe(
      "workspace:*",
    );
    expect(manifest.dependencies["@kveria/desktop"]).toBeUndefined();
  });
});
