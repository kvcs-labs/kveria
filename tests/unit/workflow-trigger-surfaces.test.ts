import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  computeManifestSha256,
  type EnvMap,
  type VaultManifest,
} from "@kveria/core";
import {
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileVault,
  type KvcsVaultLedger,
  type VaultDatabase,
} from "@kveria/storage";
import {
  createKveriaMcpServer,
  MCP_WORKFLOW_TOOL_NAMES,
  type KveriaMcpVaultAcl,
} from "@kveria/mcp";
import {
  assertValidWorkflowDocument,
  createWorkflowRuntime,
  buildWorkflowAgentTools,
  serializeWorkflowDocument,
  type WorkflowDocument,
  type WorkflowRuntime,
} from "@kveria/workflow";
import { Client } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import { InMemoryTransport } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js";
import {
  runCliAsync,
  type CliExecutionResult,
} from "../../packages/cli/src/index.ts";

const tempDirs: string[] = [];
const cleanup: Array<() => Promise<void> | void> = [];
const runtimes: WorkflowRuntime[] = [];

afterEach(async () => {
  while (cleanup.length > 0) {
    await cleanup.pop()?.();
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
  const dir = mkdtempSync(join(tmpdir(), "kveria-trigger-surfaces-"));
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

function pureDoc(): WorkflowDocument {
  return assertValidWorkflowDocument(
    {
      format: "kveria.workflow",
      schemaVersion: 1,
      engineVersion: 1,
      id: "pure-flow",
      name: "Pure Flow",
      variables: [],
      runPolicy: {},
      nodes: [
        {
          id: "start",
          type: "core.start",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { value: "hello" },
        },
        {
          id: "end",
          type: "core.end",
          typeVersion: 1,
          position: { x: 200, y: 0 },
          config: {},
        },
      ],
      edges: [
        {
          id: "e1",
          source: "start",
          target: "end",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
      ],
    },
    { requireRegisteredNodeTypes: true },
  );
}

interface Fixture {
  readonly root: string;
  readonly notesDir: string;
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly manifestSha256: string;
  readonly env: EnvMap;
  readonly database: VaultDatabase;
  readonly ledger: KvcsVaultLedger;
}

async function createFixture(): Promise<Fixture> {
  const root = makeTempDir();
  const notesDir = join(root, "notes");
  const vaultsDir = join(root, "kveria-vaults");
  mkdirSync(notesDir, { recursive: true });
  mkdirSync(vaultsDir, { recursive: true });
  writeFileSync(
    join(notesDir, "pure-flow.kvflow"),
    serializeWorkflowDocument(pureDoc()),
    "utf8",
  );
  const manifest: VaultManifest = {
    schemaVersion: 1,
    id: "trigger-surface-vault",
    name: "Trigger Surface Vault",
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
  const manifestPath = join(vaultsDir, `${manifest.id}.vault.jsonc`);
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  writeFileSync(manifestPath, serialized, "utf8");
  const manifestSha256 = computeManifestSha256(serialized);
  const env = makeEnv(root);
  const dbDir = join(env.KVERIA_STATE_PATH!, "vaults", manifest.id);
  mkdirSync(dbDir, { recursive: true });
  const database = await openVaultDatabase({
    filename: join(dbDir, "vault.sqlite"),
  });
  const ledger = await openKvcsVaultLedger({
    repoId: manifest.id,
    database,
  });
  reconcileVault({ manifest, database, ledger });
  cleanup.push(() => {
    ledger.close();
    database.close();
  });
  return {
    root,
    notesDir,
    manifest,
    manifestPath,
    manifestSha256,
    env,
    database,
    ledger,
  };
}

function makeAcl(
  fixture: Fixture,
  overrides: Partial<KveriaMcpVaultAcl> = {},
): KveriaMcpVaultAcl {
  return {
    vaultId: fixture.manifest.id,
    allowedVaultIds: [fixture.manifest.id],
    manifestSha256: fixture.manifestSha256,
    manifestDeclared: ["vault:read", "vault:write"],
    manifestHashVerified: true,
    globalPluginsEnabled: true,
    profileGrants: { "vault:read": "allow", "vault:write": "allow" },
    clientId: "trigger-surface-client",
    ...overrides,
  };
}

function parseToolJson<T>(result: unknown): T {
  const content = (
    result as { readonly content?: ReadonlyArray<{ readonly text?: string }> }
  ).content;
  return JSON.parse(content?.[0]?.text ?? "{}") as T;
}

function toolErrorText(result: unknown): string {
  const content = (
    result as { readonly content?: ReadonlyArray<{ readonly text?: string }> }
  ).content;
  return content?.[0]?.text ?? "";
}

const scheduleConfig = JSON.stringify({
  schedule: { type: "interval", everyMs: 3_600_000 },
  timezone: "UTC",
  catchUp: "skip",
});

describe("workflow trigger CLI, MCP, and Agent surfaces", () => {
  test("CLI triggers create/list/events/pause/resume/delete with approval and structured JSON", async () => {
    const fixture = await createFixture();
    const runCli = (args: readonly string[]): Promise<CliExecutionResult> =>
      runCliAsync(args, fixture.env, fixture.root);

    const unapproved = await runCli([
      "workflow",
      "triggers",
      "create",
      fixture.manifest.id,
      "pure-flow",
      "--kind",
      "schedule",
      "--config",
      scheduleConfig,
      "--json",
    ]);
    expect(unapproved.exitCode).toBe(1);
    expect(JSON.parse(unapproved.stderr)).toMatchObject({
      ok: false,
      error: { code: "APPROVAL_REQUIRED" },
    });

    const created = await runCli([
      "workflow",
      "triggers",
      "create",
      fixture.manifest.id,
      "pure-flow",
      "--kind",
      "schedule",
      "--config",
      scheduleConfig,
      "--name",
      "CLI hourly",
      "--approve-writes",
      "--json",
    ]);
    expect(created.exitCode).toBe(0);
    const createPayload = JSON.parse(created.stdout) as {
      ok: boolean;
      trigger: {
        triggerId: string;
        kind: string;
        state: string;
        name: string;
      };
    };
    expect(createPayload.ok).toBe(true);
    expect(createPayload.trigger.kind).toBe("schedule");
    expect(createPayload.trigger.state).toBe("active");
    expect(createPayload.trigger.name).toBe("CLI hourly");
    const triggerId = createPayload.trigger.triggerId;

    const listed = await runCli([
      "workflow",
      "triggers",
      "list",
      fixture.manifest.id,
      "--workflow",
      "pure-flow",
      "--json",
    ]);
    expect(listed.exitCode).toBe(0);
    const listPayload = JSON.parse(listed.stdout) as {
      triggers: Array<{ triggerId: string }>;
    };
    expect(listPayload.triggers.map((item) => item.triggerId)).toEqual([
      triggerId,
    ]);

    const events = await runCli([
      "workflow",
      "triggers",
      "events",
      fixture.manifest.id,
      triggerId,
      "--json",
    ]);
    expect(events.exitCode).toBe(0);
    expect((JSON.parse(events.stdout) as { events: unknown[] }).events).toEqual(
      [],
    );

    const paused = await runCli([
      "workflow",
      "triggers",
      "pause",
      fixture.manifest.id,
      triggerId,
      "--json",
    ]);
    expect(paused.exitCode).toBe(0);
    expect(
      (JSON.parse(paused.stdout) as { trigger: { state: string } }).trigger
        .state,
    ).toBe("paused");

    const resumed = await runCli([
      "workflow",
      "triggers",
      "resume",
      fixture.manifest.id,
      triggerId,
      "--json",
    ]);
    expect(resumed.exitCode).toBe(0);
    expect(
      (JSON.parse(resumed.stdout) as { trigger: { state: string } }).trigger
        .state,
    ).toBe("active");

    const deleted = await runCli([
      "workflow",
      "triggers",
      "delete",
      fixture.manifest.id,
      triggerId,
      "--json",
    ]);
    expect(deleted.exitCode).toBe(0);
    expect((JSON.parse(deleted.stdout) as { deleted: boolean }).deleted).toBe(
      true,
    );
  });

  test("Local MCP exposes validated workflow trigger tools with approval boundaries", async () => {
    const fixture = await createFixture();
    let approvalCalls = 0;
    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.root,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture),
      env: fixture.env,
      onWorkflowApproval: (request) => {
        approvalCalls += 1;
        expect(request.trustBoundary).toBe("vault-confined-mcp");
        return true;
      },
    });
    cleanup.push(() => mcp.close());
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({
      name: "trigger-surface-client",
      version: "0.0.1",
    });
    await Promise.all([
      mcp.server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    const listedTools = await client.listTools();
    const names = listedTools.tools.map((tool) => tool.name);
    for (const toolName of MCP_WORKFLOW_TOOL_NAMES) {
      expect(names).toContain(toolName);
    }
    const created = await client.callTool({
      name: "workflow_trigger_create",
      arguments: {
        workflowId: "pure-flow",
        kind: "schedule",
        config: {
          schedule: { type: "interval", everyMs: 3_600_000 },
          timezone: "UTC",
          catchUp: "skip",
        },
      },
    });
    expect(created.isError).toBeUndefined();
    const createdPayload = parseToolJson<{
      ok: boolean;
      trigger: { triggerId: string; state: string };
    }>(created);
    expect(createdPayload.ok).toBe(true);
    expect(createdPayload.trigger.state).toBe("active");
    expect(approvalCalls).toBe(1);
    const triggerId = createdPayload.trigger.triggerId;

    const listRes = await client.callTool({
      name: "workflow_trigger_list",
      arguments: {},
    });
    const listPayload = parseToolJson<{
      ok: boolean;
      triggers: Array<{ triggerId: string }>;
    }>(listRes);
    expect(listPayload.triggers.map((item) => item.triggerId)).toContain(
      triggerId,
    );

    const eventsRes = await client.callTool({
      name: "workflow_trigger_events",
      arguments: { triggerId },
    });
    expect(
      parseToolJson<{ ok: boolean; events: unknown[] }>(eventsRes).events,
    ).toEqual([]);

    const pausedRes = await client.callTool({
      name: "workflow_trigger_pause",
      arguments: { triggerId },
    });
    expect(
      parseToolJson<{ trigger: { state: string } }>(pausedRes).trigger.state,
    ).toBe("paused");

    const resumedRes = await client.callTool({
      name: "workflow_trigger_resume",
      arguments: { triggerId },
    });
    expect(
      parseToolJson<{ trigger: { state: string } }>(resumedRes).trigger.state,
    ).toBe("active");

    const deletedRes = await client.callTool({
      name: "workflow_trigger_delete",
      arguments: { triggerId },
    });
    expect(parseToolJson<{ deleted: boolean }>(deletedRes).deleted).toBe(true);

    // Without a host approval callback the create fails closed.
    const noApproval = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.root,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture, { clientId: "trigger-no-approval" }),
      env: fixture.env,
    });
    cleanup.push(() => noApproval.close());
    const [clientTransport2, serverTransport2] =
      InMemoryTransport.createLinkedPair();
    const client2 = new Client({
      name: "trigger-surface-no-approval",
      version: "0.0.1",
    });
    await Promise.all([
      noApproval.server.connect(serverTransport2),
      client2.connect(clientTransport2),
    ]);
    const denied = await client2.callTool({
      name: "workflow_trigger_create",
      arguments: {
        workflowId: "pure-flow",
        kind: "schedule",
        config: {
          schedule: { type: "interval", everyMs: 3_600_000 },
          timezone: "UTC",
          catchUp: "skip",
        },
      },
    });
    expect(denied.isError).toBe(true);
    expect(toolErrorText(denied)).toMatch(/approval|APPROVAL/i);
  });

  test("Built-in Agent exposes trigger list/create tools and preserves manual workflow tools", async () => {
    const fixture = await createFixture();
    let runtimeRef: WorkflowRuntime | null = null;
    const runtime = await createWorkflowRuntime({
      env: fixture.env,
      triggers: {
        allowSchedule: true,
        runDelegate: async (request) => {
          const started = await runtimeRef!.startRun({
            document: request.document,
            inputs: request.inputs,
          });
          return { runId: started.runId };
        },
      },
    });
    runtimes.push(runtime);
    runtimeRef = runtime;
    const tools = await buildWorkflowAgentTools({
      runtime,
      vault: {
        manifest: fixture.manifest,
        manifestPath: fixture.manifestPath,
      },
      env: fixture.env,
      sessionCaps: new Set(["vault:read", "vault:write"]),
      checkLatticeCapability: () => ({
        verdict: "allow",
        reasonCode: "TEST_ALLOW",
      }),
    });
    const names = tools.map((tool) => tool.name);
    expect(names).toContain("workflow_list");
    expect(names).toContain("workflow_run");
    expect(names).toContain("workflow_trigger_list");
    expect(names).toContain("workflow_trigger_create");
    const createTool = tools.find(
      (tool) => tool.name === "workflow_trigger_create",
    );
    expect(createTool?.requiresApproval).toBe(true);
    const created = await createTool?.execute(
      {
        workflowId: "pure-flow",
        kind: "schedule",
        config: {
          schedule: { type: "interval", everyMs: 3_600_000 },
          timezone: "UTC",
          catchUp: "skip",
        },
      },
      undefined,
    );
    expect(created).toMatchObject({ ok: true });
    const listResult = await tools
      .find((tool) => tool.name === "workflow_trigger_list")
      ?.execute({}, undefined);
    expect(
      (listResult as { ok: boolean; triggers: unknown[] }).triggers,
    ).toHaveLength(1);
  });
});
