import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDefaultProfile,
  createQuickstartVaultManifest,
  normalizeProfileConfig,
  type VaultManifest,
} from "@kveria/core";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  createXdgPersistenceStore,
  registerIpcHandlers,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";

const createdTempDirs: string[] = [];

function makeTempDir(prefix = "kveria-vault-restore-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdTempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string) {
  return {
    HOME: join(baseDir, "home"),
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
  } as const;
}

function createInMemoryIpcPair(): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`No IPC handler registered for channel: ${channel}`);
      }
      return await handler(
        { senderFrame: { url: "app://kveria/index.html" } },
        payload,
      );
    },
  };
  return { ipcMain, ipcRenderer };
}

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Active Vault Persistence & Startup Restore", () => {
  test("normalizes backward-compatible profiles and sanitizes active Vault fields", () => {
    const legacy = normalizeProfileConfig({
      schemaVersion: 1,
      id: "default",
      locale: "en",
      theme: "system",
      vimPreviewEnabled: false,
      recentVaultIds: ["research"],
      providers: [],
      keymapOverrides: {},
    });
    expect(legacy.activeVaultId).toBeUndefined();
    expect(legacy.activeVaultPath).toBeUndefined();

    const valid = normalizeProfileConfig({
      ...createDefaultProfile({ locale: "en", theme: "dark" }),
      activeVaultId: " research ",
      activeVaultPath: " /tmp/vaults/research.vault.jsonc ",
    });
    expect(valid.activeVaultId).toBe("research");
    expect(valid.activeVaultPath).toBe("/tmp/vaults/research.vault.jsonc");

    const invalid = normalizeProfileConfig({
      ...createDefaultProfile({ locale: "en", theme: "dark" }),
      activeVaultId: "../escape",
      activeVaultPath: "/tmp/../escape.vault.jsonc",
    });
    expect(invalid.activeVaultId).toBeUndefined();
    expect(invalid.activeVaultPath).toBeUndefined();

    const nonJsonc = normalizeProfileConfig({
      ...createDefaultProfile({ locale: "en", theme: "dark" }),
      activeVaultId: "ok-vault",
      activeVaultPath: "/tmp/notes.txt",
    });
    expect(nonJsonc.activeVaultId).toBe("ok-vault");
    expect(nonJsonc.activeVaultPath).toBeUndefined();
  });

  test("onboarding quickstart persists activeVaultId and activeVaultPath to profile.json", () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const store = createXdgPersistenceStore(env);
    const result = store.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: true,
    });
    const quickstartVaultFile = result.quickstartVaultFile;
    expect(result.quickstartVault?.id).toBe("quickstart-vault");
    expect(result.profile.activeVaultId).toBe("quickstart-vault");
    expect(quickstartVaultFile).not.toBeNull();
    if (quickstartVaultFile === null) {
      throw new Error("Expected quickstart vault manifest file.");
    }
    expect(result.profile.activeVaultPath).toBe(quickstartVaultFile);
    expect(existsSync(quickstartVaultFile)).toBe(true);

    const persisted = store.readProfile("default");
    expect(persisted?.activeVaultId).toBe("quickstart-vault");
    expect(persisted?.activeVaultPath).toBe(quickstartVaultFile);
  });

  test("persists open/switch/close selection and restores the last active Vault in a fresh host", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);

    const host1 = createKveriaMainHost({ env });
    const pair1 = createInMemoryIpcPair();
    registerIpcHandlers(pair1.ipcMain, host1);
    const api1 = createKveriaPreloadApi(pair1.ipcRenderer);

    await api1.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: true,
    });
    const quickstartPath = host1.activeVaultPath;
    expect(host1.activeVaultManifest?.id).toBe("quickstart-vault");
    expect(quickstartPath).not.toBeNull();
    if (quickstartPath === null) {
      throw new Error("Expected quickstart vault path on active host.");
    }
    const afterOnboarding = host1.store.readProfile("default");
    expect(afterOnboarding?.activeVaultId).toBe("quickstart-vault");
    expect(afterOnboarding?.activeVaultPath).toBe(realpathSync(quickstartPath));
    expect(afterOnboarding?.recentVaultIds).toEqual(["quickstart-vault"]);
    host1.dispose();

    const host2 = createKveriaMainHost({ env });
    const pair2 = createInMemoryIpcPair();
    registerIpcHandlers(pair2.ipcMain, host2);
    const api2 = createKveriaPreloadApi(pair2.ipcRenderer);
    const restored = await api2.getProfile();
    expect(restored.isFirstLaunch).toBe(false);
    expect(restored.activeVault?.manifest.id).toBe("quickstart-vault");
    expect(restored.activeVault?.manifestPath).toBe(quickstartPath);
    expect(restored.vaultRestore?.attempted).toBe(true);
    expect(restored.vaultRestore?.restored).toBe(true);
    expect(restored.vaultRestore?.vaultId).toBe("quickstart-vault");
    expect(host2.activeVaultManifest?.id).toBe("quickstart-vault");
    expect(host2.activeVaultPath).toBe(quickstartPath);

    const secondManifest = createQuickstartVaultManifest(
      "Second Vault",
      "$KVERIA_VAULT_PATH/second",
      "2026-12-16T10:00:00.000Z",
    );
    const secondPath = host2.store.saveVaultManifest(secondManifest);
    await api2.openVault({ vaultIdOrPath: secondManifest.id });
    const afterSwitch = host2.store.readProfile("default");
    expect(afterSwitch?.activeVaultId).toBe("second-vault");
    expect(afterSwitch?.activeVaultPath).toBe(realpathSync(secondPath));
    expect(afterSwitch?.recentVaultIds).toEqual([
      "second-vault",
      "quickstart-vault",
    ]);

    host2.setActiveVault(null);
    const afterClose = host2.store.readProfile("default");
    expect(afterClose?.activeVaultId).toBeUndefined();
    expect(afterClose?.activeVaultPath).toBeUndefined();
    expect(afterClose?.recentVaultIds).toEqual([
      "second-vault",
      "quickstart-vault",
    ]);
    host2.dispose();

    const host3 = createKveriaMainHost({ env });
    const pair3 = createInMemoryIpcPair();
    registerIpcHandlers(pair3.ipcMain, host3);
    const api3 = createKveriaPreloadApi(pair3.ipcRenderer);
    const afterCloseGet = await api3.getProfile();
    expect(afterCloseGet.activeVault).toBeNull();
    expect(afterCloseGet.vaultRestore).toBeUndefined();
    expect(afterCloseGet.profile?.recentVaultIds).toEqual([
      "second-vault",
      "quickstart-vault",
    ]);
    host3.dispose();
  });

  test("fails gracefully for missing, corrupt, mismatched, and unreadable saved manifests", async () => {
    const scenarios: readonly {
      readonly name: string;
      readonly mutate: (manifestPath: string) => void;
      readonly expectedReason:
        | "manifest_missing"
        | "manifest_invalid"
        | "manifest_unreadable"
        | "manifest_id_mismatch";
    }[] = [
      {
        name: "missing",
        mutate: (manifestPath) => rmSync(manifestPath, { force: true }),
        expectedReason: "manifest_missing",
      },
      {
        name: "corrupt",
        mutate: (manifestPath) =>
          writeFileSync(manifestPath, "{ not valid jsonc", "utf8"),
        expectedReason: "manifest_invalid",
      },
      {
        name: "mismatched",
        mutate: (manifestPath) =>
          writeFileSync(
            manifestPath,
            JSON.stringify(
              createQuickstartVaultManifest(
                "Different Vault",
                "$KVERIA_VAULT_PATH/other",
              ),
              null,
              2,
            ),
            "utf8",
          ),
        expectedReason: "manifest_id_mismatch",
      },
      {
        name: "unreadable",
        mutate: (manifestPath) => {
          rmSync(manifestPath, { force: true });
          mkdirSync(manifestPath, { recursive: true });
        },
        expectedReason: "manifest_unreadable",
      },
    ];

    for (const scenario of scenarios) {
      const tempDir = makeTempDir(`kveria-vault-restore-${scenario.name}-`);
      const env = makeIsolatedEnv(tempDir);
      const store = createXdgPersistenceStore(env);
      const onboarding = store.completeOnboarding({
        locale: "en",
        theme: "system",
        createQuickstart: true,
      });
      const manifestPath = onboarding.quickstartVaultFile;
      expect(manifestPath).not.toBeNull();
      scenario.mutate(manifestPath!);

      const host = createKveriaMainHost({ env });
      const pair = createInMemoryIpcPair();
      registerIpcHandlers(pair.ipcMain, host);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const result = await api.getProfile();
      expect(result.activeVault).toBeNull();
      expect(result.vaultRestore?.attempted).toBe(true);
      expect(result.vaultRestore?.restored).toBe(false);
      expect(result.vaultRestore?.failureReason).toBe(scenario.expectedReason);
      expect(result.vaultRestore?.vaultId).toBe("quickstart-vault");
      expect(result.profile?.activeVaultId).toBeUndefined();
      expect(result.profile?.activeVaultPath).toBeUndefined();
      expect(result.profile?.recentVaultIds).toEqual(["quickstart-vault"]);
      expect(host.activeVaultManifest).toBeNull();

      const storedProfile = JSON.parse(
        readFileSync(
          join(env.KVERIA_CONFIG_PATH, "profiles/default/profile.json"),
          "utf8",
        ),
      ) as Record<string, unknown>;
      expect(storedProfile.activeVaultId).toBeUndefined();
      expect(storedProfile.activeVaultPath).toBeUndefined();
      expect(storedProfile.recentVaultIds).toEqual(["quickstart-vault"]);

      const repeated = await api.getProfile();
      expect(repeated.activeVault).toBeNull();
      expect(repeated.vaultRestore?.failureReason).toBe(
        scenario.expectedReason,
      );
      host.dispose();
    }
  });

  test("restores external manifests with read-only SourceRef and mount override policies intact", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const externalDir = join(tempDir, "external-vault");
    const notesDir = join(externalDir, "notes");
    const refsDir = join(externalDir, "refs-ro");
    mkdirSync(notesDir, { recursive: true });
    mkdirSync(refsDir, { recursive: true });
    writeFileSync(join(notesDir, "note.md"), "# Research Note\n", "utf8");
    writeFileSync(join(refsDir, "ref.md"), "# Read Only Reference\n", "utf8");

    const manifestPath = join(externalDir, "research.vault.jsonc");
    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "research",
      name: "Research Vault",
      createdAt: "2026-12-16T09:00:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-write",
        },
        {
          id: "refs-ro",
          label: "Read-Only Refs",
          rootUri: "./refs-ro",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-only",
        },
      ],
    };
    writeFileSync(
      manifestPath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );

    const host1 = createKveriaMainHost({ env });
    const pair1 = createInMemoryIpcPair();
    registerIpcHandlers(pair1.ipcMain, host1);
    const api1 = createKveriaPreloadApi(pair1.ipcRenderer);
    await api1.completeOnboarding({
      locale: "en",
      theme: "system",
      createQuickstart: false,
    });
    await api1.openVault({ vaultIdOrPath: manifestPath });
    const override = await api1.setVaultMountOverride({
      vaultId: "research",
      sourceRefId: "refs-ro",
      offlineOnDevice: true,
    });
    expect(override.mountReport.offlineOnDeviceCount).toBe(1);

    const savedProfile = host1.store.readProfile("default");
    expect(savedProfile?.activeVaultId).toBe("research");
    expect(savedProfile?.activeVaultPath).toBe(realpathSync(manifestPath));
    host1.dispose();

    const host2 = createKveriaMainHost({ env });
    const pair2 = createInMemoryIpcPair();
    registerIpcHandlers(pair2.ipcMain, host2);
    const api2 = createKveriaPreloadApi(pair2.ipcRenderer);
    const result = await api2.getProfile();
    expect(result.vaultRestore?.restored).toBe(true);
    expect(result.activeVault?.manifest.id).toBe("research");
    expect(result.activeVault?.manifestPath).toBe(manifestPath);
    expect(
      result.activeVault?.manifest.sources.find((src) => src.id === "refs-ro")
        ?.access,
    ).toBe("read-only");
    expect(result.activeVault?.mountReport?.offlineOnDeviceCount).toBe(1);
    expect(
      result.activeVault?.mountReport?.offlineSources.map(
        (source) => source.sourceRefId,
      ),
    ).toEqual(["refs-ro"]);
    expect(
      host2.activeVaultManifest?.sources.find((src) => src.id === "refs-ro")
        ?.access,
    ).toBe("read-only");
    host2.dispose();
  });
});
