import { useSyncExternalStore } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import {
  createDefaultProfile,
  createQuickstartVaultManifest,
  verifyVimActivationCommand,
  type LocaleId,
  type ProfileConfig,
  type ThemeMode,
  type VaultManifest,
} from "@kveria/core";
import {
  computeUtf8Sha256Hex,
  verifyK5CitationSpan,
  type K5CitationSpan,
} from "./editor/index.ts";
import {
  DEMO_READER_ANCHORS,
  DEMO_READER_PAGES,
  clampZoomPercent,
  type ReaderPageItem,
  type ReaderVisualAnchor,
  type ReadingDirection,
  type VisualBookmark,
} from "./reader/index.ts";
import {
  TERMINAL_I18N_DICTIONARY,
  getTerminalTranslations,
  type OpenPtySessionInput,
  type PtySessionRecord,
  type TerminalTranslationCatalog,
} from "./terminal/index.ts";
import {
  DEFAULT_PRIVACY_COST_SETTINGS,
  DEFAULT_WORKBENCH_DOCUMENT,
  DEMO_INSTALLED_PLUGINS,
  countGroundedEvidenceCards,
  createDemoEvidenceCards,
  createDemoExplorerSources,
} from "./workbench/demo-data.ts";
import { sanitizeUserErrorMessage } from "./workbench/error-sanitizer.ts";
import {
  WORKBENCH_I18N_DICTIONARY,
  getWorkbenchTranslations,
  type WorkbenchTranslationCatalog,
} from "./workbench/i18n.ts";
import type {
  DroppedFileEntry,
  EvidenceCard,
  EvidenceFilter,
  InstalledPluginEntry,
  KveriaRendererBridge,
  PrivacyCostSettings,
  RecoveryActionId,
  VaultExplorerNode,
} from "./workbench/types.ts";
import { inferExplorerKindFromName } from "./workbench/VaultExplorer.tsx";

export { DEFAULT_WORKBENCH_DOCUMENT } from "./workbench/demo-data.ts";

/** Four explicit steps of zero-config first-launch onboarding. */
export type OnboardingStep = "locale" | "theme" | "vault-tour" | "finish";

/** Top-level workspace tabs rendered inside the Kveria workbench shell. */
export type WorkbenchTabId = "notes" | "reader" | "evidence" | "agents";

/** Complete UI and workspace state managed by Zustand. */
export interface WorkbenchState {
  readonly isFirstLaunch: boolean;
  readonly onboardingStep: OnboardingStep;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly profileDir: string;
  readonly profile: ProfileConfig | null;
  readonly activeVault: VaultManifest | null;
  readonly activeTabId: WorkbenchTabId;
  readonly activeDocumentText: string;
  readonly livePreviewEnabled: boolean;
  readonly cursorUtf8Offset: number;
  readonly activeCitationSpan: K5CitationSpan | null;
  readonly vimPreviewEnabled: boolean;
  readonly lastVimError: string | null;
  readonly agentTerminalOpen: boolean;
  readonly ptyCapabilityApproved: boolean;
  readonly ptySessions: readonly PtySessionRecord[];
  readonly activePtySessionId: string | null;
  readonly ptyNotice: string | null;
  readonly ptyError: string | null;
  readonly groundedCardCount: number;
  readonly readerPages: readonly ReaderPageItem[];
  readonly readerAnchors: readonly ReaderVisualAnchor[];
  readonly readerBookmarks: readonly VisualBookmark[];
  readonly readerCurrentPage: number;
  readonly readerZoomPercent: number;
  readonly readerDirection: ReadingDirection;
  readonly readerTwoPageSpread: boolean;
  readonly activeVisualAnchorId: string | null;
  readonly readerErrorMessage: string | null;
  readonly explorerSources: readonly VaultExplorerNode[];
  readonly explorerSearchQuery: string;
  readonly activeExplorerNodeId: string | null;
  readonly evidenceCards: readonly EvidenceCard[];
  readonly evidenceFilter: EvidenceFilter;
  readonly recoveryNotice: string | null;
  readonly recoveryError: string | null;
  readonly settingsOpen: boolean;
  readonly privacyCostSettings: PrivacyCostSettings;
  readonly installedPlugins: readonly InstalledPluginEntry[];
  readonly pluginNotice: string | null;
  readonly pluginError: string | null;
  selectLocale: (locale: LocaleId) => void;
  selectTheme: (theme: ThemeMode) => void;
  setOnboardingStep: (step: OnboardingStep) => void;
  completeOnboarding: (options: {
    readonly createQuickstart: boolean;
    readonly vaultRootUri?: string;
  }) => void;
  setActiveTab: (tab: WorkbenchTabId) => void;
  setActiveDocumentText: (text: string) => void;
  setLivePreviewEnabled: (enabled: boolean) => void;
  toggleLivePreview: () => void;
  setCursorUtf8Offset: (offset: number) => void;
  setActiveCitationSpan: (span: K5CitationSpan | null) => void;
  openQuickstartVault: (vaultRootUri?: string) => void;
  enableVimPreviewWithCommand: (command: string) => boolean;
  setVimPreviewEnabled: (enabled: boolean) => void;
  toggleAgentTerminal: () => void;
  setPtyCapabilityApproved: (approved: boolean) => void;
  openPtySession: (
    input?: OpenPtySessionInput,
  ) => Promise<PtySessionRecord | null>;
  selectPtySession: (sessionId: string) => void;
  writePtySession: (sessionId: string, data: string) => Promise<void>;
  resizePtySession: (
    sessionId: string,
    cols: number,
    rows: number,
  ) => Promise<void>;
  closePtySession: (sessionId: string) => Promise<void>;
  appendPtySessionOutput: (sessionId: string, chunk: string) => void;
  markPtySessionExited: (
    sessionId: string,
    exitCode: number,
    signal?: number,
  ) => void;
  clearPtySessionOutput: (sessionId: string) => void;
  dismissPtyBanner: () => void;
  setReaderCurrentPage: (pageIndex: number) => void;
  setReaderZoomPercent: (zoomPercent: number) => void;
  setReaderDirection: (direction: ReadingDirection) => void;
  setReaderTwoPageSpread: (twoPageSpread: boolean) => void;
  setActiveVisualAnchorId: (anchorId: string | null) => void;
  addVisualBookmark: (bookmark?: Partial<VisualBookmark>) => VisualBookmark;
  removeVisualBookmark: (bookmarkId: string) => void;
  jumpToVisualBookmark: (bookmarkId: string) => void;
  loadReaderDocument: (
    pages: readonly ReaderPageItem[],
    options?: {
      readonly anchors?: readonly ReaderVisualAnchor[];
      readonly readingDirection?: ReadingDirection;
      readonly errorMessage?: string | null;
    },
  ) => void;
  toggleExplorerFolder: (folderId: string) => void;
  setExplorerSearchQuery: (query: string) => void;
  selectExplorerNode: (nodeId: string) => void;
  ingestDroppedFiles: (files: readonly DroppedFileEntry[]) => void;
  setEvidenceFilter: (filter: EvidenceFilter) => void;
  jumpToEvidenceCard: (cardId: string) => void;
  runRecoveryAction: (
    action: RecoveryActionId,
    options?: {
      readonly sourceNodeId?: string;
      readonly nextRootUri?: string;
    },
  ) => Promise<void>;
  dismissRecoveryBanner: () => void;
  setSettingsOpen: (open: boolean) => void;
  updatePrivacyCostSettings: (patch: Partial<PrivacyCostSettings>) => void;
  togglePluginEnabled: (pluginId: string) => void;
  importLocalKvpkgPlugin: (bundlePathOrName: string) => Promise<boolean>;
  dismissPluginBanner: () => void;
}

/** Initialization options accepted when instantiating a desktop store. */
export interface WorkbenchStoreOptions {
  readonly isFirstLaunch?: boolean;
  readonly locale?: LocaleId;
  readonly theme?: ThemeMode;
  readonly profileDir?: string;
  readonly groundedCardCount?: number;
  readonly activeDocumentText?: string;
  readonly livePreviewEnabled?: boolean;
  readonly activeCitationSpan?: K5CitationSpan | null;
  readonly activeTabId?: WorkbenchTabId;
  readonly readerPages?: readonly ReaderPageItem[];
  readonly readerAnchors?: readonly ReaderVisualAnchor[];
  readonly readerDirection?: ReadingDirection;
  readonly explorerSources?: readonly VaultExplorerNode[];
  readonly evidenceCards?: readonly EvidenceCard[];
  readonly settingsOpen?: boolean;
  readonly agentTerminalOpen?: boolean;
  readonly ptyCapabilityApproved?: boolean;
  readonly ptySessions?: readonly PtySessionRecord[];
  readonly privacyCostSettings?: PrivacyCostSettings;
  readonly installedPlugins?: readonly InstalledPluginEntry[];
}

function getKveriaBridge(): KveriaRendererBridge | undefined {
  const host = globalThis as {
    readonly window?: { readonly kveria?: KveriaRendererBridge };
  };
  return host.window?.kveria;
}

function toggleFolderInTree(
  nodes: readonly VaultExplorerNode[],
  folderId: string,
): readonly VaultExplorerNode[] {
  return nodes.map((node) => {
    const nextChildren =
      node.children !== undefined
        ? toggleFolderInTree(node.children, folderId)
        : undefined;
    if (node.id === folderId && node.kind === "folder") {
      return {
        ...node,
        expanded: !(node.expanded ?? false),
        ...(nextChildren !== undefined ? { children: nextChildren } : {}),
      };
    }
    return nextChildren !== undefined
      ? { ...node, children: nextChildren }
      : node;
  });
}

function findNodeInTree(
  nodes: readonly VaultExplorerNode[],
  nodeId: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.id === nodeId) {
      return node;
    }
    if (node.children !== undefined) {
      const childMatch = findNodeInTree(node.children, nodeId);
      if (childMatch !== null) {
        return childMatch;
      }
    }
  }
  return null;
}

function markSourcesSynced(
  nodes: readonly VaultExplorerNode[],
  targetNodeId?: string,
  forceBranchSync = false,
): readonly VaultExplorerNode[] {
  return nodes.map((node) => {
    const matchesTarget =
      forceBranchSync || targetNodeId === undefined || node.id === targetNodeId;
    const shouldRecover =
      matchesTarget &&
      (node.status === "missing" || node.status === "relocated");
    const nextChildren =
      node.children !== undefined
        ? markSourcesSynced(
            node.children,
            targetNodeId,
            forceBranchSync || node.id === targetNodeId,
          )
        : undefined;
    return {
      ...node,
      status: shouldRecover ? "synced" : node.status,
      ...(shouldRecover ? { previousPath: undefined } : {}),
      ...(node.id === targetNodeId && node.kind === "folder"
        ? { expanded: true }
        : {}),
      ...(nextChildren !== undefined ? { children: nextChildren } : {}),
    };
  });
}

function appendIngestedNodesToTree(
  nodes: readonly VaultExplorerNode[],
  vaultRootUri: string,
  files: readonly DroppedFileEntry[],
): {
  readonly nextNodes: readonly VaultExplorerNode[];
  readonly lastAddedId: string | null;
} {
  const cleanRoot = vaultRootUri.replace(/\/+$/, "");
  let nextNodes = [...nodes];
  let lastAddedId: string | null = null;

  for (let idx = 0; idx < files.length; idx += 1) {
    const entry = files[idx];
    if (entry === undefined) {
      continue;
    }
    const cleanName = entry.name.trim();
    if (cleanName.length === 0) {
      continue;
    }
    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const safeSlug = slug.length > 0 ? slug : `item-${idx}`;

    if (entry.isDirectory) {
      const folderId = `ingested-folder-${safeSlug}-${nextNodes.length + 1}`;
      const newFolder: VaultExplorerNode = {
        id: folderId,
        parentId: null,
        name: cleanName,
        path: entry.path ?? `${cleanRoot}/${cleanName}`,
        kind: "folder",
        status: "synced",
        sourceRefId: `linked-${safeSlug}`,
        expanded: true,
        children: [],
      };
      nextNodes = [...nextNodes, newFolder];
      lastAddedId = folderId;
      continue;
    }

    const kind = inferExplorerKindFromName(cleanName);
    const targetFolderId =
      kind === "media" ? "src-folder-media" : "src-folder-notes";
    const nodeId = `ingested-${kind}-${safeSlug}-${Date.now().toString(36)}-${idx}`;
    const newNode: VaultExplorerNode = {
      id: nodeId,
      parentId: targetFolderId,
      name: cleanName,
      path:
        entry.path ??
        `${cleanRoot}/${kind === "media" ? "media" : "notes"}/${cleanName}`,
      kind,
      status: "synced",
      sourceRefId: kind === "media" ? "visual-media" : "primary-notes",
      ...(entry.textContent !== undefined
        ? { documentText: entry.textContent }
        : {}),
      ...(kind === "media"
        ? { readerPageIndex: 0, readerAnchorId: DEMO_READER_ANCHORS[0]?.id }
        : {}),
    };
    lastAddedId = nodeId;

    const folderIndex = nextNodes.findIndex((n) => n.id === targetFolderId);
    if (folderIndex >= 0) {
      const folder = nextNodes[folderIndex]!;
      nextNodes[folderIndex] = {
        ...folder,
        expanded: true,
        children: [...(folder.children ?? []), newNode],
      };
    } else {
      nextNodes = [...nextNodes, { ...newNode, parentId: null }];
    }
  }

  return { nextNodes, lastAddedId };
}

function createInitialVaultData(
  vaultRootUri: string,
  docText: string,
): {
  readonly explorerSources: readonly VaultExplorerNode[];
  readonly evidenceCards: readonly EvidenceCard[];
  readonly groundedCardCount: number;
} {
  const explorerSources = createDemoExplorerSources(vaultRootUri);
  const evidenceCards = createDemoEvidenceCards(docText, vaultRootUri);
  return {
    explorerSources,
    evidenceCards,
    groundedCardCount: countGroundedEvidenceCards(evidenceCards),
  };
}

function translateKnownBanner(
  message: string | null,
  fromLocale: LocaleId,
  toLocale: LocaleId,
): string | null {
  if (message === null || fromLocale === toLocale) {
    return message;
  }
  const fromCatalog = WORKBENCH_I18N_DICTIONARY[fromLocale];
  const toCatalog = WORKBENCH_I18N_DICTIONARY[toLocale];
  for (const key of Object.keys(
    fromCatalog,
  ) as (keyof WorkbenchTranslationCatalog)[]) {
    if (fromCatalog[key] === message) {
      return toCatalog[key];
    }
  }
  return message;
}

function translateKnownTerminalBanner(
  message: string | null,
  fromLocale: LocaleId,
  toLocale: LocaleId,
): string | null {
  if (message === null || fromLocale === toLocale) {
    return message;
  }
  const fromCatalog = TERMINAL_I18N_DICTIONARY[fromLocale];
  const toCatalog = TERMINAL_I18N_DICTIONARY[toLocale];
  for (const key of Object.keys(
    fromCatalog,
  ) as (keyof TerminalTranslationCatalog)[]) {
    if (fromCatalog[key] === message) {
      return toCatalog[key];
    }
  }
  return message;
}

const MAX_PTY_OUTPUT_CHARS = 128_000;

function mapPtyErrorMessage(rawError: unknown, locale: LocaleId): string {
  const t = getTerminalTranslations(locale);
  const code =
    rawError !== null &&
    typeof rawError === "object" &&
    typeof (rawError as { readonly code?: unknown }).code === "string"
      ? (rawError as { readonly code: string }).code
      : "";
  const message =
    rawError instanceof Error
      ? rawError.message
      : typeof rawError === "string"
        ? rawError
        : "";

  if (
    code === "PTY_APPROVAL_REQUIRED" ||
    message.includes("PTY_APPROVAL_REQUIRED")
  ) {
    return t.errorApprovalRequired;
  }
  if (
    code === "PTY_CAPABILITY_DENIED" ||
    message.includes("PTY_CAPABILITY_DENIED")
  ) {
    return t.errorCapabilityDenied;
  }
  if (code === "PTY_UNAVAILABLE" || message.includes("PTY_UNAVAILABLE")) {
    return t.errorHostUnavailable;
  }
  if (code === "PTY_LIMIT_EXCEEDED" || message.includes("PTY_LIMIT_EXCEEDED")) {
    return t.errorLimitExceeded;
  }
  if (
    code === "PTY_SESSION_NOT_FOUND" ||
    message.includes("PTY_SESSION_NOT_FOUND")
  ) {
    return t.errorSessionNotFound;
  }
  return sanitizeUserErrorMessage(rawError, locale);
}

/**
 * Creates an isolated Zustand store instance for Kveria desktop UI and tests.
 * Zero-config first launch starts with `profile: null` and `activeVault: null`
 * until the user finishes onboarding.
 *
 * @param initial Initial overrides useful for testing or session restore.
 * @returns Zustand vanilla `StoreApi<WorkbenchState>` instance.
 */
export function createWorkbenchStore(
  initial: WorkbenchStoreOptions = {},
): StoreApi<WorkbenchState> {
  const isFirstLaunch = initial.isFirstLaunch ?? true;
  const locale = initial.locale ?? "en";
  const theme = initial.theme ?? "system";
  const profileDir =
    initial.profileDir ?? "$KVERIA_CONFIG_PATH/profiles/default";
  const activeDocumentText =
    initial.activeDocumentText ?? DEFAULT_WORKBENCH_DOCUMENT;
  const initialEvidenceCards = initial.evidenceCards ?? [];

  return createStore<WorkbenchState>((set, get) => ({
    isFirstLaunch,
    onboardingStep: "locale",
    locale,
    theme,
    profileDir,
    profile: isFirstLaunch ? null : createDefaultProfile({ locale, theme }),
    activeVault: null,
    activeTabId: initial.activeTabId ?? "notes",
    activeDocumentText,
    livePreviewEnabled: initial.livePreviewEnabled ?? true,
    cursorUtf8Offset: 0,
    activeCitationSpan: initial.activeCitationSpan ?? null,
    vimPreviewEnabled: false,
    lastVimError: null,
    agentTerminalOpen: initial.agentTerminalOpen ?? false,
    ptyCapabilityApproved: initial.ptyCapabilityApproved ?? false,
    ptySessions: initial.ptySessions ?? [],
    activePtySessionId: initial.ptySessions?.[0]?.sessionId ?? null,
    ptyNotice: null,
    ptyError: null,
    groundedCardCount:
      initial.groundedCardCount ??
      countGroundedEvidenceCards(initialEvidenceCards),
    readerPages: initial.readerPages ?? DEMO_READER_PAGES,
    readerAnchors: initial.readerAnchors ?? DEMO_READER_ANCHORS,
    readerBookmarks: [],
    readerCurrentPage: 0,
    readerZoomPercent: 100,
    readerDirection: initial.readerDirection ?? "rtl",
    readerTwoPageSpread: false,
    activeVisualAnchorId:
      (initial.readerAnchors ?? DEMO_READER_ANCHORS)[0]?.id ?? null,
    readerErrorMessage: null,
    explorerSources: initial.explorerSources ?? [],
    explorerSearchQuery: "",
    activeExplorerNodeId: null,
    evidenceCards: initialEvidenceCards,
    evidenceFilter: "all",
    recoveryNotice: null,
    recoveryError: null,
    settingsOpen: initial.settingsOpen ?? false,
    privacyCostSettings:
      initial.privacyCostSettings ?? DEFAULT_PRIVACY_COST_SETTINGS,
    installedPlugins: initial.installedPlugins ?? DEMO_INSTALLED_PLUGINS,
    pluginNotice: null,
    pluginError: null,

    selectLocale: (nextLocale) => {
      const state = get();
      set({
        locale: nextLocale,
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
    },

    selectTheme: (nextTheme) => {
      set({ theme: nextTheme });
    },

    setOnboardingStep: (step) => {
      set({ onboardingStep: step });
    },

    completeOnboarding: ({ createQuickstart, vaultRootUri }) => {
      const state = get();
      const profile = createDefaultProfile({
        locale: state.locale,
        theme: state.theme,
      });
      const resolvedRootUri = vaultRootUri ?? "$KVERIA_VAULT_PATH/quickstart";
      const activeVault = createQuickstart
        ? createQuickstartVaultManifest("Quickstart Vault", resolvedRootUri)
        : null;
      const seeded = createQuickstart
        ? createInitialVaultData(resolvedRootUri, state.activeDocumentText)
        : null;
      set({
        isFirstLaunch: false,
        onboardingStep: "finish",
        profile,
        activeVault,
        ...(seeded !== null
          ? {
              explorerSources:
                initial.explorerSources ?? seeded.explorerSources,
              evidenceCards: initial.evidenceCards ?? seeded.evidenceCards,
              groundedCardCount:
                initial.groundedCardCount ?? seeded.groundedCardCount,
            }
          : {}),
      });
    },

    setActiveTab: (tab) => {
      set({ activeTabId: tab });
    },

    setActiveDocumentText: (text) => {
      set({ activeDocumentText: text });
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

    openQuickstartVault: (vaultRootUri) => {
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
      });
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
      return true;
    },

    setVimPreviewEnabled: (enabled) => {
      set({
        vimPreviewEnabled: enabled,
        lastVimError: null,
      });
    },

    toggleAgentTerminal: () => {
      set((prev) => ({ agentTerminalOpen: !prev.agentTerminalOpen }));
    },

    setPtyCapabilityApproved: (approved) => {
      set({
        ptyCapabilityApproved: approved,
        ptyError: null,
      });
      const bridge = getKveriaBridge();
      if (bridge?.setPtyApproval !== undefined) {
        void bridge.setPtyApproval({ approved }).catch((err: unknown) => {
          set({ ptyError: mapPtyErrorMessage(err, get().locale) });
        });
      }
    },

    openPtySession: async (input = {}) => {
      const state = get();
      const t = getTerminalTranslations(state.locale);
      if (!state.ptyCapabilityApproved) {
        set({
          ptyNotice: null,
          ptyError: t.errorApprovalRequired,
        });
        return null;
      }

      const bridge = getKveriaBridge();
      if (bridge?.openPty === undefined) {
        set({
          ptyNotice: null,
          ptyError: t.errorHostUnavailable,
        });
        return null;
      }

      if (bridge.setPtyApproval !== undefined) {
        await bridge.setPtyApproval({ approved: true });
      }

      const command = input.command?.trim() || "sh";
      const title = input.title?.trim() || command;
      try {
        const opened = await bridge.openPty({
          command,
          ...(input.args !== undefined ? { args: input.args } : {}),
          ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
          ...(input.cols !== undefined ? { cols: input.cols } : {}),
          ...(input.rows !== undefined ? { rows: input.rows } : {}),
          title,
        });
        const record: PtySessionRecord = {
          sessionId: opened.sessionId,
          title,
          command: opened.command,
          cwd: opened.cwd,
          cols: opened.cols,
          rows: opened.rows,
          status: "active",
          outputBuffer: "",
          pid: opened.pid,
        };
        set((prev) => ({
          ptySessions: [...prev.ptySessions, record],
          activePtySessionId: record.sessionId,
          ptyNotice: null,
          ptyError: null,
        }));
        return record;
      } catch (err: unknown) {
        set({
          ptyNotice: null,
          ptyError: mapPtyErrorMessage(err, get().locale),
        });
        return null;
      }
    },

    selectPtySession: (sessionId) => {
      const state = get();
      if (state.ptySessions.some((item) => item.sessionId === sessionId)) {
        set({ activePtySessionId: sessionId });
      }
    },

    writePtySession: async (sessionId, data) => {
      const state = get();
      const session = state.ptySessions.find(
        (item) => item.sessionId === sessionId,
      );
      if (session === undefined || session.status !== "active") {
        set({
          ptyError: getTerminalTranslations(state.locale).errorSessionNotFound,
        });
        return;
      }
      const bridge = getKveriaBridge();
      if (bridge?.writePty === undefined) {
        return;
      }
      try {
        await bridge.writePty({ sessionId, data });
      } catch (err: unknown) {
        set({ ptyError: mapPtyErrorMessage(err, get().locale) });
      }
    },

    resizePtySession: async (sessionId, cols, rows) => {
      set((prev) => ({
        ptySessions: prev.ptySessions.map((item) =>
          item.sessionId === sessionId ? { ...item, cols, rows } : item,
        ),
      }));
      const bridge = getKveriaBridge();
      if (bridge?.resizePty === undefined) {
        return;
      }
      try {
        await bridge.resizePty({ sessionId, cols, rows });
      } catch (err: unknown) {
        set({ ptyError: mapPtyErrorMessage(err, get().locale) });
      }
    },

    closePtySession: async (sessionId) => {
      const bridge = getKveriaBridge();
      if (bridge?.closePty !== undefined) {
        try {
          await bridge.closePty({ sessionId });
        } catch (err: unknown) {
          set({ ptyError: mapPtyErrorMessage(err, get().locale) });
        }
      }
      set((prev) => {
        const remaining = prev.ptySessions.filter(
          (item) => item.sessionId !== sessionId,
        );
        const nextActiveId =
          prev.activePtySessionId === sessionId
            ? (remaining[remaining.length - 1]?.sessionId ?? null)
            : prev.activePtySessionId;
        return {
          ptySessions: remaining,
          activePtySessionId: nextActiveId,
        };
      });
    },

    appendPtySessionOutput: (sessionId, chunk) => {
      if (chunk.length === 0) {
        return;
      }
      set((prev) => ({
        ptySessions: prev.ptySessions.map((item) => {
          if (item.sessionId !== sessionId) {
            return item;
          }
          const combined = `${item.outputBuffer}${chunk}`;
          const bounded =
            combined.length > MAX_PTY_OUTPUT_CHARS
              ? combined.slice(combined.length - MAX_PTY_OUTPUT_CHARS)
              : combined;
          return { ...item, outputBuffer: bounded };
        }),
      }));
    },

    markPtySessionExited: (sessionId, exitCode, signal) => {
      set((prev) => ({
        ptySessions: prev.ptySessions.map((item) =>
          item.sessionId === sessionId
            ? {
                ...item,
                status: "exited",
                exitCode,
                ...(signal !== undefined ? { signal } : {}),
              }
            : item,
        ),
      }));
    },

    clearPtySessionOutput: (sessionId) => {
      set((prev) => ({
        ptySessions: prev.ptySessions.map((item) =>
          item.sessionId === sessionId ? { ...item, outputBuffer: "" } : item,
        ),
      }));
    },

    dismissPtyBanner: () => {
      set({ ptyNotice: null, ptyError: null });
    },

    setReaderCurrentPage: (pageIndex) => {
      const state = get();
      const maxIndex = Math.max(0, state.readerPages.length - 1);
      const safePage = Number.isFinite(pageIndex)
        ? Math.max(0, Math.min(maxIndex, Math.trunc(pageIndex)))
        : 0;
      set({ readerCurrentPage: safePage });
    },

    setReaderZoomPercent: (zoomPercent) => {
      set({ readerZoomPercent: clampZoomPercent(zoomPercent) });
    },

    setReaderDirection: (direction) => {
      set({ readerDirection: direction });
    },

    setReaderTwoPageSpread: (twoPageSpread) => {
      set({ readerTwoPageSpread: twoPageSpread });
    },

    setActiveVisualAnchorId: (anchorId) => {
      const state = get();
      const target =
        anchorId === null
          ? null
          : (state.readerAnchors.find((item) => item.id === anchorId) ?? null);
      set({
        activeVisualAnchorId: anchorId,
        ...(target !== null ? { readerCurrentPage: target.pageIndex } : {}),
      });
    },

    addVisualBookmark: (bookmark) => {
      const state = get();
      const pageIndex =
        bookmark?.pageIndex !== undefined
          ? Math.max(
              0,
              Math.min(
                Math.max(0, state.readerPages.length - 1),
                Math.trunc(bookmark.pageIndex),
              ),
            )
          : state.readerCurrentPage;
      const pageItem = state.readerPages[pageIndex];
      const activeAnchor =
        state.activeVisualAnchorId !== null
          ? (state.readerAnchors.find(
              (a) => a.id === state.activeVisualAnchorId,
            ) ?? null)
          : null;
      const uniqueSuffix =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const nextBookmark: VisualBookmark = {
        id: bookmark?.id ?? `bm-${pageIndex}-${uniqueSuffix}`,
        pageIndex,
        label:
          bookmark?.label ??
          `Page ${pageIndex + 1}${pageItem ? ` — ${pageItem.label}` : ""}`,
        createdAt: bookmark?.createdAt ?? new Date().toISOString(),
        ...(bookmark?.bbox !== undefined
          ? { bbox: bookmark.bbox }
          : activeAnchor !== null && activeAnchor.pageIndex === pageIndex
            ? { bbox: activeAnchor.bbox }
            : {}),
      };
      set({ readerBookmarks: [...state.readerBookmarks, nextBookmark] });
      return nextBookmark;
    },

    removeVisualBookmark: (bookmarkId) => {
      set((prev) => ({
        readerBookmarks: prev.readerBookmarks.filter(
          (item) => item.id !== bookmarkId,
        ),
      }));
    },

    jumpToVisualBookmark: (bookmarkId) => {
      const state = get();
      const found = state.readerBookmarks.find(
        (item) => item.id === bookmarkId,
      );
      if (found === undefined) {
        return;
      }
      const maxIndex = Math.max(0, state.readerPages.length - 1);
      set({
        readerCurrentPage: Math.max(0, Math.min(maxIndex, found.pageIndex)),
      });
    },

    loadReaderDocument: (pages, options = {}) => {
      const anchors = options.anchors ?? [];
      set((prev) => ({
        readerPages: pages,
        readerAnchors: anchors,
        readerCurrentPage: 0,
        readerDirection: options.readingDirection ?? prev.readerDirection,
        activeVisualAnchorId: anchors[0]?.id ?? null,
        readerErrorMessage: options.errorMessage ?? null,
      }));
    },

    toggleExplorerFolder: (folderId) => {
      set((prev) => ({
        explorerSources: toggleFolderInTree(prev.explorerSources, folderId),
      }));
    },

    setExplorerSearchQuery: (query) => {
      set({ explorerSearchQuery: query });
    },

    selectExplorerNode: (nodeId) => {
      const state = get();
      const target = findNodeInTree(state.explorerSources, nodeId);
      if (target === null) {
        return;
      }
      if (target.kind === "folder") {
        set({
          activeExplorerNodeId: nodeId,
          explorerSources: toggleFolderInTree(state.explorerSources, nodeId),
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
        set({
          activeExplorerNodeId: nodeId,
          activeTabId: "reader",
          activeVisualAnchorId: anchorId,
          readerCurrentPage: Math.max(0, Math.min(maxPage, targetPage)),
        });
        return;
      }
      set({
        activeExplorerNodeId: nodeId,
        activeTabId: "notes",
        ...(target.documentText !== undefined
          ? { activeDocumentText: target.documentText }
          : {}),
      });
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
      set({
        explorerSources: nextNodes,
        ...(lastAddedId !== null ? { activeExplorerNodeId: lastAddedId } : {}),
      });
    },

    setEvidenceFilter: (filter) => {
      set({ evidenceFilter: filter });
    },

    jumpToEvidenceCard: (cardId) => {
      const state = get();
      const card = state.evidenceCards.find((item) => item.id === cardId);
      if (card === undefined) {
        return;
      }
      if (card.targetKind === "visual") {
        const anchorId =
          card.visualAnchorId ?? state.readerAnchors[0]?.id ?? null;
        state.setActiveVisualAnchorId(anchorId);
        set({
          activeTabId: "reader",
          ...(card.pageIndex !== undefined && anchorId === null
            ? { readerCurrentPage: card.pageIndex }
            : {}),
        });
        return;
      }

      if (card.k5Span !== undefined) {
        const verification = verifyK5CitationSpan(
          state.activeDocumentText,
          card.k5Span,
        );
        if (!verification.valid) {
          const nextCards = state.evidenceCards.map((item) =>
            item.id === card.id
              ? {
                  ...item,
                  status: "stale" as const,
                  verificationReason: verification.reason,
                }
              : item,
          );
          set({
            evidenceCards: nextCards,
            groundedCardCount: countGroundedEvidenceCards(nextCards),
            activeCitationSpan: card.k5Span,
            activeTabId: "notes",
          });
          return;
        }
        set({
          activeCitationSpan: card.k5Span,
          activeTabId: "notes",
        });
        return;
      }

      set({ activeTabId: "notes" });
    },

    runRecoveryAction: (action, options = {}) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      const bridge = getKveriaBridge();

      if (action === "rebuild-cache") {
        set({
          recoveryNotice: t.recoveryCacheRebuilt,
          recoveryError: null,
        });
        return Promise.resolve();
      }

      if (action === "locate-moved-folder") {
        const prevSources = state.explorerSources;
        const prevCards = state.evidenceCards;
        const prevCount = state.groundedCardCount;
        const targetNode =
          options.sourceNodeId !== undefined
            ? findNodeInTree(state.explorerSources, options.sourceNodeId)
            : null;
        const nextSources = markSourcesSynced(
          state.explorerSources,
          options.sourceNodeId,
        );
        const nextCards = state.evidenceCards.map((card) =>
          card.status === "relocated"
            ? {
                ...card,
                status: "grounded" as const,
                previousPath: undefined,
              }
            : card,
        );
        set({
          explorerSources: nextSources,
          evidenceCards: nextCards,
          groundedCardCount: countGroundedEvidenceCards(nextCards),
          recoveryNotice: t.recoveryLocateSuccess,
          recoveryError: null,
        });

        if (
          bridge?.relocateVaultSource !== undefined &&
          state.activeVault !== null
        ) {
          const sourceRefId =
            targetNode?.sourceRefId ??
            state.activeVault.sources[0]?.id ??
            "primary-notes";
          const nextRootUri =
            options.nextRootUri ??
            targetNode?.path ??
            state.activeVault.sources[0]?.rootUri ??
            "$KVERIA_VAULT_PATH/quickstart";
          return bridge
            .relocateVaultSource({
              vaultIdOrPath: state.activeVault.id,
              sourceRefId,
              nextRootUri,
            })
            .then(
              () => undefined,
              (err: unknown) => {
                set({
                  explorerSources: prevSources,
                  evidenceCards: prevCards,
                  groundedCardCount: prevCount,
                  recoveryNotice: null,
                  recoveryError: sanitizeUserErrorMessage(err, get().locale),
                });
              },
            );
        }
        return Promise.resolve();
      }

      let hasStale = false;
      const verifiedCards: EvidenceCard[] = state.evidenceCards.map((card) => {
        if (card.targetKind !== "note" || card.k5Span === undefined) {
          return card;
        }
        const check = verifyK5CitationSpan(
          state.activeDocumentText,
          card.k5Span,
        );
        if (check.valid) {
          if (card.status === "relocated") {
            return card;
          }
          return {
            ...card,
            status: "grounded",
            verificationReason: undefined,
          };
        }
        hasStale = true;
        return {
          ...card,
          status: "stale",
          verificationReason: check.reason,
        };
      });

      set({
        evidenceCards: verifiedCards,
        groundedCardCount: countGroundedEvidenceCards(verifiedCards),
        recoveryNotice: hasStale
          ? t.recoveryCitationsStaleDetected
          : t.recoveryCitationsVerifiedOk,
        recoveryError: null,
      });

      if (bridge?.runDoctor !== undefined && state.activeVault !== null) {
        return bridge
          .runDoctor({
            vaultId: state.activeVault.id,
            checkHorizons: true,
            checkCharCutoffs: true,
          })
          .then(
            () => undefined,
            (err: unknown) => {
              set({
                recoveryNotice: null,
                recoveryError: sanitizeUserErrorMessage(err, get().locale),
              });
            },
          );
      }
      return Promise.resolve();
    },

    dismissRecoveryBanner: () => {
      set({ recoveryNotice: null, recoveryError: null });
    },

    setSettingsOpen: (open) => {
      set({ settingsOpen: open });
    },

    updatePrivacyCostSettings: (patch) => {
      set((prev) => ({
        privacyCostSettings: {
          ...prev.privacyCostSettings,
          ...patch,
        },
      }));
    },

    togglePluginEnabled: (pluginId) => {
      set((prev) => ({
        installedPlugins: prev.installedPlugins.map((plugin) => {
          if (plugin.id !== pluginId) {
            return plugin;
          }
          const nextEnabled = !plugin.enabled;
          return {
            ...plugin,
            enabled: nextEnabled,
            faultStatus: nextEnabled ? "healthy" : "disabled",
          };
        }),
      }));
    },

    importLocalKvpkgPlugin: (bundlePathOrName) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      const trimmed = bundlePathOrName.trim();
      const hasTraversal = trimmed.split(/[\\/]+/).includes("..");
      if (
        trimmed.length === 0 ||
        hasTraversal ||
        !trimmed.toLowerCase().endsWith(".kvpkg")
      ) {
        set({
          pluginNotice: null,
          pluginError: sanitizeUserErrorMessage(
            "PLUGIN_BUNDLE_INVALID",
            state.locale,
          ),
        });
        return Promise.resolve(false);
      }

      const basename = trimmed.split(/[\\/]/).pop() ?? trimmed;
      const slug = basename
        .replace(/\.kvpkg$/i, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const pluginId = `local-${slug.length > 0 ? slug : "kvpkg-plugin"}`;
      const digest = computeUtf8Sha256Hex(trimmed);
      const entry: InstalledPluginEntry = {
        id: pluginId,
        name: basename.replace(/\.kvpkg$/i, ""),
        version: "0.1.0",
        runtime: "worker",
        license: "MIT",
        sha256: digest,
        capabilities: ["reader.archive", "fs.read.vault"],
        faultStatus: "healthy",
        enabled: true,
        sourceBundleName: basename,
      };

      const prevPlugins = state.installedPlugins;
      const deduped = prevPlugins.filter((p) => p.id !== pluginId);
      set({
        installedPlugins: [...deduped, entry],
        pluginNotice: t.settingsImportKvpkgSuccess,
        pluginError: null,
      });

      const bridge = getKveriaBridge();
      if (bridge?.installLocalPlugin !== undefined) {
        return bridge
          .installLocalPlugin({
            bundlePath: trimmed,
            expectedBundleSha256: digest,
          })
          .then(
            () => true,
            (err: unknown) => {
              set({
                installedPlugins: prevPlugins,
                pluginNotice: null,
                pluginError: sanitizeUserErrorMessage(err, get().locale),
              });
              return false;
            },
          );
      }
      return Promise.resolve(true);
    },

    dismissPluginBanner: () => {
      set({ pluginNotice: null, pluginError: null });
    },
  }));
}

/** Shared singleton store used by the browser/Electron renderer entry point. */
export const workbenchStore = createWorkbenchStore();

/** React hook selecting slices from a `StoreApi<WorkbenchState>`. */
export function useWorkbenchSlice<T>(
  store: StoreApi<WorkbenchState>,
  selector: (state: WorkbenchState) => T,
): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()),
  );
}
