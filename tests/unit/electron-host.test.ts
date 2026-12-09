import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createQuickstartVaultManifest,
  openKvcsVaultLedger,
  openVaultDatabase,
  packKvpkgFromEntries,
  resolveVaultStoragePaths,
  SIDECAR_KVPKG_MAX_BYTES,
} from "@kveria/core";
import { validatePluginManifest } from "@kveria/plugin-sdk";
import {
  assertSandboxWebPreferences,
  createKveriaMainHost,
  createKveriaPreloadApi,
  createXdgPersistenceStore,
  DEFAULT_DESKTOP_CSP,
  ELECTRON_SANDBOX_WEB_PREFERENCES,
  exposeKveriaPreloadBridge,
  IPC_CHANNELS,
  IpcProtocolError,
  launchElectronApp,
  parseJsoncContent,
  registerIpcHandlers,
  writeFileAtomicallyWithBackup,
  type ContextBridgeLike,
  type ElectronModuleLike,
  type IpcErrorCode,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
  type KveriaPreloadApi,
} from "../../apps/desktop/electron/index.ts";

const TEXT_ENCODER = new TextEncoder();
const createdTempDirs: string[] = [];

function makeTempDir(prefix = "kveria-electron-test-"): string {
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
  readonly handlers: Map<string, IpcMainInvokeHandler>;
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
  return { ipcMain, ipcRenderer, handlers };
}

async function expectProtocolError(
  promise: Promise<unknown>,
  expectedCode: IpcErrorCode,
): Promise<void> {
  try {
    await promise;
    throw new Error(`Expected IpcProtocolError(${expectedCode}) to be thrown.`);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(IpcProtocolError);
    if (error instanceof IpcProtocolError) {
      expect(error.code).toBe(expectedCode);
    }
  }
}

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Electron Security & Sandbox Enforcement", () => {
  test("accepts baseline ELECTRON_SANDBOX_WEB_PREFERENCES and optional preload", () => {
    expect(() =>
      assertSandboxWebPreferences(ELECTRON_SANDBOX_WEB_PREFERENCES),
    ).not.toThrow();
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        preload: "/app/preload.js",
      }),
    ).not.toThrow();
  });

  test("throws when any sandbox webPreference flag is weakened", () => {
    expect(() => assertSandboxWebPreferences(null)).toThrow();
    expect(() => assertSandboxWebPreferences([])).toThrow();
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        contextIsolation: false,
      }),
    ).toThrow(/contextIsolation/);
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        sandbox: false,
      }),
    ).toThrow(/sandbox/);
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        nodeIntegration: true,
      }),
    ).toThrow(/nodeIntegration/);
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        webSecurity: false,
      }),
    ).toThrow(/webSecurity/);
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        allowRunningInsecureContent: true,
      }),
    ).toThrow(/allowRunningInsecureContent/);
    expect(() =>
      assertSandboxWebPreferences({
        ...ELECTRON_SANDBOX_WEB_PREFERENCES,
        nodeIntegrationInWorker: true,
      }),
    ).toThrow(/nodeIntegrationInWorker/);
  });

  test("DEFAULT_DESKTOP_CSP blocks unsafe-inline scripts, object embeds, and base-uri hijacks", () => {
    expect(DEFAULT_DESKTOP_CSP).not.toContain("'unsafe-inline'");
    expect(DEFAULT_DESKTOP_CSP).not.toContain("'unsafe-eval'");
    expect(DEFAULT_DESKTOP_CSP).toContain("script-src 'self'");
    expect(DEFAULT_DESKTOP_CSP).toContain("object-src 'none'");
    expect(DEFAULT_DESKTOP_CSP).toContain("base-uri 'none'");
  });
});

describe("Atomic XDG Store & JSONC Persistence", () => {
  test("resolvePaths and isFirstLaunch never create $KVERIA_CONFIG_PATH prior to onboarding", () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const store = createXdgPersistenceStore(env);

    const paths = store.resolvePaths();
    expect(paths.configHome).toBe(env.KVERIA_CONFIG_PATH);
    expect(paths.defaultVaultsDir).toBe(env.KVERIA_VAULT_PATH);
    expect(store.isFirstLaunch()).toBe(true);
    expect(existsSync(paths.configHome)).toBe(false);
    expect(existsSync(paths.defaultVaultsDir)).toBe(false);
    expect(existsSync(paths.dataHome)).toBe(false);
  });

  test("writeFileAtomicallyWithBackup preserves .bak on overwrite with zero .tmp-* leftovers", () => {
    const tempDir = makeTempDir();
    const targetFile = join(tempDir, "nested", "manifest.vault.jsonc");

    writeFileAtomicallyWithBackup(targetFile, '{"version":1}\n');
    expect(readFileSync(targetFile, "utf8")).toBe('{"version":1}\n');
    expect(existsSync(`${targetFile}.bak`)).toBe(false);

    writeFileAtomicallyWithBackup(targetFile, '{"version":2}\n');
    expect(readFileSync(targetFile, "utf8")).toBe('{"version":2}\n');
    expect(readFileSync(`${targetFile}.bak`, "utf8")).toBe('{"version":1}\n');

    const entries = readdirSync(join(tempDir, "nested"));
    expect(entries.some((name) => name.includes(".tmp-"))).toBe(false);
  });

  test("parseJsoncContent strips comments and trailing commas while preserving URLs inside strings", () => {
    const raw = `
      // Leading Vault comment
      {
        "url": "https://example.com/path//not-a-comment",
        "blockText": "/* keep inside string */",
        /* Block comment
           across lines */
        "items": [1, 2,],
      }
    `;
    const parsed = parseJsoncContent(raw) as {
      url: string;
      blockText: string;
      items: number[];
    };
    expect(parsed.url).toBe("https://example.com/path//not-a-comment");
    expect(parsed.blockText).toBe("/* keep inside string */");
    expect(parsed.items).toEqual([1, 2]);
  });
});

describe("Preload Bridge & Main IPC Host Integration", () => {
  test("round-trips all 9 IPC channels through frozen preload API", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-09T12:00:00.000Z",
    });

    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);

    let exposedKey = "";
    let exposedApi: KveriaPreloadApi | undefined;
    const contextBridge: ContextBridgeLike = {
      exposeInMainWorld(apiKey, api) {
        exposedKey = apiKey;
        exposedApi = api as KveriaPreloadApi;
      },
    };

    const api = exposeKveriaPreloadBridge(contextBridge, ipcRenderer);
    expect(exposedKey).toBe("kveria");
    expect(exposedApi).toBe(api);

    // 1. Preload isolation: frozen object with strict typed IPC methods and zero Node/Electron globals.
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.keys(api).sort()).toEqual([
      "closePty",
      "completeOnboarding",
      "createQuickstartVault",
      "installLocalPlugin",
      "onPtyData",
      "onPtyExit",
      "openPty",
      "openVault",
      "queryQcce",
      "reconcileVault",
      "relocateVaultSource",
      "resizePty",
      "resolvePaths",
      "runDoctor",
      "writePty",
    ]);
    const rawApiRecord = api as unknown as Record<string, unknown>;
    expect(rawApiRecord.ipcRenderer).toBeUndefined();
    expect(rawApiRecord.fs).toBeUndefined();
    expect(rawApiRecord.child_process).toBeUndefined();
    expect(rawApiRecord.require).toBeUndefined();
    expect(rawApiRecord.process).toBeUndefined();

    // 2. kveria:paths:resolve before onboarding does not mutate filesystem.
    const initialPaths = await api.resolvePaths();
    expect(initialPaths.isFirstLaunch).toBe(true);
    expect(existsSync(initialPaths.paths.configHome)).toBe(false);

    // 3. kveria:onboarding:complete writes profile, keybindings, and permissions.
    const onboarding = await api.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: false,
      createdAt: "2026-12-09T12:00:00.000Z",
    });
    expect(onboarding.profile.id).toBe("default");
    expect(onboarding.profile.locale).toBe("en");
    expect(onboarding.profile.theme).toBe("dark");
    expect(onboarding.quickstartVault).toBeNull();
    expect(existsSync(onboarding.profileFile)).toBe(true);
    expect(existsSync(onboarding.keybindingsFile)).toBe(true);
    expect(existsSync(onboarding.permissionsFile)).toBe(true);

    const postOnboardingPaths = await api.resolvePaths();
    expect(postOnboardingPaths.isFirstLaunch).toBe(false);

    // 4. kveria:vault:createQuickstart & kveria:vault:open
    const createdVault = await api.createQuickstartVault({
      name: "Quickstart Vault",
      rootUri: "$KVERIA_VAULT_PATH/quickstart",
      createdAt: "2026-12-09T12:00:00.000Z",
    });
    expect(createdVault.manifest.id).toBe("quickstart-vault");
    expect(existsSync(createdVault.manifestPath)).toBe(true);
    expect(host.activeVaultManifest?.id).toBe("quickstart-vault");

    const openedVault = await api.openVault({
      vaultIdOrPath: "quickstart-vault",
    });
    expect(openedVault.manifest.id).toBe("quickstart-vault");

    // 5. Write markdown note into $KVERIA_VAULT_PATH/quickstart and run kveria:vault:reconcile.
    const notesDir = join(initialPaths.paths.defaultVaultsDir, "quickstart");
    mkdirSync(notesDir, { recursive: true });
    const noteText =
      "# Quantum Ledger\n\nKveria grounds every assertion via exact SHA-256 character spans.\n";
    writeFileSync(join(notesDir, "quantum-ledger.md"), noteText, "utf8");

    const reconcileResult = await api.reconcileVault({
      vaultId: "quickstart-vault",
    });
    expect(reconcileResult.vaultId).toBe("quickstart-vault");
    expect(reconcileResult.summary.addedCount).toBe(1);
    expect(reconcileResult.summary.kvcsCommitsAppended).toBe(1);
    const addedDocId = reconcileResult.changes[0]?.docId;
    expect(addedDocId).toBeDefined();

    // Also insert a grounded KVCS assertion for that docId to verify full QCCE card retrieval.
    const storagePaths = resolveVaultStoragePaths("quickstart-vault", env);
    const db = await openVaultDatabase({ filename: storagePaths.databaseFile });
    const ledger = await openKvcsVaultLedger({
      repoId: "quickstart-vault",
      database: db,
      nowIso: () => "2026-12-09T12:00:00.000Z",
    });
    try {
      const quote = "Quantum Ledger";
      const charStart = noteText.indexOf(quote);
      const charEnd = charStart + quote.length;
      ledger.appendCommit({
        ops: [
          {
            op_id: "op:ent:kveria",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:kveria",
            payload: { entity_id: "ent:kveria", entity_type: "system" },
            op_order: 0,
          },
          {
            op_id: "op:name:kveria",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:kveria",
            payload: {
              name_id: "name:kveria",
              entity_id: "ent:kveria",
              display_text: "Quantum Ledger",
              name_kind: "canonical",
            },
            evidence: {
              doc_id: addedDocId!,
              char_start: charStart,
              char_end: charEnd,
              quote,
              quote_sha256: ledger.core.sha256Hex(quote),
            },
            op_order: 1,
          },
          {
            op_id: "op:assert:kveria",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "ast:kveria-grounds",
            payload: {
              assertion_id: "ast:kveria-grounds",
              subject_id: "ent:kveria",
              predicate: "documents",
              object_ref: "SHA-256",
              epistemic_status: "asserted",
            },
            evidence: {
              doc_id: addedDocId!,
              char_start: charStart,
              char_end: charEnd,
              quote,
              quote_sha256: ledger.core.sha256Hex(quote),
            },
            op_order: 2,
          },
        ],
      });
    } finally {
      ledger.close();
      db.close();
    }

    // 6. kveria:qcce:query
    const qcceResponse = await api.queryQcce({
      vaultId: "quickstart-vault",
      question: "Quantum Ledger",
      maxCards: 4,
    });
    expect(qcceResponse.vaultId).toBe("quickstart-vault");
    expect(qcceResponse.ftsHits.length).toBeGreaterThanOrEqual(1);
    expect(qcceResponse.qcce.ftsMatchedDocIds).toContain(addedDocId!);
    expect(qcceResponse.qcce.cards.length).toBe(1);
    expect(qcceResponse.qcce.cards[0]?.quote).toBe("Quantum Ledger");

    // 7. kveria:doctor:run
    const doctorResponse = await api.runDoctor({
      vaultId: "quickstart-vault",
      checkHorizons: true,
      checkCharCutoffs: true,
    });
    expect(doctorResponse.ok).toBe(true);
    expect(doctorResponse.sqliteIntegrity.ok).toBe(true);
    expect(doctorResponse.kvcsDoctor.ok).toBe(true);

    // 8. kveria:vault:relocateSource preserves .bak backup of previous manifest.
    const nextNotesDir = join(tempDir, "relocated-notes");
    mkdirSync(nextNotesDir, { recursive: true });
    const relocated = await api.relocateVaultSource({
      vaultIdOrPath: "quickstart-vault",
      sourceRefId: "primary-notes",
      nextRootUri: nextNotesDir,
    });
    expect(relocated.manifest.sources[0]?.rootUri).toBe(nextNotesDir);
    expect(existsSync(relocated.backupPath)).toBe(true);
    const backupManifest = JSON.parse(
      readFileSync(relocated.backupPath, "utf8"),
    ) as { sources: Array<{ rootUri: string }> };
    expect(backupManifest.sources[0]?.rootUri).toBe(
      "$KVERIA_VAULT_PATH/quickstart",
    );

    // 9. kveria:plugin:installLocal packs and installs a real .kvpkg bundle.
    const pluginManifestJson = JSON.stringify({
      id: "org.kveria.test-plugin",
      name: "Test Desktop Plugin",
      version: "0.1.0",
      kind: "ingestor",
      runtime: "js-utility",
      entryPoint: "dist/index.js",
      minKveriaVersion: "0.0.1",
      license: "Apache-2.0",
      capabilities: ["vault:read"],
    });
    const packed = packKvpkgFromEntries(
      [
        {
          path: "manifest.json",
          data: TEXT_ENCODER.encode(pluginManifestJson),
        },
        {
          path: "dist/index.js",
          data: TEXT_ENCODER.encode("export const pluginReady = true;\n"),
        },
      ],
      { validateManifest: validatePluginManifest },
    );

    const bundleFile = join(tempDir, "test-plugin.kvpkg");
    writeFileSync(bundleFile, packed.bundleBytes);

    const installed = await api.installLocalPlugin({
      bundlePath: bundleFile,
      expectedBundleSha256: packed.bundleSha256,
    });
    expect(installed.lockRecord.id).toBe("org.kveria.test-plugin");
    expect(installed.lockRecord.version).toBe("0.1.0");
    expect(installed.lockRecord.bundleSha256).toBe(packed.bundleSha256);
    expect(existsSync(installed.lockFilePath)).toBe(true);
    expect(existsSync(join(installed.installDir, "dist", "index.js"))).toBe(
      true,
    );

    unregister();
  });

  test("rejects malformed payloads, prototype pollution, vault scope violations, and corrupt bundles without staging leftovers", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({ env });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    // Prototype pollution payloads via JSON.parse("__proto__") and literal __proto__ mutation.
    const pollutedJsonPayload = JSON.parse(
      '{"__proto__":{"polluted":true},"vaultId":"quickstart-vault","question":"hello"}',
    ) as unknown;
    await expectProtocolError(
      ipcRenderer.invoke(IPC_CHANNELS.qcceQuery, pollutedJsonPayload),
      "PROTOTYPE_POLLUTION_REJECTED",
    );

    await expectProtocolError(
      ipcRenderer.invoke(IPC_CHANNELS.pathsResolve, {
        constructor: { prototype: { pwned: true } },
      }),
      "PROTOTYPE_POLLUTION_REJECTED",
    );

    const literalProtoMutated = { ["__proto__"]: { polluted: true } };
    await expectProtocolError(
      ipcRenderer.invoke(IPC_CHANNELS.vaultOpen, literalProtoMutated),
      "PROTOTYPE_POLLUTION_REJECTED",
    );

    // Schema validation failures across channels.
    await expectProtocolError(
      api.queryQcce({
        vaultId: "quickstart-vault",
        question: "   ",
      }),
      "INVALID_PAYLOAD",
    );

    await expectProtocolError(
      api.queryQcce({
        vaultId: "quickstart-vault",
        question: "valid",
        maxRevealOrdinal: -1,
      }),
      "INVALID_PAYLOAD",
    );

    await expectProtocolError(
      api.queryQcce({
        vaultId: "quickstart-vault",
        question: "valid",
        maxCards: 0,
      }),
      "INVALID_PAYLOAD",
    );

    await expectProtocolError(
      api.reconcileVault({ vaultId: "../escape" }),
      "INVALID_IDENTIFIER",
    );

    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: join(tempDir, "not-kvpkg.zip") }),
      "INVALID_PAYLOAD",
    );

    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: `${tempDir}/evil.kvpkg\0` }),
      "INVALID_PAYLOAD",
    );

    // VAULT_NOT_FOUND when no active vault is open and vault manifest is missing.
    await expectProtocolError(
      api.reconcileVault({ vaultId: "missing-vault" }),
      "VAULT_NOT_FOUND",
    );

    // Create two vaults, open vault-a, and verify vault-b triggers VAULT_SCOPE_VIOLATION.
    const vaultB = createQuickstartVaultManifest(
      "Vault Beta",
      join(tempDir, "beta-notes"),
      "2026-12-09T12:00:00.000Z",
    );
    host.store.saveVaultManifest(vaultB);

    await api.createQuickstartVault({
      name: "Vault Alpha",
      rootUri: join(tempDir, "alpha-notes"),
      createdAt: "2026-12-09T12:00:00.000Z",
    });
    expect(host.activeVaultManifest?.id).toBe("vault-alpha");

    await expectProtocolError(
      api.reconcileVault({ vaultId: "vault-beta" }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.queryQcce({ vaultId: "vault-beta", question: "test" }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.runDoctor({ vaultId: "vault-beta" }),
      "VAULT_SCOPE_VIOLATION",
    );
    await expectProtocolError(
      api.relocateVaultSource({
        vaultIdOrPath: "vault-beta",
        sourceRefId: "primary-notes",
        nextRootUri: join(tempDir, "elsewhere"),
      }),
      "VAULT_SCOPE_VIOLATION",
    );

    // Corrupt .kvpkg bundle leaves zero staging directories in pluginsDir.
    const corruptBundle = join(tempDir, "corrupt.kvpkg");
    writeFileSync(
      corruptBundle,
      new Uint8Array([0x1f, 0x8b, 0x00, 0xff, 0xaa]),
    );
    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: corruptBundle }),
      "PLUGIN_BUNDLE_INVALID",
    );

    const pluginsDir = host.store.resolvePaths().pluginsDir;
    if (existsSync(pluginsDir)) {
      const leftover = readdirSync(pluginsDir).filter((name) =>
        name.startsWith(".staging-"),
      );
      expect(leftover).toEqual([]);
    }

    // Forged external manifest carrying activeVaultManifest.id must be rejected on relocateSource.
    const forgedManifestPath = join(tempDir, "forged-alpha.vault.jsonc");
    const forgedManifest = createQuickstartVaultManifest(
      "Vault Alpha",
      join(tempDir, "forged-notes"),
      "2026-12-09T12:00:00.000Z",
    );
    host.store.saveVaultManifest(forgedManifest, forgedManifestPath);
    await expectProtocolError(
      api.relocateVaultSource({
        vaultIdOrPath: forgedManifestPath,
        sourceRefId: "primary-notes",
        nextRootUri: join(tempDir, "hijacked"),
      }),
      "VAULT_SCOPE_VIOLATION",
    );

    // Relative, non-jsonc, and '..' traversal rejections on vaultIdOrPath and bundlePath.
    await expectProtocolError(
      api.openVault({ vaultIdOrPath: "../secret.vault.jsonc" }),
      "INVALID_IDENTIFIER",
    );
    await expectProtocolError(
      api.openVault({ vaultIdOrPath: "relative/vault.vault.jsonc" }),
      "INVALID_IDENTIFIER",
    );
    await expectProtocolError(
      api.openVault({ vaultIdOrPath: join(tempDir, "not-manifest.txt") }),
      "INVALID_IDENTIFIER",
    );
    await expectProtocolError(
      api.relocateVaultSource({
        vaultIdOrPath: `${tempDir}/../evil.vault.jsonc`,
        sourceRefId: "primary-notes",
        nextRootUri: join(tempDir, "elsewhere"),
      }),
      "INVALID_IDENTIFIER",
    );
    expect(() =>
      host.store.resolveVaultManifestPath("../secret.vault.jsonc"),
    ).toThrow();
    expect(() =>
      host.store.resolveVaultManifestPath(`${tempDir}/../a.vault.jsonc`),
    ).toThrow();

    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: "relative/plugin.kvpkg" }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: "../plugin.kvpkg" }),
      "INVALID_PAYLOAD",
    );
    await expectProtocolError(
      api.installLocalPlugin({
        bundlePath: `${tempDir}/../traversal.kvpkg`,
      }),
      "INVALID_PAYLOAD",
    );

    // Symlink and oversized .kvpkg rejection before reading into memory.
    const symlinkBundle = join(tempDir, "symlink.kvpkg");
    symlinkSync(corruptBundle, symlinkBundle);
    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: symlinkBundle }),
      "PLUGIN_BUNDLE_INVALID",
    );

    const oversizedBundle = join(tempDir, "oversized.kvpkg");
    writeFileSync(oversizedBundle, new Uint8Array([0x1f, 0x8b]));
    truncateSync(oversizedBundle, SIDECAR_KVPKG_MAX_BYTES + 1);
    await expectProtocolError(
      api.installLocalPlugin({ bundlePath: oversizedBundle }),
      "PLUGIN_BUNDLE_INVALID",
    );

    // Cyclic object graph rejection without infinite recursion.
    const cyclicPayload: Record<string, unknown> = {
      vaultId: "vault-alpha",
      question: "cyclic",
    };
    cyclicPayload.self = cyclicPayload;
    await expectProtocolError(
      ipcRenderer.invoke(IPC_CHANNELS.qcceQuery, cyclicPayload),
      "INVALID_PAYLOAD",
    );
  });

  test("launchElectronApp enforces sandbox flags, attaches CSP headers, and registers IPC via dynamic importer", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const registeredChannels: string[] = [];
    const unregisteredChannels: string[] = [];
    let loadedFile = "";
    let capturedResponseHeaders: Record<string, string[]> | undefined;
    let willQuitListener: (() => void) | undefined;

    class MockBrowserWindow {
      readonly options: { readonly webPreferences: Record<string, unknown> };
      constructor(opts: { readonly webPreferences: Record<string, unknown> }) {
        this.options = opts;
      }
      loadFile(filePath: string): Promise<void> {
        loadedFile = filePath;
        return Promise.resolve();
      }
      loadURL(): Promise<void> {
        return Promise.resolve();
      }
    }

    const mockElectron: ElectronModuleLike = {
      app: {
        whenReady: () => Promise.resolve(),
        on() {},
        once(event, listener) {
          if (event === "will-quit") {
            willQuitListener = listener;
          }
        },
        quit() {},
      },
      BrowserWindow: MockBrowserWindow,
      ipcMain: {
        handle(channel) {
          registeredChannels.push(channel);
        },
        removeHandler(channel) {
          unregisteredChannels.push(channel);
        },
      },
      session: {
        defaultSession: {
          webRequest: {
            onHeadersReceived(listener) {
              listener(
                {
                  responseHeaders: {
                    "content-security-policy": [
                      "default-src * 'unsafe-inline'",
                    ],
                    "X-Custom": ["1"],
                  },
                },
                (res) => {
                  capturedResponseHeaders = res.responseHeaders;
                },
              );
            },
          },
        },
      },
    };

    let sandboxError: unknown;
    try {
      await launchElectronApp({
        hostOptions: { env },
        webPreferences: {
          ...ELECTRON_SANDBOX_WEB_PREFERENCES,
          nodeIntegration: true,
        },
        electronImporter: () => Promise.resolve(mockElectron),
      });
    } catch (error: unknown) {
      sandboxError = error;
    }
    expect(sandboxError).toBeInstanceOf(Error);
    expect((sandboxError as Error).message).toMatch(/nodeIntegration/);

    const launched = await launchElectronApp({
      hostOptions: { env },
      preloadPath: "/virtual/preload.js",
      rendererEntryPath: "/virtual/index.html",
      electronImporter: () => Promise.resolve(mockElectron),
    });

    expect(registeredChannels.sort()).toEqual(
      Object.values(IPC_CHANNELS).sort(),
    );
    expect(loadedFile).toBe("/virtual/index.html");
    expect(
      capturedResponseHeaders?.["content-security-policy"],
    ).toBeUndefined();
    expect(capturedResponseHeaders?.["Content-Security-Policy"]).toEqual([
      DEFAULT_DESKTOP_CSP,
    ]);
    expect(capturedResponseHeaders?.["X-Custom"]).toEqual(["1"]);
    expect(launched.host.store.isFirstLaunch()).toBe(true);

    willQuitListener?.();
    expect(unregisteredChannels.sort()).toEqual(
      Object.values(IPC_CHANNELS).sort(),
    );
    launched.unregister();
  });

  test("reconcileVault performs single-pass rootUri env expansion without partial prefix or nested re-expansion", async () => {
    const tempDir = makeTempDir();
    const literalHomeDir = join(tempDir, "$HOME");
    const env = {
      ...makeIsolatedEnv(tempDir),
      KVERIA_VAULT_PATH: literalHomeDir,
    };
    const host = createKveriaMainHost({ env });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);

    const vaultDir = join(literalHomeDir, "notes");
    mkdirSync(vaultDir, { recursive: true });
    writeFileSync(join(vaultDir, "safe.md"), "# Safe Expansion\n", "utf8");

    const customManifest = {
      ...createQuickstartVaultManifest(
        "Token Vault",
        "$KVERIA_VAULT_PATH/notes",
        "2026-12-09T12:00:00.000Z",
      ),
      sources: [
        {
          id: "primary-notes",
          label: "Primary",
          rootUri: "$KVERIA_VAULT_PATH/notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
        {
          id: "extra-token",
          label: "Unexpanded Extra Token",
          rootUri: "$KVERIA_VAULT_PATH_EXTRA/notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ],
    };
    host.store.saveVaultManifest(customManifest);
    await api.openVault({ vaultIdOrPath: customManifest.id });

    const result = await api.reconcileVault({ vaultId: customManifest.id });
    expect(result.summary.addedCount).toBe(1);
    expect(result.offlineSourceIds).toEqual(["extra-token"]);
  });
});
