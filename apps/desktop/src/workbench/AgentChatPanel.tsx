import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createTranslator } from "@kveria/core";
import { StreamdownMathView } from "@kveria/editor";
import { getTerminalTranslations } from "@kveria/terminal";
import type { WorkbenchState } from "../store.ts";
import {
  estimateComposerCost,
  filterAgentSlashCommands,
  resolveAgentProviderPresets,
  type AgentSlashCommandEntry,
} from "./agent-chat-helpers.ts";
import { ContextInspectorPanel } from "./ContextInspectorPanel.tsx";
import { getWorkbenchTranslations } from "./i18n.ts";
import {
  IconCheck,
  IconChevronRight,
  IconClose,
  IconCommand,
  IconCpu,
  IconExternalWindow,
  IconLayers,
  IconPlus,
  IconRefresh,
  IconShield,
  IconSparkles,
  IconTerminal,
} from "./Icons.tsx";
import type { AgentChatCitationItem, AgentChatSessionState } from "./types.ts";

/** Props accepted by `AgentChatPanel`. */
export interface AgentChatPanelProps {
  readonly state: WorkbenchState;
  readonly sessionId?: string;
  readonly leafId?: string;
  readonly onJumpToCitation?: (citation: AgentChatCitationItem) => void;
}

function buildFallbackSession(
  sessionId: string,
  state: WorkbenchState,
): AgentChatSessionState {
  const presets = resolveAgentProviderPresets(state.profile);
  const preset =
    presets.find((p) => p.id === state.agentSelectedProviderId) ?? presets[0]!;
  const now = new Date().toISOString();
  return {
    sessionId,
    title: state.locale === "zh-CN" ? "主会话" : "Primary Session",
    runtimeKind: state.privacyCostSettings.agentRuntime,
    providerId: preset.id,
    model: preset.model,
    status: "idle",
    activeRunId: null,
    messages: [],
    activeSkills: [],
    cumulativeSessionUsd: 0,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * First-class `@kveria/panel-wm` Agent Chat Panel supporting live streaming
 * Markdown + `@vectojs/tex` math via `StreamdownMathView`, upfront cost
 * estimation, clickable K-5 evidence citations, QCCE synthesis handoff chips,
 * keyboard-navigable `/` slash command menu, `/fork` side-by-side branching,
 * and inline Option 3A approval cards.
 *
 * @param props Workbench store snapshot, optional bound session/leaf IDs, and citation jump callback.
 * @returns Accessible Agent Chat panel surface.
 */
export function AgentChatPanel({
  state,
  sessionId,
  leafId,
  onJumpToCitation,
}: AgentChatPanelProps) {
  const t = createTranslator(state.locale);
  const uxT = getWorkbenchTranslations(state.locale);
  const termT = getTerminalTranslations(state.locale);

  const effectiveSessionId = sessionId ?? state.activeAgentSessionId;
  const session =
    state.agentSessionStatesById[effectiveSessionId] ??
    buildFallbackSession(effectiveSessionId, state);

  const [draft, setDraft] = useState("");
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);

  const composerInputId = useId();
  const providerSelectId = useId();
  const sessionSelectId = useId();
  const slashListboxId = useId();
  const contextPopoverId = useId();
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const contextBadgeRef = useRef<HTMLButtonElement | null>(null);
  const [contextPopoverOpen, setContextPopoverOpen] = useState(false);

  const providerPresets = useMemo(
    () =>
      resolveAgentProviderPresets(
        state.profile,
        state.activePluginContributions,
      ),
    [state.profile, state.activePluginContributions],
  );
  const effectiveProviderId =
    session.providerId ?? state.agentSelectedProviderId;
  const activePreset = useMemo(
    () =>
      providerPresets.find((p) => p.id === effectiveProviderId) ??
      providerPresets[0]!,
    [providerPresets, effectiveProviderId],
  );

  const slashMatches = useMemo(
    () => (slashDismissed ? [] : filterAgentSlashCommands(draft)),
    [draft, slashDismissed],
  );
  const slashMenuOpen = slashMatches.length > 0;
  const activeSlashCommand = slashMenuOpen
    ? slashMatches[slashIndex]
    : undefined;

  useEffect(() => {
    setSlashIndex((prev) =>
      slashMatches.length === 0 ? 0 : Math.min(prev, slashMatches.length - 1),
    );
  }, [slashMatches.length]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView?.({ block: "end" });
  }, [session.messages.length, session.status]);

  const composerEstimate = useMemo(
    () =>
      estimateComposerCost(
        draft,
        state.pendingSynthesisContext,
        activePreset,
        state.privacyCostSettings.airGapped,
        state.locale,
      ),
    [
      draft,
      state.pendingSynthesisContext,
      activePreset,
      state.privacyCostSettings.airGapped,
      state.locale,
    ],
  );

  const isRunning =
    session.status === "running" || session.status === "awaiting_approval";

  const submitPromptText = async (rawText: string): Promise<void> => {
    if (isRunning) {
      return;
    }
    const trimmed = rawText.trim();
    if (trimmed.length === 0 && state.pendingSynthesisContext === null) {
      return;
    }
    setDraft("");
    setSlashDismissed(false);
    await state.sendAgentPrompt(trimmed, {
      sessionId: session.sessionId,
      targetLeafId: leafId,
      includeSynthesisContext: true,
    });
  };

  const applySlashCommand = (
    cmd: AgentSlashCommandEntry,
    mode: "execute-if-ready" | "complete",
  ): void => {
    const trimmed = draft.trim();
    const firstToken = trimmed.slice(1).split(/\s+/, 1)[0]?.toLowerCase() ?? "";
    const hasExplicitArgs =
      firstToken === cmd.name && trimmed.slice(1).trim().includes(" ");

    if (mode === "execute-if-ready" && (hasExplicitArgs || !cmd.requiresArgs)) {
      const commandText = hasExplicitArgs ? trimmed : `/${cmd.name}`;
      void submitPromptText(commandText);
      return;
    }

    setDraft(cmd.template);
    setSlashDismissed(true);
    composerRef.current?.focus();
  };

  const handleComposerKeyDown = (
    event: ReactKeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    if (slashMenuOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSlashIndex((prev) => (prev + 1) % slashMatches.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSlashIndex(
          (prev) => (prev - 1 + slashMatches.length) % slashMatches.length,
        );
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setSlashDismissed(true);
        return;
      }
      if (event.key === "Tab") {
        const chosen = slashMatches[slashIndex];
        if (chosen !== undefined) {
          event.preventDefault();
          applySlashCommand(chosen, "complete");
        }
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        const chosen = slashMatches[slashIndex];
        if (chosen !== undefined) {
          event.preventDefault();
          applySlashCommand(chosen, "execute-if-ready");
        }
        return;
      }
    }

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitPromptText(draft);
    }
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submitPromptText(draft);
  };

  const handleJumpCitation = (citation: AgentChatCitationItem): void => {
    if (onJumpToCitation !== undefined) {
      onJumpToCitation(citation);
      return;
    }
    state.jumpToAgentCitation(citation);
  };

  const latestUsageMessage = [...session.messages]
    .reverse()
    .find(
      (message) =>
        message.role === "assistant" &&
        message.usageActual?.totalTokens !== undefined,
    );
  const contextInspectSession =
    state.contextInspectBySessionId[session.sessionId]?.session ?? null;
  const contextBadgeTokens =
    latestUsageMessage?.usageActual?.totalTokens ??
    (contextInspectSession !== null
      ? contextInspectSession.totals.totalInputTokens +
        contextInspectSession.totals.totalOutputTokens
      : 0);
  const contextBadgeText =
    contextBadgeTokens > 0
      ? uxT.agentContextBadgeTokensFormat.replace(
          "{tokens}",
          String(contextBadgeTokens),
        )
      : uxT.agentContextBadgeLabel;

  const handleContextPopoverKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ): void => {
    if (event.key === "Escape" && contextPopoverOpen) {
      event.preventDefault();
      event.stopPropagation();
      setContextPopoverOpen(false);
      contextBadgeRef.current?.focus();
    }
  };

  return (
    <section
      aria-label={uxT.agentsTabTitle}
      data-testid="kveria-agents-panel"
      data-session-id={session.sessionId}
      className="flex min-h-0 flex-1 flex-col overflow-hidden text-xs"
      style={{
        backgroundColor: "var(--surface-canvas)",
        color: "var(--text-primary)",
      }}
    >
      <h1 className="sr-only">{uxT.agentsTabTitle}</h1>

      {/* Compact Top Control Bar */}
      <header
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 font-semibold">
            <IconLayers size={14} />
            <span>{uxT.agentChatTitle}</span>
          </div>

          <label htmlFor={providerSelectId} className="sr-only">
            {uxT.agentProviderLabel}
          </label>
          <select
            id={providerSelectId}
            data-testid="kveria-agent-provider-select"
            aria-label={uxT.agentProviderLabel}
            value={activePreset.id}
            onChange={(event) =>
              state.selectAgentProvider(event.target.value, session.sessionId)
            }
            className="min-h-7 rounded-lg border px-2 py-1 text-[11px] font-medium"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            {providerPresets.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.pluginId !== undefined
                  ? `[${uxT.agentProviderPluginBadge}] `
                  : ""}
                {preset.label} · {preset.model}
              </option>
            ))}
          </select>

          {activePreset.pluginId !== undefined && (
            <span
              data-testid="kveria-agent-plugin-provider-badge"
              className="kveria-pill-chip text-[11px] font-medium"
            >
              {uxT.agentProviderPluginBadge}:{" "}
              {activePreset.pluginName ?? activePreset.pluginId}
            </span>
          )}

          <span
            data-testid="kveria-agent-runtime-badge"
            className="kveria-pill-chip text-[11px] font-medium"
          >
            <IconCpu size={11} />
            <span>
              {uxT.agentsRuntimeLabel}:{" "}
              {state.privacyCostSettings.agentRuntime === "built-in"
                ? uxT.settingsRuntimeBuiltIn
                : uxT.settingsRuntimeExternalAcp}{" "}
              ({state.privacyCostSettings.agentRuntime})
            </span>
          </span>

          <span
            data-testid="kveria-agent-airgap-badge"
            className="kveria-pill-chip text-[11px] font-medium"
            style={{
              borderColor: state.privacyCostSettings.airGapped
                ? "var(--status-warning)"
                : "var(--status-success)",
              color: state.privacyCostSettings.airGapped
                ? "var(--status-warning)"
                : "var(--status-success)",
            }}
          >
            <IconShield size={11} />
            <span>
              {state.privacyCostSettings.airGapped
                ? uxT.agentsAirGapStatusOn
                : uxT.agentsAirGapStatusOff}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            ref={contextBadgeRef}
            type="button"
            data-testid="kveria-agent-context-badge"
            aria-haspopup="dialog"
            aria-expanded={contextPopoverOpen}
            aria-controls={contextPopoverId}
            title={uxT.agentContextPopoverLabel}
            onClick={() => setContextPopoverOpen((prev) => !prev)}
            className="kveria-pill-chip min-h-7 text-[11px] font-medium"
            data-active={contextPopoverOpen ? "true" : "false"}
          >
            <IconShield size={11} />
            <span>{contextBadgeText}</span>
          </button>

          <label htmlFor={sessionSelectId} className="sr-only">
            {uxT.agentSessionLabel}
          </label>
          <select
            id={sessionSelectId}
            data-testid="kveria-agent-session-select"
            aria-label={uxT.agentSessionLabel}
            value={session.sessionId}
            onChange={(event) => {
              void state.selectAgentSession(event.target.value, {
                targetLeafId: leafId,
              });
            }}
            className="min-h-7 max-w-44 rounded-lg border px-2 py-1 text-[11px] font-medium"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            {state.agentSessions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>

          <button
            type="button"
            data-testid="kveria-agent-history-sync"
            aria-label={uxT.agentHistoryRefreshButton}
            title={uxT.agentHistoryRefreshButton}
            onClick={() => {
              void state.refreshAgentSessionsFromBridge();
              void state.loadAgentSessionHistory(session.sessionId);
            }}
            className="kveria-btn min-h-7 px-2 py-1 text-[11px]"
          >
            <IconRefresh size={12} />
          </button>

          <button
            type="button"
            data-testid="kveria-agent-new-session"
            onClick={() => {
              state.createNewAgentSession({ targetLeafId: leafId });
            }}
            className="kveria-btn min-h-7 px-2.5 py-1 text-[11px] font-medium"
          >
            <IconPlus size={12} />
            <span>{uxT.agentNewSessionButton}</span>
          </button>

          <button
            type="button"
            data-testid="kveria-agent-fork-session"
            onClick={() => {
              state.forkAgentSession(session.sessionId, {
                openSplit: true,
                targetLeafId: leafId,
              });
            }}
            className="kveria-btn kveria-btn-tonal min-h-7 px-2.5 py-1 text-[11px] font-semibold"
          >
            <IconExternalWindow size={12} />
            <span>{uxT.agentForkSessionButton}</span>
          </button>

          {isRunning && (
            <button
              type="button"
              data-testid="kveria-agent-cancel-run"
              onClick={() => {
                void state.cancelAgentRun(session.sessionId);
              }}
              className="kveria-btn min-h-7 px-2.5 py-1 text-[11px] font-semibold"
              style={{
                borderColor: "var(--status-danger)",
                color: "var(--status-danger)",
              }}
            >
              <IconClose size={12} />
              <span>{uxT.agentCancelRunButton}</span>
            </button>
          )}

          <button
            type="button"
            aria-expanded={state.agentTerminalOpen}
            onClick={() => state.toggleAgentTerminal()}
            className="kveria-btn min-h-7 px-2 py-1 text-[11px]"
            title={`${t("workbenchAgentTerminalToggle")} (${state.ptyCapabilityApproved ? termT.capabilityPostureUnlocked : termT.capabilityPostureLocked})`}
          >
            <IconTerminal size={12} />
          </button>
        </div>
      </header>

      {contextPopoverOpen && (
        <div
          id={contextPopoverId}
          role="dialog"
          aria-label={uxT.agentContextPopoverLabel}
          data-testid="kveria-agent-context-popover"
          onKeyDown={handleContextPopoverKeyDown}
          className="max-h-[65vh] overflow-y-auto border-b p-3"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <ContextInspectorPanel
            state={state}
            sessionId={session.sessionId}
            variant="popover"
            onJumpToCitation={handleJumpCitation}
            onOpenStandalonePanel={() => {
              state.openContextInspectorPanel(session.sessionId);
              setContextPopoverOpen(false);
            }}
            onClosePopover={() => {
              setContextPopoverOpen(false);
              contextBadgeRef.current?.focus();
            }}
          />
        </div>
      )}

      {/* Session Context Pills (Fork origin / Goal / Skills) */}
      {(session.parentSessionId !== undefined ||
        session.activeGoal !== undefined ||
        session.activeSkills.length > 0) && (
        <div
          className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {session.parentSessionId !== undefined && (
            <span
              data-testid="kveria-agent-forked-badge"
              className="kveria-pill-chip font-medium"
            >
              {uxT.agentForkedBadge}: {session.parentSessionId}
            </span>
          )}
          {session.activeGoal !== undefined && (
            <span
              data-testid="kveria-agent-goal-badge"
              className="kveria-pill-chip font-medium"
            >
              {uxT.agentGoalLabel}: {session.activeGoal}
            </span>
          )}
          {session.activeSkills.length > 0 && (
            <span
              data-testid="kveria-agent-skills-badge"
              className="kveria-pill-chip font-medium"
            >
              {uxT.agentSkillsLabel}: {session.activeSkills.join(", ")}
            </span>
          )}
        </div>
      )}

      {/* Scrollable Transcript Viewport */}
      <div
        data-testid="kveria-agent-transcript"
        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
      >
        {session.messages.length === 0 ? (
          <div
            data-testid="kveria-agent-empty-state"
            className="kveria-card mx-auto max-w-2xl space-y-2 p-4"
          >
            <div className="flex items-center gap-2 font-semibold">
              <IconSparkles size={15} />
              <h2 className="text-sm font-bold">{uxT.agentEmptyTitle}</h2>
            </div>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              {uxT.agentEmptyHint}
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {[
                "/session",
                "/fork",
                "/rewind 1",
                "/compact",
                "/skills",
                "/goal",
              ].map((hint) => (
                <button
                  key={hint}
                  type="button"
                  onClick={() => {
                    setDraft(hint.endsWith("1") ? "/rewind " : `${hint} `);
                    setSlashDismissed(false);
                    composerRef.current?.focus();
                  }}
                  className="kveria-pill-chip font-mono text-[11px]"
                >
                  {hint}
                </button>
              ))}
            </div>
          </div>
        ) : (
          session.messages.map((msg) => {
            if (msg.role === "user") {
              return (
                <article
                  key={msg.id}
                  data-testid="kveria-agent-msg-user"
                  className="ml-auto max-w-2xl space-y-1.5 rounded-xl border px-3.5 py-2.5"
                  style={{
                    backgroundColor: "var(--md-primary-container)",
                    borderColor: "var(--md-primary)",
                    color: "var(--md-on-primary-container)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold opacity-80">
                    <span>{uxT.agentUserBadge}</span>
                    <span>#{msg.turnId}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-xs">{msg.content}</p>
                  {msg.citations.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {msg.citations.map((cit) => (
                        <button
                          key={cit.id}
                          type="button"
                          onClick={() => handleJumpCitation(cit)}
                          className="kveria-pill-chip text-[10px] font-medium"
                        >
                          {cit.title}
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              );
            }

            if (msg.role === "system") {
              return (
                <article
                  key={msg.id}
                  data-testid="kveria-agent-msg-system"
                  className="mx-auto max-w-2xl rounded-lg border px-3 py-2 text-[11px]"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-muted)",
                  }}
                >
                  <span className="mr-1.5 font-semibold">
                    [{uxT.agentSystemBadge}]
                  </span>
                  <span className="whitespace-pre-wrap">{msg.content}</span>
                </article>
              );
            }

            return (
              <article
                key={msg.id}
                data-testid="kveria-agent-msg-assistant"
                className="kveria-card max-w-3xl space-y-2.5 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: "var(--md-secondary-container)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--md-on-secondary-container)",
                      }}
                    >
                      {uxT.agentAssistantBadge} · {session.model}
                    </span>
                    {msg.streaming && (
                      <span
                        data-testid="kveria-agent-streaming-indicator"
                        className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                        style={{
                          borderColor: "var(--accent-primary)",
                          color: "var(--accent-primary)",
                        }}
                      >
                        {uxT.agentStreamingBadge}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {msg.costEstimate !== undefined && (
                      <span
                        data-testid="kveria-agent-turn-cost-estimate"
                        className="kveria-pill-chip font-mono text-[10px]"
                      >
                        ~{msg.costEstimate.estimatedInputTokens} tok ·{" "}
                        {msg.costEstimate.displayBadge}
                      </span>
                    )}
                    {msg.usageActual !== undefined && (
                      <span
                        data-testid="kveria-agent-turn-usage-actual"
                        className="kveria-pill-chip font-mono text-[10px]"
                        style={{
                          borderColor: "var(--status-success)",
                          color: "var(--status-success)",
                        }}
                      >
                        {uxT.agentUsageActualFormat
                          .replace(
                            "{tokens}",
                            String(msg.usageActual.totalTokens ?? 0),
                          )
                          .replace(
                            "{cost}",
                            msg.usageActual.estimatedActualUsd.toFixed(4),
                          )}
                      </span>
                    )}
                  </div>
                </div>

                {/* Ephemeral Thinking Disclosure */}
                {msg.thinkingText !== undefined &&
                  msg.thinkingText.trim().length > 0 && (
                    <details
                      data-testid="kveria-agent-thinking"
                      className="rounded-lg border px-2.5 py-1.5 text-[11px]"
                      style={{
                        backgroundColor: "var(--surface-panel)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <summary className="cursor-pointer font-medium">
                        {uxT.agentThinkingLabel}
                      </summary>
                      <pre
                        className="mt-1.5 whitespace-pre-wrap font-mono text-[11px]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {msg.thinkingText}
                      </pre>
                    </details>
                  )}

                {/* Tool Call Cards */}
                {msg.toolCalls.length > 0 && (
                  <div className="space-y-1.5">
                    {msg.toolCalls.map((tc) => (
                      <div
                        key={tc.toolCallId}
                        data-testid={`kveria-agent-tool-call-${tc.toolCallId}`}
                        className="rounded-lg border px-2.5 py-1.5 text-[11px]"
                        style={{
                          backgroundColor: "var(--surface-panel)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono font-semibold">
                            <IconChevronRight size={11} />
                            <span>{tc.toolName}</span>
                          </span>
                          <span
                            className="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              borderColor:
                                tc.status === "ok"
                                  ? "var(--status-success)"
                                  : tc.status === "running"
                                    ? "var(--accent-primary)"
                                    : "var(--status-danger)",
                              color:
                                tc.status === "ok"
                                  ? "var(--status-success)"
                                  : tc.status === "running"
                                    ? "var(--accent-primary)"
                                    : "var(--status-danger)",
                            }}
                          >
                            {tc.status === "ok"
                              ? uxT.agentToolStatusOk
                              : tc.status === "running"
                                ? uxT.agentToolStatusRunning
                                : tc.status === "denied"
                                  ? uxT.agentToolStatusDenied
                                  : uxT.agentToolStatusError}
                            {tc.durationMs !== undefined
                              ? ` · ${tc.durationMs}ms`
                              : ""}
                          </span>
                        </div>
                        {tc.outputPreview !== undefined &&
                          tc.outputPreview.trim().length > 0 && (
                            <pre
                              className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap font-mono text-[10px]"
                              style={{ color: "var(--text-muted)" }}
                            >
                              {tc.outputPreview}
                            </pre>
                          )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Inline Option 3A Approval Cards */}
                {msg.approvals.map((ap) => (
                  <div
                    key={ap.approvalId}
                    data-testid={`kveria-agent-approval-${ap.approvalId}`}
                    className="space-y-2 rounded-lg border p-3 text-xs"
                    style={{
                      backgroundColor: "var(--surface-k5-highlight)",
                      borderColor: "var(--border-k5-highlight)",
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold">
                        <IconShield size={14} />
                        <span>{uxT.agentApprovalTitle}</span>
                      </div>
                      <code className="rounded border px-1.5 py-0.5 font-mono text-[10px]">
                        {ap.capability}
                      </code>
                    </div>
                    <p className="text-xs">{ap.summary}</p>
                    {ap.target !== undefined && (
                      <code
                        className="block rounded border px-2 py-1 font-mono text-[11px]"
                        style={{
                          backgroundColor: "var(--surface-elevated)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        {ap.target}
                      </code>
                    )}
                    {ap.error !== undefined && (
                      <p
                        className="text-[11px] font-medium"
                        style={{ color: "var(--status-danger)" }}
                      >
                        {ap.error}
                      </p>
                    )}
                    {ap.status === "pending" ? (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          disabled={ap.resolving === true}
                          data-testid={`kveria-agent-approval-approve-once-${ap.approvalId}`}
                          onClick={() => {
                            void state.resolveAgentApproval(
                              session.sessionId,
                              ap.runId,
                              ap.approvalId,
                              "approve_once",
                            );
                          }}
                          className="kveria-btn kveria-btn-primary px-3 py-1 text-[11px] font-semibold"
                        >
                          <IconCheck size={12} />
                          <span>{uxT.agentApprovalApproveOnce}</span>
                        </button>
                        <button
                          type="button"
                          disabled={ap.resolving === true}
                          data-testid={`kveria-agent-approval-allow-session-${ap.approvalId}`}
                          onClick={() => {
                            void state.resolveAgentApproval(
                              session.sessionId,
                              ap.runId,
                              ap.approvalId,
                              "allow_session",
                            );
                          }}
                          className="kveria-btn px-3 py-1 text-[11px] font-semibold"
                        >
                          <span>{uxT.agentApprovalAllowSession}</span>
                        </button>
                        <button
                          type="button"
                          disabled={ap.resolving === true}
                          data-testid={`kveria-agent-approval-deny-${ap.approvalId}`}
                          onClick={() => {
                            void state.resolveAgentApproval(
                              session.sessionId,
                              ap.runId,
                              ap.approvalId,
                              "deny",
                            );
                          }}
                          className="kveria-btn px-3 py-1 text-[11px] font-semibold"
                          style={{
                            borderColor: "var(--status-danger)",
                            color: "var(--status-danger)",
                          }}
                        >
                          <IconClose size={12} />
                          <span>{uxT.agentApprovalDeny}</span>
                        </button>
                      </div>
                    ) : (
                      <div
                        data-testid={`kveria-agent-approval-resolved-${ap.approvalId}`}
                        className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: "var(--surface-elevated)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        <IconCheck size={11} />
                        <span>
                          {uxT.agentApprovalResolvedPrefix}:{" "}
                          {ap.decision === "approve_once"
                            ? uxT.agentApprovalApproveOnce
                            : ap.decision === "allow_session"
                              ? uxT.agentApprovalAllowSession
                              : uxT.agentApprovalDeny}
                        </span>
                      </div>
                    )}
                  </div>
                ))}

                {/* Streaming Markdown + @vectojs/tex Math Body */}
                {msg.content.trim().length > 0 && (
                  <StreamdownMathView
                    markdown={msg.content}
                    locale={state.locale}
                    theme={state.theme}
                    mode={msg.streaming ? "streaming" : "static"}
                    showInlineTitle={false}
                    className="mx-0 max-w-none border-0 bg-transparent p-0"
                    resolveImageUrl={(rawSrc) =>
                      state.resolveEditorImageUrl(null, rawSrc)
                    }
                  />
                )}

                {msg.statusBanner !== undefined && (
                  <div
                    className="rounded-lg border px-2.5 py-1.5 text-[11px]"
                    style={{
                      backgroundColor: "var(--surface-panel)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-muted)",
                    }}
                  >
                    {msg.statusBanner}
                  </div>
                )}

                {msg.errorMessage !== undefined && (
                  <div
                    data-testid="kveria-agent-turn-error"
                    role="alert"
                    className="rounded-lg border px-2.5 py-1.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: "var(--surface-panel)",
                      borderColor: "var(--status-danger)",
                      color: "var(--status-danger)",
                    }}
                  >
                    {msg.errorMessage}
                  </div>
                )}

                {/* Clickable Grounded Evidence Citations */}
                {msg.citations.length > 0 && (
                  <div
                    data-testid="kveria-agent-citations"
                    className="space-y-1.5 border-t pt-2"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <h3
                      className="text-[11px] font-semibold"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {uxT.agentCitationsHeading.replace(
                        "{count}",
                        String(msg.citations.length),
                      )}
                    </h3>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {msg.citations.map((cit, citIdx) => (
                        <div
                          key={cit.id}
                          data-testid={`kveria-agent-citation-${cit.id}`}
                          className="flex flex-col justify-between gap-1.5 rounded-lg border p-2 text-[11px]"
                          style={{
                            backgroundColor: "var(--surface-panel)",
                            borderColor: "var(--border-subtle)",
                          }}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate font-semibold">
                                [{citIdx + 1}] {cit.title}
                              </span>
                              {cit.charStart !== undefined && (
                                <code className="shrink-0 font-mono text-[10px] opacity-75">
                                  [{cit.charStart}..
                                  {cit.charEnd ?? cit.charStart}]
                                </code>
                              )}
                            </div>
                            <p
                              className="line-clamp-2 italic"
                              style={{ color: "var(--text-muted)" }}
                            >
                              “{cit.quote}”
                            </p>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <code className="truncate font-mono text-[10px] opacity-75">
                              {cit.sourcePath}
                            </code>
                            <button
                              type="button"
                              data-testid={`kveria-agent-citation-jump-${cit.id}`}
                              onClick={() => handleJumpCitation(cit)}
                              className="kveria-btn shrink-0 px-2 py-0.5 text-[10px] font-semibold"
                            >
                              {uxT.agentCitationJumpButton}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
        <div ref={transcriptEndRef} />
      </div>

      {/* Bottom Pinned Composer + Pending Synthesis Context + Slash Menu */}
      <div
        className="space-y-2 border-t p-3"
        style={{
          backgroundColor: "var(--surface-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {state.pendingSynthesisContext !== null && (
          <section
            aria-label={uxT.agentsSynthesisQueueTitle}
            data-testid="kveria-agents-synthesis-queue"
            className="kveria-card space-y-2 p-2.5 text-xs"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--accent-primary)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold">
                  {uxT.agentsSynthesisQueueTitle}
                </h3>
                <p
                  className="text-[11px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {state.synthesisHandoffNotice ??
                    uxT.agentsSynthesisQueueSubtitle}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="kveria-agent-synthesis-send"
                  disabled={isRunning}
                  onClick={() => {
                    void submitPromptText(draft);
                  }}
                  className="kveria-btn kveria-btn-primary px-2.5 py-1 text-[11px] font-semibold"
                >
                  {uxT.agentSynthesizeWithPromptButton}
                </button>
                <button
                  type="button"
                  data-testid="kveria-agents-synthesis-dismiss"
                  onClick={() => state.clearPendingSynthesisContext()}
                  className="kveria-btn px-2 py-1 text-[11px]"
                >
                  {uxT.agentsSynthesisQueueDismiss}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span
                className="rounded-full border px-2 py-0.5 font-semibold"
                style={{
                  borderColor: "var(--status-success)",
                  color: "var(--status-success)",
                }}
              >
                {state.pendingSynthesisContext.isLocalProvider
                  ? uxT.qcceSynthesizeLocalEstimate.replace(
                      "{tokens}",
                      String(state.pendingSynthesisContext.estimatedTokens),
                    )
                  : uxT.qcceSynthesizeCloudEstimate
                      .replace(
                        "{tokens}",
                        String(state.pendingSynthesisContext.estimatedTokens),
                      )
                      .replace(
                        "{cost}",
                        state.pendingSynthesisContext.estimatedCostUsd.toFixed(
                          4,
                        ),
                      )}
              </span>
              <span style={{ color: "var(--text-muted)" }}>
                {uxT.agentsSynthesisQueueManualNote}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {state.pendingSynthesisContext.cards.map((card) => (
                <span
                  key={card.id}
                  data-testid={`kveria-agent-synthesis-chip-${card.id}`}
                  className="kveria-pill-chip text-[11px] font-medium"
                >
                  {card.title}
                </span>
              ))}
            </div>
          </section>
        )}

        {slashMenuOpen && (
          <div
            id={slashListboxId}
            role="listbox"
            aria-label={uxT.agentSlashMenuLabel}
            data-testid="kveria-agent-slash-menu"
            className="kveria-slash-menu space-y-0.5"
          >
            {slashMatches.map((cmd, idx) => {
              const selected = idx === slashIndex;
              return (
                <button
                  key={cmd.name}
                  id={`${slashListboxId}-option-${cmd.name}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-testid={`kveria-agent-slash-option-${cmd.name}`}
                  onMouseMove={() => {
                    if (slashIndex !== idx) {
                      setSlashIndex(idx);
                    }
                  }}
                  onClick={() => applySlashCommand(cmd, "execute-if-ready")}
                  className="kveria-graph-menu-item justify-between"
                  style={
                    selected
                      ? {
                          backgroundColor: "var(--md-primary-container)",
                          color: "var(--md-on-primary-container)",
                        }
                      : undefined
                  }
                >
                  <span className="flex items-center gap-2">
                    <IconCommand size={12} />
                    <code className="font-mono font-semibold">/{cmd.name}</code>
                    <span className="opacity-75">
                      {state.locale === "zh-CN"
                        ? cmd.descriptionZh
                        : cmd.descriptionEn}
                    </span>
                  </span>
                  <code className="hidden font-mono text-[10px] opacity-65 sm:inline">
                    {cmd.usage}
                  </code>
                </button>
              );
            })}
          </div>
        )}

        <form onSubmit={handleFormSubmit} className="space-y-2">
          <label htmlFor={composerInputId} className="sr-only">
            {uxT.agentComposerLabel}
          </label>
          <textarea
            ref={composerRef}
            id={composerInputId}
            data-testid="kveria-agent-composer-input"
            aria-expanded={slashMenuOpen}
            aria-controls={slashMenuOpen ? slashListboxId : undefined}
            aria-activedescendant={
              activeSlashCommand !== undefined
                ? `${slashListboxId}-option-${activeSlashCommand.name}`
                : undefined
            }
            rows={2}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setSlashDismissed(false);
            }}
            onKeyDown={handleComposerKeyDown}
            placeholder={uxT.agentComposerPlaceholder}
            className="w-full resize-none rounded-xl border px-3 py-2 text-xs"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              data-testid="kveria-agent-composer-cost"
              className="kveria-pill-chip font-mono text-[11px]"
            >
              {uxT.agentComposerCostFormat
                .replace(
                  "{tokens}",
                  String(composerEstimate.estimatedInputTokens),
                )
                .replace("{badge}", composerEstimate.displayBadge)}
            </span>

            <div className="flex items-center gap-2">
              {isRunning && (
                <button
                  type="button"
                  data-testid="kveria-agent-cancel-button"
                  onClick={() => {
                    void state.cancelAgentRun(session.sessionId);
                  }}
                  className="kveria-btn px-3 py-1.5 text-xs font-semibold"
                >
                  {uxT.agentCancelRunButton}
                </button>
              )}
              <button
                type="submit"
                data-testid="kveria-agent-send-button"
                disabled={
                  isRunning ||
                  (draft.trim().length === 0 &&
                    state.pendingSynthesisContext === null)
                }
                className="kveria-btn kveria-btn-primary px-3.5 py-1.5 text-xs font-semibold"
              >
                {uxT.agentSendButton}
              </button>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}
