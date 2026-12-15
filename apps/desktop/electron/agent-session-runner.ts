import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  type Stats,
} from "node:fs";
import { isIP } from "node:net";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  BUILTIN_ACP_REGISTRY,
  createBuiltInAgentRuntime,
  createKveriaAcpClient,
  createPromptRevisionManager,
  formatAcpPromptWithHandoff,
  mergeAcpRegistries,
  prepareRuntimeSwitchHandoff,
  PromptRevisionError,
  resolveVaultScopedAcpCwd,
  validateAcpRegistryEntry,
  type AcpClientConfig,
  type AcpClientEvent,
  type AcpPermissionContext,
  type AcpRegistryEntry,
  type AcpTurnResult,
  type AgentApprovalDecision,
  type AgentApprovalRequest,
  type AgentFetchFn,
  type AgentStreamEvent,
  type AgentTurnResult,
  type BuiltInAgentRuntime,
  type KveriaAcpClient,
  type PromptRevisionManager,
  type RequestPermissionResponse,
  type SkillCatalog,
  type SkillDescriptor,
  type Stream,
} from "@kveria/agent";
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
  ThreeZoneInvariantError,
  truncateUtf8OnCharBoundary,
  type AgentBudgetPolicy,
  type AgentProviderConfig,
  type AgentToolCall,
  type AgentToolDefinition,
  type CapabilityAccessDecision,
  type CapabilityAccessRequest,
  type CapabilityGrantMode,
  type ContextRef,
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
  normalizeSha256Hex,
  openHarnessDatabase,
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileVault,
  redactContextSnapshotForTransport,
  redactSecretsAndPaths,
  resolveVaultCreationTarget,
  resolveVaultMounts,
  VaultTargetError,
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
  type ContextInspectPromptRevisionItem,
  type ContextInspectSessionRequest,
  type ContextInspectSessionResult,
  type ContextInspectSnapshotRefSummary,
  type ContextInspectSnapshotRequest,
  type ContextInspectSnapshotResult,
  type ContextInspectSnapshotToolCallSummary,
  type ContextRollbackRevisionRequest,
  type ContextRollbackRevisionResult,
} from "./ipc-protocol.ts";
import type { PtySessionManager } from "./pty/types.ts";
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
  readonly skillCatalog?: SkillCatalog;
  readonly knownSecrets?: readonly string[];
  readonly acpRegistry?: readonly AcpRegistryEntry[];
  readonly acpClientFactory?: (config: AcpClientConfig) => KveriaAcpClient;
  readonly acpStreamFactory?: (input: {
    readonly adapter: AcpRegistryEntry;
    readonly cwd: string;
    readonly vaultId: string;
    readonly sessionId: string;
  }) => Stream | undefined;
  readonly onAcpPermissionRequest?: (
    context: AcpPermissionContext,
    runContext: {
      readonly vaultId: string;
      readonly sessionId: string;
      readonly runId: string;
    },
  ) => Promise<RequestPermissionResponse> | RequestPermissionResponse;
  readonly reconcileVaultForAgent?: (input: {
    readonly vault: ActiveVaultDescriptor;
    readonly targetedManifest: VaultManifest;
    readonly touchedSourceRefIds: readonly string[];
  }) => Promise<ReconcileVaultResult> | ReconcileVaultResult;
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
  inspectContextSession(
    request: ContextInspectSessionRequest,
  ): Promise<ContextInspectSessionResult>;
  inspectContextSnapshot(
    request: ContextInspectSnapshotRequest,
  ): Promise<ContextInspectSnapshotResult>;
  rollbackPromptRevision(
    request: ContextRollbackRevisionRequest,
  ): Promise<ContextRollbackRevisionResult>;
  waitForRun(runId: string): Promise<AgentTurnResult | undefined>;
  subscribe(listener: AgentRunnerEventSink): () => void;
  disposeVault(vaultId: string): Promise<void>;
  disposeAll(): Promise<void>;
}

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

interface ScopedVaultRoot {
  readonly sourceRef: SourceRef;
  readonly rawDir: string;
  readonly canonicalRoot: string;
}

function expandKnownSecretVariants(knownSecrets: readonly string[]): string[] {
  const variants = new Set<string>();
  for (const raw of knownSecrets) {
    if (typeof raw !== "string" || raw.length === 0) {
      continue;
    }
    variants.add(raw);
    if (raw.length >= 6) {
      const encoded = encodeURIComponent(raw);
      if (encoded !== raw) {
        variants.add(encoded);
      }
      variants.add(Buffer.from(raw, "utf8").toString("base64"));
    }
  }
  return [...variants].sort((a, b) => b.length - a.length);
}

function redactTextK10(raw: string, knownSecrets: readonly string[]): string {
  return redactSecretsAndPaths(raw, {
    redactSecrets: true,
    redactPaths: true,
    knownSecrets: expandKnownSecretVariants(knownSecrets),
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
        ...(event.contextTelemetry !== undefined
          ? {
              contextTelemetry: {
                ...event.contextTelemetry,
                citedSpans: event.contextTelemetry.citedSpans.map((span) => ({
                  ...span,
                  docId: redactTextK10(span.docId, knownSecrets),
                  title: redactTextK10(span.title, knownSecrets),
                })),
              },
            }
          : {}),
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
        ...(event.touchedPaths !== undefined
          ? {
              touchedPaths: event.touchedPaths.map((p) =>
                redactTextK10(p, knownSecrets),
              ),
            }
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

function lstatIfPresent(targetPath: string): Stats | undefined {
  try {
    return lstatSync(targetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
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
    const stat = lstatIfPresent(cursor);
    if (stat === undefined) {
      continue;
    }
    if (stat.isSymbolicLink()) {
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
    if (src === undefined) {
      continue;
    }
    const stat = lstatIfPresent(mount.resolvedPath);
    if (stat === undefined || stat.isSymbolicLink() || !stat.isDirectory()) {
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

/**
 * Collects writable `SourceRef` IDs touched during an ACP run from its resolved
 * `cwd` and any `toolCalls[].locations` entries. Falls back to all writable
 * sources in the Vault when a tool reports a location outside `resolvedCwd`
 * so multi-source edits reconcile with zero lag.
 *
 * @param params Scoped Vault inputs and ACP run outputs.
 * @returns Deduplicated writable `SourceRef` IDs to reconcile.
 */
function collectTouchedWritableSourceIds(params: {
  readonly manifest: VaultManifest;
  readonly manifestPath: string | null;
  readonly store: XdgPersistenceStore | undefined;
  readonly env: EnvMap;
  readonly resolvedCwd: {
    readonly cwd: string;
    readonly sourceRefId: string | null;
  };
  readonly toolCalls: readonly {
    readonly locations?: readonly string[];
  }[];
}): string[] {
  const touchedIds = new Set<string>();
  if (params.resolvedCwd.sourceRefId !== null) {
    touchedIds.add(params.resolvedCwd.sourceRefId);
  }
  const { roots } = resolveVaultScopedRoots(
    params.manifest,
    params.manifestPath,
    params.store,
    params.env,
  );
  const writableRoots = roots
    .filter((root) => getSourceRefAccess(root.sourceRef) === "read-write")
    .sort((a, b) => b.canonicalRoot.length - a.canonicalRoot.length);
  if (writableRoots.length === 0) {
    return [];
  }

  let realCwd = params.resolvedCwd.cwd;
  const cwdStat = lstatIfPresent(params.resolvedCwd.cwd);
  if (cwdStat !== undefined && !cwdStat.isSymbolicLink()) {
    try {
      realCwd = realpathSync(params.resolvedCwd.cwd);
    } catch {
      realCwd = params.resolvedCwd.cwd;
    }
  }

  const resolveCandidateCanonical = (candidatePath: string): string => {
    let cursor = candidatePath;
    const tail: string[] = [];
    let stat = lstatIfPresent(cursor);
    while (stat === undefined) {
      const parent = dirname(cursor);
      if (parent === cursor) {
        return candidatePath;
      }
      tail.unshift(relative(parent, cursor));
      cursor = parent;
      stat = lstatIfPresent(cursor);
    }
    if (stat.isSymbolicLink()) {
      return candidatePath;
    }
    try {
      const realAnc = realpathSync(cursor);
      return tail.length > 0 ? join(realAnc, ...tail) : realAnc;
    } catch {
      return candidatePath;
    }
  };

  for (const tc of params.toolCalls) {
    for (const rawLoc of tc.locations ?? []) {
      const trimmed = rawLoc.trim();
      if (trimmed.length === 0 || trimmed.includes("\0")) {
        continue;
      }
      const candidate = isAbsolute(trimmed)
        ? resolve(trimmed)
        : resolve(params.resolvedCwd.cwd, trimmed);
      const canonicalCandidate = resolveCandidateCanonical(candidate);

      let matchedWritable = false;
      for (const root of writableRoots) {
        if (
          isInsideCanonicalRoot(canonicalCandidate, root.canonicalRoot, true) ||
          isInsideCanonicalRoot(candidate, resolve(root.rawDir), true)
        ) {
          touchedIds.add(root.sourceRef.id);
          matchedWritable = true;
          break;
        }
      }

      if (
        !matchedWritable &&
        !isInsideCanonicalRoot(canonicalCandidate, realCwd, true)
      ) {
        for (const root of writableRoots) {
          touchedIds.add(root.sourceRef.id);
        }
        return [...touchedIds];
      }
    }
  }

  return [...touchedIds];
}

function validateSafeVaultPathInput(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    throw new Error("Path must be a non-empty NUL-free string.");
  }
  if (trimmed.split(/[\\/]+/).includes("..")) {
    throw new Error("Path must not contain '..' traversal segments.");
  }
  return trimmed;
}

function resolveTargetInsideRoot(
  resolvedTarget: string,
  root: ScopedVaultRoot,
): {
  readonly canonicalPath: string;
  readonly root: ScopedVaultRoot;
  readonly relativePosixPath: string;
  readonly existingStat: Stats | undefined;
} {
  const existingTargetStat = lstatIfPresent(resolvedTarget);
  if (existingTargetStat !== undefined && existingTargetStat.isSymbolicLink()) {
    throw new Error("Symlink targets are forbidden inside Vault.");
  }
  if (hasSymlinkBetween(root.canonicalRoot, resolvedTarget)) {
    throw new Error("Symlink traversal detected inside Vault.");
  }

  let cursor = resolvedTarget;
  const missingSegments: string[] = [];
  let cursorStat = lstatIfPresent(cursor);
  while (cursorStat === undefined) {
    const parent = dirname(cursor);
    if (parent === cursor) {
      throw new Error("Target path has no existing ancestor inside Vault.");
    }
    missingSegments.unshift(relative(parent, cursor));
    cursor = parent;
    cursorStat = lstatIfPresent(cursor);
  }

  if (cursorStat.isSymbolicLink()) {
    throw new Error("Symlink targets are forbidden inside Vault.");
  }
  if (missingSegments.length > 0 && !cursorStat.isDirectory()) {
    throw new Error("Target ancestor inside Vault is not a directory.");
  }

  const realAncestor = realpathSync(cursor);
  if (
    !isInsideCanonicalRoot(realAncestor, root.canonicalRoot, true) ||
    hasSymlinkBetween(root.canonicalRoot, realAncestor)
  ) {
    throw new Error(
      "Target path resides outside active Vault SourceRef scope.",
    );
  }

  const canonicalPath =
    missingSegments.length > 0
      ? join(realAncestor, ...missingSegments)
      : realAncestor;
  if (!isInsideCanonicalRoot(canonicalPath, root.canonicalRoot, false)) {
    throw new Error(
      "Target path resides outside active Vault SourceRef scope.",
    );
  }

  return {
    canonicalPath,
    root,
    relativePosixPath: relative(root.canonicalRoot, canonicalPath).replace(
      /\\/g,
      "/",
    ),
    existingStat: existingTargetStat,
  };
}

function resolveVaultReadTarget(
  rawPath: string,
  roots: readonly ScopedVaultRoot[],
  sourceRefId?: string,
):
  | {
      readonly found: true;
      readonly canonicalPath: string;
      readonly root: ScopedVaultRoot;
      readonly relativePosixPath: string;
    }
  | {
      readonly found: false;
      readonly relativePath: string;
    } {
  const trimmed = validateSafeVaultPathInput(rawPath);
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
      let resolved: ReturnType<typeof resolveTargetInsideRoot>;
      try {
        resolved = resolveTargetInsideRoot(resolvedTarget, root);
      } catch (err) {
        if (
          err instanceof Error &&
          err.message.toLowerCase().includes("symlink")
        ) {
          throw err;
        }
        continue;
      }
      if (resolved.existingStat === undefined) {
        return { found: false, relativePath: resolved.relativePosixPath };
      }
      if (!resolved.existingStat.isFile()) {
        throw new Error("Target path inside Vault is not a regular file.");
      }
      return {
        found: true,
        canonicalPath: resolved.canonicalPath,
        root: resolved.root,
        relativePosixPath: resolved.relativePosixPath,
      };
    }
    throw new Error(
      "Absolute path resides outside active Vault SourceRef scope.",
    );
  }

  for (const root of candidateRoots) {
    const joined = resolve(root.canonicalRoot, trimmed);
    if (!isInsideCanonicalRoot(joined, root.canonicalRoot, false)) {
      throw new Error("Relative path escapes Vault SourceRef root.");
    }
    const resolved = resolveTargetInsideRoot(joined, root);
    if (resolved.existingStat !== undefined) {
      if (!resolved.existingStat.isFile()) {
        throw new Error("Target path inside Vault is not a regular file.");
      }
      return {
        found: true,
        canonicalPath: resolved.canonicalPath,
        root: resolved.root,
        relativePosixPath: resolved.relativePosixPath,
      };
    }
  }
  return { found: false, relativePath: trimmed };
}

function resolveVaultWriteTarget(
  rawPath: string,
  manifest: VaultManifest,
  vaultBaseDir: string,
  env: EnvMap,
  roots: readonly ScopedVaultRoot[],
  sourceRefId?: string,
): {
  readonly canonicalPath: string;
  readonly root: ScopedVaultRoot;
  readonly relativePosixPath: string;
} {
  const trimmed = validateSafeVaultPathInput(rawPath);
  const candidateRoots =
    sourceRefId !== undefined
      ? roots.filter((r) => r.sourceRef.id === sourceRefId)
      : roots;

  if (isAbsolute(trimmed)) {
    if (candidateRoots.length === 0) {
      throw new VaultTargetError(
        "SOURCE_NOT_FOUND",
        "No matching Vault SourceRef root is available.",
        sourceRefId,
      );
    }
    const resolvedTarget = resolve(trimmed);
    for (const root of candidateRoots) {
      let resolved: ReturnType<typeof resolveTargetInsideRoot>;
      try {
        resolved = resolveTargetInsideRoot(resolvedTarget, root);
      } catch (err) {
        if (
          err instanceof Error &&
          err.message.toLowerCase().includes("symlink")
        ) {
          throw new VaultTargetError(
            "VAULT_SCOPE_VIOLATION",
            err.message,
            root.sourceRef.id,
          );
        }
        continue;
      }
      assertSourceRefWritable(root.sourceRef, resolved.relativePosixPath);
      return resolved;
    }
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      "Absolute path resides outside active Vault SourceRef scope.",
    );
  }

  const creationTarget = resolveVaultCreationTarget({
    manifest,
    vaultBaseDir,
    env,
    ...(sourceRefId !== undefined ? { sourceRefId } : {}),
  });
  const targetRoot: ScopedVaultRoot = {
    sourceRef: creationTarget.sourceRef,
    rawDir: creationTarget.dirPath,
    canonicalRoot: creationTarget.canonicalRoot,
  };
  const joined = resolve(targetRoot.canonicalRoot, trimmed);
  if (!isInsideCanonicalRoot(joined, targetRoot.canonicalRoot, false)) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      "Relative path escapes Vault SourceRef root.",
      targetRoot.sourceRef.id,
    );
  }
  const resolved = resolveTargetInsideRoot(joined, targetRoot);
  assertSourceRefWritable(targetRoot.sourceRef, resolved.relativePosixPath);
  return resolved;
}

function createCodedError(code: string, message: string): Error {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function isPrivateOrRestrictedIp(rawIp: string): boolean {
  const normalized = rawIp.trim().toLowerCase();
  if (normalized.startsWith("::ffff:")) {
    return isPrivateOrRestrictedIp(normalized.slice(7));
  }
  if (isIP(normalized) === 4) {
    const octets = normalized.split(".").map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n))) {
      return true;
    }
    const [a, b] = octets as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) {
      return true;
    }
    if (a === 169 && b === 254) {
      return true;
    }
    if (a === 172 && b >= 16 && b <= 31) {
      return true;
    }
    if (a === 192 && b === 168) {
      return true;
    }
    if (a === 100 && b >= 64 && b <= 127) {
      return true;
    }
    if (a >= 224) {
      return true;
    }
    return false;
  }
  if (isIP(normalized) === 6) {
    if (normalized === "::" || normalized === "::1") {
      return true;
    }
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) {
      return true;
    }
    if (
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb")
    ) {
      return true;
    }
    if (normalized.startsWith("ff")) {
      return true;
    }
    return false;
  }
  return false;
}

async function assertSafeExternalUrl(
  rawUrl: string,
  checkDnsResolution: boolean,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw createCodedError("INVALID_URL", "External fetch URL is malformed.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw createCodedError(
      "INVALID_URL",
      `Unsupported external fetch scheme "${parsed.protocol}"; only http: and https: are allowed.`,
    );
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw createCodedError(
      "INVALID_URL",
      "External fetch URL must not contain embedded userinfo credentials.",
    );
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw createCodedError(
      "SSRF_BLOCKED",
      `External fetch blocked restricted hostname "${hostname}".`,
    );
  }
  if (isIP(hostname) !== 0 && isPrivateOrRestrictedIp(hostname)) {
    throw createCodedError(
      "SSRF_BLOCKED",
      `External fetch blocked private/restricted IP "${hostname}".`,
    );
  }
  if (checkDnsResolution && isIP(hostname) === 0) {
    let records: readonly { readonly address: string }[];
    try {
      records = await lookup(hostname, { all: true });
    } catch {
      records = [];
    }
    for (const rec of records) {
      if (isPrivateOrRestrictedIp(rec.address)) {
        throw createCodedError(
          "SSRF_BLOCKED",
          `External fetch blocked host resolving to private/restricted IP.`,
        );
      }
    }
  }
  return parsed;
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
    a.timeoutMs !== b.timeoutMs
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
  return turn.quotaSummary.agentReportedUsedTokens !== undefined
    ? "acp-reported"
    : "subscription";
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

interface CachedAcpSessionClient {
  readonly client: KveriaAcpClient;
  readonly adapterId: string;
  readonly cwd: string;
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
  const disposingVaults = new Map<string, Promise<void>>();
  const sessionRuntimes = new Map<string, BuiltInAgentRuntime>();
  const acpSessionClients = new Map<string, CachedAcpSessionClient>();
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
    sessionId: string,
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
          const target = resolveVaultReadTarget(rawPath, roots, sourceRefId);
          if (!target.found) {
            return { error: "FILE_NOT_FOUND", path: target.relativePath };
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
          const target = resolveVaultWriteTarget(
            rawPath,
            vault.manifest,
            vaultBaseDir,
            env,
            roots,
            sourceRefId,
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
          throw createCodedError(
            code,
            redactTextK10(
              error instanceof Error ? error.message : String(error),
              knownSecrets,
            ),
          );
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
          parentRevisionSha256: { type: ["string", "null"] },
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

        const sessionPinnedSha =
          resources.revisionManager.getSessionPinnedRevision(sessionId)
            ?.sha256 ?? null;
        const activeSha =
          resources.revisionManager.getActiveRevision()?.sha256 ?? null;
        const expectedBaseSha = sessionPinnedSha ?? activeSha;

        let parentRevisionSha256: string | null | undefined = expectedBaseSha;
        if (args.parentRevisionSha256 !== undefined) {
          if (
            args.parentRevisionSha256 !== null &&
            typeof args.parentRevisionSha256 !== "string"
          ) {
            throw new PromptRevisionError(
              "INVALID_REVISION_INPUT",
              "parentRevisionSha256 must be a 64-character hex SHA-256 string or null.",
            );
          }
          let normalizedParent: string | null = null;
          if (typeof args.parentRevisionSha256 === "string") {
            try {
              normalizedParent = normalizeSha256Hex(
                args.parentRevisionSha256,
                "parentRevisionSha256",
              );
            } catch (error) {
              throw new PromptRevisionError(
                "INVALID_REVISION_INPUT",
                error instanceof Error ? error.message : String(error),
                error,
              );
            }
          }
          if (normalizedParent !== expectedBaseSha) {
            throw new PromptRevisionError(
              "INVALID_REVISION_INPUT",
              `Stale or mismatched parentRevisionSha256: expected ${expectedBaseSha ?? "null"}.`,
            );
          }
          parentRevisionSha256 = normalizedParent;
        }

        try {
          const proposal = resources.revisionManager.proposeRevision({
            rules: rawRules,
            rationale,
            parentRevisionSha256,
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
        } catch (error) {
          if (error instanceof PromptRevisionError) {
            throw error;
          }
          if (error instanceof ThreeZoneInvariantError) {
            throw createCodedError("THREE_ZONE_INVARIANT", error.message);
          }
          throw createCodedError(
            "PROMPT_PROPOSAL_FAILED",
            error instanceof Error ? error.message : String(error),
          );
        }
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
          throw createCodedError(
            "AIR_GAP_BLOCKED",
            "External network fetch is blocked while Air-Gapped mode is active.",
          );
        }
        const urlStr = typeof args.url === "string" ? args.url.trim() : "";
        const method =
          typeof args.method === "string" && args.method.trim().length > 0
            ? args.method.trim().toUpperCase()
            : "GET";
        const useDirectFetch =
          options.externalFetchExecutor === undefined &&
          options.fetchFn !== undefined;
        const parsedUrl = await assertSafeExternalUrl(urlStr, useDirectFetch);
        if (options.externalFetchExecutor !== undefined) {
          return await options.externalFetchExecutor(
            { url: parsedUrl.toString(), method },
            signal,
          );
        }
        if (options.fetchFn !== undefined) {
          const resp = await (
            options.fetchFn as (
              u: string,
              init?: RequestInit,
            ) => Promise<Response>
          )(parsedUrl.toString(), { method, signal });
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
        throw createCodedError(
          "EXTERNAL_FETCH_UNAVAILABLE",
          "No external fetch transport is configured.",
        );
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
    initialContextRef?: ContextRef,
  ): BuiltInAgentRuntime => {
    const cacheKey = `${vaultId}:${sessionId}`;
    const existing = sessionRuntimes.get(cacheKey);
    if (
      existing !== undefined &&
      initialContextRef === undefined &&
      areProviderConfigsEqual(existing.provider, provider)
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
      skillCatalog: options.skillCatalog,
      sessionId,
      vaultId,
      fetchFn: options.fetchFn,
      hostScopedFetch: options.hostScopedFetch,
      nowIso,
      initialDialogue: lineageToInitialDialogue(lineage),
      ...(initialContextRef !== undefined ? { initialContextRef } : {}),
      initialTurnCounter: resolveNextTurnCounter(
        resources.harnessDb,
        sessionId,
        lineage,
      ),
      initialApprovedCapabilities: [...sessionCaps],
      redactPersistedText: (text) => redactTextK10(text, knownSecrets),
      persistUserTurnEarly: true,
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
    approvalReq: AgentApprovalRequest,
    signal?: AbortSignal,
  ): Promise<AgentApprovalDecision> => {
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
    emitEvent({
      type: "approval_required",
      runId: activeRun.runId,
      vaultId,
      sessionId: activeRun.sessionId,
      turnId: approvalReq.turnId,
      approval: approvalReq,
      timestamp: nowIso(),
    });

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
        throw k10Error(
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
      throw k10Error(
        "INVALID_PAYLOAD",
        "ACP run requires acp.adapterId or acp.adapter.",
        channel,
      );
    }
    const found = merged.find((entry) => entry.id === adapterId);
    if (found === undefined) {
      throw k10Error(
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
    const channel = IPC_CHANNELS.agentStartRun;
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
      throw k10Error(
        "AGENT_CAPABILITY_DENIED",
        `Capability "vault:read" denied at ${readDecision.blockingLayer ?? "lattice"} (${readDecision.reasonCode}).`,
        channel,
      );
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

    if (targetRuntimeKind === "acp") {
      const adapter = resolveAcpAdapter(request, channel);
      if (adapter.deployment === "cloud-subscription" && isAirGapped()) {
        throw k10Error(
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
        throw k10Error(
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
        throw k10Error(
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

      // Evict stale built-in runtime cache so switching back later re-hydrates from harness.sqlite.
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
                touchedPathSet.add(trimmedLoc);
              }
            }
          }

          const producedCommits = [...commitSet];
          const docIds = [...docIdSet];
          const touchedPaths = [...touchedPathSet];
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
      throw k10Error(
        "INVALID_PAYLOAD",
        "No agent provider configuration was supplied or configured in profile.",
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
      // Force fresh BuiltInAgentRuntime hydration from latest harness.sqlite lineage + ContextRef.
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
    const tools =
      request.enableBuiltInTools === false
        ? options.extraTools
        : buildVaultTools(vault, resources, sessionCaps, sessionId);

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
              },
            );
          },
          onEvent: (event: AgentStreamEvent) => {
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
    // Prevent unhandled rejection warnings when callers listen via `kveria:agent:event`.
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
      throw k10Error(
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
    const channel = IPC_CHANNELS.contextInspectSession;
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
    const channel = IPC_CHANNELS.contextInspectSnapshot;
    const vault = resolveActiveVaultOrThrow(request.vaultId, channel);
    const vaultId = vault.manifest.id;
    const resources = await getOrOpenVaultResources(vaultId);

    const snapshot = resources.harnessDb.getContextSnapshot(request.turnId);
    if (snapshot === undefined) {
      throw k10Error(
        "AGENT_RUN_NOT_FOUND",
        `Context snapshot for turn "${request.turnId}" was not found.`,
        channel,
      );
    }
    const session = resources.harnessDb.getSession(snapshot.sessionId);
    if (session === undefined || session.vaultId !== vaultId) {
      throw k10Error(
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
    const channel = IPC_CHANNELS.contextRollbackRevision;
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
      throw k10Error(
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
        throw k10Error(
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
    waitForRun,
    subscribe,
    disposeVault,
    disposeAll,
  };
}
