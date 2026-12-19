import { z } from "zod";
import {
  CANVAS_AGENT_TOOL_DESCRIPTORS,
  CanvasAgentToolError,
  describeCanvasAgentToolApproval,
  executeCanvasAgentTool,
  extractCanvasAgentToolTarget,
  getCanvasAgentToolDescriptor,
  isCanvasAgentWriteTool,
  type CanvasAgentSelectionContext,
  type CanvasAgentToolDescriptor,
  type CanvasAgentToolErrorCode,
  type CanvasAgentToolExecution,
  type CanvasAgentToolResult,
} from "@kveria/canvas/core";
import {
  createVaultCanvasAgentStore,
  type CanvasAgentWriteReceipt,
} from "@kveria/storage";
import {
  KveriaMcpError,
  type KveriaMcpErrorCode,
  type KveriaMcpServerOptions,
} from "./types.ts";
import { assertMcpCapability } from "./tools.ts";

const CANVAS_TOOL_DESCRIPTOR_BY_NAME = new Map(
  CANVAS_AGENT_TOOL_DESCRIPTORS.map(
    (descriptor) => [descriptor.name, descriptor] as const,
  ),
);

function schemaToZod(
  schema: unknown,
  required: ReadonlySet<string> = new Set(),
): z.ZodTypeAny {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    return z.unknown();
  }
  const record = schema as Record<string, unknown>;
  const enumValues = record.enum;
  if (Array.isArray(enumValues) && enumValues.length > 0) {
    const literals = enumValues.filter(
      (value): value is string => typeof value === "string",
    );
    if (literals.length === enumValues.length && literals.length > 0) {
      return z.enum(
        literals as [string, ...string[]],
      ) as unknown as z.ZodTypeAny;
    }
  }
  const rawType = record.type;
  const types = Array.isArray(rawType)
    ? rawType.filter((item): item is string => typeof item === "string")
    : typeof rawType === "string"
      ? [rawType]
      : [];
  if (types.length > 1) {
    const union = types.map((type) =>
      schemaToZod({ ...record, type }, required),
    );
    return union.length === 1
      ? union[0]!
      : (z.union(
          union as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]],
        ) as unknown as z.ZodTypeAny);
  }
  const type = types[0];
  switch (type) {
    case "string": {
      let value = z.string();
      if (typeof record.minLength === "number") {
        value = value.min(record.minLength);
      }
      if (typeof record.maxLength === "number") {
        value = value.max(record.maxLength);
      }
      if (typeof record.pattern === "string") {
        value = value.regex(new RegExp(record.pattern));
      }
      return value;
    }
    case "integer": {
      let value = z.number().int();
      if (typeof record.minimum === "number") {
        value = value.min(record.minimum);
      }
      if (typeof record.maximum === "number") {
        value = value.max(record.maximum);
      }
      return value;
    }
    case "number": {
      let value = z.number();
      if (typeof record.minimum === "number") {
        value = value.min(record.minimum);
      }
      if (typeof record.maximum === "number") {
        value = value.max(record.maximum);
      }
      return value;
    }
    case "boolean":
      return z.boolean();
    case "null":
      return z.null();
    case "array": {
      let value = z.array(schemaToZod(record.items, new Set<string>()));
      if (typeof record.minItems === "number") {
        value = value.min(record.minItems);
      }
      if (typeof record.maxItems === "number") {
        value = value.max(record.maxItems);
      }
      return value;
    }
    case "object": {
      const properties =
        typeof record.properties === "object" &&
        record.properties !== null &&
        !Array.isArray(record.properties)
          ? (record.properties as Record<string, unknown>)
          : {};
      const childRequired = new Set(
        Array.isArray(record.required)
          ? record.required.filter(
              (item): item is string => typeof item === "string",
            )
          : [],
      );
      const shape: Record<string, z.ZodTypeAny> = {};
      for (const [key, childSchema] of Object.entries(properties)) {
        const child = schemaToZod(childSchema, childRequired);
        shape[key] = childRequired.has(key) ? child : child.optional();
      }
      const objectSchema = z.object(shape);
      return record.additionalProperties === false
        ? (objectSchema.strict() as unknown as z.ZodTypeAny)
        : objectSchema;
    }
    default:
      return z.unknown();
  }
}

/**
 * Builds a Zod raw shape for MCP `registerTool` from a Canvas Agent tool
 * descriptor's strict JSON Schema.
 *
 * @param descriptor Shared Canvas Agent tool descriptor.
 * @returns Zod property shape accepted by the MCP SDK.
 */
export function buildCanvasAgentMcpInputShape(
  descriptor: CanvasAgentToolDescriptor,
): Record<string, z.ZodTypeAny> {
  const schema = descriptor.parametersSchema;
  const properties =
    typeof schema.properties === "object" &&
    schema.properties !== null &&
    !Array.isArray(schema.properties)
      ? (schema.properties as Record<string, unknown>)
      : {};
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
  );
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, childSchema] of Object.entries(properties)) {
    const child = schemaToZod(childSchema, required);
    shape[key] = required.has(key) ? child : child.optional();
  }
  return shape;
}

function mapCanvasErrorCodeToMcp(
  code: CanvasAgentToolErrorCode,
): KveriaMcpErrorCode {
  switch (code) {
    case "INVALID_CANVAS_PATH":
      return "INVALID_ARGUMENT";
    case "INVALID_ARGUMENT":
      return "INVALID_ARGUMENT";
    case "PATH_TRAVERSAL":
      return "PATH_TRAVERSAL";
    case "SYMLINK_ESCAPE":
      return "SYMLINK_ESCAPE";
    case "SOURCE_READ_ONLY":
      return "SOURCE_READ_ONLY";
    case "CAPABILITY_DENIED":
      return "CAPABILITY_DENIED";
    case "APPROVAL_REQUIRED":
      return "APPROVAL_REQUIRED";
    case "NOT_FOUND":
      return "NOT_FOUND";
    case "INVALID_CANVAS":
      return "INVALID_CANVAS";
    case "UNKNOWN_NODE_TYPE":
      return "UNKNOWN_NODE_TYPE";
    case "INVALID_NODE_DATA":
      return "INVALID_NODE_DATA";
    case "INVALID_PORT":
      return "INVALID_PORT";
    case "UNSAFE_CONTENT":
      return "UNSAFE_CONTENT";
    case "LIMIT_EXCEEDED":
      return "LIMIT_EXCEEDED";
    case "CONFLICT":
      return "CONFLICT";
    case "UNSUPPORTED_TOOL":
      return "UNSUPPORTED_TOOL";
    case "EXPORT_FAILED":
      return "EXPORT_FAILED";
    case "PERSISTENCE_FAILED":
      return "PERSISTENCE_FAILED";
    default:
      return "INTERNAL_ERROR";
  }
}

function mapCanvasErrorToMcp(error: unknown): KveriaMcpError {
  if (error instanceof KveriaMcpError) {
    return error;
  }
  if (error instanceof CanvasAgentToolError) {
    return new KveriaMcpError(
      mapCanvasErrorCodeToMcp(error.code),
      error.message,
      { canvasCode: error.code, ...error.details },
      { cause: error },
    );
  }
  const message = error instanceof Error ? error.message : String(error);
  return new KveriaMcpError("INTERNAL_ERROR", message, undefined, {
    cause: error,
  });
}

function requestedSourceRefIdFromArgs(
  args: Record<string, unknown>,
): string | undefined {
  return typeof args.sourceRefId === "string" &&
    args.sourceRefId.trim().length > 0
    ? args.sourceRefId.trim()
    : undefined;
}

function buildSelectionFromOptions(
  options: KveriaMcpServerOptions,
): CanvasAgentSelectionContext | undefined {
  const context = options.canvasContext;
  if (context === undefined) {
    return undefined;
  }
  const nodeIds = (context.nodeIds ?? []).slice(0, 32);
  const edgeIds = (context.edgeIds ?? []).slice(0, 32);
  const strokeIds = (context.strokeIds ?? []).slice(0, 32);
  const summary =
    typeof context.summary === "string"
      ? context.summary.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 512)
      : undefined;
  if (
    nodeIds.length === 0 &&
    edgeIds.length === 0 &&
    strokeIds.length === 0 &&
    summary === undefined
  ) {
    return undefined;
  }
  return {
    nodeIds,
    edgeIds,
    strokeIds,
    ...(summary !== undefined ? { summary } : {}),
  };
}

/**
 * Executes one Canvas Agent tool over Kveria Local MCP with parity to the
 * Built-in Agent protocol: shared capability checks (`vault:read`/`vault:write`),
 * explicit host approval callback for writes, Vault-confined path resolution,
 * atomic persistence with `expectedSha256` conflict handling, structured
 * errors, and bounded outputs.
 *
 * @param options Active MCP server options, ACL, roots, and approval callback.
 * @param toolName Canvas Agent tool name.
 * @param args Raw JSON arguments supplied by the MCP client.
 * @returns Bounded Canvas Agent tool result.
 * @throws {KveriaMcpError} With structured codes mapped from core Canvas Agent errors.
 */
export async function executeMcpCanvasAgentTool(
  options: KveriaMcpServerOptions,
  toolName: string,
  args: Record<string, unknown>,
): Promise<CanvasAgentToolResult> {
  const descriptor = getCanvasAgentToolDescriptor(toolName);
  if (descriptor === undefined) {
    throw new KveriaMcpError(
      "UNSUPPORTED_TOOL",
      `Unsupported Canvas Agent tool "${toolName}".`,
      { tool: toolName },
    );
  }
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    throw new KveriaMcpError(
      "INVALID_ARGUMENT",
      "Canvas tool arguments must be a JSON object.",
    );
  }
  const isWrite = isCanvasAgentWriteTool(descriptor.name);
  const requestedSourceRefId = requestedSourceRefIdFromArgs(args);
  try {
    assertMcpCapability(
      options.acl,
      isWrite ? "vault:write" : "vault:read",
      requestedSourceRefId,
      options.manifest.id,
    );
    if (isWrite) {
      if (options.onCanvasWriteApproval === undefined) {
        throw new KveriaMcpError(
          "APPROVAL_REQUIRED",
          `Canvas write tool "${descriptor.name}" requires explicit host approval; Local MCP invocation cannot self-approve.`,
          {
            toolName: descriptor.name,
            capability: "vault:write",
            trustBoundary: "vault-confined-mcp",
          },
        );
      }
      const locale = options.canvasLocale ?? "en";
      const approvalInfo = describeCanvasAgentToolApproval(
        descriptor.name,
        args,
        locale,
        typeof args.canvasPath === "string" ? args.canvasPath : undefined,
      );
      let approved = false;
      try {
        approved =
          (await options.onCanvasWriteApproval({
            toolName: descriptor.name,
            capability: "vault:write",
            operationKind: "vault_write",
            ...(typeof args.canvasPath === "string"
              ? { canvasPath: args.canvasPath }
              : {}),
            ...(requestedSourceRefId !== undefined
              ? { sourceRefId: requestedSourceRefId }
              : {}),
            ...(approvalInfo?.summary !== undefined
              ? { summary: approvalInfo.summary }
              : {}),
            ...(approvalInfo?.preview !== undefined
              ? { preview: approvalInfo.preview }
              : {}),
            arguments: args,
          })) === true;
      } catch {
        approved = false;
      }
      if (!approved) {
        throw new KveriaMcpError(
          "APPROVAL_REQUIRED",
          `Canvas write tool "${descriptor.name}" was denied by the host approval policy.`,
          {
            toolName: descriptor.name,
            capability: "vault:write",
            denied: true,
          },
        );
      }
    }
    const target = extractCanvasAgentToolTarget(args);
    const activeTarget =
      options.canvasContext?.sourceRefId !== undefined &&
      options.canvasContext.relativePath !== undefined
        ? {
            sourceRefId: options.canvasContext.sourceRefId,
            relativePath: options.canvasContext.relativePath,
          }
        : undefined;
    const store = createVaultCanvasAgentStore({
      manifest: options.manifest,
      vaultDir: options.vaultDir,
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.rootResolver !== undefined
        ? { rootResolver: options.rootResolver }
        : {}),
      ...(options.acl.allowedSourceRefIds !== undefined
        ? { allowedSourceRefIds: options.acl.allowedSourceRefIds }
        : {}),
      ...(activeTarget !== undefined ? { activeTarget } : {}),
    });
    const resolved = await store.resolveTarget(target, {
      write: isWrite,
      ...(target.expectedSha256 !== undefined
        ? { expectedSha256: target.expectedSha256 }
        : {}),
    });
    const selection = buildSelectionFromOptions(options);
    const execution: CanvasAgentToolExecution = await executeCanvasAgentTool(
      descriptor.name,
      args,
      {
        document: resolved.document,
        canvas: {
          sourceRefId: resolved.sourceRefId,
          relativePath: resolved.relativePath,
          documentId: resolved.document.id,
          sha256: resolved.sha256,
        },
        ...(selection !== undefined ? { selection } : {}),
        locale: options.canvasLocale ?? "en",
        exportCanvas: store.persistExport,
      },
    );
    if (execution.mutates && execution.nextDocument !== undefined && isWrite) {
      const receipt: CanvasAgentWriteReceipt = await store.persist(
        { ...resolved, document: execution.nextDocument },
        execution.nextDocument,
        target.expectedSha256,
      );
      const result = execution.result;
      return {
        ...result,
        canvas: {
          ...result.canvas,
          sourceRefId: receipt.sourceRefId,
          relativePath: receipt.relativePath,
          sha256: receipt.sha256,
        },
        data: {
          ...result.data,
          persisted: true,
          relativePath: receipt.relativePath,
          sha256: receipt.sha256,
        },
      };
    }
    return execution.result;
  } catch (error: unknown) {
    throw mapCanvasErrorToMcp(error);
  }
}

/**
 * Lists Canvas Agent MCP tool descriptors with trust metadata for CLI checks
 * and tests.
 *
 * @returns Ordered descriptors registered by the Local MCP server.
 */
export function listCanvasAgentMcpToolDescriptors(): readonly CanvasAgentToolDescriptor[] {
  return CANVAS_AGENT_TOOL_DESCRIPTORS;
}

/** Expose descriptor lookup for server registration. */
export const CANVAS_AGENT_MCP_DESCRIPTORS_BY_NAME =
  CANVAS_TOOL_DESCRIPTOR_BY_NAME;
