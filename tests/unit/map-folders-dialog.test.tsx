import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createDefaultProfile,
  resolveVaultMountsFilePath,
  resolveVaultStoragePaths,
  type VaultManifest,
} from "@kveria/core";
import {
  openKvcsVaultLedger,
  openVaultDatabase,
  readAnnotationSidecar,
  readVaultMountsDocument,
  reconcileVault,
  resolveVaultAnnotationsDir,
  upsertVisualAnnotation,
} from "@kveria/storage";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  registerIpcHandlers,
  type ElectronDialogLike,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  MapFoldersDialog,
  formatManifestRootHint,
} from "../../apps/desktop/src/workbench/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;
const createdTempDirs: string[] = [];

function makeTempDir(prefix = "kveria-map-folders-ui-"): string {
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
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`No IPC handler registered for channel: ${channel}`);
      }
      return await handler({}, payload);
    },
  };
  return { ipcMain, ipcRenderer };
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Map Folders on This Device Dialog & Offline Mounts", () => {
  test("opens a SINGLE consolidated Map Folders dialog when opening a Vault with 2 unresolved external SourceRefs", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T18:30:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    host.store.saveProfile(
      createDefaultProfile({ locale: "en", theme: "light" }),
    );

    const vaultBaseDir = join(env.KVERIA_VAULT_PATH, "multi-source");
    const notesDir = join(vaultBaseDir, "notes");
    mkdirSync(notesDir, { recursive: true });
    writeFileSync(
      join(notesDir, "daily.md"),
      "# Synced Daily Note\n\nStill accessible.\n",
      "utf8",
    );

    const missingLocalPath = join(tempDir, "unplugged-usb-drive", "comics");
    const manifestPath = join(vaultBaseDir, "multi-source.vault.jsonc");
    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "multi-source",
      name: "Multi Source Vault",
      createdAt: "2026-12-14T18:30:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      sources: [
        {
          id: "notes",
          label: "Synced Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-write",
        },
        {
          id: "win-media",
          label: "Windows Archive",
          rootUri: "D:\\Library\\Manga",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
          access: "read-only",
        },
        {
          id: "usb-comics",
          label: "USB Comics",
          rootUri: missingLocalPath,
          includeGlobs: ["**/*"],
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

    (globalThis as { window?: unknown }).window = { kveria: api };
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });

    const opened = await store.getState().openVaultFromDisk(manifestPath);
    expect(opened).toBe(true);
    expect(store.getState().mapFoldersDialogOpen).toBe(true);
    expect(store.getState().vaultMountReport?.unresolvedCount).toBe(2);

    const html = renderToStaticMarkup(<KveriaApp store={store} />);
    // Single consolidated <dialog> contains BOTH unresolved external SourceRefs at once.
    const dialogOccurrences = html.match(
      /data-testid="kveria-map-folders-dialog"/g,
    );
    expect(dialogOccurrences).toHaveLength(1);
    expect(html).toContain('data-testid="kveria-map-folder-row-win-media"');
    expect(html).toContain('data-testid="kveria-map-folder-row-usb-comics"');
    expect(html).toContain("Needs folder mapping");
    expect(html).toContain("Folder missing on disk");
    expect(html).toContain("Locate local folder...");
    expect(html).toContain("Keep offline on this device");
    expect(html).toContain("Keep all offline");

    // Bilingual zh-CN copy renders cleanly as well.
    store.getState().selectLocale("zh-CN");
    const zhHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(zhHtml).toContain("在此设备上映射文件夹");
    expect(zhHtml).toContain("定位本地文件夹...");
    expect(zhHtml).toContain("在此设备上保持离线");
    expect(zhHtml).toContain("全部保持离线");

    unregister();
    host.dispose();
  });

  test("Keep offline persists to $KVERIA_STATE_PATH/vault-mounts.json without mutating *.vault.jsonc and skips modal on reopen", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T18:35:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    host.store.saveProfile(
      createDefaultProfile({ locale: "en", theme: "light" }),
    );

    const vaultBaseDir = join(env.KVERIA_VAULT_PATH, "laptop-sync");
    const notesDir = join(vaultBaseDir, "notes");
    mkdirSync(notesDir, { recursive: true });
    writeFileSync(join(notesDir, "synced.md"), "# Synced\n\nReady.\n", "utf8");

    const manifestPath = join(vaultBaseDir, "laptop-sync.vault.jsonc");
    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "laptop-sync",
      name: "Laptop Sync Vault",
      createdAt: "2026-12-14T18:35:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
        {
          id: "heavy-media",
          label: "Heavy Media NAS",
          rootUri: "ext://nas/heavy-media",
          includeGlobs: ["**/*"],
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
    const manifestBefore = readFileSync(manifestPath, "utf8");

    (globalThis as { window?: unknown }).window = { kveria: api };
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });

    await store.getState().openVaultFromDisk(manifestPath);
    expect(store.getState().mapFoldersDialogOpen).toBe(true);

    const offlineOk = await store
      .getState()
      .keepMountSourceOffline("heavy-media");
    expect(offlineOk).toBe(true);
    // Auto-opened dialog closes cleanly once all unresolved sources are handled.
    expect(store.getState().mapFoldersDialogOpen).toBe(false);

    // 1. Persisted to $KVERIA_STATE_PATH/vault-mounts.json, NOT *.vault.jsonc.
    expect(readFileSync(manifestPath, "utf8")).toBe(manifestBefore);
    const mountsPath = resolveVaultMountsFilePath(env);
    expect(existsSync(mountsPath)).toBe(true);
    const mountsDoc = readVaultMountsDocument(env, mountsPath);
    expect(
      mountsDoc.vaults["laptop-sync"]?.["heavy-media"]?.offlineOnDevice,
    ).toBe(true);

    // 2. Explorer displays calm "Offline on this device" pill & zero noisy drift warnings.
    const offlineNode = store
      .getState()
      .explorerSources.find((n) => n.sourceRefId === "heavy-media");
    expect(offlineNode?.status).toBe("offline");
    const html = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(html).toContain('data-status="offline"');
    expect(html).toContain("Offline on this device");
    expect(html).toContain("Vault Ready");
    expect(html).not.toContain("vault alert(s)");

    // 3. Reopening the Vault (via openVaultFromDisk AND fresh hydrateFromBridge) skips modal popup.
    const secondStore = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
    });
    await secondStore.getState().hydrateFromBridge();
    expect(secondStore.getState().mapFoldersDialogOpen).toBe(false);
    expect(secondStore.getState().vaultMountReport?.unresolvedCount).toBe(0);
    expect(secondStore.getState().vaultMountReport?.offlineOnDeviceCount).toBe(
      1,
    );

    await secondStore.getState().openVaultFromDisk(manifestPath);
    expect(secondStore.getState().mapFoldersDialogOpen).toBe(false);

    // 4. Can reopen dialog manually on demand from Explorer/store to remap later.
    secondStore.getState().openMapFoldersDialog();
    expect(secondStore.getState().mapFoldersDialogOpen).toBe(true);
    const reopenedHtml = renderToStaticMarkup(
      <KveriaApp store={secondStore} />,
    );
    expect(reopenedHtml).toContain('data-testid="kveria-map-folders-dialog"');
    expect(reopenedHtml).toContain(
      'data-testid="kveria-map-folder-row-heavy-media"',
    );

    unregister();
    host.dispose();
  });

  test("Locate local folder saves localRootUriOrPath to vault-mounts.json, scans mounted files immediately, and updates Explorer", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const localMediaDir = join(tempDir, "local-mapped-manga");
    mkdirSync(localMediaDir, { recursive: true });
    writeFileSync(join(localMediaDir, "vol-01.cbz"), "cbz-bytes", "utf8");

    const dialogMock: ElectronDialogLike = {
      showOpenDialog() {
        return Promise.resolve({
          canceled: false,
          filePaths: [localMediaDir],
        });
      },
    };
    const host = createKveriaMainHost({
      env,
      dialog: dialogMock,
      nowIso: () => "2026-12-14T18:40:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    host.store.saveProfile(
      createDefaultProfile({ locale: "en", theme: "light" }),
    );

    const vaultBaseDir = join(env.KVERIA_VAULT_PATH, "mapped-drive");
    mkdirSync(join(vaultBaseDir, "notes"), { recursive: true });
    writeFileSync(join(vaultBaseDir, "notes", "index.md"), "# Index\n", "utf8");

    const manifestPath = join(vaultBaseDir, "mapped-drive.vault.jsonc");
    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "mapped-drive",
      name: "Mapped Drive Vault",
      createdAt: "2026-12-14T18:40:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
        {
          id: "manga-lib",
          label: "Manga Library",
          rootUri: "E:\\MangaLibrary",
          includeGlobs: ["**/*"],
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
    const manifestBefore = readFileSync(manifestPath, "utf8");

    (globalThis as { window?: unknown }).window = { kveria: api };
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });

    await store.getState().openVaultFromDisk(manifestPath);
    expect(store.getState().mapFoldersDialogOpen).toBe(true);

    // Click [Locate local folder...] (uses dialogMock -> openDialogPath mode: "open-folder").
    const located = await store.getState().locateMountSourceFolder("manga-lib");
    expect(located).toBe(true);
    expect(store.getState().mapFoldersDialogOpen).toBe(false);

    // Shared *.vault.jsonc is untouched; localRootUriOrPath saved in vault-mounts.json.
    expect(readFileSync(manifestPath, "utf8")).toBe(manifestBefore);
    const mountsDoc = readVaultMountsDocument(env);
    expect(
      mountsDoc.vaults["mapped-drive"]?.["manga-lib"]?.localRootUriOrPath,
    ).toBe(localMediaDir);

    // Explorer tree immediately includes the newly mounted folder's files.
    const mangaRoot = store
      .getState()
      .explorerSources.find((n) => n.sourceRefId === "manga-lib");
    expect(mangaRoot?.status).toBe("synced");
    expect(mangaRoot?.children?.some((c) => c.name === "vol-01.cbz")).toBe(
      true,
    );

    unregister();
    host.dispose();
  });

  test("browsing synced notes, portable #79 annotations, and graph assertions works while heavy media stays offline", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const vaultBaseDir = join(env.KVERIA_VAULT_PATH, "hybrid-vault");
    const notesDir = join(vaultBaseDir, "notes");
    const mediaDirOnDesktop = join(tempDir, "desktop-media-only");
    mkdirSync(notesDir, { recursive: true });
    mkdirSync(mediaDirOnDesktop, { recursive: true });

    const notePath = join(notesDir, "research-note.md");
    const noteText =
      "# Hybrid Device Study\n\nKveria links notes and visual annotations across devices.\n";
    writeFileSync(notePath, noteText, "utf8");
    writeFileSync(
      join(mediaDirOnDesktop, "chapter-05.cbz"),
      "cbz-payload",
      "utf8",
    );

    const manifestPath = join(vaultBaseDir, "hybrid-vault.vault.jsonc");
    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "hybrid-vault",
      name: "Hybrid Vault",
      createdAt: "2026-12-14T18:45:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      sources: [
        {
          id: "notes",
          label: "Synced Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
        {
          id: "heavy-media",
          label: "Heavy Media",
          rootUri: mediaDirOnDesktop,
          includeGlobs: ["**/*"],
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

    // Step A: On primary device (where mediaDirOnDesktop exists), reconcile + create annotation + L1 graph assertion.
    const storagePaths = resolveVaultStoragePaths("hybrid-vault", env);
    const db = await openVaultDatabase({ filename: storagePaths.databaseFile });
    const ledger = await openKvcsVaultLedger({
      repoId: "hybrid-vault",
      database: db,
      nowIso: () => "2026-12-14T18:45:00.000Z",
    });

    const initialReconcile = reconcileVault({
      manifest,
      database: db,
      ledger,
      vaultBaseDir,
      env,
      nowIso: () => "2026-12-14T18:45:00.000Z",
    });
    const noteChange = initialReconcile.changes.find((c) =>
      c.relativePath.endsWith("research-note.md"),
    );
    const mediaChange = initialReconcile.changes.find((c) =>
      c.relativePath.endsWith("chapter-05.cbz"),
    );
    expect(noteChange?.docId).toBeDefined();
    expect(mediaChange?.docId).toBeDefined();

    const annotationsDir = resolveVaultAnnotationsDir({
      vaultId: "hybrid-vault",
      vaultBaseDir,
      env,
    });
    upsertVisualAnnotation({
      annotationsDir,
      docId: mediaChange!.docId,
      database: db,
      nowIso: () => "2026-12-14T18:46:00.000Z",
      annotation: {
        anchorId: "anchor-p1",
        pageOrEntry: "001.png",
        normalizedBbox: { x: 0.1, y: 0.2, width: 0.4, height: 0.3 },
        machineOcrText: "Kveria Sync Note",
        userCorrectedText: "Kveria Sync Note",
        marginNote: "Key panel annotated on desktop",
      },
    });

    const quote = "Kveria links notes";
    const charStart = noteText.indexOf(quote);
    const charEnd = charStart + quote.length;
    try {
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
              display_text: "Kveria",
              name_kind: "canonical",
            },
            evidence: {
              doc_id: noteChange!.docId,
              char_start: charStart,
              char_end: charEnd,
              quote,
              quote_sha256: ledger.core.sha256Hex(quote),
            },
            op_order: 1,
          },
          {
            op_id: "op:ent:vault",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:vault",
            payload: { entity_id: "ent:vault", entity_type: "concept" },
            op_order: 2,
          },
          {
            op_id: "op:assert:links",
            op_kind: "ADD_ASSERTION",
            scope_id: "scope:main",
            target_id: "ast:links",
            payload: {
              assertion_id: "ast:links",
              subject_id: "ent:kveria",
              predicate: "links",
              object_ref: "ent:vault",
              epistemic_status: "asserted",
            },
            evidence: {
              doc_id: noteChange!.docId,
              char_start: charStart,
              char_end: charEnd,
              quote,
              quote_sha256: ledger.core.sha256Hex(quote),
            },
            op_order: 3,
          },
        ],
      });
    } finally {
      ledger.close();
      db.close();
    }

    // Step B: Simulate secondary device where heavy-media directory is absent and kept offline.
    rmSync(mediaDirOnDesktop, { recursive: true, force: true });

    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T18:50:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    host.store.saveProfile(
      createDefaultProfile({ locale: "en", theme: "light" }),
    );

    try {
      (globalThis as { window?: unknown }).window = { kveria: api };
      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });

      await store.getState().openVaultFromDisk(manifestPath);
      expect(store.getState().mapFoldersDialogOpen).toBe(true);
      await store.getState().keepMountSourceOffline("heavy-media");
      expect(store.getState().mapFoldersDialogOpen).toBe(false);

      // 1. Synced notes load and read cleanly.
      expect(store.getState().activeDocumentText).toContain(
        "Hybrid Device Study",
      );

      // 2. Reconcile preserves offline media locators without crashing or retracting.
      const reconcileOffline = await api.reconcileVault({
        vaultId: "hybrid-vault",
      });
      expect(reconcileOffline.offlineSourceIds).toContain("heavy-media");
      expect(reconcileOffline.summary.retractedCount).toBe(0);

      // 3. Portable visual annotation sidecar remains readable on secondary device.
      const sidecar = readAnnotationSidecar(annotationsDir, mediaChange!.docId);
      expect(sidecar?.annotations).toHaveLength(1);
      expect(sidecar?.annotations[0]?.marginNote).toBe(
        "Key panel annotated on desktop",
      );

      // 4. Graph projection and QCCE evidence search work seamlessly while media is offline.
      const graphRes = await store.getState().projectVaultGraph();
      expect(graphRes).not.toBeNull();
      expect(graphRes!.edges.some((e) => e.predicate === "links")).toBe(true);

      const qcceRes = await api.queryQcce({
        vaultId: "hybrid-vault",
        question: "Kveria",
      });
      expect(qcceRes.evidenceCards.length).toBeGreaterThan(0);
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("formatManifestRootHint formats file:// URIs and renders MapFoldersDialog cleanly in SSR", () => {
    expect(formatManifestRootHint("file:///D:/Manga/Archive")).toBe(
      "D:/Manga/Archive",
    );
    expect(formatManifestRootHint("ext://nas/comics")).toBe("ext://nas/comics");

    const html = renderToStaticMarkup(
      <MapFoldersDialog
        open
        locale="en"
        vaultName="Sample Vault"
        mountReport={{
          vaultId: "sample",
          vaultBaseDir: "/vault",
          mountsFilePath: "/state/vault-mounts.json",
          resolvedCount: 1,
          unmappedCount: 1,
          offlineOnDeviceCount: 1,
          missingOnDiskCount: 0,
          needsMapping: true,
          unresolvedCount: 1,
          unresolvedSources: [
            {
              sourceRefId: "win-docs",
              label: "Windows Docs",
              manifestRootUri: "D:\\Docs",
              state: "unmapped",
              origin: "manifest",
            },
          ],
          offlineSources: [
            {
              sourceRefId: "nas-media",
              label: "NAS Media",
              manifestRootUri: "ext://nas/media",
              state: "offline_on_device",
              origin: "offline-override",
            },
          ],
          sources: [
            {
              sourceRefId: "notes",
              label: "Notes",
              manifestRootUri: "./notes",
              state: "resolved",
              origin: "vault-relative",
              resolvedPath: "/vault/notes",
            },
            {
              sourceRefId: "win-docs",
              label: "Windows Docs",
              manifestRootUri: "D:\\Docs",
              state: "unmapped",
              origin: "manifest",
            },
            {
              sourceRefId: "nas-media",
              label: "NAS Media",
              manifestRootUri: "ext://nas/media",
              state: "offline_on_device",
              origin: "offline-override",
            },
          ],
        }}
        busySourceId={null}
        error={null}
        onLocateFolder={() => {}}
        onKeepOffline={() => {}}
        onKeepAllOffline={() => {}}
        onClearOverride={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toContain("Map Folders on This Device");
    expect(html).toContain("Windows Docs");
    expect(html).toContain("NAS Media");
    expect(html).toContain("Offline on this device");
    expect(html).toContain("Needs folder mapping");
  });
});
