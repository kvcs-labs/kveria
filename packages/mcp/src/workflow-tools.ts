import {
  closeSync,
  constants as fsConstants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import {
  getSourceRefAccess,
  type EnvMap,
  type VaultManifest,
} from "@kveria/core";
import {
  applyCanvasCommand,
  executeCanvasAgentTool,
  exportCanvasDocument,
  runCanvasGeneratorNode,
  type CanvasGeneratorData,
} from "@kveria/canvas/core";
import { grepVaultSources, runKvcsQcceQuery } from "@kveria/retrieval";
import {
  assertSourceRefWritable,
  createVaultCanvasAgentStore,
  resolveVaultMounts,
} from "@kveria/storage";
import type {
  WorkflowJsonValue,
  WorkflowNodeExecutionHost,
  WorkflowRuntime,
  WorkflowToolApprovalRequest,
  WorkflowToolBudgetOverride,
  WorkflowToolErrorPayload,
  WorkflowToolService,
} from "@kveria/workflow";
import {
  createWorkflowRuntime,
  createWorkflowToolService,
  createWorkflowToolTriggerDelegate,
} from "@kveria/workflow";
import type {
  WorkflowTriggerRunDelegate,
  WorkflowTriggerSourceRoot,
} from "@kveria/workflow/core";
import {
  assertMcpCapability,
  isSensitivePathSegment,
  resolveAllowedDocIdSet,
  resolveEffectiveAsOf,
  resolveEffectiveHorizon,
} from "./tools.ts";
import {
  KveriaMcpError,
  type KveriaMcpErrorCode,
  type KveriaMcpServerOptions,
} from "./types.ts";

/** Host approval callback required before side-effectful MCP workflow runs. */
export type McpWorkflowApprovalHandler = (
  request: McpWorkflowApprovalRequest,
) => Promise<boolean> | boolean;

/** Structured approval request emitted for MCP workflow side effects. */
export interface McpWorkflowApprovalRequest extends WorkflowToolApprovalRequest {
  /** Trust boundary advertised for external MCP callers. */
  readonly trustBoundary: "vault-confined-mcp";
  /** Active MCP client identifier. */
  readonly clientId: string;
}

/** Options consumed by {@link createMcpWorkflowToolController}. */
export interface McpWorkflowToolControllerOptions {
  readonly manifest: KveriaMcpServerOptions["manifest"];
  readonly vaultDir: string;
  readonly env?: KveriaMcpServerOptions["env"];
  readonly acl: KveriaMcpServerOptions["acl"];
  readonly enableWorkflowTools?: boolean;
  readonly workflowRuntime?: WorkflowRuntime;
  readonly workflowRuntimeFactory?: () =>
    Promise<WorkflowRuntime> | WorkflowRuntime;
  readonly onWorkflowApproval?: McpWorkflowApprovalHandler;
  readonly workflowCapabilities?: readonly string[];
  readonly workflowBudgetCaps?: WorkflowToolBudgetOverride;
  readonly database?: KveriaMcpServerOptions["database"];
  readonly ledger?: KveriaMcpServerOptions["ledger"];
}

/** Controller lazily creating and closing the MCP workflow service/runtime. */
export interface McpWorkflowToolController {
  readonly enabled: boolean;
  getService(): Promise<WorkflowToolService>;
  execute(
    toolName:
      | "workflow_list"
      | "workflow_validate"
      | "workflow_run"
      | "workflow_get_run"
      | "workflow_cancel"
      | "workflow_trigger_list"
      | "workflow_trigger_events"
      | "workflow_trigger_create"
      | "workflow_trigger_pause"
      | "workflow_trigger_resume"
      | "workflow_trigger_delete"
      | "workflow_trigger_cancel_runs",
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

function defaultWorkflowCapabilities(
  acl: KveriaMcpServerOptions["acl"],
): readonly string[] {
  const grants = acl.profileGrants;
  const manifestAllows = (capability: string): boolean =>
    acl.manifestDeclared === undefined
      ? true
      : typeof acl.manifestDeclared === "boolean"
        ? acl.manifestDeclared
        : acl.manifestDeclared.includes(capability);
  const readAllowed =
    grants["vault:read"] === "allow" && manifestAllows("vault:read");
  const writeAllowed =
    grants["vault:write"] === "allow" && manifestAllows("vault:write");
  const caps: string[] = [];
  if (readAllowed) {
    caps.push("vault.read", "qcce.query");
  }
  if (writeAllowed) {
    caps.push("vault.write", "canvas.write");
  }
  return caps;
}

/**
 * Maps workflow service structured errors into `KveriaMcpError` instances
 * with stable MCP error codes and safe diagnostic details.
 *
 * @param error Thrown workflow error or error payload.
 * @returns Structured MCP error.
 */
export function mapWorkflowMcpError(error: unknown): KveriaMcpError {
  if (error instanceof KveriaMcpError) {
    return error;
  }
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    const codeRaw =
      typeof record.code === "string"
        ? record.code
        : typeof (record.error as { code?: unknown } | undefined)?.code ===
            "string"
          ? (record.error as { code: string }).code
          : "";
    const message =
      error instanceof Error
        ? error.message
        : typeof record.message === "string"
          ? record.message
          : typeof (record.error as { message?: unknown } | undefined)
                ?.message === "string"
            ? (record.error as { message: string }).message
            : "Workflow tool failed.";
    const mapCode = (code: string): KveriaMcpErrorCode => {
      switch (code) {
        case "CAPABILITY_DENIED":
          return "CAPABILITY_DENIED";
        case "APPROVAL_REQUIRED":
          return "APPROVAL_REQUIRED";
        case "APPROVAL_DENIED":
          return "APPROVAL_DENIED";
        case "WORKFLOW_NOT_FOUND":
        case "RUN_NOT_FOUND":
          return "NOT_FOUND";
        case "CONFLICT":
          return "CONFLICT";
        case "CANCELLED":
          return "CANCELLED";
        case "TIMEOUT":
          return "TIMEOUT";
        case "BUDGET_EXCEEDED":
          return "BUDGET_EXCEEDED";
        case "LIMIT_EXCEEDED":
        case "FILE_TOO_LARGE":
          return "LIMIT_EXCEEDED";
        case "VALIDATION_ERROR":
        case "INVALID_INPUT":
        case "INVALID_CONFIG":
        case "INVALID_JSON":
        case "INVALID_DOCUMENT":
        case "UNSUPPORTED_SCHEMA_VERSION":
        case "UNSUPPORTED_ENGINE_VERSION":
          return "INVALID_ARGUMENT";
        case "UNSAFE_CONTENT":
        case "PROTOTYPE_POLLUTION":
          return "UNSAFE_CONTENT";
        default:
          return "INTERNAL_ERROR";
      }
    };
    return new KveriaMcpError(mapCode(codeRaw), message, {
      ...(codeRaw.length > 0 ? { workflowCode: codeRaw } : {}),
      ...(typeof record.details === "object" && record.details !== null
        ? (record.details as Readonly<Record<string, unknown>>)
        : {}),
    });
  }
  return new KveriaMcpError("INTERNAL_ERROR", String(error));
}

function unwrapWorkflowResult(
  result: Record<string, unknown>,
): Record<string, unknown> {
  if (
    result.ok === false &&
    typeof result.error === "object" &&
    result.error !== null
  ) {
    throw mapWorkflowMcpError(result.error);
  }
  return result;
}

function splitConfinedPath(value: string): readonly string[] | null {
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
  return segments.some(
    (segment) => segment.length === 0 || segment === "." || segment === "..",
  )
    ? null
    : segments;
}

function resolveMcpConfinedRoots(
  manifest: VaultManifest,
  vaultDir: string,
  env: EnvMap,
  allowedSourceRefIds: readonly string[] | undefined,
): readonly {
  readonly source: VaultManifest["sources"][number];
  readonly canonicalRoot: string;
}[] {
  const mounts = resolveVaultMounts({ manifest, vaultBaseDir: vaultDir, env });
  const byId = new Map(manifest.sources.map((src) => [src.id, src]));
  const roots: {
    readonly source: VaultManifest["sources"][number];
    readonly canonicalRoot: string;
  }[] = [];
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
      roots.push({ source, canonicalRoot: realpathSync(mount.resolvedPath) });
    } catch {
      // Offline mounts are skipped.
    }
  }
  return roots;
}

function hasSensitivePathSegment(segments: readonly string[]): boolean {
  return segments.some((segment) => isSensitivePathSegment(segment));
}

function assertNoSymlinkPrefixAndConfine(
  canonicalRoot: string,
  segments: readonly string[],
  requireExistingLeaf: boolean,
  leafMustBeFile = true,
): boolean {
  let current = canonicalRoot;
  for (let i = 0; i < segments.length; i += 1) {
    current = join(current, segments[i]!);
    const isLeaf = i === segments.length - 1;
    if (!existsSync(current)) {
      if (isLeaf && !requireExistingLeaf) {
        return false;
      }
      if (!isLeaf && !requireExistingLeaf) {
        return false;
      }
      return false;
    }
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()) {
      const error = new Error(
        "Vault note path must not traverse symbolic links.",
      ) as Error & { code: string };
      error.code = "CAPABILITY_DENIED";
      throw error;
    }
    if (isLeaf && leafMustBeFile && !stat.isFile()) {
      const error = new Error(
        "Vault note target must be a regular file.",
      ) as Error & { code: string };
      error.code = "INVALID_INPUT";
      throw error;
    }
    if ((!isLeaf || !leafMustBeFile) && !stat.isDirectory()) {
      const error = new Error(
        "Vault note parent path must be a directory.",
      ) as Error & { code: string };
      error.code = "INVALID_INPUT";
      throw error;
    }
    const real = realpathSync(current);
    if (real !== canonicalRoot && !real.startsWith(`${canonicalRoot}${sep}`)) {
      const error = new Error(
        "Vault note path resolves outside the confined SourceRef root.",
      ) as Error & { code: string };
      error.code = "CAPABILITY_DENIED";
      throw error;
    }
  }
  return true;
}

function writeTempFileNoFollow(tempPath: string, content: string): void {
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  const flags =
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | noFollow;
  const fd = openSync(tempPath, flags, 0o644);
  try {
    writeFileSync(fd, content, { encoding: "utf8" });
  } finally {
    closeSync(fd);
  }
}

function buildMcpWorkflowHost(
  options: McpWorkflowToolControllerOptions,
): WorkflowNodeExecutionHost {
  const env = options.env ?? process.env;
  const manifest = options.manifest;
  const acl = options.acl;
  const roots = () =>
    resolveMcpConfinedRoots(
      manifest,
      options.vaultDir,
      env,
      acl.allowedSourceRefIds,
    );
  const denied = (nodeId: string, capability: string): Error => {
    const error = new Error(
      `Capability "${capability}" is denied by the MCP ACL for workflow execution.`,
    ) as Error & { code: string; nodeId: string };
    error.code = "CAPABILITY_DENIED";
    error.nodeId = nodeId;
    return error;
  };
  const assertCapability = (
    nodeId: string,
    capability: "vault:read" | "vault:write",
    sourceRefId?: string,
  ): void => {
    try {
      assertMcpCapability(acl, capability, sourceRefId, manifest.id);
    } catch (error: unknown) {
      if (error instanceof KveriaMcpError) {
        const wrapped = new Error(error.message) as Error & {
          code: string;
          nodeId: string;
        };
        wrapped.code = "CAPABILITY_DENIED";
        wrapped.nodeId = nodeId;
        throw wrapped;
      }
      throw error;
    }
  };
  return {
    searchVault(request) {
      assertCapability(request.nodeId, "vault:read");
      const limit = Math.min(Math.max(1, request.limit ?? 5), 50);
      const grep = grepVaultSources({
        manifest,
        pattern: request.query,
        mode: "literal",
        caseSensitive: false,
        maxMatches: limit,
        env,
        vaultBaseDir: options.vaultDir,
        ...(acl.allowedSourceRefIds !== undefined
          ? { allowedSourceRefIds: acl.allowedSourceRefIds }
          : {}),
      });
      const allowedSources = acl.allowedSourceRefIds;
      const matches = grep.matches
        .filter(
          (match) =>
            allowedSources === undefined ||
            allowedSources.includes(match.sourceRefId),
        )
        .slice(0, limit)
        .map((match) => ({
          sourceRefId: match.sourceRefId,
          relativePath: match.relativePath,
          title: match.relativePath.split("/").pop() ?? match.relativePath,
          path: match.relativePath,
          excerpt: match.lineText,
          line: match.line,
          column: match.column,
        }));
      return { output: matches as unknown as WorkflowJsonValue };
    },
    async queryQcce(request) {
      assertCapability(request.nodeId, "vault:read");
      if (options.database === undefined || options.ledger === undefined) {
        const error = new Error(
          "QCCE database/ledger is unavailable for MCP workflow execution.",
        ) as Error & { code: string; nodeId: string };
        error.code = "INVALID_STATE";
        error.nodeId = request.nodeId;
        throw error;
      }
      const maxRevealOrdinal = resolveEffectiveHorizon(
        undefined,
        acl.maxRevealOrdinal,
        manifest.kvcsCommitHorizon,
      );
      const asOf = resolveEffectiveAsOf(undefined, acl.asOf);
      const allowedDocIds = resolveAllowedDocIdSet({
        manifest,
        vaultDir: options.vaultDir,
        env,
        acl,
        database: options.database,
        ledger: options.ledger,
      });
      const result = runKvcsQcceQuery({
        ledger: options.ledger,
        database: options.database,
        question: request.query,
        maxCards: request.limit ?? 5,
        ...(maxRevealOrdinal !== null ? { maxRevealOrdinal } : {}),
        ...(asOf !== null ? { asOf } : {}),
        ...(allowedDocIds !== undefined ? { allowedDocIds } : {}),
      });
      return {
        output: result.cards.slice(0, request.limit ?? 5).map((card) => ({
          assertionId: card.assertionId,
          docId: card.docId,
          title: card.docId,
          path: card.docId,
          excerpt: card.quote,
          quoteSha256: card.quoteSha256,
          charStart: card.charStart,
          charEnd: card.charEnd,
        })) as unknown as WorkflowJsonValue,
      };
    },
    async readNote(request) {
      assertCapability(request.nodeId, "vault:read");
      const segments = splitConfinedPath(request.path);
      if (segments === null) {
        const error = new Error(
          "Vault note path must be a confined Vault-relative path.",
        ) as Error & { code: string; nodeId: string };
        error.code = "INVALID_INPUT";
        error.nodeId = request.nodeId;
        throw error;
      }
      if (hasSensitivePathSegment(segments)) {
        throw denied(request.nodeId, "vault:read");
      }
      for (const root of roots()) {
        const candidate = join(root.canonicalRoot, ...segments);
        if (!existsSync(candidate)) {
          continue;
        }
        const stat = lstatSync(candidate);
        if (stat.isSymbolicLink() || !stat.isFile()) {
          continue;
        }
        const real = realpathSync(candidate);
        if (
          real !== root.canonicalRoot &&
          !real.startsWith(`${root.canonicalRoot}${sep}`)
        ) {
          continue;
        }
        if (stat.size > 4 * 1024 * 1024) {
          const error = new Error(
            "Vault note exceeds bounded read size.",
          ) as Error & {
            code: string;
            nodeId: string;
          };
          error.code = "LIMIT_EXCEEDED";
          error.nodeId = request.nodeId;
          throw error;
        }
        return {
          output: {
            path: segments.join("/"),
            sourceRefId: root.source.id,
            content: readFileSync(real, "utf8"),
          },
        };
      }
      const error = new Error(
        `Vault note "${request.path}" was not found in allowed SourceRefs.`,
      ) as Error & { code: string; nodeId: string };
      error.code = "WORKFLOW_NOT_FOUND";
      error.nodeId = request.nodeId;
      throw error;
    },
    async writeNote(request) {
      assertCapability(request.nodeId, "vault:write");
      const segments = splitConfinedPath(request.path);
      if (segments === null) {
        const error = new Error(
          "Vault note path must be a confined Vault-relative path.",
        ) as Error & { code: string; nodeId: string };
        error.code = "INVALID_INPUT";
        error.nodeId = request.nodeId;
        throw error;
      }
      if (hasSensitivePathSegment(segments)) {
        throw denied(request.nodeId, "vault:write");
      }
      for (const root of roots()) {
        if (getSourceRefAccess(root.source) === "read-only") {
          continue;
        }
        const candidate = join(root.canonicalRoot, ...segments);
        if (!existsSync(candidate)) {
          continue;
        }
        assertCapability(request.nodeId, "vault:write", root.source.id);
        assertNoSymlinkPrefixAndConfine(root.canonicalRoot, segments, true);
        assertSourceRefWritable(root.source, "workflow vault.write_note");
        const content = request.content ?? "";
        const tempPath = join(
          dirname(candidate),
          `.${segments[segments.length - 1]}.${process.pid}.${Date.now().toString(36)}.tmp`,
        );
        try {
          writeTempFileNoFollow(tempPath, content);
          renameSync(tempPath, candidate);
        } catch (error: unknown) {
          try {
            rmSync(tempPath, { force: true });
          } catch {
            // Best-effort cleanup.
          }
          throw error;
        }
        return {
          output: {
            ok: true,
            path: segments.join("/"),
            sourceRefId: root.source.id,
            byteLength: Buffer.byteLength(content, "utf8"),
          },
        };
      }
      // Create a new note inside the default/first writable SourceRef root.
      const writableRoots = roots().filter(
        (root) => getSourceRefAccess(root.source) === "read-write",
      );
      const preferred =
        writableRoots.find(
          (root) => root.source.id === manifest.defaultTargetSourceId,
        ) ?? writableRoots[0];
      if (preferred === undefined) {
        throw denied(request.nodeId, "vault:write");
      }
      assertCapability(request.nodeId, "vault:write", preferred.source.id);
      assertNoSymlinkPrefixAndConfine(preferred.canonicalRoot, segments, false);
      assertSourceRefWritable(preferred.source, "workflow vault.write_note");
      const candidate = join(preferred.canonicalRoot, ...segments);
      mkdirSync(dirname(candidate), { recursive: true });
      assertNoSymlinkPrefixAndConfine(
        preferred.canonicalRoot,
        segments.slice(0, -1),
        false,
        false,
      );
      const contentNew = request.content ?? "";
      const tempNew = join(
        dirname(candidate),
        `.${segments[segments.length - 1]}.${process.pid}.${Date.now().toString(36)}.tmp`,
      );
      try {
        writeTempFileNoFollow(tempNew, contentNew);
        renameSync(tempNew, candidate);
      } catch (error: unknown) {
        try {
          rmSync(tempNew, { force: true });
        } catch {
          // Best-effort cleanup.
        }
        throw error;
      }
      return {
        output: {
          ok: true,
          path: segments.join("/"),
          sourceRefId: preferred.source.id,
          byteLength: Buffer.byteLength(contentNew, "utf8"),
        },
      };
    },
    async addCanvasEvidence(request) {
      assertCapability(request.nodeId, "vault:write");
      const store = createVaultCanvasAgentStore({
        manifest,
        vaultDir: options.vaultDir,
        env,
        ...(acl.allowedSourceRefIds !== undefined
          ? { allowedSourceRefIds: acl.allowedSourceRefIds }
          : {}),
      });
      const resolved = await store.resolveTarget(
        { canvasPath: request.canvasPath },
        { write: true },
      );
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
              reference: {
                sourceRefId: resolved.sourceRefId,
                path: request.sourcePath ?? resolved.relativePath,
              },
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
        },
      );
      if (execution.nextDocument === undefined) {
        const error = new Error(
          "Canvas evidence command produced no updated document.",
        ) as Error & { code: string; nodeId: string };
        error.code = "NODE_FAILED";
        error.nodeId = request.nodeId;
        throw error;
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
        },
      };
    },
    async generateCanvasNodes(request) {
      assertCapability(request.nodeId, "vault:write");
      if (request.signal.aborted) {
        const error = new Error(
          `Workflow node "${request.nodeId}" was cancelled.`,
        ) as Error & { code: string; nodeId: string };
        error.code = "CANCELLED";
        error.nodeId = request.nodeId;
        throw error;
      }
      const mapError = (error: unknown, fallbackMessage: string): Error => {
        const rawCode =
          typeof error === "object" && error !== null
            ? (error as { readonly code?: unknown }).code
            : undefined;
        const direct = new Set([
          "CAPABILITY_DENIED",
          "INVALID_INPUT",
          "INVALID_OUTPUT",
          "INVALID_STATE",
          "LIMIT_EXCEEDED",
          "UNSAFE_CONTENT",
          "CONFLICT",
          "WORKFLOW_NOT_FOUND",
          "NODE_FAILED",
          "CANCELLED",
          "TIMEOUT",
        ]);
        let code = "NODE_FAILED";
        if (typeof rawCode === "string" && direct.has(rawCode)) {
          code = rawCode;
        } else if (rawCode === "NOT_FOUND") {
          code = "WORKFLOW_NOT_FOUND";
        } else if (
          rawCode === "PATH_TRAVERSAL" ||
          rawCode === "INVALID_CANVAS_PATH" ||
          rawCode === "INVALID_ARGUMENT" ||
          rawCode === "INVALID_CANVAS" ||
          rawCode === "UNKNOWN_NODE_TYPE" ||
          rawCode === "INVALID_NODE_DATA" ||
          rawCode === "DUPLICATE_ID" ||
          rawCode === "MISSING_REFERENCE" ||
          rawCode === "INVALID_COMMAND" ||
          rawCode === "INVALID_DOCUMENT" ||
          rawCode === "UNSUPPORTED_EXPORT_FORMAT" ||
          rawCode === "RASTER_UNAVAILABLE" ||
          rawCode === "INVALID_COLOR"
        ) {
          code = "INVALID_INPUT";
        } else if (
          rawCode === "SOURCE_READ_ONLY" ||
          rawCode === "SYMLINK_ESCAPE" ||
          rawCode === "CAPABILITY_DENIED"
        ) {
          code = "CAPABILITY_DENIED";
        } else if (
          rawCode === "LIMIT_EXCEEDED" ||
          rawCode === "FILE_TOO_LARGE" ||
          rawCode === "EXPORT_TOO_LARGE"
        ) {
          code = "LIMIT_EXCEEDED";
        } else if (rawCode === "CONFLICT") {
          code = "CONFLICT";
        }
        const message =
          error instanceof Error ? error.message : fallbackMessage;
        const mapped = new Error(message) as Error & {
          code: string;
          nodeId: string;
        };
        mapped.code = code;
        mapped.nodeId = request.nodeId;
        return mapped;
      };
      try {
        const store = createVaultCanvasAgentStore({
          manifest,
          vaultDir: options.vaultDir,
          env,
          ...(acl.allowedSourceRefIds !== undefined
            ? { allowedSourceRefIds: acl.allowedSourceRefIds }
            : {}),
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
          throw Object.assign(
            new Error(
              `Generator node "${request.sourceNodeId}" does not exist in "${request.canvasPath}".`,
            ),
            { code: "INVALID_INPUT" },
          );
        }
        if (node.type !== "generator") {
          throw Object.assign(
            new Error(
              `Node "${request.sourceNodeId}" is not a built-in generator node.`,
            ),
            { code: "INVALID_INPUT" },
          );
        }
        const data = node.data as unknown as CanvasGeneratorData;
        if (data.engine === "plugin") {
          throw Object.assign(
            new Error(
              "Plugin motion host is not configured for MCP workflow runtime.",
            ),
            { code: "CAPABILITY_DENIED" },
          );
        }
        if (data.engine !== "dsl") {
          throw Object.assign(
            new Error(
              `Generator node "${request.sourceNodeId}" has an unsupported engine.`,
            ),
            { code: "INVALID_INPUT" },
          );
        }
        const run = runCanvasGeneratorNode(
          resolved.document,
          request.sourceNodeId,
          {
            ...(request.timeMs !== undefined ? { timeMs: request.timeMs } : {}),
          },
        );
        if (
          !run.ok ||
          run.command === undefined ||
          run.command.type !== "generator/bake"
        ) {
          const diagnostics = run.execution.diagnostics;
          const first = diagnostics[0];
          const code = diagnostics.some(
            (item) => item.code === "LIMIT_EXCEEDED",
          )
            ? "LIMIT_EXCEEDED"
            : "INVALID_INPUT";
          throw Object.assign(
            new Error(
              `Canvas generator "${request.sourceNodeId}" failed: ${
                first !== undefined
                  ? `${first.code}: ${first.message}`
                  : "execution failed"
              }`,
            ),
            { code },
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
        throw mapError(error, "Canvas generator baking failed.");
      }
    },
    async renderCanvasMotion(request) {
      assertCapability(request.nodeId, "vault:read");
      if (request.format !== "svg" && request.format !== "animated-svg") {
        const error = new Error(
          'Canvas motion render format must be "svg" or "animated-svg".',
        ) as Error & { code: string; nodeId: string };
        error.code = "INVALID_INPUT";
        error.nodeId = request.nodeId;
        throw error;
      }
      try {
        const store = createVaultCanvasAgentStore({
          manifest,
          vaultDir: options.vaultDir,
          env,
          ...(acl.allowedSourceRefIds !== undefined
            ? { allowedSourceRefIds: acl.allowedSourceRefIds }
            : {}),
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
        return {
          output: {
            format: result.format,
            mimeType: result.mimeType,
            byteLength: result.byteLength,
            content: result.content,
            warnings: [...result.warnings],
          },
        };
      } catch (error: unknown) {
        const rawCode =
          typeof error === "object" && error !== null
            ? (error as { readonly code?: unknown }).code
            : undefined;
        let code = "NODE_FAILED";
        if (rawCode === "NOT_FOUND") {
          code = "WORKFLOW_NOT_FOUND";
        } else if (
          rawCode === "SOURCE_READ_ONLY" ||
          rawCode === "SYMLINK_ESCAPE"
        ) {
          code = "CAPABILITY_DENIED";
        } else if (
          rawCode === "PATH_TRAVERSAL" ||
          rawCode === "INVALID_CANVAS_PATH" ||
          rawCode === "INVALID_ARGUMENT" ||
          rawCode === "INVALID_CANVAS" ||
          rawCode === "UNKNOWN_NODE_TYPE" ||
          rawCode === "INVALID_NODE_DATA" ||
          rawCode === "UNSUPPORTED_EXPORT_FORMAT" ||
          rawCode === "RASTER_UNAVAILABLE" ||
          rawCode === "EMPTY_CANVAS"
        ) {
          code = "INVALID_INPUT";
        } else if (
          rawCode === "LIMIT_EXCEEDED" ||
          rawCode === "FILE_TOO_LARGE" ||
          rawCode === "EXPORT_TOO_LARGE"
        ) {
          code = "LIMIT_EXCEEDED";
        }
        const mapped = new Error(
          error instanceof Error
            ? error.message
            : "Canvas motion rendering failed.",
        ) as Error & { code: string; nodeId: string };
        mapped.code = code;
        mapped.nodeId = request.nodeId;
        throw mapped;
      }
    },
  };
}

/**
 * Creates a lazy MCP workflow tool controller enforcing ACL-derived
 * capabilities, SourceRef confinement, budget clamp caps, and explicit host
 * approval for side-effectful runs (Local MCP callers can never self-approve).
 *
 * @param options MCP manifest, vault dir, ACL, runtime factory, and approval hook.
 * @returns Controller exposing workflow tool execution and cleanup.
 */
export function createMcpWorkflowToolController(
  options: McpWorkflowToolControllerOptions,
): McpWorkflowToolController {
  const enabled = options.enableWorkflowTools !== false;
  let runtime: WorkflowRuntime | undefined = options.workflowRuntime;
  let ownsRuntime = false;
  let runtimePromise: Promise<WorkflowRuntime> | undefined;
  let servicePromise: Promise<WorkflowToolService> | undefined;
  let triggerDelegate: WorkflowTriggerRunDelegate | undefined;
  const buildTriggerSourceRoots = (): readonly WorkflowTriggerSourceRoot[] => {
    const mounts = resolveVaultMounts({
      manifest: options.manifest,
      vaultBaseDir: options.vaultDir,
      ...(options.env !== undefined ? { env: options.env } : {}),
    });
    const byId = new Map(
      options.manifest.sources.map((entry) => [entry.id, entry]),
    );
    const roots: WorkflowTriggerSourceRoot[] = [];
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
      } catch {
        continue;
      }
      roots.push({
        sourceRefId: mount.sourceRefId,
        rootPath: mount.resolvedPath,
        ...(source.includeGlobs !== undefined
          ? { includeGlobs: source.includeGlobs }
          : {}),
        ...(source.excludeGlobs !== undefined
          ? { excludeGlobs: source.excludeGlobs }
          : {}),
      });
    }
    return roots;
  };

  const resolveRuntime = async (): Promise<WorkflowRuntime> => {
    if (runtime !== undefined) {
      return runtime;
    }
    if (runtimePromise === undefined) {
      runtimePromise = Promise.resolve(
        options.workflowRuntimeFactory !== undefined
          ? options.workflowRuntimeFactory()
          : createWorkflowRuntime({
              ...(options.env !== undefined ? { env: options.env } : {}),
              capabilities:
                options.workflowCapabilities ??
                defaultWorkflowCapabilities(options.acl),
              host: buildMcpWorkflowHost(options),
              triggers: {
                allowSchedule: true,
                allowFileWatch: true,
                allowWebhook: false,
                allowNonLoopbackWebhook: false,
                sourceRoots: buildTriggerSourceRoots,
                runDelegate: async (request) => {
                  if (triggerDelegate === undefined) {
                    const service = await getService();
                    triggerDelegate =
                      createWorkflowToolTriggerDelegate(service);
                  }
                  return await triggerDelegate(request);
                },
              },
            }),
      ).then((created) => {
        runtime = created;
        ownsRuntime = options.workflowRuntimeFactory === undefined;
        return created;
      });
    }
    return await runtimePromise;
  };

  const getService = async (): Promise<WorkflowToolService> => {
    if (servicePromise === undefined) {
      servicePromise = (async () => {
        const manifestPath = join(
          options.vaultDir,
          `${options.manifest.id}.vault.jsonc`,
        );
        const capabilities =
          options.workflowCapabilities ??
          defaultWorkflowCapabilities(options.acl);
        const service = createWorkflowToolService({
          getRuntime: resolveRuntime,
          vault: { manifest: options.manifest, manifestPath },
          ...(options.env !== undefined ? { env: options.env } : {}),
          ...(options.acl.allowedSourceRefIds !== undefined
            ? { allowedSourceRefIds: options.acl.allowedSourceRefIds }
            : {}),
          capabilities,
          ...(options.workflowBudgetCaps !== undefined
            ? { hostBudgetCaps: options.workflowBudgetCaps }
            : {}),
          requireApprovalForSideEffects: true,
          ...(options.onWorkflowApproval !== undefined
            ? {
                requestApproval: (request) =>
                  options.onWorkflowApproval!({
                    ...request,
                    trustBoundary: "vault-confined-mcp",
                    clientId: options.acl.clientId,
                  }),
              }
            : {}),
        });
        return service;
      })();
    }
    return await servicePromise;
  };

  return {
    enabled,
    getService,
    async execute(toolName, args) {
      const service = await getService();
      try {
        switch (toolName) {
          case "workflow_list": {
            const snapshot = await service.list();
            return {
              ok: true,
              vaultId: options.manifest.id,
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
                variables: entry.variables,
              })),
              invalidCount: snapshot.invalid.length,
              invalid: snapshot.invalid.slice(0, 20),
              count: snapshot.workflows.length,
            };
          }
          case "workflow_validate": {
            const result = await service.validate({
              ...(typeof args.workflowId === "string"
                ? { workflowId: args.workflowId }
                : {}),
              ...(typeof args.workflowPath === "string"
                ? { workflowPath: args.workflowPath }
                : {}),
              ...(args.document !== undefined
                ? { document: args.document }
                : {}),
              ...(typeof args.inputs === "object" && args.inputs !== null
                ? { inputs: args.inputs as Readonly<Record<string, never>> }
                : {}),
            });
            return result as unknown as Record<string, unknown>;
          }
          case "workflow_run": {
            const result = await service.run({
              ...(typeof args.workflowId === "string"
                ? { workflowId: args.workflowId }
                : {}),
              ...(typeof args.workflowPath === "string"
                ? { workflowPath: args.workflowPath }
                : {}),
              ...(args.document !== undefined
                ? { document: args.document }
                : {}),
              ...(typeof args.inputs === "object" && args.inputs !== null
                ? { inputs: args.inputs as Readonly<Record<string, never>> }
                : {}),
              ...(typeof args.budget === "object" && args.budget !== null
                ? { budget: args.budget as WorkflowToolBudgetOverride }
                : {}),
              ...(typeof args.wait === "boolean" ? { wait: args.wait } : {}),
              ...(typeof args.waitMs === "number"
                ? { waitMs: args.waitMs }
                : {}),
              ...(typeof args.useCache === "boolean"
                ? { useCache: args.useCache }
                : {}),
            });
            return unwrapWorkflowResult(
              result as unknown as Record<string, unknown>,
            );
          }
          case "workflow_get_run": {
            const result = await service.getRun({
              runId: typeof args.runId === "string" ? args.runId : "",
              ...(typeof args.logLimit === "number"
                ? { logLimit: args.logLimit }
                : {}),
              ...(typeof args.traceLimit === "number"
                ? { traceLimit: args.traceLimit }
                : {}),
              ...(typeof args.waitMs === "number"
                ? { waitMs: args.waitMs }
                : {}),
            });
            return unwrapWorkflowResult(
              result as unknown as Record<string, unknown>,
            );
          }
          case "workflow_cancel": {
            const result = await service.cancel({
              runId: typeof args.runId === "string" ? args.runId : "",
            });
            return unwrapWorkflowResult(
              result as unknown as Record<string, unknown>,
            );
          }
          case "workflow_trigger_list": {
            const result = await service.listTriggers(
              typeof args.workflowId === "string"
                ? { workflowId: args.workflowId }
                : {},
            );
            return unwrapWorkflowResult(
              result as unknown as Record<string, unknown>,
            );
          }
          case "workflow_trigger_events": {
            const result = await service.listTriggerEvents({
              ...(typeof args.triggerId === "string"
                ? { triggerId: args.triggerId }
                : {}),
              ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
            });
            return unwrapWorkflowResult(
              result as unknown as Record<string, unknown>,
            );
          }
          case "workflow_trigger_create": {
            if (
              typeof args.kind !== "string" ||
              (args.kind !== "schedule" &&
                args.kind !== "file-watch" &&
                args.kind !== "webhook") ||
              typeof args.config !== "object" ||
              args.config === null ||
              Array.isArray(args.config)
            ) {
              throw new KveriaMcpError(
                "INVALID_ARGUMENT",
                "workflow_trigger_create requires a valid kind and config object.",
              );
            }
            const result = await service.createTrigger({
              ...(typeof args.workflowId === "string"
                ? { workflowId: args.workflowId }
                : {}),
              ...(typeof args.workflowPath === "string"
                ? { workflowPath: args.workflowPath }
                : {}),
              ...(args.document !== undefined
                ? { document: args.document }
                : {}),
              kind: args.kind,
              ...(typeof args.name === "string" ? { name: args.name } : {}),
              config: args.config as never,
              ...(typeof args.inputs === "object" && args.inputs !== null
                ? { inputs: args.inputs as Readonly<Record<string, never>> }
                : {}),
              ...(typeof args.maxConcurrency === "number"
                ? { maxConcurrency: args.maxConcurrency }
                : {}),
              ...(typeof args.maxRunsPerMinute === "number"
                ? { maxRunsPerMinute: args.maxRunsPerMinute }
                : {}),
              ...(typeof args.enabled === "boolean"
                ? { enabled: args.enabled }
                : {}),
            });
            return unwrapWorkflowResult(
              result as unknown as Record<string, unknown>,
            );
          }
          case "workflow_trigger_pause": {
            const result = await service.pauseTrigger(
              typeof args.triggerId === "string" ? args.triggerId : "",
            );
            return unwrapWorkflowResult(
              result as unknown as Record<string, unknown>,
            );
          }
          case "workflow_trigger_resume": {
            const result = await service.resumeTrigger(
              typeof args.triggerId === "string" ? args.triggerId : "",
            );
            return unwrapWorkflowResult(
              result as unknown as Record<string, unknown>,
            );
          }
          case "workflow_trigger_delete": {
            const result = await service.deleteTrigger(
              typeof args.triggerId === "string" ? args.triggerId : "",
            );
            return unwrapWorkflowResult(
              result as unknown as Record<string, unknown>,
            );
          }
          case "workflow_trigger_cancel_runs": {
            const result = await service.cancelTriggerRuns(
              typeof args.triggerId === "string" ? args.triggerId : "",
            );
            return unwrapWorkflowResult(
              result as unknown as Record<string, unknown>,
            );
          }
        }
      } catch (error: unknown) {
        throw mapWorkflowMcpError(error);
      }
    },
    async close() {
      if (ownsRuntime && runtime !== undefined) {
        runtime.dispose();
      }
      runtime = undefined;
      runtimePromise = undefined;
      servicePromise = undefined;
    },
  };
}

/** Workflow tool names exposed by Kveria Local MCP. */
export const MCP_WORKFLOW_TOOL_NAMES = [
  "workflow_list",
  "workflow_validate",
  "workflow_run",
  "workflow_get_run",
  "workflow_cancel",
  "workflow_trigger_list",
  "workflow_trigger_events",
  "workflow_trigger_create",
  "workflow_trigger_pause",
  "workflow_trigger_resume",
  "workflow_trigger_delete",
  "workflow_trigger_cancel_runs",
] as const;

/** Type alias for error payload narrowing used by tests. */
export type McpWorkflowToolErrorPayload = WorkflowToolErrorPayload;
