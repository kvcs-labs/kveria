import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createTranslator } from "@kveria/core";
import { MarkdownEditor } from "./editor/index.ts";
import { MultimodalReader, getReaderTranslations } from "./reader/index.ts";
import type { WorkbenchState, WorkbenchTabId } from "./store.ts";
import {
  AgentTerminalDrawer,
  getTerminalTranslations,
} from "./terminal/index.ts";
import {
  EvidenceInspector,
  RecoveryBar,
  SettingsDialog,
  VaultExplorer,
  getWorkbenchTranslations,
} from "./workbench/index.ts";
import type { KveriaRendererBridge } from "./workbench/types.ts";

/** Props accepted by `WorkbenchShell`. */
export interface WorkbenchShellProps {
  readonly state: WorkbenchState;
}

/**
 * Main Kveria desktop shell rendering WAI-ARIA tabs with keyboard arrow navigation,
 * multi-source `VaultExplorer`, `RecoveryBar`, `EvidenceInspector`,
 * `SettingsDialog`, Obsidian-style Vim preview ex-command input, QCCE grounding
 * summary badge, and collapsible Agent Multiplexer Terminal drawer.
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
  const tabRefs = useRef<
    Partial<Record<WorkbenchTabId, HTMLButtonElement | null>>
  >({});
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
    const bridge = (
      globalThis as {
        readonly window?: { readonly kveria?: KveriaRendererBridge };
      }
    ).window?.kveria;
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
    return () => {
      unsubData?.();
      unsubExit?.();
    };
  }, []);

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
    event: KeyboardEvent<HTMLButtonElement>,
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

  return (
    <div
      data-theme={state.theme}
      className="flex min-h-screen flex-col"
      style={{
        backgroundColor: "var(--surface-canvas)",
        color: "var(--text-primary)",
      }}
    >
      <header
        className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <strong>{t("appTitle")}</strong>
          <span>
            {t("workbenchCommandPaletteHint", { shortcut: "Mod+Shift+P" })}
          </span>
          <span>
            {t("workbenchQcceBadge", { count: state.groundedCardCount })}
          </span>
          {state.privacyCostSettings.airGapped && (
            <span
              data-testid="kveria-header-airgap-badge"
              className="rounded border px-2 py-0.5 text-[11px] font-semibold"
              style={{
                backgroundColor: "var(--surface-k5-highlight)",
                borderColor: "var(--border-k5-highlight)",
              }}
            >
              {uxT.settingsAirGapHeaderBadge}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span>
            {state.vimPreviewEnabled
              ? t("workbenchVimActive")
              : t("workbenchVimInactive")}
          </span>
          <button
            type="button"
            aria-expanded={state.agentTerminalOpen}
            onClick={() => state.toggleAgentTerminal()}
            className="min-h-6 min-w-6 rounded border px-2 py-1"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            {t("workbenchAgentTerminalToggle")}
          </button>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => state.setSettingsOpen(true)}
            className="min-h-6 min-w-6 rounded border px-2.5 py-1 font-medium"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            {uxT.settingsOpenButton}
          </button>
        </div>
      </header>

      <div className="flex flex-1">
        <aside
          aria-label={t("workbenchSidebarTitle")}
          className="w-72 border-r p-3 text-sm"
          style={{
            backgroundColor: "var(--surface-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <h2 className="mb-2 font-semibold">{t("workbenchSidebarTitle")}</h2>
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
              onSearchChange={(query) => state.setExplorerSearchQuery(query)}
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
            />
          )}
        </aside>

        <main className="flex flex-1 flex-col p-4">
          <div
            role="tablist"
            aria-label={t("appTitle")}
            className="flex gap-2 border-b pb-2"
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
                  className="min-h-7 min-w-6 rounded border px-3 py-1 text-sm"
                  style={{ borderColor: "var(--border-subtle)" }}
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
              <div className="rounded-lg border p-6">
                <h1 className="text-lg font-bold">
                  {t("workbenchEmptyTitle")}
                </h1>
                <p
                  className="mt-2 text-sm"
                  style={{ color: "var(--text-muted)" }}
                >
                  {t("workbenchEmptyBody", { profileDir: state.profileDir })}
                </p>
                <div className="mt-4 flex gap-3">
                  <button
                    type="button"
                    onClick={() => state.openQuickstartVault()}
                    className="min-h-8 min-w-6 rounded border px-3 py-1.5 text-sm font-semibold"
                    style={{ borderColor: "var(--accent-primary)" }}
                  >
                    {t("workbenchCreateQuickstartButton")}
                  </button>
                  <button
                    type="button"
                    onClick={() => state.setSettingsOpen(true)}
                    className="min-h-8 min-w-6 rounded border px-3 py-1.5 text-sm"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    {t("workbenchOpenVaultButton")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-lg border p-4">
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
                      className="min-h-7 flex-1 rounded border px-2 py-1 text-xs"
                    />
                    <button
                      type="submit"
                      className="min-h-7 min-w-6 rounded border px-3 py-1 text-xs"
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

                {state.activeTabId === "notes" && (
                  <MarkdownEditor
                    value={state.activeDocumentText}
                    locale={state.locale}
                    livePreviewEnabled={state.livePreviewEnabled}
                    vimEnabled={state.vimPreviewEnabled}
                    activeCitation={state.activeCitationSpan}
                    onChange={(nextText) =>
                      state.setActiveDocumentText(nextText)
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
                )}
                {state.activeTabId === "reader" && (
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
                    onRemoveBookmark={(bmId) =>
                      state.removeVisualBookmark(bmId)
                    }
                    onJumpToBookmark={(bm) => state.jumpToVisualBookmark(bm.id)}
                  />
                )}
                {state.activeTabId === "evidence" && (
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
                {state.activeTabId === "agents" && (
                  <section
                    aria-label={uxT.agentsTabTitle}
                    data-testid="kveria-agents-panel"
                    className="space-y-3 rounded-lg border p-4 text-xs"
                    style={{
                      backgroundColor: "var(--surface-panel)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <h2 className="text-base font-bold">
                      {uxT.agentsTabTitle}
                    </h2>
                    <p style={{ color: "var(--text-muted)" }}>
                      {uxT.agentsTabBody}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <span
                        className="rounded border px-2 py-1 font-medium"
                        style={{
                          backgroundColor: "var(--surface-elevated)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        {uxT.agentsRuntimeLabel}:{" "}
                        {state.privacyCostSettings.agentRuntime === "built-in"
                          ? uxT.settingsRuntimeBuiltIn
                          : uxT.settingsRuntimeExternalAcp}{" "}
                        ({state.privacyCostSettings.agentRuntime})
                      </span>
                      <span
                        className="rounded border px-2 py-1 font-medium"
                        style={{
                          backgroundColor: "var(--surface-elevated)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        {state.privacyCostSettings.airGapped
                          ? uxT.agentsAirGapStatusOn
                          : uxT.agentsAirGapStatusOff}
                      </span>
                      <span
                        className="rounded border px-2 py-1 font-medium"
                        style={{
                          backgroundColor: "var(--surface-elevated)",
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
                        className="min-h-6 min-w-6 rounded border px-2.5 py-1 font-medium"
                        style={{
                          backgroundColor: "var(--surface-elevated)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        {t("workbenchAgentTerminalToggle")}
                      </button>
                    </div>
                  </section>
                )}
              </div>
            )}
          </section>

          {state.agentTerminalOpen && (
            <AgentTerminalDrawer
              locale={state.locale}
              theme={state.theme}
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
      </div>

      <SettingsDialog
        open={state.settingsOpen}
        locale={state.locale}
        theme={state.theme}
        privacyCost={state.privacyCostSettings}
        plugins={state.installedPlugins}
        pluginNotice={state.pluginNotice}
        pluginError={state.pluginError}
        onClose={() => state.setSettingsOpen(false)}
        onSelectLocale={(locale) => state.selectLocale(locale)}
        onSelectTheme={(theme) => state.selectTheme(theme)}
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
