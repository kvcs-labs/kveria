import { existsSync } from "node:fs";
import {
  DEFAULT_KEYBINDINGS,
  KVERIA_CORE_VERSION,
  SUPPORTED_LOCALES,
  computeManifestSha256,
  detectKeybindingConflicts,
  isZeroConfigFirstLaunch,
  resolveKveriaPaths,
  type EnvMap,
} from "@kveria/core";
import type { CliExecutionResult } from "./types.ts";
import { type CliAgentHooks } from "./agent-helpers.ts";
import { runAskCommand } from "./ask-command.ts";
import { runChatCommand } from "./chat-command.ts";
import { runVaultExtractCommand } from "./extract-command.ts";
import { runMcpCommand } from "./mcp-commands.ts";
import { runPluginCommand } from "./plugin-commands.ts";
import {
  runQueryCommand,
  runVaultCreateCommand,
  runVaultCreateNoteCommand,
  runVaultDoctorCommand,
  runVaultExportCommand,
  runVaultGrepCommand,
  runVaultReconcileCommand,
} from "./vault-commands.ts";
import { runVaultMountsCommand } from "./vault-mount-commands.ts";
import { runWorkflowCommand } from "./workflow-commands.ts";

export type { CliExecutionResult } from "./types.ts";
export {
  type CliAgentHooks,
  type CliCitationSummary,
} from "./agent-helpers.ts";
export { runAskCommand, type AskCliJsonReport } from "./ask-command.ts";
export { runChatCommand } from "./chat-command.ts";
export {
  runVaultExtractCommand,
  type VaultExtractCliDryRunReport,
  type VaultExtractCliErrorReport,
  type VaultExtractCliRunReport,
} from "./extract-command.ts";
export {
  runMcpCommand,
  runMcpServeCommand,
  type McpServeCheckJsonReport,
} from "./mcp-commands.ts";
export {
  runPluginCommand,
  runPluginInstallCommand,
  runPluginPackCommand,
  runPluginVerifyCommand,
  type PluginCliAction,
  type PluginCliErrorReport,
  type PluginInstallJsonReport,
  type PluginPackJsonReport,
  type PluginVerifyEntrySummary,
  type PluginVerifyJsonReport,
} from "./plugin-commands.ts";
export {
  loadValidatedVaultManifest,
  loadValidatedVaultManifestWithPath,
  parseJsonc,
  resolveSourceRootUri,
  resolveVaultManifestPath,
  runQueryCommand,
  runVaultCreateCommand,
  runVaultCreateNoteCommand,
  runVaultDoctorCommand,
  runVaultExportCommand,
  runVaultGrepCommand,
  runVaultReconcileCommand,
  type LoadedVaultManifestContext,
  type VaultDoctorWarning,
} from "./vault-commands.ts";
export { runVaultMountsCommand } from "./vault-mount-commands.ts";
export { runWorkflowCommand } from "./workflow-commands.ts";

const HELP_TEXT = [
  "kveria - Kveria Knowledge Workbench CLI (v0.1.0)",
  "",
  "Usage:",
  "  kveria --help                  Show CLI usage",
  "  kveria --version               Print package version",
  "  kveria paths --json            Print XDG-resolved directory paths",
  "  kveria doctor --json           Inspect zero-config state and locale readiness",
  "  kveria doctor --vault <vault> [--since <commitId>] [--json]",
  "                                 Audit Vault SQLite integrity and KVCS kernel ledger",
  "  kveria vault create <name> [--id <vaultId>] [--placement <active-folder|always-default>] [--json]",
  "                                 Create a Vault with Managed Vault Home ./notes defaultTarget",
  "  kveria vault create-note <vault> <fileName> [--source-id <id>] [--parent-dir <dir>] [--content <text>] [--generic] [--auto-rename] [--json]",
  "                                 Create a note or generic file using Vault target & access policy",
  "  kveria vault export <vault> --publication [--output <dir>] [--source-id <id>] [--dry-run] [--overwrite] [--no-manifest] [--audit] [--json]",
  "                                 Export Vault sources with strict K-9 machine-private exclusion",
  "  kveria vault reconcile <vault> [--dry-run] [--confirm-missing] [--json]",
  "                                 Reconcile Vault sources against SQLite & KVCS ledger",
  "  kveria vault extract <vault> [--dry-run] [--yes] [--source-id <id>] [--parent-dir <dir>] [--group <id|name>] [--doc-id <id>] [--provider <id>] [--model <id>] [--base-url <url>] [--air-gapped] [--max-budget-usd <usd>] [--json]",
  "                                 Plan or run upfront-costed L1 semantic extraction for a scoped Vault subset",
  '  kveria vault grep <vault> "<pattern>" [--regex] [--case-sensitive] [--source-id <id>] [--max <n>] [--json]',
  "                                 Search confined Vault source files by literal text or bounded regex",
  "  kveria vault mounts <vault> [--json]",
  "                                 Inspect local SourceRef mount resolution states",
  "  kveria vault mounts set <vault> --source <id> (--path <dir> | --offline | --clear) [--update-manifest] [--json]",
  "                                 Manage non-synced local mount overrides in vault-mounts.json",
  '  kveria query <vault> "<question>" [--as-of <YYYY-MM-DD>] [--horizon <int>] [--max-cards <int>] [--json]',
  "                                 Query grounded KVCS QCCE evidence and FTS5 chunks",
  '  kveria ask <vault> "<prompt>" [--session <id>] [--runtime <builtin|acp>] [--adapter <id>] [--provider <id>] [--model <id>] [--base-url <url>] [--air-gapped] [--approve-writes] [--yes] [--show-reasoning] [--json]',
  "                                 Run a grounded one-shot agent turn or slash command over a Vault",
  "  kveria chat [<vault>] [--vault <vault>] [--session <id>] [--runtime <builtin|acp>] [--adapter <id>] [--provider <id>] [--model <id>] [--base-url <url>] [--air-gapped] [--approve-writes] [--yes] [--show-reasoning]",
  "                                 Start an interactive or piped Kveria agent REPL sharing harness.sqlite",
  "  kveria mcp serve --vault <vault> [--horizon <int>] [--as-of <YYYY-MM-DD>] [--read-only] [--source-id <id>] [--check] [--json]",
  "                                 Serve the scoped Kveria Local MCP Server over stdio",
  "  kveria workflow list <vault> [--json]",
  "                                 List validated .kvflow workflows in the active Vault catalog",
  "  kveria workflow validate <vault> <workflowId|path> [--inputs <json>] [--document <file>] [--json]",
  "                                 Validate a .kvflow workflow and optional input variables",
  "  kveria workflow run <vault> <workflowId|path> [--inputs <json>] [--budget-cost <usd>] [--budget-tokens <n>] [--budget-duration-ms <n>] [--wait|--no-wait] [--stream] [--timeout-ms <n>] [--approve-writes] [--json]",
  "                                 Run a workflow with budget caps, approvals, and structured output",
  "  kveria workflow status <vault> <runId> [--json]",
  "                                 Inspect a workflow run trace, logs, artifacts, and cost/tokens",
  "  kveria workflow cancel <vault> <runId> [--json]",
  "                                 Cancel a running or paused workflow run",
  "  kveria plugin pack [dir] [-o|--output <file.kvpkg>] [--json]",
  "                                 Validate manifest, generate CHECKSUMS.sha256, and pack .kvpkg",
  "  kveria plugin verify <file.kvpkg> [--expected-sha256 <hex>] [--json]",
  "                                 Verify .kvpkg magic bytes, Tar-Slip/symlinks, size, and SHA-256",
  "  kveria plugin install <file.kvpkg> [--plugins-dir <dir>] [--force] [--expected-sha256 <hex>] [--json]",
  "                                 Verify and atomically install a .kvpkg plugin offline",
  "  kveria keymap-check            Verify default keybindings have zero conflicts",
  "  kveria manifest-hash <payload> Print SHA-256 hex digest of a manifest string",
].join("\n");

function hasDoctorVaultFlags(args: readonly string[]): boolean {
  return args.some(
    (arg) =>
      arg === "--vault" ||
      arg.startsWith("--vault=") ||
      arg === "--since" ||
      arg.startsWith("--since="),
  );
}

/**
 * Executes synchronous Kveria CLI commands in a pure, testable manner without
 * forcing process exit.
 *
 * @param argv CLI arguments excluding `bun` and script name.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit code alongside captured `stdout` and `stderr`.
 */
export function runCli(
  argv: readonly string[],
  env: EnvMap = process.env,
): CliExecutionResult {
  const command = argv[0];
  if (command === undefined || command === "--help" || command === "-h") {
    return { exitCode: 0, stdout: `${HELP_TEXT}\n`, stderr: "" };
  }

  if (command === "--version" || command === "-v") {
    return { exitCode: 0, stdout: `${KVERIA_CORE_VERSION}\n`, stderr: "" };
  }

  if (command === "paths") {
    const paths = resolveKveriaPaths(env);
    const asJson = argv.includes("--json");
    const output = asJson
      ? `${JSON.stringify(paths, null, 2)}\n`
      : `${Object.entries(paths)
          .map(([key, value]) => `${key}=${value}`)
          .join("\n")}\n`;
    return { exitCode: 0, stdout: output, stderr: "" };
  }

  if (command === "doctor") {
    if (hasDoctorVaultFlags(argv.slice(1))) {
      return {
        exitCode: 1,
        stdout: "",
        stderr:
          "The 'doctor --vault' command is asynchronous; use runCliAsync or the kveria CLI binary.\n",
      };
    }
    const paths = resolveKveriaPaths(env);
    const report = {
      version: KVERIA_CORE_VERSION,
      zeroConfigFirstLaunch: isZeroConfigFirstLaunch(existsSync, env),
      supportedLocales: SUPPORTED_LOCALES,
      paths,
    };
    return {
      exitCode: 0,
      stdout: `${JSON.stringify(report, null, 2)}\n`,
      stderr: "",
    };
  }

  if (command === "keymap-check") {
    const conflicts = detectKeybindingConflicts(DEFAULT_KEYBINDINGS);
    if (conflicts.length > 0) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: `Keymap conflicts detected: ${JSON.stringify(conflicts)}\n`,
      };
    }
    return {
      exitCode: 0,
      stdout: `OK: ${DEFAULT_KEYBINDINGS.length} default keybindings verified (0 conflicts).\n`,
      stderr: "",
    };
  }

  if (command === "manifest-hash") {
    const payload = argv.slice(1).join(" ");
    if (payload.length === 0) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Usage: kveria manifest-hash <payload>\n",
      };
    }
    return {
      exitCode: 0,
      stdout: `${computeManifestSha256(payload)}\n`,
      stderr: "",
    };
  }

  if (
    command === "vault" ||
    command === "query" ||
    command === "plugin" ||
    command === "mcp" ||
    command === "workflow" ||
    command === "ask" ||
    command === "chat"
  ) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `The '${command}' command is asynchronous; use runCliAsync or the kveria CLI binary.\n`,
    };
  }

  return {
    exitCode: 1,
    stdout: "",
    stderr: `Unknown command: ${command}\nRun 'kveria --help' for usage.\n`,
  };
}

/**
 * Executes all Kveria CLI commands, supporting both synchronous utilities and
 * asynchronous Vault/KVCS, MCP, and plugin commands (`vault reconcile`,
 * `vault grep`, `query`, `doctor --vault`, `mcp serve`,
 * `plugin pack|verify|install`).
 *
 * @param argv CLI arguments excluding `bun` and script name.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param cwd Working directory used to resolve relative CLI paths (defaults to `process.cwd()`).
 * @param hooks Optional injectable I/O, network, and ACP runtime hooks for embedding or tests.
 * @returns Exit code alongside captured `stdout` and `stderr`.
 */
export async function runCliAsync(
  argv: readonly string[],
  env: EnvMap = process.env,
  cwd: string = process.cwd(),
  hooks?: CliAgentHooks,
): Promise<CliExecutionResult> {
  const command = argv[0];

  if (command === "ask") {
    return runAskCommand(argv.slice(1), env, cwd, hooks);
  }

  if (command === "chat") {
    return runChatCommand(argv.slice(1), env, cwd, hooks);
  }

  if (command === "mcp") {
    return runMcpCommand(argv.slice(1), env);
  }

  if (command === "plugin") {
    return runPluginCommand(argv.slice(1), env, cwd);
  }

  if (command === "workflow") {
    return runWorkflowCommand(argv.slice(1), env, cwd, hooks);
  }

  if (command === "vault") {
    const subcommand = argv[1];
    if (subcommand === "create") {
      return runVaultCreateCommand(argv.slice(2), env);
    }
    if (subcommand === "create-note") {
      return runVaultCreateNoteCommand(argv.slice(2), env);
    }
    if (subcommand === "export") {
      return runVaultExportCommand(argv.slice(2), env, cwd);
    }
    if (subcommand === "reconcile") {
      return runVaultReconcileCommand(argv.slice(2), env);
    }
    if (subcommand === "extract") {
      return runVaultExtractCommand(argv.slice(2), env, cwd, hooks);
    }
    if (subcommand === "grep") {
      return runVaultGrepCommand(argv.slice(2), env);
    }
    if (subcommand === "mounts") {
      return runVaultMountsCommand(argv.slice(2), env, cwd);
    }
    return {
      exitCode: 1,
      stdout: "",
      stderr: [
        `Unknown vault subcommand: ${subcommand ?? "(missing)"}`,
        "Usage: kveria vault create <name> [--id <vaultId>] [--placement <active-folder|always-default>] [--json]",
        "       kveria vault create-note <vault> <fileName> [--source-id <id>] [--parent-dir <dir>] [--content <text>] [--generic] [--auto-rename] [--json]",
        "       kveria vault export <vault> --publication [--output <dir>] [--source-id <id>] [--dry-run] [--overwrite] [--no-manifest] [--audit] [--json]",
        "       kveria vault reconcile <vault> [--dry-run] [--confirm-missing] [--json]",
        "       kveria vault extract <vault> [--dry-run] [--yes] [--source-id <id>] [--parent-dir <dir>] [--group <id|name>] [--doc-id <id>] [--provider <id>] [--model <id>] [--base-url <url>] [--air-gapped] [--max-budget-usd <usd>] [--json]",
        '       kveria vault grep <vault> "<pattern>" [--regex] [--case-sensitive] [--source-id <id>] [--max <n>] [--json]',
        "       kveria vault mounts <vault> [--json]",
        "       kveria vault mounts set <vault> --source <id> (--path <dir> | --offline | --clear) [--update-manifest] [--json]",
        "",
      ].join("\n"),
    };
  }

  if (command === "query") {
    return runQueryCommand(argv.slice(1), env);
  }

  if (command === "doctor" && hasDoctorVaultFlags(argv.slice(1))) {
    return runVaultDoctorCommand(argv.slice(1), env);
  }

  return runCli(argv, env);
}

if (import.meta.main) {
  const result = await runCliAsync(
    Bun.argv.slice(2),
    process.env,
    process.cwd(),
    {
      streamLive: true,
    },
  );
  if (!result.alreadyFlushed) {
    if (result.stdout.length > 0) {
      process.stdout.write(result.stdout);
    }
    if (result.stderr.length > 0) {
      process.stderr.write(result.stderr);
    }
  }
  process.exit(result.exitCode);
}
