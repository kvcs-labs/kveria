import type { AgentCapabilities, McpServer } from "@agentclientprotocol/sdk";
import type { BuiltInAgentRuntime } from "../agent/agent-runtime.ts";
import {
  AgentRuntimeError,
  type AgentCostConfirmationHandler,
  type AgentFallbackEvidenceRetriever,
  type AgentResponseFormat,
  type AgentToolDefinition,
  type AgentTurnResult,
} from "../agent/types.ts";
import type { SnapshotFact } from "../context/three-zone.ts";
import type { EvidenceCard } from "../retrieval/qcce-pipeline.ts";
import type { KveriaAcpClient } from "./client.ts";
import {
  AcpClientError,
  type AcpClientEvent,
  type AcpDeploymentMode,
  type AcpQuotaSummary,
  type AcpTurnResult,
  type ContentBlock,
  type KveriaLocalMcpInjectionOptions,
  type StopReason,
} from "./types.ts";

/** Discriminator identifying whether an interactive runtime is built-in or external ACP. */
export type InteractiveAgentKind = "builtin" | "acp";

/** Session startup parameters accepted by `InteractiveAgentRuntime.startSession`. */
export interface InteractiveSessionStartOptions {
  /** Absolute workspace or Vault root path for the session. */
  readonly cwd?: string;
  /** Optional additional absolute workspace roots exposed to ACP sessions. */
  readonly additionalDirectories?: readonly string[];
  /** Optional Kveria Local MCP Server injection parameters for ACP sessions. */
  readonly mcpInjection?: KveriaLocalMcpInjectionOptions;
  /** Optional extra validated MCP servers forwarded to ACP `session/new`. */
  readonly extraMcpServers?: readonly McpServer[];
  /** Whether to reset prior session history when starting a built-in session. */
  readonly resetHistory?: boolean;
}

/** Session descriptor returned by `InteractiveAgentRuntime.startSession`. */
export interface InteractiveSessionInfo {
  /** Active session identifier. */
  readonly sessionId: string;
  /** Runtime kind backing the session. */
  readonly kind: InteractiveAgentKind;
  /** Injected Kveria Local MCP server name when running in ACP mode. */
  readonly injectedMcpServerName?: string;
}

/** Normalized prompt request shared across Built-in and External ACP runtimes. */
export interface InteractivePromptRequest {
  /** Primary user prompt or question text. */
  readonly promptText: string;
  /** Optional explicit ACP content blocks overriding `promptText` when in ACP mode. */
  readonly promptBlocks?: readonly ContentBlock[];
  /** Optional Zone 2 semi-static snapshot facts forwarded to Built-in Agent runtime. */
  readonly semiStaticFacts?: readonly SnapshotFact[];
  /** Optional local tools forwarded to tool-capable Built-in Agent runtime. */
  readonly tools?: readonly AgentToolDefinition[];
  /** Optional structured JSON format forwarded to Built-in Agent runtime. */
  readonly responseFormat?: AgentResponseFormat;
  /** Marks heavy batch operations for Built-in cost confirmation gating. */
  readonly isBatchBuild?: boolean;
  /** Optional maximum output token override for Built-in Agent runtime. */
  readonly maxOutputTokens?: number;
  /** Optional sampling temperature for Built-in Agent runtime. */
  readonly temperature?: number;
  /** Whether transient Built-in failures degrade to local `L0` + `FTS5` cards. */
  readonly allowDegradedFallback?: boolean;
  /** Caller abort signal honored by both Built-in HTTP/tool loops and ACP `session/cancel`. */
  readonly signal?: AbortSignal;
  /** Cost confirmation hook for metered Built-in providers. */
  readonly onConfirmCost?: AgentCostConfirmationHandler;
  /** Optional fallback evidence retriever override for Built-in Agent runtime. */
  readonly retrieveFallbackEvidence?: AgentFallbackEvidenceRetriever;
  /** Optional per-turn ACP event listener for streaming chunks and tool updates. */
  readonly onEvent?: (event: AcpClientEvent) => void;
}

/** Normalized tool call summary across Built-in and ACP interactive turns. */
export interface InteractiveToolCallSummary {
  /** Tool call identifier. */
  readonly id: string;
  /** Tool name or human-readable title. */
  readonly name: string;
  /** Execution status when reported by ACP. */
  readonly status?: string | null;
}

/** Honest cost or quota summary returned by an interactive runtime turn. */
export type InteractiveCostOrQuota =
  | AcpQuotaSummary
  | {
      readonly mode: "metered-usd";
      readonly displayBadge: string;
      readonly estimatedContextTokens: number;
      readonly estimatedActualUsd: number;
      readonly cumulativeSessionUsd: number;
    };

/** Normalized prompt turn response shared by Built-in and ACP UI panels. */
export interface InteractivePromptResult {
  /** Runtime kind that executed the turn. */
  readonly kind: InteractiveAgentKind;
  /** Active session identifier. */
  readonly sessionId: string;
  /** Final assistant response text. */
  readonly answer: string;
  /** Optional agent reasoning/thought trace when provided by ACP. */
  readonly thoughtText?: string;
  /** Normalized completion reason. */
  readonly stopReason: StopReason;
  /** Grounded `EvidenceCard`s returned by Built-in synthesis or fallback. */
  readonly evidenceCards: readonly EvidenceCard[];
  /** Tool calls observed or executed during the turn. */
  readonly toolCalls: readonly InteractiveToolCallSummary[];
  /** Honest cost or quota badge without fabricated USD estimates. */
  readonly costOrQuota: InteractiveCostOrQuota;
  /** Whether the Built-in runtime degraded to local `L0` + `FTS5` evidence. */
  readonly degradedToL0Fts5: boolean;
  /** Optional raw Built-in turn result when `kind === "builtin"`. */
  readonly builtInResult?: AgentTurnResult;
  /** Optional raw ACP turn result when `kind === "acp"`. */
  readonly acpResult?: AcpTurnResult;
}

/** Capability snapshot advertised by an `InteractiveAgentRuntime`. */
export interface InteractiveAgentCapabilities {
  /** Backing runtime kind. */
  readonly kind: InteractiveAgentKind;
  /** Whether tool calling is supported. */
  readonly toolCalling: boolean;
  /** Whether structured JSON response formatting is supported. */
  readonly structuredJson: boolean;
  /** Whether multimodal image inputs are supported. */
  readonly vision: boolean;
  /** Whether Kveria directly controls Wheel-TS Three-Zone prefix caching. */
  readonly prefixCacheControl: boolean;
  /** Whether this runtime is permitted in Air-Gapped Intranet-Only Mode. */
  readonly airGapAllowed: boolean;
  /** Whether Kveria Local MCP Server is automatically injected into sessions. */
  readonly supportsMcpInjection: boolean;
  /** Whether active turns can be cancelled via `cancelTurn()`. */
  readonly supportsCancel: boolean;
  /** Raw negotiated ACP agent capabilities when `kind === "acp"`. */
  readonly agentCapabilities?: AgentCapabilities;
}

/** Unified interactive runtime interface shared by Built-in and External ACP agents. */
export interface InteractiveAgentRuntime {
  /** Runtime kind (`"builtin"` or `"acp"`). */
  readonly kind: InteractiveAgentKind;
  /** Stable runtime identifier. */
  readonly id: string;
  /** Human-readable display label for the runtime switcher. */
  readonly displayName: string;
  /** Network and privacy deployment boundary. */
  readonly deployment: AcpDeploymentMode;
  /** Whether this runtime is allowed when Air-Gapped Intranet-Only Mode is enabled. */
  readonly airGapAllowed: boolean;
  /**
   * Starts or resets an interactive session for this runtime.
   *
   * @param options Session working directory, optional MCP injection, or reset flags.
   * @returns Normalized session info including active `sessionId`.
   */
  startSession(
    options?: InteractiveSessionStartOptions,
  ): Promise<InteractiveSessionInfo>;
  /**
   * Executes one interactive turn and returns normalized text, tool calls, and cost/quota info.
   *
   * @param request Prompt text/blocks, Zone 2 facts, abort signal, and hooks.
   * @returns Normalized `InteractivePromptResult`.
   */
  sendPrompt(
    request: InteractivePromptRequest,
  ): Promise<InteractivePromptResult>;
  /**
   * Cancels the currently active turn, if any.
   *
   * @returns Resolves once cancellation has been signaled.
   */
  cancelTurn(): Promise<void>;
  /**
   * Lists runtime capabilities and Air-Gap status for UI gating.
   *
   * @returns Capability snapshot `InteractiveAgentCapabilities`.
   */
  listCapabilities(): InteractiveAgentCapabilities;
  /**
   * Releases runtime resources, streams, and subprocesses cleanly.
   *
   * @returns Resolves when teardown finishes.
   */
  dispose(): Promise<void>;
}

/** Metadata overrides accepted by `wrapBuiltInAgentRuntime`. */
export interface WrapBuiltInAgentRuntimeMetadata {
  /** Optional identifier overriding `builtInRuntime.provider.id`. */
  readonly id?: string;
  /** Optional display label overriding `builtInRuntime.provider.model`. */
  readonly displayName?: string;
}

/** Defaults accepted by `wrapAcpClientRuntime`. */
export interface WrapAcpClientRuntimeOptions {
  /** Default workspace cwd used if `startSession()` omits `cwd`. */
  readonly defaultCwd?: string;
  /** Default Local MCP injection options used if `startSession()` omits `mcpInjection`. */
  readonly defaultMcpInjection?: KveriaLocalMcpInjectionOptions;
  /** Default additional absolute workspace roots for `session/new`. */
  readonly additionalDirectories?: readonly string[];
  /** Default extra validated MCP servers for `session/new`. */
  readonly extraMcpServers?: readonly McpServer[];
}

function mapProviderKindToDeployment(
  kind: BuiltInAgentRuntime["provider"]["kind"],
): AcpDeploymentMode {
  switch (kind) {
    case "cloud":
      return "cloud-subscription";
    case "intranet":
      return "intranet-only";
    case "local":
      return "local-only";
  }
}

function linkAbortSignals(
  callerSignal: AbortSignal | undefined,
  turnController: AbortController,
): () => void {
  if (callerSignal === undefined) {
    return () => {};
  }
  if (callerSignal.aborted) {
    turnController.abort(callerSignal.reason);
    return () => {};
  }
  const onAbort = (): void => {
    turnController.abort(callerSignal.reason);
  };
  callerSignal.addEventListener("abort", onAbort, { once: true });
  return () => {
    callerSignal.removeEventListener("abort", onAbort);
  };
}

/**
 * Wraps a `BuiltInAgentRuntime` instance behind the unified `InteractiveAgentRuntime`
 * contract so UI callers can switch transparently between Built-in and External ACP agents.
 *
 * @param builtInRuntime Stateful built-in runtime created via `createBuiltInAgentRuntime`.
 * @param metadata Optional display name and identifier overrides.
 * @returns Unified `InteractiveAgentRuntime` adapter.
 */
export function wrapBuiltInAgentRuntime(
  builtInRuntime: BuiltInAgentRuntime,
  metadata: WrapBuiltInAgentRuntimeMetadata = {},
): InteractiveAgentRuntime {
  const deployment = mapProviderKindToDeployment(builtInRuntime.provider.kind);
  const id = metadata.id ?? builtInRuntime.provider.id;
  const displayName =
    metadata.displayName ??
    `${builtInRuntime.provider.id} (${builtInRuntime.provider.model})`;
  const airGapAllowed = deployment !== "cloud-subscription";

  let sessionCounter = 1;
  let activeSessionId = `builtin-${id}-1`;
  let activeTurnController: AbortController | undefined;
  let disposed = false;

  return {
    kind: "builtin",
    id,
    displayName,
    deployment,
    airGapAllowed,

    startSession(
      options: InteractiveSessionStartOptions = {},
    ): Promise<InteractiveSessionInfo> {
      if (disposed) {
        return Promise.reject(
          new AgentRuntimeError(
            "INVALID_CONFIG",
            "Built-in agent runtime adapter has been disposed.",
          ),
        );
      }
      if (options.resetHistory) {
        builtInRuntime.resetSession();
        sessionCounter += 1;
        activeSessionId = `builtin-${id}-${sessionCounter}`;
      }
      return Promise.resolve({
        sessionId: activeSessionId,
        kind: "builtin",
      });
    },

    async sendPrompt(
      request: InteractivePromptRequest,
    ): Promise<InteractivePromptResult> {
      if (disposed) {
        throw new AgentRuntimeError(
          "INVALID_CONFIG",
          "Built-in agent runtime adapter has been disposed.",
        );
      }
      const turnController = new AbortController();
      activeTurnController = turnController;
      const unlinkSignal = linkAbortSignals(request.signal, turnController);

      try {
        const result = await builtInRuntime.runTurn({
          question: request.promptText,
          semiStaticFacts: request.semiStaticFacts,
          tools: request.tools,
          responseFormat: request.responseFormat,
          isBatchBuild: request.isBatchBuild,
          maxOutputTokens: request.maxOutputTokens,
          temperature: request.temperature,
          allowDegradedFallback: request.allowDegradedFallback,
          signal: turnController.signal,
          onConfirmCost: request.onConfirmCost,
          retrieveFallbackEvidence: request.retrieveFallbackEvidence,
        });

        const isFreeLocalOrIntranet =
          builtInRuntime.provider.pricing === undefined &&
          (builtInRuntime.provider.kind === "local" ||
            builtInRuntime.provider.kind === "intranet");

        const costOrQuota: InteractiveCostOrQuota = isFreeLocalOrIntranet
          ? {
              mode:
                builtInRuntime.provider.kind === "local"
                  ? "local-free"
                  : "intranet-free",
              displayBadge: result.costEstimate.displayBadge,
              estimatedContextTokens: result.costEstimate.estimatedInputTokens,
            }
          : {
              mode: "metered-usd",
              displayBadge: result.costEstimate.displayBadge,
              estimatedContextTokens: result.costEstimate.estimatedInputTokens,
              estimatedActualUsd: result.estimatedActualUsd,
              cumulativeSessionUsd: result.cumulativeSessionUsd,
            };

        return {
          kind: "builtin",
          sessionId: activeSessionId,
          answer: result.answer,
          stopReason: "end_turn",
          evidenceCards: result.evidenceCards,
          toolCalls: result.toolCallsExecuted.map((call) => ({
            id: call.id,
            name: call.name,
            status: "completed",
          })),
          costOrQuota,
          degradedToL0Fts5: result.degradedToL0Fts5,
          builtInResult: result,
        };
      } finally {
        unlinkSignal();
        if (activeTurnController === turnController) {
          activeTurnController = undefined;
        }
      }
    },

    cancelTurn(): Promise<void> {
      activeTurnController?.abort(
        new DOMException("The operation was aborted.", "AbortError"),
      );
      return Promise.resolve();
    },

    listCapabilities(): InteractiveAgentCapabilities {
      return {
        kind: "builtin",
        toolCalling: builtInRuntime.provider.featureFlags.toolCalling,
        structuredJson: builtInRuntime.provider.featureFlags.structuredJson,
        vision: builtInRuntime.provider.featureFlags.vision,
        prefixCacheControl: true,
        airGapAllowed,
        supportsMcpInjection: false,
        supportsCancel: true,
      };
    },

    dispose(): Promise<void> {
      disposed = true;
      activeTurnController?.abort(
        new DOMException("The runtime was disposed.", "AbortError"),
      );
      activeTurnController = undefined;
      builtInRuntime.resetSession();
      return Promise.resolve();
    },
  };
}

/**
 * Wraps a `KveriaAcpClient` instance behind the unified `InteractiveAgentRuntime`
 * contract so callers can switch between Built-in and External ACP agents transparently.
 *
 * @param acpClient Configured `KveriaAcpClient` host instance.
 * @param options Default session `cwd` and Local MCP injection configuration.
 * @returns Unified `InteractiveAgentRuntime` adapter.
 */
export function wrapAcpClientRuntime(
  acpClient: KveriaAcpClient,
  options: WrapAcpClientRuntimeOptions = {},
): InteractiveAgentRuntime {
  const deployment = acpClient.adapter.deployment;
  const airGapAllowed = deployment !== "cloud-subscription";

  return {
    kind: "acp",
    id: acpClient.adapter.id,
    displayName: acpClient.adapter.displayName,
    deployment,
    airGapAllowed,

    async startSession(
      sessionOptions: InteractiveSessionStartOptions = {},
    ): Promise<InteractiveSessionInfo> {
      const cwd = sessionOptions.cwd ?? options.defaultCwd;
      const mcpInjection =
        sessionOptions.mcpInjection ?? options.defaultMcpInjection;

      if (cwd === undefined || cwd.trim().length === 0) {
        throw new AcpClientError(
          "INVALID_CONFIG",
          "ACP runtime startSession requires a working directory (cwd).",
        );
      }
      if (mcpInjection === undefined) {
        throw new AcpClientError(
          "INVALID_CONFIG",
          "ACP runtime startSession requires mcpInjection options.",
        );
      }

      if (acpClient.getState() !== "connected") {
        await acpClient.connect();
      }

      const started = await acpClient.startSession({
        cwd,
        additionalDirectories:
          sessionOptions.additionalDirectories ?? options.additionalDirectories,
        mcpInjection,
        extraMcpServers:
          sessionOptions.extraMcpServers ?? options.extraMcpServers,
      });

      return {
        sessionId: started.sessionId,
        kind: "acp",
        injectedMcpServerName: started.injectedMcpServerName,
      };
    },

    async sendPrompt(
      request: InteractivePromptRequest,
    ): Promise<InteractivePromptResult> {
      const result = await acpClient.sendPrompt({
        promptText: request.promptText,
        promptBlocks: request.promptBlocks,
        signal: request.signal,
        onEvent: request.onEvent,
      });

      return {
        kind: "acp",
        sessionId: result.sessionId,
        answer: result.assistantText,
        thoughtText: result.thoughtText,
        stopReason: result.stopReason,
        evidenceCards: [],
        toolCalls: result.toolCalls.map((call) => ({
          id: call.toolCallId,
          name: call.name ?? call.title ?? call.toolCallId,
          status: call.status ?? null,
        })),
        costOrQuota: result.quotaSummary,
        degradedToL0Fts5: false,
        acpResult: result,
      };
    },

    cancelTurn(): Promise<void> {
      return acpClient.cancelTurn();
    },

    listCapabilities(): InteractiveAgentCapabilities {
      const initResult = acpClient.getInitializeResult();
      const agentCaps = initResult?.agentCapabilities;
      return {
        kind: "acp",
        toolCalling: true,
        structuredJson: false,
        vision: Boolean(agentCaps?.promptCapabilities?.image),
        prefixCacheControl: false,
        airGapAllowed,
        supportsMcpInjection: true,
        supportsCancel: true,
        ...(agentCaps !== undefined ? { agentCapabilities: agentCaps } : {}),
      };
    },

    dispose(): Promise<void> {
      return acpClient.dispose();
    },
  };
}
