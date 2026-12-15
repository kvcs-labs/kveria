import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  parseVaultManifestJsonc,
  resolveVaultStoragePaths,
  type VaultManifest,
} from "@kveria/core";
import { openVaultDatabase } from "@kveria/storage";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  IpcProtocolError,
  registerIpcHandlers,
  type IpcErrorCode,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  LinkUpdateToastBanner,
  VaultExplorer,
  VaultFileOpsDialogs,
  WORKBENCH_I18N_DICTIONARY,
} from "../../apps/desktop/src/workbench/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-vault-file-ops-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string): Record<string, string> {
  return {
    KVERIA_CONFIG_PATH: join(baseDir, "config"),
    KVERIA_VAULT_PATH: join(baseDir, "vaults"),
    KVERIA_DATA_PATH: join(baseDir, "data"),
    KVERIA_STATE_PATH: join(baseDir, "state"),
    KVERIA_CACHE_PATH: join(baseDir, "cache"),
  };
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
        throw new Error(`No IPC handler registered for ${channel}`);
      }
      return await handler({}, payload);
    },
  };
  return { ipcMain, ipcRenderer };
}

async function expectIpcErrorCode(
  promise: Promise<unknown>,
  expectedCode: IpcErrorCode,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(IpcProtocolError);
  expect((caught as IpcProtocolError).code).toBe(expectedCode);
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Vault Removal Verbs, Cross-SourceRef Move/Copy & Link Toast (KVR-0057)", () => {
  test("1. trashVaultItem enforces read-only & root guards, prompts non-empty & trash-unavailable, and cleans store state", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const trashBinDir = join(baseDir, "mock-os-trash");
    mkdirSync(trashBinDir, { recursive: true });
    const trashedPaths: string[] = [];
    let simulateTrashUnavailable = false;

    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T07:30:00.000Z",
      trashItemFn: (targetPath) => {
        if (simulateTrashUnavailable) {
          throw new Error("trash-unavailable: mock GVFS missing");
        }
        trashedPaths.push(targetPath);
        rmSync(targetPath, { recursive: true, force: false });
      },
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    (globalThis as { window?: unknown }).window = { kveria: api };

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: false,
      });

      const created = await api.createVault({
        name: "Trash Test Vault",
        id: "trash-test",
        initialNoteName: "index.md",
      });
      const notesRoot = created.rootDir;
      const folderPath = join(notesRoot, "archive");
      mkdirSync(folderPath, { recursive: true });
      const nestedNote = join(folderPath, "old-draft.md");
      writeFileSync(nestedNote, "# Old Draft\n", "utf8");
      const disposableNote = join(notesRoot, "scratch.md");
      writeFileSync(disposableNote, "# Scratch\n", "utf8");
      const fallbackNote = join(notesRoot, "fallback-delete.md");
      writeFileSync(fallbackNote, "# Fallback Delete\n", "utf8");

      // Attach a Read-Only external folder
      const roDir = join(baseDir, "ro-docs");
      mkdirSync(roDir, { recursive: true });
      const roFile = join(roDir, "locked.md");
      writeFileSync(roFile, "# Locked\n", "utf8");
      await api.attachVaultSource({
        rootUri: roDir,
        access: "read-only",
        label: "Read-Only Docs",
      });

      // Symlink inside notesRoot must fail closed
      const outsideFile = join(baseDir, "outside.md");
      writeFileSync(outsideFile, "# Outside\n", "utf8");
      const symlinkItem = join(notesRoot, "evil-link.md");
      symlinkSync(outsideFile, symlinkItem);

      await expectIpcErrorCode(
        api.trashVaultItem({ itemPath: roFile }),
        "SOURCE_READ_ONLY",
      );
      await expectIpcErrorCode(
        api.trashVaultItem({ itemPath: notesRoot }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectIpcErrorCode(
        api.trashVaultItem({ itemPath: symlinkItem }),
        "VAULT_SCOPE_VIOLATION",
      );
      expect(existsSync(roFile)).toBe(true);
      expect(existsSync(outsideFile)).toBe(true);
      rmSync(symlinkItem, { force: true });

      const store = createWorkbenchStore({ isFirstLaunch: false });
      await store.getState().hydrateFromBridge(disposableNote);
      store.getState().updateItemCustomization(disposableNote, {
        iconKind: "emoji",
        iconValue: "🗑️",
      });
      const group = store.getState().createFileGroup({
        name: "Temp",
        colorToken: "rose",
      });
      store.getState().toggleFileGroupMembership(group.id, disposableNote);

      // Trash active single note via store -> calls injected trashItemFn + cleans buffer, customization, group, activeNotePath
      const trashedSingle = await store
        .getState()
        .trashVaultItem(disposableNote);
      expect(trashedSingle).toBe(true);
      expect(trashedPaths).toContain(disposableNote);
      expect(existsSync(disposableNote)).toBe(false);
      expect(
        store.getState().noteBuffersByPath[disposableNote],
      ).toBeUndefined();
      expect(
        store.getState().itemCustomizations[disposableNote],
      ).toBeUndefined();
      expect(
        store.getState().fileGroups.find((g) => g.id === group.id)?.memberPaths,
      ).toEqual([]);
      expect(store.getState().activeNotePath).not.toBe(disposableNote);

      // Non-empty folder requires confirmation first
      const firstFolderAttempt = await store
        .getState()
        .trashVaultItem(folderPath);
      expect(firstFolderAttempt).toBe(false);
      expect(existsSync(folderPath)).toBe(true);
      expect(store.getState().pendingTrashConfirmation).toMatchObject({
        itemPath: folderPath,
        reason: "non_empty_folder",
        entryCount: 1,
      });

      const confirmedFolder = await store
        .getState()
        .resolvePendingTrashConfirmation(true);
      expect(confirmedFolder).toBe(true);
      expect(existsSync(folderPath)).toBe(false);
      expect(trashedPaths).toContain(folderPath);

      // Simulate OS Trash unavailable -> prompts instead of silently deleting
      simulateTrashUnavailable = true;
      const unavailableAttempt = await store
        .getState()
        .trashVaultItem(fallbackNote);
      expect(unavailableAttempt).toBe(false);
      expect(existsSync(fallbackNote)).toBe(true);
      expect(store.getState().pendingTrashConfirmation).toMatchObject({
        itemPath: fallbackNote,
        reason: "trash_unavailable",
      });

      const confirmedFallback = await store
        .getState()
        .resolvePendingTrashConfirmation(true);
      expect(confirmedFallback).toBe(true);
      expect(existsSync(fallbackNote)).toBe(false);
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("2. detachVaultSource removes SourceRef from manifest without touching disk and prevents detaching sole source", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T07:35:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    (globalThis as { window?: unknown }).window = { kveria: api };

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: false,
      });
      const created = await api.createVault({
        name: "Detach Vault",
        id: "detach-vault",
      });

      // Sole remaining source cannot be detached
      await expectIpcErrorCode(
        api.detachVaultSource({ sourceRefId: "notes" }),
        "INVALID_PAYLOAD",
      );

      const extDir = join(baseDir, "external-knowledge");
      mkdirSync(extDir, { recursive: true });
      const extNote = join(extDir, "keep-safe.md");
      writeFileSync(extNote, "# Keep Safe On Disk\n", "utf8");

      const attached = await api.attachVaultSource({
        rootUri: extDir,
        access: "read-write",
        label: "External Knowledge",
      });

      const store = createWorkbenchStore({ isFirstLaunch: false });
      await store.getState().hydrateFromBridge(extNote);
      expect(store.getState().activeNotePath).toBe(extNote);

      store.getState().requestDetachVaultSource(attached.source.id);
      expect(store.getState().pendingDetachConfirmation).toMatchObject({
        sourceRefId: attached.source.id,
        label: "External Knowledge",
      });

      const detachedOk = await store
        .getState()
        .resolvePendingDetachConfirmation(true);
      expect(detachedOk).toBe(true);

      // Disk files remain completely untouched!
      expect(existsSync(extNote)).toBe(true);
      expect(readFileSync(extNote, "utf8")).toBe("# Keep Safe On Disk\n");

      // Manifest no longer includes detached source, and store cleaned buffers/activeNotePath
      const persisted = parseVaultManifestJsonc(
        readFileSync(created.manifestPath, "utf8"),
      ) as VaultManifest;
      expect(persisted.sources.some((s) => s.id === attached.source.id)).toBe(
        false,
      );
      expect(store.getState().noteBuffersByPath[extNote]).toBeUndefined();
      expect(store.getState().activeNotePath).not.toBe(extNote);
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("3. moveVaultItem supports same-source & cross-source Move/Copy, blocks read-only Move while allowing Copy, preserves doc_id, rewrites links, and surfaces link toast", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T07:40:00.000Z",
    });
    const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
    const unregister = registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    (globalThis as { window?: unknown }).window = { kveria: api };

    try {
      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: false,
      });
      const created = await api.createVault({
        name: "Move Copy Vault",
        id: "move-copy-vault",
      });

      const notesDir = created.rootDir;
      const subDir = join(notesDir, "sub");
      mkdirSync(subDir, { recursive: true });
      const guidePath = join(notesDir, "guide.md");
      writeFileSync(guidePath, "# Guide\n\nCore details.\n", "utf8");
      const hubPath = join(notesDir, "hub.md");
      writeFileSync(
        hubPath,
        "# Hub\n\nSee [Guide](./guide.md) and [[guide]].\n",
        "utf8",
      );

      const secondRwDir = join(baseDir, "second-rw");
      const secondSubDir = join(secondRwDir, "topics");
      mkdirSync(secondSubDir, { recursive: true });
      const attachedRw = await api.attachVaultSource({
        rootUri: secondRwDir,
        access: "read-write",
        label: "Projects",
      });

      const roDir = join(baseDir, "ro-ref");
      mkdirSync(roDir, { recursive: true });
      const roArticle = join(roDir, "spec.md");
      writeFileSync(roArticle, "# Spec\n", "utf8");
      const roCiter = join(roDir, "ro-citer.md");
      const relFromRoToGuide = relative(roDir, guidePath).replace(/\\/g, "/");
      writeFileSync(
        roCiter,
        `# RO Citer\n\nReferences [Guide](${relFromRoToGuide}) and [[guide]].\n`,
        "utf8",
      );
      await api.attachVaultSource({
        rootUri: roDir,
        access: "read-only",
        label: "RO Archive",
      });

      await api.reconcileVault({ vaultId: created.manifest.id });

      const storagePaths = resolveVaultStoragePaths(created.manifest.id, env);
      const dbBefore = await openVaultDatabase({
        filename: storagePaths.databaseFile,
      });
      const originalDocId = dbBefore.getActiveLocatorByPath(
        "notes",
        "guide.md",
      )?.docId;
      dbBefore.close();
      expect(originalDocId).toBeDefined();

      // Cannot move folder into itself or descendant
      await expectIpcErrorCode(
        api.moveVaultItem({
          itemPath: subDir,
          targetDirPath: subDir,
          mode: "move",
        }),
        "INVALID_PAYLOAD",
      );

      // Cannot move from read-only origin
      await expectIpcErrorCode(
        api.moveVaultItem({
          itemPath: roArticle,
          targetDirPath: notesDir,
          mode: "move",
        }),
        "SOURCE_READ_ONLY",
      );

      // CAN copy from read-only origin into writable destination!
      const copiedRo = await api.moveVaultItem({
        itemPath: roArticle,
        targetDirPath: subDir,
        mode: "copy",
      });
      expect(copiedRo.mode).toBe("copy");
      expect(existsSync(roArticle)).toBe(true);
      expect(existsSync(join(subDir, "spec.md"))).toBe(true);

      // Same-source & cross-source Move via store with doc_id preservation + incoming link rewrite + read-only skip toast
      const store = createWorkbenchStore({ isFirstLaunch: false });
      await store.getState().hydrateFromBridge(guidePath);
      store.getState().updateItemCustomization(guidePath, {
        iconKind: "emoji",
        iconValue: "📘",
      });
      const grp = store.getState().createFileGroup({
        name: "Guides",
        colorToken: "teal",
      });
      store.getState().toggleFileGroupMembership(grp.id, guidePath);

      // Move guide.md from `notes` -> `secondRwDir/topics` (`Projects`)
      const movedCross = await store.getState().moveOrCopyVaultItem({
        itemPath: guidePath,
        targetDirPath: secondSubDir,
        targetSourceRefId: attachedRw.source.id,
        mode: "move",
      });
      expect(movedCross).toBe(true);
      const newGuidePath = join(secondSubDir, "guide.md");
      expect(existsSync(guidePath)).toBe(false);
      expect(existsSync(newGuidePath)).toBe(true);

      // doc_id preserved across SourceRefs via O(1) targeted reconcile!
      const dbAfter = await openVaultDatabase({
        filename: storagePaths.databaseFile,
      });
      const movedLocator = dbAfter.getActiveLocatorByPath(
        attachedRw.source.id,
        "topics/guide.md",
      );
      dbAfter.close();
      expect(movedLocator?.docId).toBe(originalDocId);

      // Writable hub.md Markdown link updated, while read-only ro-citer.md stayed untouched & was counted in toast!
      const updatedHub = readFileSync(hubPath, "utf8");
      expect(updatedHub).toContain("second-rw/topics/guide.md");
      expect(readFileSync(roCiter, "utf8")).toBe(
        `# RO Citer\n\nReferences [Guide](${relFromRoToGuide}) and [[guide]].\n`,
      );

      expect(store.getState().activeNotePath).toBe(newGuidePath);
      expect(store.getState().itemCustomizations[newGuidePath]?.iconValue).toBe(
        "📘",
      );
      expect(
        store.getState().fileGroups.find((g) => g.id === grp.id)?.memberPaths,
      ).toEqual([newGuidePath]);
      expect(store.getState().linkUpdateToast).not.toBeNull();
      expect(
        store.getState().linkUpdateToast!.rewrittenLinkCount,
      ).toBeGreaterThanOrEqual(1);
      expect(store.getState().linkUpdateToast!.skippedReadOnlyCount).toBe(1);

      // Test linkUpdatePolicy === "ask" workflow on renameVaultItem
      await store.getState().updateVaultSettings({ linkUpdatePolicy: "ask" });
      expect(store.getState().activeVault?.linkUpdatePolicy).toBe("ask");

      const askRename = await store
        .getState()
        .renameVaultItem(newGuidePath, "handbook.md");
      expect(askRename).toBe(false);
      expect(existsSync(newGuidePath)).toBe(true);
      expect(store.getState().pendingLinkUpdatePrompt).toMatchObject({
        action: "rename",
        itemPath: newGuidePath,
        newName: "handbook.md",
      });

      const resolvedRename = await store
        .getState()
        .resolvePendingLinkUpdatePrompt("always");
      expect(resolvedRename).toBe(true);
      expect(existsSync(join(secondSubDir, "handbook.md"))).toBe(true);
      expect(readFileSync(hubPath, "utf8")).toContain("handbook.md");
      expect(readFileSync(hubPath, "utf8")).toContain("[[handbook]]");
      expect(
        store.getState().linkUpdateToast!.skippedReadOnlyCount,
      ).toBeGreaterThanOrEqual(1);
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("4. UI renders distinct removal verbs, native confirmation dialogs, toast, and 100% en/zh-CN i18n parity", () => {
    const enKeys = Object.keys(WORKBENCH_I18N_DICTIONARY.en).sort();
    const zhKeys = Object.keys(WORKBENCH_I18N_DICTIONARY["zh-CN"]).sort();
    expect(zhKeys).toEqual(enKeys);

    const explorerHtml = renderToStaticMarkup(
      <VaultExplorer
        locale="en"
        vaultName="Demo"
        viewMode="clusters"
        nodes={[
          {
            id: "src-notes",
            parentId: null,
            name: "Notes",
            path: "/vault/notes",
            kind: "folder",
            status: "synced",
            sourceRefId: "notes",
            access: "read-write",
            expanded: true,
            children: [
              {
                id: "note-a",
                parentId: "src-notes",
                name: "alpha.md",
                path: "/vault/notes/alpha.md",
                kind: "note",
                status: "synced",
                sourceRefId: "notes",
              },
            ],
          },
        ]}
        fileGroups={[
          {
            id: "grp-1",
            name: "Reading",
            colorToken: "indigo",
            memberPaths: ["/vault/notes/alpha.md"],
          },
        ]}
        searchQuery=""
        activeNodeId="note-a"
        onSearchChange={() => undefined}
        onToggleFolder={() => undefined}
        onSelectNode={() => undefined}
        onLocateMissingSource={() => undefined}
        onIngestFiles={() => undefined}
        onToggleGroupMembership={() => undefined}
        onTrashItem={() => undefined}
        onDetachSource={() => undefined}
      />,
    );
    expect(explorerHtml).toContain("Remove from File Group");
    expect(explorerHtml).toContain('draggable="true"');

    const crossMoveReadOnlyHtml = renderToStaticMarkup(
      <VaultFileOpsDialogs
        locale="en"
        pendingTrash={null}
        pendingDetach={null}
        pendingCrossMove={{
          itemPath: "/ro/ref.md",
          itemName: "ref.md",
          isDirectory: false,
          originSourceRefId: "ro-docs",
          originReadOnly: true,
          targetDirPath: "/rw/notes",
          targetFolderName: "Notes",
          targetSourceRefId: "notes",
        }}
        pendingLinkPrompt={null}
        onResolveTrash={() => undefined}
        onResolveDetach={() => undefined}
        onResolveCrossMove={() => undefined}
        onResolveLinkPrompt={() => undefined}
      />,
    );
    expect(crossMoveReadOnlyHtml).toContain("kveria-cross-source-move-dialog");
    expect(crossMoveReadOnlyHtml).toContain(
      "kveria-cross-source-readonly-note",
    );
    expect(crossMoveReadOnlyHtml).toContain("disabled");

    const toastHtml = renderToStaticMarkup(
      <LinkUpdateToastBanner
        locale="en"
        toast={{
          id: "t1",
          action: "move",
          itemName: "guide.md",
          rewrittenFileCount: 2,
          rewrittenLinkCount: 3,
          skippedReadOnlyCount: 1,
        }}
        onDismiss={() => undefined}
      />,
    );
    expect(toastHtml).toContain("kveria-link-update-toast");
    expect(toastHtml).toContain("kveria-link-update-toast-readonly");
    expect(toastHtml).toContain("Updated 3 incoming link(s) across 2 file(s).");
  });

  test("5. browser fallbacks enforce access/cycle guards, rewrite moved folder subtrees, and update defaultTargetSourceId on detach", async () => {
    delete (globalThis as { window?: unknown }).window;
    const store = createWorkbenchStore();
    store.setState({
      activeVault: {
        schemaVersion: 1,
        id: "browser-vault",
        name: "Browser Vault",
        createdAt: new Date().toISOString(),
        relocationHint: "prompt",
        defaultTargetSourceId: "src-rw",
        sources: [
          {
            id: "src-rw",
            label: "Notes",
            rootUri: "file:///vault/notes",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
            access: "read-write",
          },
          {
            id: "src-rw-2",
            label: "Projects",
            rootUri: "file:///vault/projects",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
            access: "read-write",
          },
          {
            id: "src-ro",
            label: "Docs",
            rootUri: "file:///vault/docs",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
            access: "read-only",
          },
        ],
      },
      explorerSources: [
        {
          id: "root-rw",
          parentId: null,
          name: "Notes",
          path: "/vault/notes",
          kind: "folder",
          status: "synced",
          sourceRefId: "src-rw",
          access: "read-write",
          expanded: true,
          children: [
            {
              id: "dir-guides",
              parentId: "root-rw",
              name: "guides",
              path: "/vault/notes/guides",
              kind: "folder",
              status: "synced",
              sourceRefId: "src-rw",
              access: "read-write",
              children: [
                {
                  id: "note-deep",
                  parentId: "dir-guides",
                  name: "intro.md",
                  path: "/vault/notes/guides/intro.md",
                  kind: "note",
                  status: "synced",
                  sourceRefId: "src-rw",
                  access: "read-write",
                },
              ],
            },
          ],
        },
        {
          id: "root-rw-2",
          parentId: null,
          name: "Projects",
          path: "/vault/projects",
          kind: "folder",
          status: "synced",
          sourceRefId: "src-rw-2",
          access: "read-write",
          expanded: true,
          children: [],
        },
        {
          id: "root-ro",
          parentId: null,
          name: "Docs",
          path: "/vault/docs",
          kind: "folder",
          status: "synced",
          sourceRefId: "src-ro",
          access: "read-only",
          expanded: true,
          children: [
            {
              id: "note-ro",
              parentId: "root-ro",
              name: "ref.md",
              path: "/vault/docs/ref.md",
              kind: "note",
              status: "synced",
              sourceRefId: "src-ro",
              access: "read-only",
            },
          ],
        },
      ],
    });

    // Reject read-only origin moves and read-only destination moves/copies.
    expect(
      await store.getState().moveOrCopyVaultItem({
        itemPath: "/vault/docs/ref.md",
        targetDirPath: "/vault/notes",
        targetSourceRefId: "src-rw",
        mode: "move",
      }),
    ).toBe(false);
    expect(
      await store.getState().moveOrCopyVaultItem({
        itemPath: "/vault/notes/guides",
        targetDirPath: "/vault/docs",
        targetSourceRefId: "src-ro",
        mode: "copy",
      }),
    ).toBe(false);

    // Reject dropping a folder onto itself.
    expect(
      await store.getState().moveOrCopyVaultItem({
        itemPath: "/vault/notes/guides",
        targetDirPath: "/vault/notes/guides",
        targetSourceRefId: "src-rw",
        mode: "move",
      }),
    ).toBe(false);

    // Move folder across writable sources and verify child paths + sourceRefId rewrite.
    expect(
      await store.getState().moveOrCopyVaultItem({
        itemPath: "/vault/notes/guides",
        targetDirPath: "/vault/projects",
        targetSourceRefId: "src-rw-2",
        mode: "move",
      }),
    ).toBe(true);
    const projectsRoot = store
      .getState()
      .explorerSources.find((n) => n.sourceRefId === "src-rw-2");
    const movedGuides = projectsRoot?.children?.find(
      (n) => n.name === "guides",
    );
    expect(movedGuides?.path).toBe("/vault/projects/guides");
    expect(movedGuides?.sourceRefId).toBe("src-rw-2");
    expect(movedGuides?.children?.[0]?.path).toBe(
      "/vault/projects/guides/intro.md",
    );
    expect(movedGuides?.children?.[0]?.sourceRefId).toBe("src-rw-2");

    // Detaching default writable source falls back to next writable source, then strips stale id if only read-only remains.
    expect(await store.getState().detachVaultSource("src-rw")).toBe(true);
    expect(store.getState().activeVault?.defaultTargetSourceId).toBe(
      "src-rw-2",
    );
    expect(await store.getState().detachVaultSource("src-rw-2")).toBe(true);
    expect(store.getState().activeVault?.defaultTargetSourceId).toBeUndefined();
  });
});
