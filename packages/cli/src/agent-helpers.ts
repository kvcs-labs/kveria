import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import {
  BUILTIN_ACP_REGISTRY,
  createAgentSessionRunner,
  mergeAcpRegistries,
  redactTextK10,
  SkillCatalog,
  type AcpClientConfig,
  type AcpPermissionContext,
  type AcpRegistryEntry,
  type AgentApprovalDecision,
  type AgentApprovalRequest,
  type AgentExternalFetchExecutor,
  type AgentFetchFn,
  type AgentProcessSpawnExecutor,
  type AgentRunnerCostConfirmationHandler,
  type AgentSessionRunner,
  type CommandExecutionOutcome,
  type CoreCommandResult,
  type KveriaAcpClient,
  type RequestPermissionResponse,
  type Stream,
} from "@kveria/agent";
import {
  normalizeProfileConfig,
  resolveKveriaPaths,
  resolveProfilePaths,
  resolveVaultStoragePaths,
  type AgentProviderConfig,
  type AgentProviderKind,
  type EnvMap,
  type EvidenceCard,
  type LlmProviderBinding,
  type ProfileConfig,
  type StandardFetchFn,
  type StratifiedCostEstimate,
  type VaultManifest,
} from "@kveria/core";
import { createMcpClientManager, type McpClientManager } from "@kveria/mcp";
import type { L0SourceSpan } from "@kveria/retrieval";
import {
  loadValidatedVaultManifestWithPath,
  type LoadedVaultManifestContext,
} from "./vault-commands.ts";

/** Injectable I/O, transport, and approval hooks for deterministic CLI testing. */
export interface CliAgentHooks {
  readonly fetchFn?: AgentFetchFn;
  readonly acpRegistry?: readonly AcpRegistryEntry[];
  readonly acpClientFactory?: (config: AcpClientConfig) => KveriaAcpClient;
  readonly acpStreamFactory?: (input: {
    readonly adapter: AcpRegistryEntry;
    readonly cwd: string;
    readonly vaultId: string;
    readonly sessionId: string;
  }) => Stream | undefined;
  readonly onAcpPermissionRequest?: (
    context: AcpPermissionContext,
    runContext: {
      readonly vaultId: string;
      readonly sessionId: string;
      readonly runId: string;
    },
  ) => Promise<RequestPermissionResponse> | RequestPermissionResponse;
  readonly processSpawnExecutor?: AgentProcessSpawnExecutor;
  readonly externalFetchExecutor?: AgentExternalFetchExecutor;
  readonly nowIso?: () => string;
  readonly stdin?: Readable;
  readonly stdout?: Writable;
  readonly stderr?: Writable;
  readonly streamLive?: boolean;
  readonly isTty?: boolean;
  readonly promptConfirm?: (
    promptText: string,
  ) => Promise<string | null> | string | null;
}

/** Normalized K-5 grounded citation summary surfaced by `kveria ask` and `kveria chat`. */
export interface CliCitationSummary {
  readonly docId: string;
  readonly sourcePath?: string;
  readonly charStart: number;
  readonly charEnd: number;
  readonly quoteSha256: string;
  readonly quote: string;
  readonly origin: "qcce-l1" | "l0-fts5" | "l0-span";
}

/**
 * Reads the default user profile from `$KVERIA_CONFIG_PATH/profiles/default/profile.json` if present.
 *
 * @param env Environment variable overrides used to resolve the profile directory.
 * @returns Normalized profile configuration or `null` when absent.
 */
export function readCliProfileConfig(
  env: EnvMap = process.env,
): ProfileConfig | null {
  const { profileFile } = resolveProfilePaths("default", env);
  if (!existsSync(profileFile)) {
    return null;
  }
  const raw = readFileSync(profileFile, "utf8");
  const parsed: unknown = JSON.parse(raw);
  return normalizeProfileConfig(parsed);
}

/**
 * Resolves an explicit `<vault>` argument or discovers the sole/recent Vault
 * from `$KVERIA_VAULT_PATH` and the default profile for `kveria chat`.
 *
 * @param vaultArg Optional Vault identifier or manifest path.
 * @param env Environment variable overrides.
 * @returns Validated Vault manifest context.
 * @throws {Error} When no Vault can be uniquely resolved.
 */
export function resolveCliVaultContext(
  vaultArg: string | undefined,
  env: EnvMap = process.env,
): LoadedVaultManifestContext {
  if (vaultArg !== undefined && vaultArg.trim().length > 0) {
    return loadValidatedVaultManifestWithPath(vaultArg, env);
  }

  const profile = readCliProfileConfig(env);
  if (profile !== null) {
    for (const recentId of profile.recentVaultIds) {
      try {
        return loadValidatedVaultManifestWithPath(recentId, env);
      } catch {
        // Try next recent vault ID.
      }
    }
  }

  const { defaultVaultsDir } = resolveKveriaPaths(env);
  if (existsSync(defaultVaultsDir)) {
    const candidates: string[] = [];
    for (const entry of readdirSync(defaultVaultsDir, {
      withFileTypes: true,
    })) {
      if (
        entry.isFile() &&
        (entry.name.endsWith(".vault.jsonc") || entry.name.endsWith(".jsonc"))
      ) {
        candidates.push(join(defaultVaultsDir, entry.name));
      } else if (entry.isDirectory()) {
        const nested = join(
          defaultVaultsDir,
          entry.name,
          `${entry.name}.vault.jsonc`,
        );
        if (existsSync(nested)) {
          candidates.push(nested);
        }
      }
    }
    if (candidates.length === 1) {
      return loadValidatedVaultManifestWithPath(candidates[0]!, env);
    }
    if (candidates.length > 1) {
      throw new Error(
        `Multiple vaults found in ${defaultVaultsDir}. Specify <vault> explicitly or via --vault <vault>.`,
      );
    }
  }

  throw new Error(
    "Missing <vault> argument and no active or default Vault was found. Pass <vault> or create one with 'kveria vault create <name>'.",
  );
}

function isPrivateIpv4(host: string): boolean {
  const octets = host.split(".").map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n))) {
    return false;
  }
  const [a, b] = octets as [number, number, number, number];
  if (a === 10 || a === 127 || a === 0) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  return false;
}

/**
 * Classifies an OpenAI-compatible base URL into `"local"`, `"intranet"`, or
 * `"cloud"` for Air-Gapped enforcement and `$0` honesty badges.
 *
 * @param baseUrl HTTP(S) provider endpoint URL.
 * @returns Classified `AgentProviderKind`.
 */
export function classifyEndpointKind(baseUrl: string): AgentProviderKind {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return "cloud";
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".localhost")
  ) {
    return "local";
  }
  if (host.endsWith(".local") || host.endsWith(".internal")) {
    return "intranet";
  }
  if (isIP(host) === 4 && isPrivateIpv4(host)) {
    return "intranet";
  }
  if (
    isIP(host) === 6 &&
    (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe8"))
  ) {
    return "intranet";
  }
  return "cloud";
}

function normalizeEnvKeySuffix(keyRef: string): string {
  return keyRef
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_");
}

function resolveApiKeyFromEnv(
  env: EnvMap,
  credentialKeyRef?: string,
): string | undefined {
  if (credentialKeyRef !== undefined && credentialKeyRef.trim().length > 0) {
    const specificKey = `KVERIA_CREDENTIAL_${normalizeEnvKeySuffix(credentialKeyRef)}`;
    const specific = env[specificKey]?.trim();
    if (specific !== undefined && specific.length > 0) {
      return specific;
    }
  }
  const kveriaKey = env.KVERIA_API_KEY?.trim();
  if (kveriaKey !== undefined && kveriaKey.length > 0) {
    return kveriaKey;
  }
  const openAiKey = env.OPENAI_API_KEY?.trim();
  if (openAiKey !== undefined && openAiKey.length > 0) {
    return openAiKey;
  }
  return undefined;
}

function createOriginScopedAuthFetch(
  baseFetch: StandardFetchFn,
  expectedOrigin: string,
  apiKey: string,
  headerName = "Authorization",
): StandardFetchFn {
  return (url: string, init?: RequestInit): Promise<Response> => {
    let targetOrigin: string | undefined;
    try {
      targetOrigin = new URL(url).origin;
    } catch {
      targetOrigin = undefined;
    }
    if (targetOrigin !== expectedOrigin) {
      return baseFetch(url, init);
    }
    const headers = new Headers(init?.headers);
    if (!headers.has(headerName)) {
      headers.set(
        headerName,
        headerName.toLowerCase() === "authorization"
          ? `Bearer ${apiKey}`
          : apiKey,
      );
    }
    return baseFetch(url, { ...init, headers });
  };
}

/** Resolved built-in provider, scoped fetch transport, and K-10 secret list. */
export interface ResolvedCliProviderResult {
  readonly provider?: AgentProviderConfig;
  readonly fetchFn?: AgentFetchFn;
  readonly knownSecrets: readonly string[];
  readonly error?: string;
}

/**
 * Resolves the active `AgentProviderConfig` from CLI flags, profile bindings,
 * and standard environment variables without storing or logging raw secrets.
 *
 * @param params Flag overrides, profile config, env map, and optional fetch hook.
 * @returns Resolved provider, origin-scoped fetch wrapper, and secrets to scrub.
 */
export function resolveCliAgentProvider(params: {
  readonly profile: ProfileConfig | null;
  readonly providerId?: string;
  readonly model?: string;
  readonly baseUrl?: string;
  readonly airGapped: boolean;
  readonly env: EnvMap;
  readonly baseFetch?: AgentFetchFn;
}): ResolvedCliProviderResult {
  const { profile, env } = params;
  const knownSecrets: string[] = [];

  let binding: LlmProviderBinding | undefined;
  if (params.providerId !== undefined) {
    binding = profile?.providers.find((p) => p.id === params.providerId);
    if (
      binding === undefined &&
      params.baseUrl === undefined &&
      params.model === undefined
    ) {
      return {
        knownSecrets,
        error: `Provider "${params.providerId}" was not found in profile. Pass --base-url and --model to configure an ad-hoc endpoint.`,
      };
    }
  } else if (profile !== null && profile.providers.length > 0) {
    binding =
      profile.providers.find((p) => p.id === profile.activeProviderId) ??
      profile.providers[0];
  }

  const rawBaseUrl = (
    params.baseUrl ??
    binding?.endpointUrl ??
    env.KVERIA_AGENT_BASE_URL ??
    env.OPENAI_BASE_URL ??
    ""
  ).trim();
  const rawModel = (
    params.model ??
    binding?.modelId ??
    env.KVERIA_AGENT_MODEL ??
    env.OPENAI_MODEL ??
    ""
  ).trim();

  if (rawBaseUrl.length === 0 || rawModel.length === 0) {
    return {
      knownSecrets,
      error:
        "No LLM provider configured. Pass --base-url <url> --model <id>, configure a provider in profile.json, or set KVERIA_AGENT_BASE_URL / KVERIA_AGENT_MODEL.",
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawBaseUrl);
  } catch {
    return {
      knownSecrets,
      error: `Invalid provider base URL: "${rawBaseUrl}". Expected http:// or https:// URL.`,
    };
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return {
      knownSecrets,
      error: `Unsupported provider URL scheme "${parsedUrl.protocol}". Only http: and https: are allowed.`,
    };
  }
  if (parsedUrl.username.length > 0 || parsedUrl.password.length > 0) {
    return {
      knownSecrets,
      error:
        "Embedded URL credentials (userinfo) are prohibited in provider base URLs.",
    };
  }

  const kind = classifyEndpointKind(rawBaseUrl);
  const providerId = params.providerId ?? binding?.id ?? `cli-${kind}`;
  if (params.airGapped && kind === "cloud") {
    return {
      knownSecrets,
      error: `AIR_GAP_BLOCKED: Cloud provider "${providerId}" is blocked while Air-Gapped mode is active.`,
    };
  }

  const apiKey = resolveApiKeyFromEnv(env, binding?.credentialKeyRef);
  if (apiKey !== undefined) {
    knownSecrets.push(apiKey);
  }

  const underlyingFetch = (params.baseFetch ??
    globalThis.fetch) as StandardFetchFn;
  const fetchFn: AgentFetchFn =
    apiKey !== undefined
      ? createOriginScopedAuthFetch(underlyingFetch, parsedUrl.origin, apiKey)
      : (params.baseFetch ?? globalThis.fetch);

  const provider: AgentProviderConfig = {
    id: providerId,
    kind,
    baseUrl: rawBaseUrl,
    model: rawModel,
    featureFlags: {
      toolCalling: true,
      structuredJson: false,
      vision: false,
      prefixCacheHint: true,
    },
    ...(kind === "cloud"
      ? {
          pricing: {
            inputUsdPerMillion: 1.0,
            outputUsdPerMillion: 3.0,
            cachedInputUsdPerMillion: 0.25,
          },
        }
      : {}),
    ...(binding?.credentialKeyRef !== undefined
      ? { credentialKeyRef: binding.credentialKeyRef }
      : {}),
  };

  return {
    provider,
    fetchFn,
    knownSecrets,
  };
}

/**
 * Resolves an ACP adapter entry from the merged built-in and custom registries.
 *
 * @param adapterId Requested ACP adapter identifier.
 * @param customRegistry Optional intranet or custom ACP adapter definitions.
 * @returns Matching ACP adapter entry or a descriptive validation error message.
 */
export function resolveCliAcpAdapter(
  adapterId: string | undefined,
  customRegistry?: readonly AcpRegistryEntry[],
): { readonly adapter?: AcpRegistryEntry; readonly error?: string } {
  const merged = mergeAcpRegistries(BUILTIN_ACP_REGISTRY, customRegistry ?? []);
  if (adapterId === undefined || adapterId.trim().length === 0) {
    const names = merged.map((entry) => entry.id).join(", ");
    return {
      error: `ACP runtime requires --adapter <id>. Available adapters: ${names}`,
    };
  }
  const found = merged.find((entry) => entry.id === adapterId.trim());
  if (found === undefined) {
    const names = merged.map((entry) => entry.id).join(", ");
    return {
      error: `Unknown ACP adapter "${adapterId}". Available adapters: ${names}`,
    };
  }
  return { adapter: found };
}

/**
 * Instantiates a Vault + user-scoped `SkillCatalog` without mutating disk.
 *
 * @param vaultBaseDir Resolved base directory containing `.kveria/skills`.
 * @param vaultId Active Vault identifier.
 * @param env Environment variable overrides.
 * @returns Initialized skill catalog instance.
 */
export function createCliSkillCatalog(
  vaultBaseDir: string,
  vaultId: string,
  env: EnvMap,
): SkillCatalog {
  return new SkillCatalog({
    discoveryOptions: {
      env,
      vaultDir: vaultBaseDir,
      vaultId,
    },
  });
}

/**
 * Instantiates a capability-gated `McpClientManager` for `/mcp` slash commands.
 *
 * @param params Vault identifier, air-gapped flag, active profile, and environment overrides.
 * @returns Configured `McpClientManager` enforcing policy constraints.
 */
export function createCliMcpManager(params: {
  readonly vaultId: string;
  readonly airGapped: boolean;
  readonly profile: ProfileConfig | null;
  readonly env: EnvMap;
}): McpClientManager {
  return createMcpClientManager({
    env: params.env,
    policy: {
      globalPluginsEnabled: params.profile?.globalPluginsEnabled ?? true,
      profileGrants: {
        "process:spawn": "prompt",
        "network:outbound": params.airGapped ? "deny" : "prompt",
        "mcp:client": "allow",
      },
      activeVaultId: params.vaultId,
      airGappedIntranetOnly: params.airGapped,
    },
  });
}

/**
 * Instantiates the shared Core Session Runner configured for CLI execution.
 *
 * @param params Vault manifest context, profile, air-gap/approval policy, provider defaults, and hooks.
 * @returns Shared `AgentSessionRunner` wired with CLI capability and cost policies.
 */
export function createCliAgentRunner(params: {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly profile: ProfileConfig | null;
  readonly airGapped: boolean;
  readonly approveWrites: boolean;
  readonly autoConfirm: boolean;
  readonly defaultProvider?: AgentProviderConfig;
  readonly skillCatalog: SkillCatalog;
  readonly knownSecrets: readonly string[];
  readonly fetchFn?: AgentFetchFn;
  readonly env: EnvMap;
  readonly hooks?: CliAgentHooks;
  readonly onConfirmCost?: AgentRunnerCostConfirmationHandler;
}): AgentSessionRunner {
  const effectiveProfile: ProfileConfig | null = params.airGapped
    ? params.profile !== null
      ? { ...params.profile, airGapped: true }
      : {
          schemaVersion: 1,
          id: "default",
          locale: "en",
          theme: "system",
          vimPreviewEnabled: false,
          recentVaultIds: [params.manifest.id],
          providers: [],
          keymapOverrides: {},
          airGapped: true,
        }
    : params.profile;

  return createAgentSessionRunner({
    env: params.env,
    nowIso: params.hooks?.nowIso,
    getActiveVault: () => ({
      manifest: params.manifest,
      manifestPath: params.manifestPath,
    }),
    getActiveProfile: () => effectiveProfile,
    defaultProvider: params.defaultProvider,
    skillCatalog: params.skillCatalog,
    knownSecrets: params.knownSecrets,
    fetchFn: params.fetchFn ?? params.hooks?.fetchFn,
    acpRegistry: params.hooks?.acpRegistry,
    acpClientFactory: params.hooks?.acpClientFactory,
    acpStreamFactory: params.hooks?.acpStreamFactory,
    onAcpPermissionRequest: params.hooks?.onAcpPermissionRequest,
    processSpawnExecutor: params.hooks?.processSpawnExecutor,
    externalFetchExecutor: params.hooks?.externalFetchExecutor,
    onConfirmCost: params.onConfirmCost,
    capabilityPolicy: {
      vaultRead: "allow",
      vaultWrite:
        params.approveWrites || params.autoConfirm ? "allow" : "prompt",
      promptPropose:
        params.approveWrites || params.autoConfirm ? "allow" : "prompt",
      processSpawn: params.autoConfirm ? "allow" : "prompt",
      networkOutbound: params.airGapped
        ? "deny"
        : params.autoConfirm
          ? "allow"
          : "prompt",
    },
  });
}

/**
 * Parses an interactive `[y/N/session]` approval input into `AgentApprovalDecision`.
 *
 * @param raw Raw user input string read from terminal/prompter.
 * @returns Normalized `AgentApprovalDecision` (`approve_once`, `allow_session`, or `deny`).
 */
export function parseApprovalPromptAnswer(
  raw: string | null | undefined,
): AgentApprovalDecision {
  const trimmed = (raw ?? "").trim().toLowerCase();
  if (trimmed === "y" || trimmed === "yes" || trimmed === "once") {
    return "approve_once";
  }
  if (
    trimmed === "s" ||
    trimmed === "session" ||
    trimmed === "a" ||
    trimmed === "always"
  ) {
    return "allow_session";
  }
  return "deny";
}

/**
 * Parses an interactive `[y/N]` confirmation answer into a boolean.
 *
 * @param raw Raw user input string.
 * @returns `true` only when the user explicitly confirms with `y` or `yes`.
 */
export function parseYesNoAnswer(raw: string | null | undefined): boolean {
  const trimmed = (raw ?? "").trim().toLowerCase();
  return trimmed === "y" || trimmed === "yes";
}

/**
 * Prompts interactively for a pending `approval_required` decision.
 *
 * @param approval Approval request descriptor emitted by `AgentSessionRunner`.
 * @param askLine Line-prompt callback returning user input.
 * @param knownSecrets Secrets redacted via K-10 prior to displaying summaries.
 * @returns Resolved `AgentApprovalDecision`.
 */
export async function promptInteractiveApproval(
  approval: AgentApprovalRequest,
  askLine: (prompt: string) => Promise<string | null>,
  knownSecrets: readonly string[],
): Promise<AgentApprovalDecision> {
  const safeSummary = redactTextK10(approval.summary, knownSecrets);
  const targetSuffix =
    approval.target !== undefined
      ? ` -> ${redactTextK10(approval.target, knownSecrets)}`
      : "";
  const answer = await askLine(
    `[approval] ${approval.capability}: ${safeSummary}${targetSuffix} [y(once)/s(session)/N(deny)]: `,
  );
  return parseApprovalPromptAnswer(answer);
}

/**
 * Prompts interactively when `costEstimate.tier === "confirmation-required"`.
 *
 * @param estimate Stratified pre-turn cost estimate.
 * @param askLine Line-prompt callback returning user input.
 * @returns `true` when the user authorizes the estimated spend.
 */
export async function promptInteractiveCostConfirmation(
  estimate: StratifiedCostEstimate,
  askLine: (prompt: string) => Promise<string | null>,
): Promise<boolean> {
  const answer = await askLine(
    `[cost] Estimated turn cost ${estimate.displayBadge} (~${estimate.estimatedInputTokens} in / up to ${estimate.estimatedOutputTokens} out tokens). Proceed? [y/N]: `,
  );
  return parseYesNoAnswer(answer);
}

/**
 * Deduplicates K-5 citations from `EvidenceCard`s and `L0SourceSpan`s.
 *
 * @param evidenceCards Grounded QCCE/FTS5 evidence cards from retrieval or run events.
 * @param l0Spans Optional L0 source spans surfaced directly from unextracted notes.
 * @param knownSecrets Secret values scrubbed from excerpts and doc identifiers.
 * @returns Deduplicated K-5 citation summaries.
 */
export function collectK5Citations(
  evidenceCards: readonly EvidenceCard[],
  l0Spans: readonly L0SourceSpan[] = [],
  knownSecrets: readonly string[] = [],
): CliCitationSummary[] {
  const out: CliCitationSummary[] = [];
  const seen = new Set<string>();

  for (const card of evidenceCards) {
    const docId = redactTextK10(card.sourceId, knownSecrets);
    const key = `${docId}:${card.startOffset}:${card.endOffset}:${card.quoteHash}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push({
      docId,
      charStart: card.startOffset,
      charEnd: card.endOffset,
      quoteSha256: card.quoteHash,
      quote: redactTextK10(card.excerpt, knownSecrets),
      origin: card.commitSeq > 0 ? "qcce-l1" : "l0-fts5",
    });
  }

  for (const span of l0Spans) {
    const docId = redactTextK10(span.docId, knownSecrets);
    const key = `${docId}:${span.startOffset}:${span.endOffset}:${span.quoteSha256}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push({
      docId,
      sourcePath: redactTextK10(span.relativePath, knownSecrets),
      charStart: span.startOffset,
      charEnd: span.endOffset,
      quoteSha256: span.quoteSha256,
      quote: redactTextK10(span.quote, knownSecrets),
      origin: "l0-span",
    });
  }

  return out;
}

/**
 * Formats a validated `CommandExecutionOutcome` for human-readable CLI output.
 *
 * @param outcome Schema-validated outcome from `CommandCatalog.execute`.
 * @param knownSecrets Secrets redacted before formatting terminal lines.
 * @returns Human-readable multi-line formatted text.
 */
export function formatCommandOutcomeText(
  outcome: CommandExecutionOutcome<CoreCommandResult>,
  knownSecrets: readonly string[] = [],
): string {
  if (!outcome.ok) {
    const details = outcome.errors
      .map((err) => `  - [${err.code}] ${err.field}: ${err.message}`)
      .join("\n");
    return `${redactTextK10(outcome.message, knownSecrets)}\n${details ? `${details}\n` : ""}`;
  }

  const lines: string[] = [redactTextK10(outcome.result.summary, knownSecrets)];
  const res = outcome.result;
  if (res.command === "session" && res.action === "list" && res.sessions) {
    for (const item of res.sessions) {
      const marker = item.isActive ? "*" : " ";
      lines.push(
        `  ${marker} ${item.session.id} (${item.session.runtimeKind}, turns=${item.turnCount}) - ${redactTextK10(item.session.title, knownSecrets)}`,
      );
    }
  } else if (
    res.command === "goal" &&
    res.goal !== null &&
    res.goal.checklist.length > 0
  ) {
    for (const item of res.goal.checklist) {
      lines.push(`  - [${item.done ? "x" : " "}] (${item.id}) ${item.label}`);
    }
  } else if (res.command === "skills" && res.action === "list" && res.skills) {
    for (const s of res.skills) {
      lines.push(
        `  - ${s.name}${s.active ? " [active]" : ""} (${s.sourceKind}): ${s.description}`,
      );
    }
  } else if (res.command === "mcp" && res.action === "list" && res.servers) {
    for (const srv of res.servers) {
      lines.push(
        `  - ${srv.id} [${srv.status}] (${srv.transportType}, ${srv.tools.length} tools): ${srv.target}`,
      );
    }
  } else if (res.command === "mcp" && res.action === "tools" && res.tools) {
    for (const tool of res.tools) {
      lines.push(
        `  - ${tool.qualifiedName}: ${tool.description ?? "(no description)"}`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Computes a best-effort `vault.sqlite` existence hint for honest CLI output.
 *
 * @param vaultId Target Vault identifier.
 * @param env Environment variable overrides.
 * @returns `true` if `vault.sqlite` exists on disk under resolved storage paths.
 */
export function hasReconciledVaultDatabase(
  vaultId: string,
  env: EnvMap,
): boolean {
  const { databaseFile } = resolveVaultStoragePaths(vaultId, env);
  return existsSync(databaseFile);
}

/**
 * Extracts `dirname(manifestPath)` cleanly for skill/tool scoping.
 *
 * @param manifestPath Absolute path to the Vault `.vault.jsonc` manifest.
 * @returns Parent Vault root directory path.
 */
export function resolveVaultDirFromManifestPath(manifestPath: string): string {
  return dirname(manifestPath);
}
