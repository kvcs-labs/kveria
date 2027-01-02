import {
  DEFAULT_VAULT_GREP_MAX_MATCHES,
  MAX_VAULT_GREP_CONTEXT_LINES,
  MAX_VAULT_GREP_MAX_MATCHES,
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
  | "setVaultGrepWholeWord"
  | "setVaultGrepSourceId"
  | "setVaultGrepIncludeGlobs"
  | "setVaultGrepExcludeGlobs"
  | "setVaultGrepMaxMatches"
  | "setVaultGrepContextLines"
  | "recordVaultGrepHistory"
  | "clearVaultGrepHistory"
  | "pinVaultGrepResults"
  | "clearPinnedVaultGrepResults"
  | "runVaultGrep"
  | "loadMoreVaultGrepMatches"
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
        ...(open
          ? {}
          : { vaultGrepLoading: false, vaultGrepLoadingMore: false }),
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

    setVaultGrepWholeWord: (wholeWord) => {
      set({ vaultGrepWholeWord: wholeWord });
    },

    setVaultGrepSourceId: (sourceId) => {
      set({ vaultGrepSourceId: sourceId });
    },

    setVaultGrepIncludeGlobs: (globs) => {
      set({ vaultGrepIncludeGlobs: globs });
    },

    setVaultGrepExcludeGlobs: (globs) => {
      set({ vaultGrepExcludeGlobs: globs });
    },

    setVaultGrepMaxMatches: (maxMatches) => {
      const clamped = Number.isFinite(maxMatches)
        ? Math.max(
            1,
            Math.min(MAX_VAULT_GREP_MAX_MATCHES, Math.floor(maxMatches)),
          )
        : DEFAULT_VAULT_GREP_MAX_MATCHES;
      set({ vaultGrepMaxMatches: clamped });
    },

    setVaultGrepContextLines: (contextLines) => {
      const clamped = Number.isFinite(contextLines)
        ? Math.max(
            0,
            Math.min(MAX_VAULT_GREP_CONTEXT_LINES, Math.floor(contextLines)),
          )
        : 0;
      set({ vaultGrepContextLines: clamped });
    },

    recordVaultGrepHistory: (query) => {
      const trimmed = query.trim();
      if (trimmed.length === 0) {
        return;
      }
      set((prev) => {
        const next = [
          trimmed,
          ...prev.vaultGrepHistory.filter((item) => item !== trimmed),
        ].slice(0, 12);
        return { vaultGrepHistory: next };
      });
    },

    clearVaultGrepHistory: () => {
      set({ vaultGrepHistory: [] });
    },

    pinVaultGrepResults: () => {
      const state = get();
      if (
        state.vaultGrepResult === null ||
        state.vaultGrepResult.matches.length === 0
      ) {
        return;
      }
      set({
        vaultGrepPinnedQuery: state.vaultGrepQuery,
        vaultGrepPinnedResult: state.vaultGrepResult,
      });
    },

    clearPinnedVaultGrepResults: () => {
      set({
        vaultGrepPinnedQuery: null,
        vaultGrepPinnedResult: null,
      });
    },

    runVaultGrep: async (overrides) => {
      const reqSeq = ++runtime.latestVaultGrepReqSeq;
      const state = get();
      const pattern = overrides?.pattern ?? state.vaultGrepQuery;
      const mode = overrides?.mode ?? state.vaultGrepMode;
      const caseSensitive =
        overrides?.caseSensitive ?? state.vaultGrepCaseSensitive;
      const wholeWord = overrides?.wholeWord ?? state.vaultGrepWholeWord;
      const rawSourceId = overrides?.sourceId ?? state.vaultGrepSourceId;
      const effectiveSourceId =
        rawSourceId.trim().length > 0 ? rawSourceId.trim() : undefined;
      const parseGlobInput = (
        value: string | readonly string[],
      ): readonly string[] => {
        if (Array.isArray(value)) {
          return value.map((v) => String(v).trim()).filter((v) => v.length > 0);
        }
        return String(value)
          .split(",")
          .map((v) => v.trim())
          .filter((v) => v.length > 0);
      };
      const includeGlobsRaw =
        overrides?.includeGlobs ?? state.vaultGrepIncludeGlobs;
      const excludeGlobsRaw =
        overrides?.excludeGlobs ?? state.vaultGrepExcludeGlobs;
      const includeGlobs = parseGlobInput(includeGlobsRaw);
      const excludeGlobs = parseGlobInput(excludeGlobsRaw);
      const append = overrides?.append === true;
      const shouldRecordHistory = overrides?.recordHistory === true;
      const rawMax = overrides?.maxMatches ?? state.vaultGrepMaxMatches;
      const maxMatches = Number.isFinite(rawMax)
        ? Math.max(1, Math.min(MAX_VAULT_GREP_MAX_MATCHES, Math.floor(rawMax)))
        : DEFAULT_VAULT_GREP_MAX_MATCHES;
      const rawContext = overrides?.contextLines ?? state.vaultGrepContextLines;
      const contextLines = Number.isFinite(rawContext)
        ? Math.max(
            0,
            Math.min(MAX_VAULT_GREP_CONTEXT_LINES, Math.floor(rawContext)),
          )
        : 0;
      const offset =
        overrides?.offset ??
        (append ? (state.vaultGrepResult?.matches.length ?? 0) : 0);

      if (pattern.length === 0) {
        set({
          vaultGrepQuery: pattern,
          vaultGrepMode: mode,
          vaultGrepCaseSensitive: caseSensitive,
          vaultGrepMaxMatches: maxMatches,
          vaultGrepContextLines: contextLines,
          vaultGrepLoading: false,
          vaultGrepLoadingMore: false,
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
            vaultGrepMaxMatches: maxMatches,
            vaultGrepContextLines: contextLines,
            vaultGrepLoading: false,
            vaultGrepLoadingMore: false,
            vaultGrepError: detail,
            vaultGrepResult: append ? state.vaultGrepResult : null,
          });
          return null;
        }
      }

      set({
        vaultGrepQuery: pattern,
        vaultGrepMode: mode,
        vaultGrepCaseSensitive: caseSensitive,
        vaultGrepMaxMatches: maxMatches,
        vaultGrepContextLines: contextLines,
        vaultGrepLoading: !append,
        vaultGrepLoadingMore: append,
        vaultGrepError: null,
      });
      if (shouldRecordHistory) {
        get().recordVaultGrepHistory(pattern);
      }

      const mergeResult = (page: VaultGrepResult): VaultGrepResult => {
        if (!append || state.vaultGrepResult === null) {
          return page;
        }
        const existing = state.vaultGrepResult.matches;
        const merged = [...existing, ...page.matches];
        const hasMore = merged.length < page.totalMatches;
        return {
          ...page,
          matches: merged,
          offset: 0,
          truncated: hasMore,
          hasMore,
        };
      };

      try {
        const bridge = getBridge();
        if (bridge?.vaultGrep !== undefined && state.activeVault !== null) {
          const response = await bridge.vaultGrep({
            vaultId: state.activeVault.id,
            pattern,
            mode,
            caseSensitive,
            ...(wholeWord ? { wholeWord: true } : {}),
            ...(effectiveSourceId !== undefined
              ? { sourceId: effectiveSourceId }
              : {}),
            ...(includeGlobs.length > 0 ? { includeGlobs } : {}),
            ...(excludeGlobs.length > 0 ? { excludeGlobs } : {}),
            maxMatches,
            ...(offset > 0 ? { offset } : {}),
            ...(contextLines > 0 ? { contextLines } : {}),
          });
          if (reqSeq !== runtime.latestVaultGrepReqSeq) {
            return null;
          }
          const pageResult: VaultGrepResult = {
            matches: response.matches,
            totalMatches: response.totalMatches,
            truncated: response.truncated,
            ...(response.offset !== undefined
              ? { offset: response.offset }
              : {}),
            ...(response.hasMore !== undefined
              ? { hasMore: response.hasMore }
              : {}),
            searchedFiles: response.searchedFiles,
            skippedBinaryFiles: response.skippedBinaryFiles,
            skippedOversizeFiles: response.skippedOversizeFiles,
          };
          const result = mergeResult(pageResult);
          set({
            vaultGrepLoading: false,
            vaultGrepLoadingMore: false,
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
        const pageResult = grepInMemoryDocuments(docs, {
          pattern,
          mode,
          caseSensitive,
          ...(wholeWord ? { wholeWord: true } : {}),
          ...(effectiveSourceId !== undefined
            ? { sourceId: effectiveSourceId }
            : {}),
          ...(includeGlobs.length > 0 ? { includeGlobs } : {}),
          ...(excludeGlobs.length > 0 ? { excludeGlobs } : {}),
          maxMatches,
          offset,
          contextLines,
        });
        if (reqSeq !== runtime.latestVaultGrepReqSeq) {
          return null;
        }
        const result = mergeResult(pageResult);
        set({
          vaultGrepLoading: false,
          vaultGrepLoadingMore: false,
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
          vaultGrepLoadingMore: false,
          vaultGrepError: sanitizeUserErrorMessage(error, get().locale),
          vaultGrepResult: append ? state.vaultGrepResult : null,
        });
        return null;
      }
    },

    loadMoreVaultGrepMatches: async () => {
      const state = get();
      if (
        state.vaultGrepLoading ||
        state.vaultGrepLoadingMore ||
        state.vaultGrepResult === null
      ) {
        return null;
      }
      const nextOffset = state.vaultGrepResult.matches.length;
      if (nextOffset >= state.vaultGrepResult.totalMatches) {
        return state.vaultGrepResult;
      }
      return get().runVaultGrep({
        offset: nextOffset,
        append: true,
      });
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
