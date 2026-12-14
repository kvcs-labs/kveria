import type { EnvVariable, McpServerStdio } from "@agentclientprotocol/sdk";
import type { EnvMap } from "@kveria/core";
import { assertSafeAcpArgs, assertSafeAcpCommand } from "./registry.ts";
import {
  AcpClientError,
  type KveriaLocalMcpInjectionOptions,
} from "./types.ts";

const VAULT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SOURCE_REF_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const DATE_YYYY_MM_DD_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const DISALLOWED_RUNNER_BASENAMES = new Set([
  "npx",
  "npx.cmd",
  "npx.exe",
  "bunx",
  "bunx.cmd",
  "bunx.exe",
]);

const DEFAULT_ALLOWED_ENV_KEYS = new Set([
  "KVERIA_CONFIG_PATH",
  "KVERIA_VAULT_PATH",
  "KVERIA_DATA_PATH",
  "KVERIA_STATE_PATH",
  "KVERIA_CACHE_PATH",
  "PATH",
  "HOME",
  "LANG",
  "LC_ALL",
]);

const SECRET_ENV_KEY_PATTERN =
  /(?:^|_)(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|CREDENTIAL|CREDENTIALS|AUTH_KEY|COOKIE)(?:$|_)/i;

/** Canonical ACP server name assigned to the auto-injected Kveria Local MCP Server. */
export const KVERIA_LOCAL_MCP_SERVER_NAME = "kveria-local-mcp";

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_YYYY_MM_DD_PATTERN.test(dateStr)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = dateStr.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function isAllowedEnvKey(
  key: string,
  extraAllowed: ReadonlySet<string>,
): boolean {
  if (SECRET_ENV_KEY_PATTERN.test(key)) {
    return false;
  }
  if (DEFAULT_ALLOWED_ENV_KEYS.has(key) || key.startsWith("XDG_")) {
    return true;
  }
  return extraAllowed.has(key);
}

/**
 * Filters a raw environment map down to safe Kveria/XDG/POSIX variables plus
 * explicitly allowlisted non-secret keys, scrubbing API keys and tokens per K-10.
 *
 * Time Complexity: O(E), where E is the number of entries in `env`.
 * Space Complexity: O(E).
 *
 * @param env Source environment dictionary (defaults to `process.env`).
 * @param allowedEnvKeys Optional extra non-secret environment variable names to allow.
 * @returns Sanitized environment object safe for subprocess launch.
 */
export function buildSanitizedSubprocessEnv(
  env: EnvMap = process.env,
  allowedEnvKeys: readonly string[] = [],
): Record<string, string> {
  const extraAllowed = new Set(
    allowedEnvKeys.map((key) => key.trim()).filter((key) => key.length > 0),
  );
  const sanitized: Record<string, string> = {};

  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || value.includes("\0")) {
      continue;
    }
    if (isAllowedEnvKey(key, extraAllowed)) {
      sanitized[key] = value;
    }
  }

  return sanitized;
}

/**
 * Formats a sanitized environment map into the ACP `EnvVariable[]` array used
 * by `McpServerStdio` configurations.
 *
 * @param env Source environment dictionary.
 * @param allowedEnvKeys Optional extra non-secret environment variable names to allow.
 * @returns Sorted `EnvVariable[]` array without secret credentials.
 */
export function buildSanitizedAcpEnvVariables(
  env: EnvMap = process.env,
  allowedEnvKeys: readonly string[] = [],
): EnvVariable[] {
  const sanitized = buildSanitizedSubprocessEnv(env, allowedEnvKeys);
  return Object.keys(sanitized)
    .sort()
    .map((name) => ({
      name,
      value: sanitized[name]!,
    }));
}

/**
 * Validates `command` for Local MCP Server launch, forbidding empty strings,
 * shell metacharacters, NUL bytes, and ephemeral on-the-fly runners (`npx`, `bunx`).
 *
 * @param command Executable name or path.
 * @returns Trimmed validated command string.
 * @throws {AcpClientError} With `INVALID_COMMAND` if unsafe or disallowed.
 */
export function assertSafeLocalMcpCommand(command: string): string {
  const validated = assertSafeAcpCommand(command, "kveriaCommand");
  const base = (validated.split(/[\\/]+/).pop() ?? validated).toLowerCase();
  if (DISALLOWED_RUNNER_BASENAMES.has(base)) {
    throw new AcpClientError(
      "INVALID_COMMAND",
      `Disallowed on-the-fly runner "${base}" for Kveria Local MCP Server.`,
      { command: base },
    );
  }
  return validated;
}

/**
 * Builds a validated `@agentclientprotocol/sdk` `McpServerStdio` entry that
 * launches `kveria mcp serve` scoped to the active Vault, horizon, and source ACLs,
 * with secrets scrubbed from `env`.
 *
 * Time Complexity: O(S + E), where S is `allowedSourceRefIds.length` and E is `env` size.
 * Space Complexity: O(S + E).
 *
 * @param options Vault ID, horizon bounds, SourceRef allowlist, and environment options.
 * @returns Valid ACP `McpServerStdio` configuration named `"kveria-local-mcp"`.
 * @throws {AcpClientError} On invalid `vaultId`, `maxRevealOrdinal`, `asOf`, `allowedSourceRefIds`, or `kveriaCommand`.
 */
export function buildKveriaLocalMcpServerConfig(
  options: KveriaLocalMcpInjectionOptions,
): McpServerStdio {
  const vaultId = options.vaultId.trim();
  if (!VAULT_ID_PATTERN.test(vaultId)) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      `Invalid vaultId "${options.vaultId}". Expected ^[a-z0-9][a-z0-9_-]{0,63}$.`,
      { vaultId: options.vaultId },
    );
  }

  const command = assertSafeLocalMcpCommand(options.kveriaCommand ?? "kveria");
  const prefixArgs =
    options.kveriaArgsPrefix !== undefined
      ? assertSafeAcpArgs(options.kveriaArgsPrefix, "kveriaArgsPrefix")
      : [];

  const readOnly = options.readOnly ?? true;

  if (
    options.maxRevealOrdinal !== undefined &&
    options.maxRevealOrdinal !== null &&
    (!Number.isInteger(options.maxRevealOrdinal) ||
      options.maxRevealOrdinal < 0)
  ) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      "maxRevealOrdinal must be a non-negative integer when provided.",
    );
  }

  let normalizedAsOf: string | undefined;
  if (options.asOf !== undefined && options.asOf !== null) {
    const trimmedAsOf = options.asOf.trim();
    if (!isValidCalendarDate(trimmedAsOf)) {
      throw new AcpClientError(
        "INVALID_CONFIG",
        `Invalid asOf date "${options.asOf}". Expected a valid YYYY-MM-DD calendar date.`,
      );
    }
    normalizedAsOf = trimmedAsOf;
  }

  const dedupedSourceIds: string[] = [];
  if (options.allowedSourceRefIds !== undefined) {
    for (const rawSourceId of options.allowedSourceRefIds) {
      const sourceId = rawSourceId.trim();
      if (!SOURCE_REF_ID_PATTERN.test(sourceId)) {
        throw new AcpClientError(
          "INVALID_CONFIG",
          `Invalid SourceRef id "${rawSourceId}" in allowedSourceRefIds.`,
        );
      }
      if (!dedupedSourceIds.includes(sourceId)) {
        dedupedSourceIds.push(sourceId);
      }
    }
  }

  const args: string[] = [
    ...prefixArgs,
    "mcp",
    "serve",
    "--vault",
    vaultId,
    ...(readOnly ? ["--read-only"] : []),
    ...(options.maxRevealOrdinal !== undefined &&
    options.maxRevealOrdinal !== null
      ? ["--horizon", String(options.maxRevealOrdinal)]
      : []),
    ...(normalizedAsOf !== undefined ? ["--as-of", normalizedAsOf] : []),
    ...dedupedSourceIds.flatMap((id) => ["--source-id", id]),
  ];

  const env = buildSanitizedAcpEnvVariables(
    options.env,
    options.allowedEnvKeys,
  );

  return {
    name: KVERIA_LOCAL_MCP_SERVER_NAME,
    command,
    args,
    env,
  };
}
