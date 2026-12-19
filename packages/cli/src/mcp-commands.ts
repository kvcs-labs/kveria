import { existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  computeManifestSha256,
  resolveVaultStoragePaths,
  type EnvMap,
  type VaultManifest,
} from "@kveria/core";
import { CANVAS_AGENT_TOOL_NAMES } from "@kveria/canvas/core";
import { MCP_WORKFLOW_TOOL_NAMES } from "@kveria/mcp";
import {
  MAX_MCP_SPAN_BYTES,
  startKveriaMcpStdioServer,
  type KveriaMcpStdioServerHandle,
  type KveriaMcpVaultAcl,
} from "@kveria/mcp";
import {
  openKvcsVaultLedger,
  openVaultDatabase,
  type KvcsVaultLedger,
  type VaultDatabase,
} from "@kveria/storage";
import { readFlagValue } from "./flag-utils.ts";
import type { CliExecutionResult } from "./types.ts";
import {
  closeVaultHandles,
  isValidCalendarDate,
  loadValidatedVaultManifest,
  resolveVaultManifestPath,
} from "./vault-commands.ts";

const NON_NEGATIVE_INT_PATTERN = /^(?:0|[1-9]\d*)$/;

const MCP_SERVE_USAGE =
  "Usage: kveria mcp serve --vault <vault> [--horizon <int>] [--as-of <YYYY-MM-DD>] [--read-only] [--source-id <id>] [--check] [--json]";

const MCP_USAGE = [
  "Usage:",
  `  ${MCP_SERVE_USAGE.replace("Usage: ", "")}`,
].join("\n");

/** JSON readiness report emitted by `kveria mcp serve --check --json`. */
export interface McpServeCheckJsonReport {
  /** Always `true` when readiness checks pass. */
  readonly ok: true;
  /** Action identifier (`"mcp-serve-check"`). */
  readonly action: "mcp-serve-check";
  /** Validated Vault identifier. */
  readonly vaultId: string;
  /** Resolved absolute Vault manifest path. */
  readonly manifestPath: string;
  /** Resolved absolute Vault SQLite database path. */
  readonly databaseFile: string;
  /** Whether write proposals (`kvcs_propose_assertion`) are disabled. */
  readonly readOnly: boolean;
  /** Whether `kvcs_propose_assertion` is permitted by the ACL. */
  readonly allowProposals: boolean;
  /** Effective `maxRevealOrdinal` horizon ceiling enforced on all reads. */
  readonly maxRevealOrdinal: number | null;
  /** Effective `YYYY-MM-DD` date ceiling enforced on all reads. */
  readonly asOf: string | null;
  /** SourceRef IDs accessible in this MCP session. */
  readonly allowedSourceRefIds: readonly string[];
  /** Current KVCS head commit sequence number replayed from SQLite. */
  readonly headCommitSeq: number;
  /** Registered MCP tool names exposed on the server. */
  readonly tools: readonly string[];
}

function formatMcpError(
  code: string,
  message: string,
  asJson: boolean,
  usage?: string,
): CliExecutionResult {
  if (asJson) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `${JSON.stringify({ ok: false, action: "mcp-serve", error: { code, message } }, null, 2)}\n`,
    };
  }
  const stderr =
    usage !== undefined ? `${message}\n${usage}\n` : `${message}\n`;
  return { exitCode: 1, stdout: "", stderr };
}

function formatMcpCheckHumanReport(report: McpServeCheckJsonReport): string {
  const lines: string[] = [
    `MCP Server Ready: ${report.vaultId}`,
    `  Manifest: ${report.manifestPath}`,
    `  Database: ${report.databaseFile}`,
    `  Mode: ${report.readOnly ? "read-only" : "proposals-enabled"}`,
    `  Horizon: ${report.maxRevealOrdinal === null ? "unbounded" : String(report.maxRevealOrdinal)} | As-Of: ${report.asOf ?? "latest"}`,
    `  Sources: ${report.allowedSourceRefIds.join(", ")}`,
    `  KVCS Head Commit Seq: ${report.headCommitSeq}`,
    `  Tools: ${report.tools.join(", ")}`,
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * Executes `kveria mcp serve --vault <vault> [--horizon <int>] [--as-of <YYYY-MM-DD>] [--read-only] [--source-id <id>] [--check] [--json]`.
 * Fails closed when the Vault manifest or `vault.sqlite` ledger is missing
 * (never auto-creating uninitialized databases), enforces horizon and SourceRef
 * ACLs, and connects the Kveria Local MCP Server over stdio when `--check` is
 * not set.
 *
 * @param args CLI arguments following `mcp serve`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit code alongside captured `stdout` and `stderr`.
 */
export async function runMcpServeCommand(
  args: readonly string[],
  env: EnvMap = process.env,
): Promise<CliExecutionResult> {
  const asJson = args.includes("--json");
  let vaultArg: string | undefined;
  let requestedHorizon: number | undefined;
  let asOf: string | undefined;
  let readOnly = false;
  let checkOnly = false;
  const sourceIdFilters: string[] = [];

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--help" || arg === "-h") {
        return { exitCode: 0, stdout: `${MCP_SERVE_USAGE}\n`, stderr: "" };
      }
      if (arg === "--json") {
        continue;
      }
      if (arg === "--read-only") {
        readOnly = true;
        continue;
      }
      if (arg === "--check") {
        checkOnly = true;
        continue;
      }
      if (arg === "--vault" || arg.startsWith("--vault=")) {
        const parsed = readFlagValue(args, i, "--vault");
        i = parsed.nextIndex;
        if (parsed.value.trim().length === 0) {
          return formatMcpError(
            "INVALID_ARGUMENT",
            "Flag --vault requires a non-empty vault identifier or path.",
            asJson,
            MCP_SERVE_USAGE,
          );
        }
        vaultArg = parsed.value;
        continue;
      }
      if (arg === "--horizon" || arg.startsWith("--horizon=")) {
        const parsed = readFlagValue(args, i, "--horizon");
        i = parsed.nextIndex;
        if (!NON_NEGATIVE_INT_PATTERN.test(parsed.value)) {
          return formatMcpError(
            "INVALID_ARGUMENT",
            `Invalid --horizon "${parsed.value}". Expected a non-negative integer.`,
            asJson,
            MCP_SERVE_USAGE,
          );
        }
        requestedHorizon = Number(parsed.value);
        continue;
      }
      if (arg === "--as-of" || arg.startsWith("--as-of=")) {
        const parsed = readFlagValue(args, i, "--as-of");
        i = parsed.nextIndex;
        if (!isValidCalendarDate(parsed.value)) {
          return formatMcpError(
            "INVALID_ARGUMENT",
            `Invalid --as-of date "${parsed.value}". Expected YYYY-MM-DD.`,
            asJson,
            MCP_SERVE_USAGE,
          );
        }
        asOf = parsed.value;
        continue;
      }
      if (arg === "--source-id" || arg.startsWith("--source-id=")) {
        const parsed = readFlagValue(args, i, "--source-id");
        i = parsed.nextIndex;
        const cleanId = parsed.value.trim();
        if (cleanId.length === 0) {
          return formatMcpError(
            "INVALID_ARGUMENT",
            "Flag --source-id requires a non-empty SourceRef identifier.",
            asJson,
            MCP_SERVE_USAGE,
          );
        }
        if (!sourceIdFilters.includes(cleanId)) {
          sourceIdFilters.push(cleanId);
        }
        continue;
      }
      if (arg.startsWith("-")) {
        return formatMcpError(
          "INVALID_ARGUMENT",
          `Unknown option: ${arg}`,
          asJson,
          MCP_SERVE_USAGE,
        );
      }
      return formatMcpError(
        "INVALID_ARGUMENT",
        `Unexpected argument: ${arg}`,
        asJson,
        MCP_SERVE_USAGE,
      );
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatMcpError("INVALID_ARGUMENT", message, asJson, MCP_SERVE_USAGE);
  }

  if (vaultArg === undefined) {
    return formatMcpError(
      "INVALID_ARGUMENT",
      "Missing required --vault <vault> flag.",
      asJson,
      MCP_SERVE_USAGE,
    );
  }

  let manifestPath: string;
  let manifest: VaultManifest;
  let manifestSha256: string;
  try {
    manifestPath = resolveVaultManifestPath(vaultArg, env);
    manifest = loadValidatedVaultManifest(vaultArg, env);
    manifestSha256 = computeManifestSha256(readFileSync(manifestPath, "utf8"));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatMcpError("MANIFEST_INVALID", message, asJson);
  }

  const declaredSourceIds = new Set(manifest.sources.map((src) => src.id));
  for (const sourceId of sourceIdFilters) {
    if (!declaredSourceIds.has(sourceId)) {
      return formatMcpError(
        "SCOPE_FORBIDDEN",
        `SourceRef "${sourceId}" is not declared in Vault "${manifest.id}".`,
        asJson,
      );
    }
  }

  const storagePaths = resolveVaultStoragePaths(manifest.id, env);
  if (!existsSync(storagePaths.databaseFile)) {
    return formatMcpError(
      "VAULT_NOT_INITIALIZED",
      `Vault database not found for "${manifest.id}" at ${storagePaths.databaseFile}. Run 'kveria vault reconcile ${manifest.id}' first.`,
      asJson,
    );
  }

  const effectiveHorizon =
    requestedHorizon !== undefined && manifest.kvcsCommitHorizon !== undefined
      ? Math.min(requestedHorizon, manifest.kvcsCommitHorizon)
      : (requestedHorizon ?? manifest.kvcsCommitHorizon ?? null);

  const allowedSourceRefIds =
    sourceIdFilters.length > 0 ? sourceIdFilters : undefined;

  const acl: KveriaMcpVaultAcl = {
    vaultId: manifest.id,
    allowedVaultIds: [manifest.id],
    manifestSha256,
    manifestDeclared: readOnly ? ["vault:read"] : ["vault:read", "vault:write"],
    manifestHashVerified: true,
    globalPluginsEnabled: true,
    profileGrants: {
      "vault:read": "allow",
      "vault:write": readOnly ? "deny" : "allow",
    },
    ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
    maxRevealOrdinal: effectiveHorizon,
    asOf: asOf ?? null,
    maxSpanBytes: MAX_MCP_SPAN_BYTES,
    allowProposals: !readOnly,
    clientId: "kveria-mcp-cli",
  };

  let database: VaultDatabase | undefined;
  let ledger: KvcsVaultLedger | undefined;
  let mcpHandle: KveriaMcpStdioServerHandle | undefined;

  try {
    database = await openVaultDatabase({
      filename: storagePaths.databaseFile,
      readonly: true,
    });
    ledger = await openKvcsVaultLedger({
      repoId: manifest.id,
      database,
    });

    if (checkOnly) {
      const report: McpServeCheckJsonReport = {
        ok: true,
        action: "mcp-serve-check",
        vaultId: manifest.id,
        manifestPath,
        databaseFile: storagePaths.databaseFile,
        readOnly,
        allowProposals: !readOnly,
        maxRevealOrdinal: effectiveHorizon,
        asOf: asOf ?? null,
        allowedSourceRefIds:
          allowedSourceRefIds ?? manifest.sources.map((src) => src.id),
        headCommitSeq: ledger.getHeadCommitSeq(),
        tools: [
          "kvcs_query_closure",
          "kvcs_get_evidence",
          "kvcs_propose_assertion",
          "vault_read_span",
          "vault_grep",
          "vault_fuzzy_find",
          ...CANVAS_AGENT_TOOL_NAMES,
          ...MCP_WORKFLOW_TOOL_NAMES,
        ],
      };
      const stdout = asJson
        ? `${JSON.stringify(report, null, 2)}\n`
        : formatMcpCheckHumanReport(report);
      return { exitCode: 0, stdout, stderr: "" };
    }

    mcpHandle = await startKveriaMcpStdioServer({
      manifest,
      vaultDir: dirname(manifestPath),
      database,
      ledger,
      acl,
      env,
    });

    const onSignal = (): void => {
      void mcpHandle?.close();
    };
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);

    try {
      await mcpHandle.waitUntilClosed();
    } finally {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
    }

    return { exitCode: 0, stdout: "", stderr: "" };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatMcpError(
      "MCP_SERVER_ERROR",
      `MCP server failed: ${message}`,
      asJson,
    );
  } finally {
    if (mcpHandle !== undefined) {
      try {
        await mcpHandle.close();
      } catch {
        // Proceed to close Vault handles even if transport close errors.
      }
    }
    closeVaultHandles(ledger, database);
  }
}

/**
 * Dispatches `kveria mcp <subcommand>` (`serve`).
 *
 * @param args CLI arguments following `mcp`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit code alongside captured `stdout` and `stderr`.
 */
export async function runMcpCommand(
  args: readonly string[],
  env: EnvMap = process.env,
): Promise<CliExecutionResult> {
  const subcommand = args[0];
  if (subcommand === "--help" || subcommand === "-h") {
    return { exitCode: 0, stdout: `${MCP_USAGE}\n`, stderr: "" };
  }
  if (subcommand === "serve") {
    return runMcpServeCommand(args.slice(1), env);
  }
  return {
    exitCode: 1,
    stdout: "",
    stderr: [
      `Unknown mcp subcommand: ${subcommand ?? "(missing)"}`,
      MCP_USAGE,
      "",
    ].join("\n"),
  };
}
