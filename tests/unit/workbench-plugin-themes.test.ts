import { describe, expect, test } from "bun:test";
import {
  mergeProfileAppearancePatch,
  normalizeProfileConfig,
} from "@kveria/core";
import {
  compileActivePluginTheme,
  createWorkbenchStore,
  resolveActivePluginThemeState,
  type ActivePluginThemeEntryUi,
  type KveriaBridge,
  type WorkbenchHost,
} from "@kveria/workbench-state";
import {
  EXAMPLE_THEME_CONTRIBUTION,
  EXAMPLE_THEME_PLUGIN_ID,
} from "../fixtures/plugin-theme-example.ts";

const SELECTION_ID = "plugin:com.example.theme:aurora";

function makeEntry(
  theme = EXAMPLE_THEME_CONTRIBUTION,
): ActivePluginThemeEntryUi {
  return {
    pluginId: EXAMPLE_THEME_PLUGIN_ID,
    pluginName: "Example Theme Plugin",
    pluginVersion: "1.0.0",
    runtime: "js-utility",
    theme,
    grantedCapabilities: ["ui:theme"],
  };
}

describe("Workbench plugin theme persistence, resolution, and compilation", () => {
  test("selectPluginTheme persists appearance.themeId and built-in selectTheme clears it", async () => {
    const patches: unknown[] = [];
    const host: WorkbenchHost = {
      persistProfilePatch: (patch) => {
        patches.push(patch);
        return Promise.resolve();
      },
    };
    const store = createWorkbenchStore(
      {
        isFirstLaunch: false,
        locale: "en",
        theme: "light",
        activePluginContributions: {
          llmProviders: [],
          fileViewers: [],
          ingestors: [],
          tools: [],
          themes: [makeEntry()],
        },
      },
      host,
    );

    store.getState().selectPluginTheme(SELECTION_ID);
    expect(store.getState().appearance.themeId).toBe(SELECTION_ID);
    expect(store.getState().profile?.appearance?.themeId).toBe(SELECTION_ID);
    await Promise.resolve();
    expect(patches).toEqual([{ appearance: { themeId: SELECTION_ID } }]);

    // Invalid selection ids are ignored fail-closed.
    store.getState().selectPluginTheme("plugin:bad");
    expect(store.getState().appearance.themeId).toBe(SELECTION_ID);

    store.getState().selectTheme("dark");
    expect(store.getState().theme).toBe("dark");
    expect(store.getState().appearance.themeId).toBeUndefined();
    expect(store.getState().profile?.appearance?.themeId).toBeUndefined();
    await Promise.resolve();
    const lastPatch = patches[patches.length - 1] as Record<string, unknown>;
    expect(lastPatch.theme).toBe("dark");
    expect((lastPatch.appearance as Record<string, unknown>).themeId).toBe("");
  });

  test("normalizes profile themeId safely and supports hydrate bridge round-trip", async () => {
    const validProfile = normalizeProfileConfig({
      schemaVersion: 1,
      id: "default",
      locale: "en",
      theme: "dark",
      appearance: { themeId: SELECTION_ID },
    });
    expect(validProfile.appearance?.themeId).toBe(SELECTION_ID);

    const invalidProfile = normalizeProfileConfig({
      schemaVersion: 1,
      id: "default",
      locale: "en",
      theme: "dark",
      appearance: { themeId: "plugin:../evil" },
    });
    expect(invalidProfile.appearance?.themeId).toBeUndefined();

    const cleared = mergeProfileAppearancePatch(validProfile.appearance, {
      themeId: "",
    });
    expect(cleared.themeId).toBeUndefined();

    const bridge: KveriaBridge = {
      getProfile: () =>
        Promise.resolve({
          profile: validProfile,
          keybindings: null,
          activeVault: null,
          paths: {
            configDir: "/tmp/config",
            profilesDir: "/tmp/config/profiles",
            vaultsDir: "/tmp/config/vaults",
            dataDir: "/tmp/data",
            stateDir: "/tmp/state",
            cacheDir: "/tmp/cache",
          } as never,
          isFirstLaunch: false,
        }),
      getActivePluginContributions: () =>
        Promise.resolve({
          catalog: {
            llmProviders: [],
            fileViewers: [],
            ingestors: [],
            tools: [],
            themes: [makeEntry()],
          },
          viewerHints: [],
        }),
    };
    const store = createWorkbenchStore(
      { isFirstLaunch: false, locale: "en" },
      { getBridge: () => bridge },
    );
    await store.getState().hydrateFromBridge();
    expect(store.getState().appearance.themeId).toBe(SELECTION_ID);
    expect(store.getState().activePluginContributions.themes).toHaveLength(1);
  });

  test("resolves active/missing/invalid plugin themes and compiles modes/reduced motion", () => {
    const entries = [makeEntry()];
    expect(resolveActivePluginThemeState(undefined, entries)).toEqual({
      status: "none",
      fallback: false,
    });
    expect(resolveActivePluginThemeState(SELECTION_ID, entries)).toMatchObject({
      status: "active",
      selectionId: SELECTION_ID,
      fallback: false,
    });
    expect(
      resolveActivePluginThemeState("plugin:com.example.theme:gone", entries),
    ).toMatchObject({ status: "missing", fallback: true });
    expect(resolveActivePluginThemeState("plugin:bad", entries)).toMatchObject({
      status: "invalid",
      fallback: true,
    });

    const invalidEntry = makeEntry({
      ...EXAMPLE_THEME_CONTRIBUTION,
      light: {
        ...EXAMPLE_THEME_CONTRIBUTION.light!,
        text: {
          ...EXAMPLE_THEME_CONTRIBUTION.light!.text,
          primary: EXAMPLE_THEME_CONTRIBUTION.light!.surfaces.window,
        },
      },
    });
    expect(
      resolveActivePluginThemeState(SELECTION_ID, [invalidEntry]),
    ).toMatchObject({ status: "invalid", fallback: true });

    const lightCompiled = compileActivePluginTheme(
      SELECTION_ID,
      entries,
      "light",
    );
    expect(lightCompiled?.mode).toBe("light");
    expect(lightCompiled?.variables["--md-surface"]).toBe("#f7f8fb");
    expect(lightCompiled?.variables["--kveria-motion-scale"]).toBe("1.1");

    const darkCompiled = compileActivePluginTheme(
      SELECTION_ID,
      entries,
      "dark",
    );
    expect(darkCompiled?.mode).toBe("dark");
    expect(darkCompiled?.variables["--md-surface"]).toBe("#0e1116");
    expect(darkCompiled?.variables["--kveria-syntax-keyword"]).toBe("#c4b5fd");

    const reduced = compileActivePluginTheme(SELECTION_ID, entries, "light", {
      reducedMotion: true,
    });
    expect(reduced?.variables["--kveria-motion-scale"]).toBe("0");
    expect(
      compileActivePluginTheme(
        "plugin:com.example.theme:gone",
        entries,
        "light",
      ),
    ).toBeUndefined();
  });

  test("applyProfileAppearanceToDocument applies plugin CSS vars and clears them on fallback", async () => {
    const { applyProfileAppearanceToDocument } =
      await import("../../apps/desktop/src/theme-applier.ts");
    const styles = new Map<string, string>();
    const dataset: Record<string, string> = {};
    const fakeRoot = {
      dataset,
      style: {
        setProperty(name: string, value: string) {
          styles.set(name, value);
        },
        removeProperty(name: string) {
          styles.delete(name);
        },
      },
    };
    const compiled = compileActivePluginTheme(
      SELECTION_ID,
      [makeEntry()],
      "dark",
    );
    expect(compiled).toBeDefined();
    applyProfileAppearanceToDocument(
      {
        theme: "dark",
        appearance: {
          accentSeed: "indigo",
          uiFontFamily: "Inter",
          uiFontSizePx: 14,
          editorFontFamily: "Inter",
          editorFontSizePx: 15,
          editorLineHeight: 1.65,
          monoFontFamily: "Mono",
          monoFontSizePx: 13,
          readableLineWidth: "medium",
          density: "comfortable",
          cornerStyle: "m3",
          motionSpeed: "standard",
          themeId: SELECTION_ID,
        },
        pluginTheme: {
          selectionId: compiled!.selectionId,
          mode: compiled!.mode,
          variables: compiled!.variables,
        },
      },
      { documentElement: fakeRoot } as unknown as Document,
    );
    expect(dataset.theme).toBe("dark");
    expect(dataset.pluginTheme).toBe(SELECTION_ID);
    expect(styles.get("--md-surface")).toBe("#0e1116");
    expect(styles.get("--kveria-motion-scale")).toBe("0.85");

    applyProfileAppearanceToDocument(
      {
        theme: "light",
        appearance: {
          accentSeed: "indigo",
          uiFontFamily: "Inter",
          uiFontSizePx: 14,
          editorFontFamily: "Inter",
          editorFontSizePx: 15,
          editorLineHeight: 1.65,
          monoFontFamily: "Mono",
          monoFontSizePx: 13,
          readableLineWidth: "medium",
          density: "comfortable",
          cornerStyle: "m3",
          motionSpeed: "standard",
        },
        pluginTheme: null,
      },
      { documentElement: fakeRoot } as unknown as Document,
    );
    expect(dataset.theme).toBe("light");
    expect(dataset.pluginTheme).toBeUndefined();
    expect(styles.has("--md-surface")).toBe(false);
    expect(styles.has("--kveria-syntax-keyword")).toBe(false);
  });
});
