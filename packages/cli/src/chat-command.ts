import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import type { Readable } from "node:stream";
import {
  AcpClientError,
  createBuiltInAgentCommandCatalog,
  redactTextK10,
  retrieveVaultFallbackEvidence,
  type AgentApprovalRequest,
  type AgentRunnerStreamEvent,
  type AgentTurnResult,
  type CommandCatalog,
  type CoreCommandContext,
  type CoreCommandResult,
  type InteractiveAgentKind,
} from "@kveria/agent";
import { type EnvMap, type EvidenceCard } from "@kveria/core";
import type { L0SourceSpan } from "@kveria/retrieval";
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
  resolveCliVaultContext,
  type CliAgentHooks,
} from "./agent-helpers.ts";
import { readFlagValue } from "./flag-utils.ts";
import type { CliExecutionResult } from "./types.ts";

const CHAT_USAGE =
  "Usage: kveria chat [<vault>] [--vault <vault>] [--session <id>] [--runtime <builtin|acp>] [--adapter <id>] [--provider <id>] [--model <id>] [--base-url <url>] [--air-gapped] [--approve-writes] [--yes] [--show-reasoning]";

interface ReplLineReader {
  nextLine(promptText: string): Promise<string | null>;
  askConfirm(promptText: string): Promise<string | null>;
  close(): void;
}

function createReplLineReader(
  input: Readable,
  isTty: boolean,
  writePrompt: (text: string) => void,
  hooks?: CliAgentHooks,
): ReplLineReader {
  if (isTty) {
    const output = hooks?.stdout ?? process.stdout;
    const rl = createInterface({ input, output });
    return {
      async nextLine(promptText: string): Promise<string | null> {
        try {
          return await rl.question(promptText);
        } catch {
          return null;
        }
      },
      async askConfirm(promptText: string): Promise<string | null> {
        if (hooks?.promptConfirm !== undefined) {
          return await hooks.promptConfirm(promptText);
        }
        try {
          return await rl.question(promptText);
        } catch {
          return null;
        }
      },
      close(): void {
        rl.close();
      },
    };
  }

  let buffer = "";
  let ended = false;
  const queuedLines: string[] = [];
  let waitingResolver: ((line: string | null) => void) | undefined;
  const decoder = new TextDecoder();

  const flushLines = (finalFlush: boolean): void => {
    let idx = buffer.indexOf("\n");
    while (idx !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, "");
      buffer = buffer.slice(idx + 1);
      queuedLines.push(line);
      idx = buffer.indexOf("\n");
    }
    if (finalFlush && buffer.length > 0) {
      queuedLines.push(buffer.replace(/\r$/, ""));
      buffer = "";
    }
    while (waitingResolver !== undefined && queuedLines.length > 0) {
      const resolve = waitingResolver;
      waitingResolver = undefined;
      resolve(queuedLines.shift()!);
    }
    if (
      finalFlush &&
      waitingResolver !== undefined &&
      queuedLines.length === 0
    ) {
      const resolve = waitingResolver;
      waitingResolver = undefined;
      resolve(null);
    }
  };

  const onData = (chunk: Buffer | string): void => {
    const text =
      typeof chunk === "string"
        ? chunk
        : decoder.decode(chunk, { stream: true });
    buffer += text;
    flushLines(false);
  };
  const onEnd = (): void => {
    ended = true;
    buffer += decoder.decode();
    flushLines(true);
  };
  const onError = (): void => {
    ended = true;
    flushLines(true);
  };

  input.on("data", onData);
  input.on("end", onEnd);
  input.on("error", onError);

  return {
    async nextLine(promptText: string): Promise<string | null> {
      void writePrompt;
      void promptText;
      if (queuedLines.length > 0) {
        return queuedLines.shift()!;
      }
      if (ended) {
        return null;
      }
      return await new Promise<string | null>((resolve) => {
        waitingResolver = resolve;
      });
    },
    async askConfirm(promptText: string): Promise<string | null> {
      if (hooks?.promptConfirm !== undefined) {
        return await hooks.promptConfirm(promptText);
      }
      return null;
    },
    close(): void {
      input.off("data", onData);
      input.off("end", onEnd);
      input.off("error", onError);
    },
  };
}

function formatChatHelp(
  catalog: CommandCatalog<CoreCommandContext, CoreCommandResult>,
): string {
  const lines: string[] = ["Available slash commands:"];
  for (const meta of catalog.list({ surface: "cli" })) {
    lines.push(`  ${meta.usage.padEnd(46)} ${meta.description}`);
  }
  lines.push(
    `  ${"/reasoning [on|off]".padEnd(46)} Toggle ephemeral thinking/reasoning trace display.`,
  );
  lines.push(`  ${"/help".padEnd(46)} Show available slash commands.`);
  lines.push(
    `  ${"/exit | /quit".padEnd(46)} Exit the Kveria chat REPL cleanly.`,
  );
  return `${lines.join("\n")}\n`;
}

/**
 * Executes `kveria chat [<vault>] [flags]` as an interactive TTY or pipeable
 * stdin REPL sharing the Core Session Runner, schema-validated Command Catalog,
 * and `harness.sqlite` (`v5`) with Desktop.
 *
 * @param args CLI arguments following `chat`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param _cwd Working directory override.
 * @param hooks Optional injectable I/O, transport, and approval hooks for testing.
 * @returns Exit code alongside captured `stdout` and `stderr`.
 */
export async function runChatCommand(
  args: readonly string[],
  env: EnvMap = process.env,
  _cwd: string = process.cwd(),
  hooks?: CliAgentHooks,
): Promise<CliExecutionResult> {
  let vaultArg: string | undefined;
  let sessionIdArg: string | undefined;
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
        return { exitCode: 0, stdout: `${CHAT_USAGE}\n`, stderr: "" };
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
          return {
            exitCode: 1,
            stdout: "",
            stderr: `Option --session requires a non-empty session identifier.\n${CHAT_USAGE}\n`,
          };
        }
        sessionIdArg = trimmedSession;
        continue;
      }
      if (arg === "--runtime" || arg.startsWith("--runtime=")) {
        const parsed = readFlagValue(args, i, "--runtime");
        i = parsed.nextIndex;
        if (parsed.value !== "builtin" && parsed.value !== "acp") {
          return {
            exitCode: 1,
            stdout: "",
            stderr: `Invalid --runtime "${parsed.value}". Expected "builtin" or "acp".\n${CHAT_USAGE}\n`,
          };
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
        return {
          exitCode: 1,
          stdout: "",
          stderr: `Unknown option: ${arg}\n${CHAT_USAGE}\n`,
        };
      }
      if (vaultArg === undefined) {
        vaultArg = arg;
      } else {
        return {
          exitCode: 1,
          stdout: "",
          stderr: `Unexpected argument: ${arg}\n${CHAT_USAGE}\n`,
        };
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { exitCode: 1, stdout: "", stderr: `${message}\n${CHAT_USAGE}\n` };
  }

  let manifestContext;
  try {
    manifestContext = resolveCliVaultContext(vaultArg, env);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { exitCode: 1, stdout: "", stderr: `${message}\n` };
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

  const resolvedProvider = resolveCliAgentProvider({
    profile,
    providerId,
    model,
    baseUrl,
    airGapped,
    env,
    baseFetch: hooks?.fetchFn,
  });
  const knownSecrets = resolvedProvider.knownSecrets;

  const hasExplicitProviderOverride =
    providerId !== undefined || baseUrl !== undefined || model !== undefined;
  if (
    runtimeKind === "builtin" &&
    resolvedProvider.error !== undefined &&
    (hasExplicitProviderOverride ||
      resolvedProvider.error.startsWith("Invalid provider base URL") ||
      resolvedProvider.error.startsWith("Unsupported provider URL scheme") ||
      resolvedProvider.error.startsWith("Embedded URL credentials") ||
      (flagAirGapped && resolvedProvider.error.startsWith("AIR_GAP_BLOCKED")))
  ) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `${resolvedProvider.error}\n`,
    };
  }

  if (runtimeKind === "acp") {
    const acpRes = resolveCliAcpAdapter(adapterId, hooks?.acpRegistry);
    if (acpRes.adapter === undefined) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: `${acpRes.error ?? "Invalid ACP adapter."}\n${CHAT_USAGE}\n`,
      };
    }
    if (airGapped && acpRes.adapter.deployment === "cloud-subscription") {
      return {
        exitCode: 1,
        stdout: "",
        stderr: `Cloud ACP adapter "${acpRes.adapter.id}" is blocked while Air-Gapped mode is active.\n`,
      };
    }
  }

  const streamLive = hooks?.streamLive === true;
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const writeStdout = (text: string): void => {
    stdoutChunks.push(text);
    if (hooks?.stdout !== undefined) {
      hooks.stdout.write(text);
    } else if (streamLive) {
      process.stdout.write(text);
    }
  };
  const writeStderr = (text: string): void => {
    stderrChunks.push(text);
    if (hooks?.stderr !== undefined) {
      hooks.stderr.write(text);
    } else if (streamLive) {
      process.stderr.write(text);
    }
  };

  const input = hooks?.stdin ?? process.stdin;
  const isTty =
    hooks?.isTty ??
    (hooks?.stdin === undefined && process.stdin.isTTY === true);
  const lineReader = createReplLineReader(input, isTty, writeStdout, hooks);

  const runner = createCliAgentRunner({
    manifest,
    manifestPath,
    profile,
    airGapped,
    approveWrites,
    autoConfirm,
    defaultProvider: resolvedProvider.provider,
    skillCatalog,
    knownSecrets,
    fetchFn: resolvedProvider.fetchFn,
    env,
    hooks,
    onConfirmCost: async (estimate) => {
      if (autoConfirm) {
        return true;
      }
      if (isTty || hooks?.promptConfirm !== undefined) {
        return await promptInteractiveCostConfirmation(estimate, (p) =>
          lineReader.askConfirm(p),
        );
      }
      return false;
    },
  });

  const catalog = createBuiltInAgentCommandCatalog();

  try {
    const harnessDb = await runner.getHarnessDatabase(manifest.id);
    const nowIso = hooks?.nowIso ?? (() => new Date().toISOString());

    let activeSessionId: string;
    if (sessionIdArg !== undefined && sessionIdArg.length > 0) {
      const existing = harnessDb.getSession(sessionIdArg);
      if (existing !== undefined && existing.vaultId !== manifest.id) {
        lineReader.close();
        await runner.disposeAll();
        return {
          exitCode: 1,
          stdout: "",
          stderr: `Session "${sessionIdArg}" belongs to Vault "${existing.vaultId}", not "${manifest.id}".\n`,
        };
      }
      if (existing === undefined) {
        harnessDb.createSession({
          id: sessionIdArg,
          vaultId: manifest.id,
          title: "CLI Chat Session",
          runtimeKind,
          createdAt: nowIso(),
        });
      }
      activeSessionId = sessionIdArg;
    } else {
      const newSessionId = `sess-${randomUUID()}`;
      harnessDb.createSession({
        id: newSessionId,
        vaultId: manifest.id,
        title: "CLI Chat Session",
        runtimeKind,
        createdAt: nowIso(),
      });
      activeSessionId = newSessionId;
    }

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
      nowIso,
    };

    writeStdout(
      `Kveria Chat (vault=${manifest.id}, session=${activeSessionId}, runtime=${runtimeKind}${airGapped ? ", air-gapped" : ""})\n`,
    );
    writeStdout("Type a prompt or /help for slash commands (/exit to quit).\n");

    const resolvedAcpAdapter =
      runtimeKind === "acp"
        ? resolveCliAcpAdapter(adapterId, hooks?.acpRegistry).adapter
        : undefined;

    while (true) {
      const rawLine = await lineReader.nextLine(`kveria(${activeSessionId})> `);
      if (rawLine === null) {
        break;
      }
      const trimmed = rawLine.trim();
      if (trimmed.length === 0) {
        continue;
      }

      if (trimmed === "/exit" || trimmed === "/quit") {
        writeStdout("Goodbye.\n");
        break;
      }

      if (trimmed === "/help") {
        writeStdout(formatChatHelp(catalog));
        continue;
      }

      if (trimmed === "/reasoning" || trimmed.startsWith("/reasoning ")) {
        const arg = trimmed.slice("/reasoning".length).trim().toLowerCase();
        if (arg === "on") {
          showReasoning = true;
        } else if (arg === "off") {
          showReasoning = false;
        } else if (arg.length > 0) {
          writeStderr(
            `Invalid /reasoning argument "${arg}". Usage: /reasoning [on|off]\n`,
          );
          continue;
        } else {
          showReasoning = !showReasoning;
        }
        writeStdout(`Reasoning visibility: ${showReasoning ? "on" : "off"}.\n`);
        continue;
      }

      if (trimmed.startsWith("/")) {
        const outcome = await catalog.execute(trimmed, commandContext, "cli");
        if (!outcome.ok) {
          writeStderr(formatCommandOutcomeText(outcome, knownSecrets));
          continue;
        }
        if (
          outcome.commandName === "rewind" ||
          (outcome.commandName === "compact" &&
            outcome.result.command === "compact" &&
            outcome.result.action === "execute" &&
            outcome.result.compacted)
        ) {
          runner.invalidateSessionRuntime(
            outcome.result.command === "rewind" ||
              outcome.result.command === "compact"
              ? outcome.result.sessionId
              : activeSessionId,
            manifest.id,
          );
        }
        writeStdout(formatCommandOutcomeText(outcome, knownSecrets));
        continue;
      }

      if (
        runtimeKind === "builtin" &&
        resolvedProvider.provider === undefined
      ) {
        writeStderr(
          `${redactTextK10(resolvedProvider.error ?? "No LLM provider configured.", knownSecrets)}\n`,
        );
        continue;
      }

      let activeRunId = "";
      let streamedText = false;
      const turnCards: EvidenceCard[] = [];
      const turnL0Spans: L0SourceSpan[] = [];
      const pendingApprovals: Promise<void>[] = [];

      const handleTurnApproval = async (
        runId: string,
        approval: AgentApprovalRequest,
      ): Promise<void> => {
        const preAuthorized =
          autoConfirm ||
          (approveWrites &&
            (approval.operationKind === "vault_write" ||
              approval.operationKind === "prompt_proposal"));
        if (preAuthorized) {
          await runner.resolveApproval({
            runId,
            approvalId: approval.approvalId,
            decision: "approve_once",
          });
          return;
        }
        if (isTty || hooks?.promptConfirm !== undefined) {
          const decision = await promptInteractiveApproval(
            approval,
            (p) => lineReader.askConfirm(p),
            knownSecrets,
          );
          await runner.resolveApproval({
            runId,
            approvalId: approval.approvalId,
            decision,
          });
          return;
        }
        writeStderr(
          `[approval:denied] ${approval.capability}: ${redactTextK10(approval.summary, knownSecrets)} (pass --approve-writes or run interactively)\n`,
        );
        await runner.resolveApproval({
          runId,
          approvalId: approval.approvalId,
          decision: "deny",
        });
      };

      const unsub = runner.subscribe((event: AgentRunnerStreamEvent) => {
        if (activeRunId.length > 0 && event.runId !== activeRunId) {
          return;
        }
        switch (event.type) {
          case "cost_estimate":
            writeStderr(
              `[cost] ${event.costEstimate.displayBadge} (~${event.costEstimate.estimatedInputTokens} in tokens)\n`,
            );
            break;
          case "thinking_delta":
            if (showReasoning) {
              writeStderr(`[thinking] ${event.delta}`);
            }
            break;
          case "text_delta":
            streamedText = true;
            writeStdout(event.delta);
            break;
          case "tool_call":
            writeStderr(`[tool] ${event.toolCall.name}\n`);
            break;
          case "tool_result":
            writeStderr(`[tool:${event.status}] ${event.toolName}\n`);
            break;
          case "approval_required":
            pendingApprovals.push(
              handleTurnApproval(event.runId, event.approval).catch(() => {}),
            );
            break;
          case "citations":
            turnCards.push(...event.evidenceCards);
            if (event.l0Spans !== undefined) {
              turnL0Spans.push(...event.l0Spans);
            }
            break;
          case "usage_actual": {
            const totalTok = event.usage?.totalTokens;
            const badge =
              event.quotaSummary?.displayBadge ??
              (event.estimatedActualUsd !== undefined
                ? `$${event.estimatedActualUsd.toFixed(6)}`
                : (event.billingMode ?? ""));
            writeStderr(
              `[usage] ${badge}${totalTok !== undefined ? ` | tokens=${totalTok}` : ""}\n`,
            );
            break;
          }
          case "error":
            writeStderr(`[error:${event.code}] ${event.message}\n`);
            break;
          case "turn_start":
          case "turn_end":
            break;
        }
      });

      try {
        const started = await runner.startRun({
          vaultId: manifest.id,
          sessionId: activeSessionId,
          question: trimmed,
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
          ...(resolvedProvider.provider !== undefined
            ? { provider: resolvedProvider.provider }
            : {}),
          stream: true,
        });
        activeRunId = started.runId;
        activeSessionId = started.sessionId;

        let turnResult: AgentTurnResult | undefined;
        try {
          turnResult = await runner.waitForRun(started.runId);
        } finally {
          await Promise.allSettled(pendingApprovals);
        }

        if (!streamedText && turnResult?.answer) {
          writeStdout(redactTextK10(turnResult.answer, knownSecrets));
        }
        const currentOut = stdoutChunks.join("");
        if (currentOut.length > 0 && !currentOut.endsWith("\n")) {
          writeStdout("\n");
        }

        let resolvedCards =
          turnCards.length > 0 ? turnCards : (turnResult?.evidenceCards ?? []);
        const resolvedL0 =
          turnL0Spans.length > 0
            ? turnL0Spans
            : (turnResult?.l0FallbackSpans ?? []);
        if (
          resolvedCards.length === 0 &&
          hasReconciledVaultDatabase(manifest.id, env)
        ) {
          resolvedCards = await retrieveVaultFallbackEvidence(
            manifest.id,
            trimmed,
            env,
            nowIso,
            knownSecrets,
          );
        }
        const citations = collectK5Citations(
          resolvedCards,
          resolvedL0,
          knownSecrets,
        );
        if (citations.length > 0) {
          writeStdout("Citations (K-5):\n");
          for (const cite of citations) {
            writeStdout(
              `  - [${cite.origin}] doc=${cite.docId} [${cite.charStart}..${cite.charEnd}] sha256=${cite.quoteSha256.slice(0, 12)}: "${cite.quote}"\n`,
            );
          }
        }
      } catch (error: unknown) {
        const message =
          error instanceof AcpClientError || error instanceof Error
            ? error.message
            : String(error);
        writeStderr(`${redactTextK10(message, knownSecrets)}\n`);
      } finally {
        unsub();
      }
    }

    return {
      exitCode: 0,
      stdout: stdoutChunks.join(""),
      stderr: stderrChunks.join(""),
      ...(streamLive ? { alreadyFlushed: true } : {}),
    };
  } finally {
    lineReader.close();
    await mcpManager.detachAll().catch(() => {});
    await runner.disposeAll();
  }
}
