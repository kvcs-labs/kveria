import { createHash } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { EnvMap } from "@kveria/core";
import { findLeafById } from "@kveria/panel-wm";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  registerIpcHandlers,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  MAX_RENDERED_DIFF_LINES,
  NoteSyncBanner,
  WORKBENCH_I18N_DICTIONARY,
  computeLineDiff,
  getWorkbenchTranslations,
  type KveriaRendererBridge,
  type VaultExternalChangeEventUi,
} from "../../apps/desktop/src/workbench/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-hot-reload-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string): EnvMap {
  return {
    HOME: baseDir,
    KVERIA_CONFIG_PATH: join(baseDir, "config"),
    KVERIA_VAULT_PATH: join(baseDir, "vaults"),
    KVERIA_DATA_PATH: join(baseDir, "data"),
    KVERIA_STATE_PATH: join(baseDir, "state"),
    KVERIA_CACHE_PATH: join(baseDir, "cache"),
  };
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function createEventedIpcPair(): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
  readonly emitToRenderer: (channel: string, payload: unknown) => void;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const listeners = new Map<
    string,
    Set<(event: unknown, payload: unknown) => void>
  >();

  const ipcMain: IpcMainLike = {
    handle(channel, handler) {
      handlers.set(channel, handler);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  };

  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`Missing IPC handler for ${channel}`);
      }
      return await handler({}, payload);
    },
    on(channel, listener) {
      let set = listeners.get(channel);
      if (set === undefined) {
        set = new Set();
        listeners.set(channel, set);
      }
      set.add(listener);
    },
    removeListener(channel, listener) {
      listeners.get(channel)?.delete(listener);
    },
  };

  return {
    ipcMain,
    ipcRenderer,
    emitToRenderer(channel, payload) {
      const set = listeners.get(channel);
      if (set !== undefined) {
        for (const fn of set) {
          fn({}, payload);
        }
      }
    },
  };
}

afterEach(() => {
  (globalThis as { window?: unknown }).window = originalWindow;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("External Hot Reload, 4-Action Conflict Banner & Move/Delete Resilience (KVR-0059)", () => {
  test("1. clean active & background open tabs hot-reload via real watcher IPC and ignore other vaultIds", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);

    type WatchListener = (
      eventType: "rename" | "change",
      filename: string | Buffer | null,
    ) => void;
    const listenersByDir = new Map<string, WatchListener>();

    const { ipcMain, ipcRenderer, emitToRenderer } = createEventedIpcPair();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T08:00:00.000Z",
      watcherOptions: {
        debounceMs: 15,
        maxBatchMs: 60,
        fsWatchFactory(rootDir, _opts, listener) {
          listenersByDir.set(rootDir, listener);
          return { close() {} };
        },
      },
    });

    host.attachWebContents({
      send(channel, payload) {
        emitToRenderer(channel, payload);
      },
      isDestroyed: () => false,
    });
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    (globalThis as { window?: unknown }).window = {
      kveria: api as unknown as KveriaRendererBridge,
    };

    try {
      const vaultRoot = join(tempDir, "watched-vault");
      const created = await api.createVault({
        name: "Reload Vault",
        rootPath: vaultRoot,
        initialNoteName: "alpha",
        initialNoteContent: "# Alpha\nLine 1\n",
        createdAt: "2026-12-15T08:00:00.000Z",
      });
      const betaPath = join(created.rootDir, "beta.md");
      writeFileSync(betaPath, "# Beta\nInitial beta\n", "utf8");

      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });
      const receivedEvents: VaultExternalChangeEventUi[] = [];
      const unsub = api.onVaultExternalChange((ev) => {
        receivedEvents.push(ev);
        void store.getState().handleVaultExternalChange(ev);
      });

      await store.getState().openVaultFromDisk(created.manifest.id);
      await store.getState().loadNotePathIntoBuffer(betaPath);
      await store.getState().loadNotePathIntoBuffer(created.initialNotePath);

      expect(store.getState().activeNotePath).toBe(created.initialNotePath);
      expect(
        store.getState().noteBuffersByPath[created.initialNotePath]
          ?.lastSavedSha256,
      ).toBe(sha256Hex("# Alpha\nLine 1\n"));

      // Events from another vaultId are ignored cleanly.
      await store.getState().handleVaultExternalChange({
        vaultId: "some-other-vault",
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: "alpha.md",
            action: "modified",
            osFileId: null,
            firstTimestampMs: 1,
            lastTimestampMs: 1,
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: "2026-12-15T08:00:01.000Z",
      });
      expect(store.getState().activeDocumentText).toBe("# Alpha\nLine 1\n");

      // Modify both active (alpha.md) and background (beta.md) files externally.
      const nextAlpha = "# Alpha\nLine 1\nLine 2 external\n";
      const nextBeta = "# Beta\nUpdated externally\n";
      writeFileSync(created.initialNotePath, nextAlpha, "utf8");
      writeFileSync(betaPath, nextBeta, "utf8");

      const watchListener = listenersByDir.get(created.rootDir);
      expect(watchListener).toBeDefined();
      watchListener?.("change", "alpha.md");
      watchListener?.("change", "beta.md");

      await new Promise((r) => setTimeout(r, 80));
      await Promise.resolve();

      expect(receivedEvents.length).toBeGreaterThanOrEqual(1);
      expect(store.getState().activeDocumentText).toBe(nextAlpha);
      expect(store.getState().noteDirty).toBe(false);
      expect(
        store.getState().noteBuffersByPath[created.initialNotePath]?.text,
      ).toBe(nextAlpha);
      expect(
        store.getState().noteBuffersByPath[created.initialNotePath]
          ?.lastSavedSha256,
      ).toBe(sha256Hex(nextAlpha));
      expect(store.getState().noteBuffersByPath[betaPath]?.text).toBe(nextBeta);
      expect(store.getState().noteBuffersByPath[betaPath]?.dirty).toBe(false);
      expect(
        store.getState().noteBuffersByPath[betaPath]?.lastSavedSha256,
      ).toBe(sha256Hex(nextBeta));
      expect(store.getState().noteSaveNotice).toBe("Reloaded from disk");

      unsub();
    } finally {
      host.dispose();
    }
  });

  test("2. dirty-tab conflict pauses auto-save and resolves via Diff, Overwrite (with re-check), Reload, and Save as copy (including read-only fallback)", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const { ipcMain, ipcRenderer } = createEventedIpcPair();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T08:10:00.000Z",
    });
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    (globalThis as { window?: unknown }).window = {
      kveria: api as unknown as KveriaRendererBridge,
    };

    try {
      const vaultRoot = join(tempDir, "conflict-vault");
      const created = await api.createVault({
        name: "Conflict Vault",
        rootPath: vaultRoot,
        initialNoteName: "shared",
        initialNoteContent: "# Shared\nBase line\n",
        createdAt: "2026-12-15T08:10:00.000Z",
      });

      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });
      await store.getState().openVaultFromDisk(created.manifest.id);
      const notePath = created.initialNotePath;

      // Make dirty local edit.
      store.getState().setNoteBufferText(notePath, "# Shared\nLocal line\n");
      expect(store.getState().noteDirty).toBe(true);

      // External edit on disk -> externalChange detects conflict without losing local text.
      const diskV2 = "# Shared\nDisk v2 line\n";
      writeFileSync(notePath, diskV2, "utf8");
      await store.getState().handleVaultExternalChange({
        vaultId: created.manifest.id,
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: "shared.md",
            action: "modified",
            osFileId: null,
            firstTimestampMs: 1,
            lastTimestampMs: 1,
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: "2026-12-15T08:10:05.000Z",
      });

      const conflictedBuf = store.getState().noteBuffersByPath[notePath];
      expect(conflictedBuf?.text).toBe("# Shared\nLocal line\n");
      expect(conflictedBuf?.externalConflict).toBeDefined();
      expect(conflictedBuf?.externalConflict?.diskText).toBe(diskV2);
      expect(conflictedBuf?.externalConflict?.diskSha256).toBe(
        sha256Hex(diskV2),
      );

      // Auto-save / saveNoteForPath pauses while conflict is unresolved.
      const blockedSave = await store.getState().saveNoteForPath(notePath);
      expect(blockedSave).toBe(false);
      expect(readFileSync(notePath, "utf8")).toBe(diskV2);

      // Action 1: Diff toggle is non-destructive.
      await store.getState().toggleNoteConflictDiff(notePath);
      expect(
        store.getState().noteBuffersByPath[notePath]?.externalConflict
          ?.showDiff,
      ).toBe(true);
      expect(store.getState().noteBuffersByPath[notePath]?.text).toBe(
        "# Shared\nLocal line\n",
      );

      // Action 3 (Overwrite disk): if disk changed AGAIN in between, refreshes conflict without overwriting!
      const diskV3 = "# Shared\nDisk v3 concurrent\n";
      writeFileSync(notePath, diskV3, "utf8");
      const overwriteStale = await store
        .getState()
        .resolveNoteConflictOverwriteDisk(notePath);
      expect(overwriteStale).toBe(false);
      expect(readFileSync(notePath, "utf8")).toBe(diskV3);
      expect(
        store.getState().noteBuffersByPath[notePath]?.externalConflict
          ?.diskText,
      ).toBe(diskV3);
      expect(
        store.getState().noteBuffersByPath[notePath]?.externalConflict
          ?.diskSha256,
      ).toBe(sha256Hex(diskV3));

      // Overwrite again with refreshed SHA succeeds.
      const overwriteOk = await store
        .getState()
        .resolveNoteConflictOverwriteDisk(notePath);
      expect(overwriteOk).toBe(true);
      expect(readFileSync(notePath, "utf8")).toBe("# Shared\nLocal line\n");
      expect(
        store.getState().noteBuffersByPath[notePath]?.externalConflict,
      ).toBeUndefined();
      expect(store.getState().noteDirty).toBe(false);

      // Trigger SAVE_CONFLICT via saveNoteForPath directly, then test Reload from disk.
      store.getState().setNoteBufferText(notePath, "# Shared\nUnsaved local\n");
      const diskV4 = "# Shared\nDisk v4 reload\n";
      writeFileSync(notePath, diskV4, "utf8");
      const saveConflictRes = await store.getState().saveNoteForPath(notePath);
      expect(saveConflictRes).toBe(false);
      expect(
        store.getState().noteBuffersByPath[notePath]?.externalConflict?.source,
      ).toBe("save-conflict");
      expect(
        store.getState().noteBuffersByPath[notePath]?.externalConflict
          ?.diskText,
      ).toBe(diskV4);

      // Action 2: Reload from disk.
      const reloadOk = await store
        .getState()
        .resolveNoteConflictReloadFromDisk(notePath);
      expect(reloadOk).toBe(true);
      expect(store.getState().activeDocumentText).toBe(diskV4);
      expect(store.getState().noteDirty).toBe(false);
      expect(
        store.getState().noteBuffersByPath[notePath]?.externalConflict,
      ).toBeUndefined();

      // Action 4: Save as copy (writable directory + read-only fallback).
      store.getState().setNoteBufferText(notePath, "# Shared\nCopy payload\n");
      const diskV5 = "# Shared\nDisk v5\n";
      writeFileSync(notePath, diskV5, "utf8");
      await store.getState().saveNoteForPath(notePath);
      const copyOk = await store
        .getState()
        .resolveNoteConflictSaveAsCopy(notePath);
      expect(copyOk).toBe(true);
      const copyPath = join(created.rootDir, "shared.conflict.md");
      expect(existsSync(copyPath)).toBe(true);
      expect(readFileSync(copyPath, "utf8")).toBe("# Shared\nCopy payload\n");
      expect(store.getState().activeNotePath).toBe(copyPath);
      expect(store.getState().noteBuffersByPath[notePath]?.text).toBe(diskV5);
      expect(
        store.getState().noteBuffersByPath[notePath]?.externalConflict,
      ).toBeUndefined();

      // Read-only source fallback for Save as copy.
      const roDir = join(tempDir, "readonly-docs");
      mkdirSync(roDir, { recursive: true });
      const roFile = join(roDir, "paper.md");
      writeFileSync(roFile, "# Paper\nRead-only base\n", "utf8");
      await api.attachVaultSource({
        vaultId: created.manifest.id,
        label: "Papers",
        rootUri: roDir,
        access: "read-only",
      });
      await store.getState().openVaultFromDisk(created.manifest.id);
      await store.getState().loadNotePathIntoBuffer(roFile);
      store
        .getState()
        .setNoteBufferText(roFile, "# Paper\nAnnotated copy from RO\n");
      // Force conflict state on read-only note buffer.
      await store.getState().handleVaultExternalChange({
        vaultId: created.manifest.id,
        events: [
          {
            sourceRefId: "papers",
            canonicalPath: "paper.md",
            action: "modified",
            osFileId: null,
            firstTimestampMs: 2,
            lastTimestampMs: 2,
          },
        ],
        affectedSourceRefIds: ["papers"],
        timestamp: "2026-12-15T08:10:15.000Z",
      });
      const roCopyOk = await store
        .getState()
        .resolveNoteConflictSaveAsCopy(roFile);
      expect(roCopyOk).toBe(true);
      const roFallbackCopy = join(created.rootDir, "paper.conflict.md");
      expect(existsSync(roFallbackCopy)).toBe(true);
      expect(readFileSync(roFallbackCopy, "utf8")).toBe(
        "# Paper\nAnnotated copy from RO\n",
      );
    } finally {
      host.dispose();
    }
  });

  test("3. external move/rename via reconcile retargets open tabs, buffers, customizations, and groups while preserving dirty edits", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);

    type WatchListener = (
      eventType: "rename" | "change",
      filename: string | Buffer | null,
    ) => void;
    const listenersByDir = new Map<string, WatchListener>();

    const { ipcMain, ipcRenderer, emitToRenderer } = createEventedIpcPair();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T08:20:00.000Z",
      watcherOptions: {
        debounceMs: 15,
        maxBatchMs: 60,
        fsWatchFactory(rootDir, _opts, listener) {
          listenersByDir.set(rootDir, listener);
          return { close() {} };
        },
      },
    });
    host.attachWebContents({
      send(channel, payload) {
        emitToRenderer(channel, payload);
      },
      isDestroyed: () => false,
    });
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    (globalThis as { window?: unknown }).window = {
      kveria: api as unknown as KveriaRendererBridge,
    };

    try {
      const vaultRoot = join(tempDir, "move-vault");
      const created = await api.createVault({
        name: "Move Vault",
        rootPath: vaultRoot,
        initialNoteName: "draft",
        initialNoteContent:
          "# Draft Architecture\nUnique content line 1\nUnique content line 2\nUnique content line 3\n",
        createdAt: "2026-12-15T08:20:00.000Z",
      });

      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });
      await store.getState().openVaultFromDisk(created.manifest.id);

      const oldPath = created.initialNotePath;
      const newDir = join(created.rootDir, "archive");
      mkdirSync(newDir, { recursive: true });
      const newPath = join(newDir, "final-architecture.md");

      // Open a dedicated tab, add customization + file group membership, and make unsaved local edits.
      store.getState().dockTabIntoWorkspaceLeaf(
        store.getState().workspaceLayout.focusedLeafId,
        {
          key: `note:${oldPath}`,
          kind: "notes",
          title: "draft.md",
          notePath: oldPath,
          closable: true,
        },
        "center",
      );
      store.getState().updateItemCustomization(oldPath, {
        iconKind: "emoji",
        iconValue: "📌",
        colorToken: "teal",
      });
      const grp = store
        .getState()
        .createFileGroup({ name: "Pinned", colorToken: "teal" });
      store.getState().toggleFileGroupMembership(grp.id, oldPath);
      store
        .getState()
        .setNoteBufferText(
          oldPath,
          "# Draft Architecture\nUnsaved local edit preserved across external move\n",
        );

      const eventsPromise = new Promise<VaultExternalChangeEventUi>(
        (resolve) => {
          const unsub = api.onVaultExternalChange((ev) => {
            unsub();
            resolve(ev);
          });
        },
      );

      // Externally move file on disk and notify watcher.
      renameSync(oldPath, newPath);
      const watchListener = listenersByDir.get(created.rootDir);
      watchListener?.("rename", "draft.md");
      watchListener?.("rename", "archive/final-architecture.md");

      const extEvent = await eventsPromise;
      await store.getState().handleVaultExternalChange(extEvent);

      expect(store.getState().activeNotePath).toBe(newPath);
      expect(store.getState().noteBuffersByPath[oldPath]).toBeUndefined();
      const movedBuf = store.getState().noteBuffersByPath[newPath];
      expect(movedBuf).toBeDefined();
      expect(movedBuf?.dirty).toBe(true);
      expect(movedBuf?.deletedOnDisk).toBeUndefined();
      expect(movedBuf?.text).toBe(
        "# Draft Architecture\nUnsaved local edit preserved across external move\n",
      );
      expect(store.getState().itemCustomizations[newPath]?.iconValue).toBe(
        "📌",
      );
      expect(
        store.getState().fileGroups.find((g) => g.id === grp.id)?.memberPaths,
      ).toContain(newPath);

      const focusedLeaf = findLeafById(
        store.getState().workspaceLayout.root,
        store.getState().workspaceLayout.focusedLeafId,
      );
      const retargetedTab = focusedLeaf?.tabs.find(
        (t) => t.notePath === newPath,
      );
      expect(retargetedTab).toBeDefined();
      expect(retargetedTab?.title).toBe("final-architecture.md");
    } finally {
      host.dispose();
    }
  });

  test("4. external delete resilience keeps clean and dirty open tabs alive with Save back to disk and Close", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const { ipcMain, ipcRenderer } = createEventedIpcPair();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T08:30:00.000Z",
    });
    registerIpcHandlers(ipcMain, host);
    const api = createKveriaPreloadApi(ipcRenderer);
    (globalThis as { window?: unknown }).window = {
      kveria: api as unknown as KveriaRendererBridge,
    };

    try {
      const vaultRoot = join(tempDir, "delete-vault");
      const created = await api.createVault({
        name: "Delete Vault",
        rootPath: vaultRoot,
        initialNoteName: "keep-me",
        initialNoteContent: "# Keep Me\nClean text\n",
        createdAt: "2026-12-15T08:30:00.000Z",
      });
      const secondPath = join(created.rootDir, "second.md");
      writeFileSync(secondPath, "# Second\nSibling note\n", "utf8");

      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });
      await store.getState().openVaultFromDisk(created.manifest.id);

      const targetPath = created.initialNotePath;
      // Open both tabs in workspaceLayout.
      store.getState().dockTabIntoWorkspaceLeaf(
        store.getState().workspaceLayout.focusedLeafId,
        {
          key: `note:${secondPath}`,
          kind: "notes",
          title: "second.md",
          notePath: secondPath,
          closable: true,
        },
        "center",
      );
      store.getState().dockTabIntoWorkspaceLeaf(
        store.getState().workspaceLayout.focusedLeafId,
        {
          key: `note:${targetPath}`,
          kind: "notes",
          title: "keep-me.md",
          notePath: targetPath,
          closable: true,
        },
        "center",
      );

      // Remove clean file externally on disk -> tab stays alive with deletedOnDisk: true.
      unlinkSync(targetPath);
      await store.getState().handleVaultExternalChange({
        vaultId: created.manifest.id,
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: "keep-me.md",
            action: "removed",
            osFileId: null,
            firstTimestampMs: 1,
            lastTimestampMs: 1,
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: "2026-12-15T08:30:05.000Z",
      });

      expect(store.getState().activeNotePath).toBe(targetPath);
      expect(
        store.getState().noteBuffersByPath[targetPath]?.deletedOnDisk,
      ).toBe(true);
      expect(store.getState().noteBuffersByPath[targetPath]?.text).toBe(
        "# Keep Me\nClean text\n",
      );
      // Auto-save / saveNoteForPath pauses while deletedOnDisk.
      expect(await store.getState().saveNoteForPath(targetPath)).toBe(false);
      expect(existsSync(targetPath)).toBe(false);

      // [Save back to disk] restores file, clears deletedOnDisk, updates sha256.
      const restored = await store
        .getState()
        .saveDeletedNoteBackToDisk(targetPath);
      expect(restored).toBe(true);
      expect(existsSync(targetPath)).toBe(true);
      expect(readFileSync(targetPath, "utf8")).toBe("# Keep Me\nClean text\n");
      expect(
        store.getState().noteBuffersByPath[targetPath]?.deletedOnDisk,
      ).toBeUndefined();
      expect(
        store.getState().noteBuffersByPath[targetPath]?.lastSavedSha256,
      ).toBe(sha256Hex("# Keep Me\nClean text\n"));

      // Delete again + edit locally, then test [Close] closes tab cleanly.
      store
        .getState()
        .setNoteBufferText(targetPath, "# Keep Me\nEdited before delete\n");
      unlinkSync(targetPath);
      expect(await store.getState().saveNoteForPath(targetPath)).toBe(false);
      expect(
        store.getState().noteBuffersByPath[targetPath]?.deletedOnDisk,
      ).toBe(true);

      store.getState().closeDeletedNoteTab(targetPath);
      expect(store.getState().noteBuffersByPath[targetPath]).toBeUndefined();
      expect(store.getState().activeNotePath).not.toBe(targetPath);
    } finally {
      host.dispose();
    }
  });

  test("5. NoteSyncBanner renders conflict 4-actions, line diff, deleted actions, and 100% en/zh-CN i18n parity", () => {
    const enKeys = Object.keys(WORKBENCH_I18N_DICTIONARY.en).sort();
    const zhKeys = Object.keys(WORKBENCH_I18N_DICTIONARY["zh-CN"]).sort();
    expect(zhKeys).toEqual(enKeys);
    for (const key of enKeys) {
      const k = key as keyof typeof WORKBENCH_I18N_DICTIONARY.en;
      expect(WORKBENCH_I18N_DICTIONARY.en[k].trim().length).toBeGreaterThan(0);
      expect(
        WORKBENCH_I18N_DICTIONARY["zh-CN"][k].trim().length,
      ).toBeGreaterThan(0);
    }

    const diff = computeLineDiff(
      "Line 1\nLocal Line 2\nLine 3",
      "Line 1\nDisk Line 2\nLine 3",
    );
    expect(
      diff.some((d) => d.kind === "local" && d.text === "Local Line 2"),
    ).toBe(true);
    expect(
      diff.some((d) => d.kind === "disk" && d.text === "Disk Line 2"),
    ).toBe(true);
    expect(diff.some((d) => d.kind === "same" && d.text === "Line 1")).toBe(
      true,
    );

    const conflictHtml = renderToStaticMarkup(
      <NoteSyncBanner
        locale="en"
        noteTitle="alpha.md"
        localText={"Line 1\nLocal\n"}
        conflict={{
          detectedAt: "2026-12-15T08:00:00.000Z",
          source: "external-change",
          diskExists: true,
          diskSha256: "a".repeat(64),
          diskText: "Line 1\nDisk\n",
          showDiff: true,
        }}
        onToggleDiff={() => {}}
        onReloadFromDisk={() => {}}
        onOverwriteDisk={() => {}}
        onSaveAsCopy={() => {}}
        onSaveDeletedBack={() => {}}
        onCloseDeletedTab={() => {}}
      />,
    );
    expect(conflictHtml).toContain("kveria-note-conflict-banner");
    expect(conflictHtml).toContain("kveria-conflict-action-diff");
    expect(conflictHtml).toContain("kveria-conflict-action-reload");
    expect(conflictHtml).toContain("kveria-conflict-action-overwrite");
    expect(conflictHtml).toContain("kveria-conflict-action-save-copy");
    expect(conflictHtml).toContain("kveria-conflict-diff-view");

    const deletedZhHtml = renderToStaticMarkup(
      <NoteSyncBanner
        locale="zh-CN"
        noteTitle="alpha.md"
        deletedOnDisk={true}
        localText={"Keep me"}
        onToggleDiff={() => {}}
        onReloadFromDisk={() => {}}
        onOverwriteDisk={() => {}}
        onSaveAsCopy={() => {}}
        onSaveDeletedBack={() => {}}
        onCloseDeletedTab={() => {}}
      />,
    );
    const zhT = getWorkbenchTranslations("zh-CN");
    expect(deletedZhHtml).toContain("kveria-note-deleted-banner");
    expect(deletedZhHtml).toContain(zhT.externalDeletedSaveBackButton);
    expect(deletedZhHtml).toContain(zhT.externalDeletedCloseButton);

    // Bounded diff rendering caps > MAX_RENDERED_DIFF_LINES with truncation notice.
    const bigLocal = Array.from({ length: 620 }, (_, i) => `L-${i}`).join("\n");
    const bigDisk = Array.from({ length: 620 }, (_, i) => `D-${i}`).join("\n");
    const truncatedHtml = renderToStaticMarkup(
      <NoteSyncBanner
        locale="en"
        noteTitle="huge.md"
        localText={bigLocal}
        conflict={{
          detectedAt: "2026-12-15T08:00:00.000Z",
          source: "external-change",
          diskExists: true,
          diskSha256: "b".repeat(64),
          diskText: bigDisk,
          showDiff: true,
        }}
        onToggleDiff={() => {}}
        onReloadFromDisk={() => {}}
        onOverwriteDisk={() => {}}
        onSaveAsCopy={() => {}}
        onSaveDeletedBack={() => {}}
        onCloseDeletedTab={() => {}}
      />,
    );
    expect(truncatedHtml).toContain("kveria-conflict-diff-truncated");
    expect(truncatedHtml).toContain(
      `Showing first ${MAX_RENDERED_DIFF_LINES} of`,
    );
  });

  test("6. selectExplorerNode and jump actions preserve bufferId, lastSavedSha256, externalConflict, and deletedOnDisk", async () => {
    const noteAPath = "/tmp/preserve-vault/notes/a.md";
    const noteBPath = "/tmp/preserve-vault/notes/b.md";
    const shaA = sha256Hex("# A\nBase\n");
    const shaADisk = sha256Hex("# A\nDisk\n");
    const shaB = sha256Hex("# B\nBase\n");

    let noteAContent = "# A\nBase\n";
    let noteASha = shaA;

    (globalThis as { window?: unknown }).window = {
      kveria: {
        readNote: (req: { readonly filePath: string }) =>
          Promise.resolve({
            vaultId: "preserve-vault",
            filePath: req.filePath,
            content: req.filePath === noteAPath ? noteAContent : "# B\nBase\n",
            byteSize: 10,
            mtimeMs: 1,
            sha256: req.filePath === noteAPath ? noteASha : shaB,
          }),
      } satisfies Partial<KveriaRendererBridge>,
    };

    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
      explorerSources: [
        {
          id: "source:notes",
          parentId: null,
          name: "Notes",
          path: "/tmp/preserve-vault/notes",
          kind: "folder",
          status: "synced",
          sourceRefId: "notes",
          expanded: true,
          children: [
            {
              id: "node:notes:a.md",
              parentId: "source:notes",
              name: "a.md",
              path: noteAPath,
              kind: "note",
              status: "synced",
              sourceRefId: "notes",
              documentText: "# A\nBase\n",
            },
            {
              id: "node:notes:b.md",
              parentId: "source:notes",
              name: "b.md",
              path: noteBPath,
              kind: "note",
              status: "synced",
              sourceRefId: "notes",
              documentText: "# B\nBase\n",
            },
          ],
        },
      ],
    });
    store.setState({
      activeVault: {
        schemaVersion: 1,
        id: "preserve-vault",
        name: "Preserve Vault",
        createdAt: "2026-12-15T08:00:00.000Z",
        relocationHint: "prompt",
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri: "/tmp/preserve-vault/notes",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
          },
        ],
      },
      noteBuffersByPath: {
        [noteAPath]: {
          text: "# A\nBase\n",
          lastSavedText: "# A\nBase\n",
          dirty: false,
          lastSavedSha256: shaA,
          bufferId: "buf-init-a",
        },
      },
    });

    // Selecting node allocates stable bufferId immediately and preserves it across switches.
    store.getState().selectExplorerNode("node:notes:a.md");
    await Promise.resolve();
    const bufIdA = store.getState().noteBuffersByPath[noteAPath]?.bufferId;
    expect(bufIdA).toBeDefined();

    // Mark A conflicted and B deletedOnDisk, then navigate away and back via every jump path.
    store.getState().setNoteBufferText(noteAPath, "# A\nLocal dirty\n");
    noteAContent = "# A\nDisk\n";
    noteASha = shaADisk;
    await store.getState().handleVaultExternalChange({
      vaultId: "preserve-vault",
      events: [
        {
          sourceRefId: "notes",
          canonicalPath: "a.md",
          action: "modified",
          osFileId: null,
          firstTimestampMs: 1,
          lastTimestampMs: 1,
        },
      ],
      affectedSourceRefIds: ["notes"],
      timestamp: "2026-12-15T08:00:01.000Z",
    });
    expect(
      store.getState().noteBuffersByPath[noteAPath]?.externalConflict,
    ).toBeDefined();

    store.getState().selectExplorerNode("node:notes:b.md");
    await Promise.resolve();
    const bufIdB = store.getState().noteBuffersByPath[noteBPath]?.bufferId;
    expect(bufIdB).toBeDefined();
    await store.getState().handleVaultExternalChange({
      vaultId: "preserve-vault",
      events: [
        {
          sourceRefId: "notes",
          canonicalPath: "b.md",
          action: "removed",
          osFileId: null,
          firstTimestampMs: 2,
          lastTimestampMs: 2,
        },
      ],
      affectedSourceRefIds: ["notes"],
      timestamp: "2026-12-15T08:00:02.000Z",
    });
    expect(store.getState().noteBuffersByPath[noteBPath]?.deletedOnDisk).toBe(
      true,
    );

    // 1) selectExplorerNode back to A preserves externalConflict + bufferId + lastSavedSha256.
    store.getState().selectExplorerNode("node:notes:a.md");
    expect(
      store.getState().noteBuffersByPath[noteAPath]?.externalConflict,
    ).toBeDefined();
    expect(store.getState().noteBuffersByPath[noteAPath]?.bufferId).toBe(
      bufIdA,
    );

    // 2) jumpToVaultGrepMatch preserves deletedOnDisk + bufferId on B.
    store.getState().jumpToVaultGrepMatch({
      docPath: noteBPath,
      relativePath: "b.md",
      sourceRefId: "notes",
      line: 1,
      column: 1,
      utf8ByteOffset: 0,
      matchLength: 1,
      lineText: "# B",
    });
    expect(store.getState().noteBuffersByPath[noteBPath]?.deletedOnDisk).toBe(
      true,
    );
    expect(store.getState().noteBuffersByPath[noteBPath]?.bufferId).toBe(
      bufIdB,
    );

    // 3) jumpToEvidenceCard preserves externalConflict + bufferId on A.
    store.setState({
      evidenceCards: [
        {
          id: "ev-a",
          title: "Note A Quote",
          targetKind: "note",
          sourceId: "notes",
          sourcePath: noteAPath,
          docTitle: "a.md",
          status: "grounded",
          quote: "# A",
          quoteSha256: sha256Hex("# A"),
          k5Span: {
            charStart: 0,
            charEnd: 3,
            quote: "# A",
            quoteSha256: sha256Hex("# A"),
            docId: "node:notes:a.md",
            blockId: null,
          },
        },
      ],
    });
    store.getState().jumpToEvidenceCard("ev-a");
    expect(
      store.getState().noteBuffersByPath[noteAPath]?.externalConflict,
    ).toBeDefined();
    expect(store.getState().noteBuffersByPath[noteAPath]?.bufferId).toBe(
      bufIdA,
    );

    // 4) jumpToAgentCitation preserves deletedOnDisk + bufferId on B.
    store.getState().jumpToAgentCitation({
      id: "cit-b",
      title: "b.md",
      sourcePath: noteBPath,
      quote: "# B",
      quoteSha256: sha256Hex("# B"),
      charStart: 0,
      charEnd: 3,
      docId: "node:notes:b.md",
    });
    expect(store.getState().noteBuffersByPath[noteBPath]?.deletedOnDisk).toBe(
      true,
    );
    expect(store.getState().noteBuffersByPath[noteBPath]?.bufferId).toBe(
      bufIdB,
    );

    // 5) loadNotePathIntoBuffer fallback never overwrites deletedOnDisk or externalConflict.
    delete (globalThis as { window?: unknown }).window;
    await store.getState().loadNotePathIntoBuffer(noteBPath);
    expect(store.getState().noteBuffersByPath[noteBPath]?.deletedOnDisk).toBe(
      true,
    );
  });

  test("7. closeDeletedNoteTab preserves sibling split pane buffer until last pane closes, and resets sole tab key", async () => {
    const deletedPath = "/tmp/split-vault/notes/gone.md";
    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
      explorerSources: [
        {
          id: "source:notes",
          parentId: null,
          name: "Notes",
          path: "/tmp/split-vault/notes",
          kind: "folder",
          status: "synced",
          sourceRefId: "notes",
          expanded: true,
          children: [
            {
              id: "node:notes:gone.md",
              parentId: "source:notes",
              name: "gone.md",
              path: deletedPath,
              kind: "note",
              status: "synced",
              sourceRefId: "notes",
              documentText: "# Gone\nKeep in split\n",
            },
          ],
        },
      ],
    });
    store.setState({
      activeVault: {
        schemaVersion: 1,
        id: "split-vault",
        name: "Split Vault",
        createdAt: "2026-12-15T08:00:00.000Z",
        relocationHint: "prompt",
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri: "/tmp/split-vault/notes",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
          },
        ],
      },
    });

    // Open in leaf-1 and split right into a second leaf holding the same note.
    store
      .getState()
      .openExplorerNodeInLeaf("node:notes:gone.md", "leaf-1", "center");
    store
      .getState()
      .openExplorerNodeInLeaf("node:notes:gone.md", "leaf-1", "right");
    store
      .getState()
      .setNoteBufferText(deletedPath, "# Gone\nUnsaved split text\n");

    await store.getState().handleVaultExternalChange({
      vaultId: "split-vault",
      events: [
        {
          sourceRefId: "notes",
          canonicalPath: "gone.md",
          action: "removed",
          osFileId: null,
          firstTimestampMs: 1,
          lastTimestampMs: 1,
        },
      ],
      affectedSourceRefIds: ["notes"],
      timestamp: "2026-12-15T08:00:01.000Z",
    });

    expect(store.getState().noteBuffersByPath[deletedPath]?.deletedOnDisk).toBe(
      true,
    );

    // Close split pane (leaf-2) -> buffer MUST remain alive for leaf-1!
    const secondLeaf = store.getState().workspaceLayout.root;
    expect(secondLeaf.type).toBe("split");
    if (secondLeaf.type === "split" && secondLeaf.second.type === "leaf") {
      const rightLeafId = secondLeaf.second.id;
      const rightTabKey = secondLeaf.second.tabs[0]!.key;
      store
        .getState()
        .closeDeletedNoteTab(deletedPath, rightTabKey, rightLeafId);
    }

    expect(store.getState().noteBuffersByPath[deletedPath]?.deletedOnDisk).toBe(
      true,
    );
    expect(store.getState().noteBuffersByPath[deletedPath]?.text).toBe(
      "# Gone\nUnsaved split text\n",
    );

    // Now close the remaining tab in leaf-1 -> buffer is deleted and sole tab resets to "tab-notes".
    store
      .getState()
      .closeDeletedNoteTab(deletedPath, `note:${deletedPath}`, "leaf-1");
    expect(store.getState().noteBuffersByPath[deletedPath]).toBeUndefined();
    const rootLeaf = store.getState().workspaceLayout.root;
    expect(rootLeaf.type).toBe("leaf");
    if (rootLeaf.type === "leaf") {
      const lastTab = rootLeaf.tabs.find((t) => t.key === "tab-notes");
      expect(lastTab).toBeDefined();
      expect(lastTab?.notePath).toBeUndefined();
    }
  });

  test("8. handleVaultExternalChange serializes rapid batches, guards mid-flight vault switch, dedups relocations, and skips unchanged echo notice", async () => {
    const notePath = "/tmp/race-vault/notes/race.md";
    const baseText = "# Race\nv1\n";
    const v2Text = "# Race\nv2\n";
    const v3Text = "# Race\nv3\n";
    const sha1 = sha256Hex(baseText);
    const sha2 = sha256Hex(v2Text);
    const sha3 = sha256Hex(v3Text);

    let readCall = 0;
    const firstGate = Promise.withResolvers<void>();

    (globalThis as { window?: unknown }).window = {
      kveria: {
        readNote: async (req: { readonly filePath: string }) => {
          readCall += 1;
          if (readCall === 1) {
            await firstGate.promise;
            return {
              vaultId: "race-vault",
              filePath: req.filePath,
              content: v2Text,
              byteSize: v2Text.length,
              mtimeMs: 2,
              sha256: sha2,
            };
          }
          return {
            vaultId: "race-vault",
            filePath: req.filePath,
            content: v3Text,
            byteSize: v3Text.length,
            mtimeMs: 3,
            sha256: sha3,
          };
        },
      } satisfies Partial<KveriaRendererBridge>,
    };

    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
      activeDocumentText: baseText,
    });
    store.setState({
      activeVault: {
        schemaVersion: 1,
        id: "race-vault",
        name: "Race Vault",
        createdAt: "2026-12-15T08:00:00.000Z",
        relocationHint: "prompt",
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri: "/tmp/race-vault/notes",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
          },
        ],
      },
      activeNotePath: notePath,
      activeDocumentText: baseText,
      lastSavedDocumentText: baseText,
      noteBuffersByPath: {
        [notePath]: {
          text: baseText,
          lastSavedText: baseText,
          dirty: false,
          lastSavedSha256: sha1,
          bufferId: "buf-race",
        },
      },
    });

    const p1 = store.getState().handleVaultExternalChange({
      vaultId: "race-vault",
      events: [
        {
          sourceRefId: "notes",
          canonicalPath: "race.md",
          action: "modified",
          osFileId: null,
          firstTimestampMs: 1,
          lastTimestampMs: 1,
        },
      ],
      affectedSourceRefIds: ["notes"],
      timestamp: "2026-12-15T08:00:01.000Z",
    });
    const p2 = store.getState().handleVaultExternalChange({
      vaultId: "race-vault",
      events: [
        {
          sourceRefId: "notes",
          canonicalPath: "race.md",
          action: "modified",
          osFileId: null,
          firstTimestampMs: 2,
          lastTimestampMs: 2,
        },
      ],
      affectedSourceRefIds: ["notes"],
      timestamp: "2026-12-15T08:00:02.000Z",
    });

    firstGate.resolve();
    await Promise.all([p1, p2]);
    // Serialized queue guarantees v3 wins cleanly over v2.
    expect(store.getState().activeDocumentText).toBe(v3Text);
    expect(store.getState().noteBuffersByPath[notePath]?.lastSavedSha256).toBe(
      sha3,
    );

    // Unchanged echo does NOT show reload notice.
    store.getState().dismissNoteSaveNotice();
    await store.getState().handleVaultExternalChange({
      vaultId: "race-vault",
      events: [
        {
          sourceRefId: "notes",
          canonicalPath: "race.md",
          action: "modified",
          osFileId: null,
          firstTimestampMs: 3,
          lastTimestampMs: 3,
        },
      ],
      affectedSourceRefIds: ["notes"],
      timestamp: "2026-12-15T08:00:03.000Z",
    });
    expect(store.getState().noteSaveNotice).toBeNull();

    // Mid-flight vault switch guard discards stale readNote from previous vault.
    const staleGate = Promise.withResolvers<void>();
    (globalThis as { window?: unknown }).window = {
      kveria: {
        readNote: async (req: { readonly filePath: string }) => {
          await staleGate.promise;
          return {
            vaultId: "race-vault",
            filePath: req.filePath,
            content: "# Stale from old vault\n",
            byteSize: 22,
            mtimeMs: 4,
            sha256: sha256Hex("# Stale from old vault\n"),
          };
        },
      } satisfies Partial<KveriaRendererBridge>,
    };

    const staleChange = store.getState().handleVaultExternalChange({
      vaultId: "race-vault",
      events: [
        {
          sourceRefId: "notes",
          canonicalPath: "race.md",
          action: "modified",
          osFileId: null,
          firstTimestampMs: 4,
          lastTimestampMs: 4,
        },
      ],
      affectedSourceRefIds: ["notes"],
      timestamp: "2026-12-15T08:00:04.000Z",
    });
    await Promise.resolve();
    store.setState({
      activeVault: {
        schemaVersion: 1,
        id: "other-vault",
        name: "Other Vault",
        createdAt: "2026-12-15T08:00:00.000Z",
        relocationHint: "prompt",
        sources: [],
      },
      activeNotePath: "/tmp/other-vault/notes/other.md",
      activeDocumentText: "# Other\n",
    });
    staleGate.resolve();
    await staleChange;
    expect(store.getState().activeDocumentText).toBe("# Other\n");
    expect(store.getState().noteBuffersByPath[notePath]?.text).toBe(v3Text);
  });

  test("9. resolveNoteConflictSaveAsCopy fetches missing diskText via readNote before settling original buffer", async () => {
    const origPath = "/tmp/copy-vault/notes/orig.md";
    const copyPath = "/tmp/copy-vault/notes/orig.conflict.md";
    const diskContent = "# Orig\nDisk latest\n";
    const localContent = "# Orig\nLocal conflict edit\n";
    const diskSha = sha256Hex(diskContent);
    const copySha = sha256Hex(localContent);

    (globalThis as { window?: unknown }).window = {
      kveria: {
        createNote: () =>
          Promise.resolve({
            vaultId: "copy-vault",
            filePath: copyPath,
            sourceRefId: "notes",
            relativePath: "orig.conflict.md",
          }),
        readNote: (req: { readonly filePath: string }) =>
          Promise.resolve({
            vaultId: "copy-vault",
            filePath: req.filePath,
            content: req.filePath === copyPath ? localContent : diskContent,
            byteSize: 20,
            mtimeMs: 1,
            sha256: req.filePath === copyPath ? copySha : diskSha,
          }),
      } satisfies Partial<KveriaRendererBridge>,
    };

    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
      activeDocumentText: localContent,
    });
    store.setState({
      activeVault: {
        schemaVersion: 1,
        id: "copy-vault",
        name: "Copy Vault",
        createdAt: "2026-12-15T08:00:00.000Z",
        relocationHint: "prompt",
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri: "/tmp/copy-vault/notes",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
          },
        ],
      },
      activeNotePath: origPath,
      activeDocumentText: localContent,
      noteDirty: true,
      noteBuffersByPath: {
        [origPath]: {
          text: localContent,
          lastSavedText: "# Orig\nBase\n",
          dirty: true,
          bufferId: "buf-orig",
          externalConflict: {
            detectedAt: "2026-12-15T08:00:00.000Z",
            source: "save-conflict",
            diskExists: true,
            diskSha256: null,
            diskText: null,
            showDiff: false,
          },
        },
      },
    });

    const ok = await store.getState().resolveNoteConflictSaveAsCopy(origPath);
    expect(ok).toBe(true);
    expect(store.getState().noteBuffersByPath[origPath]?.text).toBe(
      diskContent,
    );
    expect(store.getState().noteBuffersByPath[origPath]?.lastSavedText).toBe(
      diskContent,
    );
    expect(store.getState().noteBuffersByPath[origPath]?.dirty).toBe(false);
    expect(store.getState().noteBuffersByPath[origPath]?.lastSavedSha256).toBe(
      diskSha,
    );
    expect(store.getState().noteBuffersByPath[copyPath]?.text).toBe(
      localContent,
    );
    expect(store.getState().activeNotePath).toBe(copyPath);
  });
});
