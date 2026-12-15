import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { isAbsolute, relative, resolve } from "node:path";
import {
  AgentRuntimeError,
  resolveVaultStoragePaths,
  type AgentProviderConfig,
  type EnvMap,
  type VaultFileGroup,
  type VaultManifest,
} from "@kveria/core";
import {
  createOpenAiL1DocumentExtractor,
  type AgentFetchFn,
} from "@kveria/agent";
import {
  createL1ExtractionQueue,
  estimateL1ExtractionBatch,
  type L1ExtractionBatchPlan,
  type L1ExtractionJobResult,
} from "@kveria/retrieval";
import {
  openKvcsVaultLedger,
  openVaultDatabase,
  type KvcsVaultLedger,
  type VaultDatabase,
} from "@kveria/storage";
import {
  parseYesNoAnswer,
  readCliProfileConfig,
  resolveCliAgentProvider,
  type CliAgentHooks,
} from "./agent-helpers.ts";
import { readFlagValue } from "./flag-utils.ts";
import type { CliExecutionResult } from "./types.ts";
import {
  closeVaultHandles,
  loadValidatedVaultManifestWithPath,
  resolveSourceRootUri,
} from "./vault-commands.ts";

const VAULT_EXTRACT_USAGE =
  "Usage: kveria vault extract <vault> [--dry-run] [--yes] [--source-id <id>] [--parent-dir <dir>] [--group <id|name>] [--doc-id <id>] [--provider <id>] [--model <id>] [--base-url <url>] [--air-gapped] [--max-budget-usd <usd>] [--json]";

/** Structured JSON error envelope emitted by `kveria vault extract --json`. */
export interface VaultExtractCliErrorReport {
  readonly ok: false;
  readonly action: "vault-extract";
  readonly vaultId?: string;
  readonly dryRun: boolean;
  readonly plan?: L1ExtractionBatchPlan;
  readonly error: {
    readonly code: string;
    readonly message: string;
  };
}

/** Structured JSON report emitted by a real `kveria vault extract` execution. */
export interface VaultExtractCliRunReport extends L1ExtractionJobResult {
  readonly ok: true;
  readonly action: "vault-extract";
  readonly vaultId: string;
  readonly dryRun: false;
  readonly providerConfigured: boolean;
  readonly warning?: string;
}

/** Structured JSON report emitted by `kveria vault extract --dry-run --json`. */
export interface VaultExtractCliDryRunReport extends L1ExtractionBatchPlan {
  readonly ok: true;
  readonly action: "vault-extract";
  readonly vaultId: string;
  readonly providerConfigured: boolean;
  readonly plan: L1ExtractionBatchPlan;
  readonly warning?: string;
}

function formatExtractError(
  code: string,
  message: string,
  asJson: boolean,
  extra?: {
    readonly vaultId?: string;
    readonly dryRun?: boolean;
    readonly plan?: L1ExtractionBatchPlan;
  },
): CliExecutionResult {
  if (asJson) {
    const payload: VaultExtractCliErrorReport = {
      ok: false,
      action: "vault-extract",
      ...(extra?.vaultId !== undefined ? { vaultId: extra.vaultId } : {}),
      dryRun: extra?.dryRun ?? false,
      ...(extra?.plan !== undefined ? { plan: extra.plan } : {}),
      error: { code, message },
    };
    return {
      exitCode: 1,
      stdout: `${JSON.stringify(payload, null, 2)}\n`,
      stderr: "",
    };
  }
  return { exitCode: 1, stdout: "", stderr: `${message}\n` };
}

function createUnconfiguredEstimateProvider(
  airGapped: boolean,
  modelOverride?: string,
): AgentProviderConfig {
  if (airGapped) {
    return {
      id: "local-default",
      kind: "local",
      baseUrl: "http://127.0.0.1:11434/v1",
      model: modelOverride ?? "qwen2.5-coder",
      featureFlags: {
        toolCalling: false,
        structuredJson: false,
        vision: false,
        prefixCacheHint: true,
      },
    };
  }
  return {
    id: "unconfigured-cloud-estimate",
    kind: "cloud",
    baseUrl: "https://api.openai.com/v1",
    model: modelOverride ?? "gpt-4o-mini",
    featureFlags: {
      toolCalling: true,
      structuredJson: false,
      vision: false,
      prefixCacheHint: true,
    },
    pricing: {
      inputUsdPerMillion: 1.0,
      cachedInputUsdPerMillion: 0.25,
      outputUsdPerMillion: 3.0,
    },
  };
}

function normalizePathToken(value: string): string {
  const posix = value.trim().replace(/\\/g, "/");
  let start = 0;
  while (
    start + 1 < posix.length &&
    posix[start] === "." &&
    posix[start + 1] === "/"
  ) {
    start += 2;
  }
  let end = posix.length;
  while (end > start && posix[end - 1] === "/") {
    end -= 1;
  }
  return posix.slice(start, end);
}

function toVaultRelativeMemberPath(
  memberPath: string,
  manifest: VaultManifest,
  vaultBaseDir: string,
  env: EnvMap,
): string {
  const raw = memberPath.trim().replace(/\\/g, "/");
  if (raw.length === 0) {
    return "";
  }
  if (isAbsolute(raw)) {
    const abs = resolve(raw);
    for (const source of manifest.sources) {
      let rootAbs: string;
      try {
        rootAbs = resolveSourceRootUri(source.rootUri, env, vaultBaseDir);
      } catch {
        continue;
      }
      const rel = relative(rootAbs, abs).replace(/\\/g, "/");
      if (rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel)) {
        return rel;
      }
    }
  }
  return normalizePathToken(raw);
}

function resolveGroupItemPaths(
  groupSpecs: readonly string[],
  groups: readonly VaultFileGroup[],
  manifest: VaultManifest,
  vaultBaseDir: string,
  env: EnvMap,
): { readonly itemPaths: readonly string[] } | { readonly error: string } {
  const itemPaths: string[] = [];
  for (const spec of groupSpecs) {
    const wanted = spec.trim();
    const group = groups.find(
      (candidate) =>
        candidate.id === wanted ||
        candidate.name === wanted ||
        candidate.name.toLowerCase() === wanted.toLowerCase(),
    );
    if (group === undefined) {
      const available = groups.map((g) => g.name || g.id).join(", ");
      return {
        error: `Unknown file group "${wanted}".${available.length > 0 ? ` Available groups: ${available}.` : " No file groups are configured."}`,
      };
    }
    for (const memberPath of group.memberPaths) {
      const normalized = toVaultRelativeMemberPath(
        memberPath,
        manifest,
        vaultBaseDir,
        env,
      );
      if (normalized.length > 0) {
        itemPaths.push(normalized);
      }
    }
  }
  return { itemPaths };
}

function formatDryRunHuman(
  vaultId: string,
  plan: L1ExtractionBatchPlan,
  providerConfigured: boolean,
  warning?: string,
): string {
  const lines: string[] = [
    `Vault Extract Plan: ${vaultId} (dry-run)`,
    `  Provider: ${plan.providerId} / ${plan.model} (${plan.providerKind})${providerConfigured ? "" : " [not configured — estimate only]"}`,
    `  Eligible documents: ${plan.totalDocuments} (chunks=${plan.totalChunks}, bytes=${plan.totalEstimatedBytes})`,
    `  Excluded documents: ${plan.excludedCount} (raw code/spreadsheet files stay L0-indexed by default)`,
    `  Estimated tokens: ~${plan.totalEstimatedInputTokens} in / up to ${plan.totalEstimatedOutputTokens} out`,
    `  Upfront cost estimate: ${plan.displayBadge}`,
    `  Confirmation required: ${plan.requiresConfirmation ? "yes (pass --yes or confirm interactively)" : "no"}`,
  ];
  if (plan.excludedDocuments.length > 0) {
    lines.push("  Excluded:");
    for (const doc of plan.excludedDocuments.slice(0, 20)) {
      lines.push(`    - ${doc.relativePath} [${doc.reason}]`);
    }
    if (plan.excludedDocuments.length > 20) {
      lines.push(`    ... and ${plan.excludedDocuments.length - 20} more`);
    }
  }
  if (warning !== undefined) {
    lines.push(`  Warning: ${warning}`);
  }
  return `${lines.join("\n")}\n`;
}

function formatRunHuman(
  vaultId: string,
  result: L1ExtractionJobResult,
  providerConfigured: boolean,
): string {
  const lines: string[] = [
    `Vault Extract: ${vaultId} (${result.status})`,
    `  Job: ${result.jobId} | Trigger: ${result.trigger}`,
    `  Planned: ${result.plan.totalDocuments} docs | Excluded: ${result.plan.excludedCount} | Est. cost: ${result.plan.displayBadge}`,
    `  Processed: ${result.processedDocIds.length} | Failed: ${result.failedDocs.length} | Cancelled: ${result.cancelledDocIds.length} | Skipped duplicates: ${result.skippedDuplicateDocIds.length}`,
    `  Actual measured spend: $${result.actualUsd.toFixed(6)}`,
  ];
  if (!providerConfigured) {
    lines.push(
      "  Note: provider was not explicitly configured; using the default local preset.",
    );
  }
  if (result.failedDocs.length > 0) {
    lines.push("  Failures:");
    for (const failure of result.failedDocs) {
      lines.push(`    - ${failure.docId}: ${failure.error}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function createExtractPrompter(hooks?: CliAgentHooks):
  | {
      readonly ask: (promptText: string) => Promise<string | null>;
      readonly close: () => void;
    }
  | undefined {
  if (hooks?.promptConfirm !== undefined) {
    return {
      ask: async (promptText) => await hooks.promptConfirm!(promptText),
      close: () => {},
    };
  }
  const isTty =
    hooks?.isTty ??
    (hooks?.stdin === undefined && process.stdin.isTTY === true);
  if (!isTty) {
    return undefined;
  }
  const input = hooks?.stdin ?? process.stdin;
  const output = hooks?.stderr ?? process.stderr;
  const rl = createInterface({ input, output });
  return {
    ask: async (promptText) => {
      try {
        return await rl.question(promptText);
      } catch {
        return null;
      }
    },
    close: () => {
      rl.close();
    },
  };
}

/**
 * Executes `kveria vault extract <vault>` with upfront `--dry-run` planning,
 * folder/source/group/document scoping, explicit paid-extraction confirmation,
 * and a wired OpenAI-compatible L1 extraction execution path.
 *
 * @param args CLI arguments following `vault extract`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param _cwd Working directory override.
 * @param hooks Optional injectable I/O, fetch, clock, and confirmation hooks.
 * @returns Exit code alongside captured `stdout` and `stderr`.
 */
export async function runVaultExtractCommand(
  args: readonly string[],
  env: EnvMap = process.env,
  _cwd: string = process.cwd(),
  hooks?: CliAgentHooks,
): Promise<CliExecutionResult> {
  const asJson = args.includes("--json");
  let vaultArg: string | undefined;
  let dryRun = false;
  let autoConfirm = false;
  let airGappedFlag = false;
  let providerId: string | undefined;
  let model: string | undefined;
  let baseUrl: string | undefined;
  let maxBudgetUsd: number | undefined;
  const sourceIds: string[] = [];
  const parentDirs: string[] = [];
  const groupSpecs: string[] = [];
  const docIds: string[] = [];

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--help" || arg === "-h") {
        return { exitCode: 0, stdout: `${VAULT_EXTRACT_USAGE}\n`, stderr: "" };
      }
      if (arg === "--dry-run") {
        dryRun = true;
        continue;
      }
      if (arg === "--yes" || arg === "-y" || arg === "--confirm") {
        autoConfirm = true;
        continue;
      }
      if (arg === "--air-gapped") {
        airGappedFlag = true;
        continue;
      }
      if (arg === "--json") {
        continue;
      }
      if (arg === "--provider" || arg.startsWith("--provider=")) {
        const parsed = readFlagValue(args, i, "--provider");
        i = parsed.nextIndex;
        providerId = parsed.value.trim();
        continue;
      }
      if (arg === "--model" || arg.startsWith("--model=")) {
        const parsed = readFlagValue(args, i, "--model");
        i = parsed.nextIndex;
        model = parsed.value.trim();
        continue;
      }
      if (arg === "--base-url" || arg.startsWith("--base-url=")) {
        const parsed = readFlagValue(args, i, "--base-url");
        i = parsed.nextIndex;
        baseUrl = parsed.value.trim();
        continue;
      }
      if (arg === "--source-id" || arg.startsWith("--source-id=")) {
        const parsed = readFlagValue(args, i, "--source-id");
        i = parsed.nextIndex;
        const trimmed = parsed.value.trim();
        if (trimmed.length === 0) {
          return formatExtractError(
            "INVALID_ARGUMENT",
            "Flag --source-id requires a non-empty SourceRef ID.",
            asJson,
          );
        }
        sourceIds.push(trimmed);
        continue;
      }
      if (arg === "--parent-dir" || arg.startsWith("--parent-dir=")) {
        const parsed = readFlagValue(args, i, "--parent-dir");
        i = parsed.nextIndex;
        const normalized = normalizePathToken(parsed.value);
        if (normalized.length === 0) {
          return formatExtractError(
            "INVALID_ARGUMENT",
            "Flag --parent-dir requires a non-empty Vault-relative folder path.",
            asJson,
          );
        }
        parentDirs.push(normalized);
        continue;
      }
      if (arg === "--group" || arg.startsWith("--group=")) {
        const parsed = readFlagValue(args, i, "--group");
        i = parsed.nextIndex;
        const trimmed = parsed.value.trim();
        if (trimmed.length === 0) {
          return formatExtractError(
            "INVALID_ARGUMENT",
            "Flag --group requires a non-empty file group ID or name.",
            asJson,
          );
        }
        groupSpecs.push(trimmed);
        continue;
      }
      if (
        arg === "--doc-id" ||
        arg.startsWith("--doc-id=") ||
        arg === "--doc" ||
        arg.startsWith("--doc=")
      ) {
        const flagName =
          arg.startsWith("--doc=") || arg === "--doc" ? "--doc" : "--doc-id";
        const parsed = readFlagValue(args, i, flagName);
        i = parsed.nextIndex;
        const trimmed = parsed.value.trim();
        if (trimmed.length === 0) {
          return formatExtractError(
            "INVALID_ARGUMENT",
            "Flag --doc-id requires a non-empty document ID.",
            asJson,
          );
        }
        docIds.push(trimmed);
        continue;
      }
      if (arg === "--max-budget-usd" || arg.startsWith("--max-budget-usd=")) {
        const parsed = readFlagValue(args, i, "--max-budget-usd");
        i = parsed.nextIndex;
        const usd = Number.parseFloat(parsed.value);
        if (!Number.isFinite(usd) || usd < 0) {
          return formatExtractError(
            "INVALID_ARGUMENT",
            `Invalid --max-budget-usd "${parsed.value}". Expected a non-negative number.`,
            asJson,
          );
        }
        maxBudgetUsd = usd;
        continue;
      }
      if (arg.startsWith("-")) {
        return formatExtractError(
          "INVALID_ARGUMENT",
          `Unknown option: ${arg}`,
          asJson,
        );
      }
      if (vaultArg === undefined) {
        vaultArg = arg;
      } else {
        return formatExtractError(
          "INVALID_ARGUMENT",
          `Unexpected argument: ${arg}`,
          asJson,
        );
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatExtractError("INVALID_ARGUMENT", message, asJson);
  }

  if (vaultArg === undefined || vaultArg.trim().length === 0) {
    return formatExtractError(
      "INVALID_ARGUMENT",
      `Missing required <vault> argument.\n${VAULT_EXTRACT_USAGE}`,
      asJson,
    );
  }

  let loaded;
  try {
    loaded = loadValidatedVaultManifestWithPath(vaultArg, env);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatExtractError("VAULT_NOT_FOUND", message, asJson);
  }
  const { manifest, vaultBaseDir } = loaded;
  const storagePaths = resolveVaultStoragePaths(manifest.id, env);
  if (!existsSync(storagePaths.databaseFile)) {
    return formatExtractError(
      "VAULT_DATABASE_NOT_FOUND",
      `Vault database not found for "${manifest.id}" at ${storagePaths.databaseFile}. Run 'kveria vault reconcile ${manifest.id}' first.`,
      asJson,
      { vaultId: manifest.id, dryRun },
    );
  }

  const profile = readCliProfileConfig(env);
  const airGapped = airGappedFlag || profile?.airGapped === true;
  const hasExplicitProviderOverride =
    providerId !== undefined || baseUrl !== undefined || model !== undefined;

  const resolvedProvider = resolveCliAgentProvider({
    profile,
    providerId,
    model,
    baseUrl,
    airGapped,
    env,
    baseFetch: hooks?.fetchFn,
  });

  let provider: AgentProviderConfig | undefined = resolvedProvider.provider;
  let fetchFn: AgentFetchFn | undefined = resolvedProvider.fetchFn;
  let providerConfigured = true;
  let warning: string | undefined;
  if (provider === undefined) {
    const providerError =
      resolvedProvider.error ?? "No LLM provider configured.";
    if (!dryRun || hasExplicitProviderOverride) {
      const code = providerError.startsWith("AIR_GAP_BLOCKED:")
        ? "AIR_GAP_BLOCKED"
        : "INVALID_CONFIG";
      return formatExtractError(
        code,
        providerError.replace(/^AIR_GAP_BLOCKED:\s*/, ""),
        asJson,
        { vaultId: manifest.id, dryRun },
      );
    }
    provider = createUnconfiguredEstimateProvider(airGapped, model);
    fetchFn = undefined;
    providerConfigured = false;
    warning = `${providerError} Dry-run used a default cloud pricing estimate.`;
  }

  let groupItemPaths: readonly string[] = [];
  if (groupSpecs.length > 0) {
    const groups = profile?.fileGroups ?? [];
    const resolvedGroups = resolveGroupItemPaths(
      groupSpecs,
      groups,
      manifest,
      vaultBaseDir,
      env,
    );
    if ("error" in resolvedGroups) {
      return formatExtractError(
        "INVALID_ARGUMENT",
        resolvedGroups.error,
        asJson,
        { vaultId: manifest.id, dryRun },
      );
    }
    groupItemPaths = resolvedGroups.itemPaths;
  }

  let database: VaultDatabase | undefined;
  let ledger: KvcsVaultLedger | undefined;
  const cleanup = (): void => closeVaultHandles(ledger, database);

  try {
    database = await openVaultDatabase({
      filename: storagePaths.databaseFile,
      readonly: dryRun,
      ...(hooks?.nowIso !== undefined ? { nowIso: hooks.nowIso } : {}),
    });
    ledger = await openKvcsVaultLedger({
      repoId: manifest.id,
      database,
      readonly: dryRun,
      ...(hooks?.nowIso !== undefined ? { nowIso: hooks.nowIso } : {}),
    });

    const plan = estimateL1ExtractionBatch({
      database,
      provider,
      ledger,
      ...(sourceIds.length > 0 ? { sourceRefIds: sourceIds } : {}),
      ...(parentDirs.length > 0 ? { parentDirs } : {}),
      ...(docIds.length > 0 ? { docIds } : {}),
      ...(groupItemPaths.length > 0 ? { itemPaths: groupItemPaths } : {}),
    });

    if (dryRun) {
      if (asJson) {
        const report: VaultExtractCliDryRunReport = {
          ok: true,
          action: "vault-extract",
          vaultId: manifest.id,
          providerConfigured,
          ...(warning !== undefined ? { warning } : {}),
          ...plan,
          plan,
        };
        return {
          exitCode: 0,
          stdout: `${JSON.stringify(report, null, 2)}\n`,
          stderr: "",
        };
      }
      return {
        exitCode: 0,
        stdout: formatDryRunHuman(
          manifest.id,
          plan,
          providerConfigured,
          warning,
        ),
        stderr: "",
      };
    }

    const prompter =
      plan.requiresConfirmation && !autoConfirm
        ? createExtractPrompter(hooks)
        : undefined;
    const extractor = createOpenAiL1DocumentExtractor({
      provider,
      ...(fetchFn !== undefined ? { fetchFn } : {}),
      ...(hooks?.nowIso !== undefined ? { nowIso: hooks.nowIso } : {}),
    });
    const queue = createL1ExtractionQueue({
      database,
      provider,
      ledger,
      extractor,
      ...(hooks?.nowIso !== undefined ? { nowIso: hooks.nowIso } : {}),
    });

    let job;
    try {
      job = await queue.enqueue({
        trigger: "batch",
        confirmed: autoConfirm,
        ...(sourceIds.length > 0 ? { sourceRefIds: sourceIds } : {}),
        ...(parentDirs.length > 0 ? { parentDirs } : {}),
        ...(docIds.length > 0 ? { docIds } : {}),
        ...(groupItemPaths.length > 0 ? { itemPaths: groupItemPaths } : {}),
        ...(maxBudgetUsd !== undefined ? { maxBudgetUsd } : {}),
        ...(prompter !== undefined
          ? {
              onConfirmCost: async (batchPlan: L1ExtractionBatchPlan) => {
                const answer = await prompter.ask(
                  `[cost] Extract L1 semantics for ${batchPlan.totalDocuments} document(s) for ${batchPlan.displayBadge} (${batchPlan.excludedCount} excluded). Proceed? [y/N]: `,
                );
                return parseYesNoAnswer(answer);
              },
            }
          : {}),
      });
    } catch (error: unknown) {
      const code =
        error instanceof AgentRuntimeError
          ? error.code
          : typeof (error as { readonly code?: unknown })?.code === "string"
            ? (error as { readonly code: string }).code
            : "EXTRACT_FAILED";
      const message = error instanceof Error ? error.message : String(error);
      return formatExtractError(code, message, asJson, {
        vaultId: manifest.id,
        dryRun: false,
        plan,
      });
    } finally {
      prompter?.close();
    }

    const result = await job.promise;
    if (asJson) {
      const report: VaultExtractCliRunReport = {
        ...result,
        ok: true,
        action: "vault-extract",
        vaultId: manifest.id,
        dryRun: false,
        providerConfigured,
        ...(warning !== undefined ? { warning } : {}),
      };
      return {
        exitCode: 0,
        stdout: `${JSON.stringify(report, null, 2)}\n`,
        stderr: "",
      };
    }
    return {
      exitCode: 0,
      stdout: formatRunHuman(manifest.id, result, providerConfigured),
      stderr: "",
    };
  } catch (error: unknown) {
    const code =
      error instanceof AgentRuntimeError
        ? error.code
        : typeof (error as { readonly code?: unknown })?.code === "string"
          ? (error as { readonly code: string }).code
          : "EXTRACT_FAILED";
    const message = error instanceof Error ? error.message : String(error);
    return formatExtractError(code, message, asJson, {
      vaultId: manifest.id,
      dryRun,
    });
  } finally {
    cleanup();
  }
}
