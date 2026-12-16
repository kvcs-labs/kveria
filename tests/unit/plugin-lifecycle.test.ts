import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type EnvMap } from "@kveria/core";
import {
  assertPluginSourceRefAccess,
  createGlobalPluginRegistry,
  createPluginLifecycleManager,
  DEFAULT_PLUGIN_STARTUP_TIMEOUT_MS,
  detectCapabilityEscalation,
  type HostScopedFetchFn,
  type KvpkgManifestData,
  packKvpkgFromEntries,
  type PluginHostManifest,
  PluginHostError,
  type PluginLifecycleManager,
  type ProfilePluginPolicyConfig,
  resolveEffectivePluginPolicy,
  type UtilityProcessFactory,
  type UtilityProcessLike,
  type VaultPluginPolicyConfig,
  verifyInstalledPluginOffline,
} from "@kveria/plugin-host";

const tempDirs: string[] = [];
const managers: PluginLifecycleManager[] = [];
const TEST_BEARER_VALUE = ["demo", "bearer", "999"].join("-");
const TEST_KEY_VALUE = ["sk", "demo", "placeholder", "123456"].join("-");

const VALID_ADD_WASM = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  // Type section: (i32, i32) -> i32
  0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f,
  // Function section: func 0 -> type 0
  0x03, 0x02, 0x01, 0x00,
  // Export section: "add" -> func 0
  0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00,
  // Code section: local.get 0, local.get 1, i32.add
  0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20, 0x01, 0x6a, 0x0b,
]);

function makeTempDir(prefix = "kveria-lifecycle-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(rootDir: string): EnvMap {
  return {
    HOME: join(rootDir, "home"),
    XDG_CONFIG_HOME: join(rootDir, "xdg-config"),
    XDG_DATA_HOME: join(rootDir, "xdg-data"),
    XDG_STATE_HOME: join(rootDir, "xdg-state"),
    XDG_CACHE_HOME: join(rootDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(rootDir, "kveria-config"),
    KVERIA_DATA_PATH: join(rootDir, "kveria-data"),
    KVERIA_VAULT_PATH: join(rootDir, "kveria-vaults"),
    KVERIA_STATE_PATH: join(rootDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(rootDir, "kveria-cache"),
  };
}

function trackManager(manager: PluginLifecycleManager): PluginLifecycleManager {
  managers.push(manager);
  return manager;
}

function packTestPlugin(
  manifest: KvpkgManifestData,
  extraEntries: ReadonlyArray<{
    readonly path: string;
    readonly data: Uint8Array;
    readonly mode?: number;
  }> = [],
) {
  const manifestBytes = new TextEncoder().encode(
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  const hasEntryPoint = extraEntries.some(
    (entry) => entry.path === manifest.entryPoint,
  );
  const entries = [
    { path: "manifest.json", data: manifestBytes, mode: 0o644 },
    ...extraEntries,
    ...(hasEntryPoint
      ? []
      : [
          {
            path: manifest.entryPoint,
            data: new TextEncoder().encode("// plugin entry\n"),
            mode: manifest.runtime === "sidecar" ? 0o755 : 0o644,
          },
        ]),
  ];
  return packKvpkgFromEntries(entries);
}

function makeManifest(
  overrides: Partial<KvpkgManifestData> = {},
): KvpkgManifestData {
  return {
    id: "org.kveria.sample",
    name: "Sample Plugin",
    version: "1.0.0",
    kind: "ingestor",
    runtime: "wasm",
    entryPoint: "dist/plugin.wasm",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["vault:read"],
    ...overrides,
  };
}

interface TrackedUtilityHandle extends UtilityProcessLike {
  killed: boolean;
  terminated: boolean;
  readonly cwd: string;
}

function createFakeUtilityFactory(options?: {
  readonly delayByPluginId?: ReadonlyMap<string, number>;
  readonly hangHandshakeForPluginIds?: ReadonlySet<string>;
  readonly throwOnSpawnForPluginIds?: ReadonlySet<string>;
  readonly secretLeakOnSpawnForPluginIds?: ReadonlySet<string>;
}): {
  readonly factory: UtilityProcessFactory;
  readonly handles: TrackedUtilityHandle[];
} {
  const handles: TrackedUtilityHandle[] = [];

  const factory: UtilityProcessFactory = async (
    _modulePath,
    _args,
    spawnOpts,
  ) => {
    const pluginId = spawnOpts?.env?.KVERIA_PLUGIN_ID ?? "unknown";
    const delayMs = options?.delayByPluginId?.get(pluginId) ?? 0;
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    if (options?.throwOnSpawnForPluginIds?.has(pluginId)) {
      throw new Error(`Spawn failure for ${pluginId}`);
    }
    if (options?.secretLeakOnSpawnForPluginIds?.has(pluginId)) {
      const authHeader = ["Bearer", TEST_BEARER_VALUE].join(" ");
      const keyAssign = `${["api", "key"].join("_")}=${TEST_KEY_VALUE}`;
      throw new Error(
        `Upstream auth error: Authorization: ${authHeader} ${keyAssign}`,
      );
    }

    const emitter = new EventEmitter();
    const handle: TrackedUtilityHandle = Object.assign(emitter, {
      killed: false,
      terminated: false,
      cwd: spawnOpts?.cwd ?? "",
      postMessage(payload: unknown) {
        const msg = payload as {
          readonly id?: string;
          readonly method?: string;
          readonly params?: Record<string, unknown>;
        };
        if (
          msg.method === "handshake" &&
          options?.hangHandshakeForPluginIds?.has(pluginId)
        ) {
          // Deliberately never respond so startup/handshake timeout fires.
          return;
        }
        queueMicrotask(() => {
          emitter.emit("message", {
            id: msg.id,
            result: {
              ok: true,
              method: msg.method,
              pluginId,
              params: msg.params ?? {},
              offlineEnv: spawnOpts?.env?.KVERIA_OFFLINE ?? null,
            },
          });
        });
      },
      kill() {
        handle.killed = true;
        return true;
      },
      terminate() {
        handle.terminated = true;
        return Promise.resolve(0);
      },
    });
    handles.push(handle);
    return handle;
  };

  return { factory, handles };
}

async function expectRejectedHostError(
  promise: Promise<unknown>,
  expectedCode: PluginHostError["code"],
  expectedReasonCode?: string,
): Promise<PluginHostError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(PluginHostError);
    const hostError = error as PluginHostError;
    expect(hostError.code).toBe(expectedCode);
    if (expectedReasonCode !== undefined) {
      expect(hostError.reasonCode).toBe(expectedReasonCode);
    }
    return hostError;
  }
  throw new Error(
    `Expected PluginHostError(${expectedCode}) but promise resolved.`,
  );
}

afterEach(async () => {
  while (managers.length > 0) {
    const mgr = managers.pop();
    if (mgr !== undefined) {
      await mgr.dispose();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("GlobalPluginRegistry ($KVERIA_DATA_PATH/plugins/)", () => {
  test("preserves zero-config state on read, installs multiple semvers, and isolates corrupt directories", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const registry = createGlobalPluginRegistry({ env });

    // Zero-config invariant: scanning before any install must not create pluginsDir
    expect(existsSync(registry.getPluginsDir())).toBe(false);
    expect(registry.scanInstalledPlugins()).toEqual({
      installed: [],
      corrupted: [],
    });
    expect(registry.getInstalledPlugin("org.kveria.sample")).toBeUndefined();
    expect(existsSync(registry.getPluginsDir())).toBe(false);

    const v1Pre = packTestPlugin(
      makeManifest({ id: "org.kveria.alpha", version: "1.0.0-rc.1" }),
      [{ path: "dist/plugin.wasm", data: VALID_ADD_WASM }],
    );
    const v1 = packTestPlugin(
      makeManifest({ id: "org.kveria.alpha", version: "1.0.0" }),
      [{ path: "dist/plugin.wasm", data: VALID_ADD_WASM }],
    );
    const v2 = packTestPlugin(
      makeManifest({ id: "org.kveria.alpha", version: "1.2.0" }),
      [{ path: "dist/plugin.wasm", data: VALID_ADD_WASM }],
    );

    await registry.installFromKvpkg({
      bundleBytes: v1Pre.bundleBytes,
      trustLevel: "official",
    });
    await registry.installFromKvpkg({
      bundleBytes: v2.bundleBytes,
      trustLevel: "official",
    });
    await registry.installFromKvpkg({
      bundleBytes: v1.bundleBytes,
      trustLevel: "official",
    });

    const versions = registry.listPluginVersions("org.kveria.alpha");
    expect(versions.map((item) => item.version)).toEqual([
      "1.2.0",
      "1.0.0",
      "1.0.0-rc.1",
    ]);
    expect(registry.getInstalledPlugin("org.kveria.alpha")?.version).toBe(
      "1.2.0",
    );

    // Corrupt directory on disk must be isolated rather than throwing
    const badDir = join(
      registry.getPluginsDir(),
      "org.kveria.corrupt",
      "0.1.0",
    );
    const goodScanDir = registry.getPluginsDir();
    expect(existsSync(goodScanDir)).toBe(true);
    const { mkdirSync } = await import("node:fs");
    mkdirSync(badDir, { recursive: true });
    writeFileSync(join(badDir, ".kvpkg-lock.json"), "{not-json", "utf8");
    writeFileSync(join(badDir, "manifest.json"), "{}", "utf8");

    const scan = registry.scanInstalledPlugins();
    expect(scan.installed.map((item) => item.pluginId)).toEqual([
      "org.kveria.alpha",
    ]);
    expect(scan.corrupted).toHaveLength(1);
    expect(scan.corrupted[0]?.pluginId).toBe("org.kveria.corrupt");

    // Uninstall specific version and reject traversal identifiers
    registry.uninstall("org.kveria.alpha", "1.2.0");
    expect(registry.getInstalledPlugin("org.kveria.alpha")?.version).toBe(
      "1.0.0",
    );
    expect(() => registry.uninstall("../escape")).toThrow();

    registry.uninstall("org.kveria.alpha");
    expect(registry.getInstalledPlugin("org.kveria.alpha")).toBeUndefined();
  });
});

describe("Profile + Vault Policy Intersection & Capability Escalation", () => {
  test("strictly narrows Vault overrides without ever escalating Profile grants or enablement", () => {
    const profilePolicy: ProfilePluginPolicyConfig = {
      profileId: "default",
      globalPluginsEnabled: true,
      plugins: {
        "org.kveria.enabled": {
          enabled: true,
          grants: {
            "vault:read": "allow",
            "vault:write": "prompt",
            "network:outbound": "deny",
          },
          allowedSourceRefIds: ["src-notes", "src-docs"],
        },
        "org.kveria.disabled": {
          enabled: false,
          grants: { "vault:read": "deny" },
        },
      },
    };

    const vaultPolicy: VaultPluginPolicyConfig = {
      vaultId: "vault-work",
      availableSourceRefIds: ["src-notes", "src-readonly", "src-external"],
      sourceRefAccess: {
        "src-notes": "read-write",
        "src-readonly": "read-only",
      },
      overrides: {
        "org.kveria.enabled": {
          enabled: true,
          grants: {
            "vault:read": "prompt", // narrowing allow -> prompt (permitted)
            "vault:write": "allow", // escalation prompt -> allow (MUST CLAMP)
            "network:outbound": "allow", // escalation deny -> allow (MUST CLAMP)
            "pty:spawn": "allow", // undeclared grant (MUST CLAMP to deny)
          },
          allowedSourceRefIds: ["src-notes", "src-external"], // src-external not in Profile (MUST CLAMP)
        },
        "org.kveria.disabled": {
          enabled: true, // escalation false -> true (MUST CLAMP)
          grants: { "vault:read": "allow" },
        },
      },
    };

    const effectiveEnabled = resolveEffectivePluginPolicy(
      profilePolicy,
      vaultPolicy,
      "org.kveria.enabled",
    );
    expect(effectiveEnabled.enabled).toBe(true);
    expect(effectiveEnabled.grants).toEqual({
      "vault:read": "prompt",
      "vault:write": "prompt",
      "network:outbound": "deny",
      "pty:spawn": "deny",
    });
    expect(effectiveEnabled.allowedSourceRefIds).toEqual(["src-notes"]);
    expect(effectiveEnabled.clampedVaultOverrides).toEqual([
      "grant:vault:write",
      "grant:network:outbound",
      "grant:pty:spawn",
      "allowedSourceRefIds:src-external",
    ]);

    const effectiveDisabled = resolveEffectivePluginPolicy(
      profilePolicy,
      vaultPolicy,
      "org.kveria.disabled",
    );
    expect(effectiveDisabled.enabled).toBe(false);
    expect(effectiveDisabled.grants).toEqual({ "vault:read": "deny" });
    expect(effectiveDisabled.clampedVaultOverrides).toContain("enabled");

    // SourceRef confinement & read-only enforcement
    const confinedPolicy = resolveEffectivePluginPolicy(
      {
        profileId: "default",
        globalPluginsEnabled: true,
        plugins: {
          "org.kveria.writer": {
            enabled: true,
            grants: { "vault:read": "allow", "vault:write": "allow" },
            allowedSourceRefIds: ["src-notes", "src-readonly"],
          },
        },
      },
      vaultPolicy,
      "org.kveria.writer",
    );

    expect(() =>
      assertPluginSourceRefAccess(
        confinedPolicy,
        "src-notes",
        "write",
        vaultPolicy,
      ),
    ).not.toThrow();

    expect(() =>
      assertPluginSourceRefAccess(
        confinedPolicy,
        "src-readonly",
        "write",
        vaultPolicy,
      ),
    ).toThrow(PluginHostError);

    expect(() =>
      assertPluginSourceRefAccess(
        confinedPolicy,
        "src-external",
        "read",
        vaultPolicy,
      ),
    ).toThrow(PluginHostError);
  });

  test("detects capability-escalation on upgrade and pauses activation until user consents", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const { factory, handles } = createFakeUtilityFactory();

    const v1Manifest = makeManifest({
      id: "org.kveria.upgrader",
      version: "1.0.0",
      runtime: "js-utility",
      entryPoint: "dist/worker.mjs",
      capabilities: ["vault:read"],
    });
    const v1Packed = packTestPlugin(v1Manifest);

    const manager = trackManager(
      createPluginLifecycleManager({
        env,
        dispatcherOptions: { utilityProcessFactory: factory },
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          plugins: {
            "org.kveria.upgrader": {
              enabled: true,
              grants: { "vault:read": "allow" },
            },
          },
        },
        vaultPolicy: {
          vaultId: "vault-main",
          overrides: {},
        },
      }),
    );

    const initialSnap = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: v1Packed.bundleBytes,
    });
    expect(initialSnap.state).toBe("active");
    expect(handles).toHaveLength(1);
    expect(handles[0]?.terminated).toBe(false);

    // Upgrade to 2.0.0 requesting an escalated capability ("vault:write")
    const v2Manifest = makeManifest({
      id: "org.kveria.upgrader",
      version: "2.0.0",
      runtime: "js-utility",
      entryPoint: "dist/worker.mjs",
      capabilities: ["vault:read", "vault:write"],
    });
    const v2Packed = packTestPlugin(v2Manifest);

    const escalatedSnap = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: v2Packed.bundleBytes,
    });

    // Old v1 runtime must have been hot-torn down immediately
    expect(handles[0]?.terminated).toBe(true);
    expect(handles).toHaveLength(1); // v2 runtime must NOT have started yet

    expect(escalatedSnap.state).toBe("pending-consent");
    expect(escalatedSnap.version).toBe("2.0.0");
    expect(escalatedSnap.pendingConsent?.detected).toBe(true);
    expect(escalatedSnap.pendingConsent?.reason).toBe("capability-escalation");
    expect(escalatedSnap.pendingConsent?.newCapabilities).toEqual([
      "vault:write",
    ]);
    expect(
      escalatedSnap.pendingConsent?.previouslyApprovedCapabilities,
    ).toEqual(["vault:read"]);
    expect(
      escalatedSnap.pendingConsent?.plainLanguageSummary.find(
        (item) => item.capability === "vault:write",
      )?.isNew,
    ).toBe(true);

    // Invoking while pending consent must fail with CAPABILITY_APPROVAL_REQUIRED
    await expectRejectedHostError(
      manager.invokePlugin("org.kveria.upgrader", { method: "ping" }),
      "CAPABILITY_APPROVAL_REQUIRED",
    );

    // Approving consent starts v2 cleanly
    const approvedSnap = await manager.approvePluginConsent(
      "org.kveria.upgrader",
    );
    expect(approvedSnap.state).toBe("active");
    expect(handles).toHaveLength(2);
    const res = await manager.invokePlugin<{ readonly ok: boolean }>(
      "org.kveria.upgrader",
      {
        method: "ping",
        requiredCapabilities: ["vault:write"],
      },
    );
    expect(res.ok).toBe(true);
  });

  test("detectCapabilityEscalation catches escalation even if stale grant entry existed", () => {
    const manifest: PluginHostManifest = {
      id: "org.kveria.stale",
      name: "Stale",
      version: "2.0.0",
      kind: "ingestor",
      runtime: "wasm",
      entryPoint: "dist/plugin.wasm",
      minKveriaVersion: "0.0.1",
      license: "Apache-2.0",
      capabilities: ["vault:read", "network:outbound"],
    };
    const report = detectCapabilityEscalation(manifest, {
      enabled: true,
      grants: { "vault:read": "allow", "network:outbound": "allow" },
      consent: {
        approvedCapabilities: ["vault:read"],
        approvedVersion: "1.0.0",
        consentedAt: "2026-12-14T00:00:00.000Z",
      },
    });
    expect(report.detected).toBe(true);
    expect(report.reason).toBe("capability-escalation");
    expect(report.newCapabilities).toEqual(["network:outbound"]);
  });

  test("handles initial-consent, rejection, and smooth non-escalating minor upgrade without re-prompting", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const { factory, handles } = createFakeUtilityFactory();

    const v1 = packTestPlugin(
      makeManifest({
        id: "org.kveria.consent-flow",
        version: "1.0.0",
        runtime: "js-utility",
        entryPoint: "dist/worker.mjs",
        capabilities: ["vault:read"],
      }),
    );

    const manager = trackManager(
      createPluginLifecycleManager({
        env,
        dispatcherOptions: { utilityProcessFactory: factory },
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          plugins: {
            "org.kveria.consent-flow": {
              enabled: true,
              grants: {}, // Not yet consented
            },
          },
        },
        vaultPolicy: { vaultId: "vault-1", overrides: {} },
      }),
    );

    const initial = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: v1.bundleBytes,
    });
    expect(initial.state).toBe("pending-consent");
    expect(initial.pendingConsent?.reason).toBe("initial-consent");
    expect(initial.pendingConsent?.newCapabilities).toEqual(["vault:read"]);
    expect(handles).toHaveLength(0);

    const approved = await manager.approvePluginConsent(
      "org.kveria.consent-flow",
    );
    expect(approved.state).toBe("active");
    expect(handles).toHaveLength(1);

    // Minor upgrade 1.0.1 with the exact same capabilities activates smoothly
    const v1Patch = packTestPlugin(
      makeManifest({
        id: "org.kveria.consent-flow",
        version: "1.0.1",
        runtime: "js-utility",
        entryPoint: "dist/worker.mjs",
        capabilities: ["vault:read"],
      }),
    );
    const upgraded = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: v1Patch.bundleBytes,
    });
    expect(handles[0]?.terminated).toBe(true);
    expect(upgraded.state).toBe("active");
    expect(upgraded.version).toBe("1.0.1");
    expect(handles).toHaveLength(2);

    // Rejecting consent on another plugin keeps it disabled
    const second = packTestPlugin(
      makeManifest({
        id: "org.kveria.reject-me",
        version: "1.0.0",
        runtime: "js-utility",
        entryPoint: "dist/worker.mjs",
        capabilities: ["vault:read"],
      }),
    );
    await manager.enablePlugin("org.kveria.reject-me", "profile");
    const pendingSecond = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: second.bundleBytes,
    });
    expect(pendingSecond.state).toBe("pending-consent");
    const rejectedSecond = await manager.rejectPluginConsent(
      "org.kveria.reject-me",
    );
    expect(rejectedSecond.state).toBe("disabled");
  });
});

describe("Hot Runtime Teardown, Fault Isolation & 5s Handshake Timeout", () => {
  test("hot-tears down runtimes across Vault switch, disable, revoke, and uninstall without restart", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const { factory, handles } = createFakeUtilityFactory();
    const registry = createGlobalPluginRegistry({ env });

    const pluginA = packTestPlugin(
      makeManifest({
        id: "org.kveria.plugin-a",
        runtime: "js-utility",
        entryPoint: "dist/worker.mjs",
        capabilities: ["vault:read"],
      }),
    );
    const pluginB = packTestPlugin(
      makeManifest({
        id: "org.kveria.plugin-b",
        runtime: "js-utility",
        entryPoint: "dist/worker.mjs",
        capabilities: ["vault:read"],
      }),
    );

    await registry.installFromKvpkg({ bundleBytes: pluginA.bundleBytes });
    await registry.installFromKvpkg({ bundleBytes: pluginB.bundleBytes });

    const manager = trackManager(
      createPluginLifecycleManager({
        registry,
        dispatcherOptions: { utilityProcessFactory: factory },
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          plugins: {
            "org.kveria.plugin-a": {
              enabled: true,
              grants: { "vault:read": "allow" },
            },
            "org.kveria.plugin-b": {
              enabled: true,
              grants: { "vault:read": "allow" },
            },
          },
        },
      }),
    );

    const summaryA = await manager.activateForVault({
      vaultId: "vault-a",
      overrides: {},
    });
    expect(summaryA.activePluginIds).toEqual([
      "org.kveria.plugin-a",
      "org.kveria.plugin-b",
    ]);
    expect(handles).toHaveLength(2);

    // Switch to Vault B where plugin-a is disabled and plugin-b is confined to "src-b"
    const summaryB = await manager.switchVault({
      vaultId: "vault-b",
      overrides: {
        "org.kveria.plugin-a": { enabled: false },
        "org.kveria.plugin-b": { allowedSourceRefIds: ["src-b"] },
      },
    });

    // Both Vault A runtimes were torn down on switch
    expect(handles[0]?.terminated).toBe(true);
    expect(handles[1]?.terminated).toBe(true);
    expect(handles).toHaveLength(3); // Only plugin-b restarted for Vault B

    expect(summaryB.activePluginIds).toEqual(["org.kveria.plugin-b"]);
    expect(summaryB.disabledPluginIds).toEqual(["org.kveria.plugin-a"]);

    // SourceRef confinement enforced on plugin-b in Vault B
    await expectRejectedHostError(
      manager.invokePlugin("org.kveria.plugin-b", {
        method: "readNote",
        sourceRefId: "src-a",
      }),
      "CAPABILITY_DENIED",
      "SOURCE_REF_FORBIDDEN",
    );

    const okRes = await manager.invokePlugin<{ readonly ok: boolean }>(
      "org.kveria.plugin-b",
      {
        method: "readNote",
        sourceRefId: "src-b",
      },
    );
    expect(okRes.ok).toBe(true);

    // Revoking capability immediately tears down plugin-b
    const revokedSnap = await manager.revokeCapability(
      "org.kveria.plugin-b",
      "vault:read",
      "profile",
    );
    expect(handles[2]?.terminated).toBe(true);
    expect(revokedSnap.state).toBe("error");
    expect(revokedSnap.error?.code).toBe("CAPABILITY_DENIED");

    // Re-enable and approve, then hot-disable & uninstall
    await manager.approvePluginConsent("org.kveria.plugin-b");
    expect(handles).toHaveLength(4);
    expect(manager.getPluginStatus("org.kveria.plugin-b")?.state).toBe(
      "active",
    );

    const disabledSnap = await manager.disablePlugin(
      "org.kveria.plugin-b",
      "vault",
    );
    expect(handles[3]?.terminated).toBe(true);
    expect(disabledSnap.state).toBe("disabled");

    await manager.uninstallPlugin("org.kveria.plugin-b");
    expect(manager.getPluginStatus("org.kveria.plugin-b")).toBeUndefined();
    expect(registry.getInstalledPlugin("org.kveria.plugin-b")).toBeUndefined();
  });

  test("defaults startup timeout to 5000ms and isolates startup/handshake timeouts and crashes per plugin", async () => {
    expect(DEFAULT_PLUGIN_STARTUP_TIMEOUT_MS).toBe(5_000);

    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const registry = createGlobalPluginRegistry({ env });

    const { factory, handles } = createFakeUtilityFactory({
      delayByPluginId: new Map([["org.kveria.slow-spawn", 250]]),
      hangHandshakeForPluginIds: new Set(["org.kveria.hung-handshake"]),
      secretLeakOnSpawnForPluginIds: new Set(["org.kveria.secret-crash"]),
    });

    const slowSpawn = packTestPlugin(
      makeManifest({
        id: "org.kveria.slow-spawn",
        runtime: "js-utility",
        entryPoint: "dist/worker.mjs",
        capabilities: ["vault:read"],
      }),
    );
    const hungHandshake = packTestPlugin(
      makeManifest({
        id: "org.kveria.hung-handshake",
        runtime: "js-utility",
        entryPoint: "dist/worker.mjs",
        capabilities: ["vault:read"],
      }),
    );
    const secretCrash = packTestPlugin(
      makeManifest({
        id: "org.kveria.secret-crash",
        runtime: "js-utility",
        entryPoint: "dist/worker.mjs",
        capabilities: ["vault:read"],
      }),
    );
    const healthyWasm = packTestPlugin(
      makeManifest({
        id: "org.kveria.healthy-wasm",
        runtime: "wasm",
        entryPoint: "dist/plugin.wasm",
        capabilities: ["vault:read"],
      }),
      [{ path: "dist/plugin.wasm", data: VALID_ADD_WASM }],
    );

    await registry.installFromKvpkg({ bundleBytes: slowSpawn.bundleBytes });
    await registry.installFromKvpkg({ bundleBytes: hungHandshake.bundleBytes });
    await registry.installFromKvpkg({ bundleBytes: secretCrash.bundleBytes });
    await registry.installFromKvpkg({ bundleBytes: healthyWasm.bundleBytes });

    const manager = trackManager(
      createPluginLifecycleManager({
        registry,
        dispatcherOptions: { utilityProcessFactory: factory },
        startupTimeoutMs: 60, // injectable 5000ms timeout for fast deterministic tests
        runtimeBindings: {
          "org.kveria.hung-handshake": {
            handshakeMethod: "handshake",
          },
        },
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          plugins: {
            "org.kveria.slow-spawn": {
              enabled: true,
              grants: { "vault:read": "allow" },
            },
            "org.kveria.hung-handshake": {
              enabled: true,
              grants: { "vault:read": "allow" },
            },
            "org.kveria.secret-crash": {
              enabled: true,
              grants: { "vault:read": "allow" },
            },
            "org.kveria.healthy-wasm": {
              enabled: true,
              grants: { "vault:read": "allow" },
            },
          },
        },
      }),
    );

    // Workbench activation MUST NOT throw even though 3 of 4 plugins fail!
    const summary = await manager.activateForVault({
      vaultId: "vault-1",
      overrides: {},
    });

    expect(summary.activePluginIds).toEqual(["org.kveria.healthy-wasm"]);
    expect(summary.erroredPluginIds).toEqual([
      "org.kveria.hung-handshake",
      "org.kveria.secret-crash",
      "org.kveria.slow-spawn",
    ]);

    const slowSnap = manager.getPluginStatus("org.kveria.slow-spawn");
    expect(slowSnap?.state).toBe("error");
    expect(slowSnap?.error?.code).toBe("RUNTIME_TIMEOUT");
    expect(slowSnap?.error?.retryable).toBe(true);

    const hungSnap = manager.getPluginStatus("org.kveria.hung-handshake");
    expect(hungSnap?.state).toBe("error");
    expect(hungSnap?.error?.code).toBe("RUNTIME_TIMEOUT");

    const crashSnap = manager.getPluginStatus("org.kveria.secret-crash");
    expect(crashSnap?.state).toBe("error");
    expect(crashSnap?.error?.code).toBe("RUNTIME_CRASHED");
    expect(crashSnap?.error?.message).not.toContain(TEST_BEARER_VALUE);
    expect(crashSnap?.error?.message).not.toContain(TEST_KEY_VALUE);
    expect(crashSnap?.error?.message).toContain("[REDACTED]");

    // Healthy sibling WASM plugin remains completely functional
    const sum = await manager.invokePlugin<number>("org.kveria.healthy-wasm", {
      method: "add",
      params: { args: [20, 22] },
    });
    expect(sum).toBe(42);

    // Wait past slow-spawn's 250ms delay and verify late-resolving handle was terminated cleanly
    await new Promise((resolve) => setTimeout(resolve, 240));
    for (const handle of handles) {
      expect(handle.terminated).toBe(true);
    }
  });

  test("isolates SidecarRuntime startup timeout and kills spawned process cleanly", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const registry = createGlobalPluginRegistry({ env });

    const sidecarPacked = packTestPlugin(
      makeManifest({
        id: "org.kveria.slow-sidecar",
        runtime: "sidecar",
        entryPoint: "bin/sidecar.mjs",
        capabilities: ["process:spawn"],
      }),
      [
        {
          path: "bin/sidecar.mjs",
          mode: 0o755,
          data: new TextEncoder().encode(
            `#!/usr/bin/env node\nsetInterval(() => {}, 1000);\n`,
          ),
        },
      ],
    );

    const installed = await registry.installFromKvpkg({
      bundleBytes: sidecarPacked.bundleBytes,
    });
    chmodSync(join(installed.installDir, "bin/sidecar.mjs"), 0o755);

    const manager = trackManager(
      createPluginLifecycleManager({
        registry,
        startupTimeoutMs: 50,
        runtimeBindings: {
          "org.kveria.slow-sidecar": {
            handshakeMethod: "initialize",
          },
        },
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          plugins: {
            "org.kveria.slow-sidecar": {
              enabled: true,
              grants: { "process:spawn": "allow" },
            },
          },
        },
      }),
    );

    const summary = await manager.activateForVault({
      vaultId: "vault-sidecar",
      overrides: {},
    });

    expect(summary.erroredPluginIds).toEqual(["org.kveria.slow-sidecar"]);
    const snap = manager.getPluginStatus("org.kveria.slow-sidecar");
    expect(snap?.state).toBe("error");
    expect(snap?.error?.code).toBe("RUNTIME_TIMEOUT");
    expect(snap?.runtimeHealth).toBe("unregistered");
  });
});

describe("Strict Offline Activation Enforcement", () => {
  test("rejects tampered files, missing CHECKSUMS.sha256, and pinned hash mismatches offline", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const registry = createGlobalPluginRegistry({ env });

    const tamperedManifest = makeManifest({
      id: "org.kveria.tampered",
      runtime: "wasm",
      entryPoint: "dist/plugin.wasm",
      capabilities: ["vault:read"],
    });
    const pinnedManifest = makeManifest({
      id: "org.kveria.pinned",
      runtime: "wasm",
      entryPoint: "dist/plugin.wasm",
      capabilities: ["vault:read"],
    });

    const tamperedPacked = packTestPlugin(tamperedManifest, [
      { path: "dist/plugin.wasm", data: VALID_ADD_WASM },
    ]);
    const pinnedPacked = packTestPlugin(pinnedManifest, [
      { path: "dist/plugin.wasm", data: VALID_ADD_WASM },
    ]);

    const installedTampered = await registry.installFromKvpkg({
      bundleBytes: tamperedPacked.bundleBytes,
    });
    const installedPinned = await registry.installFromKvpkg({
      bundleBytes: pinnedPacked.bundleBytes,
    });

    // Verify valid offline check passes first
    expect(
      verifyInstalledPluginOffline(installedPinned.installDir, {
        expectedBundleSha256: pinnedPacked.bundleSha256,
        expectedManifestSha256: pinnedPacked.manifestSha256,
        bundleBytes: pinnedPacked.bundleBytes,
      }).valid,
    ).toBe(true);

    // Tamper the installed WASM payload on disk
    writeFileSync(
      join(installedTampered.installDir, "dist/plugin.wasm"),
      new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x99, 0x99]),
    );

    const manager = trackManager(
      createPluginLifecycleManager({
        registry,
        offlineMode: true,
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          plugins: {
            "org.kveria.tampered": {
              enabled: true,
              grants: { "vault:read": "allow" },
            },
            "org.kveria.pinned": {
              enabled: true,
              grants: { "vault:read": "allow" },
              pinnedBundleSha256: "0".repeat(64), // wrong pin
            },
          },
        },
      }),
    );

    const summary = await manager.activateForVault({
      vaultId: "vault-offline",
      overrides: {},
    });

    expect(summary.activePluginIds).toEqual([]);
    expect(summary.erroredPluginIds).toEqual([
      "org.kveria.pinned",
      "org.kveria.tampered",
    ]);
    expect(manager.getPluginStatus("org.kveria.tampered")?.error?.code).toBe(
      "CHECKSUM_MISMATCH",
    );
    expect(manager.getPluginStatus("org.kveria.pinned")?.error?.code).toBe(
      "BUNDLE_HASH_MISMATCH",
    );

    // Missing CHECKSUMS.sha256 fails offline verification cleanly
    rmSync(installedTampered.checksumsFilePath);
    const missingChecksums = verifyInstalledPluginOffline(
      installedTampered.installDir,
    );
    expect(missingChecksums.valid).toBe(false);
    expect(missingChecksums.errorCode).toBe("CHECKSUM_MISMATCH");

    // Verify SHA-256 digest mismatch on local bundleBytes
    const wrongBundle = new Uint8Array([1, 2, 3, 4]);
    const bundleMismatch = verifyInstalledPluginOffline(
      installedPinned.installDir,
      {
        bundleBytes: wrongBundle,
      },
    );
    expect(bundleMismatch.valid).toBe(false);
    expect(bundleMismatch.errorCode).toBe("BUNDLE_HASH_MISMATCH");
    expect(
      createHash("sha256")
        .update(readFileSync(installedPinned.manifestPath))
        .digest("hex"),
    ).toBe(pinnedPacked.manifestSha256);
  });

  test("authenticates CHECKSUMS.sha256 via lockfile metadata and rejects rewritten payloads, unlisted files, and missing manifest coverage", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const registry = createGlobalPluginRegistry({ env });

    const manifest = makeManifest({
      id: "org.kveria.lock-authenticated",
      runtime: "wasm",
      entryPoint: "dist/plugin.wasm",
      capabilities: ["vault:read"],
    });
    const packed = packTestPlugin(manifest, [
      { path: "dist/plugin.wasm", data: VALID_ADD_WASM },
    ]);
    const installed = await registry.installFromKvpkg({
      bundleBytes: packed.bundleBytes,
    });

    // Valid installations verify cleanly and persist the CHECKSUMS digest.
    const validResult = verifyInstalledPluginOffline(installed.installDir);
    expect(validResult.valid).toBe(true);
    expect(validResult.verifiedFileCount).toBe(2);
    const initialLock = JSON.parse(
      readFileSync(installed.lockFilePath, "utf8"),
    ) as Record<string, unknown>;
    expect(typeof initialLock.checksumsSha256).toBe("string");
    expect(initialLock.checksumsSha256).toMatch(/^[0-9a-f]{64}$/);

    // Modify payload and rewrite CHECKSUMS.sha256 to match consistently.
    const tamperedPayload = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0xde, 0xad,
    ]);
    writeFileSync(
      join(installed.installDir, "dist", "plugin.wasm"),
      tamperedPayload,
    );
    const manifestDigest = createHash("sha256")
      .update(readFileSync(installed.manifestPath))
      .digest("hex");
    const payloadDigest = createHash("sha256")
      .update(tamperedPayload)
      .digest("hex");
    writeFileSync(
      installed.checksumsFilePath,
      `${payloadDigest}  dist/plugin.wasm\n${manifestDigest}  manifest.json\n`,
      "utf8",
    );
    const rewrittenResult = verifyInstalledPluginOffline(installed.installDir);
    expect(rewrittenResult.valid).toBe(false);
    expect(rewrittenResult.errorCode).toBe("CHECKSUM_MISMATCH");

    // Reinstall cleanly and add an unlisted file to the install directory.
    const reinstalled = await registry.installFromKvpkg({
      bundleBytes: packed.bundleBytes,
      overwrite: true,
    });
    expect(verifyInstalledPluginOffline(reinstalled.installDir).valid).toBe(
      true,
    );
    const extraFilePath = join(reinstalled.installDir, "dist", "unlisted.js");
    writeFileSync(extraFilePath, "export const extra = true;\n", "utf8");
    const extraResult = verifyInstalledPluginOffline(reinstalled.installDir);
    expect(extraResult.valid).toBe(false);
    expect(extraResult.errorCode).toBe("CHECKSUM_MISMATCH");

    // Remove the unlisted file but drop manifest.json coverage from CHECKSUMS
    // while matching the lockfile digest to isolate manifest coverage checks.
    rmSync(extraFilePath);
    const payloadOnlyDigest = createHash("sha256")
      .update(readFileSync(join(reinstalled.installDir, "dist", "plugin.wasm")))
      .digest("hex");
    const payloadOnlyChecksums = `${payloadOnlyDigest}  dist/plugin.wasm\n`;
    writeFileSync(reinstalled.checksumsFilePath, payloadOnlyChecksums, "utf8");
    const updatedLock = JSON.parse(
      readFileSync(reinstalled.lockFilePath, "utf8"),
    ) as Record<string, unknown>;
    updatedLock.checksumsSha256 = createHash("sha256")
      .update(payloadOnlyChecksums)
      .digest("hex");
    writeFileSync(
      reinstalled.lockFilePath,
      `${JSON.stringify(updatedLock, null, 2)}\n`,
      "utf8",
    );
    const missingManifestResult = verifyInstalledPluginOffline(
      reinstalled.installDir,
    );
    expect(missingManifestResult.valid).toBe(false);
    expect(missingManifestResult.errorCode).toBe("CHECKSUM_MISMATCH");
  });

  test("blocks silent network fetches during plugin activation and in offline mode", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const registry = createGlobalPluginRegistry({ env });

    const remotePacked = packTestPlugin(
      makeManifest({
        id: "org.kveria.remote-connector",
        kind: "provider",
        runtime: "remote",
        entryPoint: "remote/entry.json",
        capabilities: ["network:outbound", "llm:complete"],
        networkAllow: ["api.example.com"],
      }),
    );
    await registry.installFromKvpkg({ bundleBytes: remotePacked.bundleBytes });

    let networkCalls = 0;
    const spiedFetchFor: HostScopedFetchFn = () => {
      networkCalls += 1;
      return Promise.resolve(new Response("remote-ok", { status: 200 }));
    };

    // Case 1: Attempting a fetch during activation handshake is forbidden even if offlineMode is false!
    const activationGuardManager = trackManager(
      createPluginLifecycleManager({
        registry,
        offlineMode: false,
        runtimeBindings: {
          "org.kveria.remote-connector": {
            credentials: { keyRef: "secret:ref", profileId: "default" },
            fetchFor: spiedFetchFor,
            handshakeMethod: "fetchRemoteConfig",
            handshakeParams: { url: "https://api.example.com/bootstrap" },
          },
        },
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          plugins: {
            "org.kveria.remote-connector": {
              enabled: true,
              grants: {
                "network:outbound": "allow",
                "llm:complete": "allow",
              },
            },
          },
        },
      }),
    );

    const activationSummary = await activationGuardManager.activateForVault({
      vaultId: "vault-1",
      overrides: {},
    });
    expect(networkCalls).toBe(0);
    expect(activationSummary.erroredPluginIds).toEqual([
      "org.kveria.remote-connector",
    ]);
    expect(
      activationGuardManager.getPluginStatus("org.kveria.remote-connector")
        ?.error?.code,
    ).toBe("NETWORK_NOT_ALLOWED");
    expect(
      activationGuardManager.getPluginStatus("org.kveria.remote-connector")
        ?.error?.reasonCode,
    ).toBe("ACTIVATION_NETWORK_FORBIDDEN");

    // Case 2: Strict offline mode allows local registration without network, and blocks runtime fetches
    const offlineManager = trackManager(
      createPluginLifecycleManager({
        registry,
        offlineMode: true,
        runtimeBindings: {
          "org.kveria.remote-connector": {
            credentials: { keyRef: "secret:ref", profileId: "default" },
            fetchFor: spiedFetchFor,
          },
        },
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          plugins: {
            "org.kveria.remote-connector": {
              enabled: true,
              grants: {
                "network:outbound": "allow",
                "llm:complete": "allow",
              },
            },
          },
        },
      }),
    );

    const offlineSummary = await offlineManager.activateForVault({
      vaultId: "vault-1",
      overrides: {},
    });
    expect(offlineSummary.activePluginIds).toEqual([
      "org.kveria.remote-connector",
    ]);
    expect(networkCalls).toBe(0);

    await expectRejectedHostError(
      offlineManager.invokePlugin("org.kveria.remote-connector", {
        method: "complete",
        params: { url: "https://api.example.com/v1/chat" },
      }),
      "NETWORK_NOT_ALLOWED",
      "OFFLINE_MODE_BLOCKED",
    );
    expect(networkCalls).toBe(0);

    // Case 3: Online mode allows post-activation invocation through host-scoped fetchFor
    const onlineManager = trackManager(
      createPluginLifecycleManager({
        registry,
        offlineMode: false,
        runtimeBindings: {
          "org.kveria.remote-connector": {
            credentials: { keyRef: "secret:ref", profileId: "default" },
            fetchFor: spiedFetchFor,
          },
        },
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          plugins: {
            "org.kveria.remote-connector": {
              enabled: true,
              grants: {
                "network:outbound": "allow",
                "llm:complete": "allow",
              },
            },
          },
        },
      }),
    );

    await onlineManager.activateForVault({ vaultId: "vault-1", overrides: {} });
    expect(networkCalls).toBe(0);
    const response = await onlineManager.invokePlugin<{
      readonly status: number;
      readonly body: string;
    }>("org.kveria.remote-connector", {
      method: "complete",
      params: { url: "https://api.example.com/v1/chat" },
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe("remote-ok");
    expect(networkCalls).toBe(1);

    // Case 4: Profile.airGapped: true enforces offline mode even if offlineMode option is false
    const airGappedSummary = await onlineManager.updateProfilePolicy({
      ...onlineManager.getProfilePolicy(),
      airGapped: true,
    });
    expect(airGappedSummary.activePluginIds).toEqual([
      "org.kveria.remote-connector",
    ]);
    await expectRejectedHostError(
      onlineManager.invokePlugin("org.kveria.remote-connector", {
        method: "complete",
        params: { url: "https://api.example.com/v1/chat" },
      }),
      "NETWORK_NOT_ALLOWED",
      "OFFLINE_MODE_BLOCKED",
    );
    expect(networkCalls).toBe(1);
  });

  test("isolates onHandshake timeout and recovers cleanly via retryPlugin", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const registry = createGlobalPluginRegistry({ env });

    const wasmPacked = packTestPlugin(
      makeManifest({
        id: "org.kveria.retryable",
        runtime: "wasm",
        entryPoint: "dist/plugin.wasm",
        capabilities: ["vault:read"],
      }),
      [{ path: "dist/plugin.wasm", data: VALID_ADD_WASM }],
    );
    await registry.installFromKvpkg({ bundleBytes: wasmPacked.bundleBytes });

    let shouldHang = true;
    const manager = trackManager(
      createPluginLifecycleManager({
        registry,
        startupTimeoutMs: 50,
        onHandshake: () => {
          if (shouldHang) {
            return new Promise<void>(() => {
              // Never resolves on first attempt
            });
          }
          return Promise.resolve();
        },
        profilePolicy: {
          profileId: "default",
          globalPluginsEnabled: true,
          plugins: {
            "org.kveria.retryable": {
              enabled: true,
              grants: { "vault:read": "allow" },
            },
          },
        },
      }),
    );

    const failed = await manager.activateForVault({
      vaultId: "vault-retry",
      overrides: {},
    });
    expect(failed.erroredPluginIds).toEqual(["org.kveria.retryable"]);
    expect(manager.getPluginStatus("org.kveria.retryable")?.error?.code).toBe(
      "RUNTIME_TIMEOUT",
    );

    shouldHang = false;
    const recovered = await manager.retryPlugin("org.kveria.retryable");
    expect(recovered.state).toBe("active");
    expect(recovered.error).toBeUndefined();
    const sum = await manager.invokePlugin<number>("org.kveria.retryable", {
      method: "add",
      params: { args: [5, 7] },
    });
    expect(sum).toBe(12);
  });
});
