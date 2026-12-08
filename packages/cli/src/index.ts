import { existsSync } from "node:fs";
import {
  DEFAULT_KEYBINDINGS,
  KVERIA_CORE_VERSION,
  SUPPORTED_LOCALES,
  computeManifestSha256,
  detectKeybindingConflicts,
  resolveKveriaPaths,
  isZeroConfigFirstLaunch,
  type EnvMap,
} from "@kveria/core";

/** Structured CLI output envelope returned by `runCli` for deterministic testing. */
export interface CliExecutionResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

const HELP_TEXT = [
  "kveria - Kveria Knowledge Workbench CLI (v0.0.1)",
  "",
  "Usage:",
  "  kveria --help                  Show CLI usage",
  "  kveria --version               Print package version",
  "  kveria paths --json            Print XDG-resolved directory paths",
  "  kveria doctor --json           Inspect zero-config state and locale readiness",
  "  kveria keymap-check            Verify default keybindings have zero conflicts",
  "  kveria manifest-hash <payload> Print SHA-256 hex digest of a manifest string",
].join("\n");

/**
 * Executes Kveria CLI commands in a pure, testable manner without forcing process exit.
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
      : Object.entries(paths)
          .map(([key, value]) => `${key}=${value}`)
          .join("\n") + "\n";
    return { exitCode: 0, stdout: output, stderr: "" };
  }

  if (command === "doctor") {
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

  return {
    exitCode: 1,
    stdout: "",
    stderr: `Unknown command: ${command}\nRun 'kveria --help' for usage.\n`,
  };
}

if (import.meta.main) {
  const result = runCli(Bun.argv.slice(2));
  if (result.stdout.length > 0) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr.length > 0) {
    process.stderr.write(result.stderr);
  }
  process.exit(result.exitCode);
}
