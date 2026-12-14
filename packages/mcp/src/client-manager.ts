import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import {
  assertSafeSubprocessArgs,
  assertSafeSubprocessCommand,
  type CapabilityGrantMode,
  computeManifestSha256,
  DISALLOWED_SUBPROCESS_RUNNERS,
  type EnvMap,
  evaluateCapabilityAccess,
  extractCommandBasename,
  hasShellMetacharacters,
  scrubSubprocessEnv,
  type StandardFetchFn,
  SubprocessGuardError,
  validateRemoteEndpointUrl,
} from "@kveria/core";
import { Client } from "@modelcontextprotocol/sdk/client";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { KveriaMcpError } from "./types.ts";

const SERVER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const MAX_TOOL_LIST_PAGES = 100;

/** Stdio child-process MCP server transport configuration. */
export interface McpStdioTransportConfig {
  /** Discriminator for stdio child-process MCP servers. */
  readonly type: "stdio";
  /** Executable command name or absolute/relative path (validated against shell injection & allowlists). */
  readonly command: string;
  /** Optional CLI arguments passed with `shell: false`. */
  readonly args?: readonly string[];
  /** Optional extra environment variables merged after secret scrubbing. */
  readonly env?: Readonly<Record<string, string>>;
  /** Explicit extra environment variable names allowlisted for this server. */
  readonly allowedEnvKeys?: readonly string[];
  /** Optional working directory validated before spawning. */
  readonly cwd?: string;
  /** Optional maximum stdio JSON-RPC line buffer size in bytes. */
  readonly maxBufferSize?: number;
}

/** Remote HTTP(S) or SSE MCP server transport configuration. */
export interface McpRemoteTransportConfig {
  /** Discriminator for remote HTTP/SSE MCP servers. */
  readonly type: "remote";
  /** HTTP(S) endpoint URL (validated against Air-Gapped mode and `allowedDomains`). */
  readonly url: string;
  /** Remote transport protocol (`"streamable-http"` by default, or `"sse"`). */
  readonly protocol?: "streamable-http" | "sse";
  /** Optional non-sensitive HTTP headers attached to transport requests. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** Custom or in-memory MCP transport configuration (useful for tests and adapters). */
export interface McpCustomTransportConfig {
  /** Discriminator for pre-constructed custom `Transport` instances. */
  readonly type: "custom";
  /** Pre-constructed MCP SDK `Transport` connected to a target server. */
  readonly transport: Transport;
  /** Optional human-readable target label displayed in server listings. */
  readonly label?: string;
  /** Optional capability string overriding default `"mcp:client"`. */
  readonly requiredCapability?: string;
}

/** Supported transport descriptors accepted when attaching an external MCP server. */
export type McpServerTransportConfig =
  McpStdioTransportConfig | McpRemoteTransportConfig | McpCustomTransportConfig;

/** Attachment descriptor accepted by `McpClientManager.attach`. */
export interface McpServerAttachmentConfig {
  /** Stable lowercase identifier (`^[a-z0-9][a-z0-9._-]{0,63}$`) for this server. */
  readonly id: string;
  /** Optional human-readable display name. */
  readonly displayName?: string;
  /** Transport configuration (`stdio`, `remote`, or `custom`). */
  readonly transport: McpServerTransportConfig;
  /** Optional explicit manifest capability declarations evaluated at Lattice Layer 1. */
  readonly manifestCapabilities?: readonly string[];
  /** Optional expected 64-char SHA-256 hex digest evaluated at Lattice Layer 2. */
  readonly expectedManifestSha256?: string;
  /** Optional actual 64-char SHA-256 hex digest evaluated at Lattice Layer 2. */
  readonly actualManifestSha256?: string;
  /** Optional per-server Vault allowlist evaluated at Lattice Layer 5. */
  readonly allowedVaultIds?: readonly string[];
  /** When `true`, detaches and replaces an existing server sharing `id`. */
  readonly replace?: boolean;
}

/** Approval prompt metadata passed to `McpClientCapabilityPolicy.onApproveCapability`. */
export interface McpCapabilityApprovalRequest {
  /** Target MCP server identifier. */
  readonly serverId: string;
  /** Required lattice capability (`"process:spawn"`, `"network:outbound"`, or `"mcp:client"`). */
  readonly capability: string;
  /** Transport type requesting the capability. */
  readonly transportType: "stdio" | "remote" | "custom";
  /** Sanitized target command or endpoint URL. */
  readonly target: string;
}

/** Capability lattice and allowlist policy enforced by `McpClientManager`. */
export interface McpClientCapabilityPolicy {
  /** Global MCP/plugin execution kill-switch (Lattice Layer 3). */
  readonly globalPluginsEnabled: boolean;
  /** Per-capability profile grant posture (`"allow" | "prompt" | "deny"`). */
  readonly profileGrants: Readonly<Record<string, CapabilityGrantMode>>;
  /** Active Vault identifier checked against `allowedVaultIds` at Lattice Layer 5. */
  readonly activeVaultId?: string;
  /** Optional policy-level Vault allowlist evaluated at Lattice Layer 5. */
  readonly allowedVaultIds?: readonly string[];
  /** Runtime sandbox boundary status evaluated at Lattice Layer 6 (default `true`). */
  readonly runtimeSandboxPassed?: boolean;
  /** When `true`, blocks all non-loopback remote MCP endpoints. */
  readonly airGappedIntranetOnly?: boolean;
  /**
   * Explicit executable allowlist for `stdio` servers (exact path, command name,
   * or lowercase basename). When provided (including `[]`), commands outside
   * this list are denied.
   */
  readonly allowedBinaries?: readonly string[];
  /**
   * Explicit host/domain/CIDR allowlist for `remote` servers. When omitted, only
   * loopback endpoints are allowed; when provided (including `[]`), endpoints
   * must match a rule.
   */
  readonly allowedDomains?: readonly string[];
  /** Global allowlisted environment variable names passed through env scrubbing. */
  readonly allowedEnvKeys?: readonly string[];
  /** Optional interactive approval callback invoked when a capability grant is `"prompt"`. */
  readonly onApproveCapability?: (
    request: McpCapabilityApprovalRequest,
  ) => Promise<boolean> | boolean;
}

/** Normalized tool descriptor discovered from an attached external MCP server. */
export interface McpDiscoveredTool {
  /** Attached MCP server identifier owning this tool. */
  readonly serverId: string;
  /** Raw tool name advertised by the MCP server. */
  readonly name: string;
  /** Collision-free qualified tool identifier (`mcp__<serverId>__<name>`). */
  readonly qualifiedName: string;
  /** Optional human-readable description provided by the MCP server. */
  readonly description?: string;
  /** JSON Schema object describing accepted arguments. */
  readonly inputSchema: Record<string, unknown>;
  /** Optional MCP tool hint annotations (`readOnlyHint`, `destructiveHint`, etc.). */
  readonly annotations?: Readonly<Record<string, unknown>>;
}

/** Connection status and metadata snapshot for a single attached MCP server. */
export interface McpAttachedServerInfo {
  /** Attached MCP server identifier. */
  readonly id: string;
  /** Human-readable server display name. */
  readonly displayName: string;
  /** Transport mechanism (`"stdio"`, `"remote"`, or `"custom"`). */
  readonly transportType: "stdio" | "remote" | "custom";
  /** Current connection status. */
  readonly status: "connected" | "disconnected" | "error";
  /** Sanitized command name or endpoint URL (without credentials). */
  readonly target: string;
  /** Resolved executable path on `PATH` for `stdio` servers, when resolved. */
  readonly resolvedCommand?: string;
  /** Capability gated by the security lattice (`"process:spawn"`, `"network:outbound"`, etc.). */
  readonly capability: string;
  /** ISO-8601 UTC timestamp when the server attached. */
  readonly attachedAt: string;
  /** Discovered tools exposed by this server. */
  readonly tools: readonly McpDiscoveredTool[];
  /** Server implementation metadata returned by MCP `initialize`, if reported. */
  readonly serverVersion?: {
    readonly name: string;
    readonly version?: string;
  };
  /** Optional server instructions returned by MCP `initialize`. */
  readonly instructions?: string;
  /** Sorted list of environment variable names passed to `stdio` subprocesses. */
  readonly scrubbedEnvKeys?: readonly string[];
  /** Optional sanitized error diagnostic when `status === "error"`. */
  readonly lastError?: string;
}

/** Result returned by `McpClientManager.detach`. */
export interface McpDetachResult {
  /** Detached server identifier. */
  readonly id: string;
  /** Always `true` when the server was attached and removed. */
  readonly detached: true;
  /** Number of tools removed along with the server. */
  readonly removedToolCount: number;
}

/** Structured result returned by `McpClientManager.callTool`. */
export interface McpToolCallResult {
  /** Target server identifier. */
  readonly serverId: string;
  /** Invoked tool name. */
  readonly toolName: string;
  /** Whether the MCP server flagged the result as a tool error. */
  readonly isError: boolean;
  /** Content blocks returned by the server. */
  readonly content: readonly Record<string, unknown>[];
  /** Optional structured JSON content returned by the server. */
  readonly structuredContent?: Record<string, unknown>;
}

/** Summary status snapshot returned by `McpClientManager.getStatus`. */
export interface McpManagerStatusSnapshot {
  /** Number of currently tracked attached servers. */
  readonly attachedCount: number;
  /** Total number of discovered tools across tracked servers. */
  readonly totalToolCount: number;
  /** Whether global MCP/plugin execution is enabled. */
  readonly globalPluginsEnabled: boolean;
  /** Whether Air-Gapped intranet-only mode is active. */
  readonly airGappedIntranetOnly: boolean;
  /** Attached server snapshots sorted deterministically by `id`. */
  readonly servers: readonly McpAttachedServerInfo[];
}

/** Context passed to an injected `transportFactory` override. */
export interface McpTransportFactoryContext {
  /** Resolved binary path for `stdio` servers, if applicable. */
  readonly resolvedCommand?: string;
  /** Validated CLI arguments for `stdio` servers. */
  readonly args?: readonly string[];
  /** Scrubbed environment variables for `stdio` servers. */
  readonly scrubbedEnv?: Record<string, string>;
  /** Validated URL for `remote` servers. */
  readonly validatedUrl?: URL;
}

/** Options accepted by `McpClientManager` / `createMcpClientManager`. */
export interface McpClientManagerOptions {
  /** Capability lattice and allowlist policy (defaults to fail-closed). */
  readonly policy?: McpClientCapabilityPolicy;
  /** Base environment dictionary used for `PATH` resolution and env scrubbing. */
  readonly env?: EnvMap;
  /** Client identification sent during MCP `initialize` handshake. */
  readonly clientInfo?: {
    readonly name: string;
    readonly version: string;
  };
  /** Connection/initialize timeout in milliseconds (default `10000`). */
  readonly connectTimeoutMs?: number;
  /** Per-request RPC timeout in milliseconds (default `30000`). */
  readonly requestTimeoutMs?: number;
  /** Optional custom `PATH` executable resolver for `stdio` commands. */
  readonly commandResolver?: (
    command: string,
    env: EnvMap,
  ) => string | undefined;
  /** Optional custom fetch implementation for `remote` transports. */
  readonly fetchFn?: StandardFetchFn;
  /** Optional factory override constructing `Transport` instances (ideal for tests). */
  readonly transportFactory?: (
    config: McpServerAttachmentConfig,
    context: McpTransportFactoryContext,
  ) => Transport | Promise<Transport>;
  /** Optional ISO-8601 clock callback. */
  readonly nowIso?: () => string;
}

interface AttachedServerEntry {
  readonly config: McpServerAttachmentConfig;
  readonly client: Client;
  readonly transport: Transport;
  readonly transportType: "stdio" | "remote" | "custom";
  readonly capability: string;
  readonly target: string;
  readonly resolvedCommand?: string;
  readonly scrubbedEnvKeys?: readonly string[];
  readonly attachedAt: string;
  status: "connected" | "disconnected" | "error";
  tools: readonly McpDiscoveredTool[];
  lastError?: string;
}

const DEFAULT_FAIL_CLOSED_POLICY: McpClientCapabilityPolicy = {
  globalPluginsEnabled: false,
  profileGrants: {},
  runtimeSandboxPassed: true,
  airGappedIntranetOnly: false,
};

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isExecutableRegularFile(targetPath: string): boolean {
  try {
    const stat = statSync(targetPath);
    if (!stat.isFile()) {
      return false;
    }
    accessSync(targetPath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely locates an executable command on `PATH` (or verifies an explicit
 * path) using `statSync` and `accessSync(..., X_OK)` without spawning a shell.
 *
 * Time Complexity: O(P), where P is the number of entries in `env.PATH`.
 * Space Complexity: O(P).
 *
 * @param command Validated executable command name or explicit path.
 * @param env Environment dictionary providing `PATH`.
 * @returns Resolved executable path if found and executable, otherwise `undefined`.
 */
export function resolveMcpExecutableOnPath(
  command: string,
  env: EnvMap = process.env,
): string | undefined {
  const trimmed = command.trim();
  if (trimmed.length === 0 || hasShellMetacharacters(trimmed)) {
    return undefined;
  }
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    return isExecutableRegularFile(trimmed) ? trimmed : undefined;
  }
  const pathValue = env.PATH ?? "";
  if (pathValue.trim().length === 0) {
    return undefined;
  }
  for (const rawDir of pathValue.split(delimiter)) {
    const dir = rawDir.trim();
    if (dir.length === 0) {
      continue;
    }
    const candidate = join(dir, trimmed);
    if (isExecutableRegularFile(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function mapGuardErrorToMcpError(error: SubprocessGuardError): KveriaMcpError {
  switch (error.code) {
    case "INVALID_COMMAND":
    case "DISALLOWED_RUNNER":
      return new KveriaMcpError("INVALID_COMMAND", error.message, {
        guardCode: error.code,
      });
    case "AIR_GAPPED_BLOCKED":
      return new KveriaMcpError("AIR_GAPPED_BLOCKED", error.message, {
        guardCode: error.code,
      });
    case "DOMAIN_NOT_ALLOWED":
      return new KveriaMcpError("DOMAIN_NOT_ALLOWED", error.message, {
        guardCode: error.code,
      });
    case "INVALID_ENV":
    case "INVALID_URL":
      return new KveriaMcpError("INVALID_ARGUMENT", error.message, {
        guardCode: error.code,
      });
  }
}

function isBinaryAllowlisted(
  command: string,
  resolvedCommand: string,
  allowedBinaries: readonly string[],
): boolean {
  if (allowedBinaries.length === 0) {
    return false;
  }
  const commandBase = extractCommandBasename(command);
  const resolvedBase = extractCommandBasename(resolvedCommand);
  let canonicalResolved = resolvedCommand;
  try {
    canonicalResolved = realpathSync(resolvedCommand);
  } catch {
    // Keep resolvedCommand when custom commandResolver returns a virtual path.
  }

  for (const rawEntry of allowedBinaries) {
    const entry = rawEntry.trim();
    if (entry.length === 0) {
      continue;
    }
    if (entry.includes("/") || entry.includes("\\")) {
      let canonicalEntry = entry;
      try {
        canonicalEntry = realpathSync(entry);
      } catch {
        // Keep literal entry for non-existent/virtual comparison.
      }
      if (
        entry === command ||
        entry === resolvedCommand ||
        canonicalEntry === canonicalResolved
      ) {
        return true;
      }
      continue;
    }
    const entryLower = entry.toLowerCase();
    if (entryLower === commandBase || entryLower === resolvedBase) {
      return true;
    }
  }
  return false;
}

function assertStdioBinaryAllowed(
  serverId: string,
  command: string,
  resolvedCommand: string,
  allowedBinaries: readonly string[] | undefined,
): void {
  let canonicalResolved = resolvedCommand;
  try {
    canonicalResolved = realpathSync(resolvedCommand);
  } catch {
    // Keep resolvedCommand when custom commandResolver returns a virtual path.
  }

  for (const candidate of [command, resolvedCommand, canonicalResolved]) {
    const base = extractCommandBasename(candidate);
    if (DISALLOWED_SUBPROCESS_RUNNERS.has(base)) {
      throw new KveriaMcpError(
        "INVALID_COMMAND",
        `MCP server executable "${command}" resolves to disallowed on-the-fly runner "${base}".`,
        { serverId, command, runner: base },
      );
    }
  }

  if (
    allowedBinaries !== undefined &&
    !isBinaryAllowlisted(command, resolvedCommand, allowedBinaries)
  ) {
    throw new KveriaMcpError(
      "BINARY_NOT_ALLOWED",
      `MCP server executable "${command}" is not in allowedBinaries.`,
      { serverId, command },
    );
  }
}

function validateStdioCwd(cwd: string): string {
  const trimmed = cwd.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "stdio cwd must be a non-empty valid directory path.",
    );
  }
  try {
    const stat = statSync(trimmed);
    if (!stat.isDirectory()) {
      throw new KveriaMcpError(
        "INVALID_ARGUMENT",
        `stdio cwd is not a directory: ${trimmed}`,
      );
    }
    return realpathSync(trimmed);
  } catch (error: unknown) {
    if (error instanceof KveriaMcpError) {
      throw error;
    }
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      `stdio cwd does not exist: ${trimmed}`,
      undefined,
      { cause: error },
    );
  }
}

function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolveOp, rejectOp) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      rejectOp(new KveriaMcpError("CONNECTION_TIMEOUT", message));
    }, timeoutMs);

    operation.then(
      (value) => {
        clearTimeout(timer);
        if (settled) {
          return;
        }
        settled = true;
        resolveOp(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        if (settled) {
          return;
        }
        settled = true;
        rejectOp(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function resolveRequiredCapability(config: McpServerAttachmentConfig): string {
  switch (config.transport.type) {
    case "stdio":
      return "process:spawn";
    case "remote":
      return "network:outbound";
    case "custom":
      return config.transport.requiredCapability?.trim() || "mcp:client";
  }
}

function computeConfigDigest(config: McpServerAttachmentConfig): string {
  const canonical = JSON.stringify({
    id: config.id,
    transportType: config.transport.type,
    target:
      config.transport.type === "stdio"
        ? config.transport.command
        : config.transport.type === "remote"
          ? config.transport.url
          : (config.transport.label ?? "custom"),
  });
  return computeManifestSha256(canonical);
}

/**
 * Capability-gated client-side MCP server manager supporting `stdio` child
 * processes and `remote` HTTP/SSE endpoints with command/argument validation,
 * binary/domain allowlists, secret env scrubbing, Air-Gapped blocking, and
 * paginated `tools/list` discovery.
 */
export class McpClientManager {
  private policy: McpClientCapabilityPolicy;
  private readonly env: EnvMap;
  private readonly clientInfo: {
    readonly name: string;
    readonly version: string;
  };
  private readonly connectTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly commandResolver: (
    command: string,
    env: EnvMap,
  ) => string | undefined;
  private readonly fetchFn?: StandardFetchFn;
  private readonly transportFactory?: McpClientManagerOptions["transportFactory"];
  private readonly nowIso: () => string;
  private readonly servers = new Map<string, AttachedServerEntry>();

  /**
   * Constructs a capability-gated `McpClientManager`.
   *
   * @param options Policy, environment, timeouts, and optional transport overrides.
   */
  constructor(options: McpClientManagerOptions = {}) {
    this.policy = options.policy ?? DEFAULT_FAIL_CLOSED_POLICY;
    this.env = options.env ?? process.env;
    this.clientInfo = options.clientInfo ?? {
      name: "kveria-mcp-client",
      version: "0.0.1",
    };
    this.connectTimeoutMs = Math.max(
      100,
      Math.floor(options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS),
    );
    this.requestTimeoutMs = Math.max(
      100,
      Math.floor(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS),
    );
    this.commandResolver =
      options.commandResolver ?? resolveMcpExecutableOnPath;
    this.fetchFn = options.fetchFn;
    this.transportFactory = options.transportFactory;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
  }

  /**
   * Returns the active capability lattice policy snapshot.
   *
   * @returns Immutable copy of the current `McpClientCapabilityPolicy`.
   */
  getPolicy(): McpClientCapabilityPolicy {
    return this.policy;
  }

  /**
   * Replaces the active capability policy (affecting subsequent attach and
   * tool invocations).
   *
   * @param nextPolicy Replacement capability lattice and allowlist policy.
   */
  setPolicy(nextPolicy: McpClientCapabilityPolicy): void {
    this.policy = nextPolicy;
  }

  private async assertServerCapability(
    config: McpServerAttachmentConfig,
    capability: string,
    targetLabel: string,
  ): Promise<void> {
    const defaultDigest = computeConfigDigest(config);
    const expectedManifestSha256 =
      config.expectedManifestSha256 ?? defaultDigest;
    const actualManifestSha256 =
      config.actualManifestSha256 ?? expectedManifestSha256;
    const manifestCapabilities = config.manifestCapabilities ?? [capability];

    const allowedVaultIds =
      config.allowedVaultIds ?? this.policy.allowedVaultIds;
    const profileGrant = Object.hasOwn(this.policy.profileGrants, capability)
      ? (this.policy.profileGrants[capability] ?? "deny")
      : "deny";

    const decision = evaluateCapabilityAccess({
      pluginId: `mcp:${config.id}`,
      capability,
      manifestCapabilities,
      expectedManifestSha256,
      actualManifestSha256,
      globalPluginsEnabled: this.policy.globalPluginsEnabled,
      profileGrantMode: profileGrant,
      allowedVaultIds,
      activeVaultId: this.policy.activeVaultId,
      runtimeSandboxPassed: this.policy.runtimeSandboxPassed ?? true,
    });

    if (decision.verdict === "prompt") {
      if (this.policy.onApproveCapability !== undefined) {
        const approved = await this.policy.onApproveCapability({
          serverId: config.id,
          capability,
          transportType: config.transport.type,
          target: targetLabel,
        });
        if (approved) {
          return;
        }
      }
      throw new KveriaMcpError(
        "CAPABILITY_PROMPT_REQUIRED",
        `Capability "${capability}" for MCP server "${config.id}" requires explicit approval (${decision.reasonCode}).`,
        {
          serverId: config.id,
          capability,
          blockingLayer: decision.blockingLayer,
          reasonCode: decision.reasonCode,
        },
      );
    }

    if (decision.verdict !== "allow") {
      throw new KveriaMcpError(
        "CAPABILITY_DENIED",
        `Capability "${capability}" denied for MCP server "${config.id}" (${decision.reasonCode}).`,
        {
          serverId: config.id,
          capability,
          blockingLayer: decision.blockingLayer,
          reasonCode: decision.reasonCode,
        },
      );
    }
  }

  private async discoverServerTools(
    serverId: string,
    client: Client,
  ): Promise<readonly McpDiscoveredTool[]> {
    const serverCaps = client.getServerCapabilities();
    if (serverCaps !== undefined && serverCaps.tools === undefined) {
      return [];
    }

    const discovered: McpDiscoveredTool[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | undefined;

    for (let page = 0; page < MAX_TOOL_LIST_PAGES; page += 1) {
      const result = await client.listTools(
        cursor !== undefined ? { cursor } : undefined,
        { timeout: this.requestTimeoutMs },
      );
      for (const tool of result.tools) {
        discovered.push({
          serverId,
          name: tool.name,
          qualifiedName: `mcp__${serverId}__${tool.name}`,
          ...(tool.description !== undefined
            ? { description: tool.description }
            : {}),
          inputSchema:
            tool.inputSchema !== undefined
              ? tool.inputSchema
              : { type: "object", properties: {} },
          ...(tool.annotations !== undefined
            ? {
                annotations: tool.annotations,
              }
            : {}),
        });
      }
      if (!result.nextCursor || seenCursors.has(result.nextCursor)) {
        break;
      }
      seenCursors.add(result.nextCursor);
      cursor = result.nextCursor;
    }

    discovered.sort((a, b) => compareStrings(a.name, b.name));
    return discovered;
  }

  private toServerInfo(entry: AttachedServerEntry): McpAttachedServerInfo {
    const serverVersion = entry.client.getServerVersion();
    const instructions = entry.client.getInstructions();
    return {
      id: entry.config.id,
      displayName: entry.config.displayName?.trim() || entry.config.id,
      transportType: entry.transportType,
      status: entry.status,
      target: entry.target,
      ...(entry.resolvedCommand !== undefined
        ? { resolvedCommand: entry.resolvedCommand }
        : {}),
      capability: entry.capability,
      attachedAt: entry.attachedAt,
      tools: entry.tools,
      ...(serverVersion !== undefined
        ? {
            serverVersion: {
              name: serverVersion.name,
              ...(serverVersion.version !== undefined
                ? { version: serverVersion.version }
                : {}),
            },
          }
        : {}),
      ...(instructions !== undefined ? { instructions } : {}),
      ...(entry.scrubbedEnvKeys !== undefined
        ? { scrubbedEnvKeys: entry.scrubbedEnvKeys }
        : {}),
      ...(entry.lastError !== undefined ? { lastError: entry.lastError } : {}),
    };
  }

  /**
   * Validates capability permissions, binary/domain allowlists, commands/args,
   * and scrubbed environment variables, then connects to the external MCP server
   * and discovers its exposed tools.
   *
   * Time Complexity: O(P + E + T log T), where P is `PATH` entries, E is env
   * size, and T is discovered tool count.
   * Space Complexity: O(E + T).
   *
   * @param rawConfig Server attachment descriptor (`stdio`, `remote`, or `custom`).
   * @returns Attached server snapshot including discovered tools.
   * @throws {KveriaMcpError} On validation, capability, allowlist, timeout, or transport failure.
   */
  async attach(
    rawConfig: McpServerAttachmentConfig,
  ): Promise<McpAttachedServerInfo> {
    const id = rawConfig.id.trim();
    if (!SERVER_ID_PATTERN.test(id)) {
      throw new KveriaMcpError(
        "INVALID_ARGUMENT",
        `Invalid MCP server id "${rawConfig.id}". Expected ^[a-z0-9][a-z0-9._-]{0,63}$.`,
      );
    }

    const config: McpServerAttachmentConfig = {
      ...rawConfig,
      id,
    };

    const existing = this.servers.get(id);
    if (existing !== undefined && config.replace !== true) {
      throw new KveriaMcpError(
        "SERVER_ALREADY_ATTACHED",
        `MCP server "${id}" is already attached. Detach it first or set replace: true.`,
        { serverId: id },
      );
    }

    const capability = resolveRequiredCapability(config);
    let targetLabel: string;
    let resolvedCommand: string | undefined;
    let validatedArgs: readonly string[] | undefined;
    let scrubbedEnv: Record<string, string> | undefined;
    let scrubbedEnvKeys: readonly string[] | undefined;
    let validatedCwd: string | undefined;
    let validatedUrl: URL | undefined;

    if (config.transport.type === "stdio") {
      let safeCommand: string;
      try {
        safeCommand = assertSafeSubprocessCommand(
          config.transport.command,
          "command",
        );
        validatedArgs = assertSafeSubprocessArgs(
          config.transport.args ?? [],
          "args",
        );
      } catch (error: unknown) {
        if (error instanceof SubprocessGuardError) {
          throw mapGuardErrorToMcpError(error);
        }
        throw error;
      }

      targetLabel = safeCommand;
      await this.assertServerCapability(config, capability, targetLabel);

      const resolved = this.commandResolver(safeCommand, this.env);
      if (resolved === undefined || resolved.trim().length === 0) {
        throw new KveriaMcpError(
          "BINARY_NOT_ALLOWED",
          `MCP server executable "${safeCommand}" could not be resolved on PATH or is not executable.`,
          { serverId: id, command: safeCommand },
        );
      }
      resolvedCommand = resolved;
      assertStdioBinaryAllowed(
        id,
        safeCommand,
        resolvedCommand,
        this.policy.allowedBinaries,
      );

      if (config.transport.cwd !== undefined) {
        validatedCwd = validateStdioCwd(config.transport.cwd);
      }

      const mergedAllowEnvKeys = [
        ...(this.policy.allowedEnvKeys ?? []),
        ...(config.transport.allowedEnvKeys ?? []),
      ];
      try {
        scrubbedEnv = scrubSubprocessEnv(this.env, {
          allowedEnvKeys: mergedAllowEnvKeys,
          extraEnv: config.transport.env,
          allowAllowlistedSecrets: true,
        });
      } catch (error: unknown) {
        if (error instanceof SubprocessGuardError) {
          throw mapGuardErrorToMcpError(error);
        }
        throw error;
      }
      scrubbedEnvKeys = Object.keys(scrubbedEnv).sort(compareStrings);
    } else if (config.transport.type === "remote") {
      try {
        validatedUrl = validateRemoteEndpointUrl(config.transport.url, {
          allowedDomains: this.policy.allowedDomains,
          airGappedIntranetOnly: this.policy.airGappedIntranetOnly,
        });
      } catch (error: unknown) {
        if (error instanceof SubprocessGuardError) {
          throw mapGuardErrorToMcpError(error);
        }
        throw error;
      }

      targetLabel = `${validatedUrl.origin}${validatedUrl.pathname}`;
      await this.assertServerCapability(config, capability, targetLabel);
    } else {
      targetLabel = config.transport.label?.trim() || "custom-transport";
      await this.assertServerCapability(config, capability, targetLabel);
    }

    if (existing !== undefined && config.replace === true) {
      await this.detach(id);
    }

    let transport: Transport;
    if (this.transportFactory !== undefined) {
      transport = await this.transportFactory(config, {
        resolvedCommand,
        args: validatedArgs,
        scrubbedEnv,
        validatedUrl,
      });
    } else if (config.transport.type === "stdio") {
      transport = new StdioClientTransport({
        command: resolvedCommand!,
        args: [...(validatedArgs ?? [])],
        env: scrubbedEnv,
        ...(validatedCwd !== undefined ? { cwd: validatedCwd } : {}),
        ...(config.transport.maxBufferSize !== undefined
          ? { maxBufferSize: config.transport.maxBufferSize }
          : {}),
        stderr: "pipe",
      });
    } else if (config.transport.type === "remote") {
      const protocol = config.transport.protocol ?? "streamable-http";
      const requestInit: RequestInit | undefined =
        config.transport.headers !== undefined
          ? { headers: config.transport.headers }
          : undefined;
      const sdkFetch =
        this.fetchFn !== undefined
          ? (url: string | URL, init?: RequestInit): Promise<Response> =>
              this.fetchFn!(
                typeof url === "string" ? url : url.toString(),
                init,
              )
          : undefined;
      if (protocol === "sse") {
        transport = new SSEClientTransport(validatedUrl!, {
          ...(requestInit !== undefined ? { requestInit } : {}),
          ...(sdkFetch !== undefined ? { fetch: sdkFetch } : {}),
        });
      } else {
        transport = new StreamableHTTPClientTransport(validatedUrl!, {
          ...(requestInit !== undefined ? { requestInit } : {}),
          ...(sdkFetch !== undefined ? { fetch: sdkFetch } : {}),
        });
      }
    } else {
      transport = config.transport.transport;
    }

    const client = new Client(this.clientInfo, {
      capabilities: {},
    });

    const entry: AttachedServerEntry = {
      config,
      client,
      transport,
      transportType: config.transport.type,
      capability,
      target: targetLabel,
      resolvedCommand,
      scrubbedEnvKeys,
      attachedAt: this.nowIso(),
      status: "disconnected",
      tools: [],
    };

    transport.onclose = () => {
      if (this.servers.get(id) === entry) {
        entry.status = "disconnected";
      }
    };
    transport.onerror = (err: Error) => {
      if (this.servers.get(id) === entry) {
        entry.status = "error";
        entry.lastError = err.message;
      }
    };

    try {
      await withTimeout(
        client.connect(transport, { timeout: this.connectTimeoutMs }),
        this.connectTimeoutMs,
        `Timed out connecting to MCP server "${id}" after ${this.connectTimeoutMs}ms.`,
      );
      entry.status = "connected";
      entry.tools = await this.discoverServerTools(id, client);
      this.servers.set(id, entry);
      return this.toServerInfo(entry);
    } catch (error: unknown) {
      await Promise.allSettled([client.close(), transport.close()]);
      if (error instanceof KveriaMcpError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new KveriaMcpError(
        "TRANSPORT_ERROR",
        `Failed to connect to MCP server "${id}": ${message}`,
        { serverId: id },
        { cause: error },
      );
    }
  }

  /**
   * Cleanly closes and detaches an attached MCP server by identifier.
   *
   * @param serverId Attached server identifier.
   * @returns Summary of the detached server and removed tool count.
   * @throws {KveriaMcpError} With `NOT_FOUND` if `serverId` is not attached.
   */
  async detach(serverId: string): Promise<McpDetachResult> {
    const id = serverId.trim();
    const entry = this.servers.get(id);
    if (entry === undefined) {
      throw new KveriaMcpError(
        "NOT_FOUND",
        `MCP server "${serverId}" is not attached.`,
        { serverId },
      );
    }
    const removedToolCount = entry.tools.length;
    this.servers.delete(id);
    entry.status = "disconnected";
    await Promise.allSettled([entry.client.close(), entry.transport.close()]);
    return {
      id,
      detached: true,
      removedToolCount,
    };
  }

  /**
   * Detaches and closes all attached MCP servers cleanly.
   */
  async detachAll(): Promise<void> {
    const ids = [...this.servers.keys()];
    await Promise.allSettled(ids.map((id) => this.detach(id)));
  }

  /**
   * Lists all attached MCP servers sorted deterministically by `id`.
   *
   * @returns Readonly array of attached server snapshots.
   */
  listServers(): readonly McpAttachedServerInfo[] {
    return [...this.servers.values()]
      .sort((a, b) => compareStrings(a.config.id, b.config.id))
      .map((entry) => this.toServerInfo(entry));
  }

  /**
   * Returns metadata for a single attached MCP server, or `undefined`.
   *
   * @param serverId Attached server identifier.
   * @returns Server snapshot if attached, otherwise `undefined`.
   */
  getServer(serverId: string): McpAttachedServerInfo | undefined {
    const entry = this.servers.get(serverId.trim());
    return entry !== undefined ? this.toServerInfo(entry) : undefined;
  }

  /**
   * Returns discovered tools across all attached servers or a single server,
   * optionally refreshing via live `tools/list` RPC calls.
   *
   * @param options Optional server ID filter and live `refresh` toggle.
   * @returns Deterministically sorted array of `McpDiscoveredTool` records.
   * @throws {KveriaMcpError} With `NOT_FOUND` if `serverId` is supplied and unknown.
   */
  async listTools(options?: {
    readonly serverId?: string;
    readonly refresh?: boolean;
  }): Promise<readonly McpDiscoveredTool[]> {
    const targetId = options?.serverId?.trim();
    let entries: AttachedServerEntry[];
    if (targetId !== undefined && targetId.length > 0) {
      const entry = this.servers.get(targetId);
      if (entry === undefined) {
        throw new KveriaMcpError(
          "NOT_FOUND",
          `MCP server "${targetId}" is not attached.`,
          { serverId: targetId },
        );
      }
      entries = [entry];
    } else {
      entries = [...this.servers.values()].sort((a, b) =>
        compareStrings(a.config.id, b.config.id),
      );
    }

    const allTools: McpDiscoveredTool[] = [];
    for (const entry of entries) {
      if (options?.refresh === true) {
        entry.tools = await this.discoverServerTools(
          entry.config.id,
          entry.client,
        );
      }
      allTools.push(...entry.tools);
    }
    return allTools;
  }

  /**
   * Invokes a discovered tool on an attached MCP server after re-verifying its
   * capability lattice grant.
   *
   * @param serverId Attached server identifier.
   * @param toolName Tool name advertised by that server.
   * @param args JSON-serializable tool arguments object.
   * @param options Optional `AbortSignal` and per-call timeout override.
   * @returns Normalized tool execution response.
   * @throws {KveriaMcpError} If server/tool is missing, capability fails, or RPC errors.
   */
  async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, unknown> = {},
    options?: {
      readonly signal?: AbortSignal;
      readonly timeoutMs?: number;
    },
  ): Promise<McpToolCallResult> {
    const id = serverId.trim();
    const entry = this.servers.get(id);
    if (entry === undefined) {
      throw new KveriaMcpError(
        "NOT_FOUND",
        `MCP server "${serverId}" is not attached.`,
        { serverId },
      );
    }

    await this.assertServerCapability(
      entry.config,
      entry.capability,
      entry.target,
    );

    if (entry.transportType === "stdio") {
      const stdioTransport = entry.config.transport as McpStdioTransportConfig;
      assertStdioBinaryAllowed(
        id,
        stdioTransport.command,
        entry.resolvedCommand ?? stdioTransport.command,
        this.policy.allowedBinaries,
      );
    } else if (entry.transportType === "remote") {
      try {
        validateRemoteEndpointUrl(
          (entry.config.transport as McpRemoteTransportConfig).url,
          {
            allowedDomains: this.policy.allowedDomains,
            airGappedIntranetOnly: this.policy.airGappedIntranetOnly,
          },
        );
      } catch (error: unknown) {
        if (error instanceof SubprocessGuardError) {
          throw mapGuardErrorToMcpError(error);
        }
        throw error;
      }
    }

    const result = await entry.client.callTool(
      { name: toolName, arguments: args },
      undefined,
      {
        signal: options?.signal,
        timeout: options?.timeoutMs ?? this.requestTimeoutMs,
      },
    );

    const contentList = Array.isArray(result.content)
      ? (result.content as Record<string, unknown>[])
      : [];
    const structuredContent =
      result.structuredContent !== undefined &&
      result.structuredContent !== null &&
      typeof result.structuredContent === "object"
        ? (result.structuredContent as Record<string, unknown>)
        : undefined;

    return {
      serverId: id,
      toolName,
      isError: result.isError === true,
      content: contentList,
      ...(structuredContent !== undefined ? { structuredContent } : {}),
    };
  }

  /**
   * Returns a manager status snapshot across all attached servers or a filtered
   * single server.
   *
   * @param serverId Optional server ID to inspect.
   * @returns Status snapshot with server counts, tool totals, and policy posture.
   * @throws {KveriaMcpError} With `NOT_FOUND` if `serverId` is provided and not attached.
   */
  getStatus(serverId?: string): McpManagerStatusSnapshot {
    const targetId = serverId?.trim();
    let servers: readonly McpAttachedServerInfo[];
    if (targetId !== undefined && targetId.length > 0) {
      const single = this.getServer(targetId);
      if (single === undefined) {
        throw new KveriaMcpError(
          "NOT_FOUND",
          `MCP server "${targetId}" is not attached.`,
          { serverId: targetId },
        );
      }
      servers = [single];
    } else {
      servers = this.listServers();
    }

    let totalToolCount = 0;
    for (const srv of servers) {
      totalToolCount += srv.tools.length;
    }

    return {
      attachedCount: servers.length,
      totalToolCount,
      globalPluginsEnabled: this.policy.globalPluginsEnabled,
      airGappedIntranetOnly: this.policy.airGappedIntranetOnly === true,
      servers,
    };
  }
}

/**
 * Factory creating a capability-gated `McpClientManager`.
 *
 * @param options Capability lattice policy, environment, timeouts, and transport hooks.
 * @returns Configured `McpClientManager` instance.
 */
export function createMcpClientManager(
  options: McpClientManagerOptions = {},
): McpClientManager {
  return new McpClientManager(options);
}
