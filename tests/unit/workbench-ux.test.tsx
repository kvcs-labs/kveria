import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { verifyK5CitationSpan, utf8OffsetToUtf16 } from "@kveria/editor";
import { DEMO_READER_ANCHORS } from "@kveria/reader";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import { collectLeaves } from "../../packages/panel-wm/src/layout-tree.ts";
import { applyProfileAppearanceToDocument } from "../../apps/desktop/src/theme-applier.ts";
import {
  CommandPaletteDialog,
  DEFAULT_WORKBENCH_DOCUMENT,
  VaultGrepDialog,
  WORKBENCH_I18N_DICTIONARY,
  computeNoteStatistics,
  extractMarkdownHeadingOutline,
  filterExplorerTree,
  getWorkbenchTranslations,
  inferExplorerKindFromName,
  sanitizeUserErrorMessage,
  type KnownUserErrorCode,
} from "../../apps/desktop/src/workbench/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

describe("Workbench UX (VaultExplorer, EvidenceInspector, RecoveryBar, SettingsDialog)", () => {
  test("1. enforces 100% en and zh-CN translation key parity with non-empty strings", () => {
    const enKeys = Object.keys(WORKBENCH_I18N_DICTIONARY.en).sort();
    const zhKeys = Object.keys(WORKBENCH_I18N_DICTIONARY["zh-CN"]).sort();
    expect(zhKeys).toEqual(enKeys);

    const enCatalog = getWorkbenchTranslations("en");
    const zhCatalog = getWorkbenchTranslations("zh-CN");
    for (const key of enKeys) {
      const typedKey = key as keyof typeof enCatalog;
      expect(enCatalog[typedKey].trim().length).toBeGreaterThan(0);
      expect(zhCatalog[typedKey].trim().length).toBeGreaterThan(0);
    }
  });

  test("2. sanitizeUserErrorMessage maps known error codes and redacts stacks, host paths, and tokens", () => {
    const codes: readonly KnownUserErrorCode[] = [
      "SOURCE_NOT_FOUND",
      "VAULT_NOT_FOUND",
      "PLUGIN_BUNDLE_INVALID",
      "CAPABILITY_DENIED",
      "RATE_LIMITED",
      "OFFLINE",
    ];
    for (const code of codes) {
      const raw = new Error(
        `${code}: /home/alice/secret.vault.jsonc\n    at openVault (/srv/app/main.ts:42:9)`,
      );
      const enMsg = sanitizeUserErrorMessage(raw, "en");
      const zhMsg = sanitizeUserErrorMessage(raw, "zh-CN");
      expect(enMsg).not.toContain("/home/alice");
      expect(enMsg).not.toContain("at openVault");
      expect(zhMsg).not.toContain("/home/alice");
      expect(zhMsg).not.toContain("at openVault");
      expect(enMsg).not.toBe(zhMsg);
    }

    const fakeBearer = ["eyJhbGciOiJIUzI1NiJ9", "syntheticPayload"].join(".");
    const fakeApiKey = ["sk", "proj", "synthetic00000001"].join("-");
    const fakeGhToken = ["ghp", "synthetic00000001"].join("_");
    const messyRaw = [
      `Error: Failed to connect with Bearer ${fakeBearer}`,
      `using api_key=${fakeApiKey} and ${fakeGhToken}`,
      "reading /home/alice/private/notes.md and C:\\Users\\alice\\vault.jsonc",
      "    at fetchModel (file:///srv/work/app/bundle.js:12:4)",
      "    at async runTurn (/opt/kveria/index.ts:88:3)",
    ].join("\n");

    const cleanedEn = sanitizeUserErrorMessage(messyRaw, "en");
    expect(cleanedEn).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(cleanedEn).not.toContain(fakeApiKey);
    expect(cleanedEn).not.toContain(fakeGhToken);
    expect(cleanedEn).not.toContain("/home/alice");
    expect(cleanedEn).not.toContain("C:\\Users\\alice");
    expect(cleanedEn).not.toContain("file:///");
    expect(cleanedEn).not.toContain("at fetchModel");
    expect(cleanedEn).not.toContain("at async runTurn");
    expect(cleanedEn).toContain("[redacted]");
    expect(cleanedEn).toContain("[redacted-path]");
  });

  test("3. VaultExplorer supports folder toggle, search filter, ingest, and note/reader navigation", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    // Folder expand/collapse toggles cleanly.
    const initialNotes = store
      .getState()
      .explorerSources.find((n) => n.id === "src-folder-notes");
    expect(initialNotes?.expanded).toBe(true);
    store.getState().toggleExplorerFolder("src-folder-notes");
    const collapsedNotes = store
      .getState()
      .explorerSources.find((n) => n.id === "src-folder-notes");
    expect(collapsedNotes?.expanded).toBe(false);
    store.getState().toggleExplorerFolder("src-folder-notes");

    // Search filter narrows tree while preserving matching ancestor folders.
    store.getState().setExplorerSearchQuery("kvcs-chronicles");
    const filtered = filterExplorerTree(
      store.getState().explorerSources,
      store.getState().explorerSearchQuery,
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.id).toBe("src-folder-media");
    store.getState().setExplorerSearchQuery("");

    // Ingesting dropped/manual files infers note vs media without node:path.
    expect(inferExplorerKindFromName("chapter-2.cbz")).toBe("media");
    expect(inferExplorerKindFromName("scan.PDF")).toBe("media");
    expect(inferExplorerKindFromName("novel.epub")).toBe("media");
    expect(inferExplorerKindFromName("novel.MOBI")).toBe("media");
    expect(inferExplorerKindFromName("novel.azw3")).toBe("media");
    expect(inferExplorerKindFromName("summary.md")).toBe("note");

    store.getState().ingestDroppedFiles([
      {
        name: "dropped-research.md",
        textContent: "# Dropped Note\nVerified local drop.",
      },
      { name: "dropped-comic.cbz" },
    ]);
    const mediaFolder = store
      .getState()
      .explorerSources.find((n) => n.id === "src-folder-media");
    expect(
      mediaFolder?.children?.some((c) => c.name === "dropped-comic.cbz"),
    ).toBe(true);

    // Selecting a media node switches to reader tab; selecting a note node switches to notes tab.
    store.getState().selectExplorerNode("media-kvcs-chronicles");
    expect(store.getState().activeTabId).toBe("reader");

    store.getState().selectExplorerNode("note-quickstart-guide");
    expect(store.getState().activeTabId).toBe("notes");
    expect(store.getState().activeDocumentText).toBe(
      DEFAULT_WORKBENCH_DOCUMENT,
    );

    // SSR renders decluttered explorer: no permanent dropzone box, no green Synced badges,
    // bottom-left Vault Switcher, and only real Relocated/Missing/Stale warnings.
    const html = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(html).toContain('data-testid="kveria-vault-explorer"');
    expect(html).not.toContain('data-testid="kveria-explorer-dropzone"');
    expect(html).toContain('data-testid="kveria-explorer-vault-switcher"');
    expect(html).not.toContain(">Synced<");
    expect(html).toContain("Relocated");
    expect(html).toContain("Missing");
    expect(html).toContain("Stale");
    expect(html).toContain("Locate Moved Folder");
  });

  test("4. EvidenceInspector verifies K-5 spans, filters status, and jumps to notes or reader anchors", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("evidence");

    // Grounded note card has valid K-5 UTF-8 byte offsets and SHA-256 digest.
    const groundedNote = store
      .getState()
      .evidenceCards.find((c) => c.id === "ev-note-grounded-1");
    expect(groundedNote?.k5Span).toBeDefined();
    const verification = verifyK5CitationSpan(
      store.getState().activeDocumentText,
      groundedNote!.k5Span!,
    );
    expect(verification.valid).toBe(true);
    expect(verification.reason).toBe("ok");

    // Filtering to "stale" shows only stale cards in SSR.
    store.getState().setEvidenceFilter("stale");
    const staleHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(staleHtml).toContain('data-testid="kveria-evidence-inspector"');
    expect(staleHtml).toContain("Outdated Summary Digest");
    expect(staleHtml).not.toContain("K-5 UTF-8 Byte Grounding");

    store.getState().setEvidenceFilter("all");
    const allHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(allHtml).toContain("K-5 SHA-256:");
    expect(allHtml).toContain("Moved from");
    expect(allHtml).toContain("Jump to Source: K-5 UTF-8 Byte Grounding");

    // Jump to note card sets activeCitationSpan and activates notes tab.
    store.getState().jumpToEvidenceCard("ev-note-grounded-1");
    expect(store.getState().activeTabId).toBe("notes");
    expect(store.getState().activeCitationSpan).toEqual(groundedNote!.k5Span!);

    // Jump to visual card selects DEMO_READER_ANCHORS[0].id and activates reader tab.
    store.getState().setActiveTab("evidence");
    store.getState().jumpToEvidenceCard("ev-visual-grounded-1");
    expect(store.getState().activeTabId).toBe("reader");
    expect(store.getState().activeVisualAnchorId).toBe(
      DEMO_READER_ANCHORS[0]!.id,
    );
  });

  test("5. RecoveryBar runs all 3 actions, detects tampered documents, and sanitizes IPC errors", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    const initialGrounded = store.getState().groundedCardCount;
    expect(initialGrounded).toBe(2);

    // 1) locate-moved-folder repairs relocated card & missing folder.
    await store.getState().runRecoveryAction("locate-moved-folder");
    expect(store.getState().groundedCardCount).toBe(3);
    expect(store.getState().recoveryNotice).toContain("re-linked");
    const externalFolder = store
      .getState()
      .explorerSources.find((n) => n.id === "src-folder-external");
    expect(externalFolder?.status).toBe("synced");

    // 2) rebuild-cache updates notice calmly offline.
    await store.getState().runRecoveryAction("rebuild-cache");
    expect(store.getState().recoveryNotice).toContain("rebuilt");

    // 3) verify-citations detects edited/tampered activeDocumentText and marks affected card stale.
    store
      .getState()
      .setActiveDocumentText(
        DEFAULT_WORKBENCH_DOCUMENT.replace(
          "exact UTF-8 offsets",
          "other UTF-8 offsets",
        ),
      );
    await store.getState().runRecoveryAction("verify-citations");
    const checkedCard = store
      .getState()
      .evidenceCards.find((c) => c.id === "ev-note-grounded-1");
    expect(checkedCard?.status).toBe("stale");
    expect(checkedCard?.verificationReason).toBe("quote-mismatch");
    expect(store.getState().groundedCardCount).toBe(2);

    // Mocked preload IPC error is sanitized with zero stack traces or tokens.
    (globalThis as { window?: unknown }).window = {
      kveria: {
        runDoctor: () =>
          Promise.reject(
            new Error(
              "Doctor failed for /home/dev/vault with Bearer secret-token-999\n    at runDoctor (/srv/electron/main.ts:91:5)",
            ),
          ),
      },
    };
    await store.getState().runRecoveryAction("verify-citations");
    const errText = store.getState().recoveryError;
    expect(errText).not.toBeNull();
    expect(errText).not.toContain("/home/dev");
    expect(errText).not.toContain("secret-token-999");
    expect(errText).not.toContain("at runDoctor");

    const errorHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).not.toContain("at runDoctor");
  });

  test("6. SettingsDialog renders native <dialog> without redundant ARIA, manages air-gap, plugins, and .kvpkg in en and zh-CN", async () => {
    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
      settingsOpen: true,
    });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    // Toggle Air-Gapped mode and toggle a plugin.
    store.getState().updatePrivacyCostSettings({
      airGapped: true,
      confirmationThresholdUsd: 0.25,
      perTurnCapUsd: 2.0,
      agentRuntime: "external-acp",
    });
    await store.getState().togglePluginEnabled("kveria-plugin-office-bridge");

    // Invalid .kvpkg path fails calmly without stack trace.
    const invalidOk = await store
      .getState()
      .importLocalKvpkgPlugin("../bad-plugin.zip");
    expect(invalidOk).toBe(false);
    expect(store.getState().pluginError).toContain(".kvpkg");

    // Valid .kvpkg import succeeds.
    const validOk = await store
      .getState()
      .importLocalKvpkgPlugin("custom-cbr-reader.kvpkg");
    expect(validOk).toBe(true);
    expect(
      store
        .getState()
        .installedPlugins.some((p) => p.name === "custom-cbr-reader"),
    ).toBe(true);

    store.getState().setSettingsSection("privacy");
    const privacyEnHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(privacyEnHtml).toContain("<dialog");
    expect(privacyEnHtml).not.toContain('role="dialog"');
    expect(privacyEnHtml).not.toContain("aria-modal");
    expect(privacyEnHtml).toContain("aria-labelledby=");
    expect(privacyEnHtml).toContain("Workbench Settings &amp; Plugins");
    expect(privacyEnHtml).toContain("Air-Gapped");
    expect(privacyEnHtml).not.toContain(
      'data-testid="kveria-settings-section-plugins"',
    );

    store.getState().setSettingsSection("plugins");
    const pluginsEnHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(pluginsEnHtml).toContain("CBZ &amp; ComicInfo Reader");
    expect(pluginsEnHtml).toContain("custom-cbr-reader");
    expect(pluginsEnHtml).toContain("Import Local .kvpkg");
    expect(pluginsEnHtml).not.toContain(
      'data-testid="kveria-settings-section-privacy"',
    );

    // Switch to zh-CN and verify localized rendering across sections.
    store.getState().selectLocale("zh-CN");
    const pluginsZhHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(pluginsZhHtml).toContain("工作台设置与插件管理");
    expect(pluginsZhHtml).toContain("导入本地 .kvpkg");

    store.getState().setSettingsSection("privacy");
    const privacyZhHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(privacyZhHtml).toContain("离线 / 仅内网隔离模式");

    store.getState().setSettingsSection("appearance");
    store.getState().selectTheme("tokyo-night");
    const appearanceZhHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(appearanceZhHtml).toContain(
      'data-testid="kveria-theme-option-tokyo-night"',
    );
    expect(appearanceZhHtml).toMatch(
      /data-testid="kveria-theme-option-tokyo-night"[^>]*aria-pressed="true"/,
    );
    expect(appearanceZhHtml).toContain("东京夜色");
    expect(appearanceZhHtml).toContain("北欧霜蓝");
  });

  test("7. redacts quoted secrets, inline async frames, and /usr|/nix paths; rolls back rejected bridge mutations", async () => {
    const sanitizedQuoted = sanitizeUserErrorMessage(
      "Auth failed api_key=\"my-raw-secret-999\" token='raw-tok-888' password=`raw-pass`",
      "en",
    );
    expect(sanitizedQuoted).not.toContain("my-raw-secret-999");
    expect(sanitizedQuoted).not.toContain("raw-tok-888");
    expect(sanitizedQuoted).not.toContain("raw-pass");

    const sanitizedAsync = sanitizeUserErrorMessage(
      "Failed at async runTurn (/usr/local/lib/app.ts:10:2) near /nix/store/abc-pkg/bin/tool",
      "en",
    );
    expect(sanitizedAsync).not.toContain("async runTurn");
    expect(sanitizedAsync).not.toContain("/usr/local");
    expect(sanitizedAsync).not.toContain("/nix/store");

    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    // Active vault uses semantic <h1> and disambiguated inline recovery aria-labels.
    store.getState().setActiveTab("evidence");
    const activeHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(activeHtml).toMatch(
      /<h1[^>]*>QCCE Grounded Evidence Inspector<\/h1>/,
    );
    expect(activeHtml).toContain(
      'aria-label="Locate Moved Folder: Relocated Citation Checklist"',
    );
    expect(activeHtml).toContain(
      'aria-label="Verify Grounded Citations: Outdated Summary Digest"',
    );

    const prevPlugins = store.getState().installedPlugins;
    const prevSources = store.getState().explorerSources;
    const prevCards = store.getState().evidenceCards;
    const prevCount = store.getState().groundedCardCount;

    (globalThis as { window?: unknown }).window = {
      kveria: {
        installLocalPlugin: () =>
          Promise.reject(new Error("CAPABILITY_DENIED")),
        relocateVaultSource: () =>
          Promise.reject(new Error("SOURCE_NOT_FOUND")),
      },
    };

    const pluginResult = await store
      .getState()
      .importLocalKvpkgPlugin("evil-unsigned.kvpkg");
    expect(pluginResult).toBe(false);
    expect(store.getState().installedPlugins).toEqual(prevPlugins);
    expect(store.getState().pluginNotice).toBeNull();
    expect(store.getState().pluginError).toContain("sandbox capability policy");

    await store.getState().runRecoveryAction("locate-moved-folder", {
      sourceNodeId: "src-folder-external",
    });
    expect(store.getState().explorerSources).toEqual(prevSources);
    expect(store.getState().evidenceCards).toEqual(prevCards);
    expect(store.getState().groundedCardCount).toBe(prevCount);
    expect(store.getState().recoveryNotice).toBeNull();
    expect(store.getState().recoveryError).toContain("could not be found");
  });

  test("8. ContextInspector outline/stats, CommandPalette, Hotkeys conflict detection, and CSP-safe theme-applier work cleanly", async () => {
    const md = [
      "# Main Heading",
      "Some intro words here.",
      "```ts",
      "# Not a heading inside code",
      "```",
      "## Sub Section",
      "### Deep Detail",
    ].join("\n");
    const outline = extractMarkdownHeadingOutline(md);
    expect(outline).toHaveLength(3);
    expect(outline.map((item) => [item.level, item.text])).toEqual([
      [1, "Main Heading"],
      [2, "Sub Section"],
      [3, "Deep Detail"],
    ]);

    const stats = computeNoteStatistics(md);
    expect(stats.words).toBe(21);
    expect(stats.lines).toBe(7);
    expect(stats.utf8Bytes).toBe(md.length);

    // CSP-safe applyProfileAppearanceToDocument sets only dataset + CSSOM custom properties.
    const props = new Map<string, string>();
    const fakeDoc = {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: {
          setProperty(name: string, val: string) {
            props.set(name, val);
          },
        },
      },
    } as unknown as Document;

    applyProfileAppearanceToDocument(
      {
        theme: "dark",
        appearance: {
          accentSeed: "emerald",
          uiFontFamily: "Inter, sans-serif",
          uiFontSizePx: 15,
          editorFontFamily: "Georgia, serif",
          editorFontSizePx: 18,
          editorLineHeight: 1.8,
          monoFontFamily: "JetBrains Mono, monospace",
          monoFontSizePx: 14,
          readableLineWidth: "wide",
          density: "compact",
          cornerStyle: "pill",
        },
      },
      fakeDoc,
    );
    expect(fakeDoc.documentElement.dataset.theme).toBe("dark");
    expect(fakeDoc.documentElement.dataset.accent).toBe("emerald");
    expect(fakeDoc.documentElement.dataset.density).toBe("compact");
    expect(fakeDoc.documentElement.dataset.cornerStyle).toBe("pill");
    expect(props.get("--kveria-font-editor")).toBe("Georgia, serif");
    expect(props.get("--kveria-font-editor-size")).toBe("18px");
    expect(props.get("--kveria-editor-line-height")).toBe("1.8");
    expect(props.get("--kveria-editor-max-width")).toBe("72rem");
    expect(props.get("--kveria-font-mono")).toBe("JetBrains Mono, monospace");
    expect(props.get("--kveria-font-mono-size")).toBe("14px");

    // Hotkey conflict detection + SettingsDialog & CommandPalette SSR rendering.
    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
      settingsOpen: true,
    });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    const okNoConflict = await store
      .getState()
      .updateKeymapOverrides({ "workbench.quickOpen": "Mod+O" });
    expect(okNoConflict).toBe(true);

    const hasConflict = await store
      .getState()
      .updateKeymapOverrides({ "workbench.quickOpen": "Mod+Shift+P" });
    expect(hasConflict).toBe(false);

    store.getState().setCommandPaletteOpen(true);
    store.getState().setSettingsSection("hotkeys");
    const hotkeysHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(hotkeysHtml).toContain('data-testid="kveria-document-inspector"');
    expect(hotkeysHtml).toContain('data-testid="kveria-command-palette"');
    expect(hotkeysHtml).toContain(
      'data-testid="kveria-hotkeys-conflict-banner"',
    );
    expect(hotkeysHtml).not.toContain(
      'data-testid="kveria-gpu-status-summary"',
    );

    store.getState().setSettingsSection("hardware");
    const hardwareHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(hardwareHtml).toContain('data-testid="kveria-gpu-status-summary"');
    expect(hardwareHtml).not.toContain(
      'data-testid="kveria-hotkeys-conflict-banner"',
    );
  });

  test("9. hydrateFromBridge, createNewNote, saveActiveNote, and setPtyCapabilityApproved integrate with Electron bridge and handle failures", async () => {
    const savedCalls: Array<{
      vaultId?: string;
      filePath: string;
      content: string;
      reconcile?: boolean;
    }> = [];
    const approvalCalls: boolean[] = [];

    (globalThis as { window?: unknown }).window = {
      kveria: {
        getProfile: () =>
          Promise.resolve({
            isFirstLaunch: false,
            paths: { profilesDir: "/tmp/profiles" },
            profile: {
              schemaVersion: 1,
              id: "default",
              locale: "zh-CN",
              theme: "dark",
              vimPreviewEnabled: true,
              recentVaultIds: ["vault-1"],
              providers: [],
              keymapOverrides: {},
              hardwareAcceleration: false,
              airGapped: true,
              appearance: {
                accentSeed: "teal",
                uiFontFamily: "Inter, sans-serif",
                uiFontSizePx: 15,
                editorFontFamily: "Georgia, serif",
                editorFontSizePx: 17,
                editorLineHeight: 1.75,
                monoFontFamily: "JetBrains Mono, monospace",
                monoFontSizePx: 13,
                readableLineWidth: "narrow",
                density: "compact",
                cornerStyle: "sharp",
              },
              editorBehavior: {
                autoSave: true,
                spellcheck: true,
                showLineNumbers: true,
                showInlineTitle: false,
                tabSize: 4,
                autoPairBrackets: true,
                defaultViewMode: "source",
              },
            },
            activeVault: {
              manifest: {
                schemaVersion: 1,
                id: "vault-1",
                name: "Hydrated Vault",
                createdAt: "2026-12-10T00:00:00.000Z",
                relocationHint: "prompt",
                sources: [
                  {
                    id: "primary-notes",
                    label: "Notes",
                    rootUri: "/tmp/vault-1",
                    includeGlobs: ["**/*.md"],
                    excludeGlobs: [],
                  },
                ],
              },
              manifestPath: "/tmp/vault-1.vault.jsonc",
            },
          }),
        getGpuStatus: () =>
          Promise.resolve({
            hardwareAccelerationEnabled: false,
            compositing: "disabled_off",
            webgl: "disabled_off",
            videoDecode: "disabled_off",
            vulkan: "unavailable",
            platform: "linux",
            switchesApplied: [],
          }),
        scanVaultTree: () =>
          Promise.resolve({
            vaultId: "vault-1",
            nodes: [
              {
                id: "note-disk-1",
                parentId: null,
                name: "disk-note.md",
                path: "/tmp/vault-1/disk-note.md",
                kind: "note",
                status: "synced",
                sourceRefId: "primary-notes",
              },
            ],
          }),
        readNote: () =>
          Promise.resolve({
            vaultId: "vault-1",
            filePath: "/tmp/vault-1/disk-note.md",
            content: "# From Disk\nHydrated cleanly.",
            byteSize: 28,
            mtimeMs: 1,
          }),
        saveNote: (req: { filePath: string; content: string }) => {
          savedCalls.push(req);
          return Promise.resolve({
            vaultId: "vault-1",
            filePath: req.filePath,
            byteSize: req.content.length,
            sha256: "a".repeat(64),
            reconciled: true,
          });
        },
        setPtyApproval: (req: { approved: boolean }) => {
          approvalCalls.push(req.approved);
          return Promise.resolve({ approved: req.approved });
        },
      },
    };

    const store = createWorkbenchStore({ isFirstLaunch: true });
    await store.getState().hydrateFromBridge();
    expect(store.getState().isFirstLaunch).toBe(false);
    expect(store.getState().locale).toBe("zh-CN");
    expect(store.getState().theme).toBe("dark");
    expect(store.getState().appearance.accentSeed).toBe("teal");
    expect(store.getState().editorBehavior.showLineNumbers).toBe(true);
    expect(store.getState().livePreviewEnabled).toBe(false);
    expect(store.getState().vimPreviewEnabled).toBe(true);
    expect(store.getState().hardwareAcceleration).toBe(false);
    expect(store.getState().privacyCostSettings.airGapped).toBe(true);
    expect(store.getState().activeVault?.name).toBe("Hydrated Vault");
    expect(store.getState().activeDocumentText).toBe(
      "# From Disk\nHydrated cleanly.",
    );
    expect(store.getState().gpuStatus?.compositing).toBe("disabled_off");

    store.getState().setActiveDocumentText("# Edited Disk Note");
    expect(store.getState().noteDirty).toBe(true);
    const saved = await store.getState().saveActiveNote();
    expect(saved).toBe(true);
    expect(store.getState().noteDirty).toBe(false);
    expect(savedCalls).toEqual([
      {
        vaultId: "vault-1",
        filePath: "/tmp/vault-1/disk-note.md",
        content: "# Edited Disk Note",
        reconcile: true,
      },
    ]);

    store.getState().setPtyCapabilityApproved(true);
    expect(approvalCalls).toEqual([true]);

    // Resilience when bridge rejects during hydration.
    (globalThis as { window?: unknown }).window = {
      kveria: {
        getProfile: () => Promise.reject(new Error("OFFLINE")),
        getGpuStatus: () => Promise.reject(new Error("GPU_ERR")),
      },
    };
    const fallbackStore = createWorkbenchStore({ isFirstLaunch: true });
    await fallbackStore.getState().hydrateFromBridge();
    expect(fallbackStore.getState().hydrated).toBe(true);
    expect(fallbackStore.getState().isFirstLaunch).toBe(true);
  });

  test("10. Electron .kvpkg install omits fake path hash, uses lockRecord, motionSpeed updates --kveria-motion-scale, and Quick Open filters notes", async () => {
    const installRequests: Array<{
      bundlePath: string;
      expectedBundleSha256?: string;
    }> = [];
    const profilePatches: unknown[] = [];

    (globalThis as { window?: unknown }).window = {
      kveria: {
        installLocalPlugin: (req: {
          bundlePath: string;
          expectedBundleSha256?: string;
        }) => {
          installRequests.push(req);
          return Promise.resolve({
            lockRecord: {
              id: "org.kveria.real-kvpkg",
              version: "1.4.2",
              runtime: "wasm",
              bundleSha256: "f".repeat(64),
              capabilities: ["reader.archive", "net.local"],
            },
            installDir: "/tmp/plugins/org.kveria.real-kvpkg",
            lockFilePath: "/tmp/plugins/plugins.lock.json",
          });
        },
        updateProfile: (req: unknown) => {
          profilePatches.push(req);
          return Promise.resolve({
            profile: { schemaVersion: 1, id: "default" },
          });
        },
      },
    };

    const store = createWorkbenchStore({
      isFirstLaunch: false,
    });
    store.getState().completeOnboarding({ createQuickstart: true });
    const ok = await store
      .getState()
      .importLocalKvpkgPlugin("/tmp/bundles/real-addon.kvpkg");
    expect(ok).toBe(true);
    expect(installRequests).toHaveLength(1);
    expect(installRequests[0]?.bundlePath).toBe(
      "/tmp/bundles/real-addon.kvpkg",
    );
    expect(installRequests[0]?.expectedBundleSha256).toBeUndefined();
    const installed = store
      .getState()
      .installedPlugins.find((p) => p.id === "org.kveria.real-kvpkg");
    expect(installed?.version).toBe("1.4.2");
    expect(installed?.runtime).toBe("wasm");
    expect(installed?.sha256).toBe("f".repeat(64));

    store.getState().updateAppearance({ motionSpeed: "snappy" });
    expect(store.getState().appearance.motionSpeed).toBe("snappy");
    expect(profilePatches.length).toBeGreaterThan(0);

    const mockStyles = new Map<string, string>();
    const fakeRoot = {
      dataset: {} as Record<string, string>,
      style: {
        setProperty(name: string, val: string) {
          mockStyles.set(name, val);
        },
      },
    };
    const { applyProfileAppearanceToDocument } =
      await import("../../apps/desktop/src/theme-applier.ts");
    applyProfileAppearanceToDocument(
      { theme: "light", appearance: store.getState().appearance },
      { documentElement: fakeRoot } as unknown as Document,
    );
    expect(fakeRoot.dataset.motion).toBe("snappy");
    expect(mockStyles.get("--kveria-motion-scale")).toBe("0.55");

    const { CommandPaletteDialog } =
      await import("../../apps/desktop/src/workbench/index.ts");
    const quickOpenHtml = renderToStaticMarkup(
      <CommandPaletteDialog
        open
        locale="en"
        mode="quick-open"
        items={[
          {
            id: "cmd-a",
            label: "Run Action",
            category: "action",
            onExecute: () => undefined,
          },
          {
            id: "note-a",
            label: "research-notes.md",
            category: "note",
            onExecute: () => undefined,
          },
        ]}
        onClose={() => undefined}
      />,
    );
    expect(quickOpenHtml).toContain("Quick Open Vault Note");
    expect(quickOpenHtml).toContain("research-notes.md");
    expect(quickOpenHtml).not.toContain("Run Action");
  });

  test("11. renders ProfileAvatar across Onboarding, Top App Bar, SettingsDialog, and StreamdownMathView in Reading Mode", () => {
    const onboardingStore = createWorkbenchStore({
      isFirstLaunch: true,
      locale: "en",
    });
    onboardingStore.getState().setOnboardingStep("theme");
    onboardingStore.getState().updateAvatar({
      kind: "emoji",
      value: "🦊",
      accentSeed: "amber",
    });
    const onboardingHtml = renderToStaticMarkup(
      <KveriaApp store={onboardingStore} />,
    );
    expect(onboardingHtml).toContain("🦊");
    expect(onboardingHtml).toContain('data-testid="kveria-avatar-picker"');

    onboardingStore.getState().completeOnboarding({ createQuickstart: true });
    expect(onboardingStore.getState().profile?.avatar?.value).toBe("🦊");

    onboardingStore
      .getState()
      .setActiveDocumentText(
        "# Quantum Notes\n\nEnergy $E = mc^2$ in reading view.",
      );
    onboardingStore
      .getState()
      .updateEditorBehavior({ defaultViewMode: "reading" });
    onboardingStore.getState().setSettingsOpen(true, "appearance");

    const readingAndSettingsHtml = renderToStaticMarkup(
      <KveriaApp store={onboardingStore} />,
    );
    expect(readingAndSettingsHtml).toContain(
      'data-testid="kveria-header-profile-avatar"',
    );
    expect(readingAndSettingsHtml).toContain(
      'data-testid="kveria-settings-avatar-block"',
    );
    expect(readingAndSettingsHtml).toContain(
      'data-testid="kveria-streamdown-reading-view"',
    );
    expect(readingAndSettingsHtml).toContain(
      'data-testid="kveria-tex-inline-img"',
    );
    expect(readingAndSettingsHtml).not.toContain("<style");
  });

  test("12. Quick Open renders fzf-ranked highlights and opens active/new tabs; Vault Grep runs IPC & browser fallback and jumps to UTF-8 offset", async () => {
    // 1. Quick Open (Mod+P) uses fuzzyMatchItems with <mark> highlights and New Tab action
    const quickOpenHtml = renderToStaticMarkup(
      <CommandPaletteDialog
        open
        locale="en"
        mode="quick-open"
        initialQuery="k5 spec"
        items={[
          {
            id: "note-other",
            label: "daily-journal.md",
            path: "notes/daily-journal.md",
            category: "note",
            onExecute: () => undefined,
          },
          {
            id: "note-k5",
            label: "k5-offsets-spec.md",
            path: "notes/k5-offsets-spec.md",
            category: "note",
            onExecute: () => undefined,
          },
        ]}
        onClose={() => undefined}
      />,
    );
    expect(quickOpenHtml).toContain("k5-offsets-spec.md");
    expect(quickOpenHtml).not.toContain("daily-journal.md");
    expect(quickOpenHtml).toContain('data-testid="kveria-fuzzy-highlight"');
    expect(quickOpenHtml).toContain(
      'data-testid="kveria-quick-open-new-tab-note-k5"',
    );

    // 2. Store Quick Open selection in active tab vs new tab
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().ingestDroppedFiles([
      {
        name: "k5-grep-target.md",
        textContent:
          "# K-5 Spec\n中文前缀 TARGET_OFFSET_MARKER verified here.\n",
      },
    ]);
    const ingestedNode = store
      .getState()
      .explorerSources.flatMap((n) => n.children ?? [])
      .find((c) => c.name === "k5-grep-target.md");
    expect(ingestedNode).toBeDefined();

    store
      .getState()
      .selectExplorerNode(ingestedNode!.id, { openInNewTab: true });
    expect(store.getState().activeTabId).toBe("notes");
    expect(store.getState().activeNotePath).toBe(ingestedNode!.path);
    const hasDedicatedTab = JSON.stringify(
      store.getState().workspaceLayout.root,
    ).includes(`"note:${ingestedNode!.path}"`);
    expect(hasDedicatedTab).toBe(true);

    // 3. Vault Grep in-memory fallback (without Electron preload) + ReDoS guard + jump-to-location
    const grepRes = await store.getState().runVaultGrep({
      pattern: "TARGET_OFFSET_MARKER",
      mode: "literal",
      caseSensitive: true,
    });
    expect(grepRes).not.toBeNull();
    expect(grepRes!.matches).toHaveLength(1);
    const hit = grepRes!.matches[0]!;
    expect(hit.line).toBe(2);
    const expectedUtf8Offset = Buffer.byteLength(
      "# K-5 Spec\n中文前缀 ",
      "utf8",
    );
    expect(hit.utf8ByteOffset).toBe(expectedUtf8Offset);

    // ReDoS regex error is surfaced cleanly without crashing
    const badRegex = await store.getState().runVaultGrep({
      pattern: "(a+)+",
      mode: "regex",
    });
    expect(badRegex).toBeNull();
    expect(store.getState().vaultGrepError).toContain("Nested quantifiers");

    // Re-run valid regex search and render VaultGrepDialog in en & zh-CN
    await store.getState().runVaultGrep({
      pattern: "TARGET_OFFSET_\\w+",
      mode: "regex",
      caseSensitive: true,
    });
    store.getState().setVaultGrepOpen(true);
    const grepDialogHtmlEn = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(grepDialogHtmlEn).toContain(
      'data-testid="kveria-vault-grep-dialog"',
    );
    expect(grepDialogHtmlEn).toContain('data-testid="kveria-grep-highlight"');
    expect(grepDialogHtmlEn).toContain("Line 2, Col");

    store.getState().selectLocale("zh-CN");
    const grepDialogHtmlZh = renderToStaticMarkup(
      <VaultGrepDialog
        open
        locale="zh-CN"
        query="TARGET_OFFSET_\\w+"
        mode="regex"
        caseSensitive
        loading={false}
        error={null}
        result={store.getState().vaultGrepResult}
        onClose={() => undefined}
        onQueryChange={() => undefined}
        onModeChange={() => undefined}
        onCaseSensitiveChange={() => undefined}
        onSearch={() => undefined}
        onSelectMatch={() => undefined}
      />,
    );
    expect(grepDialogHtmlZh).toContain("Vault 全局内容检索");
    expect(grepDialogHtmlZh).toContain("区分大小写 Aa");

    // Jump to match updates activeNotePath, cursorUtf8Offset, pendingJumpLocation, and closes dialog
    store.getState().jumpToVaultGrepMatch(hit);
    expect(store.getState().vaultGrepOpen).toBe(false);
    expect(store.getState().activeTabId).toBe("notes");
    expect(store.getState().activeNotePath).toBe(ingestedNode!.path);
    expect(store.getState().cursorUtf8Offset).toBe(expectedUtf8Offset);
    expect(store.getState().pendingJumpLocation?.seq).toBe(1);
    expect(store.getState().pendingJumpLocation?.line).toBe(2);
    expect(store.getState().pendingJumpLocation?.utf8ByteOffset).toBe(
      expectedUtf8Offset,
    );
    expect(
      utf8OffsetToUtf16(
        store.getState().activeDocumentText,
        store.getState().pendingJumpLocation!.utf8ByteOffset,
      ),
    ).toBe(store.getState().activeDocumentText.indexOf("TARGET_OFFSET_MARKER"));

    // Editing text clears pendingJumpLocation, and a subsequent jump produces strictly monotonic seq (2)
    store
      .getState()
      .setNoteBufferText(
        ingestedNode!.path,
        "# K-5 Spec\n中文前缀 TARGET_OFFSET_MARKER edited.\n",
      );
    expect(store.getState().pendingJumpLocation).toBeNull();
    store.getState().jumpToVaultGrepMatch(hit);
    expect(store.getState().pendingJumpLocation?.seq).toBe(2);

    // 4. Electron preload bridge vaultGrep IPC path takes precedence when window.kveria is present
    // and rejects stale out-of-order responses
    let ipcCalledWith: unknown = null;
    let resolveSlowQuery: ((value: unknown) => void) | undefined;
    let callCount = 0;
    (globalThis as { window?: unknown }).window = {
      kveria: {
        vaultGrep: (req: unknown) => {
          callCount += 1;
          if (callCount === 1) {
            return new Promise((resolve) => {
              resolveSlowQuery = resolve;
            });
          }
          ipcCalledWith = req;
          return Promise.resolve({
            vaultId: store.getState().activeVault!.id,
            pattern: "bridge-needle",
            mode: "literal",
            caseSensitive: false,
            matches: [
              {
                sourceRefId: "primary",
                docPath: "/vault/notes/bridge.md",
                relativePath: "bridge.md",
                line: 4,
                column: 3,
                utf8ByteOffset: 42,
                matchLength: 13,
                lineText: "  bridge-needle",
              },
            ],
            totalMatches: 1,
            truncated: false,
            searchedFiles: 1,
            skippedBinaryFiles: 0,
            skippedOversizeFiles: 0,
          });
        },
      },
    };
    const slowPromise = store.getState().runVaultGrep({
      pattern: "stale-needle",
      mode: "literal",
      caseSensitive: false,
    });
    const ipcGrep = await store.getState().runVaultGrep({
      pattern: "bridge-needle",
      mode: "literal",
      caseSensitive: false,
    });
    resolveSlowQuery?.({
      vaultId: store.getState().activeVault!.id,
      pattern: "stale-needle",
      mode: "literal",
      caseSensitive: false,
      matches: [
        {
          sourceRefId: "primary",
          docPath: "/vault/notes/stale.md",
          relativePath: "stale.md",
          line: 1,
          column: 1,
          utf8ByteOffset: 0,
          matchLength: 12,
          lineText: "stale-needle",
        },
      ],
      totalMatches: 1,
      truncated: false,
      searchedFiles: 1,
      skippedBinaryFiles: 0,
      skippedOversizeFiles: 0,
    });
    expect(await slowPromise).toBeNull();
    expect(ipcCalledWith).toEqual({
      vaultId: store.getState().activeVault!.id,
      pattern: "bridge-needle",
      mode: "literal",
      caseSensitive: false,
      maxMatches: 200,
    });
    expect(ipcGrep?.matches[0]?.relativePath).toBe("bridge.md");
    expect(store.getState().vaultGrepResult?.matches[0]?.relativePath).toBe(
      "bridge.md",
    );
  });

  test("13. KVR-0029: fixed-height jargon-free Onboarding, offscreen canvas compression, custom hex palette, full Emoji scroll, and single-pane Settings", async () => {
    const {
      AccentColorPalette,
      EmojiAvatarPicker,
      SettingsDialog,
      compressRasterImageFile,
      searchOfflineEmojis,
    } = await import("../../apps/desktop/src/workbench/index.ts");
    const { validateProfileUpdateRequest } =
      await import("../../apps/desktop/electron/index.ts");
    const { isValidAccentSeed, normalizeHexColor } =
      await import("@kveria/core");

    // 1) Fixed-height Onboarding without <IconPalette /> and plain copy in en & zh-CN
    const forbiddenJargon = [
      "KVCS",
      "QCCE",
      "byte span",
      "capability lattice",
      "K-5",
      "Default Profile",
      "原文跨度",
      "提交边界",
      "权限格",
    ];
    for (const locale of ["en", "zh-CN"] as const) {
      for (const step of ["locale", "theme", "vault-tour", "finish"] as const) {
        const obStore = createWorkbenchStore({ isFirstLaunch: true, locale });
        obStore.getState().setOnboardingStep(step);
        const obHtml = renderToStaticMarkup(<KveriaApp store={obStore} />);
        expect(obHtml).toContain('data-testid="kveria-onboarding-dialog"');
        expect(obHtml).toContain('data-testid="kveria-onboarding-body"');
        expect(obHtml).toContain('data-testid="kveria-onboarding-footer"');
        expect(obHtml).toContain("h-[34rem]");
        expect(obHtml).toContain("overflow-y-auto");
        expect(obHtml).not.toContain("lucide-palette");
        for (const term of forbiddenJargon) {
          expect(obHtml).not.toContain(term);
        }
        if (step === "theme") {
          expect(obHtml).toContain('data-testid="kveria-theme-option-nord"');
          expect(obHtml).toContain(
            'data-testid="kveria-theme-option-tokyo-night"',
          );
          expect(obHtml).toContain(
            'data-testid="kveria-theme-option-everforest"',
          );
          const selectedTheme = obStore.getState().theme;
          expect(obHtml).toMatch(
            new RegExp(
              `data-testid="kveria-theme-option-${selectedTheme}"[^>]*aria-pressed="true"`,
            ),
          );
          expect(obHtml).toContain(
            locale === "en" ? "Tokyo Night" : "东京夜色",
          );
        }
      }
    }

    // 2) Offscreen canvas PNG/JPEG/WEBP compression + 10 MB accept + 180 KB GIF cap + SVG reject + non-DOM guard
    const svgFile = new File(["<svg onload=alert(1)></svg>"], "evil.svg", {
      type: "image/svg+xml",
    });
    expect(await compressRasterImageFile(svgFile)).toEqual({
      ok: false,
      reason: "invalid-type",
    });

    const tooLargePng = new File(
      [new Uint8Array(10 * 1024 * 1024 + 1)],
      "huge.png",
      { type: "image/png" },
    );
    expect(await compressRasterImageFile(tooLargePng)).toEqual({
      ok: false,
      reason: "too-large",
    });

    const tooLargeGif = new File([new Uint8Array(181 * 1024)], "anim.gif", {
      type: "image/gif",
    });
    expect(await compressRasterImageFile(tooLargeGif)).toEqual({
      ok: false,
      reason: "too-large",
    });

    let gifCanvasCalled = false;
    const smallGif = new File([new Uint8Array(1024)], "ok.gif", {
      type: "image/gif",
    });
    const gifRes = await compressRasterImageFile(smallGif, {
      readAsDataUrl: () =>
        Promise.resolve("data:image/gif;base64,R0lGODlhAQAB"),
      createCanvas: () => {
        gifCanvasCalled = true;
        return null;
      },
    });
    expect(gifRes).toEqual({
      ok: true,
      dataUrl: "data:image/gif;base64,R0lGODlhAQAB",
    });
    expect(gifCanvasCalled).toBe(false);

    // Non-DOM runtime returns dom-unavailable cleanly without throwing
    const largeJpeg = new File([new Uint8Array(3 * 1024 * 1024)], "photo.jpg", {
      type: "image/jpeg",
    });
    const noDomRes = await compressRasterImageFile(largeJpeg, {
      readAsDataUrl: () => Promise.resolve("data:image/jpeg;base64,AAAA"),
    });
    expect(noDomRes).toEqual({ ok: false, reason: "dom-unavailable" });

    // Mocked offscreen canvas resizes 1200x800 -> 256x171 and compresses <= 180 KB
    const canvasDraws: Array<{ width: number; height: number }> = [];
    const encodedSmallJpeg = `data:image/jpeg;base64,${"A".repeat(4096)}`;
    const encodedHugeJpeg = `data:image/jpeg;base64,${"A".repeat(260_000)}`;
    const compressedRes = await compressRasterImageFile(largeJpeg, {
      readAsDataUrl: () => Promise.resolve("data:image/jpeg;base64,AAAA"),
      loadImage: () =>
        Promise.resolve({ width: 1200, height: 800, source: {} }),
      createCanvas: (width, height) => {
        canvasDraws.push({ width, height });
        return {
          width,
          height,
          getContext: () => ({
            clearRect: () => undefined,
            drawImage: () => undefined,
          }),
          toDataURL: (_mime, quality) =>
            quality !== undefined && quality <= 0.8
              ? encodedSmallJpeg
              : encodedHugeJpeg,
        };
      },
    });
    expect(compressedRes).toEqual({ ok: true, dataUrl: encodedSmallJpeg });
    expect(canvasDraws[0]).toEqual({ width: 256, height: 171 });

    // 3) Custom Color Palette + hex validation + theme-applier + IPC validation
    expect(normalizeHexColor("#ABC")).toBe("#aabbcc");
    expect(normalizeHexColor("#10B981")).toBe("#10b981");
    expect(normalizeHexColor("red; evil")).toBeNull();
    expect(isValidAccentSeed("#10b981")).toBe(true);
    expect(isValidAccentSeed("not-a-color")).toBe(false);

    const paletteHtml = renderToStaticMarkup(
      <AccentColorPalette
        locale="en"
        label="Theme Accent"
        selectedAccent="#10b981"
        swatchTestIdPrefix="kveria-accent-seed"
        onSelectAccent={() => undefined}
      />,
    );
    expect(paletteHtml).toContain('type="color"');
    expect(paletteHtml).toContain('value="#10b981"');
    expect(paletteHtml).toContain('data-testid="kveria-accent-hex-input"');

    const themeProps = new Map<string, string>();
    const removedProps: string[] = [];
    const fakeThemeDoc = {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: {
          setProperty(name: string, val: string) {
            themeProps.set(name, val);
          },
          removeProperty(name: string) {
            removedProps.push(name);
            themeProps.delete(name);
          },
        },
      },
    } as unknown as Document;

    applyProfileAppearanceToDocument(
      {
        theme: "light",
        appearance: {
          accentSeed: "#10b981",
          uiFontFamily: "Inter, sans-serif",
          uiFontSizePx: 14,
          editorFontFamily: "Inter, sans-serif",
          editorFontSizePx: 15,
          editorLineHeight: 1.65,
          monoFontFamily: "JetBrains Mono, monospace",
          monoFontSizePx: 13,
          readableLineWidth: "medium",
          density: "comfortable",
        },
      },
      fakeThemeDoc,
    );
    expect(fakeThemeDoc.documentElement.dataset.accent).toBe("#10b981");
    expect(themeProps.has("--md-primary-hue")).toBe(true);
    expect(themeProps.has("--md-primary-chroma")).toBe(true);

    applyProfileAppearanceToDocument(
      {
        theme: "light",
        appearance: {
          accentSeed: "emerald",
          uiFontFamily: "Inter, sans-serif",
          uiFontSizePx: 14,
          editorFontFamily: "Inter, sans-serif",
          editorFontSizePx: 15,
          editorLineHeight: 1.65,
          monoFontFamily: "JetBrains Mono, monospace",
          monoFontSizePx: 13,
          readableLineWidth: "medium",
          density: "comfortable",
        },
      },
      fakeThemeDoc,
    );
    expect(removedProps).toContain("--md-primary-hue");
    expect(removedProps).toContain("--md-primary-chroma");

    const validatedHexIpc = validateProfileUpdateRequest({
      appearance: { accentSeed: "#10B981" },
      avatar: { kind: "initials", value: "KV", accentSeed: "#FF5500" },
      itemCustomizations: {
        "notes/a.md": { colorToken: "#22AA88" },
      },
    });
    expect(validatedHexIpc.appearance?.accentSeed).toBe("#10b981");
    expect(validatedHexIpc.avatar?.accentSeed).toBe("#ff5500");
    expect(validatedHexIpc.itemCustomizations?.["notes/a.md"]?.colorToken).toBe(
      "#22aa88",
    );
    expect(() =>
      validateProfileUpdateRequest({
        appearance: { accentSeed: "red; background:url(x)" },
      }),
    ).toThrow();

    // 4) Full scrollable Emoji Picker + category/search filtering
    const allCatalog = searchOfflineEmojis("");
    expect(allCatalog.length).toBeGreaterThan(1800);
    const animalCatalog = searchOfflineEmojis(
      "",
      undefined,
      "Animals & Nature",
    );
    expect(animalCatalog.every((e) => e.group === "Animals & Nature")).toBe(
      true,
    );
    const foxInAnimals = searchOfflineEmojis(
      "fox",
      undefined,
      "Animals & Nature",
    );
    expect(foxInAnimals.some((e) => e.emoji === "🦊")).toBe(true);

    const pickerHtml = renderToStaticMarkup(
      <EmojiAvatarPicker
        locale="en"
        mode="avatar"
        selectedEmoji="🦊"
        accentSeed="#10b981"
        onSelectEmoji={() => undefined}
        onSelectImage={() => undefined}
        onChangeInitials={() => undefined}
        onSelectAccent={() => undefined}
      />,
    );
    expect(pickerHtml).toContain('data-testid="kveria-emoji-grid"');
    expect(pickerHtml).toContain('data-testid="kveria-emoji-category-all"');
    expect(pickerHtml).toContain('data-testid="kveria-emoji-category-animals"');
    expect(pickerHtml).toContain('data-testid="kveria-avatar-color-picker"');
    expect(pickerHtml).toContain('data-testid="kveria-avatar-hex-input"');
    const renderedEmojiCount =
      pickerHtml.match(/data-testid="kveria-emoji-option-/g)?.length ?? 0;
    expect(renderedEmojiCount).toBe(allCatalog.length);

    // 5) Single-pane active-section rendering in SettingsDialog
    const sections = [
      "appearance",
      "editor",
      "hotkeys",
      "privacy",
      "providers",
      "plugins",
      "hardware",
    ] as const;
    const settingsStore = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
    });
    for (const activeSection of sections) {
      const sHtml = renderToStaticMarkup(
        <SettingsDialog
          open
          activeSection={activeSection}
          locale="en"
          theme="light"
          appearance={settingsStore.getState().appearance}
          avatar={settingsStore.getState().avatar}
          editorBehavior={settingsStore.getState().editorBehavior}
          vimPreviewEnabled={false}
          keymapOverrides={{}}
          hardwareAcceleration
          hardwareAccelerationRestartRequired={false}
          gpuStatus={null}
          privacyCost={settingsStore.getState().privacyCostSettings}
          plugins={settingsStore.getState().installedPlugins}
          pluginNotice={null}
          pluginError={null}
          onClose={() => undefined}
          onSelectSection={() => undefined}
          onSelectLocale={() => undefined}
          onSelectTheme={() => undefined}
          onUpdateAppearance={() => undefined}
          onUpdateAvatar={() => undefined}
          onUpdateEditorBehavior={() => undefined}
          onToggleVimPreview={() => undefined}
          onUpdateKeymapOverrides={() => undefined}
          onToggleHardwareAcceleration={() => undefined}
          onRunVaultDoctor={() => undefined}
          onUpdatePrivacyCost={() => undefined}
          onTogglePlugin={() => undefined}
          onImportKvpkg={() => undefined}
          onDismissPluginBanner={() => undefined}
        />,
      );
      expect(sHtml).toContain('role="tablist"');
      expect(sHtml).toContain('role="tabpanel"');
      expect(sHtml).toContain(
        `data-testid="kveria-settings-section-${activeSection}"`,
      );
      if (activeSection === "appearance") {
        expect(sHtml).toContain('role="group"');
        expect(sHtml).toContain('aria-label="Color Theme"');
        expect(sHtml).toContain('data-testid="kveria-theme-option-nord"');
        expect(sHtml).toContain(
          'data-testid="kveria-theme-option-tokyo-night"',
        );
        expect(sHtml).toMatch(
          /data-testid="kveria-theme-option-light"[^>]*aria-pressed="true"/,
        );
      }
      for (const other of sections) {
        if (other !== activeSection) {
          expect(sHtml).not.toContain(
            `data-testid="kveria-settings-section-${other}"`,
          );
        }
      }
    }
  });

  test("14. KVR-0030: Obsidian 4-zone frameless shell, unified tab strip, 44px ribbon, full-page 2D Graph, and 24px status bar", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    // Initial single-pane view has unified top tab strip without duplicate stacked tab rows.
    const notesHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(notesHtml).toContain('data-testid="kveria-frameless-titlebar"');
    expect(notesHtml).toContain('data-testid="kveria-unified-tablist"');
    expect(notesHtml).toContain('data-testid="kveria-topbar-new-tab"');
    expect(notesHtml).toContain('data-testid="kveria-window-minimize"');
    expect(notesHtml).toContain('data-testid="kveria-window-maximize"');
    expect(notesHtml).toContain('data-testid="kveria-window-close"');
    expect(notesHtml).toContain('data-testid="kveria-left-ribbon"');
    expect(notesHtml).toContain('data-testid="kveria-ribbon-files"');
    expect(notesHtml).toContain('data-testid="kveria-ribbon-search"');
    expect(notesHtml).toContain('data-testid="kveria-ribbon-graph"');
    expect(notesHtml).toContain('data-testid="kveria-ribbon-palette"');
    expect(notesHtml).toContain('data-testid="kveria-ribbon-terminal"');
    expect(notesHtml).toContain('data-testid="kveria-ribbon-settings"');
    expect(notesHtml).toContain('data-testid="kveria-status-bar"');
    expect(notesHtml).toContain('data-testid="kveria-status-word-count"');
    expect(notesHtml).not.toContain(
      'data-testid="kveria-open-command-palette"',
    );
    // Single-pane layout renders unified topbar tablist without a duplicate leaf tab row.
    expect(notesHtml).not.toContain("kveria-wm-leaf-header");
    expect(notesHtml).not.toContain('data-testid="kveria-explorer-mode-graph"');
    expect(notesHtml.match(/aria-label="Pane tabs"/g)?.length ?? 0).toBe(1);

    // Opening full-page 2D Graph panel renders VaultGraphView inside WorkspaceCompositor.
    store.getState().openGraphPanel();
    const graphHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(graphHtml).toContain('data-testid="kveria-vault-graph-view"');
    expect(graphHtml).toContain('data-testid="kveria-vault-graph-canvas"');
    expect(graphHtml).not.toContain('data-testid="kveria-graph-mode-3d"');
  });

  test("15. openNewBlankTab increments monotonically, skips collisions, and preserves per-tab edits", async () => {
    const emptyStore = createWorkbenchStore({ isFirstLaunch: false });
    emptyStore.getState().openNewBlankTab();
    emptyStore.getState().setActiveDocumentText("First empty note edit");
    emptyStore.getState().openNewBlankTab();
    emptyStore.getState().setActiveDocumentText("Second empty note edit");

    const emptyLeaves = collectLeaves(
      emptyStore.getState().workspaceLayout.root,
    );
    expect(emptyLeaves[0]?.tabs.map((tab) => tab.title)).toEqual([
      "Knowledge View",
      "Note 2",
      "Note 3",
    ]);
    expect(
      emptyStore.getState().noteBuffersByPath["memory://Untitled-2.md"]?.text,
    ).toBe("First empty note edit");
    expect(
      emptyStore.getState().noteBuffersByPath["memory://Untitled-3.md"]?.text,
    ).toBe("Second empty note edit");

    const vaultStore = createWorkbenchStore({ isFirstLaunch: false });
    vaultStore.getState().openQuickstartVault();
    await vaultStore.getState().createNewNote("Untitled-4.md");

    vaultStore.getState().openNewBlankTab();
    await Promise.resolve();
    await Promise.resolve();
    const pathTwo = vaultStore.getState().activeNotePath!;
    expect(pathTwo).toMatch(/Untitled-2\.md$/);
    vaultStore.getState().setActiveDocumentText("Edited buffer 2");

    vaultStore.getState().openNewBlankTab();
    await Promise.resolve();
    await Promise.resolve();
    const pathThree = vaultStore.getState().activeNotePath!;
    expect(pathThree).toMatch(/Untitled-3\.md$/);
    vaultStore.getState().setActiveDocumentText("Edited buffer 3");

    // Next call must skip pre-existing Untitled-4.md and advance to Untitled-5.md.
    vaultStore.getState().openNewBlankTab();
    await Promise.resolve();
    await Promise.resolve();
    const pathFive = vaultStore.getState().activeNotePath!;
    expect(pathFive).toMatch(/Untitled-5\.md$/);

    expect(vaultStore.getState().noteBuffersByPath[pathTwo]?.text).toBe(
      "Edited buffer 2",
    );
    expect(vaultStore.getState().noteBuffersByPath[pathThree]?.text).toBe(
      "Edited buffer 3",
    );
  });

  test("store forwards expectedSha256 from readNote and surfaces SAVE_CONFLICT without clearing noteDirty", async () => {
    const initialHash = "1".repeat(64);
    const saveRequests: Array<{
      readonly filePath: string;
      readonly expectedSha256?: string;
    }> = [];

    (globalThis as { window?: unknown }).window = {
      kveria: {
        getProfile: () =>
          Promise.resolve({
            profile: {
              schemaVersion: 1,
              id: "default",
              locale: "en",
              theme: "dark",
              vimPreviewEnabled: false,
              recentVaultIds: ["vault-conflict"],
              providers: [],
              keymapOverrides: {},
            },
            activeVault: {
              manifest: {
                schemaVersion: 1,
                id: "vault-conflict",
                name: "Conflict Vault",
                createdAt: "2026-12-14T15:00:00.000Z",
                relocationHint: "prompt",
                sources: [
                  {
                    id: "notes",
                    label: "Notes",
                    rootUri: "./notes",
                    includeGlobs: ["**/*.md"],
                    excludeGlobs: [],
                  },
                ],
              },
              manifestPath: "/tmp/vault-conflict/vault.jsonc",
            },
            paths: { profilesDir: "/tmp/profiles" },
            isFirstLaunch: false,
          }),
        scanVaultTree: () =>
          Promise.resolve({
            vaultId: "vault-conflict",
            nodes: [
              {
                id: "node:notes:note.md",
                parentId: null,
                name: "note.md",
                path: "/tmp/vault-conflict/notes/note.md",
                kind: "note",
                status: "synced",
                sourceRefId: "notes",
              },
            ],
          }),
        readNote: () =>
          Promise.resolve({
            vaultId: "vault-conflict",
            filePath: "/tmp/vault-conflict/notes/note.md",
            content: "# Initial\n",
            byteSize: 10,
            mtimeMs: 1,
            sha256: initialHash,
          }),
        saveNote: (req: {
          readonly filePath: string;
          readonly expectedSha256?: string;
        }) => {
          saveRequests.push({
            filePath: req.filePath,
            expectedSha256: req.expectedSha256,
          });
          return Promise.resolve({
            ok: false,
            conflict: true,
            code: "SAVE_CONFLICT" as const,
            reason: "hash_mismatch" as const,
            vaultId: "vault-conflict",
            filePath: req.filePath,
            currentSha256: "2".repeat(64),
            diskExists: true,
            reconciled: false,
          });
        },
      },
    };

    try {
      const store = createWorkbenchStore({ isFirstLaunch: false });
      await store.getState().hydrateFromBridge();
      store.getState().setActiveDocumentText("# Local Edit\n");
      const ok = await store.getState().saveActiveNote();

      expect(ok).toBe(false);
      expect(saveRequests).toEqual([
        {
          filePath: "/tmp/vault-conflict/notes/note.md",
          expectedSha256: initialHash,
        },
      ]);
      expect(store.getState().noteDirty).toBe(true);
      expect(store.getState().savingNote).toBe(false);
      expect(store.getState().recoveryError).toContain("modified or removed");
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });

  test("createNewNote, selectExplorerNode, jumpToVaultGrepMatch preserve lastSavedSha256 and saveNoteForPath drops stale sha256 when response omits sha256", async () => {
    const noteASha = "a".repeat(64);
    const noteBSha = "b".repeat(64);
    const newNoteSha = "c".repeat(64);
    const saveCalls: Array<{
      readonly filePath: string;
      readonly expectedSha256?: string;
    }> = [];

    (globalThis as { window?: unknown }).window = {
      kveria: {
        getProfile: () =>
          Promise.resolve({
            profile: {
              schemaVersion: 1,
              id: "default",
              locale: "en",
              theme: "dark",
              vimPreviewEnabled: false,
              recentVaultIds: ["vault-sha"],
              providers: [],
              keymapOverrides: {},
            },
            activeVault: {
              manifest: {
                schemaVersion: 1,
                id: "vault-sha",
                name: "SHA Vault",
                createdAt: "2026-12-14T15:00:00.000Z",
                relocationHint: "prompt",
                sources: [
                  {
                    id: "notes",
                    label: "Notes",
                    rootUri: "./notes",
                    includeGlobs: ["**/*.md"],
                    excludeGlobs: [],
                  },
                ],
              },
              manifestPath: "/tmp/vault-sha/vault.jsonc",
            },
            paths: { profilesDir: "/tmp/profiles" },
            isFirstLaunch: false,
          }),
        scanVaultTree: () =>
          Promise.resolve({
            vaultId: "vault-sha",
            nodes: [
              {
                id: "node:notes:a.md",
                parentId: null,
                name: "a.md",
                path: "/tmp/vault-sha/notes/a.md",
                kind: "note",
                status: "synced",
                sourceRefId: "notes",
                documentText: "# A\n",
              },
              {
                id: "node:notes:b.md",
                parentId: null,
                name: "b.md",
                path: "/tmp/vault-sha/notes/b.md",
                kind: "note",
                status: "synced",
                sourceRefId: "notes",
                documentText: "# B\n",
              },
              {
                id: "node:notes:created.md",
                parentId: null,
                name: "created.md",
                path: "/tmp/vault-sha/notes/created.md",
                kind: "note",
                status: "synced",
                sourceRefId: "notes",
                documentText: "# created\n\n",
              },
            ],
          }),
        readNote: (req: { readonly filePath: string }) => {
          const shaMap: Record<string, { content: string; sha256: string }> = {
            "/tmp/vault-sha/notes/a.md": { content: "# A\n", sha256: noteASha },
            "/tmp/vault-sha/notes/b.md": { content: "# B\n", sha256: noteBSha },
            "/tmp/vault-sha/notes/created.md": {
              content: "# created\n\n",
              sha256: newNoteSha,
            },
          };
          const found = shaMap[req.filePath] ?? {
            content: "",
            sha256: "0".repeat(64),
          };
          return Promise.resolve({
            vaultId: "vault-sha",
            filePath: req.filePath,
            content: found.content,
            byteSize: found.content.length,
            mtimeMs: 1,
            sha256: found.sha256,
          });
        },
        createNote: () =>
          Promise.resolve({
            vaultId: "vault-sha",
            filePath: "/tmp/vault-sha/notes/created.md",
            sourceRefId: "notes",
            relativePath: "created.md",
          }),
        saveNote: (req: {
          readonly filePath: string;
          readonly content: string;
          readonly expectedSha256?: string;
        }) => {
          saveCalls.push({
            filePath: req.filePath,
            expectedSha256: req.expectedSha256,
          });
          // Simulate a bridge/mock omitting sha256 in response.
          return Promise.resolve({
            vaultId: "vault-sha",
            filePath: req.filePath,
            byteSize: req.content.length,
            reconciled: true,
          });
        },
      },
    };

    try {
      const store = createWorkbenchStore({ isFirstLaunch: false });
      await store.getState().hydrateFromBridge();
      expect(
        store.getState().noteBuffersByPath["/tmp/vault-sha/notes/a.md"]
          ?.lastSavedSha256,
      ).toBe(noteASha);

      // 1. createNewNote preserves lastSavedSha256 populated by syncVaultTreeFromBridge/readNote.
      const createdOk = await store.getState().createNewNote("created.md");
      expect(createdOk).toBe(true);
      expect(
        store.getState().noteBuffersByPath["/tmp/vault-sha/notes/created.md"]
          ?.lastSavedSha256,
      ).toBe(newNoteSha);

      // 2. Make note a.md dirty, switch away, then selectExplorerNode & jumpToVaultGrepMatch back.
      store.getState().selectExplorerNode("node:notes:a.md");
      await Promise.resolve();
      store
        .getState()
        .setNoteBufferText("/tmp/vault-sha/notes/a.md", "# A dirty\n");
      expect(
        store.getState().noteBuffersByPath["/tmp/vault-sha/notes/a.md"]
          ?.lastSavedSha256,
      ).toBe(noteASha);

      store.getState().selectExplorerNode("node:notes:b.md");
      await Promise.resolve();
      store.getState().selectExplorerNode("node:notes:a.md");
      expect(
        store.getState().noteBuffersByPath["/tmp/vault-sha/notes/a.md"]
          ?.lastSavedSha256,
      ).toBe(noteASha);

      store.getState().jumpToVaultGrepMatch({
        sourceRefId: "notes",
        docPath: "/tmp/vault-sha/notes/a.md",
        relativePath: "a.md",
        line: 1,
        column: 1,
        utf8ByteOffset: 0,
        matchLength: 1,
        lineText: "# A",
      });
      expect(
        store.getState().noteBuffersByPath["/tmp/vault-sha/notes/a.md"]
          ?.lastSavedSha256,
      ).toBe(noteASha);

      // 3. saveNoteForPath sends noteASha on first save; since response omits sha256 for modified content,
      // lastSavedSha256 is cleared instead of retaining stale noteASha.
      const savedFirst = await store
        .getState()
        .saveNoteForPath("/tmp/vault-sha/notes/a.md");
      expect(savedFirst).toBe(true);
      expect(saveCalls[0]?.expectedSha256).toBe(noteASha);
      expect(
        store.getState().noteBuffersByPath["/tmp/vault-sha/notes/a.md"]
          ?.lastSavedSha256,
      ).toBeUndefined();
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });

  test("plugin consent & capability-escalation dialog renders plain-language permissions, status pills, retry button, and wires IPC store actions", async () => {
    const grantCalls: Array<{
      pluginId: string;
      capabilities?: readonly string[];
    }> = [];
    const disableCalls: Array<{ pluginId: string; scope?: string }> = [];
    const retryCalls: string[] = [];

    (globalThis as { window?: unknown }).window = {
      kveria: {
        listPlugins: () =>
          Promise.resolve({
            profileId: "default",
            vaultId: "quickstart-vault",
            globalPluginsEnabled: true,
            airGapped: false,
            plugins: [
              {
                pluginId: "org.kveria.consent-test",
                name: "Consent Test Plugin",
                version: "1.0.0",
                runtime: "wasm",
                license: "MIT",
                bundleSha256: "a".repeat(64),
                manifestSha256: "b".repeat(64),
                trustLevel: "local-unverified",
                enabled: false,
                status: "disabled",
                lifecycleState: "disabled",
                runtimeHealth: "unregistered",
                requestedCapabilities: ["vault:read", "network:outbound"],
                grantedCapabilities: [],
                networkAllow: ["api.example.com"],
                consentSummary: [
                  {
                    capability: "vault:read",
                    description: "Can read files in your Vault",
                    isNew: false,
                  },
                  {
                    capability: "network:outbound",
                    description: "Can connect to api.example.com",
                    isNew: false,
                  },
                ],
                updatedAt: "2026-12-14T18:00:00.000Z",
              },
              {
                pluginId: "org.kveria.errored-test",
                name: "Errored Plugin",
                version: "0.5.0",
                runtime: "sidecar",
                license: "Apache-2.0",
                bundleSha256: "c".repeat(64),
                manifestSha256: "d".repeat(64),
                trustLevel: "local-unverified",
                enabled: true,
                status: "error",
                lifecycleState: "error",
                runtimeHealth: "unregistered",
                requestedCapabilities: ["process:spawn"],
                grantedCapabilities: ["process:spawn"],
                consentSummary: [
                  {
                    capability: "process:spawn",
                    description: "Can run a helper process",
                    isNew: false,
                  },
                ],
                error: {
                  code: "RUNTIME_TIMEOUT",
                  message: "Plugin startup timed out after 5000ms.",
                  retryable: true,
                },
                updatedAt: "2026-12-14T18:00:00.000Z",
              },
            ],
          }),
        enablePlugin: ({ pluginId }: { pluginId: string }) =>
          Promise.resolve({
            pluginId,
            status: "consent_required" as const,
            consentSummary: [
              {
                capability: "vault:read",
                description: "Can read files in your Vault",
                isNew: true,
              },
              {
                capability: "network:outbound",
                description: "Can connect to api.example.com",
                isNew: true,
              },
            ],
            capabilityDiff: {
              reason: "initial-consent" as const,
              previouslyApprovedCapabilities: [],
              newCapabilities: ["vault:read", "network:outbound"],
              requestedCapabilities: ["vault:read", "network:outbound"],
            },
            plugin: {
              pluginId,
              name: "Consent Test Plugin",
              version: "1.0.0",
              runtime: "wasm" as const,
              license: "MIT",
              bundleSha256: "a".repeat(64),
              manifestSha256: "b".repeat(64),
              trustLevel: "local-unverified",
              enabled: false,
              status: "consent_required" as const,
              lifecycleState: "pending-consent" as const,
              runtimeHealth: "unregistered",
              requestedCapabilities: ["vault:read", "network:outbound"],
              grantedCapabilities: [],
              networkAllow: ["api.example.com"],
              consentSummary: [
                {
                  capability: "vault:read",
                  description: "Can read files in your Vault",
                  isNew: true,
                },
                {
                  capability: "network:outbound",
                  description: "Can connect to api.example.com",
                  isNew: true,
                },
              ],
              capabilityDiff: {
                reason: "initial-consent" as const,
                previouslyApprovedCapabilities: [],
                newCapabilities: ["vault:read", "network:outbound"],
                requestedCapabilities: ["vault:read", "network:outbound"],
              },
              updatedAt: "2026-12-14T18:00:00.000Z",
            },
          }),
        disablePlugin: (req: { pluginId: string; scope?: string }) => {
          disableCalls.push(req);
          return Promise.resolve({
            pluginId: req.pluginId,
            status: "disabled" as const,
            runtimeHealth: "unregistered",
            plugin: {
              pluginId: req.pluginId,
              name: "Consent Test Plugin",
              version: "1.0.0",
              runtime: "wasm" as const,
              license: "MIT",
              bundleSha256: "a".repeat(64),
              manifestSha256: "b".repeat(64),
              trustLevel: "local-unverified",
              enabled: false,
              status: "disabled" as const,
              lifecycleState: "disabled" as const,
              runtimeHealth: "unregistered",
              requestedCapabilities: ["vault:read", "network:outbound"],
              grantedCapabilities: [],
              networkAllow: ["api.example.com"],
              consentSummary: [],
              updatedAt: "2026-12-14T18:00:00.000Z",
            },
          });
        },
        grantPluginCapabilities: (req: {
          pluginId: string;
          capabilities?: readonly string[];
        }) => {
          grantCalls.push(req);
          return Promise.resolve({
            pluginId: req.pluginId,
            status: "active" as const,
            plugin: {
              pluginId: req.pluginId,
              name: "Consent Test Plugin",
              version: "1.0.0",
              runtime: "wasm" as const,
              license: "MIT",
              bundleSha256: "a".repeat(64),
              manifestSha256: "b".repeat(64),
              trustLevel: "local-unverified",
              enabled: true,
              status: "active" as const,
              lifecycleState: "active" as const,
              runtimeHealth: "running",
              requestedCapabilities: ["vault:read", "network:outbound"],
              grantedCapabilities: ["vault:read", "network:outbound"],
              networkAllow: ["api.example.com"],
              consentSummary: [],
              updatedAt: "2026-12-14T18:00:00.000Z",
            },
          });
        },
        retryPlugin: ({ pluginId }: { pluginId: string }) => {
          retryCalls.push(pluginId);
          return Promise.resolve({
            pluginId,
            status: "active" as const,
            plugin: {
              pluginId,
              name: "Errored Plugin",
              version: "0.5.0",
              runtime: "sidecar" as const,
              license: "Apache-2.0",
              bundleSha256: "c".repeat(64),
              manifestSha256: "d".repeat(64),
              trustLevel: "local-unverified",
              enabled: true,
              status: "active" as const,
              lifecycleState: "active" as const,
              runtimeHealth: "running",
              requestedCapabilities: ["process:spawn"],
              grantedCapabilities: ["process:spawn"],
              consentSummary: [],
              updatedAt: "2026-12-14T18:00:00.000Z",
            },
          });
        },
      },
    };

    try {
      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
        settingsOpen: true,
        settingsSection: "plugins",
      });
      await store.getState().refreshPluginsFromBridge();

      // 1. Settings Plugins pane renders status pills & Retry button for errored plugin.
      const listHtml = renderToStaticMarkup(<KveriaApp store={store} />);
      expect(listHtml).toContain("Consent Test Plugin");
      expect(listHtml).toContain('data-plugin-status="disabled"');
      expect(listHtml).toContain('data-plugin-status="error"');
      expect(listHtml).toContain("kveria-plugin-retry-org.kveria.errored-test");
      expect(listHtml).toContain("Can read files in your Vault");
      expect(listHtml).toContain("Can connect to api.example.com");
      expect(listHtml).toContain("Can run a helper process");

      // 2. Enabling plugin triggers consent_required and opens native <dialog> Consent modal.
      await store.getState().togglePluginEnabled("org.kveria.consent-test");
      expect(store.getState().pendingConsentPluginId).toBe(
        "org.kveria.consent-test",
      );
      const consentHtml = renderToStaticMarkup(<KveriaApp store={store} />);
      expect(consentHtml).toContain(
        'data-testid="kveria-plugin-consent-dialog"',
      );
      expect(consentHtml).toContain("Review Plugin Permissions");
      expect(consentHtml).toContain("Approve &amp; Enable");
      expect(consentHtml).not.toContain('role="dialog"');
      expect(consentHtml).not.toContain("aria-modal");

      // Cancelling initial consent disables and closes dialog cleanly.
      await store.getState().cancelPluginConsent("org.kveria.consent-test");
      expect(store.getState().pendingConsentPluginId).toBeNull();
      expect(disableCalls).toHaveLength(1);

      // Re-open and approve consent -> calls grantPluginCapabilities and activates.
      await store.getState().togglePluginEnabled("org.kveria.consent-test");
      const approvedOk = await store
        .getState()
        .approvePluginConsent("org.kveria.consent-test", [
          "vault:read",
          "network:outbound",
        ]);
      expect(approvedOk).toBe(true);
      expect(grantCalls).toHaveLength(1);
      expect(
        store
          .getState()
          .installedPlugins.find((p) => p.id === "org.kveria.consent-test")
          ?.activationStatus,
      ).toBe("active");

      // 3. Retry button recovers errored plugin cleanly.
      const retriedOk = await store
        .getState()
        .retryPlugin("org.kveria.errored-test");
      expect(retriedOk).toBe(true);
      expect(retryCalls).toEqual(["org.kveria.errored-test"]);

      // 4. Escalation paused state renders highlighted Added Permissions diff in en and zh-CN.
      const escalatedStore = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
        settingsOpen: true,
        settingsSection: "plugins",
        pendingConsentPluginId: "org.kveria.upgrader",
        installedPlugins: [
          {
            id: "org.kveria.upgrader",
            name: "Upgrader Plugin",
            version: "2.0.0",
            runtime: "wasm",
            license: "MIT",
            sha256: "e".repeat(64),
            capabilities: ["vault:read", "network:outbound", "process:spawn"],
            networkAllow: ["api.example.com"],
            faultStatus: "degraded",
            enabled: true,
            activationStatus: "escalation_paused",
            capabilityDiff: {
              reason: "capability-escalation",
              previouslyApprovedCapabilities: ["vault:read"],
              newCapabilities: ["network:outbound", "process:spawn"],
              requestedCapabilities: [
                "vault:read",
                "network:outbound",
                "process:spawn",
              ],
            },
          },
        ],
      });
      const escalationEnHtml = renderToStaticMarkup(
        <KveriaApp store={escalatedStore} />,
      );
      expect(escalationEnHtml).toContain("Paused — Permission Upgrade");
      expect(escalationEnHtml).toContain("Permission Upgrade Paused");
      expect(escalationEnHtml).toContain(
        'data-testid="kveria-consent-added-permissions"',
      );
      expect(escalationEnHtml).toContain(
        'data-testid="kveria-consent-previous-permissions"',
      );
      expect(escalationEnHtml).toContain("Can connect to api.example.com");
      expect(escalationEnHtml).toContain("Can run a helper process");

      escalatedStore.getState().selectLocale("zh-CN");
      const escalationZhHtml = renderToStaticMarkup(
        <KveriaApp store={escalatedStore} />,
      );
      expect(escalationZhHtml).toContain("已暂停 — 权限升级");
      expect(escalationZhHtml).toContain("权限升级已暂停");
      expect(escalationZhHtml).toContain("新增权限");
      expect(escalationZhHtml).toContain("批准并启用");
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });
});
