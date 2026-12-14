import { resolve } from "node:path";
import type { EnvMap } from "@kveria/core";
import {
  clearVaultSourceMountOverride,
  mapVaultSource,
  resolveVaultMounts,
  type VaultMountResolutionReport,
} from "@kveria/storage";
import { readFlagValue } from "./flag-utils.ts";
import type { CliExecutionResult } from "./types.ts";
import { loadValidatedVaultManifestWithPath } from "./vault-commands.ts";

const MOUNTS_USAGE = [
  "Usage:",
  "  kveria vault mounts <vault> [--json]",
  "  kveria vault mounts set <vault> --source <id> (--path <dir> | --offline | --clear) [--update-manifest] [--json]",
].join("\n");

function formatErrorResult(
  message: string,
  usage?: string,
): CliExecutionResult {
  const stderr =
    usage !== undefined ? `${message}\n${usage}\n` : `${message}\n`;
  return { exitCode: 1, stdout: "", stderr };
}

function formatMountsHumanReport(report: VaultMountResolutionReport): string {
  const lines: string[] = [
    `Vault Mounts: ${report.vaultId} (${report.vaultBaseDir})`,
    `  Overrides File: ${report.mountsFilePath}`,
    `  Summary: resolved=${report.resolvedCount}, unmapped=${report.unmappedCount}, offline_on_device=${report.offlineOnDeviceCount}, missing_on_disk=${report.missingOnDiskCount}`,
  ];

  for (const src of report.sources) {
    const location =
      src.resolvedPath !== undefined
        ? `${src.resolvedPath} (${src.origin})`
        : `${src.manifestRootUri} (${src.origin})`;
    const reasonSuffix = src.reason !== undefined ? ` - ${src.reason}` : "";
    lines.push(
      `  - [${src.state}] ${src.sourceRefId}: ${location}${reasonSuffix}`,
    );
  }

  return `${lines.join("\n")}\n`;
}

function normalizeCliLocalRootInput(rawValue: string, cwd: string): string {
  const trimmed = rawValue.trim();
  if (trimmed.startsWith("$") || trimmed.startsWith("file://")) {
    return trimmed;
  }
  return resolve(cwd, trimmed);
}

function runVaultMountsSetCommand(
  args: readonly string[],
  env: EnvMap,
  cwd: string,
): CliExecutionResult {
  let vaultArg: string | undefined;
  let sourceRefId: string | undefined;
  let localPathArg: string | undefined;
  let offline = false;
  let clear = false;
  let updateManifest = false;
  let asJson = false;

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--json") {
        asJson = true;
      } else if (arg === "--offline") {
        offline = true;
      } else if (arg === "--clear") {
        clear = true;
      } else if (arg === "--update-manifest") {
        updateManifest = true;
      } else if (arg === "--source" || arg.startsWith("--source=")) {
        const parsed = readFlagValue(args, i, "--source");
        const isInline = arg.startsWith("--source=");
        i = parsed.nextIndex;
        const trimmed = parsed.value.trim();
        if (trimmed.length === 0 || (!isInline && trimmed.startsWith("--"))) {
          return formatErrorResult(
            "Flag --source requires a non-empty SourceRef identifier.",
            MOUNTS_USAGE,
          );
        }
        sourceRefId = trimmed;
      } else if (arg === "--path" || arg.startsWith("--path=")) {
        const parsed = readFlagValue(args, i, "--path");
        const isInline = arg.startsWith("--path=");
        i = parsed.nextIndex;
        const trimmed = parsed.value.trim();
        if (trimmed.length === 0 || (!isInline && trimmed.startsWith("--"))) {
          return formatErrorResult(
            "Flag --path requires a non-empty directory or URI.",
            MOUNTS_USAGE,
          );
        }
        localPathArg = trimmed;
      } else if (arg.startsWith("-")) {
        return formatErrorResult(`Unknown option: ${arg}`, MOUNTS_USAGE);
      } else if (vaultArg === undefined) {
        vaultArg = arg;
      } else {
        return formatErrorResult(`Unexpected argument: ${arg}`, MOUNTS_USAGE);
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message, MOUNTS_USAGE);
  }

  if (vaultArg === undefined || vaultArg.trim().length === 0) {
    return formatErrorResult(
      "Missing required <vault> argument.",
      MOUNTS_USAGE,
    );
  }
  if (sourceRefId === undefined || sourceRefId.length === 0) {
    return formatErrorResult(
      "Missing required --source <id> flag.",
      MOUNTS_USAGE,
    );
  }

  const modeCount =
    (localPathArg !== undefined ? 1 : 0) + (offline ? 1 : 0) + (clear ? 1 : 0);
  if (modeCount !== 1) {
    return formatErrorResult(
      "Specify exactly one of --path <dir>, --offline, or --clear.",
      MOUNTS_USAGE,
    );
  }

  let manifestPath: string;
  let vaultId: string;
  let vaultBaseDir: string;
  let sourcesContainId: boolean;
  try {
    const loaded = loadValidatedVaultManifestWithPath(vaultArg, env);
    manifestPath = loaded.manifestPath;
    vaultId = loaded.manifest.id;
    vaultBaseDir = loaded.vaultBaseDir;
    sourcesContainId = loaded.manifest.sources.some(
      (src) => src.id === sourceRefId,
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message);
  }

  if (!sourcesContainId) {
    return formatErrorResult(
      `SourceRef "${sourceRefId}" not found in Vault "${vaultId}".`,
    );
  }

  try {
    if (clear) {
      const removed = clearVaultSourceMountOverride({
        vaultId,
        sourceRefId,
        env,
      });
      const updated = loadValidatedVaultManifestWithPath(manifestPath, env);
      const report = resolveVaultMounts({
        manifest: updated.manifest,
        vaultBaseDir,
        env,
      });
      const payload = {
        vaultId,
        sourceRefId,
        cleared: removed,
        manifestUpdated: false,
        mounts: report,
      };
      const stdout = asJson
        ? `${JSON.stringify(payload, null, 2)}\n`
        : formatMountsHumanReport(report);
      return { exitCode: 0, stdout, stderr: "" };
    }

    const resolvedLocalInput =
      localPathArg !== undefined
        ? normalizeCliLocalRootInput(localPathArg, cwd)
        : undefined;
    const mapped = mapVaultSource({
      manifestPath,
      sourceRefId,
      localRootUriOrPath: resolvedLocalInput,
      offlineOnDevice: offline ? true : false,
      updateSharedManifest: updateManifest,
      env,
    });
    const report = resolveVaultMounts({
      manifest: mapped.manifest,
      vaultBaseDir,
      env,
    });
    const payload = {
      vaultId,
      sourceRefId,
      manifestUpdated: mapped.manifestUpdated,
      override: mapped.override,
      mounts: report,
    };
    const stdout = asJson
      ? `${JSON.stringify(payload, null, 2)}\n`
      : formatMountsHumanReport(report);
    return { exitCode: 0, stdout, stderr: "" };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(`Vault mounts update failed: ${message}`);
  }
}

/**
 * Executes `kveria vault mounts <vault> [--json]` and
 * `kveria vault mounts set <vault> --source <id> (--path <dir> | --offline | --clear) [--update-manifest] [--json]`.
 *
 * @param args CLI arguments following `vault mounts`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param cwd Working directory used to resolve relative CLI `--path` arguments.
 * @returns Exit code `0` on success or `1` on invalid arguments/manifest errors.
 */
export function runVaultMountsCommand(
  args: readonly string[],
  env: EnvMap = process.env,
  cwd: string = process.cwd(),
): Promise<CliExecutionResult> {
  if (args[0] === "set") {
    return Promise.resolve(runVaultMountsSetCommand(args.slice(1), env, cwd));
  }

  let vaultArg: string | undefined;
  let asJson = false;

  for (const arg of args) {
    if (arg === "--json") {
      asJson = true;
    } else if (arg.startsWith("-")) {
      return Promise.resolve(
        formatErrorResult(`Unknown option: ${arg}`, MOUNTS_USAGE),
      );
    } else if (vaultArg === undefined) {
      vaultArg = arg;
    } else {
      return Promise.resolve(
        formatErrorResult(`Unexpected argument: ${arg}`, MOUNTS_USAGE),
      );
    }
  }

  if (vaultArg === undefined || vaultArg.trim().length === 0) {
    return Promise.resolve(
      formatErrorResult("Missing required <vault> argument.", MOUNTS_USAGE),
    );
  }

  try {
    const { manifest, vaultBaseDir } = loadValidatedVaultManifestWithPath(
      vaultArg,
      env,
    );
    const report = resolveVaultMounts({
      manifest,
      vaultBaseDir,
      env,
    });
    const stdout = asJson
      ? `${JSON.stringify(report, null, 2)}\n`
      : formatMountsHumanReport(report);
    return Promise.resolve({ exitCode: 0, stdout, stderr: "" });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return Promise.resolve(formatErrorResult(message));
  }
}
