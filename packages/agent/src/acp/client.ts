import type { ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import {
  AGENT_METHODS,
  CLIENT_METHODS,
  PROTOCOL_VERSION,
  RequestError,
  client,
  ndJsonStream,
  type ClientCapabilities,
  type ClientConnection,
  type ContentBlock,
  type Implementation,
  type McpServer,
  type NewSessionRequest,
  type Plan,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionId,
  type SessionNotification,
  type Stream,
} from "@agentclientprotocol/sdk";
import {
  estimateUtf8Tokens,
  evaluateCapabilityAccess,
  truncateUtf8OnCharBoundary,
} from "@kveria/core";
import { requireNodeBuiltinModule } from "@kveria/plugin-host";
import { resolveVaultScopedAcpCwd } from "./cwd-guard.ts";
import {
  assertSafeLocalMcpCommand,
  buildKveriaLocalMcpServerConfig,
  buildSanitizedSubprocessEnv,
} from "./mcp-injection.ts";
import {
  assertSafeAcpArgs,
  assertSafeAcpCommand,
  resolveExecutableOnPath,
  validateAcpRegistryEntry,
} from "./registry.ts";
import {
  AcpClientError,
  type AcpClientConfig,
  type AcpClientEvent,
  type AcpClientState,
  type AcpInitializeResult,
  type AcpPermissionCategory,
  type AcpPermissionContext,
  type AcpQuotaSummary,
  type AcpRegistryEntry,
  type AcpSendPromptOptions,
  type AcpStartSessionOptions,
  type AcpStartSessionResult,
  type AcpTrackedToolCall,
  type AcpTurnResult,
} from "./types.ts";

const MAX_STDERR_BYTES = 4096;
const MAX_TOOL_PREVIEW_BYTES = 512;
const DISPOSE_SIGKILL_DELAY_MS = 250;
const CANCEL_FLUSH_TIMEOUT_MS = 25;
const PROMPT_ABORT_GRACE_TIMEOUT_MS = 100;

const SECRET_REDACTION_PATTERN =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/gi;

type AcpChildProcess = ChildProcessByStdio<Writable, Readable, Readable>;

function summarizeAcpValue(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  let raw: string;
  if (typeof value === "string") {
    raw = value;
  } else {
    try {
      raw = JSON.stringify(value);
    } catch {
      raw =
        typeof value === "number" ||
        typeof value === "boolean" ||
        typeof value === "bigint"
          ? String(value)
          : "[Unserializable]";
    }
  }
  const normalized = redactDiagnosticText(raw.trim());
  if (normalized.length === 0) {
    return undefined;
  }
  return truncateUtf8OnCharBoundary(normalized, MAX_TOOL_PREVIEW_BYTES);
}

function summarizeAcpToolContent(content: unknown): string | undefined {
  if (!Array.isArray(content) || content.length === 0) {
    return undefined;
  }
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const rec = item as Record<string, unknown>;
    if (rec.type === "diff" && typeof rec.path === "string") {
      parts.push(`diff:${rec.path}`);
    } else if (rec.type === "terminal" && typeof rec.terminalId === "string") {
      parts.push(`terminal:${rec.terminalId}`);
    } else if (
      rec.type === "content" &&
      typeof rec.content === "object" &&
      rec.content !== null
    ) {
      const inner = rec.content as Record<string, unknown>;
      if (inner.type === "text" && typeof inner.text === "string") {
        parts.push(inner.text);
      }
    }
  }
  if (parts.length === 0) {
    return undefined;
  }
  return summarizeAcpValue(parts.join(" "));
}

function extractAcpToolLocations(
  locations: unknown,
  content: unknown,
  existing?: readonly string[],
): readonly string[] | undefined {
  const seen = new Set<string>(existing ?? []);
  let added = false;
  if (Array.isArray(locations)) {
    for (const loc of locations) {
      if (
        typeof loc === "object" &&
        loc !== null &&
        typeof (loc as { path?: unknown }).path === "string"
      ) {
        const p = (loc as { path: string }).path.trim();
        if (p.length > 0 && !seen.has(p)) {
          seen.add(p);
          added = true;
        }
      }
    }
  }
  if (Array.isArray(content)) {
    for (const item of content) {
      if (
        typeof item === "object" &&
        item !== null &&
        (item as { type?: unknown }).type === "diff" &&
        typeof (item as { path?: unknown }).path === "string"
      ) {
        const p = (item as { path: string }).path.trim();
        if (p.length > 0 && !seen.has(p)) {
          seen.add(p);
          added = true;
        }
      }
    }
  }
  if (seen.size === 0 || (!added && existing === undefined)) {
    return existing;
  }
  return [...seen];
}

interface ActiveTurnState {
  readonly sessionId: SessionId;
  readonly assistantChunks: string[];
  readonly thoughtChunks: string[];
  readonly toolCalls: Map<string, AcpTrackedToolCall>;
  readonly plans: Plan[];
  agentReportedUsedTokens?: number;
  agentReportedContextSize?: number;
  agentReportedCachedTokens?: number;
  agentReportedInputTokens?: number;
  agentReportedOutputTokens?: number;
  agentReportedCostUsd?: number;
  readonly onEvent?: (event: AcpClientEvent) => void;
  readonly reject: (error: Error) => void;
}

function redactDiagnosticText(text: string): string {
  return text.replace(SECRET_REDACTION_PATTERN, "[REDACTED]");
}

function classifyPermissionCategory(
  request: RequestPermissionRequest,
): AcpPermissionCategory {
  const { toolCall } = request;
  const kind = toolCall.kind ?? undefined;
  const nameLower = (toolCall.name ?? "").toLowerCase();
  const titleLower = (toolCall.title ?? "").toLowerCase();
  const combined = `${nameLower} ${titleLower}`.trim();

  if (kind === "edit" || kind === "delete" || kind === "move") {
    return "file-write";
  }
  if (kind === "execute") {
    return "shell-exec";
  }
  if (kind === "fetch") {
    return "network";
  }

  if (
    nameLower.startsWith("mcp__") ||
    nameLower.includes("kveria-local-mcp") ||
    nameLower.includes("kvcs_") ||
    nameLower.includes("vault_read_span")
  ) {
    return "mcp-tool";
  }

  if (kind === "read" || kind === "search") {
    return "file-read";
  }

  if (
    /\b(?:write|edit|delete|remove|rm|unlink|rename|move|mkdir|patch|save)\b/.test(
      combined,
    )
  ) {
    return "file-write";
  }
  if (
    /\b(?:bash|sh|zsh|fish|shell|exec|spawn|terminal|command|run)\b/.test(
      combined,
    )
  ) {
    return "shell-exec";
  }
  if (/\b(?:fetch|http|https|curl|wget|network|web)\b/.test(combined)) {
    return "network";
  }
  if (/\b(?:mcp|kvcs)\b/.test(combined)) {
    return "mcp-tool";
  }
  if (/\b(?:read|open|view|search|grep|glob|list|cat)\b/.test(combined)) {
    return "file-read";
  }

  return "other";
}

function buildPermissionContext(
  request: RequestPermissionRequest,
): AcpPermissionContext {
  const category = classifyPermissionCategory(request);
  const locations = (request.toolCall.locations ?? []).map((loc) => loc.path);
  return {
    category,
    request,
    ...(request.toolCall.title != null
      ? { toolCallTitle: request.toolCall.title }
      : {}),
    ...(request.toolCall.name != null
      ? { toolCallName: request.toolCall.name }
      : {}),
    ...(request.toolCall.kind != null
      ? { toolKind: request.toolCall.kind }
      : {}),
    locations,
  };
}

function isValidPermissionResponse(
  response: unknown,
): response is RequestPermissionResponse {
  if (typeof response !== "object" || response === null) {
    return false;
  }
  const candidate = response as { outcome?: unknown };
  if (typeof candidate.outcome !== "object" || candidate.outcome === null) {
    return false;
  }
  const outcome = candidate.outcome as {
    outcome?: unknown;
    optionId?: unknown;
  };
  if (outcome.outcome === "cancelled") {
    return true;
  }
  return outcome.outcome === "selected" && typeof outcome.optionId === "string";
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "127.0.0.1" ||
    normalized === "localhost" ||
    normalized === "::1" ||
    normalized === "[::1]"
  );
}

function appendBoundedRedactedStderr(existing: string, chunk: Buffer): string {
  const incoming = redactDiagnosticText(chunk.toString("utf8"));
  const combinedBuf = Buffer.from(existing + incoming, "utf8");
  if (combinedBuf.byteLength <= MAX_STDERR_BYTES) {
    return combinedBuf.toString("utf8");
  }
  let start = combinedBuf.byteLength - MAX_STDERR_BYTES;
  // Advance past UTF-8 continuation bytes (10xxxxxx) so multi-byte characters stay intact.
  while (
    start < combinedBuf.byteLength &&
    (combinedBuf[start]! & 0xc0) === 0x80
  ) {
    start += 1;
  }
  return combinedBuf.subarray(start).toString("utf8");
}

function validateExtraMcpServers(
  servers: readonly McpServer[],
  airGappedIntranetOnly: boolean,
): void {
  for (let i = 0; i < servers.length; i += 1) {
    const server = servers[i]!;
    if (server.name.trim().length === 0 || server.name.includes("\0")) {
      throw new AcpClientError(
        "INVALID_CONFIG",
        `extraMcpServers[${i}] requires a valid non-empty name.`,
      );
    }
    if ("command" in server) {
      assertSafeLocalMcpCommand(server.command);
      assertSafeAcpArgs(server.args, `extraMcpServers[${i}].args`);
    } else if ("url" in server) {
      if (server.url.includes("\0")) {
        throw new AcpClientError(
          "INVALID_CONFIG",
          `extraMcpServers[${i}] URL contains NUL bytes.`,
        );
      }
      let parsed: URL;
      try {
        parsed = new URL(server.url);
      } catch (error: unknown) {
        throw new AcpClientError(
          "INVALID_CONFIG",
          `extraMcpServers[${i}] has an invalid URL.`,
          undefined,
          { cause: error },
        );
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new AcpClientError(
          "INVALID_CONFIG",
          `extraMcpServers[${i}] must use http: or https: protocol.`,
        );
      }
      if (airGappedIntranetOnly && !isLoopbackHostname(parsed.hostname)) {
        throw new AcpClientError(
          "AIR_GAPPED_CLOUD_BLOCKED",
          `extraMcpServers[${i}] remote URL host is blocked while Air-Gapped mode is active.`,
        );
      }
    }
  }
}

function estimatePromptBlockTokens(blocks: readonly ContentBlock[]): number {
  let total = 0;
  for (const block of blocks) {
    if (block.type === "text") {
      total += estimateUtf8Tokens(block.text);
    } else if (block.type === "resource") {
      if ("text" in block.resource && typeof block.resource.text === "string") {
        total += estimateUtf8Tokens(block.resource.text);
      }
    } else if (block.type === "resource_link") {
      total += estimateUtf8Tokens(block.uri);
    }
  }
  return total;
}

function buildQuotaSummary(
  adapter: AcpRegistryEntry,
  estimatedContextTokens: number,
  reported: {
    readonly usedTokens?: number;
    readonly contextSize?: number;
    readonly cachedTokens?: number;
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly costUsd?: number;
  } = {},
): AcpQuotaSummary {
  const tokenLabel = `~${estimatedContextTokens} tokens`;
  const optionalReported = {
    ...(reported.usedTokens !== undefined
      ? { agentReportedUsedTokens: reported.usedTokens }
      : {}),
    ...(reported.contextSize !== undefined
      ? { agentReportedContextSize: reported.contextSize }
      : {}),
    ...(reported.cachedTokens !== undefined
      ? { agentReportedCachedTokens: reported.cachedTokens }
      : {}),
    ...(reported.inputTokens !== undefined
      ? { agentReportedInputTokens: reported.inputTokens }
      : {}),
    ...(reported.outputTokens !== undefined
      ? { agentReportedOutputTokens: reported.outputTokens }
      : {}),
    ...(reported.costUsd !== undefined
      ? { agentReportedCostUsd: reported.costUsd }
      : {}),
  };
  if (adapter.deployment === "cloud-subscription") {
    return {
      mode: "subscription-quota",
      displayBadge: `Subscription Quota (${tokenLabel})`,
      estimatedContextTokens,
      ...optionalReported,
    };
  }
  if (adapter.deployment === "intranet-only") {
    return {
      mode: "intranet-free",
      displayBadge: `$0 (Intranet, ${tokenLabel})`,
      estimatedContextTokens,
      ...optionalReported,
    };
  }
  return {
    mode: "local-free",
    displayBadge: `$0 (Local, ${tokenLabel})`,
    estimatedContextTokens,
    ...optionalReported,
  };
}

function createSubprocessNdJsonStream(child: AcpChildProcess): Stream {
  const { Readable, Writable } =
    requireNodeBuiltinModule<typeof import("node:stream")>("node:stream");
  const nodeWritable = Writable.toWeb(child.stdin);
  const nodeWriter = nodeWritable.getWriter();
  const stdinWeb = new WritableStream<Uint8Array>({
    write(chunk) {
      return nodeWriter.write(chunk);
    },
    close() {
      return nodeWriter.close();
    },
    abort(reason) {
      return nodeWriter.abort(reason);
    },
  });

  const textEncoder = new TextEncoder();
  const nodeReadable = Readable.toWeb(child.stdout);
  const nodeReader = nodeReadable.getReader();
  const stdoutWeb = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const step = await nodeReader.read();
      if (step.done) {
        controller.close();
        return;
      }
      const chunk: unknown = step.value;
      if (chunk instanceof Uint8Array) {
        controller.enqueue(chunk);
      } else if (typeof chunk === "string") {
        controller.enqueue(textEncoder.encode(chunk));
      }
    },
    cancel(reason) {
      return nodeReader.cancel(reason);
    },
  });

  return ndJsonStream(stdinWeb, stdoutWeb);
}

/**
 * Kveria ACP Client Host built on `@agentclientprotocol/sdk`.
 * Enforces 6-layer capability checks (`process:spawn`), live Air-Gapped
 * Intranet-Only lockout, automatic Kveria Local MCP Server injection,
 * fail-closed permission mediation, and K-10 secret/prompt redaction.
 */
export class KveriaAcpClient {
  /** Validated ACP registry entry bound to this client host. */
  readonly adapter: AcpRegistryEntry;

  private readonly config: AcpClientConfig;
  private airGappedIntranetOnly: boolean;
  private state: AcpClientState = "idle";
  private connection?: ClientConnection;
  private childProcess?: AcpChildProcess;
  private initResult?: AcpInitializeResult;
  private activeSessionId?: SessionId;
  private activeTurn?: ActiveTurnState;
  private stderrTail = "";
  private disposePromise?: Promise<void>;

  /**
   * Constructs a `KveriaAcpClient` after validating the adapter registry entry.
   *
   * @param config Adapter config, capability request, air-gap flag, and transport/callbacks.
   * @throws {AcpClientError} If `config.adapter` fails registry or command safety validation.
   */
  constructor(config: AcpClientConfig) {
    this.adapter = validateAcpRegistryEntry(config.adapter);
    this.config = config;
    this.airGappedIntranetOnly = config.airGappedIntranetOnly;
  }

  /**
   * Returns current connection lifecycle state.
   *
   * @returns Current `AcpClientState`.
   */
  getState(): AcpClientState {
    return this.state;
  }

  /**
   * Returns whether Air-Gapped Intranet-Only Mode is currently active.
   *
   * @returns `true` when cloud-subscription adapters are locked out.
   */
  isAirGappedMode(): boolean {
    return this.airGappedIntranetOnly;
  }

  /**
   * Returns the active ACP session identifier, if a session has been started.
   *
   * @returns Active `SessionId` or `undefined`.
   */
  getActiveSessionId(): SessionId | undefined {
    return this.activeSessionId;
  }

  /**
   * Returns negotiated `initialize` response metadata, if connected.
   *
   * @returns `AcpInitializeResult` or `undefined`.
   */
  getInitializeResult(): AcpInitializeResult | undefined {
    return this.initResult;
  }

  /**
   * Returns bounded, secret-redacted subprocess stderr text captured so far.
   *
   * @returns Redacted trailing stderr output (at most 4096 bytes).
   */
  getSanitizedStderrTail(): string {
    return redactDiagnosticText(this.stderrTail);
  }

  /**
   * Evaluates Air-Gap and 6-layer `"process:spawn"` capability constraints,
   * establishes the ACP transport stream (or spawns the adapter subprocess),
   * and executes the ACP `initialize` handshake.
   *
   * @returns Negotiated protocol version, agent capabilities, and agent info.
   * @throws {AcpClientError} On air-gap block, capability denial, spawn failure, or protocol error.
   */
  async connect(): Promise<AcpInitializeResult> {
    if (this.state === "disposed") {
      throw new AcpClientError(
        "DISPOSED",
        "Cannot connect a disposed KveriaAcpClient instance.",
      );
    }
    this.assertAirGapAllowsAdapter();

    if (this.state === "connected" && this.initResult !== undefined) {
      return this.initResult;
    }

    await this.assertProcessSpawnCapability();
    this.assertAirGapAllowsAdapter();

    this.state = "connecting";

    let spawnErrorPromise: Promise<never> | undefined;
    let getSpawnFailure: (() => AcpClientError | undefined) | undefined;

    try {
      let stream: Stream;
      if (this.config.stream !== undefined) {
        stream = this.config.stream;
      } else {
        const spawned = this.spawnAdapterProcess();
        this.childProcess = spawned.child;
        spawnErrorPromise = spawned.spawnErrorPromise;
        getSpawnFailure = spawned.getSpawnFailure;
        stream = createSubprocessNdJsonStream(spawned.child);
      }

      const acpApp = client({ name: "kveria-acp-client" });
      acpApp.onRequest(CLIENT_METHODS.session_request_permission, (ctx) =>
        this.handlePermissionRequest(ctx.params),
      );
      acpApp.onNotification(CLIENT_METHODS.session_update, (ctx) => {
        this.handleSessionNotification(ctx.params);
      });

      const connection = acpApp.connect(stream);
      this.connection = connection;

      void connection.closed.then(() => {
        if (
          this.connection === connection &&
          this.state !== "disposed" &&
          this.state !== "locked"
        ) {
          this.state = "disconnected";
          this.activeSessionId = undefined;
          const turn = this.activeTurn;
          if (turn !== undefined) {
            this.activeTurn = undefined;
            turn.reject(
              new AcpClientError(
                "PROTOCOL_ERROR",
                `ACP connection closed unexpectedly for adapter "${this.adapter.id}".`,
              ),
            );
          }
          this.emitEvent({
            type: "disconnected",
            adapterId: this.adapter.id,
            reason: "transport-closed",
          });
        }
      });

      const clientCapabilities: ClientCapabilities = this.config
        .clientCapabilities ?? {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      };
      const clientInfo: Implementation = this.config.clientInfo ?? {
        name: "kveria",
        version: "0.1.0",
      };

      const initPromise = connection.agent.request(AGENT_METHODS.initialize, {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities,
        clientInfo,
      });

      const response =
        spawnErrorPromise !== undefined
          ? await Promise.race([initPromise, spawnErrorPromise])
          : await initPromise;

      const currentState = this.getState();
      if (currentState !== "connecting") {
        throw new AcpClientError(
          this.airGappedIntranetOnly &&
            this.adapter.deployment === "cloud-subscription"
            ? "AIR_GAPPED_CLOUD_BLOCKED"
            : "DISPOSED",
          `ACP client state changed to "${currentState}" during initialization.`,
        );
      }

      const initResult: AcpInitializeResult = {
        protocolVersion: response.protocolVersion,
        ...(response.agentCapabilities !== undefined
          ? { agentCapabilities: response.agentCapabilities }
          : {}),
        ...(response.authMethods !== undefined
          ? { authMethods: response.authMethods }
          : {}),
        ...(response.agentInfo !== undefined
          ? { agentInfo: response.agentInfo }
          : {}),
      };

      this.initResult = initResult;
      this.state = "connected";
      this.emitEvent({
        type: "connected",
        adapterId: this.adapter.id,
        protocolVersion: initResult.protocolVersion,
        ...(initResult.agentInfo?.title != null
          ? { agentName: initResult.agentInfo.title }
          : initResult.agentInfo?.name != null
            ? { agentName: initResult.agentInfo.name }
            : {}),
      });
      return initResult;
    } catch (error: unknown) {
      let resolvedError = error;
      if (
        getSpawnFailure !== undefined &&
        !(resolvedError instanceof AcpClientError)
      ) {
        if (getSpawnFailure() === undefined) {
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
        const spawnFailure = getSpawnFailure();
        if (spawnFailure !== undefined) {
          resolvedError = spawnFailure;
        }
      }
      await this.teardownTransport(this.getFailureTeardownState());
      if (resolvedError instanceof AcpClientError) {
        throw resolvedError;
      }
      throw new AcpClientError(
        "PROTOCOL_ERROR",
        `ACP initialize handshake failed for adapter "${this.adapter.id}".`,
        { adapterId: this.adapter.id },
        { cause: resolvedError },
      );
    }
  }

  /**
   * Starts a new ACP session (`session/new`), automatically injecting the scoped
   * Kveria Local MCP Server (`kveria-local-mcp`) and any validated extra MCP servers.
   *
   * @param options Session working directory, Local MCP options, and extra MCP servers.
   * @returns Active session ID, raw `NewSessionResponse`, and injected MCP server name.
   * @throws {AcpClientError} If air-gapped, not connected, or session/MCP validation fails.
   */
  async startSession(
    options: AcpStartSessionOptions,
  ): Promise<AcpStartSessionResult> {
    if (this.state === "disposed") {
      throw new AcpClientError(
        "DISPOSED",
        "Cannot start an ACP session on a disposed client.",
      );
    }
    this.assertAirGapAllowsAdapter();

    if (this.state !== "connected" || this.connection === undefined) {
      throw new AcpClientError(
        "NOT_CONNECTED",
        `ACP adapter "${this.adapter.id}" is not connected.`,
      );
    }

    let cwd = options.cwd.trim();
    if (cwd.length === 0 || cwd.includes("\0")) {
      throw new AcpClientError(
        "INVALID_CONFIG",
        "Session cwd must be a valid non-empty path without NUL bytes.",
      );
    }
    if (this.config.vaultScope !== undefined) {
      cwd = resolveVaultScopedAcpCwd({
        ...this.config.vaultScope,
        env: this.config.env,
        requestedCwd: cwd,
      }).cwd;
    }

    const localMcpServer = buildKveriaLocalMcpServerConfig(
      options.mcpInjection,
    );
    const extraServers = options.extraMcpServers ?? [];
    if (extraServers.length > 0) {
      validateExtraMcpServers(extraServers, this.airGappedIntranetOnly);
    }

    const request: NewSessionRequest = {
      cwd,
      ...(options.additionalDirectories !== undefined
        ? { additionalDirectories: [...options.additionalDirectories] }
        : {}),
      mcpServers: [localMcpServer, ...extraServers],
    };

    try {
      const response = await this.connection.agent.request(
        AGENT_METHODS.session_new,
        request,
      );
      this.assertAirGapAllowsAdapter();
      this.activeSessionId = response.sessionId;
      this.emitEvent({
        type: "session-started",
        sessionId: response.sessionId,
        cwd,
      });
      return {
        sessionId: response.sessionId,
        response,
        injectedMcpServerName: localMcpServer.name,
      };
    } catch (error: unknown) {
      if (error instanceof AcpClientError) {
        throw error;
      }
      throw new AcpClientError(
        "PROTOCOL_ERROR",
        `Failed to create ACP session for adapter "${this.adapter.id}".`,
        { adapterId: this.adapter.id },
        { cause: error },
      );
    }
  }

  /**
   * Sends a user prompt (`session/prompt`) on the active session, streams
   * `session/update` notifications, mediates permission callbacks, and honors
   * `AbortSignal` by dispatching `session/cancel`.
   *
   * @param options Prompt text or content blocks, optional `AbortSignal`, and optional listener.
   * @returns Aggregated assistant/thought text, tool calls, plans, and honest quota summary.
   * @throws {AcpClientError} On pre-aborted signal, air-gap block, missing session, or protocol failure.
   */
  async sendPrompt(options: AcpSendPromptOptions): Promise<AcpTurnResult> {
    if (this.state === "disposed") {
      throw new AcpClientError(
        "DISPOSED",
        "Cannot send prompt on a disposed KveriaAcpClient.",
      );
    }
    this.assertAirGapAllowsAdapter();

    if (this.state !== "connected" || this.connection === undefined) {
      throw new AcpClientError(
        "NOT_CONNECTED",
        `ACP adapter "${this.adapter.id}" is not connected.`,
      );
    }
    if (this.activeSessionId === undefined) {
      throw new AcpClientError(
        "NO_ACTIVE_SESSION",
        `No active ACP session for adapter "${this.adapter.id}". Call startSession() first.`,
      );
    }
    if (options.signal?.aborted) {
      throw new AcpClientError(
        "ABORTED",
        "ACP prompt aborted by caller before dispatch.",
        undefined,
        { cause: new DOMException("The operation was aborted.", "AbortError") },
      );
    }
    if (this.activeTurn !== undefined) {
      throw new AcpClientError(
        "PROTOCOL_ERROR",
        "Another ACP prompt turn is already in flight for this client.",
      );
    }

    const promptBlocks: ContentBlock[] =
      options.promptBlocks !== undefined
        ? [...options.promptBlocks]
        : options.promptText !== undefined && options.promptText.length > 0
          ? [{ type: "text", text: options.promptText }]
          : [];

    if (promptBlocks.length === 0) {
      throw new AcpClientError(
        "INVALID_CONFIG",
        "sendPrompt requires non-empty promptText or promptBlocks.",
      );
    }

    const sessionId = this.activeSessionId;
    const connection = this.connection;
    let rejectTurnFn: (error: Error) => void = () => {};
    const interruptionPromise = new Promise<never>((_resolve, reject) => {
      rejectTurnFn = reject;
    });
    interruptionPromise.catch(() => {});

    const turnState: ActiveTurnState = {
      sessionId,
      assistantChunks: [],
      thoughtChunks: [],
      toolCalls: new Map(),
      plans: [],
      onEvent: options.onEvent,
      reject: rejectTurnFn,
    };
    this.activeTurn = turnState;

    let abortHandled = false;
    let abortGraceTimer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => {
      if (abortHandled) {
        return;
      }
      abortHandled = true;
      void this.dispatchCancelNotification(connection, sessionId);
      abortGraceTimer = setTimeout(() => {
        abortGraceTimer = undefined;
        rejectTurnFn(
          new AcpClientError(
            "ABORTED",
            "ACP prompt aborted by caller.",
            { adapterId: this.adapter.id },
            {
              cause: new DOMException(
                "The operation was aborted.",
                "AbortError",
              ),
            },
          ),
        );
      }, PROMPT_ABORT_GRACE_TIMEOUT_MS);
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const promptPromise = connection.agent.request(
        AGENT_METHODS.session_prompt,
        {
          sessionId,
          prompt: promptBlocks,
        },
      );

      const response = await Promise.race([promptPromise, interruptionPromise]);
      const assistantText = turnState.assistantChunks.join("");
      const thoughtText = turnState.thoughtChunks.join("");
      const responseUsage = (
        response as {
          readonly usage?: {
            readonly inputTokens?: number;
            readonly outputTokens?: number;
            readonly cachedReadTokens?: number;
            readonly totalTokens?: number;
          };
        }
      ).usage;
      if (responseUsage !== undefined) {
        if (
          typeof responseUsage.inputTokens === "number" &&
          Number.isFinite(responseUsage.inputTokens) &&
          responseUsage.inputTokens >= 0
        ) {
          turnState.agentReportedInputTokens = responseUsage.inputTokens;
        }
        if (
          typeof responseUsage.outputTokens === "number" &&
          Number.isFinite(responseUsage.outputTokens) &&
          responseUsage.outputTokens >= 0
        ) {
          turnState.agentReportedOutputTokens = responseUsage.outputTokens;
        }
        if (
          typeof responseUsage.cachedReadTokens === "number" &&
          Number.isFinite(responseUsage.cachedReadTokens) &&
          responseUsage.cachedReadTokens >= 0
        ) {
          turnState.agentReportedCachedTokens = responseUsage.cachedReadTokens;
        }
        if (
          turnState.agentReportedUsedTokens === undefined &&
          typeof responseUsage.totalTokens === "number" &&
          Number.isFinite(responseUsage.totalTokens) &&
          responseUsage.totalTokens >= 0
        ) {
          turnState.agentReportedUsedTokens = responseUsage.totalTokens;
        }
      }

      const estimatedContextTokens =
        estimatePromptBlockTokens(promptBlocks) +
        estimateUtf8Tokens(assistantText) +
        estimateUtf8Tokens(thoughtText);

      return {
        sessionId,
        stopReason: response.stopReason,
        assistantText,
        thoughtText,
        toolCalls: [...turnState.toolCalls.values()],
        plans: [...turnState.plans],
        quotaSummary: buildQuotaSummary(this.adapter, estimatedContextTokens, {
          usedTokens: turnState.agentReportedUsedTokens,
          contextSize: turnState.agentReportedContextSize,
          cachedTokens: turnState.agentReportedCachedTokens,
          inputTokens: turnState.agentReportedInputTokens,
          outputTokens: turnState.agentReportedOutputTokens,
          costUsd: turnState.agentReportedCostUsd,
        }),
      };
    } catch (error: unknown) {
      if (error instanceof AcpClientError) {
        throw error;
      }
      if (error instanceof RequestError && error.code === -32800) {
        throw new AcpClientError(
          "ABORTED",
          "ACP prompt turn cancelled.",
          { adapterId: this.adapter.id },
          { cause: error },
        );
      }
      throw new AcpClientError(
        "PROTOCOL_ERROR",
        `ACP prompt turn failed for adapter "${this.adapter.id}".`,
        { adapterId: this.adapter.id },
        { cause: error },
      );
    } finally {
      options.signal?.removeEventListener("abort", onAbort);
      if (abortGraceTimer !== undefined) {
        clearTimeout(abortGraceTimer);
      }
      if (this.activeTurn === turnState) {
        this.activeTurn = undefined;
      }
    }
  }

  /**
   * Dispatches an ACP `session/cancel` notification for the active session.
   *
   * @returns Resolves once the cancellation notification has been sent (or no-op if idle).
   */
  async cancelTurn(): Promise<void> {
    if (
      this.state !== "connected" ||
      this.connection === undefined ||
      this.activeSessionId === undefined
    ) {
      return;
    }
    await this.dispatchCancelNotification(
      this.connection,
      this.activeSessionId,
    );
  }

  /**
   * Dynamically toggles Air-Gapped Intranet-Only Mode.
   * When enabled while connected to a `cloud-subscription` adapter, immediately
   * cancels any active turn, terminates transport/subprocess, and locks out future turns.
   * Local (`local-only`) and intranet (`intranet-only`) adapters continue running uninterrupted.
   *
   * @param enabled Desired Air-Gapped Intranet-Only Mode flag.
   * @returns Resolves once lockout cleanup completes.
   */
  async setAirGappedMode(enabled: boolean): Promise<void> {
    this.airGappedIntranetOnly = enabled;
    if (!enabled) {
      if (this.state === "locked") {
        this.state = "disconnected";
      }
      return;
    }

    if (this.adapter.deployment !== "cloud-subscription") {
      return;
    }

    this.emitEvent({
      type: "air-gap-locked",
      adapterId: this.adapter.id,
      reasonCode: "AIR_GAPPED_CLOUD_BLOCKED",
    });

    const activeTurn = this.activeTurn;
    const activeConnection = this.connection;
    const sessionId = this.activeSessionId;

    this.activeTurn = undefined;
    this.activeSessionId = undefined;
    this.initResult = undefined;
    if (this.state !== "disposed") {
      this.state = "locked";
    }

    if (activeTurn !== undefined) {
      activeTurn.reject(
        new AcpClientError(
          "AIR_GAPPED_CLOUD_BLOCKED",
          `Cloud ACP adapter "${this.adapter.id}" was locked out by Air-Gapped Intranet-Only Mode.`,
          { adapterId: this.adapter.id, deployment: this.adapter.deployment },
        ),
      );
    }

    if (activeConnection !== undefined && sessionId !== undefined) {
      await this.dispatchCancelNotification(activeConnection, sessionId);
      await new Promise<void>((resolve) =>
        setTimeout(resolve, CANCEL_FLUSH_TIMEOUT_MS),
      );
    }

    await this.teardownTransport("locked");
  }

  /**
   * Idempotently cancels any in-flight turn, closes the ACP connection, and
   * terminates any managed subprocess (`SIGTERM` followed by an `.unref()`ed `SIGKILL`).
   *
   * @returns Resolves once streams and subprocess termination complete.
   */
  dispose(): Promise<void> {
    if (this.disposePromise !== undefined) {
      return this.disposePromise;
    }
    this.state = "disposed";

    const activeTurn = this.activeTurn;
    this.activeTurn = undefined;
    this.activeSessionId = undefined;
    this.initResult = undefined;

    if (activeTurn !== undefined) {
      activeTurn.reject(
        new AcpClientError(
          "DISPOSED",
          `ACP client "${this.adapter.id}" was disposed while a turn was active.`,
        ),
      );
    }

    this.disposePromise = this.teardownTransport("disposed").then(() => {
      this.emitEvent({
        type: "disconnected",
        adapterId: this.adapter.id,
        reason: "disposed",
      });
    });
    return this.disposePromise;
  }

  private getFailureTeardownState(): "locked" | "disconnected" {
    return this.state === "locked" ? "locked" : "disconnected";
  }

  private assertAirGapAllowsAdapter(): void {
    if (
      this.airGappedIntranetOnly &&
      this.adapter.deployment === "cloud-subscription"
    ) {
      if (this.state !== "disposed") {
        this.state = "locked";
      }
      throw new AcpClientError(
        "AIR_GAPPED_CLOUD_BLOCKED",
        `ACP adapter "${this.adapter.id}" (${this.adapter.deployment}) is blocked in Air-Gapped Intranet-Only Mode.`,
        { adapterId: this.adapter.id, deployment: this.adapter.deployment },
      );
    }
  }

  private async assertProcessSpawnCapability(): Promise<void> {
    const decision = evaluateCapabilityAccess({
      ...this.config.capabilityRequest,
      capability: "process:spawn",
    });

    if (decision.verdict === "deny") {
      throw new AcpClientError(
        "CAPABILITY_DENIED",
        `Capability "process:spawn" denied by ${decision.blockingLayer ?? "lattice"} (${decision.reasonCode}).`,
        {
          blockingLayer: decision.blockingLayer,
          reasonCode: decision.reasonCode,
        },
      );
    }

    if (decision.verdict === "prompt") {
      const approved =
        this.config.capabilityApprovalHandler !== undefined
          ? await this.config.capabilityApprovalHandler(decision)
          : false;
      if (!approved) {
        throw new AcpClientError(
          "CAPABILITY_PROMPT_REQUIRED",
          `Capability "process:spawn" requires explicit user approval (${decision.reasonCode}).`,
          {
            blockingLayer: decision.blockingLayer,
            reasonCode: decision.reasonCode,
          },
        );
      }
    }
  }

  private spawnAdapterProcess(): {
    readonly child: AcpChildProcess;
    readonly spawnErrorPromise: Promise<never>;
    readonly getSpawnFailure: () => AcpClientError | undefined;
  } {
    const envMap = this.config.env ?? process.env;
    const candidates = [
      this.adapter.command,
      ...(this.adapter.alternateCommands ?? []),
    ];
    let resolvedCommand: string | undefined;
    for (const candidate of candidates) {
      const resolved = resolveExecutableOnPath(candidate, envMap);
      if (resolved !== undefined) {
        resolvedCommand = resolved;
        break;
      }
    }

    const command = assertSafeAcpCommand(
      resolvedCommand ?? this.adapter.command,
      "command",
    );
    const args = [...assertSafeAcpArgs(this.adapter.args, "args")];
    const sanitizedEnv = buildSanitizedSubprocessEnv(
      envMap,
      this.config.allowedEnvKeys,
    );
    const resolvedCwd =
      this.config.vaultScope !== undefined
        ? resolveVaultScopedAcpCwd({
            ...this.config.vaultScope,
            env: envMap,
            requestedCwd: this.config.cwd,
          }).cwd
        : this.config.cwd;

    const { spawn } =
      requireNodeBuiltinModule<typeof import("node:child_process")>(
        "node:child_process",
      );
    let child: AcpChildProcess;
    try {
      child = spawn(command, args, {
        shell: false,
        cwd: resolvedCwd,
        env: sanitizedEnv,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error: unknown) {
      throw new AcpClientError(
        "PROCESS_SPAWN_FAILED",
        `Failed to spawn ACP adapter "${this.adapter.id}".`,
        { adapterId: this.adapter.id },
        { cause: error },
      );
    }

    child.stderr.on("data", (chunk: Buffer) => {
      this.stderrTail = appendBoundedRedactedStderr(this.stderrTail, chunk);
    });

    let spawnFailure: AcpClientError | undefined;
    const spawnErrorPromise = new Promise<never>((_resolve, reject) => {
      child.once("error", (err) => {
        const acpErr = new AcpClientError(
          "PROCESS_SPAWN_FAILED",
          `Failed to spawn ACP adapter "${this.adapter.id}".`,
          { adapterId: this.adapter.id },
          { cause: err },
        );
        spawnFailure = acpErr;
        reject(acpErr);
      });
    });

    return {
      child,
      spawnErrorPromise,
      getSpawnFailure: () => spawnFailure,
    };
  }

  private async dispatchCancelNotification(
    connection: ClientConnection,
    sessionId: SessionId,
  ): Promise<void> {
    try {
      await connection.agent.notify(AGENT_METHODS.session_cancel, {
        sessionId,
      });
      this.emitEvent({
        type: "turn-cancelled",
        sessionId,
      });
    } catch {
      // Ignore transport errors during best-effort cancellation.
    }
  }

  private handleSessionNotification(notification: SessionNotification): void {
    const turn = this.activeTurn;
    if (turn === undefined || notification.sessionId !== turn.sessionId) {
      return;
    }

    const { update } = notification;
    if (
      update.sessionUpdate === "agent_message_chunk" &&
      update.content.type === "text"
    ) {
      turn.assistantChunks.push(update.content.text);
    } else if (
      update.sessionUpdate === "agent_thought_chunk" &&
      update.content.type === "text"
    ) {
      turn.thoughtChunks.push(update.content.text);
    } else if (update.sessionUpdate === "tool_call") {
      const locations = extractAcpToolLocations(
        update.locations,
        update.content,
      );
      const inputPreview = summarizeAcpValue(update.rawInput);
      const outputPreview =
        summarizeAcpValue(update.rawOutput) ??
        summarizeAcpToolContent(update.content);
      turn.toolCalls.set(update.toolCallId, {
        toolCallId: update.toolCallId,
        title: update.title,
        name: update.name ?? null,
        kind: update.kind ?? null,
        status: update.status ?? null,
        ...(locations !== undefined ? { locations } : {}),
        ...(inputPreview !== undefined ? { inputPreview } : {}),
        ...(outputPreview !== undefined ? { outputPreview } : {}),
      });
    } else if (update.sessionUpdate === "tool_call_update") {
      const existing = turn.toolCalls.get(update.toolCallId);
      const locations = extractAcpToolLocations(
        update.locations,
        update.content,
        existing?.locations,
      );
      const inputPreview =
        summarizeAcpValue(update.rawInput) ?? existing?.inputPreview;
      const outputPreview =
        summarizeAcpValue(update.rawOutput) ??
        summarizeAcpToolContent(update.content) ??
        existing?.outputPreview;
      turn.toolCalls.set(update.toolCallId, {
        toolCallId: update.toolCallId,
        title: update.title ?? existing?.title,
        name:
          update.name !== undefined ? update.name : (existing?.name ?? null),
        kind:
          update.kind !== undefined ? update.kind : (existing?.kind ?? null),
        status:
          update.status !== undefined
            ? update.status
            : (existing?.status ?? null),
        ...(locations !== undefined ? { locations } : {}),
        ...(inputPreview !== undefined ? { inputPreview } : {}),
        ...(outputPreview !== undefined ? { outputPreview } : {}),
      });
    } else if (update.sessionUpdate === "plan") {
      turn.plans.push({ entries: update.entries });
    } else if (update.sessionUpdate === "usage_update") {
      turn.agentReportedUsedTokens = update.used;
      turn.agentReportedContextSize = update.size;
      const rawUpdate = update as unknown as Readonly<Record<string, unknown>>;
      const meta =
        typeof rawUpdate._meta === "object" && rawUpdate._meta !== null
          ? (rawUpdate._meta as Readonly<Record<string, unknown>>)
          : undefined;
      const rawCached =
        rawUpdate.cachedTokens ??
        rawUpdate.cachedReadTokens ??
        rawUpdate.cached_tokens ??
        meta?.cachedTokens ??
        meta?.cachedReadTokens ??
        meta?.cached_tokens;
      if (
        typeof rawCached === "number" &&
        Number.isFinite(rawCached) &&
        rawCached >= 0
      ) {
        turn.agentReportedCachedTokens = rawCached;
      }
      const rawInput = rawUpdate.inputTokens ?? meta?.inputTokens;
      if (
        typeof rawInput === "number" &&
        Number.isFinite(rawInput) &&
        rawInput >= 0
      ) {
        turn.agentReportedInputTokens = rawInput;
      }
      const rawOutput = rawUpdate.outputTokens ?? meta?.outputTokens;
      if (
        typeof rawOutput === "number" &&
        Number.isFinite(rawOutput) &&
        rawOutput >= 0
      ) {
        turn.agentReportedOutputTokens = rawOutput;
      }
      if (
        update.cost !== undefined &&
        update.cost !== null &&
        update.cost.currency === "USD" &&
        Number.isFinite(update.cost.amount) &&
        update.cost.amount >= 0
      ) {
        turn.agentReportedCostUsd = update.cost.amount;
      }
    }

    this.emitEvent(
      {
        type: "session-update",
        sessionId: notification.sessionId,
        update,
      },
      turn.onEvent,
    );
  }

  private async handlePermissionRequest(
    request: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    const context = buildPermissionContext(request);

    this.emitEvent({
      type: "permission-requested",
      sessionId: request.sessionId,
      category: context.category,
      toolCallId: request.toolCall.toolCallId,
      ...(context.toolCallTitle !== undefined
        ? { toolTitle: context.toolCallTitle }
        : {}),
    });

    const vaultWriteGrant = this.config.vaultWriteGrant ?? "prompt";
    if (
      vaultWriteGrant === "deny" &&
      (context.category === "file-write" || context.category === "shell-exec")
    ) {
      const denied: RequestPermissionResponse = {
        outcome: { outcome: "cancelled" },
      };
      this.emitEvent({
        type: "permission-resolved",
        sessionId: request.sessionId,
        category: context.category,
        toolCallId: request.toolCall.toolCallId,
        outcome: "cancelled",
      });
      return denied;
    }

    if (this.config.onPermissionRequest === undefined) {
      // Fail closed when no host permission handler is configured.
      const cancelled: RequestPermissionResponse = {
        outcome: { outcome: "cancelled" },
      };
      this.emitEvent({
        type: "permission-resolved",
        sessionId: request.sessionId,
        category: context.category,
        toolCallId: request.toolCall.toolCallId,
        outcome: "cancelled",
      });
      return cancelled;
    }

    let response: RequestPermissionResponse;
    try {
      const rawResponse = await this.config.onPermissionRequest(context);
      response = isValidPermissionResponse(rawResponse)
        ? rawResponse
        : { outcome: { outcome: "cancelled" } };
    } catch {
      response = { outcome: { outcome: "cancelled" } };
    }

    this.emitEvent({
      type: "permission-resolved",
      sessionId: request.sessionId,
      category: context.category,
      toolCallId: request.toolCall.toolCallId,
      outcome: response.outcome.outcome,
      ...(response.outcome.outcome === "selected"
        ? { optionId: response.outcome.optionId }
        : {}),
    });

    return response;
  }

  private emitEvent(
    event: AcpClientEvent,
    perTurnListener?: (event: AcpClientEvent) => void,
  ): void {
    try {
      this.config.onEvent?.(event);
    } catch {
      // Event listeners must not break ACP protocol processing.
    }
    if (perTurnListener !== undefined) {
      try {
        perTurnListener(event);
      } catch {
        // Per-turn listeners must not break ACP protocol processing.
      }
    }
  }

  private async teardownTransport(
    targetState: "locked" | "disconnected" | "disposed",
  ): Promise<void> {
    const conn = this.connection;
    const child = this.childProcess;
    this.connection = undefined;
    this.childProcess = undefined;
    this.activeSessionId = undefined;
    this.initResult = undefined;
    if (this.state !== "disposed") {
      this.state = targetState;
    }

    if (conn !== undefined) {
      try {
        conn.close();
      } catch {
        // Ignore close errors during teardown.
      }
    }

    if (child !== undefined) {
      await terminateChildProcess(child);
    }
  }
}

async function terminateChildProcess(child: AcpChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(killTimer);
      child.off("exit", finish);
      child.off("close", finish);
      resolve();
    };

    const killTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // Process may have exited concurrently.
        }
      }
      finish();
    }, DISPOSE_SIGKILL_DELAY_MS);
    killTimer.unref();

    child.once("exit", finish);
    child.once("close", finish);

    try {
      child.stdin.end();
    } catch {
      // Ignore closed stdin during shutdown.
    }

    try {
      child.kill("SIGTERM");
    } catch {
      finish();
    }
  });
}

/**
 * Factory creating a `KveriaAcpClient` host instance.
 *
 * @param config Adapter config, capability request, air-gap flag, and callbacks.
 * @returns Configured `KveriaAcpClient` instance.
 * @throws {AcpClientError} If `config.adapter` fails registry or command safety validation.
 */
export function createKveriaAcpClient(
  config: AcpClientConfig,
): KveriaAcpClient {
  return new KveriaAcpClient(config);
}
