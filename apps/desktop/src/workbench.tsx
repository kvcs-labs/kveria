import { useState } from "react";
import { createTranslator } from "@kveria/core";
import { MarkdownEditor } from "./editor/index.ts";
import { MultimodalReader, getReaderTranslations } from "./reader/index.ts";
import type { WorkbenchState, WorkbenchTabId } from "./store.ts";

/** Props accepted by `WorkbenchShell`. */
export interface WorkbenchShellProps {
  readonly state: WorkbenchState;
}

/**
 * Main Kveria desktop shell rendering WAI-ARIA tabs, Vault empty state,
 * Obsidian-style Vim preview ex-command input, QCCE grounding summary badge,
 * and collapsible Agent Multiplexer Terminal drawer (`node-pty` + `xterm.js`).
 *
 * @param props Current Zustand workbench state snapshot.
 * @returns Accessible multi-pane React workbench tree.
 */
export function WorkbenchShell({ state }: WorkbenchShellProps) {
  const t = createTranslator(state.locale);
  const readerT = getReaderTranslations(state.locale);
  const [vimInput, setVimInput] = useState("");

  const tabs: readonly {
    readonly id: WorkbenchTabId;
    readonly label: string;
  }[] = [
    { id: "notes", label: t("workbenchTabNotes") },
    { id: "reader", label: readerT.tabLabel },
    { id: "evidence", label: t("workbenchTabEvidence") },
    { id: "agents", label: t("workbenchTabAgents") },
  ];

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
        className="flex items-center justify-between border-b px-4 py-2 text-xs"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex items-center gap-3">
          <strong>{t("appTitle")}</strong>
          <span>
            {t("workbenchCommandPaletteHint", { shortcut: "Mod+Shift+P" })}
          </span>
          <span>
            {t("workbenchQcceBadge", { count: state.groundedCardCount })}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span>
            {state.vimPreviewEnabled
              ? t("workbenchVimActive")
              : t("workbenchVimInactive")}
          </span>
          <button
            type="button"
            aria-expanded={state.agentTerminalOpen}
            onClick={() => state.toggleAgentTerminal()}
            className="rounded border px-2 py-1"
          >
            {t("workbenchAgentTerminalToggle")}
          </button>
        </div>
      </header>

      <div className="flex flex-1">
        <aside
          aria-label={t("workbenchSidebarTitle")}
          className="w-64 border-r p-3 text-sm"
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
            <div className="space-y-1 text-xs">
              <div className="font-semibold">{state.activeVault.name}</div>
              {state.activeVault.sources.map((src) => (
                <div key={src.id} style={{ color: "var(--text-muted)" }}>
                  {src.label} ({src.rootUri})
                </div>
              ))}
            </div>
          )}
        </aside>

        <main className="flex flex-1 flex-col p-4">
          <div
            role="tablist"
            aria-label={t("appTitle")}
            className="flex gap-2 border-b pb-2"
          >
            {tabs.map((tab) => {
              const selected = state.activeTabId === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`kveria-tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls={`kveria-panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => state.setActiveTab(tab.id)}
                  className="rounded border px-3 py-1 text-sm"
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
                    className="rounded border px-3 py-1.5 text-sm font-semibold"
                  >
                    {t("workbenchCreateQuickstartButton")}
                  </button>
                  <button
                    type="button"
                    className="rounded border px-3 py-1.5 text-sm"
                  >
                    {t("workbenchOpenVaultButton")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-lg border p-4">
                  <h2 className="font-semibold">{state.activeVault.name}</h2>
                  <form
                    className="mt-3 flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      state.enableVimPreviewWithCommand(vimInput);
                    }}
                  >
                    <input
                      type="text"
                      value={vimInput}
                      onChange={(event) => setVimInput(event.target.value)}
                      placeholder={t("workbenchVimPromptPlaceholder")}
                      className="flex-1 rounded border px-2 py-1 text-xs"
                    />
                    <button
                      type="submit"
                      className="rounded border px-3 py-1 text-xs"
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
              </div>
            )}
          </section>

          {state.agentTerminalOpen && (
            <section
              aria-label={t("workbenchAgentTerminalTitle")}
              className="mt-4 rounded-lg border p-3 text-xs"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div className="font-semibold">
                {t("workbenchAgentTerminalTitle")}
              </div>
              <div style={{ color: "var(--text-muted)" }}>
                {t("workbenchAgentTerminalSubtitle")}
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
