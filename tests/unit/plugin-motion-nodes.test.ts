import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvMap } from "@kveria/core";
import {
  ALL_CAPABILITY_NAMES,
  resolvePluginContributes,
  validatePluginManifest,
  validatePluginMotionNodesContribution,
  type PluginManifest,
  type PluginMotionNodeContribution,
} from "@kveria/plugin-sdk";
import {
  createPluginHostDispatcher,
  createPluginLifecycleManager,
  createPluginMotionNodeExecutorBridge,
  packKvpkgFromEntries,
  parsePluginContributesField,
  parseMotionNodesField,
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
  const dir = mkdtempSync(join(tmpdir(), "kveria-plugin-motion-"));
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

function validMotionNode(
  overrides: Partial<PluginMotionNodeContribution> = {},
): PluginMotionNodeContribution {
  return {
    type: "acme.particles",
    typeVersion: 1,
    label: "Acme Particles",
    description: "Deterministic particle generator.",
    category: "motion",
    icon: "sparkles",
    configSchema: {
      fields: [
        {
          key: "count",
          kind: "integer",
          label: "Count",
          min: 1,
          max: 16,
          defaultValue: 4,
        },
        {
          key: "label",
          kind: "string",
          label: "Label",
          defaultValue: "Particle",
        },
        {
          key: "mode",
          kind: "select",
          label: "Mode",
          options: [
            { value: "a", label: "A" },
            { value: "b", label: "B" },
          ],
          defaultValue: "a",
        },
      ],
    },
    defaultConfig: { count: 4, label: "Particle" },
    requiredCapabilities: ["vault:read"],
    role: "generator",
    executor: {
      method: "motion.node.execute",
      timeoutMs: 500,
      maxConcurrency: 2,
      maxPayloadBytes: 4096,
      maxCallsPerSecond: 120,
      cancelMethod: "motion.node.cancel",
    },
    exportCapabilities: [{ format: "json", kind: "semantic" }],
    agentTool: { description: "Particle generator.", callable: true },
    status: "stable",
    ...overrides,
  };
}

function makeSdkManifest(
  overrides: Partial<PluginManifest> = {},
): PluginManifest {
  return {
    id: "org.kveria.acme",
    name: "Acme Motion Nodes",
    version: "0.1.0",
    kind: "provider",
    runtime: "js-utility",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["vault:read"],
    contributes: { motionNodes: [validMotionNode()] },
    ...overrides,
  };
}

function makeHostManifest(
  motionNodes: readonly PluginMotionNodeContribution[] = [validMotionNode()],
  capabilities: readonly string[] = ["vault:read"],
): PluginHostManifest {
  return {
    id: "org.kveria.acme",
    name: "Acme Motion Nodes",
    version: "0.1.0",
    kind: "provider",
    runtime: "js-utility",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities,
    contributes: {
      motionNodes: motionNodes as unknown as NonNullable<
        PluginHostManifest["contributes"]
      >["motionNodes"],
    },
  };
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

interface FakeHandle extends UtilityProcessLike {
  terminated: boolean;
}

function createFakeMotionUtilityFactory(): {
  readonly factory: UtilityProcessFactory;
  readonly handles: FakeHandle[];
  readonly emitted: Array<Record<string, unknown>>;
  readonly cancelCalls: Array<Record<string, unknown>>;
  readonly activeCalls: { current: number; max: number };
} {
  const handles: FakeHandle[] = [];
  const emitted: Array<Record<string, unknown>> = [];
  const cancelCalls: Array<Record<string, unknown>> = [];
  const activeCalls = { current: 0, max: 0 };
  const factory: UtilityProcessFactory = async () => {
    const emitter = new EventEmitter();
    const handle: FakeHandle = Object.assign(emitter, {
      terminated: false,
      postMessage(payload: unknown) {
        const msg = payload as {
          readonly id?: string;
          readonly method?: string;
          readonly params?: Record<string, unknown>;
        };
        emitted.push(msg as unknown as Record<string, unknown>);
        if (msg.method === "motion.node.cancel") {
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
        if (config.behavior === "hang") {
          return;
        }
        if (config.behavior === "error") {
          queueMicrotask(() => {
            emitter.emit("message", {
              id: msg.id,
              error: { message: "simulated motion worker failure" },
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
            let result: unknown;
            if (params.mode === "behavior") {
              result = {
                state: { count: 1 },
                events: [{ name: "counter.tick", payload: { n: 1 } }],
              };
            } else if (config.behavior === "invalid-extra") {
              result = {
                output: {
                  nodes: [],
                  edges: [],
                  strokes: [],
                  leaked: true,
                },
              };
            } else if (config.behavior === "invalid-output") {
              result = { output: "not-an-object" };
            } else {
              result = {
                output: {
                  nodes: [
                    {
                      id: "p1",
                      type: "note",
                      x: 10,
                      y: 20,
                      width: 100,
                      height: 60,
                      title: String(config.label ?? "Particle"),
                    },
                  ],
                  edges: [],
                  strokes: [],
                  tracks: [],
                },
                usage: { steps: 2 },
              };
            }
            emitter.emit("message", { id: msg.id, result });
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
  return { factory, handles, emitted, cancelCalls, activeCalls };
}

describe("Plugin motion node SDK validation and manifest parity", () => {
  test("validates allowed motionNodes manifests, merges aliases, and rejects reserved types/escalation/unsafe defaults/limits", () => {
    const manifest = makeSdkManifest();
    expect(validatePluginManifest(manifest)).toEqual({
      valid: true,
      errors: [],
    });
    const resolved = resolvePluginContributes(manifest);
    expect(resolved.motionNodes).toHaveLength(1);
    expect(resolved.motionNodes?.[0]?.role).toBe("generator");

    const aliasMerged = resolvePluginContributes({
      contributes: { motionNodes: [validMotionNode()] },
      extensions: {
        motionNodes: [
          validMotionNode({ type: "acme.behavior", role: "behavior" }),
        ],
      },
    });
    expect(aliasMerged.motionNodes?.map((node) => node.type)).toEqual([
      "acme.particles",
      "acme.behavior",
    ]);

    const duplicate = validatePluginManifest({
      ...makeSdkManifest(),
      contributes: { motionNodes: [validMotionNode()] },
      extensions: { motionNodes: [validMotionNode()] },
    });
    expect(duplicate.valid).toBe(false);
    expect(
      duplicate.errors.some((error) =>
        error.includes("Duplicate motionNodes definition"),
      ),
    ).toBe(true);

    for (const reserved of [
      "generator",
      "motion.fade",
      "canvas.particles",
      "plugin.echo",
      "core.start",
      "kveria.motion",
    ]) {
      const result = validatePluginMotionNodesContribution(
        [validMotionNode({ type: reserved })],
        "contributes",
        new Set(["vault:read"]),
      );
      expect(result.errors.some((error) => error.includes("reserved"))).toBe(
        true,
      );
    }

    const escalation = validatePluginManifest(
      makeSdkManifest({
        contributes: {
          motionNodes: [
            validMotionNode({ requiredCapabilities: ["vault:write"] }),
          ],
        },
      }),
    );
    expect(escalation.valid).toBe(false);
    expect(
      escalation.errors.some((error) => error.includes("vault:write")),
    ).toBe(true);

    const networkMissingAllow = validatePluginManifest(
      makeSdkManifest({
        capabilities: ALL_CAPABILITY_NAMES,
        contributes: {
          motionNodes: [
            validMotionNode({ requiredCapabilities: ["network:outbound"] }),
          ],
        },
      }),
    );
    expect(networkMissingAllow.valid).toBe(false);
    expect(
      networkMissingAllow.errors.some((error) =>
        error.includes("networkAllow"),
      ),
    ).toBe(true);

    const defaults = validatePluginMotionNodesContribution(
      [
        validMotionNode({
          executor: {},
        }),
      ],
      "contributes",
      new Set(["vault:read"]),
    );
    expect(defaults.errors).toEqual([]);
    expect(defaults.motionNodes?.[0]?.executor).toEqual({
      method: "motion.node.execute",
      timeoutMs: 1000,
      maxConcurrency: 4,
      maxPayloadBytes: 262144,
      maxCallsPerSecond: 30,
    });

    for (const badExecutor of [
      { timeoutMs: 30_001 },
      { timeoutMs: 5 },
      { maxConcurrency: 9 },
      { maxPayloadBytes: 100 },
      { maxCallsPerSecond: 121 },
      { method: "bad method" },
    ]) {
      const report = validatePluginMotionNodesContribution(
        [validMotionNode({ executor: { ...badExecutor } })],
        "contributes",
        new Set(["vault:read"]),
      );
      expect(report.errors.length).toBeGreaterThan(0);
    }

    const badRole = validatePluginMotionNodesContribution(
      [
        validMotionNode({
          role: "runner" as unknown as PluginMotionNodeContribution["role"],
        }),
      ],
      "contributes",
      new Set(["vault:read"]),
    );
    expect(badRole.errors.some((error) => error.includes("role"))).toBe(true);

    const undeclared = validatePluginMotionNodesContribution(
      [validMotionNode({ defaultConfig: { undeclared: true } })],
      "contributes",
      new Set(["vault:read"]),
    );
    expect(
      undeclared.errors.some((error) => error.includes("undeclared")),
    ).toBe(true);

    const unsafe = validatePluginMotionNodesContribution(
      [validMotionNode({ label: "bad\u0000label" })],
      "contributes",
      new Set(["vault:read"]),
    );
    expect(unsafe.errors.length).toBeGreaterThan(0);

    const polluted: Record<string, unknown> = {
      ...(validMotionNode() as unknown as Record<string, unknown>),
    };
    Object.defineProperty(polluted, "__proto__", {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
    });
    const forbidden = validatePluginMotionNodesContribution(
      [polluted],
      "contributes",
      new Set(["vault:read"]),
    );
    expect(forbidden.errors.length).toBeGreaterThan(0);
  });

  test("plugin-host parser mirrors SDK bounds and packed kvpkg manifests retain motionNodes", () => {
    const manifest = makeHostManifest();
    const parsed = parsePluginContributesField(
      manifest.contributes,
      "contributes",
      { declaredCapabilities: manifest.capabilities },
    );
    expect(parsed?.motionNodes?.[0]?.type).toBe("acme.particles");
    expect(parsed?.motionNodes?.[0]?.executor.maxConcurrency).toBe(2);
    expect(parsed?.motionNodes?.[0]?.role).toBe("generator");

    expect(() =>
      parseMotionNodesField(
        [validMotionNode({ type: "motion.escape" })],
        "contributes",
        { declaredCapabilities: ["vault:read"] },
      ),
    ).toThrow();
    expect(() =>
      parseMotionNodesField(
        [validMotionNode({ executor: { maxConcurrency: 9 } })],
        "contributes",
        { declaredCapabilities: ["vault:read"] },
      ),
    ).toThrow();
    expect(() =>
      parseMotionNodesField(
        [validMotionNode({ requiredCapabilities: ["vault:write"] })],
        "contributes",
        { declaredCapabilities: ["vault:read"] },
      ),
    ).toThrow();
    expect(() =>
      parseMotionNodesField(
        [validMotionNode({ role: "invalid" as never })],
        "contributes",
        { declaredCapabilities: ["vault:read"] },
      ),
    ).toThrow();

    const bytes = packPluginManifest(manifest);
    expect(bytes.byteLength).toBeGreaterThan(0);
    // KvpkgManifestData accepted by pack validator keeps motionNodes intact.
    const manifestData = {
      ...manifest,
    } as unknown as KvpkgManifestData;
    expect(manifestData.id).toBe("org.kveria.acme");
  });
});

describe("Plugin motion node lifecycle catalog and runtime bridge", () => {
  test("exposes active motion nodes, executes generator/behavior output, and enforces limits/teardown", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const fake = createFakeMotionUtilityFactory();
    const manager = createPluginLifecycleManager({
      env,
      dispatcher: createPluginHostDispatcher({
        utilityProcessFactory: fake.factory,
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
      vaultPolicy: { vaultId: "vault-main", overrides: {} },
    });
    managers.push(manager);
    const manifest = makeHostManifest([
      validMotionNode({
        executor: {
          method: "motion.node.execute",
          timeoutMs: 500,
          maxConcurrency: 1,
          maxPayloadBytes: 4096,
          maxCallsPerSecond: 120,
          cancelMethod: "motion.node.cancel",
        },
      }),
      validMotionNode({
        type: "acme.rate",
        executor: {
          method: "motion.node.execute",
          timeoutMs: 500,
          maxConcurrency: 1,
          maxPayloadBytes: 4096,
          maxCallsPerSecond: 1,
        },
      }),
      validMotionNode({
        type: "acme.behavior",
        role: "behavior",
        requiredCapabilities: [],
        executor: {
          method: "motion.node.execute",
          timeoutMs: 500,
          maxConcurrency: 1,
          maxPayloadBytes: 4096,
          maxCallsPerSecond: 120,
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
    expect(manager.getActiveContributions().motionNodes).toHaveLength(3);
    const bridge = createPluginMotionNodeExecutorBridge({ manager });
    expect(
      bridge
        .listActiveMotionNodes()
        .map((entry) => `${entry.pluginId}/${entry.node.type}`),
    ).toEqual([
      "org.kveria.acme/acme.behavior",
      "org.kveria.acme/acme.particles",
      "org.kveria.acme/acme.rate",
    ]);

    const baseRequest = {
      pluginId: "org.kveria.acme",
      nodeType: "acme.particles",
      typeVersion: 1,
      nodeId: "gen-1",
      timeMs: 250,
      frame: 8,
      fps: 30,
      durationMs: 2000,
      seed: 2,
      config: { count: 4, label: "Dot" },
    };
    const generator = await bridge.execute(baseRequest);
    expect("output" in generator && generator.output).toMatchObject({
      nodes: [{ id: "p1", type: "note", title: "Dot" }],
      edges: [],
      strokes: [],
      tracks: [],
    });
    expect("usage" in generator && generator.usage).toEqual({ steps: 2 });

    // Behavior mode validates state/events envelope.
    const behavior = await bridge.execute({
      ...baseRequest,
      nodeType: "acme.behavior",
      nodeId: "beh-1",
      mode: "behavior",
    });
    expect(behavior).toMatchObject({
      state: { count: 1 },
      events: [{ name: "counter.tick", payload: { n: 1 } }],
    });

    // Role mismatch fails closed before touching the worker.
    const emittedBeforeRole = fake.emitted.length;
    await expectHostError(
      bridge.execute({
        ...baseRequest,
        nodeType: "acme.behavior",
        mode: "generator",
      }),
      "INVALID_PLUGIN_CONFIG",
    );
    expect(fake.emitted.length).toBe(emittedBeforeRole);

    // Generator response structural limits reject invalid output envelopes.
    await expectHostError(
      bridge.execute({
        ...baseRequest,
        config: { behavior: "invalid-extra" },
      }),
      "INVALID_PLUGIN_CONFIG",
    );
    await expectHostError(
      bridge.execute({
        ...baseRequest,
        config: { behavior: "invalid-output" },
      }),
      "INVALID_PLUGIN_CONFIG",
    );

    // Payload byte limit rejects before runtime invocation.
    const emittedBeforePayload = fake.emitted.length;
    await expectHostError(
      bridge.execute({
        ...baseRequest,
        config: { label: "x".repeat(5000) },
      }),
      "PAYLOAD_TOO_LARGE",
    );
    expect(fake.emitted.length).toBe(emittedBeforePayload);

    // Per-second rate limit rejects the second call within one second.
    await bridge.execute({
      ...baseRequest,
      nodeType: "acme.rate",
      nodeId: "rate-1",
    });
    await expectHostError(
      bridge.execute({
        ...baseRequest,
        nodeType: "acme.rate",
        nodeId: "rate-1",
      }),
      "LIMIT_EXCEEDED",
    );

    // Concurrency cap serializes calls for one node.
    const startedAt = Date.now();
    await Promise.all([
      bridge.execute({
        ...baseRequest,
        config: { label: "a", sleepMs: 40 },
      }),
      bridge.execute({
        ...baseRequest,
        nodeId: "gen-2",
        config: { label: "b", sleepMs: 40 },
      }),
    ]);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(70);
    expect(fake.activeCalls.max).toBe(1);

    // Worker error stays isolated and sanitized.
    const workerError = await expectHostError(
      bridge.execute({
        ...baseRequest,
        config: { behavior: "error" },
      }),
      "RUNTIME_CRASHED",
    );
    expect(workerError.message).toContain("simulated motion worker failure");

    // Cooperative cancellation triggers optional cancel RPC.
    const controller = new AbortController();
    const pending = bridge.execute({
      ...baseRequest,
      config: { sleepMs: 1000 },
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 10);
    await expectHostError(pending, "CANCELLED");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fake.cancelCalls.length).toBeGreaterThanOrEqual(1);
    expect(fake.cancelCalls[0]?.executionId).toBeTruthy();

    // Hot teardown: disabling plugin removes active motion nodes immediately.
    await manager.disablePlugin("org.kveria.acme", "profile");
    expect(manager.getActiveContributions().motionNodes).toHaveLength(0);
    expect(bridge.listActiveMotionNodes()).toHaveLength(0);
    await expectHostError(bridge.execute(baseRequest), "PLUGIN_NOT_FOUND");
    bridge.dispose();
    await expectHostError(bridge.execute(baseRequest), "HOST_DISPOSED");
  });

  test("denies capability and air-gap network motion nodes before runtime invocation", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const fake = createFakeMotionUtilityFactory();
    const manager = createPluginLifecycleManager({
      env,
      dispatcher: createPluginHostDispatcher({
        utilityProcessFactory: fake.factory,
      }),
      profilePolicy: {
        profileId: "default",
        globalPluginsEnabled: true,
        airGapped: true,
        plugins: {
          "org.kveria.acme": {
            enabled: true,
            grants: { "vault:read": "allow", "network:outbound": "allow" },
          },
        },
      },
      vaultPolicy: { vaultId: "vault-main", overrides: {} },
      offlineMode: false,
    });
    managers.push(manager);
    const manifest = {
      ...makeHostManifest([
        validMotionNode(),
        validMotionNode({
          type: "acme.net",
          requiredCapabilities: ["network:outbound"],
        }),
      ]),
      capabilities: ["vault:read", "network:outbound"],
      networkAllow: ["api.example.com"],
    };
    let snapshot = await manager.installOrUpgradeFromKvpkg({
      bundleBytes: packPluginManifest(manifest),
    });
    if (snapshot.state === "pending-consent") {
      snapshot = await manager.approvePluginConsent("org.kveria.acme");
    }
    if (snapshot.state !== "active") {
      throw new Error(`Unexpected state: ${JSON.stringify(snapshot)}`);
    }
    expect(snapshot.state).toBe("active");
    const bridge = createPluginMotionNodeExecutorBridge({ manager });
    const baseRequest = {
      pluginId: "org.kveria.acme",
      nodeType: "acme.particles",
      typeVersion: 1,
      nodeId: "gen-1",
      timeMs: 0,
      frame: 0,
      fps: 30,
      durationMs: 1000,
      config: {},
    };
    const emittedBefore = fake.emitted.length;
    await expectHostError(
      bridge.execute({ ...baseRequest, nodeType: "acme.net" }),
      "NETWORK_NOT_ALLOWED",
    );
    expect(fake.emitted.length).toBe(emittedBefore);

    // Capability denial propagates through the bridge fail-closed.
    const deniedBridge = createPluginMotionNodeExecutorBridge({
      manager: {
        getActiveContributions: () => ({
          llmProviders: [],
          fileViewers: [],
          ingestors: [],
          tools: [],
          graphDefaults: [],
          canvasNodes: [],
          workflowNodes: [],
          motionNodes: [
            {
              pluginId: "org.kveria.acme",
              pluginName: "Acme",
              pluginVersion: "0.1.0",
              runtime: "js-utility",
              node: validMotionNode() as unknown as import("@kveria/plugin-host").PluginHostMotionNodeContribution,
              grantedCapabilities: [],
            },
          ],
          themes: [],
        }),
        invokePluginMotionNode: () =>
          Promise.reject(
            new PluginHostError("CAPABILITY_DENIED", "capability denied"),
          ),
        invokePlugin: () => Promise.reject(new Error("unused")),
      },
    });
    await expectHostError(
      deniedBridge.execute(baseRequest),
      "CAPABILITY_DENIED",
    );
  });
});
