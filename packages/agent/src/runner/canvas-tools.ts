import { dirname } from "node:path";
import type {
  AgentToolDefinition,
  CapabilityAccessDecision,
  EnvMap,
  LocaleId,
  VaultManifest,
} from "@kveria/core";
import {
  CANVAS_AGENT_TOOL_DESCRIPTORS,
  describeCanvasAgentToolApproval,
  executeCanvasAgentTool,
  extractCanvasAgentToolTarget,
  isCanvasAgentWriteTool,
  serializeCanvasAgentError,
  type CanvasAgentSelectionContext,
  type CanvasAgentToolExecution,
  type CanvasAgentToolName,
} from "@kveria/canvas/core";
import {
  createVaultCanvasAgentStore,
  type CanvasAgentWriteReceipt,
  type VaultCanvasAgentStore,
} from "@kveria/storage";
import { redactTextK10 } from "./k10-redaction.ts";
import type { ActiveVaultDescriptor, VaultPathResolverLike } from "./types.ts";

/** Bound active-canvas context supplied explicitly by the workbench. */
export interface CanvasToolActiveContext {
  /** Declared SourceRef.id containing the active `.kvcanvas` file. */
  readonly sourceRefId: string;
  /** Safe normalized path relative to the SourceRef root. */
  readonly relativePath: string;
  /** Bounded explicit selection summary passed by the renderer. */
  readonly selection?: CanvasAgentSelectionContext;
}

/** Parameters for building the Built-in Agent canvas tool suite. */
export interface BuildCanvasAgentToolsParams {
  /** Active Vault descriptor. */
  readonly vault: ActiveVaultDescriptor;
  /** Environment variables used for SourceRef root resolution. */
  readonly env: EnvMap;
  /** Optional Vault path resolver store. */
  readonly store?: VaultPathResolverLike;
  /** Mutable per-session approved capabilities checked by the capability lattice. */
  readonly sessionCaps: ReadonlySet<string>;
  /** Capability lattice evaluator bound to the active session. */
  readonly checkLatticeCapability: (
    vaultId: string,
    capability: string,
    sessionCaps: ReadonlySet<string>,
  ) => CapabilityAccessDecision;
  /** Explicit active canvas/selection context from the Agent turn request. */
  readonly canvasContext?: CanvasToolActiveContext;
  /** Active UI locale for localized summaries/errors. */
  readonly locale?: LocaleId;
  /** Known secrets redacted from error messages (K-10). */
  readonly knownSecrets?: readonly string[];
}

function resolveVaultBaseDir(
  vault: ActiveVaultDescriptor,
  store: VaultPathResolverLike | undefined,
): string {
  if (vault.manifestPath !== null) {
    return dirname(vault.manifestPath);
  }
  if (store !== undefined) {
    return dirname(store.resolveVaultManifestPath(vault.manifest.id));
  }
  return process.cwd();
}

function createCanvasToolDefinition(
  params: BuildCanvasAgentToolsParams,
  descriptor: (typeof CANVAS_AGENT_TOOL_DESCRIPTORS)[number],
  store: VaultCanvasAgentStore,
  vaultBaseDir: string,
  manifest: VaultManifest,
): AgentToolDefinition {
  const locale = params.locale ?? "en";
  const isWrite = isCanvasAgentWriteTool(descriptor.name);
  return {
    name: descriptor.name,
    description: `${descriptor.description} Trust boundary: Vault-Confined MCP Tool (${descriptor.capability}).`,
    operationKind: descriptor.operationKind,
    capability: descriptor.capability,
    requiresApproval: descriptor.requiresApproval,
    parametersSchema: descriptor.parametersSchema,
    describeApproval(args, context) {
      const activePath =
        typeof args.canvasPath === "string"
          ? args.canvasPath
          : params.canvasContext?.relativePath;
      return describeCanvasAgentToolApproval(
        descriptor.name,
        args,
        context.locale ?? locale,
        activePath,
      );
    },
    async execute(args): Promise<Record<string, unknown>> {
      const targetLocale = locale;
      const denied = params.checkLatticeCapability(
        manifest.id,
        descriptor.capability,
        params.sessionCaps,
      );
      if (denied.verdict === "deny") {
        return {
          ok: false,
          tool: descriptor.name,
          error: {
            code: "CAPABILITY_DENIED",
            message: `Capability "${descriptor.capability}" denied by the capability lattice (${denied.reasonCode}).`,
            details: {
              capability: descriptor.capability,
              reasonCode: denied.reasonCode,
            },
          },
        };
      }
      try {
        const target = extractCanvasAgentToolTarget(args);
        const resolved = await store.resolveTarget(target, {
          write: isWrite,
          ...(target.expectedSha256 !== undefined
            ? { expectedSha256: target.expectedSha256 }
            : {}),
        });
        const execution: CanvasAgentToolExecution =
          await executeCanvasAgentTool(descriptor.name, args, {
            document: resolved.document,
            canvas: {
              sourceRefId: resolved.sourceRefId,
              relativePath: resolved.relativePath,
              documentId: resolved.document.id,
              sha256: resolved.sha256,
            },
            ...(params.canvasContext?.selection !== undefined
              ? { selection: params.canvasContext.selection }
              : {}),
            locale: targetLocale,
            exportCanvas: store.persistExport,
          });
        if (
          execution.mutates &&
          execution.nextDocument !== undefined &&
          isWrite
        ) {
          const nextTarget = {
            ...resolved,
            document: execution.nextDocument,
          };
          const receipt: CanvasAgentWriteReceipt = await store.persist(
            nextTarget,
            execution.nextDocument,
            target.expectedSha256,
          );
          let result = execution.result;
          const nextSha = receipt.sha256;
          const updatedData =
            result.data === undefined
              ? { persisted: true, relativePath: receipt.relativePath }
              : result.data;
          result = {
            ...result,
            canvas: {
              ...result.canvas,
              sourceRefId: receipt.sourceRefId,
              relativePath: receipt.relativePath,
              sha256: nextSha,
            },
            data: {
              ...updatedData,
              persisted: true,
              relativePath: receipt.relativePath,
              sha256: nextSha,
            },
          };
          // Annotate the result with a persisted write receipt.
          return result as unknown as Record<string, unknown>;
        }
        return execution.result as unknown as Record<string, unknown>;
      } catch (error: unknown) {
        return {
          ok: false,
          tool: descriptor.name,
          error: serializeCanvasAgentError(error, targetLocale),
        };
      }
    },
  };
}

/**
 * Builds the typed, schema-validated Canvas Agent tool suite for the Built-in
 * Agent runtime. Read tools require `vault:read`; write tools require
 * `vault:write`, inline approval, path confinement, atomic persistence with
 * optimistic `expectedSha256` conflict handling, and single undoable commands.
 *
 * @param params Scoped Vault, capability lattice, explicit canvas context and locale.
 * @returns Ordered Canvas Agent tool definitions compatible with `AgentToolDefinition`.
 */
export function buildCanvasAgentTools(
  params: BuildCanvasAgentToolsParams,
): readonly AgentToolDefinition[] {
  const vaultBaseDir = resolveVaultBaseDir(params.vault, params.store);
  const store = createVaultCanvasAgentStore({
    manifest: params.vault.manifest,
    vaultDir: vaultBaseDir,
    env: params.env,
    ...(params.canvasContext !== undefined
      ? {
          activeTarget: {
            sourceRefId: params.canvasContext.sourceRefId,
            relativePath: params.canvasContext.relativePath,
          },
        }
      : {}),
  });
  return CANVAS_AGENT_TOOL_DESCRIPTORS.map((descriptor) =>
    createCanvasToolDefinition(
      params,
      descriptor,
      store,
      vaultBaseDir,
      params.vault.manifest,
    ),
  );
}

/** Convenience alias for consumers listing supported Built-in Canvas tool names. */
export const BUILTIN_CANVAS_AGENT_TOOL_NAMES: readonly CanvasAgentToolName[] =
  CANVAS_AGENT_TOOL_DESCRIPTORS.map((descriptor) => descriptor.name);

/**
 * Exposes the shared store factory for runtime tests verifying Built-in canvas
 * tool atomic persistence and structured error redaction.
 *
 * @param params Active Vault, roots and environment.
 * @returns Vault-confined Canvas Agent store.
 */
export function createBuiltInCanvasAgentStore(params: {
  readonly vault: ActiveVaultDescriptor;
  readonly env: EnvMap;
  readonly store?: VaultPathResolverLike;
  readonly canvasContext?: CanvasToolActiveContext;
}): VaultCanvasAgentStore {
  const vaultBaseDir = resolveVaultBaseDir(params.vault, params.store);
  return createVaultCanvasAgentStore({
    manifest: params.vault.manifest,
    vaultDir: vaultBaseDir,
    env: params.env,
    ...(params.canvasContext !== undefined
      ? {
          activeTarget: {
            sourceRefId: params.canvasContext.sourceRefId,
            relativePath: params.canvasContext.relativePath,
          },
        }
      : {}),
  });
}

/** Re-exported redaction helper used by tests for K-10 diagnostics. */
export { redactTextK10 };
