import type { Readable, Writable } from "node:stream";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ReadBuffer,
  serializeMessage,
} from "@modelcontextprotocol/sdk/shared/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { CANVAS_AGENT_TOOL_DESCRIPTORS } from "@kveria/canvas/core";
import {
  buildCanvasAgentMcpInputShape,
  executeMcpCanvasAgentTool,
} from "./canvas-tools.ts";
import {
  executeKvcsGetEvidence,
  executeKvcsProposeAssertion,
  executeKvcsQueryClosure,
  executeVaultCreateNote,
  executeVaultFuzzyFind,
  executeVaultGrep,
  executeVaultReadSpan,
} from "./tools.ts";
import { KveriaMcpError, type KveriaMcpServerOptions } from "./types.ts";
import {
  createMcpWorkflowToolController,
  MCP_WORKFLOW_TOOL_NAMES,
} from "./workflow-tools.ts";

/** Handle returned by `createKveriaMcpServer`. */
export interface KveriaMcpServerHandle {
  /** Configured `McpServer` instance with Kveria Vault and Canvas Agent tools registered. */
  readonly server: McpServer;
  /** Closes the underlying `McpServer` and attached transport cleanly. */
  close(): Promise<void>;
}

/** Optional stdio stream overrides accepted by `startKveriaMcpStdioServer`. */
export interface KveriaMcpStdioServerOptions extends KveriaMcpServerOptions {
  /** Optional readable input stream overriding `process.stdin`. */
  readonly stdin?: Readable;
  /** Optional writable output stream overriding `process.stdout`. */
  readonly stdout?: Writable;
  /** Optional maximum stdio line buffer size in bytes (SDK default: 10 MiB). */
  readonly maxBufferSize?: number;
}

/** Handle returned by `startKveriaMcpStdioServer`. */
export interface KveriaMcpStdioServerHandle extends KveriaMcpServerHandle {
  /** Active stdio `Transport` connected to `server`. */
  readonly transport: Transport;
  /** Resolves when stdin closes, the transport disconnects, or `close()` is called. */
  waitUntilClosed(): Promise<void>;
}

type ToolSuccessPayload = {
  readonly content: [{ readonly type: "text"; readonly text: string }];
  readonly structuredContent: Record<string, unknown>;
};

type ToolErrorPayload = {
  readonly isError: true;
  readonly content: [{ readonly type: "text"; readonly text: string }];
};

class KveriaStdioServerTransport implements Transport {
  private readonly stdin: Readable;
  private readonly stdout: Writable;
  private readonly readBuffer: ReadBuffer;
  private started = false;

  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  private readonly onData = (chunk: Buffer): void => {
    try {
      this.readBuffer.append(chunk);
      this.processReadBuffer();
    } catch (error: unknown) {
      this.onerror?.(error instanceof Error ? error : new Error(String(error)));
      void this.close().catch(() => {});
    }
  };

  private readonly onError = (error: Error): void => {
    this.onerror?.(error);
  };

  constructor(stdin: Readable, stdout: Writable, maxBufferSize?: number) {
    this.stdin = stdin;
    this.stdout = stdout;
    this.readBuffer = new ReadBuffer(
      maxBufferSize !== undefined ? { maxBufferSize } : undefined,
    );
  }

  start(): Promise<void> {
    if (this.started) {
      return Promise.reject(
        new Error("KveriaStdioServerTransport already started."),
      );
    }
    this.started = true;
    this.stdin.on("data", this.onData);
    this.stdin.on("error", this.onError);
    return Promise.resolve();
  }

  private processReadBuffer(): void {
    while (true) {
      try {
        const message = this.readBuffer.readMessage();
        if (message === null) {
          break;
        }
        this.onmessage?.(message);
      } catch (error: unknown) {
        this.onerror?.(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    }
  }

  close(): Promise<void> {
    this.stdin.off("data", this.onData);
    this.stdin.off("error", this.onError);
    if (this.stdin.listenerCount("data") === 0) {
      this.stdin.pause();
    }
    this.readBuffer.clear();
    this.onclose?.();
    return Promise.resolve();
  }

  send(message: JSONRPCMessage): Promise<void> {
    return new Promise((resolve) => {
      const serialized = serializeMessage(message);
      if (this.stdout.write(serialized)) {
        resolve();
      } else {
        this.stdout.once("drain", resolve);
      }
    });
  }
}

async function runMcpTool<T extends object>(
  execute: () => T | Promise<T>,
): Promise<ToolSuccessPayload | ToolErrorPayload> {
  try {
    const result = await execute();
    return {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result as Record<string, unknown>,
    };
  } catch (error: unknown) {
    if (error instanceof KveriaMcpError) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: {
                code: error.code,
                message: error.message,
              },
            }),
          },
        ],
      };
    }

    const message = error instanceof Error ? error.message : String(error);
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            error: {
              code: "INTERNAL_ERROR",
              message,
            },
          }),
        },
      ],
    };
  }
}

/**
 * Instantiates a Kveria Local `McpServer` bound to an open Vault database,
 * KVCS WASM ledger, and 6-layer capability/horizon ACL, registering all six
 * core tools (`kvcs_query_closure`, `kvcs_get_evidence`,
 * `kvcs_propose_assertion`, `vault_read_span`, `vault_grep`,
 * `vault_fuzzy_find`).
 *
 * @param options Vault manifest, database, ledger, ACL, and optional proposal hook.
 * @returns Configured `McpServer` and async `close()` handle.
 */
export function createKveriaMcpServer(
  options: KveriaMcpServerOptions,
): KveriaMcpServerHandle {
  const server = new McpServer({
    name: "kveria-local-mcp",
    version: "0.1.0",
  });

  server.registerTool(
    "kvcs_query_closure",
    {
      description:
        "Run horizon-safe, hub-free QCCE graph closure and FTS5 retrieval over the active Vault, returning K-5 grounded evidence cards and explicit rejection counters.",
      inputSchema: {
        question: z.string().min(1),
        maxRevealOrdinal: z.number().int().nonnegative().nullable().optional(),
        asOf: z.string().nullish(),
        scopeFilter: z.string().nullable().optional(),
        hops: z.number().int().min(1).max(6).optional(),
        maxCards: z.number().int().min(1).max(64).optional(),
        maxContextBytes: z.number().int().min(128).max(65_536).optional(),
        includeReviewFlagged: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => runMcpTool(() => executeKvcsQueryClosure(options, args)),
  );

  server.registerTool(
    "kvcs_get_evidence",
    {
      description:
        "Inspect K-5 verified assertions by assertionId, docId, or blockId while enforcing ACL scope, retraction hiding, and effective KVCS horizon bounds.",
      inputSchema: {
        assertionId: z.string().min(1).optional(),
        docId: z.string().min(1).optional(),
        blockId: z.string().min(1).optional(),
        maxRevealOrdinal: z.number().int().nonnegative().nullable().optional(),
        asOf: z.string().nullish(),
        scopeFilter: z.string().nullable().optional(),
        includeReviewFlagged: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => runMcpTool(() => executeKvcsGetEvidence(options, args)),
  );

  server.registerTool(
    "kvcs_propose_assertion",
    {
      description:
        "Validate and stage a K-5 grounded assertion proposal against indexed source_chunks without mutating vault.sqlite or disk files directly.",
      inputSchema: {
        scopeId: z.string().min(1).optional(),
        subjectId: z.string().min(1),
        predicate: z.string().min(1),
        objectRef: z.string().min(1),
        docId: z.string().min(1),
        blockId: z.string().min(1),
        charStart: z.number().int().nonnegative(),
        charEnd: z.number().int().positive(),
        quote: z.string().min(1),
        quoteSha256: z.string().min(64).max(64),
        effectiveFrom: z.string().nullable().optional(),
        effectiveTo: z.string().nullable().optional(),
        rationale: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (args) => runMcpTool(() => executeKvcsProposeAssertion(options, args)),
  );

  server.registerTool(
    "vault_read_span",
    {
      description:
        "Read an exact UTF-8 byte-bounded span from an allowed SourceRef file with path traversal, sensitive-pattern, and realpath symlink confinement.",
      inputSchema: {
        sourceRefId: z.string().min(1),
        relativePath: z.string().min(1),
        byteOffset: z.number().int().nonnegative().optional(),
        maxBytes: z.number().int().positive().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => runMcpTool(() => executeVaultReadSpan(options, args)),
  );

  server.registerTool(
    "vault_grep",
    {
      description:
        "Search confined SourceRef files on disk by literal substring or bounded ReDoS-safe regular expression, returning exact line, column, and UTF-8 byte offsets while skipping binaries and files > 4 MiB.",
      inputSchema: {
        vaultPath: z.string().min(1).optional(),
        pattern: z.string().min(1),
        mode: z.enum(["literal", "regex"]).optional(),
        caseSensitive: z.boolean().optional(),
        sourceId: z.string().min(1).optional(),
        maxMatches: z.number().int().positive().max(500).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => runMcpTool(() => executeVaultGrep(options, args)),
  );

  server.registerTool(
    "vault_fuzzy_find",
    {
      description:
        "Fuzzy-find confined SourceRef file paths inside the active Vault using fzf extended matching while enforcing SourceRef ACL scope.",
      inputSchema: {
        query: z.string(),
        sourceId: z.string().min(1).optional(),
        maxResults: z.number().int().positive().max(200).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => runMcpTool(() => executeVaultFuzzyFind(options, args)),
  );

  if (options.enableFileWriteTools === true) {
    server.registerTool(
      "vault_create_note",
      {
        description:
          "Create a note or generic file inside a writable SourceRef while enforcing read-only source guards, context-first fallback, collision prevention, and glob visibility checks.",
        inputSchema: {
          sourceRefId: z.string().min(1).optional(),
          parentDir: z.string().min(1).optional(),
          activePath: z.string().min(1).optional(),
          activeSourceRefId: z.string().min(1).optional(),
          viewKind: z
            .enum(["tree", "clusters", "graph", "file-group"])
            .optional(),
          placement: z.enum(["active-folder", "always-default"]).optional(),
          fileName: z.string().min(1),
          content: z.string().optional(),
          genericFile: z.boolean().optional(),
          autoRenameOnCollision: z.boolean().optional(),
          overwrite: z.boolean().optional(),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      (args) => runMcpTool(() => executeVaultCreateNote(options, args)),
    );
  }

  const workflowTools = createMcpWorkflowToolController({
    manifest: options.manifest,
    vaultDir: options.vaultDir,
    ...(options.env !== undefined ? { env: options.env } : {}),
    acl: options.acl,
    ...(options.enableWorkflowTools !== undefined
      ? { enableWorkflowTools: options.enableWorkflowTools }
      : {}),
    ...(options.workflowRuntime !== undefined
      ? { workflowRuntime: options.workflowRuntime }
      : {}),
    ...(options.workflowRuntimeFactory !== undefined
      ? { workflowRuntimeFactory: options.workflowRuntimeFactory }
      : {}),
    ...(options.onWorkflowApproval !== undefined
      ? { onWorkflowApproval: options.onWorkflowApproval }
      : {}),
    ...(options.workflowCapabilities !== undefined
      ? { workflowCapabilities: options.workflowCapabilities }
      : {}),
    ...(options.workflowBudgetCaps !== undefined
      ? { workflowBudgetCaps: options.workflowBudgetCaps }
      : {}),
    database: options.database,
    ledger: options.ledger,
  });

  if (workflowTools.enabled) {
    server.registerTool(
      "workflow_list",
      {
        description:
          "List validated .kvflow workflows discovered in the active Vault catalog with schema-derived input variables, side-effect flags, and required capabilities. Read-only. Trust boundary: Vault-Confined MCP Tool (workflow.read).",
        inputSchema: {},
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      () => runMcpTool(() => workflowTools.execute("workflow_list", {})),
    );
    server.registerTool(
      "workflow_validate",
      {
        description:
          "Validate a .kvflow workflow by workflowId/workflowPath or inline document, optionally checking run variable inputs. Read-only. Trust boundary: Vault-Confined MCP Tool (workflow.read).",
        inputSchema: {
          workflowId: z.string().min(1).optional(),
          workflowPath: z.string().min(1).optional(),
          document: z.unknown().optional(),
          inputs: z.record(z.string(), z.unknown()).optional(),
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      (args) =>
        runMcpTool(() =>
          workflowTools.execute(
            "workflow_validate",
            args as Record<string, unknown>,
          ),
        ),
    );
    server.registerTool(
      "workflow_run",
      {
        description:
          "Run a .kvflow workflow from the active Vault catalog or inline document with schema-validated variables, ACL-derived capabilities, clamped budgets, and mandatory host approval for side effects (Local MCP cannot self-approve). Poll with workflow_get_run or cancel with workflow_cancel. Trust boundary: Vault-Confined MCP Tool (workflow.execute).",
        inputSchema: {
          workflowId: z.string().min(1).optional(),
          workflowPath: z.string().min(1).optional(),
          document: z.unknown().optional(),
          inputs: z.record(z.string(), z.unknown()).optional(),
          budget: z
            .object({
              maxCostUsd: z.number().nonnegative().optional(),
              maxTokens: z.number().int().nonnegative().optional(),
              maxDurationMs: z.number().int().positive().optional(),
            })
            .strict()
            .optional(),
          wait: z.boolean().optional(),
          waitMs: z.number().int().min(1).max(120_000).optional(),
          useCache: z.boolean().optional(),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      (args) =>
        runMcpTool(() =>
          workflowTools.execute(
            "workflow_run",
            args as Record<string, unknown>,
          ),
        ),
    );
    server.registerTool(
      "workflow_get_run",
      {
        description:
          "Poll a workflow run by runId for status, bounded output/artifacts, cost/tokens, trace summary, and redacted logs. Long-poll with waitMs up to 120000. Trust boundary: Vault-Confined MCP Tool (workflow.read).",
        inputSchema: {
          runId: z.string().min(1),
          logLimit: z.number().int().min(1).max(100).optional(),
          traceLimit: z.number().int().min(1).max(200).optional(),
          waitMs: z.number().int().min(1).max(120_000).optional(),
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      (args) =>
        runMcpTool(() =>
          workflowTools.execute(
            "workflow_get_run",
            args as Record<string, unknown>,
          ),
        ),
    );
    server.registerTool(
      "workflow_cancel",
      {
        description:
          "Cooperatively cancel a running/paused workflow run by runId. Trust boundary: Vault-Confined MCP Tool (workflow.execute).",
        inputSchema: {
          runId: z.string().min(1),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      (args) =>
        runMcpTool(() =>
          workflowTools.execute(
            "workflow_cancel",
            args as Record<string, unknown>,
          ),
        ),
    );
    server.registerTool(
      "workflow_trigger_list",
      {
        description:
          "List persisted durable workflow triggers with kind, state, config, concurrency/rate bounds, next fire time, and listener metadata. Secrets are never returned. Trust boundary: Vault-Confined MCP Tool (workflow.read).",
        inputSchema: {
          workflowId: z.string().min(1).optional(),
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      (args) =>
        runMcpTool(() =>
          workflowTools.execute(
            "workflow_trigger_list",
            args as Record<string, unknown>,
          ),
        ),
    );
    server.registerTool(
      "workflow_trigger_events",
      {
        description:
          "List bounded durable workflow trigger event history with idempotency/run linkage and redacted failure metadata. Trust boundary: Vault-Confined MCP Tool (workflow.read).",
        inputSchema: {
          triggerId: z.string().min(1).optional(),
          limit: z.number().int().min(1).max(200).optional(),
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      (args) =>
        runMcpTool(() =>
          workflowTools.execute(
            "workflow_trigger_events",
            args as Record<string, unknown>,
          ),
        ),
    );
    server.registerTool(
      "workflow_trigger_create",
      {
        description:
          "Create a durable schedule, file-watch, or authenticated webhook trigger for a workflow. Requires explicit host approval; webhook triggers require config.secret and host opt-in policy. Trust boundary: Vault-Confined MCP Tool (workflow.execute).",
        inputSchema: {
          workflowId: z.string().min(1).optional(),
          workflowPath: z.string().min(1).optional(),
          document: z.unknown().optional(),
          kind: z.enum(["schedule", "file-watch", "webhook"]),
          name: z.string().min(1).max(128).optional(),
          config: z.record(z.string(), z.unknown()),
          inputs: z.record(z.string(), z.unknown()).optional(),
          maxConcurrency: z.number().int().min(1).max(16).optional(),
          maxRunsPerMinute: z.number().int().min(1).max(600).optional(),
          enabled: z.boolean().optional(),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      (args) =>
        runMcpTool(() =>
          workflowTools.execute(
            "workflow_trigger_create",
            args as Record<string, unknown>,
          ),
        ),
    );
    for (const [name, action, description] of [
      [
        "workflow_trigger_pause",
        "Pause",
        "Pause a workflow trigger and release its timers, watchers, and listener.",
      ],
      [
        "workflow_trigger_resume",
        "Resume",
        "Resume a paused or errored workflow trigger after re-validating host policy and confinement.",
      ],
      [
        "workflow_trigger_delete",
        "Delete",
        "Delete a workflow trigger and release its timers, watchers, and listener.",
      ],
      [
        "workflow_trigger_cancel_runs",
        "Cancel active runs launched by",
        "Cancel currently active workflow runs launched by the trigger.",
      ],
    ] as const) {
      server.registerTool(
        name,
        {
          description: `${description} Trust boundary: Vault-Confined MCP Tool (workflow.execute).`,
          inputSchema: {
            triggerId: z.string().min(1),
          },
          annotations: {
            readOnlyHint: false,
            destructiveHint: name === "workflow_trigger_delete",
            idempotentHint: name !== "workflow_trigger_cancel_runs",
            openWorldHint: false,
          },
        },
        (args) =>
          runMcpTool(() =>
            workflowTools.execute(name, args as Record<string, unknown>),
          ),
      );
      void action;
    }
    void MCP_WORKFLOW_TOOL_NAMES;
  }

  if (options.enableCanvasTools !== false) {
    for (const descriptor of CANVAS_AGENT_TOOL_DESCRIPTORS) {
      if (
        descriptor.capability === "vault:write" &&
        options.enableCanvasWriteTools === false
      ) {
        continue;
      }
      const isWrite = descriptor.capability === "vault:write";
      server.registerTool(
        descriptor.name,
        {
          description: `${descriptor.description} Trust boundary: Vault-Confined MCP Tool (${descriptor.capability}${isWrite ? "; requires explicit host approval" : ""}).`,
          inputSchema: buildCanvasAgentMcpInputShape(descriptor),
          annotations: {
            readOnlyHint: !isWrite,
            destructiveHint:
              descriptor.name === "canvas_remove_nodes" ||
              descriptor.name === "canvas_remove_edges" ||
              descriptor.name === "canvas_update_node",
            idempotentHint:
              !isWrite ||
              descriptor.name === "canvas_auto_layout" ||
              descriptor.name === "canvas_export" ||
              descriptor.name === "canvas_add_keyframe" ||
              descriptor.name === "canvas_bake_generator",
            openWorldHint: false,
          },
        },
        (args) =>
          runMcpTool(() =>
            executeMcpCanvasAgentTool(
              options,
              descriptor.name,
              args as Record<string, unknown>,
            ),
          ),
      );
    }
  }

  return {
    server,
    async close(): Promise<void> {
      try {
        await workflowTools.close();
      } finally {
        await server.close();
      }
    },
  };
}

/**
 * Connects a Kveria Local `McpServer` over a stdio JSON-RPC `Transport`
 * without importing Node-only stdio modules at bundle top level.
 *
 * @param options Vault, database, ledger, ACL, and optional stream overrides.
 * @returns Active server, transport, `close()`, and `waitUntilClosed()` handle.
 */
export async function startKveriaMcpStdioServer(
  options: KveriaMcpStdioServerOptions,
): Promise<KveriaMcpStdioServerHandle> {
  const mcpHandle = createKveriaMcpServer(options);
  const { server } = mcpHandle;
  const stdinStream = options.stdin ?? process.stdin;
  const stdoutStream = options.stdout ?? process.stdout;
  const transport = new KveriaStdioServerTransport(
    stdinStream,
    stdoutStream,
    options.maxBufferSize,
  );

  let closed = false;
  let resolveClosed: (() => void) | undefined;
  const closedPromise = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  const settleClosed = (): void => {
    stdinStream.off("end", settleClosed);
    stdinStream.off("close", settleClosed);
    resolveClosed?.();
  };

  const prevTransportOnClose = transport.onclose;
  transport.onclose = (): void => {
    prevTransportOnClose?.();
    settleClosed();
  };

  stdinStream.once("end", settleClosed);
  stdinStream.once("close", settleClosed);

  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    try {
      await mcpHandle.close();
    } finally {
      settleClosed();
    }
  };

  try {
    await server.connect(transport);
  } catch (error: unknown) {
    await close();
    throw error;
  }

  return {
    server,
    transport,
    close,
    waitUntilClosed: (): Promise<void> => closedPromise,
  };
}
