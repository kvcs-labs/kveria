import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvMap } from "@kveria/core";
import {
  assertValidWorkflowDocument,
  createPluginWorkflowNodeRegistrations,
  DEFAULT_WORKFLOW_REGISTRY,
  executeWorkflow,
  mergePluginWorkflowNodeRegistry,
  type WorkflowPluginNodeCatalogEntry,
} from "@kveria/workflow";
import {
  ALL_CAPABILITY_NAMES,
  resolvePluginContributes,
  validatePluginManifest,
  type PluginManifest,
  type PluginWorkflowNodeContribution,
} from "@kveria/plugin-sdk";
import {
  createPluginHostDispatcher,
  createPluginLifecycleManager,
  createPluginWorkflowNodeExecutorBridge,
  packKvpkgFromEntries,
  parsePluginContributesField,
  PluginHostError,
  type KvpkgManifestData,
  type PluginHostManifest,
  type PluginLifecycleManager,
  type UtilityProcessFactory,
  type UtilityProcessLike,
} from "@kveria/plugin-host";

const tempDirs: string[] = [];
const managers: PluginLifecycleManager[] = [];

afterEach(async () => {
  while (managers.length > 0) {
    const manager = managers.pop();
    if (manager !== undefined) {
      await manager.dispose().catch(() => {});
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
  const dir = mkdtempSync(join(tmpdir(), "kveria-workflow-plugin-"));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(root: string): EnvMap {
  return {
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "xdg-config"),
    XDG_DATA_HOME: join(root, "xdg-data"),
    XDG_STATE_HOME: join(root, "xdg-state"),
    XDG_CACHE_HOME: join(root, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(root, "kveria-config"),
    KVERIA_DATA_PATH: join(root, "kveria-data"),
    KVERIA_VAULT_PATH: join(root, "kveria-vaults"),
    KVERIA_STATE_PATH: join(root, "kveria-state"),
    KVERIA_CACHE_PATH: join(root, "kveria-cache"),
  };
}

function validNodeContribution(
  overrides: Partial<PluginWorkflowNodeContribution> = {},
): PluginWorkflowNodeContribution {
  return {
    type: "acme.echo",
    typeVersion: 1,
    label: "Acme Echo",
    description: "Echoes bounded workflow input through a sandboxed worker.",
    category: "integration",
    icon: "sparkles",
    ports: [
      { id: "in", direction: "input", dataType: "any" },
      { id: "out", direction: "output", dataType: "any" },
    ],
    configSchema: {
      fields: [
        {
          key: "prefix",
          kind: "string",
          label: "Prefix",
          defaultValue: "acme:",
        },
        {
          key: "mode",
          kind: "string",
          label: "Mode",
        },
        {
          key: "sleepMs",
          kind: "integer",
          label: "Sleep ms",
          min: 0,
          max: 5000,
        },
      ],
    },
    defaultConfig: { prefix: "acme:" },
    requiredCapabilities: ["vault:read"],
    requiresApproval: false,
    executor: {
      method: "acme.node.execute",
      timeoutMs: 200,
      maxConcurrency: 2,
      maxPayloadBytes: 2048,
      maxCallsPerRun: 3,
      cancelMethod: "acme.node.cancel",
    },
    ui: {
      tier: "sandboxed",
      entry: "dist/ui.js",
      sha256: "a".repeat(64),
      timeoutMs: 1000,
      maxPayloadBytes: 1024,
      maxMessagesPerSecond: 20,
    },
    exportCapabilities: [
      { format: "json", kind: "semantic", serializer: "acme.echo-json" },
    ],
    agentTool: {
      description: "Echo text through the sandboxed Acme node.",
      callable: true,
      readOnly: true,
    },
    triggers: { manual: true, agent: true, mcp: true, cli: true },
    status: "stable",
    ...overrides,
  };
}

function makeSdkManifest(
  overrides: Partial<PluginManifest> = {},
): PluginManifest {
  return {
    id: "org.kveria.acme",
    name: "Acme Workflow Nodes",
    version: "0.1.0",
    kind: "provider",
    runtime: "js-utility",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["vault:read"],
    contributes: {
      workflowNodes: [validNodeContribution()],
    },
    ...overrides,
  };
}

function makeHostManifest(
  workflowNodes: readonly PluginWorkflowNodeContribution[] = [
    validNodeContribution(),
  ],
): PluginHostManifest {
  return {
    id: "org.kveria.acme",
    name: "Acme Workflow Nodes",
    version: "0.1.0",
    kind: "provider",
    runtime: "js-utility",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["vault:read"],
    contributes: {
      workflowNodes: workflowNodes as unknown as NonNullable<
        PluginHostManifest["contributes"]
      >["workflowNodes"],
    },
  };
}

interface FakeWorkerHandle extends UtilityProcessLike {
  terminated: boolean;
  readonly emitted: Array<Record<string, unknown>>;
}

function createWorkflowFakeUtilityFactory(): {
  readonly factory: UtilityProcessFactory;
  readonly handles: FakeWorkerHandle[];
  readonly cancelCalls: Array<Record<string, unknown>>;
  readonly activeCalls: { current: number; max: number };
} {
  const handles: FakeWorkerHandle[] = [];
  const cancelCalls: Array<Record<string, unknown>> = [];
  const activeCalls = { current: 0, max: 0 };
  const factory: UtilityProcessFactory = async () => {
    const emitter = new EventEmitter();
    const handle: FakeWorkerHandle = Object.assign(emitter, {
      terminated: false,
      emitted: [],
      postMessage(payload: unknown) {
        const msg = payload as {
          readonly id?: string;
          readonly method?: string;
          readonly params?: Record<string, unknown>;
        };
        handle.emitted.push(msg as unknown as Record<string, unknown>);
        if (msg.method === "acme.node.cancel") {
          cancelCalls.push(msg.params ?? {});
          queueMicrotask(() => {
            emitter.emit("message", {
              id: msg.id,
              result: { cancelled: true },
            });
          });
          return;
        }
        const params = msg.params ?? {};
        const config = (params.config ?? {}) as Record<string, unknown>;
        if (config.mode === "hang") {
          return; // Deliberately never resolve to exercise timeout handling.
        }
        if (config.mode === "error") {
          queueMicrotask(() => {
            emitter.emit("message", {
              id: msg.id,
              error: { message: "simulated worker failure" },
            });
          });
          return;
        }
        const respond = (): void => {
          const delay = Math.max(
            0,
            typeof config.sleepMs === "number" ? config.sleepMs : 0,
          );
          activeCalls.current += 1;
          activeCalls.max = Math.max(activeCalls.max, activeCalls.current);
          setTimeout(() => {
            activeCalls.current -= 1;
            emitter.emit("message", {
              id: msg.id,
              result: {
                output: {
                  prefix: config.prefix ?? "",
                  input: params.inputs ?? {},
                  config,
                },
                usage: {
                  inputTokens: 2,
                  outputTokens: 3,
                  totalTokens: 5,
                  costUsd: 0.001,
                },
              },
            });
          }, delay);
        };
        respond();
      },
      kill() {
        handle.terminated = true;
        return true;
      },
      terminate() {
        handle.terminated = true;
        return Promise.resolve(0);
      },
    });
    handles.push(handle);
    return handle;
  };
  return { factory, handles, cancelCalls, activeCalls };
}

function packPluginManifest(manifest: PluginHostManifest): Uint8Array {
  const manifestBytes = new TextEncoder().encode(
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return packKvpkgFromEntries([
    { path: "manifest.json", data: manifestBytes, mode: 0o644 },
    {
      path: "dist/index.js",
      data: new TextEncoder().encode("export const ok = true;\n"),
      mode: 0o644,
    },
  ]).bundleBytes;
}

async function expectHostError(
  promise: Promise<unknown>,
  code: PluginHostError["code"],
): Promise<PluginHostError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(PluginHostError);
    expect((error as PluginHostError).code).toBe(code);
    return error as PluginHostError;
  }
  throw new Error(`Expected PluginHostError(${code}).`);
}

describe("Plugin workflow node SDK validation and manifest parity", () => {
  test("validates allowed workflowNodes manifests and rejects reserved types, escalation, future triggers, and unsafe UI", () => {
    const manifest = makeSdkManifest();
    expect(validatePluginManifest(manifest)).toEqual({
      valid: true,
      errors: [],
    });
    expect(resolvePluginContributes(manifest).workflowNodes).toHaveLength(1);

    const reserved = validatePluginManifest(
      makeSdkManifest({
        contributes: {
          workflowNodes: [validNodeContribution({ type: "vault.search" })],
        },
      }),
    );
    expect(reserved.valid).toBe(false);
    expect(reserved.errors.some((error) => error.includes("reserved"))).toBe(
      true,
    );

    const escalating = validatePluginManifest(
      makeSdkManifest({
        contributes: {
          workflowNodes: [
            validNodeContribution({ requiredCapabilities: ["vault:write"] }),
          ],
        },
      }),
    );
    expect(escalating.valid).toBe(false);
    expect(
      escalating.errors.some((error) => error.includes("vault:write")),
    ).toBe(true);

    const futureTrigger = validatePluginManifest(
      makeSdkManifest({
        contributes: {
          workflowNodes: [
            validNodeContribution({
              triggers: {
                manual: true,
                schedule: true,
              } as unknown as PluginWorkflowNodeContribution["triggers"],
            }),
          ],
        },
      }),
    );
    expect(futureTrigger.valid).toBe(false);
    expect(
      futureTrigger.errors.some((error) => error.includes("schedule")),
    ).toBe(true);

    const unsafeUi = validatePluginManifest(
      makeSdkManifest({
        contributes: {
          workflowNodes: [
            validNodeContribution({
              ui: {
                tier: "sandboxed",
                entry: "../escape.js",
                sha256: "not-a-digest",
              },
            }),
          ],
        },
      }),
    );
    expect(unsafeUi.valid).toBe(false);

    const badDefault = validatePluginManifest(
      makeSdkManifest({
        contributes: {
          workflowNodes: [
            validNodeContribution({
              defaultConfig: { undeclared: true },
            }),
          ],
        },
      }),
    );
    expect(badDefault.valid).toBe(false);
    expect(
      badDefault.errors.some((error) => error.includes("undeclared")),
    ).toBe(true);

    const unknownCap = validatePluginManifest(
      makeSdkManifest({
        capabilities: ALL_CAPABILITY_NAMES,
        contributes: {
          workflowNodes: [
            validNodeContribution({
              requiredCapabilities: ["network:outbound"],
            }),
          ],
        },
      }),
    );
    expect(unknownCap.valid).toBe(false);
    expect(
      unknownCap.errors.some((error) => error.includes("networkAllow")),
    ).toBe(true);
  });

  test("plugin-host parser mirrors SDK checks and packed kvpkg manifests retain workflowNodes", () => {
    const manifest = makeHostManifest();
    const parsed = parsePluginContributesField(
      manifest.contributes,
      "contributes",
      { declaredCapabilities: manifest.capabilities },
    );
    expect(parsed?.workflowNodes?.[0]?.type).toBe("acme.echo");
    expect(parsed?.workflowNodes?.[0]?.executor.maxConcurrency).toBe(2);

    expect(() =>
      parsePluginContributesField(
        { workflowNodes: [validNodeContribution({ type: "core.start" })] },
        "contributes",
        { declaredCapabilities: ["vault:read"] },
      ),
    ).toThrow();
    expect(() =>
      parsePluginContributesField(
        {
          workflowNodes: [
            validNodeContribution({ requiredCapabilities: ["vault:write"] }),
          ],
        },
        "contributes",
        { declaredCapabilities: ["vault:read"] },
      ),
    ).toThrow();
    expect(() =>
      parsePluginContributesField(
        {
          workflowNodes: [
            validNodeContribution({
              triggers: {
                schedule: true,
              } as unknown as PluginWorkflowNodeContribution["triggers"],
            }),
          ],
        },
        "contributes",
        { declaredCapabilities: ["vault:read"] },
      ),
    ).toThrow();

    const bytes = packPluginManifest(manifest);
    expect(bytes.byteLength).toBeGreaterThan(0);
  });
});

describe("Sandboxed plugin workflow node registry and executor bridge", () => {
  test("compiles registry registrations, enforces schema/capabilities, and delegates through invoker", async () => {
    const entries: WorkflowPluginNodeCatalogEntry[] = [
      {
        pluginId: "org.kveria.acme",
        pluginName: "Acme",
        pluginVersion: "0.1.0",
        node: validNodeContribution({
          type: "acme.upper",
          ports: [
            { id: "in", direction: "input", dataType: "string" },
            { id: "out", direction: "output", dataType: "string" },
          ],
          configSchema: {
            fields: [
              {
                key: "suffix",
                kind: "string",
                label: "Suffix",
                defaultValue: "!",
              },
            ],
          },
          defaultConfig: { suffix: "!" },
          requiresApproval: false,
        }) as unknown as import("@kveria/workflow").WorkflowPluginNodeContribution,
        grantedCapabilities: ["vault:read"],
      },
    ];
    const seen: Array<Record<string, unknown>> = [];
    const registry = mergePluginWorkflowNodeRegistry(
      DEFAULT_WORKFLOW_REGISTRY,
      entries,
      async (request) => {
        seen.push({
          nodeType: request.nodeType,
          config: request.config,
          approved: request.approvedCapabilities,
        });
        const config = request.config as { suffix?: string };
        const input = request.inputs.in;
        return {
          output: `${String(input)}${config.suffix ?? ""}`,
          usage: {
            inputTokens: 1,
            outputTokens: 1,
            totalTokens: 2,
            costUsd: 0,
          },
        };
      },
    );
    expect(registry.get("acme.upper", 1)?.requiredCapabilities).toEqual([
      "vault.read",
    ]);
    const document = assertValidWorkflowDocument(
      {
        format: "kveria.workflow",
        schemaVersion: 1,
        engineVersion: 1,
        id: "plugin-node-flow",
        name: "Plugin Node Flow",
        variables: [],
        runPolicy: {},
        nodes: [
          {
            id: "start",
            type: "start",
            typeVersion: 1,
            position: { x: 0, y: 0 },
            config: { value: "hello" },
          },
          {
            id: "plugin",
            type: "acme.upper",
            typeVersion: 1,
            position: { x: 200, y: 0 },
            config: { suffix: "?" },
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
            target: "plugin",
            kind: "data",
            sourcePort: "out",
            targetPort: "in",
          },
          {
            id: "e2",
            source: "plugin",
            target: "end",
            kind: "data",
            sourcePort: "out",
            targetPort: "in",
          },
        ],
      },
      { registry, requireRegisteredNodeTypes: true },
    );
    const result = await executeWorkflow({
      document,
      runId: "plugin-run",
      registry,
      capabilities: new Set(["vault.read"]),
    });
    expect(result.status).toBe("completed");
    expect(result.output).toBe("hello?");
    expect(seen[0]?.nodeType).toBe("acme.upper");
    expect(seen[0]?.approved).toEqual(["vault:read"]);

    // Invalid config is rejected before invocation.
    const invalidDoc = assertValidWorkflowDocument(
      {
        ...document,
        nodes: document.nodes.map((n) =>
          n.id === "plugin" ? { ...n, config: { unknown: 1 } } : n,
        ),
      },
      { registry, requireRegisteredNodeTypes: true },
    );
    const invalidResult = await executeWorkflow({
      document: invalidDoc,
      runId: "plugin-invalid",
      registry,
      capabilities: new Set(["vault.read"]),
    });
    expect(invalidResult.status).toBe("failed");
    expect(invalidResult.error?.code).toBe("INVALID_CONFIG");

    // Capability denial when host lacks mapped capability.
    const deniedResult = await executeWorkflow({
      document,
      runId: "plugin-denied",
      registry,
      capabilities: new Set([]),
    });
    expect(deniedResult.status).toBe("failed");
    expect(deniedResult.error?.code).toBe("CAPABILITY_DENIED");
  });

  test("executes plugin nodes through isolated lifecycle runtime with payload, call, concurrency, timeout, cancel, and hot teardown guards", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const { factory, handles, cancelCalls, activeCalls } =
      createWorkflowFakeUtilityFactory();
    const manager = createPluginLifecycleManager({
      env,
      dispatcher: createPluginHostDispatcher({
        utilityProcessFactory: factory,
      }),
      profilePolicy: {
        profileId: "default",
        globalPluginsEnabled: true,
        plugins: {
          "org.kveria.acme": {
            enabled: true,
            grants: { "vault:read": "allow" },
          },
        },
      },
      vaultPolicy: {
        vaultId: "vault-main",
        overrides: {},
      },
    });
    managers.push(manager);
    const manifest = makeHostManifest([
      validNodeContribution({
        executor: {
          method: "acme.node.execute",
          timeoutMs: 500,
          maxConcurrency: 1,
          maxPayloadBytes: 1024,
          maxCallsPerRun: 2,
          cancelMethod: "acme.node.cancel",
        },
      }),
    ]);
    let snapshot = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: packPluginManifest(manifest),
    });
    if (snapshot.state === "pending-consent") {
      snapshot = await manager.approvePluginConsent("org.kveria.acme");
    }
    expect(snapshot.state).toBe("active");
    expect(manager.getActiveContributions().workflowNodes).toHaveLength(1);
    const bridge = createPluginWorkflowNodeExecutorBridge({
      manager,
      defaultMaxPayloadBytes: 1024,
      defaultMaxCallsPerRun: 2,
    });
    const activeNodes = bridge.listActiveNodes();
    expect(
      activeNodes.map((item) => `${item.pluginId}/${item.node.type}`),
    ).toEqual(["org.kveria.acme/acme.echo"]);

    const baseRequest = {
      pluginId: "org.kveria.acme",
      nodeType: "acme.echo",
      typeVersion: 1,
      runId: "run-1",
      nodeId: "node-1",
      attempt: 1,
      config: { prefix: "ok:", sleepMs: 0 },
      inputs: { text: "hi" },
      variables: {},
    };
    const result = await bridge.execute(baseRequest);
    expect(result.output).toMatchObject({
      prefix: "ok:",
      input: { text: "hi" },
    });
    expect(result.usage).toEqual({
      inputTokens: 2,
      outputTokens: 3,
      totalTokens: 5,
      costUsd: 0.001,
    });

    // Payload limit rejects before touching the worker.
    const largeResult = expectHostError(
      bridge.execute({
        ...baseRequest,
        runId: "run-large",
        config: { prefix: "x".repeat(1500) },
      }),
      "PAYLOAD_TOO_LARGE",
    );
    await largeResult;

    // Per-run call limit.
    await bridge.execute({ ...baseRequest, runId: "run-calls" });
    await bridge.execute({ ...baseRequest, runId: "run-calls" });
    await expectHostError(
      bridge.execute({ ...baseRequest, runId: "run-calls" }),
      "LIMIT_EXCEEDED",
    );

    // Concurrency cap 1 serializes two sleeps.
    const startedAt = Date.now();
    await Promise.all([
      bridge.execute({
        ...baseRequest,
        runId: "run-concurrency",
        config: { prefix: "a", sleepMs: 40 },
      }),
      bridge.execute({
        ...baseRequest,
        runId: "run-concurrency",
        nodeId: "node-2",
        config: { prefix: "b", sleepMs: 40 },
      }),
    ]);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(70);
    expect(activeCalls.max).toBe(1);

    // Worker error is sanitized and isolated.
    const workerError = await expectHostError(
      bridge.execute({
        ...baseRequest,
        runId: "run-error",
        config: { mode: "error" },
      }),
      "RUNTIME_CRASHED",
    );
    expect(workerError.message).toContain("simulated worker failure");

    // Timeout rejects and leaves manager usable through hot retry/teardown.
    await expectHostError(
      bridge.execute({
        ...baseRequest,
        runId: "run-timeout",
        config: { mode: "hang" },
        timeoutMs: 30,
      }),
      "RUNTIME_TIMEOUT",
    );

    // Cooperative cancellation triggers optional cancel RPC and rejects promptly.
    const controller = new AbortController();
    const pending = bridge.execute({
      ...baseRequest,
      runId: "run-cancel",
      config: { prefix: "slow", sleepMs: 1000 },
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 10);
    await expectHostError(pending, "CANCELLED");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(cancelCalls.length).toBeGreaterThanOrEqual(1);
    expect(cancelCalls[0]?.executionId).toBeTruthy();

    // Hot teardown terminates the isolated utility handle.
    const activeHandle = handles[handles.length - 1];
    expect(activeHandle?.terminated).toBe(false);
    await manager.disablePlugin("org.kveria.acme", "profile");
    expect(activeHandle?.terminated).toBe(true);
    bridge.dispose();
    await expectHostError(
      bridge.execute({ ...baseRequest, runId: "run-disposed" }),
      "HOST_DISPOSED",
    );
  });
});
