import { useSyncExternalStore } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import {
  DEFAULT_PROFILE_APPEARANCE,
  DEFAULT_PROFILE_EDITOR_BEHAVIOR,
  createDefaultProfile,
  createQuickstartVaultManifest,
  detectKeybindingConflicts,
  normalizeProfileConfig,
  resolveKeybindings,
  verifyVimActivationCommand,
  type LocaleId,
  type ProfileAppearanceConfig,
  type ProfileConfig,
  type ProfileEditorBehaviorConfig,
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
import {
  getKveriaBridge,
  type DroppedFileEntry,
  type EvidenceCard,
  type EvidenceFilter,
  type GpuStatusSummary,
  type InstalledPluginEntry,
  type KveriaRendererBridge,
  type PrivacyCostSettings,
  type RecoveryActionId,
  type SettingsSectionId,
  type VaultExplorerNode,
} from "./workbench/types.ts";
import { inferExplorerKindFromName } from "./workbench/VaultExplorer.tsx";

export { DEFAULT_WORKBENCH_DOCUMENT } from "./workbench/demo-data.ts";

/** Four explicit steps of zero-config first-launch onboarding. */
export type OnboardingStep = "locale" | "theme" | "vault-tour" | "finish";

/** Top-level workspace tabs rendered inside the Kveria workbench shell. */
export type WorkbenchTabId = "notes" | "reader" | "evidence" | "agents";

/** Mode for Command Palette `<dialog>` (`"commands"` vs `"quick-open"`). */
export type CommandPaletteMode = "commands" | "quick-open";

/** Complete UI and workspace state managed by Zustand. */
export interface WorkbenchState {
  readonly isFirstLaunch: boolean;
  readonly hydrated: boolean;
  readonly onboardingStep: OnboardingStep;
  readonly onboardingSelectedVaultDir: string | null;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly appearance: ProfileAppearanceConfig;
  readonly editorBehavior: ProfileEditorBehaviorConfig;
  readonly keymapOverrides: Readonly<Record<string, string>>;
  readonly hardwareAcceleration: boolean;
  readonly hardwareAccelerationRestartRequired: boolean;
  readonly gpuStatus: GpuStatusSummary | null;
  readonly profileDir: string;
  readonly profile: ProfileConfig | null;
  readonly activeVault: VaultManifest | null;
  readonly activeTabId: WorkbenchTabId;
  readonly activeDocumentText: string;
  readonly lastSavedDocumentText: string;
  readonly activeNotePath: string | null;
  readonly noteDirty: boolean;
  readonly savingNote: boolean;
  readonly noteSaveNotice: string | null;
  readonly livePreviewEnabled: boolean;
  readonly cursorUtf8Offset: number;
  readonly activeCitationSpan: K5CitationSpan | null;
  readonly vimPreviewEnabled: boolean;
  readonly lastVimError: string | null;
  readonly sidebarOpen: boolean;
  readonly inspectorOpen: boolean;
  readonly commandPaletteOpen: boolean;
  readonly commandPaletteMode: CommandPaletteMode;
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
  readonly settingsSection: SettingsSectionId;
  readonly privacyCostSettings: PrivacyCostSettings;
  readonly installedPlugins: readonly InstalledPluginEntry[];
  readonly pluginNotice: string | null;
  readonly pluginError: string | null;
  hydrateFromBridge: () => Promise<void>;
  selectLocale: (locale: LocaleId) => void;
  selectTheme: (theme: ThemeMode) => void;
  updateAppearance: (patch: Partial<ProfileAppearanceConfig>) => void;
  updateEditorBehavior: (patch: Partial<ProfileEditorBehaviorConfig>) => void;
  updateKeymapOverrides: (
    overrides: Readonly<Record<string, string>>,
  ) => Promise<boolean>;
  setHardwareAcceleration: (enabled: boolean) => Promise<void>;
  setOnboardingStep: (step: OnboardingStep) => void;
  setOnboardingSelectedVaultDir: (dir: string | null) => void;
  browseOnboardingVaultFolder: () => Promise<string | null>;
  completeOnboarding: (options: {
    readonly createQuickstart: boolean;
    readonly vaultRootUri?: string;
  }) => void;
  setActiveTab: (tab: WorkbenchTabId) => void;
  setActiveDocumentText: (text: string) => void;
  saveActiveNote: () => Promise<boolean>;
  setLivePreviewEnabled: (enabled: boolean) => void;
  toggleLivePreview: () => void;
  setCursorUtf8Offset: (offset: number) => void;
  setActiveCitationSpan: (span: K5CitationSpan | null) => void;
  openQuickstartVault: (vaultRootUri?: string) => void;
  openQuickstartVaultAsync: (vaultRootUri?: string) => Promise<boolean>;
  openVaultFromDisk: (vaultIdOrPath?: string) => Promise<boolean>;
  openFolderAsVault: (folderPath?: string) => Promise<boolean>;
  createNewVault: (name: string, rootPath?: string) => Promise<boolean>;
  createNewNote: (
    fileName: string,
    parentDir?: string,
    sourceRefId?: string,
  ) => Promise<boolean>;
  createNewFolder: (
    folderName: string,
    parentDir?: string,
    sourceRefId?: string,
  ) => Promise<boolean>;
  enableVimPreviewWithCommand: (command: string) => boolean;
  setVimPreviewEnabled: (enabled: boolean) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  toggleInspector: () => void;
  setInspectorOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean, mode?: CommandPaletteMode) => void;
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
  setSettingsOpen: (open: boolean, section?: SettingsSectionId) => void;
  setSettingsSection: (section: SettingsSectionId) => void;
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
  readonly appearance?: ProfileAppearanceConfig;
  readonly editorBehavior?: ProfileEditorBehaviorConfig;
  readonly keymapOverrides?: Readonly<Record<string, string>>;
  readonly hardwareAcceleration?: boolean;
  readonly gpuStatus?: GpuStatusSummary | null;
  readonly profileDir?: string;
  readonly groundedCardCount?: number;
  readonly activeDocumentText?: string;
  readonly livePreviewEnabled?: boolean;
  readonly activeCitationSpan?: K5CitationSpan | null;
  readonly activeTabId?: WorkbenchTabId;
  readonly sidebarOpen?: boolean;
  readonly inspectorOpen?: boolean;
  readonly readerPages?: readonly ReaderPageItem[];
  readonly readerAnchors?: readonly ReaderVisualAnchor[];
  readonly readerDirection?: ReadingDirection;
  readonly explorerSources?: readonly VaultExplorerNode[];
  readonly evidenceCards?: readonly EvidenceCard[];
  readonly settingsOpen?: boolean;
  readonly settingsSection?: SettingsSectionId;
  readonly agentTerminalOpen?: boolean;
  readonly ptyCapabilityApproved?: boolean;
  readonly ptySessions?: readonly PtySessionRecord[];
  readonly privacyCostSettings?: PrivacyCostSettings;
  readonly installedPlugins?: readonly InstalledPluginEntry[];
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

function findFirstNoteInTree(
  nodes: readonly VaultExplorerNode[],
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.kind === "note") {
      return node;
    }
    if (node.children !== undefined) {
      const match = findFirstNoteInTree(node.children);
      if (match !== null) {
        return match;
      }
    }
  }
  return null;
}

function findNodeByPathInTree(
  nodes: readonly VaultExplorerNode[],
  filePath: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.path === filePath) {
      return node;
    }
    if (node.children !== undefined) {
      const match = findNodeByPathInTree(node.children, filePath);
      if (match !== null) {
        return match;
      }
    }
  }
  return null;
}

function updateNodeTextInTree(
  nodes: readonly VaultExplorerNode[],
  nodeId: string,
  documentText: string,
): readonly VaultExplorerNode[] {
  return nodes.map((node) => {
    const nextChildren =
      node.children !== undefined
        ? updateNodeTextInTree(node.children, nodeId, documentText)
        : undefined;
    if (node.id === nodeId) {
      return {
        ...node,
        documentText,
        ...(nextChildren !== undefined ? { children: nextChildren } : {}),
      };
    }
    return nextChildren !== undefined
      ? { ...node, children: nextChildren }
      : node;
  });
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

function normalizeNoteNameInput(rawName: string): string {
  const trimmed = rawName.trim().split(/[\\/]/).pop()?.trim() ?? "";
  if (trimmed.length === 0) {
    return "untitled.md";
  }
  if (/\.(md|markdown|txt)$/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}.md`;
}

function persistProfilePatchSafely(
  patch: Parameters<NonNullable<KveriaRendererBridge["updateProfile"]>>[0],
): void {
  const bridge = getKveriaBridge();
  if (bridge?.updateProfile === undefined) {
    return;
  }
  void bridge.updateProfile(patch).catch(() => undefined);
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
  const appearance = initial.appearance ?? { ...DEFAULT_PROFILE_APPEARANCE };
  const editorBehavior = initial.editorBehavior ?? {
    ...DEFAULT_PROFILE_EDITOR_BEHAVIOR,
  };
  const keymapOverrides = initial.keymapOverrides ?? {};
  const hardwareAcceleration = initial.hardwareAcceleration ?? true;
  const profileDir =
    initial.profileDir ?? "$KVERIA_CONFIG_PATH/profiles/default";
  const activeDocumentText =
    initial.activeDocumentText ?? DEFAULT_WORKBENCH_DOCUMENT;
  const initialEvidenceCards = initial.evidenceCards ?? [];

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
        nextPath = readRes.filePath;
      } catch {
        nextDoc = targetNode.documentText;
      }
    } else if (targetNode?.documentText !== undefined) {
      nextDoc = targetNode.documentText;
    }

    set({
      explorerSources: scanned.nodes,
      ...(targetNode !== null ? { activeExplorerNodeId: targetNode.id } : {}),
      ...(nextPath !== null ? { activeNotePath: nextPath } : {}),
      ...(nextDoc !== undefined
        ? {
            activeDocumentText: nextDoc,
            lastSavedDocumentText: nextDoc,
            noteDirty: false,
          }
        : {}),
    });
  };

  let set!: StoreApi<WorkbenchState>["setState"];
  let get!: StoreApi<WorkbenchState>["getState"];

  return createStore<WorkbenchState>((setFn, getFn) => {
    set = setFn;
    get = getFn;

    return {
      isFirstLaunch,
      hydrated: false,
      onboardingStep: "locale",
      onboardingSelectedVaultDir: null,
      locale,
      theme,
      appearance,
      editorBehavior,
      keymapOverrides,
      hardwareAcceleration,
      hardwareAccelerationRestartRequired: false,
      gpuStatus: initial.gpuStatus ?? null,
      profileDir,
      profile: isFirstLaunch ? null : createDefaultProfile({ locale, theme }),
      activeVault: null,
      activeTabId: initial.activeTabId ?? "notes",
      activeDocumentText,
      lastSavedDocumentText: activeDocumentText,
      activeNotePath: null,
      noteDirty: false,
      savingNote: false,
      noteSaveNotice: null,
      livePreviewEnabled: initial.livePreviewEnabled ?? true,
      cursorUtf8Offset: 0,
      activeCitationSpan: initial.activeCitationSpan ?? null,
      vimPreviewEnabled: false,
      lastVimError: null,
      sidebarOpen: initial.sidebarOpen ?? true,
      inspectorOpen: initial.inspectorOpen ?? true,
      commandPaletteOpen: false,
      commandPaletteMode: "commands",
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
      settingsSection: initial.settingsSection ?? "appearance",
      privacyCostSettings:
        initial.privacyCostSettings ?? DEFAULT_PRIVACY_COST_SETTINGS,
      installedPlugins: initial.installedPlugins ?? DEMO_INSTALLED_PLUGINS,
      pluginNotice: null,
      pluginError: null,

      hydrateFromBridge: async () => {
        const bridge = getKveriaBridge();
        if (bridge === undefined) {
          set({ hydrated: true });
          return;
        }
        try {
          if (bridge.getGpuStatus !== undefined) {
            try {
              const gpu = await bridge.getGpuStatus();
              set({ gpuStatus: gpu });
            } catch {
              // Ignore GPU status failure in headless browser stubs.
            }
          }
          if (bridge.getProfile === undefined) {
            set({ hydrated: true });
            return;
          }
          const profileResult = await bridge.getProfile();
          if (profileResult.isFirstLaunch || profileResult.profile === null) {
            set({
              isFirstLaunch: true,
              hydrated: true,
              profileDir: `${profileResult.paths.profilesDir}/default`,
            });
            return;
          }
          const normalized = normalizeProfileConfig(profileResult.profile);
          const nextAppearance = normalized.appearance ?? {
            ...DEFAULT_PROFILE_APPEARANCE,
          };
          const nextEditorBehavior = normalized.editorBehavior ?? {
            ...DEFAULT_PROFILE_EDITOR_BEHAVIOR,
          };
          const activeVault = profileResult.activeVault?.manifest ?? null;
          set((prev) => ({
            isFirstLaunch: false,
            hydrated: true,
            profile: normalized,
            profileDir: `${profileResult.paths.profilesDir}/${normalized.id}`,
            locale: normalized.locale,
            theme: normalized.theme,
            appearance: nextAppearance,
            editorBehavior: nextEditorBehavior,
            livePreviewEnabled: nextEditorBehavior.defaultViewMode !== "source",
            keymapOverrides: normalized.keymapOverrides,
            vimPreviewEnabled: normalized.vimPreviewEnabled,
            hardwareAcceleration: normalized.hardwareAcceleration ?? true,
            privacyCostSettings: {
              ...prev.privacyCostSettings,
              airGapped: normalized.airGapped ?? false,
            },
            activeVault,
          }));

          if (activeVault !== null) {
            if (bridge.scanVaultTree !== undefined) {
              await syncVaultTreeFromBridge(bridge, activeVault.id);
            } else {
              const rootUri =
                activeVault.sources[0]?.rootUri ??
                "$KVERIA_VAULT_PATH/quickstart";
              const seeded = createInitialVaultData(
                rootUri,
                get().activeDocumentText,
              );
              set({
                explorerSources: seeded.explorerSources,
                evidenceCards: seeded.evidenceCards,
                groundedCardCount: seeded.groundedCardCount,
              });
            }
          }
        } catch {
          set({ hydrated: true });
        }
      },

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
        set({
          theme: nextTheme,
          ...(state.profile !== null
            ? { profile: { ...state.profile, theme: nextTheme } }
            : {}),
        });
        if (state.profile !== null) {
          persistProfilePatchSafely({ theme: nextTheme });
        }
      },

      updateAppearance: (patch) => {
        const state = get();
        const nextAppearance: ProfileAppearanceConfig = {
          ...state.appearance,
          ...patch,
        };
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

      updateKeymapOverrides: async (overrides) => {
        const state = get();
        const resolved = resolveKeybindings(overrides);
        const conflicts = detectKeybindingConflicts(resolved);
        set({
          keymapOverrides: overrides,
          ...(state.profile !== null
            ? { profile: { ...state.profile, keymapOverrides: overrides } }
            : {}),
        });
        if (conflicts.length > 0) {
          return false;
        }
        const bridge = getKveriaBridge();
        if (bridge?.updateProfile !== undefined && state.profile !== null) {
          try {
            await bridge.updateProfile({ keymapOverrides: overrides });
          } catch {
            return false;
          }
        }
        return true;
      },

      setHardwareAcceleration: async (enabled) => {
        const state = get();
        set({
          hardwareAcceleration: enabled,
          hardwareAccelerationRestartRequired: true,
          ...(state.profile !== null
            ? { profile: { ...state.profile, hardwareAcceleration: enabled } }
            : {}),
        });
        const bridge = getKveriaBridge();
        if (bridge?.updateProfile !== undefined && state.profile !== null) {
          try {
            await bridge.updateProfile({ hardwareAcceleration: enabled });
          } catch {
            // Preserve local toggle state cleanly.
          }
        }
      },

      setOnboardingStep: (step) => {
        set({ onboardingStep: step });
      },

      setOnboardingSelectedVaultDir: (dir) => {
        set({ onboardingSelectedVaultDir: dir });
      },

      browseOnboardingVaultFolder: async () => {
        const bridge = getKveriaBridge();
        if (bridge?.openDialogPath === undefined) {
          return null;
        }
        try {
          const picked = await bridge.openDialogPath({ mode: "open-folder" });
          if (picked.canceled || picked.filePaths.length === 0) {
            return null;
          }
          const chosen = picked.filePaths[0] ?? null;
          if (chosen !== null) {
            set({ onboardingSelectedVaultDir: chosen });
          }
          return chosen;
        } catch {
          return null;
        }
      },

      completeOnboarding: ({ createQuickstart, vaultRootUri }) => {
        const state = get();
        const profile = createDefaultProfile({
          locale: state.locale,
          theme: state.theme,
        });
        const chosenRoot =
          vaultRootUri ??
          state.onboardingSelectedVaultDir ??
          "$KVERIA_VAULT_PATH/quickstart";
        const activeVault = createQuickstart
          ? createQuickstartVaultManifest("Quickstart Vault", chosenRoot)
          : null;
        const seeded = createQuickstart
          ? createInitialVaultData(chosenRoot, state.activeDocumentText)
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

        const bridge = getKveriaBridge();
        if (bridge?.completeOnboarding !== undefined) {
          const customRoot =
            vaultRootUri ?? state.onboardingSelectedVaultDir ?? undefined;
          void bridge
            .completeOnboarding({
              locale: state.locale,
              theme: state.theme,
              createQuickstart,
              ...(customRoot !== undefined ? { vaultRootUri: customRoot } : {}),
            })
            .then(async (result) => {
              const normalized = normalizeProfileConfig(result.profile);
              set({
                profile: normalized,
                profileDir: `${result.paths.profilesDir}/${normalized.id}`,
                ...(result.quickstartVault !== null
                  ? { activeVault: result.quickstartVault }
                  : {}),
              });
              if (result.quickstartVault !== null) {
                await syncVaultTreeFromBridge(
                  bridge,
                  result.quickstartVault.id,
                );
              }
            })
            .catch(() => undefined);
        }
      },

      setActiveTab: (tab) => {
        set({ activeTabId: tab });
      },

      setActiveDocumentText: (text) => {
        set((prev) => ({
          activeDocumentText: text,
          noteDirty: text !== prev.lastSavedDocumentText,
          noteSaveNotice: null,
          ...(prev.activeExplorerNodeId !== null
            ? {
                explorerSources: updateNodeTextInTree(
                  prev.explorerSources,
                  prev.activeExplorerNodeId,
                  text,
                ),
              }
            : {}),
        }));
      },

      saveActiveNote: async () => {
        const state = get();
        const bridge = getKveriaBridge();
        set({ savingNote: true });
        if (
          bridge?.saveNote !== undefined &&
          state.activeVault !== null &&
          state.activeNotePath !== null
        ) {
          try {
            await bridge.saveNote({
              vaultId: state.activeVault.id,
              filePath: state.activeNotePath,
              content: state.activeDocumentText,
              reconcile: true,
            });
            set({
              savingNote: false,
              lastSavedDocumentText: state.activeDocumentText,
              noteDirty: false,
              noteSaveNotice: getWorkbenchTranslations(state.locale)
                .headerSavedBadge,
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
        set((prev) => ({
          savingNote: false,
          lastSavedDocumentText: prev.activeDocumentText,
          noteDirty: false,
          noteSaveNotice: getWorkbenchTranslations(prev.locale)
            .headerSavedBadge,
          ...(prev.activeExplorerNodeId !== null
            ? {
                explorerSources: updateNodeTextInTree(
                  prev.explorerSources,
                  prev.activeExplorerNodeId,
                  prev.activeDocumentText,
                ),
              }
            : {}),
        }));
        return true;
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
        void get().openQuickstartVaultAsync(vaultRootUri);
      },

      openQuickstartVaultAsync: async (vaultRootUri) => {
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

        const bridge = getKveriaBridge();
        if (bridge?.createQuickstartVault !== undefined) {
          try {
            const res = await bridge.createQuickstartVault({
              seedIfEmpty: true,
              ...(vaultRootUri !== undefined ? { rootUri: vaultRootUri } : {}),
            });
            set({ activeVault: res.manifest });
            await syncVaultTreeFromBridge(bridge, res.manifest.id);
            return true;
          } catch {
            return false;
          }
        }
        return true;
      },

      openVaultFromDisk: async (vaultIdOrPath) => {
        const bridge = getKveriaBridge();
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
          try {
            const res = await bridge.openVault({ vaultIdOrPath: target });
            set({
              activeVault: res.manifest,
              recoveryNotice: null,
              recoveryError: null,
            });
            await syncVaultTreeFromBridge(bridge, res.manifest.id);
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }
        return false;
      },

      openFolderAsVault: async (folderPath) => {
        const bridge = getKveriaBridge();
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
          try {
            const created = await bridge.createVault({
              name: folderName,
              rootPath: targetDir,
            });
            set({
              activeVault: created.manifest,
              recoveryNotice: null,
              recoveryError: null,
            });
            await syncVaultTreeFromBridge(
              bridge,
              created.manifest.id,
              created.initialNotePath,
            );
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
            return false;
          }
        }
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
        });
        return true;
      },

      createNewVault: async (name, rootPath) => {
        const cleanName = name.trim();
        if (cleanName.length === 0) {
          return false;
        }
        const bridge = getKveriaBridge();
        if (bridge?.createVault !== undefined) {
          try {
            const created = await bridge.createVault({
              name: cleanName,
              ...(rootPath !== undefined && rootPath.trim().length > 0
                ? { rootPath: rootPath.trim() }
                : {}),
            });
            set({
              activeVault: created.manifest,
              recoveryNotice: null,
              recoveryError: null,
            });
            await syncVaultTreeFromBridge(
              bridge,
              created.manifest.id,
              created.initialNotePath,
            );
            return true;
          } catch (err: unknown) {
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
          explorerSources: seeded.explorerSources,
          evidenceCards: seeded.evidenceCards,
          groundedCardCount: seeded.groundedCardCount,
        });
        return true;
      },

      createNewNote: async (fileName, parentDir, sourceRefId) => {
        const state = get();
        if (state.activeVault === null) {
          return false;
        }
        const normalizedName = normalizeNoteNameInput(fileName);
        const title = normalizedName.replace(/\.(md|markdown|txt)$/i, "");
        const initialContent = `# ${title}\n\n`;
        const bridge = getKveriaBridge();

        if (bridge?.createNote !== undefined) {
          try {
            const res = await bridge.createNote({
              vaultId: state.activeVault.id,
              fileName: normalizedName,
              content: initialContent,
              ...(parentDir !== undefined ? { parentDir } : {}),
              ...(sourceRefId !== undefined ? { sourceRefId } : {}),
            });
            await syncVaultTreeFromBridge(
              bridge,
              state.activeVault.id,
              res.filePath,
            );
            set({
              activeTabId: "notes",
              activeNotePath: res.filePath,
              activeDocumentText: initialContent,
              lastSavedDocumentText: initialContent,
              noteDirty: false,
            });
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }

        const rootUri =
          state.activeVault.sources[0]?.rootUri ??
          "$KVERIA_VAULT_PATH/quickstart";
        const { nextNodes, lastAddedId } = appendIngestedNodesToTree(
          state.explorerSources,
          rootUri,
          [
            {
              name: normalizedName,
              isDirectory: false,
              textContent: initialContent,
            },
          ],
        );
        const addedNode =
          lastAddedId !== null ? findNodeInTree(nextNodes, lastAddedId) : null;
        set({
          explorerSources: nextNodes,
          activeExplorerNodeId: lastAddedId,
          activeNotePath: addedNode?.path ?? null,
          activeTabId: "notes",
          activeDocumentText: initialContent,
          lastSavedDocumentText: initialContent,
          noteDirty: false,
        });
        return true;
      },

      createNewFolder: async (folderName, parentDir, sourceRefId) => {
        const state = get();
        const cleanName = folderName.trim();
        if (state.activeVault === null || cleanName.length === 0) {
          return false;
        }
        const bridge = getKveriaBridge();
        if (bridge?.createFolder !== undefined) {
          try {
            await bridge.createFolder({
              vaultId: state.activeVault.id,
              folderName: cleanName,
              ...(parentDir !== undefined ? { parentDir } : {}),
              ...(sourceRefId !== undefined ? { sourceRefId } : {}),
            });
            await syncVaultTreeFromBridge(bridge, state.activeVault.id);
            return true;
          } catch (err: unknown) {
            set({
              recoveryError: sanitizeUserErrorMessage(err, state.locale),
            });
            return false;
          }
        }
        const rootUri =
          state.activeVault.sources[0]?.rootUri ??
          "$KVERIA_VAULT_PATH/quickstart";
        const { nextNodes } = appendIngestedNodesToTree(
          state.explorerSources,
          rootUri,
          [{ name: cleanName, isDirectory: true }],
        );
        set({ explorerSources: nextNodes });
        return true;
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
            ptyError: getTerminalTranslations(state.locale)
              .errorSessionNotFound,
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
            : (state.readerAnchors.find((item) => item.id === anchorId) ??
              null);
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
          typeof crypto !== "undefined" &&
          typeof crypto.randomUUID === "function"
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
              ? (state.readerAnchors.find((item) => item.id === anchorId) ??
                null)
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
          activeNotePath: target.path,
          noteSaveNotice: null,
          ...(target.documentText !== undefined
            ? {
                activeDocumentText: target.documentText,
                lastSavedDocumentText: target.documentText,
                noteDirty: false,
              }
            : {}),
        });

        const bridge = getKveriaBridge();
        if (
          bridge?.readNote !== undefined &&
          state.activeVault !== null &&
          target.path.length > 0 &&
          !target.path.startsWith("$KVERIA_VAULT_PATH")
        ) {
          void bridge
            .readNote({
              vaultId: state.activeVault.id,
              filePath: target.path,
            })
            .then((res) => {
              if (get().activeExplorerNodeId === nodeId) {
                set({
                  activeNotePath: res.filePath,
                  activeDocumentText: res.content,
                  lastSavedDocumentText: res.content,
                  noteDirty: false,
                });
              }
            })
            .catch(() => {
              // Keep existing fallback documentText smoothly when path is virtual/missing.
            });
        }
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
          ...(lastAddedId !== null
            ? { activeExplorerNodeId: lastAddedId }
            : {}),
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

      runRecoveryAction: async (action, options = {}) => {
        const state = get();
        const t = getWorkbenchTranslations(state.locale);
        const bridge = getKveriaBridge();

        if (action === "rebuild-cache") {
          set({
            recoveryNotice: t.recoveryCacheRebuilt,
            recoveryError: null,
          });
          return;
        }

        if (action === "locate-moved-folder") {
          let pickedFolderUri = options.nextRootUri;
          if (
            pickedFolderUri === undefined &&
            bridge?.openDialogPath !== undefined
          ) {
            try {
              const dialogRes = await bridge.openDialogPath({
                mode: "open-folder",
              });
              if (dialogRes.canceled || dialogRes.filePaths.length === 0) {
                return;
              }
              pickedFolderUri = dialogRes.filePaths[0];
            } catch (err: unknown) {
              set({
                recoveryNotice: null,
                recoveryError: sanitizeUserErrorMessage(err, get().locale),
              });
              return;
            }
          }

          const current = get();
          const prevSources = current.explorerSources;
          const prevCards = current.evidenceCards;
          const prevCount = current.groundedCardCount;
          const targetNode =
            options.sourceNodeId !== undefined
              ? findNodeInTree(current.explorerSources, options.sourceNodeId)
              : null;
          const nextSources = markSourcesSynced(
            current.explorerSources,
            options.sourceNodeId,
          );
          const nextCards = current.evidenceCards.map((card) =>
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
            current.activeVault !== null
          ) {
            const sourceRefId =
              targetNode?.sourceRefId ??
              current.activeVault.sources[0]?.id ??
              "primary-notes";
            const nextRootUri =
              pickedFolderUri ??
              targetNode?.path ??
              current.activeVault.sources[0]?.rootUri ??
              "$KVERIA_VAULT_PATH/quickstart";
            try {
              await bridge.relocateVaultSource({
                vaultIdOrPath: current.activeVault.id,
                sourceRefId,
                nextRootUri,
              });
              if (bridge.scanVaultTree !== undefined) {
                await syncVaultTreeFromBridge(bridge, current.activeVault.id);
              }
            } catch (err: unknown) {
              set({
                explorerSources: prevSources,
                evidenceCards: prevCards,
                groundedCardCount: prevCount,
                recoveryNotice: null,
                recoveryError: sanitizeUserErrorMessage(err, get().locale),
              });
            }
          }
          return;
        }

        let hasStale = false;
        const verifiedCards: EvidenceCard[] = state.evidenceCards.map(
          (card) => {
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
          },
        );

        set({
          evidenceCards: verifiedCards,
          groundedCardCount: countGroundedEvidenceCards(verifiedCards),
          recoveryNotice: hasStale
            ? t.recoveryCitationsStaleDetected
            : t.recoveryCitationsVerifiedOk,
          recoveryError: null,
        });

        if (bridge?.runDoctor !== undefined && state.activeVault !== null) {
          try {
            await bridge.runDoctor({
              vaultId: state.activeVault.id,
              checkHorizons: true,
              checkCharCutoffs: true,
            });
          } catch (err: unknown) {
            set({
              recoveryNotice: null,
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
          }
        }
      },

      dismissRecoveryBanner: () => {
        set({ recoveryNotice: null, recoveryError: null });
      },

      setSettingsOpen: (open, section) => {
        set((prev) => ({
          settingsOpen: open,
          ...(section !== undefined ? { settingsSection: section } : {}),
          ...(open && section === undefined
            ? { settingsSection: prev.settingsSection }
            : {}),
        }));
      },

      setSettingsSection: (section) => {
        set({ settingsSection: section });
      },

      updatePrivacyCostSettings: (patch) => {
        const state = get();
        set((prev) => ({
          privacyCostSettings: {
            ...prev.privacyCostSettings,
            ...patch,
          },
        }));
        if (patch.airGapped !== undefined && state.profile !== null) {
          persistProfilePatchSafely({ airGapped: patch.airGapped });
        }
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
        const fallbackPluginId = `local-${slug.length > 0 ? slug : "kvpkg-plugin"}`;
        const fallbackEntry: InstalledPluginEntry = {
          id: fallbackPluginId,
          name: basename.replace(/\.kvpkg$/i, ""),
          version: "0.1.0",
          runtime: "worker",
          license: "MIT",
          sha256: computeUtf8Sha256Hex(trimmed),
          capabilities: ["reader.archive", "fs.read.vault"],
          faultStatus: "healthy",
          enabled: true,
          sourceBundleName: basename,
        };

        const bridge = getKveriaBridge();
        if (bridge?.installLocalPlugin !== undefined) {
          const prevPlugins = state.installedPlugins;
          return bridge
            .installLocalPlugin({
              bundlePath: trimmed,
            })
            .then(
              (result) => {
                const record =
                  typeof result === "object" &&
                  result !== null &&
                  "lockRecord" in result
                    ? (
                        result as {
                          readonly lockRecord?: {
                            readonly id?: unknown;
                            readonly version?: unknown;
                            readonly runtime?: unknown;
                            readonly bundleSha256?: unknown;
                            readonly capabilities?: unknown;
                          };
                        }
                      ).lockRecord
                    : undefined;
                const resolvedId =
                  typeof record?.id === "string" && record.id.length > 0
                    ? record.id
                    : fallbackEntry.id;
                const resolvedRuntime =
                  record?.runtime === "worker" ||
                  record?.runtime === "wasm" ||
                  record?.runtime === "mcp"
                    ? record.runtime
                    : fallbackEntry.runtime;
                const resolvedCapabilities = Array.isArray(record?.capabilities)
                  ? record.capabilities.filter(
                      (c): c is string => typeof c === "string",
                    )
                  : fallbackEntry.capabilities;
                const resolvedEntry: InstalledPluginEntry = {
                  ...fallbackEntry,
                  id: resolvedId,
                  name: resolvedId,
                  version:
                    typeof record?.version === "string" &&
                    record.version.length > 0
                      ? record.version
                      : fallbackEntry.version,
                  runtime: resolvedRuntime,
                  sha256:
                    typeof record?.bundleSha256 === "string" &&
                    record.bundleSha256.length > 0
                      ? record.bundleSha256
                      : fallbackEntry.sha256,
                  capabilities: resolvedCapabilities,
                };
                const deduped = get().installedPlugins.filter(
                  (p) => p.id !== resolvedEntry.id,
                );
                set({
                  installedPlugins: [...deduped, resolvedEntry],
                  pluginNotice: t.settingsImportKvpkgSuccess,
                  pluginError: null,
                });
                return true;
              },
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

        const deduped = state.installedPlugins.filter(
          (p) => p.id !== fallbackEntry.id,
        );
        set({
          installedPlugins: [...deduped, fallbackEntry],
          pluginNotice: t.settingsImportKvpkgSuccess,
          pluginError: null,
        });
        return Promise.resolve(true);
      },

      dismissPluginBanner: () => {
        set({ pluginNotice: null, pluginError: null });
      },
    };
  });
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
