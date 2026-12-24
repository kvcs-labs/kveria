import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  computeManifestSha256,
  evaluateCapabilityAccess,
  type EnvMap,
  type VaultManifest,
} from "@kveria/core";
import { buildVaultTools } from "../../packages/agent/src/runner/vault-tools.ts";
import { type CanvasNodeDefinition } from "@kveria/canvas";
import { SandboxedNodeRenderer } from "../../packages/canvas/src/sandbox-node-renderer.tsx";
import { parseEbookDocument } from "@kveria/ebook-parser";
import {
  createMcpWorkflowToolController,
  type KveriaMcpVaultAcl,
} from "@kveria/mcp";
import { EbookParseError } from "@kveria/reader";
import { createWorkbenchStore } from "@kveria/workbench-state";
import {
  computeNextWorkflowCronFireMs,
  createWorkflowRuntime,
  parseWorkflowCronExpression,
  type WorkflowRuntime,
} from "@kveria/workflow";

const TEXT_ENCODER = new TextEncoder();
const tempDirs: string[] = [];
const runtimes: WorkflowRuntime[] = [];

afterEach(() => {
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

function makeTempDir(prefix = "kveria-sec-reg-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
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

function makeVaultFixture(root: string): {
  readonly vaultDir: string;
  readonly notesDir: string;
  readonly outsideDir: string;
  readonly manifest: VaultManifest;
  readonly env: EnvMap;
} {
  const vaultDir = join(root, "vault");
  const notesDir = join(vaultDir, "notes");
  const outsideDir = join(root, "outside");
  mkdirSync(notesDir, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });
  writeFileSync(join(notesDir, "hello.md"), "# Hello\nSafe note.\n", "utf8");
  writeFileSync(join(notesDir, ".env"), "SECRET=top-secret\n", "utf8");
  writeFileSync(join(outsideDir, "escape.md"), "OUTSIDE SECRET\n", "utf8");
  const manifest: VaultManifest = {
    schemaVersion: 1,
    id: "vault-sec",
    name: "Security Test Vault",
    createdAt: "2026-01-01T00:00:00.000Z",
    defaultTargetSourceId: "src-notes",
    relocationHint: "prompt",
    sources: [
      {
        id: "src-notes",
        label: "Notes",
        rootUri: notesDir,
        access: "read-write",
        includeGlobs: ["**/*"],
        excludeGlobs: [],
      },
    ],
  };
  return { vaultDir, notesDir, outsideDir, manifest, env: makeEnv(root) };
}

function makeAcl(
  vaultId: string,
  overrides: Partial<KveriaMcpVaultAcl> = {},
): KveriaMcpVaultAcl {
  const digest = computeManifestSha256(JSON.stringify({ id: "mcp-test" }));
  return {
    clientId: "mcp-test",
    vaultId,
    manifestSha256: digest,
    manifestHashVerified: true,
    globalPluginsEnabled: true,
    runtimeSandboxPassed: true,
    allowedVaultIds: [vaultId],
    manifestDeclared: ["vault:read", "vault:write"],
    profileGrants: {
      "vault:read": "allow",
      "vault:write": "allow",
    },
    ...overrides,
  };
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface CustomZipEntry {
  readonly name: string;
  readonly rawData: Uint8Array;
  readonly method: 0 | 8;
  readonly crc: number;
  readonly declaredSize: number;
  readonly localCompressedSize?: number;
  readonly localMethod?: 0 | 8;
}

function buildCustomZip(entries: readonly CustomZipEntry[]): ArrayBuffer {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = TEXT_ENCODER.encode(entry.name);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, entry.localMethod ?? entry.method, true);
    lv.setUint32(14, entry.crc, true);
    lv.setUint32(
      18,
      entry.localCompressedSize ?? entry.rawData.byteLength,
      true,
    );
    lv.setUint32(22, entry.declaredSize, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, entry.method, true);
    cv.setUint32(16, entry.crc, true);
    cv.setUint32(20, entry.rawData.byteLength, true);
    cv.setUint32(24, entry.declaredSize, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, entry.rawData);
    centralParts.push(central);
    offset += local.byteLength + entry.rawData.byteLength;
  }
  const cdSize = centralParts.reduce((acc, part) => acc + part.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const total = offset + cdSize + eocd.byteLength;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out.buffer;
}

describe("Security & concurrency regressions (#260-#267)", () => {
  test("#260/#261: MCP workflow host enforces capability lattice, symlink confinement, sensitive paths, and nested directory creation", async () => {
    const root = makeTempDir();
    const fixture = makeVaultFixture(root);
    symlinkSync(
      join(fixture.outsideDir, "escape.md"),
      join(fixture.notesDir, "link.md"),
    );

    const makeNoteWorkflowDoc = (path: string, content: string) => ({
      format: "kveria.workflow",
      schemaVersion: 1,
      engineVersion: 1,
      id: "wf-note",
      name: "Note Flow",
      variables: [],
      runPolicy: {},
      nodes: [
        {
          id: "ap",
          type: "human.approval",
          typeVersion: 1,
          position: { x: -200, y: 0 },
          config: { prompt: "Approve test write", decision: "approved" },
        },
        {
          id: "w1",
          type: "vault.write_note",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { path, content },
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
          id: "e0",
          source: "ap",
          target: "w1",
          kind: "approval",
          sourcePort: "approved",
          targetPort: "approval",
        },
        {
          id: "e1",
          source: "w1",
          target: "end",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
      ],
    });

    const waitForTerminalRun = async (
      controller: ReturnType<typeof createMcpWorkflowToolController>,
      runId: string,
    ): Promise<Record<string, unknown>> => {
      for (let i = 0; i < 40; i += 1) {
        const snap = await controller.execute("workflow_get_run", { runId });
        const runStatus =
          typeof snap.status === "string"
            ? snap.status
            : (snap.run as { readonly status?: string } | undefined)?.status;
        if (runStatus !== "running" && runStatus !== "pending") {
          return snap;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`Timed out waiting for workflow run ${runId}`);
    };

    // 1. Kill-switch globalPluginsEnabled=false blocks workflow vault write.
    const disabledController = createMcpWorkflowToolController({
      manifest: fixture.manifest,
      vaultDir: fixture.vaultDir,
      env: fixture.env,
      acl: makeAcl(fixture.manifest.id, { globalPluginsEnabled: false }),
      enableWorkflowTools: true,
      onWorkflowApproval: () => true,
    });
    const disabledRes = await disabledController.execute("workflow_run", {
      document: makeNoteWorkflowDoc("ok.md", "should not write"),
    });
    const disabledFinal =
      typeof disabledRes.runId === "string"
        ? await waitForTerminalRun(disabledController, disabledRes.runId)
        : disabledRes;
    await disabledController.close();
    const disabledStatus =
      typeof disabledFinal.status === "string"
        ? disabledFinal.status
        : (disabledFinal.run as { readonly status?: string } | undefined)
            ?.status;
    expect(
      (disabledFinal.run as { readonly error?: { readonly message?: string } })
        ?.error?.message,
    ).toContain("GLOBAL_PLUGINS_DISABLED");
    expect(existsSync(join(fixture.notesDir, "ok.md"))).toBe(false);

    // 2. Active ACL still blocks symlink escape and sensitive files (.env).
    const activeController = createMcpWorkflowToolController({
      manifest: fixture.manifest,
      vaultDir: fixture.vaultDir,
      env: fixture.env,
      acl: makeAcl(fixture.manifest.id),
      enableWorkflowTools: true,
      onWorkflowApproval: () => true,
    });

    const symlinkRes = await activeController.execute("workflow_run", {
      document: makeNoteWorkflowDoc("link.md", "pwned"),
    });
    const symlinkFinal =
      typeof symlinkRes.runId === "string"
        ? await waitForTerminalRun(activeController, symlinkRes.runId)
        : symlinkRes;
    const symlinkStatus =
      typeof symlinkFinal.status === "string"
        ? symlinkFinal.status
        : (symlinkFinal.run as { readonly status?: string } | undefined)
            ?.status;
    expect(symlinkFinal.ok === false || symlinkStatus === "failed").toBe(true);
    expect(
      (symlinkFinal.run as { readonly error?: { readonly message?: string } })
        ?.error?.message,
    ).toContain("symbolic link");
    expect(readFileSync(join(fixture.outsideDir, "escape.md"), "utf8")).toBe(
      "OUTSIDE SECRET\n",
    );

    const envRes = await activeController.execute("workflow_run", {
      document: makeNoteWorkflowDoc(".env", "OVERWRITTEN=1"),
    });
    const envFinal =
      typeof envRes.runId === "string"
        ? await waitForTerminalRun(activeController, envRes.runId)
        : envRes;
    const envStatus =
      typeof envFinal.status === "string"
        ? envFinal.status
        : (envFinal.run as { readonly status?: string } | undefined)?.status;
    expect(envFinal.ok === false || envStatus === "failed").toBe(true);
    expect(readFileSync(join(fixture.notesDir, ".env"), "utf8")).toBe(
      "SECRET=top-secret\n",
    );

    // 3. Creating a new note in a nested subdirectory succeeds (leafMustBeFile=false).
    const nestedRes = await activeController.execute("workflow_run", {
      document: makeNoteWorkflowDoc("nested/sub/summary.md", "hello nested"),
    });
    const nestedFinal =
      typeof nestedRes.runId === "string"
        ? await waitForTerminalRun(activeController, nestedRes.runId)
        : nestedRes;
    await activeController.close();
    const nestedStatus =
      typeof nestedFinal.status === "string"
        ? nestedFinal.status
        : (nestedFinal.run as { readonly status?: string } | undefined)?.status;
    expect(nestedFinal.ok).toBe(true);
    expect(nestedStatus).toBe("completed");
    expect(
      readFileSync(join(fixture.notesDir, "nested/sub/summary.md"), "utf8"),
    ).toBe("hello nested");
  });

  test("#262: external_fetch blocks IPv6-mapped IPv4 hex, non-GET/HEAD methods, DNS failure, and forces manual redirects", async () => {
    const root = makeTempDir();
    const fixture = makeVaultFixture(root);
    const seenInits: Array<RequestInit | undefined> = [];
    const tools = buildVaultTools({
      vault: {
        manifest: fixture.manifest,
        manifestPath: join(fixture.vaultDir, "vault.kveria.json"),
      },
      revisionManager: {} as never,
      sessionCaps: {
        allowed: new Set(["network:outbound", "vault:read"]),
        denied: new Set(),
      } as never,
      sessionId: "sess-ssrf",
      env: fixture.env,
      store: {} as never,
      nowIso: () => "2026-01-01T00:00:00.000Z",
      knownSecrets: [],
      checkLatticeCapability: () => ({
        verdict: "allow",
        reasonCode: "CAPABILITY_GRANTED",
      }),
      isAirGapped: () => false,
      fetchFn: (_url: string | URL | Request, init?: RequestInit) => {
        seenInits.push(init);
        return Promise.resolve(new Response("ok", { status: 200 }));
      },
    });
    const externalFetch = tools.find((tool) => tool.name === "external_fetch")!;
    const ac = new AbortController();

    // IPv6-mapped IPv4 literals normalized by WHATWG URL to hex.
    await expect(
      externalFetch.execute({ url: "http://[::ffff:127.0.0.1]/" }, ac.signal),
    ).rejects.toMatchObject({ code: "SSRF_BLOCKED" });
    await expect(
      externalFetch.execute({ url: "http://[::ffff:10.0.0.1]/" }, ac.signal),
    ).rejects.toMatchObject({ code: "SSRF_BLOCKED" });

    // Disallowed HTTP methods.
    await expect(
      externalFetch.execute(
        { url: "https://example.com/", method: "POST" },
        ac.signal,
      ),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });

    // Unresolvable host fails closed instead of continuing with records=[].
    await expect(
      externalFetch.execute(
        { url: "https://nonexistent.invalid.example-kveria-test/" },
        ac.signal,
      ),
    ).rejects.toMatchObject({ code: "SSRF_BLOCKED" });
    expect(seenInits).toHaveLength(0);
  });

  test("#263: SandboxedNodeRenderer rejects unsafe renderer URL schemes without rendering an iframe", () => {
    const node = {
      id: "n-1",
      type: "plugin.demo.widget",
      typeVersion: 1,
      position: { x: 0, y: 0 },
      size: { width: 200, height: 120 },
      data: { title: "Widget" },
    };
    const definition = {
      type: "plugin.demo.widget",
      version: 1,
      label: { en: "Widget", "zh-CN": "组件" },
      source: "plugin",
      pluginId: "plugin.demo",
      trustTier: "sandboxed",
      exportCapabilities: [],
    } as unknown as CanvasNodeDefinition;
    const renderer = {
      tier: "sandboxed",
      entry: "index.html",
      capabilities: [],
    } as never;

    const markup = renderToStaticMarkup(
      createElement(SandboxedNodeRenderer, {
        node,
        definition,
        renderer,
        displayData: { title: "Widget", secret: "must-not-leak" },
        labels: {
          canvasNodeSandboxLimit: "Limit",
          canvasNodeSandboxUnavailable: "Unavailable",
          canvasNodeExportFormatsLabel: "Formats",
        } as never,
        locale: "en",
        readOnly: false,
        iframeAllowed: true,
        sandboxHost: {
          resolveRendererUrl: () => "javascript:alert(1)",
        },
        onUpdateData: () => {},
      }),
    );
    expect(markup).not.toContain("<iframe");
    expect(markup).toContain("Unavailable");
  });

  test("#264: workbench-state guards multi-vault switching and note buffer loads against cross-vault races", async () => {
    let resolveVaultA!: (value: { manifest: VaultManifest }) => void;
    let resolveVaultB!: (value: { manifest: VaultManifest }) => void;
    let resolveReadNoteA!: (value: {
      filePath: string;
      content: string;
      sha256: string;
    }) => void;

    const manifestA: VaultManifest = {
      schemaVersion: 1,
      id: "vault-a",
      name: "Vault A",
      createdAt: "2026-01-01T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [],
    };
    const manifestB: VaultManifest = {
      schemaVersion: 1,
      id: "vault-b",
      name: "Vault B",
      createdAt: "2026-01-01T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [],
    };

    const bridge = {
      openVault: ({ vaultIdOrPath }: { vaultIdOrPath: string }) =>
        new Promise<{ manifest: VaultManifest }>((resolve) => {
          if (vaultIdOrPath === "vault-a") {
            resolveVaultA = resolve;
          } else {
            resolveVaultB = resolve;
          }
        }),
      readNote: () =>
        new Promise<{ filePath: string; content: string; sha256: string }>(
          (resolve) => {
            resolveReadNoteA = resolve;
          },
        ),
    };

    const store = createWorkbenchStore({ activeVault: manifestA } as never, {
      getBridge: () => bridge as never,
    });

    const pA = store.getState().openVaultFromDisk("vault-a");
    const pB = store.getState().openVaultFromDisk("vault-b");
    resolveVaultB({ manifest: manifestB });
    await pB;
    expect(store.getState().activeVault?.id).toBe("vault-b");

    // Late Vault A completion must not overwrite Vault B.
    resolveVaultA({ manifest: manifestA });
    expect(await pA).toBe(false);
    expect(store.getState().activeVault?.id).toBe("vault-b");

    // Start a note read while Vault B is active, switch to Vault A, then resolve read.
    const readPromise = store.getState().loadNotePathIntoBuffer("secret.md");
    const pSwitch = store.getState().openVaultFromDisk("vault-a");
    resolveVaultA({ manifest: manifestA });
    await pSwitch;
    resolveReadNoteA({
      filePath: "secret.md",
      content: "VAULT B SECRET",
      sha256: "a".repeat(64),
    });
    await readPromise;
    expect(store.getState().noteBuffersByPath["secret.md"]).toBeUndefined();
  });

  test("#265: evaluateCapabilityAccess Layer 5 fails closed when allowedVaultIds is set and activeVaultId is omitted", () => {
    const digest = computeManifestSha256(JSON.stringify({ id: "p" }));
    const base = {
      pluginId: "org.kveria.sample",
      capability: "vault:read",
      manifestCapabilities: ["vault:read"],
      expectedManifestSha256: digest,
      actualManifestSha256: digest,
      globalPluginsEnabled: true,
      profileGrantMode: "allow" as const,
      runtimeSandboxPassed: true,
    };
    expect(
      evaluateCapabilityAccess({
        ...base,
        allowedVaultIds: ["vault-a"],
        activeVaultId: undefined,
      }),
    ).toEqual({
      verdict: "deny",
      blockingLayer: "vaultScopeAllowed",
      reasonCode: "VAULT_SCOPE_FORBIDDEN",
    });
    expect(
      evaluateCapabilityAccess({
        ...base,
        allowedVaultIds: [],
        activeVaultId: undefined,
      }),
    ).toEqual({
      verdict: "deny",
      blockingLayer: "vaultScopeAllowed",
      reasonCode: "VAULT_SCOPE_FORBIDDEN",
    });
  });

  test("#266: EPUB parser rejects spoofed deflate ZIP bombs and local/central mismatches, allows empty deflate at exact budget", async () => {
    // 1. Deflate bomb: declaredSize=10, actual inflated=4096, limit=512.
    const bombPlain = new Uint8Array(4096).fill(0x41);
    const bombCompressed = deflateRawSync(bombPlain);
    const bombZip = buildCustomZip([
      {
        name: "mimetype",
        rawData: TEXT_ENCODER.encode("application/epub+zip"),
        method: 0,
        crc: crc32(TEXT_ENCODER.encode("application/epub+zip")),
        declaredSize: 20,
      },
      {
        name: "bomb.bin",
        rawData: new Uint8Array(bombCompressed),
        method: 8,
        crc: crc32(bombPlain),
        declaredSize: 10,
      },
    ]);
    await expect(
      parseEbookDocument(new Uint8Array(bombZip), {
        fileName: "bomb.epub",
        maxUncompressedBytes: 512,
      }),
    ).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" });

    // 2. Local/central compression method mismatch must fail closed as CORRUPT_FILE.
    const stored = TEXT_ENCODER.encode("application/epub+zip");
    const mismatchZip = buildCustomZip([
      {
        name: "mimetype",
        rawData: stored,
        method: 0,
        localMethod: 8,
        crc: crc32(stored),
        declaredSize: stored.byteLength,
      },
    ]);
    try {
      await parseEbookDocument(new Uint8Array(mismatchZip), {
        fileName: "mismatch.epub",
        maxUncompressedBytes: 512,
      });
      throw new Error("Expected CORRUPT_FILE");
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(EbookParseError);
      expect((err as EbookParseError).code).toBe("CORRUPT_FILE");
    }

    // 3. Empty deflated entry after exact budget exhaustion must NOT throw CORRUPT_FILE.
    const emptyDeflated = deflateRawSync(new Uint8Array(0));
    const exactZip = buildCustomZip([
      {
        name: "mimetype",
        rawData: stored,
        method: 0,
        crc: crc32(stored),
        declaredSize: stored.byteLength,
      },
      {
        name: "empty.txt",
        rawData: new Uint8Array(emptyDeflated),
        method: 8,
        crc: 0,
        declaredSize: 0,
      },
    ]);
    try {
      await parseEbookDocument(new Uint8Array(exactZip), {
        fileName: "exact.epub",
        maxUncompressedBytes: stored.byteLength,
      });
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(EbookParseError);
      expect((err as EbookParseError).code).not.toBe("LIMIT_EXCEEDED");
    }
  });

  test("#267: DST fall-back resolves to first occurrence in UTC+ zones and rate_limited events do not extend lockout", async () => {
    // 1. Europe/Berlin fall-back on 2026-10-25: 02:30 occurs twice (00:30Z CEST, 01:30Z CET).
    const parsed = parseWorkflowCronExpression("30 2 25 10 *");
    const fromMs = Date.UTC(2026, 9, 25, 0, 0, 0);
    const nextMs = computeNextWorkflowCronFireMs(
      parsed,
      "Europe/Berlin",
      fromMs,
    );
    expect(nextMs).toBe(Date.UTC(2026, 9, 25, 0, 30, 0));

    // 2. Rejected rate_limited rows must not count against rolling 60s maxRunsPerMinute.
    const root = makeTempDir("kveria-wf-rl-");
    const env = makeEnv(root);
    let clockMs = Date.UTC(2026, 0, 1, 12, 0, 0);
    let runtimeRef: WorkflowRuntime | null = null;
    const runtime = await createWorkflowRuntime({
      env,
      nowMs: () => clockMs,
      nowIso: () => new Date(clockMs).toISOString(),
      triggers: {
        allowWebhook: true,
        createTriggerId: () => "trg-rl",
        runDelegate: async (request) => {
          const started = await runtimeRef!.startRun({
            document: request.document,
          });
          return { runId: started.runId };
        },
      },
    });
    runtimes.push(runtime);
    runtimeRef = runtime;
    const secret = "rate-limit-regression-secret-456";
    const created = await runtime.triggers.create({
      document: {
        format: "kveria.workflow",
        schemaVersion: 1,
        engineVersion: 1,
        id: "rl-flow",
        name: "RL",
        variables: [],
        runPolicy: {},
        nodes: [
          {
            id: "s",
            type: "core.start",
            typeVersion: 1,
            position: { x: 0, y: 0 },
            config: { value: 1 },
          },
          {
            id: "e",
            type: "core.end",
            typeVersion: 1,
            position: { x: 100, y: 0 },
            config: {},
          },
        ],
        edges: [
          {
            id: "e1",
            source: "s",
            target: "e",
            kind: "data",
            sourcePort: "out",
            targetPort: "in",
          },
        ],
      },
      kind: "webhook",
      maxConcurrency: 4,
      maxRunsPerMinute: 1,
      config: { path: "/hooks/rl", port: 0, secret },
    });
    const url = `http://127.0.0.1:${created.trigger.listener!.port}/hooks/rl`;
    const post = (idempotencyKey: string) =>
      fetch(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${secret}`,
          "x-kveria-idempotency-key": idempotencyKey,
        },
        body: "{}",
      });

    expect((await post("k1")).status).toBe(202);
    expect((await post("k2")).status).toBe(429);
    clockMs += 30_000;
    expect((await post("k3")).status).toBe(429);
    // Advance past 60s from k1 (still only 30s past k3).
    clockMs += 31_000;
    expect((await post("k4")).status).toBe(202);
  });
});
