import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  createBuiltInAgentRuntime,
  createPromptRevisionManager,
  type AgentApprovalDecision,
  type AgentApprovalRequest,
  type AgentFetchFn,
  type AgentStreamEvent,
  type AgentTurnResult,
  type BuiltInAgentRuntime,
  type PromptRevisionManager,
} from "@kveria/agent";
import {
  computeManifestSha256,
  evaluateCapabilityAccess,
  resolveHarnessStoragePaths,
  resolveVaultStoragePaths,
  truncateUtf8OnCharBoundary,
  type AgentBudgetPolicy,
  type AgentProviderConfig,
  type AgentToolDefinition,
  type CapabilityAccessDecision,
  type CapabilityAccessRequest,
  type CapabilityGrantMode,
  type DialogueEntry,
  type EnvMap,
  type EvidenceCard,
  type ProfileConfig,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import type { HostScopedFetchFn } from "@kveria/plugin-host";
import {
  grepVaultSources,
  runKvcsQcceQuery,
  type L0SourceSpan,
} from "@kveria/retrieval";
import {
  assertSourceRefWritable,
  createEpisodicMemoryStore,
  createVaultBlobStore,
  openHarnessDatabase,
  openKvcsVaultLedger,
  openVaultDatabase,
  redactSecretsAndPaths,
  resolveVaultMounts,
  VaultTargetError,
  type EpisodicMemoryStore,
  type HarnessDatabase,
  type HarnessTurnRecord,
  type ToolCallStatus,
  type VaultBlobStore,
} from "@kveria/storage";
import { IPC_CHANNELS } from "./ipc-channels.ts";
import {
  IpcProtocolError,
  type AgentCancelRunRequest,
  type AgentCancelRunResult,
  type AgentGetSessionHistoryRequest,
  type AgentGetSessionHistoryResult,
  type AgentListSessionsRequest,
  type AgentListSessionsResult,
  type AgentResolveApprovalRequest,
  type AgentResolveApprovalResult,
  type AgentRunnerStreamEvent,
  type AgentSessionSummary,
  type AgentStartRunRequest,
  type AgentStartRunResult,
} from "./ipc-protocol.ts";
import type { PtySessionManager } from "./pty/types.ts";
import { redactSecretsForLog } from "./security/scoped-fetch.ts";
import {
  writeFileAtomicallyClean,
  type XdgPersistenceStore,
} from "./xdg-store.ts";

const AGENT_PLUGIN_ID = "kveria.desktop.agent";
const AGENT_CAPABILITIES: readonly string[] = [
  "vault:read",
  "vault:write",
  "prompt:propose",
  "process:spawn",
  "network:outbound",
];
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

/** Active Vault context descriptor supplied to `createAgentSessionRunner`. */
export interface ActiveVaultDescriptor {
  readonly manifest: VaultManifest;
  readonly manifestPath: string | null;
}

/** Option 3A capability posture policy governing Main-process agent execution. */
export interface AgentCapabilityPolicy {
  readonly vaultRead?: CapabilityGrantMode;
  readonly vaultWrite?: CapabilityGrantMode;
  readonly promptPropose?: CapabilityGrantMode;
  readonly processSpawn?: CapabilityGrantMode;
  readonly networkOutbound?: CapabilityGrantMode;
  readonly globalAgentEnabled?: boolean;
  readonly allowedVaultIds?: readonly string[];
  readonly runtimeSandboxPassed?: boolean;
  readonly capabilityEvaluator?: (
    request: CapabilityAccessRequest,
  ) => CapabilityAccessDecision;
}

/** Custom process spawn executor override used for `process_spawn` tools in tests/host. */
export type AgentProcessSpawnExecutor = (
  input: {
    readonly command: string;
    readonly args: readonly string[];
    readonly cwd: string;
  },
  signal?: AbortSignal,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

/** Custom external network executor override used for `external_network` tools in tests/host. */
export type AgentExternalFetchExecutor = (
  input: {
    readonly url: string;
    readonly method: string;
  },
  signal?: AbortSignal,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

/** Event sink callback subscribed to `AgentSessionRunner` live stream events. */
export type AgentRunnerEventSink = (event: AgentRunnerStreamEvent) => void;

/** Configuration options accepted by `createAgentSessionRunner`. */
export interface AgentSessionRunnerOptions {
  readonly env?: EnvMap;
  readonly store?: XdgPersistenceStore;
  readonly nowIso?: () => string;
  readonly getActiveVault?: () => ActiveVaultDescriptor | null;
  readonly getActiveProfile?: () => ProfileConfig | null;
  readonly ptyManager?: PtySessionManager;
  readonly defaultProvider?: AgentProviderConfig;
  readonly budgetPolicy?: AgentBudgetPolicy;
  readonly frozenSystemRules?: readonly string[];
  readonly capabilityPolicy?: AgentCapabilityPolicy;
  readonly fetchFn?: AgentFetchFn;
  readonly hostScopedFetch?: HostScopedFetchFn;
  readonly harnessDatabaseFactory?: (
    vaultId: string,
    filename: string,
  ) => Promise<HarnessDatabase>;
  readonly processSpawnExecutor?: AgentProcessSpawnExecutor;
  readonly externalFetchExecutor?: AgentExternalFetchExecutor;
  readonly extraTools?: readonly AgentToolDefinition[];
  readonly knownSecrets?: readonly string[];
}

/** Resident Electron Main-Process Core Session Runner backed by `harness.sqlite`. */
export interface AgentSessionRunner {
  startRun(request: AgentStartRunRequest): Promise<AgentStartRunResult>;
  cancelRun(request: AgentCancelRunRequest): Promise<AgentCancelRunResult>;
  resolveApproval(
    request: AgentResolveApprovalRequest,
  ): Promise<AgentResolveApprovalResult>;
  listSessions(
    request?: AgentListSessionsRequest,
  ): Promise<AgentListSessionsResult>;
  getSessionHistory(
    request: AgentGetSessionHistoryRequest,
  ): Promise<AgentGetSessionHistoryResult>;
  waitForRun(runId: string): Promise<AgentTurnResult | undefined>;
  subscribe(listener: AgentRunnerEventSink): () => void;
  disposeVault(vaultId: string): void;
  disposeAll(): void;
}

interface VaultHarnessResources {
  readonly vaultId: string;
  readonly harnessDb: HarnessDatabase;
  readonly episodic: EpisodicMemoryStore;
  readonly blobStore: VaultBlobStore;
  readonly revisionManager: PromptRevisionManager;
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
  readonly completionPromise: Promise<AgentTurnResult>;
}

interface ScopedVaultRoot {
  readonly sourceRef: SourceRef;
  readonly rawDir: string;
  readonly canonicalRoot: string;
}

function redactTextK10(raw: string, knownSecrets: readonly string[]): string {
  const step1 = redactSecretsForLog(raw, knownSecrets);
  return redactSecretsAndPaths(step1, {
    redactSecrets: true,
    redactPaths: true,
    knownSecrets,
  });
}

function redactUnknownK10(
  value: unknown,
  knownSecrets: readonly string[],
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === "string") {
    return redactTextK10(value, knownSecrets);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    return value.map((item) => redactUnknownK10(item, knownSecrets, seen));
  }
  if (typeof value === "object" && value !== null) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        typeof v === "string" &&
        /pass(?:word|phrase)?|secret|token|api[_-]?key|authorization/i.test(k)
      ) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactUnknownK10(v, knownSecrets, seen);
      }
    }
    return out;
  }
  return value;
}

function redactEvidenceCard(
  card: EvidenceCard,
  knownSecrets: readonly string[],
): EvidenceCard {
  return {
    ...card,
    sourceId: redactTextK10(card.sourceId, knownSecrets),
    excerpt: redactTextK10(card.excerpt, knownSecrets),
  };
}

function redactL0Span(
  span: L0SourceSpan,
  knownSecrets: readonly string[],
): L0SourceSpan {
  return {
    ...span,
    relativePath: redactTextK10(span.relativePath, knownSecrets),
    quote: redactTextK10(span.quote, knownSecrets),
  };
}

/**
 * Applies strict KVCS K-10 secret and host-path redaction to an outbound
 * `AgentRunnerStreamEvent` before dispatching across Electron IPC.
 *
 * @param event Raw stream event produced by the runtime and runner.
 * @param knownSecrets Optional explicit secret literals to scrub.
 * @returns K-10 redacted stream event safe for renderer transport.
 */
export function redactAgentRunnerStreamEvent(
  event: AgentRunnerStreamEvent,
  knownSecrets: readonly string[] = [],
): AgentRunnerStreamEvent {
  switch (event.type) {
    case "turn_start":
      return {
        ...event,
        questionPreview: redactTextK10(event.questionPreview, knownSecrets),
      };
    case "cost_estimate":
      return event;
    case "text_delta":
      return {
        ...event,
        delta: redactTextK10(event.delta, knownSecrets),
      };
    case "thinking_delta":
      return {
        ...event,
        delta: redactTextK10(event.delta, knownSecrets),
      };
    case "tool_call":
      return {
        ...event,
        toolCall: {
          ...event.toolCall,
          argumentsJson: redactTextK10(
            event.toolCall.argumentsJson,
            knownSecrets,
          ),
          ...(event.toolCall.parsedArguments !== undefined
            ? {
                parsedArguments: redactUnknownK10(
                  event.toolCall.parsedArguments,
                  knownSecrets,
                ) as Record<string, unknown>,
              }
            : {}),
        },
      };
    case "approval_required":
      return {
        ...event,
        approval: {
          ...event.approval,
          summary: redactTextK10(event.approval.summary, knownSecrets),
          ...(event.approval.target !== undefined
            ? { target: redactTextK10(event.approval.target, knownSecrets) }
            : {}),
          ...(event.approval.argumentsPreview !== undefined
            ? {
                argumentsPreview: redactUnknownK10(
                  event.approval.argumentsPreview,
                  knownSecrets,
                ) as Readonly<Record<string, unknown>>,
              }
            : {}),
        },
      };
    case "tool_result":
      return {
        ...event,
        outputPreview: redactTextK10(event.outputPreview, knownSecrets),
      };
    case "citations":
      return {
        ...event,
        evidenceCards: event.evidenceCards.map((c) =>
          redactEvidenceCard(c, knownSecrets),
        ),
        ...(event.l0Spans !== undefined
          ? {
              l0Spans: event.l0Spans.map((s) => redactL0Span(s, knownSecrets)),
            }
          : {}),
      };
    case "usage_actual":
      return event;
    case "turn_end":
      return {
        ...event,
        answer: redactTextK10(event.answer, knownSecrets),
        ...(event.statusBanner !== undefined
          ? { statusBanner: redactTextK10(event.statusBanner, knownSecrets) }
          : {}),
      };
    case "error":
      return {
        ...event,
        message: redactTextK10(event.message, knownSecrets),
      };
  }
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

function hasSymlinkBetween(rootDir: string, targetPath: string): boolean {
  const rel = relative(rootDir, targetPath);
  if (rel.length === 0) {
    return false;
  }
  const segments = rel.split(/[\\/]+/).filter((s) => s.length > 0);
  let cursor = rootDir;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    if (!existsSync(cursor)) {
      break;
    }
    if (lstatSync(cursor).isSymbolicLink()) {
      return true;
    }
  }
  return false;
}

function isInsideCanonicalRoot(
  candidatePath: string,
  canonicalRoot: string,
  allowEqual: boolean,
): boolean {
  if (allowEqual && candidatePath === canonicalRoot) {
    return true;
  }
  return candidatePath.startsWith(`${canonicalRoot}${sep}`);
}

function resolveVaultScopedRoots(
  manifest: VaultManifest,
  manifestPath: string | null,
  store: XdgPersistenceStore | undefined,
  env: EnvMap,
): {
  readonly vaultBaseDir: string;
  readonly roots: readonly ScopedVaultRoot[];
} {
  const vaultBaseDir =
    manifestPath !== null
      ? dirname(manifestPath)
      : store !== undefined
        ? dirname(store.resolveVaultManifestPath(manifest.id))
        : process.cwd();
  const mountReport = resolveVaultMounts({
    manifest,
    vaultBaseDir,
    env,
  });
  const sourceById = new Map(manifest.sources.map((src) => [src.id, src]));
  const roots: ScopedVaultRoot[] = [];
  for (const mount of mountReport.sources) {
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      continue;
    }
    const src = sourceById.get(mount.sourceRefId);
    if (src === undefined || !existsSync(mount.resolvedPath)) {
      continue;
    }
    const stat = lstatSync(mount.resolvedPath);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      continue;
    }
    roots.push({
      sourceRef: src,
      rawDir: mount.resolvedPath,
      canonicalRoot: realpathSync(mount.resolvedPath),
    });
  }
  return { vaultBaseDir, roots };
}

function resolveConfinedRelativeOrAbsoluteTarget(
  rawPath: string,
  roots: readonly ScopedVaultRoot[],
  sourceRefId?: string,
): {
  readonly canonicalPath: string;
  readonly root: ScopedVaultRoot;
  readonly relativePosixPath: string;
} {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    throw new Error("Path must be a non-empty NUL-free string.");
  }
  if (trimmed.split(/[\\/]+/).includes("..")) {
    throw new Error("Path must not contain '..' traversal segments.");
  }

  const candidateRoots =
    sourceRefId !== undefined
      ? roots.filter((r) => r.sourceRef.id === sourceRefId)
      : roots;
  if (candidateRoots.length === 0) {
    throw new Error("No matching Vault SourceRef root is available.");
  }

  if (isAbsolute(trimmed)) {
    const resolvedTarget = resolve(trimmed);
    for (const root of candidateRoots) {
      const parentDir = dirname(resolvedTarget);
      if (!existsSync(parentDir)) {
        continue;
      }
      const parentStat = lstatSync(parentDir);
      if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
        continue;
      }
      const realParent = realpathSync(parentDir);
      if (
        !isInsideCanonicalRoot(realParent, root.canonicalRoot, true) ||
        hasSymlinkBetween(root.canonicalRoot, realParent)
      ) {
        continue;
      }
      const candidatePath = existsSync(resolvedTarget)
        ? (() => {
            if (lstatSync(resolvedTarget).isSymbolicLink()) {
              throw new Error("Symlink targets are forbidden inside Vault.");
            }
            return realpathSync(resolvedTarget);
          })()
        : join(realParent, resolvedTarget.slice(parentDir.length + 1));
      if (isInsideCanonicalRoot(candidatePath, root.canonicalRoot, false)) {
        return {
          canonicalPath: candidatePath,
          root,
          relativePosixPath: relative(
            root.canonicalRoot,
            candidatePath,
          ).replace(/\\/g, "/"),
        };
      }
    }
    throw new Error(
      "Absolute path resides outside active Vault SourceRef scope.",
    );
  }

  const targetRoot = candidateRoots[0]!;
  const joined = resolve(targetRoot.canonicalRoot, trimmed);
  if (!isInsideCanonicalRoot(joined, targetRoot.canonicalRoot, false)) {
    throw new Error("Relative path escapes Vault SourceRef root.");
  }
  if (existsSync(joined) && lstatSync(joined).isSymbolicLink()) {
    throw new Error("Symlink targets are forbidden inside Vault.");
  }
  if (hasSymlinkBetween(targetRoot.canonicalRoot, joined)) {
    throw new Error("Symlink traversal detected inside Vault.");
  }
  return {
    canonicalPath: joined,
    root: targetRoot,
    relativePosixPath: relative(targetRoot.canonicalRoot, joined).replace(
      /\\/g,
      "/",
    ),
  };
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

/**
 * Instantiates the resident Electron Main-Process Core Session Runner backed by
 * per-Vault `harness.sqlite` (`HarnessDatabase`, `EpisodicMemoryStore`, and
 * `VaultBlobStore`), Option 3A capability lattice gating, and K-10 redaction.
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

  const vaultResources = new Map<string, VaultHarnessResources>();
  const sessionRuntimes = new Map<string, BuiltInAgentRuntime>();
  const sessionAllowedCapabilities = new Map<string, Set<string>>();
  const activeRuns = new Map<string, ActiveAgentRun>();
  const sinks = new Set<AgentRunnerEventSink>();

  const k10Error = (
    code: IpcProtocolError["code"],
    rawMessage: string,
    channel: string,
  ): IpcProtocolError =>
    new IpcProtocolError(
      code,
      redactTextK10(rawMessage, knownSecrets),
      channel,
    );

  const emitEvent = (event: AgentRunnerStreamEvent): void => {
    const safeEvent = redactAgentRunnerStreamEvent(event, knownSecrets);
    for (const sink of sinks) {
      try {
        sink(safeEvent);
      } catch {
        // Isolate subscriber failures from Main-process session persistence.
      }
    }
  };

  const resolveActiveVaultOrThrow = (
    requestedVaultId: string | undefined,
    channel: string,
  ): ActiveVaultDescriptor => {
    const active = options.getActiveVault?.() ?? null;
    if (active === null) {
      throw k10Error(
        "VAULT_SCOPE_VIOLATION",
        "No active Vault is open for agent execution.",
        channel,
      );
    }
    if (
      requestedVaultId !== undefined &&
      requestedVaultId !== active.manifest.id
    ) {
      throw k10Error(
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
    const existing = vaultResources.get(vaultId);
    if (existing !== undefined) {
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
        return policy?.processSpawn ?? "prompt";
      case "network:outbound":
        return policy?.networkOutbound ?? "prompt";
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

  const buildVaultTools = (
    vault: ActiveVaultDescriptor,
    resources: VaultHarnessResources,
    sessionCaps: ReadonlySet<string>,
  ): readonly AgentToolDefinition[] => {
    const { vaultBaseDir, roots } = resolveVaultScopedRoots(
      vault.manifest,
      vault.manifestPath,
      options.store,
      env,
    );

    const vaultSearchTool: AgentToolDefinition = {
      name: "vault_search",
      description:
        "Read-only search across the active Vault using literal/regex grep and FTS5/QCCE when available.",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        properties: {
          query: { type: "string" },
          maxMatches: { type: "integer" },
        },
        required: ["query"],
      },
      async execute(args) {
        const readDecision = checkLatticeCapability(
          vault.manifest.id,
          "vault:read",
          sessionCaps,
        );
        if (readDecision.verdict !== "allow") {
          return {
            error: "CAPABILITY_DENIED",
            capability: "vault:read",
            reasonCode: readDecision.reasonCode,
          };
        }
        const query = typeof args.query === "string" ? args.query.trim() : "";
        if (query.length === 0) {
          return { error: "INVALID_QUERY" };
        }
        const maxMatches =
          typeof args.maxMatches === "number" &&
          Number.isInteger(args.maxMatches) &&
          args.maxMatches > 0
            ? Math.min(args.maxMatches, 50)
            : 20;

        const grepResult = grepVaultSources({
          manifest: vault.manifest,
          pattern: query,
          mode: "literal",
          caseSensitive: false,
          maxMatches,
          env,
          vaultBaseDir,
        });

        const safeMatches = grepResult.matches.map((m) => ({
          sourceRefId: m.sourceRefId,
          relativePath: m.relativePath,
          line: m.line,
          column: m.column,
          lineText: redactTextK10(m.lineText, knownSecrets),
        }));

        const vaultStoragePaths = resolveVaultStoragePaths(
          vault.manifest.id,
          env,
        );
        let qcceCardCount = 0;
        if (existsSync(vaultStoragePaths.databaseFile)) {
          let vaultDb:
            Awaited<ReturnType<typeof openVaultDatabase>> | undefined;
          let ledger:
            Awaited<ReturnType<typeof openKvcsVaultLedger>> | undefined;
          try {
            vaultDb = await openVaultDatabase({
              filename: vaultStoragePaths.databaseFile,
              readonly: true,
              nowIso,
            });
            ledger = await openKvcsVaultLedger({
              repoId: vault.manifest.id,
              database: vaultDb,
              nowIso,
            });
            const qcce = runKvcsQcceQuery({
              ledger,
              database: vaultDb,
              question: query,
              maxCards: 6,
            });
            qcceCardCount = qcce.cards.length;
          } catch {
            qcceCardCount = 0;
          } finally {
            try {
              ledger?.close();
            } finally {
              vaultDb?.close();
            }
          }
        }

        return {
          vaultId: vault.manifest.id,
          matches: safeMatches,
          totalMatches: grepResult.totalMatches,
          qcceCardCount,
        };
      },
    };

    const vaultReadNoteTool: AgentToolDefinition = {
      name: "vault_read_note",
      description:
        "Read-only note inspection confined strictly to active Vault SourceRefs.",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        properties: {
          relativePath: { type: "string" },
          sourceRefId: { type: "string" },
        },
        required: ["relativePath"],
      },
      execute(args) {
        const readDecision = checkLatticeCapability(
          vault.manifest.id,
          "vault:read",
          sessionCaps,
        );
        if (readDecision.verdict !== "allow") {
          return {
            error: "CAPABILITY_DENIED",
            capability: "vault:read",
            reasonCode: readDecision.reasonCode,
          };
        }
        const rawPath =
          typeof args.relativePath === "string"
            ? args.relativePath
            : typeof args.filePath === "string"
              ? args.filePath
              : "";
        const sourceRefId =
          typeof args.sourceRefId === "string" ? args.sourceRefId : undefined;
        try {
          const target = resolveConfinedRelativeOrAbsoluteTarget(
            rawPath,
            roots,
            sourceRefId,
          );
          if (!existsSync(target.canonicalPath)) {
            return { error: "FILE_NOT_FOUND", path: target.relativePosixPath };
          }
          const content = readFileSync(target.canonicalPath, "utf8");
          return {
            vaultId: vault.manifest.id,
            sourceRefId: target.root.sourceRef.id,
            relativePath: target.relativePosixPath,
            content: redactTextK10(content, knownSecrets),
          };
        } catch (error) {
          return {
            error: "VAULT_SCOPE_VIOLATION",
            message: redactTextK10(
              error instanceof Error ? error.message : String(error),
              knownSecrets,
            ),
          };
        }
      },
    };

    const vaultWriteNoteTool: AgentToolDefinition = {
      name: "vault_write_note",
      description:
        "Write or update a Markdown note inside a writable active Vault SourceRef (requires approval).",
      operationKind: "vault_write",
      capability: "vault:write",
      requiresApproval: true,
      parametersSchema: {
        type: "object",
        properties: {
          relativePath: { type: "string" },
          content: { type: "string" },
          sourceRefId: { type: "string" },
        },
        required: ["relativePath", "content"],
      },
      execute(args) {
        const rawPath =
          typeof args.relativePath === "string"
            ? args.relativePath
            : typeof args.filePath === "string"
              ? args.filePath
              : "";
        const content = typeof args.content === "string" ? args.content : "";
        const sourceRefId =
          typeof args.sourceRefId === "string" ? args.sourceRefId : undefined;
        try {
          const target = resolveConfinedRelativeOrAbsoluteTarget(
            rawPath,
            roots,
            sourceRefId,
          );
          assertSourceRefWritable(
            target.root.sourceRef,
            target.relativePosixPath,
          );
          mkdirSync(dirname(target.canonicalPath), { recursive: true });
          writeFileAtomicallyClean(target.canonicalPath, content);
          return {
            ok: true,
            vaultId: vault.manifest.id,
            sourceRefId: target.root.sourceRef.id,
            relativePath: target.relativePosixPath,
            byteLength: Buffer.byteLength(content, "utf8"),
          };
        } catch (error) {
          const code =
            error instanceof VaultTargetError
              ? error.code
              : "VAULT_WRITE_FAILED";
          return {
            error: code,
            message: redactTextK10(
              error instanceof Error ? error.message : String(error),
              knownSecrets,
            ),
          };
        }
      },
    };

    const proposePromptRevisionTool: AgentToolDefinition = {
      name: "propose_prompt_revision",
      description:
        "Propose a Zone 1b policy revision via PromptRevisionManager without activating mid-task (requires approval).",
      operationKind: "prompt_proposal",
      capability: "prompt:propose",
      requiresApproval: true,
      parametersSchema: {
        type: "object",
        properties: {
          rules: { type: "array", items: { type: "string" } },
          rationale: { type: "string" },
          preferenceOnly: { type: "boolean" },
        },
        required: ["rules", "rationale"],
      },
      execute(args) {
        const rawRules = Array.isArray(args.rules)
          ? args.rules.filter((r): r is string => typeof r === "string")
          : [];
        const rationale =
          typeof args.rationale === "string" ? args.rationale : "";
        const preferenceOnly = args.preferenceOnly === true;
        const proposal = resources.revisionManager.proposeRevision({
          rules: rawRules,
          rationale,
          authorKind: "agent",
          preferenceOnly,
        });
        return {
          sha256: proposal.revision.sha256,
          status: proposal.status,
          autoApproved: proposal.autoApproved,
          deduplicated: proposal.deduplicated,
          hasChanges: proposal.diff.hasChanges,
        };
      },
    };

    const spawnCommandTool: AgentToolDefinition = {
      name: "spawn_command",
      description:
        "Execute a bounded subprocess command scoped to the Vault (requires approval).",
      operationKind: "process_spawn",
      capability: "process:spawn",
      requiresApproval: true,
      parametersSchema: {
        type: "object",
        properties: {
          command: { type: "string" },
          args: { type: "array", items: { type: "string" } },
        },
        required: ["command"],
      },
      async execute(args, signal) {
        const command =
          typeof args.command === "string" ? args.command.trim() : "";
        const cmdArgs = Array.isArray(args.args)
          ? args.args.filter((a): a is string => typeof a === "string")
          : [];
        const defaultCwd = roots[0]?.canonicalRoot ?? vaultBaseDir;
        if (options.processSpawnExecutor !== undefined) {
          return await options.processSpawnExecutor(
            { command, args: cmdArgs, cwd: defaultCwd },
            signal,
          );
        }
        if (options.ptyManager !== undefined) {
          const opened = await options.ptyManager.openSession({
            command,
            args: cmdArgs,
            cwd: defaultCwd,
          });
          return {
            sessionId: opened.sessionId,
            pid: opened.pid,
            command: opened.command,
          };
        }
        return {
          error: "SPAWN_EXECUTOR_UNAVAILABLE",
          command,
        };
      },
    };

    const externalFetchTool: AgentToolDefinition = {
      name: "external_fetch",
      description:
        "Issue a bounded external HTTP(S) GET request when permitted by capability policy and air-gap posture (requires approval).",
      operationKind: "external_network",
      capability: "network:outbound",
      requiresApproval: true,
      parametersSchema: {
        type: "object",
        properties: {
          url: { type: "string" },
          method: { type: "string" },
        },
        required: ["url"],
      },
      async execute(args, signal) {
        if (isAirGapped()) {
          return { error: "AIR_GAP_BLOCKED" };
        }
        const urlStr = typeof args.url === "string" ? args.url.trim() : "";
        const method =
          typeof args.method === "string" && args.method.trim().length > 0
            ? args.method.trim().toUpperCase()
            : "GET";
        if (options.externalFetchExecutor !== undefined) {
          return await options.externalFetchExecutor(
            { url: urlStr, method },
            signal,
          );
        }
        if (options.fetchFn !== undefined) {
          const resp = await (
            options.fetchFn as (
              u: string,
              init?: RequestInit,
            ) => Promise<Response>
          )(urlStr, { method, signal });
          const body = await resp.text();
          return {
            ok: resp.ok,
            status: resp.status,
            bodyPreview: redactTextK10(
              truncateUtf8OnCharBoundary(body, 2048),
              knownSecrets,
            ),
          };
        }
        return { error: "EXTERNAL_FETCH_UNAVAILABLE" };
      },
    };

    const builtIns: AgentToolDefinition[] = [
      vaultSearchTool,
      vaultReadNoteTool,
      vaultWriteNoteTool,
      proposePromptRevisionTool,
      spawnCommandTool,
      externalFetchTool,
    ];
    if (options.extraTools !== undefined && options.extraTools.length > 0) {
      builtIns.push(...options.extraTools);
    }
    return builtIns;
  };

  const getOrCreateSessionRuntime = (
    vaultId: string,
    sessionId: string,
    provider: AgentProviderConfig,
    resources: VaultHarnessResources,
    sessionCaps: ReadonlySet<string>,
  ): BuiltInAgentRuntime => {
    const cacheKey = `${vaultId}:${sessionId}`;
    const existing = sessionRuntimes.get(cacheKey);
    if (
      existing !== undefined &&
      existing.provider.id === provider.id &&
      existing.provider.model === provider.model &&
      existing.provider.baseUrl === provider.baseUrl &&
      existing.provider.kind === provider.kind
    ) {
      return existing;
    }

    const lineage = resources.harnessDb.getSessionLineage(sessionId);
    const runtime = createBuiltInAgentRuntime({
      provider,
      budgetPolicy,
      frozenSystemRules,
      promptRevisionManager: resources.revisionManager,
      harnessDatabase: resources.harnessDb,
      blobStore: resources.blobStore,
      sessionId,
      vaultId,
      fetchFn: options.fetchFn,
      hostScopedFetch: options.hostScopedFetch,
      nowIso,
      initialDialogue: lineageToInitialDialogue(lineage),
      initialTurnCounter: parseMaxTurnNumberFromLineage(lineage),
      initialApprovedCapabilities: [...sessionCaps],
      redactPersistedText: (text) => redactTextK10(text, knownSecrets),
    });
    sessionRuntimes.set(cacheKey, runtime);
    return runtime;
  };

  const startRun = async (
    request: AgentStartRunRequest,
  ): Promise<AgentStartRunResult> => {
    const channel = IPC_CHANNELS.agentStartRun;
    const vault = resolveActiveVaultOrThrow(request.vaultId, channel);
    const vaultId = vault.manifest.id;

    const provider = request.provider ?? options.defaultProvider;
    if (provider === undefined) {
      throw k10Error(
        "INVALID_PAYLOAD",
        "No agent provider configuration was supplied or configured in profile.",
        channel,
      );
    }

    const sessionId = request.sessionId ?? `sess-${randomUUID()}`;
    const sessionCaps = getSessionCapabilities(vaultId, sessionId);

    const readDecision = checkLatticeCapability(
      vaultId,
      "vault:read",
      sessionCaps,
    );
    if (readDecision.verdict === "deny") {
      throw k10Error(
        "AGENT_CAPABILITY_DENIED",
        `Capability "vault:read" denied at ${readDecision.blockingLayer ?? "lattice"} (${readDecision.reasonCode}).`,
        channel,
      );
    }

    if (provider.kind === "cloud" && isAirGapped()) {
      throw k10Error(
        "AIR_GAP_BLOCKED",
        `Cloud provider "${provider.id}" is blocked while Air-Gapped mode is active.`,
        channel,
      );
    }

    if (provider.kind === "cloud") {
      const netDecision = checkLatticeCapability(
        vaultId,
        "network:outbound",
        sessionCaps,
      );
      if (netDecision.verdict === "deny") {
        throw k10Error(
          "AGENT_CAPABILITY_DENIED",
          `Capability "network:outbound" denied at ${netDecision.blockingLayer ?? "lattice"} (${netDecision.reasonCode}).`,
          channel,
        );
      }
    }

    for (const active of activeRuns.values()) {
      if (active.vaultId === vaultId && active.sessionId === sessionId) {
        throw k10Error(
          "AGENT_CONFLICT",
          `Session "${sessionId}" already has an active run "${active.runId}".`,
          channel,
        );
      }
    }
    if (activeRuns.size >= MAX_ACTIVE_RUNS) {
      throw k10Error(
        "AGENT_CONFLICT",
        `Maximum concurrent active agent runs (${MAX_ACTIVE_RUNS}) reached.`,
        channel,
      );
    }

    const resources = await getOrOpenVaultResources(vaultId);
    if (resources.harnessDb.getSession(sessionId) === undefined) {
      resources.harnessDb.createSession({
        id: sessionId,
        vaultId,
        title:
          request.title ??
          truncateUtf8OnCharBoundary(request.question.trim(), 80),
        runtimeKind: "builtin",
        createdAt: nowIso(),
      });
    }

    const runtime = getOrCreateSessionRuntime(
      vaultId,
      sessionId,
      provider,
      resources,
      sessionCaps,
    );
    const tools =
      request.enableBuiltInTools === false
        ? options.extraTools
        : buildVaultTools(vault, resources, sessionCaps);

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

    const executeRun = async (): Promise<AgentTurnResult> => {
      try {
        return await runtime.runTurn({
          question: request.question,
          tools,
          maxOutputTokens: request.maxOutputTokens,
          temperature: request.temperature,
          allowDegradedFallback: request.allowDegradedFallback,
          stream: request.stream,
          l0SpanTopK: request.l0SpanTopK,
          l0SpanBudgetBytes: request.l0SpanBudgetBytes,
          locale: request.locale,
          autoMatchSkills: request.autoMatchSkills,
          signal: abortController.signal,
          requireApprovalForExternalNetwork: provider.kind === "cloud",
          onApprovalRequest: async (approvalReq, signal) => {
            const latticeDecision = checkLatticeCapability(
              vaultId,
              approvalReq.capability,
              sessionCaps,
            );
            if (latticeDecision.verdict === "deny") {
              if (activeRun.userDbTurnId !== undefined) {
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
              },
            );
          },
          onEvent: (event: AgentStreamEvent) => {
            if (event.type === "turn_start") {
              const userDbTurnId = `${sessionId}:turn-${event.turnId}-user`;
              if (resources.harnessDb.getTurn(userDbTurnId) === undefined) {
                resources.episodic.recordTurn({
                  id: userDbTurnId,
                  sessionId,
                  role: "user",
                  contentPreview: truncateUtf8OnCharBoundary(
                    request.question,
                    512,
                  ),
                  contentByteLength: Buffer.byteLength(
                    request.question,
                    "utf8",
                  ),
                  createdAt: event.timestamp,
                });
              }
              activeRun.userDbTurnId = userDbTurnId;
            } else if (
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
                errorCode: event.status === "denied" ? "APPROVAL_DENIED" : null,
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
    // Prevent unhandled rejection warnings when callers listen via `kveria:agent:event`.
    completionPromise.catch(() => {});

    const storedRun: ActiveAgentRun = {
      ...activeRun,
      completionPromise,
    };
    activeRuns.set(runId, storedRun);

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
    const channel = IPC_CHANNELS.agentResolveApproval;
    const run = activeRuns.get(request.runId);
    if (run === undefined) {
      throw k10Error(
        "AGENT_RUN_NOT_FOUND",
        `Agent run "${request.runId}" is not active.`,
        channel,
      );
    }
    const pending = run.pendingApprovals.get(request.approvalId);
    if (pending === undefined) {
      throw k10Error(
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
    if (request.decision === "allow_session") {
      getSessionCapabilities(run.vaultId, run.sessionId).add(
        pending.request.capability,
      );
    }

    if (run.userDbTurnId !== undefined) {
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
    const channel = IPC_CHANNELS.agentListSessions;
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
      return {
        id: row.id,
        vaultId: row.vaultId,
        title: redactTextK10(row.title, knownSecrets),
        runtimeKind: row.runtimeKind,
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
    const channel = IPC_CHANNELS.agentGetSessionHistory;
    const vault = resolveActiveVaultOrThrow(request.vaultId, channel);
    const vaultId = vault.manifest.id;
    const resources = await getOrOpenVaultResources(vaultId);

    const existing = resources.harnessDb.getSession(request.sessionId);
    if (existing === undefined || existing.vaultId !== vaultId) {
      throw k10Error(
        "AGENT_RUN_NOT_FOUND",
        `Session "${request.sessionId}" does not exist in Vault "${vaultId}".`,
        channel,
      );
    }

    const timeline = resources.episodic.getSessionTimeline(request.sessionId, {
      limit: request.limit,
    });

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
      session: timeline.session,
      turns: timeline.turns,
      decisions: timeline.decisions,
      toolCalls: timeline.toolCalls,
      entries: timeline.entries,
      ...(activeRunInfo !== undefined ? { activeRun: activeRunInfo } : {}),
    };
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

  const disposeVault = (vaultId: string): void => {
    for (const run of activeRuns.values()) {
      if (run.vaultId === vaultId) {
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
    for (const key of [...sessionAllowedCapabilities.keys()]) {
      if (key.startsWith(`${vaultId}:`)) {
        sessionAllowedCapabilities.delete(key);
      }
    }
    const handle = vaultResources.get(vaultId);
    if (handle !== undefined) {
      vaultResources.delete(vaultId);
      handle.harnessDb.close();
    }
  };

  const disposeAll = (): void => {
    for (const run of activeRuns.values()) {
      run.abortController.abort(
        new DOMException("Agent session runner disposed.", "AbortError"),
      );
    }
    activeRuns.clear();
    sessionRuntimes.clear();
    sessionAllowedCapabilities.clear();
    for (const handle of vaultResources.values()) {
      handle.harnessDb.close();
    }
    vaultResources.clear();
    sinks.clear();
  };

  return {
    startRun,
    cancelRun,
    resolveApproval,
    listSessions,
    getSessionHistory,
    waitForRun,
    subscribe,
    disposeVault,
    disposeAll,
  };
}
