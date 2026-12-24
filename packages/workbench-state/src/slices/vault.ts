import {
  allocateNextAvailableSegmentName,
  createDefaultManagedVaultHomeSource,
  createQuickstartVaultManifest,
  getSourceRefAccess,
  getVaultAttachmentStorageMode,
  getVaultCompressOversizedImages,
  shouldIncludeVaultPath,
} from "@kveria/core";
import type { SourceRef, VaultManifest } from "@kveria/core";
import { countGroundedEvidenceCards } from "../helpers/demo-data.ts";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import { inferExplorerKindFromName } from "../helpers/file-kind.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";
import type {
  CreationWarningBanner,
  VaultCreationViewKindUi,
  VaultExplorerNode,
} from "../types.ts";

type VaultSlice = Pick<
  WorkbenchState,
  | "openQuickstartVault"
  | "openQuickstartVaultAsync"
  | "openVaultFromDisk"
  | "openFolderAsVault"
  | "createNewVault"
  | "createNewNote"
  | "createNewFile"
  | "createNewFolder"
  | "renameVaultItem"
  | "trashVaultItem"
  | "detachVaultSource"
  | "moveOrCopyVaultItem"
  | "requestDetachVaultSource"
  | "requestCrossSourceMovePrompt"
  | "resolvePendingTrashConfirmation"
  | "resolvePendingDetachConfirmation"
  | "resolvePendingCrossSourceMove"
  | "resolvePendingLinkUpdatePrompt"
  | "dismissLinkUpdateToast"
  | "updateVaultSettings"
  | "attachExternalFolder"
>;

/**
 * Manages vault opening, creation, rename, trash, move/copy, link updates, and source attachment actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createVaultSlice(ctx: WorkbenchSliceContext): VaultSlice {
  const {
    allocateBufferId,
    appendIngestedNodesToTree,
    clearedGraphState,
    computeSourceRelativePath,
    createInitialVaultData,
    findFolderByPathInTree,
    findNodeByPathInTree,
    findNodeInTree,
    findParentFolderInTree,
    findRootFolderForSource,
    get,
    getBridge,
    initial,
    insertChildNodeIntoFolder,
    isAbsoluteFilesystemPath,
    isPathInsideScope,
    normalizeNoteNameInput,
    persistProfilePatchSafely,
    refreshGraphIfNeeded,
    remapRenamedVaultState,
    removeNodeByPathFromTree,
    removePathsFromVaultState,
    rewriteRenamedPathKey,
    runtime,
    set,
    syncMountStatusAndAutoPrompt,
    syncVaultTreeFromBridge,
    updateNodeRenameInTree,
  } = ctx;
  return {
    openQuickstartVault: (vaultRootUri) => {
      void get().openQuickstartVaultAsync(vaultRootUri);
    },

    openQuickstartVaultAsync: async (vaultRootUri) => {
      const reqSeq = ++runtime.latestVaultSwitchReqSeq;
      const state = get();
      const resolvedRootUri = vaultRootUri ?? "$KVERIA_VAULT_PATH/quickstart";
      const seeded = createInitialVaultData(
        resolvedRootUri,
        state.activeDocumentText,
      );
      set({
        activeVault: createQuickstartVaultManifest(
          "Quickstart Vault",
          resolvedRootUri,
        ),
        explorerSources:
          state.explorerSources.length > 0
            ? state.explorerSources
            : seeded.explorerSources,
        evidenceCards:
          state.evidenceCards.length > 0
            ? state.evidenceCards
            : seeded.evidenceCards,
        groundedCardCount:
          state.evidenceCards.length > 0
            ? countGroundedEvidenceCards(state.evidenceCards)
            : (initial.groundedCardCount ?? seeded.groundedCardCount),
        recoveryNotice: null,
        recoveryError: null,
        vaultMountReport: null,
        mapFoldersDialogOpen: false,
        mapFoldersAutoPrompted: false,
        mapFoldersBusySourceId: null,
        mapFoldersError: null,
        ...clearedGraphState(),
      });

      const bridge = getBridge();
      if (bridge?.createQuickstartVault !== undefined) {
        try {
          const res = await bridge.createQuickstartVault({
            seedIfEmpty: true,
            ...(vaultRootUri !== undefined ? { rootUri: vaultRootUri } : {}),
          });
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          set({
            activeVault: res.manifest,
            attachmentStorageMode: getVaultAttachmentStorageMode(res.manifest),
            compressOversizedImages: getVaultCompressOversizedImages(
              res.manifest,
            ),
            unusedAttachmentsReport: null,
            unusedAttachmentsError: null,
            ...clearedGraphState(),
          });
          await syncVaultTreeFromBridge(bridge, res.manifest.id);
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          if (get().activeTabId === "graph") {
            refreshGraphIfNeeded(false);
          }
          if (
            bridge.listPlugins !== undefined ||
            bridge.getActivePluginContributions !== undefined
          ) {
            await get().refreshPluginsFromBridge();
          }
          return true;
        } catch {
          return false;
        }
      }
      return true;
    },

    openVaultFromDisk: async (vaultIdOrPath) => {
      const bridge = getBridge();
      if (bridge === undefined) {
        return false;
      }
      let target = vaultIdOrPath?.trim();
      if (
        (target === undefined || target.length === 0) &&
        bridge.openDialogPath !== undefined
      ) {
        try {
          const picked = await bridge.openDialogPath({ mode: "open-vault" });
          if (picked.canceled || picked.filePaths.length === 0) {
            return false;
          }
          target = picked.filePaths[0];
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      }
      if (target === undefined || target.length === 0) {
        return false;
      }
      if (bridge.openVault !== undefined) {
        const reqSeq = ++runtime.latestVaultSwitchReqSeq;
        try {
          const res = await bridge.openVault({ vaultIdOrPath: target });
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          set({
            activeVault: res.manifest,
            vaultMountReport: res.mountReport ?? null,
            mapFoldersDialogOpen: false,
            mapFoldersAutoPrompted: false,
            mapFoldersBusySourceId: null,
            mapFoldersError: null,
            attachmentStorageMode: getVaultAttachmentStorageMode(res.manifest),
            compressOversizedImages: getVaultCompressOversizedImages(
              res.manifest,
            ),
            unusedAttachmentsReport: null,
            unusedAttachmentsError: null,
            recoveryNotice: null,
            recoveryError: null,
            vaultRestoreNotice: null,
            ...clearedGraphState(),
          });
          await syncVaultTreeFromBridge(bridge, res.manifest.id);
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          await syncMountStatusAndAutoPrompt(bridge, res.manifest.id);
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          if (get().activeTabId === "graph") {
            refreshGraphIfNeeded(false);
          }
          if (
            bridge.listPlugins !== undefined ||
            bridge.getActivePluginContributions !== undefined
          ) {
            await get().refreshPluginsFromBridge();
          }
          return true;
        } catch (err: unknown) {
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          set({
            recoveryError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      }
      return false;
    },

    openFolderAsVault: async (folderPath) => {
      const bridge = getBridge();
      let targetDir = folderPath?.trim();
      if (
        (targetDir === undefined || targetDir.length === 0) &&
        bridge?.openDialogPath !== undefined
      ) {
        try {
          const picked = await bridge.openDialogPath({ mode: "open-folder" });
          if (picked.canceled || picked.filePaths.length === 0) {
            return false;
          }
          targetDir = picked.filePaths[0];
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      }
      if (targetDir === undefined || targetDir.length === 0) {
        return false;
      }
      const folderName =
        targetDir.split(/[\\/]/).filter(Boolean).pop() ?? "Local Vault";
      if (bridge?.createVault !== undefined) {
        const reqSeq = ++runtime.latestVaultSwitchReqSeq;
        try {
          const created = await bridge.createVault({
            name: folderName,
            rootPath: targetDir,
          });
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          set({
            activeVault: created.manifest,
            vaultMountReport: null,
            mapFoldersDialogOpen: false,
            mapFoldersAutoPrompted: false,
            mapFoldersBusySourceId: null,
            mapFoldersError: null,
            attachmentStorageMode: getVaultAttachmentStorageMode(
              created.manifest,
            ),
            compressOversizedImages: getVaultCompressOversizedImages(
              created.manifest,
            ),
            unusedAttachmentsReport: null,
            unusedAttachmentsError: null,
            recoveryNotice: null,
            recoveryError: null,
            ...clearedGraphState(),
          });
          await syncVaultTreeFromBridge(
            bridge,
            created.manifest.id,
            created.initialNotePath,
          );
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          if (get().activeTabId === "graph") {
            refreshGraphIfNeeded(false);
          }
          return true;
        } catch (err: unknown) {
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          set({
            recoveryError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      }
      runtime.latestVaultSwitchReqSeq += 1;
      const localManifest = createQuickstartVaultManifest(
        folderName,
        targetDir,
      );
      const seeded = createInitialVaultData(
        targetDir,
        get().activeDocumentText,
      );
      set({
        activeVault: localManifest,
        explorerSources: seeded.explorerSources,
        evidenceCards: seeded.evidenceCards,
        groundedCardCount: seeded.groundedCardCount,
        recoveryNotice: null,
        recoveryError: null,
        vaultMountReport: null,
        mapFoldersDialogOpen: false,
        mapFoldersAutoPrompted: false,
        mapFoldersBusySourceId: null,
        mapFoldersError: null,
        ...clearedGraphState(),
      });
      return true;
    },

    createNewVault: async (name, rootPath) => {
      const cleanName = name.trim();
      if (cleanName.length === 0) {
        return false;
      }
      const bridge = getBridge();
      if (bridge?.createVault !== undefined) {
        const reqSeq = ++runtime.latestVaultSwitchReqSeq;
        try {
          const created = await bridge.createVault({
            name: cleanName,
            ...(rootPath !== undefined && rootPath.trim().length > 0
              ? { rootPath: rootPath.trim() }
              : {}),
          });
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          set({
            activeVault: created.manifest,
            vaultMountReport: null,
            mapFoldersDialogOpen: false,
            mapFoldersAutoPrompted: false,
            mapFoldersBusySourceId: null,
            mapFoldersError: null,
            attachmentStorageMode: getVaultAttachmentStorageMode(
              created.manifest,
            ),
            compressOversizedImages: getVaultCompressOversizedImages(
              created.manifest,
            ),
            unusedAttachmentsReport: null,
            unusedAttachmentsError: null,
            recoveryNotice: null,
            recoveryError: null,
            ...clearedGraphState(),
          });
          await syncVaultTreeFromBridge(
            bridge,
            created.manifest.id,
            created.initialNotePath,
          );
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          if (get().activeTabId === "graph") {
            refreshGraphIfNeeded(false);
          }
          return true;
        } catch (err: unknown) {
          if (reqSeq !== runtime.latestVaultSwitchReqSeq) {
            return false;
          }
          set({
            recoveryError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      }
      const slug = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const resolvedRoot =
        rootPath?.trim() || `$KVERIA_VAULT_PATH/${slug || "vault"}`;
      const manifest = createQuickstartVaultManifest(cleanName, resolvedRoot);
      const initialDoc = `# ${cleanName}\n\nCreated in Kveria local-first Vault.\n`;
      const seeded = createInitialVaultData(resolvedRoot, initialDoc);
      set({
        activeVault: manifest,
        activeDocumentText: initialDoc,
        lastSavedDocumentText: initialDoc,
        noteDirty: false,
        vaultMountReport: null,
        mapFoldersDialogOpen: false,
        mapFoldersAutoPrompted: false,
        mapFoldersBusySourceId: null,
        mapFoldersError: null,
        explorerSources: seeded.explorerSources,
        evidenceCards: seeded.evidenceCards,
        groundedCardCount: seeded.groundedCardCount,
        ...clearedGraphState(),
      });
      return true;
    },

    createNewNote: async (fileName, parentDir, sourceRefId, options) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const genericFile = options?.genericFile === true;
      const autoRenameOnCollision =
        options?.autoRenameOnCollision ?? fileName.trim().length === 0;
      const normalizedName = normalizeNoteNameInput(fileName, genericFile);
      const isMarkdownOrText = /\.(md|markdown|txt)$/i.test(normalizedName);
      const title = normalizedName.replace(/\.(md|markdown|txt)$/i, "");
      const initialContent = isMarkdownOrText ? `# ${title}\n\n` : "";

      const activeNode =
        state.activeExplorerNodeId !== null
          ? findNodeInTree(state.explorerSources, state.activeExplorerNodeId)
          : null;
      const activeNoteNode =
        state.activeNotePath !== null
          ? findNodeByPathInTree(state.explorerSources, state.activeNotePath)
          : null;
      const resolvedActiveNode = activeNode ?? activeNoteNode;
      const rawActivePath =
        resolvedActiveNode?.path ?? state.activeNotePath ?? undefined;
      const activePath =
        rawActivePath !== undefined && isAbsoluteFilesystemPath(rawActivePath)
          ? rawActivePath
          : undefined;
      const activeSourceRefId = resolvedActiveNode?.sourceRefId;
      const targetGroupId =
        options?.fileGroupId !== undefined
          ? options.fileGroupId
          : state.explorerViewMode === "clusters"
            ? state.activeFileGroupId
            : null;
      const viewKind: VaultCreationViewKindUi =
        targetGroupId !== null
          ? "file-group"
          : state.explorerViewMode === "clusters"
            ? "clusters"
            : "tree";
      const placement =
        options?.placement ??
        state.activeVault.newFilePlacement ??
        "active-folder";

      const appendToTargetGroup = (createdFilePath: string): void => {
        if (targetGroupId === null || targetGroupId.trim().length === 0) {
          return;
        }
        const cur = get();
        const nextGroups = cur.fileGroups.map((group) => {
          if (group.id !== targetGroupId) {
            return group;
          }
          if (group.memberPaths.includes(createdFilePath)) {
            return group;
          }
          return {
            ...group,
            memberPaths: [...group.memberPaths, createdFilePath],
          };
        });
        set({
          fileGroups: nextGroups,
          ...(cur.profile !== null
            ? { profile: { ...cur.profile, fileGroups: nextGroups } }
            : {}),
        });
        if (cur.profile !== null) {
          persistProfilePatchSafely({ fileGroups: nextGroups });
        }
      };

      const bridge = getBridge();
      if (bridge?.createNote !== undefined) {
        try {
          const res = await bridge.createNote({
            vaultId: state.activeVault.id,
            fileName: normalizedName,
            content: initialContent,
            ...(parentDir !== undefined ? { parentDir } : {}),
            ...(sourceRefId !== undefined ? { sourceRefId } : {}),
            ...(parentDir === undefined &&
            sourceRefId === undefined &&
            activePath !== undefined
              ? { activePath }
              : {}),
            ...(parentDir === undefined &&
            sourceRefId === undefined &&
            activeSourceRefId !== undefined
              ? { activeSourceRefId }
              : {}),
            ...(parentDir === undefined && sourceRefId === undefined
              ? { viewKind, placement }
              : {}),
            ...(genericFile ? { genericFile: true } : {}),
            ...(autoRenameOnCollision ? { autoRenameOnCollision: true } : {}),
          });
          await syncVaultTreeFromBridge(
            bridge,
            state.activeVault.id,
            res.filePath,
          );
          const nextWarning: CreationWarningBanner | null =
            res.hiddenByGlob === true
              ? {
                  reason: "glob-hidden",
                  sourceRefId: res.sourceRefId,
                  relativePath: res.relativePath,
                  filePath: res.filePath,
                  ...(res.globWarning !== undefined
                    ? { detail: res.globWarning }
                    : {}),
                }
              : res.fallbackReason === "read-only-context" ||
                  res.fallbackReason === "offline-context"
                ? {
                    reason: "read-only-fallback",
                    sourceRefId: res.sourceRefId,
                    relativePath: res.relativePath,
                    filePath: res.filePath,
                  }
                : null;
          set((prev) => {
            const existingBuf = prev.noteBuffersByPath[res.filePath];
            const existingSha256 = existingBuf?.lastSavedSha256;
            const resolvedText = existingBuf?.text ?? initialContent;
            const resolvedLastSaved =
              existingBuf?.lastSavedText ?? initialContent;
            return {
              activeTabId: "notes",
              activeNotePath: res.filePath,
              activeDocumentText: resolvedText,
              lastSavedDocumentText: resolvedLastSaved,
              noteDirty: false,
              creationWarning: nextWarning,
              lastCreatedItemPath: res.filePath,
              noteBuffersByPath: {
                ...prev.noteBuffersByPath,
                [res.filePath]: {
                  text: resolvedText,
                  lastSavedText: resolvedLastSaved,
                  dirty: false,
                  bufferId: existingBuf?.bufferId ?? allocateBufferId(),
                  ...(existingSha256 !== undefined
                    ? { lastSavedSha256: existingSha256 }
                    : {}),
                },
              },
            };
          });
          appendToTargetGroup(res.filePath);
          return true;
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      }

      // In-memory resolution honoring SourceRef.access, placement, auto-increment, and globs.
      const sources = state.activeVault.sources;
      const defaultWritableSource =
        (state.activeVault.defaultTargetSourceId !== undefined
          ? sources.find(
              (s) =>
                s.id === state.activeVault!.defaultTargetSourceId &&
                getSourceRefAccess(s) === "read-write",
            )
          : undefined) ??
        sources.find(
          (s) =>
            (s.id === "notes" || s.id === "primary-notes") &&
            getSourceRefAccess(s) === "read-write",
        ) ??
        sources.find((s) => getSourceRefAccess(s) === "read-write");

      if (sourceRefId !== undefined) {
        const explicitSrc = sources.find((s) => s.id === sourceRefId);
        if (explicitSrc === undefined) {
          set({
            recoveryError: sanitizeUserErrorMessage(
              { code: "SOURCE_NOT_FOUND" },
              state.locale,
            ),
          });
          return false;
        }
        if (getSourceRefAccess(explicitSrc) === "read-only") {
          set({
            recoveryError: sanitizeUserErrorMessage(
              new Error(
                `SOURCE_READ_ONLY: SourceRef "${explicitSrc.id}" is read-only.`,
              ),
              state.locale,
            ),
          });
          return false;
        }
      }

      let targetSource: SourceRef | undefined = defaultWritableSource;
      let targetFolder: VaultExplorerNode | null = null;
      let fellBackFromReadOnly = false;

      if (parentDir !== undefined) {
        const explicitFolder = findFolderByPathInTree(
          state.explorerSources,
          parentDir,
        );
        if (explicitFolder !== null) {
          const folderSource = sources.find(
            (s) => s.id === explicitFolder.sourceRefId,
          );
          if (
            folderSource !== undefined &&
            getSourceRefAccess(folderSource) === "read-only"
          ) {
            set({
              recoveryError: sanitizeUserErrorMessage(
                new Error(
                  `SOURCE_READ_ONLY: SourceRef "${folderSource.id}" is read-only.`,
                ),
                state.locale,
              ),
            });
            return false;
          }
          targetFolder = explicitFolder;
          targetSource = folderSource ?? defaultWritableSource;
        }
      } else if (
        viewKind === "tree" &&
        placement === "active-folder" &&
        resolvedActiveNode !== null
      ) {
        const activeSrc = sources.find(
          (s) => s.id === resolvedActiveNode.sourceRefId,
        );
        const isReadOnlyCtx =
          resolvedActiveNode.access === "read-only" ||
          (activeSrc !== undefined &&
            getSourceRefAccess(activeSrc) === "read-only");
        if (isReadOnlyCtx) {
          fellBackFromReadOnly = true;
          targetSource = defaultWritableSource;
        } else {
          targetSource = activeSrc ?? defaultWritableSource;
          targetFolder =
            resolvedActiveNode.kind === "folder"
              ? resolvedActiveNode
              : findParentFolderInTree(
                  state.explorerSources,
                  resolvedActiveNode.id,
                );
        }
      }

      if (targetFolder === null && targetSource !== undefined) {
        targetFolder =
          findRootFolderForSource(state.explorerSources, targetSource.id) ??
          findFolderByPathInTree(
            state.explorerSources,
            `${targetSource.rootUri.replace(/\/+$/, "")}/notes`,
          ) ??
          state.explorerSources.find(
            (n) =>
              n.kind === "folder" &&
              n.access !== "read-only" &&
              n.id !== "src-folder-media",
          ) ??
          null;
      }

      const siblingNames =
        targetFolder?.children?.map((child) => child.name) ?? [];
      const finalFileName = autoRenameOnCollision
        ? allocateNextAvailableSegmentName(normalizedName, siblingNames).name
        : normalizedName;
      const finalTitle = finalFileName.replace(/\.(md|markdown|txt)$/i, "");
      const finalContent = isMarkdownOrText
        ? `# ${finalTitle}\n\n`
        : initialContent;

      let nextNodes: readonly VaultExplorerNode[];
      let addedNode: VaultExplorerNode | null = null;
      if (targetFolder !== null) {
        const cleanDir = targetFolder.path.replace(/[\\/]+$/, "");
        const newPath = `${cleanDir}/${finalFileName}`;
        const newNodeId = `node:${targetFolder.sourceRefId}:${finalFileName}-${Date.now().toString(36)}`;
        const newNode: VaultExplorerNode = {
          id: newNodeId,
          parentId: targetFolder.id,
          name: finalFileName,
          path: newPath,
          kind: inferExplorerKindFromName(finalFileName),
          status: "synced",
          sourceRefId: targetFolder.sourceRefId,
          documentText: finalContent,
        };
        nextNodes = insertChildNodeIntoFolder(
          state.explorerSources,
          targetFolder.id,
          newNode,
        );
        addedNode = newNode;
      } else {
        const rootUri =
          targetSource?.rootUri ??
          state.activeVault.sources[0]?.rootUri ??
          "$KVERIA_VAULT_PATH/quickstart";
        const ingested = appendIngestedNodesToTree(
          state.explorerSources,
          rootUri,
          [
            {
              name: finalFileName,
              isDirectory: false,
              textContent: finalContent,
            },
          ],
        );
        nextNodes = ingested.nextNodes;
        addedNode =
          ingested.lastAddedId !== null
            ? findNodeInTree(nextNodes, ingested.lastAddedId)
            : null;
      }

      let inMemWarning: CreationWarningBanner | null = null;
      if (addedNode !== null && targetSource !== undefined) {
        const relPath = computeSourceRelativePath(
          targetSource.rootUri,
          targetFolder?.path ?? targetSource.rootUri,
          finalFileName,
        );
        const visible = shouldIncludeVaultPath(
          relPath,
          targetSource.includeGlobs,
          targetSource.excludeGlobs,
        );
        if (!visible) {
          inMemWarning = {
            reason: "glob-hidden",
            sourceRefId: targetSource.id,
            relativePath: relPath,
            filePath: addedNode.path,
          };
        } else if (fellBackFromReadOnly) {
          inMemWarning = {
            reason: "read-only-fallback",
            sourceRefId: targetSource.id,
            relativePath: relPath,
            filePath: addedNode.path,
          };
        }
      }

      set((prev) => ({
        explorerSources: nextNodes,
        ...(addedNode !== null ? { activeExplorerNodeId: addedNode.id } : {}),
        activeNotePath: addedNode?.path ?? null,
        activeTabId: "notes",
        activeDocumentText: finalContent,
        lastSavedDocumentText: finalContent,
        noteDirty: false,
        creationWarning: inMemWarning,
        lastCreatedItemPath: addedNode?.path ?? null,
        ...(addedNode?.path !== undefined
          ? {
              noteBuffersByPath: {
                ...prev.noteBuffersByPath,
                [addedNode.path]: {
                  text: finalContent,
                  lastSavedText: finalContent,
                  dirty: false,
                  bufferId: allocateBufferId(),
                },
              },
            }
          : {}),
      }));
      if (addedNode !== null) {
        appendToTargetGroup(addedNode.path);
      }
      return true;
    },

    createNewFile: async (fileName, parentDir, sourceRefId, options) => {
      if (fileName.trim().toLowerCase().endsWith(".kvcanvas")) {
        return await get().createNewCanvas(fileName, parentDir, sourceRefId);
      }
      if (fileName.trim().toLowerCase().endsWith(".kvflow")) {
        return await get().createNewWorkflow(fileName, parentDir, sourceRefId);
      }
      return await get().createNewNote(fileName, parentDir, sourceRefId, {
        ...options,
        genericFile: true,
      });
    },

    createNewFolder: async (folderName, parentDir, sourceRefId, options) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const autoRenameOnCollision =
        options?.autoRenameOnCollision ?? folderName.trim().length === 0;
      const cleanName =
        folderName.trim().length > 0 ? folderName.trim() : "Untitled";

      const activeNode =
        state.activeExplorerNodeId !== null
          ? findNodeInTree(state.explorerSources, state.activeExplorerNodeId)
          : null;
      const activeNoteNode =
        state.activeNotePath !== null
          ? findNodeByPathInTree(state.explorerSources, state.activeNotePath)
          : null;
      const resolvedActiveNode = activeNode ?? activeNoteNode;
      const rawActivePath =
        resolvedActiveNode?.path ?? state.activeNotePath ?? undefined;
      const activePath =
        rawActivePath !== undefined && isAbsoluteFilesystemPath(rawActivePath)
          ? rawActivePath
          : undefined;
      const activeSourceRefId = resolvedActiveNode?.sourceRefId;
      const viewKind: VaultCreationViewKindUi =
        state.explorerViewMode === "clusters"
          ? state.activeFileGroupId !== null
            ? "file-group"
            : "clusters"
          : "tree";
      const placement =
        options?.placement ??
        state.activeVault.newFilePlacement ??
        "active-folder";

      const bridge = getBridge();
      if (bridge?.createFolder !== undefined) {
        try {
          const res = await bridge.createFolder({
            vaultId: state.activeVault.id,
            folderName: cleanName,
            ...(parentDir !== undefined ? { parentDir } : {}),
            ...(sourceRefId !== undefined ? { sourceRefId } : {}),
            ...(parentDir === undefined &&
            sourceRefId === undefined &&
            activePath !== undefined
              ? { activePath }
              : {}),
            ...(parentDir === undefined &&
            sourceRefId === undefined &&
            activeSourceRefId !== undefined
              ? { activeSourceRefId }
              : {}),
            ...(parentDir === undefined && sourceRefId === undefined
              ? { viewKind, placement }
              : {}),
            ...(autoRenameOnCollision ? { autoRenameOnCollision: true } : {}),
          });
          const prevExplorerNodeId = state.activeExplorerNodeId;
          await syncVaultTreeFromBridge(
            bridge,
            state.activeVault.id,
            state.activeNotePath ?? undefined,
          );
          set({
            ...(prevExplorerNodeId !== null
              ? { activeExplorerNodeId: prevExplorerNodeId }
              : {}),
            lastCreatedItemPath: res.folderPath,
            creationWarning:
              res.hiddenByGlob === true
                ? {
                    reason: "glob-hidden",
                    sourceRefId: res.sourceRefId,
                    relativePath: res.relativePath,
                    filePath: res.folderPath,
                    ...(res.globWarning !== undefined
                      ? { detail: res.globWarning }
                      : {}),
                  }
                : res.fallbackReason === "read-only-context" ||
                    res.fallbackReason === "offline-context"
                  ? {
                      reason: "read-only-fallback",
                      sourceRefId: res.sourceRefId,
                      relativePath: res.relativePath,
                      filePath: res.folderPath,
                    }
                  : null,
          });
          return true;
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      }

      const sources = state.activeVault.sources;
      const defaultWritableSource =
        (state.activeVault.defaultTargetSourceId !== undefined
          ? sources.find(
              (s) =>
                s.id === state.activeVault!.defaultTargetSourceId &&
                getSourceRefAccess(s) === "read-write",
            )
          : undefined) ??
        sources.find((s) => getSourceRefAccess(s) === "read-write");

      let targetSource: SourceRef | undefined = defaultWritableSource;
      let targetFolder: VaultExplorerNode | null = null;
      let fellBackFromReadOnly = false;

      if (
        viewKind === "tree" &&
        placement === "active-folder" &&
        resolvedActiveNode !== null
      ) {
        const activeSrc = sources.find(
          (s) => s.id === resolvedActiveNode.sourceRefId,
        );
        const isReadOnlyCtx =
          resolvedActiveNode.access === "read-only" ||
          (activeSrc !== undefined &&
            getSourceRefAccess(activeSrc) === "read-only");
        if (isReadOnlyCtx) {
          fellBackFromReadOnly = true;
          targetSource = defaultWritableSource;
        } else {
          targetSource = activeSrc ?? defaultWritableSource;
          targetFolder =
            resolvedActiveNode.kind === "folder"
              ? resolvedActiveNode
              : findParentFolderInTree(
                  state.explorerSources,
                  resolvedActiveNode.id,
                );
        }
      }

      if (targetFolder === null && targetSource !== undefined) {
        targetFolder =
          findRootFolderForSource(state.explorerSources, targetSource.id) ??
          null;
      }

      const siblingNames =
        targetFolder?.children?.map((child) => child.name) ??
        state.explorerSources.map((child) => child.name);
      const finalFolderName = autoRenameOnCollision
        ? allocateNextAvailableSegmentName(cleanName, siblingNames).name
        : cleanName;

      let nextNodes: readonly VaultExplorerNode[];
      let newFolderNode: VaultExplorerNode;
      if (targetFolder !== null) {
        const cleanDir = targetFolder.path.replace(/[\\/]+$/, "");
        const folderPath = `${cleanDir}/${finalFolderName}`;
        newFolderNode = {
          id: `folder:${targetFolder.sourceRefId}:${finalFolderName}-${Date.now().toString(36)}`,
          parentId: targetFolder.id,
          name: finalFolderName,
          path: folderPath,
          kind: "folder",
          status: "synced",
          sourceRefId: targetFolder.sourceRefId,
          expanded: true,
          children: [],
        };
        nextNodes = insertChildNodeIntoFolder(
          state.explorerSources,
          targetFolder.id,
          newFolderNode,
        );
      } else {
        const rootUri =
          targetSource?.rootUri ??
          state.activeVault.sources[0]?.rootUri ??
          "$KVERIA_VAULT_PATH/quickstart";
        const ingested = appendIngestedNodesToTree(
          state.explorerSources,
          rootUri,
          [{ name: finalFolderName, isDirectory: true }],
        );
        nextNodes = ingested.nextNodes;
        newFolderNode =
          (ingested.lastAddedId !== null
            ? findNodeInTree(nextNodes, ingested.lastAddedId)
            : null) ?? nextNodes[nextNodes.length - 1]!;
      }

      let folderWarning: CreationWarningBanner | null = null;
      if (targetSource !== undefined) {
        const relFolderPath = computeSourceRelativePath(
          targetSource.rootUri,
          targetFolder?.path ?? targetSource.rootUri,
          finalFolderName,
        );
        const visible = shouldIncludeVaultPath(
          relFolderPath,
          [],
          targetSource.excludeGlobs,
        );
        if (!visible) {
          folderWarning = {
            reason: "glob-hidden",
            sourceRefId: targetSource.id,
            relativePath: relFolderPath,
            filePath: newFolderNode.path,
          };
        } else if (fellBackFromReadOnly) {
          folderWarning = {
            reason: "read-only-fallback",
            sourceRefId: targetSource.id,
            relativePath: relFolderPath,
            filePath: newFolderNode.path,
          };
        }
      }

      set({
        explorerSources: nextNodes,
        lastCreatedItemPath: newFolderNode.path,
        creationWarning: folderWarning,
      });
      return true;
    },

    renameVaultItem: async (oldPath, newName, options) => {
      const state = get();
      const cleanNewName = newName.trim();
      if (state.activeVault === null || cleanNewName.length === 0) {
        return false;
      }
      const existingNode = findNodeByPathInTree(state.explorerSources, oldPath);
      const bridge = getBridge();
      if (bridge?.renameVaultItem !== undefined) {
        try {
          const res = await bridge.renameVaultItem({
            vaultId: state.activeVault.id,
            itemPath: oldPath,
            newName: cleanNewName,
            ...(options?.linkPolicy !== undefined
              ? { linkPolicy: options.linkPolicy }
              : {}),
          });
          if (
            res.ok === false &&
            res.requiresConfirmation === true &&
            res.reason === "link_update_prompt"
          ) {
            set({
              pendingLinkUpdatePrompt: {
                action: "rename",
                itemPath: oldPath,
                itemName: oldPath.split(/[\\/]/).pop() ?? oldPath,
                newName: cleanNewName,
                pendingFileCount: res.pendingFileCount ?? 0,
                pendingLinkCount: res.pendingLinkCount ?? 0,
                skippedReadOnlyCount: res.skippedReadOnlyCount ?? 0,
              },
            });
            return false;
          }
          const preferredActiveNote =
            res.isDirectory && state.activeNotePath !== null
              ? rewriteRenamedPathKey(
                  state.activeNotePath,
                  res.oldPath,
                  res.newPath,
                  true,
                )
              : res.isDirectory
                ? undefined
                : res.newPath;
          await syncVaultTreeFromBridge(
            bridge,
            state.activeVault.id,
            preferredActiveNote,
          );
          const rewrittenLinkCount = res.rewrittenLinksCount ?? 0;
          const rewrittenFileCount = res.rewrittenFiles ?? 0;
          const skippedReadOnlyCount = res.skippedReadOnlyCount ?? 0;
          const itemName = res.newPath.split(/[\\/]/).pop() ?? cleanNewName;
          set((prev) => ({
            ...remapRenamedVaultState(
              prev,
              res.oldPath,
              res.newPath,
              res.isDirectory,
            ),
            pendingLinkUpdatePrompt: null,
            linkUpdateToast:
              rewrittenLinkCount > 0 || skippedReadOnlyCount > 0
                ? {
                    id: `toast-${Date.now().toString(36)}`,
                    action: "rename",
                    itemName,
                    rewrittenFileCount,
                    rewrittenLinkCount,
                    skippedReadOnlyCount,
                  }
                : prev.linkUpdateToast,
            creationWarning:
              res.hiddenByGlob === true
                ? {
                    reason: "glob-hidden",
                    sourceRefId: res.sourceRefId,
                    relativePath: res.relativePath,
                    filePath: res.newPath,
                    ...(res.globWarning !== undefined
                      ? { detail: res.globWarning }
                      : {}),
                  }
                : null,
          }));
          if (get().profile !== null) {
            const updatedState = get();
            persistProfilePatchSafely({
              itemCustomizations: updatedState.itemCustomizations,
              fileGroups: updatedState.fileGroups,
            });
          }
          return true;
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
            pendingLinkUpdatePrompt: null,
          });
          return false;
        }
      }

      if (existingNode === null) {
        return false;
      }
      const source = state.activeVault.sources.find(
        (s) => s.id === existingNode.sourceRefId,
      );
      if (
        existingNode.access === "read-only" ||
        (source !== undefined && getSourceRefAccess(source) === "read-only")
      ) {
        set({
          recoveryError: sanitizeUserErrorMessage(
            new Error(
              `SOURCE_READ_ONLY: SourceRef "${existingNode.sourceRefId}" is read-only.`,
            ),
            state.locale,
          ),
        });
        return false;
      }

      const slashIdx = Math.max(
        oldPath.lastIndexOf("/"),
        oldPath.lastIndexOf("\\"),
      );
      const parentPrefix = slashIdx >= 0 ? oldPath.slice(0, slashIdx) : "";
      const newPath =
        parentPrefix.length > 0
          ? `${parentPrefix}/${cleanNewName}`
          : cleanNewName;
      const parentNode = findParentFolderInTree(
        state.explorerSources,
        existingNode.id,
      );
      const siblings = (parentNode?.children ?? state.explorerSources)
        .filter((item) => item.id !== existingNode.id)
        .map((item) => item.name);
      if (
        siblings.some((sib) => sib.toLowerCase() === cleanNewName.toLowerCase())
      ) {
        set({
          recoveryError: getWorkbenchTranslations(state.locale)
            .explorerRenameCollisionError,
        });
        return false;
      }

      const nextNodes = updateNodeRenameInTree(
        state.explorerSources,
        oldPath,
        newPath,
        cleanNewName,
      );
      set((prev) => ({
        explorerSources: nextNodes,
        ...remapRenamedVaultState(
          prev,
          oldPath,
          newPath,
          existingNode.kind === "folder",
        ),
      }));
      return true;
    },

    trashVaultItem: async (itemPath, options) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const existingNode = findNodeByPathInTree(
        state.explorerSources,
        itemPath,
      );
      const itemName =
        existingNode?.name ?? itemPath.split(/[\\/]/).pop() ?? itemPath;
      const bridge = getBridge();
      if (bridge?.trashVaultItem !== undefined) {
        try {
          const res = await bridge.trashVaultItem({
            vaultId: state.activeVault.id,
            itemPath,
            ...(options?.confirmedNonEmpty !== undefined
              ? { confirmedNonEmpty: options.confirmedNonEmpty }
              : {}),
            ...(options?.allowPermanentDeleteFallback !== undefined
              ? {
                  allowPermanentDeleteFallback:
                    options.allowPermanentDeleteFallback,
                }
              : {}),
          });
          if (!res.ok && res.requiresConfirmation === true && res.reason) {
            set({
              pendingTrashConfirmation: {
                itemPath: res.itemPath,
                itemName,
                isDirectory: res.isDirectory,
                reason: res.reason,
                ...(res.entryCount !== undefined
                  ? { entryCount: res.entryCount }
                  : {}),
                ...(options?.confirmedNonEmpty !== undefined
                  ? { confirmedNonEmpty: options.confirmedNonEmpty }
                  : {}),
                ...(res.errorMessage !== undefined
                  ? { errorMessage: res.errorMessage }
                  : {}),
              },
            });
            return false;
          }
          const prevActive = state.activeNotePath;
          const preferredAfter =
            prevActive !== null &&
            !isPathInsideScope(prevActive, res.itemPath, res.isDirectory)
              ? prevActive
              : undefined;
          await syncVaultTreeFromBridge(
            bridge,
            state.activeVault.id,
            preferredAfter,
          );
          set((prev) => ({
            pendingTrashConfirmation: null,
            ...removePathsFromVaultState(
              prev,
              res.itemPath,
              res.isDirectory,
              prev.explorerSources,
            ),
          }));
          if (get().profile !== null) {
            const updatedState = get();
            persistProfilePatchSafely({
              itemCustomizations: updatedState.itemCustomizations,
              fileGroups: updatedState.fileGroups,
            });
          }
          return true;
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
            pendingTrashConfirmation: null,
          });
          return false;
        }
      }

      if (existingNode === null) {
        return false;
      }
      if (existingNode.parentId === null) {
        set({
          recoveryError: getWorkbenchTranslations(state.locale)
            .explorerDetachSourceAction,
        });
        return false;
      }
      const source = state.activeVault.sources.find(
        (s) => s.id === existingNode.sourceRefId,
      );
      if (
        existingNode.access === "read-only" ||
        (source !== undefined && getSourceRefAccess(source) === "read-only")
      ) {
        set({
          recoveryError: sanitizeUserErrorMessage(
            new Error(
              `SOURCE_READ_ONLY: SourceRef "${existingNode.sourceRefId}" is read-only.`,
            ),
            state.locale,
          ),
        });
        return false;
      }
      const childCount = existingNode.children?.length ?? 0;
      if (
        existingNode.kind === "folder" &&
        childCount > 0 &&
        options?.confirmedNonEmpty !== true
      ) {
        set({
          pendingTrashConfirmation: {
            itemPath: existingNode.path,
            itemName: existingNode.name,
            isDirectory: true,
            reason: "non_empty_folder",
            entryCount: childCount,
          },
        });
        return false;
      }
      const nextNodes = removeNodeByPathFromTree(
        state.explorerSources,
        existingNode.path,
      );
      set((prev) => ({
        explorerSources: nextNodes,
        pendingTrashConfirmation: null,
        ...removePathsFromVaultState(
          prev,
          existingNode.path,
          existingNode.kind === "folder",
          nextNodes,
        ),
      }));
      return true;
    },

    detachVaultSource: async (sourceRefId) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const rootNode = findRootFolderForSource(
        state.explorerSources,
        sourceRefId,
      );
      const bridge = getBridge();
      if (bridge?.detachVaultSource !== undefined) {
        try {
          const res = await bridge.detachVaultSource({
            vaultId: state.activeVault.id,
            sourceRefId,
          });
          const removedRootPath = res.detachedRootPath ?? rootNode?.path;
          const prevActive = state.activeNotePath;
          const preferredAfter =
            prevActive !== null &&
            (removedRootPath === undefined ||
              !isPathInsideScope(prevActive, removedRootPath, true))
              ? prevActive
              : undefined;
          set({ activeVault: res.manifest });
          await syncVaultTreeFromBridge(
            bridge,
            res.manifest.id,
            preferredAfter,
          );
          set((prev) => ({
            pendingDetachConfirmation: null,
            ...(removedRootPath !== undefined
              ? removePathsFromVaultState(
                  prev,
                  removedRootPath,
                  true,
                  prev.explorerSources,
                )
              : {}),
          }));
          if (get().profile !== null) {
            const updatedState = get();
            persistProfilePatchSafely({
              itemCustomizations: updatedState.itemCustomizations,
              fileGroups: updatedState.fileGroups,
            });
          }
          return true;
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
            pendingDetachConfirmation: null,
          });
          return false;
        }
      }

      if (state.activeVault.sources.length <= 1) {
        set({
          recoveryError: getWorkbenchTranslations(state.locale)
            .explorerDetachSourceLastTooltip,
          pendingDetachConfirmation: null,
        });
        return false;
      }
      const remainingSources = state.activeVault.sources.filter(
        (s) => s.id !== sourceRefId,
      );
      const currentDefaultId = state.activeVault.defaultTargetSourceId;
      const currentDefaultValid =
        currentDefaultId !== undefined &&
        currentDefaultId !== sourceRefId &&
        remainingSources.some(
          (s) =>
            s.id === currentDefaultId && getSourceRefAccess(s) === "read-write",
        );
      const fallbackDefaultId = currentDefaultValid
        ? currentDefaultId
        : remainingSources.find((s) => getSourceRefAccess(s) === "read-write")
            ?.id;
      const nextNodes = state.explorerSources.filter(
        (n) => n.sourceRefId !== sourceRefId,
      );
      const removedPath = rootNode?.path;
      set((prev) => {
        const restVault = { ...prev.activeVault! };
        delete (restVault as { defaultTargetSourceId?: string })
          .defaultTargetSourceId;
        return {
          activeVault: {
            ...restVault,
            ...(fallbackDefaultId !== undefined
              ? { defaultTargetSourceId: fallbackDefaultId }
              : {}),
            sources: remainingSources,
          },
          explorerSources: nextNodes,
          pendingDetachConfirmation: null,
          ...(removedPath !== undefined
            ? removePathsFromVaultState(prev, removedPath, true, nextNodes)
            : {}),
        };
      });
      return true;
    },

    moveOrCopyVaultItem: async ({
      itemPath,
      targetDirPath,
      targetSourceRefId,
      mode,
      linkPolicy,
    }) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const bridge = getBridge();
      if (bridge?.moveVaultItem !== undefined) {
        try {
          const res = await bridge.moveVaultItem({
            vaultId: state.activeVault.id,
            itemPath,
            ...(targetDirPath !== undefined ? { targetDirPath } : {}),
            ...(targetSourceRefId !== undefined ? { targetSourceRefId } : {}),
            mode,
            ...(linkPolicy !== undefined ? { linkPolicy } : {}),
          });
          if (
            res.ok === false &&
            res.requiresConfirmation === true &&
            res.reason === "link_update_prompt"
          ) {
            set({
              pendingCrossSourceMovePrompt: null,
              pendingLinkUpdatePrompt: {
                action: "move",
                itemPath,
                itemName: itemPath.split(/[\\/]/).pop() ?? itemPath,
                ...(targetDirPath !== undefined ? { targetDirPath } : {}),
                ...(targetSourceRefId !== undefined
                  ? { targetSourceRefId }
                  : {}),
                pendingFileCount: res.pendingFileCount ?? 0,
                pendingLinkCount: res.pendingLinkCount ?? 0,
                skippedReadOnlyCount: res.skippedReadOnlyCount ?? 0,
              },
            });
            return false;
          }
          const preferredActiveNote =
            mode === "move"
              ? res.isDirectory && state.activeNotePath !== null
                ? rewriteRenamedPathKey(
                    state.activeNotePath,
                    res.oldPath,
                    res.newPath,
                    true,
                  )
                : res.isDirectory
                  ? undefined
                  : res.newPath
              : (state.activeNotePath ?? undefined);
          await syncVaultTreeFromBridge(
            bridge,
            state.activeVault.id,
            preferredActiveNote,
          );
          const itemName = res.newPath.split(/[\\/]/).pop() ?? res.newPath;
          set((prev) => ({
            ...(mode === "move"
              ? remapRenamedVaultState(
                  prev,
                  res.oldPath,
                  res.newPath,
                  res.isDirectory,
                )
              : {}),
            pendingCrossSourceMovePrompt: null,
            pendingLinkUpdatePrompt: null,
            linkUpdateToast:
              mode === "move" &&
              (res.rewrittenLinkCount > 0 || res.skippedReadOnlyCount > 0)
                ? {
                    id: `toast-${Date.now().toString(36)}`,
                    action: "move",
                    itemName,
                    rewrittenFileCount: res.rewrittenFileCount,
                    rewrittenLinkCount: res.rewrittenLinkCount,
                    skippedReadOnlyCount: res.skippedReadOnlyCount,
                  }
                : prev.linkUpdateToast,
            creationWarning:
              res.hiddenByGlob === true
                ? {
                    reason: "glob-hidden",
                    sourceRefId: res.sourceRefId,
                    relativePath: res.relativePath,
                    filePath: res.newPath,
                    ...(res.globWarning !== undefined
                      ? { detail: res.globWarning }
                      : {}),
                  }
                : null,
          }));
          if (mode === "move" && get().profile !== null) {
            const updatedState = get();
            persistProfilePatchSafely({
              itemCustomizations: updatedState.itemCustomizations,
              fileGroups: updatedState.fileGroups,
            });
          }
          return true;
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
            pendingCrossSourceMovePrompt: null,
            pendingLinkUpdatePrompt: null,
          });
          return false;
        }
      }

      const existingNode = findNodeByPathInTree(
        state.explorerSources,
        itemPath,
      );
      const destFolder =
        targetDirPath !== undefined
          ? findFolderByPathInTree(state.explorerSources, targetDirPath)
          : targetSourceRefId !== undefined
            ? findRootFolderForSource(state.explorerSources, targetSourceRefId)
            : null;
      if (
        existingNode === null ||
        destFolder === null ||
        existingNode.parentId === null
      ) {
        return false;
      }
      const originSource = state.activeVault.sources.find(
        (s) => s.id === existingNode.sourceRefId,
      );
      const destSource = state.activeVault.sources.find(
        (s) => s.id === destFolder.sourceRefId,
      );
      const originAccess =
        existingNode.access ??
        (originSource !== undefined
          ? getSourceRefAccess(originSource)
          : "read-write");
      const destAccess =
        destFolder.access ??
        (destSource !== undefined
          ? getSourceRefAccess(destSource)
          : "read-write");
      if (destAccess === "read-only") {
        return false;
      }
      if (mode === "move" && originAccess === "read-only") {
        return false;
      }
      const cleanExistingPath = existingNode.path.replace(/[\\/]+$/, "");
      const cleanDestPath = destFolder.path.replace(/[\\/]+$/, "");
      if (
        cleanDestPath === cleanExistingPath ||
        cleanDestPath.startsWith(`${cleanExistingPath}/`)
      ) {
        return false;
      }
      const newPath = `${cleanDestPath}/${existingNode.name}`;
      if (
        existingNode.parentId === destFolder.id ||
        findNodeByPathInTree(state.explorerSources, newPath) !== null
      ) {
        return false;
      }
      const copySuffix = Date.now().toString(36);
      const rewriteSubtree = (
        node: VaultExplorerNode,
        nextParentId: string,
        nextParentPath: string,
      ): VaultExplorerNode => {
        const rewrittenPath = `${nextParentPath}/${node.name}`;
        const nextId =
          mode === "move"
            ? node.id
            : `${node.kind}:${destFolder.sourceRefId}:${rewrittenPath}:${copySuffix}`;
        return {
          ...node,
          id: nextId,
          parentId: nextParentId,
          sourceRefId: destFolder.sourceRefId,
          access: destAccess,
          path: rewrittenPath,
          ...(node.children !== undefined
            ? {
                children: node.children.map((child) =>
                  rewriteSubtree(child, nextId, rewrittenPath),
                ),
              }
            : {}),
        };
      };
      if (mode === "move") {
        const pruned = removeNodeByPathFromTree(
          state.explorerSources,
          existingNode.path,
        );
        const movedNode = rewriteSubtree(
          existingNode,
          destFolder.id,
          cleanDestPath,
        );
        const nextNodes = insertChildNodeIntoFolder(
          pruned,
          destFolder.id,
          movedNode,
        );
        set((prev) => ({
          explorerSources: nextNodes,
          pendingCrossSourceMovePrompt: null,
          ...remapRenamedVaultState(
            prev,
            existingNode.path,
            newPath,
            existingNode.kind === "folder",
          ),
        }));
      } else {
        const copiedNode = rewriteSubtree(
          existingNode,
          destFolder.id,
          cleanDestPath,
        );
        const nextNodes = insertChildNodeIntoFolder(
          state.explorerSources,
          destFolder.id,
          copiedNode,
        );
        set({
          explorerSources: nextNodes,
          pendingCrossSourceMovePrompt: null,
        });
      }
      return true;
    },

    requestDetachVaultSource: (sourceRefId) => {
      const state = get();
      if (state.activeVault === null) {
        return;
      }
      const source = state.activeVault.sources.find(
        (s) => s.id === sourceRefId,
      );
      const rootNode = findRootFolderForSource(
        state.explorerSources,
        sourceRefId,
      );
      if (source === undefined && rootNode === null) {
        return;
      }
      set({
        pendingDetachConfirmation: {
          sourceRefId,
          label: source?.label ?? rootNode?.name ?? sourceRefId,
          rootPath: rootNode?.path ?? source?.rootUri ?? sourceRefId,
        },
      });
    },

    requestCrossSourceMovePrompt: (prompt) => {
      set({ pendingCrossSourceMovePrompt: prompt });
    },

    resolvePendingTrashConfirmation: async (confirmed) => {
      const pending = get().pendingTrashConfirmation;
      if (pending === null) {
        return false;
      }
      if (!confirmed) {
        set({ pendingTrashConfirmation: null });
        return false;
      }
      set({ pendingTrashConfirmation: null });
      if (pending.reason === "non_empty_folder") {
        return await get().trashVaultItem(pending.itemPath, {
          confirmedNonEmpty: true,
        });
      }
      return await get().trashVaultItem(pending.itemPath, {
        confirmedNonEmpty: pending.confirmedNonEmpty ?? true,
        allowPermanentDeleteFallback: true,
      });
    },

    resolvePendingDetachConfirmation: async (confirmed) => {
      const pending = get().pendingDetachConfirmation;
      if (pending === null) {
        return false;
      }
      set({ pendingDetachConfirmation: null });
      if (!confirmed) {
        return false;
      }
      return await get().detachVaultSource(pending.sourceRefId);
    },

    resolvePendingCrossSourceMove: async (decision) => {
      const pending = get().pendingCrossSourceMovePrompt;
      if (pending === null) {
        return false;
      }
      set({ pendingCrossSourceMovePrompt: null });
      if (decision === "cancel") {
        return false;
      }
      return await get().moveOrCopyVaultItem({
        itemPath: pending.itemPath,
        targetDirPath: pending.targetDirPath,
        targetSourceRefId: pending.targetSourceRefId,
        mode: decision,
      });
    },

    resolvePendingLinkUpdatePrompt: async (decision) => {
      const pending = get().pendingLinkUpdatePrompt;
      if (pending === null) {
        return false;
      }
      set({ pendingLinkUpdatePrompt: null });
      if (decision === "cancel") {
        return false;
      }
      if (pending.action === "rename" && pending.newName !== undefined) {
        return await get().renameVaultItem(pending.itemPath, pending.newName, {
          linkPolicy: decision,
        });
      }
      return await get().moveOrCopyVaultItem({
        itemPath: pending.itemPath,
        ...(pending.targetDirPath !== undefined
          ? { targetDirPath: pending.targetDirPath }
          : {}),
        ...(pending.targetSourceRefId !== undefined
          ? { targetSourceRefId: pending.targetSourceRefId }
          : {}),
        mode: "move",
        linkPolicy: decision,
      });
    },

    dismissLinkUpdateToast: () => {
      set({ linkUpdateToast: null });
    },

    updateVaultSettings: async (patch) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const bridge = getBridge();
      if (bridge?.updateVaultSettings !== undefined) {
        try {
          const res = await bridge.updateVaultSettings({
            vaultId: state.activeVault.id,
            ...patch,
          });
          set({ activeVault: res.manifest });
          return true;
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      }
      set({
        activeVault: {
          ...state.activeVault,
          ...(patch.newFilePlacement !== undefined
            ? { newFilePlacement: patch.newFilePlacement }
            : {}),
          ...(patch.defaultTargetSourceId !== undefined
            ? { defaultTargetSourceId: patch.defaultTargetSourceId }
            : {}),
          ...(patch.linkUpdatePolicy !== undefined
            ? { linkUpdatePolicy: patch.linkUpdatePolicy }
            : {}),
        },
      });
      return true;
    },

    attachExternalFolder: async ({ rootUri, access, label }) => {
      const state = get();
      const cleanRoot = rootUri.trim();
      if (state.activeVault === null || cleanRoot.length === 0) {
        return null;
      }
      const bridge = getBridge();
      if (bridge?.attachVaultSource !== undefined) {
        try {
          const res = await bridge.attachVaultSource({
            vaultId: state.activeVault.id,
            rootUri: cleanRoot,
            access,
            ...(label !== undefined && label.trim().length > 0
              ? { label: label.trim() }
              : {}),
          });
          set({ activeVault: res.manifest });
          await syncVaultTreeFromBridge(bridge, res.manifest.id);
          return res.source;
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
          });
          return null;
        }
      }

      const baseName =
        label?.trim() ||
        cleanRoot.split(/[\\/]/).filter(Boolean).pop() ||
        "external";
      const slug =
        baseName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "external";
      const taken = new Set(state.activeVault.sources.map((s) => s.id));
      let sourceId = slug;
      let suffix = 2;
      while (taken.has(sourceId)) {
        sourceId = `${slug}-${suffix}`;
        suffix += 1;
      }
      const newSource: SourceRef = {
        id: sourceId,
        label: baseName,
        rootUri: cleanRoot,
        includeGlobs: ["**/*"],
        excludeGlobs: ["**/.git/**", "**/node_modules/**"],
        access,
        respectGitignore: true,
      };
      let nextSources = [...state.activeVault.sources, newSource];
      let nextDefaultId = state.activeVault.defaultTargetSourceId;
      if (
        nextDefaultId === undefined &&
        !nextSources.some((s) => getSourceRefAccess(s) === "read-write")
      ) {
        const home = createDefaultManagedVaultHomeSource();
        nextSources = [...nextSources, home];
        nextDefaultId = home.id;
      }
      const nextManifest: VaultManifest = {
        ...state.activeVault,
        ...(nextDefaultId !== undefined
          ? { defaultTargetSourceId: nextDefaultId }
          : {}),
        sources: nextSources,
      };
      const folderNode: VaultExplorerNode = {
        id: `src-${sourceId}`,
        parentId: null,
        name: baseName,
        path: cleanRoot,
        kind: "folder",
        status: "synced",
        sourceRefId: sourceId,
        access,
        expanded: true,
        children: [],
      };
      set((prev) => ({
        activeVault: nextManifest,
        explorerSources: [...prev.explorerSources, folderNode],
        activeExplorerNodeId: folderNode.id,
      }));
      return newSource;
    },
  };
}
