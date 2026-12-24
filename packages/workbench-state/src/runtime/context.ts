import {
  DEFAULT_PROFILE_APPEARANCE,
  DEFAULT_PROFILE_EDITOR_BEHAVIOR,
  DEFAULT_WORKSPACE_WM_CONFIG,
  mergeProfileAppearancePatch,
} from "@kveria/core";
import type { LocaleId, ProfileConfig } from "@kveria/core";
import {
  createDefaultWorkspaceLayout,
  createDragHistory,
  ensurePanelVisible,
  findLeafById,
} from "@kveria/panel-wm";
import type {
  LayoutNode,
  PanelTabItem,
  WorkspaceLayoutState,
} from "@kveria/panel-wm";
import type { PdfDocumentHandle } from "@kveria/reader";
import {
  findAgentPresetForRuntime,
  isAgentProviderPresetBlockedByAirGap,
  normalizeAgentRuntimeKind,
  resolveAgentProviderPresets,
} from "../helpers/agent-chat-helpers.ts";
import type { AgentProviderPreset } from "../helpers/agent-chat-helpers.ts";
import { createAttachmentHelpers } from "../helpers/attachments.ts";
import { DEFAULT_WORKBENCH_DOCUMENT } from "../helpers/demo-data.ts";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import {
  buildFallbackL1ExtractionPlan,
  buildVaultExtractScopeRequest,
  resolveActiveExtractionProvider,
} from "../helpers/l1-extraction-helpers.ts";
import { createPathLayoutHelpers } from "../helpers/path-layout.ts";
import { createRetrievalHelpers } from "../helpers/retrieval.ts";
import { createVaultTreeHelpers } from "../helpers/vault-tree.ts";
import type {
  NoteBufferEntry,
  NoteSaveCompletionSnapshot,
  NoteSaveQueueEntry,
  WorkbenchState,
  WorkbenchStoreOptions,
  WorkbenchTabId,
} from "../store-types.ts";
import type {
  ActivePluginContributionsUi,
  AgentChatSessionState,
  AgentContextInspectUiState,
  AgentSessionSummaryItem,
  GraphCommitSummary,
  KveriaBridge,
  KveriaRendererBridge,
  L1ExtractionScopeUi,
  ResolvedVaultSourceMountUi,
  VaultMountStatusReportUi,
  WorkbenchHost,
} from "../types.ts";
import type { StoreApi } from "zustand/vanilla";

/**
 * Creates the shared closure context for portable workbench state slices,
 * binding all mutable request counters, note-save queues, host bridge accessors,
 * and helper closures without touching browser or Electron globals.
 *
 * @param initial Initial store overrides useful for tests or session restore.
 * @param host Injectable host boundary for bridge and persistence side effects.
 * @returns Slice context exposing bound get/set plus shared helper closures.
 */
export function createWorkbenchContext(
  initial: WorkbenchStoreOptions = {},
  host: WorkbenchHost = {},
) {
  const runtime = {
    nextJumpSeq: 0,
    nextBufferSeq: 0,
    latestVaultGrepReqSeq: 0,
    latestVaultSwitchReqSeq: 0,
    latestGraphProjectReqSeq: 0,
    latestQcceQueryReqSeq: 0,
    latestL1PlanReqSeq: 0,
    nextSynthesisSeq: 0,
    nextAgentSeq: 0,
    externalChangeQueue: Promise.resolve<void>(undefined),
    cancelledAgentRunIds: new Set<string>(),
    contextInspectReqSeqBySession: new Map<string, number>(),
    latestReaderPdfLoadSeq: 0,
    noteSaveQueues: new Map<string, NoteSaveQueueEntry>(),
    lastCompletedNoteSaveByPath: new Map<string, NoteSaveCompletionSnapshot>(),
  };
  let boundSetState: StoreApi<WorkbenchState>["setState"] | null = null;
  let boundGetState: StoreApi<WorkbenchState>["getState"] | null = null;
  const set = ((partial: unknown, replace?: boolean) => {
    if (boundSetState === null) {
      throw new Error("Workbench store setState called before bindStore().");
    }
    (boundSetState as (p: unknown, r?: boolean) => void)(partial, replace);
  }) as StoreApi<WorkbenchState>["setState"];
  const get = (() => {
    if (boundGetState === null) {
      throw new Error("Workbench store getState called before bindStore().");
    }
    return boundGetState();
  }) as StoreApi<WorkbenchState>["getState"];
  const getBridge = (): KveriaBridge | undefined => host.getBridge?.();
  const bindStore = (
    setFn: StoreApi<WorkbenchState>["setState"],
    getFn: StoreApi<WorkbenchState>["getState"],
  ): void => {
    boundSetState = setFn;
    boundGetState = getFn;
  };
  const {
    EMPTY_ACTIVE_PLUGIN_CONTRIBUTIONS,
    refreshActivePluginContributions,
    mapBridgePluginToEntry,
    upsertPluginEntry,
    toggleFolderInTree,
    findNodeInTree,
    findFirstNoteInTree,
    findNodeByPathInTree,
    updateNodeTextInTree,
    markSourcesSynced,
    appendIngestedNodesToTree,
    createInitialVaultData,
    resolveVaultRestoreNotice,
    translateKnownBanner,
    translateKnownTerminalBanner,
    localizeEbookParseError,
  } = createVaultTreeHelpers(getBridge);
  const {
    MAX_PTY_OUTPUT_CHARS,
    mapPtyErrorMessage,
    collectInMemoryGrepDocs,
    findExplorerNodeForGrepMatch,
    findExplorerNodeForEvidenceCard,
    buildInMemoryQcceFallbackCards,
  } = createRetrievalHelpers();
  const {
    normalizeNoteNameInput,
    isAbsoluteFilesystemPath,
    rewriteRenamedPathKey,
    isPathInsideScope,
    remapTabNotePath,
    remapLayoutNodePaths,
    remapWorkspaceLayoutPaths,
    pruneLayoutNodeNotePaths,
    pruneWorkspaceLayoutNotePaths,
    removeNodeByPathFromTree,
    removePathsFromVaultState,
    remapRenamedVaultState,
    isFileMissingError,
    buildConflictCopyFileName,
    isStandardNoteExtension,
    findNodeByIdInTree,
    resolveVaultExternalPath,
    collectLayoutNotePaths,
    collectOpenNotePaths,
    clearSoleNoteTabInLeaf,
    removeDeletedPathFromLayout,
    findParentFolderInTree,
    findFolderByPathInTree,
    findRootFolderForSource,
    insertChildNodeIntoFolder,
    computeSourceRelativePath,
    updateNodeRenameInTree,
    rewriteDescendantPaths,
    collectBlankTabTakenNames,
    resolveCreatedBlankNotePath,
  } = createPathLayoutHelpers({ findFirstNoteInTree });
  const {
    persistProfilePatchSafely,
    uint8ArrayToBase64,
    computeBytesSha256HexBrowser,
    resolveExplorerNodeRelativePath,
    scanInMemoryUnusedAttachments,
    mergeLocalVisualAnnotationEntry,
    visualBboxTupleMatches,
    isFocusedActiveReaderTab,
  } = createAttachmentHelpers({ findNodeByPathInTree }, host);
  const isFirstLaunch = initial.isFirstLaunch ?? true;
  const locale = initial.locale ?? "en";
  const theme = initial.theme ?? "system";
  const appearance = mergeProfileAppearancePatch(
    DEFAULT_PROFILE_APPEARANCE,
    initial.appearance ?? {},
  );
  const editorBehavior = initial.editorBehavior ?? {
    ...DEFAULT_PROFILE_EDITOR_BEHAVIOR,
  };
  const workspaceWm = initial.workspaceWm ?? {
    ...DEFAULT_WORKSPACE_WM_CONFIG,
  };
  const initialTabId: WorkbenchTabId = initial.activeTabId ?? "notes";
  const initialLayout: WorkspaceLayoutState =
    initial.workspaceLayout ??
    ensurePanelVisible(createDefaultWorkspaceLayout(), initialTabId);
  const initialLayoutHistory = createDragHistory(initialLayout);
  const keymapOverrides = initial.keymapOverrides ?? {};
  const hardwareAcceleration = initial.hardwareAcceleration ?? true;
  const profileDir =
    initial.profileDir ?? "$KVERIA_CONFIG_PATH/profiles/default";
  const activeDocumentText =
    initial.activeDocumentText ?? DEFAULT_WORKBENCH_DOCUMENT;
  const initialEvidenceCards = initial.evidenceCards ?? [];

  const emptyContextInspectState = (): AgentContextInspectUiState => ({
    loading: false,
    error: null,
    session: null,
    selectedTurnId: null,
    snapshot: null,
    snapshotLoading: false,
    rollbackBusyRevisionId: null,
    rollbackNotice: null,
    rollbackError: null,
  });

  const nextContextInspectSeq = (sessionId: string): number => {
    const next =
      (runtime.contextInspectReqSeqBySession.get(sessionId) ?? 0) + 1;
    runtime.contextInspectReqSeqBySession.set(sessionId, next);
    return next;
  };

  const allocateBufferId = (): string => {
    runtime.nextBufferSeq += 1;
    return `buf-${runtime.nextBufferSeq}`;
  };

  const upsertNoteBufferPreservingSyncMeta = (
    existing: NoteBufferEntry | undefined,
    nextValues: {
      readonly text: string;
      readonly lastSavedText: string;
      readonly dirty: boolean;
      readonly lastSavedSha256?: string;
    },
  ): NoteBufferEntry => {
    const sha = nextValues.lastSavedSha256 ?? existing?.lastSavedSha256;
    return {
      text: nextValues.text,
      lastSavedText: nextValues.lastSavedText,
      dirty: nextValues.dirty,
      bufferId: existing?.bufferId ?? allocateBufferId(),
      ...(sha !== undefined ? { lastSavedSha256: sha } : {}),
      ...(existing?.externalConflict !== undefined
        ? { externalConflict: existing.externalConflict }
        : {}),
      ...(existing?.deletedOnDisk !== undefined
        ? { deletedOnDisk: existing.deletedOnDisk }
        : {}),
    };
  };

  const createAgentId = (prefix: string): string => {
    runtime.nextAgentSeq += 1;
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
    ) {
      return `${prefix}-${crypto.randomUUID().slice(0, 8)}-${runtime.nextAgentSeq}`;
    }
    return `${prefix}-${Date.now().toString(36)}-${runtime.nextAgentSeq}`;
  };

  const DEFAULT_AGENT_SESSION_ID = "sess-main";
  const defaultAgentSessionTitle = (loc: LocaleId): string =>
    loc === "zh-CN" ? "主会话" : "Primary Session";

  const makeEmptyAgentSessionState = (
    sessionId: string,
    title = defaultAgentSessionTitle(locale),
    overrides: Partial<AgentChatSessionState> = {},
  ): AgentChatSessionState => {
    const now = new Date().toISOString();
    return {
      sessionId,
      title,
      runtimeKind: "built-in",
      providerId: "builtin-local",
      model: "qwen2.5-coder",
      status: "idle",
      activeRunId: null,
      messages: [],
      activeSkills: [],
      cumulativeSessionUsd: 0,
      lastError: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  };

  const resolveDefaultAgentSessionPreset = (
    profile: ProfileConfig | null,
    contributions: ActivePluginContributionsUi,
    preferredProviderId: string,
    runtimeKind?: string | null,
  ): AgentProviderPreset => {
    const presets = resolveAgentProviderPresets(profile, contributions);
    const selected =
      presets.find((preset) => preset.id === preferredProviderId) ??
      presets.find(
        (preset) =>
          profile?.activeProviderId !== undefined &&
          preset.id === profile.activeProviderId,
      ) ??
      presets[0]!;
    if (runtimeKind === undefined || runtimeKind === null) {
      return selected;
    }
    const normalizedRuntime = normalizeAgentRuntimeKind(runtimeKind);
    if (selected.runtime === normalizedRuntime) {
      return selected;
    }
    return findAgentPresetForRuntime(presets, normalizedRuntime) ?? selected;
  };

  const applyPresetToSessionState = (
    session: AgentChatSessionState,
    match: AgentProviderPreset,
    options: {
      readonly markCustomized: boolean;
      readonly respectCustomization: boolean;
    },
  ): AgentChatSessionState => {
    if (options.respectCustomization && session.providerCustomized === true) {
      return session;
    }
    const providerUnchanged =
      session.providerId === match.id &&
      session.model === match.model &&
      session.runtimeKind === match.runtime;
    if (
      providerUnchanged &&
      (!options.markCustomized || session.providerCustomized === true)
    ) {
      return session;
    }
    return {
      ...session,
      providerId: match.id,
      model: match.model,
      runtimeKind: match.runtime,
      ...(options.markCustomized ? { providerCustomized: true } : {}),
      updatedAt: new Date().toISOString(),
    };
  };

  const rebindPinnedAgentTabInLayout = (
    root: LayoutNode,
    targetLeafId: string | undefined,
    focusedLeafId: string,
    nextSessionId: string,
    nextTitle?: string,
  ): LayoutNode => {
    const resolvedLeafId =
      targetLeafId !== undefined && findLeafById(root, targetLeafId) !== null
        ? targetLeafId
        : focusedLeafId;
    const visit = (node: LayoutNode): LayoutNode => {
      if (node.type === "leaf") {
        if (node.id !== resolvedLeafId) {
          return node;
        }
        let changed = false;
        const nextTabs = node.tabs.map((tab) => {
          if (
            tab.key === node.activeTabKey &&
            tab.kind === "agents" &&
            tab.agentSessionId !== undefined
          ) {
            changed = true;
            return {
              ...tab,
              agentSessionId: nextSessionId,
              ...(nextTitle !== undefined ? { title: nextTitle } : {}),
            };
          }
          return tab;
        });
        return changed ? { ...node, tabs: nextTabs } : node;
      }
      const nextFirst = visit(node.first);
      const nextSecond = visit(node.second);
      if (nextFirst === node.first && nextSecond === node.second) {
        return node;
      }
      return { ...node, first: nextFirst, second: nextSecond };
    };
    return visit(root);
  };

  const upsertAgentSessionSummary = (
    list: readonly AgentSessionSummaryItem[],
    session: AgentChatSessionState,
  ): readonly AgentSessionSummaryItem[] => {
    const summary: AgentSessionSummaryItem = {
      id: session.sessionId,
      title: session.title,
      runtimeKind: session.runtimeKind,
      ...(session.parentSessionId !== undefined
        ? { parentSessionId: session.parentSessionId }
        : {}),
      ...(session.forkedAtTurnIndex !== undefined
        ? { forkedAtTurnIndex: session.forkedAtTurnIndex }
        : {}),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      ...(session.activeRunId !== null
        ? { activeRunId: session.activeRunId }
        : {}),
      ...(session.status === "running" || session.status === "awaiting_approval"
        ? { activeRunStatus: session.status }
        : {}),
      turnCount: session.messages.length,
    };
    const idx = list.findIndex((item) => item.id === session.sessionId);
    if (idx < 0) {
      return [summary, ...list];
    }
    return list.map((item, i) => (i === idx ? summary : item));
  };

  const applyAgentProviderSelection = (
    match: AgentProviderPreset,
    targetSessionId?: string,
    options: { readonly profileDriven?: boolean } = {},
  ): void => {
    const profileDriven = options.profileDriven === true;
    set((prev) => {
      const resolvedId = targetSessionId ?? prev.activeAgentSessionId;
      const existingSession = prev.agentSessionStatesById[resolvedId];
      const currentSession =
        existingSession ?? makeEmptyAgentSessionState(resolvedId);
      const isPrimary = resolvedId === prev.activeAgentSessionId;
      const updatedSession = applyPresetToSessionState(currentSession, match, {
        markCustomized: !profileDriven,
        respectCustomization: profileDriven,
      });
      const sessionStateChanged =
        existingSession === undefined || updatedSession !== existingSession;
      return {
        ...(isPrimary
          ? {
              agentSelectedProviderId: match.id,
              ...(!profileDriven ? { agentProviderCustomized: true } : {}),
              privacyCostSettings: {
                ...prev.privacyCostSettings,
                agentRuntime: match.runtime,
              },
            }
          : {}),
        ...(sessionStateChanged
          ? {
              agentSessionStatesById: {
                ...prev.agentSessionStatesById,
                [resolvedId]: updatedSession,
              },
              agentSessions: upsertAgentSessionSummary(
                prev.agentSessions,
                updatedSession,
              ),
            }
          : {}),
      };
    });
  };

  const initialDefaultAgentSession = makeEmptyAgentSessionState(
    DEFAULT_AGENT_SESSION_ID,
    defaultAgentSessionTitle(locale),
  );

  const clearedGraphState = () => {
    runtime.latestGraphProjectReqSeq += 1;
    return {
      graphProjection: null,
      graphCommits: [] as readonly GraphCommitSummary[],
      graphLoading: false,
      graphError: null,
    };
  };

  const refreshGraphIfNeeded = (requireNull: boolean): void => {
    const cur = get();
    if (
      getBridge()?.projectGraph === undefined ||
      cur.activeVault === null ||
      (requireNull && cur.graphProjection !== null)
    ) {
      return;
    }
    void cur.projectVaultGraph();
  };

  const syncMountStatusAndAutoPrompt = async (
    bridge: KveriaRendererBridge,
    vaultId: string,
  ): Promise<void> => {
    if (
      get().vaultMountReport === null &&
      bridge.getVaultMountStatus !== undefined
    ) {
      try {
        const status = await bridge.getVaultMountStatus({ vaultId });
        set({ vaultMountReport: status });
      } catch {
        // Ignore mount status failure in partial bridge mocks.
      }
    }
    const effectiveReport = get().vaultMountReport;
    if (effectiveReport !== null && effectiveReport.unresolvedCount > 0) {
      set({
        mapFoldersDialogOpen: true,
        mapFoldersAutoPrompted: true,
      });
    }
  };

  const applyLocalMountOverrideReport = (
    prevReport: VaultMountStatusReportUi | null,
    sourceRefId: string,
    patchSource: (
      src: ResolvedVaultSourceMountUi,
    ) => ResolvedVaultSourceMountUi,
  ): VaultMountStatusReportUi | null => {
    if (prevReport === null) {
      return null;
    }
    const sources: ResolvedVaultSourceMountUi[] = prevReport.sources.map(
      (src) => (src.sourceRefId === sourceRefId ? patchSource(src) : src),
    );
    const unresolvedSources = sources.filter(
      (s) => s.state === "unmapped" || s.state === "missing_on_disk",
    );
    const offlineSources = sources.filter(
      (s) => s.state === "offline_on_device",
    );
    return {
      ...prevReport,
      sources,
      resolvedCount: sources.filter((s) => s.state === "resolved").length,
      unmappedCount: sources.filter((s) => s.state === "unmapped").length,
      offlineOnDeviceCount: offlineSources.length,
      missingOnDiskCount: sources.filter((s) => s.state === "missing_on_disk")
        .length,
      needsMapping: unresolvedSources.length > 0,
      unresolvedCount: unresolvedSources.length,
      unresolvedSources,
      offlineSources,
    };
  };

  const syncVaultTreeFromBridge = async (
    bridge: KveriaRendererBridge,
    vaultId: string,
    preferredNotePath?: string,
  ): Promise<void> => {
    if (bridge.scanVaultTree === undefined) {
      return;
    }
    const scanned = await bridge.scanVaultTree({ vaultId });
    const targetNode =
      preferredNotePath !== undefined
        ? (findNodeByPathInTree(scanned.nodes, preferredNotePath) ??
          findFirstNoteInTree(scanned.nodes))
        : findFirstNoteInTree(scanned.nodes);

    let nextDoc: string | undefined;
    let nextSha256: string | undefined;
    let nextPath: string | null = targetNode?.path ?? null;
    if (
      targetNode !== null &&
      targetNode.kind === "note" &&
      bridge.readNote !== undefined
    ) {
      try {
        const readRes = await bridge.readNote({
          vaultId,
          filePath: targetNode.path,
        });
        nextDoc = readRes.content;
        nextSha256 = readRes.sha256;
        nextPath = readRes.filePath;
      } catch {
        nextDoc = targetNode.documentText;
      }
    } else if (targetNode?.documentText !== undefined) {
      nextDoc = targetNode.documentText;
    }

    set((prev) => ({
      explorerSources: scanned.nodes,
      ...(scanned.mountReport !== undefined
        ? { vaultMountReport: scanned.mountReport }
        : {}),
      ...(targetNode !== null ? { activeExplorerNodeId: targetNode.id } : {}),
      ...(nextPath !== null ? { activeNotePath: nextPath } : {}),
      ...(nextDoc !== undefined
        ? {
            activeDocumentText: nextDoc,
            lastSavedDocumentText: nextDoc,
            noteDirty: false,
            ...(nextPath !== null
              ? {
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [nextPath]: {
                      text: nextDoc,
                      lastSavedText: nextDoc,
                      dirty: false,
                      bufferId:
                        prev.noteBuffersByPath[nextPath]?.bufferId ??
                        allocateBufferId(),
                      ...(nextSha256 !== undefined
                        ? { lastSavedSha256: nextSha256 }
                        : {}),
                    },
                  },
                }
              : {}),
          }
        : {}),
    }));
  };

  const refreshExplorerTreeNonDestructive = async (
    bridge: KveriaRendererBridge,
    vaultId: string,
  ): Promise<void> => {
    if (bridge.scanVaultTree === undefined) {
      return;
    }
    const scanned = await bridge.scanVaultTree({ vaultId });
    set((prev) => {
      if (prev.activeVault?.id !== vaultId) {
        return prev;
      }
      const matchedActive =
        prev.activeNotePath !== null
          ? findNodeByPathInTree(scanned.nodes, prev.activeNotePath)
          : null;
      return {
        explorerSources: scanned.nodes,
        ...(scanned.mountReport !== undefined
          ? { vaultMountReport: scanned.mountReport }
          : {}),
        ...(matchedActive !== null
          ? { activeExplorerNodeId: matchedActive.id }
          : {}),
      };
    });
  };

  const syncNoteSelectionFromTab = (tab: PanelTabItem | undefined): void => {
    if (
      tab === undefined ||
      tab.kind !== "notes" ||
      tab.notePath === undefined
    ) {
      return;
    }
    const targetPath = tab.notePath;
    const current = get();
    const existingBuffer = current.noteBuffersByPath[targetPath];
    const matchingNode = findNodeByPathInTree(
      current.explorerSources,
      targetPath,
    );

    if (existingBuffer !== undefined) {
      set({
        activeNotePath: targetPath,
        activeDocumentText: existingBuffer.text,
        lastSavedDocumentText: existingBuffer.lastSavedText,
        noteDirty: existingBuffer.dirty,
        noteSaveNotice: null,
        ...(matchingNode !== null
          ? { activeExplorerNodeId: matchingNode.id }
          : {}),
      });
      return;
    }

    const fallbackText =
      matchingNode?.documentText ?? current.activeDocumentText;
    set((prev) => ({
      activeNotePath: targetPath,
      activeDocumentText: fallbackText,
      lastSavedDocumentText: fallbackText,
      noteDirty: false,
      noteSaveNotice: null,
      ...(matchingNode !== null
        ? { activeExplorerNodeId: matchingNode.id }
        : {}),
      noteBuffersByPath: {
        ...prev.noteBuffersByPath,
        [targetPath]: upsertNoteBufferPreservingSyncMeta(
          prev.noteBuffersByPath[targetPath],
          {
            text: fallbackText,
            lastSavedText: fallbackText,
            dirty: false,
          },
        ),
      },
    }));

    void get().loadNotePathIntoBuffer(targetPath);
  };

  const disposeReaderPdfDocument = (handle: PdfDocumentHandle | null): void => {
    if (handle === null) {
      return;
    }
    void handle.destroy().catch(() => {});
  };

  const beginReaderDocumentTransition = (): number => {
    runtime.latestReaderPdfLoadSeq += 1;
    const previous = get().readerPdfDocument;
    if (previous !== null) {
      set({ readerPdfDocument: null });
      disposeReaderPdfDocument(previous);
    }
    return runtime.latestReaderPdfLoadSeq;
  };

  const loadL1ExtractionPlanForScope = async (
    scope: L1ExtractionScopeUi,
  ): Promise<void> => {
    const planSeq = ++runtime.latestL1PlanReqSeq;
    const state = get();
    const airGapped = state.privacyCostSettings.airGapped;
    const { preset, provider } = resolveActiveExtractionProvider(
      state.profile,
      state.activePluginContributions,
      state.agentSelectedProviderId,
      airGapped,
    );
    if (isAgentProviderPresetBlockedByAirGap(preset, airGapped)) {
      set({
        l1ExtractPlanLoading: false,
        l1ExtractPlanError: null,
        l1ExtractPlan: null,
        l1ExtractProviderConfigured: true,
      });
      return;
    }
    set({
      l1ExtractPlanLoading: true,
      l1ExtractPlanError: null,
      l1ExtractPlan: null,
      l1ExtractProviderConfigured: true,
    });
    const bridge = getBridge();
    try {
      if (
        bridge?.vaultExtractPlan !== undefined &&
        state.activeVault !== null
      ) {
        const scopeRequest = buildVaultExtractScopeRequest(scope);
        const res = await bridge.vaultExtractPlan({
          vaultId: state.activeVault.id,
          ...(scopeRequest !== undefined ? { scope: scopeRequest } : {}),
          provider,
        });
        if (planSeq !== runtime.latestL1PlanReqSeq) {
          return;
        }
        set({
          l1ExtractPlan: res.plan,
          l1ExtractPlanLoading: false,
          l1ExtractProviderConfigured: res.providerConfigured,
        });
        return;
      }
      const fallbackPlan = buildFallbackL1ExtractionPlan({
        scope,
        explorerNodes: state.explorerSources,
        evidenceCards: state.evidenceCards,
        provider,
        locale: state.locale,
      });
      if (planSeq !== runtime.latestL1PlanReqSeq) {
        return;
      }
      set({
        l1ExtractPlan: fallbackPlan,
        l1ExtractPlanLoading: false,
        l1ExtractProviderConfigured: true,
      });
    } catch (error: unknown) {
      if (planSeq !== runtime.latestL1PlanReqSeq) {
        return;
      }
      set({
        l1ExtractPlanLoading: false,
        l1ExtractPlanError: sanitizeUserErrorMessage(error, get().locale),
      });
    }
  };

  const updateSavingNoteFromQueues = (): void => {
    set({ savingNote: runtime.noteSaveQueues.size > 0 });
  };

  const resolveNoteSaveContent = (
    state: WorkbenchState,
    targetPath: string | null,
    notePath?: string | null,
  ): string => {
    const targetEntry =
      targetPath !== null ? state.noteBuffersByPath[targetPath] : undefined;
    return (
      targetEntry?.text ??
      (targetPath === state.activeNotePath || notePath === undefined
        ? state.activeDocumentText
        : ((targetPath !== null
            ? findNodeByPathInTree(state.explorerSources, targetPath)
                ?.documentText
            : undefined) ?? state.activeDocumentText))
    );
  };

  const reconcileNoteSaveSuccess = (
    targetPath: string,
    savedContent: string,
    nextSha256: string | undefined,
  ): void => {
    set((prev) => {
      const existing = prev.noteBuffersByPath[targetPath];
      const isActive = prev.activeNotePath === targetPath;
      const currentText =
        existing?.text ?? (isActive ? prev.activeDocumentText : savedContent);
      const hasNewerEdits = currentText !== savedContent;
      return {
        recoveryError: null,
        noteBuffersByPath: {
          ...prev.noteBuffersByPath,
          [targetPath]: {
            text: currentText,
            lastSavedText: savedContent,
            dirty: hasNewerEdits,
            bufferId: existing?.bufferId ?? allocateBufferId(),
            ...(nextSha256 !== undefined
              ? { lastSavedSha256: nextSha256 }
              : {}),
          },
        },
        ...(isActive
          ? {
              activeDocumentText: currentText,
              lastSavedDocumentText: savedContent,
              noteDirty: hasNewerEdits,
            }
          : {}),
        noteSaveNotice: getWorkbenchTranslations(prev.locale).headerSavedBadge,
      };
    });
  };

  const projectGraphAfterNoteSave = (): void => {
    if (get().graphProjection !== null || get().activeTabId === "graph") {
      void get().projectVaultGraph();
    }
  };

  const executeNoteSavePass = async (
    targetPath: string | null,
  ): Promise<boolean> => {
    const initialState = get();
    const initialEntry =
      targetPath !== null
        ? initialState.noteBuffersByPath[targetPath]
        : undefined;
    if (
      initialEntry?.externalConflict !== undefined ||
      initialEntry?.deletedOnDisk === true
    ) {
      return false;
    }
    let contentToSave = resolveNoteSaveContent(
      initialState,
      targetPath,
      targetPath,
    );
    const bridge = getBridge();
    if (
      bridge?.saveNote !== undefined &&
      initialState.activeVault !== null &&
      targetPath !== null
    ) {
      const vaultId = initialState.activeVault.id;
      let targetEntry = initialEntry;
      let expectedSha256 = targetEntry?.lastSavedSha256;
      let selfConflictRetries = 0;
      try {
        while (true) {
          const saveRes = await bridge.saveNote({
            vaultId,
            filePath: targetPath,
            content: contentToSave,
            ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
            reconcile: true,
          });
          if (saveRes?.conflict === true || saveRes?.ok === false) {
            const currentSha256 = saveRes.currentSha256 ?? null;
            const ownCompletedSave =
              currentSha256 !== null
                ? runtime.lastCompletedNoteSaveByPath.get(targetPath)
                : undefined;
            if (
              ownCompletedSave !== undefined &&
              ownCompletedSave.sha256 === currentSha256
            ) {
              if (contentToSave === ownCompletedSave.text) {
                reconcileNoteSaveSuccess(
                  targetPath,
                  contentToSave,
                  ownCompletedSave.sha256,
                );
                projectGraphAfterNoteSave();
                return true;
              }
              if (selfConflictRetries < 2) {
                selfConflictRetries += 1;
                const latestState = get();
                targetEntry =
                  latestState.noteBuffersByPath[targetPath] ?? targetEntry;
                if (
                  targetEntry?.externalConflict !== undefined ||
                  targetEntry?.deletedOnDisk === true
                ) {
                  return false;
                }
                contentToSave = resolveNoteSaveContent(
                  latestState,
                  targetPath,
                  targetPath,
                );
                expectedSha256 =
                  targetEntry?.lastSavedSha256 ?? currentSha256 ?? undefined;
                continue;
              }
            }
            if (
              saveRes.diskExists === false ||
              saveRes.reason === "file_missing"
            ) {
              set((prev) => {
                const existingBuf = prev.noteBuffersByPath[targetPath];
                const resolvedText = existingBuf?.text ?? contentToSave;
                const resolvedLastSaved =
                  existingBuf?.lastSavedText ??
                  (targetPath === prev.activeNotePath
                    ? prev.lastSavedDocumentText
                    : resolvedText);
                return {
                  recoveryError: sanitizeUserErrorMessage(
                    { code: saveRes.code ?? "SAVE_CONFLICT" },
                    prev.locale,
                  ),
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [targetPath]: {
                      text: resolvedText,
                      lastSavedText: resolvedLastSaved,
                      dirty: existingBuf?.dirty ?? prev.noteDirty,
                      bufferId: existingBuf?.bufferId ?? allocateBufferId(),
                      ...(existingBuf?.lastSavedSha256 !== undefined
                        ? { lastSavedSha256: existingBuf.lastSavedSha256 }
                        : {}),
                      deletedOnDisk: true,
                    },
                  },
                };
              });
              return false;
            }

            let diskContent: string | null = null;
            let diskSha256: string | null = saveRes.currentSha256 ?? null;
            if (bridge.readNote !== undefined) {
              try {
                const diskRead = await bridge.readNote({
                  vaultId,
                  filePath: targetPath,
                });
                diskContent = diskRead.content;
                diskSha256 = diskRead.sha256 ?? diskSha256;
              } catch (readErr: unknown) {
                if (isFileMissingError(readErr)) {
                  set((prev) => {
                    const existingBuf = prev.noteBuffersByPath[targetPath];
                    return {
                      recoveryError: sanitizeUserErrorMessage(
                        { code: saveRes.code ?? "SAVE_CONFLICT" },
                        prev.locale,
                      ),
                      noteBuffersByPath: {
                        ...prev.noteBuffersByPath,
                        [targetPath]: {
                          text: existingBuf?.text ?? contentToSave,
                          lastSavedText:
                            existingBuf?.lastSavedText ?? contentToSave,
                          dirty: existingBuf?.dirty ?? prev.noteDirty,
                          bufferId: existingBuf?.bufferId ?? allocateBufferId(),
                          ...(existingBuf?.lastSavedSha256 !== undefined
                            ? { lastSavedSha256: existingBuf.lastSavedSha256 }
                            : {}),
                          deletedOnDisk: true,
                        },
                      },
                    };
                  });
                  return false;
                }
              }
            }

            set((prev) => {
              const existingBuf = prev.noteBuffersByPath[targetPath];
              const resolvedText = existingBuf?.text ?? contentToSave;
              const resolvedLastSaved =
                existingBuf?.lastSavedText ??
                (targetPath === prev.activeNotePath
                  ? prev.lastSavedDocumentText
                  : resolvedText);
              return {
                recoveryError: sanitizeUserErrorMessage(
                  { code: saveRes.code ?? "SAVE_CONFLICT" },
                  prev.locale,
                ),
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [targetPath]: {
                    text: resolvedText,
                    lastSavedText: resolvedLastSaved,
                    dirty: existingBuf?.dirty ?? prev.noteDirty,
                    bufferId: existingBuf?.bufferId ?? allocateBufferId(),
                    ...(existingBuf?.lastSavedSha256 !== undefined
                      ? { lastSavedSha256: existingBuf.lastSavedSha256 }
                      : {}),
                    externalConflict: {
                      detectedAt: new Date().toISOString(),
                      source: "save-conflict",
                      diskExists: true,
                      diskSha256,
                      diskText: diskContent,
                      showDiff:
                        existingBuf?.externalConflict?.showDiff ?? false,
                    },
                  },
                },
              };
            });
            return false;
          }
          const nextSha256 =
            saveRes?.sha256 ??
            (contentToSave === targetEntry?.lastSavedText
              ? expectedSha256
              : undefined);
          if (nextSha256 !== undefined) {
            runtime.lastCompletedNoteSaveByPath.set(targetPath, {
              sha256: nextSha256,
              text: contentToSave,
            });
          }
          reconcileNoteSaveSuccess(targetPath, contentToSave, nextSha256);
          projectGraphAfterNoteSave();
          return true;
        }
      } catch (err: unknown) {
        set({
          recoveryError: sanitizeUserErrorMessage(err, initialState.locale),
        });
        return false;
      }
    }

    if (targetPath !== null) {
      set((prev) => {
        const matchingNode = findNodeByPathInTree(
          prev.explorerSources,
          targetPath,
        );
        const nodeId =
          matchingNode?.id ??
          (targetPath === prev.activeNotePath
            ? prev.activeExplorerNodeId
            : null);
        const existing = prev.noteBuffersByPath[targetPath];
        const isActive = prev.activeNotePath === targetPath;
        const currentText =
          existing?.text ??
          (isActive ? prev.activeDocumentText : contentToSave);
        const hasNewerEdits = currentText !== contentToSave;
        return {
          recoveryError: null,
          noteBuffersByPath: {
            ...prev.noteBuffersByPath,
            [targetPath]: {
              text: currentText,
              lastSavedText: contentToSave,
              dirty: hasNewerEdits,
              bufferId: existing?.bufferId ?? allocateBufferId(),
              ...(existing?.lastSavedSha256 !== undefined &&
              contentToSave === existing.lastSavedText
                ? { lastSavedSha256: existing.lastSavedSha256 }
                : {}),
            },
          },
          ...(isActive
            ? {
                activeDocumentText: currentText,
                lastSavedDocumentText: contentToSave,
                noteDirty: hasNewerEdits,
              }
            : {}),
          noteSaveNotice: getWorkbenchTranslations(prev.locale)
            .headerSavedBadge,
          ...(nodeId !== null
            ? {
                explorerSources: updateNodeTextInTree(
                  prev.explorerSources,
                  nodeId,
                  currentText,
                ),
              }
            : {}),
        };
      });
      return true;
    }

    set((prev) => {
      const currentText = prev.activeDocumentText;
      const hasNewerEdits = currentText !== contentToSave;
      return {
        recoveryError: null,
        lastSavedDocumentText: contentToSave,
        noteDirty: hasNewerEdits,
        noteSaveNotice: getWorkbenchTranslations(prev.locale).headerSavedBadge,
        ...(prev.activeExplorerNodeId !== null
          ? {
              explorerSources: updateNodeTextInTree(
                prev.explorerSources,
                prev.activeExplorerNodeId,
                currentText,
              ),
            }
          : {}),
      };
    });
    return true;
  };

  const startNoteSavePass = (
    targetPath: string,
    queue: NoteSaveQueueEntry,
    contentSnapshot: string,
  ): Promise<boolean> => {
    queue.runningContent = contentSnapshot;
    updateSavingNoteFromQueues();
    const passPromise = (async (): Promise<boolean> => {
      try {
        return await executeNoteSavePass(targetPath);
      } finally {
        queue.running = null;
        queue.runningContent = null;
        const pending = queue.pending;
        if (pending !== null) {
          queue.pending = null;
          const nextContent = resolveNoteSaveContent(
            get(),
            targetPath,
            targetPath,
          );
          const nextPass = startNoteSavePass(targetPath, queue, nextContent);
          void nextPass.then(
            (result) => pending.resolve(result),
            () => pending.resolve(false),
          );
        } else if (runtime.noteSaveQueues.get(targetPath) === queue) {
          runtime.noteSaveQueues.delete(targetPath);
        }
        updateSavingNoteFromQueues();
      }
    })();
    queue.running = passPromise;
    return passPromise;
  };

  const requestQueuedNoteSave = (targetPath: string): Promise<boolean> => {
    const contentSnapshot = resolveNoteSaveContent(
      get(),
      targetPath,
      targetPath,
    );
    let queue = runtime.noteSaveQueues.get(targetPath);
    if (queue === undefined) {
      queue = {
        running: null,
        runningContent: null,
        pending: null,
      };
      runtime.noteSaveQueues.set(targetPath, queue);
    }
    if (queue.running !== null) {
      if (queue.pending !== null) {
        return queue.pending.promise;
      }
      if (queue.runningContent === contentSnapshot) {
        return queue.running;
      }
      let resolvePending!: (result: boolean) => void;
      const pendingPromise = new Promise<boolean>((resolve) => {
        resolvePending = resolve;
      });
      queue.pending = {
        promise: pendingPromise,
        resolve: resolvePending,
      };
      return pendingPromise;
    }
    return startNoteSavePass(targetPath, queue, contentSnapshot);
  };

  return {
    initial,
    host,
    runtime,
    set,
    get,
    bindStore,
    getBridge,
    EMPTY_ACTIVE_PLUGIN_CONTRIBUTIONS,
    refreshActivePluginContributions,
    mapBridgePluginToEntry,
    upsertPluginEntry,
    toggleFolderInTree,
    findNodeInTree,
    findFirstNoteInTree,
    findNodeByPathInTree,
    updateNodeTextInTree,
    markSourcesSynced,
    appendIngestedNodesToTree,
    createInitialVaultData,
    resolveVaultRestoreNotice,
    translateKnownBanner,
    translateKnownTerminalBanner,
    localizeEbookParseError,
    MAX_PTY_OUTPUT_CHARS,
    mapPtyErrorMessage,
    collectInMemoryGrepDocs,
    findExplorerNodeForGrepMatch,
    findExplorerNodeForEvidenceCard,
    buildInMemoryQcceFallbackCards,
    normalizeNoteNameInput,
    isAbsoluteFilesystemPath,
    rewriteRenamedPathKey,
    isPathInsideScope,
    remapTabNotePath,
    remapLayoutNodePaths,
    remapWorkspaceLayoutPaths,
    pruneLayoutNodeNotePaths,
    pruneWorkspaceLayoutNotePaths,
    removeNodeByPathFromTree,
    removePathsFromVaultState,
    remapRenamedVaultState,
    isFileMissingError,
    buildConflictCopyFileName,
    isStandardNoteExtension,
    findNodeByIdInTree,
    resolveVaultExternalPath,
    collectLayoutNotePaths,
    collectOpenNotePaths,
    clearSoleNoteTabInLeaf,
    removeDeletedPathFromLayout,
    findParentFolderInTree,
    findFolderByPathInTree,
    findRootFolderForSource,
    insertChildNodeIntoFolder,
    computeSourceRelativePath,
    updateNodeRenameInTree,
    rewriteDescendantPaths,
    collectBlankTabTakenNames,
    resolveCreatedBlankNotePath,
    persistProfilePatchSafely,
    uint8ArrayToBase64,
    computeBytesSha256HexBrowser,
    resolveExplorerNodeRelativePath,
    scanInMemoryUnusedAttachments,
    mergeLocalVisualAnnotationEntry,
    visualBboxTupleMatches,
    isFocusedActiveReaderTab,
    DEFAULT_AGENT_SESSION_ID,
    activeDocumentText,
    allocateBufferId,
    appearance,
    applyAgentProviderSelection,
    applyLocalMountOverrideReport,
    applyPresetToSessionState,
    beginReaderDocumentTransition,
    clearedGraphState,
    createAgentId,
    defaultAgentSessionTitle,
    disposeReaderPdfDocument,
    editorBehavior,
    emptyContextInspectState,
    executeNoteSavePass,
    hardwareAcceleration,
    initialDefaultAgentSession,
    initialEvidenceCards,
    initialLayout,
    initialLayoutHistory,
    initialTabId,
    isFirstLaunch,
    keymapOverrides,
    loadL1ExtractionPlanForScope,
    locale,
    makeEmptyAgentSessionState,
    nextContextInspectSeq,
    profileDir,
    projectGraphAfterNoteSave,
    rebindPinnedAgentTabInLayout,
    reconcileNoteSaveSuccess,
    refreshExplorerTreeNonDestructive,
    refreshGraphIfNeeded,
    requestQueuedNoteSave,
    resolveDefaultAgentSessionPreset,
    resolveNoteSaveContent,
    startNoteSavePass,
    syncMountStatusAndAutoPrompt,
    syncNoteSelectionFromTab,
    syncVaultTreeFromBridge,
    theme,
    updateSavingNoteFromQueues,
    upsertAgentSessionSummary,
    upsertNoteBufferPreservingSyncMeta,
    workspaceWm,
  };
}

/** Shared workbench slice context type inferred from the context factory. */
export type WorkbenchSliceContext = ReturnType<typeof createWorkbenchContext>;
