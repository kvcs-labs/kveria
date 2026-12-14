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
  allocateNextAvailableSegmentName,
  DEFAULT_PROFILE_APPEARANCE,
  DEFAULT_PROFILE_EDITOR_BEHAVIOR,
  parseVaultManifestJsonc,
  type VaultManifest,
} from "@kveria/core";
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
  SettingsDialog,
  VaultExplorer,
  WORKBENCH_I18N_DICTIONARY,
  getWorkbenchTranslations,
} from "../../apps/desktop/src/workbench/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-vault-creation-ux-"): string {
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

describe("Vault Context-Aware Creation UX, Access Policy & File Groups (KVR-0056)", () => {
  test("1. allocateNextAvailableSegmentName auto-increments exact and case-only collisions without node:fs", () => {
    const first = allocateNextAvailableSegmentName("Untitled.md", ["notes.md"]);
    expect(first).toEqual({ name: "Untitled.md", collided: false });

    const second = allocateNextAvailableSegmentName("Untitled.md", [
      "Untitled.md",
      "Untitled 1.md",
    ]);
    expect(second).toEqual({
      name: "Untitled 2.md",
      collided: true,
      collisionReason: "exact",
    });

    const caseCollision = allocateNextAvailableSegmentName("Untitled.md", [
      "untitled.md",
    ]);
    expect(caseCollision).toEqual({
      name: "Untitled 1.md",
      collided: true,
      collisionReason: "case-only",
    });

    const generic = allocateNextAvailableSegmentName("diagram.mermaid", [
      "diagram.mermaid",
    ]);
    expect(generic).toEqual({
      name: "diagram 1.mermaid",
      collided: true,
      collisionReason: "exact",
    });

    const folder = allocateNextAvailableSegmentName("Untitled", [
      "Untitled",
      "Untitled 1",
    ]);
    expect(folder).toEqual({
      name: "Untitled 2",
      collided: true,
      collisionReason: "exact",
    });
  });

  test("2. end-to-end Electron IPC: active-folder vs always-default placement, Read-Only fallback, generic files, auto-increment, inline rename + link rewrite, File Group auto-membership, and glob warnings", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-14T18:30:00.000Z",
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

      const createdVault = await api.createVault({
        name: "Creation UX Vault",
        id: "creation-ux",
        newFilePlacement: "active-folder",
      });
      const vaultNotesDir = createdVault.rootDir;
      const projectsDir = join(vaultNotesDir, "projects");
      const draftsDir = join(vaultNotesDir, "drafts");
      mkdirSync(projectsDir, { recursive: true });
      mkdirSync(draftsDir, { recursive: true });

      const roDir = join(baseDir, "external-ro");
      const rwDir = join(baseDir, "external-rw");
      mkdirSync(roDir, { recursive: true });
      mkdirSync(rwDir, { recursive: true });
      writeFileSync(join(roDir, "reference.md"), "# Read-Only Spec\n", "utf8");
      writeFileSync(join(rwDir, "scratch.md"), "# Scratch\n", "utf8");

      // Update default notes source excludeGlobs to verify excludeGlobs warning in addition to includeGlobs.
      const manifestWithDraftsExclude: VaultManifest = {
        ...createdVault.manifest,
        sources: createdVault.manifest.sources.map((s) =>
          s.id === "notes"
            ? {
                ...s,
                excludeGlobs: [...s.excludeGlobs, "**/drafts/**"],
              }
            : s,
        ),
      };
      host.store.saveVaultManifest(
        manifestWithDraftsExclude,
        createdVault.manifestPath,
      );
      await api.openVault({ vaultIdOrPath: createdVault.manifestPath });

      const store = createWorkbenchStore({ isFirstLaunch: false });
      await store.getState().hydrateFromBridge();

      // Attach external Read-Only and Read & Write folders and verify persistence in *.vault.jsonc.
      const attachedRo = await store.getState().attachExternalFolder({
        rootUri: roDir,
        access: "read-only",
        label: "Spec Archive",
      });
      expect(attachedRo?.access).toBe("read-only");

      const attachedRw = await store.getState().attachExternalFolder({
        rootUri: rwDir,
        access: "read-write",
        label: "Team Notes",
      });
      expect(attachedRw?.access).toBe("read-write");

      const persistedManifest = parseVaultManifestJsonc(
        readFileSync(createdVault.manifestPath, "utf8"),
      ) as VaultManifest;
      expect(
        persistedManifest.sources.find((s) => s.id === attachedRo!.id)?.access,
      ).toBe("read-only");
      expect(
        persistedManifest.sources.find((s) => s.id === attachedRw!.id)?.access,
      ).toBe("read-write");

      // A) Active-folder placement creates inside selected writable folder ("projects").
      const projectsNode = store
        .getState()
        .explorerSources.flatMap((n) => n.children ?? [])
        .find((n) => n.name === "projects");
      expect(projectsNode).toBeDefined();
      store.getState().toggleExplorerFolder(projectsNode!.id);

      const okInActive = await store.getState().createNewNote("sprint-plan.md");
      expect(okInActive).toBe(true);
      expect(store.getState().activeNotePath).toBe(
        join(projectsDir, "sprint-plan.md"),
      );
      expect(existsSync(join(projectsDir, "sprint-plan.md"))).toBe(true);

      // B) Active note inside writable external folder resolves there too.
      const rwScratchNode = store
        .getState()
        .explorerSources.flatMap((n) => n.children ?? [])
        .find((n) => n.path === join(rwDir, "scratch.md"));
      expect(rwScratchNode).toBeDefined();
      store.getState().selectExplorerNode(rwScratchNode!.id);

      const okInRw = await store.getState().createNewNote("rw-followup.md");
      expect(okInRw).toBe(true);
      expect(store.getState().activeNotePath).toBe(
        join(rwDir, "rw-followup.md"),
      );

      // C) Active note inside Read-Only external folder falls back cleanly to Vault Home ./notes + surfaces banner.
      const roRefNode = store
        .getState()
        .explorerSources.flatMap((n) => n.children ?? [])
        .find((n) => n.path === join(roDir, "reference.md"));
      expect(roRefNode).toBeDefined();
      store.getState().selectExplorerNode(roRefNode!.id);

      const okRoFallback = await store
        .getState()
        .createNewNote("notes-on-spec.md");
      expect(okRoFallback).toBe(true);
      expect(store.getState().activeNotePath).toBe(
        join(vaultNotesDir, "notes-on-spec.md"),
      );
      expect(existsSync(join(roDir, "notes-on-spec.md"))).toBe(false);
      expect(store.getState().creationWarning?.reason).toBe(
        "read-only-fallback",
      );

      // D) Toggle Vault setting to "always-default": persists to *.vault.jsonc and ignores active writable folder.
      const settingsOk = await store.getState().updateVaultSettings({
        newFilePlacement: "always-default",
      });
      expect(settingsOk).toBe(true);
      expect(store.getState().activeVault?.newFilePlacement).toBe(
        "always-default",
      );
      const manifestAfterToggle = parseVaultManifestJsonc(
        readFileSync(createdVault.manifestPath, "utf8"),
      ) as VaultManifest;
      expect(manifestAfterToggle.newFilePlacement).toBe("always-default");

      store.getState().selectExplorerNode(rwScratchNode!.id);
      const okAlwaysDefault = await store
        .getState()
        .createNewNote("global-inbox.md");
      expect(okAlwaysDefault).toBe(true);
      expect(store.getState().activeNotePath).toBe(
        join(vaultNotesDir, "global-inbox.md"),
      );
      expect(store.getState().creationWarning).toBeNull();

      // Switch back to active-folder and test Untitled.md -> Untitled 1.md -> Untitled 2.md auto-increment.
      await store.getState().updateVaultSettings({
        newFilePlacement: "active-folder",
      });
      const notesRootNode = store
        .getState()
        .explorerSources.find((n) => n.sourceRefId === "notes");
      store.getState().toggleExplorerFolder(notesRootNode!.id);

      await store
        .getState()
        .createNewNote("Untitled.md", undefined, undefined, {
          autoRenameOnCollision: true,
        });
      expect(store.getState().activeNotePath).toBe(
        join(vaultNotesDir, "Untitled.md"),
      );
      await store
        .getState()
        .createNewNote("Untitled.md", undefined, undefined, {
          autoRenameOnCollision: true,
        });
      expect(store.getState().activeNotePath).toBe(
        join(vaultNotesDir, "Untitled 1.md"),
      );
      await store
        .getState()
        .createNewNote("Untitled.md", undefined, undefined, {
          autoRenameOnCollision: true,
        });
      expect(store.getState().activeNotePath).toBe(
        join(vaultNotesDir, "Untitled 2.md"),
      );

      // E) Generic New File... (.json / .ts / .mermaid) preserves extension & surfaces includeGlobs warning.
      const okGeneric = await store
        .getState()
        .createNewFile("config.json", undefined, undefined, {
          autoRenameOnCollision: true,
        });
      expect(okGeneric).toBe(true);
      expect(store.getState().activeNotePath).toBe(
        join(vaultNotesDir, "config.json"),
      );
      expect(store.getState().creationWarning?.reason).toBe("glob-hidden");
      expect(store.getState().creationWarning?.relativePath).toBe(
        "config.json",
      );

      // F) excludeGlobs warning when creating inside "drafts/" folder.
      const draftsNode = store
        .getState()
        .explorerSources.flatMap((n) => n.children ?? [])
        .find((n) => n.name === "drafts");
      expect(draftsNode).toBeDefined();
      store.getState().toggleExplorerFolder(draftsNode!.id);
      await store.getState().createNewNote("hidden-draft.md");
      expect(store.getState().creationWarning?.reason).toBe("glob-hidden");
      expect(store.getState().creationWarning?.relativePath).toBe(
        "drafts/hidden-draft.md",
      );

      // G) New Folder + collision auto-increment ("Untitled" -> "Untitled 1").
      store.getState().toggleExplorerFolder(notesRootNode!.id);
      const okFolder0 = await store
        .getState()
        .createNewFolder("Untitled", undefined, undefined, {
          autoRenameOnCollision: true,
        });
      const okFolder1 = await store
        .getState()
        .createNewFolder("Untitled", undefined, undefined, {
          autoRenameOnCollision: true,
        });
      expect(okFolder0).toBe(true);
      expect(okFolder1).toBe(true);
      expect(existsSync(join(vaultNotesDir, "Untitled"))).toBe(true);
      expect(existsSync(join(vaultNotesDir, "Untitled 1"))).toBe(true);

      // H) Virtual File Group auto-membership on creation in Clusters mode.
      const group = store.getState().createFileGroup({
        name: "Core Specs",
        colorToken: "teal",
        iconEmoji: "📘",
      });
      store.getState().setExplorerViewMode("clusters");
      store.getState().setActiveFileGroupId(group.id);
      const okGroupNote = await store
        .getState()
        .createNewNote("group-member.md");
      expect(okGroupNote).toBe(true);
      const expectedGroupPath = join(vaultNotesDir, "group-member.md");
      expect(store.getState().activeNotePath).toBe(expectedGroupPath);
      const updatedGroup = store
        .getState()
        .fileGroups.find((g) => g.id === group.id);
      expect(updatedGroup?.memberPaths).toContain(expectedGroupPath);
      expect(store.getState().creationWarning).toBeNull();

      // I) Rename item via IPC updates disk path, incoming wiki-links, File Group memberPaths, and activeNotePath.
      writeFileSync(
        join(vaultNotesDir, "linker.md"),
        "See [[group-member]] for details.\n",
        "utf8",
      );
      const renameOk = await store
        .getState()
        .renameVaultItem(expectedGroupPath, "core-architecture.md");
      expect(renameOk).toBe(true);
      const renamedPath = join(vaultNotesDir, "core-architecture.md");
      expect(existsSync(renamedPath)).toBe(true);
      expect(existsSync(expectedGroupPath)).toBe(false);
      expect(store.getState().activeNotePath).toBe(renamedPath);
      expect(
        store.getState().fileGroups.find((g) => g.id === group.id)?.memberPaths,
      ).toContain(renamedPath);
      expect(readFileSync(join(vaultNotesDir, "linker.md"), "utf8")).toContain(
        "core-architecture",
      );

      // J) Renaming a folder rewrites descendant activeNotePath, noteBuffersByPath, customizations, and File Group members.
      const subFolderDir = join(vaultNotesDir, "nested-rename-dir");
      await store
        .getState()
        .createNewFolder("nested-rename-dir", vaultNotesDir, "notes");
      const nestedChildNote = join(subFolderDir, "inside.md");
      await store.getState().createNewNote("inside.md", subFolderDir, "notes");
      expect(store.getState().activeNotePath).toBe(nestedChildNote);
      store.getState().updateItemCustomization(nestedChildNote, {
        iconKind: "emoji",
        iconValue: "🧪",
        colorToken: "teal",
      });
      expect(
        store.getState().fileGroups.find((g) => g.id === group.id)?.memberPaths,
      ).toContain(nestedChildNote);
      const renamedFolderOk = await store
        .getState()
        .renameVaultItem(subFolderDir, "renamed-parent-dir");
      expect(renamedFolderOk).toBe(true);
      const relocatedChildNote = join(
        vaultNotesDir,
        "renamed-parent-dir",
        "inside.md",
      );
      expect(store.getState().activeNotePath).toBe(relocatedChildNote);
      expect(
        store.getState().noteBuffersByPath[relocatedChildNote],
      ).toBeDefined();
      expect(
        store.getState().itemCustomizations[relocatedChildNote]?.iconValue,
      ).toBe("🧪");
      expect(
        store.getState().fileGroups.find((g) => g.id === group.id)?.memberPaths,
      ).toContain(relocatedChildNote);
    } finally {
      unregister();
      host.dispose();
    }
  });

  test("3. VaultExplorer and SettingsDialog render placement toggle, Read-Only badges, New File..., File Group actions, and localized glob warnings (en & zh-CN)", () => {
    const enCatalog = getWorkbenchTranslations("en");
    const zhCatalog = getWorkbenchTranslations("zh-CN");
    expect(Object.keys(zhCatalog).sort()).toEqual(
      Object.keys(WORKBENCH_I18N_DICTIONARY.en).sort(),
    );

    const nodes = [
      {
        id: "src-notes",
        parentId: null,
        name: "Notes",
        path: "$KVERIA_VAULT_PATH/demo/notes",
        kind: "folder" as const,
        status: "synced" as const,
        sourceRefId: "notes",
        access: "read-write" as const,
        expanded: true,
        children: [
          {
            id: "node:notes:idea.md",
            parentId: "src-notes",
            name: "idea.md",
            path: "$KVERIA_VAULT_PATH/demo/notes/idea.md",
            kind: "note" as const,
            status: "synced" as const,
            sourceRefId: "notes",
          },
        ],
      },
      {
        id: "src-library",
        parentId: null,
        name: "Reference Library",
        path: "$KVERIA_VAULT_PATH/library",
        kind: "folder" as const,
        status: "synced" as const,
        sourceRefId: "library",
        access: "read-only" as const,
        expanded: false,
        children: [],
      },
    ];

    const explorerEnHtml = renderToStaticMarkup(
      <VaultExplorer
        locale="en"
        vaultName="Demo Vault"
        nodes={nodes}
        searchQuery=""
        activeNodeId="node:notes:idea.md"
        viewMode="tree"
        newFilePlacement="always-default"
        sourceAccessById={{ notes: "read-write", library: "read-only" }}
        creationWarning={{
          reason: "glob-hidden",
          sourceRefId: "notes",
          relativePath: "schema.json",
          filePath: "$KVERIA_VAULT_PATH/demo/notes/schema.json",
        }}
        onSearchChange={() => undefined}
        onToggleFolder={() => undefined}
        onSelectNode={() => undefined}
        onLocateMissingSource={() => undefined}
        onIngestFiles={() => undefined}
        onCreateNote={() => undefined}
        onCreateFile={() => undefined}
        onCreateFolder={() => undefined}
        onRenameItem={() => undefined}
        onAttachFolder={() => undefined}
        onChangeNewFilePlacement={() => undefined}
        onDismissCreationWarning={() => undefined}
      />,
    );

    expect(explorerEnHtml).toContain('data-testid="kveria-explorer-new-note"');
    expect(explorerEnHtml).toContain('data-testid="kveria-explorer-new-file"');
    expect(explorerEnHtml).toContain(
      'data-testid="kveria-explorer-new-folder"',
    );
    expect(explorerEnHtml).toContain(
      'data-testid="kveria-explorer-placement-select"',
    );
    expect(explorerEnHtml).toContain(
      'data-testid="kveria-explorer-readonly-badge-src-library"',
    );
    expect(explorerEnHtml).toContain(
      'data-testid="kveria-explorer-rename-node:notes:idea.md"',
    );
    expect(explorerEnHtml).toContain(
      'data-testid="kveria-creation-warning-banner"',
    );
    expect(explorerEnHtml).toContain(enCatalog.explorerPlacementActiveFolder);
    expect(explorerEnHtml).toContain(enCatalog.explorerPlacementAlwaysDefault);
    expect(explorerEnHtml).toContain("schema.json");

    const explorerZhHtml = renderToStaticMarkup(
      <VaultExplorer
        locale="zh-CN"
        vaultName="示例 Vault"
        nodes={nodes}
        searchQuery=""
        activeNodeId="node:notes:idea.md"
        viewMode="clusters"
        fileGroups={[
          {
            id: "grp-1",
            name: "核心文档",
            colorToken: "indigo",
            memberPaths: ["$KVERIA_VAULT_PATH/demo/notes/idea.md"],
          },
        ]}
        activeFileGroupId="grp-1"
        creationWarning={{
          reason: "read-only-fallback",
          sourceRefId: "notes",
          relativePath: "fallback.md",
          filePath: "$KVERIA_VAULT_PATH/demo/notes/fallback.md",
        }}
        onSearchChange={() => undefined}
        onToggleFolder={() => undefined}
        onSelectNode={() => undefined}
        onLocateMissingSource={() => undefined}
        onIngestFiles={() => undefined}
        onCreateNote={() => undefined}
        onCreateFile={() => undefined}
        onCreateFolder={() => undefined}
        onDismissCreationWarning={() => undefined}
      />,
    );

    expect(explorerZhHtml).toContain(zhCatalog.explorerNewFileButton);
    expect(explorerZhHtml).toContain(
      'data-testid="kveria-cluster-new-note-grp-1"',
    );
    expect(explorerZhHtml).toContain(
      zhCatalog.explorerCreationWarningLocationLabel,
    );

    const settingsHtml = renderToStaticMarkup(
      <SettingsDialog
        open
        activeSection="editor"
        locale="en"
        theme="light"
        appearance={DEFAULT_PROFILE_APPEARANCE}
        editorBehavior={DEFAULT_PROFILE_EDITOR_BEHAVIOR}
        vimPreviewEnabled={false}
        keymapOverrides={{}}
        hardwareAcceleration
        hardwareAccelerationRestartRequired={false}
        gpuStatus={null}
        privacyCost={{
          airGapped: false,
          confirmationThresholdUsd: 0.25,
          perTurnCapUsd: 2,
          agentRuntime: "built-in",
        }}
        plugins={[]}
        activeVaultId="demo-vault"
        newFilePlacement="always-default"
        defaultTargetSourceId="notes"
        pluginNotice={null}
        pluginError={null}
        onClose={() => undefined}
        onSelectSection={() => undefined}
        onSelectLocale={() => undefined}
        onSelectTheme={() => undefined}
        onUpdateAppearance={() => undefined}
        onUpdateEditorBehavior={() => undefined}
        onUpdateVaultSettings={() => undefined}
        onToggleVimPreview={() => undefined}
        onUpdateKeymapOverrides={() => undefined}
        onToggleHardwareAcceleration={() => undefined}
        onRunVaultDoctor={() => undefined}
        onUpdatePrivacyCost={() => undefined}
        onTogglePlugin={() => undefined}
        onImportKvpkg={() => undefined}
        onDismissPluginBanner={() => undefined}
      />,
    );

    expect(settingsHtml).toContain(
      'data-testid="kveria-settings-vault-placement"',
    );
    expect(settingsHtml).toContain(
      'data-testid="kveria-settings-placement-active-folder"',
    );
    expect(settingsHtml).toContain(
      'data-testid="kveria-settings-placement-always-default"',
    );
    expect(settingsHtml).toContain(
      enCatalog.settingsVaultPlacementActiveFolder,
    );
    expect(settingsHtml).toContain(
      enCatalog.settingsVaultPlacementAlwaysDefault,
    );
  });
});
