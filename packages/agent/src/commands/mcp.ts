import { CommandExecutionError } from "./catalog.ts";
import type {
  CommandDefinition,
  CommandValidationError,
  CoreCommandContext,
  McpClientManagerLike,
  McpCommandResult,
  McpServerAttachmentInputLike,
} from "./types.ts";

function requireMcpClientManager(
  context: CoreCommandContext,
): McpClientManagerLike {
  if (context.mcpClientManager === undefined) {
    throw new CommandExecutionError(
      "No MCP client manager is configured in this command context.",
      "VALIDATION_FAILED",
      "mcpClientManager",
    );
  }
  return context.mcpClientManager;
}

function toStringArray(value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map((item) => String(item));
  }
  if (typeof value === "string") {
    return [value];
  }
  return undefined;
}

function validateMcpAttachArgs(
  args: Readonly<Record<string, unknown>>,
): readonly CommandValidationError[] {
  const errors: CommandValidationError[] = [];
  const transport =
    typeof args.transport === "string" ? args.transport : undefined;
  const hasCommand =
    typeof args.command === "string" && args.command.trim().length > 0;
  const hasUrl = typeof args.url === "string" && args.url.trim().length > 0;
  const hasArgs = Array.isArray(args.arg)
    ? args.arg.length > 0
    : typeof args.arg === "string";
  const hasAllowEnv = Array.isArray(args.envKey)
    ? args.envKey.length > 0
    : typeof args.envKey === "string";
  const hasProtocol = typeof args.protocol === "string";

  if (hasCommand && hasUrl) {
    errors.push({
      field: "url",
      code: "CONFLICTING_ARGUMENTS",
      message: "Specify either --command (stdio) or --url (remote), not both.",
    });
  }

  if (!hasCommand && !hasUrl) {
    errors.push({
      field: transport === "remote" ? "url" : "command",
      code: "MISSING_REQUIRED",
      message:
        "Provide --command <executable> for stdio or --url <endpoint> for remote MCP servers.",
    });
  }

  if (transport === "stdio") {
    if (!hasCommand) {
      errors.push({
        field: "command",
        code: "MISSING_REQUIRED",
        message: "Transport 'stdio' requires --command <executable>.",
      });
    }
    if (hasUrl || hasProtocol) {
      errors.push({
        field: hasUrl ? "url" : "protocol",
        code: "CONFLICTING_ARGUMENTS",
        message: "Transport 'stdio' does not accept --url or --protocol.",
      });
    }
  } else if (transport === "remote") {
    if (!hasUrl) {
      errors.push({
        field: "url",
        code: "MISSING_REQUIRED",
        message: "Transport 'remote' requires --url <endpoint>.",
      });
    }
    if (hasCommand || hasArgs || hasAllowEnv) {
      errors.push({
        field: hasCommand ? "command" : hasArgs ? "arg" : "envKey",
        code: "CONFLICTING_ARGUMENTS",
        message:
          "Transport 'remote' does not accept --command, --arg, or --allow-env.",
      });
    }
  } else {
    if (hasCommand && hasProtocol) {
      errors.push({
        field: "protocol",
        code: "CONFLICTING_ARGUMENTS",
        message: "Flag --protocol is only valid for remote MCP servers.",
      });
    }
    if (hasUrl && (hasArgs || hasAllowEnv)) {
      errors.push({
        field: hasArgs ? "arg" : "envKey",
        code: "CONFLICTING_ARGUMENTS",
        message:
          "Flags --arg and --allow-env are only valid for stdio servers.",
      });
    }
  }

  return errors;
}

/**
 * Creates the schema-validated `/mcp` slash command definition supporting
 * `list`, `attach`, `detach`, `tools`, and `status` over a capability-gated
 * `McpClientManagerLike` instance.
 *
 * @returns `CommandDefinition` for `/mcp`.
 */
export function createMcpCommandDefinition(): CommandDefinition<
  CoreCommandContext,
  McpCommandResult
> {
  return {
    name: "mcp",
    description:
      "Manage capability-gated external MCP client servers and inspect discovered tools.",
    category: "extensions",
    surfaces: ["chat", "palette", "cli"],
    mutatesDiskFiles: false,
    defaultSubcommand: "list",
    usage: "/mcp <list|attach|detach|tools|status> [options]",
    examples: [
      "/mcp list",
      '/mcp attach docs-mcp --command kveria-docs-mcp --arg "--read-only"',
      "/mcp attach remote-kb --url https://mcp.example.com/sse --protocol sse",
      "/mcp tools docs-mcp --refresh",
      "/mcp status",
      "/mcp detach docs-mcp",
    ],
    subcommands: [
      {
        name: "list",
        description: "List attached external MCP servers and tool counts.",
        args: [],
        handler(_args, context) {
          const manager = requireMcpClientManager(context);
          const servers = manager.listServers();
          return {
            command: "mcp",
            action: "list",
            mutatesDiskFiles: false,
            servers,
            summary:
              servers.length === 0
                ? "No external MCP servers are currently attached."
                : `Attached ${servers.length} MCP server(s): ${servers.map((s) => `${s.id} (${s.transportType}, ${s.tools.length} tool(s))`).join(", ")}.`,
          };
        },
      },
      {
        name: "attach",
        description:
          "Attach a capability-gated stdio or remote HTTP/SSE MCP server.",
        args: [
          {
            name: "id",
            type: "string",
            description: "Unique server identifier (e.g. 'docs-mcp').",
            required: true,
            positionalIndex: 0,
            flag: "id",
            placeholder: "server-id",
          },
          {
            name: "displayName",
            type: "string",
            description: "Optional human-readable display name.",
            flag: "name",
            shortFlag: "n",
          },
          {
            name: "transport",
            type: "enum",
            description:
              "Transport type ('stdio' or 'remote'; inferred from --command or --url when omitted).",
            flag: "transport",
            shortFlag: "t",
            values: ["stdio", "remote"],
          },
          {
            name: "command",
            type: "string",
            description:
              "Executable command name or path for stdio MCP servers.",
            flag: "command",
            shortFlag: "c",
            placeholder: "executable",
          },
          {
            name: "arg",
            type: "string",
            description: "CLI argument passed to stdio server (repeatable).",
            flag: "arg",
            shortFlag: "a",
            multiple: true,
          },
          {
            name: "envKey",
            type: "string",
            description:
              "Explicitly allowlisted environment variable key passed to stdio server (repeatable).",
            flag: "allow-env",
            multiple: true,
          },
          {
            name: "url",
            type: "string",
            description: "HTTP(S) / SSE endpoint URL for remote MCP servers.",
            flag: "url",
            shortFlag: "u",
            placeholder: "https://host/mcp",
          },
          {
            name: "protocol",
            type: "enum",
            description: "Remote MCP transport protocol.",
            flag: "protocol",
            shortFlag: "p",
            values: ["streamable-http", "sse"],
          },
          {
            name: "replace",
            type: "boolean",
            description:
              "Replace an existing attached server sharing the same ID.",
            flag: "replace",
            defaultValue: false,
          },
        ],
        validateArgs: validateMcpAttachArgs,
        async handler(args, context) {
          const manager = requireMcpClientManager(context);
          const id = String(args.id);
          const displayName =
            typeof args.displayName === "string" ? args.displayName : undefined;
          const replace = args.replace === true;

          let attachment: McpServerAttachmentInputLike;
          if (
            typeof args.command === "string" &&
            args.command.trim().length > 0
          ) {
            attachment = {
              id,
              ...(displayName !== undefined ? { displayName } : {}),
              transport: {
                type: "stdio",
                command: args.command,
                args: toStringArray(args.arg),
                allowedEnvKeys: toStringArray(args.envKey),
              },
              replace,
            };
          } else {
            attachment = {
              id,
              ...(displayName !== undefined ? { displayName } : {}),
              transport: {
                type: "remote",
                url: String(args.url),
                protocol: args.protocol === "sse" ? "sse" : "streamable-http",
              },
              replace,
            };
          }

          try {
            const server = await manager.attach(attachment);
            return {
              command: "mcp",
              action: "attach",
              mutatesDiskFiles: false,
              server,
              summary: `Attached MCP server '${server.id}' (${server.transportType}) with ${server.tools.length} discovered tool(s).`,
            };
          } catch (error: unknown) {
            throw new CommandExecutionError(
              error instanceof Error ? error.message : String(error),
              "VALIDATION_FAILED",
              "attach",
            );
          }
        },
      },
      {
        name: "detach",
        description: "Detach and close an attached MCP server by ID.",
        args: [
          {
            name: "id",
            type: "string",
            description: "Attached MCP server ID to detach.",
            required: true,
            positionalIndex: 0,
            flag: "id",
            placeholder: "server-id",
          },
        ],
        async handler(args, context) {
          const manager = requireMcpClientManager(context);
          const id = String(args.id);
          try {
            const outcome = await manager.detach(id);
            return {
              command: "mcp",
              action: "detach",
              mutatesDiskFiles: false,
              detachedId: outcome.id,
              removedToolCount: outcome.removedToolCount,
              summary: `Detached MCP server '${outcome.id}' (removed ${outcome.removedToolCount} tool(s)).`,
            };
          } catch (error: unknown) {
            throw new CommandExecutionError(
              error instanceof Error ? error.message : String(error),
              "VALIDATION_FAILED",
              "id",
            );
          }
        },
      },
      {
        name: "tools",
        description:
          "List discovered tools across all attached MCP servers or one server ID.",
        args: [
          {
            name: "id",
            type: "string",
            description: "Optional server ID filter.",
            positionalIndex: 0,
            flag: "id",
            placeholder: "server-id",
          },
          {
            name: "refresh",
            type: "boolean",
            description: "Query attached servers for a fresh tools/list.",
            flag: "refresh",
            shortFlag: "r",
            defaultValue: false,
          },
        ],
        async handler(args, context) {
          const manager = requireMcpClientManager(context);
          const serverId = typeof args.id === "string" ? args.id : undefined;
          const refresh = args.refresh === true;
          try {
            const tools = await manager.listTools({ serverId, refresh });
            return {
              command: "mcp",
              action: "tools",
              mutatesDiskFiles: false,
              tools,
              summary:
                tools.length === 0
                  ? serverId !== undefined
                    ? `No tools discovered on MCP server '${serverId}'.`
                    : "No MCP tools discovered across attached servers."
                  : `Discovered ${tools.length} MCP tool(s): ${tools.map((t) => t.qualifiedName).join(", ")}.`,
            };
          } catch (error: unknown) {
            throw new CommandExecutionError(
              error instanceof Error ? error.message : String(error),
              "VALIDATION_FAILED",
              "id",
            );
          }
        },
      },
      {
        name: "status",
        description:
          "Inspect MCP client manager connection health, Air-Gapped status, and tool totals.",
        args: [
          {
            name: "id",
            type: "string",
            description: "Optional server ID to inspect.",
            positionalIndex: 0,
            flag: "id",
            placeholder: "server-id",
          },
        ],
        handler(args, context) {
          const manager = requireMcpClientManager(context);
          const serverId = typeof args.id === "string" ? args.id : undefined;
          try {
            const status = manager.getStatus(serverId);
            return {
              command: "mcp",
              action: "status",
              mutatesDiskFiles: false,
              status,
              summary: `MCP status: ${status.attachedCount} server(s), ${status.totalToolCount} tool(s), globalEnabled=${status.globalPluginsEnabled}, airGapped=${status.airGappedIntranetOnly}.`,
            };
          } catch (error: unknown) {
            throw new CommandExecutionError(
              error instanceof Error ? error.message : String(error),
              "VALIDATION_FAILED",
              "id",
            );
          }
        },
      },
    ],
  };
}
