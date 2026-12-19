import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import {
  computeManifestSha256,
  DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES,
  evaluateCapabilityAccess,
  extractAndStripThinkingBlocks,
  getSourceRefAccess,
  MAX_CONTEXT_REF_BYTES,
  resolveHarnessStoragePaths,
  resolveVaultStoragePaths,
  scrubContextTextK10,
  truncateUtf8OnCharBoundary,
  AgentRuntimeError,
  type AgentBudgetPolicy,
  type AgentProviderConfig,
  type AgentToolCall,
  type AgentToolDefinition,
  type AgentToolOperationKind,
  type CapabilityAccessDecision,
  type CapabilityGrantMode,
  type ContextRef,
  type DialogueEntry,
  type VaultManifest,
} from "@kveria/core";
import { isSafeRelativeVaultPath } from "@kveria/canvas/core";
import { PluginHostError } from "@kveria/plugin-host";
import {
  createEpisodicMemoryStore,
  createVaultBlobStore,
  openHarnessDatabase,
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileVault,
  redactContextSnapshotForTransport,
  resolveCanvasAgentContextPath,
  type CitedNoteSpan,
  type ContextSnapshotZonePreview,
  type EpisodicMemoryStore,
  type HarnessBillingMode,
  type HarnessDatabase,
  type HarnessTurnRecord,
  type ReconcileVaultResult,
  type ToolCallStatus,
  type VaultBlobStore,
} from "@kveria/storage";
import {
  BUILTIN_ACP_REGISTRY,
  createKveriaAcpClient,
  formatAcpPromptWithHandoff,
  mergeAcpRegistries,
  prepareRuntimeSwitchHandoff,
  resolveVaultScopedAcpCwd,
  validateAcpRegistryEntry,
  type AcpClientEvent,
  type AcpPermissionContext,
  type AcpRegistryEntry,
  type AcpTurnResult,
  type KveriaAcpClient,
  type RequestPermissionResponse,
} from "../acp/index.ts";
import {
  createBuiltInAgentRuntime,
  createPromptRevisionManager,
  PromptRevisionError,
  type AgentApprovalDecision,
  type AgentApprovalRequest,
  type AgentApprovalTrustBoundary,
  type AgentStreamEvent,
  type AgentTurnResult,
  type BuiltInAgentRuntime,
  type PromptRevisionManager,
} from "../agent/index.ts";
import type { SkillDescriptor } from "../skills/index.ts";
import {
  redactAgentRunnerStreamEvent,
  redactTextK10,
} from "./k10-redaction.ts";
import {
  AgentSessionRunnerError,
  type ActiveVaultDescriptor,
  type AgentCancelRunRequest,
  type AgentCancelRunResult,
  type AgentGetSessionHistoryRequest,
  type AgentGetSessionHistoryResult,
  type AgentListSessionsRequest,
  type AgentListSessionsResult,
  type AgentResolveApprovalRequest,
  type AgentResolveApprovalResult,
  type AgentRunnerErrorCode,
  type AgentRunnerEventSink,
  type AgentRunnerOperation,
  type AgentRunnerStreamEvent,
  type AgentSessionRunner,
  type AgentSessionRunnerOptions,
  type AgentSessionSummary,
  type AgentStartRunCanvasContext,
  type AgentStartRunRequest,
  type AgentStartRunResult,
  type ContextInspectPromptRevisionItem,
  type ContextInspectSessionRequest,
  type ContextInspectSessionResult,
  type ContextInspectSnapshotRefSummary,
  type ContextInspectSnapshotRequest,
  type ContextInspectSnapshotResult,
  type ContextInspectSnapshotToolCallSummary,
  type ContextRollbackRevisionRequest,
  type ContextRollbackRevisionResult,
} from "./types.ts";
import {
  buildCanvasAgentTools,
  type CanvasToolActiveContext,
} from "./canvas-tools.ts";
import { buildWorkflowAgentTools } from "@kveria/workflow";
import {
  buildVaultTools,
  collectTouchedWritableSourceIds,
  resolveVaultScopedRoots,
  retrieveVaultFallbackEvidence,
} from "./vault-tools.ts";

const AGENT_PLUGIN_ID = "kveria.desktop.agent";
const AGENT_CAPABILITIES: readonly string[] = [
  "vault:read",
  "vault:write",
  "prompt:propose",
  "process:spawn",
  "pty:spawn",
  "network:outbound",
  "llm:complete",
  "llm:embed",
  "ui:panel",
];
const BUILTIN_AGENT_TOOL_NAMES: ReadonlySet<string> = new Set([
  "vault_search",
  "vault_read_note",
  "vault_write_note",
  "propose_prompt_revision",
  "spawn_command",
  "external_fetch",
]);
const AGENT_MANIFEST_SHA256 = computeManifestSha256(
  JSON.stringify({
    id: AGENT_PLUGIN_ID,
    capabilities: AGENT_CAPABILITIES,
  }),
);
const DEFAULT_AGENT_BUDGET_POLICY: AgentBudgetPolicy = {
  confirmationThresholdUsd: 0.25,
  perTurnUsdCap: 2.0,
  perSessionUsdCap: 10.0,
  maxToolLoopSteps: 8,
  maxOutputTokens: 2048,
  dialogueBudgetBytes: 32 * 1024,
};
const DEFAULT_FROZEN_SYSTEM_RULES: readonly string[] = [
  "You are Kveria, a grounded local-first research assistant operating inside the active Vault.",
  "Always verify claims against Vault evidence and obey Option 3A capability approvals.",
  "Keep all tool outputs and diagnostics compliant with KVCS K-10 secret and path hygiene.",
];
const MAX_ACTIVE_RUNS = 16;

const DEFAULT_OPERATION_CHANNELS: Readonly<
  Record<AgentRunnerOperation, string>
> = {
  agentStartRun: "kveria:agent:startRun",
  agentResolveApproval: "kveria:agent:resolveApproval",
  agentListSessions: "kveria:agent:listSessions",
  agentGetSessionHistory: "kveria:agent:getSessionHistory",
  contextInspectSession: "kveria:context:inspectSession",
  contextInspectSnapshot: "kveria:context:inspectSnapshot",
  contextRollbackRevision: "kveria:context:rollbackRevision",
  harnessDatabase: "kveria:agent:harnessDatabase",
};

interface VaultHarnessResources {
  readonly vaultId: string;
  readonly harnessDb: HarnessDatabase;
  readonly episodic: EpisodicMemoryStore;
  readonly blobStore: VaultBlobStore;
  readonly revisionManager: PromptRevisionManager;
  disposed: boolean;
}

interface PendingApprovalEntry {
  readonly approvalId: string;
  readonly request: AgentApprovalRequest;
  readonly resolve: (decision: AgentApprovalDecision) => void;
  readonly reject: (error: Error) => void;
}

interface ActiveAgentRun {
  readonly runId: string;
  readonly vaultId: string;
  readonly sessionId: string;
  readonly abortController: AbortController;
  readonly startedAt: string;
  status: "running" | "awaiting_approval";
  userDbTurnId?: string;
  readonly pendingApprovals: Map<string, PendingApprovalEntry>;
  completionPromise: Promise<AgentTurnResult>;
}

interface CachedAcpSessionClient {
  readonly client: KveriaAcpClient;
  readonly adapterId: string;
  readonly cwd: string;
}

function parseMaxTurnNumberFromLineage(
  lineage: readonly HarnessTurnRecord[],
): number {
  let maxTurn = 0;
  for (const row of lineage) {
    const match = /:turn-(\d+)-/.exec(row.id);
    if (match?.[1] !== undefined) {
      const parsed = Number(match[1]);
      if (Number.isInteger(parsed) && parsed > maxTurn) {
        maxTurn = parsed;
      }
    }
  }
  return Math.max(maxTurn, lineage.length);
}

function resolveNextTurnCounter(
  harnessDb: HarnessDatabase,
  sessionId: string,
  lineage: readonly HarnessTurnRecord[],
): number {
  let counter = parseMaxTurnNumberFromLineage(lineage);
  while (
    harnessDb.getTurn(`${sessionId}:turn-${counter + 1}-user`) !== undefined
  ) {
    counter += 1;
  }
  return counter;
}

function lineageToInitialDialogue(
  lineage: readonly HarnessTurnRecord[],
): DialogueEntry[] {
  return lineage.map((turn) => ({
    id: turn.id,
    role: turn.role === "system" ? "user" : turn.role,
    content: turn.contentPreview,
    ...(turn.contentBlobSha256 !== null
      ? { blobSha256: turn.contentBlobSha256 }
      : {}),
    byteLength: turn.contentByteLength,
    touchedPaths: turn.touchedPaths,
    producedCommits: turn.producedCommits,
  }));
}

function parseStoredHeadTruncationRef(refJson: string): ContextRef | undefined {
  try {
    const parsed: unknown = JSON.parse(refJson);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { kind?: unknown }).kind === "head-truncation" &&
      typeof (parsed as { spanSha256?: unknown }).spanSha256 === "string"
    ) {
      return parsed as ContextRef;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function hydrateLineageWithHeadTruncation(
  harnessDb: HarnessDatabase,
  sessionId: string,
  lineage: readonly HarnessTurnRecord[],
): {
  readonly dialogue: DialogueEntry[];
  readonly contextRef?: ContextRef;
} {
  if (lineage.length === 0) {
    return { dialogue: [] };
  }
  const lineageIds = new Set(lineage.map((turn) => turn.id));
  const refs = harnessDb.listContextRefs(sessionId);
  for (let i = refs.length - 1; i >= 0; i -= 1) {
    const refRow = refs[i];
    if (
      refRow === undefined ||
      refRow.kind !== "head-truncation" ||
      !lineageIds.has(refRow.turnId)
    ) {
      continue;
    }
    const parsed = parseStoredHeadTruncationRef(refRow.refJson);
    if (parsed === undefined) {
      continue;
    }
    const dropEndIdx = lineage.findIndex(
      (turn) => turn.id === parsed.span.toEntryId,
    );
    const surviving = dropEndIdx >= 0 ? lineage.slice(dropEndIdx + 1) : lineage;
    return {
      dialogue: lineageToInitialDialogue(surviving),
      contextRef: parsed,
    };
  }
  return { dialogue: lineageToInitialDialogue(lineage) };
}

function areProviderConfigsEqual(
  a: AgentProviderConfig,
  b: AgentProviderConfig,
): boolean {
  if (
    a.id !== b.id ||
    a.kind !== b.kind ||
    a.baseUrl !== b.baseUrl ||
    a.model !== b.model ||
    a.credentialKeyRef !== b.credentialKeyRef ||
    a.apiKeyHeader !== b.apiKeyHeader ||
    a.timeoutMs !== b.timeoutMs ||
    a.pluginId !== b.pluginId ||
    a.pluginProviderId !== b.pluginProviderId
  ) {
    return false;
  }
  if (
    a.featureFlags.toolCalling !== b.featureFlags.toolCalling ||
    a.featureFlags.structuredJson !== b.featureFlags.structuredJson ||
    a.featureFlags.vision !== b.featureFlags.vision ||
    a.featureFlags.prefixCacheHint !== b.featureFlags.prefixCacheHint
  ) {
    return false;
  }
  if ((a.pricing === undefined) !== (b.pricing === undefined)) {
    return false;
  }
  if (a.pricing !== undefined && b.pricing !== undefined) {
    if (
      a.pricing.inputUsdPerMillion !== b.pricing.inputUsdPerMillion ||
      a.pricing.outputUsdPerMillion !== b.pricing.outputUsdPerMillion ||
      a.pricing.cachedInputUsdPerMillion !==
        b.pricing.cachedInputUsdPerMillion ||
      a.pricing.cacheWriteInputUsdPerMillion !==
        b.pricing.cacheWriteInputUsdPerMillion
    ) {
      return false;
    }
  }
  if ((a.credentials === undefined) !== (b.credentials === undefined)) {
    return false;
  }
  if (a.credentials !== undefined && b.credentials !== undefined) {
    if (
      a.credentials.keyRef !== b.credentials.keyRef ||
      a.credentials.profileId !== b.credentials.profileId ||
      a.credentials.headerName !== b.credentials.headerName
    ) {
      return false;
    }
  }
  return true;
}

function extractErrorCodeFromPreview(outputPreview: string): string {
  try {
    const parsed: unknown = JSON.parse(outputPreview);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as { readonly error?: unknown }).error === "string"
    ) {
      return (parsed as { readonly error: string }).error;
    }
  } catch {
    // Non-JSON preview; fall back to generic error code.
  }
  return "TOOL_EXECUTION_FAILED";
}

function mapToolStatusToEpisodic(
  status: "ok" | "error" | "denied",
): ToolCallStatus {
  switch (status) {
    case "ok":
      return "success";
    case "error":
      return "error";
    case "denied":
      return "denied";
  }
}

function mapAcpToolStatusToEpisodic(
  status: string | null | undefined,
): ToolCallStatus {
  switch ((status ?? "").toLowerCase()) {
    case "completed":
    case "success":
    case "ok":
      return "success";
    case "failed":
    case "error":
      return "error";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "denied":
      return "denied";
    case "timeout":
      return "timeout";
    case "in_progress":
    case "running":
      return "running";
    default:
      return "pending";
  }
}

function mapAcpToolStatusToStream(
  status: string | null | undefined,
): "ok" | "error" | "denied" {
  switch ((status ?? "").toLowerCase()) {
    case "denied":
      return "denied";
    case "failed":
    case "error":
    case "cancelled":
    case "canceled":
    case "timeout":
      return "error";
    default:
      return "ok";
  }
}

function resolveAcpBillingMode(turn: AcpTurnResult): HarnessBillingMode {
  if (turn.quotaSummary.mode === "local-free") {
    return "local-free";
  }
  if (turn.quotaSummary.mode === "intranet-free") {
    return "intranet-free";
  }
  const quota = turn.quotaSummary;
  const hasReportedUsage =
    quota.agentReportedUsedTokens !== undefined ||
    quota.agentReportedCachedTokens !== undefined ||
    quota.agentReportedInputTokens !== undefined ||
    quota.agentReportedOutputTokens !== undefined ||
    quota.agentReportedCostUsd !== undefined;
  return hasReportedUsage ? "acp-reported" : "subscription";
}

function deriveApprovalTrustBoundary(
  approvalReq: AgentApprovalRequest,
): AgentApprovalTrustBoundary {
  if (approvalReq.trustBoundary !== undefined) {
    return approvalReq.trustBoundary;
  }
  const toolName = (approvalReq.toolName ?? "").toLowerCase();
  const capability = approvalReq.capability.toLowerCase();
  if (
    toolName.includes("kveria-local-mcp") ||
    toolName.startsWith("kvcs_") ||
    toolName.startsWith("vault_") ||
    capability.startsWith("vault:") ||
    capability.startsWith("prompt:")
  ) {
    return "vault-confined-mcp";
  }
  return "external-agent-host-access";
}

function deriveAcpPermissionTrustBoundary(
  context: AcpPermissionContext,
): AgentApprovalTrustBoundary {
  const toolName = (
    context.toolCallName ??
    context.toolCallTitle ??
    ""
  ).toLowerCase();
  if (
    context.category === "mcp-tool" ||
    toolName.includes("kveria-local-mcp") ||
    toolName.startsWith("kvcs_") ||
    toolName.startsWith("vault_")
  ) {
    return "vault-confined-mcp";
  }
  return "external-agent-host-access";
}

function selectAcpPermissionOption(
  context: AcpPermissionContext,
  allow: boolean,
): RequestPermissionResponse {
  const options = context.request.options;
  if (!allow) {
    const rejectOpt = options.find(
      (opt) => opt.kind === "reject_once" || opt.kind === "reject_always",
    );
    if (rejectOpt !== undefined) {
      return {
        outcome: { outcome: "selected", optionId: rejectOpt.optionId },
      };
    }
    return { outcome: { outcome: "cancelled" } };
  }
  const allowOpt = options.find(
    (opt) => opt.kind === "allow_once" || opt.kind === "allow_always",
  );
  if (allowOpt === undefined) {
    return { outcome: { outcome: "cancelled" } };
  }
  return {
    outcome: { outcome: "selected", optionId: allowOpt.optionId },
  };
}

/**
 * Instantiates the shared Core Session Runner backed by per-Vault
 * `harness.sqlite` (`HarnessDatabase`, `EpisodicMemoryStore`, and
 * `VaultBlobStore`), Option 3A capability lattice gating, and K-10 redaction.
 *
 * Shared directly by Electron Main and `@kveria/cli` (`kveria ask` / `kveria chat`).
 *
 * Time Complexity: O(1) run dispatch; O(H) session history lookup over H turns.
 * Space Complexity: O(R + S) for R active runs and S cached session runtimes.
 *
 * @param options Environment, Vault resolver, capability policy, and transport overrides.
 * @returns Stateful `AgentSessionRunner` controller.
 */
export function createAgentSessionRunner(
  options: AgentSessionRunnerOptions = {},
): AgentSessionRunner {
  const env = options.env ?? process.env;
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const knownSecrets = options.knownSecrets ?? [];
  const budgetPolicy = options.budgetPolicy ?? DEFAULT_AGENT_BUDGET_POLICY;
  const frozenSystemRules =
    options.frozenSystemRules ?? DEFAULT_FROZEN_SYSTEM_RULES;
  const evaluateCapability =
    options.capabilityPolicy?.capabilityEvaluator ?? evaluateCapabilityAccess;

  const resolveChannel = (op: AgentRunnerOperation): string =>
    options.operationChannels?.[op] ?? DEFAULT_OPERATION_CHANNELS[op];

  const createRunnerError = (
    code: AgentRunnerErrorCode,
    rawMessage: string,
    channel?: string,
  ): Error => {
    const safeMessage = redactTextK10(rawMessage, knownSecrets);
    if (options.createError !== undefined) {
      return options.createError(code, safeMessage, channel);
    }
    return new AgentSessionRunnerError(code, safeMessage, channel);
  };

  const vaultResources = new Map<string, VaultHarnessResources>();
  const disposingVaults = new Map<string, Promise<void>>();
  const sessionRuntimes = new Map<string, BuiltInAgentRuntime>();
  const acpSessionClients = new Map<string, CachedAcpSessionClient>();
  const sessionAllowedCapabilities = new Map<string, Set<string>>();
  const activeRuns = new Map<string, ActiveAgentRun>();
  const sinks = new Set<AgentRunnerEventSink>();

  const emitEvent = (event: AgentRunnerStreamEvent): void => {
    const safeEvent = redactAgentRunnerStreamEvent(event, knownSecrets);
    for (const sink of sinks) {
      try {
        sink(safeEvent);
      } catch {
        // Isolate subscriber failures from session persistence.
      }
    }
  };

  const resolveActiveVaultOrThrow = (
    requestedVaultId: string | undefined,
    channel: string,
  ): ActiveVaultDescriptor => {
    const active = options.getActiveVault?.() ?? null;
    if (active === null) {
      throw createRunnerError(
        "VAULT_SCOPE_VIOLATION",
        "No active Vault is open for agent execution.",
        channel,
      );
    }
    if (
      requestedVaultId !== undefined &&
      requestedVaultId !== active.manifest.id
    ) {
      throw createRunnerError(
        "VAULT_SCOPE_VIOLATION",
        `Requested Vault "${requestedVaultId}" violates active Vault scope "${active.manifest.id}".`,
        channel,
      );
    }
    return active;
  };

  const getOrOpenVaultResources = async (
    vaultId: string,
  ): Promise<VaultHarnessResources> => {
    const pendingDrain = disposingVaults.get(vaultId);
    if (pendingDrain !== undefined) {
      await pendingDrain;
    }
    const existing = vaultResources.get(vaultId);
    if (existing !== undefined && !existing.disposed) {
      return existing;
    }
    const storagePaths = resolveHarnessStoragePaths(vaultId, env);
    const harnessDb = options.harnessDatabaseFactory
      ? await options.harnessDatabaseFactory(
          vaultId,
          storagePaths.harnessDatabaseFile,
        )
      : await openHarnessDatabase({
          filename: storagePaths.harnessDatabaseFile,
          nowIso,
        });
    const episodic = createEpisodicMemoryStore(harnessDb, {
      redactOnWrite: true,
      redactOnQuery: true,
      redaction: {
        redactSecrets: true,
        redactPaths: true,
        knownSecrets,
      },
      nowIso,
    });
    const blobStore = createVaultBlobStore({
      blobsDir: storagePaths.blobsDir,
    });
    const revisionManager = createPromptRevisionManager({
      harnessDatabase: harnessDb,
      vaultId,
      nowIso,
    });

    const handle: VaultHarnessResources = {
      vaultId,
      harnessDb,
      episodic,
      blobStore,
      revisionManager,
      disposed: false,
    };
    vaultResources.set(vaultId, handle);
    return handle;
  };

  const getSessionCapabilities = (
    vaultId: string,
    sessionId: string,
  ): Set<string> => {
    const key = `${vaultId}:${sessionId}`;
    let set = sessionAllowedCapabilities.get(key);
    if (set === undefined) {
      set = new Set<string>();
      sessionAllowedCapabilities.set(key, set);
    }
    return set;
  };

  const isAirGapped = (): boolean => {
    const profile = options.getActiveProfile?.();
    return profile?.airGapped === true;
  };

  const resolveCapabilityGrantMode = (
    capability: string,
    sessionCaps: ReadonlySet<string>,
  ): CapabilityGrantMode => {
    if (capability === "network:outbound" && isAirGapped()) {
      return "deny";
    }
    if (sessionCaps.has(capability)) {
      return "allow";
    }
    const policy = options.capabilityPolicy;
    switch (capability) {
      case "vault:read":
        return policy?.vaultRead ?? "allow";
      case "vault:write":
        return policy?.vaultWrite ?? "prompt";
      case "prompt:propose":
        return policy?.promptPropose ?? "prompt";
      case "process:spawn":
      case "pty:spawn":
        return policy?.processSpawn ?? "prompt";
      case "network:outbound":
        return policy?.networkOutbound ?? "prompt";
      case "llm:complete":
      case "llm:embed":
      case "ui:panel":
        return "allow";
      default:
        return "deny";
    }
  };

  const checkLatticeCapability = (
    vaultId: string,
    capability: string,
    sessionCaps: ReadonlySet<string>,
  ): CapabilityAccessDecision => {
    const policy = options.capabilityPolicy;
    const grantMode = resolveCapabilityGrantMode(capability, sessionCaps);
    return evaluateCapability({
      pluginId: AGENT_PLUGIN_ID,
      capability,
      manifestCapabilities: AGENT_CAPABILITIES,
      expectedManifestSha256: AGENT_MANIFEST_SHA256,
      actualManifestSha256: AGENT_MANIFEST_SHA256,
      globalPluginsEnabled: policy?.globalAgentEnabled ?? true,
      profileGrantMode: grantMode,
      ...(policy?.allowedVaultIds !== undefined
        ? { allowedVaultIds: policy.allowedVaultIds }
        : {}),
      activeVaultId: vaultId,
      runtimeSandboxPassed: policy?.runtimeSandboxPassed ?? true,
    });
  };

  const getOrCreateSessionRuntime = (
    vaultId: string,
    sessionId: string,
    provider: AgentProviderConfig,
    resources: VaultHarnessResources,
    sessionCaps: ReadonlySet<string>,
    explicitContextRef?: ContextRef,
  ): BuiltInAgentRuntime => {
    const cacheKey = `${vaultId}:${sessionId}`;
    const existing = sessionRuntimes.get(cacheKey);
    if (
      existing !== undefined &&
      explicitContextRef === undefined &&
      areProviderConfigsEqual(existing.provider, provider)
    ) {
      return existing;
    }

    const lineage = resources.harnessDb.getSessionLineage(sessionId);
    const hydrated =
      explicitContextRef !== undefined
        ? {
            dialogue: lineageToInitialDialogue(lineage),
            contextRef: explicitContextRef,
          }
        : hydrateLineageWithHeadTruncation(
            resources.harnessDb,
            sessionId,
            lineage,
          );

    const runtime = createBuiltInAgentRuntime({
      provider,
      budgetPolicy,
      frozenSystemRules,
      promptRevisionManager: resources.revisionManager,
      harnessDatabase: resources.harnessDb,
      blobStore: resources.blobStore,
      skillCatalog: options.skillCatalog,
      sessionId,
      vaultId,
      fetchFn: options.fetchFn,
      hostScopedFetch: options.hostScopedFetch,
      retrieveFallbackEvidence: (question) =>
        retrieveVaultFallbackEvidence(
          vaultId,
          question,
          env,
          nowIso,
          knownSecrets,
        ),
      nowIso,
      initialDialogue: hydrated.dialogue,
      ...(hydrated.contextRef !== undefined
        ? { initialContextRef: hydrated.contextRef }
        : {}),
      initialTurnCounter: resolveNextTurnCounter(
        resources.harnessDb,
        sessionId,
        lineage,
      ),
      initialApprovedCapabilities: [...sessionCaps],
      redactPersistedText: (text) => redactTextK10(text, knownSecrets),
      persistUserTurnEarly: true,
      ...(options.pluginManager !== undefined
        ? {
            invokePluginProvider: async (input) => {
              const pluginId = input.provider.pluginId;
              const pluginProviderId = input.provider.pluginProviderId;
              if (pluginId === undefined || pluginProviderId === undefined) {
                throw new AgentRuntimeError(
                  "INVALID_CONFIG",
                  `Provider "${input.provider.id}" is missing pluginId or pluginProviderId.`,
                );
              }
              try {
                const res = await options.pluginManager!.invokeLlmProvider(
                  pluginId,
                  pluginProviderId,
                  {
                    modelId: input.provider.model,
                    messages: input.messages.map((m) => ({
                      role: m.role,
                      content: m.content ?? "",
                    })),
                    ...(input.temperature !== undefined
                      ? { temperature: input.temperature }
                      : {}),
                    ...(input.maxOutputTokens !== undefined
                      ? { maxTokens: input.maxOutputTokens }
                      : {}),
                    ...(input.tools !== undefined
                      ? {
                          tools: input.tools.map((t) => ({
                            name: t.name,
                            description: t.description,
                            parametersSchema: t.parametersSchema,
                          })),
                        }
                      : {}),
                    ...(input.stream !== undefined
                      ? { stream: input.stream }
                      : {}),
                    vaultId,
                  },
                );
                let streamedDeltas = false;
                if (
                  res.chunks !== undefined &&
                  res.chunks.length > 0 &&
                  input.onTextDelta !== undefined
                ) {
                  streamedDeltas = true;
                  for (const chunk of res.chunks) {
                    if (input.signal?.aborted) {
                      throw new DOMException(
                        "The operation was aborted.",
                        "AbortError",
                      );
                    }
                    await input.onTextDelta(chunk);
                  }
                }
                const toolCalls: AgentToolCall[] = (res.toolCalls ?? []).map(
                  (tc) => {
                    let parsedArguments: Record<string, unknown> | undefined;
                    try {
                      const parsed: unknown = JSON.parse(tc.argumentsJson);
                      if (
                        typeof parsed === "object" &&
                        parsed !== null &&
                        !Array.isArray(parsed)
                      ) {
                        parsedArguments = parsed as Record<string, unknown>;
                      }
                    } catch {
                      parsedArguments = undefined;
                    }
                    return {
                      id: tc.id,
                      name: tc.name,
                      argumentsJson: tc.argumentsJson,
                      ...(parsedArguments !== undefined
                        ? { parsedArguments }
                        : {}),
                    };
                  },
                );
                const rawToolCalls = toolCalls.map((tc) => ({
                  id: tc.id,
                  type: "function" as const,
                  function: {
                    name: tc.name,
                    arguments: tc.argumentsJson,
                  },
                }));
                const hasUsage =
                  res.inputTokens !== undefined ||
                  res.outputTokens !== undefined ||
                  res.cachedTokens !== undefined;
                const promptTokens = res.inputTokens;
                const completionTokens = res.outputTokens;
                const cachedPromptTokens = res.cachedTokens;
                const totalTokens =
                  promptTokens !== undefined || completionTokens !== undefined
                    ? (promptTokens ?? 0) + (completionTokens ?? 0)
                    : undefined;
                return {
                  content: res.content,
                  toolCalls,
                  rawToolCalls,
                  finishReason: res.finishReason,
                  ...(hasUsage
                    ? {
                        usage: {
                          ...(promptTokens !== undefined
                            ? { promptTokens }
                            : {}),
                          ...(completionTokens !== undefined
                            ? { completionTokens }
                            : {}),
                          ...(totalTokens !== undefined ? { totalTokens } : {}),
                          ...(cachedPromptTokens !== undefined
                            ? { cachedPromptTokens }
                            : {}),
                        },
                      }
                    : {}),
                  streamedDeltas,
                };
              } catch (err: unknown) {
                if (
                  err instanceof AgentRuntimeError ||
                  (err instanceof Error && err.name === "AbortError")
                ) {
                  throw err;
                }
                const safeMsg = redactTextK10(
                  err instanceof Error ? err.message : String(err),
                  knownSecrets,
                );
                if (err instanceof PluginHostError) {
                  if (err.code === "NETWORK_NOT_ALLOWED") {
                    throw new AgentRuntimeError(
                      "PROVIDER_NETWORK_OFFLINE",
                      safeMsg,
                      { fallbackReason: "network-offline", retryable: false },
                    );
                  }
                  if (err.code === "RUNTIME_TIMEOUT") {
                    throw new AgentRuntimeError("PROVIDER_TIMEOUT", safeMsg, {
                      fallbackReason: "timeout",
                      retryable: false,
                    });
                  }
                  if (
                    err.code === "CAPABILITY_DENIED" ||
                    err.code === "CAPABILITY_APPROVAL_REQUIRED" ||
                    err.code === "PLUGIN_NOT_FOUND" ||
                    err.code === "INVALID_PLUGIN_CONFIG"
                  ) {
                    throw new AgentRuntimeError("INVALID_CONFIG", safeMsg, {
                      retryable: false,
                    });
                  }
                }
                throw new AgentRuntimeError("PROVIDER_ERROR", safeMsg, {
                  fallbackReason: "provider-error",
                  retryable: false,
                });
              }
            },
          }
        : {}),
    });
    sessionRuntimes.set(cacheKey, runtime);
    return runtime;
  };

  const resolveVaultBaseDir = (vault: ActiveVaultDescriptor): string =>
    vault.manifestPath !== null
      ? dirname(vault.manifestPath)
      : options.store !== undefined
        ? dirname(options.store.resolveVaultManifestPath(vault.manifest.id))
        : process.cwd();

  const resolveBuiltInCanvasContext = (
    raw: AgentStartRunCanvasContext | undefined,
    vault: ActiveVaultDescriptor,
    vaultBaseDir: string,
  ): CanvasToolActiveContext | undefined => {
    if (raw === undefined) {
      return undefined;
    }
    let sourceRefId: string | undefined;
    let relativePath: string | undefined;
    if (
      raw.sourceRefId !== undefined &&
      raw.relativePath !== undefined &&
      /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(raw.sourceRefId) &&
      isSafeRelativeVaultPath(raw.relativePath) &&
      raw.relativePath.toLowerCase().endsWith(".kvcanvas")
    ) {
      sourceRefId = raw.sourceRefId;
      relativePath = raw.relativePath;
    } else if (raw.filePath !== undefined) {
      const resolved = resolveCanvasAgentContextPath(
        vault.manifest,
        vaultBaseDir,
        raw.filePath,
        { env },
      );
      if (resolved !== null) {
        sourceRefId = resolved.sourceRefId;
        relativePath = resolved.relativePath;
      }
    }
    const sanitizeIds = (value: unknown): string[] => {
      if (!Array.isArray(value)) {
        return [];
      }
      const out: string[] = [];
      for (const item of value) {
        if (
          typeof item === "string" &&
          /^[A-Za-z0-9._:-]{1,128}$/.test(item) &&
          !out.includes(item)
        ) {
          out.push(item);
        }
        if (out.length >= 32) {
          break;
        }
      }
      return out;
    };
    let selection: CanvasToolActiveContext["selection"];
    if (raw.selection !== undefined) {
      const nodeIds = sanitizeIds(raw.selection.nodeIds);
      const edgeIds = sanitizeIds(raw.selection.edgeIds);
      const strokeIds = sanitizeIds(raw.selection.strokeIds);
      const summary =
        typeof raw.selection.summary === "string"
          ? raw.selection.summary
              .replace(/[\u0000-\u001f\u007f]/g, " ")
              .slice(0, 512)
          : undefined;
      if (
        nodeIds.length > 0 ||
        edgeIds.length > 0 ||
        strokeIds.length > 0 ||
        summary !== undefined
      ) {
        selection = {
          nodeIds,
          edgeIds,
          strokeIds,
          ...(summary !== undefined ? { summary } : {}),
        };
      }
    }
    if (sourceRefId === undefined || relativePath === undefined) {
      return undefined;
    }
    return {
      sourceRefId,
      relativePath,
      ...(selection !== undefined ? { selection } : {}),
    };
  };

  const runTargetedIncrementalReconcile = async (
    vault: ActiveVaultDescriptor,
    touchedSourceRefIds: readonly string[],
  ): Promise<ReconcileVaultResult | undefined> => {
    const writableSources = vault.manifest.sources.filter(
      (src) => getSourceRefAccess(src) === "read-write",
    );
    if (writableSources.length === 0) {
      return undefined;
    }
    const touchedWritable =
      touchedSourceRefIds.length > 0
        ? writableSources.filter((src) => touchedSourceRefIds.includes(src.id))
        : [];
    const targetSources =
      touchedWritable.length > 0 ? touchedWritable : writableSources;
    const targetedManifest: VaultManifest = {
      ...vault.manifest,
      sources: targetSources,
    };

    if (options.reconcileVaultForAgent !== undefined) {
      return await options.reconcileVaultForAgent({
        vault,
        targetedManifest,
        touchedSourceRefIds: targetSources.map((s) => s.id),
      });
    }

    const storagePaths = resolveVaultStoragePaths(vault.manifest.id, env);
    const vaultBaseDir = resolveVaultBaseDir(vault);
    const database = await openVaultDatabase({
      filename: storagePaths.databaseFile,
      nowIso,
    });
    let ledger: Awaited<ReturnType<typeof openKvcsVaultLedger>> | undefined;
    try {
      ledger = await openKvcsVaultLedger({
        repoId: vault.manifest.id,
        database,
        nowIso,
      });
      return reconcileVault({
        manifest: targetedManifest,
        database,
        ledger,
        vaultBaseDir,
        env,
        nowIso,
      });
    } finally {
      try {
        ledger?.close();
      } finally {
        database.close();
      }
    }
  };

  const requestRunApproval = async (
    activeRun: ActiveAgentRun,
    vaultId: string,
    sessionCaps: Set<string>,
    rawApprovalReq: AgentApprovalRequest,
    signal?: AbortSignal,
  ): Promise<AgentApprovalDecision> => {
    const approvalReq: AgentApprovalRequest = {
      ...rawApprovalReq,
      trustBoundary: deriveApprovalTrustBoundary(rawApprovalReq),
    };
    // Preserve explicit two-tier trust metadata on every downstream approval event.
    const latticeDecision = checkLatticeCapability(
      vaultId,
      approvalReq.capability,
      sessionCaps,
    );
    if (latticeDecision.verdict === "deny") {
      const resources = vaultResources.get(vaultId);
      if (
        resources !== undefined &&
        !resources.disposed &&
        activeRun.userDbTurnId !== undefined
      ) {
        resources.episodic.recordDecision({
          sessionId: activeRun.sessionId,
          turnId: activeRun.userDbTurnId,
          status: "rejected",
          title: `Capability denied: ${approvalReq.capability}`,
          rationale: approvalReq.summary,
          createdAt: nowIso(),
        });
      }
      return "deny";
    }
    if (latticeDecision.verdict === "allow") {
      return "approve_once";
    }
    if (signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }

    activeRun.status = "awaiting_approval";

    return await new Promise<AgentApprovalDecision>((resolve, reject) => {
      const onAbort = (): void => {
        activeRun.pendingApprovals.delete(approvalReq.approvalId);
        if (activeRun.pendingApprovals.size === 0) {
          activeRun.status = "running";
        }
        reject(new DOMException("The operation was aborted.", "AbortError"));
      };
      const entry: PendingApprovalEntry = {
        approvalId: approvalReq.approvalId,
        request: approvalReq,
        resolve: (decision) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(decision);
        },
        reject: (err) => {
          signal?.removeEventListener("abort", onAbort);
          reject(err);
        },
      };
      activeRun.pendingApprovals.set(approvalReq.approvalId, entry);
      signal?.addEventListener("abort", onAbort, { once: true });
      emitEvent({
        type: "approval_required",
        runId: activeRun.runId,
        vaultId,
        sessionId: activeRun.sessionId,
        turnId: approvalReq.turnId,
        approval: approvalReq,
        timestamp: nowIso(),
      });
    });
  };

  const resolveAcpAdapter = (
    request: AgentStartRunRequest,
    channel: string,
  ): AcpRegistryEntry => {
    if (request.acp?.adapter !== undefined) {
      try {
        return validateAcpRegistryEntry(request.acp.adapter);
      } catch (error: unknown) {
        throw createRunnerError(
          "INVALID_PAYLOAD",
          error instanceof Error ? error.message : String(error),
          channel,
        );
      }
    }
    const merged = mergeAcpRegistries(
      BUILTIN_ACP_REGISTRY,
      options.acpRegistry ?? [],
    );
    const adapterId = request.acp?.adapterId;
    if (adapterId === undefined) {
      throw createRunnerError(
        "INVALID_PAYLOAD",
        "ACP run requires acp.adapterId or acp.adapter.",
        channel,
      );
    }
    const found = merged.find((entry) => entry.id === adapterId);
    if (found === undefined) {
      throw createRunnerError(
        "INVALID_PAYLOAD",
        `Unknown ACP adapter "${adapterId}".`,
        channel,
      );
    }
    return found;
  };

  const startRun = async (
    request: AgentStartRunRequest,
  ): Promise<AgentStartRunResult> => {
    const channel = resolveChannel("agentStartRun");
    const vault = resolveActiveVaultOrThrow(request.vaultId, channel);
    const vaultId = vault.manifest.id;
    const targetRuntimeKind = request.runtimeKind ?? "builtin";

    const sessionId = request.sessionId ?? `sess-${randomUUID()}`;
    const sessionCaps = getSessionCapabilities(vaultId, sessionId);

    const readDecision = checkLatticeCapability(
      vaultId,
      "vault:read",
      sessionCaps,
    );
    if (readDecision.verdict === "deny") {
      throw createRunnerError(
        "AGENT_CAPABILITY_DENIED",
        `Capability "vault:read" denied at ${readDecision.blockingLayer ?? "lattice"} (${readDecision.reasonCode}).`,
        channel,
      );
    }

    for (const active of activeRuns.values()) {
      if (active.vaultId === vaultId && active.sessionId === sessionId) {
        throw createRunnerError(
          "AGENT_CONFLICT",
          `Session "${sessionId}" already has an active run "${active.runId}".`,
          channel,
        );
      }
    }
    if (activeRuns.size >= MAX_ACTIVE_RUNS) {
      throw createRunnerError(
        "AGENT_CONFLICT",
        `Maximum concurrent active agent runs (${MAX_ACTIVE_RUNS}) reached.`,
        channel,
      );
    }

    if (targetRuntimeKind === "acp") {
      const adapter = resolveAcpAdapter(request, channel);
      if (adapter.deployment === "cloud-subscription" && isAirGapped()) {
        throw createRunnerError(
          "AIR_GAP_BLOCKED",
          `Cloud ACP adapter "${adapter.id}" is blocked while Air-Gapped mode is active.`,
          channel,
        );
      }

      const spawnDecision = checkLatticeCapability(
        vaultId,
        "process:spawn",
        sessionCaps,
      );
      if (spawnDecision.verdict === "deny") {
        throw createRunnerError(
          "AGENT_CAPABILITY_DENIED",
          `Capability "process:spawn" denied at ${spawnDecision.blockingLayer ?? "lattice"} (${spawnDecision.reasonCode}).`,
          channel,
        );
      }

      const vaultBaseDir = resolveVaultBaseDir(vault);
      let resolvedCwd: ReturnType<typeof resolveVaultScopedAcpCwd>;
      try {
        resolvedCwd = resolveVaultScopedAcpCwd({
          manifest: vault.manifest,
          vaultBaseDir,
          requestedCwd: request.acp?.cwd,
          env,
        });
      } catch (error: unknown) {
        throw createRunnerError(
          "VAULT_SCOPE_VIOLATION",
          error instanceof Error ? error.message : String(error),
          channel,
        );
      }

      const resources = await getOrOpenVaultResources(vaultId);
      const existingSession = resources.harnessDb.getSession(sessionId);
      if (existingSession === undefined) {
        const strippedQuestion = extractAndStripThinkingBlocks(
          request.question,
        ).cleanText.trim();
        const rawTitle =
          request.title ??
          truncateUtf8OnCharBoundary(
            strippedQuestion.length > 0 ? strippedQuestion : "New session",
            80,
          );
        resources.harnessDb.createSession({
          id: sessionId,
          vaultId,
          title: redactTextK10(rawTitle, knownSecrets),
          runtimeKind: "acp",
          createdAt: nowIso(),
        });
      }

      const lineage = resources.harnessDb.getSessionLineage(sessionId);
      const cacheKey = `${vaultId}:${sessionId}`;
      const existingAcpClient = acpSessionClients.get(cacheKey);
      const lastTurn = lineage.at(-1);
      const needsHandoff =
        lineage.length > 0 &&
        (lastTurn?.runtimeKind !== "acp" ||
          existingAcpClient === undefined ||
          existingAcpClient.adapterId !== adapter.id ||
          existingAcpClient.cwd !== resolvedCwd.cwd);

      let handoffContextRef: ContextRef | undefined;
      let handoffRecordId: string | undefined;
      let handoffOverflowSha256: string | undefined;

      if (needsHandoff) {
        const prepared = await prepareRuntimeSwitchHandoff({
          harnessDb: resources.harnessDb,
          episodic: resources.episodic,
          blobStore: resources.blobStore,
          sessionId,
          fromRuntime:
            lastTurn?.runtimeKind ?? existingSession?.runtimeKind ?? "builtin",
          toRuntime: "acp",
          knownSecrets,
          nowIso,
        });
        if (prepared !== undefined) {
          handoffContextRef = prepared.contextRef;
          handoffRecordId = prepared.contextRefRecord.id;
          handoffOverflowSha256 = prepared.overflowBlob?.sha256;
        }
      }

      if (
        existingSession !== undefined &&
        existingSession.runtimeKind !== "acp"
      ) {
        resources.harnessDb.updateSessionRuntimeKind(
          sessionId,
          "acp",
          nowIso(),
        );
      }

      sessionRuntimes.delete(cacheKey);

      const nextTurnNumber =
        resolveNextTurnCounter(resources.harnessDb, sessionId, lineage) + 1;
      const runId = `run-${randomUUID()}`;
      const startedAt = nowIso();
      const abortController = new AbortController();

      const activeRun: ActiveAgentRun = {
        runId,
        vaultId,
        sessionId,
        abortController,
        startedAt,
        status: "running",
        pendingApprovals: new Map(),
        completionPromise: Promise.resolve(
          undefined as unknown as AgentTurnResult,
        ),
      };

      const executeAcpRun = async (): Promise<AgentTurnResult> => {
        try {
          const cleanQuestion = extractAndStripThinkingBlocks(
            request.question,
          ).cleanText;
          const initialBillingMode: HarnessBillingMode =
            adapter.deployment === "local-only"
              ? "local-free"
              : adapter.deployment === "intranet-only"
                ? "intranet-free"
                : "subscription";

          const baseUserTurnId = `${sessionId}:turn-${nextTurnNumber}-user`;
          const userTurnId =
            resources.harnessDb.getTurn(baseUserTurnId) === undefined
              ? baseUserTurnId
              : `${baseUserTurnId}-${randomUUID().slice(0, 6)}`;

          const userTurn = resources.episodic.recordTurn({
            id: userTurnId,
            sessionId,
            role: "user",
            runtimeKind: "acp",
            adapterId: adapter.id,
            billingMode: initialBillingMode,
            contentPreview: truncateUtf8OnCharBoundary(cleanQuestion, 512),
            contentByteLength: Buffer.byteLength(cleanQuestion, "utf8"),
            metadata: {
              ...(handoffRecordId !== undefined
                ? { handoffContextRefId: handoffRecordId }
                : {}),
              ...(handoffContextRef !== undefined
                ? { handoffSpanSha256: handoffContextRef.spanSha256 }
                : {}),
              ...(handoffOverflowSha256 !== undefined
                ? { handoffOverflowBlobSha256: handoffOverflowSha256 }
                : {}),
            },
            createdAt: startedAt,
          });
          activeRun.userDbTurnId = userTurn.id;

          const promptForAcp =
            handoffContextRef !== undefined
              ? formatAcpPromptWithHandoff(cleanQuestion, handoffContextRef)
              : cleanQuestion;
          const acpZone1Sha256 = computeManifestSha256(`acp:${adapter.id}`);
          let acpPreviewBlobSha256: string | null = null;
          if (promptForAcp.length > 0) {
            const putAcpPreview = await resources.blobStore.put(
              JSON.stringify({
                zone1aText: "",
                zone1bText: "",
                zone2Text:
                  handoffContextRef !== undefined
                    ? redactTextK10(
                        scrubContextTextK10(handoffContextRef.refJson),
                        knownSecrets,
                      )
                    : "",
                zone3Text: redactTextK10(
                  scrubContextTextK10(cleanQuestion),
                  knownSecrets,
                ),
              }),
            );
            acpPreviewBlobSha256 = putAcpPreview.sha256;
          }
          const acpPromptBytes = Buffer.byteLength(promptForAcp, "utf8");
          const acpQuestionBytes = Buffer.byteLength(cleanQuestion, "utf8");
          resources.harnessDb.recordContextSnapshotStart({
            sessionId,
            turnId: userTurn.id,
            runtimeKind: "acp",
            adapterId: adapter.id,
            zone1aBytes: 0,
            zone1bBytes: 0,
            zone1Bytes: 0,
            zone2Bytes:
              handoffContextRef !== undefined
                ? handoffContextRef.byteLength
                : 0,
            zone3Bytes: acpQuestionBytes,
            zone1BudgetBytes: null,
            zone2BudgetBytes:
              handoffContextRef !== undefined ? MAX_CONTEXT_REF_BYTES : null,
            zone3BudgetBytes: null,
            zone1Sha256: acpZone1Sha256,
            pinnedRevisionId:
              existingSession?.pinnedPromptRevisionSha256 ?? null,
            citedSpans: [],
            spilledBlobCount: handoffOverflowSha256 !== undefined ? 1 : 0,
            spilledBlobHashes:
              handoffOverflowSha256 !== undefined
                ? [handoffOverflowSha256]
                : [],
            compactionAction:
              handoffOverflowSha256 !== undefined ? "spill" : "none",
            bytesBefore: acpPromptBytes,
            bytesAfter: acpPromptBytes,
            contextRefId: handoffRecordId ?? null,
            previewBlobSha256: acpPreviewBlobSha256,
            estimatedInputTokens: Math.ceil(acpPromptBytes / 4),
            estimatedCostUsd:
              initialBillingMode === "local-free" ||
              initialBillingMode === "intranet-free"
                ? 0
                : null,
            billingMode: initialBillingMode,
            createdAt: startedAt,
          });

          emitEvent({
            type: "turn_start",
            runId,
            vaultId,
            sessionId,
            turnId: nextTurnNumber,
            questionPreview: truncateUtf8OnCharBoundary(cleanQuestion, 240),
            providerId: adapter.id,
            model: adapter.displayName,
            runtimeKind: "acp",
            contextTelemetry: {
              zone1aBytes: 0,
              zone1bBytes: 0,
              zone1Bytes: 0,
              zone2Bytes:
                handoffContextRef !== undefined
                  ? handoffContextRef.byteLength
                  : 0,
              zone3Bytes: acpQuestionBytes,
              zone1BudgetBytes: null,
              zone2BudgetBytes:
                handoffContextRef !== undefined ? MAX_CONTEXT_REF_BYTES : null,
              zone3BudgetBytes: null,
              zone1Sha256: acpZone1Sha256,
              pinnedRevisionId:
                existingSession?.pinnedPromptRevisionSha256 ?? null,
              citedSpans: [],
              spilledBlobCount: handoffOverflowSha256 !== undefined ? 1 : 0,
              compactionAction:
                handoffOverflowSha256 !== undefined ? "spill" : "none",
              bytesBefore: acpPromptBytes,
              bytesAfter: acpPromptBytes,
              previewBlobSha256: acpPreviewBlobSha256,
              estimatedInputTokens: Math.ceil(acpPromptBytes / 4),
              estimatedCostUsd:
                initialBillingMode === "local-free" ||
                initialBillingMode === "intranet-free"
                  ? 0
                  : null,
            },
            timestamp: startedAt,
          });

          const canReuseClient =
            existingAcpClient !== undefined &&
            existingAcpClient.adapterId === adapter.id &&
            existingAcpClient.cwd === resolvedCwd.cwd &&
            existingAcpClient.client.getState() === "connected" &&
            existingAcpClient.client.getActiveSessionId() !== undefined;

          let acpClient: KveriaAcpClient;
          if (canReuseClient) {
            acpClient = existingAcpClient.client;
          } else {
            if (existingAcpClient !== undefined) {
              acpSessionClients.delete(cacheKey);
              await existingAcpClient.client.dispose().catch(() => {});
            }
            const clientFactory =
              options.acpClientFactory ?? createKveriaAcpClient;
            const customStream = options.acpStreamFactory?.({
              adapter,
              cwd: resolvedCwd.cwd,
              vaultId,
              sessionId,
            });
            const policy = options.capabilityPolicy;
            const grantMode = resolveCapabilityGrantMode(
              "process:spawn",
              sessionCaps,
            );
            acpClient = clientFactory({
              adapter,
              airGappedIntranetOnly: isAirGapped(),
              capabilityRequest: {
                pluginId: AGENT_PLUGIN_ID,
                capability: "process:spawn",
                manifestCapabilities: AGENT_CAPABILITIES,
                expectedManifestSha256: AGENT_MANIFEST_SHA256,
                actualManifestSha256: AGENT_MANIFEST_SHA256,
                globalPluginsEnabled: policy?.globalAgentEnabled ?? true,
                profileGrantMode: grantMode,
                ...(policy?.allowedVaultIds !== undefined
                  ? { allowedVaultIds: policy.allowedVaultIds }
                  : {}),
                activeVaultId: vaultId,
                runtimeSandboxPassed: policy?.runtimeSandboxPassed ?? true,
              },
              capabilityApprovalHandler: async (decision) => {
                const approvalDecision = await requestRunApproval(
                  activeRun,
                  vaultId,
                  sessionCaps,
                  {
                    approvalId: `appr-${randomUUID()}`,
                    sessionId,
                    turnId: nextTurnNumber,
                    operationKind: "process_spawn",
                    capability: "process:spawn",
                    trustBoundary: "external-agent-host-access",
                    summary: `Launch ACP adapter "${adapter.displayName}" (${decision.reasonCode})`,
                    target: adapter.command,
                  },
                  abortController.signal,
                );
                if (approvalDecision === "allow_session") {
                  sessionCaps.add("process:spawn");
                }
                if (
                  !resources.disposed &&
                  activeRun.userDbTurnId !== undefined
                ) {
                  resources.episodic.recordDecision({
                    sessionId,
                    turnId: activeRun.userDbTurnId,
                    agentId: adapter.id,
                    status:
                      approvalDecision === "deny" ? "rejected" : "accepted",
                    title: `ACP spawn ${approvalDecision}: ${adapter.id}`,
                    rationale: `Capability process:spawn (${decision.reasonCode})`,
                    createdAt: nowIso(),
                  });
                }
                return approvalDecision !== "deny";
              },
              vaultWriteGrant: request.acp?.vaultWriteGrant ?? "prompt",
              cwd: resolvedCwd.cwd,
              vaultScope: {
                manifest: vault.manifest,
                vaultBaseDir,
                allowVaultBaseDir: true,
              },
              env,
              allowedEnvKeys: request.acp?.allowedEnvKeys,
              ...(customStream !== undefined ? { stream: customStream } : {}),
              onPermissionRequest: async (permCtx) => {
                if (options.onAcpPermissionRequest !== undefined) {
                  return await options.onAcpPermissionRequest(permCtx, {
                    vaultId,
                    sessionId,
                    runId,
                  });
                }
                if (
                  permCtx.category === "file-read" ||
                  permCtx.category === "mcp-tool"
                ) {
                  const readVerdict = checkLatticeCapability(
                    vaultId,
                    "vault:read",
                    sessionCaps,
                  );
                  return selectAcpPermissionOption(
                    permCtx,
                    readVerdict.verdict === "allow",
                  );
                }
                if (permCtx.category === "network" && isAirGapped()) {
                  return selectAcpPermissionOption(permCtx, false);
                }
                const opKind =
                  permCtx.category === "network"
                    ? "external_network"
                    : permCtx.category === "shell-exec"
                      ? "process_spawn"
                      : "vault_write";
                const cap =
                  permCtx.category === "network"
                    ? "network:outbound"
                    : permCtx.category === "shell-exec"
                      ? "process:spawn"
                      : "vault:write";
                const decision = await requestRunApproval(
                  activeRun,
                  vaultId,
                  sessionCaps,
                  {
                    approvalId: `appr-${randomUUID()}`,
                    sessionId,
                    turnId: nextTurnNumber,
                    operationKind: opKind,
                    capability: cap,
                    trustBoundary: deriveAcpPermissionTrustBoundary(permCtx),
                    toolCallId: permCtx.request.toolCall.toolCallId,
                    toolName:
                      permCtx.toolCallName ??
                      permCtx.toolCallTitle ??
                      permCtx.category,
                    summary: `ACP permission (${permCtx.category}): ${permCtx.toolCallTitle ?? permCtx.toolCallName ?? "tool action"}`,
                    ...(permCtx.locations[0] !== undefined
                      ? { target: permCtx.locations[0] }
                      : {}),
                  },
                  abortController.signal,
                );
                if (decision === "allow_session") {
                  sessionCaps.add(cap);
                }
                return selectAcpPermissionOption(permCtx, decision !== "deny");
              },
            });

            await acpClient.connect();
            await acpClient.startSession({
              cwd: resolvedCwd.cwd,
              mcpInjection: {
                vaultId,
                readOnly: request.acp?.mcpReadOnly ?? true,
                maxRevealOrdinal: request.acp?.maxRevealOrdinal,
                asOf: request.acp?.asOf,
                allowedSourceRefIds: request.acp?.allowedSourceRefIds,
                env,
                allowedEnvKeys: request.acp?.allowedEnvKeys,
              },
            });
            acpSessionClients.set(cacheKey, {
              client: acpClient,
              adapterId: adapter.id,
              cwd: resolvedCwd.cwd,
            });
          }

          const acpResult = await acpClient.sendPrompt({
            promptText: promptForAcp,
            signal: abortController.signal,
            onEvent: (acpEvent: AcpClientEvent) => {
              if (acpEvent.type !== "session-update") {
                return;
              }
              const { update } = acpEvent;
              if (
                update.sessionUpdate === "agent_message_chunk" &&
                update.content.type === "text"
              ) {
                emitEvent({
                  type: "text_delta",
                  runId,
                  vaultId,
                  sessionId,
                  turnId: nextTurnNumber,
                  delta: update.content.text,
                  timestamp: nowIso(),
                });
              } else if (
                update.sessionUpdate === "agent_thought_chunk" &&
                update.content.type === "text"
              ) {
                emitEvent({
                  type: "thinking_delta",
                  runId,
                  vaultId,
                  sessionId,
                  turnId: nextTurnNumber,
                  delta: update.content.text,
                  ephemeral: true,
                  timestamp: nowIso(),
                });
              } else if (update.sessionUpdate === "tool_call") {
                const argsJson =
                  update.rawInput !== undefined
                    ? JSON.stringify(update.rawInput)
                    : "{}";
                emitEvent({
                  type: "tool_call",
                  runId,
                  vaultId,
                  sessionId,
                  turnId: nextTurnNumber,
                  step: 1,
                  toolCall: {
                    id: update.toolCallId,
                    name: update.name ?? update.title ?? update.toolCallId,
                    argumentsJson: argsJson,
                  },
                  timestamp: nowIso(),
                });
              }
            },
          });

          const toolTouchedSourceIds = collectTouchedWritableSourceIds({
            manifest: vault.manifest,
            manifestPath: vault.manifestPath,
            store: options.store,
            env,
            resolvedCwd,
            toolCalls: acpResult.toolCalls,
          });
          let reconcileResult: ReconcileVaultResult | undefined;
          try {
            reconcileResult = await runTargetedIncrementalReconcile(
              vault,
              toolTouchedSourceIds,
            );
          } catch (reconcileError) {
            const safeWarning = redactTextK10(
              reconcileError instanceof Error
                ? reconcileError.message
                : String(reconcileError),
              knownSecrets,
            );
            if (!resources.disposed) {
              resources.episodic.recordDecision({
                sessionId,
                turnId: userTurn.id,
                agentId: adapter.id,
                status: "recorded",
                title: "ACP turn_end incremental reconcile failed",
                rationale: truncateUtf8OnCharBoundary(safeWarning, 512),
                metadata: {
                  warning: true,
                  phase: "acp_turn_end_reconcile",
                },
                createdAt: nowIso(),
              });
            }
          }

          const commitSet = new Set<string>();
          const docIdSet = new Set<string>();
          const touchedPathSet = new Set<string>();
          if (reconcileResult !== undefined) {
            for (const change of reconcileResult.changes) {
              if (change.action === "unchanged") {
                continue;
              }
              if (
                change.kvcsCommitId !== undefined &&
                change.kvcsCommitId.trim().length > 0
              ) {
                commitSet.add(change.kvcsCommitId.trim());
              }
              if (change.docId.trim().length > 0) {
                docIdSet.add(change.docId.trim());
              }
              touchedPathSet.add(change.relativePath);
            }
          }
          for (const tc of acpResult.toolCalls) {
            for (const loc of tc.locations ?? []) {
              const trimmedLoc = loc.trim();
              if (trimmedLoc.length > 0) {
                touchedPathSet.add(redactTextK10(trimmedLoc, knownSecrets));
              }
            }
          }

          const producedCommits = [...commitSet];
          const docIds = [...docIdSet];
          const touchedPaths = [...touchedPathSet].map((p) =>
            redactTextK10(p, knownSecrets),
          );
          const billingMode = resolveAcpBillingMode(acpResult);
          const usageMetadata: Record<string, unknown> = {
            quotaMode: acpResult.quotaSummary.mode,
            displayBadge: acpResult.quotaSummary.displayBadge,
            estimatedContextTokens:
              acpResult.quotaSummary.estimatedContextTokens,
            ...(acpResult.quotaSummary.agentReportedUsedTokens !== undefined
              ? {
                  agentReportedUsedTokens:
                    acpResult.quotaSummary.agentReportedUsedTokens,
                }
              : {}),
            ...(acpResult.quotaSummary.agentReportedContextSize !== undefined
              ? {
                  agentReportedContextSize:
                    acpResult.quotaSummary.agentReportedContextSize,
                }
              : {}),
          };

          const cleanAnswer = redactTextK10(
            extractAndStripThinkingBlocks(acpResult.assistantText).cleanText,
            knownSecrets,
          );
          const answerBytes = Buffer.byteLength(cleanAnswer, "utf8");
          let answerBlobSha256: string | null = null;
          if (answerBytes > DEFAULT_OBSERVATION_SPILL_THRESHOLD_BYTES) {
            const spilled = await resources.blobStore.put(cleanAnswer);
            answerBlobSha256 = spilled.sha256;
          }

          const finishedAt = nowIso();
          const baseAssistantTurnId = `${sessionId}:turn-${nextTurnNumber}-assistant`;
          const assistantTurnId =
            resources.harnessDb.getTurn(baseAssistantTurnId) === undefined
              ? baseAssistantTurnId
              : `${baseAssistantTurnId}-${randomUUID().slice(0, 6)}`;

          resources.episodic.recordTurn({
            id: assistantTurnId,
            sessionId,
            role: "assistant",
            runtimeKind: "acp",
            adapterId: adapter.id,
            billingMode,
            usage: usageMetadata,
            contentPreview: truncateUtf8OnCharBoundary(cleanAnswer, 512),
            contentBlobSha256: answerBlobSha256,
            contentByteLength: answerBytes,
            producedCommits,
            touchedPaths,
            metadata: {
              stopReason: acpResult.stopReason,
              acpSessionId: acpResult.sessionId,
              ...(docIds.length > 0 ? { docIds } : {}),
            },
            createdAt: finishedAt,
          });

          for (const tc of acpResult.toolCalls) {
            const toolName = tc.name ?? tc.title ?? tc.toolCallId;
            const outputSummary =
              tc.outputPreview ??
              (tc.title !== undefined && tc.title !== toolName
                ? tc.title
                : `ACP tool status: ${tc.status ?? "completed"}`);
            const safeOutput = redactTextK10(
              truncateUtf8OnCharBoundary(outputSummary, 512),
              knownSecrets,
            );
            const safeInput =
              tc.inputPreview !== undefined
                ? redactTextK10(
                    truncateUtf8OnCharBoundary(tc.inputPreview, 512),
                    knownSecrets,
                  )
                : "";
            const toolLocations = (tc.locations ?? []).map((loc) =>
              redactTextK10(loc, knownSecrets),
            );
            resources.episodic.recordToolCall({
              sessionId,
              turnId: userTurn.id,
              agentId: adapter.id,
              runtimeKind: "acp",
              toolName,
              callId: tc.toolCallId,
              status: mapAcpToolStatusToEpisodic(tc.status),
              inputPreview: safeInput,
              outputPreview: safeOutput,
              touchedPaths: toolLocations,
              producedCommits,
              metadata: {
                acpToolKind: tc.kind ?? null,
                acpStatus: tc.status ?? null,
              },
              createdAt: finishedAt,
            });

            emitEvent({
              type: "tool_result",
              runId,
              vaultId,
              sessionId,
              turnId: nextTurnNumber,
              toolCallId: tc.toolCallId,
              toolName,
              status: mapAcpToolStatusToStream(tc.status),
              outputPreview: safeOutput,
              durationMs: 0,
              timestamp: finishedAt,
            });
          }

          const isHonestZeroUsd =
            billingMode === "local-free" || billingMode === "intranet-free";
          const acpCitedSpans: CitedNoteSpan[] = [];
          const acpSeenSpanKeys = new Set<string>();
          if (reconcileResult !== undefined) {
            for (const change of reconcileResult.changes) {
              if (change.action === "unchanged") {
                continue;
              }
              const safeTitle = redactTextK10(
                change.relativePath,
                knownSecrets,
              );
              const spanSha = computeManifestSha256(
                `${change.docId}:${change.relativePath}:${change.kvcsCommitId ?? ""}`,
              );
              const key = `${change.docId}:${safeTitle}`;
              if (!acpSeenSpanKeys.has(key)) {
                acpSeenSpanKeys.add(key);
                acpCitedSpans.push({
                  docId: change.docId,
                  title: safeTitle,
                  charStart: 0,
                  charEnd: 0,
                  sha256: spanSha,
                });
              }
            }
          }
          for (const touchedPath of touchedPaths) {
            const safeLoc = redactTextK10(touchedPath, knownSecrets);
            const alreadyRecorded = acpCitedSpans.some(
              (span) => span.title === safeLoc || span.docId === safeLoc,
            );
            if (!alreadyRecorded) {
              acpCitedSpans.push({
                docId: safeLoc,
                title: safeLoc,
                charStart: 0,
                charEnd: 0,
                sha256: computeManifestSha256(safeLoc),
              });
            }
          }
          const acpSpilledHashes = [
            ...(handoffOverflowSha256 !== undefined
              ? [handoffOverflowSha256]
              : []),
            ...(answerBlobSha256 !== null ? [answerBlobSha256] : []),
          ];
          const acpReportedCachedTokens =
            acpResult.quotaSummary.agentReportedCachedTokens;
          const acpReportedInputTokens =
            acpResult.quotaSummary.agentReportedInputTokens ??
            acpResult.quotaSummary.agentReportedUsedTokens;
          const acpReportedOutputTokens =
            acpResult.quotaSummary.agentReportedOutputTokens;
          const acpActualCostUsd =
            acpResult.quotaSummary.agentReportedCostUsd !== undefined
              ? acpResult.quotaSummary.agentReportedCostUsd
              : isHonestZeroUsd
                ? 0
                : null;
          if (!resources.disposed) {
            resources.harnessDb.completeContextSnapshotTurnEnd({
              turnId: userTurn.id,
              inputTokens: acpReportedInputTokens ?? null,
              outputTokens: acpReportedOutputTokens ?? null,
              cachedTokens: acpReportedCachedTokens ?? null,
              actualCostUsd: acpActualCostUsd,
              cacheHitSavingsUsd: isHonestZeroUsd ? 0 : null,
              billingMode,
              status: "completed",
              citedSpans: acpCitedSpans,
              spilledBlobCount: acpSpilledHashes.length,
              spilledBlobHashes: acpSpilledHashes,
              compactionAction: acpSpilledHashes.length > 0 ? "spill" : "none",
              contextRefId: handoffRecordId ?? null,
              updatedAt: finishedAt,
            });
          }

          emitEvent({
            type: "usage_actual",
            runId,
            vaultId,
            sessionId,
            turnId: nextTurnNumber,
            ...(acpResult.quotaSummary.agentReportedUsedTokens !== undefined
              ? {
                  usage: {
                    totalTokens: acpResult.quotaSummary.agentReportedUsedTokens,
                    ...(acpReportedInputTokens !== undefined
                      ? { promptTokens: acpReportedInputTokens }
                      : {}),
                    ...(acpReportedOutputTokens !== undefined
                      ? { completionTokens: acpReportedOutputTokens }
                      : {}),
                    ...(acpReportedCachedTokens !== undefined
                      ? { cachedPromptTokens: acpReportedCachedTokens }
                      : {}),
                  },
                }
              : {}),
            ...(acpReportedCachedTokens !== undefined
              ? { cachedTokens: acpReportedCachedTokens }
              : {}),
            ...(isHonestZeroUsd
              ? { estimatedActualUsd: 0, cumulativeSessionUsd: 0 }
              : {}),
            billingMode,
            quotaSummary: acpResult.quotaSummary,
            timestamp: finishedAt,
          });

          emitEvent({
            type: "turn_end",
            runId,
            vaultId,
            sessionId,
            turnId: nextTurnNumber,
            answer: cleanAnswer,
            degradedToL0Fts5: false,
            toolLoopSteps: acpResult.toolCalls.length,
            zone1Sha256: acpZone1Sha256,
            zone1CacheHit: false,
            runtimeKind: "acp",
            adapterId: adapter.id,
            billingMode,
            producedCommits,
            touchedPaths,
            ...(reconcileResult !== undefined
              ? { reconcile: reconcileResult }
              : {}),
            ...(handoffContextRef !== undefined ? { handoffContextRef } : {}),
            ...(acpReportedCachedTokens !== undefined
              ? { cachedTokens: acpReportedCachedTokens }
              : {}),
            ...(acpActualCostUsd !== null
              ? { actualCostUsd: acpActualCostUsd }
              : {}),
            ...(acpReportedInputTokens !== undefined
              ? { inputTokens: acpReportedInputTokens }
              : {}),
            ...(acpReportedOutputTokens !== undefined
              ? { outputTokens: acpReportedOutputTokens }
              : {}),
            spilledBlobCount: acpSpilledHashes.length,
            timestamp: finishedAt,
          });

          const mappedToolCalls: AgentToolCall[] = acpResult.toolCalls.map(
            (tc) => ({
              id: tc.toolCallId,
              name: tc.name ?? tc.title ?? tc.toolCallId,
              argumentsJson: tc.inputPreview ?? "{}",
            }),
          );

          return {
            answer: cleanAnswer,
            degradedToL0Fts5: false,
            evidenceCards: [],
            toolCallsExecuted: mappedToolCalls,
            toolLoopSteps: acpResult.toolCalls.length,
            usedToolCalling: acpResult.toolCalls.length > 0,
            costEstimate: {
              tier:
                billingMode === "local-free" || billingMode === "intranet-free"
                  ? "local-free"
                  : "inline-badge",
              displayBadge: acpResult.quotaSummary.displayBadge,
              estimatedInputTokens:
                acpResult.quotaSummary.estimatedContextTokens,
              estimatedCachedZone1Tokens: 0,
              estimatedOutputTokens: 0,
              estimatedMinUsd: 0,
              estimatedWorstCaseUsd: 0,
              zone1Sha256: acpZone1Sha256,
              zone1CacheHit: false,
            },
            estimatedActualUsd: 0,
            cumulativeSessionUsd: 0,
            zone1Sha256: acpZone1Sha256,
            zone1CacheHit: false,
            runtimeKind: "acp",
            adapterId: adapter.id,
            billingMode,
            quotaSummary: acpResult.quotaSummary,
            producedCommits,
            touchedPaths,
            ...(reconcileResult !== undefined
              ? { reconcile: reconcileResult }
              : {}),
            ...(handoffContextRef !== undefined ? { handoffContextRef } : {}),
          };
        } catch (error: unknown) {
          const isAbort =
            abortController.signal.aborted ||
            (error instanceof Error && error.name === "AbortError");
          if (!resources.disposed && activeRun.userDbTurnId !== undefined) {
            try {
              resources.harnessDb.completeContextSnapshotTurnEnd({
                turnId: activeRun.userDbTurnId,
                status: isAbort ? "cancelled" : "failed",
                updatedAt: nowIso(),
              });
            } catch {
              // Ignore missing snapshot if turn failed before snapshot creation.
            }
          }
          emitEvent({
            type: "error",
            runId,
            vaultId,
            sessionId,
            turnId: nextTurnNumber,
            code: isAbort ? "ABORTED" : "INTERNAL_ERROR",
            message: redactTextK10(
              error instanceof Error ? error.message : String(error),
              knownSecrets,
            ),
            retryable: false,
            aborted: isAbort,
            timestamp: nowIso(),
          });
          throw error;
        } finally {
          for (const pending of activeRun.pendingApprovals.values()) {
            pending.reject(
              new DOMException(
                "Agent run ended before approval.",
                "AbortError",
              ),
            );
          }
          activeRun.pendingApprovals.clear();
          activeRuns.delete(runId);
        }
      };

      const completionPromise = executeAcpRun();
      completionPromise.catch(() => {});
      activeRun.completionPromise = completionPromise;
      activeRuns.set(runId, activeRun);

      return {
        runId,
        sessionId,
        vaultId,
        status: "running",
        startedAt,
      };
    }

    const provider = request.provider ?? options.defaultProvider;
    if (provider === undefined) {
      throw createRunnerError(
        "INVALID_PAYLOAD",
        "No agent provider configuration was supplied or configured in profile.",
        channel,
      );
    }

    if (provider.kind === "cloud" && isAirGapped()) {
      throw createRunnerError(
        "AIR_GAP_BLOCKED",
        `Cloud provider "${provider.id}" is blocked while Air-Gapped mode is active.`,
        channel,
      );
    }

    if (provider.pluginId !== undefined) {
      if (options.pluginManager === undefined) {
        throw createRunnerError(
          "INVALID_PAYLOAD",
          `Plugin LLM provider "${provider.pluginId}" requires an active pluginManager.`,
          channel,
        );
      }
      const contributions = options.pluginManager.getActiveContributions();
      const matchedPluginProvider = contributions.llmProviders.find(
        (entry) =>
          entry.pluginId === provider.pluginId &&
          entry.provider.id === provider.pluginProviderId,
      );
      if (matchedPluginProvider === undefined) {
        throw createRunnerError(
          "AGENT_CAPABILITY_DENIED",
          `Plugin LLM provider "${provider.pluginId}/${String(provider.pluginProviderId)}" is not active in Vault "${vaultId}".`,
          channel,
        );
      }
    }

    if (provider.kind === "cloud") {
      const netDecision = checkLatticeCapability(
        vaultId,
        "network:outbound",
        sessionCaps,
      );
      if (netDecision.verdict === "deny") {
        throw createRunnerError(
          "AGENT_CAPABILITY_DENIED",
          `Capability "network:outbound" denied at ${netDecision.blockingLayer ?? "lattice"} (${netDecision.reasonCode}).`,
          channel,
        );
      }
    }

    const resources = await getOrOpenVaultResources(vaultId);
    const existingSession = resources.harnessDb.getSession(sessionId);
    if (existingSession === undefined) {
      const strippedQuestion = extractAndStripThinkingBlocks(
        request.question,
      ).cleanText.trim();
      const rawTitle =
        request.title ??
        truncateUtf8OnCharBoundary(
          strippedQuestion.length > 0 ? strippedQuestion : "New session",
          80,
        );
      resources.harnessDb.createSession({
        id: sessionId,
        vaultId,
        title: redactTextK10(rawTitle, knownSecrets),
        runtimeKind: "builtin",
        createdAt: nowIso(),
      });
    }

    const cacheKey = `${vaultId}:${sessionId}`;
    const lineage = resources.harnessDb.getSessionLineage(sessionId);
    const lastTurn = lineage.at(-1);
    let handoffContextRef: ContextRef | undefined;
    if (
      lineage.length > 0 &&
      (lastTurn?.runtimeKind !== "builtin" ||
        existingSession?.runtimeKind !== "builtin")
    ) {
      const prepared = await prepareRuntimeSwitchHandoff({
        harnessDb: resources.harnessDb,
        episodic: resources.episodic,
        blobStore: resources.blobStore,
        sessionId,
        fromRuntime:
          lastTurn?.runtimeKind ?? existingSession?.runtimeKind ?? "acp",
        toRuntime: "builtin",
        knownSecrets,
        nowIso,
      });
      if (prepared !== undefined) {
        handoffContextRef = prepared.contextRef;
      }
      resources.harnessDb.updateSessionRuntimeKind(
        sessionId,
        "builtin",
        nowIso(),
      );
      sessionRuntimes.delete(cacheKey);
    }
    const cachedAcp = acpSessionClients.get(cacheKey);
    if (cachedAcp !== undefined) {
      acpSessionClients.delete(cacheKey);
      await cachedAcp.client.dispose().catch(() => {});
    }

    const runtime = getOrCreateSessionRuntime(
      vaultId,
      sessionId,
      provider,
      resources,
      sessionCaps,
      handoffContextRef,
    );
    const runId = `run-${randomUUID()}`;
    const startedAt = nowIso();
    const abortController = new AbortController();

    const activeRun: ActiveAgentRun = {
      runId,
      vaultId,
      sessionId,
      abortController,
      startedAt,
      status: "running",
      pendingApprovals: new Map(),
      completionPromise: Promise.resolve(
        undefined as unknown as AgentTurnResult,
      ),
    };

    const pluginToolDefinitions: AgentToolDefinition[] = [];
    if (options.pluginManager !== undefined) {
      const scopedRoots = resolveVaultScopedRoots(
        vault.manifest,
        vault.manifestPath,
        options.store,
        env,
      ).roots;
      const activePluginTools =
        options.pluginManager.getActiveContributions().tools;
      for (const entry of activePluginTools) {
        if (BUILTIN_AGENT_TOOL_NAMES.has(entry.tool.name)) {
          continue;
        }
        const caps = entry.tool.requiredCapabilities;
        const primaryOpKind: AgentToolOperationKind =
          entry.tool.operationKind ??
          (caps.includes("process:spawn") || caps.includes("pty:spawn")
            ? "process_spawn"
            : caps.includes("network:outbound")
              ? "external_network"
              : caps.includes("vault:write")
                ? "vault_write"
                : "vault_read");
        const primaryCap =
          primaryOpKind === "process_spawn"
            ? caps.includes("pty:spawn") && !caps.includes("process:spawn")
              ? "pty:spawn"
              : "process:spawn"
            : primaryOpKind === "external_network"
              ? "network:outbound"
              : primaryOpKind === "vault_write"
                ? "vault:write"
                : (caps[0] ?? "vault:read");
        const requiresApproval =
          entry.tool.requiresApproval === true ||
          primaryOpKind !== "vault_read" ||
          caps.some((cap) => cap !== "vault:read");
        pluginToolDefinitions.push({
          name: entry.tool.name,
          description: entry.tool.description,
          parametersSchema: entry.tool.inputSchema,
          operationKind: primaryOpKind,
          capability: primaryCap,
          requiresApproval,
          async execute(args) {
            const turnApprovedCaps = new Set<string>(sessionCaps);
            if (requiresApproval) {
              const primaryLattice = checkLatticeCapability(
                vaultId,
                primaryCap,
                sessionCaps,
              );
              if (primaryLattice.verdict === "deny") {
                return {
                  error: "CAPABILITY_DENIED",
                  capability: primaryCap,
                  reasonCode: primaryLattice.reasonCode,
                };
              }
              turnApprovedCaps.add(primaryCap);
            }
            for (const cap of caps) {
              if (turnApprovedCaps.has(cap)) {
                continue;
              }
              const decision = checkLatticeCapability(
                vaultId,
                cap,
                turnApprovedCaps,
              );
              if (decision.verdict === "deny") {
                return {
                  error: "CAPABILITY_DENIED",
                  capability: cap,
                  reasonCode: decision.reasonCode,
                };
              }
              if (decision.verdict === "prompt") {
                const extraOpKind: AgentToolOperationKind =
                  cap === "process:spawn" || cap === "pty:spawn"
                    ? "process_spawn"
                    : cap === "network:outbound"
                      ? "external_network"
                      : "vault_write";
                const extraDecision = await requestRunApproval(
                  activeRun,
                  vaultId,
                  sessionCaps,
                  {
                    approvalId: `apr-${randomUUID()}`,
                    sessionId,
                    turnId: 0,
                    operationKind: extraOpKind,
                    capability: cap,
                    toolName: entry.tool.name,
                    summary: `Approve ${cap} for plugin tool "${entry.tool.name}".`,
                    argumentsPreview: args,
                  },
                  abortController.signal,
                );
                if (extraDecision === "deny") {
                  return {
                    error: "APPROVAL_DENIED",
                    capability: cap,
                  };
                }
                turnApprovedCaps.add(cap);
                if (extraDecision === "allow_session") {
                  sessionCaps.add(cap);
                }
              } else {
                turnApprovedCaps.add(cap);
              }
            }
            let resolvedSourceRefId =
              typeof args.sourceRefId === "string" &&
              args.sourceRefId.trim().length > 0
                ? args.sourceRefId.trim()
                : undefined;
            if (resolvedSourceRefId === undefined) {
              const rawPath =
                typeof args.filePath === "string"
                  ? args.filePath.trim()
                  : typeof args.targetPath === "string"
                    ? args.targetPath.trim()
                    : typeof args.path === "string"
                      ? args.path.trim()
                      : "";
              if (rawPath.length > 0) {
                const matchesRootBoundary = (
                  candidate: string,
                  root: string,
                ): boolean => {
                  const trimmedRoot = root.replace(/[\\/]+$/, "");
                  if (trimmedRoot.length === 0) {
                    return candidate.startsWith("/");
                  }
                  return (
                    candidate === trimmedRoot ||
                    candidate.startsWith(`${trimmedRoot}/`) ||
                    candidate.startsWith(`${trimmedRoot}\\`)
                  );
                };
                const matchedRoot = scopedRoots.find(
                  (r) =>
                    matchesRootBoundary(rawPath, r.canonicalRoot) ||
                    matchesRootBoundary(rawPath, r.rawDir),
                );
                if (matchedRoot !== undefined) {
                  resolvedSourceRefId = matchedRoot.sourceRef.id;
                }
              }
            }
            const rawOut = await options.pluginManager!.invokePluginTool(
              entry.pluginId,
              entry.tool.name,
              args,
              {
                vaultId,
                sessionId,
                ...(resolvedSourceRefId !== undefined
                  ? { sourceRefId: resolvedSourceRefId }
                  : {}),
                approvedCapabilities: [...turnApprovedCaps],
              },
            );
            if (
              typeof rawOut === "string" ||
              (typeof rawOut === "object" &&
                rawOut !== null &&
                !Array.isArray(rawOut))
            ) {
              return rawOut as string | Record<string, unknown>;
            }
            return { result: rawOut };
          },
        });
      }
    }
    const combinedExtraTools = [
      ...(options.extraTools ?? []),
      ...pluginToolDefinitions,
    ];
    const builtInVaultBaseDir = resolveVaultBaseDir(vault);
    const builtInCanvasContext = resolveBuiltInCanvasContext(
      request.canvasContext,
      vault,
      builtInVaultBaseDir,
    );
    const builtInCanvasTools =
      request.enableBuiltInTools === false
        ? []
        : buildCanvasAgentTools({
            vault,
            env,
            store: options.store,
            sessionCaps,
            checkLatticeCapability,
            ...(builtInCanvasContext !== undefined
              ? { canvasContext: builtInCanvasContext }
              : {}),
            locale: request.locale ?? "en",
            knownSecrets,
          });
    const builtInWorkflowTools =
      request.enableBuiltInTools === false ||
      request.workflowTools === false ||
      options.getWorkflowRuntime === undefined
        ? []
        : await buildWorkflowAgentTools({
            getRuntime: options.getWorkflowRuntime,
            vault,
            env,
            store: options.store,
            sessionCaps,
            checkLatticeCapability,
            locale: request.locale ?? "en",
            knownSecrets,
            ...(builtInCanvasContext !== undefined
              ? {
                  canvasContext: {
                    sourceRefId: builtInCanvasContext.sourceRefId,
                    relativePath: builtInCanvasContext.relativePath,
                    ...(builtInCanvasContext.selection !== undefined
                      ? { selection: builtInCanvasContext.selection }
                      : {}),
                  },
                }
              : {}),
            ...(options.workflowCapabilities !== undefined
              ? { capabilities: options.workflowCapabilities }
              : {}),
            ...(options.workflowHostBudgetCaps !== undefined
              ? { hostBudgetCaps: options.workflowHostBudgetCaps }
              : {}),
            ...(options.selectedWorkflowIds !== undefined
              ? { selectedWorkflowIds: options.selectedWorkflowIds }
              : {}),
            ...(options.workflowRequestApproval !== undefined
              ? { requestApproval: options.workflowRequestApproval }
              : {}),
          });
    const tools =
      request.enableBuiltInTools === false
        ? combinedExtraTools
        : buildVaultTools({
            vault,
            revisionManager: resources.revisionManager,
            sessionCaps,
            sessionId,
            env,
            store: options.store,
            nowIso,
            knownSecrets,
            checkLatticeCapability,
            isAirGapped,
            ptyManager: options.ptyManager,
            processSpawnExecutor: options.processSpawnExecutor,
            externalFetchExecutor: options.externalFetchExecutor,
            fetchFn: options.externalFetchFn ?? options.hostScopedFetch,
            extraTools: [
              ...combinedExtraTools,
              ...builtInCanvasTools,
              ...builtInWorkflowTools,
            ],
          });

    const resolvedActiveSkills: SkillDescriptor[] = [];
    if (
      request.activeSkillNames !== undefined &&
      request.activeSkillNames.length > 0 &&
      options.skillCatalog !== undefined
    ) {
      for (const skillName of request.activeSkillNames) {
        const descriptor = options.skillCatalog.get(skillName);
        if (descriptor !== undefined) {
          resolvedActiveSkills.push(descriptor);
        }
      }
    }

    const executeRun = async (): Promise<AgentTurnResult> => {
      try {
        return await runtime.runTurn({
          question: request.question,
          tools,
          ...(resolvedActiveSkills.length > 0
            ? { activeSkills: resolvedActiveSkills }
            : {}),
          maxOutputTokens: request.maxOutputTokens,
          temperature: request.temperature,
          allowDegradedFallback: request.allowDegradedFallback,
          stream: request.stream,
          l0SpanTopK: request.l0SpanTopK,
          l0SpanBudgetBytes: request.l0SpanBudgetBytes,
          locale: request.locale,
          autoMatchSkills: request.autoMatchSkills,
          signal: abortController.signal,
          ...(options.onConfirmCost !== undefined
            ? {
                onConfirmCost: (estimate) =>
                  options.onConfirmCost!(estimate, {
                    vaultId,
                    sessionId,
                    runId,
                  }),
              }
            : {}),
          requireApprovalForExternalNetwork: provider.kind === "cloud",
          onApprovalRequest: async (approvalReq, signal) => {
            const latticeDecision = checkLatticeCapability(
              vaultId,
              approvalReq.capability,
              sessionCaps,
            );
            if (latticeDecision.verdict === "deny") {
              if (!resources.disposed && activeRun.userDbTurnId !== undefined) {
                resources.episodic.recordDecision({
                  sessionId,
                  turnId: activeRun.userDbTurnId,
                  status: "rejected",
                  title: `Capability denied: ${approvalReq.capability}`,
                  rationale: approvalReq.summary,
                  createdAt: nowIso(),
                });
              }
              return "deny";
            }
            if (latticeDecision.verdict === "allow") {
              return "approve_once";
            }

            if (signal?.aborted) {
              throw new DOMException(
                "The operation was aborted.",
                "AbortError",
              );
            }

            activeRun.status = "awaiting_approval";
            return await new Promise<AgentApprovalDecision>(
              (resolve, reject) => {
                const onAbort = (): void => {
                  activeRun.pendingApprovals.delete(approvalReq.approvalId);
                  if (activeRun.pendingApprovals.size === 0) {
                    activeRun.status = "running";
                  }
                  reject(
                    new DOMException(
                      "The operation was aborted.",
                      "AbortError",
                    ),
                  );
                };
                const entry: PendingApprovalEntry = {
                  approvalId: approvalReq.approvalId,
                  request: approvalReq,
                  resolve: (decision) => {
                    signal?.removeEventListener("abort", onAbort);
                    resolve(decision);
                  },
                  reject: (err) => {
                    signal?.removeEventListener("abort", onAbort);
                    reject(err);
                  },
                };
                activeRun.pendingApprovals.set(approvalReq.approvalId, entry);
                signal?.addEventListener("abort", onAbort, { once: true });
                emitEvent({
                  type: "approval_required",
                  runId,
                  vaultId,
                  sessionId,
                  turnId: approvalReq.turnId,
                  approval: approvalReq,
                  timestamp: nowIso(),
                });
              },
            );
          },
          onEvent: (event: AgentStreamEvent) => {
            if (event.type === "approval_required") {
              // Emitted synchronously after pendingApprovals registration in onApprovalRequest.
              return;
            }
            if (!resources.disposed) {
              const candidateUserDbTurnId = `${sessionId}:turn-${event.turnId}-user`;
              if (
                activeRun.userDbTurnId === undefined &&
                event.type !== "turn_start"
              ) {
                const sessionRow = resources.harnessDb.getSession(sessionId);
                const headTurn =
                  sessionRow?.headTurnId !== null &&
                  sessionRow?.headTurnId !== undefined
                    ? resources.harnessDb.getTurn(sessionRow.headTurnId)
                    : undefined;
                if (
                  headTurn !== undefined &&
                  headTurn.role === "user" &&
                  (headTurn.id === candidateUserDbTurnId ||
                    headTurn.id.startsWith(`${candidateUserDbTurnId}-`))
                ) {
                  activeRun.userDbTurnId = headTurn.id;
                } else if (
                  resources.harnessDb.getTurn(candidateUserDbTurnId) !==
                  undefined
                ) {
                  activeRun.userDbTurnId = candidateUserDbTurnId;
                }
              }

              if (
                event.type === "tool_result" &&
                activeRun.userDbTurnId !== undefined
              ) {
                resources.episodic.recordToolCall({
                  sessionId,
                  turnId: activeRun.userDbTurnId,
                  toolName: event.toolName,
                  callId: event.toolCallId,
                  status: mapToolStatusToEpisodic(event.status),
                  durationMs: event.durationMs,
                  outputPreview: event.outputPreview,
                  blobSha256: event.blobSha256 ?? null,
                  errorCode:
                    event.status === "denied"
                      ? "APPROVAL_DENIED"
                      : event.status === "error"
                        ? extractErrorCodeFromPreview(event.outputPreview)
                        : null,
                  createdAt: event.timestamp,
                });
              } else if (
                event.type === "error" &&
                activeRun.userDbTurnId !== undefined
              ) {
                resources.episodic.recordDecision({
                  sessionId,
                  turnId: activeRun.userDbTurnId,
                  status: event.aborted ? "rejected" : "recorded",
                  title: `Run terminated (${event.code})`,
                  rationale: event.message,
                  createdAt: event.timestamp,
                });
              }
            }

            emitEvent({
              ...event,
              runId,
              vaultId,
              sessionId,
            });
          },
        });
      } finally {
        for (const pending of activeRun.pendingApprovals.values()) {
          pending.reject(
            new DOMException("Agent run ended before approval.", "AbortError"),
          );
        }
        activeRun.pendingApprovals.clear();
        activeRuns.delete(runId);
      }
    };

    const completionPromise = executeRun();
    completionPromise.catch(() => {});

    activeRun.completionPromise = completionPromise;
    activeRuns.set(runId, activeRun);

    return {
      runId,
      sessionId,
      vaultId,
      status: "running",
      startedAt,
    };
  };

  const cancelRun = async (
    request: AgentCancelRunRequest,
  ): Promise<AgentCancelRunResult> => {
    const run = activeRuns.get(request.runId);
    if (run === undefined) {
      return { runId: request.runId, cancelled: false };
    }
    run.abortController.abort(
      new DOMException("Agent run cancelled by caller.", "AbortError"),
    );
    try {
      await run.completionPromise;
    } catch {
      // Expected ABORTED error on cancellation.
    }
    return { runId: request.runId, cancelled: true };
  };

  const resolveApproval = async (
    request: AgentResolveApprovalRequest,
  ): Promise<AgentResolveApprovalResult> => {
    const channel = resolveChannel("agentResolveApproval");
    const run = activeRuns.get(request.runId);
    if (run === undefined) {
      throw createRunnerError(
        "AGENT_RUN_NOT_FOUND",
        `Agent run "${request.runId}" is not active.`,
        channel,
      );
    }
    const pending = run.pendingApprovals.get(request.approvalId);
    if (pending === undefined) {
      throw createRunnerError(
        "AGENT_APPROVAL_NOT_FOUND",
        `Approval request "${request.approvalId}" was not found on run "${request.runId}".`,
        channel,
      );
    }

    run.pendingApprovals.delete(request.approvalId);
    if (run.pendingApprovals.size === 0) {
      run.status = "running";
    }

    const resources = await getOrOpenVaultResources(run.vaultId);
    if (
      request.decision !== "deny" &&
      pending.request.operationKind === "external_network" &&
      isAirGapped()
    ) {
      if (!resources.disposed && run.userDbTurnId !== undefined) {
        resources.episodic.recordDecision({
          sessionId: run.sessionId,
          turnId: run.userDbTurnId,
          status: "rejected",
          title: `Air-gapped lockout blocked ${pending.request.capability}`,
          rationale: pending.request.summary,
          createdAt: nowIso(),
        });
      }
      pending.resolve("deny");
      throw createRunnerError(
        "AIR_GAP_BLOCKED",
        "Air-Gapped mode is active; external network approval cannot be granted.",
        channel,
      );
    }

    if (request.decision === "allow_session") {
      getSessionCapabilities(run.vaultId, run.sessionId).add(
        pending.request.capability,
      );
    }

    if (!resources.disposed && run.userDbTurnId !== undefined) {
      resources.episodic.recordDecision({
        sessionId: run.sessionId,
        turnId: run.userDbTurnId,
        status: request.decision === "deny" ? "rejected" : "accepted",
        title: `Approval ${request.decision}: ${pending.request.capability}`,
        rationale: pending.request.summary,
        createdAt: nowIso(),
      });
    }

    pending.resolve(request.decision);
    return {
      runId: request.runId,
      approvalId: request.approvalId,
      decision: request.decision,
      resolved: true,
    };
  };

  const listSessions = async (
    request: AgentListSessionsRequest = {},
  ): Promise<AgentListSessionsResult> => {
    const channel = resolveChannel("agentListSessions");
    const vault = resolveActiveVaultOrThrow(request.vaultId, channel);
    const vaultId = vault.manifest.id;
    const resources = await getOrOpenVaultResources(vaultId);

    const activeBySession = new Map<string, ActiveAgentRun>();
    for (const run of activeRuns.values()) {
      if (run.vaultId === vaultId) {
        activeBySession.set(run.sessionId, run);
      }
    }

    const rows = resources.harnessDb.listSessions(vaultId);
    const sessions: AgentSessionSummary[] = rows.map((row) => {
      const activeRun = activeBySession.get(row.id);
      const lineage = resources.harnessDb.getSessionLineage(row.id);
      const runtimeKinds = [
        ...new Set(lineage.map((turn) => turn.runtimeKind)),
      ];
      return {
        id: row.id,
        vaultId: row.vaultId,
        title: redactTextK10(row.title, knownSecrets),
        runtimeKind: row.runtimeKind,
        runtimeKinds:
          runtimeKinds.length > 0 ? runtimeKinds : [row.runtimeKind],
        turnCount: lineage.length,
        forkedFromSessionId: row.forkedFromSessionId,
        headTurnId: row.headTurnId,
        pinnedPromptRevisionSha256: row.pinnedPromptRevisionSha256,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        ...(activeRun !== undefined
          ? {
              activeRunId: activeRun.runId,
              activeRunStatus: activeRun.status,
            }
          : {}),
      };
    });

    return {
      vaultId,
      sessions,
    };
  };

  const getSessionHistory = async (
    request: AgentGetSessionHistoryRequest,
  ): Promise<AgentGetSessionHistoryResult> => {
    const channel = resolveChannel("agentGetSessionHistory");
    const vault = resolveActiveVaultOrThrow(request.vaultId, channel);
    const vaultId = vault.manifest.id;
    const resources = await getOrOpenVaultResources(vaultId);

    const existing = resources.harnessDb.getSession(request.sessionId);
    if (existing === undefined || existing.vaultId !== vaultId) {
      throw createRunnerError(
        "AGENT_RUN_NOT_FOUND",
        `Session "${request.sessionId}" does not exist in Vault "${vaultId}".`,
        channel,
      );
    }

    const timeline = resources.episodic.getSessionTimeline(request.sessionId, {
      limit: request.limit,
    });
    const contextRefs = resources.harnessDb.listContextRefs(request.sessionId);

    let activeRunInfo: AgentGetSessionHistoryResult["activeRun"];
    for (const run of activeRuns.values()) {
      if (run.vaultId === vaultId && run.sessionId === request.sessionId) {
        activeRunInfo = {
          runId: run.runId,
          status: run.status,
          pendingApprovalIds: [...run.pendingApprovals.keys()],
        };
        break;
      }
    }

    return {
      vaultId,
      session: {
        ...timeline.session,
        title: redactTextK10(timeline.session.title, knownSecrets),
      },
      turns: timeline.turns,
      decisions: timeline.decisions,
      toolCalls: timeline.toolCalls,
      entries: timeline.entries,
      contextRefs,
      ...(activeRunInfo !== undefined ? { activeRun: activeRunInfo } : {}),
    };
  };

  const inspectContextSession = async (
    request: ContextInspectSessionRequest,
  ): Promise<ContextInspectSessionResult> => {
    const channel = resolveChannel("contextInspectSession");
    const vault = resolveActiveVaultOrThrow(request.vaultId, channel);
    const vaultId = vault.manifest.id;
    const resources = await getOrOpenVaultResources(vaultId);

    const existing = resources.harnessDb.getSession(request.sessionId);
    if (existing === undefined || existing.vaultId !== vaultId) {
      throw createRunnerError(
        "AGENT_RUN_NOT_FOUND",
        `Session "${request.sessionId}" does not exist in Vault "${vaultId}".`,
        channel,
      );
    }

    const redactContent = request.redactContent !== false;
    const allSnapshots = resources.harnessDb.listContextSnapshots(
      request.sessionId,
    );
    const limitedSnapshots =
      request.limit !== undefined
        ? allSnapshots.slice(-request.limit)
        : allSnapshots;
    const snapshots = limitedSnapshots.map((snapshot) =>
      redactContextSnapshotForTransport(snapshot, {
        redactContent,
        knownSecrets,
      }),
    );

    const compactionLogs = resources.harnessDb.listCompactionLogs(
      request.sessionId,
    );
    const revState = resources.revisionManager.getState();
    const rawRevisions = resources.revisionManager.listRevisions({
      limit: 100,
    });
    const promptRevisions: ContextInspectPromptRevisionItem[] =
      rawRevisions.map((rev) => {
        const diff = resources.revisionManager.diffFromParent(rev.sha256);
        const safeRationale = redactContent
          ? rev.rationale.length > 0
            ? "[REDACTED]"
            : ""
          : redactTextK10(scrubContextTextK10(rev.rationale), knownSecrets);
        const safeRules = redactContent
          ? rev.rules.map(() => "[REDACTED]")
          : rev.rules.map((line) =>
              redactTextK10(scrubContextTextK10(line), knownSecrets),
            );
        return {
          sha256: rev.sha256,
          parentRevisionSha256: rev.parentRevisionSha256,
          authorKind: rev.authorKind,
          status: rev.status,
          rationale: safeRationale,
          zone1aBytes: rev.zone1aBytes,
          zone1bBytes: rev.zone1bBytes,
          compiledBytes: rev.zone1aBytes + rev.zone1bBytes,
          approvedBy: rev.approvedBy,
          approvedAt: rev.approvedAt,
          createdAt: rev.createdAt,
          isActive: revState.activeRevisionSha256 === rev.sha256,
          isPendingBoundary:
            revState.pendingNextBoundaryRevisionSha256 === rev.sha256,
          isPinnedToSession: existing.pinnedPromptRevisionSha256 === rev.sha256,
          diffSummary: {
            addedCount: diff.addedCount,
            removedCount: diff.removedCount,
            unchangedCount: diff.unchangedCount,
            ...(!redactContent
              ? {
                  addedLines: diff.lines
                    .filter((l) => l.kind === "added")
                    .map((l) =>
                      redactTextK10(scrubContextTextK10(l.text), knownSecrets),
                    ),
                  removedLines: diff.lines
                    .filter((l) => l.kind === "removed")
                    .map((l) =>
                      redactTextK10(scrubContextTextK10(l.text), knownSecrets),
                    ),
                }
              : {}),
          },
          rules: safeRules,
        };
      });

    let totalEstimatedCostUsd = 0;
    let totalActualCostUsd = 0;
    let totalCacheHitSavingsUsd = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCachedTokens = 0;
    let totalSpilledBlobs = 0;
    for (const snap of allSnapshots) {
      totalEstimatedCostUsd += snap.estimatedCostUsd ?? 0;
      totalActualCostUsd += snap.actualCostUsd ?? 0;
      totalCacheHitSavingsUsd += snap.cacheHitSavingsUsd ?? 0;
      totalInputTokens += snap.inputTokens ?? 0;
      totalOutputTokens += snap.outputTokens ?? 0;
      totalCachedTokens += snap.cachedTokens ?? 0;
      totalSpilledBlobs += snap.spilledBlobCount;
    }
    let totalFreedBytes = 0;
    for (const log of compactionLogs) {
      totalFreedBytes += log.freedBytes;
    }

    return {
      vaultId,
      sessionId: request.sessionId,
      contentRedacted: redactContent,
      pinnedPromptRevisionSha256: existing.pinnedPromptRevisionSha256,
      activePromptRevisionSha256: revState.activeRevisionSha256,
      pendingBoundaryRevisionSha256: revState.pendingNextBoundaryRevisionSha256,
      snapshots,
      compactionLogs,
      promptRevisions,
      totals: {
        snapshotCount: allSnapshots.length,
        totalEstimatedCostUsd:
          Math.round(totalEstimatedCostUsd * 1_000_000) / 1_000_000,
        totalActualCostUsd:
          Math.round(totalActualCostUsd * 1_000_000) / 1_000_000,
        totalCacheHitSavingsUsd:
          Math.round(totalCacheHitSavingsUsd * 1_000_000) / 1_000_000,
        totalInputTokens,
        totalOutputTokens,
        totalCachedTokens,
        totalSpilledBlobs,
        compactionCount: compactionLogs.length,
        totalFreedBytes,
      },
    };
  };

  const inspectContextSnapshot = async (
    request: ContextInspectSnapshotRequest,
  ): Promise<ContextInspectSnapshotResult> => {
    const channel = resolveChannel("contextInspectSnapshot");
    const vault = resolveActiveVaultOrThrow(request.vaultId, channel);
    const vaultId = vault.manifest.id;
    const resources = await getOrOpenVaultResources(vaultId);

    const snapshot = resources.harnessDb.getContextSnapshot(request.turnId);
    if (snapshot === undefined) {
      throw createRunnerError(
        "AGENT_RUN_NOT_FOUND",
        `Context snapshot for turn "${request.turnId}" was not found.`,
        channel,
      );
    }
    const session = resources.harnessDb.getSession(snapshot.sessionId);
    if (session === undefined || session.vaultId !== vaultId) {
      throw createRunnerError(
        "VAULT_SCOPE_VIOLATION",
        `Context snapshot for turn "${request.turnId}" does not belong to Vault "${vaultId}".`,
        channel,
      );
    }

    const redactContent = request.redactContent !== false;
    let rawPreview: ContextSnapshotZonePreview | undefined;
    if (!redactContent && snapshot.previewBlobSha256 !== null) {
      try {
        const previewJson = await resources.blobStore.getText(
          snapshot.previewBlobSha256,
        );
        const parsed: unknown = JSON.parse(previewJson);
        if (typeof parsed === "object" && parsed !== null) {
          const rec = parsed as Readonly<Record<string, unknown>>;
          rawPreview = {
            zone1aText:
              typeof rec.zone1aText === "string" ? rec.zone1aText : "",
            zone1bText:
              typeof rec.zone1bText === "string" ? rec.zone1bText : "",
            zone2Text: typeof rec.zone2Text === "string" ? rec.zone2Text : "",
            zone3Text: typeof rec.zone3Text === "string" ? rec.zone3Text : "",
            ...(typeof rec.compiledPromptText === "string"
              ? { compiledPromptText: rec.compiledPromptText }
              : {}),
          };
        }
      } catch {
        // Leave rawPreview undefined if blob cannot be read or parsed.
      }
    }

    const redactedSnapshot = redactContextSnapshotForTransport(snapshot, {
      redactContent,
      rawPreview,
      knownSecrets,
    });

    const compactionLogs = resources.harnessDb
      .listCompactionLogs(snapshot.sessionId)
      .filter((log) => log.turnId === request.turnId);

    const rawContextRefs = resources.harnessDb.listContextRefs(
      snapshot.sessionId,
      request.turnId,
    );
    const contextRefs: ContextInspectSnapshotRefSummary[] = rawContextRefs.map(
      (refRow) => {
        let parsedRef: Readonly<Record<string, unknown>> | undefined;
        try {
          const parsed: unknown = JSON.parse(refRow.refJson);
          if (typeof parsed === "object" && parsed !== null) {
            parsedRef = parsed as Readonly<Record<string, unknown>>;
          }
        } catch {
          // Ignore malformed refJson cleanly.
        }
        const rawSummary =
          typeof parsedRef?.summary === "string" ? parsedRef.summary : "";
        const toStringList = (val: unknown): string[] =>
          Array.isArray(val)
            ? val.filter((item): item is string => typeof item === "string")
            : [];
        return {
          id: refRow.id,
          kind: refRow.kind,
          byteLength: refRow.byteLength,
          blobSha256: refRow.blobSha256,
          spanSha256:
            typeof parsedRef?.spanSha256 === "string"
              ? parsedRef.spanSha256
              : null,
          toolNames: toStringList(parsedRef?.toolNames),
          touchedDocs: toStringList(parsedRef?.touchedDocs).map((doc) =>
            redactTextK10(doc, knownSecrets),
          ),
          docIds: toStringList(parsedRef?.docIds).map((id) =>
            redactTextK10(id, knownSecrets),
          ),
          commitIds: toStringList(parsedRef?.commitIds),
          summary: redactContent
            ? rawSummary.length > 0
              ? "[REDACTED]"
              : ""
            : redactTextK10(scrubContextTextK10(rawSummary), knownSecrets),
          createdAt: refRow.createdAt,
        };
      },
    );

    const rawToolCalls = resources.episodic.listToolCalls({
      sessionId: snapshot.sessionId,
      turnId: request.turnId,
    });
    const toolCalls: ContextInspectSnapshotToolCallSummary[] = rawToolCalls.map(
      (tc) => ({
        id: tc.id,
        toolName: tc.toolName,
        callId: tc.callId,
        status: tc.status,
        durationMs: tc.durationMs,
        inputPreview: redactContent
          ? tc.inputPreview.length > 0
            ? "[REDACTED]"
            : ""
          : redactTextK10(scrubContextTextK10(tc.inputPreview), knownSecrets),
        outputPreview: redactContent
          ? tc.outputPreview.length > 0
            ? "[REDACTED]"
            : ""
          : redactTextK10(scrubContextTextK10(tc.outputPreview), knownSecrets),
        blobSha256: tc.blobSha256,
        createdAt: tc.createdAt,
      }),
    );

    return {
      vaultId,
      sessionId: snapshot.sessionId,
      turnId: request.turnId,
      contentRedacted: redactContent,
      snapshot: redactedSnapshot,
      compactionLogs,
      contextRefs,
      toolCalls,
    };
  };

  const rollbackPromptRevision = async (
    request: ContextRollbackRevisionRequest,
  ): Promise<ContextRollbackRevisionResult> => {
    const channel = resolveChannel("contextRollbackRevision");
    const vault = resolveActiveVaultOrThrow(request.vaultId, channel);
    const vaultId = vault.manifest.id;
    const resources = await getOrOpenVaultResources(vaultId);

    const applyImmediately = request.applyImmediately !== false;
    let targetSession =
      request.sessionId !== undefined
        ? resources.harnessDb.getSession(request.sessionId)
        : undefined;
    if (
      request.sessionId !== undefined &&
      (targetSession === undefined || targetSession.vaultId !== vaultId)
    ) {
      throw createRunnerError(
        "VAULT_SCOPE_VIOLATION",
        `Session "${request.sessionId}" does not belong to active Vault "${vaultId}".`,
        channel,
      );
    }

    let rolledBack;
    try {
      rolledBack = resources.revisionManager.rollbackToRevision(
        request.revisionId,
        {
          applyImmediately,
          updatedAt: nowIso(),
        },
      );
    } catch (error: unknown) {
      if (error instanceof PromptRevisionError) {
        throw createRunnerError(
          error.code === "REVISION_NOT_FOUND"
            ? "FILE_NOT_FOUND"
            : "INVALID_PAYLOAD",
          error.message,
          channel,
        );
      }
      throw error;
    }

    if (request.sessionId !== undefined && applyImmediately) {
      resources.revisionManager.pinRevisionForSession(request.sessionId, {
        revisionSha256: rolledBack.sha256,
        forceBoundarySwitch: true,
        updatedAt: nowIso(),
      });
      const cachedRuntime = sessionRuntimes.get(
        `${vaultId}:${request.sessionId}`,
      );
      if (cachedRuntime !== undefined) {
        cachedRuntime.applyPromptRevisionNow(rolledBack.sha256);
      }
      targetSession = resources.harnessDb.getSession(request.sessionId);
    }

    const safeReason =
      request.reason !== undefined
        ? redactTextK10(request.reason, knownSecrets)
        : "User-initiated prompt revision rollback";
    if (
      request.sessionId !== undefined &&
      targetSession !== undefined &&
      targetSession.headTurnId !== null
    ) {
      resources.episodic.recordDecision({
        sessionId: request.sessionId,
        turnId: targetSession.headTurnId,
        status: "accepted",
        title: `Prompt revision rollback to ${rolledBack.sha256.slice(0, 12)}`,
        rationale: safeReason,
        metadata: {
          revisionId: rolledBack.sha256,
          applyImmediately,
        },
        createdAt: nowIso(),
      });
    }

    const state = resources.revisionManager.getState();
    return {
      vaultId,
      revisionId: rolledBack.sha256,
      activeRevisionSha256: state.activeRevisionSha256,
      pendingNextBoundaryRevisionSha256:
        state.pendingNextBoundaryRevisionSha256,
      appliedImmediately: applyImmediately,
      ...(request.sessionId !== undefined
        ? { sessionId: request.sessionId }
        : {}),
      ...(request.reason !== undefined ? { reason: safeReason } : {}),
    };
  };

  const getHarnessDatabase = async (
    vaultId?: string,
  ): Promise<HarnessDatabase> => {
    const channel = resolveChannel("harnessDatabase");
    const vault = resolveActiveVaultOrThrow(vaultId, channel);
    const resources = await getOrOpenVaultResources(vault.manifest.id);
    return resources.harnessDb;
  };

  const invalidateSessionRuntime = (
    sessionId: string,
    vaultId?: string,
  ): void => {
    const effectiveVaultId = vaultId ?? options.getActiveVault?.()?.manifest.id;
    if (effectiveVaultId === undefined) {
      return;
    }
    sessionRuntimes.delete(`${effectiveVaultId}:${sessionId}`);
  };

  const waitForRun = async (
    runId: string,
  ): Promise<AgentTurnResult | undefined> => {
    const run = activeRuns.get(runId);
    if (run === undefined) {
      return undefined;
    }
    return await run.completionPromise;
  };

  const subscribe = (listener: AgentRunnerEventSink): (() => void) => {
    sinks.add(listener);
    return () => {
      sinks.delete(listener);
    };
  };

  const disposeVault = (vaultId: string): Promise<void> => {
    const existingDrain = disposingVaults.get(vaultId);
    if (existingDrain !== undefined) {
      return existingDrain;
    }

    const pendingPromises: Promise<unknown>[] = [];
    for (const run of activeRuns.values()) {
      if (run.vaultId === vaultId) {
        pendingPromises.push(run.completionPromise);
        run.abortController.abort(
          new DOMException("Vault closed.", "AbortError"),
        );
      }
    }
    for (const key of [...sessionRuntimes.keys()]) {
      if (key.startsWith(`${vaultId}:`)) {
        sessionRuntimes.delete(key);
      }
    }
    for (const [key, cached] of [...acpSessionClients.entries()]) {
      if (key.startsWith(`${vaultId}:`)) {
        acpSessionClients.delete(key);
        pendingPromises.push(cached.client.dispose().catch(() => {}));
      }
    }
    for (const key of [...sessionAllowedCapabilities.keys()]) {
      if (key.startsWith(`${vaultId}:`)) {
        sessionAllowedCapabilities.delete(key);
      }
    }
    const handle = vaultResources.get(vaultId);
    if (handle === undefined) {
      if (pendingPromises.length === 0) {
        return Promise.resolve();
      }
      return Promise.allSettled(pendingPromises).then(() => undefined);
    }

    vaultResources.delete(vaultId);
    if (pendingPromises.length === 0) {
      handle.disposed = true;
      handle.harnessDb.close();
      return Promise.resolve();
    }

    const drainPromise = Promise.allSettled(pendingPromises)
      .then(() => {
        handle.disposed = true;
        handle.harnessDb.close();
      })
      .finally(() => {
        disposingVaults.delete(vaultId);
      });
    disposingVaults.set(vaultId, drainPromise);
    return drainPromise;
  };

  const disposeAll = (): Promise<void> => {
    const pendingPromises: Promise<unknown>[] = [];
    for (const run of activeRuns.values()) {
      pendingPromises.push(run.completionPromise);
      run.abortController.abort(
        new DOMException("Agent session runner disposed.", "AbortError"),
      );
    }
    const handles = [...vaultResources.values()];
    const acpClientsToDispose = [...acpSessionClients.values()];
    vaultResources.clear();
    sessionRuntimes.clear();
    acpSessionClients.clear();
    sessionAllowedCapabilities.clear();
    sinks.clear();

    for (const cached of acpClientsToDispose) {
      pendingPromises.push(cached.client.dispose().catch(() => {}));
    }

    if (pendingPromises.length === 0) {
      for (const handle of handles) {
        handle.disposed = true;
        handle.harnessDb.close();
      }
      return Promise.resolve();
    }

    return Promise.allSettled([
      ...pendingPromises,
      ...disposingVaults.values(),
    ]).then(() => {
      for (const handle of handles) {
        handle.disposed = true;
        handle.harnessDb.close();
      }
    });
  };

  return {
    startRun,
    cancelRun,
    resolveApproval,
    listSessions,
    getSessionHistory,
    inspectContextSession,
    inspectContextSnapshot,
    rollbackPromptRevision,
    getHarnessDatabase,
    invalidateSessionRuntime,
    waitForRun,
    subscribe,
    disposeVault,
    disposeAll,
  };
}
