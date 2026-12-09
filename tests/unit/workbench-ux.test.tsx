import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { verifyK5CitationSpan } from "../../apps/desktop/src/editor/index.ts";
import { DEMO_READER_ANCHORS } from "../../apps/desktop/src/reader/index.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  DEFAULT_WORKBENCH_DOCUMENT,
  WORKBENCH_I18N_DICTIONARY,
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

    // SSR renders status badges (Synced, Relocated, Missing, Stale), dropzone, and Locate Moved Folder button.
    const html = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(html).toContain('data-testid="kveria-vault-explorer"');
    expect(html).toContain('data-testid="kveria-explorer-dropzone"');
    expect(html).toContain("Add Folder / File");
    expect(html).toContain("Synced");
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
    store.getState().togglePluginEnabled("kveria-plugin-office-bridge");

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

    const enHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(enHtml).toContain("<dialog");
    expect(enHtml).not.toContain('role="dialog"');
    expect(enHtml).not.toContain("aria-modal");
    expect(enHtml).toContain("aria-labelledby=");
    expect(enHtml).toContain("Workbench Settings &amp; Plugins");
    expect(enHtml).toContain("Air-Gapped");
    expect(enHtml).toContain("CBZ &amp; ComicInfo Reader");
    expect(enHtml).toContain("custom-cbr-reader");
    expect(enHtml).toContain("Import Local .kvpkg");

    // Switch to zh-CN and verify localized rendering.
    store.getState().selectLocale("zh-CN");
    const zhHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(zhHtml).toContain("工作台设置与插件管理");
    expect(zhHtml).toContain("离线 / 仅内网隔离模式");
    expect(zhHtml).toContain("导入本地 .kvpkg");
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
    expect(activeHtml).toMatch(/<h1[^>]*>Quickstart Vault<\/h1>/);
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
});
