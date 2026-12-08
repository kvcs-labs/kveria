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
    expect(activeHtml).toContain("Vim Preview: Modal Active");
    expect(activeHtml).toContain("Agent Terminal Multiplexer");
  });
});
