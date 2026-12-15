import type {
  AgentCapabilities,
  AuthMethod,
  ClientCapabilities,
  ContentBlock,
  EnvVariable,
  Implementation,
  McpServer,
  NewSessionResponse,
  Plan,
  RequestPermissionOutcome,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionId,
  SessionUpdate,
  StopReason,
  Stream,
} from "@agentclientprotocol/sdk";
import type {
  CapabilityAccessDecision,
  CapabilityAccessRequest,
  CapabilityGrantMode,
  EnvMap,
  VaultManifest,
} from "@kveria/core";

/** Deployment boundary for an external ACP adapter or built-in runtime. */
export type AcpDeploymentMode =
  "cloud-subscription" | "intranet-only" | "local-only";

/** Authentication model expected by an ACP adapter. */
export type AcpAuthMode =
  "external-subscription" | "local-or-subscription" | "intranet-token" | "none";

/** Registry descriptor for an official or user-configured ACP agent adapter. */
export interface AcpRegistryEntry {
  /** Stable lowercase adapter identifier (`^[a-z0-9][a-z0-9-]{0,63}$`). */
  readonly id: string;
  /** Human-readable display label shown in the runtime switcher UI. */
  readonly displayName: string;
  /** Primary CLI executable name or path (never shell-interpreted). */
  readonly command: string;
  /** Optional fallback CLI executable names checked when `command` is absent. */
  readonly alternateCommands?: readonly string[];
  /** Static CLI arguments appended when launching the adapter in ACP mode. */
  readonly args: readonly string[];
  /** Network and privacy deployment boundary enforced by Air-Gapped Mode. */
  readonly deployment: AcpDeploymentMode;
  /** Authentication model used by the external tool. */
  readonly authMode: AcpAuthMode;
  /** Whether the entry originates from the curated official ACP Registry. */
  readonly official?: boolean;
  /** Concise description of the adapter and its invocation boundary. */
  readonly description?: string;
}

/** Injectable executable resolver used during safe PATH probing and testing. */
export type AcpCommandResolver = (
  command: string,
  env: EnvMap,
) => string | undefined;

/** Options accepted by `probeLocalAcpAdapters`. */
export interface ProbeLocalAcpAdaptersOptions {
  /** Registry entries to inspect (defaults to `BUILTIN_ACP_REGISTRY`). */
  readonly entries?: readonly AcpRegistryEntry[];
  /** Environment variables containing `PATH` (defaults to `process.env`). */
  readonly env?: EnvMap;
  /** Optional deterministic executable resolver overriding filesystem PATH walks. */
  readonly commandResolver?: AcpCommandResolver;
  /** Whether Air-Gapped Intranet-Only Mode is currently active. */
  readonly airGappedIntranetOnly?: boolean;
}

/** Safe local availability report for one ACP registry adapter. */
export interface AcpProbeResult {
  /** Registry descriptor evaluated during probing. */
  readonly entry: AcpRegistryEntry;
  /** Whether a matching executable was found on PATH or via `commandResolver`. */
  readonly installed: boolean;
  /** Command name from `entry.command` or `entry.alternateCommands` that resolved. */
  readonly resolvedCommand?: string;
  /** Resolved executable filesystem path when `installed` is `true`. */
  readonly resolvedPath?: string;
  /** Whether `airGappedIntranetOnly` blocks this adapter due to cloud deployment. */
  readonly blockedByAirGap: boolean;
  /** Convenience flag equal to `installed && !blockedByAirGap`. */
  readonly availableForUse: boolean;
}

/** Machine-readable error codes emitted by `KveriaAcpClient` and ACP helpers. */
export type AcpErrorCode =
  | "INVALID_CONFIG"
  | "INVALID_COMMAND"
  | "CAPABILITY_DENIED"
  | "CAPABILITY_PROMPT_REQUIRED"
  | "AIR_GAPPED_CLOUD_BLOCKED"
  | "NOT_CONNECTED"
  | "NO_ACTIVE_SESSION"
  | "ABORTED"
  | "PROCESS_SPAWN_FAILED"
  | "PROTOCOL_ERROR"
  | "DISPOSED";

/**
 * Structured error thrown by Kveria ACP client and registry modules.
 * Satisfies KVCS K-10 by never embedding raw API keys, env secrets, or user prompts.
 */
export class AcpClientError extends Error {
  /** Stable machine-readable failure classification code. */
  readonly code: AcpErrorCode;
  /** Optional sanitized diagnostic metadata safe to log or surface in UI. */
  readonly details?: Readonly<Record<string, unknown>>;

  /**
   * Constructs an `AcpClientError`.
   *
   * @param code Machine-readable failure code.
   * @param message K-10 safe diagnostic description without secrets or prompts.
   * @param details Optional sanitized diagnostic context.
   * @param options Optional standard `ErrorOptions` (for example `cause`).
   */
  constructor(
    code: AcpErrorCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AcpClientError";
    this.code = code;
    this.details = details;
  }
}

/** Options controlling automatic Kveria Local MCP Server injection into ACP sessions. */
export interface KveriaLocalMcpInjectionOptions {
  /** Active Vault identifier bound to `--vault`. */
  readonly vaultId: string;
  /** Executable command used to launch Kveria CLI (defaults to `"kveria"`). */
  readonly kveriaCommand?: string;
  /** Optional leading arguments placed before `mcp serve` (for example script path). */
  readonly kveriaArgsPrefix?: readonly string[];
  /** Whether `--read-only` is enforced on the injected MCP server (defaults to `true`). */
  readonly readOnly?: boolean;
  /** Optional KVCS `revealOrdinal` upper bound passed via `--horizon`. */
  readonly maxRevealOrdinal?: number | null;
  /** Optional `YYYY-MM-DD` effective date ceiling passed via `--as-of`. */
  readonly asOf?: string | null;
  /** Optional `SourceRef.id` allowlist passed via repeated `--source-id` flags. */
  readonly allowedSourceRefIds?: readonly string[];
  /** Source environment dictionary filtered through the strict K-10 allowlist. */
  readonly env?: EnvMap;
  /** Additional non-secret environment variable names explicitly allowlisted. */
  readonly allowedEnvKeys?: readonly string[];
}

/** High-level safety category assigned to inbound `session/request_permission` calls. */
export type AcpPermissionCategory =
  "file-read" | "file-write" | "shell-exec" | "mcp-tool" | "network" | "other";

/** Enriched context passed to an `AcpPermissionHandler` callback. */
export interface AcpPermissionContext {
  /** Deterministic security category derived from the requested tool call. */
  readonly category: AcpPermissionCategory;
  /** Raw ACP `session/request_permission` payload from the agent. */
  readonly request: RequestPermissionRequest;
  /** Human-readable tool title when supplied by the agent. */
  readonly toolCallTitle?: string;
  /** Programmatic tool name when supplied by the agent. */
  readonly toolCallName?: string;
  /** Raw ACP `ToolKind` hint when supplied by the agent. */
  readonly toolKind?: string;
  /** Sanitized target file paths or locations referenced by the tool call. */
  readonly locations: readonly string[];
}

/** Callback invoked to mediate inbound `session/request_permission` requests. */
export type AcpPermissionHandler = (
  context: AcpPermissionContext,
) => Promise<RequestPermissionResponse> | RequestPermissionResponse;

/** Callback invoked when layer 4 of the capability lattice returns `"prompt"`. */
export type AcpCapabilityApprovalHandler = (
  decision: CapabilityAccessDecision,
) => Promise<boolean> | boolean;

/** Typed lifecycle and streaming events emitted by `KveriaAcpClient`. */
export type AcpClientEvent =
  | {
      readonly type: "connected";
      readonly adapterId: string;
      readonly protocolVersion: number;
      readonly agentName?: string;
    }
  | {
      readonly type: "session-started";
      readonly sessionId: SessionId;
      readonly cwd: string;
    }
  | {
      readonly type: "session-update";
      readonly sessionId: SessionId;
      readonly update: SessionUpdate;
    }
  | {
      readonly type: "permission-requested";
      readonly sessionId: SessionId;
      readonly category: AcpPermissionCategory;
      readonly toolCallId: string;
      readonly toolTitle?: string;
    }
  | {
      readonly type: "permission-resolved";
      readonly sessionId: SessionId;
      readonly category: AcpPermissionCategory;
      readonly toolCallId: string;
      readonly outcome: RequestPermissionOutcome["outcome"];
      readonly optionId?: string;
    }
  | {
      readonly type: "air-gap-locked";
      readonly adapterId: string;
      readonly reasonCode: "AIR_GAPPED_CLOUD_BLOCKED";
    }
  | {
      readonly type: "turn-cancelled";
      readonly sessionId: SessionId;
    }
  | {
      readonly type: "disconnected";
      readonly adapterId: string;
      readonly reason?: string;
    };

/** Configuration options accepted by `createKveriaAcpClient`. */
export interface AcpClientConfig {
  /** Target ACP adapter entry from the merged registry. */
  readonly adapter: AcpRegistryEntry;
  /** Whether Air-Gapped Intranet-Only Mode is initially enabled. */
  readonly airGappedIntranetOnly: boolean;
  /** 6-layer capability lattice request evaluated for `"process:spawn"`. */
  readonly capabilityRequest: CapabilityAccessRequest;
  /** Optional handler resolving `"prompt"` verdicts from `evaluateCapabilityAccess`. */
  readonly capabilityApprovalHandler?: AcpCapabilityApprovalHandler;
  /**
   * Vault write posture controlling `file-write` and `shell-exec` permission prompts.
   * Defaults to `"prompt"`; `"deny"` automatically cancels write/shell requests.
   */
  readonly vaultWriteGrant?: CapabilityGrantMode;
  /** Optional pre-connected ACP Web `Stream` overriding child-process spawn. */
  readonly stream?: Stream;
  /** Working directory used when spawning a managed adapter subprocess. */
  readonly cwd?: string;
  /** Optional Vault confinement boundary enforced on `cwd` and `startSession` via `resolveVaultScopedAcpCwd`. */
  readonly vaultScope?: {
    readonly manifest: VaultManifest;
    readonly vaultBaseDir?: string;
    readonly mountsFilePath?: string;
    readonly preferredSourceRefId?: string;
    readonly allowVaultBaseDir?: boolean;
  };
  /** Source environment dictionary scrubbed before subprocess spawn. */
  readonly env?: EnvMap;
  /** Additional non-secret environment variable names forwarded to the subprocess. */
  readonly allowedEnvKeys?: readonly string[];
  /** Client capabilities advertised during `initialize` (defaults to conservative `fs: false`). */
  readonly clientCapabilities?: ClientCapabilities;
  /** Client implementation metadata advertised during `initialize`. */
  readonly clientInfo?: Implementation;
  /** Optional permission callback; when omitted, requests fail closed (`cancelled`). */
  readonly onPermissionRequest?: AcpPermissionHandler;
  /** Optional listener receiving client lifecycle and streaming events. */
  readonly onEvent?: (event: AcpClientEvent) => void;
}

/** Result returned by `KveriaAcpClient.connect()`. */
export interface AcpInitializeResult {
  /** Negotiated ACP protocol version. */
  readonly protocolVersion: number;
  /** Agent capabilities reported in `InitializeResponse`. */
  readonly agentCapabilities?: AgentCapabilities;
  /** Authentication methods advertised by the agent. */
  readonly authMethods?: readonly AuthMethod[];
  /** Agent implementation metadata reported in `InitializeResponse`. */
  readonly agentInfo?: Implementation | null;
}

/** Options accepted by `KveriaAcpClient.startSession()`. */
export interface AcpStartSessionOptions {
  /** Absolute working directory for the ACP session. */
  readonly cwd: string;
  /** Optional additional absolute workspace roots exposed to the session. */
  readonly additionalDirectories?: readonly string[];
  /** Scoped Kveria Local MCP Server configuration automatically injected into `session/new`. */
  readonly mcpInjection: KveriaLocalMcpInjectionOptions;
  /** Optional additional validated MCP servers appended after Kveria Local MCP. */
  readonly extraMcpServers?: readonly McpServer[];
}

/** Result returned by `KveriaAcpClient.startSession()`. */
export interface AcpStartSessionResult {
  /** Active ACP session identifier assigned by the agent. */
  readonly sessionId: SessionId;
  /** Raw `session/new` response from the ACP agent. */
  readonly response: NewSessionResponse;
  /** Name of the automatically injected Kveria Local MCP server (`"kveria-local-mcp"`). */
  readonly injectedMcpServerName: string;
}

/** Options accepted by `KveriaAcpClient.sendPrompt()`. */
export interface AcpSendPromptOptions {
  /** Plain-text prompt converted to a single ACP `text` content block. */
  readonly promptText?: string;
  /** Explicit ACP content blocks sent when richer prompt blocks are needed. */
  readonly promptBlocks?: readonly ContentBlock[];
  /** Optional caller cancellation signal mapped to `session/cancel`. */
  readonly signal?: AbortSignal;
  /** Optional per-turn event listener invoked alongside client-level `onEvent`. */
  readonly onEvent?: (event: AcpClientEvent) => void;
}

/** Tracked tool invocation observed through `tool_call` and `tool_call_update` events. */
export interface AcpTrackedToolCall {
  /** Unique ACP tool call identifier within the session. */
  readonly toolCallId: string;
  /** Latest human-readable title of the tool call. */
  readonly title?: string;
  /** Latest programmatic tool name when provided. */
  readonly name?: string | null;
  /** Tool category hint. */
  readonly kind?: string | null;
  /** Latest execution status (`"pending"`, `"in_progress"`, `"completed"`, `"failed"`). */
  readonly status?: string | null;
  /** Optional sanitized file locations reported on `tool_call` / `tool_call_update`. */
  readonly locations?: readonly string[];
  /** Optional bounded input preview summarized from `rawInput`. */
  readonly inputPreview?: string;
  /** Optional bounded output preview summarized from `rawOutput` or `content`. */
  readonly outputPreview?: string;
}

/** Honest quota/cost reporting mode for ACP agents (never fabricating USD figures). */
export type AcpQuotaMode =
  "subscription-quota" | "local-free" | "intranet-free";

/** Honest context and quota summary attached to every completed ACP turn. */
export interface AcpQuotaSummary {
  /** Honest billing/deployment mode (`"subscription-quota"`, `"local-free"`, or `"intranet-free"`). */
  readonly mode: AcpQuotaMode;
  /** Plain-language UI badge without fabricated USD estimates. */
  readonly displayBadge: string;
  /** Estimated context tokens derived from prompt and streamed assistant/thought text. */
  readonly estimatedContextTokens: number;
  /** Optional token usage reported directly by the agent via `usage_update`. */
  readonly agentReportedUsedTokens?: number;
  /** Optional context window size reported directly by the agent via `usage_update`. */
  readonly agentReportedContextSize?: number;
  /** Optional cached prompt token count reported via ACP `usage_update` or prompt result. */
  readonly agentReportedCachedTokens?: number;
  /** Optional input token count reported via ACP `usage_update` or prompt result. */
  readonly agentReportedInputTokens?: number;
  /** Optional output token count reported via ACP `usage_update` or prompt result. */
  readonly agentReportedOutputTokens?: number;
  /** Optional USD spend reported explicitly via ACP `usage_update.cost`. */
  readonly agentReportedCostUsd?: number;
}

/** Completed turn output returned by `KveriaAcpClient.sendPrompt()`. */
export interface AcpTurnResult {
  /** Active ACP session identifier. */
  readonly sessionId: SessionId;
  /** Final ACP stop reason reported by `session/prompt`. */
  readonly stopReason: StopReason;
  /** Concatenated `agent_message_chunk` text received during the turn. */
  readonly assistantText: string;
  /** Concatenated `agent_thought_chunk` text received during the turn. */
  readonly thoughtText: string;
  /** Ordered list of tool calls observed during the turn. */
  readonly toolCalls: readonly AcpTrackedToolCall[];
  /** Agent plans emitted via `plan` session updates during the turn. */
  readonly plans: readonly Plan[];
  /** Honest quota and context-size summary for the turn. */
  readonly quotaSummary: AcpQuotaSummary;
}

/** Connection lifecycle state exposed by `KveriaAcpClient`. */
export type AcpClientState =
  "idle" | "connecting" | "connected" | "locked" | "disconnected" | "disposed";

export type {
  AgentCapabilities,
  AuthMethod,
  ClientCapabilities,
  ContentBlock,
  EnvVariable,
  Implementation,
  McpServer,
  NewSessionResponse,
  Plan,
  RequestPermissionOutcome,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionId,
  SessionUpdate,
  StopReason,
  Stream,
};
