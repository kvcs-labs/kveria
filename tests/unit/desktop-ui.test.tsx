import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";

describe("Desktop React 19 UI Surface", () => {
  test("renders zero-config onboarding dialog with instant zh-CN switching", () => {
    const store = createWorkbenchStore({ isFirstLaunch: true, locale: "en" });
    const enHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(enHtml).toContain("Choose your interface language");

    store.getState().selectLocale("zh-CN");
    const zhHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(zhHtml).toContain("选择界面语言");
  });

  test("renders empty workspace and then active Vault + Vim + Agent terminal drawer", () => {
    const store = createWorkbenchStore({ isFirstLaunch: true, locale: "en" });
    store.getState().completeOnboarding({ createQuickstart: false });
    const emptyHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(emptyHtml).toContain("No Vault Open");

    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    expect(store.getState().enableVimPreviewWithCommand(":vim on")).toBe(true);
    store.getState().toggleAgentTerminal();

    const activeHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(activeHtml).toContain("Quickstart Vault");
    expect(activeHtml).toContain("VIM NORMAL");
    expect(activeHtml).toContain("Agent Terminal Multiplexer");
    expect(activeHtml).toContain('data-testid="kveria-frameless-titlebar"');
    expect(activeHtml).toContain('data-testid="kveria-left-ribbon"');
    expect(activeHtml).toContain('data-testid="kveria-ribbon-palette"');
    expect(activeHtml).toContain('data-testid="kveria-status-bar"');
    expect(activeHtml).not.toContain('data-testid="kveria-header-gpu-badge"');
    expect(activeHtml).toContain('data-testid="kveria-header-qcce-badge"');
    expect(activeHtml).toContain('data-testid="kveria-header-save-note"');
    expect(activeHtml).toContain('data-testid="kveria-document-inspector"');
    expect(activeHtml).toContain(
      'data-testid="kveria-document-inspector-tablist"',
    );
  });

  test("renders onboarding browse folder button and empty workspace local folder actions", () => {
    const onboardingStore = createWorkbenchStore({
      isFirstLaunch: true,
      locale: "en",
    });
    onboardingStore.getState().setOnboardingStep("finish");
    const onboardingHtml = renderToStaticMarkup(
      <KveriaApp store={onboardingStore} />,
    );
    expect(onboardingHtml).toContain(
      'data-testid="kveria-onboarding-browse-folder"',
    );

    onboardingStore.getState().completeOnboarding({ createQuickstart: false });
    const emptyHtml = renderToStaticMarkup(
      <KveriaApp store={onboardingStore} />,
    );
    expect(emptyHtml).toContain('data-testid="kveria-empty-open-folder"');
    expect(emptyHtml).toContain('data-testid="kveria-empty-create-vault"');
  });
});
