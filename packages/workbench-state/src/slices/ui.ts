import {
  grepInMemoryDocuments,
  validateSafeRegexPattern,
  verifyVimActivationCommand,
} from "@kveria/core";
import type { VaultGrepResult } from "@kveria/core";
import { ensurePanelVisible } from "@kveria/panel-wm";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";

type UiSlice = Pick<
  WorkbenchState,
  | "setActiveFileGroupId"
  | "dismissCreationWarning"
  | "enableVimPreviewWithCommand"
  | "setVimPreviewEnabled"
  | "toggleSidebar"
  | "setSidebarOpen"
  | "toggleInspector"
  | "setInspectorOpen"
  | "setCommandPaletteOpen"
  | "setGraphSaveDialogOpen"
  | "setCanvasExportDialogOpen"
  | "setVaultGrepOpen"
  | "setVaultGrepQuery"
  | "setVaultGrepMode"
  | "setVaultGrepCaseSensitive"
  | "runVaultGrep"
  | "jumpToVaultGrepMatch"
>;

/**
 * Manages explorer UI toggles, vim preview, command palette, and vault grep actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createUiSlice(ctx: WorkbenchSliceContext): UiSlice {
  const {
    collectInMemoryGrepDocs,
    findExplorerNodeForGrepMatch,
    get,
    getBridge,
    persistProfilePatchSafely,
    runtime,
    set,
    upsertNoteBufferPreservingSyncMeta,
  } = ctx;
  return {
    setActiveFileGroupId: (groupId) => {
      set({ activeFileGroupId: groupId });
    },

    dismissCreationWarning: () => {
      set({ creationWarning: null });
    },

    enableVimPreviewWithCommand: (command) => {
      const parsed = verifyVimActivationCommand(command);
      if (!parsed.accepted || parsed.enableVim === undefined) {
        set({ lastVimError: command });
        return false;
      }
      set({
        vimPreviewEnabled: parsed.enableVim,
        lastVimError: null,
      });
      if (get().profile !== null) {
        persistProfilePatchSafely({ vimPreviewEnabled: parsed.enableVim });
      }
      return true;
    },

    setVimPreviewEnabled: (enabled) => {
      set({
        vimPreviewEnabled: enabled,
        lastVimError: null,
      });
      if (get().profile !== null) {
        persistProfilePatchSafely({ vimPreviewEnabled: enabled });
      }
    },

    toggleSidebar: () => {
      set((prev) => ({ sidebarOpen: !prev.sidebarOpen }));
    },

    setSidebarOpen: (open) => {
      set({ sidebarOpen: open });
    },

    toggleInspector: () => {
      set((prev) => ({ inspectorOpen: !prev.inspectorOpen }));
    },

    setInspectorOpen: (open) => {
      set({ inspectorOpen: open });
    },

    setCommandPaletteOpen: (open, mode) => {
      set((prev) => ({
        commandPaletteOpen: open,
        commandPaletteMode: mode ?? prev.commandPaletteMode,
      }));
    },

    setGraphSaveDialogOpen: (open) => {
      set({ graphSaveDialogOpen: open });
    },

    setCanvasExportDialogOpen: (open) => {
      set({ canvasExportDialogOpen: open });
    },

    setVaultGrepOpen: (open) => {
      set((prev) => ({
        vaultGrepOpen: open,
        ...(open ? {} : { vaultGrepLoading: false }),
        ...(open && prev.vaultGrepError !== null
          ? { vaultGrepError: null }
          : {}),
      }));
    },

    setVaultGrepQuery: (query) => {
      set({ vaultGrepQuery: query });
    },

    setVaultGrepMode: (mode) => {
      set({ vaultGrepMode: mode, vaultGrepError: null });
    },

    setVaultGrepCaseSensitive: (caseSensitive) => {
      set({ vaultGrepCaseSensitive: caseSensitive });
    },

    runVaultGrep: async (overrides) => {
      const reqSeq = ++runtime.latestVaultGrepReqSeq;
      const state = get();
      const pattern = overrides?.pattern ?? state.vaultGrepQuery;
      const mode = overrides?.mode ?? state.vaultGrepMode;
      const caseSensitive =
        overrides?.caseSensitive ?? state.vaultGrepCaseSensitive;

      if (pattern.length === 0) {
        set({
          vaultGrepQuery: pattern,
          vaultGrepMode: mode,
          vaultGrepCaseSensitive: caseSensitive,
          vaultGrepLoading: false,
          vaultGrepError: null,
          vaultGrepResult: null,
        });
        return null;
      }

      if (mode === "regex") {
        try {
          validateSafeRegexPattern(pattern);
          new RegExp(pattern, caseSensitive ? "g" : "gi");
        } catch (error: unknown) {
          const detail = error instanceof Error ? error.message : String(error);
          set({
            vaultGrepQuery: pattern,
            vaultGrepMode: mode,
            vaultGrepCaseSensitive: caseSensitive,
            vaultGrepLoading: false,
            vaultGrepError: detail,
            vaultGrepResult: null,
          });
          return null;
        }
      }

      set({
        vaultGrepQuery: pattern,
        vaultGrepMode: mode,
        vaultGrepCaseSensitive: caseSensitive,
        vaultGrepLoading: true,
        vaultGrepError: null,
      });

      try {
        const bridge = getBridge();
        if (bridge?.vaultGrep !== undefined && state.activeVault !== null) {
          const response = await bridge.vaultGrep({
            vaultId: state.activeVault.id,
            pattern,
            mode,
            caseSensitive,
            ...(overrides?.sourceId !== undefined
              ? { sourceId: overrides.sourceId }
              : {}),
            maxMatches: overrides?.maxMatches ?? 200,
          });
          if (reqSeq !== runtime.latestVaultGrepReqSeq) {
            return null;
          }
          const result: VaultGrepResult = {
            matches: response.matches,
            totalMatches: response.totalMatches,
            truncated: response.truncated,
            searchedFiles: response.searchedFiles,
            skippedBinaryFiles: response.skippedBinaryFiles,
            skippedOversizeFiles: response.skippedOversizeFiles,
          };
          set({
            vaultGrepLoading: false,
            vaultGrepError: null,
            vaultGrepResult: result,
          });
          return result;
        }

        const docs = collectInMemoryGrepDocs(
          state.explorerSources,
          state.noteBuffersByPath,
          state.activeNotePath,
          state.activeDocumentText,
        );
        const result = grepInMemoryDocuments(docs, {
          pattern,
          mode,
          caseSensitive,
          ...(overrides?.sourceId !== undefined
            ? { sourceId: overrides.sourceId }
            : {}),
          maxMatches: overrides?.maxMatches ?? 200,
        });
        if (reqSeq !== runtime.latestVaultGrepReqSeq) {
          return null;
        }
        set({
          vaultGrepLoading: false,
          vaultGrepError: null,
          vaultGrepResult: result,
        });
        return result;
      } catch (error: unknown) {
        if (reqSeq !== runtime.latestVaultGrepReqSeq) {
          return null;
        }
        set({
          vaultGrepLoading: false,
          vaultGrepError: sanitizeUserErrorMessage(error, get().locale),
          vaultGrepResult: null,
        });
        return null;
      }
    },

    jumpToVaultGrepMatch: (match, openInNewTab = false) => {
      const state = get();
      const matchingNode = findExplorerNodeForGrepMatch(
        state.explorerSources,
        match,
      );

      if (matchingNode !== null && matchingNode.kind === "media") {
        set({ vaultGrepOpen: false });
        get().selectExplorerNode(matchingNode.id, { openInNewTab });
        return;
      }

      const targetPath = matchingNode?.path ?? match.docPath;
      const fileName =
        matchingNode?.name ??
        targetPath.split(/[\\/]/).pop() ??
        match.relativePath;

      set((prev) => {
        const existingBuffer = prev.noteBuffersByPath[targetPath];
        const nextLayout = ensurePanelVisible(
          prev.workspaceLayout,
          "notes",
          openInNewTab
            ? {
                key: `note:${targetPath}`,
                title: fileName,
                notePath: targetPath,
              }
            : {
                title: fileName,
                notePath: targetPath,
              },
        );
        const nextText = existingBuffer?.text ?? matchingNode?.documentText;
        const nextLastSaved =
          existingBuffer?.lastSavedText ?? matchingNode?.documentText;
        const nextDirty = existingBuffer?.dirty ?? false;
        const nextSeq = ++runtime.nextJumpSeq;

        return {
          vaultGrepOpen: false,
          activeExplorerNodeId: matchingNode?.id ?? prev.activeExplorerNodeId,
          activeTabId: "notes",
          activeNotePath: targetPath,
          noteSaveNotice: null,
          cursorUtf8Offset: match.utf8ByteOffset,
          pendingJumpLocation: {
            notePath: targetPath,
            line: match.line,
            utf8ByteOffset: match.utf8ByteOffset,
            matchLength: match.matchLength,
            seq: nextSeq,
          },
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          ...(nextText !== undefined && nextLastSaved !== undefined
            ? {
                activeDocumentText: nextText,
                lastSavedDocumentText: nextLastSaved,
                noteDirty: nextDirty,
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [targetPath]: upsertNoteBufferPreservingSyncMeta(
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

      void get().loadNotePathIntoBuffer(targetPath);
    },
  };
}
