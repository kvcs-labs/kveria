import { lstatSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentRunnerEventSink, AgentSessionRunner } from "@kveria/agent";
import { createAgentWorkflowExecutionHost } from "@kveria/agent";
import {
  createPluginHostDispatcher,
  createPluginLifecycleManager,
  createPluginWorkflowNodeExecutorBridge,
  type PluginLifecycleManager,
  type ProfilePluginPolicyConfig,
  type VaultPluginPolicyConfig,
} from "@kveria/plugin-host";
import {
  createWorkflowRuntime,
  createWorkflowToolService,
  createWorkflowToolTriggerDelegate,
  createPluginWorkflowNodeRegistrations,
  DEFAULT_WORKFLOW_REGISTRY,
  mergePluginWorkflowNodeRegistry,
  type WorkflowNodeTypeRegistry,
  type WorkflowRuntime,
  type WorkflowToolBudgetOverride,
  type WorkflowToolService,
} from "@kveria/workflow";
import type {
  WorkflowTriggerRunDelegate,
  WorkflowTriggerSourceRoot,
} from "@kveria/workflow/core";
import { resolveVaultMounts } from "@kveria/storage";
import type { EnvMap, ProfileConfig, VaultManifest } from "@kveria/core";
import { readFlagValue } from "./flag-utils.ts";
import type { CliExecutionResult } from "./types.ts";
import {
  createCliAgentRunner,
  createCliSkillCatalog,
  readCliProfileConfig,
} from "./agent-helpers.ts";
import {
  loadValidatedVaultManifestWithPath,
  type LoadedVaultManifestContext,
} from "./vault-commands.ts";
import type { CliAgentHooks } from "./agent-helpers.ts";

const WORKFLOW_USAGE = [
  "Usage:",
  "  kveria workflow list <vault> [--json]",
  "  kveria workflow validate <vault> <workflowId|path> [--inputs <json>] [--document <file>] [--json]",
  "  kveria workflow run <vault> <workflowId|path> [--inputs <json>] [--budget-cost <usd>] [--budget-tokens <n>] [--budget-duration-ms <n>] [--wait|--no-wait] [--stream] [--timeout-ms <n>] [--approve-writes] [--json]",
  "  kveria workflow status <vault> <runId> [--json]",
  "  kveria workflow cancel <vault> <runId> [--json]",
  "  kveria workflow triggers list <vault> [--workflow <id>] [--json]",
  "  kveria workflow triggers create <vault> <workflowId|path> --kind <schedule|file-watch|webhook> --config <json> [--inputs <json>] [--name <name>] [--max-concurrency <n>] [--max-runs-per-minute <n>] [--approve-writes] [--json]",
  "  kveria workflow triggers events <vault> [<triggerId>] [--limit <n>] [--json]",
  "  kveria workflow triggers pause|resume|delete|cancel-runs <vault> <triggerId> [--json]",
].join("\n");

function formatWorkflowError(
  code: string,
  message: string,
  asJson: boolean,
  usage?: string,
  action = "workflow",
): CliExecutionResult {
  if (asJson) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `${JSON.stringify({ ok: false, action, error: { code, message } }, null, 2)}\n`,
    };
  }
  const stderr =
    usage !== undefined ? `${message}\n${usage}\n` : `${message}\n`;
  return { exitCode: 1, stdout: "", stderr };
}

interface CliWorkflowRuntimeBundle {
  readonly runtime: WorkflowRuntime;
  readonly registry: WorkflowNodeTypeRegistry;
  readonly pluginManager: PluginLifecycleManager;
  readonly triggerService: WorkflowToolService;
  readonly dispose: () => Promise<void>;
}

function buildCliTriggerSourceRoots(
  vault: LoadedVaultManifestContext,
  env: EnvMap,
): readonly WorkflowTriggerSourceRoot[] {
  const vaultBaseDir = dirname(vault.manifestPath);
  const mounts = resolveVaultMounts({
    manifest: vault.manifest,
    vaultBaseDir,
    env,
  });
  const byId = new Map(
    vault.manifest.sources.map((entry) => [entry.id, entry]),
  );
  const roots: WorkflowTriggerSourceRoot[] = [];
  for (const mount of mounts.sources) {
    if (mount.state !== "resolved" || mount.resolvedPath === undefined) {
      continue;
    }
    const source = byId.get(mount.sourceRefId);
    if (source === undefined) {
      continue;
    }
    try {
      const stat = lstatSync(mount.resolvedPath);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        continue;
      }
    } catch {
      continue;
    }
    roots.push({
      sourceRefId: mount.sourceRefId,
      rootPath: mount.resolvedPath,
      ...(source.includeGlobs !== undefined
        ? { includeGlobs: source.includeGlobs }
        : {}),
      ...(source.excludeGlobs !== undefined
        ? { excludeGlobs: source.excludeGlobs }
        : {}),
    });
  }
  return roots;
}

function buildProfilePluginPolicy(
  profile: ProfileConfig | null,
): ProfilePluginPolicyConfig {
  return {
    profileId: profile?.id ?? "default",
    globalPluginsEnabled: profile?.globalPluginsEnabled ?? true,
    airGapped: profile?.airGapped ?? false,
    plugins: profile?.plugins ?? {},
  };
}

function buildVaultPluginPolicy(
  manifest: VaultManifest,
): VaultPluginPolicyConfig {
  const sourceRefAccess: Record<string, "read-write" | "read-only"> = {};
  for (const source of manifest.sources) {
    sourceRefAccess[source.id] =
      source.access === "read-only" ? "read-only" : "read-write";
  }
  return {
    vaultId: manifest.id,
    availableSourceRefIds: manifest.sources.map((source) => source.id),
    sourceRefAccess,
    overrides: manifest.pluginOverrides ?? {},
  };
}

async function createCliWorkflowRuntimeBundle(params: {
  readonly vault: LoadedVaultManifestContext;
  readonly env: EnvMap;
  readonly profile: ProfileConfig | null;
  readonly hooks?: CliAgentHooks;
  readonly approveWrites: boolean;
  readonly autoConfirm: boolean;
  readonly airGapped: boolean;
  readonly eventSink?: AgentRunnerEventSink;
  readonly pluginManagerOverride?: PluginLifecycleManager;
}): Promise<CliWorkflowRuntimeBundle> {
  const { vault, env, profile } = params;
  let agentRunner: AgentSessionRunner | undefined;
  const getAgentRunner = (): AgentSessionRunner => {
    if (agentRunner === undefined) {
      agentRunner = createCliAgentRunner({
        manifest: vault.manifest,
        manifestPath: vault.manifestPath,
        profile,
        airGapped: params.airGapped,
        approveWrites: params.approveWrites || params.autoConfirm,
        autoConfirm: params.autoConfirm,
        skillCatalog: createCliSkillCatalog(
          vault.vaultBaseDir,
          vault.manifest.id,
          env,
        ),
        knownSecrets: [],
        env,
        ...(params.hooks !== undefined ? { hooks: params.hooks } : {}),
      });
    }
    return agentRunner;
  };
  const pluginManager =
    params.pluginManagerOverride ??
    createPluginLifecycleManager({
      env,
      dispatcher: createPluginHostDispatcher(),
      profilePolicy: buildProfilePluginPolicy(profile),
      vaultPolicy: buildVaultPluginPolicy(vault.manifest),
      offlineMode: params.airGapped,
      runtimeBindings: {},
    });
  if (params.pluginManagerOverride === undefined) {
    try {
      await pluginManager.activateForVault(
        buildVaultPluginPolicy(vault.manifest),
      );
    } catch {
      // Plugin activation failures remain isolated per plugin.
    }
  }
  const pluginBridge = createPluginWorkflowNodeExecutorBridge({
    manager: pluginManager,
  });
  const pluginEntries = pluginBridge.listActiveNodes();
  const registry = mergePluginWorkflowNodeRegistry(
    DEFAULT_WORKFLOW_REGISTRY,
    pluginEntries,
    (request) => pluginBridge.execute(request),
  );
  const host = createAgentWorkflowExecutionHost({
    env,
    getActiveVault: () => ({
      manifest: vault.manifest,
      manifestPath: vault.manifestPath,
    }),
    getActiveProfile: () => profile,
    getAgentRunner,
    pluginManager,
    ...(params.hooks?.fetchFn !== undefined
      ? { fetchFn: params.hooks.fetchFn }
      : {}),
    isAirGapped: () => params.airGapped,
    ...(params.approveWrites || params.autoConfirm
      ? { requestApproval: () => ({ decision: "approved" as const }) }
      : {}),
  });
  let triggerDelegate: WorkflowTriggerRunDelegate | undefined;
  const runtime = await createWorkflowRuntime({
    env,
    capabilities: [
      "vault.read",
      "vault.write",
      "qcce.query",
      "canvas.write",
      "agent",
      "agent.acp",
      "llm",
      "mcp.tool",
      "plugin.tool",
      "network.outbound",
      "process.spawn",
      "ui.panel",
    ],
    nodeTypes: createPluginWorkflowNodeRegistrations(pluginEntries, (request) =>
      pluginBridge.execute(request),
    ),
    host,
    triggers: {
      allowSchedule: true,
      allowFileWatch: true,
      allowWebhook: true,
      allowNonLoopbackWebhook: false,
      isAirGapped: () => params.airGapped,
      sourceRoots: () => buildCliTriggerSourceRoots(vault, env),
      runDelegate: async (request) => {
        if (triggerDelegate === undefined) {
          throw new Error("CLI workflow trigger delegate is not configured.");
        }
        return await triggerDelegate(request);
      },
    },
  });
  const triggerService = createWorkflowToolService({
    runtime,
    vault: { manifest: vault.manifest, manifestPath: vault.manifestPath },
    env,
    registry,
    capabilities: [
      "vault.read",
      "vault.write",
      "qcce.query",
      "canvas.write",
      "agent",
      "agent.acp",
      "llm",
      "mcp.tool",
      "plugin.tool",
      "network.outbound",
      "process.spawn",
      "ui.panel",
    ],
    requireApprovalForSideEffects: true,
    ...(params.approveWrites || params.autoConfirm
      ? { requestApproval: () => true }
      : {}),
  });
  triggerDelegate = createWorkflowToolTriggerDelegate(triggerService);
  return {
    runtime,
    registry,
    pluginManager,
    triggerService,
    dispose: async () => {
      runtime.dispose();
      pluginBridge.dispose();
      await agentRunner?.disposeAll().catch(() => {});
      if (params.pluginManagerOverride === undefined) {
        await pluginManager.dispose().catch(() => {});
      }
    },
  };
}

function parseJsonObjectInput(
  raw: string,
  flagName: string,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${flagName} must be valid JSON.`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${flagName} must be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

function formatHumanWorkflowResult(
  action: string,
  payload: Record<string, unknown>,
): string {
  if (action.startsWith("workflow-triggers-")) {
    return formatHumanTriggerResult(action, payload);
  }
  if (action === "workflow-list") {
    const workflows = Array.isArray(payload.workflows)
      ? (payload.workflows as Array<Record<string, unknown>>)
      : [];
    if (workflows.length === 0) {
      return "No .kvflow workflows found in the active Vault.\n";
    }
    return `${workflows
      .map((entry) => {
        const sideEffects =
          entry.sideEffectful === true ? " [side effects]" : "";
        return `${String(entry.workflowId)}  ${String(entry.relativePath)}  ${String(entry.name)}${sideEffects}`;
      })
      .join("\n")}\n`;
  }
  if (action === "workflow-run") {
    return `Run ${String(payload.runId)} (${String(payload.workflowId)}): ${String(payload.status)}\n`;
  }
  if (action === "workflow-status") {
    const run = payload.run as Record<string, unknown> | undefined;
    if (run === undefined) {
      return "";
    }
    return `Run ${String(run.runId)}: ${String(run.status)} (${String(run.durationMs)}ms, $${Number((run.usage as { costUsd?: number } | undefined)?.costUsd ?? 0).toFixed(4)})\n`;
  }
  if (action === "workflow-cancel") {
    return `Run ${String(payload.runId)} cancelled=${String(payload.cancelled)} status=${String(payload.status)}\n`;
  }
  if (action === "workflow-validate") {
    return payload.valid === true
      ? "Workflow is valid.\n"
      : `Workflow is invalid: ${(Array.isArray(payload.errors) ? payload.errors : []).map(String).join("; ")}\n`;
  }
  return `${JSON.stringify(payload, null, 2)}\n`;
}

function unwrapToolResult(
  result: Record<string, unknown>,
  asJson: boolean,
  action: string,
): CliExecutionResult {
  if (
    result.ok === false &&
    typeof result.error === "object" &&
    result.error !== null
  ) {
    const error = result.error as { code?: string; message?: string };
    return formatWorkflowError(
      error.code ?? "WORKFLOW_ERROR",
      error.message ?? "Workflow operation failed.",
      asJson,
      undefined,
      action,
    );
  }
  return {
    exitCode: 0,
    stdout: asJson
      ? `${JSON.stringify(result, null, 2)}\n`
      : formatHumanWorkflowResult(action, result),
    stderr: "",
  };
}

function formatHumanTriggerResult(
  action: string,
  payload: Record<string, unknown>,
): string {
  if (action === "workflow-triggers-list") {
    const triggers = Array.isArray(payload.triggers)
      ? (payload.triggers as Array<Record<string, unknown>>)
      : [];
    if (triggers.length === 0) {
      return "No workflow triggers configured.\n";
    }
    return `${triggers
      .map(
        (trigger) =>
          `${String(trigger.triggerId)}  ${String(trigger.kind)}  ${String(trigger.state)}  ${String(trigger.workflowId)}  ${String(trigger.name)}`,
      )
      .join("\n")}\n`;
  }
  if (action === "workflow-triggers-events") {
    const events = Array.isArray(payload.events)
      ? (payload.events as Array<Record<string, unknown>>)
      : [];
    if (events.length === 0) {
      return "No workflow trigger events.\n";
    }
    return `${events
      .map(
        (event) =>
          `${String(event.eventId)}  ${String(event.triggerId)}  ${String(event.status)}${event.runId !== null && event.runId !== undefined ? `  run=${String(event.runId)}` : ""}`,
      )
      .join("\n")}\n`;
  }
  if (payload.trigger !== undefined && typeof payload.trigger === "object") {
    const trigger = payload.trigger as Record<string, unknown>;
    return `Trigger ${String(trigger.triggerId)} (${String(trigger.kind)}): ${String(trigger.state)}\n`;
  }
  return `${JSON.stringify(payload, null, 2)}\n`;
}

async function runWorkflowTriggersCommand(
  args: readonly string[],
  env: EnvMap,
  hooks?: CliAgentHooks,
): Promise<CliExecutionResult> {
  const triggerAction = args[0];
  const rest = args.slice(1);
  const asJson = rest.includes("--json");
  const knownActions = new Set([
    "list",
    "create",
    "events",
    "pause",
    "resume",
    "delete",
    "cancel-runs",
  ]);
  const action = `workflow-triggers-${triggerAction ?? "unknown"}`;
  if (
    triggerAction === undefined ||
    triggerAction === "--help" ||
    triggerAction === "-h"
  ) {
    return { exitCode: 0, stdout: `${WORKFLOW_USAGE}\n`, stderr: "" };
  }
  if (!knownActions.has(triggerAction)) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      `Unknown workflow triggers subcommand: ${triggerAction}`,
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }
  let approveWrites = false;
  let autoConfirm = false;
  let workflowIdFilter: string | undefined;
  let kind: string | undefined;
  let configRaw: string | undefined;
  let inputsRaw: string | undefined;
  let name: string | undefined;
  let maxConcurrency: number | undefined;
  let maxRunsPerMinute: number | undefined;
  let limit: number | undefined;
  let vaultArg: string | undefined;
  const positionals: string[] = [];
  try {
    for (let index = 0; index < rest.length; index += 1) {
      const token = rest[index]!;
      if (token === "--json") {
        continue;
      }
      if (token === "--approve-writes") {
        approveWrites = true;
        continue;
      }
      if (token === "--yes" || token === "-y") {
        autoConfirm = true;
        continue;
      }
      if (token === "--vault" || token.startsWith("--vault=")) {
        const parsed = readFlagValue(rest, index, "--vault");
        index = parsed.nextIndex;
        vaultArg = parsed.value;
        continue;
      }
      if (token === "--workflow" || token.startsWith("--workflow=")) {
        const parsed = readFlagValue(rest, index, "--workflow");
        index = parsed.nextIndex;
        workflowIdFilter = parsed.value;
        continue;
      }
      if (token === "--kind" || token.startsWith("--kind=")) {
        const parsed = readFlagValue(rest, index, "--kind");
        index = parsed.nextIndex;
        kind = parsed.value;
        continue;
      }
      if (token === "--config" || token.startsWith("--config=")) {
        const parsed = readFlagValue(rest, index, "--config");
        index = parsed.nextIndex;
        configRaw = parsed.value;
        continue;
      }
      if (token === "--inputs" || token.startsWith("--inputs=")) {
        const parsed = readFlagValue(rest, index, "--inputs");
        index = parsed.nextIndex;
        inputsRaw = parsed.value;
        continue;
      }
      if (token === "--name" || token.startsWith("--name=")) {
        const parsed = readFlagValue(rest, index, "--name");
        index = parsed.nextIndex;
        name = parsed.value;
        continue;
      }
      if (
        token === "--max-concurrency" ||
        token.startsWith("--max-concurrency=")
      ) {
        const parsed = readFlagValue(rest, index, "--max-concurrency");
        index = parsed.nextIndex;
        const value = Number(parsed.value);
        if (!Number.isInteger(value) || value < 1 || value > 16) {
          throw new Error(
            "--max-concurrency must be an integer between 1 and 16.",
          );
        }
        maxConcurrency = value;
        continue;
      }
      if (
        token === "--max-runs-per-minute" ||
        token.startsWith("--max-runs-per-minute=")
      ) {
        const parsed = readFlagValue(rest, index, "--max-runs-per-minute");
        index = parsed.nextIndex;
        const value = Number(parsed.value);
        if (!Number.isInteger(value) || value < 1 || value > 600) {
          throw new Error(
            "--max-runs-per-minute must be an integer between 1 and 600.",
          );
        }
        maxRunsPerMinute = value;
        continue;
      }
      if (token === "--limit" || token.startsWith("--limit=")) {
        const parsed = readFlagValue(rest, index, "--limit");
        index = parsed.nextIndex;
        const value = Number(parsed.value);
        if (!Number.isInteger(value) || value < 1 || value > 200) {
          throw new Error("--limit must be an integer between 1 and 200.");
        }
        limit = value;
        continue;
      }
      if (token.startsWith("-")) {
        throw new Error(`Unknown option: ${token}`);
      }
      positionals.push(token);
    }
    if (vaultArg === undefined) {
      vaultArg = positionals.shift();
    }
  } catch (error: unknown) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      error instanceof Error ? error.message : String(error),
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }
  if (vaultArg === undefined || vaultArg.trim().length === 0) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      "Missing required <vault> argument.",
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }
  const workflowRef =
    triggerAction === "create" ? positionals.shift() : undefined;
  const triggerId = [
    "events",
    "pause",
    "resume",
    "delete",
    "cancel-runs",
  ].includes(triggerAction)
    ? positionals.shift()
    : undefined;
  if (
    triggerAction === "create" &&
    (workflowRef === undefined || kind === undefined || configRaw === undefined)
  ) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      "triggers create requires <workflowId|path>, --kind, and --config <json>.",
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }
  if (
    ["pause", "resume", "delete", "cancel-runs"].includes(triggerAction) &&
    triggerId === undefined
  ) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      `Missing triggerId for workflow triggers ${triggerAction}.`,
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }
  if (positionals.length > 0) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      `Unexpected argument: ${positionals[0]}`,
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }
  let vault: LoadedVaultManifestContext;
  try {
    vault = loadValidatedVaultManifestWithPath(vaultArg, env);
  } catch (error: unknown) {
    return formatWorkflowError(
      "MANIFEST_INVALID",
      error instanceof Error ? error.message : String(error),
      asJson,
      undefined,
      action,
    );
  }
  const profile = readCliProfileConfig(env);
  const airGapped = profile?.airGapped === true;
  let bundle: CliWorkflowRuntimeBundle | undefined;
  try {
    bundle = await createCliWorkflowRuntimeBundle({
      vault,
      env,
      profile,
      ...(hooks !== undefined ? { hooks } : {}),
      approveWrites,
      autoConfirm,
      airGapped,
    });
    const service = bundle.triggerService;
    let payload: Record<string, unknown>;
    if (triggerAction === "list") {
      const result = await service.listTriggers(
        workflowIdFilter !== undefined ? { workflowId: workflowIdFilter } : {},
      );
      payload = {
        ...result,
        action,
        vaultId: vault.manifest.id,
      };
      return unwrapToolResult(payload, asJson, action);
    }
    if (triggerAction === "events") {
      const result = await service.listTriggerEvents({
        ...(triggerId !== undefined ? { triggerId } : {}),
        ...(limit !== undefined ? { limit } : {}),
      });
      payload = { ...result, action, vaultId: vault.manifest.id };
      return unwrapToolResult(payload, asJson, action);
    }
    if (triggerAction === "create") {
      let config: unknown;
      try {
        config = JSON.parse(configRaw!);
      } catch {
        throw new Error("--config must be valid JSON.");
      }
      const inputs =
        inputsRaw !== undefined
          ? parseJsonObjectInput(inputsRaw, "--inputs")
          : undefined;
      const ref = workflowRef!;
      const isPath = ref.includes("/") || ref.toLowerCase().endsWith(".kvflow");
      const result = await service.createTrigger({
        ...(isPath ? { workflowPath: ref } : { workflowId: ref }),
        kind: kind as "schedule" | "file-watch" | "webhook",
        config: config as never,
        ...(inputs !== undefined
          ? { inputs: inputs as Readonly<Record<string, never>> }
          : {}),
        ...(name !== undefined ? { name } : {}),
        ...(maxConcurrency !== undefined ? { maxConcurrency } : {}),
        ...(maxRunsPerMinute !== undefined ? { maxRunsPerMinute } : {}),
      });
      payload = { ...result, action, vaultId: vault.manifest.id };
      return unwrapToolResult(payload, asJson, action);
    }
    if (triggerAction === "pause") {
      const result = await service.pauseTrigger(triggerId!);
      payload = { ...result, action, vaultId: vault.manifest.id };
      return unwrapToolResult(payload, asJson, action);
    }
    if (triggerAction === "resume") {
      const result = await service.resumeTrigger(triggerId!);
      payload = { ...result, action, vaultId: vault.manifest.id };
      return unwrapToolResult(payload, asJson, action);
    }
    if (triggerAction === "delete") {
      const result = await service.deleteTrigger(triggerId!);
      payload = { ...result, action, vaultId: vault.manifest.id };
      return unwrapToolResult(payload, asJson, action);
    }
    if (triggerAction === "cancel-runs") {
      const result = await service.cancelTriggerRuns(triggerId!);
      payload = { ...result, action, vaultId: vault.manifest.id };
      return unwrapToolResult(payload, asJson, action);
    }
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      `Unsupported triggers action: ${triggerAction}`,
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  } catch (error: unknown) {
    const code =
      typeof (error as { readonly code?: unknown })?.code === "string"
        ? (error as { readonly code: string }).code
        : "WORKFLOW_ERROR";
    const message = error instanceof Error ? error.message : String(error);
    return formatWorkflowError(code, message, asJson, undefined, action);
  } finally {
    await bundle?.dispose();
  }
}

/**
 * Executes `kveria workflow <list|validate|run|status|cancel> ...` with the
 * same Vault catalog confinement, capability/budget gates, approval boundaries,
 * and structured error codes as Built-in Agent and Local MCP workflow tools.
 *
 * @param args CLI arguments following `workflow`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param _cwd Working directory override.
 * @param hooks Optional injectable CLI transport/approval hooks.
 * @returns Exit code alongside captured `stdout` and `stderr`.
 */
export async function runWorkflowCommand(
  args: readonly string[],
  env: EnvMap = process.env,
  _cwd: string = process.cwd(),
  hooks?: CliAgentHooks,
): Promise<CliExecutionResult> {
  const subcommand = args[0];
  if (
    subcommand === undefined ||
    subcommand === "--help" ||
    subcommand === "-h"
  ) {
    return { exitCode: 0, stdout: `${WORKFLOW_USAGE}\n`, stderr: "" };
  }
  const rest = args.slice(1);
  if (subcommand === "triggers") {
    return await runWorkflowTriggersCommand(rest, env, hooks);
  }
  const asJson = rest.includes("--json");
  const action =
    subcommand === "list"
      ? "workflow-list"
      : subcommand === "validate"
        ? "workflow-validate"
        : subcommand === "run"
          ? "workflow-run"
          : subcommand === "status"
            ? "workflow-status"
            : subcommand === "cancel"
              ? "workflow-cancel"
              : "workflow";

  if (
    subcommand !== "list" &&
    subcommand !== "validate" &&
    subcommand !== "run" &&
    subcommand !== "status" &&
    subcommand !== "cancel"
  ) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      `Unknown workflow subcommand: ${subcommand}`,
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }

  let approveWrites = false;
  let autoConfirm = false;
  let stream = false;
  let wait = true;
  let timeoutMs: number | undefined;
  let inputs: Record<string, unknown> | undefined;
  let budget: WorkflowToolBudgetOverride | undefined;
  let workflowRef: string | undefined;
  let runId: string | undefined;
  let documentPath: string | undefined;
  let vaultArg: string | undefined;
  const positionals: string[] = [];
  try {
    for (let index = 0; index < rest.length; index += 1) {
      const token = rest[index]!;
      if (token === "--json") {
        continue;
      }
      if (token === "--approve-writes") {
        approveWrites = true;
        continue;
      }
      if (token === "--yes" || token === "-y") {
        autoConfirm = true;
        continue;
      }
      if (token === "--stream") {
        stream = true;
        continue;
      }
      if (token === "--wait") {
        wait = true;
        continue;
      }
      if (token === "--no-wait") {
        wait = false;
        continue;
      }
      if (token === "--vault" || token.startsWith("--vault=")) {
        const parsed = readFlagValue(rest, index, "--vault");
        index = parsed.nextIndex;
        vaultArg = parsed.value;
        continue;
      }
      if (token === "--inputs" || token.startsWith("--inputs=")) {
        const parsed = readFlagValue(rest, index, "--inputs");
        index = parsed.nextIndex;
        inputs = parseJsonObjectInput(parsed.value, "--inputs");
        continue;
      }
      if (token === "--document" || token.startsWith("--document=")) {
        const parsed = readFlagValue(rest, index, "--document");
        index = parsed.nextIndex;
        documentPath = parsed.value;
        continue;
      }
      if (token === "--budget-cost" || token.startsWith("--budget-cost=")) {
        const parsed = readFlagValue(rest, index, "--budget-cost");
        index = parsed.nextIndex;
        const value = Number(parsed.value);
        if (!Number.isFinite(value) || value < 0) {
          throw new Error("--budget-cost must be a non-negative number.");
        }
        budget = { ...(budget ?? {}), maxCostUsd: value };
        continue;
      }
      if (token === "--budget-tokens" || token.startsWith("--budget-tokens=")) {
        const parsed = readFlagValue(rest, index, "--budget-tokens");
        index = parsed.nextIndex;
        const value = Number(parsed.value);
        if (!Number.isInteger(value) || value < 0) {
          throw new Error("--budget-tokens must be a non-negative integer.");
        }
        budget = { ...(budget ?? {}), maxTokens: value };
        continue;
      }
      if (
        token === "--budget-duration-ms" ||
        token.startsWith("--budget-duration-ms=")
      ) {
        const parsed = readFlagValue(rest, index, "--budget-duration-ms");
        index = parsed.nextIndex;
        const value = Number(parsed.value);
        if (!Number.isInteger(value) || value < 1) {
          throw new Error("--budget-duration-ms must be a positive integer.");
        }
        budget = { ...(budget ?? {}), maxDurationMs: value };
        continue;
      }
      if (token === "--timeout-ms" || token.startsWith("--timeout-ms=")) {
        const parsed = readFlagValue(rest, index, "--timeout-ms");
        index = parsed.nextIndex;
        const value = Number(parsed.value);
        if (!Number.isInteger(value) || value < 1 || value > 300_000) {
          throw new Error(
            "--timeout-ms must be an integer between 1 and 300000.",
          );
        }
        timeoutMs = value;
        continue;
      }
      if (token.startsWith("-")) {
        throw new Error(`Unknown option: ${token}`);
      }
      positionals.push(token);
    }
    if (vaultArg === undefined) {
      vaultArg = positionals.shift();
    }
    if (subcommand === "validate" || subcommand === "run") {
      workflowRef = positionals.shift();
    } else if (subcommand === "status" || subcommand === "cancel") {
      runId = positionals.shift();
    }
    if (positionals.length > 0) {
      throw new Error(`Unexpected argument: ${positionals[0]}`);
    }
  } catch (error: unknown) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      error instanceof Error ? error.message : String(error),
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }

  if (vaultArg === undefined || vaultArg.trim().length === 0) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      "Missing required <vault> argument.",
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }
  if (
    (subcommand === "validate" || subcommand === "run") &&
    workflowRef === undefined
  ) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      `Missing workflowId or path for workflow ${subcommand}.`,
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }
  if (
    (subcommand === "status" || subcommand === "cancel") &&
    runId === undefined
  ) {
    return formatWorkflowError(
      "INVALID_ARGUMENT",
      `Missing runId for workflow ${subcommand}.`,
      asJson,
      WORKFLOW_USAGE,
      action,
    );
  }

  let vault: LoadedVaultManifestContext;
  try {
    vault = loadValidatedVaultManifestWithPath(vaultArg, env);
  } catch (error: unknown) {
    return formatWorkflowError(
      "MANIFEST_INVALID",
      error instanceof Error ? error.message : String(error),
      asJson,
      undefined,
      action,
    );
  }
  const profile = readCliProfileConfig(env);
  const airGapped = profile?.airGapped === true;
  let bundle: CliWorkflowRuntimeBundle | undefined;
  try {
    bundle = await createCliWorkflowRuntimeBundle({
      vault,
      env,
      profile,
      ...(hooks !== undefined ? { hooks } : {}),
      approveWrites,
      autoConfirm,
      airGapped,
    });
    const service = createWorkflowToolService({
      runtime: bundle.runtime,
      vault: { manifest: vault.manifest, manifestPath: vault.manifestPath },
      env,
      registry: bundle.registry,
      capabilities:
        subcommand === "list" || subcommand === "validate"
          ? ["vault.read", "vault.write", "qcce.query", "canvas.write"]
          : [
              "vault.read",
              "vault.write",
              "qcce.query",
              "canvas.write",
              "agent",
              "agent.acp",
              "llm",
              "plugin.tool",
            ],
      requireApprovalForSideEffects: true,
      ...(approveWrites || autoConfirm ? { requestApproval: () => true } : {}),
      readOnly:
        subcommand === "list" ||
        subcommand === "validate" ||
        subcommand === "status",
    });
    if (subcommand === "list") {
      const snapshot = await service.list();
      const payload = {
        ok: true,
        action,
        vaultId: vault.manifest.id,
        workflows: snapshot.workflows.map((entry) => ({
          workflowId: entry.workflowId,
          name: entry.name,
          ...(entry.description !== undefined
            ? { description: entry.description }
            : {}),
          sourceRefId: entry.sourceRefId,
          relativePath: entry.relativePath,
          sha256: entry.sha256,
          byteLength: entry.byteLength,
          nodeCount: entry.nodeCount,
          sideEffectful: entry.sideEffectful,
          emitsApproval: entry.emitsApproval,
          requiredCapabilities: entry.requiredCapabilities,
          variables: entry.variables,
        })),
        invalidCount: snapshot.invalid.length,
        invalid: snapshot.invalid.slice(0, 20),
        count: snapshot.workflows.length,
      };
      return {
        exitCode: 0,
        stdout: asJson
          ? `${JSON.stringify(payload, null, 2)}\n`
          : formatHumanWorkflowResult(action, payload),
        stderr: "",
      };
    }
    if (subcommand === "validate") {
      const ref = workflowRef!;
      let document: unknown;
      if (documentPath !== undefined) {
        document = readFileSync(documentPath, "utf8");
      }
      const isPath = ref.includes("/") || ref.toLowerCase().endsWith(".kvflow");
      const result = await service.validate({
        ...(document !== undefined
          ? { document }
          : isPath
            ? { workflowPath: ref }
            : { workflowId: ref }),
        ...(inputs !== undefined
          ? { inputs: inputs as Record<string, never> }
          : {}),
      });
      const payload = { ...result, action, vaultId: vault.manifest.id };
      return {
        exitCode: result.valid ? 0 : 1,
        stdout: asJson
          ? `${JSON.stringify(payload, null, 2)}\n`
          : formatHumanWorkflowResult(action, payload),
        stderr: "",
      };
    }
    if (subcommand === "status") {
      const result = await service.getRun({
        runId: runId!,
        ...(timeoutMs !== undefined ? { waitMs: timeoutMs } : {}),
      });
      const payload = {
        ...result,
        action,
        vaultId: vault.manifest.id,
      };
      return unwrapToolResult(payload, asJson, action);
    }
    if (subcommand === "cancel") {
      const result = await service.cancel({ runId: runId! });
      const payload = {
        ...result,
        action,
        vaultId: vault.manifest.id,
      };
      return unwrapToolResult(payload, asJson, action);
    }
    const ref = workflowRef!;
    const isPath = ref.includes("/") || ref.toLowerCase().endsWith(".kvflow");
    const result = await service.run({
      ...(isPath ? { workflowPath: ref } : { workflowId: ref }),
      ...(inputs !== undefined
        ? { inputs: inputs as Record<string, never> }
        : {}),
      ...(budget !== undefined ? { budget } : {}),
      wait,
      ...(timeoutMs !== undefined ? { waitMs: timeoutMs } : {}),
    });
    const payload = {
      ...result,
      action,
      vaultId: vault.manifest.id,
    };
    if (result.ok === true && result.status === "failed") {
      return {
        exitCode: 1,
        stdout: asJson
          ? `${JSON.stringify(payload, null, 2)}\n`
          : formatHumanWorkflowResult(action, payload),
        stderr: "",
      };
    }
    return unwrapToolResult(payload, asJson, action);
  } catch (error: unknown) {
    const code =
      typeof (error as { readonly code?: unknown })?.code === "string"
        ? (error as { readonly code: string }).code
        : "WORKFLOW_ERROR";
    const message = error instanceof Error ? error.message : String(error);
    return formatWorkflowError(code, message, asJson, undefined, action);
  } finally {
    await bundle?.dispose();
  }
}
