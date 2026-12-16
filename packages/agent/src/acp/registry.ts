import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { EnvMap } from "@kveria/core";
import {
  AcpClientError,
  type AcpProbeResult,
  type AcpRegistryEntry,
  type ProbeLocalAcpAdaptersOptions,
} from "./types.ts";

const ACP_ADAPTER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHELL_METACHAR_PATTERN = /[;&|`$()<>\n\r'"\0]/;
const DISALLOWED_RUNNER_BASENAMES: ReadonlySet<string> = new Set([
  "npx",
  "npx.cmd",
  "npx.exe",
  "bunx",
  "bunx.cmd",
  "bunx.exe",
]);

function extractExecutableBasename(command: string): string {
  const parts = command.split(/[\\/]+/);
  return (parts[parts.length - 1] ?? command).toLowerCase();
}

/**
 * Curated official ACP Registry baseline covering supported external coding
 * and research CLIs without unofficial credential scraping or impersonation.
 */
export const BUILTIN_ACP_REGISTRY: readonly AcpRegistryEntry[] = [
  {
    id: "cursor",
    displayName: "Cursor Agent",
    command: "cursor-agent",
    args: ["acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Cursor CLI ACP adapter (cursor-agent acp).",
  },
  {
    id: "claude-code",
    displayName: "Claude Code",
    command: "claude-agent-acp",
    alternateCommands: ["claude-code-acp"],
    args: [],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Anthropic Claude Code ACP adapter.",
  },
  {
    id: "codex",
    displayName: "Codex CLI",
    command: "codex-acp",
    args: [],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official OpenAI Codex CLI ACP adapter.",
  },
  {
    id: "gemini-cli",
    displayName: "Gemini CLI",
    command: "gemini",
    args: ["--experimental-acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Google Gemini CLI ACP adapter.",
  },
  {
    id: "qwen-code",
    displayName: "Qwen Code",
    command: "qwen",
    args: ["--acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Qwen Code CLI ACP adapter.",
  },
  {
    id: "kimi-code",
    displayName: "Kimi Code",
    command: "kimi",
    args: ["--acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Moonshot Kimi Code CLI ACP adapter.",
  },
  {
    id: "opencode",
    displayName: "OpenCode",
    command: "opencode",
    args: ["acp"],
    deployment: "local-only",
    authMode: "local-or-subscription",
    official: true,
    description: "OpenCode local/BYO-model ACP adapter.",
  },
  {
    id: "github-copilot-cli",
    displayName: "GitHub Copilot",
    command: "copilot",
    args: ["--acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official GitHub Copilot CLI ACP adapter (copilot --acp).",
  },
  {
    id: "cline",
    displayName: "Cline",
    command: "cline",
    args: ["--acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Cline CLI ACP adapter (cline --acp).",
  },
  {
    id: "kilo",
    displayName: "Kilo Code",
    command: "kilo",
    args: ["acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Kilo Code CLI ACP adapter (kilo acp).",
  },
  {
    id: "goose",
    displayName: "Goose",
    command: "goose",
    args: ["acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Goose ACP adapter (goose acp).",
  },
  {
    id: "kiro",
    displayName: "Kiro CLI",
    command: "kiro-cli",
    args: ["acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Kiro CLI ACP adapter (kiro-cli acp).",
  },
  {
    id: "junie",
    displayName: "Junie",
    command: "junie",
    args: ["--acp=true"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official JetBrains Junie ACP adapter (junie --acp=true).",
  },
  {
    id: "mistral-vibe",
    displayName: "Mistral Vibe",
    command: "vibe-acp",
    args: [],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Mistral Vibe ACP adapter (vibe-acp).",
  },
  {
    id: "qoder",
    displayName: "Qoder CLI",
    command: "qoder",
    args: ["--acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Qoder CLI ACP adapter (qoder --acp).",
  },
  {
    id: "devin",
    displayName: "Devin",
    command: "devin",
    args: ["acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Devin CLI ACP adapter (devin acp).",
  },
  {
    id: "factory-droid",
    displayName: "Factory Droid",
    command: "droid",
    args: ["exec", "--output-format", "acp-daemon"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description:
      "Official Factory Droid ACP adapter (droid exec --output-format acp-daemon).",
  },
  {
    id: "auggie",
    displayName: "Augment Code",
    command: "auggie",
    args: ["--acp"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Augment Code ACP adapter (auggie --acp).",
  },
  {
    id: "grok-build",
    displayName: "Grok Build",
    command: "grok",
    args: ["agent", "stdio"],
    deployment: "cloud-subscription",
    authMode: "external-subscription",
    official: true,
    description: "Official Grok Build ACP adapter (grok agent stdio).",
  },
];

/**
 * Validates that an executable command string is non-empty and free of shell
 * metacharacters or NUL bytes so it can be passed safely with `shell: false`.
 *
 * @param command Candidate executable name or path.
 * @param fieldLabel Sanitized field label used in error messages.
 * @returns Trimmed validated command string.
 * @throws {AcpClientError} With `INVALID_COMMAND` if empty or unsafe.
 */
export function assertSafeAcpCommand(
  command: string,
  fieldLabel = "command",
): string {
  const trimmed = command.trim();
  if (trimmed.length === 0) {
    throw new AcpClientError(
      "INVALID_COMMAND",
      `ACP ${fieldLabel} must be a non-empty executable name or path.`,
    );
  }
  if (SHELL_METACHAR_PATTERN.test(trimmed)) {
    throw new AcpClientError(
      "INVALID_COMMAND",
      `ACP ${fieldLabel} contains disallowed shell metacharacters or control bytes.`,
      { field: fieldLabel },
    );
  }
  const base = extractExecutableBasename(trimmed);
  if (DISALLOWED_RUNNER_BASENAMES.has(base)) {
    throw new AcpClientError(
      "INVALID_COMMAND",
      `ACP ${fieldLabel} forbids on-the-fly runner "${base}".`,
      { field: fieldLabel, command: base },
    );
  }
  return trimmed;
}

/**
 * Validates that every CLI argument in `args` is free of shell metacharacters
 * and NUL bytes.
 *
 * @param args Argument array passed to `spawn(..., { shell: false })`.
 * @param fieldLabel Sanitized field label used in error messages.
 * @returns Defensive copy of validated argument strings.
 * @throws {AcpClientError} With `INVALID_COMMAND` if any argument contains unsafe characters.
 */
export function assertSafeAcpArgs(
  args: readonly string[],
  fieldLabel = "args",
): readonly string[] {
  const validated: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (SHELL_METACHAR_PATTERN.test(arg)) {
      throw new AcpClientError(
        "INVALID_COMMAND",
        `ACP ${fieldLabel}[${i}] contains disallowed shell metacharacters or control bytes.`,
        { field: fieldLabel, index: i },
      );
    }
    validated.push(arg);
  }
  return validated;
}

/**
 * Validates and normalizes an `AcpRegistryEntry` for safe subprocess launch.
 *
 * @param entry Candidate ACP registry entry.
 * @returns Normalized immutable `AcpRegistryEntry`.
 * @throws {AcpClientError} With `INVALID_CONFIG` or `INVALID_COMMAND` on validation failure.
 */
export function validateAcpRegistryEntry(
  entry: AcpRegistryEntry,
): AcpRegistryEntry {
  const normalizedId = entry.id.trim();
  if (!ACP_ADAPTER_ID_PATTERN.test(normalizedId)) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      `Invalid ACP adapter id "${entry.id}". Expected ^[a-z0-9][a-z0-9-]{0,63}$.`,
      { adapterId: entry.id },
    );
  }

  const displayName = entry.displayName.trim();
  if (displayName.length === 0) {
    throw new AcpClientError(
      "INVALID_CONFIG",
      `ACP adapter "${normalizedId}" requires a non-empty displayName.`,
      { adapterId: normalizedId },
    );
  }

  const command = assertSafeAcpCommand(entry.command, "command");
  const alternateCommands = entry.alternateCommands?.map((alt, idx) =>
    assertSafeAcpCommand(alt, `alternateCommands[${idx}]`),
  );
  const args = assertSafeAcpArgs(entry.args, "args");

  return {
    ...entry,
    id: normalizedId,
    displayName,
    command,
    ...(alternateCommands !== undefined ? { alternateCommands } : {}),
    args,
  };
}

/**
 * Deterministically merges built-in ACP Registry entries with custom/intranet
 * entries, validating IDs and rejecting shell metacharacters. Valid custom
 * entries sharing an existing built-in ID replace that built-in entry in-place.
 *
 * Time Complexity: O(B + C), where B is `builtin.length` and C is `customEntries.length`.
 * Space Complexity: O(B + C).
 *
 * @param builtin Base built-in registry entries (defaults to `BUILTIN_ACP_REGISTRY`).
 * @param customEntries Custom or intranet registry overrides/additions.
 * @returns Merged immutable list of validated `AcpRegistryEntry` records.
 * @throws {AcpClientError} On invalid IDs, duplicate custom IDs, or unsafe commands/args.
 */
export function mergeAcpRegistries(
  builtin: readonly AcpRegistryEntry[] = BUILTIN_ACP_REGISTRY,
  customEntries: readonly AcpRegistryEntry[] = [],
): readonly AcpRegistryEntry[] {
  const merged = new Map<string, AcpRegistryEntry>();
  const seenBuiltinIds = new Set<string>();

  for (const rawEntry of builtin) {
    const entry = validateAcpRegistryEntry(rawEntry);
    if (seenBuiltinIds.has(entry.id)) {
      throw new AcpClientError(
        "INVALID_CONFIG",
        `Duplicate built-in ACP adapter id "${entry.id}".`,
        { adapterId: entry.id },
      );
    }
    seenBuiltinIds.add(entry.id);
    merged.set(entry.id, entry);
  }

  const seenCustomIds = new Set<string>();
  for (const rawEntry of customEntries) {
    const entry = validateAcpRegistryEntry(rawEntry);
    if (seenCustomIds.has(entry.id)) {
      throw new AcpClientError(
        "INVALID_CONFIG",
        `Duplicate custom ACP adapter id "${entry.id}".`,
        { adapterId: entry.id },
      );
    }
    seenCustomIds.add(entry.id);
    merged.set(entry.id, entry);
  }

  return [...merged.values()];
}

function isExecutableFile(targetPath: string): boolean {
  try {
    const stat = statSync(targetPath);
    if (!stat.isFile()) {
      return false;
    }
    accessSync(targetPath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely locates an executable command on `PATH` using `statSync` and
 * `accessSync(..., X_OK)` without spawning a shell or invoking the binary.
 *
 * Time Complexity: O(P), where P is the number of entries in `env.PATH`.
 * Space Complexity: O(P).
 *
 * @param command Executable command name or explicit path.
 * @param env Environment variable map providing `PATH`.
 * @returns Resolved executable path if found and executable, otherwise `undefined`.
 */
export function resolveExecutableOnPath(
  command: string,
  env: EnvMap = process.env,
): string | undefined {
  const trimmed = command.trim();
  if (trimmed.length === 0 || SHELL_METACHAR_PATTERN.test(trimmed)) {
    return undefined;
  }

  if (trimmed.includes("/") || trimmed.includes("\\")) {
    return isExecutableFile(trimmed) ? trimmed : undefined;
  }

  const pathValue = env.PATH ?? "";
  if (pathValue.trim().length === 0) {
    return undefined;
  }

  const dirs = pathValue.split(delimiter);
  for (const rawDir of dirs) {
    const dir = rawDir.trim();
    if (dir.length === 0) {
      continue;
    }
    const candidate = join(dir, trimmed);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Probes local availability of ACP adapters by walking `PATH` (or calling an
 * injected `commandResolver`) without spawning shells or executing binaries, and
 * computes Air-Gapped Intranet-Only lockout flags.
 *
 * Time Complexity: O(E * K * P), where E is entry count, K is candidate command
 * names per entry, and P is `PATH` directory count.
 * Space Complexity: O(E).
 *
 * @param options Registry entries, environment map, optional resolver, and air-gap flag.
 * @returns Ordered list of `AcpProbeResult` availability reports.
 */
export function probeLocalAcpAdapters(
  options: ProbeLocalAcpAdaptersOptions = {},
): readonly AcpProbeResult[] {
  const entries = options.entries ?? BUILTIN_ACP_REGISTRY;
  const env = options.env ?? process.env;
  const resolver = options.commandResolver ?? resolveExecutableOnPath;
  const airGappedIntranetOnly = options.airGappedIntranetOnly === true;

  return entries.map((entry) => {
    const candidates = [entry.command, ...(entry.alternateCommands ?? [])];
    let resolvedCommand: string | undefined;
    let resolvedPath: string | undefined;

    for (const candidate of candidates) {
      if (
        candidate.trim().length === 0 ||
        SHELL_METACHAR_PATTERN.test(candidate)
      ) {
        continue;
      }
      const found = resolver(candidate, env);
      if (found !== undefined && found.trim().length > 0) {
        resolvedCommand = candidate;
        resolvedPath = found;
        break;
      }
    }

    const installed = resolvedPath !== undefined;
    const blockedByAirGap =
      airGappedIntranetOnly && entry.deployment === "cloud-subscription";

    return {
      entry,
      installed,
      ...(resolvedCommand !== undefined ? { resolvedCommand } : {}),
      ...(resolvedPath !== undefined ? { resolvedPath } : {}),
      blockedByAirGap,
      availableForUse: installed && !blockedByAirGap,
    };
  });
}
