import { createInterface } from "node:readline/promises";
import {
  AcpClientError,
  createBuiltInAgentCommandCatalog,
  redactTextK10,
  retrieveVaultFallbackEvidence,
  type AcpQuotaSummary,
  type AgentApprovalRequest,
  type AgentRunnerStreamEvent,
  type AgentTurnResult,
  type CoreCommandContext,
  type InteractiveAgentKind,
} from "@kveria/agent";
import {
  type AgentTurnUsage,
  type EnvMap,
  type EvidenceCard,
  type StratifiedCostEstimate,
} from "@kveria/core";
import type { L0SourceSpan } from "@kveria/retrieval";
import type { HarnessBillingMode } from "@kveria/storage";
import {
  collectK5Citations,
  createCliAgentRunner,
  createCliMcpManager,
  createCliSkillCatalog,
  formatCommandOutcomeText,
  hasReconciledVaultDatabase,
  promptInteractiveApproval,
  promptInteractiveCostConfirmation,
  readCliProfileConfig,
  resolveCliAcpAdapter,
  resolveCliAgentProvider,
  type CliAgentHooks,
  type CliCitationSummary,
} from "./agent-helpers.ts";
import { readFlagValue } from "./flag-utils.ts";
import type { CliExecutionResult } from "./types.ts";
import { loadValidatedVaultManifestWithPath } from "./vault-commands.ts";

const ASK_USAGE =
  'Usage: kveria ask <vault> "<prompt>" [--session <id>] [--runtime <builtin|acp>] [--adapter <id>] [--provider <id>] [--model <id>] [--base-url <url>] [--air-gapped] [--approve-writes] [--yes] [--show-reasoning] [--json]';

/** Structured JSON report emitted by `kveria ask --json`. */
export interface AskCliJsonReport {
  readonly ok: boolean;
  readonly action: "ask";
  readonly vaultId: string;
  readonly sessionId: string;
  readonly runId?: string;
  readonly runtimeKind: InteractiveAgentKind;
  readonly providerId?: string;
  readonly model?: string;
  readonly answer?: string;
  readonly degradedToL0Fts5?: boolean;
  readonly costEstimate?: StratifiedCostEstimate;
  readonly billingMode?: HarnessBillingMode;
  readonly quotaSummary?: AcpQuotaSummary;
  readonly usage?: AgentTurnUsage;
  readonly estimatedActualUsd?: number;
  readonly cumulativeSessionUsd?: number;
  readonly toolCalls?: readonly {
    readonly id: string;
    readonly name: string;
    readonly status: "ok" | "error" | "denied";
    readonly outputPreview: string;
  }[];
  readonly citations: readonly CliCitationSummary[];
  readonly deniedApprovals?: readonly {
    readonly approvalId: string;
    readonly capability: string;
    readonly operationKind: string;
    readonly toolName?: string;
    readonly summary: string;
  }[];
  readonly touchedPaths?: readonly string[];
  readonly producedCommits?: readonly string[];
  readonly error?: {
    readonly code: string;
    readonly message: string;
  };
}

function formatAskError(
  code: string,
  message: string,
  asJson: boolean,
  usage?: string,
  knownSecrets: readonly string[] = [],
  extra?: Partial<AskCliJsonReport>,
): CliExecutionResult {
  const safeMessage = redactTextK10(message, knownSecrets);
  if (asJson) {
    const payload = {
      ok: false,
      action: "ask",
      ...extra,
      citations: extra?.citations ?? [],
      error: { code, message: safeMessage },
    };
    return {
      exitCode: 1,
      stdout: `${JSON.stringify(payload, null, 2)}\n`,
      stderr: "",
    };
  }
  const stderr =
    usage !== undefined ? `${safeMessage}\n${usage}\n` : `${safeMessage}\n`;
  return { exitCode: 1, stdout: "", stderr };
}

function createAskLinePrompter(hooks?: CliAgentHooks): {
  readonly ask: (promptText: string) => Promise<string | null>;
  readonly close: () => void;
} {
  if (hooks?.promptConfirm !== undefined) {
    return {
      ask: async (promptText) => await hooks.promptConfirm!(promptText),
      close: () => {},
    };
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
 * Executes `kveria ask <vault> "<prompt>" [flags]` as a grounded one-shot turn
 * (or validated slash command) backed by the shared Core Session Runner and
 * per-Vault `harness.sqlite`.
 *
 * @param args CLI arguments following `ask`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param _cwd Working directory override.
 * @param hooks Optional injectable I/O, transport, and approval hooks for testing.
 * @returns Exit code alongside captured `stdout` and `stderr`.
 */
export async function runAskCommand(
  args: readonly string[],
  env: EnvMap = process.env,
  _cwd: string = process.cwd(),
  hooks?: CliAgentHooks,
): Promise<CliExecutionResult> {
  const asJson = args.includes("--json");
  let vaultArg: string | undefined;
  let promptArg: string | undefined;
  let sessionId: string | undefined;
  let runtimeKind: InteractiveAgentKind = "builtin";
  let adapterId: string | undefined;
  let providerId: string | undefined;
  let model: string | undefined;
  let baseUrl: string | undefined;
  let flagAirGapped = false;
  let approveWrites = false;
  let autoConfirm = false;
  let showReasoning = false;

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--help" || arg === "-h") {
        return { exitCode: 0, stdout: `${ASK_USAGE}\n`, stderr: "" };
      }
      if (arg === "--json") {
        continue;
      }
      if (arg === "--air-gapped") {
        flagAirGapped = true;
        continue;
      }
      if (arg === "--approve-writes") {
        approveWrites = true;
        continue;
      }
      if (arg === "--yes" || arg === "-y") {
        autoConfirm = true;
        continue;
      }
      if (arg === "--show-reasoning") {
        showReasoning = true;
        continue;
      }
      if (arg === "--vault" || arg.startsWith("--vault=")) {
        const parsed = readFlagValue(args, i, "--vault");
        i = parsed.nextIndex;
        vaultArg = parsed.value;
        continue;
      }
      if (arg === "--session" || arg.startsWith("--session=")) {
        const parsed = readFlagValue(args, i, "--session");
        i = parsed.nextIndex;
        const trimmedSession = parsed.value.trim();
        if (trimmedSession.length === 0) {
          return formatAskError(
            "INVALID_ARGUMENT",
            "Option --session requires a non-empty session identifier.",
            asJson,
            ASK_USAGE,
          );
        }
        sessionId = trimmedSession;
        continue;
      }
      if (arg === "--runtime" || arg.startsWith("--runtime=")) {
        const parsed = readFlagValue(args, i, "--runtime");
        i = parsed.nextIndex;
        if (parsed.value !== "builtin" && parsed.value !== "acp") {
          return formatAskError(
            "INVALID_ARGUMENT",
            `Invalid --runtime "${parsed.value}". Expected "builtin" or "acp".`,
            asJson,
            ASK_USAGE,
          );
        }
        runtimeKind = parsed.value;
        continue;
      }
      if (arg === "--adapter" || arg.startsWith("--adapter=")) {
        const parsed = readFlagValue(args, i, "--adapter");
        i = parsed.nextIndex;
        adapterId = parsed.value.trim();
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
      if (arg.startsWith("-")) {
        return formatAskError(
          "INVALID_ARGUMENT",
          `Unknown option: ${arg}`,
          asJson,
          ASK_USAGE,
        );
      }
      if (vaultArg === undefined) {
        vaultArg = arg;
      } else if (promptArg === undefined) {
        promptArg = arg;
      } else {
        return formatAskError(
          "INVALID_ARGUMENT",
          `Unexpected argument: ${arg}`,
          asJson,
          ASK_USAGE,
        );
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatAskError("INVALID_ARGUMENT", message, asJson, ASK_USAGE);
  }

  if (vaultArg === undefined || vaultArg.trim().length === 0) {
    return formatAskError(
      "INVALID_ARGUMENT",
      "Missing required <vault> argument.",
      asJson,
      ASK_USAGE,
    );
  }
  if (promptArg === undefined || promptArg.trim().length === 0) {
    return formatAskError(
      "INVALID_ARGUMENT",
      "Missing required <prompt> argument.",
      asJson,
      ASK_USAGE,
    );
  }

  let manifestContext;
  try {
    manifestContext = loadValidatedVaultManifestWithPath(vaultArg, env);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatAskError("VAULT_NOT_FOUND", message, asJson);
  }

  const { manifest, manifestPath, vaultBaseDir } = manifestContext;
  const profile = readCliProfileConfig(env);
  const airGapped = flagAirGapped || profile?.airGapped === true;
  const skillCatalog = createCliSkillCatalog(vaultBaseDir, manifest.id, env);
  const mcpManager = createCliMcpManager({
    vaultId: manifest.id,
    airGapped,
    profile,
    env,
  });

  const trimmedPrompt = promptArg.trim();

  // Direct slash command execution via shared schema-validated CommandCatalog.
  if (trimmedPrompt.startsWith("/")) {
    const runner = createCliAgentRunner({
      manifest,
      manifestPath,
      profile,
      airGapped,
      approveWrites,
      autoConfirm,
      skillCatalog,
      knownSecrets: [],
      env,
      hooks,
    });
    try {
      const harnessDb = await runner.getHarnessDatabase(manifest.id);
      let activeSessionId: string | null =
        sessionId ?? harnessDb.listSessions(manifest.id)[0]?.id ?? null;
      const catalog = createBuiltInAgentCommandCatalog();
      const commandContext: CoreCommandContext = {
        harnessDatabase: harnessDb,
        vaultId: manifest.id,
        getActiveSessionId: () => activeSessionId,
        onSelectSession: (id) => {
          activeSessionId = id;
        },
        defaultRuntimeKind: runtimeKind,
        surface: "cli",
        mcpClientManager: mcpManager,
        skillCatalog,
        discoverSkillsOptions: {
          env,
          vaultDir: vaultBaseDir,
          vaultId: manifest.id,
        },
        nowIso: hooks?.nowIso,
      };
      const outcome = await catalog.execute(
        trimmedPrompt,
        commandContext,
        "cli",
      );
      if (!outcome.ok) {
        return formatAskError(
          outcome.errors[0]?.code ?? "VALIDATION_FAILED",
          outcome.message,
          asJson,
        );
      }
      const stdout = asJson
        ? `${JSON.stringify({ ok: true, action: "ask-command", vaultId: manifest.id, outcome }, null, 2)}\n`
        : formatCommandOutcomeText(outcome);
      return { exitCode: 0, stdout, stderr: "" };
    } finally {
      await runner.disposeAll();
    }
  }

  let resolvedProvider;
  let resolvedAcpAdapter;
  let knownSecrets: readonly string[] = [];

  if (runtimeKind === "acp") {
    const acpRes = resolveCliAcpAdapter(adapterId, hooks?.acpRegistry);
    if (acpRes.adapter === undefined) {
      return formatAskError(
        "INVALID_ARGUMENT",
        acpRes.error ?? "Invalid ACP adapter.",
        asJson,
        ASK_USAGE,
      );
    }
    resolvedAcpAdapter = acpRes.adapter;
    if (airGapped && resolvedAcpAdapter.deployment === "cloud-subscription") {
      return formatAskError(
        "AIR_GAP_BLOCKED",
        `Cloud ACP adapter "${resolvedAcpAdapter.id}" is blocked while Air-Gapped mode is active.`,
        asJson,
        undefined,
        [],
        { vaultId: manifest.id, sessionId: sessionId ?? "", runtimeKind },
      );
    }
  } else {
    resolvedProvider = resolveCliAgentProvider({
      profile,
      providerId,
      model,
      baseUrl,
      airGapped,
      env,
      baseFetch: hooks?.fetchFn,
    });
    knownSecrets = resolvedProvider.knownSecrets;
    if (resolvedProvider.provider === undefined) {
      const msg = resolvedProvider.error ?? "No LLM provider configured.";
      const code = msg.startsWith("AIR_GAP_BLOCKED:")
        ? "AIR_GAP_BLOCKED"
        : "INVALID_CONFIG";
      return formatAskError(
        code,
        msg.replace(/^AIR_GAP_BLOCKED:\s*/, ""),
        asJson,
        undefined,
        knownSecrets,
        { vaultId: manifest.id, sessionId: sessionId ?? "", runtimeKind },
      );
    }
  }

  const isInteractive =
    !asJson &&
    (hooks?.promptConfirm !== undefined ||
      (hooks?.isTty ??
        (hooks?.stdin === undefined && process.stdin.isTTY === true)));
  const prompter = isInteractive ? createAskLinePrompter(hooks) : undefined;

  const runner = createCliAgentRunner({
    manifest,
    manifestPath,
    profile,
    airGapped,
    approveWrites,
    autoConfirm,
    defaultProvider: resolvedProvider?.provider,
    skillCatalog,
    knownSecrets,
    fetchFn: resolvedProvider?.fetchFn,
    env,
    hooks,
    onConfirmCost: async (estimate) => {
      if (autoConfirm) {
        return true;
      }
      if (prompter !== undefined) {
        return await promptInteractiveCostConfirmation(estimate, prompter.ask);
      }
      return false;
    },
  });

  const streamLive = hooks?.streamLive === true;
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const writeStdout = (text: string): void => {
    stdoutChunks.push(text);
    if (hooks?.stdout !== undefined) {
      hooks.stdout.write(text);
    } else if (streamLive && !asJson) {
      process.stdout.write(text);
    }
  };
  const writeStderr = (text: string): void => {
    stderrChunks.push(text);
    if (hooks?.stderr !== undefined) {
      hooks.stderr.write(text);
    } else if (streamLive && !asJson) {
      process.stderr.write(text);
    }
  };

  let capturedCostEstimate: StratifiedCostEstimate | undefined;
  let capturedUsage: AgentTurnUsage | undefined;
  let capturedBillingMode: HarnessBillingMode | undefined;
  let capturedQuotaSummary: AcpQuotaSummary | undefined;
  let capturedActualUsd: number | undefined;
  let capturedCumulativeUsd: number | undefined;
  const streamedEvidenceCards: EvidenceCard[] = [];
  const streamedL0Spans: L0SourceSpan[] = [];
  const toolCallLogs: Array<{
    readonly id: string;
    readonly name: string;
    status: "ok" | "error" | "denied";
    outputPreview: string;
  }> = [];
  const deniedApprovals: Array<{
    readonly approvalId: string;
    readonly capability: string;
    readonly operationKind: string;
    readonly toolName?: string;
    readonly summary: string;
  }> = [];
  const pendingApprovalPromises: Promise<void>[] = [];
  let streamedAnyTextDelta = false;
  let runErrorCode: string | undefined;
  let runErrorMessage: string | undefined;

  const handleApprovalEvent = async (
    eventRunId: string,
    approval: AgentApprovalRequest,
  ): Promise<void> => {
    const preAuthorized =
      autoConfirm ||
      (approveWrites &&
        (approval.operationKind === "vault_write" ||
          approval.operationKind === "prompt_proposal"));

    if (preAuthorized) {
      await runner.resolveApproval({
        runId: eventRunId,
        approvalId: approval.approvalId,
        decision: "approve_once",
      });
      return;
    }

    if (prompter !== undefined) {
      const decision = await promptInteractiveApproval(
        approval,
        prompter.ask,
        knownSecrets,
      );
      if (decision === "deny") {
        deniedApprovals.push({
          approvalId: approval.approvalId,
          capability: approval.capability,
          operationKind: approval.operationKind,
          ...(approval.toolName !== undefined
            ? { toolName: approval.toolName }
            : {}),
          summary: approval.summary,
        });
      }
      await runner.resolveApproval({
        runId: eventRunId,
        approvalId: approval.approvalId,
        decision,
      });
      return;
    }

    deniedApprovals.push({
      approvalId: approval.approvalId,
      capability: approval.capability,
      operationKind: approval.operationKind,
      ...(approval.toolName !== undefined
        ? { toolName: approval.toolName }
        : {}),
      summary: approval.summary,
    });
    await runner.resolveApproval({
      runId: eventRunId,
      approvalId: approval.approvalId,
      decision: "deny",
    });
  };

  let activeRunId = "";
  const unsubscribe = runner.subscribe((event: AgentRunnerStreamEvent) => {
    if (activeRunId.length > 0 && event.runId !== activeRunId) {
      return;
    }
    switch (event.type) {
      case "turn_start": {
        if (!asJson && event.runtimeKind === "acp") {
          const estUsd = event.contextTelemetry?.estimatedCostUsd;
          const billingHint =
            estUsd === 0
              ? "$0 (Local / Intranet ACP)"
              : "Subscription / ACP adapter billing";
          writeStderr(`[cost] ${billingHint} (${event.providerId})\n`);
        }
        break;
      }
      case "cost_estimate": {
        capturedCostEstimate = event.costEstimate;
        if (!asJson) {
          writeStderr(
            `[cost] ${event.costEstimate.displayBadge} (~${event.costEstimate.estimatedInputTokens} in / up to ${event.costEstimate.estimatedOutputTokens} out tokens)\n`,
          );
        }
        break;
      }
      case "thinking_delta": {
        if (!asJson && showReasoning) {
          writeStderr(`[thinking] ${event.delta}`);
        }
        break;
      }
      case "text_delta": {
        streamedAnyTextDelta = true;
        if (!asJson) {
          writeStdout(event.delta);
        }
        break;
      }
      case "tool_call": {
        toolCallLogs.push({
          id: event.toolCall.id,
          name: event.toolCall.name,
          status: "ok",
          outputPreview: "",
        });
        if (!asJson) {
          writeStderr(`[tool] ${event.toolCall.name}\n`);
        }
        break;
      }
      case "tool_result": {
        const entry = toolCallLogs.find((t) => t.id === event.toolCallId);
        if (entry !== undefined) {
          entry.status = event.status;
          entry.outputPreview = event.outputPreview;
        } else {
          toolCallLogs.push({
            id: event.toolCallId,
            name: event.toolName,
            status: event.status,
            outputPreview: event.outputPreview,
          });
        }
        if (!asJson) {
          writeStderr(`[tool:${event.status}] ${event.toolName}\n`);
        }
        break;
      }
      case "approval_required": {
        const p = handleApprovalEvent(event.runId, event.approval).catch(
          () => {},
        );
        pendingApprovalPromises.push(p);
        break;
      }
      case "citations": {
        streamedEvidenceCards.push(...event.evidenceCards);
        if (event.l0Spans !== undefined) {
          streamedL0Spans.push(...event.l0Spans);
        }
        break;
      }
      case "usage_actual": {
        if (event.usage !== undefined) {
          capturedUsage = event.usage;
        }
        if (event.billingMode !== undefined) {
          capturedBillingMode = event.billingMode;
        }
        if (event.quotaSummary !== undefined) {
          capturedQuotaSummary = event.quotaSummary;
        }
        if (event.estimatedActualUsd !== undefined) {
          capturedActualUsd = event.estimatedActualUsd;
        }
        if (event.cumulativeSessionUsd !== undefined) {
          capturedCumulativeUsd = event.cumulativeSessionUsd;
        }
        break;
      }
      case "error": {
        runErrorCode = event.code;
        runErrorMessage = event.message;
        break;
      }
      case "turn_end":
        if (event.billingMode !== undefined) {
          capturedBillingMode = event.billingMode;
        }
        break;
    }
  });

  try {
    const started = await runner.startRun({
      vaultId: manifest.id,
      ...(sessionId !== undefined ? { sessionId } : {}),
      question: trimmedPrompt,
      runtimeKind,
      ...(runtimeKind === "acp" && resolvedAcpAdapter !== undefined
        ? {
            acp: {
              adapterId: resolvedAcpAdapter.id,
              adapter: resolvedAcpAdapter,
              vaultWriteGrant:
                approveWrites || autoConfirm ? "allow" : "prompt",
            },
          }
        : {}),
      ...(resolvedProvider?.provider !== undefined
        ? { provider: resolvedProvider.provider }
        : {}),
      stream: true,
    });
    activeRunId = started.runId;

    let turnResult: AgentTurnResult | undefined;
    try {
      turnResult = await runner.waitForRun(started.runId);
    } finally {
      await Promise.allSettled(pendingApprovalPromises);
    }

    let allCards =
      streamedEvidenceCards.length > 0
        ? streamedEvidenceCards
        : (turnResult?.evidenceCards ?? []);
    const allL0Spans =
      streamedL0Spans.length > 0
        ? streamedL0Spans
        : (turnResult?.l0FallbackSpans ?? []);
    if (allCards.length === 0 && hasReconciledVaultDatabase(manifest.id, env)) {
      allCards = await retrieveVaultFallbackEvidence(
        manifest.id,
        trimmedPrompt,
        env,
        hooks?.nowIso ?? (() => new Date().toISOString()),
        knownSecrets,
      );
    }
    const citations = collectK5Citations(allCards, allL0Spans, knownSecrets);

    if (deniedApprovals.length > 0) {
      const first = deniedApprovals[0]!;
      return formatAskError(
        "AGENT_APPROVAL_REQUIRED",
        `Approval required for ${first.capability} (${first.summary}). Re-run with --approve-writes or --yes to authorize.`,
        asJson,
        undefined,
        knownSecrets,
        {
          vaultId: manifest.id,
          sessionId: started.sessionId,
          runId: started.runId,
          runtimeKind,
          providerId: resolvedAcpAdapter?.id ?? resolvedProvider?.provider?.id,
          model:
            resolvedAcpAdapter?.displayName ??
            resolvedProvider?.provider?.model,
          citations,
          deniedApprovals,
        },
      );
    }

    const derivedBillingMode: HarnessBillingMode | undefined =
      capturedBillingMode ??
      turnResult?.billingMode ??
      (resolvedProvider?.provider !== undefined
        ? resolvedProvider.provider.kind === "local"
          ? "local-free"
          : resolvedProvider.provider.kind === "intranet"
            ? "intranet-free"
            : "api"
        : undefined);

    const report: AskCliJsonReport = {
      ok: true,
      action: "ask",
      vaultId: manifest.id,
      sessionId: started.sessionId,
      runId: started.runId,
      runtimeKind,
      providerId: resolvedAcpAdapter?.id ?? resolvedProvider?.provider?.id,
      model:
        resolvedAcpAdapter?.displayName ?? resolvedProvider?.provider?.model,
      answer: redactTextK10(turnResult?.answer ?? "", knownSecrets),
      degradedToL0Fts5: turnResult?.degradedToL0Fts5 ?? false,
      costEstimate: capturedCostEstimate ?? turnResult?.costEstimate,
      billingMode: derivedBillingMode,
      quotaSummary: capturedQuotaSummary ?? turnResult?.quotaSummary,
      usage: capturedUsage ?? turnResult?.usage,
      estimatedActualUsd: capturedActualUsd ?? turnResult?.estimatedActualUsd,
      cumulativeSessionUsd:
        capturedCumulativeUsd ?? turnResult?.cumulativeSessionUsd,
      toolCalls: toolCallLogs,
      citations,
      touchedPaths: turnResult?.touchedPaths?.map((p) =>
        redactTextK10(p, knownSecrets),
      ),
      producedCommits: turnResult?.producedCommits,
    };

    if (asJson) {
      return {
        exitCode: 0,
        stdout: `${JSON.stringify(report, null, 2)}\n`,
        stderr: "",
      };
    }

    if (!streamedAnyTextDelta && report.answer !== undefined) {
      writeStdout(report.answer);
    }
    const currentText = stdoutChunks.join("");
    if (currentText.length > 0 && !currentText.endsWith("\n")) {
      writeStdout("\n");
    }

    if (citations.length > 0) {
      writeStdout("\nCitations (K-5):\n");
      for (const cite of citations) {
        const pathHint = cite.sourcePath ? `${cite.sourcePath} ` : "";
        writeStdout(
          `  - [${cite.origin}] ${pathHint}doc=${cite.docId} [${cite.charStart}..${cite.charEnd}] sha256=${cite.quoteSha256.slice(0, 12)}: "${cite.quote}"\n`,
        );
      }
    }

    const billingSummary =
      report.quotaSummary?.displayBadge ??
      report.costEstimate?.displayBadge ??
      report.billingMode ??
      "unknown";
    const tokenSummary =
      report.usage?.totalTokens !== undefined
        ? ` | tokens=${report.usage.totalTokens} (prompt=${report.usage.promptTokens ?? 0}, completion=${report.usage.completionTokens ?? 0})`
        : "";
    const usdSummary =
      report.estimatedActualUsd !== undefined
        ? ` | actual=$${report.estimatedActualUsd.toFixed(6)}`
        : "";
    writeStderr(
      `[usage] session=${report.sessionId} | billing=${billingSummary}${tokenSummary}${usdSummary}\n`,
    );

    return {
      exitCode: 0,
      stdout: stdoutChunks.join(""),
      stderr: stderrChunks.join(""),
      ...(streamLive ? { alreadyFlushed: true } : {}),
    };
  } catch (error: unknown) {
    const firstDenied = deniedApprovals[0];
    const isDeniedApproval =
      firstDenied !== undefined &&
      (runErrorCode === undefined || runErrorCode === "INTERNAL_ERROR");
    const code = isDeniedApproval
      ? "AGENT_APPROVAL_REQUIRED"
      : (runErrorCode ??
        (error instanceof AcpClientError
          ? error.code
          : typeof (error as { readonly code?: unknown })?.code === "string"
            ? (error as { readonly code: string }).code
            : "AGENT_RUN_FAILED"));
    const message = isDeniedApproval
      ? `Approval required for ${firstDenied.capability} (${firstDenied.summary}). Re-run with --approve-writes or --yes to authorize.`
      : (runErrorMessage ??
        (error instanceof Error ? error.message : String(error)));
    return formatAskError(code, message, asJson, undefined, knownSecrets, {
      vaultId: manifest.id,
      sessionId: sessionId ?? "",
      runId: activeRunId || undefined,
      runtimeKind,
      providerId: resolvedAcpAdapter?.id ?? resolvedProvider?.provider?.id,
      model:
        resolvedAcpAdapter?.displayName ?? resolvedProvider?.provider?.model,
      deniedApprovals: deniedApprovals.length > 0 ? deniedApprovals : undefined,
    });
  } finally {
    unsubscribe();
    prompter?.close();
    await runner.disposeAll();
  }
}
