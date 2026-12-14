import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeManifestSha256 } from "@kveria/core";
import {
  assertUrlAllowedByNetworkAllow,
  createPluginHostDispatcher,
  JsUtilityRuntime,
  PluginHostError,
  type PluginHostManifest,
  type RegisteredPluginConfig,
  SidecarRuntime,
  type UtilityProcessFactory,
  type UtilityProcessLike,
} from "@kveria/plugin-host";

const tempDirs: string[] = [];
const dispatchers: ReturnType<typeof createPluginHostDispatcher>[] = [];

function createTempDir(prefix = "kveria-host-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function trackDispatcher(
  dispatcher: ReturnType<typeof createPluginHostDispatcher>,
): ReturnType<typeof createPluginHostDispatcher> {
  dispatchers.push(dispatcher);
  return dispatcher;
}

function makeManifest(
  overrides: Partial<PluginHostManifest> = {},
): PluginHostManifest {
  return {
    id: "org.kveria.test-plugin",
    name: "Test Plugin",
    version: "0.0.1",
    kind: "ingestor",
    runtime: "js-utility",
    entryPoint: "dist/worker.mjs",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["vault:read"],
    ...overrides,
  };
}

function makeConfig(
  manifest: PluginHostManifest,
  installDir: string,
  overrides: Partial<RegisteredPluginConfig> = {},
): RegisteredPluginConfig {
  const digest = computeManifestSha256(JSON.stringify(manifest));
  return {
    manifest,
    installDir,
    expectedManifestSha256: digest,
    actualManifestSha256: digest,
    globalPluginsEnabled: true,
    profileGrants: {
      "vault:read": "allow",
      "process:spawn": "allow",
      "network:outbound": "allow",
    },
    allowedVaultIds: ["vault-alpha"],
    activeVaultId: "vault-alpha",
    ...overrides,
  };
}

/**
 * Valid WASM binary exporting:
 * - `add(i32, i32) -> i32`
 * - `trap() -> ()` (executes `unreachable`)
 */
const ADD_AND_TRAP_WASM = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  // Type section: type 0 = (i32, i32) -> i32, type 1 = () -> ()
  0x01, 0x0a, 0x02, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, 0x60, 0x00, 0x00,
  // Function section: func 0 -> type 0, func 1 -> type 1
  0x03, 0x03, 0x02, 0x00, 0x01,
  // Export section: "add" -> func 0, "trap" -> func 1
  0x07, 0x0e, 0x02, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00, 0x04, 0x74, 0x72, 0x61,
  0x70, 0x00, 0x01,
  // Code section: body 0 (local.get 0, local.get 1, i32.add), body 1 (unreachable)
  0x0a,
  0x0d, 0x02, 0x07, 0x00, 0x20, 0x00, 0x20, 0x01, 0x6a, 0x0b, 0x03, 0x00, 0x00,
  0x0b,
]);

/**
 * Valid WASM binary importing `env.mul(i32, i32) -> i32` and exporting `call_mul`.
 */
const IMPORT_ABI_WASM = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  // Type section: type 0 = (i32, i32) -> i32
  0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f,
  // Import section: env.mul -> func 0
  0x02, 0x0b, 0x01, 0x03, 0x65, 0x6e, 0x76, 0x03, 0x6d, 0x75, 0x6c, 0x00, 0x00,
  // Function section: func 1 -> type 0
  0x03, 0x02, 0x01, 0x00,
  // Export section: "call_mul" -> func 1
  0x07, 0x0c, 0x01, 0x08, 0x63, 0x61, 0x6c, 0x6c, 0x5f, 0x6d, 0x75, 0x6c, 0x00,
  0x01,
  // Code section: local.get 0, local.get 1, call 0
  0x0a, 0x0a, 0x01, 0x08, 0x00, 0x20, 0x00, 0x20, 0x01, 0x10, 0x00, 0x0b,
]);

async function expectPluginError(
  promise: Promise<unknown>,
  expectedCode: PluginHostError["code"],
): Promise<PluginHostError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(PluginHostError);
    const hostError = error as PluginHostError;
    expect(hostError.code).toBe(expectedCode);
    return hostError;
  }
  throw new Error(
    `Expected PluginHostError(${expectedCode}) but call resolved.`,
  );
}

function writeExecutableSidecar(
  installDir: string,
  relPath = "bin/sidecar.mjs",
): void {
  const fullPath = join(installDir, relPath);
  mkdirSync(join(installDir, "bin"), { recursive: true });
  writeFileSync(
    fullPath,
    `#!/usr/bin/env node
import { createInterface } from "node:readline";

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "ping") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: { pong: req.params?.value ?? true, pluginId: process.env.KVERIA_PLUGIN_ID }
    }) + "\\n");
    return;
  }
  if (req.method === "env_keys") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: { keys: Object.keys(process.env).sort() }
    }) + "\\n");
    return;
  }
  if (req.method === "slow") {
    setTimeout(() => {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: "late" }) + "\\n");
    }, 300);
    return;
  }
  if (req.method === "crash") {
    process.stderr.write("fatal sidecar panic\\n");
    process.exit(1);
  }
  process.stdout.write(JSON.stringify({
    jsonrpc: "2.0",
    id: req.id,
    error: { code: -32601, message: "Method not found" }
  }) + "\\n");
});
`,
    "utf8",
  );
  chmodSync(fullPath, 0o755);
}

function writeJsWorker(installDir: string, relPath = "dist/worker.mjs"): void {
  const fullPath = join(installDir, relPath);
  mkdirSync(join(installDir, "dist"), { recursive: true });
  writeFileSync(
    fullPath,
    `import { parentPort, workerData } from "node:worker_threads";

parentPort.on("message", (msg) => {
  if (msg.method === "echo") {
    parentPort.postMessage({
      id: msg.id,
      result: {
        echo: msg.params?.text ?? "",
        pluginId: workerData?.pluginId,
        envKeys: Object.keys(process.env).sort(),
      },
    });
    return;
  }
  if (msg.method === "slow") {
    setTimeout(() => {
      parentPort.postMessage({ id: msg.id, result: "late" });
    }, 300);
    return;
  }
  if (msg.method === "uncaught") {
    setTimeout(() => {
      throw new Error("uncaught worker failure");
    }, 5);
  }
});
`,
    "utf8",
  );
}

afterEach(async () => {
  while (dispatchers.length > 0) {
    const dispatcher = dispatchers.pop();
    if (dispatcher !== undefined) {
      await dispatcher.disposeAll();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("PluginHostDispatcher 6-Layer Security Lattice & Confinement", () => {
  test("enforces all 6 capability lattice layers across startPlugin and invokePlugin", async () => {
    const dir = createTempDir();
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist/plugin.wasm"), ADD_AND_TRAP_WASM);

    const wasmManifest = makeManifest({
      id: "org.kveria.lattice-wasm",
      runtime: "wasm",
      entryPoint: "dist/plugin.wasm",
      capabilities: ["vault:read"],
    });

    // Layer 2: Manifest SHA-256 tamper rejection on startPlugin
    const hostTamper = trackDispatcher(createPluginHostDispatcher());
    hostTamper.registerPlugin(
      makeConfig(wasmManifest, dir, {
        actualManifestSha256: "f".repeat(64),
      }),
    );
    const tamperErr = await expectPluginError(
      hostTamper.startPlugin(wasmManifest.id),
      "CAPABILITY_DENIED",
    );
    expect(tamperErr.blockingLayer).toBe("manifestHashVerified");
    expect(tamperErr.reasonCode).toBe("MANIFEST_HASH_MISMATCH");

    // Layer 3: Global plugins kill-switch disabled
    const hostGlobalOff = trackDispatcher(createPluginHostDispatcher());
    hostGlobalOff.registerPlugin(
      makeConfig(wasmManifest, dir, { globalPluginsEnabled: false }),
    );
    const globalErr = await expectPluginError(
      hostGlobalOff.startPlugin(wasmManifest.id),
      "CAPABILITY_DENIED",
    );
    expect(globalErr.blockingLayer).toBe("globalSwitchEnabled");

    // Layer 5: Vault scope mismatch on startPlugin and invokePlugin
    const hostVault = trackDispatcher(createPluginHostDispatcher());
    hostVault.registerPlugin(
      makeConfig(wasmManifest, dir, {
        allowedVaultIds: ["vault-alpha"],
        activeVaultId: "vault-alpha",
      }),
    );
    await hostVault.startPlugin(wasmManifest.id);
    const vaultErr = await expectPluginError(
      hostVault.invokePlugin(wasmManifest.id, {
        method: "add",
        params: { args: [1, 2] },
        requiredCapabilities: ["vault:read"],
        vaultId: "vault-forbidden",
      }),
      "CAPABILITY_DENIED",
    );
    expect(vaultErr.blockingLayer).toBe("vaultScopeAllowed");

    // Layer 1 & Layer 4: Undeclared capability, profile "deny", profile "prompt"
    const undeclaredErr = await expectPluginError(
      hostVault.invokePlugin(wasmManifest.id, {
        method: "add",
        params: { args: [1, 2] },
        requiredCapabilities: ["vault:write"],
      }),
      "CAPABILITY_DENIED",
    );
    expect(undeclaredErr.blockingLayer).toBe("manifestDeclared");

    const promptManifest = makeManifest({
      id: "org.kveria.lattice-prompt",
      runtime: "wasm",
      entryPoint: "dist/plugin.wasm",
      capabilities: ["vault:read", "llm:complete"],
    });
    const hostGrants = trackDispatcher(createPluginHostDispatcher());
    hostGrants.registerPlugin(
      makeConfig(promptManifest, dir, {
        profileGrants: {
          "vault:read": "prompt",
          "llm:complete": "deny",
        },
      }),
    );
    const promptErr = await expectPluginError(
      hostGrants.invokePlugin(promptManifest.id, {
        method: "add",
        params: { args: [1, 2] },
        requiredCapabilities: ["vault:read"],
      }),
      "CAPABILITY_APPROVAL_REQUIRED",
    );
    expect(promptErr.blockingLayer).toBe("profileGrantMode");

    const denyErr = await expectPluginError(
      hostGrants.invokePlugin(promptManifest.id, {
        method: "add",
        params: { args: [1, 2] },
        requiredCapabilities: ["llm:complete"],
      }),
      "CAPABILITY_DENIED",
    );
    expect(denyErr.blockingLayer).toBe("profileGrantMode");

    // Layer 6: Runtime sandbox check failed
    const hostSandboxFail = trackDispatcher(createPluginHostDispatcher());
    hostSandboxFail.registerPlugin(
      makeConfig(wasmManifest, dir, { runtimeSandboxPassed: false }),
    );
    const sandboxErr = await expectPluginError(
      hostSandboxFail.startPlugin(wasmManifest.id),
      "CAPABILITY_DENIED",
    );
    expect(sandboxErr.blockingLayer).toBe("runtimeSandboxPassed");
    expect(sandboxErr.reasonCode).toBe("SANDBOX_CHECK_FAILED");
  });

  test("rejects sidecar without process:spawn and remote without network:outbound", async () => {
    const dir = createTempDir();
    writeExecutableSidecar(dir);

    const host = trackDispatcher(createPluginHostDispatcher());
    const badSidecar = makeManifest({
      id: "org.kveria.bad-sidecar",
      runtime: "sidecar",
      entryPoint: "bin/sidecar.mjs",
      capabilities: ["vault:read"],
    });
    host.registerPlugin(makeConfig(badSidecar, dir));
    const sidecarErr = await expectPluginError(
      host.startPlugin(badSidecar.id),
      "CAPABILITY_DENIED",
    );
    expect(sidecarErr.blockingLayer).toBe("manifestDeclared");

    const badRemote = makeManifest({
      id: "org.kveria.bad-remote",
      runtime: "remote",
      entryPoint: "remote://connector",
      capabilities: ["llm:complete"],
      networkAllow: ["api.example.com"],
    });
    host.registerPlugin(
      makeConfig(badRemote, dir, {
        credentials: { keyRef: "secret:ref", profileId: "default" },
        fetchFor: () => Promise.resolve(new Response("ok")),
      }),
    );
    const remoteErr = await expectPluginError(
      host.startPlugin(badRemote.id),
      "CAPABILITY_DENIED",
    );
    expect(remoteErr.blockingLayer).toBe("manifestDeclared");
  });

  test("rejects path traversal and symlink escape entrypoints with UNSAFE_ENTRYPOINT", async () => {
    const dir = createTempDir();
    const outsideDir = createTempDir("kveria-outside-");
    const outsideFile = join(outsideDir, "escape.wasm");
    writeFileSync(outsideFile, ADD_AND_TRAP_WASM);

    mkdirSync(join(dir, "dist"), { recursive: true });
    symlinkSync(outsideFile, join(dir, "dist/symlink.wasm"));

    const host = trackDispatcher(createPluginHostDispatcher());
    const traversal = makeManifest({
      id: "org.kveria.traversal",
      runtime: "wasm",
      entryPoint: "../escape.wasm",
      capabilities: [],
    });
    host.registerPlugin(makeConfig(traversal, dir));
    await expectPluginError(
      host.startPlugin(traversal.id),
      "UNSAFE_ENTRYPOINT",
    );

    const symlinkEscape = makeManifest({
      id: "org.kveria.symlink",
      runtime: "wasm",
      entryPoint: "dist/symlink.wasm",
      capabilities: [],
    });
    host.registerPlugin(makeConfig(symlinkEscape, dir));
    await expectPluginError(
      host.startPlugin(symlinkEscape.id),
      "UNSAFE_ENTRYPOINT",
    );
  });
});

describe("WasmRuntime Isolation", () => {
  test("executes real WASM bytecode, enforces capability-gated ABI imports, and isolates unreachable traps", async () => {
    const dir = createTempDir();
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist/math.wasm"), ADD_AND_TRAP_WASM);
    writeFileSync(join(dir, "dist/import-abi.wasm"), IMPORT_ABI_WASM);

    const host = trackDispatcher(
      createPluginHostDispatcher({
        wasmAbiFactory: ({ pluginId }) => ({
          env: {
            mul: (a: number, b: number) =>
              pluginId === "org.kveria.wasm-abi" ? a * b : 0,
          },
        }),
      }),
    );

    const wasmA = makeManifest({
      id: "org.kveria.wasm-a",
      runtime: "wasm",
      entryPoint: "dist/math.wasm",
      capabilities: ["vault:read"],
    });
    const wasmAbi = makeManifest({
      id: "org.kveria.wasm-abi",
      runtime: "wasm",
      entryPoint: "dist/import-abi.wasm",
      capabilities: ["vault:read"],
    });

    host.registerPlugin(makeConfig(wasmA, dir));
    host.registerPlugin(makeConfig(wasmAbi, dir));

    await host.startPlugin(wasmA.id);
    await host.startPlugin(wasmAbi.id);

    const sum = await host.invokePlugin<number>(wasmA.id, {
      method: "add",
      params: { args: [17, 25] },
    });
    expect(sum).toBe(42);

    const product = await host.invokePlugin<number>(wasmAbi.id, {
      method: "call_mul",
      params: { args: [6, 7] },
    });
    expect(product).toBe(42);

    // Trigger WebAssembly.RuntimeError (`unreachable`) in wasmA
    await expectPluginError(
      host.invokePlugin(wasmA.id, { method: "trap" }),
      "RUNTIME_CRASHED",
    );
    expect(host.getPluginHealth(wasmA.id)).toBe("crashed");
    await expectPluginError(
      host.invokePlugin(wasmA.id, { method: "add", params: { args: [1, 1] } }),
      "PLUGIN_UNHEALTHY",
    );

    // Sibling plugin remains healthy and unaffected
    expect(host.getPluginHealth(wasmAbi.id)).toBe("running");
    expect(
      await host.invokePlugin<number>(wasmAbi.id, {
        method: "call_mul",
        params: { args: [8, 9] },
      }),
    ).toBe(72);

    // Restarting crashed WASM plugin recovers cleanly
    await host.restartPlugin(wasmA.id);
    expect(host.getPluginHealth(wasmA.id)).toBe("running");
    expect(
      await host.invokePlugin<number>(wasmA.id, {
        method: "add",
        params: { args: [10, 5] },
      }),
    ).toBe(15);
  });

  test("rejects WASM module requiring host imports when no ABI factory is provided", async () => {
    const dir = createTempDir();
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist/import-abi.wasm"), IMPORT_ABI_WASM);

    const host = trackDispatcher(createPluginHostDispatcher());
    const manifest = makeManifest({
      id: "org.kveria.wasm-no-abi",
      runtime: "wasm",
      entryPoint: "dist/import-abi.wasm",
      capabilities: [],
    });
    host.registerPlugin(makeConfig(manifest, dir));

    await expectPluginError(
      host.startPlugin(manifest.id),
      "INVALID_PLUGIN_CONFIG",
    );
    expect(host.getPluginHealth(manifest.id)).toBe("crashed");
  });
});

describe("SidecarRuntime stdio JSON-RPC Isolation", () => {
  test("spawns confined executable, strips host env secrets, enforces timeout, and isolates crashes", async () => {
    const dir = createTempDir();
    writeExecutableSidecar(dir);
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist/math.wasm"), ADD_AND_TRAP_WASM);

    process.env.KVERIA_SECRET_CANARY = "do-not-leak-to-sidecar";
    try {
      const host = trackDispatcher(createPluginHostDispatcher());
      const sidecar = makeManifest({
        id: "org.kveria.sidecar-a",
        runtime: "sidecar",
        entryPoint: "bin/sidecar.mjs",
        capabilities: ["process:spawn"],
      });
      const siblingWasm = makeManifest({
        id: "org.kveria.sibling-wasm",
        runtime: "wasm",
        entryPoint: "dist/math.wasm",
        capabilities: [],
      });

      host.registerPlugin(makeConfig(sidecar, dir));
      host.registerPlugin(makeConfig(siblingWasm, dir));

      await host.startPlugin(sidecar.id);
      await host.startPlugin(siblingWasm.id);

      const pong = await host.invokePlugin<{
        readonly pong: string;
        readonly pluginId: string;
      }>(sidecar.id, {
        method: "ping",
        params: { value: "hello-rpc" },
      });
      expect(pong).toEqual({
        pong: "hello-rpc",
        pluginId: "org.kveria.sidecar-a",
      });

      const envReport = await host.invokePlugin<{
        readonly keys: readonly string[];
      }>(sidecar.id, { method: "env_keys" });
      expect(envReport.keys).not.toContain("KVERIA_SECRET_CANARY");
      expect(envReport.keys).toContain("KVERIA_PLUGIN_ID");

      // Timeout enforcement on slow RPC call
      await expectPluginError(
        host.invokePlugin(sidecar.id, {
          method: "slow",
          timeoutMs: 40,
        }),
        "RUNTIME_TIMEOUT",
      );

      // Crash sidecar via process.exit(1) while sibling stays running
      await expectPluginError(
        host.invokePlugin(sidecar.id, { method: "crash" }),
        "RUNTIME_CRASHED",
      );
      expect(host.getPluginHealth(sidecar.id)).toBe("crashed");
      expect(host.getPluginHealth(siblingWasm.id)).toBe("running");
      expect(
        await host.invokePlugin<number>(siblingWasm.id, {
          method: "add",
          params: { args: [3, 4] },
        }),
      ).toBe(7);

      // Restart crashed sidecar cleanly
      await host.restartPlugin(sidecar.id);
      expect(host.getPluginHealth(sidecar.id)).toBe("running");
      expect(
        await host.invokePlugin<{
          readonly pong: number;
          readonly pluginId: string;
        }>(sidecar.id, {
          method: "ping",
          params: { value: 99 },
        }),
      ).toEqual({
        pong: 99,
        pluginId: "org.kveria.sidecar-a",
      });
    } finally {
      delete process.env.KVERIA_SECRET_CANARY;
    }
  });
});

describe("JsUtilityRuntime Isolation", () => {
  test("supports injected Electron UtilityProcessFactory and isolates crashes from sibling plugins", async () => {
    const dir = createTempDir();
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist/a.js"), "// plugin a\n");
    writeFileSync(join(dir, "dist/b.js"), "// plugin b\n");

    const handles = new Map<string, EventEmitter & UtilityProcessLike>();
    const utilityProcessFactory: UtilityProcessFactory = (
      _modulePath,
      _args,
      options,
    ) => {
      const emitter = new EventEmitter();
      const pluginId = options?.env?.KVERIA_PLUGIN_ID ?? "unknown";
      const handle: EventEmitter & UtilityProcessLike = Object.assign(emitter, {
        postMessage(message: unknown) {
          const msg = message as {
            readonly id: string;
            readonly method: string;
            readonly params?: Record<string, unknown>;
          };
          if (msg.method === "crash_emit") {
            queueMicrotask(() => {
              emitter.emit("error", new Error("simulated utility crash"));
              emitter.emit("exit", 1);
            });
            return;
          }
          queueMicrotask(() => {
            emitter.emit("message", {
              id: msg.id,
              result: { pluginId, method: msg.method, params: msg.params },
            });
          });
        },
        kill() {
          return true;
        },
      });
      handles.set(pluginId, handle);
      return handle;
    };

    const host = trackDispatcher(
      createPluginHostDispatcher({ utilityProcessFactory }),
    );
    const pluginA = makeManifest({
      id: "org.kveria.util-a",
      runtime: "js-utility",
      entryPoint: "dist/a.js",
      capabilities: ["vault:read"],
    });
    const pluginB = makeManifest({
      id: "org.kveria.util-b",
      runtime: "js-utility",
      entryPoint: "dist/b.js",
      capabilities: ["vault:read"],
    });

    host.registerPlugin(makeConfig(pluginA, dir));
    host.registerPlugin(makeConfig(pluginB, dir));
    await host.startPlugin(pluginA.id);
    await host.startPlugin(pluginB.id);

    expect(
      await host.invokePlugin(pluginA.id, {
        method: "ping",
        params: { ok: true },
      }),
    ).toEqual({
      pluginId: "org.kveria.util-a",
      method: "ping",
      params: { ok: true },
    });

    await expectPluginError(
      host.invokePlugin(pluginA.id, { method: "crash_emit" }),
      "RUNTIME_CRASHED",
    );
    expect(host.getPluginHealth(pluginA.id)).toBe("crashed");
    expect(host.getPluginHealth(pluginB.id)).toBe("running");

    // Plugin B still operates cleanly
    expect(
      await host.invokePlugin(pluginB.id, {
        method: "ping",
        params: { healthy: 1 },
      }),
    ).toEqual({
      pluginId: "org.kveria.util-b",
      method: "ping",
      params: { healthy: 1 },
    });

    // Restarting plugin A spawns a fresh utility process
    await host.restartPlugin(pluginA.id);
    expect(host.getPluginHealth(pluginA.id)).toBe("running");
  });

  test("runs real worker_threads isolation with timeout and uncaught crash recovery", async () => {
    const dir = createTempDir();
    writeJsWorker(dir);

    const host = trackDispatcher(createPluginHostDispatcher());
    const workerPlugin = makeManifest({
      id: "org.kveria.worker-real",
      runtime: "js-utility",
      entryPoint: "dist/worker.mjs",
      capabilities: ["vault:read"],
    });
    host.registerPlugin(makeConfig(workerPlugin, dir));
    await host.startPlugin(workerPlugin.id);

    const echoed = await host.invokePlugin<{
      readonly echo: string;
      readonly pluginId: string;
    }>(workerPlugin.id, {
      method: "echo",
      params: { text: "isolated-worker" },
    });
    expect(echoed.echo).toBe("isolated-worker");
    expect(echoed.pluginId).toBe("org.kveria.worker-real");

    await expectPluginError(
      host.invokePlugin(workerPlugin.id, { method: "slow", timeoutMs: 40 }),
      "RUNTIME_TIMEOUT",
    );

    await expectPluginError(
      host.invokePlugin(workerPlugin.id, { method: "uncaught" }),
      "RUNTIME_CRASHED",
    );
    expect(host.getPluginHealth(workerPlugin.id)).toBe("crashed");
  });
});

describe("RemoteRuntime Network Allowlist & Credential Broker", () => {
  test("validates hostname, wildcard, port, and IPv4 CIDR allowlists and blocks SSRF before fetchFor", async () => {
    const dir = createTempDir();
    let fetchCalls = 0;
    let lastCapturedKeyRef = "";
    let lastCapturedUrl = "";

    const host = trackDispatcher(createPluginHostDispatcher());
    const remoteManifest = makeManifest({
      id: "org.kveria.remote-llm",
      runtime: "remote",
      kind: "provider",
      entryPoint: "remote://openai",
      capabilities: ["network:outbound", "llm:complete"],
      networkAllow: [
        "api.example.com:8443",
        "*.llm.example.org",
        "10.24.0.0/16",
      ],
    });

    host.registerPlugin(
      makeConfig(remoteManifest, dir, {
        profileGrants: {
          "network:outbound": "allow",
          "llm:complete": "allow",
        },
        credentials: {
          keyRef: "secret:profile-default:openai",
          profileId: "default",
          headerName: "Authorization",
        },
        fetchFor: (creds, url, init) => {
          fetchCalls += 1;
          lastCapturedKeyRef = creds.keyRef;
          lastCapturedUrl = url;
          if (url.includes("/hang")) {
            return new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () => {
                reject(new Error("aborted"));
              });
            });
          }
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, url }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        },
      }),
    );

    await host.startPlugin(remoteManifest.id);

    // Allowed exact host + port
    const okExact = await host.invokePlugin<{
      readonly status: number;
      readonly ok: boolean;
      readonly body: string;
    }>(remoteManifest.id, {
      method: "request",
      requiredCapabilities: ["llm:complete"],
      params: { url: "https://api.example.com:8443/v1/chat" },
    });
    expect(okExact.status).toBe(200);
    expect(okExact.ok).toBe(true);
    expect(lastCapturedKeyRef).toBe("secret:profile-default:openai");
    expect(lastCapturedUrl).toBe("https://api.example.com:8443/v1/chat");

    // Allowed wildcard subdomain
    const okWildcard = await host.invokePlugin<{ readonly status: number }>(
      remoteManifest.id,
      {
        method: "request",
        params: { url: "https://eu-west.llm.example.org/embed" },
      },
    );
    expect(okWildcard.status).toBe(200);

    // Allowed IPv4 CIDR
    const okCidr = await host.invokePlugin<{ readonly status: number }>(
      remoteManifest.id,
      {
        method: "request",
        params: { url: "http://10.24.5.12:11434/api/tags" },
      },
    );
    expect(okCidr.status).toBe(200);
    expect(fetchCalls).toBe(3);

    // SSRF & allowlist rejections MUST block BEFORE fetchFor is invoked
    const blockedUrls = [
      "https://api.example.com/v1/chat", // port mismatch (443 != 8443)
      "https://llm.example.org/embed", // bare domain must not match *.llm.example.org
      "http://10.25.0.1/internal", // outside 10.24.0.0/16 CIDR
      "http://127.0.0.1:8080/admin", // loopback SSRF
      "http://169.254.169.254/latest/meta-data", // cloud metadata SSRF
      "http://[::1]:8080/", // IPv6 loopback SSRF
      "file:///etc/passwd", // forbidden scheme
      "https://user:pass@api.example.com:8443/v1/chat", // embedded userinfo
    ];

    for (const blockedUrl of blockedUrls) {
      await expectPluginError(
        host.invokePlugin(remoteManifest.id, {
          method: "request",
          params: { url: blockedUrl },
        }),
        "NETWORK_NOT_ALLOWED",
      );
    }
    expect(fetchCalls).toBe(3);

    // Remote timeout via AbortController
    await expectPluginError(
      host.invokePlugin(remoteManifest.id, {
        method: "request",
        params: { url: "https://api.example.com:8443/hang" },
        timeoutMs: 30,
      }),
      "RUNTIME_TIMEOUT",
    );
  });
});

describe("Review Regression Tests (Vault Scope, Races, Sidecar Framing, Allowlist, Idempotency)", () => {
  test("blocks request.vaultId override when activeVaultId is forbidden or mismatched, and blocks missing vaultId when allowedVaultIds is set", async () => {
    const dir = createTempDir();
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist/math.wasm"), ADD_AND_TRAP_WASM);

    const manifest = makeManifest({
      id: "org.kveria.vault-strict",
      runtime: "wasm",
      entryPoint: "dist/math.wasm",
      capabilities: ["vault:read"],
    });

    // Case 1: config.activeVaultId is forbidden; request.vaultId tries to override to an allowed vault
    const hostForbiddenActive = trackDispatcher(createPluginHostDispatcher());
    hostForbiddenActive.registerPlugin(
      makeConfig(manifest, dir, {
        allowedVaultIds: ["vault-allowed"],
        activeVaultId: "vault-forbidden",
      }),
    );
    const activeErr = await expectPluginError(
      hostForbiddenActive.invokePlugin(manifest.id, {
        method: "add",
        params: { args: [1, 2] },
        requiredCapabilities: ["vault:read"],
        vaultId: "vault-allowed",
      }),
      "CAPABILITY_DENIED",
    );
    expect(activeErr.blockingLayer).toBe("vaultScopeAllowed");
    expect(activeErr.reasonCode).toBe("VAULT_SCOPE_FORBIDDEN");

    // Case 2: config.activeVaultId is allowed, request.vaultId attempts to switch to a different vault
    const hostMismatch = trackDispatcher(createPluginHostDispatcher());
    hostMismatch.registerPlugin(
      makeConfig(manifest, dir, {
        allowedVaultIds: ["vault-a", "vault-b"],
        activeVaultId: "vault-a",
      }),
    );
    await hostMismatch.startPlugin(manifest.id);
    const mismatchErr = await expectPluginError(
      hostMismatch.invokePlugin(manifest.id, {
        method: "add",
        params: { args: [1, 2] },
        requiredCapabilities: ["vault:read"],
        vaultId: "vault-b",
      }),
      "CAPABILITY_DENIED",
    );
    expect(mismatchErr.blockingLayer).toBe("vaultScopeAllowed");

    // Case 3: allowedVaultIds is configured but neither activeVaultId nor request.vaultId is provided
    const hostMissingVault = trackDispatcher(createPluginHostDispatcher());
    hostMissingVault.registerPlugin(
      makeConfig(manifest, dir, {
        allowedVaultIds: ["vault-a"],
        activeVaultId: undefined,
      }),
    );
    const missingStartErr = await expectPluginError(
      hostMissingVault.startPlugin(manifest.id),
      "CAPABILITY_DENIED",
    );
    expect(missingStartErr.blockingLayer).toBe("vaultScopeAllowed");

    const missingInvokeErr = await expectPluginError(
      hostMissingVault.invokePlugin(manifest.id, {
        method: "add",
        params: { args: [1, 2] },
        requiredCapabilities: ["vault:read"],
      }),
      "CAPABILITY_DENIED",
    );
    expect(missingInvokeErr.blockingLayer).toBe("vaultScopeAllowed");
  });

  test("isolates oversized trailing partial stdout lines and malformed JSON-RPC lines in SidecarRuntime", async () => {
    const dir = createTempDir();
    const partialPath = join(dir, "bin/partial-sidecar.mjs");
    mkdirSync(join(dir, "bin"), { recursive: true });
    writeFileSync(
      partialPath,
      `#!/usr/bin/env node
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "oversized_partial") {
    // Emit > 128 bytes without a trailing newline
    process.stdout.write("x".repeat(256));
    return;
  }
  if (req.method === "malformed_then_valid") {
    process.stdout.write("{not-json\\n" + JSON.stringify({ jsonrpc: "2.0", id: req.id, result: "should-not-resolve" }) + "\\n");
    return;
  }
});
`,
      "utf8",
    );
    chmodSync(partialPath, 0o755);

    const manifest = makeManifest({
      id: "org.kveria.sidecar-framing",
      runtime: "sidecar",
      entryPoint: "bin/partial-sidecar.mjs",
      capabilities: ["process:spawn"],
    });

    const hostOversized = trackDispatcher(
      createPluginHostDispatcher({ maxSidecarLineBytes: 128 }),
    );
    hostOversized.registerPlugin(makeConfig(manifest, dir));
    await hostOversized.startPlugin(manifest.id);

    await expectPluginError(
      hostOversized.invokePlugin(manifest.id, {
        method: "oversized_partial",
        timeoutMs: 500,
      }),
      "RUNTIME_CRASHED",
    );
    expect(hostOversized.getPluginHealth(manifest.id)).toBe("crashed");

    const hostMalformed = trackDispatcher(createPluginHostDispatcher());
    hostMalformed.registerPlugin(makeConfig(manifest, dir));
    await hostMalformed.startPlugin(manifest.id);

    await expectPluginError(
      hostMalformed.invokePlugin(manifest.id, {
        method: "malformed_then_valid",
        timeoutMs: 500,
      }),
      "RUNTIME_CRASHED",
    );
    expect(hostMalformed.getPluginHealth(manifest.id)).toBe("crashed");
  });

  test("handles concurrent start() + dispose() race without leaking workers or sidecars", async () => {
    const dir = createTempDir();
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist/worker.js"), "// worker\n");
    writeExecutableSidecar(dir);

    let terminatedCount = 0;
    let releaseFactory!: () => void;
    const factoryGate = new Promise<void>((resolve) => {
      releaseFactory = resolve;
    });

    const delayedFactory: UtilityProcessFactory = async () => {
      await factoryGate;
      const emitter = new EventEmitter();
      return Object.assign(emitter, {
        postMessage() {},
        terminate() {
          terminatedCount += 1;
          return Promise.resolve(0);
        },
      });
    };

    const jsManifest = makeManifest({
      id: "org.kveria.race-js",
      runtime: "js-utility",
      entryPoint: "dist/worker.js",
      capabilities: ["vault:read"],
    });
    const jsRuntime = new JsUtilityRuntime({
      config: makeConfig(jsManifest, dir),
      utilityProcessFactory: delayedFactory,
    });

    const startPromise = jsRuntime.start();
    const disposePromise = jsRuntime.dispose();
    releaseFactory();

    await expectPluginError(startPromise, "PLUGIN_UNHEALTHY");
    await disposePromise;
    expect(terminatedCount).toBe(1);
    expect(jsRuntime.getHealth()).toBe("stopped");

    const sidecarManifest = makeManifest({
      id: "org.kveria.race-sidecar",
      runtime: "sidecar",
      entryPoint: "bin/sidecar.mjs",
      capabilities: ["process:spawn"],
    });
    const sidecarRuntime = new SidecarRuntime({
      config: makeConfig(sidecarManifest, dir),
    });

    const sidecarStart = sidecarRuntime.start();
    const sidecarDispose = sidecarRuntime.dispose();

    await expectPluginError(sidecarStart, "PLUGIN_UNHEALTHY");
    await sidecarDispose;
    expect(sidecarRuntime.getHealth()).toBe("stopped");
  });

  test("validates strict DNS/IPv4/SSRFs in assertUrlAllowedByNetworkAllow and sets redirect: error in RemoteRuntime", async () => {
    expect(() =>
      assertUrlAllowedByNetworkAllow("https://API.EXAMPLE.COM:8443/v1", [
        "api.example.com:8443",
      ]),
    ).not.toThrow();

    expect(
      assertUrlAllowedByNetworkAllow("https://API.EXAMPLE.COM:8443/v1", [
        "api.example.com:8443",
      ]).toString(),
    ).toBe("https://api.example.com:8443/v1");

    // Reject IPv4-mapped IPv6, octal loopback, trailing dot, and invalid wildcard rules
    expect(() =>
      assertUrlAllowedByNetworkAllow("http://[::ffff:127.0.0.1]/", [
        "127.0.0.1",
      ]),
    ).toThrow(PluginHostError);

    expect(() =>
      assertUrlAllowedByNetworkAllow("http://0177.0.0.1/", ["api.example.com"]),
    ).toThrow(PluginHostError);

    expect(() =>
      assertUrlAllowedByNetworkAllow("https://api.example.com./v1", [
        "api.example.com",
      ]),
    ).toThrow(PluginHostError);

    try {
      assertUrlAllowedByNetworkAllow("https://1.0.0.1/", ["*.0.0.1"]);
      throw new Error("Expected INVALID_PLUGIN_CONFIG");
    } catch (error) {
      expect(error).toBeInstanceOf(PluginHostError);
      expect((error as PluginHostError).code).toBe("INVALID_PLUGIN_CONFIG");
    }

    const dir = createTempDir();
    let observedRedirect: RequestInit["redirect"];
    let observedUrl = "";
    const host = trackDispatcher(createPluginHostDispatcher());
    const remoteManifest = makeManifest({
      id: "org.kveria.remote-redirect-check",
      runtime: "remote",
      kind: "provider",
      entryPoint: "remote://check",
      capabilities: ["network:outbound"],
      networkAllow: ["api.example.com:8443"],
    });
    host.registerPlugin(
      makeConfig(remoteManifest, dir, {
        credentials: { keyRef: "secret:ref", profileId: "default" },
        fetchFor: (_creds, url, init) => {
          observedUrl = url;
          observedRedirect = init?.redirect;
          return Promise.resolve(new Response("ok", { status: 200 }));
        },
      }),
    );
    await host.startPlugin(remoteManifest.id);
    await host.invokePlugin(remoteManifest.id, {
      method: "request",
      params: { url: "https://API.EXAMPLE.COM:8443/v1" },
    });
    expect(observedUrl).toBe("https://api.example.com:8443/v1");
    expect(observedRedirect).toBe("error");
  });

  test("rejects Promise cleanly on non-serializable BigInt params and supports idempotent unregister/disposeAll", async () => {
    const dir = createTempDir();
    writeExecutableSidecar(dir);
    writeJsWorker(dir);

    const host = trackDispatcher(createPluginHostDispatcher());
    const sidecarManifest = makeManifest({
      id: "org.kveria.bigint-sidecar",
      runtime: "sidecar",
      entryPoint: "bin/sidecar.mjs",
      capabilities: ["process:spawn"],
    });
    const jsManifest = makeManifest({
      id: "org.kveria.timeout-js",
      runtime: "js-utility",
      entryPoint: "dist/worker.mjs",
      capabilities: ["vault:read"],
    });

    host.registerPlugin(makeConfig(sidecarManifest, dir));
    host.registerPlugin(makeConfig(jsManifest, dir));
    await host.startPlugin(sidecarManifest.id);
    await host.startPlugin(jsManifest.id);

    // BigInt in JSON-RPC params must reject the returned Promise rather than throw synchronously
    const bigIntCall = host.invokePlugin(sidecarManifest.id, {
      method: "ping",
      params: { value: 42n },
    });
    expect(bigIntCall).toBeInstanceOf(Promise);
    let bigIntError: unknown;
    try {
      await bigIntCall;
    } catch (error) {
      bigIntError = error;
    }
    expect(bigIntError).toBeInstanceOf(Error);

    // Invalid timeoutMs must reject cleanly
    const invalidTimeoutCall = host.invokePlugin(jsManifest.id, {
      method: "echo",
      timeoutMs: -5,
    });
    expect(invalidTimeoutCall).toBeInstanceOf(Promise);
    await expectPluginError(invalidTimeoutCall, "INVALID_PLUGIN_CONFIG");

    // Idempotent unregisterPlugin and disposeAll
    await host.unregisterPlugin(jsManifest.id);
    await host.unregisterPlugin(jsManifest.id);
    await host.unregisterPlugin("org.kveria.never-registered");
    await host.disposeAll();
    await host.disposeAll();
    await host.unregisterPlugin(sidecarManifest.id);
  });
});
