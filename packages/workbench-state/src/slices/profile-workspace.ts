import {
  getDefaultAccentSeedForTheme,
  isPluginThemeSelectionId,
  mergeCanvasSurfaceConfigPatch,
  mergeGraphCanvasConfigPatch,
  mergeProfileAppearancePatch,
} from "@kveria/core";
import type {
  ProfileAppearanceConfig,
  ProfileEditorBehaviorConfig,
  WorkspaceWmConfig,
} from "@kveria/core";
import type { K5CitationSpan } from "@kveria/editor";
import {
  clampSplitRatio,
  closeTabOrLeaf,
  createDefaultWorkspaceLayout,
  dockFloatingPanelBack,
  dockTabIntoLeaf,
  ensurePanelVisible,
  findLeafById,
  focusTabInLeaf,
  moveOrSwapTabAcrossLeaves,
  popOutTabToFloating,
  pushLayoutSnapshot,
  recallFromScratchpad,
  redoLayoutSnapshot,
  resizeSplitRatio,
  sendTabToScratchpad,
  splitLeaf,
  toggleScratchpad,
  toggleZoomLeaf,
  undoLayoutSnapshot,
  updateFloatingPanelBounds,
} from "@kveria/panel-wm";
import type {
  DockZone,
  PanelKind,
  PanelTabItem,
  WorkspaceLayoutState,
} from "@kveria/panel-wm";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState, WorkbenchTabId } from "../store-types.ts";
import type { GraphProjectionQuery, VaultExplorerNode } from "../types.ts";

type ProfileWorkspaceSlice = Pick<
  WorkbenchState,
  | "selectLocale"
  | "selectTheme"
  | "selectPluginTheme"
  | "updateAppearance"
  | "updateGraphConfig"
  | "resetGraphConfig"
  | "updateCanvasConfig"
  | "resetCanvasConfig"
  | "updateEditorBehavior"
  | "updateWorkspaceWm"
  | "resizeWorkspaceSplit"
  | "resizeSidebarRatio"
  | "resizeInspectorRatio"
  | "splitWorkspaceLeaf"
  | "dockTabIntoWorkspaceLeaf"
  | "openExplorerNodeInLeaf"
  | "openExplorerNodeInSplit"
  | "popOutExplorerNode"
  | "openGraphPanel"
  | "projectVaultGraph"
  | "jumpToGraphProvenance"
  | "openNewBlankTab"
  | "toggleRecoveryBar"
  | "focusWorkspaceLeafTab"
  | "closeWorkspaceTabOrLeaf"
  | "moveOrSwapWorkspaceLeafTab"
  | "toggleWorkspaceZoomLeaf"
  | "popOutWorkspaceTab"
  | "dockFloatingWorkspacePanelBack"
  | "dismissFloatingWorkspacePanel"
  | "updateFloatingWorkspacePanelBounds"
  | "toggleWorkspaceScratchpad"
  | "selectWorkspaceScratchpadTab"
  | "sendWorkspaceTabToScratchpad"
  | "recallWorkspaceScratchpadTab"
  | "undoWorkspaceLayout"
  | "redoWorkspaceLayout"
  | "resetWorkspaceLayout"
>;

/**
 * Manages profile appearance, workspace layout, splits, floating panels, scratchpad, and graph panel actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createProfileWorkspaceSlice(
  ctx: WorkbenchSliceContext,
): ProfileWorkspaceSlice {
  const {
    allocateBufferId,
    collectBlankTabTakenNames,
    findNodeInTree,
    get,
    getBridge,
    isFocusedActiveReaderTab,
    persistProfilePatchSafely,
    refreshGraphIfNeeded,
    resolveCreatedBlankNotePath,
    runtime,
    set,
    syncNoteSelectionFromTab,
    translateKnownBanner,
    translateKnownTerminalBanner,
    upsertNoteBufferPreservingSyncMeta,
  } = ctx;
  return {
    selectLocale: (nextLocale) => {
      const state = get();
      set({
        locale: nextLocale,
        ...(state.profile !== null
          ? { profile: { ...state.profile, locale: nextLocale } }
          : {}),
        recoveryNotice: translateKnownBanner(
          state.recoveryNotice,
          state.locale,
          nextLocale,
        ),
        recoveryError: translateKnownBanner(
          state.recoveryError,
          state.locale,
          nextLocale,
        ),
        pluginNotice: translateKnownBanner(
          state.pluginNotice,
          state.locale,
          nextLocale,
        ),
        pluginError: translateKnownBanner(
          state.pluginError,
          state.locale,
          nextLocale,
        ),
        vaultRestoreNotice: translateKnownBanner(
          state.vaultRestoreNotice,
          state.locale,
          nextLocale,
        ),
        dropImportNotice: translateKnownBanner(
          state.dropImportNotice,
          state.locale,
          nextLocale,
        ),
        dropImportError: translateKnownBanner(
          state.dropImportError,
          state.locale,
          nextLocale,
        ),
        ptyNotice: translateKnownTerminalBanner(
          state.ptyNotice,
          state.locale,
          nextLocale,
        ),
        ptyError: translateKnownTerminalBanner(
          state.ptyError,
          state.locale,
          nextLocale,
        ),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ locale: nextLocale });
      }
    },

    selectTheme: (nextTheme) => {
      const state = get();
      const previousDefaultAccent = getDefaultAccentSeedForTheme(state.theme);
      const nextAccent =
        state.appearance.accentSeed === previousDefaultAccent
          ? getDefaultAccentSeedForTheme(nextTheme)
          : state.appearance.accentSeed;
      const hadPluginTheme = state.appearance.themeId !== undefined;
      const baseAppearance: ProfileAppearanceConfig = hadPluginTheme
        ? (() => {
            const { themeId: _ignored, ...rest } = state.appearance;
            return rest;
          })()
        : state.appearance;
      const nextAppearance: ProfileAppearanceConfig =
        nextAccent === baseAppearance.accentSeed
          ? baseAppearance
          : { ...baseAppearance, accentSeed: nextAccent };
      set({
        theme: nextTheme,
        appearance: nextAppearance,
        ...(state.profile !== null
          ? {
              profile: {
                ...state.profile,
                theme: nextTheme,
                appearance: nextAppearance,
              },
            }
          : {}),
      });
      if (state.profile !== null) {
        const appearancePatch: {
          accentSeed?: typeof nextAccent;
          themeId?: string;
        } = {};
        if (nextAccent !== state.appearance.accentSeed) {
          appearancePatch.accentSeed = nextAccent;
        }
        if (hadPluginTheme) {
          appearancePatch.themeId = "";
        }
        persistProfilePatchSafely({
          theme: nextTheme,
          ...(Object.keys(appearancePatch).length > 0
            ? { appearance: appearancePatch }
            : {}),
        });
      }
    },

    selectPluginTheme: (selectionId) => {
      if (!isPluginThemeSelectionId(selectionId)) {
        return;
      }
      const state = get();
      if (state.appearance.themeId === selectionId) {
        return;
      }
      const nextAppearance: ProfileAppearanceConfig = {
        ...state.appearance,
        themeId: selectionId,
      };
      set({
        appearance: nextAppearance,
        ...(state.profile !== null
          ? { profile: { ...state.profile, appearance: nextAppearance } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ appearance: { themeId: selectionId } });
      }
    },

    updateAppearance: (patch) => {
      const state = get();
      const nextAppearance = mergeProfileAppearancePatch(
        state.appearance,
        patch,
      );
      set({
        appearance: nextAppearance,
        ...(state.profile !== null
          ? { profile: { ...state.profile, appearance: nextAppearance } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ appearance: patch });
      }
    },

    updateGraphConfig: (patch) => {
      const state = get();
      const nextGraph = mergeGraphCanvasConfigPatch(
        state.appearance.graph,
        patch,
      );
      const nextAppearance: ProfileAppearanceConfig = {
        ...state.appearance,
        graph: nextGraph,
      };
      set({
        appearance: nextAppearance,
        ...(state.profile !== null
          ? { profile: { ...state.profile, appearance: nextAppearance } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ appearance: { graph: nextGraph } });
      }
    },

    resetGraphConfig: () => {
      const state = get();
      const nextAppearance: ProfileAppearanceConfig = {
        ...state.appearance,
        graph: {},
      };
      set({
        appearance: nextAppearance,
        ...(state.profile !== null
          ? { profile: { ...state.profile, appearance: nextAppearance } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ appearance: { graph: {} } });
      }
    },

    updateCanvasConfig: (patch) => {
      const state = get();
      const nextCanvas = mergeCanvasSurfaceConfigPatch(
        state.appearance.canvas,
        patch,
      );
      const nextAppearance: ProfileAppearanceConfig = {
        ...state.appearance,
        canvas: nextCanvas,
      };
      set({
        appearance: nextAppearance,
        ...(state.profile !== null
          ? { profile: { ...state.profile, appearance: nextAppearance } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ appearance: { canvas: nextCanvas } });
      }
    },

    resetCanvasConfig: () => {
      const state = get();
      const nextAppearance: ProfileAppearanceConfig = {
        ...state.appearance,
        canvas: {},
      };
      set({
        appearance: nextAppearance,
        ...(state.profile !== null
          ? { profile: { ...state.profile, appearance: nextAppearance } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ appearance: { canvas: {} } });
      }
    },

    updateEditorBehavior: (patch) => {
      const state = get();
      const nextEditorBehavior: ProfileEditorBehaviorConfig = {
        ...state.editorBehavior,
        ...patch,
      };
      set({
        editorBehavior: nextEditorBehavior,
        ...(patch.defaultViewMode !== undefined
          ? { livePreviewEnabled: patch.defaultViewMode !== "source" }
          : {}),
        ...(state.profile !== null
          ? {
              profile: {
                ...state.profile,
                editorBehavior: nextEditorBehavior,
              },
            }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ editorBehavior: patch });
      }
    },

    updateWorkspaceWm: (patch) => {
      const state = get();
      const nextWorkspaceWm: WorkspaceWmConfig = {
        ...state.workspaceWm,
        ...patch,
      };
      set({
        workspaceWm: nextWorkspaceWm,
        ...(state.profile !== null
          ? {
              profile: {
                ...state.profile,
                workspaceWm: nextWorkspaceWm,
              },
            }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ workspaceWm: patch });
      }
    },

    resizeWorkspaceSplit: (splitId, nextRatio, recordHistory = false) => {
      set((prev) => {
        const nextLayout = resizeSplitRatio(
          prev.workspaceLayout,
          splitId,
          nextRatio,
        );
        if (nextLayout === prev.workspaceLayout) {
          return prev;
        }
        const nextHistory = recordHistory
          ? pushLayoutSnapshot(prev.layoutHistory, nextLayout)
          : { ...prev.layoutHistory, present: nextLayout };
        return {
          workspaceLayout: nextLayout,
          layoutHistory: nextHistory,
        };
      });
    },

    resizeSidebarRatio: (nextRatio, recordHistory = false) => {
      set((prev) => {
        const clamped = clampSplitRatio(nextRatio, 0.12, 0.4);
        if (clamped === prev.workspaceLayout.sidebarRatio) {
          return prev;
        }
        const nextLayout: WorkspaceLayoutState = {
          ...prev.workspaceLayout,
          sidebarRatio: clamped,
        };
        const nextHistory = recordHistory
          ? pushLayoutSnapshot(prev.layoutHistory, nextLayout)
          : { ...prev.layoutHistory, present: nextLayout };
        return {
          workspaceLayout: nextLayout,
          layoutHistory: nextHistory,
        };
      });
    },

    resizeInspectorRatio: (nextRatio, recordHistory = false) => {
      set((prev) => {
        const clamped = clampSplitRatio(nextRatio, 0.12, 0.4);
        if (clamped === prev.workspaceLayout.inspectorRatio) {
          return prev;
        }
        const nextLayout: WorkspaceLayoutState = {
          ...prev.workspaceLayout,
          inspectorRatio: clamped,
        };
        const nextHistory = recordHistory
          ? pushLayoutSnapshot(prev.layoutHistory, nextLayout)
          : { ...prev.layoutHistory, present: nextLayout };
        return {
          workspaceLayout: nextLayout,
          layoutHistory: nextHistory,
        };
      });
    },

    splitWorkspaceLeaf: (leafId, axis, tab, position = "after") => {
      set((prev) => {
        const existingLeaf = findLeafById(prev.workspaceLayout.root, leafId);
        const activeTab =
          existingLeaf?.tabs.find(
            (item) => item.key === existingLeaf.activeTabKey,
          ) ?? existingLeaf?.tabs[0];
        const fallbackKind: PanelKind =
          activeTab?.kind === "notes" ? "evidence" : "notes";
        const nextTab: PanelTabItem = tab ?? {
          key: `tab-${fallbackKind}-${prev.workspaceLayout.nextNodeSeq}`,
          kind: fallbackKind,
          title:
            fallbackKind === "evidence" ? "QCCE Evidence" : "Knowledge View",
          closable: true,
        };
        const nextLayout = splitLeaf(
          prev.workspaceLayout,
          leafId,
          axis,
          nextTab,
          position,
        );
        if (nextLayout === prev.workspaceLayout) {
          return prev;
        }
        return {
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
        };
      });
    },

    dockTabIntoWorkspaceLeaf: (targetLeafId, tab, zone, sourceLeafId) => {
      set((prev) => {
        const nextLayout = dockTabIntoLeaf(
          prev.workspaceLayout,
          targetLeafId,
          tab,
          zone,
          sourceLeafId,
        );
        if (nextLayout === prev.workspaceLayout) {
          return prev;
        }
        const nextTabId: WorkbenchTabId =
          tab.kind === "notes" ||
          tab.kind === "graph" ||
          tab.kind === "reader" ||
          tab.kind === "evidence" ||
          tab.kind === "agents"
            ? tab.kind
            : prev.activeTabId;
        return {
          activeTabId: nextTabId,
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          readerFullscreen:
            prev.readerFullscreen &&
            nextTabId === "reader" &&
            isFocusedActiveReaderTab(nextLayout),
        };
      });
      syncNoteSelectionFromTab(tab);
    },

    openExplorerNodeInLeaf: (nodeId, targetLeafId, zone) => {
      const state = get();
      const node = findNodeInTree(state.explorerSources, nodeId);
      if (node === null || node.kind === "folder") {
        return;
      }
      if (node.kind === "canvas") {
        const canvasTab: PanelTabItem = {
          key: `canvas:${node.path}`,
          kind: "canvas",
          title: node.name,
          notePath: node.path,
          closable: true,
        };
        set({ activeExplorerNodeId: nodeId });
        get().dockTabIntoWorkspaceLeaf(targetLeafId, canvasTab, zone);
        void get().openCanvasFile(node.path, {
          sourceRefId: node.sourceRefId,
          readOnly: node.access === "read-only",
        });
        return;
      }
      if (node.kind === "workflow") {
        const workflowTab: PanelTabItem = {
          key: `workflow:${node.path}`,
          kind: "workflow",
          title: node.name,
          notePath: node.path,
          closable: true,
        };
        set({ activeExplorerNodeId: nodeId });
        get().dockTabIntoWorkspaceLeaf(targetLeafId, workflowTab, zone);
        void get().openWorkflowFile(node.path, {
          sourceRefId: node.sourceRefId,
          readOnly: node.access === "read-only",
        });
        return;
      }
      if (node.kind === "media") {
        const anchorId =
          node.readerAnchorId ?? state.readerAnchors[0]?.id ?? null;
        const anchor =
          anchorId !== null
            ? (state.readerAnchors.find((item) => item.id === anchorId) ?? null)
            : null;
        const maxPage = Math.max(0, state.readerPages.length - 1);
        const targetPage =
          node.readerPageIndex ?? anchor?.pageIndex ?? state.readerCurrentPage;
        const mediaTab: PanelTabItem = {
          key: `explorer:${node.path}`,
          kind: "reader",
          title: node.name,
          notePath: node.path,
          closable: true,
        };
        set({
          activeExplorerNodeId: nodeId,
          activeVisualAnchorId: anchorId,
          readerCurrentPage: Math.max(0, Math.min(maxPage, targetPage)),
          readerDocId: node.docId ?? state.readerDocId,
          readerSourcePath: node.path,
          readerPendingHighlight: null,
        });
        get().dockTabIntoWorkspaceLeaf(targetLeafId, mediaTab, zone);
        if (node.docId !== undefined) {
          const bridge = getBridge();
          if (
            bridge?.readVisualDocument !== undefined &&
            state.activeVault !== null
          ) {
            void get().openReaderVisualDocument({
              docId: node.docId,
              filePath: node.path,
            });
          } else if (node.docId !== state.readerDocId) {
            void get().loadReaderAnnotations(node.docId, node.path);
          }
        }
        return;
      }

      const existingLeaf = findLeafById(
        state.workspaceLayout.root,
        targetLeafId,
      );
      const existingPathTab = existingLeaf?.tabs.find(
        (item) => item.kind === "notes" && item.notePath === node.path,
      );
      const tabKey = existingPathTab?.key ?? `note:${node.path}`;
      const noteTab: PanelTabItem = {
        key: tabKey,
        kind: "notes",
        title: node.name,
        notePath: node.path,
        closable: true,
      };

      // Ensure buffer exists before docking so split editors render the target file immediately.
      if (state.noteBuffersByPath[node.path] === undefined) {
        const seedText = node.documentText ?? state.activeDocumentText;
        set((prev) => ({
          noteBuffersByPath: {
            ...prev.noteBuffersByPath,
            [node.path]: upsertNoteBufferPreservingSyncMeta(
              prev.noteBuffersByPath[node.path],
              {
                text: seedText,
                lastSavedText: seedText,
                dirty: false,
              },
            ),
          },
        }));
      }

      get().dockTabIntoWorkspaceLeaf(targetLeafId, noteTab, zone);
      void get().loadNotePathIntoBuffer(node.path);
    },

    openExplorerNodeInSplit: (nodeId, axis) => {
      const focusedLeafId = get().workspaceLayout.focusedLeafId;
      const zone: DockZone = axis === "horizontal" ? "right" : "bottom";
      get().openExplorerNodeInLeaf(nodeId, focusedLeafId, zone);
    },

    popOutExplorerNode: async (nodeId) => {
      const state = get();
      const node = findNodeInTree(state.explorerSources, nodeId);
      if (node === null || node.kind === "folder") {
        return;
      }
      const kind: PanelKind =
        node.kind === "media"
          ? "reader"
          : node.kind === "canvas"
            ? "canvas"
            : node.kind === "workflow"
              ? "workflow"
              : "notes";
      const bridge = getBridge();
      let windowId: string | undefined;
      let nativeWindowed = false;
      if (bridge?.popoutPanel !== undefined) {
        try {
          const res = await bridge.popoutPanel({
            panel: kind,
            title: node.name,
            notePath: node.path,
            width: 760,
            height: 560,
          });
          windowId = res.windowId;
          nativeWindowed = res.nativeWindowed;
        } catch {
          nativeWindowed = false;
        }
      }
      const floatId = windowId ?? `float-${state.workspaceLayout.nextNodeSeq}`;
      const tab: PanelTabItem = {
        key:
          kind === "reader"
            ? `explorer:${node.path}`
            : kind === "canvas"
              ? `canvas:${node.path}`
              : kind === "workflow"
                ? `workflow:${node.path}`
                : `note:${node.path}`,
        kind,
        title: node.name,
        notePath: node.path,
        closable: true,
      };
      set((prev) => {
        const nextLayout: WorkspaceLayoutState = {
          ...prev.workspaceLayout,
          floatingPanels: [
            ...prev.workspaceLayout.floatingPanels,
            {
              id: floatId,
              tab,
              x: 80 + (prev.workspaceLayout.floatingPanels.length % 5) * 28,
              y: 80 + (prev.workspaceLayout.floatingPanels.length % 5) * 24,
              width: 640,
              height: 460,
              nativeWindowed,
            },
          ],
          nextNodeSeq: prev.workspaceLayout.nextNodeSeq + 1,
        };
        return {
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
        };
      });
    },

    openGraphPanel: (targetLeafId, axis) => {
      if (axis !== undefined) {
        const leafId = targetLeafId ?? get().workspaceLayout.focusedLeafId;
        const seq = get().workspaceLayout.nextNodeSeq;
        const nextTab: PanelTabItem = {
          key: `tab-graph-${seq}`,
          kind: "graph",
          title: getWorkbenchTranslations(get().locale).explorerModeGraph,
          closable: true,
        };
        get().splitWorkspaceLeaf(leafId, axis, nextTab, "after");
        set({ activeTabId: "graph" });
        if (
          getBridge()?.projectGraph !== undefined &&
          get().activeVault !== null
        ) {
          void get().projectVaultGraph();
        }
        return;
      }
      set((prev) => {
        const nextLayout = ensurePanelVisible(prev.workspaceLayout, "graph", {
          title: getWorkbenchTranslations(prev.locale).explorerModeGraph,
          closable: true,
        });
        return {
          activeTabId: "graph",
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
        };
      });
      if (
        getBridge()?.projectGraph !== undefined &&
        get().activeVault !== null
      ) {
        void get().projectVaultGraph();
      }
    },

    projectVaultGraph: async (overrides) => {
      const current = get();
      const nextQuery: GraphProjectionQuery = {
        ...current.graphQuery,
        ...overrides,
      };
      set({ graphQuery: nextQuery });

      const bridge = getBridge();
      if (bridge?.projectGraph === undefined || current.activeVault === null) {
        return null;
      }

      const reqSeq = ++runtime.latestGraphProjectReqSeq;
      set({ graphLoading: true, graphError: null });
      try {
        const response = await bridge.projectGraph({
          vaultId: current.activeVault.id,
          layerMode: nextQuery.layerMode,
          focusNodeId: nextQuery.focusNodeId,
          depth: nextQuery.depth,
          includeInvalidated: nextQuery.includeInvalidated,
          ...(nextQuery.asOfCommitSeq !== undefined
            ? { asOfCommitSeq: nextQuery.asOfCommitSeq }
            : {}),
          ...(nextQuery.asOfTimestamp !== undefined
            ? { asOfTimestamp: nextQuery.asOfTimestamp }
            : {}),
          ...(nextQuery.horizon !== undefined
            ? { horizon: nextQuery.horizon }
            : {}),
          ...(current.fileGroups.length > 0
            ? { fileGroups: current.fileGroups }
            : {}),
          autoWarmCache: true,
        });
        if (reqSeq !== runtime.latestGraphProjectReqSeq) {
          return null;
        }
        set({
          graphProjection: response.projection,
          graphCommits: response.commits,
          graphLoading: false,
          graphError: null,
        });
        return response.projection;
      } catch (err: unknown) {
        if (reqSeq !== runtime.latestGraphProjectReqSeq) {
          return null;
        }
        set({
          graphLoading: false,
          graphError: sanitizeUserErrorMessage(err, get().locale),
        });
        return null;
      }
    },

    jumpToGraphProvenance: (target, options) => {
      const state = get();
      const matchNodeByPath = (
        list: readonly VaultExplorerNode[],
      ): VaultExplorerNode | null => {
        if (target.canonicalPath === null) {
          return null;
        }
        const cleanTarget = target.canonicalPath.replace(/\\/g, "/");
        for (const node of list) {
          if (node.kind !== "folder") {
            const cleanNode = node.path.replace(/\\/g, "/");
            if (
              cleanNode === cleanTarget ||
              cleanNode.endsWith(`/${cleanTarget}`)
            ) {
              return node;
            }
          }
          if (node.children !== undefined) {
            const childMatch = matchNodeByPath(node.children);
            if (childMatch !== null) {
              return childMatch;
            }
          }
        }
        return null;
      };

      const matchingNode = matchNodeByPath(state.explorerSources);
      if (matchingNode !== null) {
        get().selectExplorerNode(matchingNode.id, options);
      }

      const ev = target.evidence;
      if (ev !== null && ev.charStart !== null) {
        const span: K5CitationSpan = {
          charStart: ev.charStart,
          charEnd: ev.charEnd ?? ev.charStart,
          quote: ev.quote ?? "",
          quoteSha256: ev.quoteSha256 ?? "",
          docId: ev.docId ?? target.docId ?? "",
          blockId: ev.blockId ?? null,
        };
        const targetPath =
          matchingNode?.path ??
          target.canonicalPath ??
          state.activeNotePath ??
          "";
        set({
          activeCitationSpan: span,
          cursorUtf8Offset: ev.charStart,
          pendingJumpLocation: {
            notePath: targetPath,
            line: 1,
            utf8ByteOffset: ev.charStart,
            matchLength: ev.quote?.length ?? 0,
            seq: ++runtime.nextJumpSeq,
          },
        });
      }
    },

    openNewBlankTab: () => {
      const state = get();
      const takenNames = collectBlankTabTakenNames(
        state.explorerSources,
        state.noteBuffersByPath,
        state.workspaceLayout,
      );
      let seq = Math.max(2, state.nextBlankTabSeq);
      while (
        takenNames.has(`untitled-${seq}.md`) ||
        takenNames.has(`tab-notes-${seq}`) ||
        takenNames.has(`note ${seq}`)
      ) {
        seq += 1;
      }
      set({ nextBlankTabSeq: seq + 1 });

      if (state.activeVault !== null) {
        const noteName = `Untitled-${seq}.md`;
        void (async () => {
          const created = await get().createNewNote(noteName);
          const after = get();
          const targetPath = resolveCreatedBlankNotePath(noteName, after);
          if (created && targetPath !== null) {
            const title = targetPath.split(/[\\/]/).pop() ?? noteName;
            after.dockTabIntoWorkspaceLeaf(
              after.workspaceLayout.focusedLeafId,
              {
                key: `note:${targetPath}`,
                kind: "notes",
                title,
                notePath: targetPath,
                closable: true,
              },
              "center",
            );
          }
        })();
        return;
      }
      const memoryPath = `memory://Untitled-${seq}.md`;
      const memoryDoc = `# Note ${seq}\n\n`;
      set((prev) => ({
        activeTabId: "notes",
        activeNotePath: memoryPath,
        activeDocumentText: memoryDoc,
        lastSavedDocumentText: memoryDoc,
        noteDirty: false,
        noteBuffersByPath: {
          ...prev.noteBuffersByPath,
          [memoryPath]: {
            text: memoryDoc,
            lastSavedText: memoryDoc,
            dirty: false,
            bufferId: allocateBufferId(),
          },
        },
      }));
      const tab: PanelTabItem = {
        key: `tab-notes-${seq}`,
        kind: "notes",
        title: `Note ${seq}`,
        notePath: memoryPath,
        closable: true,
      };
      get().dockTabIntoWorkspaceLeaf(
        get().workspaceLayout.focusedLeafId,
        tab,
        "center",
      );
    },

    toggleRecoveryBar: (open) => {
      set((prev) => ({
        recoveryBarOpen: open ?? !prev.recoveryBarOpen,
      }));
    },

    focusWorkspaceLeafTab: (leafId, tabKey) => {
      let focusedTab: PanelTabItem | undefined;
      set((prev) => {
        const nextLayout = focusTabInLeaf(prev.workspaceLayout, leafId, tabKey);
        const leaf = findLeafById(nextLayout.root, leafId);
        const active = leaf?.tabs.find((item) => item.key === tabKey);
        focusedTab = active;
        const nextTabId: WorkbenchTabId =
          active !== undefined &&
          (active.kind === "notes" ||
            active.kind === "graph" ||
            active.kind === "reader" ||
            active.kind === "evidence" ||
            active.kind === "agents")
            ? active.kind
            : prev.activeTabId;
        return {
          activeTabId: nextTabId,
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          readerFullscreen:
            prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
        };
      });
      syncNoteSelectionFromTab(focusedTab);
      if (focusedTab?.kind === "graph") {
        refreshGraphIfNeeded(true);
      }
    },

    closeWorkspaceTabOrLeaf: (leafId, tabKey) => {
      set((prev) => {
        const nextLayout = closeTabOrLeaf(prev.workspaceLayout, leafId, tabKey);
        if (nextLayout === prev.workspaceLayout) {
          return prev;
        }
        return {
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          readerFullscreen:
            prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
        };
      });
    },

    moveOrSwapWorkspaceLeafTab: (fromLeafId, toLeafId, tabKey) => {
      let movedTab: PanelTabItem | undefined;
      set((prev) => {
        const nextLayout = moveOrSwapTabAcrossLeaves(
          prev.workspaceLayout,
          fromLeafId,
          toLeafId,
          tabKey,
        );
        if (nextLayout === prev.workspaceLayout) {
          return prev;
        }
        const destLeaf = findLeafById(nextLayout.root, toLeafId);
        movedTab = destLeaf?.tabs.find(
          (item) => item.key === destLeaf.activeTabKey,
        );
        const nextActiveTabId: WorkbenchTabId =
          movedTab?.kind === "notes" ||
          movedTab?.kind === "graph" ||
          movedTab?.kind === "reader" ||
          movedTab?.kind === "evidence" ||
          movedTab?.kind === "agents"
            ? movedTab.kind
            : prev.activeTabId;
        return {
          activeTabId: nextActiveTabId,
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          readerFullscreen:
            prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
        };
      });
      syncNoteSelectionFromTab(movedTab);
    },

    toggleWorkspaceZoomLeaf: (leafId) => {
      set((prev) => {
        const nextLayout = toggleZoomLeaf(prev.workspaceLayout, leafId);
        if (nextLayout === prev.workspaceLayout) {
          return prev;
        }
        return {
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
        };
      });
    },

    popOutWorkspaceTab: async (leafId, tabKey) => {
      const current = get();
      const leaf = findLeafById(current.workspaceLayout.root, leafId);
      if (leaf === null) {
        return;
      }
      const targetTab =
        tabKey !== undefined
          ? leaf.tabs.find((item) => item.key === tabKey)
          : (leaf.tabs.find((item) => item.key === leaf.activeTabKey) ??
            leaf.tabs[0]);
      if (targetTab === undefined) {
        return;
      }

      let windowId: string | undefined;
      let nativeWindowed = false;
      const bridge = getBridge();
      if (bridge?.popoutPanel !== undefined) {
        try {
          const res = await bridge.popoutPanel({
            panel: targetTab.kind,
            title: targetTab.title,
            ...(targetTab.notePath !== undefined
              ? { notePath: targetTab.notePath }
              : {}),
            ...(targetTab.agentSessionId !== undefined
              ? { agentSessionId: targetTab.agentSessionId }
              : {}),
            width: 760,
            height: 560,
          });
          windowId = res.windowId;
          nativeWindowed = res.nativeWindowed;
        } catch {
          nativeWindowed = false;
        }
      }

      set((prev) => {
        const nextLayout = popOutTabToFloating(
          prev.workspaceLayout,
          leafId,
          targetTab.key,
          {
            ...(windowId !== undefined ? { windowId } : {}),
            nativeWindowed,
          },
        );
        if (nextLayout === prev.workspaceLayout) {
          return prev;
        }
        return {
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          readerFullscreen:
            prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
        };
      });
    },

    dockFloatingWorkspacePanelBack: (
      floatingId,
      targetLeafId,
      zone = "center",
      fallbackTab,
    ) => {
      let dockedTab: PanelTabItem | undefined;
      set((prev) => {
        const existingFloating = prev.workspaceLayout.floatingPanels.find(
          (item) => item.id === floatingId,
        );
        if (existingFloating !== undefined) {
          dockedTab = existingFloating.tab;
          const nextLayout = dockFloatingPanelBack(
            prev.workspaceLayout,
            floatingId,
            targetLeafId,
            zone,
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          };
        }
        if (fallbackTab !== undefined) {
          dockedTab = fallbackTab;
          const resolvedTarget =
            targetLeafId ?? prev.workspaceLayout.focusedLeafId;
          const nextLayout = dockTabIntoLeaf(
            prev.workspaceLayout,
            resolvedTarget,
            fallbackTab,
            zone,
          );
          if (nextLayout === prev.workspaceLayout) {
            return prev;
          }
          return {
            workspaceLayout: nextLayout,
            layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          };
        }
        return prev;
      });
      syncNoteSelectionFromTab(dockedTab);
    },

    dismissFloatingWorkspacePanel: (floatingId) => {
      set((prev) => {
        const remaining = prev.workspaceLayout.floatingPanels.filter(
          (item) => item.id !== floatingId,
        );
        if (remaining.length === prev.workspaceLayout.floatingPanels.length) {
          return prev;
        }
        const nextLayout: WorkspaceLayoutState = {
          ...prev.workspaceLayout,
          floatingPanels: remaining,
        };
        return {
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
        };
      });
    },

    updateFloatingWorkspacePanelBounds: (floatingId, bounds) => {
      set((prev) => {
        const nextLayout = updateFloatingPanelBounds(
          prev.workspaceLayout,
          floatingId,
          bounds,
        );
        if (nextLayout === prev.workspaceLayout) {
          return prev;
        }
        return {
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
        };
      });
    },

    toggleWorkspaceScratchpad: (open) => {
      set((prev) => {
        const nextLayout = toggleScratchpad(prev.workspaceLayout, open);
        return {
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
        };
      });
    },

    selectWorkspaceScratchpadTab: (tabKey) => {
      set((prev) => {
        if (
          !prev.workspaceLayout.scratchpadTabs.some(
            (item) => item.key === tabKey,
          )
        ) {
          return prev;
        }
        const nextLayout: WorkspaceLayoutState = {
          ...prev.workspaceLayout,
          activeScratchpadTabKey: tabKey,
        };
        return {
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
        };
      });
    },

    sendWorkspaceTabToScratchpad: (leafId, tabKey) => {
      set((prev) => {
        const nextLayout = sendTabToScratchpad(
          prev.workspaceLayout,
          leafId,
          tabKey,
        );
        if (nextLayout === prev.workspaceLayout) {
          return prev;
        }
        return {
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          readerFullscreen:
            prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
        };
      });
    },

    recallWorkspaceScratchpadTab: (tabKey, targetLeafId, zone = "center") => {
      let recalledTab: PanelTabItem | undefined;
      set((prev) => {
        recalledTab = prev.workspaceLayout.scratchpadTabs.find(
          (item) => item.key === tabKey,
        );
        const nextLayout = recallFromScratchpad(
          prev.workspaceLayout,
          tabKey,
          targetLeafId,
          zone,
        );
        if (nextLayout === prev.workspaceLayout) {
          return prev;
        }
        return {
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          readerFullscreen:
            prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
        };
      });
      syncNoteSelectionFromTab(recalledTab);
    },

    undoWorkspaceLayout: () => {
      set((prev) => {
        const nextHistory = undoLayoutSnapshot(prev.layoutHistory);
        if (nextHistory === prev.layoutHistory) {
          return prev;
        }
        return {
          workspaceLayout: nextHistory.present,
          layoutHistory: nextHistory,
          readerFullscreen:
            prev.readerFullscreen &&
            isFocusedActiveReaderTab(nextHistory.present),
        };
      });
    },

    redoWorkspaceLayout: () => {
      set((prev) => {
        const nextHistory = redoLayoutSnapshot(prev.layoutHistory);
        if (nextHistory === prev.layoutHistory) {
          return prev;
        }
        return {
          workspaceLayout: nextHistory.present,
          layoutHistory: nextHistory,
          readerFullscreen:
            prev.readerFullscreen &&
            isFocusedActiveReaderTab(nextHistory.present),
        };
      });
    },

    resetWorkspaceLayout: () => {
      set((prev) => {
        const nextLayout = ensurePanelVisible(
          createDefaultWorkspaceLayout(),
          prev.activeTabId,
        );
        return {
          workspaceLayout: nextLayout,
          layoutHistory: pushLayoutSnapshot(prev.layoutHistory, nextLayout),
          readerFullscreen:
            prev.readerFullscreen && isFocusedActiveReaderTab(nextLayout),
        };
      });
    },
  };
}
