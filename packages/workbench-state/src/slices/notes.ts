import {
  buildAttachmentCandidateFilenames,
  buildKveriaMediaUrl,
  formatAttachmentMarkdownLink,
  getPosixDirname,
  getSourceRefAccess,
  getVaultAttachmentStorageMode,
  getVaultCompressOversizedImages,
  isSafeEditorImageSrc,
  normalizePosixPath,
  resolvePosixPath,
  resolveSafeAttachmentType,
} from "@kveria/core";
import {
  dockTabIntoLeaf,
  ensurePanelVisible,
  findLeafById,
  pushLayoutSnapshot,
} from "@kveria/panel-wm";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { NoteBufferEntry, WorkbenchState } from "../store-types.ts";

type NotesSlice = Pick<
  WorkbenchState,
  | "setActiveTab"
  | "setNoteBufferText"
  | "setActiveDocumentText"
  | "loadNotePathIntoBuffer"
  | "saveNoteForPath"
  | "saveActiveNote"
  | "dismissNoteSaveNotice"
  | "dismissVaultRestoreNotice"
  | "handleVaultExternalChange"
  | "toggleNoteConflictDiff"
  | "resolveNoteConflictReloadFromDisk"
  | "resolveNoteConflictOverwriteDisk"
  | "resolveNoteConflictSaveAsCopy"
  | "saveDeletedNoteBackToDisk"
  | "closeDeletedNoteTab"
  | "setLivePreviewEnabled"
  | "toggleLivePreview"
  | "setCursorUtf8Offset"
  | "setActiveCitationSpan"
  | "updateVaultAttachmentSettings"
  | "savePastedOrDroppedAttachment"
  | "findUnusedAttachments"
  | "resolveEditorImageUrl"
>;

/**
 * Manages editor buffers, serialized note saves, conflict recovery, and attachment editing actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createNotesSlice(ctx: WorkbenchSliceContext): NotesSlice {
  const {
    allocateBufferId,
    appendIngestedNodesToTree,
    buildConflictCopyFileName,
    collectLayoutNotePaths,
    collectOpenNotePaths,
    computeBytesSha256HexBrowser,
    executeNoteSavePass,
    findNodeByPathInTree,
    get,
    getBridge,
    isFileMissingError,
    isFocusedActiveReaderTab,
    isStandardNoteExtension,
    refreshExplorerTreeNonDestructive,
    refreshGraphIfNeeded,
    remapRenamedVaultState,
    remapWorkspaceLayoutPaths,
    removeDeletedPathFromLayout,
    requestQueuedNoteSave,
    resolveExplorerNodeRelativePath,
    resolveVaultExternalPath,
    runtime,
    scanInMemoryUnusedAttachments,
    set,
    syncVaultTreeFromBridge,
    uint8ArrayToBase64,
    updateNodeTextInTree,
    updateSavingNoteFromQueues,
    upsertNoteBufferPreservingSyncMeta,
  } = ctx;
  return {
    setActiveTab: (tab) => {
      set((prev) => {
        const nextLayout = ensurePanelVisible(prev.workspaceLayout, tab);
        return {
          activeTabId: tab,
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          readerFullscreen:
            prev.readerFullscreen &&
            tab === "reader" &&
            isFocusedActiveReaderTab(nextLayout),
        };
      });
      if (tab === "graph") {
        refreshGraphIfNeeded(true);
      }
    },

    setNoteBufferText: (notePath, text) => {
      set((prev) => {
        const resolvedPath = notePath ?? prev.activeNotePath;
        const matchingNode =
          resolvedPath !== null
            ? findNodeByPathInTree(prev.explorerSources, resolvedPath)
            : null;
        const targetNodeId =
          matchingNode?.id ??
          (resolvedPath === prev.activeNotePath
            ? prev.activeExplorerNodeId
            : null);

        if (resolvedPath !== null) {
          const existing = prev.noteBuffersByPath[resolvedPath];
          const lastSaved =
            existing?.lastSavedText ??
            (resolvedPath === prev.activeNotePath
              ? prev.lastSavedDocumentText
              : (matchingNode?.documentText ?? text));
          const dirty = text !== lastSaved;
          const isActivePath =
            resolvedPath === prev.activeNotePath || notePath === undefined;
          return {
            noteBuffersByPath: {
              ...prev.noteBuffersByPath,
              [resolvedPath]: {
                text,
                lastSavedText: lastSaved,
                dirty,
                bufferId: existing?.bufferId ?? allocateBufferId(),
                ...(existing?.lastSavedSha256 !== undefined
                  ? { lastSavedSha256: existing.lastSavedSha256 }
                  : {}),
                ...(existing?.externalConflict !== undefined
                  ? { externalConflict: existing.externalConflict }
                  : {}),
                ...(existing?.deletedOnDisk !== undefined
                  ? { deletedOnDisk: existing.deletedOnDisk }
                  : {}),
              },
            },
            ...(isActivePath
              ? {
                  activeNotePath: resolvedPath,
                  activeDocumentText: text,
                  lastSavedDocumentText: lastSaved,
                  noteDirty: dirty,
                  noteSaveNotice: null,
                  pendingJumpLocation: null,
                }
              : {}),
            ...(targetNodeId !== null
              ? {
                  explorerSources: updateNodeTextInTree(
                    prev.explorerSources,
                    targetNodeId,
                    text,
                  ),
                }
              : {}),
          };
        }

        return {
          activeDocumentText: text,
          noteDirty: text !== prev.lastSavedDocumentText,
          noteSaveNotice: null,
          pendingJumpLocation: null,
          ...(prev.activeExplorerNodeId !== null
            ? {
                explorerSources: updateNodeTextInTree(
                  prev.explorerSources,
                  prev.activeExplorerNodeId,
                  text,
                ),
              }
            : {}),
        };
      });
    },

    setActiveDocumentText: (text) => {
      get().setNoteBufferText(get().activeNotePath, text);
    },

    loadNotePathIntoBuffer: async (notePath) => {
      const state = get();
      const bridge = getBridge();
      const matchingNode = findNodeByPathInTree(
        state.explorerSources,
        notePath,
      );
      if (
        bridge?.readNote !== undefined &&
        state.activeVault !== null &&
        notePath.length > 0 &&
        !notePath.startsWith("$KVERIA_VAULT_PATH")
      ) {
        const requestedVaultId = state.activeVault.id;
        try {
          const res = await bridge.readNote({
            vaultId: requestedVaultId,
            filePath: notePath,
          });
          set((prev) => {
            if (prev.activeVault?.id !== requestedVaultId) {
              return prev;
            }
            const existingByRes = prev.noteBuffersByPath[res.filePath];
            const existingByNote = prev.noteBuffersByPath[notePath];
            if (
              existingByRes?.dirty === true ||
              existingByNote?.dirty === true ||
              existingByRes?.deletedOnDisk === true ||
              existingByNote?.deletedOnDisk === true ||
              existingByRes?.externalConflict !== undefined ||
              existingByNote?.externalConflict !== undefined
            ) {
              return prev;
            }
            const isCurrent =
              prev.activeNotePath === res.filePath ||
              prev.activeNotePath === notePath;
            const matchesPendingJump =
              prev.pendingJumpLocation !== null &&
              (prev.pendingJumpLocation.notePath === res.filePath ||
                prev.pendingJumpLocation.notePath === notePath);
            const stableBufferId =
              existingByRes?.bufferId ??
              existingByNote?.bufferId ??
              allocateBufferId();
            return {
              noteBuffersByPath: {
                ...prev.noteBuffersByPath,
                [notePath]: {
                  text: res.content,
                  lastSavedText: res.content,
                  dirty: false,
                  bufferId: stableBufferId,
                  ...(res.sha256 !== undefined
                    ? { lastSavedSha256: res.sha256 }
                    : {}),
                },
                [res.filePath]: {
                  text: res.content,
                  lastSavedText: res.content,
                  dirty: false,
                  bufferId: stableBufferId,
                  ...(res.sha256 !== undefined
                    ? { lastSavedSha256: res.sha256 }
                    : {}),
                },
              },
              ...(isCurrent
                ? {
                    activeNotePath: res.filePath,
                    activeDocumentText: res.content,
                    lastSavedDocumentText: res.content,
                    noteDirty: false,
                    ...(prev.activeCitationSpan !== null
                      ? { activeCitationSpan: { ...prev.activeCitationSpan } }
                      : {}),
                  }
                : {}),
              ...(matchesPendingJump && prev.pendingJumpLocation !== null
                ? {
                    pendingJumpLocation: {
                      ...prev.pendingJumpLocation,
                      notePath: res.filePath,
                      seq: ++runtime.nextJumpSeq,
                    },
                  }
                : {}),
            };
          });
          return;
        } catch {
          // Keep fallback documentText smoothly when path is virtual or unread.
        }
      }
      if (matchingNode?.documentText !== undefined) {
        const docText = matchingNode.documentText;
        set((prev) => {
          const existing = prev.noteBuffersByPath[notePath];
          if (
            existing?.dirty === true ||
            existing?.deletedOnDisk === true ||
            existing?.externalConflict !== undefined
          ) {
            return prev;
          }
          const isCurrent = prev.activeNotePath === notePath;
          return {
            noteBuffersByPath: {
              ...prev.noteBuffersByPath,
              [notePath]: upsertNoteBufferPreservingSyncMeta(existing, {
                text: docText,
                lastSavedText: docText,
                dirty: false,
              }),
            },
            ...(isCurrent
              ? {
                  activeDocumentText: docText,
                  lastSavedDocumentText: docText,
                  noteDirty: false,
                }
              : {}),
          };
        });
      }
    },

    saveNoteForPath: async (notePath) => {
      const state = get();
      const targetPath = notePath ?? state.activeNotePath;
      const targetEntry =
        targetPath !== null ? state.noteBuffersByPath[targetPath] : undefined;
      if (
        targetEntry?.externalConflict !== undefined ||
        targetEntry?.deletedOnDisk === true
      ) {
        return false;
      }
      if (targetPath === null) {
        set({ savingNote: true });
        try {
          return await executeNoteSavePass(null);
        } finally {
          updateSavingNoteFromQueues();
        }
      }
      return requestQueuedNoteSave(targetPath);
    },

    saveActiveNote: async () => get().saveNoteForPath(get().activeNotePath),

    dismissNoteSaveNotice: () => {
      set({ noteSaveNotice: null });
    },

    dismissVaultRestoreNotice: () => {
      set({ vaultRestoreNotice: null });
    },

    handleVaultExternalChange: (event) => {
      const run = runtime.externalChangeQueue
        .catch(() => undefined)
        .then(async () => {
          const initial = get();
          if (
            initial.activeVault === null ||
            event.vaultId !== initial.activeVault.id
          ) {
            return;
          }
          const vaultId = initial.activeVault.id;
          const bridge = getBridge();
          const t = getWorkbenchTranslations(initial.locale);

          // 1. Apply reconciled moves/renames first (deduplicated) so oldPath is not treated as deleted.
          const relocations: Array<{
            readonly oldPath: string;
            readonly newPath: string;
            movedAndEdited: boolean;
          }> = [];
          const relocationIndexByPair = new Map<string, number>();
          const relocatedOldPaths = new Set<string>();
          const relocatedNewPaths = new Map<string, boolean>();

          const addRelocation = (
            oldPath: string | null,
            newPath: string | null,
            movedAndEdited: boolean,
          ): void => {
            if (oldPath === null || newPath === null || oldPath === newPath) {
              return;
            }
            const pairKey = `${oldPath}->${newPath}`;
            const existingIdx = relocationIndexByPair.get(pairKey);
            if (existingIdx !== undefined) {
              if (movedAndEdited) {
                relocations[existingIdx]!.movedAndEdited = true;
                relocatedNewPaths.set(newPath, true);
              }
              return;
            }
            relocationIndexByPair.set(pairKey, relocations.length);
            relocations.push({ oldPath, newPath, movedAndEdited });
            relocatedOldPaths.add(oldPath);
            relocatedNewPaths.set(newPath, movedAndEdited);
          };

          for (const pair of event.reconcile?.relocated ?? []) {
            const oldPath = resolveVaultExternalPath(
              initial,
              pair.previousSourceRefId ?? pair.sourceRefId,
              pair.oldPath,
            );
            const newPath = resolveVaultExternalPath(
              initial,
              pair.sourceRefId,
              pair.newPath,
            );
            addRelocation(oldPath, newPath, pair.movedAndEdited === true);
          }

          for (const item of event.reconcile?.changes ?? []) {
            if (
              item.action !== "relocated" &&
              item.action !== "moved-and-edited"
            ) {
              continue;
            }
            const oldPath =
              item.oldPath !== undefined
                ? resolveVaultExternalPath(
                    initial,
                    item.previousSourceRefId ?? item.sourceRefId,
                    item.oldPath,
                  )
                : resolveVaultExternalPath(
                    initial,
                    item.previousSourceRefId ?? item.sourceRefId,
                    item.previousRelativePath,
                  );
            const newPath =
              item.newPath !== undefined
                ? resolveVaultExternalPath(
                    initial,
                    item.sourceRefId,
                    item.newPath,
                  )
                : resolveVaultExternalPath(
                    initial,
                    item.sourceRefId,
                    item.relativePath,
                  );
            addRelocation(oldPath, newPath, item.action === "moved-and-edited");
          }

          if (relocations.length > 0) {
            set((prev) => {
              if (prev.activeVault?.id !== vaultId) {
                return prev;
              }
              let nextState: WorkbenchState = prev;
              let touchedOpenBuffer = false;
              const openBefore = collectOpenNotePaths(prev);
              for (const rel of relocations) {
                if (openBefore.has(rel.oldPath)) {
                  touchedOpenBuffer = true;
                }
                const remapped = remapRenamedVaultState(
                  nextState,
                  rel.oldPath,
                  rel.newPath,
                  false,
                );
                const nextBuffers = { ...remapped.noteBuffersByPath };
                const movedBuf = nextBuffers[rel.newPath];
                if (movedBuf?.deletedOnDisk === true) {
                  const { deletedOnDisk: _cleared, ...restBuf } = movedBuf;
                  nextBuffers[rel.newPath] = restBuf;
                }
                nextState = {
                  ...nextState,
                  ...remapped,
                  noteBuffersByPath: nextBuffers,
                };
              }
              return {
                ...(nextState.activeNotePath !== prev.activeNotePath
                  ? { activeNotePath: nextState.activeNotePath }
                  : {}),
                ...(nextState.pendingJumpLocation !== prev.pendingJumpLocation
                  ? { pendingJumpLocation: nextState.pendingJumpLocation }
                  : {}),
                noteBuffersByPath: nextState.noteBuffersByPath,
                itemCustomizations: nextState.itemCustomizations,
                fileGroups: nextState.fileGroups,
                workspaceLayout: nextState.workspaceLayout,
                layoutHistory: nextState.layoutHistory,
                ...(nextState.profile !== prev.profile
                  ? { profile: nextState.profile }
                  : {}),
                ...(touchedOpenBuffer
                  ? { noteSaveNotice: t.externalRelocatedNotice }
                  : {}),
              };
            });
          }

          const afterRelocate = get();
          if (afterRelocate.activeVault?.id !== vaultId) {
            return;
          }
          const openPaths = collectOpenNotePaths(afterRelocate);

          // 2. Identify externally removed files (excluding relocated oldPaths).
          const removedPaths = new Set<string>();
          for (const ev of event.events) {
            if (ev.action === "removed") {
              const resolved = resolveVaultExternalPath(
                afterRelocate,
                ev.sourceRefId,
                ev.canonicalPath,
              );
              if (resolved !== null && !relocatedOldPaths.has(resolved)) {
                removedPaths.add(resolved);
              }
            }
          }
          for (const item of event.reconcile?.changes ?? []) {
            if (
              item.action === "retracted" ||
              item.action === "missing-pending"
            ) {
              const resolved = resolveVaultExternalPath(
                afterRelocate,
                item.sourceRefId,
                item.relativePath,
              );
              if (resolved !== null && !relocatedOldPaths.has(resolved)) {
                removedPaths.add(resolved);
              }
            }
          }

          const openRemovedPaths = [...removedPaths].filter((p) =>
            openPaths.has(p),
          );
          if (openRemovedPaths.length > 0) {
            set((prev) => {
              if (prev.activeVault?.id !== vaultId) {
                return prev;
              }
              const nextBuffers = { ...prev.noteBuffersByPath };
              for (const removedPath of openRemovedPaths) {
                const existing = nextBuffers[removedPath];
                const fallbackNode = findNodeByPathInTree(
                  prev.explorerSources,
                  removedPath,
                );
                const text =
                  existing?.text ??
                  (prev.activeNotePath === removedPath
                    ? prev.activeDocumentText
                    : (fallbackNode?.documentText ?? ""));
                const lastSavedText =
                  existing?.lastSavedText ??
                  (prev.activeNotePath === removedPath
                    ? prev.lastSavedDocumentText
                    : text);
                const { externalConflict: _clearedConflict, ...restExisting } =
                  existing ?? {
                    text,
                    lastSavedText,
                    dirty:
                      prev.activeNotePath === removedPath
                        ? prev.noteDirty
                        : false,
                  };
                nextBuffers[removedPath] = {
                  ...restExisting,
                  text,
                  lastSavedText,
                  dirty:
                    existing?.dirty ??
                    (prev.activeNotePath === removedPath
                      ? prev.noteDirty
                      : false),
                  bufferId: existing?.bufferId ?? allocateBufferId(),
                  deletedOnDisk: true,
                };
              }
              return { noteBuffersByPath: nextBuffers };
            });
          }

          // 3. Identify modified / restored / moved-and-edited open buffers.
          const modifiedPaths = new Set<string>();
          for (const ev of event.events) {
            if (ev.action === "modified" || ev.action === "added") {
              const resolved = resolveVaultExternalPath(
                afterRelocate,
                ev.sourceRefId,
                ev.canonicalPath,
              );
              if (
                resolved !== null &&
                !removedPaths.has(resolved) &&
                !relocatedOldPaths.has(resolved)
              ) {
                modifiedPaths.add(resolved);
              }
            }
          }
          for (const item of event.reconcile?.changes ?? []) {
            if (
              item.action === "edited" ||
              item.action === "restored" ||
              item.action === "moved-and-edited" ||
              item.action === "relocated"
            ) {
              const resolved = resolveVaultExternalPath(
                afterRelocate,
                item.sourceRefId,
                item.relativePath,
              );
              if (resolved !== null && !removedPaths.has(resolved)) {
                modifiedPaths.add(resolved);
              }
            }
          }

          for (const modPath of modifiedPaths) {
            if (!openPaths.has(modPath)) {
              continue;
            }
            const currentState = get();
            if (currentState.activeVault?.id !== vaultId) {
              return;
            }
            const currentBuf = currentState.noteBuffersByPath[modPath];
            const isCurrentlyDirty =
              currentBuf !== undefined
                ? currentBuf.dirty
                : currentState.activeNotePath === modPath
                  ? currentState.noteDirty
                  : false;

            if (bridge?.readNote !== undefined) {
              try {
                const readRes = await bridge.readNote({
                  vaultId,
                  filePath: modPath,
                });
                set((prev) => {
                  if (prev.activeVault?.id !== vaultId) {
                    return prev;
                  }
                  const latestBuf = prev.noteBuffersByPath[modPath];
                  const latestDirty =
                    latestBuf !== undefined
                      ? latestBuf.dirty
                      : prev.activeNotePath === modPath
                        ? prev.noteDirty
                        : false;

                  if (!latestDirty) {
                    const isUnchangedEcho =
                      latestBuf !== undefined &&
                      latestBuf.deletedOnDisk !== true &&
                      latestBuf.externalConflict === undefined &&
                      readRes.content === latestBuf.text &&
                      readRes.sha256 === latestBuf.lastSavedSha256;
                    if (isUnchangedEcho) {
                      return prev;
                    }
                    const stableId = latestBuf?.bufferId ?? allocateBufferId();
                    const nextEntry: NoteBufferEntry = {
                      text: readRes.content,
                      lastSavedText: readRes.content,
                      dirty: false,
                      bufferId: stableId,
                      ...(readRes.sha256 !== undefined
                        ? { lastSavedSha256: readRes.sha256 }
                        : {}),
                    };
                    const nextBuffers = {
                      ...prev.noteBuffersByPath,
                      [modPath]: nextEntry,
                      ...(readRes.filePath !== modPath
                        ? { [readRes.filePath]: nextEntry }
                        : {}),
                    };
                    const isActive =
                      prev.activeNotePath === modPath ||
                      prev.activeNotePath === readRes.filePath;
                    const matchingNode = findNodeByPathInTree(
                      prev.explorerSources,
                      modPath,
                    );
                    const wasPureRelocation =
                      relocatedNewPaths.get(modPath) === false &&
                      latestBuf?.lastSavedSha256 !== undefined &&
                      readRes.sha256 === latestBuf.lastSavedSha256;
                    return {
                      noteBuffersByPath: nextBuffers,
                      recoveryError: null,
                      ...(isActive
                        ? {
                            activeDocumentText: readRes.content,
                            lastSavedDocumentText: readRes.content,
                            noteDirty: false,
                          }
                        : {}),
                      ...(matchingNode !== null
                        ? {
                            explorerSources: updateNodeTextInTree(
                              prev.explorerSources,
                              matchingNode.id,
                              readRes.content,
                            ),
                          }
                        : {}),
                      noteSaveNotice: wasPureRelocation
                        ? t.externalRelocatedNotice
                        : t.externalReloadNotice,
                    };
                  }

                  if (
                    readRes.sha256 !== undefined &&
                    latestBuf?.lastSavedSha256 !== undefined &&
                    readRes.sha256 === latestBuf.lastSavedSha256
                  ) {
                    if (latestBuf.deletedOnDisk === true) {
                      const { deletedOnDisk: _cleared, ...rest } = latestBuf;
                      return {
                        noteBuffersByPath: {
                          ...prev.noteBuffersByPath,
                          [modPath]: rest,
                        },
                      };
                    }
                    return prev;
                  }

                  const baseText =
                    latestBuf?.text ??
                    (prev.activeNotePath === modPath
                      ? prev.activeDocumentText
                      : "");
                  const baseSaved =
                    latestBuf?.lastSavedText ??
                    (prev.activeNotePath === modPath
                      ? prev.lastSavedDocumentText
                      : baseText);
                  const { deletedOnDisk: _clearedDeleted, ...restLatest } =
                    latestBuf ?? {
                      text: baseText,
                      lastSavedText: baseSaved,
                      dirty: true,
                    };
                  return {
                    noteBuffersByPath: {
                      ...prev.noteBuffersByPath,
                      [modPath]: {
                        ...restLatest,
                        text: baseText,
                        lastSavedText: baseSaved,
                        dirty: true,
                        bufferId: latestBuf?.bufferId ?? allocateBufferId(),
                        externalConflict: {
                          detectedAt: new Date().toISOString(),
                          source: "external-change",
                          diskExists: true,
                          diskSha256: readRes.sha256 ?? null,
                          diskText: readRes.content,
                          showDiff:
                            latestBuf?.externalConflict?.showDiff ?? false,
                        },
                      },
                    },
                  };
                });
              } catch (readErr: unknown) {
                if (isFileMissingError(readErr)) {
                  set((prev) => {
                    if (prev.activeVault?.id !== vaultId) {
                      return prev;
                    }
                    const latestBuf = prev.noteBuffersByPath[modPath];
                    const fallbackText =
                      latestBuf?.text ??
                      (prev.activeNotePath === modPath
                        ? prev.activeDocumentText
                        : "");
                    const fallbackSaved =
                      latestBuf?.lastSavedText ?? fallbackText;
                    const { externalConflict: _clearedConflict, ...rest } =
                      latestBuf ?? {
                        text: fallbackText,
                        lastSavedText: fallbackSaved,
                        dirty: isCurrentlyDirty,
                      };
                    return {
                      noteBuffersByPath: {
                        ...prev.noteBuffersByPath,
                        [modPath]: {
                          ...rest,
                          text: fallbackText,
                          lastSavedText: fallbackSaved,
                          dirty: latestBuf?.dirty ?? isCurrentlyDirty,
                          bufferId: latestBuf?.bufferId ?? allocateBufferId(),
                          deletedOnDisk: true,
                        },
                      },
                    };
                  });
                }
              }
            } else if (isCurrentlyDirty) {
              set((prev) => {
                if (prev.activeVault?.id !== vaultId) {
                  return prev;
                }
                const latestBuf = prev.noteBuffersByPath[modPath];
                const fallbackText =
                  latestBuf?.text ??
                  (prev.activeNotePath === modPath
                    ? prev.activeDocumentText
                    : "");
                const fallbackSaved = latestBuf?.lastSavedText ?? fallbackText;
                return {
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [modPath]: {
                      ...(latestBuf ?? {
                        text: fallbackText,
                        lastSavedText: fallbackSaved,
                        dirty: true,
                      }),
                      bufferId: latestBuf?.bufferId ?? allocateBufferId(),
                      externalConflict: {
                        detectedAt: new Date().toISOString(),
                        source: "external-change",
                        diskExists: true,
                        diskSha256: null,
                        diskText: null,
                        showDiff:
                          latestBuf?.externalConflict?.showDiff ?? false,
                      },
                    },
                  },
                };
              });
            }
          }

          if (get().activeVault?.id !== vaultId) {
            return;
          }

          // 3b. Reconcile open .kvcanvas documents through the Canvas slice.
          try {
            await get().handleCanvasExternalChange(event);
          } catch {
            // Keep canvas sync failures isolated from note reconciliation.
          }
          if (get().activeVault?.id !== vaultId) {
            return;
          }
          // 3c. Reconcile open .kvflow documents through the Workflow slice.
          try {
            await get().handleWorkflowExternalChange(event);
          } catch {
            // Keep workflow sync failures isolated from note reconciliation.
          }
          if (get().activeVault?.id !== vaultId) {
            return;
          }

          // 4. Refresh Vault Explorer tree without clobbering open/dirty/deleted buffers.
          if (bridge?.scanVaultTree !== undefined) {
            try {
              await refreshExplorerTreeNonDestructive(bridge, vaultId);
            } catch {
              // Keep current explorer tree when transient scan fails.
            }
          }

          if (
            get().activeVault?.id === vaultId &&
            (get().graphProjection !== null || get().activeTabId === "graph")
          ) {
            void get().projectVaultGraph();
          }
        });
      runtime.externalChangeQueue = run;
      return run;
    },

    toggleNoteConflictDiff: async (notePath) => {
      const state = get();
      const existing = state.noteBuffersByPath[notePath];
      if (existing?.externalConflict === undefined) {
        return;
      }
      const nextShowDiff = !existing.externalConflict.showDiff;
      let nextDiskText = existing.externalConflict.diskText;
      let nextDiskSha = existing.externalConflict.diskSha256;

      const bridge = getBridge();
      if (
        nextShowDiff &&
        nextDiskText === null &&
        bridge?.readNote !== undefined &&
        state.activeVault !== null
      ) {
        try {
          const readRes = await bridge.readNote({
            vaultId: state.activeVault.id,
            filePath: notePath,
          });
          nextDiskText = readRes.content;
          nextDiskSha = readRes.sha256 ?? nextDiskSha;
        } catch {
          // Leave diskText null if disk read fails.
        }
      }

      set((prev) => {
        const latest = prev.noteBuffersByPath[notePath];
        if (latest?.externalConflict === undefined) {
          return prev;
        }
        return {
          noteBuffersByPath: {
            ...prev.noteBuffersByPath,
            [notePath]: {
              ...latest,
              externalConflict: {
                ...latest.externalConflict,
                diskText: nextDiskText,
                diskSha256: nextDiskSha,
                showDiff: nextShowDiff,
              },
            },
          },
        };
      });
    },

    resolveNoteConflictReloadFromDisk: async (notePath) => {
      const state = get();
      const existing = state.noteBuffersByPath[notePath];
      const bridge = getBridge();
      let nextText = existing?.externalConflict?.diskText ?? null;
      let nextSha = existing?.externalConflict?.diskSha256 ?? undefined;

      if (bridge?.readNote !== undefined && state.activeVault !== null) {
        try {
          const readRes = await bridge.readNote({
            vaultId: state.activeVault.id,
            filePath: notePath,
          });
          nextText = readRes.content;
          nextSha = readRes.sha256 ?? nextSha;
        } catch (err: unknown) {
          if (isFileMissingError(err)) {
            set((prev) => {
              const latest = prev.noteBuffersByPath[notePath];
              if (latest === undefined) {
                return prev;
              }
              const { externalConflict: _clearedConflict, ...rest } = latest;
              return {
                recoveryError: null,
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [notePath]: {
                    ...rest,
                    deletedOnDisk: true,
                  },
                },
              };
            });
            return false;
          }
          set({
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      }

      if (nextText === null) {
        return false;
      }

      const resolvedText = nextText;
      set((prev) => {
        const latest = prev.noteBuffersByPath[notePath];
        const t = getWorkbenchTranslations(prev.locale);
        const matchingNode = findNodeByPathInTree(
          prev.explorerSources,
          notePath,
        );
        const isActive = prev.activeNotePath === notePath;
        return {
          recoveryError: null,
          noteSaveNotice: t.externalConflictReloadedNotice,
          noteBuffersByPath: {
            ...prev.noteBuffersByPath,
            [notePath]: {
              text: resolvedText,
              lastSavedText: resolvedText,
              dirty: false,
              bufferId: latest?.bufferId ?? allocateBufferId(),
              ...(nextSha !== undefined ? { lastSavedSha256: nextSha } : {}),
            },
          },
          ...(isActive
            ? {
                activeDocumentText: resolvedText,
                lastSavedDocumentText: resolvedText,
                noteDirty: false,
              }
            : {}),
          ...(matchingNode !== null
            ? {
                explorerSources: updateNodeTextInTree(
                  prev.explorerSources,
                  matchingNode.id,
                  resolvedText,
                ),
              }
            : {}),
        };
      });
      return true;
    },

    resolveNoteConflictOverwriteDisk: async (notePath) => {
      const state = get();
      const existing = state.noteBuffersByPath[notePath];
      if (existing === undefined) {
        return false;
      }
      const contentToSave = existing.text;
      const expectedSha256 = existing.externalConflict?.diskSha256 ?? undefined;
      const bridge = getBridge();

      set({ savingNote: true });
      if (bridge?.saveNote !== undefined && state.activeVault !== null) {
        try {
          const saveRes = await bridge.saveNote({
            vaultId: state.activeVault.id,
            filePath: notePath,
            content: contentToSave,
            ...(expectedSha256 !== null && expectedSha256 !== undefined
              ? { expectedSha256 }
              : {}),
            reconcile: true,
          });
          if (saveRes?.conflict === true || saveRes?.ok === false) {
            if (
              saveRes.diskExists === false ||
              saveRes.reason === "file_missing"
            ) {
              set((prev) => {
                const latest = prev.noteBuffersByPath[notePath] ?? existing;
                const { externalConflict: _clearedConflict, ...rest } = latest;
                return {
                  savingNote: false,
                  recoveryError: sanitizeUserErrorMessage(
                    { code: saveRes.code ?? "SAVE_CONFLICT" },
                    prev.locale,
                  ),
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [notePath]: {
                      ...rest,
                      deletedOnDisk: true,
                    },
                  },
                };
              });
              return false;
            }
            let diskContent: string | null =
              existing.externalConflict?.diskText ?? null;
            let diskSha256: string | null =
              saveRes.currentSha256 ?? expectedSha256 ?? null;
            if (bridge.readNote !== undefined) {
              try {
                const freshRead = await bridge.readNote({
                  vaultId: state.activeVault.id,
                  filePath: notePath,
                });
                diskContent = freshRead.content;
                diskSha256 = freshRead.sha256 ?? diskSha256;
              } catch {
                // Keep fallback diskSha256 if read fails.
              }
            }
            set((prev) => {
              const latest = prev.noteBuffersByPath[notePath] ?? existing;
              return {
                savingNote: false,
                recoveryError: sanitizeUserErrorMessage(
                  { code: saveRes.code ?? "SAVE_CONFLICT" },
                  prev.locale,
                ),
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [notePath]: {
                    ...latest,
                    externalConflict: {
                      detectedAt: new Date().toISOString(),
                      source: "save-conflict",
                      diskExists: true,
                      diskSha256,
                      diskText: diskContent,
                      showDiff: latest.externalConflict?.showDiff ?? false,
                    },
                  },
                },
              };
            });
            return false;
          }

          const nextSha256 = saveRes.sha256;
          set((prev) => {
            const t = getWorkbenchTranslations(prev.locale);
            const matchingNode = findNodeByPathInTree(
              prev.explorerSources,
              notePath,
            );
            return {
              savingNote: false,
              recoveryError: null,
              noteSaveNotice: t.headerSavedBadge,
              noteBuffersByPath: {
                ...prev.noteBuffersByPath,
                [notePath]: {
                  text: contentToSave,
                  lastSavedText: contentToSave,
                  dirty: false,
                  bufferId: existing.bufferId ?? allocateBufferId(),
                  ...(nextSha256 !== undefined
                    ? { lastSavedSha256: nextSha256 }
                    : {}),
                },
              },
              ...(prev.activeNotePath === notePath
                ? {
                    activeDocumentText: contentToSave,
                    lastSavedDocumentText: contentToSave,
                    noteDirty: false,
                  }
                : {}),
              ...(matchingNode !== null
                ? {
                    explorerSources: updateNodeTextInTree(
                      prev.explorerSources,
                      matchingNode.id,
                      contentToSave,
                    ),
                  }
                : {}),
            };
          });
          return true;
        } catch (err: unknown) {
          set({
            savingNote: false,
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      }

      set((prev) => {
        const t = getWorkbenchTranslations(prev.locale);
        return {
          savingNote: false,
          recoveryError: null,
          noteSaveNotice: t.headerSavedBadge,
          noteBuffersByPath: {
            ...prev.noteBuffersByPath,
            [notePath]: {
              text: contentToSave,
              lastSavedText: contentToSave,
              dirty: false,
              bufferId: existing.bufferId ?? allocateBufferId(),
            },
          },
          ...(prev.activeNotePath === notePath
            ? {
                activeDocumentText: contentToSave,
                lastSavedDocumentText: contentToSave,
                noteDirty: false,
              }
            : {}),
        };
      });
      return true;
    },

    resolveNoteConflictSaveAsCopy: async (notePath) => {
      const state = get();
      const existing = state.noteBuffersByPath[notePath];
      if (existing === undefined || state.activeVault === null) {
        return false;
      }
      const copyFileName = buildConflictCopyFileName(notePath);
      const matchingNode = findNodeByPathInTree(
        state.explorerSources,
        notePath,
      );
      const sourceObj =
        matchingNode !== null
          ? state.activeVault.sources.find(
              (src) => src.id === matchingNode.sourceRefId,
            )
          : undefined;
      const isReadOnlySource =
        matchingNode?.access === "read-only" ||
        (sourceObj !== undefined &&
          getSourceRefAccess(sourceObj) === "read-only");
      const parentDir = getPosixDirname(notePath);
      const bridge = getBridge();

      if (bridge?.createNote !== undefined) {
        try {
          const createRes = await bridge.createNote({
            vaultId: state.activeVault.id,
            ...(!isReadOnlySource && parentDir.length > 0 ? { parentDir } : {}),
            ...(!isReadOnlySource && matchingNode?.sourceRefId !== undefined
              ? { sourceRefId: matchingNode.sourceRefId }
              : {}),
            activePath: notePath,
            ...(matchingNode?.sourceRefId !== undefined
              ? { activeSourceRefId: matchingNode.sourceRefId }
              : {}),
            viewKind: "tree",
            placement: "active-folder",
            fileName: copyFileName,
            content: existing.text,
            autoRenameOnCollision: true,
            ...(!isStandardNoteExtension(copyFileName)
              ? { genericFile: true }
              : {}),
          });

          let copySha256: string | undefined;
          if (bridge.readNote !== undefined) {
            try {
              const copyRead = await bridge.readNote({
                vaultId: state.activeVault.id,
                filePath: createRes.filePath,
              });
              copySha256 = copyRead.sha256;
            } catch {
              // Continue cleanly without SHA if immediate read fails.
            }
          }

          if (bridge.scanVaultTree !== undefined) {
            try {
              await refreshExplorerTreeNonDestructive(
                bridge,
                state.activeVault.id,
              );
            } catch {
              // Keep existing tree on transient scan failure.
            }
          }

          let diskText = existing.externalConflict?.diskText ?? null;
          let diskSha256 = existing.externalConflict?.diskSha256 ?? null;
          let diskDeleted = false;
          if (diskText === null && bridge.readNote !== undefined) {
            try {
              const origRead = await bridge.readNote({
                vaultId: state.activeVault.id,
                filePath: notePath,
              });
              diskText = origRead.content;
              diskSha256 = origRead.sha256 ?? diskSha256;
            } catch (readErr: unknown) {
              if (isFileMissingError(readErr)) {
                diskDeleted = true;
              }
            }
          }

          set((prev) => {
            const t = getWorkbenchTranslations(prev.locale);
            const nextBuffers = { ...prev.noteBuffersByPath };
            if (diskText !== null) {
              nextBuffers[notePath] = {
                text: diskText,
                lastSavedText: diskText,
                dirty: false,
                bufferId: existing.bufferId ?? allocateBufferId(),
                ...(diskSha256 !== null ? { lastSavedSha256: diskSha256 } : {}),
              };
            } else if (diskDeleted) {
              const { externalConflict: _clearedConflict, ...restOrig } =
                existing;
              nextBuffers[notePath] = {
                ...restOrig,
                deletedOnDisk: true,
              };
            } else {
              const { externalConflict: _clearedConflict, ...restOrig } =
                existing;
              nextBuffers[notePath] = {
                ...restOrig,
                lastSavedText: existing.lastSavedText,
                dirty: existing.text !== existing.lastSavedText,
              };
            }

            nextBuffers[createRes.filePath] = {
              text: existing.text,
              lastSavedText: existing.text,
              dirty: false,
              bufferId: allocateBufferId(),
              ...(copySha256 !== undefined
                ? { lastSavedSha256: copySha256 }
                : {}),
            };

            const copyTitle =
              createRes.filePath.split(/[\\/]/).pop() ?? copyFileName;
            const nextLayout = dockTabIntoLeaf(
              prev.workspaceLayout,
              prev.workspaceLayout.focusedLeafId,
              {
                key: `note:${createRes.filePath}`,
                kind: "notes",
                title: copyTitle,
                notePath: createRes.filePath,
                closable: true,
              },
              "center",
            );

            const copyNode = findNodeByPathInTree(
              prev.explorerSources,
              createRes.filePath,
            );

            return {
              recoveryError: null,
              noteSaveNotice: `${t.externalConflictSavedCopyNotice}: ${copyTitle}`,
              activeTabId: "notes",
              activeNotePath: createRes.filePath,
              activeDocumentText: existing.text,
              lastSavedDocumentText: existing.text,
              noteDirty: false,
              ...(copyNode !== null
                ? { activeExplorerNodeId: copyNode.id }
                : {}),
              noteBuffersByPath: nextBuffers,
              workspaceLayout: nextLayout,
              layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
            };
          });
          return true;
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      }

      // In-memory / mock-bridge fallback for unit tests without bridge.createNote.
      const copyPath =
        parentDir.length > 0 ? `${parentDir}/${copyFileName}` : copyFileName;
      const diskText = existing.externalConflict?.diskText ?? null;
      const diskSha256 = existing.externalConflict?.diskSha256 ?? null;
      set((prev) => {
        const t = getWorkbenchTranslations(prev.locale);
        const nextBuffers = { ...prev.noteBuffersByPath };
        if (diskText !== null) {
          nextBuffers[notePath] = {
            text: diskText,
            lastSavedText: diskText,
            dirty: false,
            bufferId: existing.bufferId ?? allocateBufferId(),
            ...(diskSha256 !== null ? { lastSavedSha256: diskSha256 } : {}),
          };
        } else {
          const { externalConflict: _clearedConflict, ...restOrig } = existing;
          nextBuffers[notePath] = {
            ...restOrig,
            dirty: false,
            lastSavedText: existing.text,
          };
        }
        nextBuffers[copyPath] = {
          text: existing.text,
          lastSavedText: existing.text,
          dirty: false,
          bufferId: allocateBufferId(),
        };
        const copyTitle = copyPath.split(/[\\/]/).pop() ?? copyFileName;
        const nextLayout = dockTabIntoLeaf(
          prev.workspaceLayout,
          prev.workspaceLayout.focusedLeafId,
          {
            key: `note:${copyPath}`,
            kind: "notes",
            title: copyTitle,
            notePath: copyPath,
            closable: true,
          },
          "center",
        );
        return {
          recoveryError: null,
          noteSaveNotice: `${t.externalConflictSavedCopyNotice}: ${copyTitle}`,
          activeTabId: "notes",
          activeNotePath: copyPath,
          activeDocumentText: existing.text,
          lastSavedDocumentText: existing.text,
          noteDirty: false,
          noteBuffersByPath: nextBuffers,
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
        };
      });
      return true;
    },

    saveDeletedNoteBackToDisk: async (notePath) => {
      const state = get();
      const existing = state.noteBuffersByPath[notePath];
      if (existing === undefined || state.activeVault === null) {
        return false;
      }
      const contentToSave = existing.text;
      const bridge = getBridge();
      set({ savingNote: true });

      if (bridge?.saveNote !== undefined) {
        try {
          const saveRes = await bridge.saveNote({
            vaultId: state.activeVault.id,
            filePath: notePath,
            content: contentToSave,
            reconcile: true,
          });
          if (saveRes?.conflict === true || saveRes?.ok === false) {
            set({
              savingNote: false,
              recoveryError: sanitizeUserErrorMessage(
                { code: saveRes.code ?? "SAVE_CONFLICT" },
                state.locale,
              ),
            });
            return false;
          }
          if (bridge.scanVaultTree !== undefined) {
            try {
              await refreshExplorerTreeNonDestructive(
                bridge,
                state.activeVault.id,
              );
            } catch {
              // Keep existing tree on transient scan failure.
            }
          }
          set((prev) => {
            const t = getWorkbenchTranslations(prev.locale);
            return {
              savingNote: false,
              recoveryError: null,
              noteSaveNotice: t.externalDeletedRestoredNotice,
              noteBuffersByPath: {
                ...prev.noteBuffersByPath,
                [notePath]: {
                  text: contentToSave,
                  lastSavedText: contentToSave,
                  dirty: false,
                  bufferId: existing.bufferId ?? allocateBufferId(),
                  ...(saveRes.sha256 !== undefined
                    ? { lastSavedSha256: saveRes.sha256 }
                    : {}),
                },
              },
              ...(prev.activeNotePath === notePath
                ? {
                    activeDocumentText: contentToSave,
                    lastSavedDocumentText: contentToSave,
                    noteDirty: false,
                  }
                : {}),
            };
          });
          return true;
        } catch (err: unknown) {
          if (bridge.createNote !== undefined) {
            try {
              const fileName = notePath.split(/[\\/]/).pop() ?? "note.md";
              const parentDir = getPosixDirname(notePath);
              const createRes = await bridge.createNote({
                vaultId: state.activeVault.id,
                ...(parentDir.length > 0 ? { parentDir } : {}),
                activePath: notePath,
                fileName,
                content: contentToSave,
                overwrite: true,
                ...(!isStandardNoteExtension(fileName)
                  ? { genericFile: true }
                  : {}),
              });
              if (bridge.scanVaultTree !== undefined) {
                try {
                  await refreshExplorerTreeNonDestructive(
                    bridge,
                    state.activeVault.id,
                  );
                } catch {
                  // Ignore transient scan failure.
                }
              }
              set((prev) => {
                const t = getWorkbenchTranslations(prev.locale);
                const nextBuffers = { ...prev.noteBuffersByPath };
                delete nextBuffers[notePath];
                nextBuffers[createRes.filePath] = {
                  text: contentToSave,
                  lastSavedText: contentToSave,
                  dirty: false,
                  bufferId: existing.bufferId ?? allocateBufferId(),
                };
                const remappedLayout = remapWorkspaceLayoutPaths(
                  prev.workspaceLayout,
                  notePath,
                  createRes.filePath,
                  false,
                );
                return {
                  savingNote: false,
                  recoveryError: null,
                  noteSaveNotice: t.externalDeletedRestoredNotice,
                  noteBuffersByPath: nextBuffers,
                  workspaceLayout: remappedLayout,
                  layoutHistory: {
                    ...prev.layoutHistory,
                    present: remappedLayout,
                  },
                  ...(prev.activeNotePath === notePath
                    ? {
                        activeNotePath: createRes.filePath,
                        activeDocumentText: contentToSave,
                        lastSavedDocumentText: contentToSave,
                        noteDirty: false,
                      }
                    : {}),
                };
              });
              return true;
            } catch (fallbackErr: unknown) {
              set({
                savingNote: false,
                recoveryError: sanitizeUserErrorMessage(
                  fallbackErr,
                  state.locale,
                ),
              });
              return false;
            }
          }
          set({
            savingNote: false,
            recoveryError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      }

      set((prev) => {
        const t = getWorkbenchTranslations(prev.locale);
        return {
          savingNote: false,
          recoveryError: null,
          noteSaveNotice: t.externalDeletedRestoredNotice,
          noteBuffersByPath: {
            ...prev.noteBuffersByPath,
            [notePath]: {
              text: contentToSave,
              lastSavedText: contentToSave,
              dirty: false,
              bufferId: existing.bufferId ?? allocateBufferId(),
            },
          },
          ...(prev.activeNotePath === notePath
            ? {
                activeDocumentText: contentToSave,
                lastSavedDocumentText: contentToSave,
                noteDirty: false,
              }
            : {}),
        };
      });
      return true;
    },

    closeDeletedNoteTab: (notePath, tabKey, leafId) => {
      set((prev) => {
        const nextLayout = removeDeletedPathFromLayout(
          prev.workspaceLayout,
          notePath,
          tabKey,
          leafId,
        );
        const stillOpenElsewhere =
          collectLayoutNotePaths(nextLayout).has(notePath);
        const nextBuffers = { ...prev.noteBuffersByPath };
        if (!stillOpenElsewhere) {
          delete nextBuffers[notePath];
        }

        const focusedLeaf = findLeafById(
          nextLayout.root,
          nextLayout.focusedLeafId,
        );
        const activeTab = focusedLeaf?.tabs.find(
          (item) => item.key === focusedLeaf.activeTabKey,
        );

        let nextActiveNotePath = prev.activeNotePath;
        let nextActiveDocumentText = prev.activeDocumentText;
        let nextLastSavedDocumentText = prev.lastSavedDocumentText;
        let nextNoteDirty = prev.noteDirty;

        if (prev.activeNotePath === notePath) {
          if (activeTab?.kind === "notes" && activeTab.notePath !== undefined) {
            const nextBuf = nextBuffers[activeTab.notePath];
            const nextNode = findNodeByPathInTree(
              prev.explorerSources,
              activeTab.notePath,
            );
            nextActiveNotePath = activeTab.notePath;
            nextActiveDocumentText =
              nextBuf?.text ?? nextNode?.documentText ?? "";
            nextLastSavedDocumentText =
              nextBuf?.lastSavedText ?? nextActiveDocumentText;
            nextNoteDirty = nextBuf?.dirty ?? false;
          } else {
            nextActiveNotePath = null;
            nextActiveDocumentText = "";
            nextLastSavedDocumentText = "";
            nextNoteDirty = false;
          }
        }

        return {
          noteBuffersByPath: nextBuffers,
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          activeNotePath: nextActiveNotePath,
          activeDocumentText: nextActiveDocumentText,
          lastSavedDocumentText: nextLastSavedDocumentText,
          noteDirty: nextNoteDirty,
          recoveryError: null,
          noteSaveNotice: null,
        };
      });
    },

    setLivePreviewEnabled: (enabled) => {
      set({ livePreviewEnabled: enabled });
    },

    toggleLivePreview: () => {
      set((prev) => ({ livePreviewEnabled: !prev.livePreviewEnabled }));
    },

    setCursorUtf8Offset: (offset) => {
      set({ cursorUtf8Offset: offset });
    },

    setActiveCitationSpan: (span) => {
      set({ activeCitationSpan: span });
    },

    updateVaultAttachmentSettings: async (patch) => {
      const state = get();
      const nextMode =
        patch.attachmentStorageMode ?? state.attachmentStorageMode;
      const nextCompress =
        patch.compressOversizedImages ?? state.compressOversizedImages;

      set((prev) => ({
        attachmentStorageMode: nextMode,
        compressOversizedImages: nextCompress,
        ...(prev.activeVault !== null
          ? {
              activeVault: {
                ...prev.activeVault,
                attachmentStorageMode: nextMode,
                compressOversizedImages: nextCompress,
              },
            }
          : {}),
      }));

      const bridge = getBridge();
      if (
        bridge?.updateVaultAttachmentSettings !== undefined &&
        state.activeVault !== null
      ) {
        try {
          const res = await bridge.updateVaultAttachmentSettings({
            vaultId: state.activeVault.id,
            ...(patch.attachmentStorageMode !== undefined
              ? { attachmentStorageMode: patch.attachmentStorageMode }
              : {}),
            ...(patch.compressOversizedImages !== undefined
              ? { compressOversizedImages: patch.compressOversizedImages }
              : {}),
          });
          set({
            activeVault: res.manifest,
            attachmentStorageMode: getVaultAttachmentStorageMode(res.manifest),
            compressOversizedImages: getVaultCompressOversizedImages(
              res.manifest,
            ),
          });
          return true;
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      }
      return true;
    },

    savePastedOrDroppedAttachment: async (notePath, attachment) => {
      const state = get();
      const resolvedType = resolveSafeAttachmentType(
        attachment.mimeType,
        attachment.fileName,
      );
      if (resolvedType === null) {
        return null;
      }
      const bridge = getBridge();
      if (bridge?.saveAttachment !== undefined && state.activeVault !== null) {
        try {
          const res = await bridge.saveAttachment({
            vaultId: state.activeVault.id,
            ...(notePath !== null ? { activeNotePath: notePath } : {}),
            ...(attachment.fileName !== undefined
              ? { fileName: attachment.fileName }
              : {}),
            mimeType: attachment.mimeType,
            dataBase64: uint8ArrayToBase64(attachment.bytes),
            isClipboardPaste: attachment.isClipboardPaste,
            ...(attachment.altText !== undefined
              ? { altText: attachment.altText }
              : {}),
            storageMode: state.attachmentStorageMode,
          });
          if (res.manifestUpdated && res.manifest !== undefined) {
            set({ activeVault: res.manifest });
          }
          await syncVaultTreeFromBridge(
            bridge,
            state.activeVault.id,
            notePath ?? undefined,
          );
          return {
            markdown: res.markdown,
            linkTarget: res.linkTarget,
            previewUrl: res.mediaUrl,
            fileName: res.fileName,
            deduplicated: res.deduplicated,
          };
        } catch (err: unknown) {
          set({
            recoveryError: sanitizeUserErrorMessage(err, get().locale),
          });
          return null;
        }
      }

      // Pure browser/demo fallback when running without Electron preload bridge.
      const sha256Hex = await computeBytesSha256HexBrowser(attachment.bytes);
      const candidates = buildAttachmentCandidateFilenames({
        sha256Hex,
        extension: resolvedType.extension,
        fileName: attachment.fileName,
        isClipboardPaste: attachment.isClipboardPaste,
      });
      const finalFileName = candidates.primaryFileName;
      const vaultId = state.activeVault?.id ?? "quickstart-vault";
      const noteNode =
        notePath !== null
          ? findNodeByPathInTree(state.explorerSources, notePath)
          : null;
      const activeSource =
        state.activeVault?.sources.find(
          (src) => src.id === noteNode?.sourceRefId,
        ) ?? state.activeVault?.sources[0];
      const fallsBackToVaultAssets =
        state.attachmentStorageMode === "vault-assets" ||
        activeSource?.access === "read-only" ||
        activeSource?.allowBinaryAttachments === false;
      const targetSourceId = fallsBackToVaultAssets
        ? "notes"
        : (activeSource?.id ?? "notes");
      const relativePath =
        state.attachmentStorageMode === "same-folder" && !fallsBackToVaultAssets
          ? finalFileName
          : `assets/${finalFileName}`;
      const mediaUrl = buildKveriaMediaUrl(
        vaultId,
        targetSourceId,
        relativePath,
      );
      const linkTarget = fallsBackToVaultAssets
        ? mediaUrl
        : state.attachmentStorageMode === "same-folder"
          ? `./${finalFileName}`
          : `./assets/${finalFileName}`;
      const altLabel =
        attachment.altText ?? finalFileName.replace(/\.[^.]+$/, "");
      const markdown = formatAttachmentMarkdownLink({
        altText: altLabel,
        linkTarget,
      });
      const previewDataUrl =
        resolvedType.mimeType !== "application/pdf" &&
        resolvedType.mimeType !== "image/svg+xml"
          ? `data:${resolvedType.mimeType};base64,${uint8ArrayToBase64(attachment.bytes)}`
          : undefined;
      const rootUri = activeSource?.rootUri ?? "$KVERIA_VAULT_PATH/quickstart";
      const { nextNodes } = appendIngestedNodesToTree(
        state.explorerSources,
        rootUri,
        [
          {
            name: relativePath,
            isDirectory: false,
          },
        ],
      );
      set((prev) => ({
        explorerSources: nextNodes,
        ...(previewDataUrl !== undefined
          ? {
              inMemoryAttachmentPreviews: {
                ...prev.inMemoryAttachmentPreviews,
                [linkTarget]: previewDataUrl,
                [mediaUrl]: previewDataUrl,
              },
            }
          : {}),
      }));
      return {
        markdown,
        linkTarget,
        ...(previewDataUrl !== undefined
          ? { previewUrl: previewDataUrl }
          : { previewUrl: mediaUrl }),
        fileName: finalFileName,
        deduplicated: false,
      };
    },

    findUnusedAttachments: async () => {
      const state = get();
      const bridge = getBridge();
      set({
        unusedAttachmentsScanning: true,
        unusedAttachmentsError: null,
      });
      if (
        bridge?.findUnusedAttachments !== undefined &&
        state.activeVault !== null
      ) {
        try {
          const report = await bridge.findUnusedAttachments({
            vaultId: state.activeVault.id,
          });
          set({
            unusedAttachmentsReport: report,
            unusedAttachmentsScanning: false,
            unusedAttachmentsError: null,
          });
          return report;
        } catch (err: unknown) {
          set({
            unusedAttachmentsScanning: false,
            unusedAttachmentsError: sanitizeUserErrorMessage(err, get().locale),
          });
          return null;
        }
      }
      const report = scanInMemoryUnusedAttachments({
        vaultId: state.activeVault?.id ?? "quickstart-vault",
        explorerSources: state.explorerSources,
        noteBuffersByPath: state.noteBuffersByPath,
        activeNotePath: state.activeNotePath,
        activeDocumentText: state.activeDocumentText,
      });
      set({
        unusedAttachmentsReport: report,
        unusedAttachmentsScanning: false,
        unusedAttachmentsError: null,
      });
      return report;
    },

    resolveEditorImageUrl: (notePath, rawSrc) => {
      const state = get();
      const trimmed = rawSrc.trim();
      if (!isSafeEditorImageSrc(trimmed)) {
        return null;
      }
      const inMemory = state.inMemoryAttachmentPreviews[trimmed];
      if (inMemory !== undefined) {
        return inMemory;
      }
      if (
        trimmed.toLowerCase().startsWith("kveria-media://") ||
        trimmed.toLowerCase().startsWith("data:") ||
        trimmed.toLowerCase().startsWith("blob:")
      ) {
        return trimmed;
      }
      if (state.activeVault === null || notePath === null) {
        return trimmed;
      }
      const noteNode = findNodeByPathInTree(state.explorerSources, notePath);
      const sourceRefId =
        noteNode?.sourceRefId ?? state.activeVault.sources[0]?.id;
      if (sourceRefId === undefined) {
        return trimmed;
      }
      const noteRelPath =
        noteNode !== null
          ? resolveExplorerNodeRelativePath(noteNode)
          : normalizePosixPath(notePath);
      const noteRelDir = getPosixDirname(noteRelPath);
      const targetRel = trimmed.startsWith("/")
        ? normalizePosixPath(trimmed.slice(1))
        : resolvePosixPath(noteRelDir, trimmed);
      if (targetRel.length === 0 || targetRel.startsWith("..")) {
        return null;
      }
      try {
        const resolvedMedia = buildKveriaMediaUrl(
          state.activeVault.id,
          sourceRefId,
          targetRel,
        );
        return state.inMemoryAttachmentPreviews[resolvedMedia] ?? resolvedMedia;
      } catch {
        return null;
      }
    },
  };
}
