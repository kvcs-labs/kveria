import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
  createCanvasNode,
  createEmptyCanvasDocument,
  serializeCanvasDocument,
  validateCanvasDocument,
} from "@kveria/canvas/core";
import {
  assertValidWorkflowDocument,
  serializeWorkflowDocument,
  type WorkflowDocument,
} from "@kveria/workflow";
import { Client } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import { InMemoryTransport } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js";
import {
  runCliAsync,
  type CliExecutionResult,
} from "../../packages/cli/src/index.ts";

const tempDirs: string[] = [];
const handles: Array<{ close(): Promise<void> | void }> = [];

afterEach(async () => {
  while (handles.length > 0) {
    await handles.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-workflow-mcp-cli-"));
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

function makeDoc(
  id: string,
  nodes: readonly Record<string, unknown>[],
): WorkflowDocument {
  const raw = {
    format: "kveria.workflow",
    schemaVersion: 1,
    engineVersion: 1,
    id,
    name: `Workflow ${id}`,
    variables: [],
    runPolicy: {},
    nodes: nodes.map((entry, index) => ({
      id: String(entry.id),
      type: String(entry.type),
      typeVersion: 1,
      position: { x: index * 200, y: 0 },
      config: (entry.config as Record<string, unknown> | undefined) ?? {},
    })),
    edges: nodes.slice(1).map((entry, index) => ({
      id: `e${index + 1}`,
      source: String(nodes[index]?.id),
      target: String(entry.id),
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    })),
  };
  return assertValidWorkflowDocument(raw, { requireRegisteredNodeTypes: true });
}

function pureDoc(): WorkflowDocument {
  return makeDoc("pure-flow", [
    { id: "start", type: "start", config: { value: "hello" } },
    {
      id: "template",
      type: "data.template",
      config: { template: "Hi {{input}}" },
    },
    { id: "end", type: "end" },
  ]);
}

function writeDoc(): WorkflowDocument {
  return assertValidWorkflowDocument(
    {
      format: "kveria.workflow",
      schemaVersion: 1,
      engineVersion: 1,
      id: "write-flow",
      name: "Write Flow",
      variables: [],
      runPolicy: { approvalMode: "allow" },
      nodes: [
        {
          id: "start",
          type: "start",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { value: "Note body" },
        },
        {
          id: "approval",
          type: "human.approval",
          typeVersion: 1,
          position: { x: 200, y: 0 },
          config: { decision: "approved" },
        },
        {
          id: "write",
          type: "vault.write_note",
          typeVersion: 1,
          position: { x: 400, y: 0 },
          config: { path: "written-by-workflow.md", content: "{{input}}" },
        },
        {
          id: "end",
          type: "end",
          typeVersion: 1,
          position: { x: 600, y: 0 },
          config: {},
        },
      ],
      edges: [
        {
          id: "e1",
          source: "start",
          target: "approval",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
        {
          id: "e2",
          source: "start",
          target: "write",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
        {
          id: "e3",
          source: "approval",
          target: "write",
          kind: "approval",
          sourcePort: "approved",
          targetPort: "approval",
        },
        {
          id: "e4",
          source: "write",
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

function slowDoc(): WorkflowDocument {
  return makeDoc("slow-flow", [
    { id: "start", type: "start", config: { value: "slow" } },
    { id: "delay", type: "flow.delay", config: { delayMs: 5000 } },
    { id: "end", type: "end" },
  ]);
}

async function createFixture() {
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
  writeFileSync(
    join(notesDir, "write-flow.kvflow"),
    serializeWorkflowDocument(writeDoc()),
    "utf8",
  );
  writeFileSync(
    join(notesDir, "slow-flow.kvflow"),
    serializeWorkflowDocument(slowDoc()),
    "utf8",
  );
  writeFileSync(
    join(notesDir, "note.md"),
    "# Note\nMCP workflow host test\n",
    "utf8",
  );
  const manifest: VaultManifest = {
    schemaVersion: 1,
    id: "workflow-parity-vault",
    name: "Workflow Parity Vault",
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
  const databaseFile = join(dbDir, "vault.sqlite");
  const database: VaultDatabase = await openVaultDatabase({
    filename: databaseFile,
  });
  const ledger: KvcsVaultLedger = await openKvcsVaultLedger({
    repoId: manifest.id,
    database,
  });
  reconcileVault({ manifest, database, ledger });
  return {
    root,
    notesDir,
    vaultsDir,
    manifest,
    manifestPath,
    manifestSha256,
    env,
    database,
    ledger,
  };
}

function makeAcl(
  fixture: Awaited<ReturnType<typeof createFixture>>,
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
    clientId: "workflow-test-client",
    ...overrides,
  };
}

function parseToolJson<T>(result: unknown): T {
  const content = (
    result as { readonly content?: ReadonlyArray<{ readonly text?: string }> }
  ).content;
  const text = content?.[0]?.text ?? "{}";
  return JSON.parse(text) as T;
}

function toolErrorText(result: unknown): string {
  const content = (
    result as { readonly content?: ReadonlyArray<{ readonly text?: string }> }
  ).content;
  return content?.[0]?.text ?? "";
}

describe("workflow Local MCP parity", () => {
  test("exposes workflow tools, runs/validates/inspects/cancels with ACL and approval boundaries", async () => {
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
        expect(request.toolName).toBe("workflow_run");
        return true;
      },
    });
    handles.push({ close: () => mcp.close() });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({
      name: "workflow-mcp-client",
      version: "0.0.1",
    });
    await Promise.all([
      mcp.server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    try {
      const listed = await client.listTools();
      const names = listed.tools.map((tool) => tool.name);
      for (const toolName of MCP_WORKFLOW_TOOL_NAMES) {
        expect(names).toContain(toolName);
      }
      const listRes = await client.callTool({
        name: "workflow_list",
        arguments: {},
      });
      expect(listRes.isError).toBeUndefined();
      const listPayload = parseToolJson<{
        ok: boolean;
        count: number;
        workflows: Array<{ workflowId: string; relativePath: string }>;
      }>(listRes);
      expect(listPayload.count).toBe(3);
      expect(
        listPayload.workflows.map((entry) => entry.workflowId).sort(),
      ).toEqual(["pure-flow", "slow-flow", "write-flow"]);

      const invalidRes = await client.callTool({
        name: "workflow_validate",
        arguments: { workflowId: "missing-flow" },
      });
      expect(invalidRes.isError).toBe(true);
      expect(toolErrorText(invalidRes)).toContain("NOT_FOUND");

      const runRes = await client.callTool({
        name: "workflow_run",
        arguments: { workflowId: "pure-flow", wait: true, waitMs: 5000 },
      });
      expect(runRes.isError).toBeUndefined();
      const runPayload = parseToolJson<{
        ok: boolean;
        runId: string;
        status: string;
      }>(runRes);
      expect(runPayload.ok).toBe(true);
      expect(runPayload.status).toBe("completed");

      const statusRes = await client.callTool({
        name: "workflow_get_run",
        arguments: { runId: runPayload.runId },
      });
      expect(statusRes.isError).toBeUndefined();
      const statusPayload = parseToolJson<{
        ok: boolean;
        run: {
          status: string;
          outputPreview: string;
          traceSummary: { total: number };
        };
      }>(statusRes);
      expect(statusPayload.run.status).toBe("completed");
      expect(statusPayload.run.outputPreview).toContain("Hi hello");
      expect(statusPayload.run.traceSummary.total).toBeGreaterThan(0);

      const cancelRes = await client.callTool({
        name: "workflow_cancel",
        arguments: { runId: runPayload.runId },
      });
      expect(cancelRes.isError).toBeUndefined();
      expect(parseToolJson<{ cancelled: boolean }>(cancelRes).cancelled).toBe(
        false,
      );

      const writeRes = await client.callTool({
        name: "workflow_run",
        arguments: { workflowId: "write-flow", wait: true, waitMs: 5000 },
      });
      expect(writeRes.isError).toBeUndefined();
      expect(approvalCalls).toBe(1);
      expect(
        readFileSync(join(fixture.notesDir, "written-by-workflow.md"), "utf8"),
      ).toBe("Note body");

      const slowRes = await client.callTool({
        name: "workflow_run",
        arguments: { workflowId: "slow-flow" },
      });
      const slowPayload = parseToolJson<{ runId: string }>(slowRes);
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
      const slowCancel = await client.callTool({
        name: "workflow_cancel",
        arguments: { runId: slowPayload.runId },
      });
      expect(parseToolJson<{ cancelled: boolean }>(slowCancel).cancelled).toBe(
        true,
      );

      // ACL write denial blocks side-effect workflow even with approval callback.
      const readOnlyMcp = createKveriaMcpServer({
        manifest: fixture.manifest,
        vaultDir: fixture.root,
        database: fixture.database,
        ledger: fixture.ledger,
        acl: makeAcl(fixture, {
          profileGrants: { "vault:read": "allow", "vault:write": "deny" },
          manifestDeclared: ["vault:read"],
        }),
        env: fixture.env,
        onWorkflowApproval: () => true,
      });
      handles.push({ close: () => readOnlyMcp.close() });
      const [ct2, st2] = InMemoryTransport.createLinkedPair();
      const readClient = new Client({
        name: "workflow-mcp-ro",
        version: "0.0.1",
      });
      await Promise.all([
        readOnlyMcp.server.connect(st2),
        readClient.connect(ct2),
      ]);
      const deniedRes = await readClient.callTool({
        name: "workflow_run",
        arguments: { workflowId: "write-flow" },
      });
      expect(deniedRes.isError).toBe(true);
      expect(toolErrorText(deniedRes)).toContain("CAPABILITY_DENIED");
      await readClient.close();
    } finally {
      await client.close();
    }
  });

  test("runs motion generation and SVG rendering workflow nodes through Local MCP with ACL capabilities", async () => {
    const fixture = await createFixture();
    const motionDocument = validateCanvasDocument({
      ...createEmptyCanvasDocument({
        id: "motion-flow-canvas",
        title: "Motion",
      }),
      nodes: [
        createCanvasNode("generator", {
          id: "gen-1",
          title: "Generator",
          generator: {
            title: "Generator",
            engine: "dsl",
            mode: "live",
            seed: 5,
            program:
              'emit.node({ id: "a", x: 40, y: 50, width: 120, height: 80, title: "Generated", text: "Workflow" });',
          },
        }),
      ],
    });
    if (!motionDocument.valid || motionDocument.document === null) {
      throw new Error(motionDocument.errors.join("; "));
    }
    writeFileSync(
      join(fixture.notesDir, "motion.kvcanvas"),
      serializeCanvasDocument(motionDocument.document),
      "utf8",
    );
    const generateDoc = makeDoc("motion-generate-flow", [
      {
        id: "generate",
        type: "canvas.generate_nodes",
        config: {
          canvasPath: "motion.kvcanvas",
          sourceNodeId: "gen-1",
          timeMs: 500,
        },
      },
      {
        id: "render",
        type: "canvas.render_motion",
        config: {
          canvasPath: "motion.kvcanvas",
          format: "svg",
          timeMs: 0,
          theme: "dark",
        },
      },
    ]);
    const renderOnlyDoc = makeDoc("motion-render-flow", [
      {
        id: "render",
        type: "canvas.render_motion",
        config: {
          canvasPath: "motion.kvcanvas",
          format: "svg",
        },
      },
    ]);
    writeFileSync(
      join(fixture.notesDir, "motion-generate-flow.kvflow"),
      serializeWorkflowDocument(generateDoc),
      "utf8",
    );
    writeFileSync(
      join(fixture.notesDir, "motion-render-flow.kvflow"),
      serializeWorkflowDocument(renderOnlyDoc),
      "utf8",
    );
    let approvals = 0;
    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.root,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture),
      env: fixture.env,
      onWorkflowApproval: () => {
        approvals += 1;
        return true;
      },
    });
    handles.push({ close: () => mcp.close() });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({
      name: "workflow-mcp-motion",
      version: "0.0.1",
    });
    await Promise.all([
      mcp.server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    try {
      const runRes = await client.callTool({
        name: "workflow_run",
        arguments: {
          workflowId: "motion-generate-flow",
          wait: true,
          waitMs: 5000,
        },
      });
      expect(runRes.isError).toBeUndefined();
      const runPayload = parseToolJson<{
        readonly ok: boolean;
        readonly runId: string;
        readonly status: string;
      }>(runRes);
      expect(runPayload.ok).toBe(true);
      expect(runPayload.status).toBe("completed");
      expect(approvals).toBe(1);
      const generated = JSON.parse(
        readFileSync(join(fixture.notesDir, "motion.kvcanvas"), "utf8"),
      ) as {
        nodes: Array<{ id: string; extensions?: Record<string, unknown> }>;
      };
      expect(generated.nodes.some((node) => node.id === "gen-1:a")).toBe(true);

      const statusRes = await client.callTool({
        name: "workflow_get_run",
        arguments: {
          runId: (runPayload as unknown as { runId: string }).runId,
        },
      });
      expect(statusRes.isError).toBeUndefined();
      const statusPayload = parseToolJson<{
        readonly ok: boolean;
        readonly run: { readonly outputPreview: string };
      }>(statusRes);
      expect(statusPayload.ok).toBe(true);
      expect(statusPayload.run.outputPreview).toContain("<svg");
    } finally {
      await client.close();
    }
  });

  test("fails closed with APPROVAL_REQUIRED when Local MCP has no host workflow approval callback", async () => {
    const fixture = await createFixture();
    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.root,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture),
      env: fixture.env,
    });
    handles.push({ close: () => mcp.close() });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({
      name: "workflow-mcp-no-approval",
      version: "0.0.1",
    });
    await Promise.all([mcp.server.connect(st), client.connect(ct)]);
    try {
      const res = await client.callTool({
        name: "workflow_run",
        arguments: { workflowId: "write-flow" },
      });
      expect(res.isError).toBe(true);
      expect(toolErrorText(res)).toContain("APPROVAL_REQUIRED");
      expect(existsSync(join(fixture.notesDir, "written-by-workflow.md"))).toBe(
        false,
      );
    } finally {
      await client.close();
    }
  });
});

describe("workflow CLI parity", () => {
  test("lists, validates, runs, polls status, cancels, and enforces approvals with structured JSON", async () => {
    const fixture = await createFixture();
    fixture.ledger.close();
    fixture.database.close();
    const runCli = (args: readonly string[]): Promise<CliExecutionResult> =>
      runCliAsync(args, fixture.env, fixture.root);

    const listRes = await runCli([
      "workflow",
      "list",
      fixture.manifest.id,
      "--json",
    ]);
    expect(listRes.exitCode).toBe(0);
    const listPayload = JSON.parse(listRes.stdout) as {
      ok: boolean;
      count: number;
      workflows: Array<{ workflowId: string }>;
    };
    expect(listPayload.ok).toBe(true);
    expect(listPayload.count).toBe(3);

    const validateRes = await runCli([
      "workflow",
      "validate",
      fixture.manifest.id,
      "pure-flow",
      "--json",
    ]);
    expect(validateRes.exitCode).toBe(0);
    expect(JSON.parse(validateRes.stdout)).toMatchObject({
      ok: true,
      valid: true,
      action: "workflow-validate",
    });

    const missingRes = await runCli([
      "workflow",
      "validate",
      fixture.manifest.id,
      "missing-flow",
      "--json",
    ]);
    expect(missingRes.exitCode).toBe(1);
    expect(JSON.parse(missingRes.stderr)).toMatchObject({
      ok: false,
      error: { code: "WORKFLOW_NOT_FOUND" },
    });

    const runRes = await runCli([
      "workflow",
      "run",
      fixture.manifest.id,
      "pure-flow",
      "--wait",
      "--json",
    ]);
    expect(runRes.exitCode).toBe(0);
    const runPayload = JSON.parse(runRes.stdout) as {
      ok: boolean;
      runId: string;
      status: string;
    };
    expect(runPayload.ok).toBe(true);
    expect(runPayload.status).toBe("completed");

    const statusRes = await runCli([
      "workflow",
      "status",
      fixture.manifest.id,
      runPayload.runId,
      "--json",
    ]);
    expect(statusRes.exitCode).toBe(0);
    expect(JSON.parse(statusRes.stdout)).toMatchObject({
      ok: true,
      run: { status: "completed" },
    });

    const unapproved = await runCli([
      "workflow",
      "run",
      fixture.manifest.id,
      "write-flow",
      "--wait",
      "--json",
    ]);
    expect(unapproved.exitCode).toBe(1);
    expect(JSON.parse(unapproved.stderr)).toMatchObject({
      ok: false,
      error: { code: "APPROVAL_REQUIRED" },
    });

    const approved = await runCli([
      "workflow",
      "run",
      fixture.manifest.id,
      "write-flow",
      "--approve-writes",
      "--wait",
      "--json",
    ]);
    expect(approved.exitCode).toBe(0);
    expect(JSON.parse(approved.stdout).status).toBe("completed");
    expect(
      readFileSync(join(fixture.notesDir, "written-by-workflow.md"), "utf8"),
    ).toBe("Note body");

    const slow = await runCli([
      "workflow",
      "run",
      fixture.manifest.id,
      "slow-flow",
      "--no-wait",
      "--json",
    ]);
    expect(slow.exitCode).toBe(0);
    const slowPayload = JSON.parse(slow.stdout) as { runId: string };
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    const cancelled = await runCli([
      "workflow",
      "cancel",
      fixture.manifest.id,
      slowPayload.runId,
      "--json",
    ]);
    expect(cancelled.exitCode).toBe(0);
    expect(JSON.parse(cancelled.stdout)).toMatchObject({
      ok: true,
      runId: slowPayload.runId,
      status: "cancelled",
    });
  });

  test("runs Canvas motion generation and SVG rendering workflows through the CLI capability boundary", async () => {
    const fixture = await createFixture();
    const motionDocument = validateCanvasDocument({
      ...createEmptyCanvasDocument({
        id: "motion-cli-canvas",
        title: "Motion CLI",
      }),
      nodes: [
        createCanvasNode("generator", {
          id: "gen-1",
          title: "Generator",
          generator: {
            title: "Generator",
            engine: "dsl",
            mode: "live",
            seed: 7,
            program:
              'emit.node({ id: "a", x: 10, y: 20, width: 120, height: 80, title: "Generated", text: "CLI" });',
          },
        }),
      ],
    });
    if (!motionDocument.valid || motionDocument.document === null) {
      throw new Error(motionDocument.errors.join("; "));
    }
    writeFileSync(
      join(fixture.notesDir, "motion.kvcanvas"),
      serializeCanvasDocument(motionDocument.document),
      "utf8",
    );
    const generateDoc = makeDoc("motion-generate-flow", [
      {
        id: "generate",
        type: "canvas.generate_nodes",
        config: {
          canvasPath: "motion.kvcanvas",
          sourceNodeId: "gen-1",
          timeMs: 500,
        },
      },
      {
        id: "render",
        type: "canvas.render_motion",
        config: {
          canvasPath: "motion.kvcanvas",
          format: "svg",
          theme: "light",
        },
      },
    ]);
    writeFileSync(
      join(fixture.notesDir, "motion-generate-flow.kvflow"),
      serializeWorkflowDocument(generateDoc),
      "utf8",
    );
    fixture.ledger.close();
    fixture.database.close();
    const runCli = (args: readonly string[]): Promise<CliExecutionResult> =>
      runCliAsync(args, fixture.env, fixture.root);

    const unapproved = await runCli([
      "workflow",
      "run",
      fixture.manifest.id,
      "motion-generate-flow",
      "--wait",
      "--json",
    ]);
    expect(unapproved.exitCode).toBe(1);
    expect(JSON.parse(unapproved.stderr)).toMatchObject({
      ok: false,
      error: { code: "APPROVAL_REQUIRED" },
    });

    const approved = await runCli([
      "workflow",
      "run",
      fixture.manifest.id,
      "motion-generate-flow",
      "--approve-writes",
      "--wait",
      "--json",
    ]);
    expect(approved.exitCode).toBe(0);
    const approvedPayload = JSON.parse(approved.stdout) as {
      ok: boolean;
      runId: string;
      status: string;
    };
    expect(approvedPayload.ok).toBe(true);
    expect(approvedPayload.status).toBe("completed");
    const generated = JSON.parse(
      readFileSync(join(fixture.notesDir, "motion.kvcanvas"), "utf8"),
    ) as { nodes: Array<{ id: string }> };
    expect(generated.nodes.some((node) => node.id === "gen-1:a")).toBe(true);

    const status = await runCli([
      "workflow",
      "status",
      fixture.manifest.id,
      approvedPayload.runId,
      "--json",
    ]);
    expect(status.exitCode).toBe(0);
    const statusPayload = JSON.parse(status.stdout) as {
      ok: boolean;
      run: { outputPreview: string };
    };
    expect(statusPayload.ok).toBe(true);
    expect(statusPayload.run.outputPreview).toContain("<svg");
  });
});
