import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvMap } from "@kveria/core";
import {
  compilePluginThemeToHostVariables,
  formatPluginThemeSelectionId,
  parsePluginThemeColor,
  parsePluginThemeSelectionId,
  resolvePluginThemeMode,
  resolvePluginThemeSelection,
  validatePluginManifest,
  validatePluginThemeContribution,
  validatePluginThemeTokens,
  validatePluginThemesContribution,
  type PluginManifest,
  type PluginThemeContribution,
  type PluginThemeTokens,
} from "@kveria/plugin-sdk";
import {
  createPluginHostDispatcher,
  createPluginLifecycleManager,
  createPluginThemeRegistry,
  KvpkgError,
  packKvpkgFromEntries,
  packKvpkgFromDirectory,
  parsePluginContributesField,
  parsePluginThemesField,
  verifyInstalledPluginOffline,
  type ActivePluginContributionsCatalog,
  type ActivePluginThemeEntry,
  type KvpkgManifestData,
  type PluginHostManifest,
  type PluginLifecycleManager,
  type UtilityProcessFactory,
  type UtilityProcessLike,
} from "@kveria/plugin-host";
import {
  IpcProtocolError,
  validatePluginThemeCatalog,
  validateProfileUpdateRequest,
} from "@kveria/desktop-ipc";
import {
  EXAMPLE_DARK_THEME_TOKENS,
  EXAMPLE_LIGHT_THEME_TOKENS,
  EXAMPLE_THEME_CONTRIBUTION,
  EXAMPLE_THEME_PLUGIN_ID,
} from "../fixtures/plugin-theme-example.ts";

const tempDirs: string[] = [];
const managers: PluginLifecycleManager[] = [];

afterEach(async () => {
  while (managers.length > 0) {
    const manager = managers.pop();
    if (manager !== undefined) {
      await manager.dispose().catch(() => {});
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-plugin-themes-"));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(root: string): EnvMap {
  return {
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "xdg-config"),
    XDG_DATA_HOME: join(root, "xdg-data"),
    XDG_STATE_HOME: join(root, "xdg-state"),
    XDG_CACHE_HOME: join(root, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(root, "kveria-config"),
    KVERIA_DATA_PATH: join(root, "kveria-data"),
    KVERIA_VAULT_PATH: join(root, "kveria-vaults"),
    KVERIA_STATE_PATH: join(root, "kveria-state"),
    KVERIA_CACHE_PATH: join(root, "kveria-cache"),
  };
}

function cloneTheme(): PluginThemeContribution {
  return JSON.parse(
    JSON.stringify(EXAMPLE_THEME_CONTRIBUTION),
  ) as PluginThemeContribution;
}

function makeSdkManifest(
  overrides: Partial<PluginManifest> = {},
): PluginManifest {
  return {
    id: EXAMPLE_THEME_PLUGIN_ID,
    name: "Example Theme Plugin",
    version: "1.0.0",
    kind: "workbench-panel",
    runtime: "js-utility",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["ui:theme"],
    contributes: { themes: [cloneTheme()] },
    ...overrides,
  };
}

function makeHostManifest(
  themes: readonly PluginThemeContribution[] = [cloneTheme()],
  capabilities: readonly string[] = ["ui:theme"],
  version = "1.0.0",
): PluginHostManifest {
  return {
    id: EXAMPLE_THEME_PLUGIN_ID,
    name: "Example Theme Plugin",
    version,
    kind: "workbench-panel",
    runtime: "js-utility",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities,
    contributes: {
      themes: themes as unknown as NonNullable<
        PluginHostManifest["contributes"]
      >["themes"],
    },
  };
}

function packPluginManifest(manifest: PluginHostManifest): Uint8Array {
  return packKvpkgFromEntries([
    {
      path: "manifest.json",
      data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`),
      mode: 0o644,
    },
    {
      path: "dist/index.js",
      data: new TextEncoder().encode("export const ok = true;\n"),
      mode: 0o644,
    },
  ]).bundleBytes;
}

function createMinimalUtilityFactory(): UtilityProcessFactory {
  return () => {
    const emitter = new EventEmitter();
    const handle: UtilityProcessLike = Object.assign(emitter, {
      postMessage(payload: unknown) {
        const msg = payload as {
          readonly id?: string;
          readonly method?: string;
        };
        queueMicrotask(() => {
          emitter.emit("message", { id: msg.id, result: { ok: true } });
        });
      },
      kill() {
        return true;
      },
      terminate() {
        return Promise.resolve(0);
      },
    });
    return handle;
  };
}

describe("Plugin theme SDK validation, parsing, and compiler", () => {
  test("validates fixture theme and rejects raw CSS/selectors/unsafe values", () => {
    expect(
      validatePluginThemeContribution(EXAMPLE_THEME_CONTRIBUTION),
    ).toMatchObject({ valid: true, errors: [] });
    expect(
      validatePluginThemeTokens(EXAMPLE_LIGHT_THEME_TOKENS, "light", "light")
        .valid,
    ).toBe(true);
    expect(
      validatePluginThemeTokens(EXAMPLE_DARK_THEME_TOKENS, "dark", "dark")
        .valid,
    ).toBe(true);

    for (const bad of [
      "red",
      "var(--md-primary)",
      "url(https://evil.example/font.woff2)",
      "expression(alert(1))",
      "#fff; color: red",
      "rgb(999, 0, 0)",
      "hsl(10 20% 30%)",
      "calc(1px + 2px)",
      '"quoted"',
      "#fff\n",
    ]) {
      expect(parsePluginThemeColor(bad)).toBeNull();
    }
    expect(parsePluginThemeColor("#abc")).not.toBeNull();
    expect(parsePluginThemeColor("#abcd")).not.toBeNull();
    expect(parsePluginThemeColor("#aabbccdd")).not.toBeNull();
    expect(parsePluginThemeColor("rgb(10, 20, 30)")).not.toBeNull();
    expect(parsePluginThemeColor("rgba(10, 20, 30, 0.5)")).not.toBeNull();
    expect(parsePluginThemeColor("oklch(47% 0.17 262 / 0.8)")).not.toBeNull();

    const rawCss = {
      ...cloneTheme(),
      rawCss: "body { color: red; }",
    };
    const rawReport = validatePluginThemeContribution(rawCss);
    expect(rawReport.valid).toBe(false);
    expect(
      rawReport.errors.some((error) => error.includes("unknown key")),
    ).toBe(true);

    const badColor = cloneTheme();
    (badColor.light as { text: { primary: string } }).text.primary =
      "var(--evil)";
    const colorReport = validatePluginThemeContribution(badColor);
    expect(colorReport.valid).toBe(false);
    expect(
      colorReport.errors.some((error) => error.includes("hex/rgb/rgba/oklch")),
    ).toBe(true);

    const fontString = cloneTheme();
    (
      fontString.light as unknown as { fontFamilies: { ui: string } }
    ).fontFamilies.ui = "Comic Sans MS";
    const fontReport = validatePluginThemeContribution(fontString);
    expect(fontReport.valid).toBe(false);
    expect(
      fontReport.errors.some((error) => error.includes("system, sans")),
    ).toBe(true);

    const prototypeKey = JSON.parse(
      `{"id":"proto","name":"Proto","appearance":"light","light":{"__proto__":{"x":1}},"constructor":1}`,
    ) as unknown;
    const protoReport = validatePluginThemeContribution(prototypeKey);
    expect(protoReport.valid).toBe(false);
    expect(
      protoReport.errors.some((error) => error.includes("forbidden prototype")),
    ).toBe(true);
  });

  test("enforces appearance completeness, scale bounds, WCAG contrast, and theme count limits", () => {
    const missingDark = cloneTheme();
    delete (missingDark as { dark?: PluginThemeTokens }).dark;
    const missingDarkReport = validatePluginThemeContribution(missingDark);
    expect(missingDarkReport.valid).toBe(false);
    expect(
      missingDarkReport.errors.some((error) =>
        error.includes('appearance is "both"'),
      ),
    ).toBe(true);

    const wrongAppearance = cloneTheme();
    (wrongAppearance as { appearance: string }).appearance = "light";
    const wrongReport = validatePluginThemeContribution(wrongAppearance);
    expect(wrongReport.valid).toBe(false);
    expect(
      wrongReport.errors.some((error) => error.includes("must be omitted")),
    ).toBe(true);

    const badScale = cloneTheme();
    (badScale.light as { radiusScale: number }).radiusScale = 9;
    expect(validatePluginThemeContribution(badScale).valid).toBe(false);

    const badMotion = cloneTheme();
    (badMotion.light as { motionDurationScale: number }).motionDurationScale =
      -1;
    expect(validatePluginThemeContribution(badMotion).valid).toBe(false);

    const lowContrast = cloneTheme();
    (lowContrast.light as { text: { primary: string } }).text.primary =
      EXAMPLE_LIGHT_THEME_TOKENS.surfaces.window;
    const contrastReport = validatePluginThemeContribution(lowContrast);
    expect(contrastReport.valid).toBe(false);
    expect(
      contrastReport.errors.some((error) => error.includes("contrast")),
    ).toBe(true);

    const lowFocus = cloneTheme();
    (lowFocus.dark as { borders: { focus: string } }).borders.focus =
      EXAMPLE_DARK_THEME_TOKENS.surfaces.panel;
    const focusReport = validatePluginThemeContribution(lowFocus);
    expect(focusReport.valid).toBe(false);
    expect(
      focusReport.errors.some((error) => error.includes("borders.focus")),
    ).toBe(true);

    const many = Array.from({ length: 33 }, (_, index) => ({
      ...cloneTheme(),
      id: `theme-${index}`,
    }));
    const tooMany = validatePluginThemesContribution(
      many,
      "contributes",
      new Set(["ui:theme"]),
    );
    expect(tooMany.valid).toBe(false);
    expect(
      tooMany.errors.some((error) => error.includes("must not exceed 32")),
    ).toBe(true);
  });

  test("enforces manifest capability alignment, alias merge, duplicate rejection, and closed schema", () => {
    const manifest = makeSdkManifest();
    expect(validatePluginManifest(manifest)).toEqual({
      valid: true,
      errors: [],
    });

    const missingCapability = makeSdkManifest({ capabilities: ["ui:panel"] });
    const missingReport = validatePluginManifest(missingCapability);
    expect(missingReport.valid).toBe(false);
    expect(
      missingReport.errors.some((error) => error.includes('"ui:theme"')),
    ).toBe(true);

    const aliasMerged = makeSdkManifest({
      contributes: { themes: [cloneTheme()] },
      extensions: {
        themes: [{ ...cloneTheme(), id: "aurora-alt", name: "Aurora Alt" }],
      },
    });
    expect(validatePluginManifest(aliasMerged).valid).toBe(true);
    const duplicate = makeSdkManifest({
      contributes: { themes: [cloneTheme()] },
      extensions: { themes: [cloneTheme()] },
    });
    const duplicateReport = validatePluginManifest(duplicate);
    expect(duplicateReport.valid).toBe(false);
    expect(
      duplicateReport.errors.some((error) =>
        error.includes("Duplicate themes id"),
      ),
    ).toBe(true);

    const unsupportedSyntax = cloneTheme();
    (
      unsupportedSyntax.editorSyntax as { light?: Record<string, string> }
    ).light = { rawCss: "#fff" };
    expect(validatePluginThemeContribution(unsupportedSyntax).valid).toBe(
      false,
    );

    const unknownTop = { ...cloneTheme(), scripts: [] };
    expect(validatePluginThemeContribution(unknownTop).valid).toBe(false);
  });

  test("compiles validated tokens into allowlisted host CSS variables and selects modes", () => {
    const lightVars = compilePluginThemeToHostVariables(
      EXAMPLE_THEME_CONTRIBUTION,
      { mode: "light" },
    );
    expect(lightVars["--md-surface"]).toBe("#f7f8fb");
    expect(lightVars["--surface-canvas"]).toBe("#ffffff");
    expect(lightVars["--accent-primary"]).toBe("#1d4ed8");
    expect(lightVars["--status-success"]).toBe("#166534");
    expect(lightVars["--kveria-status-danger-bg"]).toBe("#fee2e2");
    expect(lightVars["--kveria-font-editor"]).toContain("Georgia");
    expect(lightVars["--kveria-motion-scale"]).toBe("1.1");
    expect(lightVars["--kveria-syntax-keyword"]).toBe("#7c3aed");

    const darkReduced = compilePluginThemeToHostVariables(
      EXAMPLE_THEME_CONTRIBUTION,
      { mode: "dark", reducedMotion: true },
    );
    expect(darkReduced["--md-surface"]).toBe("#0e1116");
    expect(darkReduced["--kveria-motion-scale"]).toBe("0");
    expect(darkReduced["--kveria-syntax-keyword"]).toBe("#c4b5fd");
    for (const value of Object.values(darkReduced)) {
      expect(value).not.toContain("url(");
      expect(value).not.toContain("expression");
      expect(value).not.toMatch(/[<>]/);
    }

    expect(resolvePluginThemeMode(EXAMPLE_THEME_CONTRIBUTION, "light")).toBe(
      "light",
    );
    expect(resolvePluginThemeMode(EXAMPLE_THEME_CONTRIBUTION, "dark")).toBe(
      "dark",
    );
    const lightOnly = { ...cloneTheme(), appearance: "light" as const };
    expect(resolvePluginThemeMode(lightOnly, "dark")).toBe("light");
  });

  test("resolves selection ids with fail-closed missing/invalid states", () => {
    const selectionId = formatPluginThemeSelectionId(
      EXAMPLE_THEME_PLUGIN_ID,
      "aurora",
    );
    expect(selectionId).toBe("plugin:com.example.theme:aurora");
    expect(parsePluginThemeSelectionId(selectionId)).toEqual({
      pluginId: EXAMPLE_THEME_PLUGIN_ID,
      themeId: "aurora",
    });
    expect(parsePluginThemeSelectionId("plugin:bad")).toBeNull();

    const entries = [
      {
        pluginId: EXAMPLE_THEME_PLUGIN_ID,
        theme: EXAMPLE_THEME_CONTRIBUTION,
      },
    ];
    const active = resolvePluginThemeSelection(selectionId, entries);
    expect(active.status).toBe("active");
    expect(resolvePluginThemeSelection(undefined, entries).status).toBe("none");
    expect(
      resolvePluginThemeSelection("plugin:com.example.theme:missing", entries)
        .status,
    ).toBe("missing");
    expect(resolvePluginThemeSelection("plugin:bad", entries).status).toBe(
      "invalid",
    );
    const invalidEntry = [
      {
        pluginId: EXAMPLE_THEME_PLUGIN_ID,
        theme: {
          ...cloneTheme(),
          light: {
            ...EXAMPLE_LIGHT_THEME_TOKENS,
            text: {
              ...EXAMPLE_LIGHT_THEME_TOKENS.text,
              primary: EXAMPLE_LIGHT_THEME_TOKENS.surfaces.window,
            },
          },
        },
      },
    ];
    expect(resolvePluginThemeSelection(selectionId, invalidEntry).status).toBe(
      "invalid",
    );
  });
});

describe("Plugin theme host parser, kvpkg parity, and lifecycle catalog", () => {
  test("host parser matches SDK rules and rejects unsafe/incomplete themes", () => {
    const valid = parsePluginThemesField([cloneTheme()], "contributes", {
      declaredCapabilities: ["ui:theme"],
    });
    expect(valid).toHaveLength(1);
    expect(valid?.[0]?.id).toBe("aurora");
    expect(
      parsePluginThemesField(undefined, "contributes", {
        declaredCapabilities: ["ui:theme"],
      }),
    ).toBeUndefined();

    expect(() =>
      parsePluginThemesField([cloneTheme()], "contributes", {
        declaredCapabilities: ["ui:panel"],
      }),
    ).toThrow(KvpkgError);

    const unknownKey = { ...cloneTheme(), rawCss: "x" };
    expect(() =>
      parsePluginThemesField([unknownKey], "contributes", {
        declaredCapabilities: ["ui:theme"],
      }),
    ).toThrow(KvpkgError);

    const badContrast = cloneTheme();
    (badContrast.light as { text: { primary: string } }).text.primary =
      EXAMPLE_LIGHT_THEME_TOKENS.surfaces.window;
    expect(() =>
      parsePluginThemesField([badContrast], "contributes", {
        declaredCapabilities: ["ui:theme"],
      }),
    ).toThrow(/contrast/);

    const parsed = parsePluginContributesField(
      { themes: [cloneTheme()] },
      "contributes",
      { declaredCapabilities: ["ui:theme"] },
    );
    expect(parsed?.themes).toHaveLength(1);
    expect(() =>
      parsePluginContributesField({ themes: [cloneTheme()] }, "contributes", {
        declaredCapabilities: [],
      }),
    ).toThrow(KvpkgError);
  });

  test("packs, verifies, installs, and offline-verifies themes in .kvpkg manifests", async () => {
    const root = makeTempDir();
    const manifest = makeHostManifest();
    const bundleBytes = packPluginManifest(manifest);
    const manifestData = manifest as unknown as KvpkgManifestData;
    expect(manifestData.id).toBe(EXAMPLE_THEME_PLUGIN_ID);

    const install = await (async () => {
      const { installKvpkgAtomically } = await import("@kveria/plugin-host");
      return installKvpkgAtomically({
        bundleBytes,
        pluginsDir: join(root, "plugins"),
        validateManifest: validatePluginManifest,
      });
    })();
    expect(install.verification.manifest.contributes?.themes).toHaveLength(1);
    expect(install.lockRecord.id).toBe(EXAMPLE_THEME_PLUGIN_ID);

    const verified = verifyInstalledPluginOffline(install.installDir);
    expect(verified.valid).toBe(true);

    const manifestPath = join(install.installDir, "manifest.json");
    const tampered = readFileSync(manifestPath, "utf8").replace(
      "Aurora Paper",
      "Tampered Paper",
    );
    writeFileSync(manifestPath, tampered, "utf8");
    const tamperedResult = verifyInstalledPluginOffline(install.installDir);
    expect(tamperedResult.valid).toBe(false);
    expect(tamperedResult.errorCode).toBe("MANIFEST_HASH_MISMATCH");
  });

  test("packs theme directory with external validator parity", () => {
    const root = makeTempDir();
    const sourceDir = join(root, "theme-plugin");
    mkdirSync(join(sourceDir, "dist"), { recursive: true });
    writeFileSync(
      join(sourceDir, "manifest.json"),
      JSON.stringify(makeSdkManifest(), null, 2),
      "utf8",
    );
    writeFileSync(
      join(sourceDir, "dist/index.js"),
      "export const ok = true;\n",
      "utf8",
    );
    const packed = packKvpkgFromDirectory(sourceDir, {
      validateManifest: validatePluginManifest,
    });
    expect(packed.manifest.contributes?.themes?.[0]?.name).toBe("Aurora Paper");
  });

  test("lifecycle exposes themes only with effective ui:theme allow grant and removes them on disable/uninstall/revoke", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const factory = createMinimalUtilityFactory();
    const manager = createPluginLifecycleManager({
      env,
      dispatcher: createPluginHostDispatcher({
        utilityProcessFactory: factory,
      }),
      profilePolicy: {
        profileId: "default",
        globalPluginsEnabled: true,
        plugins: {
          [EXAMPLE_THEME_PLUGIN_ID]: {
            enabled: true,
            grants: { "ui:theme": "allow" },
          },
        },
      },
      vaultPolicy: { vaultId: "vault-main", overrides: {} },
    });
    managers.push(manager);
    let snapshot = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: packPluginManifest(makeHostManifest()),
    });
    if (snapshot.state === "pending-consent") {
      snapshot = await manager.approvePluginConsent(EXAMPLE_THEME_PLUGIN_ID);
    }
    expect(snapshot.state).toBe("active");
    const catalog = manager.getActiveContributions();
    expect(catalog.themes).toHaveLength(1);
    expect(catalog.themes[0]?.pluginVersion).toBe("1.0.0");
    expect(catalog.themes[0]?.theme.id).toBe("aurora");

    const registry = createPluginThemeRegistry({ manager });
    expect(registry.listActiveThemes().map((entry) => entry.theme.id)).toEqual([
      "aurora",
    ]);
    expect(
      registry.resolveSelection("plugin:com.example.theme:aurora").status,
    ).toBe("active");
    expect(
      registry.resolveSelection("plugin:com.example.theme:missing").status,
    ).toBe("missing");
    expect(registry.resolveSelection("plugin:bad").status).toBe("invalid");

    // Revoking ui:theme hides the theme immediately; profile grant becomes deny.
    await manager.revokeCapability(EXAMPLE_THEME_PLUGIN_ID, "ui:theme");
    expect(manager.getActiveContributions().themes).toHaveLength(0);
    expect(
      registry.resolveSelection("plugin:com.example.theme:aurora").status,
    ).toBe("missing");

    // Re-allow via policy update, then disable and uninstall remove themes.
    await manager.updateProfilePolicy({
      profileId: "default",
      globalPluginsEnabled: true,
      plugins: {
        [EXAMPLE_THEME_PLUGIN_ID]: {
          enabled: true,
          grants: { "ui:theme": "allow" },
        },
      },
    });
    let afterReload = await manager.reloadPlugin(EXAMPLE_THEME_PLUGIN_ID);
    if (afterReload.state === "pending-consent") {
      afterReload = await manager.approvePluginConsent(EXAMPLE_THEME_PLUGIN_ID);
    }
    expect(afterReload.state).toBe("active");
    expect(manager.getActiveContributions().themes).toHaveLength(1);

    await manager.disablePlugin(EXAMPLE_THEME_PLUGIN_ID, "profile");
    expect(manager.getActiveContributions().themes).toHaveLength(0);

    await manager.uninstallPlugin(EXAMPLE_THEME_PLUGIN_ID);
    expect(manager.getActiveContributions().themes).toHaveLength(0);
  });

  test("plugin upgrade reconciles active theme descriptors immediately", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const manager = createPluginLifecycleManager({
      env,
      dispatcher: createPluginHostDispatcher({
        utilityProcessFactory: createMinimalUtilityFactory(),
      }),
      profilePolicy: {
        profileId: "default",
        globalPluginsEnabled: true,
        plugins: {
          [EXAMPLE_THEME_PLUGIN_ID]: {
            enabled: true,
            grants: { "ui:theme": "allow" },
          },
        },
      },
      vaultPolicy: { vaultId: "vault-main", overrides: {} },
    });
    managers.push(manager);
    let snapshot = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: packPluginManifest(makeHostManifest()),
    });
    if (snapshot.state === "pending-consent") {
      snapshot = await manager.approvePluginConsent(EXAMPLE_THEME_PLUGIN_ID);
    }
    expect(manager.getActiveContributions().themes[0]?.theme.id).toBe("aurora");

    const upgradedTheme = {
      ...cloneTheme(),
      id: "aurora-v2",
      name: "Aurora Paper v2",
    };
    snapshot = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: packPluginManifest(
        makeHostManifest([upgradedTheme], ["ui:theme"], "2.0.0"),
      ),
      overwrite: true,
    });
    if (snapshot.state === "pending-consent") {
      snapshot = await manager.approvePluginConsent(EXAMPLE_THEME_PLUGIN_ID);
    }
    expect(
      manager.getActiveContributions().themes.map((e) => e.theme.id),
    ).toEqual(["aurora-v2"]);
    const registry = createPluginThemeRegistry({ manager });
    expect(
      registry.resolveSelection("plugin:com.example.theme:aurora").status,
    ).toBe("missing");
    expect(
      registry.resolveSelection("plugin:com.example.theme:aurora-v2").status,
    ).toBe("active");

    // Upgrade removing the contribution clears the active catalog.
    snapshot = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: packPluginManifest({
        ...makeHostManifest([], ["ui:theme"], "3.0.0"),
        contributes: undefined,
      }),
      overwrite: true,
    });
    if (snapshot.state === "pending-consent") {
      snapshot = await manager.approvePluginConsent(EXAMPLE_THEME_PLUGIN_ID);
    }
    expect(manager.getActiveContributions().themes).toHaveLength(0);
  });

  test("prompt/deny grants and Vault overrides never expose themes without explicit allow", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const manager = createPluginLifecycleManager({
      env,
      dispatcher: createPluginHostDispatcher({
        utilityProcessFactory: createMinimalUtilityFactory(),
      }),
      profilePolicy: {
        profileId: "default",
        globalPluginsEnabled: true,
        plugins: {
          [EXAMPLE_THEME_PLUGIN_ID]: {
            enabled: true,
            grants: { "ui:theme": "prompt" },
          },
        },
      },
      vaultPolicy: { vaultId: "vault-main", overrides: {} },
    });
    managers.push(manager);
    let snapshot = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: packPluginManifest(makeHostManifest()),
    });
    expect(snapshot.state).toBe("pending-consent");
    expect(manager.getActiveContributions().themes).toHaveLength(0);

    snapshot = await manager.approvePluginConsent(EXAMPLE_THEME_PLUGIN_ID);
    expect(snapshot.state).toBe("active");
    expect(manager.getActiveContributions().themes).toHaveLength(1);

    // Vault override deny narrows the profile allow -> theme hidden.
    await manager.switchVault({
      vaultId: "vault-restricted",
      overrides: {
        [EXAMPLE_THEME_PLUGIN_ID]: {
          grants: { "ui:theme": "deny" },
        },
      },
    });
    expect(manager.getActiveContributions().themes).toHaveLength(0);

    // Vault override prompt cannot expose without explicit allow either.
    await manager.switchVault({
      vaultId: "vault-prompt",
      overrides: {
        [EXAMPLE_THEME_PLUGIN_ID]: {
          grants: { "ui:theme": "prompt" },
        },
      },
    });
    expect(manager.getActiveContributions().themes).toHaveLength(0);
  });

  test("registry skips invalid descriptors and entries missing ui:theme grant", () => {
    const invalidEntry = {
      pluginId: EXAMPLE_THEME_PLUGIN_ID,
      pluginName: "Bad",
      pluginVersion: "1.0.0",
      runtime: "js-utility",
      theme: {
        ...cloneTheme(),
        light: {
          ...EXAMPLE_LIGHT_THEME_TOKENS,
          text: {
            ...EXAMPLE_LIGHT_THEME_TOKENS.text,
            primary: EXAMPLE_LIGHT_THEME_TOKENS.surfaces.window,
          },
        },
      },
      grantedCapabilities: ["ui:theme"],
    } as unknown as ActivePluginThemeEntry;
    const ungrantedEntry = {
      pluginId: "com.example.other",
      pluginName: "Other",
      pluginVersion: "1.0.0",
      runtime: "js-utility",
      theme: { ...cloneTheme(), id: "other" },
      grantedCapabilities: ["ui:panel"],
    } as unknown as ActivePluginThemeEntry;
    const registry = createPluginThemeRegistry({
      manager: {
        getActiveContributions: () => ({
          themes: [invalidEntry, ungrantedEntry],
        }),
      } as unknown as PluginLifecycleManager,
    });
    expect(registry.listActiveThemes()).toHaveLength(0);
    expect(
      registry.resolveSelection("plugin:com.example.theme:aurora").status,
    ).toBe("missing");
  });
});

describe("Plugin theme desktop IPC and catalog validation", () => {
  test("validates active theme catalog descriptors and rejects invalid/grant/duplicate entries", () => {
    const catalog: ActivePluginContributionsCatalog = {
      llmProviders: [],
      fileViewers: [],
      ingestors: [],
      tools: [],
      graphDefaults: [],
      canvasNodes: [],
      workflowNodes: [],
      motionNodes: [],
      themes: [
        {
          pluginId: EXAMPLE_THEME_PLUGIN_ID,
          pluginName: "Example Theme Plugin",
          pluginVersion: "1.0.0",
          runtime: "js-utility",
          theme: EXAMPLE_THEME_CONTRIBUTION,
          grantedCapabilities: ["ui:theme"],
        },
      ],
    };
    const validated = validatePluginThemeCatalog(catalog);
    expect(validated.themes).toHaveLength(1);
    expect(validated.themes[0]?.theme.name).toBe("Aurora Paper");

    expect(() =>
      validatePluginThemeCatalog({
        ...catalog,
        themes: [
          {
            ...catalog.themes[0]!,
            grantedCapabilities: [],
          },
        ],
      }),
    ).toThrow(IpcProtocolError);

    expect(() =>
      validatePluginThemeCatalog({
        ...catalog,
        themes: [
          {
            ...catalog.themes[0]!,
            theme: {
              ...cloneTheme(),
              light: {
                ...EXAMPLE_LIGHT_THEME_TOKENS,
                text: {
                  ...EXAMPLE_LIGHT_THEME_TOKENS.text,
                  primary: EXAMPLE_LIGHT_THEME_TOKENS.surfaces.window,
                },
              },
            },
          },
        ],
      }),
    ).toThrow(IpcProtocolError);

    expect(() =>
      validatePluginThemeCatalog({
        ...catalog,
        themes: [catalog.themes[0]!, catalog.themes[0]!],
      }),
    ).toThrow(IpcProtocolError);
  });

  test("validates profile appearance themeId updates and clearing", () => {
    const valid = validateProfileUpdateRequest({
      appearance: { themeId: "plugin:com.example.theme:aurora" },
    });
    expect(valid.appearance?.themeId).toBe("plugin:com.example.theme:aurora");
    const clearing = validateProfileUpdateRequest({
      appearance: { themeId: "" },
    });
    expect(clearing.appearance?.themeId).toBe("");
    expect(() =>
      validateProfileUpdateRequest({
        appearance: { themeId: "plugin:evil" },
      }),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateProfileUpdateRequest({
        appearance: { themeId: "css:body{color:red}" },
      }),
    ).toThrow(IpcProtocolError);
  });
});
