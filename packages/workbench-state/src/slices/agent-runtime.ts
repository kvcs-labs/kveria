import type { K5CitationSpan } from "@kveria/editor";
import { ensurePanelVisible } from "@kveria/panel-wm";
import {
  buildAgentProviderConfigFromPreset,
  deriveAgentApprovalTrustBoundary,
  getAgentCommandRuntimeSupport,
  isAgentProviderPresetBlockedByAirGap,
  normalizeAgentRuntimeKind,
  normalizeStreamCitations,
  parseAgentSlashCommand,
  resolveAgentProviderPresets,
} from "../helpers/agent-chat-helpers.ts";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";
import type {
  AgentChatApprovalItem,
  AgentChatCitationItem,
  AgentChatSessionState,
  AgentChatToolCallItem,
  AgentChatTurnMessage,
  AgentChatUsageActual,
  ContextInspectSnapshotResult,
  VaultExplorerNode,
} from "../types.ts";

type AgentRuntimeSlice = Pick<
  WorkbenchState,
  | "loadContextInspection"
  | "selectContextInspectTurn"
  | "setContextInspectRedactContent"
  | "rollbackContextPromptRevision"
  | "openContextInspectorPanel"
  | "handleAgentStreamEvent"
  | "sendAgentPrompt"
  | "cancelAgentRun"
  | "resolveAgentApproval"
  | "jumpToAgentCitation"
>;

/**
 * Manages context inspection, streaming events, prompt sending, approval, and cancellation actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createAgentRuntimeSlice(
  ctx: WorkbenchSliceContext,
): AgentRuntimeSlice {
  const {
    createAgentId,
    emptyContextInspectState,
    get,
    getBridge,
    makeEmptyAgentSessionState,
    nextContextInspectSeq,
    runtime,
    set,
    upsertAgentSessionSummary,
    upsertNoteBufferPreservingSyncMeta,
  } = ctx;
  return {
    loadContextInspection: async (sessionId) => {
      const state = get();
      const targetSessionId = sessionId ?? state.activeAgentSessionId;
      const bridge = getBridge();
      if (
        bridge?.inspectContextSession === undefined ||
        state.activeVault === null
      ) {
        set((prev) => {
          if (prev.contextInspectBySessionId[targetSessionId] !== undefined) {
            return prev;
          }
          return {
            contextInspectBySessionId: {
              ...prev.contextInspectBySessionId,
              [targetSessionId]: emptyContextInspectState(),
            },
          };
        });
        return;
      }
      const seq = nextContextInspectSeq(targetSessionId);
      const existingBefore = state.contextInspectBySessionId[targetSessionId];
      set((prev) => ({
        contextInspectBySessionId: {
          ...prev.contextInspectBySessionId,
          [targetSessionId]: {
            ...(prev.contextInspectBySessionId[targetSessionId] ??
              emptyContextInspectState()),
            loading: true,
            error: null,
          },
        },
      }));
      const vaultId = state.activeVault.id;
      const redactContent = state.contextInspectRedactContent;
      try {
        const result = await bridge.inspectContextSession({
          vaultId,
          sessionId: targetSessionId,
          redactContent,
        });
        if (
          runtime.contextInspectReqSeqBySession.get(targetSessionId) !== seq
        ) {
          return;
        }
        const prevSelected = existingBefore?.selectedTurnId ?? null;
        const targetTurnId =
          prevSelected !== null &&
          result.snapshots.some((snapshot) => snapshot.turnId === prevSelected)
            ? prevSelected
            : (result.snapshots[result.snapshots.length - 1]?.turnId ?? null);
        let snapshot: ContextInspectSnapshotResult | null = null;
        let snapshotError: string | null = null;
        if (
          targetTurnId !== null &&
          bridge.inspectContextSnapshot !== undefined
        ) {
          try {
            snapshot = await bridge.inspectContextSnapshot({
              vaultId,
              turnId: targetTurnId,
              redactContent,
            });
          } catch (err: unknown) {
            snapshotError = sanitizeUserErrorMessage(err, get().locale);
          }
        }
        if (
          runtime.contextInspectReqSeqBySession.get(targetSessionId) !== seq
        ) {
          return;
        }
        set((prev) => {
          const existing =
            prev.contextInspectBySessionId[targetSessionId] ??
            emptyContextInspectState();
          return {
            contextInspectBySessionId: {
              ...prev.contextInspectBySessionId,
              [targetSessionId]: {
                ...existing,
                loading: false,
                error: snapshotError,
                session: result,
                selectedTurnId: targetTurnId,
                snapshot,
                snapshotLoading: false,
              },
            },
          };
        });
      } catch (err: unknown) {
        if (
          runtime.contextInspectReqSeqBySession.get(targetSessionId) !== seq
        ) {
          return;
        }
        set((prev) => {
          const existing =
            prev.contextInspectBySessionId[targetSessionId] ??
            emptyContextInspectState();
          return {
            contextInspectBySessionId: {
              ...prev.contextInspectBySessionId,
              [targetSessionId]: {
                ...existing,
                loading: false,
                error: sanitizeUserErrorMessage(err, get().locale),
              },
            },
          };
        });
      }
    },

    selectContextInspectTurn: async (turnId, sessionId) => {
      const state = get();
      const targetSessionId = sessionId ?? state.activeAgentSessionId;
      const bridge = getBridge();
      const canFetch =
        bridge?.inspectContextSnapshot !== undefined &&
        state.activeVault !== null;
      const seq = nextContextInspectSeq(targetSessionId);
      set((prev) => {
        const existing =
          prev.contextInspectBySessionId[targetSessionId] ??
          emptyContextInspectState();
        return {
          contextInspectBySessionId: {
            ...prev.contextInspectBySessionId,
            [targetSessionId]: {
              ...existing,
              selectedTurnId: turnId,
              snapshotLoading: canFetch,
              error: null,
            },
          },
        };
      });
      if (!canFetch || state.activeVault === null) {
        return;
      }
      try {
        const snapshot = await bridge.inspectContextSnapshot({
          vaultId: state.activeVault.id,
          turnId,
          redactContent: state.contextInspectRedactContent,
        });
        if (
          runtime.contextInspectReqSeqBySession.get(targetSessionId) !== seq
        ) {
          return;
        }
        set((prev) => {
          const existing =
            prev.contextInspectBySessionId[targetSessionId] ??
            emptyContextInspectState();
          return {
            contextInspectBySessionId: {
              ...prev.contextInspectBySessionId,
              [targetSessionId]: {
                ...existing,
                selectedTurnId: turnId,
                snapshot,
                snapshotLoading: false,
                error: null,
              },
            },
          };
        });
      } catch (err: unknown) {
        if (
          runtime.contextInspectReqSeqBySession.get(targetSessionId) !== seq
        ) {
          return;
        }
        set((prev) => {
          const existing =
            prev.contextInspectBySessionId[targetSessionId] ??
            emptyContextInspectState();
          return {
            contextInspectBySessionId: {
              ...prev.contextInspectBySessionId,
              [targetSessionId]: {
                ...existing,
                snapshotLoading: false,
                error: sanitizeUserErrorMessage(err, get().locale),
              },
            },
          };
        });
      }
    },

    setContextInspectRedactContent: async (redactContent, sessionId) => {
      set({ contextInspectRedactContent: redactContent });
      const targetSessionId = sessionId ?? get().activeAgentSessionId;
      const ids = new Set<string>([
        targetSessionId,
        ...Object.keys(get().contextInspectBySessionId),
      ]);
      await Promise.all(
        Array.from(ids).map((id) => get().loadContextInspection(id)),
      );
    },

    rollbackContextPromptRevision: async (revisionId, sessionId) => {
      const state = get();
      const targetSessionId = sessionId ?? state.activeAgentSessionId;
      const bridge = getBridge();
      if (
        bridge?.rollbackPromptRevision === undefined ||
        state.activeVault === null
      ) {
        return false;
      }
      set((prev) => {
        const existing =
          prev.contextInspectBySessionId[targetSessionId] ??
          emptyContextInspectState();
        return {
          contextInspectBySessionId: {
            ...prev.contextInspectBySessionId,
            [targetSessionId]: {
              ...existing,
              rollbackBusyRevisionId: revisionId,
              rollbackNotice: null,
              rollbackError: null,
            },
          },
        };
      });
      try {
        await bridge.rollbackPromptRevision({
          vaultId: state.activeVault.id,
          revisionId,
          sessionId: targetSessionId,
          applyImmediately: true,
        });
        const t = getWorkbenchTranslations(get().locale);
        const notice = t.contextInspectorRollbackNoticeFormat.replace(
          "{revision}",
          revisionId.slice(0, 12),
        );
        set((prev) => {
          const existing =
            prev.contextInspectBySessionId[targetSessionId] ??
            emptyContextInspectState();
          return {
            contextInspectBySessionId: {
              ...prev.contextInspectBySessionId,
              [targetSessionId]: {
                ...existing,
                rollbackBusyRevisionId: null,
                rollbackNotice: notice,
                rollbackError: null,
              },
            },
          };
        });
        await get().loadContextInspection(targetSessionId);
        return true;
      } catch (err: unknown) {
        set((prev) => {
          const existing =
            prev.contextInspectBySessionId[targetSessionId] ??
            emptyContextInspectState();
          return {
            contextInspectBySessionId: {
              ...prev.contextInspectBySessionId,
              [targetSessionId]: {
                ...existing,
                rollbackBusyRevisionId: null,
                rollbackError: sanitizeUserErrorMessage(err, get().locale),
              },
            },
          };
        });
        return false;
      }
    },

    openContextInspectorPanel: (sessionId) => {
      set((prev) => {
        const nextLayout = ensurePanelVisible(
          prev.workspaceLayout,
          "inspector",
          {
            title: getWorkbenchTranslations(prev.locale).contextInspectorTitle,
            closable: true,
          },
        );
        return {
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
        };
      });
      if (sessionId !== undefined) {
        void get().loadContextInspection(sessionId);
      }
    },

    handleAgentStreamEvent: (event) => {
      if (
        event.type !== "turn_start" &&
        runtime.cancelledAgentRunIds.has(event.runId)
      ) {
        return;
      }
      const shouldRefreshContextInspect =
        (event.type === "turn_start" || event.type === "turn_end") &&
        get().contextInspectBySessionId[event.sessionId] !== undefined;
      set((prev) => {
        const session =
          prev.agentSessionStatesById[event.sessionId] ??
          makeEmptyAgentSessionState(event.sessionId, event.sessionId);

        const expectedMsgId = `asst-${event.runId}-${event.turnId}`;
        const exactRunMsgIdx = session.messages.findIndex(
          (m) =>
            m.role === "assistant" &&
            (m.id === expectedMsgId ||
              (m.runId === event.runId && m.turnId === event.turnId)),
        );

        // Ignore stale non-turn_start events from superseded runs when another run is active.
        if (
          exactRunMsgIdx < 0 &&
          event.type !== "turn_start" &&
          session.activeRunId !== null &&
          session.activeRunId !== event.runId &&
          !session.messages.some((m) => m.runId === event.runId)
        ) {
          return prev;
        }

        const targetMsgIndex = (() => {
          if (exactRunMsgIdx >= 0) {
            return exactRunMsgIdx;
          }
          // Match optimistic pending assistant bubble created in `sendAgentPrompt`.
          for (let i = session.messages.length - 1; i >= 0; i -= 1) {
            const candidate = session.messages[i]!;
            if (
              candidate.role === "assistant" &&
              candidate.streaming &&
              candidate.turnId < 0 &&
              (candidate.runId === undefined || candidate.runId === event.runId)
            ) {
              return i;
            }
          }
          return -1;
        })();

        const ensureAssistantMsg = (): {
          readonly messages: AgentChatTurnMessage[];
          readonly index: number;
        } => {
          if (targetMsgIndex >= 0) {
            return {
              messages: [...session.messages],
              index: targetMsgIndex,
            };
          }
          const created: AgentChatTurnMessage = {
            id: expectedMsgId,
            runId: event.runId,
            turnId: event.turnId,
            role: "assistant",
            content: "",
            streaming: true,
            toolCalls: [],
            approvals: [],
            citations: [],
            timestamp: event.timestamp,
          };
          return {
            messages: [...session.messages, created],
            index: session.messages.length,
          };
        };

        const { messages, index } = ensureAssistantMsg();
        const currentMsg = messages[index]!;
        let nextMsg: AgentChatTurnMessage = {
          ...currentMsg,
          id: expectedMsgId,
          runId: event.runId,
          turnId: event.turnId,
        };
        let nextSessionStatus = session.status;
        let nextActiveRunId: string | null = session.activeRunId;
        let nextProviderId = session.providerId;
        let nextModel = session.model;
        let nextRuntimeKind = session.runtimeKind;
        let nextCumulativeUsd = session.cumulativeSessionUsd;
        let nextLastError = session.lastError;

        switch (event.type) {
          case "turn_start": {
            nextSessionStatus = "running";
            nextActiveRunId = event.runId;
            nextProviderId = event.providerId;
            nextModel = event.model;
            nextLastError = null;
            if (event.runtimeKind !== undefined) {
              nextRuntimeKind = normalizeAgentRuntimeKind(event.runtimeKind);
            }
            if (
              normalizeAgentRuntimeKind(
                event.runtimeKind ?? nextRuntimeKind,
              ) === "external-acp"
            ) {
              const presets = resolveAgentProviderPresets(
                prev.profile,
                prev.activePluginContributions,
              );
              const matchedAcpPreset = presets.find(
                (preset) =>
                  preset.runtime === "external-acp" &&
                  preset.acpAdapterId === event.providerId,
              );
              if (matchedAcpPreset !== undefined) {
                nextProviderId = matchedAcpPreset.id;
              }
            }
            nextMsg = {
              ...nextMsg,
              streaming: true,
              runtimeKind: normalizeAgentRuntimeKind(
                event.runtimeKind ?? nextRuntimeKind,
              ),
            };
            break;
          }
          case "cost_estimate": {
            nextMsg = {
              ...nextMsg,
              costEstimate: event.costEstimate,
            };
            break;
          }
          case "thinking_delta": {
            nextMsg = {
              ...nextMsg,
              thinkingText: `${nextMsg.thinkingText ?? ""}${event.delta}`,
            };
            break;
          }
          case "text_delta": {
            nextMsg = {
              ...nextMsg,
              content: `${nextMsg.content}${event.delta}`,
            };
            break;
          }
          case "tool_call": {
            const existingTcIdx = nextMsg.toolCalls.findIndex(
              (tc) => tc.toolCallId === event.toolCall.id,
            );
            const nextTc: AgentChatToolCallItem = {
              toolCallId: event.toolCall.id,
              toolName: event.toolCall.name,
              step: event.step,
              argumentsJson: event.toolCall.argumentsJson,
              status: "running",
            };
            nextMsg = {
              ...nextMsg,
              toolCalls:
                existingTcIdx >= 0
                  ? nextMsg.toolCalls.map((tc, i) =>
                      i === existingTcIdx ? nextTc : tc,
                    )
                  : [...nextMsg.toolCalls, nextTc],
            };
            break;
          }
          case "approval_required": {
            nextSessionStatus = "awaiting_approval";
            nextActiveRunId = event.runId;
            const existingApIdx = nextMsg.approvals.findIndex(
              (ap) => ap.approvalId === event.approval.approvalId,
            );
            const nextAp: AgentChatApprovalItem = {
              approvalId: event.approval.approvalId,
              runId: event.runId,
              turnId: event.turnId,
              operationKind: event.approval.operationKind,
              capability: event.approval.capability,
              trustBoundary: deriveAgentApprovalTrustBoundary({
                trustBoundary: event.approval.trustBoundary,
                operationKind: event.approval.operationKind,
                capability: event.approval.capability,
                toolName: event.approval.toolName,
              }),
              ...(event.approval.toolCallId !== undefined
                ? { toolCallId: event.approval.toolCallId }
                : {}),
              ...(event.approval.toolName !== undefined
                ? { toolName: event.approval.toolName }
                : {}),
              summary: event.approval.summary,
              ...(event.approval.target !== undefined
                ? { target: event.approval.target }
                : {}),
              ...(event.approval.argumentsPreview !== undefined
                ? { argumentsPreview: event.approval.argumentsPreview }
                : {}),
              ...(event.approval.preview !== undefined
                ? { preview: event.approval.preview }
                : {}),
              status: "pending",
            };
            nextMsg = {
              ...nextMsg,
              approvals:
                existingApIdx >= 0
                  ? nextMsg.approvals.map((ap, i) =>
                      i === existingApIdx ? nextAp : ap,
                    )
                  : [...nextMsg.approvals, nextAp],
            };
            break;
          }
          case "tool_result": {
            const existingTcIdx = nextMsg.toolCalls.findIndex(
              (tc) => tc.toolCallId === event.toolCallId,
            );
            if (existingTcIdx >= 0) {
              nextMsg = {
                ...nextMsg,
                toolCalls: nextMsg.toolCalls.map((tc, i) =>
                  i === existingTcIdx
                    ? {
                        ...tc,
                        status: event.status,
                        outputPreview: event.outputPreview,
                        durationMs: event.durationMs,
                      }
                    : tc,
                ),
              };
            } else {
              nextMsg = {
                ...nextMsg,
                toolCalls: [
                  ...nextMsg.toolCalls,
                  {
                    toolCallId: event.toolCallId,
                    toolName: event.toolName,
                    step: nextMsg.toolCalls.length + 1,
                    argumentsJson: "{}",
                    status: event.status,
                    outputPreview: event.outputPreview,
                    durationMs: event.durationMs,
                  },
                ],
              };
            }
            break;
          }
          case "citations": {
            const normalized = normalizeStreamCitations(
              {
                evidenceCards: event.evidenceCards,
                l0Spans: event.l0Spans,
              },
              prev.evidenceCards,
            );
            const existingIds = new Set(nextMsg.citations.map((c) => c.id));
            const mergedCitations = [
              ...nextMsg.citations,
              ...normalized.filter((c) => !existingIds.has(c.id)),
            ];
            nextMsg = {
              ...nextMsg,
              citations: mergedCitations,
            };
            break;
          }
          case "usage_actual": {
            if (event.cumulativeSessionUsd !== undefined) {
              nextCumulativeUsd = event.cumulativeSessionUsd;
            }
            const usageActual: AgentChatUsageActual = {
              ...(event.usage !== undefined
                ? {
                    ...(event.usage.promptTokens !== undefined
                      ? { promptTokens: event.usage.promptTokens }
                      : {}),
                    ...(event.usage.completionTokens !== undefined
                      ? { completionTokens: event.usage.completionTokens }
                      : {}),
                    ...(event.usage.totalTokens !== undefined
                      ? { totalTokens: event.usage.totalTokens }
                      : {}),
                  }
                : {}),
              ...(event.cachedTokens !== undefined
                ? { cachedTokens: event.cachedTokens }
                : event.usage?.cachedPromptTokens !== undefined
                  ? { cachedTokens: event.usage.cachedPromptTokens }
                  : {}),
              ...(event.cacheReadRatio !== undefined
                ? { cacheReadRatio: event.cacheReadRatio }
                : {}),
              ...(event.estimatedActualUsd !== undefined
                ? { estimatedActualUsd: event.estimatedActualUsd }
                : {}),
              ...(event.cumulativeSessionUsd !== undefined
                ? { cumulativeSessionUsd: event.cumulativeSessionUsd }
                : {}),
              ...(event.billingMode !== undefined
                ? { billingMode: event.billingMode }
                : {}),
              ...(event.quotaSummary !== undefined
                ? { quotaSummary: event.quotaSummary }
                : {}),
            };
            nextMsg = {
              ...nextMsg,
              usageActual,
              ...(event.billingMode !== undefined
                ? { billingMode: event.billingMode }
                : {}),
              ...(event.quotaSummary !== undefined
                ? { quotaSummary: event.quotaSummary }
                : {}),
            };
            break;
          }
          case "turn_end": {
            nextSessionStatus = "idle";
            nextActiveRunId = null;
            if (event.runtimeKind !== undefined) {
              nextRuntimeKind = normalizeAgentRuntimeKind(event.runtimeKind);
            }
            const turnEndUsageActual: AgentChatUsageActual | undefined =
              nextMsg.usageActual !== undefined
                ? {
                    ...nextMsg.usageActual,
                    ...(event.cachedTokens !== undefined
                      ? { cachedTokens: event.cachedTokens }
                      : {}),
                    ...(event.actualCostUsd !== undefined
                      ? { estimatedActualUsd: event.actualCostUsd }
                      : {}),
                    ...(event.billingMode !== undefined
                      ? { billingMode: event.billingMode }
                      : {}),
                  }
                : event.inputTokens !== undefined ||
                    event.outputTokens !== undefined ||
                    event.cachedTokens !== undefined ||
                    event.actualCostUsd !== undefined ||
                    event.billingMode !== undefined
                  ? {
                      ...(event.inputTokens !== undefined
                        ? { promptTokens: event.inputTokens }
                        : {}),
                      ...(event.outputTokens !== undefined
                        ? { completionTokens: event.outputTokens }
                        : {}),
                      ...(event.inputTokens !== undefined ||
                      event.outputTokens !== undefined
                        ? {
                            totalTokens:
                              (event.inputTokens ?? 0) +
                              (event.outputTokens ?? 0),
                          }
                        : {}),
                      ...(event.cachedTokens !== undefined
                        ? { cachedTokens: event.cachedTokens }
                        : {}),
                      ...(event.actualCostUsd !== undefined
                        ? { estimatedActualUsd: event.actualCostUsd }
                        : {}),
                      ...(event.billingMode !== undefined
                        ? { billingMode: event.billingMode }
                        : {}),
                      ...(nextMsg.quotaSummary !== undefined
                        ? { quotaSummary: nextMsg.quotaSummary }
                        : {}),
                    }
                  : undefined;
            nextMsg = {
              ...nextMsg,
              streaming: false,
              ...(event.runtimeKind !== undefined
                ? {
                    runtimeKind: normalizeAgentRuntimeKind(event.runtimeKind),
                  }
                : {}),
              ...(event.billingMode !== undefined
                ? { billingMode: event.billingMode }
                : {}),
              ...(turnEndUsageActual !== undefined
                ? { usageActual: turnEndUsageActual }
                : {}),
              content:
                nextMsg.content.trim().length > 0
                  ? nextMsg.content
                  : event.answer,
              degradedToL0Fts5: event.degradedToL0Fts5,
              ...(event.fallbackReason !== undefined
                ? { fallbackReason: event.fallbackReason }
                : {}),
              ...(event.statusBanner !== undefined
                ? { statusBanner: event.statusBanner }
                : {}),
            };
            break;
          }
          case "error": {
            nextSessionStatus = event.aborted ? "idle" : "error";
            nextActiveRunId = null;
            nextLastError = event.aborted ? null : event.message;
            nextMsg = {
              ...nextMsg,
              streaming: false,
              errorMessage: event.message,
            };
            break;
          }
        }

        messages[index] = nextMsg;
        const updatedSession: AgentChatSessionState = {
          ...session,
          providerId: nextProviderId,
          model: nextModel,
          runtimeKind: nextRuntimeKind,
          status: nextSessionStatus,
          activeRunId: nextActiveRunId,
          messages,
          cumulativeSessionUsd: nextCumulativeUsd,
          lastError: nextLastError,
          updatedAt: event.timestamp,
        };

        return {
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [event.sessionId]: updatedSession,
          },
          agentSessions: upsertAgentSessionSummary(
            prev.agentSessions,
            updatedSession,
          ),
        };
      });
      if (shouldRefreshContextInspect) {
        void get().loadContextInspection(event.sessionId);
      }
    },

    sendAgentPrompt: async (question, options = {}) => {
      const state = get();
      const sessionId = options.sessionId ?? state.activeAgentSessionId;
      const trimmed = question.trim();
      const synthesisCtx =
        options.includeSynthesisContext !== false
          ? state.pendingSynthesisContext
          : null;

      if (trimmed.length === 0 && synthesisCtx === null) {
        return;
      }

      const currentSession =
        state.agentSessionStatesById[sessionId] ??
        makeEmptyAgentSessionState(sessionId);
      const presets = resolveAgentProviderPresets(
        state.profile,
        state.activePluginContributions,
      );
      const matchedPreset = presets.find(
        (p) =>
          p.id === (currentSession.providerId || state.agentSelectedProviderId),
      );
      const activePreset = matchedPreset ?? presets[0]!;
      const activeRuntime = normalizeAgentRuntimeKind(
        matchedPreset?.runtime ?? currentSession.runtimeKind,
      );

      // Handle slash commands directly without firing an LLM turn.
      if (trimmed.startsWith("/")) {
        const parsed = parseAgentSlashCommand(trimmed);
        if (parsed !== null) {
          const commandSupport = getAgentCommandRuntimeSupport(
            parsed.command,
            activeRuntime,
          );
          const commandSupported =
            activeRuntime === "built-in"
              ? commandSupport.builtIn
              : commandSupport.externalAcp;
          if (!commandSupported) {
            set((prev) => {
              const target =
                prev.agentSessionStatesById[sessionId] ??
                makeEmptyAgentSessionState(sessionId);
              const now = new Date().toISOString();
              const reason =
                (prev.locale === "zh-CN"
                  ? commandSupport.reasonZh
                  : commandSupport.reasonEn) ??
                (prev.locale === "zh-CN"
                  ? `当前运行时不支持 "/${parsed.command}"。`
                  : `"/${parsed.command}" is not supported by the selected runtime.`);
              const sysMsg: AgentChatTurnMessage = {
                id: createAgentId("sys"),
                turnId: target.messages.length + 1,
                role: "system",
                content: reason,
                streaming: false,
                toolCalls: [],
                approvals: [],
                citations: [],
                timestamp: now,
              };
              return {
                agentSessionStatesById: {
                  ...prev.agentSessionStatesById,
                  [sessionId]: {
                    ...target,
                    messages: [...target.messages, sysMsg],
                    updatedAt: now,
                  },
                },
              };
            });
            return;
          }
          if (parsed.command === "fork") {
            const turnArg =
              typeof parsed.flags.turn === "string"
                ? parsed.flags.turn
                : parsed.positional[0];
            const turnIndex =
              turnArg !== undefined && /^\d+$/.test(turnArg)
                ? Number.parseInt(turnArg, 10)
                : undefined;
            const title =
              typeof parsed.flags.title === "string"
                ? parsed.flags.title
                : undefined;
            get().forkAgentSession(sessionId, {
              ...(turnIndex !== undefined ? { turnIndex } : {}),
              ...(title !== undefined ? { title } : {}),
              openSplit: true,
              targetLeafId: options.targetLeafId,
              selectForked: parsed.flags.select !== false,
            });
            return;
          }
          if (parsed.command === "rewind") {
            const target =
              typeof parsed.flags.turn === "string"
                ? parsed.flags.turn
                : (parsed.positional[0] ?? "0");
            get().rewindAgentSession(sessionId, target);
            return;
          }
          if (parsed.command === "compact") {
            get().compactAgentSession(sessionId);
            return;
          }
          if (parsed.command === "session") {
            const sub = (parsed.subcommand ?? "list").toLowerCase();
            if (sub === "create") {
              const title =
                typeof parsed.flags.title === "string"
                  ? parsed.flags.title
                  : parsed.positional[1];
              get().createNewAgentSession({
                title,
                targetLeafId: options.targetLeafId,
              });
              return;
            }
            if (sub === "switch" || sub === "resume") {
              const targetId =
                typeof parsed.flags.session === "string"
                  ? parsed.flags.session
                  : (parsed.positional[1] ??
                    get().agentSessions[0]?.id ??
                    sessionId);
              await get().selectAgentSession(targetId, {
                targetLeafId: options.targetLeafId,
              });
              return;
            }
            if (sub === "rename") {
              const nextTitle =
                typeof parsed.flags.title === "string"
                  ? parsed.flags.title
                  : parsed.positional.slice(1).join(" ");
              if (nextTitle.trim().length > 0) {
                set((prev) => {
                  const cur = prev.agentSessionStatesById[sessionId];
                  if (cur === undefined) {
                    return prev;
                  }
                  const updated = { ...cur, title: nextTitle.trim() };
                  return {
                    agentSessionStatesById: {
                      ...prev.agentSessionStatesById,
                      [sessionId]: updated,
                    },
                    agentSessions: upsertAgentSessionSummary(
                      prev.agentSessions,
                      updated,
                    ),
                  };
                });
              }
              return;
            }
            // Default: list sessions as a calm system message.
            const curState = get();
            const sessionLines = curState.agentSessions
              .map(
                (s) =>
                  `- **${s.title}** (\`${s.id}\`)${s.id === sessionId ? (curState.locale === "zh-CN" ? " *(当前)*" : " *(active)*") : ""}`,
              )
              .join("\n");
            set((prev) => {
              const cur =
                prev.agentSessionStatesById[sessionId] ??
                makeEmptyAgentSessionState(sessionId);
              const now = new Date().toISOString();
              const sysMsg: AgentChatTurnMessage = {
                id: createAgentId("sys"),
                turnId: cur.messages.length + 1,
                role: "system",
                content:
                  prev.locale === "zh-CN"
                    ? `可用会话列表：\n${sessionLines}`
                    : `Available sessions:\n${sessionLines}`,
                streaming: false,
                toolCalls: [],
                approvals: [],
                citations: [],
                timestamp: now,
              };
              return {
                agentSessionStatesById: {
                  ...prev.agentSessionStatesById,
                  [sessionId]: {
                    ...cur,
                    messages: [...cur.messages, sysMsg],
                    updatedAt: now,
                  },
                },
              };
            });
            return;
          }
          if (parsed.command === "goal") {
            const sub = (parsed.subcommand ?? "status").toLowerCase();
            if (sub === "set") {
              const objective = parsed.positional.slice(1).join(" ");
              get().setAgentSessionGoal(sessionId, objective || null);
              return;
            }
            if (sub === "cancel") {
              get().setAgentSessionGoal(sessionId, null);
              return;
            }
            const cur = get().agentSessionStatesById[sessionId];
            set((prev) => {
              const target =
                prev.agentSessionStatesById[sessionId] ??
                makeEmptyAgentSessionState(sessionId);
              const now = new Date().toISOString();
              const sysMsg: AgentChatTurnMessage = {
                id: createAgentId("sys"),
                turnId: target.messages.length + 1,
                role: "system",
                content:
                  cur?.activeGoal !== undefined
                    ? prev.locale === "zh-CN"
                      ? `当前目标 (${sub})：${cur.activeGoal}`
                      : `Current goal (${sub}): ${cur.activeGoal}`
                    : prev.locale === "zh-CN"
                      ? "当前会话未设置目标。可使用 `/goal set <目标内容>` 设置。"
                      : "No active goal set for this session. Use `/goal set <objective>`.",
                streaming: false,
                toolCalls: [],
                approvals: [],
                citations: [],
                timestamp: now,
              };
              return {
                agentSessionStatesById: {
                  ...prev.agentSessionStatesById,
                  [sessionId]: {
                    ...target,
                    messages: [...target.messages, sysMsg],
                    updatedAt: now,
                  },
                },
              };
            });
            return;
          }
          if (parsed.command === "skills") {
            const sub = (parsed.subcommand ?? "list").toLowerCase();
            if (sub === "use" && parsed.positional[1] !== undefined) {
              get().toggleAgentSessionSkill(
                sessionId,
                parsed.positional[1],
                true,
              );
              return;
            }
            if (sub === "clear") {
              if (parsed.positional[1] !== undefined) {
                get().toggleAgentSessionSkill(
                  sessionId,
                  parsed.positional[1],
                  false,
                );
              } else {
                set((prev) => {
                  const target = prev.agentSessionStatesById[sessionId];
                  if (target === undefined) {
                    return prev;
                  }
                  return {
                    agentSessionStatesById: {
                      ...prev.agentSessionStatesById,
                      [sessionId]: { ...target, activeSkills: [] },
                    },
                  };
                });
              }
              return;
            }
            const cur = get().agentSessionStatesById[sessionId];
            set((prev) => {
              const target =
                prev.agentSessionStatesById[sessionId] ??
                makeEmptyAgentSessionState(sessionId);
              const now = new Date().toISOString();
              const skillSummary =
                cur !== undefined && cur.activeSkills.length > 0
                  ? prev.locale === "zh-CN"
                    ? `已启用技能：${cur.activeSkills.join("、")}`
                    : `Active skills: ${cur.activeSkills.join(", ")}`
                  : prev.locale === "zh-CN"
                    ? "当前未绑定技能。可使用 `/skills use <name>` 启用 SKILL.md 工作流。"
                    : "No active skills pinned. Use `/skills use <name>` to attach a SKILL.md workflow.";
              const sysMsg: AgentChatTurnMessage = {
                id: createAgentId("sys"),
                turnId: target.messages.length + 1,
                role: "system",
                content: skillSummary,
                streaming: false,
                toolCalls: [],
                approvals: [],
                citations: [],
                timestamp: now,
              };
              return {
                agentSessionStatesById: {
                  ...prev.agentSessionStatesById,
                  [sessionId]: {
                    ...target,
                    messages: [...target.messages, sysMsg],
                    updatedAt: now,
                  },
                },
              };
            });
            return;
          }
          if (parsed.command === "mcp") {
            set((prev) => {
              const target =
                prev.agentSessionStatesById[sessionId] ??
                makeEmptyAgentSessionState(sessionId);
              const now = new Date().toISOString();
              const mcpPlugins = prev.installedPlugins.filter(
                (p) => p.runtime === "mcp",
              );
              const summary =
                mcpPlugins.length > 0
                  ? prev.locale === "zh-CN"
                    ? `MCP 插件：${mcpPlugins.map((p) => `${p.name} (${p.enabled ? "已启用" : "已禁用"})`).join("、")}`
                    : `MCP plugins: ${mcpPlugins.map((p) => `${p.name} (${p.enabled ? "enabled" : "disabled"})`).join(", ")}`
                  : prev.locale === "zh-CN"
                    ? "内置 Vault MCP 工具已就绪（`vault_search`、`vault_read_note`、`vault_write_note`）。"
                    : "Built-in Vault MCP tools ready (`vault_search`, `vault_read_note`, `vault_write_note`).";
              const sysMsg: AgentChatTurnMessage = {
                id: createAgentId("sys"),
                turnId: target.messages.length + 1,
                role: "system",
                content: summary,
                streaming: false,
                toolCalls: [],
                approvals: [],
                citations: [],
                timestamp: now,
              };
              return {
                agentSessionStatesById: {
                  ...prev.agentSessionStatesById,
                  [sessionId]: {
                    ...target,
                    messages: [...target.messages, sysMsg],
                    updatedAt: now,
                  },
                },
              };
            });
            return;
          }
        }
      }

      if (
        isAgentProviderPresetBlockedByAirGap(
          activePreset,
          state.privacyCostSettings.airGapped,
        )
      ) {
        const uxT = getWorkbenchTranslations(state.locale);
        const blockedMessage = uxT.agentAirGapProviderBlocked.replace(
          "{provider}",
          activePreset.label,
        );
        set((prev) => {
          const target =
            prev.agentSessionStatesById[sessionId] ??
            makeEmptyAgentSessionState(sessionId);
          const now = new Date().toISOString();
          const sysMsg: AgentChatTurnMessage = {
            id: createAgentId("sys"),
            turnId: target.messages.length + 1,
            role: "system",
            content: blockedMessage,
            streaming: false,
            toolCalls: [],
            approvals: [],
            citations: [],
            timestamp: now,
          };
          const patched: AgentChatSessionState = {
            ...target,
            status: "idle",
            activeRunId: null,
            lastError: blockedMessage,
            messages: [...target.messages, sysMsg],
            updatedAt: now,
          };
          return {
            agentSessionStatesById: {
              ...prev.agentSessionStatesById,
              [sessionId]: patched,
            },
            agentSessions: upsertAgentSessionSummary(
              prev.agentSessions,
              patched,
            ),
          };
        });
        return;
      }

      if (
        currentSession.activeRunId !== null ||
        currentSession.status === "running" ||
        currentSession.status === "awaiting_approval"
      ) {
        return;
      }

      const effectiveQuestion =
        synthesisCtx !== null
          ? trimmed.length > 0
            ? `${trimmed}\n\n${synthesisCtx.promptPreview}`
            : synthesisCtx.promptPreview
          : trimmed;
      const displayUserText =
        trimmed.length > 0
          ? trimmed
          : synthesisCtx?.query ||
            (state.locale === "zh-CN"
              ? "综合分析已引用证据"
              : "Synthesize grounded evidence");

      if (synthesisCtx !== null) {
        get().clearPendingSynthesisContext();
      }

      const isAcpRuntime = activeRuntime === "external-acp";
      const providerConfig = buildAgentProviderConfigFromPreset(
        activePreset,
        state.privacyCostSettings.airGapped,
      );
      const now = new Date().toISOString();

      const pendingTurnToken = -1 - currentSession.messages.length;
      const userMsg: AgentChatTurnMessage = {
        id: createAgentId("user"),
        turnId: currentSession.messages.length + 1,
        role: "user",
        content: displayUserText,
        streaming: false,
        toolCalls: [],
        approvals: [],
        citations:
          synthesisCtx !== null
            ? synthesisCtx.cards.map((card) => ({
                id: card.id,
                title: card.title,
                sourcePath: card.sourcePath,
                quote: card.quote,
                quoteSha256: card.quoteSha256,
                ...(card.k5Span !== undefined
                  ? {
                      charStart: card.k5Span.charStart,
                      charEnd: card.k5Span.charEnd,
                      docId: card.k5Span.docId,
                      blockId: card.k5Span.blockId,
                    }
                  : {}),
                evidenceCardId: card.id,
              }))
            : [],
        timestamp: now,
      };
      const assistantPlaceholder: AgentChatTurnMessage = {
        id: createAgentId("asst"),
        turnId: pendingTurnToken,
        role: "assistant",
        runtimeKind: activeRuntime,
        content: "",
        streaming: true,
        toolCalls: [],
        approvals: [],
        citations: [],
        timestamp: now,
      };

      const optimisticSession: AgentChatSessionState = {
        ...currentSession,
        providerId: activePreset.id,
        model: activePreset.model,
        runtimeKind: activeRuntime,
        status: "running",
        messages: [...currentSession.messages, userMsg, assistantPlaceholder],
        lastError: null,
        updatedAt: now,
      };

      set((prev) => ({
        agentSessionStatesById: {
          ...prev.agentSessionStatesById,
          [sessionId]: optimisticSession,
        },
        agentSessions: upsertAgentSessionSummary(
          prev.agentSessions,
          optimisticSession,
        ),
      }));

      const bridge = getBridge();
      if (bridge?.startAgentRun !== undefined) {
        const hasProfileProvider =
          state.profile?.providers.some((p) => p.id === activePreset.id) ??
          false;
        const shouldSendExplicitProvider =
          Boolean(currentSession.providerCustomized) ||
          state.agentProviderCustomized ||
          hasProfileProvider ||
          providerConfig.pluginId !== undefined;
        const acpAdapterId =
          activePreset.acpAdapterId ??
          (activePreset.id.startsWith("external-acp-")
            ? activePreset.id.slice("external-acp-".length)
            : activePreset.id);
        try {
          const canvasContext =
            state.canvasAgentContext !== null
              ? {
                  filePath: state.canvasAgentContext.filePath,
                  ...(state.canvasAgentContext.sourceRefId !== undefined
                    ? {
                        sourceRefId: state.canvasAgentContext.sourceRefId,
                      }
                    : {}),
                  selection: {
                    nodeIds: state.canvasAgentContext.selection.nodeIds,
                    edgeIds: state.canvasAgentContext.selection.edgeIds,
                    strokeIds: state.canvasAgentContext.selection.strokeIds,
                    summary: state.canvasAgentContext.selection.summary,
                  },
                }
              : undefined;
          const started = await bridge.startAgentRun({
            ...(state.activeVault !== null
              ? { vaultId: state.activeVault.id }
              : {}),
            sessionId,
            title: currentSession.title,
            question: effectiveQuestion,
            runtimeKind: isAcpRuntime ? "acp" : "builtin",
            ...(!isAcpRuntime && shouldSendExplicitProvider
              ? { provider: providerConfig }
              : {}),
            ...(isAcpRuntime ? { acp: { adapterId: acpAdapterId } } : {}),
            ...(canvasContext !== undefined ? { canvasContext } : {}),
            stream: true,
            locale: state.locale,
            ...(currentSession.activeSkills.length > 0
              ? { activeSkillNames: currentSession.activeSkills }
              : {}),
          });
          set((prev) => {
            const latest = prev.agentSessionStatesById[sessionId];
            if (latest === undefined) {
              return prev;
            }
            // Only set activeRunId if the run is still streaming/awaiting approval.
            const stillActive = latest.messages.some((m) => m.streaming);
            if (!stillActive) {
              return prev;
            }
            const patched: AgentChatSessionState = {
              ...latest,
              activeRunId: started.runId,
              messages: latest.messages.map((m) =>
                m.id === assistantPlaceholder.id
                  ? { ...m, runId: started.runId }
                  : m,
              ),
            };
            return {
              agentSessionStatesById: {
                ...prev.agentSessionStatesById,
                [sessionId]: patched,
              },
              agentSessions: upsertAgentSessionSummary(
                prev.agentSessions,
                patched,
              ),
            };
          });
        } catch (err: unknown) {
          const msgText = sanitizeUserErrorMessage(err, get().locale);
          set((prev) => {
            const latest = prev.agentSessionStatesById[sessionId];
            if (latest === undefined) {
              return prev;
            }
            const updatedMsgs = latest.messages.map((m) =>
              m.id === assistantPlaceholder.id
                ? { ...m, streaming: false, errorMessage: msgText }
                : m,
            );
            const patched: AgentChatSessionState = {
              ...latest,
              status: "error",
              activeRunId: null,
              lastError: msgText,
              messages: updatedMsgs,
            };
            return {
              agentSessionStatesById: {
                ...prev.agentSessionStatesById,
                [sessionId]: patched,
              },
              agentSessions: upsertAgentSessionSummary(
                prev.agentSessions,
                patched,
              ),
            };
          });
        }
        return;
      }

      // Pure in-memory fallback when running outside Electron host (browser demo / offline preview).
      const matchingCards = (
        synthesisCtx?.cards ??
        state.evidenceCards.filter((card) =>
          `${card.title} ${card.quote} ${card.sourcePath}`
            .toLowerCase()
            .includes(displayUserText.toLowerCase().split(/\s+/)[0] ?? ""),
        )
      ).slice(0, 3);
      const fallbackCitations: AgentChatCitationItem[] = matchingCards.map(
        (card) => ({
          id: card.id,
          title: card.title,
          sourcePath: card.sourcePath,
          quote: card.quote,
          quoteSha256: card.quoteSha256,
          ...(card.k5Span !== undefined
            ? {
                charStart: card.k5Span.charStart,
                charEnd: card.k5Span.charEnd,
                docId: card.k5Span.docId,
                blockId: card.k5Span.blockId,
              }
            : {}),
          evidenceCardId: card.id,
        }),
      );
      const fallbackBody =
        fallbackCitations.length > 0
          ? `Grounded synthesis for **${displayUserText}** using ${fallbackCitations.length} Vault citation(s):\n\n` +
            fallbackCitations
              .map((c, idx) => `- **[${idx + 1}] ${c.title}**: "${c.quote}"`)
              .join("\n")
          : `Local preview response for **${displayUserText}**. Connect an OpenAI-compatible or local provider in Settings to stream live runs.`;

      set((prev) => {
        const latest = prev.agentSessionStatesById[sessionId];
        if (latest === undefined) {
          return prev;
        }
        const updatedMsgs = latest.messages.map((m) =>
          m.id === assistantPlaceholder.id
            ? {
                ...m,
                turnId: latest.messages.length,
                streaming: false,
                content: fallbackBody,
                citations: fallbackCitations,
                degradedToL0Fts5: !isAcpRuntime,
                runtimeKind: activeRuntime,
                ...(isAcpRuntime
                  ? {
                      billingMode: "subscription" as const,
                    }
                  : {
                      billingMode: "local-free" as const,
                      costEstimate: {
                        tier: "local-free" as const,
                        displayBadge: "$0.00 (Local / Intranet)",
                        estimatedInputTokens: 256,
                        estimatedOutputTokens: 128,
                        estimatedMinUsd: 0,
                        estimatedWorstCaseUsd: 0,
                      },
                    }),
              }
            : m,
        );
        const patched: AgentChatSessionState = {
          ...latest,
          status: "idle",
          activeRunId: null,
          messages: updatedMsgs,
          updatedAt: new Date().toISOString(),
        };
        return {
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [sessionId]: patched,
          },
          agentSessions: upsertAgentSessionSummary(prev.agentSessions, patched),
        };
      });
    },

    cancelAgentRun: async (sessionId) => {
      const state = get();
      const targetId = sessionId ?? state.activeAgentSessionId;
      const session = state.agentSessionStatesById[targetId];
      if (session === undefined || session.activeRunId === null) {
        return;
      }
      const runId = session.activeRunId;
      runtime.cancelledAgentRunIds.add(runId);
      if (runtime.cancelledAgentRunIds.size > 100) {
        const oldest = runtime.cancelledAgentRunIds.values().next().value;
        if (oldest !== undefined) {
          runtime.cancelledAgentRunIds.delete(oldest);
        }
      }
      const bridge = getBridge();
      if (bridge?.cancelAgentRun !== undefined) {
        try {
          await bridge.cancelAgentRun({ runId });
        } catch {
          // Finalize UI status cleanly even if run already exited.
        }
      }
      set((prev) => {
        const cur = prev.agentSessionStatesById[targetId];
        if (cur === undefined) {
          return prev;
        }
        const patched: AgentChatSessionState = {
          ...cur,
          status: "idle",
          activeRunId: null,
          messages: cur.messages.map((m) =>
            m.streaming ? { ...m, streaming: false } : m,
          ),
          updatedAt: new Date().toISOString(),
        };
        return {
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [targetId]: patched,
          },
          agentSessions: upsertAgentSessionSummary(prev.agentSessions, patched),
        };
      });
    },

    resolveAgentApproval: async (sessionId, runId, approvalId, decision) => {
      set((prev) => {
        const cur = prev.agentSessionStatesById[sessionId];
        if (cur === undefined) {
          return prev;
        }
        return {
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [sessionId]: {
              ...cur,
              messages: cur.messages.map((m) => ({
                ...m,
                approvals: m.approvals.map((ap) =>
                  ap.approvalId === approvalId
                    ? { ...ap, resolving: true, error: undefined }
                    : ap,
                ),
              })),
            },
          },
        };
      });

      const bridge = getBridge();
      try {
        if (bridge?.resolveAgentApproval !== undefined) {
          await bridge.resolveAgentApproval({
            runId,
            approvalId,
            decision,
          });
        }
        set((prev) => {
          const cur = prev.agentSessionStatesById[sessionId];
          if (cur === undefined) {
            return prev;
          }
          const nextMsgs = cur.messages.map((m) => ({
            ...m,
            approvals: m.approvals.map((ap) =>
              ap.approvalId === approvalId
                ? {
                    ...ap,
                    status: "resolved" as const,
                    decision,
                    resolving: false,
                  }
                : ap,
            ),
          }));
          const hasMorePending = nextMsgs.some((m) =>
            m.approvals.some((ap) => ap.status === "pending"),
          );
          const patched: AgentChatSessionState = {
            ...cur,
            status: hasMorePending
              ? "awaiting_approval"
              : cur.activeRunId !== null
                ? "running"
                : "idle",
            messages: nextMsgs,
          };
          return {
            agentSessionStatesById: {
              ...prev.agentSessionStatesById,
              [sessionId]: patched,
            },
            agentSessions: upsertAgentSessionSummary(
              prev.agentSessions,
              patched,
            ),
          };
        });
      } catch (err: unknown) {
        const errorMsg = sanitizeUserErrorMessage(err, get().locale);
        set((prev) => {
          const cur = prev.agentSessionStatesById[sessionId];
          if (cur === undefined) {
            return prev;
          }
          return {
            agentSessionStatesById: {
              ...prev.agentSessionStatesById,
              [sessionId]: {
                ...cur,
                messages: cur.messages.map((m) => ({
                  ...m,
                  approvals: m.approvals.map((ap) =>
                    ap.approvalId === approvalId
                      ? { ...ap, resolving: false, error: errorMsg }
                      : ap,
                  ),
                })),
              },
            },
          };
        });
      }
    },

    jumpToAgentCitation: (citation) => {
      const state = get();
      const existingCard =
        citation.evidenceCardId !== undefined
          ? state.evidenceCards.find((c) => c.id === citation.evidenceCardId)
          : state.evidenceCards.find(
              (c) =>
                c.quoteSha256 === citation.quoteSha256 ||
                (citation.charStart === undefined &&
                  (c.sourcePath === citation.sourcePath ||
                    c.sourcePath.endsWith(`/${citation.sourcePath}`))),
            );
      if (existingCard !== undefined) {
        state.jumpToEvidenceCard(existingCard.id);
        return;
      }

      const cleanTarget = citation.sourcePath.replace(/\\/g, "/");
      const matchNodeByPath = (
        nodes: readonly VaultExplorerNode[],
      ): VaultExplorerNode | null => {
        for (const node of nodes) {
          if (node.kind !== "folder") {
            const cleanNode = node.path.replace(/\\/g, "/");
            if (
              cleanNode === cleanTarget ||
              cleanNode.endsWith(`/${cleanTarget}`) ||
              cleanTarget.endsWith(`/${node.name}`)
            ) {
              return node;
            }
          }
          if (node.children !== undefined) {
            const found = matchNodeByPath(node.children);
            if (found !== null) {
              return found;
            }
          }
        }
        return null;
      };

      const matchedNode = matchNodeByPath(state.explorerSources);
      const targetPath = matchedNode?.path ?? citation.sourcePath;
      const fileName =
        matchedNode?.name ?? targetPath.split(/[\\/]/).pop() ?? citation.title;
      const existingBuffer = state.noteBuffersByPath[targetPath];
      const targetText =
        existingBuffer?.text ??
        matchedNode?.documentText ??
        (targetPath === state.activeNotePath
          ? state.activeDocumentText
          : undefined);
      const charStart = citation.charStart ?? 0;
      const charEnd = citation.charEnd ?? charStart + citation.quote.length;

      const span: K5CitationSpan = {
        charStart,
        charEnd,
        quote: citation.quote,
        quoteSha256: citation.quoteSha256,
        docId: citation.docId ?? matchedNode?.id ?? citation.id,
        blockId: citation.blockId ?? null,
      };

      const switchingNote =
        targetPath.length > 0 && targetPath !== state.activeNotePath;

      set((prev) => {
        const nextLayout = ensurePanelVisible(
          prev.workspaceLayout,
          "notes",
          switchingNote
            ? {
                title: fileName,
                notePath: targetPath,
              }
            : undefined,
        );
        return {
          vaultGrepOpen: false,
          activeTabId: "notes",
          activeCitationSpan: span,
          cursorUtf8Offset: charStart,
          pendingJumpLocation: {
            notePath: targetPath,
            line: 1,
            utf8ByteOffset: charStart,
            matchLength: citation.quote.length,
            seq: ++runtime.nextJumpSeq,
          },
          ...(switchingNote ? { activeNotePath: targetPath } : {}),
          ...(matchedNode !== null
            ? { activeExplorerNodeId: matchedNode.id }
            : {}),
          ...(switchingNote && targetText !== undefined
            ? {
                activeDocumentText: targetText,
                lastSavedDocumentText:
                  existingBuffer?.lastSavedText ?? targetText,
                noteDirty: existingBuffer?.dirty ?? false,
                noteBuffersByPath: {
                  ...prev.noteBuffersByPath,
                  [targetPath]: upsertNoteBufferPreservingSyncMeta(
                    prev.noteBuffersByPath[targetPath] ?? existingBuffer,
                    {
                      text: targetText,
                      lastSavedText:
                        existingBuffer?.lastSavedText ?? targetText,
                      dirty: existingBuffer?.dirty ?? false,
                    },
                  ),
                },
              }
            : {}),
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
        };
      });
      if (
        switchingNote &&
        existingBuffer === undefined &&
        getBridge()?.readNote !== undefined
      ) {
        void get().loadNotePathIntoBuffer(targetPath);
      }
    },
  };
}
