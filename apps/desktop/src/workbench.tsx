import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  createTranslator,
  resolveKeybindings,
  type ThemeMode,
} from "@kveria/core";
import type { PanelTabItem } from "@kveria/panel-wm";
import {
  MarkdownEditor,
  StreamdownMathView,
  utf8OffsetToUtf16,
} from "./editor/index.ts";
import {
  ResizeDivider,
  WorkspaceCompositor,
  type FloatingWindowParams,
} from "./layout/index.ts";
import { MultimodalReader, getReaderTranslations } from "./reader/index.ts";
import type { WorkbenchState, WorkbenchTabId } from "./store.ts";
import {
  AgentTerminalDrawer,
  getTerminalTranslations,
} from "./terminal/index.ts";
import {
  CommandPaletteDialog,
  ContextInspectorPanel,
  EvidenceInspector,
  IconBookOpen,
  IconCommand,
  IconCpu,
  IconEdit,
  IconFolderOpen,
  IconInspector,
  IconLayers,
  IconPlus,
  IconSave,
  IconSearch,
  IconSettings,
  IconShield,
  IconSidebar,
  IconTerminal,
  ProfileAvatarBadge,
  RecoveryBar,
  SettingsDialog,
  VaultExplorer,
  VaultGrepDialog,
  getKveriaBridge,
  getWorkbenchTranslations,
  type CommandPaletteActionItem,
  type VaultExplorerNode,
} from "./workbench/index.ts";

/** Props accepted by `WorkbenchShell`. */
export interface WorkbenchShellProps {
  readonly state: WorkbenchState;
}

function matchesShortcutChord(
  event: globalThis.KeyboardEvent,
  chord: string,
): boolean {
  const parts = chord
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return false;
  }

  let needMod = false;
  let needCtrl = false;
  let needAlt = false;
  let needShift = false;
  let needMeta = false;
  let keyToken = "";

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "mod" || lower === "cmdorctrl") {
      needMod = true;
    } else if (lower === "ctrl" || lower === "control") {
      needCtrl = true;
    } else if (lower === "alt" || lower === "option") {
      needAlt = true;
    } else if (lower === "shift") {
      needShift = true;
    } else if (lower === "meta" || lower === "cmd" || lower === "super") {
      needMeta = true;
    } else {
      keyToken = part.toLowerCase();
    }
  }

  if (keyToken.length === 0) {
    return false;
  }

  const hasMod = event.ctrlKey || event.metaKey;
  if (needMod && !hasMod) {
    return false;
  }
  if (!needMod && !needCtrl && !needMeta && (event.ctrlKey || event.metaKey)) {
    return false;
  }
  if (needCtrl && !event.ctrlKey) {
    return false;
  }
  if (needMeta && !event.metaKey) {
    return false;
  }
  if (event.altKey !== needAlt) {
    return false;
  }
  if (event.shiftKey !== needShift) {
    return false;
  }

  return event.key.toLowerCase() === keyToken;
}

function findExplorerNodeByPath(
  nodes: readonly VaultExplorerNode[],
  targetPath: string,
): VaultExplorerNode | null {
  for (const node of nodes) {
    if (node.path === targetPath) {
      return node;
    }
    if (node.children !== undefined) {
      const match = findExplorerNodeByPath(node.children, targetPath);
      if (match !== null) {
        return match;
      }
    }
  }
  return null;
}

function flattenLeafNodes(
  nodes: readonly VaultExplorerNode[],
): readonly VaultExplorerNode[] {
  const out: VaultExplorerNode[] = [];
  for (const node of nodes) {
    if (node.kind !== "folder") {
      out.push(node);
    }
    if (node.children !== undefined) {
      out.push(...flattenLeafNodes(node.children));
    }
  }
  return out;
}

/**
 * Main Kveria desktop shell rendering Material Design 3 Top App Bar with
 * clickable status chips, collapsible Left Vault Explorer & Right Context
 * Inspector sidebars, WAI-ARIA segmented tabs, `CommandPaletteDialog`,
 * `SettingsDialog`, `MarkdownEditor`, `MultimodalReader`, `EvidenceInspector`,
 * `RecoveryBar`, and `AgentTerminalDrawer`.
 *
 * @param props Current Zustand workbench state snapshot.
 * @returns Accessible multi-pane React workbench tree.
 */
export function WorkbenchShell({ state }: WorkbenchShellProps) {
  const t = createTranslator(state.locale);
  const readerT = getReaderTranslations(state.locale);
  const uxT = getWorkbenchTranslations(state.locale);
  const termT = getTerminalTranslations(state.locale);
  const [vimInput, setVimInput] = useState("");
  const [jumpToRequest, setJumpToRequest] = useState<{
    readonly offset: number;
    readonly seq: number;
  } | null>(null);
  const [emptyActionMode, setEmptyActionMode] = useState<
    "none" | "create-vault" | "open-folder" | "open-manifest"
  >("none");
  const [emptyInputValue, setEmptyInputValue] = useState("");

  const tabRefs = useRef<
    Partial<Record<WorkbenchTabId, HTMLButtonElement | null>>
  >({});
  const shellColumnsRef = useRef<HTMLDivElement | null>(null);
  const ptyCallbacksRef = useRef({
    appendOutput: state.appendPtySessionOutput,
    markExited: state.markPtySessionExited,
  });
  ptyCallbacksRef.current = {
    appendOutput: state.appendPtySessionOutput,
    markExited: state.markPtySessionExited,
  };

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const bridge = getKveriaBridge();
    if (bridge === undefined) {
      return;
    }
    const unsubData = bridge.onPtyData?.((event) => {
      ptyCallbacksRef.current.appendOutput(event.sessionId, event.data);
    });
    const unsubExit = bridge.onPtyExit?.((event) => {
      ptyCallbacksRef.current.markExited(
        event.sessionId,
        event.exitCode,
        event.signal,
      );
    });
    const unsubDockBack = bridge.onPanelDockedBack?.((event) => {
      const current = stateActionsRef.current;
      if (event.restoreToLayout) {
        current.dockFloatingWorkspacePanelBack(
          event.windowId,
          undefined,
          "center",
          {
            key:
              event.notePath !== undefined
                ? `note:${event.notePath}`
                : `tab-${event.panel}`,
            kind: event.panel,
            title: event.title,
            ...(event.notePath !== undefined
              ? { notePath: event.notePath }
              : {}),
            closable: true,
          },
        );
      } else {
        current.dismissFloatingWorkspacePanel(event.windowId);
      }
    });
    return () => {
      unsubData?.();
      unsubExit?.();
      unsubDockBack?.();
    };
  }, []);

  const resolvedBindings = useMemo(() => {
    try {
      return resolveKeybindings(state.keymapOverrides);
    } catch {
      return resolveKeybindings({});
    }
  }, [state.keymapOverrides]);

  const shortcutForCommand = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of resolvedBindings) {
      map.set(entry.commandId, entry.chord);
    }
    return map;
  }, [resolvedBindings]);

  const commandPaletteShortcut =
    shortcutForCommand.get("workbench.commandPalette") ?? "Mod+Shift+P";
  const vaultSearchShortcut =
    shortcutForCommand.get("workbench.vaultSearch") ?? "Mod+Shift+F";

  const stateActionsRef = useRef(state);
  stateActionsRef.current = state;
  const lastConsumedJumpSeqRef = useRef(0);

  useEffect(() => {
    const pending = state.pendingJumpLocation;
    if (pending === null || pending.seq === lastConsumedJumpSeqRef.current) {
      return;
    }
    if (
      state.activeNotePath !== null &&
      state.activeNotePath !== pending.notePath
    ) {
      return;
    }
    lastConsumedJumpSeqRef.current = pending.seq;
    const utf16Offset = utf8OffsetToUtf16(
      state.activeDocumentText,
      pending.utf8ByteOffset,
    );
    setJumpToRequest((prev) => ({
      offset: utf16Offset,
      seq: Math.max((prev?.seq ?? 0) + 1, pending.seq),
    }));
  }, [
    state.pendingJumpLocation,
    state.activeNotePath,
    state.activeDocumentText,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onWindowKeyDown = (event: globalThis.KeyboardEvent): void => {
      const current = stateActionsRef.current;
      if (
        current.settingsOpen ||
        current.commandPaletteOpen ||
        current.vaultGrepOpen ||
        current.isFirstLaunch
      ) {
        return;
      }
      const paletteChord =
        shortcutForCommand.get("workbench.commandPalette") ?? "Mod+Shift+P";
      const quickOpenChord =
        shortcutForCommand.get("workbench.quickOpen") ?? "Mod+P";
      const vaultSearchChord =
        shortcutForCommand.get("workbench.vaultSearch") ?? "Mod+Shift+F";
      const sidebarChord =
        shortcutForCommand.get("workbench.toggleSidebar") ?? "Mod+B";
      const terminalChord =
        shortcutForCommand.get("workbench.toggleAgentTerminal") ?? "Mod+`";

      if (matchesShortcutChord(event, paletteChord)) {
        event.preventDefault();
        current.setCommandPaletteOpen(true, "commands");
        return;
      }
      if (matchesShortcutChord(event, quickOpenChord)) {
        event.preventDefault();
        current.setCommandPaletteOpen(true, "quick-open");
        return;
      }
      if (matchesShortcutChord(event, vaultSearchChord)) {
        event.preventDefault();
        current.setVaultGrepOpen(true);
        return;
      }
      if (matchesShortcutChord(event, sidebarChord)) {
        event.preventDefault();
        current.toggleSidebar();
        return;
      }
      if (matchesShortcutChord(event, terminalChord)) {
        event.preventDefault();
        current.toggleAgentTerminal();
        return;
      }
      if (matchesShortcutChord(event, "Mod+S")) {
        if (current.activeVault !== null) {
          event.preventDefault();
          void current.saveActiveNote();
        }
        return;
      }
      if (matchesShortcutChord(event, "Mod+,")) {
        event.preventDefault();
        current.setSettingsOpen(true);
        return;
      }
      const wmModPressed =
        current.workspaceWm.modKey === "Alt" ? event.altKey : event.metaKey;
      if (wmModPressed && event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        current.toggleWorkspaceScratchpad();
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [shortcutForCommand]);

  const tabs: readonly {
    readonly id: WorkbenchTabId;
    readonly label: string;
  }[] = [
    { id: "notes", label: t("workbenchTabNotes") },
    { id: "reader", label: readerT.tabLabel },
    { id: "evidence", label: t("workbenchTabEvidence") },
    { id: "agents", label: t("workbenchTabAgents") },
  ];

  const handleTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % tabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    const nextTab = tabs[nextIndex];
    if (nextTab === undefined) {
      return;
    }
    event.preventDefault();
    state.setActiveTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  const commandPaletteItems = useMemo<
    readonly CommandPaletteActionItem[]
  >(() => {
    const cycleTheme = () => {
      const order: readonly ThemeMode[] = ["system", "light", "dark"];
      const idx = order.indexOf(state.theme);
      const next = order[(idx + 1) % order.length] ?? "system";
      state.selectTheme(next);
    };

    const actions: CommandPaletteActionItem[] = [
      {
        id: "cmd-tab-notes",
        label: uxT.commandCmdSwitchNotes,
        category: "tab",
        keywords: "notes markdown knowledge",
        onExecute: () => state.setActiveTab("notes"),
      },
      {
        id: "cmd-tab-reader",
        label: uxT.commandCmdSwitchReader,
        category: "tab",
        keywords: "reader cbz pdf comic",
        onExecute: () => state.setActiveTab("reader"),
      },
      {
        id: "cmd-tab-evidence",
        label: uxT.commandCmdSwitchEvidence,
        category: "tab",
        keywords: "qcce evidence citations k5",
        onExecute: () => state.setActiveTab("evidence"),
      },
      {
        id: "cmd-tab-agents",
        label: uxT.commandCmdSwitchAgents,
        category: "tab",
        keywords: "agents acp multiplexer",
        onExecute: () => state.setActiveTab("agents"),
      },
      {
        id: "cmd-new-note",
        label: uxT.commandCmdNewNote,
        category: "action",
        keywords: "create note markdown",
        onExecute: () => {
          void (async () => {
            if (state.activeVault === null) {
              await state.openQuickstartVaultAsync();
            }
            await state.createNewNote(`note-${Date.now().toString(36)}.md`);
          })();
        },
      },
      {
        id: "cmd-save-note",
        label: uxT.commandCmdSaveNote,
        category: "action",
        shortcut: "Mod+S",
        keywords: "save write disk",
        onExecute: () => {
          void state.saveActiveNote();
        },
      },
      {
        id: "cmd-open-folder",
        label: uxT.commandCmdOpenFolderVault,
        category: "action",
        keywords: "open vault folder",
        onExecute: () => {
          void state.openFolderAsVault();
        },
      },
      {
        id: "cmd-toggle-theme",
        label: uxT.commandCmdToggleTheme,
        category: "action",
        keywords: "theme light dark system appearance",
        onExecute: cycleTheme,
      },
      {
        id: "cmd-toggle-sidebar",
        label: uxT.commandCmdToggleSidebar,
        category: "action",
        shortcut: shortcutForCommand.get("workbench.toggleSidebar") ?? "Mod+B",
        keywords: "sidebar explorer left",
        onExecute: () => state.toggleSidebar(),
      },
      {
        id: "cmd-toggle-inspector",
        label: uxT.commandCmdToggleInspector,
        category: "action",
        keywords: "inspector outline right sidebar",
        onExecute: () => state.toggleInspector(),
      },
      {
        id: "cmd-toggle-vim",
        label: uxT.commandCmdToggleVim,
        category: "action",
        keywords: "vim modal editor",
        onExecute: () => state.setVimPreviewEnabled(!state.vimPreviewEnabled),
      },
      {
        id: "cmd-toggle-live-preview",
        label: uxT.commandCmdToggleLivePreview,
        category: "action",
        keywords: "live preview markdown",
        onExecute: () => state.toggleLivePreview(),
      },
      {
        id: "cmd-toggle-terminal",
        label: uxT.commandCmdToggleTerminal,
        category: "action",
        shortcut:
          shortcutForCommand.get("workbench.toggleAgentTerminal") ?? "Mod+`",
        keywords: "terminal pty drawer",
        onExecute: () => state.toggleAgentTerminal(),
      },
      {
        id: "cmd-vault-grep",
        label: uxT.commandCmdVaultGrep,
        category: "action",
        shortcut: vaultSearchShortcut,
        keywords: "grep search regex find vault",
        onExecute: () => state.setVaultGrepOpen(true),
      },
      {
        id: "cmd-open-settings",
        label: uxT.commandCmdOpenSettings,
        category: "action",
        shortcut: "Mod+,",
        keywords: "settings plugins fonts hotkeys",
        onExecute: () => state.setSettingsOpen(true),
      },
    ];

    const leafNodes = flattenLeafNodes(state.explorerSources);
    for (const node of leafNodes) {
      actions.push({
        id: `note-${node.id}`,
        label: node.name,
        path: node.path,
        category: "note",
        keywords: `${node.path} ${node.kind}`,
        onExecute: (execOptions) =>
          state.selectExplorerNode(node.id, execOptions),
      });
    }

    return actions;
  }, [state, uxT, shortcutForCommand, vaultSearchShortcut]);

  const activeNoteTitle = useMemo(() => {
    if (state.activeNotePath === null) {
      return undefined;
    }
    return state.activeNotePath.split(/[\\/]/).pop();
  }, [state.activeNotePath]);

  const gpuAccelerated =
    state.gpuStatus?.hardwareAccelerationEnabled ?? state.hardwareAcceleration;

  useEffect(() => {
    if (
      !state.editorBehavior.autoSave ||
      !state.noteDirty ||
      state.activeVault === null ||
      getKveriaBridge()?.saveNote === undefined
    ) {
      return;
    }
    const timer = setTimeout(() => {
      void stateActionsRef.current.saveActiveNote();
    }, 900);
    return () => clearTimeout(timer);
  }, [
    state.editorBehavior.autoSave,
    state.noteDirty,
    state.activeDocumentText,
    state.activeNotePath,
    state.activeVault,
  ]);

  const handleEmptyFolderAction = async (): Promise<void> => {
    const bridge = getKveriaBridge();
    if (bridge?.openDialogPath !== undefined) {
      await state.openFolderAsVault();
      return;
    }
    setEmptyActionMode((prev) =>
      prev === "open-folder" ? "none" : "open-folder",
    );
    setEmptyInputValue("$KVERIA_VAULT_PATH/research-notes");
  };

  const handleEmptyOpenManifestAction = async (): Promise<void> => {
    const bridge = getKveriaBridge();
    if (bridge?.openDialogPath !== undefined) {
      await state.openVaultFromDisk();
      return;
    }
    setEmptyActionMode((prev) =>
      prev === "open-manifest" ? "none" : "open-manifest",
    );
    setEmptyInputValue("quickstart");
  };

  const handleEmptyFormSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    const trimmed = emptyInputValue.trim();
    if (trimmed.length === 0) {
      return;
    }
    if (emptyActionMode === "create-vault") {
      await state.createNewVault(trimmed);
    } else if (emptyActionMode === "open-folder") {
      await state.openFolderAsVault(trimmed);
    } else if (emptyActionMode === "open-manifest") {
      const opened = await state.openVaultFromDisk(trimmed);
      if (!opened) {
        await state.openQuickstartVaultAsync(trimmed);
      }
    }
    setEmptyActionMode("none");
    setEmptyInputValue("");
  };

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{
        backgroundColor: "var(--surface-canvas)",
        color: "var(--text-primary)",
      }}
    >
      <header
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="kveria-toggle-sidebar"
            aria-label={uxT.headerToggleSidebar}
            aria-expanded={state.sidebarOpen}
            onClick={() => state.toggleSidebar()}
            className="kveria-btn min-h-7 min-w-7 px-2 py-1"
          >
            <IconSidebar size={15} />
          </button>

          <strong className="px-1 text-sm font-semibold">
            {t("appTitle")}
          </strong>

          <button
            type="button"
            data-testid="kveria-open-command-palette"
            onClick={() => state.setCommandPaletteOpen(true, "commands")}
            className="kveria-pill-chip font-medium"
          >
            <IconCommand size={13} />
            <span>
              {t("workbenchCommandPaletteHint", {
                shortcut: commandPaletteShortcut,
              })}
            </span>
          </button>

          <button
            type="button"
            data-testid="kveria-open-vault-grep"
            onClick={() => state.setVaultGrepOpen(true)}
            className="kveria-pill-chip font-medium"
          >
            <IconSearch size={13} />
            <span>
              {uxT.headerVaultGrepHint.replace(
                "{shortcut}",
                vaultSearchShortcut,
              )}
            </span>
          </button>

          <button
            type="button"
            data-testid="kveria-header-qcce-badge"
            onClick={() => state.setActiveTab("evidence")}
            className="kveria-pill-chip font-medium"
            data-active={state.activeTabId === "evidence" ? "true" : "false"}
          >
            <IconShield size={13} />
            <span>
              {t("workbenchQcceBadge", { count: state.groundedCardCount })}
            </span>
          </button>

          {state.privacyCostSettings.airGapped && (
            <button
              type="button"
              data-testid="kveria-header-airgap-badge"
              onClick={() => state.setSettingsOpen(true, "privacy")}
              className="kveria-pill-chip text-[11px] font-semibold"
              style={{
                backgroundColor: "var(--surface-k5-highlight)",
                borderColor: "var(--border-k5-highlight)",
              }}
            >
              <IconShield size={12} />
              <span>{uxT.settingsAirGapHeaderBadge}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="kveria-header-gpu-badge"
            onClick={() => state.setSettingsOpen(true, "hardware")}
            className="kveria-pill-chip text-[11px] font-medium"
            data-active={gpuAccelerated ? "true" : "false"}
          >
            <IconCpu size={12} />
            <span>
              {gpuAccelerated
                ? uxT.headerGpuPillEnabled
                : uxT.headerGpuPillDisabled}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {state.activeVault !== null && (
            <>
              <button
                type="button"
                data-testid="kveria-header-new-note"
                onClick={() => {
                  void state.createNewNote(
                    `note-${Date.now().toString(36)}.md`,
                  );
                }}
                className="kveria-btn kveria-btn-tonal min-h-7 px-2.5 py-1 font-medium"
              >
                <IconPlus size={13} />
                <span>{uxT.headerNewNoteButton}</span>
              </button>
              <button
                type="button"
                data-testid="kveria-header-save-note"
                data-dirty={state.noteDirty ? "true" : "false"}
                onClick={() => {
                  void state.saveActiveNote();
                }}
                className="kveria-btn min-h-7 px-2.5 py-1 font-medium"
                style={{
                  borderColor: state.noteDirty
                    ? "var(--accent-primary)"
                    : "var(--border-subtle)",
                }}
              >
                <IconSave size={13} />
                <span>
                  {uxT.headerSaveButton} ·{" "}
                  {state.noteDirty
                    ? uxT.headerUnsavedBadge
                    : uxT.headerSavedBadge}
                </span>
              </button>
            </>
          )}

          <button
            type="button"
            data-testid="kveria-header-vim-chip"
            aria-pressed={state.vimPreviewEnabled}
            onClick={() => state.setVimPreviewEnabled(!state.vimPreviewEnabled)}
            className="kveria-pill-chip font-medium"
            data-active={state.vimPreviewEnabled ? "true" : "false"}
          >
            <IconEdit size={13} />
            <span>
              {state.vimPreviewEnabled
                ? t("workbenchVimActive")
                : t("workbenchVimInactive")}
            </span>
          </button>

          <button
            type="button"
            data-testid="kveria-header-scratchpad-toggle"
            aria-expanded={state.workspaceLayout.scratchpadOpen}
            onClick={() => state.toggleWorkspaceScratchpad()}
            className="kveria-btn min-h-7 min-w-6 px-2.5 py-1 font-medium"
          >
            <IconLayers size={13} />
            <span>{uxT.wmScratchpadButton}</span>
          </button>

          <button
            type="button"
            aria-expanded={state.agentTerminalOpen}
            onClick={() => state.toggleAgentTerminal()}
            className="kveria-btn min-h-7 min-w-6 px-2.5 py-1 font-medium"
          >
            <IconTerminal size={13} />
            <span>{t("workbenchAgentTerminalToggle")}</span>
          </button>

          <button
            type="button"
            data-testid="kveria-header-profile-avatar"
            aria-label={uxT.profileAvatarButtonLabel}
            aria-haspopup="dialog"
            onClick={() => state.setSettingsOpen(true, "appearance")}
            className="kveria-pill-chip min-h-7 px-1.5 py-0.5"
          >
            <ProfileAvatarBadge avatar={state.avatar} size="sm" />
          </button>

          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => state.setSettingsOpen(true)}
            className="kveria-btn min-h-7 min-w-6 px-2.5 py-1 font-medium"
          >
            <IconSettings size={13} />
            <span>{uxT.settingsOpenButton}</span>
          </button>

          <button
            type="button"
            data-testid="kveria-toggle-inspector"
            aria-label={uxT.headerToggleInspector}
            aria-expanded={state.inspectorOpen}
            onClick={() => state.toggleInspector()}
            className="kveria-btn min-h-7 min-w-7 px-2 py-1"
          >
            <IconInspector size={15} />
          </button>
        </div>
      </header>

      <div ref={shellColumnsRef} className="flex min-h-0 flex-1">
        {state.sidebarOpen && (
          <>
            <aside
              aria-label={t("workbenchSidebarTitle")}
              className="min-w-48 shrink-0 border-r p-3 text-sm"
              style={{
                width: `${state.workspaceLayout.sidebarRatio * 100}%`,
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <h2 className="mb-2 font-semibold">
                {t("workbenchSidebarTitle")}
              </h2>
              {state.activeVault === null ? (
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                  {t("workbenchEmptyTitle")}
                </p>
              ) : (
                <VaultExplorer
                  locale={state.locale}
                  vaultName={state.activeVault.name}
                  nodes={state.explorerSources}
                  searchQuery={state.explorerSearchQuery}
                  activeNodeId={state.activeExplorerNodeId}
                  viewMode={state.explorerViewMode}
                  itemCustomizations={state.itemCustomizations}
                  fileGroups={state.fileGroups}
                  evidenceCards={state.evidenceCards}
                  activeNotePath={state.activeNotePath}
                  activeDocumentText={state.activeDocumentText}
                  onSearchChange={(query) =>
                    state.setExplorerSearchQuery(query)
                  }
                  onToggleFolder={(folderId) =>
                    state.toggleExplorerFolder(folderId)
                  }
                  onSelectNode={(nodeId) => state.selectExplorerNode(nodeId)}
                  onLocateMissingSource={(sourceNodeId) => {
                    void state.runRecoveryAction("locate-moved-folder", {
                      sourceNodeId,
                    });
                  }}
                  onIngestFiles={(files) => state.ingestDroppedFiles(files)}
                  onCreateNote={(fileName) => state.createNewNote(fileName)}
                  onCreateFolder={(folderName) =>
                    state.createNewFolder(folderName)
                  }
                  onOpenVault={() => state.openVaultFromDisk()}
                  onChangeViewMode={(mode) => state.setExplorerViewMode(mode)}
                  onUpdateItemCustomization={(itemPath, next) =>
                    state.updateItemCustomization(itemPath, next)
                  }
                  onCreateFileGroup={(input) => state.createFileGroup(input)}
                  onToggleFileGroupCollapsed={(groupId) =>
                    state.toggleFileGroupCollapsed(groupId)
                  }
                  onToggleGroupMembership={(groupId, itemPath) =>
                    state.toggleFileGroupMembership(groupId, itemPath)
                  }
                  onDeleteFileGroup={(groupId) =>
                    state.deleteFileGroup(groupId)
                  }
                  onSelectEvidenceCard={(cardId) =>
                    state.jumpToEvidenceCard(cardId)
                  }
                />
              )}
            </aside>
            <ResizeDivider
              orientation="vertical"
              ratio={state.workspaceLayout.sidebarRatio}
              minRatio={0.12}
              maxRatio={0.4}
              ariaLabel={uxT.wmResizeLeftSidebar}
              testId="kveria-left-sidebar-divider"
              containerRef={shellColumnsRef}
              onRatioChange={(nextRatio, recordHistory) =>
                state.resizeSidebarRatio(nextRatio, recordHistory)
              }
            />
          </>
        )}

        <main className="flex min-w-0 flex-1 flex-col p-4">
          <div
            role="tablist"
            aria-label={t("appTitle")}
            className="kveria-segmented-tabs"
          >
            {tabs.map((tab, index) => {
              const selected = state.activeTabId === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  id={`kveria-tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls={`kveria-panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => state.setActiveTab(tab.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                  className="min-h-7 min-w-6 rounded-lg px-3.5 py-1 text-sm font-medium transition-colors"
                  style={{
                    backgroundColor: selected
                      ? "var(--md-surface-container-lowest)"
                      : "transparent",
                    color: selected
                      ? "var(--md-on-surface)"
                      : "var(--md-on-surface-variant)",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <section
            id={`kveria-panel-${state.activeTabId}`}
            role="tabpanel"
            aria-labelledby={`kveria-tab-${state.activeTabId}`}
            className="mt-4 flex-1"
          >
            {state.activeVault === null ? (
              <div className="kveria-card p-6">
                <h1 className="text-lg font-bold">
                  {t("workbenchEmptyTitle")}
                </h1>
                <p
                  className="mt-2 text-sm"
                  style={{ color: "var(--text-muted)" }}
                >
                  {t("workbenchEmptyBody", { profileDir: state.profileDir })}
                </p>
                <div className="mt-4 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => state.openQuickstartVault()}
                    className="kveria-btn kveria-btn-primary min-h-8 min-w-6 px-4 py-1.5 text-sm font-semibold"
                  >
                    {t("workbenchCreateQuickstartButton")}
                  </button>
                  <button
                    type="button"
                    data-testid="kveria-empty-open-folder"
                    onClick={() => {
                      void handleEmptyFolderAction();
                    }}
                    className="kveria-btn kveria-btn-tonal min-h-8 min-w-6 px-3.5 py-1.5 text-sm font-medium"
                  >
                    <IconFolderOpen size={15} />
                    <span>{uxT.emptyOpenLocalFolderButton}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="kveria-empty-create-vault"
                    onClick={() => {
                      setEmptyActionMode((prev) =>
                        prev === "create-vault" ? "none" : "create-vault",
                      );
                      setEmptyInputValue("");
                    }}
                    className="kveria-btn min-h-8 min-w-6 px-3.5 py-1.5 text-sm"
                  >
                    {uxT.emptyCreateVaultButton}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleEmptyOpenManifestAction();
                    }}
                    className="kveria-btn min-h-8 min-w-6 px-3.5 py-1.5 text-sm"
                  >
                    {t("workbenchOpenVaultButton")}
                  </button>
                </div>

                {emptyActionMode !== "none" && (
                  <form
                    onSubmit={(event) => {
                      void handleEmptyFormSubmit(event);
                    }}
                    data-testid="kveria-empty-action-form"
                    className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border p-3 text-xs"
                    style={{
                      backgroundColor: "var(--surface-panel)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <label
                      htmlFor="kveria-empty-action-input"
                      className="sr-only"
                    >
                      {emptyActionMode === "open-folder"
                        ? uxT.emptyOpenFolderPlaceholder
                        : emptyActionMode === "open-manifest"
                          ? uxT.emptyOpenManifestPlaceholder
                          : uxT.emptyCreateVaultPlaceholder}
                    </label>
                    <input
                      id="kveria-empty-action-input"
                      type="text"
                      value={emptyInputValue}
                      onChange={(event) =>
                        setEmptyInputValue(event.target.value)
                      }
                      placeholder={
                        emptyActionMode === "open-folder"
                          ? uxT.emptyOpenFolderPlaceholder
                          : emptyActionMode === "open-manifest"
                            ? uxT.emptyOpenManifestPlaceholder
                            : uxT.emptyCreateVaultPlaceholder
                      }
                      className="min-h-8 min-w-56 flex-1 rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    />
                    <button
                      type="submit"
                      className="kveria-btn kveria-btn-primary px-3.5 py-1.5 text-xs font-semibold"
                    >
                      {emptyActionMode === "open-folder"
                        ? uxT.emptyOpenFolderSubmit
                        : emptyActionMode === "open-manifest"
                          ? uxT.emptyOpenManifestSubmit
                          : uxT.emptyCreateVaultSubmit}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmptyActionMode("none")}
                      className="kveria-btn px-3 py-1.5 text-xs"
                    >
                      {uxT.explorerManualCancel}
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="kveria-card p-4">
                  <h1 className="text-base font-semibold">
                    {state.activeVault.name}
                  </h1>
                  <form
                    className="mt-3 flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      state.enableVimPreviewWithCommand(vimInput);
                    }}
                  >
                    <label
                      htmlFor="kveria-vim-command-input"
                      className="sr-only"
                    >
                      {uxT.vimCommandInputLabel}
                    </label>
                    <input
                      id="kveria-vim-command-input"
                      type="text"
                      value={vimInput}
                      onChange={(event) => setVimInput(event.target.value)}
                      placeholder={t("workbenchVimPromptPlaceholder")}
                      className="min-h-7 flex-1 rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    />
                    <button
                      type="submit"
                      className="kveria-btn min-h-7 min-w-6 px-3 py-1 text-xs font-medium"
                    >
                      {t("workbenchVimActivateButton")}
                    </button>
                  </form>
                  {state.lastVimError !== null && (
                    <p
                      className="mt-1 text-xs"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t("workbenchVimRejectedHint")}
                    </p>
                  )}
                </div>

                <RecoveryBar
                  locale={state.locale}
                  notice={state.recoveryNotice}
                  error={state.recoveryError}
                  onRunAction={(action) => {
                    void state.runRecoveryAction(action);
                  }}
                  onDismissBanner={() => state.dismissRecoveryBanner()}
                />

                <WorkspaceCompositor
                  locale={state.locale}
                  layout={state.workspaceLayout}
                  canUndo={state.layoutHistory.past.length > 0}
                  modKey={state.workspaceWm.modKey}
                  enableDragToDock={state.workspaceWm.enableDragToDock}
                  onResizeSplit={(splitId, nextRatio, recordHistory) =>
                    state.resizeWorkspaceSplit(
                      splitId,
                      nextRatio,
                      recordHistory,
                    )
                  }
                  onSplitLeaf={(leafId, axis, tab, position) =>
                    state.splitWorkspaceLeaf(leafId, axis, tab, position)
                  }
                  onDockTab={(targetLeafId, tab, zone, sourceLeafId) =>
                    state.dockTabIntoWorkspaceLeaf(
                      targetLeafId,
                      tab,
                      zone,
                      sourceLeafId,
                    )
                  }
                  onDropExplorerNode={(nodeId, targetLeafId, zone) =>
                    state.openExplorerNodeInLeaf(nodeId, targetLeafId, zone)
                  }
                  onFocusTab={(leafId, tabKey) =>
                    state.focusWorkspaceLeafTab(leafId, tabKey)
                  }
                  onCloseTabOrLeaf={(leafId, tabKey) =>
                    state.closeWorkspaceTabOrLeaf(leafId, tabKey)
                  }
                  onMoveOrSwapTab={(fromLeafId, toLeafId, tabKey) =>
                    state.moveOrSwapWorkspaceLeafTab(
                      fromLeafId,
                      toLeafId,
                      tabKey,
                    )
                  }
                  onToggleZoom={(leafId) =>
                    state.toggleWorkspaceZoomLeaf(leafId)
                  }
                  onPopOutTab={(leafId, tabKey) =>
                    state.popOutWorkspaceTab(leafId, tabKey)
                  }
                  onDockFloatingBack={(floatingId, targetLeafId, zone) =>
                    state.dockFloatingWorkspacePanelBack(
                      floatingId,
                      targetLeafId,
                      zone,
                    )
                  }
                  onUpdateFloatingBounds={(floatingId, bounds) =>
                    state.updateFloatingWorkspacePanelBounds(floatingId, bounds)
                  }
                  onToggleScratchpad={(open) =>
                    state.toggleWorkspaceScratchpad(open)
                  }
                  onSelectScratchpadTab={(tabKey) =>
                    state.selectWorkspaceScratchpadTab(tabKey)
                  }
                  onSendToScratchpad={(leafId, tabKey) =>
                    state.sendWorkspaceTabToScratchpad(leafId, tabKey)
                  }
                  onRecallFromScratchpad={(tabKey, targetLeafId, zone) =>
                    state.recallWorkspaceScratchpadTab(
                      tabKey,
                      targetLeafId,
                      zone,
                    )
                  }
                  onUndoLayout={() => state.undoWorkspaceLayout()}
                  renderPanel={(tab: PanelTabItem): ReactNode => {
                    if (tab.kind === "notes") {
                      const resolvedNotePath =
                        tab.notePath ?? state.activeNotePath;
                      const tabBuffer =
                        resolvedNotePath !== null
                          ? state.noteBuffersByPath[resolvedNotePath]
                          : undefined;
                      const explorerFallback =
                        resolvedNotePath !== null
                          ? findExplorerNodeByPath(
                              state.explorerSources,
                              resolvedNotePath,
                            )?.documentText
                          : undefined;
                      const tabDocumentText =
                        tabBuffer?.text ??
                        (resolvedNotePath === state.activeNotePath ||
                        tab.notePath === undefined
                          ? state.activeDocumentText
                          : (explorerFallback ?? state.activeDocumentText));
                      const resolvedTitle =
                        tab.notePath?.split(/[\\/]/).pop() ?? activeNoteTitle;
                      const isReadingMode =
                        state.editorBehavior.defaultViewMode === "reading";
                      return (
                        <div className="space-y-2">
                          {isReadingMode ? (
                            <>
                              <div
                                data-testid="kveria-reading-mode-banner"
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs"
                                style={{
                                  backgroundColor:
                                    "var(--md-secondary-container)",
                                  borderColor: "var(--border-subtle)",
                                  color: "var(--md-on-secondary-container)",
                                }}
                              >
                                <span className="inline-flex items-center gap-1.5 font-medium">
                                  <IconBookOpen size={13} />
                                  <span>{uxT.editorReadingModeBadge}</span>
                                </span>
                                <button
                                  type="button"
                                  data-testid="kveria-reading-exit-button"
                                  onClick={() =>
                                    state.updateEditorBehavior({
                                      defaultViewMode: "live-preview",
                                    })
                                  }
                                  className="kveria-btn px-2.5 py-0.5 text-[11px] font-medium"
                                >
                                  {t("workbenchTabNotes")}
                                </button>
                              </div>
                              <StreamdownMathView
                                markdown={tabDocumentText}
                                locale={state.locale}
                                theme={state.theme}
                                noteTitle={resolvedTitle}
                                showInlineTitle={
                                  state.editorBehavior.showInlineTitle
                                }
                              />
                            </>
                          ) : (
                            <>
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  data-testid="kveria-notes-reading-toggle"
                                  onClick={() =>
                                    state.updateEditorBehavior({
                                      defaultViewMode: "reading",
                                    })
                                  }
                                  className="kveria-btn px-2.5 py-0.5 text-[11px] font-medium"
                                >
                                  <IconBookOpen size={12} />
                                  <span>
                                    {uxT.editorReadingModeSwitchToReading}
                                  </span>
                                </button>
                              </div>
                              <MarkdownEditor
                                value={tabDocumentText}
                                locale={state.locale}
                                livePreviewEnabled={state.livePreviewEnabled}
                                vimEnabled={state.vimPreviewEnabled}
                                showLineNumbers={
                                  state.editorBehavior.showLineNumbers
                                }
                                spellcheck={state.editorBehavior.spellcheck}
                                autoPairBrackets={
                                  state.editorBehavior.autoPairBrackets
                                }
                                tabSize={state.editorBehavior.tabSize}
                                showInlineTitle={
                                  state.editorBehavior.showInlineTitle
                                }
                                noteTitle={resolvedTitle}
                                jumpToRequest={jumpToRequest}
                                activeCitation={state.activeCitationSpan}
                                onChange={(nextText) =>
                                  state.setNoteBufferText(
                                    tab.notePath ?? state.activeNotePath,
                                    nextText,
                                  )
                                }
                                onToggleLivePreview={(enabled) =>
                                  state.setLivePreviewEnabled(enabled)
                                }
                                onToggleVim={(enabled) =>
                                  state.setVimPreviewEnabled(enabled)
                                }
                                onCursorUtf8OffsetChange={(offset) =>
                                  state.setCursorUtf8Offset(offset)
                                }
                              />
                            </>
                          )}
                        </div>
                      );
                    }
                    if (tab.kind === "reader") {
                      return (
                        <MultimodalReader
                          locale={state.locale}
                          pages={state.readerPages}
                          anchors={state.readerAnchors}
                          bookmarks={state.readerBookmarks}
                          currentPage={state.readerCurrentPage}
                          zoomPercent={state.readerZoomPercent}
                          readingDirection={state.readerDirection}
                          twoPageSpread={state.readerTwoPageSpread}
                          activeVisualAnchorId={state.activeVisualAnchorId}
                          errorMessage={state.readerErrorMessage}
                          onPageChange={(page) =>
                            state.setReaderCurrentPage(page)
                          }
                          onZoomChange={(zoom) =>
                            state.setReaderZoomPercent(zoom)
                          }
                          onDirectionChange={(dir) =>
                            state.setReaderDirection(dir)
                          }
                          onToggleTwoPageSpread={(spread) =>
                            state.setReaderTwoPageSpread(spread)
                          }
                          onSelectVisualAnchor={(anchorId) =>
                            state.setActiveVisualAnchorId(anchorId)
                          }
                          onAddBookmark={(bm) => state.addVisualBookmark(bm)}
                          onRemoveBookmark={(bmId) =>
                            state.removeVisualBookmark(bmId)
                          }
                          onJumpToBookmark={(bm) =>
                            state.jumpToVisualBookmark(bm.id)
                          }
                        />
                      );
                    }
                    if (tab.kind === "evidence") {
                      return (
                        <EvidenceInspector
                          locale={state.locale}
                          cards={state.evidenceCards}
                          activeFilter={state.evidenceFilter}
                          onFilterChange={(filter) =>
                            state.setEvidenceFilter(filter)
                          }
                          onJumpToCard={(cardId) =>
                            state.jumpToEvidenceCard(cardId)
                          }
                          onRunRecovery={(action) => {
                            void state.runRecoveryAction(action);
                          }}
                        />
                      );
                    }
                    if (tab.kind === "terminal") {
                      return (
                        <AgentTerminalDrawer
                          locale={state.locale}
                          theme={state.theme}
                          monoFontFamily={state.appearance.monoFontFamily}
                          monoFontSizePx={state.appearance.monoFontSizePx}
                          capabilityApproved={state.ptyCapabilityApproved}
                          sessions={state.ptySessions}
                          activeSessionId={state.activePtySessionId}
                          notice={state.ptyNotice}
                          error={state.ptyError}
                          onToggleCapabilityApproval={(approved) =>
                            state.setPtyCapabilityApproved(approved)
                          }
                          onStartSession={(input) =>
                            state.openPtySession(input)
                          }
                          onSelectSession={(sessionId) =>
                            state.selectPtySession(sessionId)
                          }
                          onWriteSession={(sessionId, data) =>
                            state.writePtySession(sessionId, data)
                          }
                          onResizeSession={(sessionId, cols, rows) =>
                            state.resizePtySession(sessionId, cols, rows)
                          }
                          onClearOutput={(sessionId) =>
                            state.clearPtySessionOutput(sessionId)
                          }
                          onCloseSession={(sessionId) =>
                            state.closePtySession(sessionId)
                          }
                          onHideDrawer={() =>
                            state.toggleWorkspaceScratchpad(false)
                          }
                          onDismissBanner={() => state.dismissPtyBanner()}
                        />
                      );
                    }
                    if (tab.kind === "explorer" && state.activeVault !== null) {
                      return (
                        <VaultExplorer
                          locale={state.locale}
                          vaultName={state.activeVault.name}
                          nodes={state.explorerSources}
                          searchQuery={state.explorerSearchQuery}
                          activeNodeId={state.activeExplorerNodeId}
                          onSearchChange={(query) =>
                            state.setExplorerSearchQuery(query)
                          }
                          onToggleFolder={(folderId) =>
                            state.toggleExplorerFolder(folderId)
                          }
                          onSelectNode={(nodeId) =>
                            state.selectExplorerNode(nodeId)
                          }
                          onLocateMissingSource={(sourceNodeId) => {
                            void state.runRecoveryAction(
                              "locate-moved-folder",
                              { sourceNodeId },
                            );
                          }}
                          onIngestFiles={(files) =>
                            state.ingestDroppedFiles(files)
                          }
                          onCreateNote={(fileName) =>
                            state.createNewNote(fileName)
                          }
                          onCreateFolder={(folderName) =>
                            state.createNewFolder(folderName)
                          }
                          onOpenVault={() => state.openVaultFromDisk()}
                        />
                      );
                    }
                    if (tab.kind === "inspector") {
                      return (
                        <ContextInspectorPanel
                          locale={state.locale}
                          activeVault={state.activeVault}
                          activeTabId={state.activeTabId}
                          documentText={state.activeDocumentText}
                          activeNotePath={state.activeNotePath}
                          evidenceCards={state.evidenceCards}
                          groundedCardCount={state.groundedCardCount}
                          widthStyle="100%"
                          onSelectHeading={(offset) => {
                            state.setActiveTab("notes");
                            setJumpToRequest((prev) => ({
                              offset,
                              seq: (prev?.seq ?? 0) + 1,
                            }));
                          }}
                          onJumpToEvidenceCard={(cardId) =>
                            state.jumpToEvidenceCard(cardId)
                          }
                        />
                      );
                    }
                    return (
                      <section
                        aria-label={uxT.agentsTabTitle}
                        data-testid="kveria-agents-panel"
                        className="kveria-card space-y-3 p-4 text-xs"
                      >
                        <h2 className="text-base font-bold">
                          {uxT.agentsTabTitle}
                        </h2>
                        <p style={{ color: "var(--text-muted)" }}>
                          {uxT.agentsTabBody}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <span
                            className="rounded-lg border px-2.5 py-1 font-medium"
                            style={{
                              backgroundColor: "var(--surface-panel)",
                              borderColor: "var(--border-subtle)",
                            }}
                          >
                            {uxT.agentsRuntimeLabel}:{" "}
                            {state.privacyCostSettings.agentRuntime ===
                            "built-in"
                              ? uxT.settingsRuntimeBuiltIn
                              : uxT.settingsRuntimeExternalAcp}{" "}
                            ({state.privacyCostSettings.agentRuntime})
                          </span>
                          <span
                            className="rounded-lg border px-2.5 py-1 font-medium"
                            style={{
                              backgroundColor: "var(--surface-panel)",
                              borderColor: "var(--border-subtle)",
                            }}
                          >
                            {state.privacyCostSettings.airGapped
                              ? uxT.agentsAirGapStatusOn
                              : uxT.agentsAirGapStatusOff}
                          </span>
                          <span
                            className="rounded-lg border px-2.5 py-1 font-medium"
                            style={{
                              backgroundColor: "var(--surface-panel)",
                              borderColor: "var(--border-subtle)",
                            }}
                          >
                            {state.ptyCapabilityApproved
                              ? termT.capabilityPostureUnlocked
                              : termT.capabilityPostureLocked}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            aria-expanded={state.agentTerminalOpen}
                            onClick={() => state.toggleAgentTerminal()}
                            className="kveria-btn min-h-6 min-w-6 px-2.5 py-1 font-medium"
                          >
                            {t("workbenchAgentTerminalToggle")}
                          </button>
                        </div>
                      </section>
                    );
                  }}
                />
              </div>
            )}
          </section>

          {state.agentTerminalOpen && (
            <AgentTerminalDrawer
              locale={state.locale}
              theme={state.theme}
              monoFontFamily={state.appearance.monoFontFamily}
              monoFontSizePx={state.appearance.monoFontSizePx}
              capabilityApproved={state.ptyCapabilityApproved}
              sessions={state.ptySessions}
              activeSessionId={state.activePtySessionId}
              notice={state.ptyNotice}
              error={state.ptyError}
              onToggleCapabilityApproval={(approved) =>
                state.setPtyCapabilityApproved(approved)
              }
              onStartSession={(input) => state.openPtySession(input)}
              onSelectSession={(sessionId) => state.selectPtySession(sessionId)}
              onWriteSession={(sessionId, data) =>
                state.writePtySession(sessionId, data)
              }
              onResizeSession={(sessionId, cols, rows) =>
                state.resizePtySession(sessionId, cols, rows)
              }
              onClearOutput={(sessionId) =>
                state.clearPtySessionOutput(sessionId)
              }
              onCloseSession={(sessionId) => state.closePtySession(sessionId)}
              onHideDrawer={() => state.toggleAgentTerminal()}
              onDismissBanner={() => state.dismissPtyBanner()}
            />
          )}
        </main>

        {state.inspectorOpen && (
          <>
            <ResizeDivider
              orientation="vertical"
              ratio={state.workspaceLayout.inspectorRatio}
              minRatio={0.12}
              maxRatio={0.4}
              invertDelta
              ariaLabel={uxT.wmResizeRightInspector}
              testId="kveria-right-inspector-divider"
              containerRef={shellColumnsRef}
              onRatioChange={(nextRatio, recordHistory) =>
                state.resizeInspectorRatio(nextRatio, recordHistory)
              }
            />
            <ContextInspectorPanel
              locale={state.locale}
              activeVault={state.activeVault}
              activeTabId={state.activeTabId}
              documentText={state.activeDocumentText}
              activeNotePath={state.activeNotePath}
              evidenceCards={state.evidenceCards}
              groundedCardCount={state.groundedCardCount}
              widthStyle={`${state.workspaceLayout.inspectorRatio * 100}%`}
              onSelectHeading={(offset) => {
                state.setActiveTab("notes");
                setJumpToRequest((prev) => ({
                  offset,
                  seq: (prev?.seq ?? 0) + 1,
                }));
              }}
              onJumpToEvidenceCard={(cardId) =>
                state.jumpToEvidenceCard(cardId)
              }
            />
          </>
        )}
      </div>

      <CommandPaletteDialog
        open={state.commandPaletteOpen}
        locale={state.locale}
        mode={state.commandPaletteMode}
        items={commandPaletteItems}
        onClose={() => state.setCommandPaletteOpen(false)}
      />

      <VaultGrepDialog
        open={state.vaultGrepOpen}
        locale={state.locale}
        query={state.vaultGrepQuery}
        mode={state.vaultGrepMode}
        caseSensitive={state.vaultGrepCaseSensitive}
        loading={state.vaultGrepLoading}
        error={state.vaultGrepError}
        result={state.vaultGrepResult}
        onClose={() => state.setVaultGrepOpen(false)}
        onQueryChange={(query) => state.setVaultGrepQuery(query)}
        onModeChange={(mode) => state.setVaultGrepMode(mode)}
        onCaseSensitiveChange={(cs) => state.setVaultGrepCaseSensitive(cs)}
        onSearch={(overrides) => state.runVaultGrep(overrides)}
        onSelectMatch={(match, openInNewTab) =>
          state.jumpToVaultGrepMatch(match, openInNewTab)
        }
      />

      <SettingsDialog
        open={state.settingsOpen}
        activeSection={state.settingsSection}
        locale={state.locale}
        theme={state.theme}
        appearance={state.appearance}
        avatar={state.avatar}
        editorBehavior={state.editorBehavior}
        vimPreviewEnabled={state.vimPreviewEnabled}
        keymapOverrides={state.keymapOverrides}
        workspaceWm={state.workspaceWm}
        hardwareAcceleration={state.hardwareAcceleration}
        hardwareAccelerationRestartRequired={
          state.hardwareAccelerationRestartRequired
        }
        gpuStatus={state.gpuStatus}
        privacyCost={state.privacyCostSettings}
        plugins={state.installedPlugins}
        pluginNotice={state.pluginNotice}
        pluginError={state.pluginError}
        onClose={() => state.setSettingsOpen(false)}
        onSelectSection={(section) => state.setSettingsSection(section)}
        onSelectLocale={(locale) => state.selectLocale(locale)}
        onSelectTheme={(theme) => state.selectTheme(theme)}
        onUpdateAppearance={(patch) => state.updateAppearance(patch)}
        onUpdateAvatar={(nextAvatar) => state.updateAvatar(nextAvatar)}
        onUpdateEditorBehavior={(patch) => state.updateEditorBehavior(patch)}
        onToggleVimPreview={(enabled) => state.setVimPreviewEnabled(enabled)}
        onUpdateKeymapOverrides={(overrides) =>
          state.updateKeymapOverrides(overrides)
        }
        onUpdateWorkspaceWm={(patch) => state.updateWorkspaceWm(patch)}
        onToggleHardwareAcceleration={(enabled) => {
          void state.setHardwareAcceleration(enabled);
        }}
        onRunVaultDoctor={() => {
          void state.runRecoveryAction("verify-citations");
        }}
        onUpdatePrivacyCost={(patch) => state.updatePrivacyCostSettings(patch)}
        onTogglePlugin={(pluginId) => state.togglePluginEnabled(pluginId)}
        onImportKvpkg={(bundlePathOrName) => {
          void state.importLocalKvpkgPlugin(bundlePathOrName);
        }}
        onDismissPluginBanner={() => state.dismissPluginBanner()}
      />
    </div>
  );
}

/** Props accepted by `FloatingWindowShell`. */
export interface FloatingWindowShellProps {
  readonly state: WorkbenchState;
  readonly params: FloatingWindowParams;
}

/**
 * Focused single-panel surface rendered when Electron opens a detached
 * `BrowserWindow` via `?floating=1&panel=...&title=...`.
 *
 * @param props Current workbench state and parsed floating window parameters.
 * @returns Sandboxed focused floating panel layout with Close / Dock Back controls.
 */
export function FloatingWindowShell({
  state,
  params,
}: FloatingWindowShellProps) {
  const uxT = getWorkbenchTranslations(state.locale);
  const t = createTranslator(state.locale);

  const loadNotePathIntoBuffer = state.loadNotePathIntoBuffer;

  useEffect(() => {
    if (params.panel === "notes" && params.notePath !== undefined) {
      void loadNotePathIntoBuffer(params.notePath);
    }
  }, [
    params.panel,
    params.notePath,
    state.hydrated,
    state.activeVault,
    loadNotePathIntoBuffer,
  ]);

  const notifyMainAndClose = async (
    restoreToLayout: boolean,
  ): Promise<void> => {
    const bridge = getKveriaBridge();
    if (bridge?.dockBackPanel !== undefined && params.windowId !== undefined) {
      try {
        await bridge.dockBackPanel({
          windowId: params.windowId,
          panel: params.panel,
          title: params.title,
          ...(params.notePath !== undefined
            ? { notePath: params.notePath }
            : {}),
          restoreToLayout,
        });
      } catch {
        // Proceed with closing window even if IPC target already closed.
      }
    }
    if (typeof window !== "undefined" && typeof window.close === "function") {
      window.close();
    }
  };

  const floatingNotePath = params.notePath ?? state.activeNotePath;
  const floatingBufferText =
    floatingNotePath !== null
      ? (state.noteBuffersByPath[floatingNotePath]?.text ??
        findExplorerNodeByPath(state.explorerSources, floatingNotePath)
          ?.documentText ??
        state.activeDocumentText)
      : state.activeDocumentText;

  return (
    <div
      data-testid="kveria-detached-floating-shell"
      data-panel={params.panel}
      className="flex min-h-screen flex-col"
      style={{
        backgroundColor: "var(--surface-canvas)",
        color: "var(--text-primary)",
      }}
    >
      <header
        className="flex items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
            style={{
              backgroundColor: "var(--md-secondary-container)",
              borderColor: "var(--border-subtle)",
              color: "var(--md-on-secondary-container)",
            }}
          >
            {uxT.wmFloatingWindowBadge}
          </span>
          <h1 className="truncate text-sm font-semibold">{params.title}</h1>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="kveria-detached-dock-back"
            onClick={() => {
              void notifyMainAndClose(true);
            }}
            className="kveria-btn kveria-btn-tonal px-2.5 py-1 text-xs font-medium"
          >
            {uxT.wmDockBack}
          </button>
          <button
            type="button"
            data-testid="kveria-detached-close"
            onClick={() => {
              void notifyMainAndClose(false);
            }}
            className="kveria-btn px-2.5 py-1 text-xs font-medium"
          >
            {uxT.wmFloatingClose}
          </button>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col p-4">
        {params.panel === "notes" &&
          (state.editorBehavior.defaultViewMode === "reading" ? (
            <StreamdownMathView
              markdown={floatingBufferText}
              locale={state.locale}
              theme={state.theme}
              noteTitle={params.notePath?.split(/[\\/]/).pop() ?? params.title}
              showInlineTitle={state.editorBehavior.showInlineTitle}
            />
          ) : (
            <MarkdownEditor
              value={floatingBufferText}
              locale={state.locale}
              livePreviewEnabled={state.livePreviewEnabled}
              vimEnabled={state.vimPreviewEnabled}
              showLineNumbers={state.editorBehavior.showLineNumbers}
              spellcheck={state.editorBehavior.spellcheck}
              autoPairBrackets={state.editorBehavior.autoPairBrackets}
              tabSize={state.editorBehavior.tabSize}
              showInlineTitle={state.editorBehavior.showInlineTitle}
              noteTitle={params.notePath?.split(/[\\/]/).pop() ?? params.title}
              activeCitation={state.activeCitationSpan}
              onChange={(nextText) =>
                state.setNoteBufferText(floatingNotePath, nextText)
              }
              onToggleLivePreview={(enabled) =>
                state.setLivePreviewEnabled(enabled)
              }
              onToggleVim={(enabled) => state.setVimPreviewEnabled(enabled)}
              onCursorUtf8OffsetChange={(offset) =>
                state.setCursorUtf8Offset(offset)
              }
            />
          ))}
        {params.panel === "reader" && (
          <MultimodalReader
            locale={state.locale}
            pages={state.readerPages}
            anchors={state.readerAnchors}
            bookmarks={state.readerBookmarks}
            currentPage={state.readerCurrentPage}
            zoomPercent={state.readerZoomPercent}
            readingDirection={state.readerDirection}
            twoPageSpread={state.readerTwoPageSpread}
            activeVisualAnchorId={state.activeVisualAnchorId}
            errorMessage={state.readerErrorMessage}
            onPageChange={(page) => state.setReaderCurrentPage(page)}
            onZoomChange={(zoom) => state.setReaderZoomPercent(zoom)}
            onDirectionChange={(dir) => state.setReaderDirection(dir)}
            onToggleTwoPageSpread={(spread) =>
              state.setReaderTwoPageSpread(spread)
            }
            onSelectVisualAnchor={(anchorId) =>
              state.setActiveVisualAnchorId(anchorId)
            }
            onAddBookmark={(bm) => state.addVisualBookmark(bm)}
            onRemoveBookmark={(bmId) => state.removeVisualBookmark(bmId)}
            onJumpToBookmark={(bm) => state.jumpToVisualBookmark(bm.id)}
          />
        )}
        {params.panel === "evidence" && (
          <EvidenceInspector
            locale={state.locale}
            cards={state.evidenceCards}
            activeFilter={state.evidenceFilter}
            onFilterChange={(filter) => state.setEvidenceFilter(filter)}
            onJumpToCard={(cardId) => state.jumpToEvidenceCard(cardId)}
            onRunRecovery={(action) => {
              void state.runRecoveryAction(action);
            }}
          />
        )}
        {params.panel === "terminal" && (
          <AgentTerminalDrawer
            locale={state.locale}
            theme={state.theme}
            monoFontFamily={state.appearance.monoFontFamily}
            monoFontSizePx={state.appearance.monoFontSizePx}
            capabilityApproved={state.ptyCapabilityApproved}
            sessions={state.ptySessions}
            activeSessionId={state.activePtySessionId}
            notice={state.ptyNotice}
            error={state.ptyError}
            onToggleCapabilityApproval={(approved) =>
              state.setPtyCapabilityApproved(approved)
            }
            onStartSession={(input) => state.openPtySession(input)}
            onSelectSession={(sessionId) => state.selectPtySession(sessionId)}
            onWriteSession={(sessionId, data) =>
              state.writePtySession(sessionId, data)
            }
            onResizeSession={(sessionId, cols, rows) =>
              state.resizePtySession(sessionId, cols, rows)
            }
            onClearOutput={(sessionId) =>
              state.clearPtySessionOutput(sessionId)
            }
            onCloseSession={(sessionId) => state.closePtySession(sessionId)}
            onHideDrawer={() => {
              void notifyMainAndClose(false);
            }}
            onDismissBanner={() => state.dismissPtyBanner()}
          />
        )}
        {params.panel === "agents" && (
          <section
            aria-label={uxT.agentsTabTitle}
            data-testid="kveria-agents-panel"
            className="kveria-card space-y-3 p-4 text-xs"
          >
            <h2 className="text-base font-bold">{uxT.agentsTabTitle}</h2>
            <p style={{ color: "var(--text-muted)" }}>{uxT.agentsTabBody}</p>
            <p className="font-medium">
              {t("workbenchTabAgents")}:{" "}
              {state.privacyCostSettings.agentRuntime}
            </p>
          </section>
        )}
        {params.panel === "inspector" && (
          <ContextInspectorPanel
            locale={state.locale}
            activeVault={state.activeVault}
            activeTabId={state.activeTabId}
            documentText={state.activeDocumentText}
            activeNotePath={state.activeNotePath}
            evidenceCards={state.evidenceCards}
            groundedCardCount={state.groundedCardCount}
            widthStyle="100%"
            onSelectHeading={() => undefined}
            onJumpToEvidenceCard={(cardId) => state.jumpToEvidenceCard(cardId)}
          />
        )}
        {params.panel === "explorer" && state.activeVault !== null && (
          <VaultExplorer
            locale={state.locale}
            vaultName={state.activeVault.name}
            nodes={state.explorerSources}
            searchQuery={state.explorerSearchQuery}
            activeNodeId={state.activeExplorerNodeId}
            viewMode={state.explorerViewMode}
            itemCustomizations={state.itemCustomizations}
            fileGroups={state.fileGroups}
            evidenceCards={state.evidenceCards}
            activeNotePath={state.activeNotePath}
            activeDocumentText={state.activeDocumentText}
            onSearchChange={(query) => state.setExplorerSearchQuery(query)}
            onToggleFolder={(folderId) => state.toggleExplorerFolder(folderId)}
            onSelectNode={(nodeId) => state.selectExplorerNode(nodeId)}
            onLocateMissingSource={(sourceNodeId) => {
              void state.runRecoveryAction("locate-moved-folder", {
                sourceNodeId,
              });
            }}
            onIngestFiles={(files) => state.ingestDroppedFiles(files)}
            onChangeViewMode={(mode) => state.setExplorerViewMode(mode)}
            onUpdateItemCustomization={(itemPath, next) =>
              state.updateItemCustomization(itemPath, next)
            }
            onCreateFileGroup={(input) => state.createFileGroup(input)}
            onToggleFileGroupCollapsed={(groupId) =>
              state.toggleFileGroupCollapsed(groupId)
            }
            onToggleGroupMembership={(groupId, itemPath) =>
              state.toggleFileGroupMembership(groupId, itemPath)
            }
            onDeleteFileGroup={(groupId) => state.deleteFileGroup(groupId)}
            onSelectEvidenceCard={(cardId) => state.jumpToEvidenceCard(cardId)}
          />
        )}
      </main>
    </div>
  );
}
