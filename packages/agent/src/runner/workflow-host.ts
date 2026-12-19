import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import {
  getSourceRefAccess,
  resolveVaultStoragePaths,
  type AgentProviderConfig,
  type EnvMap,
  type LocaleId,
  type PluginCredentialHandle,
  type ProfileConfig,
  type VaultManifest,
} from "@kveria/core";
import {
  applyCanvasCommand,
  executeCanvasAgentTool,
  exportCanvasDocument,
  runCanvasGeneratorNode,
  type CanvasGeneratorData,
} from "@kveria/canvas/core";
import {
  createPluginMotionNodeExecutorBridge,
  type PluginLifecycleManager,
  type PluginMotionNodeExecutorBridge,
} from "@kveria/plugin-host";
import { grepVaultSources, runKvcsQcceQuery } from "@kveria/retrieval";
import {
  assertSourceRefWritable,
  createVaultCanvasAgentStore,
  openKvcsVaultLedger,
  openVaultDatabase,
  resolveVaultMounts,
} from "@kveria/storage";
import { invokeOpenAiCompatibleChat } from "../agent/index.ts";
import { calculateMeasuredTurnCost, estimateUtf8Tokens } from "@kveria/core";
import { redactTextK10 } from "./k10-redaction.ts";
import type { AgentSessionRunner, ActiveVaultDescriptor } from "./types.ts";
import type {
  WorkflowErrorCode,
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowNodeExecutionHost,
  WorkflowNodeHostAgentRequest,
  WorkflowNodeHostApprovalRequest,
  WorkflowNodeHostApprovalResult,
  WorkflowNodeHostCanvasEvidenceRequest,
  WorkflowNodeHostCanvasGenerateRequest,
  WorkflowNodeHostCanvasRenderRequest,
  WorkflowNodeHostLlmRequest,
  WorkflowNodeHostSearchRequest,
  WorkflowNodeHostToolRequest,
  WorkflowNodeHostVaultNoteRequest,
} from "@kveria/workflow";

/** Options accepted by {@link createAgentWorkflowExecutionHost}. */
export interface AgentWorkflowExecutionHostOptions {
  readonly env?: EnvMap;
  readonly getActiveVault: () =>
    ActiveVaultDescriptor | null | Promise<ActiveVaultDescriptor | null>;
  readonly getActiveProfile?: () => ProfileConfig | null;
  readonly agentRunner?: AgentSessionRunner;
  readonly getAgentRunner?: () => AgentSessionRunner | undefined;
  readonly resolveProvider?: (input: {
    readonly providerId?: string;
    readonly model?: string;
    readonly credentialRef?: string;
    readonly runId: string;
    readonly nodeId: string;
  }) =>
    Promise<AgentProviderConfig | undefined> | AgentProviderConfig | undefined;
  readonly attachCredential?: (input: {
    readonly credentialRef?: string;
    readonly profileId?: string;
  }) => PluginCredentialHandle | undefined;
  readonly fetchFn?: Parameters<
    typeof invokeOpenAiCompatibleChat
  >[0]["fetchFn"];
  readonly hostScopedFetch?: Parameters<
    typeof invokeOpenAiCompatibleChat
  >[0]["hostScopedFetch"];
  readonly pluginManager?: PluginLifecycleManager;
  /** Optional shared plugin motion node bridge for Canvas generator baking. */
  readonly pluginMotionBridge?: Pick<PluginMotionNodeExecutorBridge, "execute">;
  /** Optional callback resolving approved capabilities for plugin motion nodes. */
  readonly getPluginMotionApprovedCapabilities?: (
    request: WorkflowNodeHostCanvasGenerateRequest,
  ) => readonly string[] | undefined;
  readonly callMcpTool?: (request: {
    readonly server?: string;
    readonly tool: string;
    readonly args: WorkflowJsonObject;
    readonly signal: AbortSignal;
    readonly vaultId: string;
    readonly runId: string;
    readonly nodeId: string;
  }) => Promise<unknown>;
  readonly getPluginApprovedCapabilities?: (
    request: WorkflowNodeHostToolRequest,
  ) => readonly string[] | undefined;
  readonly requestApproval?: (
    request: WorkflowNodeHostApprovalRequest,
  ) => Promise<WorkflowNodeHostApprovalResult> | WorkflowNodeHostApprovalResult;
  readonly isAirGapped?: () => boolean;
  readonly knownSecrets?: readonly string[];
  readonly locale?: LocaleId;
  readonly maxNoteReadBytes?: number;
}

const MAX_NOTE_BYTES = 4 * 1024 * 1024;

function abortError(nodeId: string): Error & { code: string } {
  const error = new Error(
    `Workflow node "${nodeId}" execution was cancelled.`,
  ) as Error & { code: string };
  error.code = "CANCELLED";
  return error;
}

function workflowError(
  code: WorkflowErrorCode,
  message: string,
  nodeId: string,
  details?: Readonly<Record<string, unknown>>,
): Error & {
  code: string;
  nodeId: string;
  details?: Readonly<Record<string, unknown>>;
} {
  const error = new Error(message) as Error & {
    code: string;
    nodeId: string;
    details?: Readonly<Record<string, unknown>>;
  };
  error.code = code;
  error.nodeId = nodeId;
  if (details !== undefined) {
    error.details = details;
  }
  return error;
}

function withAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  nodeId: string,
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(abortError(nodeId));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(abortError(nodeId));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function classifyProviderKind(baseUrl: string): "local" | "intranet" | "cloud" {
  try {
    const parsed = new URL(baseUrl);
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.endsWith(".localhost")
    ) {
      return "local";
    }
    if (host.endsWith(".local") || host.endsWith(".internal")) {
      return "intranet";
    }
  } catch {
    // Invalid URLs classify as cloud and fail later during request validation.
  }
  return "cloud";
}

function lstatIfPresent(path: string) {
  try {
    return lstatSync(path);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

function hasSymlinkBetween(root: string, target: string): boolean {
  const rel = relative(root, target);
  if (rel.length === 0) {
    return false;
  }
  let cursor = root;
  for (const segment of rel.split(/[\\/]+/).filter((s) => s.length > 0)) {
    cursor = join(cursor, segment);
    const stat = lstatIfPresent(cursor);
    if (stat === undefined) {
      return false;
    }
    if (stat.isSymbolicLink()) {
      return true;
    }
  }
  return false;
}

function isInsideRoot(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${sep}`);
}

interface ResolvedRoot {
  readonly source: VaultManifest["sources"][number];
  readonly canonicalRoot: string;
}

function resolveRoots(
  vault: ActiveVaultDescriptor,
  env: EnvMap,
): {
  readonly vaultBaseDir: string;
  readonly roots: readonly ResolvedRoot[];
} {
  const vaultBaseDir =
    vault.manifestPath !== null ? dirname(vault.manifestPath) : process.cwd();
  const mounts = resolveVaultMounts({
    manifest: vault.manifest,
    vaultBaseDir,
    env,
  });
  const byId = new Map(vault.manifest.sources.map((src) => [src.id, src]));
  const roots: ResolvedRoot[] = [];
  for (const mount of mounts.sources) {
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      continue;
    }
    const source = byId.get(mount.sourceRefId);
    if (source === undefined) {
      continue;
    }
    try {
      const stat = lstatSync(mount.resolvedPath);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        continue;
      }
      roots.push({
        source,
        canonicalRoot: realpathSync(mount.resolvedPath),
      });
    } catch {
      // Offline mounts are skipped.
    }
  }
  return { vaultBaseDir, roots };
}

function splitSafePath(value: string): readonly string[] | null {
  if (
    value.length === 0 ||
    value.length > 1024 ||
    value.startsWith("/") ||
    value.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    /^[A-Za-z]:/.test(value)
  ) {
    return null;
  }
  const segments = value.split("/");
  if (
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    return null;
  }
  return segments;
}

function resolveReadNote(
  roots: readonly ResolvedRoot[],
  relativePath: string,
): {
  readonly root: ResolvedRoot;
  readonly canonicalPath: string;
  readonly relativePosixPath: string;
} {
  const segments = splitSafePath(relativePath);
  if (segments === null) {
    throw workflowError(
      "INVALID_INPUT",
      "Vault note path must be a confined Vault-relative path.",
      "",
    );
  }
  for (const root of roots) {
    const candidate = join(root.canonicalRoot, ...segments);
    if (!isInsideRoot(root.canonicalRoot, candidate)) {
      continue;
    }
    if (hasSymlinkBetween(root.canonicalRoot, candidate)) {
      throw workflowError(
        "CAPABILITY_DENIED",
        "Vault note path must not traverse symbolic links.",
        "",
      );
    }
    const stat = lstatIfPresent(candidate);
    if (stat !== undefined) {
      if (!stat.isFile()) {
        throw workflowError(
          "INVALID_INPUT",
          "Vault note path is not a regular file.",
          "",
        );
      }
      return {
        root,
        canonicalPath: realpathSync(candidate),
        relativePosixPath: segments.join("/"),
      };
    }
  }
  throw workflowError(
    "WORKFLOW_NOT_FOUND",
    `Vault note "${relativePath}" was not found in active SourceRefs.`,
    "",
  );
}

function resolveWriteNote(
  vault: ActiveVaultDescriptor,
  vaultBaseDir: string,
  env: EnvMap,
  roots: readonly ResolvedRoot[],
  relativePath: string,
): {
  readonly root: ResolvedRoot;
  readonly canonicalPath: string;
  readonly relativePosixPath: string;
} {
  const segments = splitSafePath(relativePath);
  if (segments === null) {
    throw workflowError(
      "INVALID_INPUT",
      "Vault note path must be a confined Vault-relative path.",
      "",
    );
  }
  // Prefer an existing SourceRef that contains the path already.
  for (const root of roots) {
    const candidate = join(root.canonicalRoot, ...segments);
    if (hasSymlinkBetween(root.canonicalRoot, candidate)) {
      throw workflowError(
        "CAPABILITY_DENIED",
        "Vault note path must not traverse symbolic links.",
        "",
      );
    }
    if (existsSync(candidate)) {
      assertSourceRefWritable(root.source, "workflow vault.write_note");
      return {
        root,
        canonicalPath: candidate,
        relativePosixPath: segments.join("/"),
      };
    }
  }
  void vaultBaseDir;
  void env;
  const writableRoots = roots.filter(
    (root) => getSourceRefAccess(root.source) === "read-write",
  );
  const preferred =
    writableRoots.find(
      (root) => root.source.id === vault.manifest.defaultTargetSourceId,
    ) ?? writableRoots[0];
  if (preferred === undefined) {
    throw workflowError(
      "CAPABILITY_DENIED",
      "No writable SourceRef root is available for workflow vault.write_note.",
      "",
    );
  }
  assertSourceRefWritable(preferred.source, "workflow vault.write_note");
  const candidate = join(preferred.canonicalRoot, ...segments);
  if (!isInsideRoot(preferred.canonicalRoot, candidate)) {
    throw workflowError(
      "CAPABILITY_DENIED",
      "Vault note path escapes the selected SourceRef root.",
      "",
    );
  }
  return {
    root: preferred,
    canonicalPath: candidate,
    relativePosixPath: segments.join("/"),
  };
}

/**
 * Creates the live `WorkflowNodeExecutionHost` adapter used by Electron Main
 * and CLI workflow runtimes. Agent nodes reuse `AgentSessionRunner` (built-in
 * and ACP), LLM nodes reuse the existing provider binding/credential fetch and
 * OpenAI-compatible adapter, Vault/QCCE/Canvas nodes reuse existing confined
 * Vault storage and Canvas Agent commands, and MCP/plugin tools delegate to
 * injected MCP/plugin host boundaries. Unconfigured services fail closed with
 * structured errors.
 *
 * @param options Host service dependencies and policy callbacks.
 * @returns Live workflow node execution host implementation.
 */
export function createAgentWorkflowExecutionHost(
  options: AgentWorkflowExecutionHostOptions,
): WorkflowNodeExecutionHost {
  const env = options.env ?? process.env;
  const knownSecrets = options.knownSecrets ?? [];
  const redact = (text: string): string => redactTextK10(text, knownSecrets);

  const DIRECT_WORKFLOW_ERROR_CODES: ReadonlySet<string> = new Set([
    "CAPABILITY_DENIED",
    "APPROVAL_REQUIRED",
    "APPROVAL_DENIED",
    "INVALID_INPUT",
    "INVALID_OUTPUT",
    "INVALID_CONFIG",
    "INVALID_STATE",
    "LIMIT_EXCEEDED",
    "UNSAFE_CONTENT",
    "CONFLICT",
    "WORKFLOW_NOT_FOUND",
    "NODE_FAILED",
    "CANCELLED",
    "TIMEOUT",
    "BUDGET_EXCEEDED",
  ]);

  const mapHostErrorCode = (rawCode: string | undefined): WorkflowErrorCode => {
    if (rawCode !== undefined && DIRECT_WORKFLOW_ERROR_CODES.has(rawCode)) {
      return rawCode as WorkflowErrorCode;
    }
    switch (rawCode) {
      case "ABORTED":
      case "CANCELLED":
        return "CANCELLED";
      case "RUNTIME_TIMEOUT":
      case "TIMEOUT":
        return "TIMEOUT";
      case "PATH_TRAVERSAL":
      case "INVALID_CANVAS_PATH":
      case "INVALID_ARGUMENT":
      case "INVALID_CANVAS":
      case "UNKNOWN_NODE_TYPE":
      case "INVALID_NODE_DATA":
      case "INVALID_PORT":
      case "UNSUPPORTED_TOOL":
      case "EXPORT_FAILED":
      case "INVALID_ID":
      case "INVALID_PLUGIN_CONFIG":
      case "DUPLICATE_ID":
      case "MISSING_REFERENCE":
      case "INVALID_COMMAND":
      case "INVALID_DOCUMENT":
      case "UNSUPPORTED_EXPORT_FORMAT":
      case "RASTER_UNAVAILABLE":
      case "EMPTY_CANVAS":
      case "EMPTY_SELECTION":
      case "INVALID_COLOR":
        return "INVALID_INPUT";
      case "SYMLINK_ESCAPE":
      case "SOURCE_READ_ONLY":
      case "CAPABILITY_DENIED":
      case "CAPABILITY_APPROVAL_REQUIRED":
      case "NETWORK_NOT_ALLOWED":
      case "PLUGIN_NOT_FOUND":
      case "HOST_DISPOSED":
        return "CAPABILITY_DENIED";
      case "NOT_FOUND":
        return "WORKFLOW_NOT_FOUND";
      case "LIMIT_EXCEEDED":
      case "PAYLOAD_TOO_LARGE":
      case "FILE_TOO_LARGE":
      case "EXPORT_TOO_LARGE":
        return "LIMIT_EXCEEDED";
      case "UNSAFE_CONTENT":
      case "PROTOTYPE_POLLUTION":
        return "UNSAFE_CONTENT";
      case "CONFLICT":
        return "CONFLICT";
      default:
        return "NODE_FAILED";
    }
  };

  const toHostError = (error: unknown, nodeId: string): Error => {
    const rawCode =
      typeof error === "object" && error !== null
        ? (error as { readonly code?: unknown }).code
        : undefined;
    const code = mapHostErrorCode(
      typeof rawCode === "string" ? rawCode : undefined,
    );
    if (code === "CANCELLED") {
      return abortError(nodeId);
    }
    const message =
      error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : "Canvas workflow host operation failed.";
    return workflowError(code, redact(message), nodeId);
  };

  let fallbackPluginMotionBridge:
    Pick<PluginMotionNodeExecutorBridge, "execute"> | undefined;
  const getPluginMotionBridge = ():
    Pick<PluginMotionNodeExecutorBridge, "execute"> | undefined => {
    if (options.pluginMotionBridge !== undefined) {
      return options.pluginMotionBridge;
    }
    if (options.pluginManager === undefined) {
      return undefined;
    }
    if (fallbackPluginMotionBridge === undefined) {
      fallbackPluginMotionBridge = createPluginMotionNodeExecutorBridge({
        manager: options.pluginManager,
      });
    }
    return fallbackPluginMotionBridge;
  };

  const getVault = async (): Promise<ActiveVaultDescriptor> => {
    const vault = await options.getActiveVault();
    if (vault === null) {
      throw workflowError(
        "INVALID_STATE",
        "No active Vault is open for workflow execution.",
        "",
      );
    }
    return vault;
  };

  const resolveProviderConfig = async (
    request: WorkflowNodeHostLlmRequest,
  ): Promise<{
    readonly provider: AgentProviderConfig;
    readonly credentialRef?: string;
  }> => {
    if (options.resolveProvider !== undefined) {
      const resolved = await options.resolveProvider({
        ...(request.providerId !== undefined
          ? { providerId: request.providerId }
          : {}),
        ...(request.model !== undefined ? { model: request.model } : {}),
        ...(request.credentialRef !== undefined
          ? { credentialRef: request.credentialRef }
          : {}),
        runId: request.runId,
        nodeId: request.nodeId,
      });
      if (resolved === undefined) {
        throw workflowError(
          "CAPABILITY_DENIED",
          `Provider "${request.providerId ?? "default"}" is not configured.`,
          request.nodeId,
        );
      }
      return {
        provider: resolved,
        ...(request.credentialRef !== undefined
          ? { credentialRef: request.credentialRef }
          : resolved.credentialKeyRef !== undefined
            ? { credentialRef: resolved.credentialKeyRef }
            : {}),
      };
    }
    const profile = options.getActiveProfile?.() ?? null;
    const binding =
      request.providerId !== undefined
        ? profile?.providers.find((p) => p.id === request.providerId)
        : (profile?.providers.find((p) => p.id === profile.activeProviderId) ??
          profile?.providers[0]);
    if (
      request.providerId !== undefined &&
      binding === undefined &&
      profile !== null
    ) {
      throw workflowError(
        "CAPABILITY_DENIED",
        `Provider "${request.providerId}" is not configured in the active profile.`,
        request.nodeId,
      );
    }
    const baseUrl = binding?.endpointUrl;
    if (baseUrl === undefined || baseUrl.trim().length === 0) {
      throw workflowError(
        "CAPABILITY_DENIED",
        "No LLM provider is configured for workflow execution.",
        request.nodeId,
      );
    }
    const kind = classifyProviderKind(baseUrl);
    const credentialRef = request.credentialRef ?? binding?.credentialKeyRef;
    return {
      provider: {
        id: request.providerId ?? binding?.id ?? `workflow-${kind}`,
        kind,
        baseUrl,
        model: request.model ?? binding?.modelId ?? "default",
        featureFlags: {
          toolCalling: true,
          structuredJson: false,
          vision: false,
          prefixCacheHint: true,
        },
        ...(kind === "cloud"
          ? {
              pricing: {
                inputUsdPerMillion: 3.0,
                cachedInputUsdPerMillion: 0.75,
                outputUsdPerMillion: 15.0,
              },
            }
          : {}),
        ...(credentialRef !== undefined
          ? { credentialKeyRef: credentialRef }
          : {}),
      },
      ...(credentialRef !== undefined ? { credentialRef } : {}),
    };
  };

  const host: WorkflowNodeExecutionHost = {
    async requestApproval(request) {
      if (options.requestApproval === undefined) {
        throw workflowError(
          "CAPABILITY_DENIED",
          "Workflow approval node requires a configured host approval handler.",
          request.nodeId,
        );
      }
      return await withAbort(
        Promise.resolve(options.requestApproval(request)),
        request.signal,
        request.nodeId,
      );
    },

    async runAgent(request: WorkflowNodeHostAgentRequest) {
      const runner = options.getAgentRunner?.() ?? options.agentRunner;
      if (runner === undefined) {
        throw workflowError(
          "CAPABILITY_DENIED",
          "Agent session runner is not configured for workflow execution.",
          request.nodeId,
        );
      }
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      const runtimeKind = request.kind === "agent.acp" ? "acp" : "builtin";
      const config = request.config;
      const adapterId =
        typeof config.adapterId === "string" &&
        config.adapterId.trim().length > 0
          ? config.adapterId.trim()
          : request.kind === "agent.acp" && request.agentId !== undefined
            ? request.agentId
            : undefined;
      if (runtimeKind === "acp" && adapterId === undefined) {
        throw workflowError(
          "VALIDATION_ERROR",
          "agent.acp requires config.adapterId or config.agentId.",
          request.nodeId,
        );
      }
      const started = await runner.startRun({
        question: request.prompt,
        runtimeKind,
        ...(request.sessionId !== undefined
          ? { sessionId: request.sessionId }
          : {}),
        ...(adapterId !== undefined
          ? {
              acp: {
                adapterId,
                ...(typeof config.vaultWriteGrant === "string" &&
                (config.vaultWriteGrant === "allow" ||
                  config.vaultWriteGrant === "prompt" ||
                  config.vaultWriteGrant === "deny")
                  ? { vaultWriteGrant: config.vaultWriteGrant }
                  : {}),
                ...(typeof config.mcpReadOnly === "boolean"
                  ? { mcpReadOnly: config.mcpReadOnly }
                  : { mcpReadOnly: true }),
              },
            }
          : {}),
        enableBuiltInTools: config.enableBuiltInTools !== false,
        workflowTools: false,
        stream: false,
      });
      const onAbort = (): void => {
        void runner.cancelRun({ runId: started.runId }).catch(() => {});
      };
      request.signal.addEventListener("abort", onAbort, { once: true });
      try {
        const result = await withAbort(
          runner.waitForRun(started.runId),
          request.signal,
          request.nodeId,
        );
        if (result === undefined) {
          throw workflowError(
            "NODE_FAILED",
            `Agent workflow node run "${started.runId}" produced no result.`,
            request.nodeId,
          );
        }
        const promptTokens = result.usage?.promptTokens ?? 0;
        const completionTokens = result.usage?.completionTokens ?? 0;
        const totalTokens =
          result.usage?.totalTokens ?? promptTokens + completionTokens;
        const costUsd =
          typeof result.estimatedActualUsd === "number" &&
          Number.isFinite(result.estimatedActualUsd) &&
          result.estimatedActualUsd >= 0
            ? result.estimatedActualUsd
            : 0;
        const output: WorkflowJsonValue = {
          text: redact(result.answer),
          textPreview: redact(result.answer).slice(0, 1024),
          runtimeKind: result.runtimeKind ?? runtimeKind,
          ...(result.adapterId !== undefined
            ? { adapterId: result.adapterId }
            : {}),
          ...(result.billingMode !== undefined
            ? { billingMode: result.billingMode }
            : {}),
          ...(result.quotaSummary !== undefined
            ? {
                quotaSummary:
                  result.quotaSummary as unknown as WorkflowJsonValue,
              }
            : {}),
          degradedToL0Fts5: result.degradedToL0Fts5,
          toolCallCount: result.toolCallsExecuted.length,
          sessionId: started.sessionId,
          runId: started.runId,
        };
        return {
          output,
          usage: {
            inputTokens: promptTokens,
            outputTokens: completionTokens,
            totalTokens,
            costUsd,
          },
        };
      } catch (error: unknown) {
        if (request.signal.aborted) {
          throw abortError(request.nodeId);
        }
        if (error instanceof Error) {
          const code =
            typeof (error as { readonly code?: unknown }).code === "string"
              ? (error as unknown as { readonly code: string }).code
              : "NODE_FAILED";
          throw workflowError(
            code === "ABORTED" || code === "CANCELLED"
              ? "CANCELLED"
              : code === "BUDGET_CAP_EXCEEDED"
                ? "BUDGET_EXCEEDED"
                : code === "APPROVAL_DENIED"
                  ? "CAPABILITY_DENIED"
                  : "NODE_FAILED",
            redact(error.message),
            request.nodeId,
          );
        }
        throw workflowError(
          "NODE_FAILED",
          "Agent workflow node execution failed.",
          request.nodeId,
        );
      } finally {
        request.signal.removeEventListener("abort", onAbort);
      }
    },

    async completeLlm(request: WorkflowNodeHostLlmRequest) {
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      const profile = options.getActiveProfile?.() ?? null;
      const airGapped = options.isAirGapped?.() ?? profile?.airGapped === true;
      const resolved = await resolveProviderConfig(request);
      const provider: AgentProviderConfig = {
        ...resolved.provider,
        ...(request.model !== undefined ? { model: request.model } : {}),
        ...(airGapped && resolved.provider.kind !== "local"
          ? { kind: resolved.provider.kind }
          : {}),
      };
      if (airGapped && provider.kind === "cloud") {
        throw workflowError(
          "CAPABILITY_DENIED",
          "AIR_GAP_BLOCKED: cloud LLM provider is blocked while Air-Gapped mode is active.",
          request.nodeId,
        );
      }
      let providerWithCredentials = provider;
      if (
        provider.credentials === undefined &&
        options.attachCredential !== undefined &&
        resolved.credentialRef !== undefined
      ) {
        const handle = options.attachCredential({
          credentialRef: resolved.credentialRef,
          profileId: profile?.id ?? "default",
        });
        if (handle !== undefined) {
          providerWithCredentials = { ...provider, credentials: handle };
        }
      }
      const messages = [
        ...(request.system !== undefined && request.system.length > 0
          ? [{ role: "system" as const, content: request.system }]
          : []),
        { role: "user" as const, content: request.prompt },
      ];
      const promptTokensEstimate = messages.reduce(
        (sum, message) => sum + estimateUtf8Tokens(message.content),
        0,
      );
      const maxTokens = request.maxTokens ?? 2048;
      try {
        const output = await withAbort(
          invokeOpenAiCompatibleChat({
            provider: providerWithCredentials,
            messages,
            maxOutputTokens: maxTokens,
            signal: request.signal,
            ...(providerWithCredentials.credentials !== undefined &&
            options.hostScopedFetch !== undefined
              ? { hostScopedFetch: options.hostScopedFetch }
              : options.fetchFn !== undefined
                ? { fetchFn: options.fetchFn }
                : {}),
          }),
          request.signal,
          request.nodeId,
        );
        const inputTokens = output.usage?.promptTokens ?? promptTokensEstimate;
        const outputTokens =
          output.usage?.completionTokens ?? estimateUtf8Tokens(output.content);
        const usageObj = {
          promptTokens: inputTokens,
          completionTokens: outputTokens,
          totalTokens: output.usage?.totalTokens ?? inputTokens + outputTokens,
          ...(output.usage?.cachedPromptTokens !== undefined
            ? { cachedPromptTokens: output.usage.cachedPromptTokens }
            : {}),
        };
        const fallbackEstimate = {
          tier: "inline-badge" as const,
          displayBadge: "$0.00",
          estimatedInputTokens: inputTokens,
          estimatedCachedZone1Tokens: 0,
          estimatedOutputTokens: outputTokens,
          estimatedMinUsd: 0,
          estimatedWorstCaseUsd: 0,
          zone1Sha256: "",
          zone1CacheHit: false,
        };
        const cost = calculateMeasuredTurnCost({
          provider,
          usage: usageObj,
          fallbackEstimate,
        });
        return {
          output: redact(output.content),
          usage: {
            inputTokens,
            outputTokens,
            totalTokens: usageObj.totalTokens,
            costUsd: cost.totalUsd,
          },
        };
      } catch (error: unknown) {
        if (request.signal.aborted) {
          throw abortError(request.nodeId);
        }
        if (error instanceof Error) {
          const code =
            typeof (error as { readonly code?: unknown }).code === "string"
              ? (error as unknown as { readonly code: string }).code
              : "NODE_FAILED";
          throw workflowError(
            code === "ABORTED"
              ? "CANCELLED"
              : code === "PROVIDER_TIMEOUT"
                ? "TIMEOUT"
                : code === "PROVIDER_NETWORK_OFFLINE" ||
                    code === "PROVIDER_RATE_LIMITED" ||
                    code === "PROVIDER_ERROR" ||
                    code === "PROVIDER_TIMEOUT"
                  ? "NODE_FAILED"
                  : "NODE_FAILED",
            redact(error.message),
            request.nodeId,
          );
        }
        throw workflowError(
          "NODE_FAILED",
          "LLM workflow node execution failed.",
          request.nodeId,
        );
      }
    },

    async queryQcce(request: WorkflowNodeHostSearchRequest) {
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      const vault = await getVault();
      const paths = resolveVaultStoragePaths(vault.manifest.id, env);
      if (!existsSync(paths.databaseFile)) {
        throw workflowError(
          "INVALID_STATE",
          `Vault database is not initialized for "${vault.manifest.id}".`,
          request.nodeId,
        );
      }
      let database: Awaited<ReturnType<typeof openVaultDatabase>> | undefined;
      let ledger: Awaited<ReturnType<typeof openKvcsVaultLedger>> | undefined;
      try {
        database = await openVaultDatabase({
          filename: paths.databaseFile,
          readonly: true,
        });
        ledger = await openKvcsVaultLedger({
          repoId: vault.manifest.id,
          database,
        });
        const result = runKvcsQcceQuery({
          ledger,
          database,
          question: request.query,
          maxCards: request.limit ?? 5,
        });
        return {
          output: result.cards.slice(0, request.limit ?? 5).map((card) => ({
            assertionId: redact(card.assertionId),
            docId: redact(card.docId),
            title: redact(card.docId),
            path: redact(card.docId),
            excerpt: redact(card.quote),
            quoteSha256: card.quoteSha256,
            charStart: card.charStart,
            charEnd: card.charEnd,
          })) as unknown as WorkflowJsonValue,
        };
      } finally {
        try {
          ledger?.close();
        } finally {
          database?.close();
        }
      }
    },

    async searchVault(request: WorkflowNodeHostSearchRequest) {
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      const vault = await getVault();
      const { vaultBaseDir } = resolveRoots(vault, env);
      const limit = Math.min(Math.max(1, request.limit ?? 5), 50);
      const grep = grepVaultSources({
        manifest: vault.manifest,
        pattern: request.query,
        mode: "literal",
        caseSensitive: false,
        maxMatches: limit,
        env,
        vaultBaseDir,
      });
      const matches = grep.matches.slice(0, limit).map((match) => ({
        sourceRefId: match.sourceRefId,
        relativePath: match.relativePath,
        title: match.relativePath.split("/").pop() ?? match.relativePath,
        path: match.relativePath,
        excerpt: redact(match.lineText),
        line: match.line,
        column: match.column,
      }));
      return {
        output: matches as unknown as WorkflowJsonValue,
      };
    },

    async readNote(request: WorkflowNodeHostVaultNoteRequest) {
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      const vault = await getVault();
      const { roots } = resolveRoots(vault, env);
      try {
        const target = resolveReadNote(roots, request.path);
        const stat = statSync(target.canonicalPath);
        const maxBytes = options.maxNoteReadBytes ?? MAX_NOTE_BYTES;
        if (stat.size > maxBytes) {
          throw workflowError(
            "LIMIT_EXCEEDED",
            `Vault note "${request.path}" exceeds ${maxBytes} bytes.`,
            request.nodeId,
          );
        }
        const content = readFileSync(target.canonicalPath, "utf8");
        return {
          output: {
            path: target.relativePosixPath,
            sourceRefId: target.root.source.id,
            content: redact(content),
          },
        };
      } catch (error: unknown) {
        if (
          error instanceof Error &&
          (error as { readonly code?: unknown }).code !== undefined
        ) {
          if ((error as { readonly nodeId?: string }).nodeId === "") {
            (error as { nodeId?: string }).nodeId = request.nodeId;
          }
          throw error;
        }
        throw workflowError(
          "INVALID_INPUT",
          redact(error instanceof Error ? error.message : String(error)),
          request.nodeId,
        );
      }
    },

    async writeNote(request: WorkflowNodeHostVaultNoteRequest) {
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      const vault = await getVault();
      const { vaultBaseDir, roots } = resolveRoots(vault, env);
      const content = request.content ?? "";
      try {
        const target = resolveWriteNote(
          vault,
          vaultBaseDir,
          env,
          roots,
          request.path,
        );
        mkdirSync(dirname(target.canonicalPath), { recursive: true });
        const tempPath = join(
          dirname(target.canonicalPath),
          `.${target.canonicalPath.split(sep).pop()}.${process.pid}.${Date.now().toString(36)}.tmp`,
        );
        try {
          writeFileSync(tempPath, content, { encoding: "utf8", mode: 0o644 });
          renameSync(tempPath, target.canonicalPath);
        } catch (error: unknown) {
          try {
            rmSync(tempPath, { force: true });
          } catch {
            // Best-effort temp cleanup.
          }
          throw error;
        }
        return {
          output: {
            ok: true,
            path: target.relativePosixPath,
            sourceRefId: target.root.source.id,
            byteLength: Buffer.byteLength(content, "utf8"),
          },
        };
      } catch (error: unknown) {
        if (
          error instanceof Error &&
          (error as { readonly code?: unknown }).code !== undefined
        ) {
          if ((error as { readonly nodeId?: string }).nodeId === "") {
            (error as { nodeId?: string }).nodeId = request.nodeId;
          }
          throw error;
        }
        throw workflowError(
          "INVALID_INPUT",
          redact(error instanceof Error ? error.message : String(error)),
          request.nodeId,
        );
      }
    },

    async addCanvasEvidence(request: WorkflowNodeHostCanvasEvidenceRequest) {
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      const vault = await getVault();
      const { vaultBaseDir } = resolveRoots(vault, env);
      try {
        const store = createVaultCanvasAgentStore({
          manifest: vault.manifest,
          vaultDir: vaultBaseDir,
          env,
        });
        const resolved = await store.resolveTarget(
          { canvasPath: request.canvasPath },
          { write: true },
        );
        const reference = {
          sourceRefId: resolved.sourceRefId,
          path: request.sourcePath ?? resolved.relativePath,
        };
        const execution = await executeCanvasAgentTool(
          "canvas_from_evidence",
          {
            canvasPath: request.canvasPath,
            items: [
              {
                title: request.title,
                text: request.text,
                ...(request.citation !== undefined
                  ? { citation: request.citation }
                  : {}),
                reference,
              },
            ],
          },
          {
            document: resolved.document,
            canvas: {
              sourceRefId: resolved.sourceRefId,
              relativePath: resolved.relativePath,
              documentId: resolved.document.id,
              sha256: resolved.sha256,
            },
            locale: options.locale ?? "en",
          },
        );
        if (execution.nextDocument === undefined) {
          throw workflowError(
            "NODE_FAILED",
            "Canvas evidence command did not produce an updated document.",
            request.nodeId,
          );
        }
        const receipt = await store.persist(
          { ...resolved, document: execution.nextDocument },
          execution.nextDocument,
        );
        return {
          output: {
            ok: true,
            canvasPath: receipt.relativePath,
            sourceRefId: receipt.sourceRefId,
            sha256: receipt.sha256,
            addedNodeIds: Array.isArray(execution.result.data.addedNodeIds)
              ? execution.result.data.addedNodeIds
              : [],
          },
        };
      } catch (error: unknown) {
        if (
          error instanceof Error &&
          (error as { readonly code?: unknown }).code !== undefined
        ) {
          if ((error as { readonly nodeId?: string }).nodeId === "") {
            (error as { nodeId?: string }).nodeId = request.nodeId;
          }
          throw error;
        }
        throw workflowError(
          "NODE_FAILED",
          redact(error instanceof Error ? error.message : String(error)),
          request.nodeId,
        );
      }
    },

    async generateCanvasNodes(request: WorkflowNodeHostCanvasGenerateRequest) {
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      const vault = await getVault();
      const { vaultBaseDir } = resolveRoots(vault, env);
      try {
        const store = createVaultCanvasAgentStore({
          manifest: vault.manifest,
          vaultDir: vaultBaseDir,
          env,
        });
        const resolved = await store.resolveTarget(
          { canvasPath: request.canvasPath },
          {
            write: true,
            ...(request.expectedSha256 !== undefined
              ? { expectedSha256: request.expectedSha256 }
              : {}),
          },
        );
        const node = resolved.document.nodes.find(
          (item) => item.id === request.sourceNodeId,
        );
        if (node === undefined) {
          throw workflowError(
            "INVALID_INPUT",
            `Generator node "${request.sourceNodeId}" does not exist in "${request.canvasPath}".`,
            request.nodeId,
          );
        }
        if (node.type !== "generator") {
          throw workflowError(
            "INVALID_INPUT",
            `Node "${request.sourceNodeId}" is not a built-in generator node.`,
            request.nodeId,
          );
        }
        const data = node.data as unknown as CanvasGeneratorData;
        if (data.engine !== "dsl" && data.engine !== "plugin") {
          throw workflowError(
            "INVALID_INPUT",
            `Generator node "${request.sourceNodeId}" has an unsupported engine.`,
            request.nodeId,
          );
        }
        let pluginOutput: unknown;
        if (data.engine === "plugin") {
          if (
            typeof data.pluginId !== "string" ||
            typeof data.nodeType !== "string" ||
            typeof data.typeVersion !== "number" ||
            !Number.isInteger(data.typeVersion) ||
            data.typeVersion < 1
          ) {
            throw workflowError(
              "INVALID_INPUT",
              `Plugin generator node "${request.sourceNodeId}" is missing pluginId, nodeType or typeVersion.`,
              request.nodeId,
            );
          }
          const bridge = getPluginMotionBridge();
          if (bridge === undefined) {
            throw workflowError(
              "CAPABILITY_DENIED",
              "Plugin motion host is not configured for workflow runtime.",
              request.nodeId,
            );
          }
          const timeline = resolved.document.timeline;
          const fps = timeline?.fps ?? 30;
          const durationMs = timeline?.durationMs ?? 0;
          const requestedTime = request.timeMs;
          const timeMs =
            typeof requestedTime === "number" && Number.isFinite(requestedTime)
              ? Math.min(durationMs, Math.max(0, requestedTime))
              : 0;
          const frame = Math.floor((timeMs * fps) / 1000 + 1e-9);
          const rawSeed =
            typeof data.seed === "number" && Number.isFinite(data.seed)
              ? data.seed
              : 1;
          const seed = Math.max(
            0,
            Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(rawSeed)),
          );
          const approvedCapabilities =
            options.getPluginMotionApprovedCapabilities?.(request) ?? [];
          let response: unknown;
          try {
            response = await withAbort(
              Promise.resolve(
                bridge.execute({
                  pluginId: data.pluginId,
                  nodeType: data.nodeType,
                  typeVersion: data.typeVersion,
                  mode: "generator",
                  nodeId: request.sourceNodeId,
                  timeMs,
                  frame,
                  fps,
                  durationMs,
                  seed,
                  config: data.config ?? {},
                  signal: request.signal,
                  vaultId: vault.manifest.id,
                  sourceRefId: resolved.sourceRefId,
                  approvedCapabilities,
                }),
              ),
              request.signal,
              request.nodeId,
            );
          } catch (error: unknown) {
            throw toHostError(error, request.nodeId);
          }
          if (request.signal.aborted) {
            throw abortError(request.nodeId);
          }
          const record =
            typeof response === "object" &&
            response !== null &&
            !Array.isArray(response)
              ? (response as Record<string, unknown>)
              : {};
          pluginOutput = record.output;
        }
        const run = runCanvasGeneratorNode(
          resolved.document,
          request.sourceNodeId,
          {
            ...(request.timeMs !== undefined ? { timeMs: request.timeMs } : {}),
            ...(data.engine === "plugin" ? { pluginOutput } : {}),
          },
        );
        if (
          !run.ok ||
          run.command === undefined ||
          run.command.type !== "generator/bake"
        ) {
          const diagnostics = run.execution.diagnostics;
          const first = diagnostics[0];
          const code: WorkflowErrorCode = diagnostics.some(
            (item) => item.code === "LIMIT_EXCEEDED",
          )
            ? "LIMIT_EXCEEDED"
            : first?.code === "PLUGIN_OUTPUT_MISSING"
              ? "INVALID_OUTPUT"
              : "INVALID_INPUT";
          throw workflowError(
            code,
            `Canvas generator "${request.sourceNodeId}" failed: ${
              first !== undefined
                ? `${first.code}: ${first.message}`
                : "execution failed"
            }`,
            request.nodeId,
          );
        }
        const command = run.command;
        const nextDocument = applyCanvasCommand(resolved.document, command);
        const receipt = await store.persist(
          { ...resolved, document: nextDocument },
          nextDocument,
          request.expectedSha256 ?? resolved.sha256,
        );
        const warnings: string[] = [];
        if (
          request.timeMs !== undefined &&
          request.timeMs > run.execution.timeMs + 1e-9
        ) {
          warnings.push(`Bake time was clamped to ${run.execution.timeMs} ms.`);
        }
        return {
          output: {
            ok: true,
            canvasPath: receipt.relativePath,
            sourceRefId: receipt.sourceRefId,
            sha256: receipt.sha256,
            generatorNodeId: request.sourceNodeId,
            addedNodes: command.output.nodes.length,
            addedEdges: command.output.edges.length,
            addedStrokes: command.output.strokes.length,
            addedTracks: command.output.tracks.length,
            warnings,
          },
        };
      } catch (error: unknown) {
        throw toHostError(error, request.nodeId);
      }
    },

    async renderCanvasMotion(request: WorkflowNodeHostCanvasRenderRequest) {
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      if (request.format !== "svg" && request.format !== "animated-svg") {
        throw workflowError(
          "INVALID_INPUT",
          'Canvas motion render format must be "svg" or "animated-svg".',
          request.nodeId,
        );
      }
      const vault = await getVault();
      const { vaultBaseDir } = resolveRoots(vault, env);
      try {
        const store = createVaultCanvasAgentStore({
          manifest: vault.manifest,
          vaultDir: vaultBaseDir,
          env,
        });
        const resolved = await store.resolveTarget(
          { canvasPath: request.canvasPath },
          {},
        );
        const result = await exportCanvasDocument(resolved.document, {
          format: request.format,
          ...(request.timeMs !== undefined ? { timeMs: request.timeMs } : {}),
          ...(request.frameRate !== undefined
            ? { frameRate: request.frameRate }
            : {}),
          ...(request.durationMs !== undefined
            ? { durationMs: request.durationMs }
            : {}),
          ...(request.theme !== undefined ? { theme: request.theme } : {}),
        });
        if (request.signal.aborted) {
          throw abortError(request.nodeId);
        }
        return {
          output: {
            format: result.format,
            mimeType: result.mimeType,
            byteLength: result.byteLength,
            content: result.content,
            warnings: result.warnings.map((warning) => redact(warning)),
          },
        };
      } catch (error: unknown) {
        throw toHostError(error, request.nodeId);
      }
    },

    async callMcpTool(request: WorkflowNodeHostToolRequest) {
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      if (options.callMcpTool === undefined) {
        throw workflowError(
          "CAPABILITY_DENIED",
          "MCP tool execution is not configured for workflow runtime.",
          request.nodeId,
        );
      }
      const vault = await getVault();
      try {
        const output = await withAbort(
          options.callMcpTool({
            ...(request.server !== undefined ? { server: request.server } : {}),
            tool: request.tool,
            args: request.args,
            signal: request.signal,
            vaultId: vault.manifest.id,
            runId: request.runId,
            nodeId: request.nodeId,
          }),
          request.signal,
          request.nodeId,
        );
        return {
          output: (output ?? null) as WorkflowJsonValue,
        };
      } catch (error: unknown) {
        if (
          error instanceof Error &&
          (error as { readonly code?: unknown }).code !== undefined
        ) {
          if ((error as { readonly nodeId?: string }).nodeId === "") {
            (error as { nodeId?: string }).nodeId = request.nodeId;
          }
          throw error;
        }
        throw workflowError(
          "NODE_FAILED",
          redact(error instanceof Error ? error.message : String(error)),
          request.nodeId,
        );
      }
    },

    async callPluginTool(request: WorkflowNodeHostToolRequest) {
      if (request.signal.aborted) {
        throw abortError(request.nodeId);
      }
      if (options.pluginManager === undefined) {
        throw workflowError(
          "CAPABILITY_DENIED",
          "Plugin host is not configured for workflow runtime.",
          request.nodeId,
        );
      }
      const pluginId = request.pluginId ?? "";
      const vault = await getVault();
      try {
        const approvedCapabilities =
          options.getPluginApprovedCapabilities?.(request) ?? [];
        const output = await withAbort(
          options.pluginManager.invokePluginTool(
            pluginId,
            request.tool,
            request.args as unknown as Record<string, unknown>,
            {
              vaultId: vault.manifest.id,
              approvedCapabilities,
              ...(typeof request.config.sessionId === "string"
                ? { sessionId: request.config.sessionId }
                : {}),
            },
          ),
          request.signal,
          request.nodeId,
        );
        return {
          output: (output ?? null) as WorkflowJsonValue,
        };
      } catch (error: unknown) {
        if (
          error instanceof Error &&
          (error as { readonly code?: unknown }).code !== undefined
        ) {
          if ((error as { readonly nodeId?: string }).nodeId === "") {
            (error as { nodeId?: string }).nodeId = request.nodeId;
          }
          throw error;
        }
        throw workflowError(
          "NODE_FAILED",
          redact(error instanceof Error ? error.message : String(error)),
          request.nodeId,
        );
      }
    },
  };
  return host;
}
