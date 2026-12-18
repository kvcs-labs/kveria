import { findLeafById } from "@kveria/panel-wm";
import type { LayoutNode } from "@kveria/panel-wm";
import {
  findAgentPresetForRuntime,
  normalizeAgentRuntimeKind,
  resolveAgentProviderPresets,
} from "../helpers/agent-chat-helpers.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";
import type {
  AgentChatSessionState,
  AgentChatToolCallItem,
  AgentChatTurnMessage,
  AgentSessionSummaryItem,
} from "../types.ts";

type AgentSessionsSlice = Pick<
  WorkbenchState,
  | "selectAgentProvider"
  | "selectAgentRuntime"
  | "selectAgentSession"
  | "createNewAgentSession"
  | "forkAgentSession"
  | "rewindAgentSession"
  | "compactAgentSession"
  | "setAgentSessionGoal"
  | "toggleAgentSessionSkill"
  | "refreshAgentSessionsFromBridge"
  | "loadAgentSessionHistory"
>;

/**
 * Manages agent session selection, creation, forking, rewind, compaction, and history actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createAgentSessionsSlice(
  ctx: WorkbenchSliceContext,
): AgentSessionsSlice {
  const {
    applyAgentProviderSelection,
    createAgentId,
    get,
    getBridge,
    makeEmptyAgentSessionState,
    rebindPinnedAgentTabInLayout,
    resolveDefaultAgentSessionPreset,
    set,
    upsertAgentSessionSummary,
  } = ctx;
  return {
    selectAgentProvider: (providerId, targetSessionId) => {
      const state = get();
      const presets = resolveAgentProviderPresets(
        state.profile,
        state.activePluginContributions,
      );
      const match = presets.find((p) => p.id === providerId);
      if (match === undefined) {
        return;
      }
      applyAgentProviderSelection(match, targetSessionId);
    },

    selectAgentRuntime: (runtime, targetSessionId) => {
      const state = get();
      const presets = resolveAgentProviderPresets(
        state.profile,
        state.activePluginContributions,
      );
      const resolvedId = targetSessionId ?? state.activeAgentSessionId;
      const currentSession =
        state.agentSessionStatesById[resolvedId] ??
        makeEmptyAgentSessionState(resolvedId);
      const currentPreset = presets.find(
        (preset) =>
          preset.id ===
          (currentSession.providerId || state.agentSelectedProviderId),
      );
      const currentRuntime = normalizeAgentRuntimeKind(
        currentPreset?.runtime ?? currentSession.runtimeKind,
      );
      if (currentRuntime === runtime) {
        if (
          currentPreset !== undefined &&
          (currentPreset.id !== currentSession.providerId ||
            currentSession.runtimeKind !== runtime ||
            (resolvedId === state.activeAgentSessionId &&
              state.privacyCostSettings.agentRuntime !== runtime))
        ) {
          applyAgentProviderSelection(currentPreset, resolvedId);
        } else if (
          resolvedId === state.activeAgentSessionId &&
          state.privacyCostSettings.agentRuntime !== runtime
        ) {
          set((prev) => ({
            privacyCostSettings: {
              ...prev.privacyCostSettings,
              agentRuntime: runtime,
            },
          }));
        }
        return;
      }
      const match = findAgentPresetForRuntime(presets, runtime);
      if (match === undefined) {
        return;
      }
      applyAgentProviderSelection(match, resolvedId);
    },

    selectAgentSession: async (sessionId, options = {}) => {
      const state = get();
      const existing = state.agentSessionStatesById[sessionId];
      if (existing === undefined) {
        const summary = state.agentSessions.find((s) => s.id === sessionId);
        const seededPreset = resolveDefaultAgentSessionPreset(
          state.profile,
          state.activePluginContributions,
          state.agentSelectedProviderId,
          summary?.runtimeKind,
        );
        const seeded = makeEmptyAgentSessionState(
          sessionId,
          summary?.title ?? sessionId,
          {
            providerId: seededPreset.id,
            model: seededPreset.model,
            runtimeKind: seededPreset.runtime,
            createdAt: summary?.createdAt ?? new Date().toISOString(),
            updatedAt: summary?.updatedAt ?? new Date().toISOString(),
            ...(summary?.activeRunId !== undefined
              ? {
                  activeRunId: summary.activeRunId,
                  status: summary.activeRunStatus ?? "running",
                }
              : {}),
          },
        );
        set((prev) => ({
          activeAgentSessionId: sessionId,
          workspaceLayout: {
            ...prev.workspaceLayout,
            root: rebindPinnedAgentTabInLayout(
              prev.workspaceLayout.root,
              options.targetLeafId,
              prev.workspaceLayout.focusedLeafId,
              sessionId,
              seeded.title,
            ),
          },
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [sessionId]: seeded,
          },
          agentSessions: upsertAgentSessionSummary(prev.agentSessions, seeded),
        }));
      } else {
        set((prev) => ({
          activeAgentSessionId: sessionId,
          workspaceLayout: {
            ...prev.workspaceLayout,
            root: rebindPinnedAgentTabInLayout(
              prev.workspaceLayout.root,
              options.targetLeafId,
              prev.workspaceLayout.focusedLeafId,
              sessionId,
              existing.title,
            ),
          },
        }));
      }

      const after = get().agentSessionStatesById[sessionId];
      if (
        after !== undefined &&
        after.messages.length === 0 &&
        getBridge()?.getAgentSessionHistory !== undefined &&
        get().activeVault !== null
      ) {
        await get().loadAgentSessionHistory(sessionId);
      }
    },

    createNewAgentSession: (options = {}) => {
      const state = get();
      const sessionId = createAgentId("sess");
      const presets = resolveAgentProviderPresets(
        state.profile,
        state.activePluginContributions,
      );
      const preset =
        presets.find((p) => p.id === state.agentSelectedProviderId) ??
        presets[0]!;
      const title =
        options.title?.trim() ||
        (state.locale === "zh-CN"
          ? `会话 ${state.agentSessions.length + 1}`
          : `Session ${state.agentSessions.length + 1}`);
      const nextSession = makeEmptyAgentSessionState(sessionId, title, {
        providerId: preset.id,
        model: preset.model,
        runtimeKind: preset.runtime,
      });

      set((prev) => ({
        activeAgentSessionId: sessionId,
        ...(!options.openInNewTab
          ? {
              workspaceLayout: {
                ...prev.workspaceLayout,
                root: rebindPinnedAgentTabInLayout(
                  prev.workspaceLayout.root,
                  options.targetLeafId,
                  prev.workspaceLayout.focusedLeafId,
                  sessionId,
                  title,
                ),
              },
            }
          : {}),
        agentSessionStatesById: {
          ...prev.agentSessionStatesById,
          [sessionId]: nextSession,
        },
        agentSessions: upsertAgentSessionSummary(
          prev.agentSessions,
          nextSession,
        ),
      }));

      if (options.openInNewTab) {
        const leafId =
          options.targetLeafId !== undefined &&
          findLeafById(get().workspaceLayout.root, options.targetLeafId) !==
            null
            ? options.targetLeafId
            : get().workspaceLayout.focusedLeafId;
        get().dockTabIntoWorkspaceLeaf(
          leafId,
          {
            key: `tab-agents-${sessionId}`,
            kind: "agents",
            title,
            agentSessionId: sessionId,
            closable: true,
          },
          "center",
        );
      }

      return sessionId;
    },

    forkAgentSession: (sourceSessionId, options = {}) => {
      const state = get();
      const resolvedSourceId = sourceSessionId ?? state.activeAgentSessionId;
      const source =
        state.agentSessionStatesById[resolvedSourceId] ??
        makeEmptyAgentSessionState(resolvedSourceId);

      let copiedMessages = [...source.messages];
      let forkedAtTurnIndex = source.messages.length;
      if (
        options.turnIndex !== undefined &&
        Number.isFinite(options.turnIndex)
      ) {
        const clamped = Math.max(0, Math.trunc(options.turnIndex));
        if (clamped === 0) {
          copiedMessages = [];
          forkedAtTurnIndex = 0;
        } else {
          const byTurnId = source.messages.findIndex(
            (m) => m.turnId === clamped && m.role === "assistant",
          );
          const sliceEnd =
            byTurnId >= 0
              ? byTurnId + 1
              : Math.min(source.messages.length, clamped * 2);
          copiedMessages = source.messages.slice(0, sliceEnd);
          forkedAtTurnIndex = clamped;
        }
      }

      const forkedId = createAgentId("fork");
      const forkedTitle = options.title?.trim() || `${source.title} (Fork)`;
      const now = new Date().toISOString();
      const systemNotice: AgentChatTurnMessage = {
        id: createAgentId("sys"),
        turnId: copiedMessages.length + 1,
        role: "system",
        content:
          state.locale === "zh-CN"
            ? `已从「${source.title}」创建零拷贝分支（保留 ${copiedMessages.length} 条上下文）。`
            : `Forked zero-copy branch from "${source.title}" (${copiedMessages.length} context message(s) inherited).`,
        streaming: false,
        toolCalls: [],
        approvals: [],
        citations: [],
        timestamp: now,
      };
      const forkedSession: AgentChatSessionState = {
        ...source,
        sessionId: forkedId,
        title: forkedTitle,
        parentSessionId: source.sessionId,
        forkedAtTurnIndex,
        status: "idle",
        activeRunId: null,
        messages: [
          ...copiedMessages.map((msg) => ({
            ...msg,
            streaming: false,
            approvals: msg.approvals.map((ap) =>
              ap.status === "pending"
                ? {
                    ...ap,
                    status: "resolved" as const,
                    decision: "deny" as const,
                  }
                : ap,
            ),
          })),
          systemNotice,
        ],
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };

      const shouldSelect = options.selectForked !== false;
      const targetLeafId =
        options.targetLeafId !== undefined &&
        findLeafById(state.workspaceLayout.root, options.targetLeafId) !== null
          ? options.targetLeafId
          : state.workspaceLayout.focusedLeafId;

      const pinUnboundAgentTabInNode = (node: LayoutNode): LayoutNode => {
        if (node.type === "leaf") {
          if (node.id !== targetLeafId) {
            return node;
          }
          return {
            ...node,
            tabs: node.tabs.map((tab) =>
              tab.kind === "agents" && tab.agentSessionId === undefined
                ? { ...tab, agentSessionId: resolvedSourceId }
                : tab,
            ),
          };
        }
        return {
          ...node,
          first: pinUnboundAgentTabInNode(node.first),
          second: pinUnboundAgentTabInNode(node.second),
        };
      };

      set((prev) => ({
        ...(shouldSelect ? { activeAgentSessionId: forkedId } : {}),
        ...(options.openSplit !== false
          ? {
              workspaceLayout: {
                ...prev.workspaceLayout,
                root: pinUnboundAgentTabInNode(prev.workspaceLayout.root),
              },
            }
          : {}),
        agentSessionStatesById: {
          ...prev.agentSessionStatesById,
          [forkedId]: forkedSession,
        },
        agentSessions: upsertAgentSessionSummary(
          prev.agentSessions,
          forkedSession,
        ),
      }));

      if (options.openSplit !== false) {
        get().splitWorkspaceLeaf(
          targetLeafId,
          "horizontal",
          {
            key: `tab-agents-${forkedId}`,
            kind: "agents",
            title: forkedTitle,
            agentSessionId: forkedId,
            closable: true,
          },
          "after",
        );
        set({ activeTabId: "agents" });
      }

      return forkedId;
    },

    rewindAgentSession: (sessionId, turnTarget) => {
      const state = get();
      const session = state.agentSessionStatesById[sessionId];
      if (session === undefined) {
        return false;
      }
      const trimmed = turnTarget.trim();
      const parsedIdx = Number.parseInt(trimmed, 10);
      let nextMessages: AgentChatTurnMessage[];
      if (Number.isInteger(parsedIdx) && parsedIdx >= 0) {
        if (parsedIdx === 0) {
          nextMessages = [];
        } else {
          const matchIdx = session.messages.findIndex(
            (m) => m.turnId === parsedIdx && m.role === "assistant",
          );
          const sliceEnd =
            matchIdx >= 0
              ? matchIdx + 1
              : Math.min(session.messages.length, parsedIdx * 2);
          nextMessages = session.messages.slice(0, sliceEnd);
        }
      } else {
        const idIdx = session.messages.findIndex((m) => m.id === trimmed);
        if (idIdx < 0) {
          return false;
        }
        nextMessages = session.messages.slice(0, idIdx + 1);
      }

      const now = new Date().toISOString();
      const noticeMsg: AgentChatTurnMessage = {
        id: createAgentId("sys"),
        turnId: nextMessages.length + 1,
        role: "system",
        content:
          state.locale === "zh-CN"
            ? "对话上下文指针已回退。磁盘文件与 KVCS 提交记录均未被修改。"
            : "Dialogue context pointer moved only. No files on disk or KVCS commits were modified or rolled back.",
        streaming: false,
        toolCalls: [],
        approvals: [],
        citations: [],
        timestamp: now,
      };
      const updated: AgentChatSessionState = {
        ...session,
        messages: [...nextMessages, noticeMsg],
        updatedAt: now,
      };
      set((prev) => ({
        agentSessionStatesById: {
          ...prev.agentSessionStatesById,
          [sessionId]: updated,
        },
        agentSessions: upsertAgentSessionSummary(prev.agentSessions, updated),
      }));
      return true;
    },

    compactAgentSession: (sessionId) => {
      const state = get();
      const session = state.agentSessionStatesById[sessionId];
      if (session === undefined) {
        return false;
      }
      const nonSystem = session.messages.filter((m) => m.role !== "system");
      const keepTail = nonSystem.slice(-4);
      const droppedCount = Math.max(0, nonSystem.length - keepTail.length);
      const now = new Date().toISOString();
      const noticeText =
        droppedCount > 0
          ? state.locale === "zh-CN"
            ? `已压缩较早的 ${droppedCount} 条对话轮次，保留最近上下文。`
            : `Compacted ${droppedCount} older dialogue turn(s) while preserving recent context.`
          : state.locale === "zh-CN"
            ? "当前对话体积已在预算内，无需截断历史轮次。"
            : "Dialogue fits within Zone 3 budget; no turns truncated.";
      const noticeMsg: AgentChatTurnMessage = {
        id: createAgentId("sys"),
        turnId: keepTail.length + 1,
        role: "system",
        content: noticeText,
        streaming: false,
        toolCalls: [],
        approvals: [],
        citations: [],
        timestamp: now,
      };
      const updated: AgentChatSessionState = {
        ...session,
        messages: [...keepTail, noticeMsg],
        compactedNotice: noticeText,
        updatedAt: now,
      };
      set((prev) => ({
        agentSessionStatesById: {
          ...prev.agentSessionStatesById,
          [sessionId]: updated,
        },
        agentSessions: upsertAgentSessionSummary(prev.agentSessions, updated),
      }));
      return true;
    },

    setAgentSessionGoal: (sessionId, goalText) => {
      set((prev) => {
        const session =
          prev.agentSessionStatesById[sessionId] ??
          makeEmptyAgentSessionState(sessionId);
        const now = new Date().toISOString();
        const cleanGoal = goalText?.trim() || undefined;
        const noticeMsg: AgentChatTurnMessage = {
          id: createAgentId("sys"),
          turnId: session.messages.length + 1,
          role: "system",
          content:
            cleanGoal !== undefined
              ? prev.locale === "zh-CN"
                ? `已设置会话目标：${cleanGoal}`
                : `Session goal updated: ${cleanGoal}`
              : prev.locale === "zh-CN"
                ? "已清除会话目标。"
                : "Session goal cleared.",
          streaming: false,
          toolCalls: [],
          approvals: [],
          citations: [],
          timestamp: now,
        };
        const updated: AgentChatSessionState = {
          ...session,
          activeGoal: cleanGoal,
          messages: [...session.messages, noticeMsg],
          updatedAt: now,
        };
        return {
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [sessionId]: updated,
          },
          agentSessions: upsertAgentSessionSummary(prev.agentSessions, updated),
        };
      });
    },

    toggleAgentSessionSkill: (sessionId, skillName, active) => {
      const trimmed = skillName.trim();
      if (trimmed.length === 0) {
        return;
      }
      set((prev) => {
        const session =
          prev.agentSessionStatesById[sessionId] ??
          makeEmptyAgentSessionState(sessionId);
        const nextSkills = active
          ? session.activeSkills.includes(trimmed)
            ? session.activeSkills
            : [...session.activeSkills, trimmed]
          : session.activeSkills.filter((s) => s !== trimmed);
        const updated: AgentChatSessionState = {
          ...session,
          activeSkills: nextSkills,
          updatedAt: new Date().toISOString(),
        };
        return {
          agentSessionStatesById: {
            ...prev.agentSessionStatesById,
            [sessionId]: updated,
          },
        };
      });
    },

    refreshAgentSessionsFromBridge: async () => {
      const state = get();
      const bridge = getBridge();
      if (
        bridge?.listAgentSessions === undefined ||
        state.activeVault === null
      ) {
        return;
      }
      try {
        const res = await bridge.listAgentSessions({
          vaultId: state.activeVault.id,
        });
        set((prev) => {
          const nextMap = { ...prev.agentSessionStatesById };
          let nextSummaries: readonly AgentSessionSummaryItem[] = [
            ...prev.agentSessions,
          ];
          for (const item of res.sessions) {
            const existing = nextMap[item.id];
            const seededPreset =
              existing === undefined
                ? resolveDefaultAgentSessionPreset(
                    prev.profile,
                    prev.activePluginContributions,
                    prev.agentSelectedProviderId,
                    item.runtimeKind,
                  )
                : undefined;
            const merged: AgentChatSessionState =
              existing !== undefined
                ? {
                    ...existing,
                    title: item.title || existing.title,
                    runtimeKind: normalizeAgentRuntimeKind(item.runtimeKind),
                    updatedAt: item.updatedAt,
                    ...(item.activeRunId !== undefined
                      ? {
                          activeRunId: item.activeRunId,
                          status: item.activeRunStatus ?? "running",
                        }
                      : {}),
                  }
                : makeEmptyAgentSessionState(item.id, item.title || item.id, {
                    providerId: seededPreset!.id,
                    model: seededPreset!.model,
                    runtimeKind: seededPreset!.runtime,
                    createdAt: item.createdAt,
                    updatedAt: item.updatedAt,
                    ...(item.activeRunId !== undefined
                      ? {
                          activeRunId: item.activeRunId,
                          status: item.activeRunStatus ?? "running",
                        }
                      : {}),
                  });
            nextMap[item.id] = merged;
            nextSummaries = upsertAgentSessionSummary(nextSummaries, merged);
          }
          return {
            agentSessionStatesById: nextMap,
            agentSessions: nextSummaries,
          };
        });
      } catch {
        // Keep local session list intact if host list query fails.
      }
    },

    loadAgentSessionHistory: async (sessionId) => {
      const state = get();
      const bridge = getBridge();
      if (
        bridge?.getAgentSessionHistory === undefined ||
        state.activeVault === null
      ) {
        return;
      }
      try {
        const history = await bridge.getAgentSessionHistory({
          vaultId: state.activeVault.id,
          sessionId,
        });
        const mappedToolCallsByTurn = new Map<
          string,
          AgentChatToolCallItem[]
        >();
        for (const tc of history.toolCalls) {
          const arr = mappedToolCallsByTurn.get(tc.turnId) ?? [];
          arr.push({
            toolCallId: tc.callId,
            toolName: tc.toolName,
            step: arr.length + 1,
            argumentsJson: "{}",
            status: tc.status,
            outputPreview: tc.outputPreview,
            durationMs: tc.durationMs,
          });
          mappedToolCallsByTurn.set(tc.turnId, arr);
        }
        const messages: AgentChatTurnMessage[] = history.turns.map(
          (turn, index) => ({
            id: turn.id,
            turnId: index + 1,
            role: turn.role,
            content: turn.contentPreview,
            streaming: false,
            toolCalls: mappedToolCallsByTurn.get(turn.id) ?? [],
            approvals: [],
            citations: [],
            timestamp: turn.createdAt,
          }),
        );
        set((prev) => {
          const base =
            prev.agentSessionStatesById[sessionId] ??
            makeEmptyAgentSessionState(
              sessionId,
              history.session.title || sessionId,
            );
          const updated: AgentChatSessionState = {
            ...base,
            title: history.session.title || base.title,
            runtimeKind: normalizeAgentRuntimeKind(history.session.runtimeKind),
            messages: messages.length > 0 ? messages : base.messages,
            activeRunId: history.activeRun?.runId ?? null,
            status: history.activeRun?.status ?? "idle",
            updatedAt: history.session.updatedAt,
          };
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
      } catch {
        // Session may be local-only prior to its first backend run.
      }
    },
  };
}
