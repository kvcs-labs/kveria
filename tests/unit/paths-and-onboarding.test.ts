import { describe, expect, test } from "bun:test";
import {
  createQuickstartVaultManifest,
  isZeroConfigFirstLaunch,
  resolveKveriaPaths,
  resolveProfilePaths,
  validateVaultManifest,
} from "@kveria/core";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";

describe("XDG Paths & Zero-Config Onboarding", () => {
  test("resolves XDG paths with explicit KVERIA_* overrides", () => {
    const paths = resolveKveriaPaths({
      XDG_CONFIG_HOME: "/xdg/cfg",
      XDG_DATA_HOME: "/xdg/data",
      XDG_STATE_HOME: "/xdg/state",
      XDG_CACHE_HOME: "/xdg/cache",
      KVERIA_VAULT_PATH: "/custom/vaults",
    });

    expect(paths.configHome).toBe("/xdg/cfg/kveria");
    expect(paths.dataHome).toBe("/xdg/data/kveria");
    expect(paths.stateHome).toBe("/xdg/state/kveria");
    expect(paths.cacheHome).toBe("/xdg/cache/kveria");
    expect(paths.defaultVaultsDir).toBe("/custom/vaults");
  });

  test("detects zero-config first launch when profile.json is absent", () => {
    const env = { XDG_CONFIG_HOME: "/virtual-config" };
    const profilePaths = resolveProfilePaths("default", env);
    expect(isZeroConfigFirstLaunch(() => false, env)).toBe(true);
    expect(
      isZeroConfigFirstLaunch((p) => p === profilePaths.profileFile, env),
    ).toBe(false);
  });

  test("onboarding switches locale dynamically and initializes empty or quickstart state", () => {
    const store = createWorkbenchStore();
    expect(store.getState().isFirstLaunch).toBe(true);
    expect(store.getState().profile).toBeNull();
    expect(store.getState().activeVault).toBeNull();

    store.getState().selectLocale("zh-CN");
    store.getState().selectTheme("dark");
    store.getState().completeOnboarding({ createQuickstart: false });

    expect(store.getState().isFirstLaunch).toBe(false);
    expect(store.getState().profile?.locale).toBe("zh-CN");
    expect(store.getState().profile?.theme).toBe("dark");
    expect(store.getState().activeVault).toBeNull();

    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/starter");
    const vault = store.getState().activeVault;
    expect(vault).not.toBeNull();
    if (vault !== null) {
      expect(validateVaultManifest(vault).valid).toBe(true);
    }

    const customVault = createQuickstartVaultManifest(
      "Research Vault",
      "$KVERIA_VAULT_PATH/research",
      "2026-12-09T00:00:00.000Z",
    );
    expect(validateVaultManifest(customVault).valid).toBe(true);
  });
});
