import { ensurePanelVisible } from "@kveria/panel-wm";
import {
  buildDropImportSuccessMessage,
  localizeDropImportBridgeError,
  summarizeDropImportErrors,
} from "../helpers/drop-import-messages.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";
import type { VaultCreationViewKindUi } from "../types.ts";

type ExplorerSlice = Pick<
  WorkbenchState,
  | "toggleExplorerFolder"
  | "setExplorerSearchQuery"
  | "selectExplorerNode"
  | "importDroppedEntries"
  | "dismissDropImportStatus"
  | "ingestDroppedFiles"
>;

/**
 * Manages explorer selection, dropped file import, and drop status actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createExplorerSlice(ctx: WorkbenchSliceContext): ExplorerSlice {
  const {
    appendIngestedNodesToTree,
    findNodeByPathInTree,
    findNodeInTree,
    get,
    getBridge,
    isAbsoluteFilesystemPath,
    set,
    syncVaultTreeFromBridge,
    toggleFolderInTree,
    upsertNoteBufferPreservingSyncMeta,
  } = ctx;
  return {
    toggleExplorerFolder: (folderId) => {
      set((prev) => ({
        activeExplorerNodeId: folderId,
        explorerSources: toggleFolderInTree(prev.explorerSources, folderId),
      }));
    },

    setExplorerSearchQuery: (query) => {
      set({ explorerSearchQuery: query });
    },

    selectExplorerNode: (nodeId, options) => {
      const state = get();
      const target = findNodeInTree(state.explorerSources, nodeId);
      if (target === null) {
        return;
      }
      const openInNewTab = options?.openInNewTab === true;
      if (target.kind === "folder") {
        set({
          activeExplorerNodeId: nodeId,
          explorerSources: toggleFolderInTree(state.explorerSources, nodeId),
        });
        return;
      }
      if (target.kind === "canvas") {
        void get().openCanvasFile(target.path, {
          sourceRefId: target.sourceRefId,
          readOnly: target.access === "read-only",
        });
        return;
      }
      if (target.kind === "workflow") {
        set({ activeExplorerNodeId: nodeId });
        void get().openWorkflowFile(target.path, {
          sourceRefId: target.sourceRefId,
          readOnly: target.access === "read-only",
        });
        return;
      }
      if (target.kind === "media") {
        const anchorId =
          target.readerAnchorId ?? state.readerAnchors[0]?.id ?? null;
        const anchor =
          anchorId !== null
            ? (state.readerAnchors.find((item) => item.id === anchorId) ?? null)
            : null;
        const maxPage = Math.max(0, state.readerPages.length - 1);
        const targetPage =
          target.readerPageIndex ??
          anchor?.pageIndex ??
          state.readerCurrentPage;
        const nodeDocId = target.docId ?? state.readerDocId;
        set((prev) => {
          const nextLayout = ensurePanelVisible(
            prev.workspaceLayout,
            "reader",
            openInNewTab
              ? {
                  key: `explorer:${target.path}`,
                  title: target.name,
                  notePath: target.path,
                }
              : undefined,
          );
          return {
            activeExplorerNodeId: nodeId,
            activeTabId: "reader",
            activeVisualAnchorId: anchorId,
            readerCurrentPage: Math.max(0, Math.min(maxPage, targetPage)),
            readerDocId: nodeDocId,
            readerSourcePath: target.path,
            readerPendingHighlight: null,
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });
        if (target.docId !== undefined) {
          const bridge = getBridge();
          if (
            bridge?.readVisualDocument !== undefined &&
            state.activeVault !== null
          ) {
            void get().openReaderVisualDocument({
              docId: target.docId,
              filePath: target.path,
            });
          } else if (target.docId !== state.readerDocId) {
            void get().loadReaderAnnotations(target.docId, target.path);
          }
        }
        return;
      }
      set((prev) => {
        const existingBuffer = prev.noteBuffersByPath[target.path];
        const nextLayout = ensurePanelVisible(
          prev.workspaceLayout,
          "notes",
          openInNewTab
            ? {
                key: `note:${target.path}`,
                title: target.name,
                notePath: target.path,
              }
            : {
                title: target.name,
                notePath: target.path,
              },
        );
        const nextText = existingBuffer?.text ?? target.documentText;
        const nextLastSaved =
          existingBuffer?.lastSavedText ?? target.documentText;
        const nextDirty = existingBuffer?.dirty ?? false;
        return {
          activeExplorerNodeId: nodeId,
          activeTabId: "notes",
          activeNotePath: target.path,
          noteSaveNotice: null,
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          ...(nextText !== undefined && nextLastSaved !== undefined
            ? {
                activeDocumentText: nextText,
                lastSavedDocumentText: nextLastSaved,
                noteDirty: nextDirty,
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [target.path]: upsertNoteBufferPreservingSyncMeta(
                    existingBuffer,
                    {
                      text: nextText,
                      lastSavedText: nextLastSaved,
                      dirty: nextDirty,
                    },
                  ),
                },
              }
            : {}),
        };
      });

      void get().loadNotePathIntoBuffer(target.path);
    },

    importDroppedEntries: async (entries, options) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      if (entries.length === 0) {
        return false;
      }
      if (state.activeVault === null) {
        set({
          dropImportNotice: null,
          dropImportError: t.dropImportErrorNoVault,
        });
        return false;
      }
      const bridge = getBridge();
      if (bridge?.importVaultDroppedItems === undefined) {
        set({
          dropImportNotice: null,
          dropImportError: t.dropImportErrorFallback,
        });
        return false;
      }
      const pathEntries: Array<{
        readonly path: string;
        readonly name: string;
      }> = [];
      for (const entry of entries) {
        const cleanPath = entry.path?.trim();
        if (cleanPath !== undefined && cleanPath.length > 0) {
          pathEntries.push({
            path: cleanPath,
            name: entry.name.trim(),
          });
        }
      }
      if (pathEntries.length === 0) {
        set({
          dropImportNotice: null,
          dropImportError: t.dropImportErrorInvalid,
        });
        return false;
      }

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
      const placement = state.activeVault.newFilePlacement ?? "active-folder";

      try {
        const res = await bridge.importVaultDroppedItems({
          vaultId: state.activeVault.id,
          items: pathEntries.map((entry) => ({
            path: entry.path,
            ...(entry.name.length > 0 ? { name: entry.name } : {}),
          })),
          ...(activePath !== undefined ? { activePath } : {}),
          ...(activeSourceRefId !== undefined ? { activeSourceRefId } : {}),
          viewKind,
          placement,
          folderAccess: options?.folderAccess ?? "read-write",
        });

        set({ activeVault: res.manifest });
        const preferredPath =
          res.imported[0]?.filePath ?? state.activeNotePath ?? undefined;
        await syncVaultTreeFromBridge(bridge, res.manifest.id, preferredPath);

        if (bridge.scanVaultTree === undefined && res.imported.length > 0) {
          const vaultRootUri =
            res.manifest.sources[0]?.rootUri ?? "$KVERIA_VAULT_PATH/quickstart";
          const ingested = appendIngestedNodesToTree(
            get().explorerSources,
            vaultRootUri,
            res.imported.map((item) => ({
              name: item.fileName,
              path: item.filePath,
              isDirectory: false,
            })),
          );
          set({
            explorerSources: ingested.nextNodes,
            ...(ingested.lastAddedId !== null
              ? { activeExplorerNodeId: ingested.lastAddedId }
              : {}),
          });
        }

        const firstImported = res.imported[0];
        if (firstImported !== undefined) {
          const firstNode = findNodeByPathInTree(
            get().explorerSources,
            firstImported.filePath,
          );
          if (firstNode !== null) {
            get().selectExplorerNode(firstNode.id);
          }
        }

        const notice = buildDropImportSuccessMessage(
          state.locale,
          res.imported.length,
          res.attached.length,
        );
        const error = summarizeDropImportErrors(state.locale, res.errors);
        set({
          dropImportNotice: notice,
          dropImportError: error,
          ...(res.errors.length === 0 ? { creationWarning: null } : {}),
        });
        return res.errors.length === 0;
      } catch (err: unknown) {
        set({
          dropImportNotice: null,
          dropImportError: localizeDropImportBridgeError(err, state.locale),
        });
        return false;
      }
    },

    dismissDropImportStatus: () => {
      set({ dropImportNotice: null, dropImportError: null });
    },

    ingestDroppedFiles: (files) => {
      if (files.length === 0) {
        return;
      }
      const state = get();
      const vaultRootUri =
        state.activeVault?.sources[0]?.rootUri ??
        "$KVERIA_VAULT_PATH/quickstart";
      const { nextNodes, lastAddedId } = appendIngestedNodesToTree(
        state.explorerSources,
        vaultRootUri,
        files,
      );
      const added =
        lastAddedId !== null ? findNodeInTree(nextNodes, lastAddedId) : null;
      set({
        explorerSources: nextNodes,
        ...(lastAddedId !== null ? { activeExplorerNodeId: lastAddedId } : {}),
        ...(added !== null &&
        added.kind === "note" &&
        added.documentText !== undefined
          ? {
              activeTabId: "notes",
              activeNotePath: added.path,
              activeDocumentText: added.documentText,
              lastSavedDocumentText: added.documentText,
              noteDirty: false,
            }
          : {}),
      });
    },
  };
}
