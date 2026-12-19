import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvMap, ProfileConfig, VaultManifest } from "@kveria/core";
import {
  createAgentSessionRunner,
  type AgentRunnerStreamEvent,
} from "@kveria/agent";
import {
  assertValidWorkflowDocument,
  createWorkflowRuntime,
  serializeWorkflowDocument,
  type WorkflowRuntime,
} from "@kveria/workflow";

const tempDirs: string[] = [];
const runtimes: WorkflowRuntime[] = [];
const servers: Array<{ stop(force?: boolean): void }> = [];

afterEach(() => {
  while (servers.length > 0) {
    servers.pop()?.stop(true);
  }
  while (runtimes.length > 0) {
    try {
      runtimes.pop()?.dispose();
    } catch {
      // Already disposed.
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-workflow-agent-"));
  tempDirs.push(dir);
  return dir;
}

function makeEnv(root: string): EnvMap {
  return {
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "xdg-config"),
    XDG_DATA_HOME: join(root, "xdg-data"),
    XDG_STATE_HOME: join(root, "xdg-state"),
    XDG_CACHE_HOME: join(root, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(root, "kveria-config"),
    KVERIA_VAULT_PATH: join(root, "kveria-vaults"),
    KVERIA_DATA_PATH: join(root, "kveria-data"),
    KVERIA_STATE_PATH: join(root, "kveria-state"),
    KVERIA_CACHE_PATH: join(root, "kveria-cache"),
  };
}

describe("Built-in Agent workflow tool integration", () => {
  test("lists workflows without approval, requires inline approval to run, and exposes trace inspection", async () => {
    const root = makeTempDir();
    const notesDir = join(root, "notes");
    mkdirSync(notesDir, { recursive: true });
    writeFileSync(
      join(notesDir, "note.md"),
      "# Note\nKveria summary grounding.\n",
      "utf8",
    );
    const doc = assertValidWorkflowDocument(
      {
        format: "kveria.workflow",
        schemaVersion: 1,
        engineVersion: 1,
        id: "vault-summary",
        name: "Vault Summary",
        variables: [{ name: "topic", type: "string", required: true }],
        runPolicy: {},
        nodes: [
          {
            id: "start",
            type: "start",
            typeVersion: 1,
            position: { x: 0, y: 0 },
            config: { variable: "topic" },
          },
          {
            id: "template",
            type: "data.template",
            typeVersion: 1,
            position: { x: 200, y: 0 },
            config: { template: "Summary {{input}}" },
          },
          {
            id: "end",
            type: "end",
            typeVersion: 1,
            position: { x: 400, y: 0 },
            config: {},
          },
        ],
        edges: [
          {
            id: "e1",
            source: "start",
            target: "template",
            kind: "data",
            sourcePort: "out",
            targetPort: "in",
          },
          {
            id: "e2",
            source: "template",
            target: "end",
            kind: "data",
            sourcePort: "out",
            targetPort: "in",
          },
        ],
      },
      { requireRegisteredNodeTypes: true },
    );
    writeFileSync(
      join(notesDir, "vault-summary.kvflow"),
      serializeWorkflowDocument(doc),
      "utf8",
    );
    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "agent-workflow-vault",
      name: "Agent Workflow Vault",
      createdAt: "2026-12-19T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: notesDir,
          includeGlobs: ["**/*.md", "**/*.kvflow"],
          excludeGlobs: [],
          access: "read-write",
        },
      ],
    };
    const manifestPath = join(root, "agent-workflow-vault.vault.jsonc");
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    const env = makeEnv(root);
    let phase = 0;
    const seenToolNames: string[] = [];
    const approvalSummaries: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body = (await request.json()) as {
          messages: Array<{ role: string; content: string | null }>;
        };
        phase += 1;
        if (phase === 1) {
          return Response.json({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: "call_list",
                      type: "function",
                      function: { name: "workflow_list", arguments: "{}" },
                    },
                  ],
                },
              },
            ],
          });
        }
        if (phase === 2) {
          const toolContents = body.messages
            .filter((m) => m.role === "tool")
            .map((m) => m.content ?? "");
          expect(
            toolContents.some((text) => text.includes("vault-summary")),
          ).toBe(true);
          return Response.json({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: "call_run",
                      type: "function",
                      function: {
                        name: "workflow_run",
                        arguments: JSON.stringify({
                          workflowId: "vault-summary",
                          inputs: { topic: "Kveria" },
                          wait: true,
                          waitMs: 5000,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          });
        }
        if (phase === 3) {
          const runContent = body.messages
            .filter((m) => m.role === "tool")
            .map((m) => m.content ?? "")
            .find((text) => text.includes('"runId"'));
          const runId = runContent
            ? (JSON.parse(runContent) as { runId: string }).runId
            : "";
          expect(runId.length).toBeGreaterThan(0);
          return Response.json({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: "call_inspect",
                      type: "function",
                      function: {
                        name: "workflow_get_run",
                        arguments: JSON.stringify({ runId }),
                      },
                    },
                  ],
                },
              },
            ],
          });
        }
        const finalTools = body.messages
          .filter((m) => m.role === "tool")
          .map((m) => m.content ?? "");
        expect(finalTools[finalTools.length - 1]).toContain("completed");
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { content: "Workflow completed and traced." },
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
        });
      },
    });
    servers.push(server);
    const baseUrl = `http://127.0.0.1:${server.port}/v1`;
    const profile: ProfileConfig = {
      schemaVersion: 1,
      id: "default",
      locale: "en",
      theme: "system",
      vimPreviewEnabled: false,
      recentVaultIds: [manifest.id],
      activeProviderId: "local-test",
      providers: [
        {
          id: "local-test",
          kind: "builtin",
          modelId: "local-model",
          endpointUrl: baseUrl,
        },
      ],
      keymapOverrides: {},
    };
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
        "plugin.tool",
        "mcp.tool",
      ],
    });
    runtimes.push(runtime);
    const runner = createAgentSessionRunner({
      env,
      getActiveVault: () => ({ manifest, manifestPath }),
      getActiveProfile: () => profile,
      getWorkflowRuntime: () => runtime,
      capabilityPolicy: {
        vaultRead: "allow",
        vaultWrite: "prompt",
        promptPropose: "prompt",
        processSpawn: "deny",
        networkOutbound: "allow",
      },
    });
    const events: AgentRunnerStreamEvent[] = [];
    runner.subscribe((event) => {
      events.push(event);
      if (event.type === "approval_required") {
        approvalSummaries.push(event.approval.summary);
        void runner.resolveApproval({
          runId: event.runId,
          approvalId: event.approval.approvalId,
          decision: "approve_once",
        });
      }
      if (event.type === "tool_call") {
        seenToolNames.push(event.toolCall.name);
      }
    });
    try {
      const started = await runner.startRun({
        question: "List and run the Vault summary workflow.",
        runtimeKind: "builtin",
        provider: {
          id: "local-test",
          kind: "local",
          baseUrl,
          model: "local-model",
          featureFlags: {
            toolCalling: true,
            structuredJson: false,
            vision: false,
            prefixCacheHint: true,
          },
        },
        stream: false,
      });
      const result = await runner.waitForRun(started.runId);
      expect(result?.answer).toBe("Workflow completed and traced.");
      expect(seenToolNames).toEqual([
        "workflow_list",
        "workflow_run",
        "workflow_get_run",
      ]);
      // Only workflow_run (write-capable generic workflow tool) required approval.
      expect(approvalSummaries).toHaveLength(1);
      expect(approvalSummaries[0]).toContain("Vault Summary");
      expect(
        events.some(
          (event) =>
            event.type === "tool_result" &&
            event.toolName === "workflow_run" &&
            event.status === "ok",
        ),
      ).toBe(true);
    } finally {
      await runner.disposeAll();
    }
  });
});
