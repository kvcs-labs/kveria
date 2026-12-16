import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import { getWorkbenchTranslations } from "../../apps/desktop/src/workbench/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

describe("Vault Restore Notice UI", () => {
  test("hydrates a localized restore notice with recovery actions when startup restore fails", async () => {
    (globalThis as { window?: unknown }).window = {
      kveria: {
        getProfile: () =>
          Promise.resolve({
            isFirstLaunch: false,
            paths: { profilesDir: "/tmp/profiles" },
            profile: {
              schemaVersion: 1,
              id: "default",
              locale: "en",
              theme: "light",
              vimPreviewEnabled: false,
              recentVaultIds: ["research"],
              providers: [],
              keymapOverrides: {},
            },
            activeVault: null,
            vaultRestore: {
              attempted: true,
              restored: false,
              vaultId: "research",
              failureReason: "manifest_missing",
            },
          }),
      },
    };

    const store = createWorkbenchStore({ isFirstLaunch: true, locale: "en" });
    await store.getState().hydrateFromBridge();
    const enText = getWorkbenchTranslations("en");
    expect(store.getState().activeVault).toBeNull();
    expect(store.getState().vaultRestoreNotice).toBe(
      enText.vaultRestoreMissingNotice,
    );

    const enHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(enHtml).toContain("No Vault Open");
    expect(enHtml).toContain('data-testid="kveria-vault-restore-notice"');
    expect(enHtml).toContain(enText.vaultRestoreMissingNotice);
    expect(enHtml).toContain(
      'data-testid="kveria-empty-recent-vault-research"',
    );
    expect(enHtml).toContain('data-testid="kveria-empty-open-folder"');

    store.getState().selectLocale("zh-CN");
    const zhText = getWorkbenchTranslations("zh-CN");
    expect(store.getState().vaultRestoreNotice).toBe(
      zhText.vaultRestoreMissingNotice,
    );
    const zhHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(zhHtml).toContain(zhText.vaultRestoreMissingNotice);
    expect(zhHtml).toContain(zhText.vaultRestoreDismissButton);

    store.getState().dismissVaultRestoreNotice();
    expect(store.getState().vaultRestoreNotice).toBeNull();
  });
});
