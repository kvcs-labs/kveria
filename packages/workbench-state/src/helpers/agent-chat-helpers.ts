import type {
  AgentProviderConfig,
  LocaleId,
  ProfileConfig,
} from "@kveria/core";
import { classifyProviderEndpointTier } from "@kveria/core";
import { utf8ByteLength } from "@kveria/editor";
import { isLocalProviderEndpoint } from "./qcce-helpers.ts";
import type {
  ActivePluginContributionsUi,
  AgentChatApprovalItem,
  AgentChatApprovalTrustBoundary,
  AgentChatBillingMode,
  AgentChatCitationItem,
  AgentChatCostEstimate,
  AgentChatQuotaSummary,
  AgentChatUsageActual,
  AgentRuntimePreference,
  EvidenceCard,
  PendingSynthesisContext,
} from "../types.ts";

/** Canonical metadata descriptor for a built-in agent `/` slash command. */
export interface AgentSlashCommandEntry {
  readonly name: string;
  readonly usage: string;
  readonly category: "session" | "context" | "goal" | "extension";
  readonly requiresArgs: boolean;
  readonly descriptionEn: string;
  readonly descriptionZh: string;
  readonly template: string;
}

/** Built-in slash command catalog mirrored safely from `@kveria/agent` without `node:*` dependencies. */
export const AGENT_SLASH_COMMANDS: readonly AgentSlashCommandEntry[] = [
  {
    name: "session",
    usage: "/session <list|create|switch|resume|rename> [title|id]",
    category: "session",
    requiresArgs: false,
    descriptionEn: "List, create, switch, resume, or rename agent sessions.",
    descriptionZh: "列出、新建、切换、恢复或重命名 Agent 会话。",
    template: "/session ",
  },
  {
    name: "fork",
    usage: '/fork [turn] [--title "..."]',
    category: "session",
    requiresArgs: false,
    descriptionEn:
      "Branch the current session side-by-side in a new Panel-WM split.",
    descriptionZh: "基于当前或指定轮次创建零拷贝分支，并在分屏面板中并排打开。",
    template: "/fork",
  },
  {
    name: "rewind",
    usage: "/rewind <turn>",
    category: "session",
    requiresArgs: true,
    descriptionEn:
      "Move dialogue context head back to an earlier turn (never edits disk files).",
    descriptionZh: "将对话上下文指针回退到更早的轮次（不会修改磁盘文件）。",
    template: "/rewind ",
  },
  {
    name: "compact",
    usage: "/compact",
    category: "context",
    requiresArgs: false,
    descriptionEn:
      "Compact older Zone 3 dialogue turns to keep prefix caching lean.",
    descriptionZh: "压缩较早的 Zone 3 对话轮次以控制上下文体积。",
    template: "/compact",
  },
  {
    name: "skills",
    usage: "/skills <list|use|clear> [name]",
    category: "extension",
    requiresArgs: false,
    descriptionEn:
      "Inspect, activate, or clear SKILL.md workflows for this session.",
    descriptionZh: "查看、启用或清除当前会话的 SKILL.md 技能。",
    template: "/skills ",
  },
  {
    name: "goal",
    usage: "/goal <set|status|pause|resume|cancel> [objective]",
    category: "goal",
    requiresArgs: false,
    descriptionEn:
      "Set, inspect, pause, resume, or cancel a persistent session goal.",
    descriptionZh: "设置、查看、暂停、恢复或取消当前会话目标。",
    template: "/goal ",
  },
  {
    name: "mcp",
    usage: "/mcp <list|status>",
    category: "extension",
    requiresArgs: false,
    descriptionEn: "Inspect connected local MCP servers and vault tool status.",
    descriptionZh: "查看已连接的本地 MCP 服务与工具状态。",
    template: "/mcp ",
  },
] as const;

/** Parsed slash command invocation extracted from composer text. */
export interface ParsedAgentSlashCommand {
  readonly command: string;
  readonly subcommand?: string;
  readonly positional: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
  readonly raw: string;
}

/** Provider preset descriptor displayed inside the Agent Chat provider switcher. */
export interface AgentProviderPreset {
  readonly id: string;
  readonly label: string;
  readonly kind: "local" | "intranet" | "cloud";
  readonly model: string;
  readonly baseUrl: string;
  readonly runtime: AgentRuntimePreference;
  readonly isLocalFree: boolean;
  readonly acpAdapterId?: string;
  readonly acpDeployment?:
    "cloud-subscription" | "intranet-only" | "local-only";
  readonly acpAuthMode?:
    | "external-subscription"
    | "local-or-subscription"
    | "intranet-token"
    | "none";
  readonly pluginId?: string;
  readonly pluginProviderId?: string;
  readonly pluginName?: string;
  readonly credentialKeyRef?: string;
}

/** Built-in and external ACP provider presets available before custom profile providers are configured. */
export const DEFAULT_AGENT_PROVIDER_PRESETS: readonly AgentProviderPreset[] = [
  {
    id: "builtin-local",
    label: "Built-in Local / Ollama",
    kind: "local",
    model: "qwen2.5-coder",
    baseUrl: "http://127.0.0.1:11434/v1",
    runtime: "built-in",
    isLocalFree: true,
  },
  {
    id: "intranet-vllm",
    label: "Intranet OpenAI-Compatible",
    kind: "intranet",
    model: "deepseek-v4-flash",
    baseUrl: "http://127.0.0.1:8000/v1",
    runtime: "built-in",
    isLocalFree: true,
  },
  {
    id: "external-acp-opencode",
    label: "opencode (ACP)",
    kind: "local",
    model: "deepseek-v4.1-flash",
    baseUrl: "http://127.0.0.1:4096/v1",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "opencode",
    acpDeployment: "local-only",
    acpAuthMode: "local-or-subscription",
  },
  {
    id: "external-acp-cursor",
    label: "Cursor Agent (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://cursor",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "cursor",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-claude-code",
    label: "Claude Code (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://claude-code",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "claude-code",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-codex",
    label: "Codex CLI (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://codex",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "codex",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-gemini-cli",
    label: "Gemini CLI (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://gemini-cli",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "gemini-cli",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-qwen-code",
    label: "Qwen Code (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://qwen-code",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "qwen-code",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-kimi-code",
    label: "Kimi Code (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://kimi-code",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "kimi-code",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-github-copilot-cli",
    label: "GitHub Copilot (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://github-copilot-cli",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "github-copilot-cli",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-cline",
    label: "Cline (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://cline",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "cline",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-kilo",
    label: "Kilo Code (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://kilo",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "kilo",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-goose",
    label: "Goose (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://goose",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "goose",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-kiro",
    label: "Kiro CLI (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://kiro",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "kiro",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-junie",
    label: "Junie (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://junie",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "junie",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-mistral-vibe",
    label: "Mistral Vibe (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://mistral-vibe",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "mistral-vibe",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-qoder",
    label: "Qoder CLI (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://qoder",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "qoder",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-devin",
    label: "Devin (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://devin",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "devin",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-factory-droid",
    label: "Factory Droid (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://factory-droid",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "factory-droid",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-auggie",
    label: "Augment Code (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://auggie",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "auggie",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
  {
    id: "external-acp-grok-build",
    label: "Grok Build (ACP)",
    kind: "cloud",
    model: "ACP",
    baseUrl: "acp://grok-build",
    runtime: "external-acp",
    isLocalFree: false,
    acpAdapterId: "grok-build",
    acpDeployment: "cloud-subscription",
    acpAuthMode: "external-subscription",
  },
] as const;

/** Built-in vs. external ACP slash command support entry. */
export interface AgentCommandRuntimeSupport {
  readonly builtIn: boolean;
  readonly externalAcp: boolean;
  readonly reasonEn?: string;
  readonly reasonZh?: string;
}

/**
 * Capability matrix enforcing which slash commands work on Built-in vs. ACP
 * runtimes. Byte-level `/compact` and Layer-2 Zone context inspection are
 * scoped to the Built-in Agent while Layer-1 Vault/MCP activity stays active
 * for ACP.
 */
export const AGENT_COMMAND_RUNTIME_MATRIX: Readonly<
  Record<string, AgentCommandRuntimeSupport>
> = {
  session: { builtIn: true, externalAcp: true },
  fork: { builtIn: true, externalAcp: true },
  rewind: { builtIn: true, externalAcp: true },
  compact: {
    builtIn: true,
    externalAcp: false,
    reasonEn:
      "Byte-level /compact and Layer-2 Zone context audit require the Built-in Agent. Layer-1 Vault/MCP activity remains available for ACP.",
    reasonZh:
      "字节级 /compact 与 Layer-2 分区上下文审计仅支持内置 Agent；ACP 仍可使用 Layer-1 Vault/MCP 活动记录。",
  },
  skills: { builtIn: true, externalAcp: true },
  goal: { builtIn: true, externalAcp: true },
  mcp: { builtIn: true, externalAcp: true },
};

/**
 * Normalizes session/event runtime identifiers into the renderer preference enum.
 *
 * @param runtimeKind Raw runtime kind (`builtin`, `built-in`, `acp`, `external-acp`).
 * @returns Normalized `AgentRuntimePreference`.
 */
export function normalizeAgentRuntimeKind(
  runtimeKind: string | null | undefined,
): AgentRuntimePreference {
  const normalized = (runtimeKind ?? "").trim().toLowerCase();
  if (normalized === "acp" || normalized === "external-acp") {
    return "external-acp";
  }
  return "built-in";
}

/**
 * Resolves command availability for the active runtime.
 *
 * @param commandName Slash command name without leading `/`.
 * @param runtimeKind Active session runtime identifier.
 * @returns Support entry; unknown commands are treated as unsupported with explanation.
 */
export function getAgentCommandRuntimeSupport(
  commandName: string,
  runtimeKind: string | null | undefined,
): AgentCommandRuntimeSupport {
  const normalizedRuntime = normalizeAgentRuntimeKind(runtimeKind);
  const entry = AGENT_COMMAND_RUNTIME_MATRIX[commandName.toLowerCase()];
  if (entry === undefined) {
    return {
      builtIn: false,
      externalAcp: false,
      reasonEn: `Unknown slash command "/${commandName}".`,
      reasonZh: `未知斜杠命令 "/${commandName}"。`,
    };
  }
  const supported =
    normalizedRuntime === "built-in" ? entry.builtIn : entry.externalAcp;
  return {
    ...entry,
    ...(supported
      ? {}
      : {
          reasonEn:
            entry.reasonEn ??
            `"/${commandName}" is not supported by the selected runtime.`,
          reasonZh: entry.reasonZh ?? `当前运行时不支持 "/${commandName}"。`,
        }),
  };
}

/**
 * Returns whether a slash command is supported for the active runtime.
 *
 * @param commandName Slash command name without leading `/`.
 * @param runtimeKind Active session runtime identifier.
 * @returns `true` when execution is permitted.
 */
export function isAgentSlashCommandSupported(
  commandName: string,
  runtimeKind: string | null | undefined,
): boolean {
  const normalizedRuntime = normalizeAgentRuntimeKind(runtimeKind);
  const support = AGENT_COMMAND_RUNTIME_MATRIX[commandName.toLowerCase()];
  if (support === undefined) {
    return false;
  }
  return normalizedRuntime === "built-in"
    ? support.builtIn
    : support.externalAcp;
}

/**
 * Filters `AGENT_SLASH_COMMANDS` when the composer input begins with `/`.
 * Unsupported entries remain visible so the UI can disable and explain them.
 *
 * @param inputText Raw composer input value.
 * @returns Matching slash command entries, or `[]` when not in slash mode.
 */
export function filterAgentSlashCommands(
  inputText: string,
): readonly AgentSlashCommandEntry[] {
  const trimmedStart = inputText.trimStart();
  if (!trimmedStart.startsWith("/") || trimmedStart.includes("\n")) {
    return [];
  }
  const firstToken =
    trimmedStart.slice(1).split(/\s+/, 1)[0]?.toLowerCase() ?? "";
  if (trimmedStart.slice(1).includes(" ")) {
    return AGENT_SLASH_COMMANDS.filter((cmd) => cmd.name === firstToken);
  }
  if (firstToken.length === 0) {
    return AGENT_SLASH_COMMANDS;
  }
  return AGENT_SLASH_COMMANDS.filter((cmd) =>
    cmd.name.toLowerCase().startsWith(firstToken),
  );
}

/**
 * Finds the first provider preset belonging to a runtime.
 *
 * @param presets Available provider presets.
 * @param runtime Target runtime preference.
 * @returns Matching preset, or `undefined` when none exists.
 */
export function findAgentPresetForRuntime(
  presets: readonly AgentProviderPreset[],
  runtime: AgentRuntimePreference,
): AgentProviderPreset | undefined {
  return presets.find((preset) => preset.runtime === runtime);
}

/**
 * Tokenizes and parses a raw `/command ...` string safely in browser contexts
 * supporting single/double quotes and `--flag value` / `--flag=value` options.
 *
 * @param raw Raw composer input beginning with `/`.
 * @returns Parsed command payload, or `null` if the input is not a slash command.
 */
export function parseAgentSlashCommand(
  raw: string,
): ParsedAgentSlashCommand | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) {
    return null;
  }
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 1; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }

  const commandName = tokens[0]?.toLowerCase() ?? "";
  if (commandName.length === 0) {
    return null;
  }

  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok === "--no-select") {
      flags.select = false;
      continue;
    }
    if (tok.startsWith("--") && tok.length > 2) {
      const eqIdx = tok.indexOf("=");
      if (eqIdx > 2) {
        const key = tok.slice(2, eqIdx);
        const val = tok.slice(eqIdx + 1);
        flags[key] = val;
      } else {
        const key = tok.slice(2);
        const next = tokens[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
      continue;
    }
    positional.push(tok);
  }

  const subcommand = positional[0];
  return {
    command: commandName,
    ...(subcommand !== undefined ? { subcommand } : {}),
    positional,
    flags,
    raw: trimmed,
  };
}

function buildSafePluginProviderPresetId(
  pluginId: string,
  providerId: string,
  model: string,
  existingIds: ReadonlySet<string>,
): string {
  const shortPlugin = (pluginId.split(".").pop() ?? pluginId)
    .replace(/[^a-zA-Z0-9._:-]/g, "-")
    .slice(0, 18);
  const safeProvider = providerId
    .replace(/[^a-zA-Z0-9._:-]/g, "-")
    .slice(0, 18);
  const safeModel = model.replace(/[^a-zA-Z0-9._:-]/g, "-").slice(0, 20);
  const base = `plg:${shortPlugin}:${safeProvider}:${safeModel}`.slice(0, 60);
  let candidate = base;
  let counter = 2;
  while (existingIds.has(candidate)) {
    candidate = `${base.slice(0, 56)}-${counter}`;
    counter += 1;
  }
  return candidate;
}

/**
 * Builds the combined list of available provider presets from built-in defaults,
 * configured `ProfileConfig.providers`, and active plugin `LlmProvider` entries.
 *
 * @param profile Active user profile, if loaded.
 * @param pluginContributions Optional active plugin contribution catalog.
 * @returns Ordered readonly array of `AgentProviderPreset` entries.
 */
export function resolveAgentProviderPresets(
  profile: ProfileConfig | null,
  pluginContributions?: ActivePluginContributionsUi | null,
): readonly AgentProviderPreset[] {
  const presets: AgentProviderPreset[] = [...DEFAULT_AGENT_PROVIDER_PRESETS];
  const seenIds = new Set(presets.map((item) => item.id));

  if (profile !== null) {
    for (const binding of profile.providers) {
      const tier = classifyProviderEndpointTier(binding.endpointUrl);
      const isLocalFree = tier !== "cloud";
      if (!seenIds.has(binding.id)) {
        seenIds.add(binding.id);
        presets.push({
          id: binding.id,
          label: `${binding.label ?? binding.id} (${binding.modelId})`,
          kind: tier,
          model: binding.modelId,
          baseUrl: binding.endpointUrl,
          runtime: "built-in",
          isLocalFree,
          ...(binding.credentialKeyRef !== undefined
            ? { credentialKeyRef: binding.credentialKeyRef }
            : {}),
        });
      }
    }
  }

  for (const entry of pluginContributions?.llmProviders ?? []) {
    const models =
      entry.provider.models.length > 0
        ? entry.provider.models
        : [entry.provider.id];
    for (const model of models) {
      const id = buildSafePluginProviderPresetId(
        entry.pluginId,
        entry.provider.id,
        model,
        seenIds,
      );
      seenIds.add(id);
      const providerKind = entry.provider.kind ?? "local";
      const providerBaseUrl =
        entry.provider.baseUrl ?? "http://127.0.0.1/plugin";
      const isLocal =
        providerKind !== "cloud" && isLocalProviderEndpoint(providerBaseUrl);
      presets.push({
        id,
        label: `${entry.provider.label} (${model})`,
        kind: providerKind,
        model,
        baseUrl: providerBaseUrl,
        runtime: "built-in",
        isLocalFree: providerKind !== "cloud" && isLocal,
        pluginId: entry.pluginId,
        pluginProviderId: entry.provider.id,
        pluginName: entry.pluginName,
      });
    }
  }

  return presets;
}

/**
 * Returns whether a provider preset is blocked under Air-Gapped mode. Cloud
 * provider kinds are never rewritten to local; callers must surface a localized
 * blocked state and the host rejects the run with `AIR_GAP_BLOCKED`.
 *
 * @param preset Selected provider preset.
 * @param airGapped Whether Air-Gapped lockout is active.
 * @returns `true` when the preset is a cloud provider under Air-Gapped mode.
 */
export function isAgentProviderPresetBlockedByAirGap(
  preset: AgentProviderPreset,
  airGapped: boolean,
): boolean {
  return airGapped && preset.kind === "cloud";
}

/**
 * Resolves a browser-safe `AgentProviderConfig` payload suitable for passing to
 * `kveria:agent:startRun` without embedding raw credentials. Provider `kind` is
 * preserved truthfully even under Air-Gapped mode so main-process enforcement
 * can reject cloud providers with `AIR_GAP_BLOCKED`.
 *
 * @param preset Selected provider preset.
 * @param airGapped Whether Air-Gapped lockout is active.
 * @returns Structured `AgentProviderConfig`.
 */
export function buildAgentProviderConfigFromPreset(
  preset: AgentProviderPreset,
  airGapped: boolean,
): AgentProviderConfig {
  void airGapped;
  const effectiveKind = preset.kind;
  return {
    id: preset.id,
    kind: effectiveKind,
    baseUrl: preset.baseUrl,
    model: preset.model,
    featureFlags: {
      toolCalling: true,
      structuredJson: false,
      vision: false,
      prefixCacheHint: true,
    },
    ...(effectiveKind === "cloud"
      ? {
          pricing: {
            inputUsdPerMillion: 3.0,
            cachedInputUsdPerMillion: 0.75,
            outputUsdPerMillion: 15.0,
          },
        }
      : {}),
    ...(preset.pluginId !== undefined ? { pluginId: preset.pluginId } : {}),
    ...(preset.pluginProviderId !== undefined
      ? { pluginProviderId: preset.pluginProviderId }
      : {}),
    ...(preset.credentialKeyRef !== undefined
      ? { credentialKeyRef: preset.credentialKeyRef }
      : {}),
  };
}

/**
 * Estimates upfront prompt tokens and approximate USD spend for the Agent Chat
 * composer without making any network calls or relying on Node `Buffer`.
 *
 * @param inputText Current draft text in the composer.
 * @param synthesisContext Optional pending QCCE synthesis context attached.
 * @param preset Active provider preset.
 * @param airGapped Whether Air-Gapped mode is active.
 * @param locale Active UI locale (`"en"` or `"zh-CN"`).
 * @returns `AgentChatCostEstimate` ready for display in the composer pill.
 */
export function estimateComposerCost(
  inputText: string,
  synthesisContext: PendingSynthesisContext | null,
  preset: AgentProviderPreset,
  airGapped: boolean,
  locale: LocaleId,
): AgentChatCostEstimate {
  const baseSystemTokens = 320;
  const draftTokens = Math.ceil(utf8ByteLength(inputText.trim()) / 4);
  const synthesisTokens = synthesisContext?.estimatedTokens ?? 0;
  const estimatedInputTokens = Math.max(
    64,
    baseSystemTokens + draftTokens + synthesisTokens,
  );
  const estimatedOutputTokens = 1024;

  if (preset.runtime === "external-acp") {
    return {
      tier: "inline-badge",
      billingMode: "subscription",
      displayBadge:
        locale === "zh-CN"
          ? "[外部订阅 / ACP 托管]"
          : "[External Subscription / ACP Managed]",
      estimatedInputTokens,
      estimatedOutputTokens,
      estimatedMinUsd: 0,
      estimatedWorstCaseUsd: 0,
    };
  }

  if (airGapped && preset.kind === "cloud") {
    return {
      tier: "confirmation-required",
      billingMode: "api",
      displayBadge:
        locale === "zh-CN" ? "离线隔离已阻止" : "Blocked by Air-Gapped",
      estimatedInputTokens,
      estimatedOutputTokens,
      estimatedMinUsd: 0,
      estimatedWorstCaseUsd: 0,
    };
  }

  const isLocalFree = preset.isLocalFree || preset.kind !== "cloud";

  if (isLocalFree) {
    return {
      tier: "local-free",
      billingMode: "local-free",
      displayBadge:
        locale === "zh-CN"
          ? "$0.00（本地 / 内网）"
          : "$0.00 (Local / Intranet)",
      estimatedInputTokens,
      estimatedOutputTokens,
      estimatedMinUsd: 0,
      estimatedWorstCaseUsd: 0,
    };
  }

  const inputUsd = (estimatedInputTokens / 1_000_000) * 3.0;
  const worstCaseUsd = inputUsd + (estimatedOutputTokens / 1_000_000) * 15.0;
  const roundedMin = Number(inputUsd.toFixed(6));
  const roundedWorst = Number(worstCaseUsd.toFixed(4));
  return {
    tier: roundedWorst >= 0.25 ? "confirmation-required" : "inline-badge",
    billingMode: "api",
    displayBadge: `~$${roundedMin.toFixed(4)}–$${roundedWorst.toFixed(4)}`,
    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedMinUsd: roundedMin,
    estimatedWorstCaseUsd: roundedWorst,
  };
}

/**
 * Formats a USD figure for honest built-in cost badges. Never used for ACP
 * subscription/managed runs where `$0.00` would be misleading.
 *
 * @param usd Numeric USD amount.
 * @returns Formatted `$` amount with exact micro-cent precision when very small.
 */
export function formatAgentUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) {
    return "$0.00";
  }
  if (usd < 0.0001) {
    return `$${usd.toFixed(6)}`;
  }
  if (usd < 0.1) {
    return `$${usd.toFixed(4)}`;
  }
  return `$${usd.toFixed(2)}`;
}

/** Input accepted by `deriveAgentBillingBadge`. */
export interface AgentBillingBadgeInput {
  readonly runtimeKind?: string | null;
  readonly billingMode?: AgentChatBillingMode | null;
  readonly costEstimate?: AgentChatCostEstimate | null;
  readonly usageActual?: AgentChatUsageActual | null;
  readonly quotaSummary?: AgentChatQuotaSummary | null;
  readonly locale: LocaleId;
}

/** Honest billing badge classification and formatted labels for agent UI surfaces. */
export interface AgentBillingBadgeView {
  readonly kind:
    | "builtin-exact"
    | "builtin-free"
    | "acp-reported"
    | "acp-managed"
    | "acp-free";
  readonly label: string;
  readonly detail?: string;
  readonly cachedTokens?: number;
}

function readReportedAcpUsage(input: AgentBillingBadgeInput): {
  readonly reported: boolean;
  readonly totalTokens?: number;
  readonly cachedTokens?: number;
  readonly costUsd?: number;
} {
  const quota = input.quotaSummary;
  const usage = input.usageActual;
  const cachedTokens = quota?.agentReportedCachedTokens ?? usage?.cachedTokens;
  const inputTokens = quota?.agentReportedInputTokens ?? usage?.promptTokens;
  const outputTokens =
    quota?.agentReportedOutputTokens ?? usage?.completionTokens;
  const totalTokens =
    quota?.agentReportedUsedTokens ??
    usage?.totalTokens ??
    (inputTokens !== undefined || outputTokens !== undefined
      ? (inputTokens ?? 0) + (outputTokens ?? 0)
      : undefined);
  const costUsd = quota?.agentReportedCostUsd;
  const reported =
    totalTokens !== undefined ||
    cachedTokens !== undefined ||
    costUsd !== undefined ||
    inputTokens !== undefined ||
    outputTokens !== undefined;
  return {
    reported,
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

/**
 * Derives an honest billing badge for Built-in Agent vs. external ACP runs.
 * Built-in agents show exact upfront/actual USD plus provider-reported
 * `cached_tokens`; ACP agents show `ACP Reported Usage` when the adapter
 * supplies usage or `[External Subscription / ACP Managed]` otherwise, and
 * never fabricate `$0.00` for subscription-managed runs.
 *
 * @param input Runtime kind, billing mode, estimate, usage, and quota summary.
 * @returns Honest badge view with label, optional detail, and cached tokens.
 */
export function deriveAgentBillingBadge(
  input: AgentBillingBadgeInput,
): AgentBillingBadgeView {
  const runtime = normalizeAgentRuntimeKind(input.runtimeKind);
  const billingMode = input.billingMode ?? input.usageActual?.billingMode;
  const quota = input.quotaSummary ?? input.usageActual?.quotaSummary ?? null;
  const isAcp =
    runtime === "external-acp" ||
    billingMode === "acp-reported" ||
    billingMode === "subscription" ||
    quota !== null;

  if (isAcp) {
    const acpFree =
      billingMode === "local-free" ||
      billingMode === "intranet-free" ||
      quota?.mode === "local-free" ||
      quota?.mode === "intranet-free";
    const reported = readReportedAcpUsage(input);
    const cachedTokens = reported.cachedTokens;
    if (acpFree) {
      const label =
        quota?.displayBadge ??
        (input.locale === "zh-CN" ? "$0.00（本地 ACP）" : "$0.00 (Local ACP)");
      const detailParts: string[] = [];
      if (reported.totalTokens !== undefined) {
        detailParts.push(`${reported.totalTokens} tokens`);
      }
      if (cachedTokens !== undefined) {
        detailParts.push(`cached_tokens: ${cachedTokens}`);
      }
      const detail = detailParts.join(" · ");
      return {
        kind: "acp-free",
        label,
        ...(detail.length > 0 ? { detail } : {}),
        ...(cachedTokens !== undefined ? { cachedTokens } : {}),
      };
    }
    if (reported.reported) {
      const parts: string[] = [];
      if (reported.totalTokens !== undefined) {
        parts.push(`${reported.totalTokens} tokens`);
      }
      if (cachedTokens !== undefined) {
        parts.push(`cached_tokens: ${cachedTokens}`);
      }
      if (reported.costUsd !== undefined) {
        parts.push(formatAgentUsd(reported.costUsd));
      }
      return {
        kind: "acp-reported",
        label: input.locale === "zh-CN" ? "ACP 上报用量" : "ACP Reported Usage",
        ...(parts.length > 0 ? { detail: parts.join(" · ") } : {}),
        ...(cachedTokens !== undefined ? { cachedTokens } : {}),
      };
    }
    return {
      kind: "acp-managed",
      label:
        input.locale === "zh-CN"
          ? "[外部订阅 / ACP 托管]"
          : "[External Subscription / ACP Managed]",
      ...(cachedTokens !== undefined ? { cachedTokens } : {}),
    };
  }

  const builtInFree =
    billingMode === "local-free" ||
    billingMode === "intranet-free" ||
    input.costEstimate?.tier === "local-free";
  const usageUsd = input.usageActual?.estimatedActualUsd;
  const cachedTokens =
    input.usageActual?.cachedTokens ??
    input.usageActual?.quotaSummary?.agentReportedCachedTokens;
  if (builtInFree && (usageUsd === undefined || usageUsd === 0)) {
    const label =
      input.costEstimate?.displayBadge ??
      (input.locale === "zh-CN"
        ? "$0.00（本地 / 内网）"
        : "$0.00 (Local / Intranet)");
    return {
      kind: "builtin-free",
      label,
      ...(cachedTokens !== undefined
        ? { detail: `cached_tokens: ${cachedTokens}`, cachedTokens }
        : {}),
    };
  }

  const label =
    input.costEstimate?.displayBadge ??
    (usageUsd !== undefined
      ? formatAgentUsd(usageUsd)
      : input.locale === "zh-CN"
        ? "内置 · 按量计费"
        : "Built-in · Metered USD");
  const detailParts: string[] = [];
  if (usageUsd !== undefined) {
    detailParts.push(formatAgentUsd(usageUsd));
  }
  if (cachedTokens !== undefined) {
    detailParts.push(`cached_tokens: ${cachedTokens}`);
  }
  return {
    kind: "builtin-exact",
    label,
    ...(detailParts.length > 0 ? { detail: detailParts.join(" · ") } : {}),
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
  };
}

/**
 * Derives the two-tier trust boundary for an approval card. Prefers typed
 * runner metadata and falls back safely for legacy events.
 *
 * @param approval Approval card item or request fields.
 * @returns `"vault-confined-mcp"` or `"external-agent-host-access"`.
 */
export function deriveAgentApprovalTrustBoundary(
  approval: Pick<
    AgentChatApprovalItem,
    "trustBoundary" | "operationKind" | "capability" | "toolName"
  >,
): AgentChatApprovalTrustBoundary {
  if (approval.trustBoundary !== undefined) {
    return approval.trustBoundary;
  }
  const toolName = (approval.toolName ?? "").toLowerCase();
  const capability = approval.capability.toLowerCase();
  if (
    toolName.includes("kveria-local-mcp") ||
    toolName.startsWith("kvcs_") ||
    toolName.startsWith("vault_") ||
    capability.startsWith("vault:") ||
    capability.startsWith("prompt:")
  ) {
    return "vault-confined-mcp";
  }
  return "external-agent-host-access";
}

/**
 * Returns the localized two-tier trust badge label for approval cards.
 *
 * @param boundary Trust boundary classification.
 * @param locale Active UI locale.
 * @returns Exact badge label including square brackets.
 */
export function getAgentApprovalTrustBadgeLabel(
  boundary: AgentChatApprovalTrustBoundary,
  locale: LocaleId,
): string {
  if (boundary === "vault-confined-mcp") {
    return locale === "zh-CN"
      ? "[Vault 受控 MCP 工具]"
      : "[Vault-Confined MCP Tool]";
  }
  return locale === "zh-CN"
    ? "[外部 Agent 主机访问]"
    : "[External Agent Host Access]";
}

/**
 * Maps a `citations` stream event payload into unified `AgentChatCitationItem`
 * entries while linking against existing `EvidenceCard` records when available.
 *
 * @param eventCitations `evidenceCards` and optional `l0Spans` from `kveria:agent:event`.
 * @param existingCards Current workbench `evidenceCards` catalog.
 * @returns Normalized `AgentChatCitationItem` array.
 */
export function normalizeStreamCitations(
  eventCitations: {
    readonly evidenceCards: readonly {
      readonly id: string;
      readonly sourceId: string;
      readonly commitSeq: number;
      readonly startOffset: number;
      readonly endOffset: number;
      readonly quoteHash: string;
      readonly excerpt: string;
    }[];
    readonly l0Spans?: readonly {
      readonly docId: string;
      readonly relativePath: string;
      readonly charStart: number;
      readonly charEnd: number;
      readonly quote: string;
      readonly quoteSha256: string;
    }[];
  },
  existingCards: readonly EvidenceCard[],
): readonly AgentChatCitationItem[] {
  const out: AgentChatCitationItem[] = [];
  const seenKeys = new Set<string>();

  for (const card of eventCitations.evidenceCards) {
    const safeSourceId = typeof card.sourceId === "string" ? card.sourceId : "";
    const matched = existingCards.find(
      (existing) =>
        existing.id === card.id ||
        (existing.quoteSha256 === card.quoteHash &&
          safeSourceId.length > 0 &&
          existing.sourcePath.endsWith(safeSourceId)),
    );
    const title =
      matched?.title ??
      (safeSourceId.split(/[\\/]/).pop() || safeSourceId || card.id);
    const sourcePath = matched?.sourcePath ?? safeSourceId;
    const dedupKey = `${sourcePath}:${card.startOffset}:${card.endOffset}:${card.quoteHash}`;
    if (seenKeys.has(dedupKey)) {
      continue;
    }
    seenKeys.add(dedupKey);
    out.push({
      id: card.id,
      title,
      sourcePath,
      quote: card.excerpt,
      quoteSha256: card.quoteHash,
      charStart: card.startOffset,
      charEnd: card.endOffset,
      ...(matched !== undefined ? { evidenceCardId: matched.id } : {}),
    });
  }

  for (let i = 0; i < (eventCitations.l0Spans?.length ?? 0); i += 1) {
    const span = eventCitations.l0Spans![i]!;
    const matched = existingCards.find(
      (existing) =>
        existing.quoteSha256 === span.quoteSha256 ||
        existing.sourcePath.endsWith(span.relativePath),
    );
    const dedupKey = `${span.relativePath}:${span.charStart}:${span.charEnd}:${span.quoteSha256}`;
    if (seenKeys.has(dedupKey)) {
      continue;
    }
    seenKeys.add(dedupKey);
    const title = span.relativePath.split(/[\\/]/).pop() || span.relativePath;
    out.push({
      id: `l0-${span.docId}-${span.charStart}-${i}`,
      title,
      sourcePath: span.relativePath,
      quote: span.quote,
      quoteSha256: span.quoteSha256,
      charStart: span.charStart,
      charEnd: span.charEnd,
      docId: span.docId,
      ...(matched !== undefined ? { evidenceCardId: matched.id } : {}),
    });
  }

  return out;
}
