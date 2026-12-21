import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type {
  AgentToolApprovalMetadata,
  AgentToolDefinition,
  CapabilityAccessDecision,
  EnvMap,
  LocaleId,
  VaultManifest,
} from "@kveria/core";
import { getSourceRefAccess } from "@kveria/core";
import {
  assertSourceRefWritable,
  resolveVaultCreationTarget,
  resolveVaultMounts,
  VaultTargetError,
  type ResolvedVaultCreationTarget,
} from "@kveria/storage";
import { DEFAULT_WORKFLOW_REGISTRY } from "./default-registry.ts";
import type { WorkflowRuntime } from "./runtime/index.ts";
import { WorkflowError } from "./errors.ts";
import { executeWorkflow } from "./engine.ts";
import {
  serializeWorkflowDocument,
  computeWorkflowDocumentSha256,
} from "./migrations.ts";
import { WORKFLOW_LIMITS } from "./limits.ts";
import { resolveWorkflowRunPolicy } from "./policy.ts";
import { createPluginWorkflowNodeRegistrations } from "./plugin-nodes.ts";
import type { WorkflowPluginNodeCatalogEntry } from "./plugin-nodes.ts";
import {
  createWorkflowFromTemplate,
  findWorkflowTemplate,
} from "./templates.ts";
import type {
  WorkflowDocument,
  WorkflowErrorCode,
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowNode,
  WorkflowNodeExecutionHost,
  WorkflowNodeTypeRegistration,
  WorkflowNodeTypeRegistry,
  WorkflowRunRecord,
  WorkflowRunRequest,
  WorkflowRuntimeEvent,
  WorkflowStructuredError,
  WorkflowUsage,
  WorkflowVariable,
  WorkflowVariableType,
} from "./types.ts";
import {
  assertValidWorkflowDocument,
  createEmptyWorkflowDocument,
  validateWorkflowDocument,
} from "./validation.ts";
import {
  assertSafeWorkflowJsonValue,
  resolveWorkflowVariables,
} from "./variables.ts";
import { createWorkflowRedactor } from "./runtime/redaction.ts";
import { parseWorkflowDocument } from "./migrations.ts";
import type {
  WorkflowTriggerCancelRunsResult,
  WorkflowTriggerConfigInput,
  WorkflowTriggerCreateResult,
  WorkflowTriggerDeleteResult,
  WorkflowTriggerEventRecord,
  WorkflowTriggerKind,
  WorkflowTriggerListEventsRequest,
  WorkflowTriggerListEventsResult,
  WorkflowTriggerListRequest,
  WorkflowTriggerListResult,
  WorkflowTriggerRecord,
  WorkflowTriggerRunDelegate,
  WorkflowTriggerStateResult,
} from "./triggers.ts";

/** Maximum number of `.kvflow` files scanned from active Vault SourceRefs. */
export const WORKFLOW_CATALOG_LIMITS = {
  maxWorkflows: 128,
  maxScanEntries: 4096,
  maxScanDepth: 8,
  maxToolOutputBytes: 32 * 1024,
  maxPreviewChars: 1024,
  maxLogEntries: 100,
  maxTraceEntries: 200,
  maxAuthoringNodes: 64,
} as const;

/** Active Vault descriptor accepted by workflow catalog helpers. */
export interface WorkflowCatalogVaultDescriptor {
  readonly manifest: VaultManifest;
  readonly manifestPath: string | null;
}

/** Optional Vault manifest path resolver mirroring the Agent runner contract. */
export interface WorkflowCatalogPathResolver {
  resolveVaultManifestPath(vaultIdOrPath: string): string;
}

/** Options for scanning `.kvflow` workflows from active Vault SourceRefs. */
export interface WorkflowCatalogOptions {
  readonly vault: WorkflowCatalogVaultDescriptor;
  readonly env?: EnvMap;
  readonly store?: WorkflowCatalogPathResolver;
  readonly allowedSourceRefIds?: readonly string[];
  readonly selectedWorkflowIds?: readonly string[];
  readonly registry?: WorkflowNodeTypeRegistry;
  readonly maxWorkflows?: number;
}

/** Metadata summary for one validated `.kvflow` workflow file. */
export interface WorkflowCatalogEntry {
  readonly workflowId: string;
  readonly name: string;
  readonly description?: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly nodeCount: number;
  readonly variables: readonly WorkflowVariable[];
  readonly sideEffectful: boolean;
  readonly emitsApproval: boolean;
  readonly requiredCapabilities: readonly string[];
  readonly document: WorkflowDocument;
}

/** Invalid `.kvflow` file discovered while scanning the catalog. */
export interface WorkflowCatalogInvalidEntry {
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly errors: readonly string[];
}

/** Result of scanning the active Vault workflow catalog. */
export interface WorkflowCatalogSnapshot {
  readonly workflows: readonly WorkflowCatalogEntry[];
  readonly invalid: readonly WorkflowCatalogInvalidEntry[];
}

/** Bounded budget override accepted by workflow tool runs. */
export interface WorkflowToolBudgetOverride {
  readonly maxCostUsd?: number;
  readonly maxTokens?: number;
  readonly maxDurationMs?: number;
}

/** Structured approval request emitted for side-effectful workflow operations. */
export interface WorkflowToolApprovalRequest {
  readonly action: "run" | "save" | "trigger";
  readonly toolName:
    "workflow_run" | "workflow_save" | "workflow_trigger_create";
  readonly capability: "vault:write";
  readonly operationKind: "vault_write";
  readonly workflowId: string;
  readonly workflowName: string;
  readonly relativePath?: string;
  readonly sideEffectful: boolean;
  readonly requiredCapabilities: readonly string[];
  readonly summary: string;
  readonly preview: {
    readonly summary: string;
    readonly added?: number;
    readonly updated?: number;
    readonly removed?: number;
  };
}

/** Handler resolving explicit host approval for workflow side effects/saves. */
export type WorkflowToolApprovalHandler = (
  request: WorkflowToolApprovalRequest,
) => Promise<boolean> | boolean;

/** Options accepted by {@link createWorkflowToolService}. */
export interface WorkflowToolServiceOptions {
  /** Pre-created durable workflow runtime (or lazy provider). */
  readonly runtime?: WorkflowRuntime;
  readonly getRuntime?: () => Promise<WorkflowRuntime> | WorkflowRuntime;
  readonly vault?: WorkflowCatalogVaultDescriptor;
  readonly getVault?: () =>
    | WorkflowCatalogVaultDescriptor
    | null
    | Promise<WorkflowCatalogVaultDescriptor | null>;
  readonly env?: EnvMap;
  readonly store?: WorkflowCatalogPathResolver;
  readonly allowedSourceRefIds?: readonly string[];
  readonly selectedWorkflowIds?: readonly string[];
  readonly registry?: WorkflowNodeTypeRegistry;
  /** Host-allowed workflow capabilities; missing required capability fails closed. */
  readonly capabilities?: readonly string[];
  /** Host-level maximum budgets that overrides cannot exceed. */
  readonly hostBudgetCaps?: WorkflowToolBudgetOverride;
  /** When true, side-effectful runs require explicit host approval. */
  readonly requireApprovalForSideEffects?: boolean;
  /** Explicit host approval callback. */
  readonly requestApproval?: WorkflowToolApprovalHandler;
  readonly locale?: LocaleId;
  readonly knownSecrets?: readonly string[];
  readonly readOnly?: boolean;
}

/** Input accepted by workflow tool `validate`. */
export interface WorkflowToolValidateInput {
  readonly workflowId?: string;
  readonly workflowPath?: string;
  readonly document?: unknown;
  readonly inputs?: Readonly<Record<string, WorkflowJsonValue>>;
}

/** Input accepted by workflow tool `run`. */
export interface WorkflowToolRunInput {
  readonly workflowId?: string;
  readonly workflowPath?: string;
  readonly document?: unknown;
  readonly inputs?: Readonly<Record<string, WorkflowJsonValue>>;
  readonly budget?: WorkflowToolBudgetOverride;
  readonly useCache?: boolean;
  readonly invalidateNodeIds?: readonly string[];
  readonly wait?: boolean;
  readonly waitMs?: number;
}

/** Per-call execution options for workflow tool service methods. */
export interface WorkflowToolCallOptions {
  readonly signal?: AbortSignal;
  /** Set only by callers that already obtained explicit user approval. */
  readonly approvalGranted?: boolean;
}

/** Input accepted by workflow tool `get_run`. */
export interface WorkflowToolGetRunInput {
  readonly runId: string;
  readonly logLimit?: number;
  readonly traceLimit?: number;
  readonly waitMs?: number;
}

/** Bounded trace summary entry returned by workflow tool run inspection. */
export interface WorkflowToolTraceSummary {
  readonly nodeId: string;
  readonly nodeType: string;
  readonly nodeTypeVersion: number;
  readonly status: string;
  readonly attempts: number;
  readonly cacheHit: boolean;
  readonly durationMs: number;
  readonly usage: WorkflowUsage;
  readonly outputPreview: string;
  readonly artifactCount: number;
  readonly error?: WorkflowStructuredError;
}

/** Structured bounded run response returned by workflow tools and MCP/CLI. */
export interface WorkflowToolRunSummary {
  readonly runId: string;
  readonly workflowId: string;
  readonly workflowName: string;
  readonly status: string;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly finishedAt: string | null;
  readonly durationMs: number;
  readonly usage: WorkflowUsage;
  readonly error: WorkflowStructuredError | null;
  readonly outputPreview: string;
  readonly outputTruncated: boolean;
  readonly artifacts: readonly {
    readonly ref: string;
    readonly sha256: string;
    readonly byteLength: number;
    readonly mimeType: string;
    readonly nodeId: string;
  }[];
  readonly traceSummary: {
    readonly total: number;
    readonly succeeded: number;
    readonly failed: number;
    readonly skipped: number;
    readonly cancelled: number;
    readonly cacheHits: number;
    readonly totalDurationMs: number;
    readonly traces: readonly WorkflowToolTraceSummary[];
  };
  readonly logs: readonly {
    readonly nodeId?: string;
    readonly level: string;
    readonly message: string;
    readonly timestamp: string;
    readonly dataPreview?: string;
  }[];
  readonly streaming: {
    readonly transport: "poll";
    readonly pollTool: "workflow_get_run";
    readonly cancelTool: "workflow_cancel";
    readonly terminal: boolean;
  };
}

/** Input accepted by workflow tool `draft`. */
export interface WorkflowToolDraftInput {
  readonly description?: string;
  readonly name?: string;
  readonly templateId?: string;
  readonly plan?: {
    readonly nodes: readonly {
      readonly id?: string;
      readonly type: string;
      readonly label?: string;
      readonly config?: Record<string, unknown>;
      readonly timeoutMs?: number;
    }[];
    readonly edges?: readonly {
      readonly id?: string;
      readonly source: string;
      readonly target: string;
      readonly sourcePort?: string;
      readonly targetPort?: string;
      readonly kind?: "data" | "control" | "approval";
    }[];
  };
  readonly variables?: readonly WorkflowVariable[];
  readonly runPolicy?: Record<string, unknown>;
}

/** Result returned by bounded workflow authoring `draft`. */
export interface WorkflowToolDraftResult {
  readonly ok: true;
  readonly document: WorkflowDocument;
  readonly serializedByteLength: number;
  readonly summary: {
    readonly workflowId: string;
    readonly name: string;
    readonly nodeCount: number;
    readonly variableNames: readonly string[];
    readonly sideEffectful: boolean;
    readonly requiredCapabilities: readonly string[];
    readonly suggestedFileName: string;
  };
  readonly validation: {
    readonly valid: boolean;
    readonly errors: readonly string[];
    readonly warnings: readonly string[];
  };
}

/** Input accepted by bounded workflow authoring `repair`. */
export interface WorkflowToolRepairInput {
  readonly workflowId?: string;
  readonly workflowPath?: string;
  readonly document?: unknown;
  readonly failureRunId?: string;
}

/** Result returned by bounded workflow authoring `repair`. */
export interface WorkflowToolRepairResult {
  readonly ok: true;
  readonly valid: boolean;
  readonly repaired: boolean;
  readonly workflowId?: string;
  readonly changes: readonly string[];
  readonly diagnosis: {
    readonly failureRunId?: string;
    readonly errorCode?: WorkflowErrorCode;
    readonly failedNodeId?: string;
    readonly failedNodeType?: string;
    readonly summary: string;
  };
  readonly suggestions: readonly string[];
  readonly document: WorkflowDocument | null;
  readonly validation: {
    readonly valid: boolean;
    readonly errors: readonly string[];
    readonly warnings: readonly string[];
  };
}

/** Input accepted by approval-gated workflow `save`. */
export interface WorkflowToolSaveInput {
  readonly document: unknown;
  readonly workflowPath?: string;
  readonly fileName?: string;
  readonly sourceRefId?: string;
  readonly parentDir?: string;
  readonly expectedSha256?: string;
}

/** Receipt returned after an approval-gated `.kvflow` save. */
export interface WorkflowToolSaveResult {
  readonly ok: true;
  readonly workflowId: string;
  readonly sourceRefId: string;
  readonly relativePath: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly created: boolean;
}

/** Error payload returned by workflow Agent tools (and mirrored by MCP/CLI). */
export interface WorkflowToolErrorPayload {
  readonly ok: false;
  readonly error: {
    readonly code: WorkflowErrorCode;
    readonly message: string;
    readonly nodeId?: string;
    readonly details?: Readonly<Record<string, unknown>>;
  };
}

/** Localized string pair used for tool messages and approval cards. */
export interface LocalizedWorkflowToolText {
  readonly en: string;
  readonly "zh-CN": string;
}

function localize(locale: LocaleId, en: string, zhCn: string): string {
  return locale === "zh-CN" ? zhCn : en;
}

function toErrorPayload(error: unknown): WorkflowToolErrorPayload {
  if (error instanceof WorkflowError) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.nodeId !== undefined ? { nodeId: error.nodeId } : {}),
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    };
  }
  return {
    ok: false,
    error: {
      code: "INTERNAL_ERROR",
      message: error instanceof Error ? error.message : String(error),
    },
  };
}

function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInsideRoot(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${sep}`);
}

function hasSymlinkBetween(root: string, target: string): boolean {
  const rel = relative(root, target);
  if (rel.length === 0) {
    return false;
  }
  let cursor = root;
  for (const segment of rel.split(/[\\/]+/).filter((s) => s.length > 0)) {
    cursor = join(cursor, segment);
    try {
      const stat = lstatSync(cursor);
      if (stat.isSymbolicLink()) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

function assertSafeFileSegment(value: string, label: string): string {
  if (
    value.length === 0 ||
    value.length > 200 ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    value === "." ||
    value === ".." ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      `${label} must be a safe single file name without path separators.`,
    );
  }
  return value;
}

function normalizeWorkflowPath(value: string): string {
  const trimmed = value.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (
    trimmed.length === 0 ||
    trimmed.length > 1024 ||
    trimmed.startsWith("/") ||
    trimmed.includes("\0") ||
    /^[A-Za-z]:/.test(trimmed) ||
    trimmed.split("/").some((segment) => segment === ".." || segment === ".")
  ) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      "workflowPath must be a confined Vault-relative POSIX path.",
    );
  }
  return trimmed;
}

function resolveVaultBaseDir(
  vault: WorkflowCatalogVaultDescriptor,
  store: WorkflowCatalogPathResolver | undefined,
): string {
  if (vault.manifestPath !== null) {
    return dirname(vault.manifestPath);
  }
  if (store !== undefined) {
    return dirname(store.resolveVaultManifestPath(vault.manifest.id));
  }
  return process.cwd();
}

interface ResolvedSourceRoot {
  readonly source: VaultManifest["sources"][number];
  readonly canonicalRoot: string;
}

function resolveSourceRoots(
  vault: WorkflowCatalogVaultDescriptor,
  env: EnvMap,
  store: WorkflowCatalogPathResolver | undefined,
  allowedSourceRefIds: readonly string[] | undefined,
): readonly ResolvedSourceRoot[] {
  const vaultBaseDir = resolveVaultBaseDir(vault, store);
  const mounts = resolveVaultMounts({
    manifest: vault.manifest,
    vaultBaseDir,
    env,
  });
  const byId = new Map(vault.manifest.sources.map((src) => [src.id, src]));
  const roots: ResolvedSourceRoot[] = [];
  for (const mount of mounts.sources) {
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      continue;
    }
    if (
      allowedSourceRefIds !== undefined &&
      !allowedSourceRefIds.includes(mount.sourceRefId)
    ) {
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
  return roots;
}

/** Collects capabilities, side effects, and approval markers from a workflow graph. */
export function collectWorkflowRequirements(
  document: WorkflowDocument,
  registry: WorkflowNodeTypeRegistry = DEFAULT_WORKFLOW_REGISTRY,
): {
  readonly requiredCapabilities: readonly string[];
  readonly sideEffectful: boolean;
  readonly emitsApproval: boolean;
  readonly nodeTypes: readonly string[];
  readonly sideEffectNodes: readonly {
    readonly nodeId: string;
    readonly type: string;
  }[];
} {
  const capabilities = new Set<string>();
  const nodeTypes = new Set<string>();
  const sideEffectNodes: { nodeId: string; type: string }[] = [];
  let emitsApproval = false;
  const walk = (
    nodes: readonly WorkflowNode[],
    edges: readonly unknown[],
  ): void => {
    void edges;
    for (const node of nodes) {
      nodeTypes.add(`${node.type}@${node.typeVersion}`);
      const registration = registry.get(node.type, node.typeVersion);
      for (const capability of registration?.requiredCapabilities ?? []) {
        capabilities.add(capability);
      }
      const sideEffect =
        node.sideEffectful === true || registration?.sideEffectful === true;
      if (sideEffect) {
        sideEffectNodes.push({ nodeId: node.id, type: node.type });
      }
      if (
        registration?.emitsApproval === true ||
        node.type === "human.approval"
      ) {
        emitsApproval = true;
      }
      const body = node.config.body;
      if (isPlainRecord(body) && Array.isArray(body.nodes)) {
        walk(body.nodes as WorkflowNode[], []);
      }
      const branches = node.config.branches;
      if (Array.isArray(branches)) {
        for (const branch of branches) {
          if (isPlainRecord(branch) && Array.isArray(branch.nodes)) {
            walk(branch.nodes as WorkflowNode[], []);
          }
        }
      }
    }
  };
  walk(document.nodes, document.edges);
  return {
    requiredCapabilities: [...capabilities].sort(),
    sideEffectful: sideEffectNodes.length > 0,
    emitsApproval,
    nodeTypes: [...nodeTypes].sort(),
    sideEffectNodes,
  };
}

/**
 * Scans active Vault SourceRef roots for `.kvflow` workflows, validates each
 * document strictly against the workflow node registry, and returns a
 * deterministic catalog plus bounded invalid-file diagnostics.
 *
 * @param options Vault descriptor, SourceRef ACL, and catalog bounds.
 * @returns Valid workflows and invalid `.kvflow` diagnostics.
 */
export function scanWorkflowCatalog(
  options: WorkflowCatalogOptions,
): WorkflowCatalogSnapshot {
  const env = options.env ?? process.env;
  const registry = options.registry ?? DEFAULT_WORKFLOW_REGISTRY;
  const roots = resolveSourceRoots(
    options.vault,
    env,
    options.store,
    options.allowedSourceRefIds,
  );
  const maxWorkflows = Math.min(
    options.maxWorkflows ?? WORKFLOW_CATALOG_LIMITS.maxWorkflows,
    WORKFLOW_CATALOG_LIMITS.maxWorkflows,
  );
  const workflows: WorkflowCatalogEntry[] = [];
  const invalid: WorkflowCatalogInvalidEntry[] = [];
  let scannedEntries = 0;
  const selectedIds =
    options.selectedWorkflowIds !== undefined
      ? new Set(options.selectedWorkflowIds)
      : undefined;
  const walk = (root: ResolvedSourceRoot, dir: string, depth: number): void => {
    if (
      depth > WORKFLOW_CATALOG_LIMITS.maxScanDepth ||
      workflows.length >= maxWorkflows ||
      scannedEntries >= WORKFLOW_CATALOG_LIMITS.maxScanEntries
    ) {
      return;
    }
    let entries: Array<import("node:fs").Dirent> = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true }) as Array<
        import("node:fs").Dirent
      >;
    } catch {
      return;
    }
    entries.sort((left, right) =>
      String(left.name) < String(right.name)
        ? -1
        : String(left.name) > String(right.name)
          ? 1
          : 0,
    );
    for (const entry of entries) {
      if (scannedEntries >= WORKFLOW_CATALOG_LIMITS.maxScanEntries) {
        return;
      }
      scannedEntries += 1;
      if (entry.isSymbolicLink()) {
        continue;
      }
      const fullPath = join(dir, String(entry.name));
      if (entry.isDirectory()) {
        if (
          String(entry.name) === ".git" ||
          String(entry.name) === "node_modules"
        ) {
          continue;
        }
        walk(root, fullPath, depth + 1);
        continue;
      }
      if (
        !entry.isFile() ||
        !String(entry.name).toLowerCase().endsWith(".kvflow")
      ) {
        continue;
      }
      const relativePath = relative(root.canonicalRoot, fullPath).replace(
        /\\/g,
        "/",
      );
      try {
        const stat = statSync(fullPath);
        if (stat.size > WORKFLOW_LIMITS.maxFileBytes) {
          invalid.push({
            sourceRefId: root.source.id,
            relativePath,
            errors: ["file exceeds maximum .kvflow size."],
          });
          continue;
        }
        const content = readFileSync(fullPath, "utf8");
        let parsedDocument: unknown;
        try {
          parsedDocument = JSON.parse(content) as unknown;
        } catch (error: unknown) {
          invalid.push({
            sourceRefId: root.source.id,
            relativePath,
            errors: [
              error instanceof Error ? error.message : "invalid .kvflow JSON.",
            ],
          });
          continue;
        }
        const validation = validateWorkflowDocument(parsedDocument, {
          registry,
          requireRegisteredNodeTypes: true,
        });
        if (!validation.valid || validation.document === null) {
          invalid.push({
            sourceRefId: root.source.id,
            relativePath,
            errors: validation.errors.slice(0, 8),
          });
          continue;
        }
        const document = validation.document;
        if (
          isPlainRecord(document.metadata) &&
          document.metadata.published === false
        ) {
          continue;
        }
        if (
          selectedIds !== undefined &&
          !selectedIds.has(document.id) &&
          !selectedIds.has(relativePath)
        ) {
          continue;
        }
        const requirements = collectWorkflowRequirements(document, registry);
        workflows.push({
          workflowId: document.id,
          name: document.name,
          ...(document.description !== undefined
            ? { description: document.description }
            : {}),
          sourceRefId: root.source.id,
          relativePath,
          absolutePath: realpathSync(fullPath),
          sha256: sha256Hex(content),
          byteLength: Buffer.byteLength(content, "utf8"),
          nodeCount: document.nodes.length,
          variables: document.variables,
          sideEffectful: requirements.sideEffectful,
          emitsApproval: requirements.emitsApproval,
          requiredCapabilities: requirements.requiredCapabilities,
          document,
        });
        if (workflows.length >= maxWorkflows) {
          return;
        }
      } catch (error: unknown) {
        invalid.push({
          sourceRefId: root.source.id,
          relativePath,
          errors: [
            error instanceof Error ? error.message : "unable to read workflow.",
          ],
        });
      }
    }
  };
  for (const root of roots) {
    walk(root, root.canonicalRoot, 0);
  }
  workflows.sort((left, right) => {
    if (left.workflowId !== right.workflowId) {
      return left.workflowId < right.workflowId ? -1 : 1;
    }
    return left.relativePath < right.relativePath ? -1 : 1;
  });
  return { workflows, invalid };
}

function findCatalogEntry(
  snapshot: WorkflowCatalogSnapshot,
  input: { readonly workflowId?: string; readonly workflowPath?: string },
): WorkflowCatalogEntry {
  if (input.workflowId !== undefined && input.workflowPath !== undefined) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      "Provide either workflowId or workflowPath, not both.",
    );
  }
  if (input.workflowId !== undefined) {
    const matches = snapshot.workflows.filter(
      (entry) => entry.workflowId === input.workflowId,
    );
    if (matches.length === 0) {
      throw new WorkflowError(
        "WORKFLOW_NOT_FOUND",
        `Workflow "${input.workflowId}" was not found in the active Vault catalog.`,
        [],
        { details: { workflowId: input.workflowId } },
      );
    }
    if (matches.length > 1) {
      throw new WorkflowError(
        "INVALID_STATE",
        `Workflow id "${input.workflowId}" is ambiguous across multiple files.`,
        [],
        { details: { candidatePaths: matches.map((m) => m.relativePath) } },
      );
    }
    return matches[0]!;
  }
  if (input.workflowPath !== undefined) {
    const normalized = normalizeWorkflowPath(input.workflowPath);
    const matches = snapshot.workflows.filter(
      (entry) =>
        entry.relativePath === normalized ||
        `${entry.sourceRefId}:${entry.relativePath}` === normalized,
    );
    if (matches.length === 0) {
      throw new WorkflowError(
        "WORKFLOW_NOT_FOUND",
        `Workflow path "${normalized}" was not found in the active Vault catalog.`,
        [],
        { details: { workflowPath: normalized } },
      );
    }
    return matches[0]!;
  }
  throw new WorkflowError(
    "VALIDATION_ERROR",
    "workflowId or workflowPath is required.",
  );
}

function compileDocumentStrict(
  raw: unknown,
  registry: WorkflowNodeTypeRegistry,
): WorkflowDocument {
  const validation = validateWorkflowDocument(raw, {
    registry,
    requireRegisteredNodeTypes: true,
  });
  if (!validation.valid || validation.document === null) {
    const first = validation.issues[0];
    throw new WorkflowError(
      first?.code ?? "VALIDATION_ERROR",
      `Invalid .kvflow document: ${validation.errors[0] ?? "validation failed"}`,
      validation.errors,
      { details: { issues: validation.issues.slice(0, 8) } },
    );
  }
  return validation.document;
}

function normalizeBudgetOverride(
  raw: WorkflowToolBudgetOverride | undefined,
): WorkflowToolBudgetOverride {
  if (raw === undefined) {
    return {};
  }
  if (!isPlainRecord(raw)) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      "budget must be a plain object override.",
    );
  }
  for (const key of Object.keys(raw)) {
    if (
      key !== "maxCostUsd" &&
      key !== "maxTokens" &&
      key !== "maxDurationMs"
    ) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        `Unsupported budget override field "${key}".`,
      );
    }
  }
  const out: {
    maxCostUsd?: number;
    maxTokens?: number;
    maxDurationMs?: number;
  } = {};
  if (raw.maxCostUsd !== undefined) {
    if (
      typeof raw.maxCostUsd !== "number" ||
      !Number.isFinite(raw.maxCostUsd) ||
      raw.maxCostUsd < 0 ||
      raw.maxCostUsd > WORKFLOW_LIMITS.maxCostUsd
    ) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "budget.maxCostUsd must be a bounded non-negative number.",
      );
    }
    out.maxCostUsd = raw.maxCostUsd;
  }
  if (raw.maxTokens !== undefined) {
    if (
      typeof raw.maxTokens !== "number" ||
      !Number.isInteger(raw.maxTokens) ||
      raw.maxTokens < 0 ||
      raw.maxTokens > WORKFLOW_LIMITS.maxTokens
    ) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "budget.maxTokens must be a bounded non-negative integer.",
      );
    }
    out.maxTokens = raw.maxTokens;
  }
  if (raw.maxDurationMs !== undefined) {
    if (
      typeof raw.maxDurationMs !== "number" ||
      !Number.isInteger(raw.maxDurationMs) ||
      raw.maxDurationMs < 1 ||
      raw.maxDurationMs > WORKFLOW_LIMITS.maxRunDurationMs
    ) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "budget.maxDurationMs must be a bounded positive integer.",
      );
    }
    out.maxDurationMs = raw.maxDurationMs;
  }
  return out;
}

/**
 * Clamps workflow run budgets to `min(documentPolicy, hostCap, override)` so
 * callers can only tighten, never widen, workflow/host execution caps.
 *
 * @param document Validated workflow document.
 * @param override Optional requested budget override.
 * @param hostCaps Optional host-level budget caps.
 * @returns Document with clamped budget and resolved effective limits.
 */
export function applyWorkflowBudgetCaps(
  document: WorkflowDocument,
  override: WorkflowToolBudgetOverride | undefined,
  hostCaps: WorkflowToolBudgetOverride | undefined,
): {
  readonly document: WorkflowDocument;
  readonly effectiveBudget: {
    readonly maxCostUsd: number;
    readonly maxTokens: number;
    readonly maxDurationMs: number;
  };
  readonly clamped: boolean;
} {
  const policy = resolveWorkflowRunPolicy(document.runPolicy);
  const normalizedOverride = normalizeBudgetOverride(override);
  const normalizedHost = normalizeBudgetOverride(hostCaps);
  const cap = (
    documentValue: number,
    hostValue: number | undefined,
    overrideValue: number | undefined,
  ): number =>
    Math.min(
      documentValue,
      hostValue ?? documentValue,
      overrideValue ?? documentValue,
    );
  const maxCostUsd = cap(
    policy.maxCostUsd,
    normalizedHost.maxCostUsd,
    normalizedOverride.maxCostUsd,
  );
  const maxTokens = cap(
    policy.maxTokens,
    normalizedHost.maxTokens,
    normalizedOverride.maxTokens,
  );
  const maxDurationMs = cap(
    policy.maxDurationMs,
    normalizedHost.maxDurationMs,
    normalizedOverride.maxDurationMs,
  );
  const clamped =
    (normalizedOverride.maxCostUsd !== undefined &&
      normalizedOverride.maxCostUsd > maxCostUsd) ||
    (normalizedOverride.maxTokens !== undefined &&
      normalizedOverride.maxTokens > maxTokens) ||
    (normalizedOverride.maxDurationMs !== undefined &&
      normalizedOverride.maxDurationMs > maxDurationMs);
  return {
    document: {
      ...document,
      runPolicy: {
        ...document.runPolicy,
        maxCostUsd,
        maxTokens,
        maxDurationMs,
      },
    },
    effectiveBudget: { maxCostUsd, maxTokens, maxDurationMs },
    clamped,
  };
}

function boundOutputPreview(
  value: WorkflowJsonValue | null,
  redactor: ReturnType<typeof createWorkflowRedactor>,
  maxChars: number,
): { readonly preview: string; readonly truncated: boolean } {
  if (value === null) {
    return { preview: "", truncated: false };
  }
  const sanitized = redactor.sanitizeJsonValue(value);
  let serialized: string;
  try {
    serialized = JSON.stringify(sanitized);
  } catch {
    serialized = "[Unserializable]";
  }
  if (serialized.length <= maxChars) {
    return { preview: serialized, truncated: false };
  }
  return {
    preview: `${serialized.slice(0, Math.max(0, maxChars - 3))}...`,
    truncated: true,
  };
}

function summarizeRunRecord(
  run: WorkflowRunRecord,
  redactor: ReturnType<typeof createWorkflowRedactor>,
  options: {
    readonly logLimit?: number;
    readonly traceLimit?: number;
    readonly previewChars?: number;
  } = {},
): WorkflowToolRunSummary {
  const maxLogs = Math.min(
    options.logLimit ?? 50,
    WORKFLOW_CATALOG_LIMITS.maxLogEntries,
  );
  const maxTraces = Math.min(
    options.traceLimit ?? 50,
    WORKFLOW_CATALOG_LIMITS.maxTraceEntries,
  );
  const previewChars =
    options.previewChars ?? WORKFLOW_CATALOG_LIMITS.maxToolOutputBytes;
  const { preview, truncated } = boundOutputPreview(
    run.output,
    redactor,
    previewChars,
  );
  const traces = run.nodeTraces.slice(-maxTraces).map((trace) => ({
    nodeId: trace.nodeId,
    nodeType: trace.nodeType,
    nodeTypeVersion: trace.nodeTypeVersion,
    status: trace.status,
    attempts: trace.attempts,
    cacheHit: trace.cacheHit,
    durationMs: trace.durationMs,
    usage: { ...trace.usage },
    outputPreview: redactor
      .redactText(trace.outputPreview)
      .slice(0, WORKFLOW_CATALOG_LIMITS.maxPreviewChars),
    artifactCount: trace.artifacts.length,
    ...(trace.error !== undefined
      ? { error: redactor.sanitizeStructuredError(trace.error) }
      : {}),
  }));
  const traceSummary = {
    total: run.nodeTraces.length,
    succeeded: run.nodeTraces.filter((t) => t.status === "succeeded").length,
    failed: run.nodeTraces.filter((t) => t.status === "failed").length,
    skipped: run.nodeTraces.filter((t) => t.status === "skipped").length,
    cancelled: run.nodeTraces.filter((t) => t.status === "cancelled").length,
    cacheHits: run.nodeTraces.filter((t) => t.cacheHit).length,
    totalDurationMs: run.nodeTraces.reduce(
      (sum, trace) => sum + trace.durationMs,
      0,
    ),
    traces,
  };
  const artifacts = run.nodeTraces.flatMap((trace) =>
    trace.artifacts.map((artifact) => ({
      ref: artifact.ref,
      sha256: artifact.sha256,
      byteLength: artifact.byteLength,
      mimeType: artifact.mimeType,
      nodeId: trace.nodeId,
    })),
  );
  const logs = run.logs.slice(-maxLogs).map((log) => ({
    ...(log.nodeId !== undefined ? { nodeId: log.nodeId } : {}),
    level: log.level,
    message: redactor
      .redactText(log.message)
      .slice(0, WORKFLOW_CATALOG_LIMITS.maxPreviewChars),
    timestamp: log.timestamp,
    ...(log.data !== undefined
      ? {
          dataPreview: JSON.stringify(
            redactor.sanitizeJsonValue(log.data),
          ).slice(0, 512),
        }
      : {}),
  }));
  const terminal =
    run.status === "completed" ||
    run.status === "failed" ||
    run.status === "cancelled";
  return {
    runId: run.runId,
    workflowId: run.workflowId,
    workflowName: run.workflowName,
    status: run.status,
    startedAt: run.startedAt,
    updatedAt: run.updatedAt,
    finishedAt: run.finishedAt,
    durationMs: run.durationMs,
    usage: { ...run.usage },
    error:
      run.error !== null ? redactor.sanitizeStructuredError(run.error) : null,
    outputPreview: preview,
    outputTruncated: truncated,
    artifacts,
    traceSummary,
    logs,
    streaming: {
      transport: "poll",
      pollTool: "workflow_get_run",
      cancelTool: "workflow_cancel",
      terminal,
    },
  };
}

function looksLikeScriptOrHtml(text: string): boolean {
  const lower = text.toLowerCase();
  if (
    lower.includes("<script") ||
    lower.includes("</script") ||
    lower.includes("javascript:") ||
    lower.includes("<iframe") ||
    lower.includes("</iframe")
  ) {
    return true;
  }
  for (const token of lower.split(/\s+/)) {
    if (token.startsWith("on") && token.includes("=") && token.length <= 96) {
      return true;
    }
  }
  return false;
}

function sanitizeAuthoringText(raw: string, maxLength = 512): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "";
  }
  if (looksLikeScriptOrHtml(trimmed)) {
    throw new WorkflowError(
      "UNSAFE_CONTENT",
      "Workflow authoring description must not contain HTML/script content.",
    );
  }
  return trimmed
    .replace(/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function slugifyWorkflowId(name: string): string {
  const collapsed = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const trimmedSlug = collapsed
    .replace(/^-/, "")
    .replace(/-$/, "")
    .slice(0, 48);
  return `workflow-${trimmedSlug.length > 0 ? trimmedSlug : "draft"}`;
}

const AUTHORING_NODE_DENYLIST: ReadonlySet<string> = new Set([
  "mcp.tool",
  "plugin.tool",
]);

const AUTHORING_ALLOWED_TYPES: ReadonlySet<string> = new Set(
  DEFAULT_WORKFLOW_REGISTRY.list()
    .filter((registration) => registration.typeVersion === 1)
    .map((registration) => registration.type)
    .filter((type) => !AUTHORING_NODE_DENYLIST.has(type)),
);

const AUTHORING_DEFAULT_POLICY = {
  maxDurationMs: 120_000,
  maxCostUsd: 2,
  maxTokens: 40_000,
  maxParallelNodes: 2,
  approvalMode: "prompt",
  cacheEnabled: true,
} as const;

function chooseTemplateForDescription(description: string): string {
  const lower = description.toLowerCase();
  if (
    /\b(write|save|create)\b.*\b(note|markdown|file)\b|\bwrite_note\b/.test(
      lower,
    )
  ) {
    return "approval-gated-write-note";
  }
  if (/\bcanvas\b|\bevidence\b|\bboard\b/.test(lower)) {
    return "evidence-to-canvas";
  }
  if (/\bclassify\b|\bllm\b|\bmodel\b|\bprovider\b/.test(lower)) {
    return "vault-classify-summarize";
  }
  return "research-brief";
}

function buildDraftDocument(
  input: WorkflowToolDraftInput,
  registry: WorkflowNodeTypeRegistry,
): WorkflowDocument {
  if (input.name !== undefined && typeof input.name !== "string") {
    throw new WorkflowError("VALIDATION_ERROR", "name must be a string.");
  }
  if (
    input.description !== undefined &&
    (typeof input.description !== "string" ||
      input.description.length > WORKFLOW_LIMITS.maxDescriptionChars)
  ) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      "description must be a bounded string.",
    );
  }
  if (input.templateId !== undefined) {
    if (typeof input.templateId !== "string") {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "templateId must be a string.",
      );
    }
    if (findWorkflowTemplate(input.templateId) === undefined) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        `Unknown workflow template "${input.templateId}".`,
      );
    }
  }
  if (input.plan !== undefined) {
    if (
      !isPlainRecord(input.plan) ||
      !Array.isArray(input.plan.nodes) ||
      input.plan.nodes.length === 0
    ) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "plan.nodes must be a non-empty array.",
      );
    }
    if (input.plan.nodes.length > WORKFLOW_CATALOG_LIMITS.maxAuthoringNodes) {
      throw new WorkflowError(
        "LIMIT_EXCEEDED",
        `plan.nodes must not exceed ${WORKFLOW_CATALOG_LIMITS.maxAuthoringNodes} entries.`,
      );
    }
    const idMap = new Map<string, string>();
    const nodes: Record<string, unknown>[] = [];
    const usedIds = new Set<string>();
    input.plan.nodes.forEach((node, index) => {
      if (!isPlainRecord(node)) {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          `plan.nodes[${index}] must be a plain object.`,
        );
      }
      if (typeof node.type !== "string") {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          `plan.nodes[${index}].type must be a string.`,
        );
      }
      if (
        !AUTHORING_ALLOWED_TYPES.has(node.type) ||
        !registry.hasType(node.type) ||
        node.type.startsWith("plugin.") ||
        node.type.startsWith("mcp.")
      ) {
        throw new WorkflowError(
          "UNSUPPORTED_NODE",
          `Workflow authoring cannot use node type "${node.type}".`,
          [],
          { details: { nodeType: node.type } },
        );
      }
      const rawId =
        typeof node.id === "string" && node.id.length > 0
          ? node.id
          : `node-${index + 1}`;
      if (
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(rawId) ||
        usedIds.has(rawId)
      ) {
        throw new WorkflowError(
          "INVALID_ID",
          `plan.nodes[${index}].id is invalid or duplicated.`,
        );
      }
      usedIds.add(rawId);
      const config = isPlainRecord(node.config) ? node.config : {};
      for (const [key, value] of Object.entries(config)) {
        if (/^\s*(?:__proto__|constructor|prototype)\s*$/.test(key)) {
          throw new WorkflowError(
            "PROTOTYPE_POLLUTION",
            "Node config contains a forbidden prototype key.",
          );
        }
        assertSafeWorkflowJsonValue(value, { path: `config.${key}` });
        if (typeof value === "string" && looksLikeScriptOrHtml(value)) {
          throw new WorkflowError(
            "UNSAFE_CONTENT",
            "Node config must not contain script/HTML content.",
          );
        }
      }
      nodes.push({
        id: rawId,
        type: node.type,
        typeVersion: 1,
        position: { x: 80 + index * 260, y: 120 },
        ...(typeof node.label === "string"
          ? { label: sanitizeAuthoringText(node.label, 128) }
          : {}),
        ...(typeof node.timeoutMs === "number"
          ? { timeoutMs: node.timeoutMs }
          : {}),
        config,
      });
    });
    const hasStart = nodes.some((node) => node.type === "start");
    const hasEnd = nodes.some((node) => node.type === "end");
    if (!hasStart) {
      usedIds.add("start");
      nodes.unshift({
        id: "start",
        type: "start",
        typeVersion: 1,
        position: { x: 0, y: 120 },
        config: { source: "value", value: "" },
      });
    }
    if (!hasEnd) {
      usedIds.add("end");
      nodes.push({
        id: "end",
        type: "end",
        typeVersion: 1,
        position: { x: 80 + nodes.length * 260, y: 120 },
        config: {},
      });
    }
    const edges: Record<string, unknown>[] = [];
    if (Array.isArray(input.plan.edges) && input.plan.edges.length > 0) {
      input.plan.edges.forEach((edge, index) => {
        if (!isPlainRecord(edge)) {
          throw new WorkflowError(
            "VALIDATION_ERROR",
            `plan.edges[${index}] must be a plain object.`,
          );
        }
        if (
          typeof edge.source !== "string" ||
          typeof edge.target !== "string"
        ) {
          throw new WorkflowError(
            "VALIDATION_ERROR",
            `plan.edges[${index}] requires string source and target.`,
          );
        }
        const kind =
          edge.kind === "control" || edge.kind === "approval"
            ? edge.kind
            : "data";
        edges.push({
          id:
            typeof edge.id === "string" && edge.id.length > 0
              ? edge.id
              : `edge-${index + 1}`,
          source: idMap.get(edge.source) ?? edge.source,
          target: idMap.get(edge.target) ?? edge.target,
          kind,
          sourcePort:
            typeof edge.sourcePort === "string" ? edge.sourcePort : "out",
          targetPort:
            typeof edge.targetPort === "string" ? edge.targetPort : "in",
        });
      });
    } else {
      for (let index = 0; index < nodes.length - 1; index += 1) {
        const source = nodes[index]!;
        const target = nodes[index + 1]!;
        const isApproval = source.type === "human.approval";
        edges.push({
          id: `edge-${index + 1}`,
          source: source.id,
          target: target.id,
          kind: isApproval ? "approval" : "data",
          sourcePort: isApproval ? "approved" : "out",
          targetPort: isApproval ? "approval" : "in",
        });
      }
    }
    const rawDocument: Record<string, unknown> = {
      format: "kveria.workflow",
      schemaVersion: 1,
      engineVersion: 1,
      id:
        typeof (input as { readonly id?: unknown }).id === "string" &&
        ((input as { readonly id?: string }).id ?? "").length > 0
          ? (input as { readonly id: string }).id
          : slugifyWorkflowId(
              typeof input.name === "string" ? input.name : "draft",
            ),
      name:
        typeof input.name === "string" && input.name.trim().length > 0
          ? sanitizeAuthoringText(input.name, 256)
          : "Draft Workflow",
      ...(typeof input.description === "string" &&
      input.description.trim().length > 0
        ? { description: sanitizeAuthoringText(input.description, 2048) }
        : {}),
      variables: Array.isArray(input.variables) ? input.variables : [],
      runPolicy: {
        ...AUTHORING_DEFAULT_POLICY,
        ...(isPlainRecord(input.runPolicy) ? input.runPolicy : {}),
      },
      nodes,
      edges,
    };
    return compileDocumentStrict(rawDocument, registry);
  }
  const description =
    typeof input.description === "string"
      ? sanitizeAuthoringText(input.description, 2048)
      : "";
  const templateId =
    input.templateId ?? chooseTemplateForDescription(description);
  const base = createWorkflowFromTemplate(templateId);
  const name =
    typeof input.name === "string" && input.name.trim().length > 0
      ? sanitizeAuthoringText(input.name, 256)
      : description.length > 0
        ? sanitizeAuthoringText(
            description.split(/[.!?\n]/)[0] ?? "Draft Workflow",
            256,
          )
        : `${base.name} Draft`;
  const draftId = slugifyWorkflowId(name);
  const variables = base.variables.map((variable) => {
    if (
      variable.name === "topic" &&
      description.length > 0 &&
      variable.defaultValue !== undefined
    ) {
      return { ...variable, defaultValue: description.slice(0, 512) };
    }
    return variable;
  });
  const rawDocument: Record<string, unknown> = {
    ...base,
    id: draftId,
    name,
    ...(description.length > 0
      ? { description: sanitizeAuthoringText(description, 2048) }
      : {}),
    metadata: { ...(base.metadata ?? {}), template: templateId },
    variables,
    ...(input.runPolicy !== undefined
      ? {
          runPolicy: {
            ...base.runPolicy,
            ...input.runPolicy,
          },
        }
      : {}),
  };
  return compileDocumentStrict(rawDocument, registry);
}

/** Diagnostic result used by repair to explain failed runs. */
function diagnoseFailureRun(
  run: WorkflowRunRecord,
  locale: LocaleId,
): {
  readonly errorCode?: WorkflowErrorCode;
  readonly failedNodeId?: string;
  readonly failedNodeType?: string;
  readonly summary: string;
  readonly suggestions: readonly string[];
} {
  const failedTrace = [...run.nodeTraces]
    .reverse()
    .find((trace) => trace.status === "failed" || trace.status === "cancelled");
  const errorCode = (run.error?.code ?? failedTrace?.error?.code) as
    WorkflowErrorCode | undefined;
  const failedNodeId = run.error?.nodeId ?? failedTrace?.nodeId;
  const failedNodeType = failedTrace?.nodeType;
  const summary =
    run.error !== null
      ? `${run.error.code}: ${run.error.message}`
      : failedTrace !== undefined
        ? `Node "${failedTrace.nodeId}" (${failedTrace.nodeType}) failed.`
        : localize(
            locale,
            "No failed node or run error was recorded.",
            "未记录失败节点或运行错误。",
          );
  const suggestions: string[] = [];
  switch (errorCode) {
    case "CAPABILITY_DENIED":
      suggestions.push(
        localize(
          locale,
          "Add a human.approval node and an approval edge, or enable the required capability in host policy.",
          "添加 human.approval 节点及审批边，或在宿主策略中启用所需能力。",
        ),
      );
      break;
    case "APPROVAL_REQUIRED":
      suggestions.push(
        localize(
          locale,
          "Approve the workflow run or configure an explicit approval node decision.",
          "请批准工作流运行，或配置显式审批节点决定。",
        ),
      );
      break;
    case "BUDGET_EXCEEDED":
      suggestions.push(
        localize(
          locale,
          "Reduce node maxTokens/maxCostUsd or raise the workflow runPolicy budget within host caps.",
          "降低节点 maxTokens/maxCostUsd，或在宿主上限内提高 runPolicy 预算。",
        ),
      );
      break;
    case "TIMEOUT":
      suggestions.push(
        localize(
          locale,
          "Increase node timeoutMs or runPolicy.maxDurationMs within host caps, and verify the external service is reachable.",
          "在宿主上限内增加节点 timeoutMs 或 runPolicy.maxDurationMs，并检查外部服务是否可达。",
        ),
      );
      break;
    case "VALIDATION_ERROR":
    case "INVALID_INPUT":
    case "INVALID_CONFIG":
      suggestions.push(
        localize(
          locale,
          "Fix the failing node config/variable values and re-run workflow_validate before execution.",
          "修复失败节点的配置/变量值，并在运行前重新执行 workflow_validate。",
        ),
      );
      break;
    case "CANCELLED":
      suggestions.push(
        localize(
          locale,
          "The run was cancelled; start a fresh run when ready.",
          "运行已取消；准备好后请重新启动。",
        ),
      );
      break;
    default:
      suggestions.push(
        localize(
          locale,
          "Inspect the trace outputPreview/error and adjust the highlighted node config or upstream input.",
          "检查追踪输出预览/错误，并调整相关节点配置或上游输入。",
        ),
      );
  }
  if (failedNodeType === "llm.complete") {
    suggestions.push(
      localize(
        locale,
        "Verify providerId/model/credentialRef exist in the active profile and Air-Gap/network allowlist permits the endpoint.",
        "确认活动配置中存在 providerId/model/credentialRef，且 Air-Gap/网络白名单允许该端点。",
      ),
    );
  }
  if (failedNodeType === "vault.write_note") {
    suggestions.push(
      localize(
        locale,
        "Ensure the target SourceRef is read-write and the workflow has an approved human.approval input.",
        "请确认目标 SourceRef 可写，且工作流已获得 human.approval 批准输入。",
      ),
    );
  }
  return {
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(failedNodeId !== undefined ? { failedNodeId } : {}),
    ...(failedNodeType !== undefined ? { failedNodeType } : {}),
    summary,
    suggestions,
  };
}

function attemptStructuralRepair(
  raw: unknown,
  registry: WorkflowNodeTypeRegistry,
): {
  readonly document: WorkflowDocument | null;
  readonly changes: readonly string[];
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
} {
  if (!isPlainRecord(raw) || !Array.isArray(raw.nodes)) {
    const validation = validateWorkflowDocument(raw, {
      registry,
      requireRegisteredNodeTypes: true,
    });
    return {
      document: validation.document,
      changes: [],
      errors: validation.errors,
      warnings: validation.warnings,
    };
  }
  const clone = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  const changes: string[] = [];
  const nodes = (clone.nodes as unknown[]).filter(isPlainRecord);
  nodes.forEach((node, index) => {
    if (typeof node.typeVersion !== "number") {
      node.typeVersion = 1;
      changes.push(
        `Set missing typeVersion on node "${String(node.id ?? index)}".`,
      );
    }
    if (!isPlainRecord(node.position)) {
      node.position = { x: 80 + index * 260, y: 120 };
      changes.push(
        `Added deterministic position to node "${String(node.id ?? index)}".`,
      );
    }
    if (!isPlainRecord(node.config)) {
      node.config = {};
      changes.push(
        `Initialized empty config on node "${String(node.id ?? index)}".`,
      );
    } else if (typeof node.type === "string") {
      const registration = registry.get(
        node.type,
        typeof node.typeVersion === "number" ? node.typeVersion : 1,
      );
      if (registration?.configSchema !== undefined) {
        const config = node.config as Record<string, unknown>;
        for (const field of registration.configSchema.fields) {
          if (
            field.defaultValue !== undefined &&
            !Object.prototype.hasOwnProperty.call(config, field.key)
          ) {
            config[field.key] = field.defaultValue;
            changes.push(
              `Applied default config.${field.key} on node "${String(node.id ?? index)}".`,
            );
          }
        }
      }
    }
  });
  const validation = validateWorkflowDocument(clone, {
    registry,
    requireRegisteredNodeTypes: true,
  });
  return {
    document: validation.document,
    changes,
    errors: validation.errors,
    warnings: validation.warnings,
  };
}

/** Public workflow tool service shared by Built-in Agent, Local MCP, and CLI. */
/** Input accepted by workflow tool `trigger_create`. */
export interface WorkflowToolCreateTriggerInput {
  readonly workflowId?: string;
  readonly workflowPath?: string;
  readonly document?: unknown;
  readonly kind: WorkflowTriggerKind;
  readonly name?: string;
  readonly config: WorkflowTriggerConfigInput;
  readonly inputs?: Readonly<Record<string, WorkflowJsonValue>>;
  readonly maxConcurrency?: number;
  readonly maxRunsPerMinute?: number;
  readonly enabled?: boolean;
}

/** Result returned by workflow tool `trigger_create`. */
export interface WorkflowToolCreateTriggerResult {
  readonly ok: true;
  readonly trigger: WorkflowTriggerRecord;
}

/** Result returned by workflow tool trigger list operations. */
export interface WorkflowToolTriggerListResult extends WorkflowTriggerListResult {
  readonly ok: true;
}

/** Result returned by workflow tool trigger state mutations. */
export interface WorkflowToolTriggerStateResult extends WorkflowTriggerStateResult {
  readonly ok: true;
}

/** Result returned by workflow tool trigger deletion. */
export interface WorkflowToolTriggerDeleteResult extends WorkflowTriggerDeleteResult {
  readonly ok: true;
}

/** Result returned by workflow tool trigger cancellation. */
export interface WorkflowToolTriggerCancelRunsResult extends WorkflowTriggerCancelRunsResult {
  readonly ok: true;
}

/** Result returned by workflow tool trigger event listing. */
export interface WorkflowToolTriggerEventsResult extends WorkflowTriggerListEventsResult {
  readonly ok: true;
}

export interface WorkflowToolService {
  list(): Promise<WorkflowCatalogSnapshot>;
  validate(input: WorkflowToolValidateInput): Promise<{
    readonly ok: true;
    readonly valid: boolean;
    readonly errors: readonly string[];
    readonly issues: readonly {
      readonly path: string;
      readonly code: string;
      readonly message: string;
    }[];
    readonly warnings: readonly string[];
    readonly workflow?: {
      readonly workflowId: string;
      readonly name: string;
      readonly sourceRefId: string;
      readonly relativePath: string;
      readonly sha256: string;
      readonly sideEffectful: boolean;
      readonly requiredCapabilities: readonly string[];
      readonly variables: readonly WorkflowVariable[];
    };
    readonly variables?: Readonly<Record<string, WorkflowJsonValue>>;
  }>;
  run(
    input: WorkflowToolRunInput,
    options?: WorkflowToolCallOptions,
  ): Promise<
    | {
        readonly ok: true;
        readonly runId: string;
        readonly workflowId: string;
        readonly status: string;
        readonly startedAt: string;
        readonly seed: number;
        readonly effectiveBudget: {
          readonly maxCostUsd: number;
          readonly maxTokens: number;
          readonly maxDurationMs: number;
        };
        readonly clampedBudget: boolean;
        readonly events?: readonly WorkflowRuntimeEvent[];
      }
    | WorkflowToolErrorPayload
  >;
  getRun(
    input: WorkflowToolGetRunInput,
  ): Promise<
    | { readonly ok: true; readonly run: WorkflowToolRunSummary }
    | WorkflowToolErrorPayload
  >;
  cancel(input: { readonly runId: string }): Promise<
    | {
        readonly ok: true;
        readonly runId: string;
        readonly cancelled: boolean;
        readonly status: string | null;
      }
    | WorkflowToolErrorPayload
  >;
  draft(input: WorkflowToolDraftInput): Promise<WorkflowToolDraftResult>;
  repair(input: WorkflowToolRepairInput): Promise<WorkflowToolRepairResult>;
  save(
    input: WorkflowToolSaveInput,
    options?: WorkflowToolCallOptions,
  ): Promise<WorkflowToolSaveResult>;
  listTriggers(
    input?: WorkflowTriggerListRequest,
  ): Promise<WorkflowToolTriggerListResult | WorkflowToolErrorPayload>;
  createTrigger(
    input: WorkflowToolCreateTriggerInput,
    options?: WorkflowToolCallOptions,
  ): Promise<WorkflowToolCreateTriggerResult | WorkflowToolErrorPayload>;
  pauseTrigger(
    triggerId: string,
    options?: WorkflowToolCallOptions,
  ): Promise<WorkflowToolTriggerStateResult | WorkflowToolErrorPayload>;
  resumeTrigger(
    triggerId: string,
    options?: WorkflowToolCallOptions,
  ): Promise<WorkflowToolTriggerStateResult | WorkflowToolErrorPayload>;
  deleteTrigger(
    triggerId: string,
    options?: WorkflowToolCallOptions,
  ): Promise<WorkflowToolTriggerDeleteResult | WorkflowToolErrorPayload>;
  cancelTriggerRuns(
    triggerId: string,
    options?: WorkflowToolCallOptions,
  ): Promise<WorkflowToolTriggerCancelRunsResult | WorkflowToolErrorPayload>;
  listTriggerEvents(
    input?: WorkflowTriggerListEventsRequest,
  ): Promise<WorkflowToolTriggerEventsResult | WorkflowToolErrorPayload>;
}

/**
 * Creates a complete workflow tool service with Vault `.kvflow` discovery,
 * schema validation, budget clamping, capability gating, approval verification,
 * run inspection/cancellation, bounded authoring/repair, and conflict-checked
 * save persistence.
 *
 * @param options Runtime, Vault catalog, capabilities, budgets, and approval hooks.
 * @returns Workflow tool service compatible with Agent/MCP/CLI adapters.
 */
export function createWorkflowToolService(
  options: WorkflowToolServiceOptions,
): WorkflowToolService {
  const env = options.env ?? process.env;
  const locale = options.locale ?? "en";
  const redactor = createWorkflowRedactor({
    ...(options.knownSecrets !== undefined
      ? { knownSecrets: options.knownSecrets }
      : {}),
  });
  const allowedCapabilities = new Set<string>(
    options.capabilities ?? [
      "vault.read",
      "vault.write",
      "qcce.query",
      "llm",
      "agent",
      "agent.acp",
      "canvas.write",
      "mcp.tool",
      "plugin.tool",
      "network.outbound",
      "process.spawn",
      "ui.panel",
    ],
  );
  const requireApprovalForSideEffects =
    options.requireApprovalForSideEffects ?? true;

  const resolveVault = async (): Promise<WorkflowCatalogVaultDescriptor> => {
    const vault =
      options.getVault !== undefined ? await options.getVault() : options.vault;
    if (vault === null || vault === undefined) {
      throw new WorkflowError(
        "INVALID_STATE",
        "No active Vault is available for workflow tools.",
      );
    }
    return vault;
  };

  const resolveRuntime = async (): Promise<WorkflowRuntime> => {
    if (options.runtime !== undefined) {
      return options.runtime;
    }
    if (options.getRuntime !== undefined) {
      return await options.getRuntime();
    }
    throw new WorkflowError(
      "INVALID_STATE",
      "Workflow runtime is not configured for workflow tools.",
    );
  };

  const resolveRegistry = async (): Promise<WorkflowNodeTypeRegistry> => {
    if (options.registry !== undefined) {
      return options.registry;
    }
    if (options.runtime !== undefined) {
      return options.runtime.nodeRegistry;
    }
    if (options.getRuntime !== undefined) {
      try {
        return (await resolveRuntime()).nodeRegistry;
      } catch {
        return DEFAULT_WORKFLOW_REGISTRY;
      }
    }
    return DEFAULT_WORKFLOW_REGISTRY;
  };

  const catalog = async (
    registry: WorkflowNodeTypeRegistry,
  ): Promise<WorkflowCatalogSnapshot> => {
    const vault = await resolveVault();
    return scanWorkflowCatalog({
      vault,
      env,
      ...(options.store !== undefined ? { store: options.store } : {}),
      ...(options.allowedSourceRefIds !== undefined
        ? { allowedSourceRefIds: options.allowedSourceRefIds }
        : {}),
      ...(options.selectedWorkflowIds !== undefined
        ? { selectedWorkflowIds: options.selectedWorkflowIds }
        : {}),
      registry,
    });
  };

  const requireCapabilities = (
    document: WorkflowDocument,
    registry: WorkflowNodeTypeRegistry,
  ): void => {
    const requirements = collectWorkflowRequirements(document, registry);
    const missing = requirements.requiredCapabilities.filter(
      (capability) => !allowedCapabilities.has(capability),
    );
    if (missing.length > 0) {
      throw new WorkflowError(
        "CAPABILITY_DENIED",
        `Workflow requires capabilities not allowed by this host: ${missing.join(", ")}.`,
        [],
        { details: { missingCapabilities: missing } },
      );
    }
  };

  const approveIfNeeded = async (
    request: WorkflowToolApprovalRequest,
    callOptions: WorkflowToolCallOptions | undefined,
  ): Promise<void> => {
    if (options.readOnly === true) {
      throw new WorkflowError(
        "CAPABILITY_DENIED",
        "Workflow tools are running in read-only mode.",
      );
    }
    if (callOptions?.approvalGranted === true) {
      return;
    }
    if (options.requestApproval === undefined) {
      throw new WorkflowError(
        "APPROVAL_REQUIRED",
        localize(
          locale,
          `Workflow operation "${request.toolName}" requires explicit host approval.`,
          `工作流操作“${request.toolName}”需要显式宿主审批。`,
        ),
        [],
        {
          details: {
            workflowId: request.workflowId,
            action: request.action,
            capability: request.capability,
          },
        },
      );
    }
    let approved = false;
    try {
      approved = (await options.requestApproval(request)) === true;
    } catch {
      approved = false;
    }
    if (!approved) {
      throw new WorkflowError(
        "APPROVAL_DENIED",
        localize(
          locale,
          `Workflow operation "${request.toolName}" was denied by the host approval policy.`,
          `工作流操作“${request.toolName}”已被宿主审批策略拒绝。`,
        ),
        [],
        { details: { workflowId: request.workflowId, action: request.action } },
      );
    }
  };

  const getRunInternal = async (
    input: WorkflowToolGetRunInput,
  ): Promise<WorkflowToolRunSummary> => {
    if (typeof input.runId !== "string" || input.runId.trim().length === 0) {
      throw new WorkflowError("RUN_NOT_FOUND", "runId must be non-empty.");
    }
    const runtime = await resolveRuntime();
    let run = runtime.getRun(input.runId);
    if (run === null) {
      throw new WorkflowError(
        "RUN_NOT_FOUND",
        `Workflow run "${input.runId}" was not found.`,
      );
    }
    if (
      input.waitMs !== undefined &&
      run.status === "running" &&
      input.waitMs > 0
    ) {
      const waitMs = Math.min(input.waitMs, 120_000);
      try {
        run = await runtime.waitForRun(input.runId, { timeoutMs: waitMs });
      } catch (error: unknown) {
        if (error instanceof WorkflowError && error.code === "TIMEOUT") {
          run = runtime.getRun(input.runId) ?? run;
        } else {
          throw error;
        }
      }
    }
    return summarizeRunRecord(run, redactor, {
      ...(input.logLimit !== undefined ? { logLimit: input.logLimit } : {}),
      ...(input.traceLimit !== undefined
        ? { traceLimit: input.traceLimit }
        : {}),
    });
  };

  return {
    async list() {
      const registry = await resolveRegistry();
      return await catalog(registry);
    },

    async validate(input) {
      const registry = await resolveRegistry();
      const hasDocument = input.document !== undefined;
      const hasCatalogRef =
        input.workflowId !== undefined || input.workflowPath !== undefined;
      if (hasDocument && hasCatalogRef) {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          "Provide document or workflowId/workflowPath, not both.",
        );
      }
      let rawDocument: unknown;
      let catalogEntry: WorkflowCatalogEntry | undefined;
      if (hasDocument) {
        rawDocument = input.document;
      } else if (hasCatalogRef) {
        catalogEntry = findCatalogEntry(await catalog(registry), input);
        rawDocument = catalogEntry.document;
      } else {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          "document or workflowId/workflowPath is required.",
        );
      }
      const validation = validateWorkflowDocument(rawDocument, {
        registry,
        requireRegisteredNodeTypes: true,
      });
      let variableValues:
        Readonly<Record<string, WorkflowJsonValue>> | undefined;
      const errors = [...validation.errors];
      const issues = [...validation.issues];
      if (validation.valid && validation.document !== null) {
        if (input.inputs !== undefined) {
          try {
            variableValues = resolveWorkflowVariables(
              validation.document.variables,
              input.inputs,
            );
          } catch (error: unknown) {
            const normalized =
              error instanceof WorkflowError
                ? error
                : new WorkflowError(
                    "VALIDATION_ERROR",
                    error instanceof Error ? error.message : String(error),
                  );
            errors.push(normalized.message);
            issues.push({
              path: "inputs",
              code: normalized.code,
              message: normalized.message,
            });
          }
        } else {
          try {
            variableValues = resolveWorkflowVariables(
              validation.document.variables,
              {},
            );
          } catch {
            // Required variables must be supplied at run time; validation stays valid.
          }
        }
        const requirements = collectWorkflowRequirements(
          validation.document,
          registry,
        );
        return {
          ok: true,
          valid: validation.valid && errors.length === 0,
          errors,
          issues: redactor.sanitizeJsonValue(
            issues as unknown as WorkflowJsonValue,
          ) as unknown as typeof issues,
          warnings: validation.warnings,
          ...(catalogEntry !== undefined
            ? {
                workflow: {
                  workflowId: catalogEntry.workflowId,
                  name: catalogEntry.name,
                  sourceRefId: catalogEntry.sourceRefId,
                  relativePath: catalogEntry.relativePath,
                  sha256: catalogEntry.sha256,
                  sideEffectful: catalogEntry.sideEffectful,
                  requiredCapabilities: catalogEntry.requiredCapabilities,
                  variables: catalogEntry.variables,
                },
              }
            : validation.document !== null
              ? {
                  workflow: {
                    workflowId: validation.document.id,
                    name: validation.document.name,
                    sourceRefId: "",
                    relativePath: "",
                    sha256: await computeWorkflowDocumentSha256(
                      validation.document,
                    ),
                    sideEffectful: requirements.sideEffectful,
                    requiredCapabilities: requirements.requiredCapabilities,
                    variables: validation.document.variables,
                  },
                }
              : {}),
          ...(variableValues !== undefined
            ? {
                variables: redactor.sanitizeJsonValue(
                  variableValues as WorkflowJsonValue,
                ) as unknown as Readonly<Record<string, WorkflowJsonValue>>,
              }
            : {}),
        };
      }
      return {
        ok: true,
        valid: false,
        errors: errors.map((message) => redactor.redactText(message)),
        issues: issues.map((issue) => ({
          ...issue,
          message: redactor.redactText(issue.message),
        })),
        warnings: validation.warnings,
        ...(catalogEntry !== undefined
          ? {
              workflow: {
                workflowId: catalogEntry.workflowId,
                name: catalogEntry.name,
                sourceRefId: catalogEntry.sourceRefId,
                relativePath: catalogEntry.relativePath,
                sha256: catalogEntry.sha256,
                sideEffectful: catalogEntry.sideEffectful,
                requiredCapabilities: catalogEntry.requiredCapabilities,
                variables: catalogEntry.variables,
              },
            }
          : {}),
      };
    },

    async run(input, callOptions) {
      try {
        const registry = await resolveRegistry();
        const hasDocument = input.document !== undefined;
        const hasCatalogRef =
          input.workflowId !== undefined || input.workflowPath !== undefined;
        if (hasDocument && hasCatalogRef) {
          throw new WorkflowError(
            "VALIDATION_ERROR",
            "Provide document or workflowId/workflowPath, not both.",
          );
        }
        let document: WorkflowDocument;
        let catalogEntry: WorkflowCatalogEntry | undefined;
        if (hasDocument) {
          document = compileDocumentStrict(input.document, registry);
        } else if (hasCatalogRef) {
          catalogEntry = findCatalogEntry(await catalog(registry), input);
          document = catalogEntry.document;
        } else {
          throw new WorkflowError(
            "VALIDATION_ERROR",
            "document or workflowId/workflowPath is required.",
          );
        }
        const resolvedInputs = resolveWorkflowVariables(
          document.variables,
          input.inputs ?? {},
        );
        requireCapabilities(document, registry);
        const requirements = collectWorkflowRequirements(document, registry);
        const budget = applyWorkflowBudgetCaps(
          document,
          input.budget,
          options.hostBudgetCaps,
        );
        if (
          requirements.sideEffectful &&
          (requireApprovalForSideEffects || options.readOnly === true)
        ) {
          await approveIfNeeded(
            buildWorkflowRunApprovalRequest(
              budget.document,
              requirements,
              catalogEntry,
              locale,
            ),
            callOptions,
          );
        } else if (options.readOnly === true) {
          throw new WorkflowError(
            "CAPABILITY_DENIED",
            "Workflow tools are running in read-only mode.",
          );
        }
        if (callOptions?.signal?.aborted === true) {
          throw new WorkflowError(
            "CANCELLED",
            "Workflow run request was cancelled before start.",
          );
        }
        const runtime = await resolveRuntime();
        const request: WorkflowRunRequest = {
          document: budget.document,
          inputs: resolvedInputs,
          ...(input.invalidateNodeIds !== undefined
            ? { invalidateNodeIds: input.invalidateNodeIds }
            : {}),
          ...(input.useCache !== undefined ? { useCache: input.useCache } : {}),
        };
        const started = await runtime.run(request);
        const events: WorkflowRuntimeEvent[] = [];
        let unsubscribe: (() => void) | undefined;
        const signalAborted = (): boolean =>
          callOptions?.signal?.aborted === true;
        const shouldWait =
          input.wait === true ||
          (input.waitMs !== undefined && input.waitMs > 0);
        if (shouldWait) {
          unsubscribe = runtime.subscribe(
            (event) => {
              if (events.length < 200) {
                events.push(event);
              }
            },
            { runId: started.runId },
          );
        }
        try {
          if (shouldWait) {
            const waitMs = input.waitMs ?? 30_000;
            const timeoutMs = Math.min(Math.max(1, waitMs), 120_000);
            try {
              const run = await runtime.waitForRun(started.runId, {
                timeoutMs,
              });
              if (signalAborted()) {
                await runtime.cancel(started.runId);
              }
              return {
                ok: true,
                runId: started.runId,
                workflowId: started.workflowId,
                status: run.status,
                startedAt: started.startedAt,
                seed: started.seed,
                effectiveBudget: budget.effectiveBudget,
                clampedBudget: budget.clamped,
                events: events.map((event) =>
                  sanitizeRuntimeEvent(event, redactor),
                ),
              };
            } catch (error: unknown) {
              if (error instanceof WorkflowError && error.code === "TIMEOUT") {
                return {
                  ok: true,
                  runId: started.runId,
                  workflowId: started.workflowId,
                  status: "running",
                  startedAt: started.startedAt,
                  seed: started.seed,
                  effectiveBudget: budget.effectiveBudget,
                  clampedBudget: budget.clamped,
                  events: events.map((event) =>
                    sanitizeRuntimeEvent(event, redactor),
                  ),
                };
              }
              throw error;
            }
          }
          return {
            ok: true,
            runId: started.runId,
            workflowId: started.workflowId,
            status: started.status,
            startedAt: started.startedAt,
            seed: started.seed,
            effectiveBudget: budget.effectiveBudget,
            clampedBudget: budget.clamped,
            ...(events.length > 0
              ? {
                  events: events.map((event) =>
                    sanitizeRuntimeEvent(event, redactor),
                  ),
                }
              : {}),
          };
        } finally {
          unsubscribe?.();
        }
      } catch (error: unknown) {
        return toErrorPayload(error);
      }
    },

    async getRun(input) {
      try {
        return {
          ok: true,
          run: await getRunInternal(input),
        };
      } catch (error: unknown) {
        return toErrorPayload(error);
      }
    },

    async cancel(input) {
      try {
        const runtime = await resolveRuntime();
        const result = await runtime.cancel(input.runId);
        return {
          ok: true,
          runId: result.runId,
          cancelled: result.cancelled,
          status: result.status,
        };
      } catch (error: unknown) {
        return toErrorPayload(error);
      }
    },

    async draft(input) {
      const registry = await resolveRegistry();
      const document = buildDraftDocument(input, registry);
      const serialized = serializeWorkflowDocument(document);
      const requirements = collectWorkflowRequirements(document, registry);
      const validation = validateWorkflowDocument(document, {
        registry,
        requireRegisteredNodeTypes: true,
      });
      return {
        ok: true,
        document,
        serializedByteLength: Buffer.byteLength(serialized, "utf8"),
        summary: {
          workflowId: document.id,
          name: document.name,
          nodeCount: document.nodes.length,
          variableNames: document.variables.map((variable) => variable.name),
          sideEffectful: requirements.sideEffectful,
          requiredCapabilities: requirements.requiredCapabilities,
          suggestedFileName: `${document.id.replace(/[^A-Za-z0-9._-]/g, "-")}.kvflow`,
        },
        validation: {
          valid: validation.valid,
          errors: validation.errors,
          warnings: validation.warnings,
        },
      };
    },

    async repair(input) {
      const registry = await resolveRegistry();
      let rawDocument: unknown;
      let workflowId: string | undefined;
      if (input.document !== undefined) {
        rawDocument = input.document;
        const initial = validateWorkflowDocument(input.document, {
          registry,
          requireRegisteredNodeTypes: true,
        });
        workflowId = initial.document?.id;
      } else if (
        input.workflowId !== undefined ||
        input.workflowPath !== undefined
      ) {
        const entry = findCatalogEntry(await catalog(registry), input);
        rawDocument = entry.document;
        workflowId = entry.workflowId;
      } else if (input.failureRunId !== undefined) {
        rawDocument = undefined;
      } else {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          "document, workflowId/workflowPath, or failureRunId is required.",
        );
      }
      const repaired =
        rawDocument !== undefined
          ? attemptStructuralRepair(rawDocument, registry)
          : {
              document: null,
              changes: [],
              errors: [],
              warnings: [],
            };
      let diagnosis: WorkflowToolRepairResult["diagnosis"] = {
        summary: localize(
          locale,
          "No failed run was supplied; structural validation only.",
          "未提供失败运行；仅进行结构校验。",
        ),
      };
      let suggestions: string[] = [];
      if (input.failureRunId !== undefined) {
        const runtime = await resolveRuntime();
        const run = runtime.getRun(input.failureRunId);
        if (run === null) {
          throw new WorkflowError(
            "RUN_NOT_FOUND",
            `Workflow run "${input.failureRunId}" was not found.`,
          );
        }
        const failed = diagnoseFailureRun(run, locale);
        diagnosis = {
          failureRunId: input.failureRunId,
          ...(failed.errorCode !== undefined
            ? { errorCode: failed.errorCode }
            : {}),
          ...(failed.failedNodeId !== undefined
            ? { failedNodeId: failed.failedNodeId }
            : {}),
          ...(failed.failedNodeType !== undefined
            ? { failedNodeType: failed.failedNodeType }
            : {}),
          summary: failed.summary,
        };
        suggestions = [...failed.suggestions];
      }
      if (!repaired.document) {
        suggestions.push(
          localize(
            locale,
            "Regenerate the workflow with workflow_draft from a bounded description or plan.",
            "请根据受限描述或计划使用 workflow_draft 重新生成工作流。",
          ),
        );
      }
      return {
        ok: true,
        valid: repaired.errors.length === 0 && repaired.document !== null,
        repaired: repaired.changes.length > 0 && repaired.document !== null,
        changes: repaired.changes,
        diagnosis,
        suggestions,
        document: repaired.document,
        validation: {
          valid: repaired.errors.length === 0 && repaired.document !== null,
          errors: repaired.errors,
          warnings: repaired.warnings,
        },
        ...(workflowId !== undefined ? { workflowId } : {}),
      };
    },

    async listTriggers(input = {}) {
      try {
        const runtime = await resolveRuntime();
        return {
          ok: true,
          triggers: runtime.triggers.list(
            input.workflowId !== undefined
              ? { workflowId: input.workflowId }
              : {},
          ),
        };
      } catch (error: unknown) {
        return toErrorPayload(error);
      }
    },

    async createTrigger(input, callOptions) {
      try {
        if (options.readOnly === true) {
          throw new WorkflowError(
            "CAPABILITY_DENIED",
            "Workflow tools are running in read-only mode.",
          );
        }
        const registry = await resolveRegistry();
        const hasDocument = input.document !== undefined;
        const hasCatalogRef =
          input.workflowId !== undefined || input.workflowPath !== undefined;
        if (hasDocument && hasCatalogRef) {
          throw new WorkflowError(
            "VALIDATION_ERROR",
            "Provide document or workflowId/workflowPath, not both.",
          );
        }
        let document: WorkflowDocument;
        if (hasDocument) {
          document = compileDocumentStrict(input.document, registry);
        } else if (hasCatalogRef) {
          const entry = findCatalogEntry(await catalog(registry), input);
          document = entry.document;
        } else {
          throw new WorkflowError(
            "VALIDATION_ERROR",
            "document or workflowId/workflowPath is required.",
          );
        }
        if (
          input.kind === "webhook" &&
          (input.config === undefined ||
            typeof input.config !== "object" ||
            input.config === null ||
            !Object.prototype.hasOwnProperty.call(input.config, "secret"))
        ) {
          throw new WorkflowError(
            "INVALID_CONFIG",
            "Webhook trigger creation requires an explicit config.secret.",
          );
        }
        requireCapabilities(document, registry);
        await approveIfNeeded(
          buildWorkflowTriggerApprovalRequest(
            document,
            input.kind,
            input.name,
            locale,
          ),
          callOptions,
        );
        const runtime = await resolveRuntime();
        const created = await runtime.triggers.create({
          ...(input.name !== undefined ? { name: input.name } : {}),
          document,
          kind: input.kind,
          config: input.config,
          ...(input.inputs !== undefined ? { inputs: input.inputs } : {}),
          ...(input.maxConcurrency !== undefined
            ? { maxConcurrency: input.maxConcurrency }
            : {}),
          ...(input.maxRunsPerMinute !== undefined
            ? { maxRunsPerMinute: input.maxRunsPerMinute }
            : {}),
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        });
        const result: WorkflowToolCreateTriggerResult = {
          ok: true,
          trigger: created.trigger,
        };
        return result;
      } catch (error: unknown) {
        return toErrorPayload(error);
      }
    },

    async pauseTrigger(triggerId, callOptions) {
      try {
        if (options.readOnly === true) {
          throw new WorkflowError(
            "CAPABILITY_DENIED",
            "Workflow tools are running in read-only mode.",
          );
        }
        if (callOptions?.signal?.aborted === true) {
          throw new WorkflowError(
            "CANCELLED",
            "Workflow trigger request was cancelled.",
          );
        }
        const runtime = await resolveRuntime();
        const result = await runtime.triggers.pause(triggerId);
        return { ok: true, trigger: result.trigger };
      } catch (error: unknown) {
        return toErrorPayload(error);
      }
    },

    async resumeTrigger(triggerId, callOptions) {
      try {
        if (options.readOnly === true) {
          throw new WorkflowError(
            "CAPABILITY_DENIED",
            "Workflow tools are running in read-only mode.",
          );
        }
        if (callOptions?.signal?.aborted === true) {
          throw new WorkflowError(
            "CANCELLED",
            "Workflow trigger request was cancelled.",
          );
        }
        const runtime = await resolveRuntime();
        const result = await runtime.triggers.resume(triggerId);
        return { ok: true, trigger: result.trigger };
      } catch (error: unknown) {
        return toErrorPayload(error);
      }
    },

    async deleteTrigger(triggerId, callOptions) {
      try {
        if (options.readOnly === true) {
          throw new WorkflowError(
            "CAPABILITY_DENIED",
            "Workflow tools are running in read-only mode.",
          );
        }
        if (callOptions?.signal?.aborted === true) {
          throw new WorkflowError(
            "CANCELLED",
            "Workflow trigger request was cancelled.",
          );
        }
        const runtime = await resolveRuntime();
        const result = await runtime.triggers.delete(triggerId);
        return { ok: true, ...result };
      } catch (error: unknown) {
        return toErrorPayload(error);
      }
    },

    async cancelTriggerRuns(triggerId, callOptions) {
      try {
        if (options.readOnly === true) {
          throw new WorkflowError(
            "CAPABILITY_DENIED",
            "Workflow tools are running in read-only mode.",
          );
        }
        if (callOptions?.signal?.aborted === true) {
          throw new WorkflowError(
            "CANCELLED",
            "Workflow trigger request was cancelled.",
          );
        }
        const runtime = await resolveRuntime();
        const result = await runtime.triggers.cancelRuns(triggerId);
        return { ok: true, ...result };
      } catch (error: unknown) {
        return toErrorPayload(error);
      }
    },

    async listTriggerEvents(input = {}) {
      try {
        const runtime = await resolveRuntime();
        const events = runtime.triggers.listEvents(input);
        return { ok: true, events };
      } catch (error: unknown) {
        return toErrorPayload(error);
      }
    },

    async save(input, callOptions) {
      const registry = await resolveRegistry();
      const document = compileDocumentStrict(input.document, registry);
      requireCapabilities(document, registry);
      const requirements = collectWorkflowRequirements(document, registry);
      const vault = await resolveVault();
      const vaultBaseDir = resolveVaultBaseDir(vault, options.store);
      const fileName = assertSafeFileSegment(
        input.fileName ??
          `${document.id.replace(/[^A-Za-z0-9._-]/g, "-")}.kvflow`,
        "fileName",
      );
      if (!fileName.toLowerCase().endsWith(".kvflow")) {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          "fileName must end with .kvflow.",
        );
      }
      let targetDir: string;
      let sourceRef: VaultManifest["sources"][number];
      let relativeDir: string;
      if (input.workflowPath !== undefined) {
        const normalized = normalizeWorkflowPath(input.workflowPath);
        if (!normalized.toLowerCase().endsWith(".kvflow")) {
          throw new WorkflowError(
            "VALIDATION_ERROR",
            "workflowPath must end with .kvflow.",
          );
        }
        const parentRel = normalized.includes("/")
          ? normalized.slice(0, normalized.lastIndexOf("/"))
          : "";
        const target = resolveVaultCreationTarget({
          manifest: vault.manifest,
          vaultBaseDir,
          env,
          ...(parentRel.length > 0 ? { parentDir: parentRel } : {}),
          ...(input.sourceRefId !== undefined
            ? { sourceRefId: input.sourceRefId }
            : {}),
          placement: "always-default",
        });
        targetDir = target.dirPath;
        sourceRef = target.sourceRef;
        relativeDir = target.relativeDir;
      } else {
        const target: ResolvedVaultCreationTarget = resolveVaultCreationTarget({
          manifest: vault.manifest,
          vaultBaseDir,
          env,
          ...(input.parentDir !== undefined
            ? { parentDir: input.parentDir }
            : {}),
          ...(input.sourceRefId !== undefined
            ? { sourceRefId: input.sourceRefId }
            : {}),
          placement: "always-default",
        });
        targetDir = target.dirPath;
        sourceRef = target.sourceRef;
        relativeDir = target.relativeDir;
      }
      assertSourceRefWritable(sourceRef, "save workflow");
      const canonicalRoot = existsSync(targetDir)
        ? realpathSync(targetDir)
        : targetDir;
      if (hasSymlinkBetween(targetDir, join(targetDir, fileName))) {
        throw new WorkflowError(
          "CAPABILITY_DENIED",
          "Workflow save target must not traverse symbolic links.",
        );
      }
      const targetPath = join(canonicalRoot, fileName);
      const relativePath =
        relativeDir.length > 0 ? `${relativeDir}/${fileName}` : fileName;
      const exists = existsSync(targetPath);
      if (exists) {
        const existingContent = readFileSync(targetPath, "utf8");
        const existingSha = sha256Hex(existingContent);
        if (input.expectedSha256 === undefined) {
          throw new WorkflowError(
            "CONFLICT",
            `Workflow file already exists at "${relativePath}"; provide expectedSha256 to overwrite.`,
            [],
            {
              details: {
                reason: "file_exists",
                relativePath,
                currentSha256: existingSha,
              },
            },
          );
        }
        if (input.expectedSha256 !== existingSha) {
          throw new WorkflowError(
            "CONFLICT",
            `Workflow file "${relativePath}" changed on disk (expected ${input.expectedSha256}, found ${existingSha}).`,
            [],
            {
              details: {
                reason: "hash_mismatch",
                relativePath,
                currentSha256: existingSha,
              },
            },
          );
        }
      } else if (input.expectedSha256 !== undefined) {
        throw new WorkflowError(
          "CONFLICT",
          `Workflow file "${relativePath}" is missing on disk; cannot apply expectedSha256.`,
          [],
          {
            details: {
              reason: "file_missing",
              relativePath,
              currentSha256: null,
            },
          },
        );
      }
      const serialized = serializeWorkflowDocument(document);
      const byteLength = Buffer.byteLength(serialized, "utf8");
      if (byteLength > WORKFLOW_LIMITS.maxFileBytes) {
        throw new WorkflowError(
          "FILE_TOO_LARGE",
          `Workflow document exceeds ${WORKFLOW_LIMITS.maxFileBytes} bytes.`,
        );
      }
      await approveIfNeeded(
        buildWorkflowSaveApprovalRequest(
          document,
          requirements,
          sourceRef.id,
          relativePath,
          byteLength,
          locale,
        ),
        callOptions,
      );
      mkdirSync(canonicalRoot, { recursive: true });
      const tempPath = join(
        canonicalRoot,
        `.${fileName}.${process.pid}.${Date.now().toString(36)}.tmp`,
      );
      try {
        writeFileSync(tempPath, serialized, { encoding: "utf8", mode: 0o644 });
        renameSync(tempPath, targetPath);
      } catch (error: unknown) {
        try {
          rmSync(tempPath, { force: true });
        } catch {
          // Best-effort temp cleanup.
        }
        if (error instanceof VaultTargetError) {
          throw new WorkflowError(
            error.code === "SOURCE_READ_ONLY"
              ? "CAPABILITY_DENIED"
              : "VALIDATION_ERROR",
            error.message,
          );
        }
        throw error;
      }
      return {
        ok: true,
        workflowId: document.id,
        sourceRefId: sourceRef.id,
        relativePath,
        sha256: sha256Hex(serialized),
        byteLength,
        created: !exists,
      };
    },
  };
}

/**
 * Creates a runtime trigger run delegate that routes trigger-initiated runs
 * through an existing workflow tool service so capability, approval, budget,
 * and plugin lifecycle gates remain identical to manual runs.
 *
 * @param service Workflow tool service owning runtime and approval boundaries.
 * @returns Trigger run delegate suitable for `WorkflowRuntimeOptions.triggers`.
 */
export function createWorkflowToolTriggerDelegate(
  service: Pick<WorkflowToolService, "run">,
): WorkflowTriggerRunDelegate {
  return async (request) => {
    const result = await service.run({
      document: request.document,
      inputs: request.inputs,
      wait: false,
    });
    if (result.ok !== true) {
      throw new WorkflowError(result.error.code, result.error.message, [], {
        ...(result.error.nodeId !== undefined
          ? { nodeId: result.error.nodeId }
          : {}),
        ...(result.error.details !== undefined
          ? { details: result.error.details }
          : {}),
      });
    }
    return { runId: result.runId, workflowId: result.workflowId };
  };
}

function sanitizeRuntimeEvent(
  event: WorkflowRuntimeEvent,
  redactor: ReturnType<typeof createWorkflowRedactor>,
): WorkflowRuntimeEvent {
  switch (event.type) {
    case "run_completed":
      return {
        ...event,
        outputPreview: redactor.redactText(event.outputPreview),
      };
    case "run_failed":
    case "run_cancelled":
      return {
        ...event,
        error: redactor.sanitizeStructuredError(event.error),
      };
    case "node_log":
      return {
        ...event,
        message: redactor.redactText(event.message),
        ...(event.data !== undefined
          ? { data: redactor.sanitizeJsonValue(event.data) }
          : {}),
      };
    default:
      return event;
  }
}

function buildWorkflowTriggerApprovalRequest(
  document: WorkflowDocument,
  kind: WorkflowTriggerKind,
  name: string | undefined,
  locale: LocaleId,
): WorkflowToolApprovalRequest {
  const description = name ?? `${kind} trigger`;
  const summary =
    locale === "zh-CN"
      ? `为工作流“${document.name}”创建 ${kind} 触发器“${description}”`
      : `Create ${kind} trigger "${description}" for workflow "${document.name}"`;
  return {
    action: "trigger",
    toolName: "workflow_trigger_create",
    capability: "vault:write",
    operationKind: "vault_write",
    workflowId: document.id,
    workflowName: document.name,
    sideEffectful: true,
    requiredCapabilities: [
      kind === "webhook" ? "network:outbound" : "vault:read",
    ],
    summary,
    preview: {
      summary:
        locale === "zh-CN"
          ? `持久化 ${kind} 触发器配置`
          : `Persist ${kind} trigger configuration`,
      added: 1,
    },
  };
}

function buildWorkflowRunApprovalRequest(
  document: WorkflowDocument,
  requirements: ReturnType<typeof collectWorkflowRequirements>,
  catalogEntry: WorkflowCatalogEntry | undefined,
  locale: LocaleId,
): WorkflowToolApprovalRequest {
  const sideEffectNodes = requirements.sideEffectNodes
    .map((node) => `${node.nodeId}:${node.type}`)
    .slice(0, 8)
    .join(", ");
  const summary =
    locale === "zh-CN"
      ? `运行工作流“${document.name}”（${document.nodes.length} 个节点${requirements.sideEffectful ? `；副作用节点：${sideEffectNodes}` : ""}）`
      : `Run workflow "${document.name}" (${document.nodes.length} nodes${requirements.sideEffectful ? `; side-effect nodes: ${sideEffectNodes}` : ""})`;
  return {
    action: "run",
    toolName: "workflow_run",
    capability: "vault:write",
    operationKind: "vault_write",
    workflowId: document.id,
    workflowName: document.name,
    ...(catalogEntry !== undefined
      ? { relativePath: catalogEntry.relativePath }
      : {}),
    sideEffectful: requirements.sideEffectful,
    requiredCapabilities: requirements.requiredCapabilities,
    summary,
    preview: {
      summary:
        locale === "zh-CN"
          ? `${requirements.sideEffectful ? "副作用" : "只读"} · ${requirements.requiredCapabilities.length} 项能力`
          : `${requirements.sideEffectful ? "Side effects" : "Read-only"} · ${requirements.requiredCapabilities.length} capabilities`,
      updated: document.nodes.length,
    },
  };
}

function buildWorkflowSaveApprovalRequest(
  document: WorkflowDocument,
  requirements: ReturnType<typeof collectWorkflowRequirements>,
  sourceRefId: string,
  relativePath: string,
  byteLength: number,
  locale: LocaleId,
): WorkflowToolApprovalRequest {
  const summary =
    locale === "zh-CN"
      ? `保存工作流“${document.name}”到 ${sourceRefId}:${relativePath}（${byteLength} 字节，${document.nodes.length} 个节点）`
      : `Save workflow "${document.name}" to ${sourceRefId}:${relativePath} (${byteLength} bytes, ${document.nodes.length} nodes)`;
  return {
    action: "save",
    toolName: "workflow_save",
    capability: "vault:write",
    operationKind: "vault_write",
    workflowId: document.id,
    workflowName: document.name,
    relativePath,
    sideEffectful: requirements.sideEffectful,
    requiredCapabilities: requirements.requiredCapabilities,
    summary,
    preview: {
      summary:
        locale === "zh-CN"
          ? `写入 .kvflow · ${byteLength} 字节`
          : `Write .kvflow · ${byteLength} bytes`,
      updated: document.nodes.length,
    },
  };
}

/** Context defaults explicitly seeded from an active canvas selection (never DOM-inferred). */
export interface WorkflowAgentCanvasSeed {
  readonly sourceRefId?: string;
  readonly relativePath?: string;
  readonly selection?: {
    readonly nodeIds?: readonly string[];
    readonly edgeIds?: readonly string[];
    readonly strokeIds?: readonly string[];
    readonly summary?: string;
  };
}

/** Parameters for building the Built-in Agent workflow tool suite. */
export interface BuildWorkflowAgentToolsParams extends WorkflowToolServiceOptions {
  readonly sessionCaps: ReadonlySet<string>;
  readonly checkLatticeCapability: (
    vaultId: string,
    capability: string,
    sessionCaps: ReadonlySet<string>,
  ) => CapabilityAccessDecision;
  readonly canvasContext?: WorkflowAgentCanvasSeed;
  /** Whether to expose per-workflow `workflow_run_<slug>` tools with variable schemas. */
  readonly includePerWorkflowTools?: boolean;
}

function variableSchemaFromVariable(
  variable: WorkflowVariable,
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    description: variable.description ?? variable.label ?? variable.name,
  };
  switch (variable.type) {
    case "string":
      return {
        type: "string",
        ...base,
        ...(variable.validation?.minLength !== undefined
          ? { minLength: variable.validation.minLength }
          : {}),
        ...(variable.validation?.maxLength !== undefined
          ? { maxLength: variable.validation.maxLength }
          : {}),
        ...(variable.validation?.pattern !== undefined
          ? { pattern: variable.validation.pattern }
          : {}),
        ...(variable.validation?.enumValues !== undefined
          ? { enum: variable.validation.enumValues }
          : {}),
        ...(variable.defaultValue !== undefined
          ? { default: variable.defaultValue }
          : {}),
      };
    case "number":
      return {
        type: "number",
        ...base,
        ...(variable.validation?.min !== undefined
          ? { minimum: variable.validation.min }
          : {}),
        ...(variable.validation?.max !== undefined
          ? { maximum: variable.validation.max }
          : {}),
        ...(variable.defaultValue !== undefined
          ? { default: variable.defaultValue }
          : {}),
      };
    case "boolean":
      return {
        type: "boolean",
        ...base,
        ...(variable.defaultValue !== undefined
          ? { default: variable.defaultValue }
          : {}),
      };
    default:
      return {
        ...base,
        ...(variable.defaultValue !== undefined
          ? { default: variable.defaultValue }
          : {}),
      };
  }
}

function workflowRunInputSchema(
  workflows: readonly WorkflowCatalogEntry[],
): Record<string, unknown> {
  const variableCatalog: Record<string, unknown> = {};
  for (const workflow of workflows) {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const variable of workflow.variables) {
      properties[variable.name] = variableSchemaFromVariable(variable);
      if (variable.required === true && variable.defaultValue === undefined) {
        required.push(variable.name);
      }
    }
    variableCatalog[workflow.workflowId] = {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false,
    };
  }
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      workflowId: {
        type: "string",
        description: "Workflow document id from workflow_list.",
        ...(workflows.length > 0
          ? { enum: workflows.map((workflow) => workflow.workflowId) }
          : {}),
      },
      workflowPath: {
        type: "string",
        description:
          "Confined Vault-relative .kvflow path alternative to workflowId.",
      },
      inputs: {
        type: "object",
        description:
          "Values for workflow variables. Input schemas by workflowId are provided in x-workflow-input-schemas.",
        additionalProperties: true,
      },
      budget: {
        type: "object",
        additionalProperties: false,
        description:
          "Optional budget overrides; values are clamped to min(workflow policy, host caps).",
        properties: {
          maxCostUsd: { type: "number", minimum: 0 },
          maxTokens: { type: "integer", minimum: 0 },
          maxDurationMs: { type: "integer", minimum: 1 },
        },
      },
      wait: { type: "boolean" },
      waitMs: { type: "integer", minimum: 1, maximum: 120000 },
      useCache: { type: "boolean" },
    },
    "x-workflow-input-schemas": variableCatalog,
  };
}

function perWorkflowRunInputSchema(
  workflow: WorkflowCatalogEntry,
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const variable of workflow.variables) {
    properties[variable.name] = variableSchemaFromVariable(variable);
    if (variable.required === true && variable.defaultValue === undefined) {
      required.push(variable.name);
    }
  }
  properties.budget = {
    type: "object",
    additionalProperties: false,
    properties: {
      maxCostUsd: { type: "number", minimum: 0 },
      maxTokens: { type: "integer", minimum: 0 },
      maxDurationMs: { type: "integer", minimum: 1 },
    },
  };
  properties.wait = { type: "boolean" };
  properties.waitMs = { type: "integer", minimum: 1, maximum: 120000 };
  properties.useCache = { type: "boolean" };
  return {
    type: "object",
    additionalProperties: false,
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

function sanitizeToolSlug(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_/, "")
    .replace(/_$/, "")
    .slice(0, 40);
  return slug.length > 0 ? slug : "workflow";
}

function canvasSeedInputs(
  workflow: WorkflowCatalogEntry,
  seed: WorkflowAgentCanvasSeed | undefined,
  inputs: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (seed === undefined) {
    return inputs;
  }
  const merged: Record<string, unknown> = { ...(inputs ?? {}) };
  const variableNames = new Set(
    workflow.variables.map((variable) => variable.name),
  );
  if (
    merged.canvasPath === undefined &&
    seed.relativePath !== undefined &&
    variableNames.has("canvasPath")
  ) {
    merged.canvasPath = seed.relativePath;
  }
  if (
    merged.sourceRefId === undefined &&
    seed.sourceRefId !== undefined &&
    variableNames.has("sourceRefId")
  ) {
    merged.sourceRefId = seed.sourceRefId;
  }
  if (
    merged.selection === undefined &&
    seed.selection !== undefined &&
    variableNames.has("selection")
  ) {
    merged.selection = seed.selection;
  }
  return merged;
}

/**
 * Builds the Built-in Agent workflow tool definitions (`workflow_list`,
 * `workflow_validate`, `workflow_run`, `workflow_get_run`, `workflow_cancel`,
 * `workflow_draft`, `workflow_repair`, `workflow_save`) plus per-workflow
 * `workflow_run_<slug>` tools whose input schemas are derived from each
 * discovered `.kvflow` workflow's declared variables.
 *
 * @param params Runtime, Vault catalog, capability lattice, and approval dependencies.
 * @returns Ordered Agent tool definitions compatible with `AgentToolDefinition`.
 */
export async function buildWorkflowAgentTools(
  params: BuildWorkflowAgentToolsParams,
): Promise<readonly AgentToolDefinition[]> {
  const locale = params.locale ?? "en";
  const service = createWorkflowToolService({
    ...params,
    locale,
    // Explicit agent runtime approval gates workflow_run/workflow_save before
    // execution; service-side approval callback remains for direct/MCP hosts.
    requireApprovalForSideEffects:
      params.requireApprovalForSideEffects ?? false,
  });
  const catalog = await service.list();
  const workflows = catalog.workflows;
  const workflowById = new Map(
    workflows.map((workflow) => [workflow.workflowId, workflow]),
  );

  const checkReadCapability = async (): Promise<Record<
    string,
    unknown
  > | null> => {
    const vault =
      params.getVault !== undefined ? await params.getVault() : params.vault;
    if (vault === null || vault === undefined) {
      return toErrorPayload(
        new WorkflowError(
          "INVALID_STATE",
          "No active Vault is available for workflow tools.",
        ),
      ) as unknown as Record<string, unknown>;
    }
    const decision = params.checkLatticeCapability(
      vault.manifest.id,
      "vault:read",
      params.sessionCaps,
    );
    if (decision.verdict !== "allow") {
      return {
        ok: false,
        error: {
          code: "CAPABILITY_DENIED",
          message: `Capability "vault:read" denied by the capability lattice (${decision.reasonCode}).`,
          details: {
            capability: "vault:read",
            reasonCode: decision.reasonCode,
          },
        },
      };
    }
    return null;
  };

  const requireTool = (
    args: Record<string, unknown>,
  ): Record<string, unknown> =>
    args !== null && typeof args === "object" && !Array.isArray(args)
      ? args
      : {};

  const wrapResult = async (
    result: Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> => {
    try {
      return await result;
    } catch (error: unknown) {
      return toErrorPayload(error) as unknown as Record<string, unknown>;
    }
  };

  const approvalMetadata = (
    request: WorkflowToolApprovalRequest,
  ): AgentToolApprovalMetadata => ({
    summary: request.summary,
    ...(request.relativePath !== undefined
      ? { target: request.relativePath }
      : {}),
    preview: request.preview,
  });

  const describeRunApproval = (
    args: Record<string, unknown>,
    context: { readonly locale?: LocaleId },
  ): AgentToolApprovalMetadata | undefined => {
    const activeLocale = context.locale ?? locale;
    const workflowId =
      typeof args.workflowId === "string" ? args.workflowId : undefined;
    const entry =
      workflowId !== undefined ? workflowById.get(workflowId) : undefined;
    if (entry !== undefined) {
      const requirements = collectWorkflowRequirements(
        entry.document,
        params.registry ?? DEFAULT_WORKFLOW_REGISTRY,
      );
      const fakeEntry: WorkflowCatalogEntry = entry;
      return approvalMetadata(
        buildWorkflowRunApprovalRequest(
          entry.document,
          requirements,
          fakeEntry,
          activeLocale,
        ),
      );
    }
    return {
      summary: localize(
        activeLocale,
        `Run workflow${workflowId !== undefined ? ` "${workflowId}"` : ""} via workflow_run.`,
        `通过 workflow_run 运行工作流${workflowId !== undefined ? `“${workflowId}”` : ""}。`,
      ),
      ...(workflowId !== undefined ? { target: workflowId } : {}),
      preview: {
        summary: localize(
          activeLocale,
          "Workflow execution approval",
          "工作流执行审批",
        ),
        updated: 1,
      },
    };
  };

  const runDefinition = (options: {
    readonly name: string;
    readonly fixedWorkflow?: WorkflowCatalogEntry;
  }): AgentToolDefinition => {
    const fixed = options.fixedWorkflow;
    const sideEffectful =
      fixed !== undefined
        ? fixed.sideEffectful ||
          collectWorkflowRequirements(
            fixed.document,
            params.registry ?? DEFAULT_WORKFLOW_REGISTRY,
          ).sideEffectful
        : true;
    return {
      name: options.name,
      description:
        fixed !== undefined
          ? `Run workflow "${fixed.name}" (${fixed.workflowId}) with schema-derived input variables. Side effects: ${sideEffectful ? "requires approval" : "read-only"}.`
          : "Validate and run a .kvflow workflow from the active Vault catalog or an inline document. Input variables derive from workflow declarations; budgets are clamped to workflow/host caps; side effects require approval and keep existing capability gates.",
      operationKind: sideEffectful ? "vault_write" : "vault_read",
      capability: sideEffectful ? "vault:write" : "vault:read",
      requiresApproval: sideEffectful,
      parametersSchema:
        fixed !== undefined
          ? perWorkflowRunInputSchema(fixed)
          : workflowRunInputSchema(workflows),
      describeApproval: describeRunApproval,
      async execute(args, signal) {
        const record = requireTool(args);
        if (!sideEffectful) {
          const denied = await checkReadCapability();
          if (denied !== null) {
            return denied;
          }
        }
        let rawInputs: Record<string, unknown> | undefined;
        if (fixed !== undefined) {
          rawInputs = {};
          for (const variable of fixed.variables) {
            if (Object.prototype.hasOwnProperty.call(record, variable.name)) {
              rawInputs[variable.name] = record[variable.name];
            }
          }
        } else if (isPlainRecord(record.inputs)) {
          rawInputs = record.inputs;
        }
        const seedWorkflow =
          fixed ??
          (typeof record.workflowId === "string"
            ? workflowById.get(record.workflowId)
            : undefined);
        const inputs = canvasSeedInputs(
          seedWorkflow ?? {
            workflowId:
              typeof record.workflowId === "string" ? record.workflowId : "",
            name: "",
            sourceRefId: "",
            relativePath: "",
            sha256: "",
            byteLength: 0,
            nodeCount: 0,
            variables: [],
            sideEffectful: false,
            emitsApproval: false,
            requiredCapabilities: [],
            absolutePath: "",
            document: createEmptyWorkflowDocument(),
          },
          params.canvasContext,
          rawInputs,
        );
        if (fixed !== undefined) {
          const budget = isPlainRecord(record.budget)
            ? (record.budget as WorkflowToolBudgetOverride)
            : undefined;
          const result = await service.run(
            {
              workflowId: fixed.workflowId,
              inputs: (inputs ?? {}) as Readonly<
                Record<string, WorkflowJsonValue>
              >,
              ...(budget !== undefined ? { budget } : {}),
              ...(typeof record.wait === "boolean"
                ? { wait: record.wait }
                : {}),
              ...(typeof record.waitMs === "number"
                ? { waitMs: record.waitMs }
                : {}),
              ...(typeof record.useCache === "boolean"
                ? { useCache: record.useCache }
                : {}),
            },
            {
              ...(signal !== undefined ? { signal } : {}),
              approvalGranted: true,
            },
          );
          return await wrapResult(
            Promise.resolve(result as unknown as Record<string, unknown>),
          );
        }
        const result = await service.run(
          {
            ...(typeof record.workflowId === "string"
              ? { workflowId: record.workflowId }
              : {}),
            ...(typeof record.workflowPath === "string"
              ? { workflowPath: record.workflowPath }
              : {}),
            ...(record.document !== undefined
              ? { document: record.document }
              : {}),
            ...(inputs !== undefined
              ? {
                  inputs: inputs as Readonly<Record<string, WorkflowJsonValue>>,
                }
              : {}),
            ...(isPlainRecord(record.budget)
              ? { budget: record.budget as WorkflowToolBudgetOverride }
              : {}),
            ...(typeof record.wait === "boolean" ? { wait: record.wait } : {}),
            ...(typeof record.waitMs === "number"
              ? { waitMs: record.waitMs }
              : {}),
            ...(typeof record.useCache === "boolean"
              ? { useCache: record.useCache }
              : {}),
          },
          {
            ...(signal !== undefined ? { signal } : {}),
            approvalGranted: true,
          },
        );
        return await wrapResult(
          Promise.resolve(result as unknown as Record<string, unknown>),
        );
      },
    };
  };

  const tools: AgentToolDefinition[] = [
    {
      name: "workflow_list",
      description:
        "List validated .kvflow workflows discovered in the active Vault with ids, paths, variables, side-effect flags, and required capabilities. Read-only; no approval required.",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
      async execute() {
        const denied = await checkReadCapability();
        if (denied !== null) {
          return denied;
        }
        const snapshot = await service.list();
        return {
          ok: true,
          workflows: snapshot.workflows.map((entry) => ({
            workflowId: entry.workflowId,
            name: entry.name,
            ...(entry.description !== undefined
              ? { description: entry.description }
              : {}),
            sourceRefId: entry.sourceRefId,
            relativePath: entry.relativePath,
            sha256: entry.sha256,
            byteLength: entry.byteLength,
            nodeCount: entry.nodeCount,
            sideEffectful: entry.sideEffectful,
            emitsApproval: entry.emitsApproval,
            requiredCapabilities: entry.requiredCapabilities,
            variables: entry.variables.map((variable) => ({
              name: variable.name,
              type: variable.type,
              required: variable.required === true,
              ...(variable.defaultValue !== undefined
                ? { defaultValue: variable.defaultValue }
                : {}),
              ...(variable.description !== undefined
                ? { description: variable.description }
                : {}),
            })),
          })),
          invalidCount: snapshot.invalid.length,
          invalid: snapshot.invalid.slice(0, 20),
          count: snapshot.workflows.length,
        };
      },
    },
    {
      name: "workflow_validate",
      description:
        "Validate a .kvflow document by workflowId/workflowPath or inline document, optionally checking run input variables against declared schemas. Read-only; no approval required.",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          workflowId: { type: "string" },
          workflowPath: { type: "string" },
          document: { type: "object" },
          inputs: { type: "object", additionalProperties: true },
        },
      },
      async execute(args) {
        const denied = await checkReadCapability();
        if (denied !== null) {
          return denied;
        }
        const record = requireTool(args);
        try {
          const result = await service.validate({
            ...(typeof record.workflowId === "string"
              ? { workflowId: record.workflowId }
              : {}),
            ...(typeof record.workflowPath === "string"
              ? { workflowPath: record.workflowPath }
              : {}),
            ...(record.document !== undefined
              ? { document: record.document }
              : {}),
            ...(isPlainRecord(record.inputs)
              ? {
                  inputs: record.inputs as Readonly<
                    Record<string, WorkflowJsonValue>
                  >,
                }
              : {}),
          });
          return result as unknown as Record<string, unknown>;
        } catch (error: unknown) {
          return toErrorPayload(error) as unknown as Record<string, unknown>;
        }
      },
    },
    runDefinition({ name: "workflow_run" }),
    {
      name: "workflow_get_run",
      description:
        "Inspect a workflow run by runId: status, bounded outputs/artifacts, cost/tokens, trace summary with per-node previews, and redacted logs. Poll with workflow_get_run; optionally long-poll with waitMs (max 120000).",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          runId: { type: "string" },
          logLimit: { type: "integer", minimum: 1, maximum: 100 },
          traceLimit: { type: "integer", minimum: 1, maximum: 200 },
          waitMs: { type: "integer", minimum: 1, maximum: 120000 },
        },
        required: ["runId"],
      },
      async execute(args) {
        const denied = await checkReadCapability();
        if (denied !== null) {
          return denied;
        }
        const record = requireTool(args);
        try {
          const result = await service.getRun({
            runId: typeof record.runId === "string" ? record.runId : "",
            ...(typeof record.logLimit === "number"
              ? { logLimit: record.logLimit }
              : {}),
            ...(typeof record.traceLimit === "number"
              ? { traceLimit: record.traceLimit }
              : {}),
            ...(typeof record.waitMs === "number"
              ? { waitMs: record.waitMs }
              : {}),
          });
          return result as unknown as Record<string, unknown>;
        } catch (error: unknown) {
          return toErrorPayload(error) as unknown as Record<string, unknown>;
        }
      },
    },
    {
      name: "workflow_cancel",
      description:
        "Cooperatively cancel a running or paused workflow run by runId, propagating cancellation through parallel/loop/subflow nodes.",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        additionalProperties: false,
        properties: { runId: { type: "string" } },
        required: ["runId"],
      },
      async execute(args) {
        const denied = await checkReadCapability();
        if (denied !== null) {
          return denied;
        }
        const record = requireTool(args);
        try {
          const result = await service.cancel({
            runId: typeof record.runId === "string" ? record.runId : "",
          });
          return result as unknown as Record<string, unknown>;
        } catch (error: unknown) {
          return toErrorPayload(error) as unknown as Record<string, unknown>;
        }
      },
    },
    {
      name: "workflow_draft",
      description:
        "Draft a bounded .kvflow workflow from a description, bundled template, or structured plan. Only allowlisted Kveria node types and schema defaults are accepted; unknown node types, plugin/MCP tools, and scripts/HTML are rejected. Does not write to disk.",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          description: { type: "string", maxLength: 2048 },
          name: { type: "string", maxLength: 256 },
          templateId: {
            type: "string",
            enum: [
              "research-brief",
              "vault-classify-summarize",
              "approval-gated-write-note",
              "evidence-to-canvas",
            ],
          },
          plan: { type: "object" },
          variables: { type: "array" },
          runPolicy: { type: "object" },
        },
      },
      async execute(args) {
        const denied = await checkReadCapability();
        if (denied !== null) {
          return denied;
        }
        const record = requireTool(args);
        try {
          return (await service.draft(
            record as unknown as WorkflowToolDraftInput,
          )) as unknown as Record<string, unknown>;
        } catch (error: unknown) {
          return toErrorPayload(error) as unknown as Record<string, unknown>;
        }
      },
    },
    {
      name: "workflow_repair",
      description:
        "Inspect a workflow document or failed run trace and propose bounded structural repairs/suggestions. Structural fixes (defaults/positions) are validated; no writes occur.",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          workflowId: { type: "string" },
          workflowPath: { type: "string" },
          document: { type: "object" },
          failureRunId: { type: "string" },
        },
      },
      async execute(args) {
        const denied = await checkReadCapability();
        if (denied !== null) {
          return denied;
        }
        const record = requireTool(args);
        try {
          return (await service.repair(
            record as unknown as WorkflowToolRepairInput,
          )) as unknown as Record<string, unknown>;
        } catch (error: unknown) {
          return toErrorPayload(error) as unknown as Record<string, unknown>;
        }
      },
    },
    {
      name: "workflow_save",
      description:
        "Validate and save a bounded .kvflow document into a writable Vault SourceRef. Requires explicit user approval (inline approval preview with path/node count) and uses expectedSha256 conflict rules.",
      operationKind: "vault_write",
      capability: "vault:write",
      requiresApproval: true,
      parametersSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          document: { type: "object" },
          workflowPath: { type: "string" },
          fileName: { type: "string" },
          sourceRefId: { type: "string" },
          parentDir: { type: "string" },
          expectedSha256: { type: "string" },
        },
        required: ["document"],
      },
      describeApproval(args, context) {
        const activeLocale = context.locale ?? locale;
        const doc =
          isPlainRecord(args.document) && typeof args.document.name === "string"
            ? args.document.name
            : "workflow";
        const target =
          typeof args.workflowPath === "string"
            ? args.workflowPath
            : typeof args.fileName === "string"
              ? args.fileName
              : undefined;
        return {
          summary: localize(
            activeLocale,
            `Save workflow "${doc}" as .kvflow${target !== undefined ? ` (${target})` : ""}.`,
            `将工作流“${doc}”保存为 .kvflow${target !== undefined ? `（${target}）` : ""}。`,
          ),
          ...(target !== undefined ? { target } : {}),
          preview: {
            summary: localize(
              activeLocale,
              "Write .kvflow file into writable SourceRef",
              "将 .kvflow 文件写入可写 SourceRef",
            ),
            updated: 1,
          },
        };
      },
      async execute(args, signal) {
        const record = requireTool(args);
        try {
          const result = await service.save(
            record as unknown as WorkflowToolSaveInput,
            {
              ...(signal !== undefined ? { signal } : {}),
              approvalGranted: true,
            },
          );
          return result as unknown as Record<string, unknown>;
        } catch (error: unknown) {
          return toErrorPayload(error) as unknown as Record<string, unknown>;
        }
      },
    },
    {
      name: "workflow_trigger_list",
      description:
        "List persisted durable workflow triggers (schedule/file-watch/webhook) with workflow linkage, state, bounds, next fire time, and listener metadata. Secrets are never returned.",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          workflowId: { type: "string" },
        },
      },
      async execute(args) {
        const denied = await checkReadCapability();
        if (denied !== null) {
          return denied;
        }
        const record = isPlainRecord(args) ? args : {};
        const result = await service.listTriggers(
          typeof record.workflowId === "string"
            ? { workflowId: record.workflowId }
            : {},
        );
        return result as unknown as Record<string, unknown>;
      },
    },
    {
      name: "workflow_trigger_events",
      description:
        "List bounded durable workflow trigger events with idempotency keys, status, linked runId, and redacted error metadata.",
      operationKind: "vault_read",
      capability: "vault:read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          triggerId: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 200 },
        },
      },
      async execute(args) {
        const denied = await checkReadCapability();
        if (denied !== null) {
          return denied;
        }
        const record = isPlainRecord(args) ? args : {};
        const result = await service.listTriggerEvents({
          ...(typeof record.triggerId === "string"
            ? { triggerId: record.triggerId }
            : {}),
          ...(typeof record.limit === "number" ? { limit: record.limit } : {}),
        });
        return result as unknown as Record<string, unknown>;
      },
    },
    {
      name: "workflow_trigger_create",
      description:
        "Create a durable schedule, file-watch, or authenticated webhook trigger for a workflow. Persists the definition and event history; side-effectful triggered runs still require host approval. Requires explicit user approval.",
      operationKind: "vault_write",
      capability: "vault:write",
      requiresApproval: true,
      parametersSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          workflowId: { type: "string" },
          workflowPath: { type: "string" },
          document: { type: "object" },
          kind: {
            type: "string",
            enum: ["schedule", "file-watch", "webhook"],
          },
          name: { type: "string", maxLength: 128 },
          config: { type: "object" },
          inputs: { type: "object", additionalProperties: true },
          maxConcurrency: { type: "integer", minimum: 1, maximum: 16 },
          maxRunsPerMinute: { type: "integer", minimum: 1, maximum: 600 },
          enabled: { type: "boolean" },
        },
        required: ["kind", "config"],
      },
      describeApproval(args, context) {
        const activeLocale = context.locale ?? locale;
        const record = isPlainRecord(args) ? args : {};
        const workflow =
          typeof record.workflowId === "string"
            ? record.workflowId
            : typeof record.workflowPath === "string"
              ? record.workflowPath
              : isPlainRecord(record.document) &&
                  typeof record.document.id === "string"
                ? record.document.id
                : "workflow";
        const kind = typeof record.kind === "string" ? record.kind : "durable";
        return {
          summary: localize(
            activeLocale,
            `Create ${kind} trigger for workflow "${workflow}".`,
            `为工作流“${workflow}”创建 ${kind} 触发器。`,
          ),
          target: workflow,
          preview: {
            summary: localize(
              activeLocale,
              "Persist trigger definition and event history",
              "持久化触发器定义与事件历史",
            ),
            added: 1,
          },
        };
      },
      async execute(args, signal) {
        const halted = await checkReadCapability();
        if (halted !== null) {
          return halted;
        }
        const record = isPlainRecord(args) ? args : {};
        if (
          typeof record.kind !== "string" ||
          (record.kind !== "schedule" &&
            record.kind !== "file-watch" &&
            record.kind !== "webhook") ||
          !isPlainRecord(record.config)
        ) {
          return toErrorPayload(
            new WorkflowError(
              "INVALID_CONFIG",
              "workflow_trigger_create requires kind and config.",
            ),
          ) as unknown as Record<string, unknown>;
        }
        const result = await service.createTrigger(
          {
            ...(typeof record.workflowId === "string"
              ? { workflowId: record.workflowId }
              : {}),
            ...(typeof record.workflowPath === "string"
              ? { workflowPath: record.workflowPath }
              : {}),
            ...(record.document !== undefined
              ? { document: record.document }
              : {}),
            kind: record.kind,
            ...(typeof record.name === "string" ? { name: record.name } : {}),
            config: record.config as never,
            ...(isPlainRecord(record.inputs)
              ? {
                  inputs: record.inputs as Readonly<
                    Record<string, WorkflowJsonValue>
                  >,
                }
              : {}),
            ...(typeof record.maxConcurrency === "number"
              ? { maxConcurrency: record.maxConcurrency }
              : {}),
            ...(typeof record.maxRunsPerMinute === "number"
              ? { maxRunsPerMinute: record.maxRunsPerMinute }
              : {}),
            ...(typeof record.enabled === "boolean"
              ? { enabled: record.enabled }
              : {}),
          },
          {
            ...(signal !== undefined ? { signal } : {}),
            approvalGranted: true,
          },
        );
        return result as unknown as Record<string, unknown>;
      },
    },
    ...(["pause", "resume", "delete", "cancel_runs"] as const).map(
      (operation) => {
        const toolName = `workflow_trigger_${operation}` as const;
        const description =
          operation === "pause"
            ? "Pause a workflow trigger and release its timers, watchers, and listener."
            : operation === "resume"
              ? "Resume a paused or errored workflow trigger after re-validating policy and confinement."
              : operation === "delete"
                ? "Delete a workflow trigger and release its timers, watchers, and listener."
                : "Cancel active workflow runs launched by the trigger.";
        return {
          name: toolName,
          description: `${description} Requires explicit user approval.`,
          operationKind: "vault_write" as const,
          capability: "vault:write" as const,
          requiresApproval: true,
          parametersSchema: {
            type: "object",
            additionalProperties: false,
            properties: { triggerId: { type: "string" } },
            required: ["triggerId"],
          },
          describeApproval(
            args: Record<string, unknown>,
            context: { readonly locale?: LocaleId },
          ) {
            const activeLocale = context.locale ?? locale;
            const triggerId =
              typeof args.triggerId === "string" ? args.triggerId : "trigger";
            return {
              summary: localize(
                activeLocale,
                `Workflow trigger ${operation.replace("_", " ")} for "${triggerId}".`,
                `对触发器“${triggerId}”执行 ${operation}。`,
              ),
              target: triggerId,
              preview: {
                summary: localize(
                  activeLocale,
                  `Trigger ${operation.replace("_", " ")}`,
                  `触发器 ${operation}`,
                ),
                updated: 1,
              },
            };
          },
          async execute(args: Record<string, unknown>, signal?: AbortSignal) {
            const halted = await checkReadCapability();
            if (halted !== null) {
              return halted;
            }
            const triggerId =
              typeof args.triggerId === "string" ? args.triggerId : "";
            const result =
              operation === "pause"
                ? await service.pauseTrigger(triggerId, {
                    ...(signal !== undefined ? { signal } : {}),
                  })
                : operation === "resume"
                  ? await service.resumeTrigger(triggerId, {
                      ...(signal !== undefined ? { signal } : {}),
                    })
                  : operation === "delete"
                    ? await service.deleteTrigger(triggerId, {
                        ...(signal !== undefined ? { signal } : {}),
                      })
                    : await service.cancelTriggerRuns(triggerId, {
                        ...(signal !== undefined ? { signal } : {}),
                      });
            return result as unknown as Record<string, unknown>;
          },
        };
      },
    ),
  ];

  if (params.includePerWorkflowTools !== false) {
    for (const workflow of workflows) {
      tools.push(
        runDefinition({
          name: `workflow_run_${sanitizeToolSlug(workflow.workflowId)}`,
          fixedWorkflow: workflow,
        }),
      );
    }
  }
  return tools;
}

/** Convenience alias listing the generic Built-in Agent workflow tool names. */
export const WORKFLOW_AGENT_TOOL_NAMES = [
  "workflow_list",
  "workflow_validate",
  "workflow_run",
  "workflow_get_run",
  "workflow_cancel",
  "workflow_draft",
  "workflow_repair",
  "workflow_save",
  "workflow_trigger_list",
  "workflow_trigger_events",
  "workflow_trigger_create",
  "workflow_trigger_pause",
  "workflow_trigger_resume",
  "workflow_trigger_delete",
  "workflow_trigger_cancel_runs",
] as const;

/** Convenience alias listing the generic MCP/CLI workflow tool names. */
export const WORKFLOW_MCP_TOOL_NAMES = [
  "workflow_list",
  "workflow_validate",
  "workflow_run",
  "workflow_get_run",
  "workflow_cancel",
] as const;
