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
import {
  runQueryCommand,
  runVaultDoctorCommand,
  runVaultReconcileCommand,
} from "./vault-commands.ts";

export type { CliExecutionResult } from "./types.ts";
export {
  loadValidatedVaultManifest,
  parseJsonc,
  resolveSourceRootUri,
  resolveVaultManifestPath,
  runQueryCommand,
  runVaultDoctorCommand,
  runVaultReconcileCommand,
} from "./vault-commands.ts";

const HELP_TEXT = [
  "kveria - Kveria Knowledge Workbench CLI (v0.0.1)",
  "",
  "Usage:",
  "  kveria --help                  Show CLI usage",
  "  kveria --version               Print package version",
  "  kveria paths --json            Print XDG-resolved directory paths",
  "  kveria doctor --json           Inspect zero-config state and locale readiness",
  "  kveria doctor --vault <vault> [--since <commitId>] [--json]",
  "                                 Audit Vault SQLite integrity and KVCS kernel ledger",
  "  kveria vault reconcile <vault> [--dry-run] [--confirm-missing] [--json]",
  "                                 Reconcile Vault sources against SQLite & KVCS ledger",
  '  kveria query <vault> "<question>" [--as-of <YYYY-MM-DD>] [--horizon <int>] [--max-cards <int>] [--json]',
  "                                 Query grounded KVCS QCCE evidence and FTS5 chunks",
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

  if (command === "vault" || command === "query") {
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
 * asynchronous Vault/KVCS commands (`vault reconcile`, `query`, `doctor --vault`).
 *
 * @param argv CLI arguments excluding `bun` and script name.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit code alongside captured `stdout` and `stderr`.
 */
export async function runCliAsync(
  argv: readonly string[],
  env: EnvMap = process.env,
): Promise<CliExecutionResult> {
  const command = argv[0];

  if (command === "vault") {
    const subcommand = argv[1];
    if (subcommand === "reconcile") {
      return runVaultReconcileCommand(argv.slice(2), env);
    }
    return {
      exitCode: 1,
      stdout: "",
      stderr: [
        `Unknown vault subcommand: ${subcommand ?? "(missing)"}`,
        "Usage: kveria vault reconcile <vault> [--dry-run] [--confirm-missing] [--json]",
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
  const result = await runCliAsync(Bun.argv.slice(2));
  if (result.stdout.length > 0) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr.length > 0) {
    process.stderr.write(result.stderr);
  }
  process.exit(result.exitCode);
}
