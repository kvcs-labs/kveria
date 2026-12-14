import { afterEach, describe, expect, test } from "bun:test";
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
import {
  computeManifestSha256,
  scrubSubprocessEnv,
  type EnvMap,
} from "@kveria/core";
import {
  createBuiltInAgentCommandCatalog,
  createDefaultCommandCatalog,
  type CoreCommandContext,
  type McpCommandResult,
} from "@kveria/agent";
import {
  createMcpClientManager,
  KveriaMcpError,
  resolveMcpExecutableOnPath,
  type McpClientCapabilityPolicy,
} from "@kveria/mcp";
import { openHarnessDatabase } from "@kveria/storage";
import { McpServer } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.js";
import { InMemoryTransport } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js";
import { z } from "../../packages/mcp/node_modules/zod/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-mcp-client-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function expectMcpRejectsCode(
  promise: Promise<unknown>,
  expectedCode: string,
): Promise<KveriaMcpError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(KveriaMcpError);
    expect((error as KveriaMcpError).code).toBe(expectedCode as never);
    return error as KveriaMcpError;
  }
  throw new Error(`Expected promise to reject with code ${expectedCode}`);
}

function createEchoMcpServer(name = "echo-server", toolCount = 2): McpServer {
  const server = new McpServer({ name, version: "1.0.0" });
  for (let i = 1; i <= toolCount; i += 1) {
    const toolName = i === 1 ? "echo" : `tool_${i}`;
    server.registerTool(
      toolName,
      {
        description: `Echo tool ${i}`,
        inputSchema: {
          text: z.string().optional(),
        },
      },
      (args) => ({
        content: [
          {
            type: "text",
            text: `${name}:${toolName}:${typeof args.text === "string" ? args.text : "ok"}`,
          },
        ],
        structuredContent: {
          server: name,
          tool: toolName,
          text: typeof args.text === "string" ? args.text : "ok",
        },
      }),
    );
  }
  return server;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Capability-Gated MCP Client Manager & /mcp Command (KVR-0043)", () => {
  test("attaches custom/InMemoryTransport servers, discovers tools, invokes tools, and detaches cleanly", async () => {
    const serverA = createEchoMcpServer("alpha-mcp", 2);
    const [clientTransportA, serverTransportA] =
      InMemoryTransport.createLinkedPair();
    await serverA.connect(serverTransportA);

    const serverB = createEchoMcpServer("beta-mcp", 1);
    const [clientTransportB, serverTransportB] =
      InMemoryTransport.createLinkedPair();
    await serverB.connect(serverTransportB);

    const manager = createMcpClientManager({
      policy: {
        globalPluginsEnabled: true,
        profileGrants: { "mcp:client": "allow" },
        activeVaultId: "vault-1",
        allowedVaultIds: ["vault-1"],
      },
      nowIso: () => "2026-12-14T14:00:00.000Z",
    });

    const infoA = await manager.attach({
      id: "alpha",
      displayName: "Alpha MCP",
      transport: {
        type: "custom",
        transport: clientTransportA,
        label: "mem://alpha",
      },
    });
    expect(infoA.id).toBe("alpha");
    expect(infoA.status).toBe("connected");
    expect(infoA.tools.map((t) => t.name)).toEqual(["echo", "tool_2"]);
    expect(infoA.tools.map((t) => t.qualifiedName)).toEqual([
      "mcp__alpha__echo",
      "mcp__alpha__tool_2",
    ]);

    await manager.attach({
      id: "beta",
      transport: {
        type: "custom",
        transport: clientTransportB,
        label: "mem://beta",
      },
    });

    // Duplicate ID rejected unless replace: true.
    await expectMcpRejectsCode(
      manager.attach({
        id: "alpha",
        transport: { type: "custom", transport: clientTransportA },
      }),
      "SERVER_ALREADY_ATTACHED",
    );

    const allTools = await manager.listTools({ refresh: true });
    expect(allTools.map((t) => t.qualifiedName)).toEqual([
      "mcp__alpha__echo",
      "mcp__alpha__tool_2",
      "mcp__beta__echo",
    ]);

    const callRes = await manager.callTool("alpha", "echo", { text: "hello" });
    expect(callRes.isError).toBe(false);
    expect(callRes.structuredContent).toEqual({
      server: "alpha-mcp",
      tool: "echo",
      text: "hello",
    });

    const status = manager.getStatus();
    expect(status.attachedCount).toBe(2);
    expect(status.totalToolCount).toBe(3);

    const detached = await manager.detach("alpha");
    expect(detached).toEqual({
      id: "alpha",
      detached: true,
      removedToolCount: 2,
    });
    expect(manager.listServers().map((s) => s.id)).toEqual(["beta"]);

    await manager.detachAll();
    expect(manager.listServers()).toEqual([]);
  });

  test("enforces all 6 capability lattice layers and approval prompt callback", async () => {
    const server = createEchoMcpServer("gated-mcp", 1);
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);

    // 1. Default fail-closed manager denies attach at Layer 3/4.
    const failClosed = createMcpClientManager();
    await expectMcpRejectsCode(
      failClosed.attach({
        id: "gated",
        transport: { type: "custom", transport: clientTransport },
      }),
      "CAPABILITY_DENIED",
    );

    // 2. Layer 1 (manifestDeclared missing capability) and Layer 2 (hash mismatch).
    const basePolicy: McpClientCapabilityPolicy = {
      globalPluginsEnabled: true,
      profileGrants: { "mcp:client": "allow" },
      activeVaultId: "vault-main",
      allowedVaultIds: ["vault-main"],
      runtimeSandboxPassed: true,
    };
    const manager = createMcpClientManager({ policy: basePolicy });
    const digest = computeManifestSha256("gated");

    await expectMcpRejectsCode(
      manager.attach({
        id: "gated",
        manifestCapabilities: [],
        transport: { type: "custom", transport: clientTransport },
      }),
      "CAPABILITY_DENIED",
    );

    await expectMcpRejectsCode(
      manager.attach({
        id: "gated",
        expectedManifestSha256: digest,
        actualManifestSha256: "0".repeat(64),
        transport: { type: "custom", transport: clientTransport },
      }),
      "CAPABILITY_DENIED",
    );

    // 3. Layer 5 (vault scope forbidden) & Layer 6 (sandbox failed).
    await expectMcpRejectsCode(
      manager.attach({
        id: "gated",
        allowedVaultIds: ["other-vault"],
        transport: { type: "custom", transport: clientTransport },
      }),
      "CAPABILITY_DENIED",
    );

    manager.setPolicy({ ...basePolicy, runtimeSandboxPassed: false });
    await expectMcpRejectsCode(
      manager.attach({
        id: "gated",
        transport: { type: "custom", transport: clientTransport },
      }),
      "CAPABILITY_DENIED",
    );

    // 4. Layer 4 "prompt" requires approval callback and respects decline vs approve.
    manager.setPolicy({
      ...basePolicy,
      profileGrants: { "mcp:client": "prompt" },
    });
    await expectMcpRejectsCode(
      manager.attach({
        id: "gated",
        transport: { type: "custom", transport: clientTransport },
      }),
      "CAPABILITY_PROMPT_REQUIRED",
    );

    let promptedServer = "";
    manager.setPolicy({
      ...basePolicy,
      profileGrants: { "mcp:client": "prompt" },
      onApproveCapability: (req) => {
        promptedServer = req.serverId;
        return true;
      },
    });
    const attached = await manager.attach({
      id: "gated",
      transport: { type: "custom", transport: clientTransport },
    });
    expect(promptedServer).toBe("gated");
    expect(attached.status).toBe("connected");
    await manager.detachAll();
  });

  test("validates stdio commands/args, binary allowlists, PATH resolution, and secret env scrubbing", async () => {
    const dir = makeTempDir();
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    const fakeMcpBin = join(binDir, "trusted-mcp");
    writeFileSync(fakeMcpBin, "#!/bin/sh\nexit 0\n", "utf8");
    chmodSync(fakeMcpBin, 0o755);

    const otherBin = join(binDir, "unlisted-mcp");
    writeFileSync(otherBin, "#!/bin/sh\nexit 0\n", "utf8");
    chmodSync(otherBin, 0o755);

    const env: EnvMap = {
      PATH: binDir,
      HOME: dir,
      KVERIA_CONFIG_PATH: join(dir, "cfg"),
      XDG_DATA_HOME: join(dir, "data"),
      OPENAI_API_KEY: "sk-secret-do-not-leak",
      GITHUB_TOKEN: "ghp_should_be_scrubbed_unless_allowed",
      AWS_SECRET_ACCESS_KEY: "aws-secret-never-leak",
      ALLOWED_CUSTOM_TOKEN: "tok-explicitly-allowed",
      SAFE_LOCALE: "C.UTF-8",
    };

    expect(resolveMcpExecutableOnPath("trusted-mcp", env)).toBe(fakeMcpBin);
    expect(resolveMcpExecutableOnPath("missing-bin", env)).toBeUndefined();
    expect(
      resolveMcpExecutableOnPath("trusted-mcp;rm -rf /", env),
    ).toBeUndefined();

    // Scrubbing strips all secrets by default, permitting only explicitly allowlisted keys.
    const scrubbedDefault = scrubSubprocessEnv(env);
    expect(scrubbedDefault.OPENAI_API_KEY).toBeUndefined();
    expect(scrubbedDefault.GITHUB_TOKEN).toBeUndefined();
    expect(scrubbedDefault.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(scrubbedDefault.ALLOWED_CUSTOM_TOKEN).toBeUndefined();
    expect(scrubbedDefault.PATH).toBe(binDir);
    expect(scrubbedDefault.KVERIA_CONFIG_PATH).toBe(join(dir, "cfg"));
    expect(scrubbedDefault.XDG_DATA_HOME).toBe(join(dir, "data"));

    const scrubbedAllowlisted = scrubSubprocessEnv(env, {
      allowedEnvKeys: ["ALLOWED_CUSTOM_TOKEN", "SAFE_LOCALE"],
    });
    expect(scrubbedAllowlisted.ALLOWED_CUSTOM_TOKEN).toBe(
      "tok-explicitly-allowed",
    );
    expect(scrubbedAllowlisted.SAFE_LOCALE).toBe("C.UTF-8");
    expect(scrubbedAllowlisted.OPENAI_API_KEY).toBeUndefined();

    let capturedCmd: string | undefined;
    let capturedArgs: readonly string[] | undefined;
    let capturedEnv: Record<string, string> | undefined;

    const manager = createMcpClientManager({
      env,
      policy: {
        globalPluginsEnabled: true,
        profileGrants: { "process:spawn": "allow" },
        allowedBinaries: ["trusted-mcp"],
      },
      transportFactory: async (_cfg, ctx) => {
        capturedCmd = ctx.resolvedCommand;
        capturedArgs = ctx.args;
        capturedEnv = ctx.scrubbedEnv;
        const server = createEchoMcpServer("stdio-mock", 1);
        const [clientT, serverT] = InMemoryTransport.createLinkedPair();
        await server.connect(serverT);
        return clientT;
      },
    });

    // Reject shell metacharacters and disallowed runners.
    for (const badCmd of [
      "trusted-mcp;whoami",
      "trusted-mcp && id",
      "$(id)",
      "npx",
      "bunx",
      "uvx",
      "pipx",
    ]) {
      await expectMcpRejectsCode(
        manager.attach({
          id: "bad-cmd",
          transport: { type: "stdio", command: badCmd },
        }),
        "INVALID_COMMAND",
      );
    }

    await expectMcpRejectsCode(
      manager.attach({
        id: "bad-arg",
        transport: {
          type: "stdio",
          command: "trusted-mcp",
          args: ["--flag", "`uname`"],
        },
      }),
      "INVALID_COMMAND",
    );

    // Reject binary outside allowedBinaries.
    await expectMcpRejectsCode(
      manager.attach({
        id: "unlisted",
        transport: { type: "stdio", command: "unlisted-mcp" },
      }),
      "BINARY_NOT_ALLOWED",
    );

    // Valid allowlisted binary resolves safely and scrubs env.
    const info = await manager.attach({
      id: "trusted",
      transport: {
        type: "stdio",
        command: "trusted-mcp",
        args: ["--read-only"],
        allowedEnvKeys: ["ALLOWED_CUSTOM_TOKEN"],
      },
    });

    expect(info.resolvedCommand).toBe(fakeMcpBin);
    expect(capturedCmd).toBe(fakeMcpBin);
    expect(capturedArgs).toEqual(["--read-only"]);
    expect(capturedEnv?.OPENAI_API_KEY).toBeUndefined();
    expect(capturedEnv?.GITHUB_TOKEN).toBeUndefined();
    expect(capturedEnv?.ALLOWED_CUSTOM_TOKEN).toBe("tok-explicitly-allowed");
    expect(info.scrubbedEnvKeys).toContain("ALLOWED_CUSTOM_TOKEN");
    expect(info.scrubbedEnvKeys).not.toContain("OPENAI_API_KEY");

    await manager.detachAll();
  });

  test("enforces remote URL validation, domain allowlists, and Air-Gapped blocking", async () => {
    let seenUrl: string | undefined;
    const manager = createMcpClientManager({
      policy: {
        globalPluginsEnabled: true,
        profileGrants: { "network:outbound": "allow" },
        allowedDomains: [
          "mcp.example.com",
          "*.internal.local:8443",
          "127.0.0.1",
        ],
        airGappedIntranetOnly: false,
      },
      transportFactory: async (_cfg, ctx) => {
        seenUrl = ctx.validatedUrl?.toString();
        const server = createEchoMcpServer("remote-mock", 1);
        const [clientT, serverT] = InMemoryTransport.createLinkedPair();
        await server.connect(serverT);
        return clientT;
      },
    });

    // Reject unsafe schemes and embedded credentials.
    await expectMcpRejectsCode(
      manager.attach({
        id: "bad-scheme",
        transport: { type: "remote", url: "file:///etc/passwd" },
      }),
      "INVALID_ARGUMENT",
    );

    await expectMcpRejectsCode(
      manager.attach({
        id: "userinfo",
        transport: {
          type: "remote",
          url: "https://user:pass@mcp.example.com/mcp",
        },
      }),
      "INVALID_ARGUMENT",
    );

    // Reject unlisted domain.
    await expectMcpRejectsCode(
      manager.attach({
        id: "evil",
        transport: { type: "remote", url: "https://evil.example.org/mcp" },
      }),
      "DOMAIN_NOT_ALLOWED",
    );

    // Allow listed domain & wildcard subdomain + port.
    const okRemote = await manager.attach({
      id: "docs-remote",
      transport: {
        type: "remote",
        url: "https://kb.internal.local:8443/sse",
        protocol: "sse",
      },
    });
    expect(okRemote.status).toBe("connected");
    expect(seenUrl).toBe("https://kb.internal.local:8443/sse");

    // Air-Gapped mode blocks non-loopback domains while allowing loopback.
    manager.setPolicy({
      globalPluginsEnabled: true,
      profileGrants: { "network:outbound": "allow" },
      allowedDomains: ["mcp.example.com", "127.0.0.1"],
      airGappedIntranetOnly: true,
    });

    await expectMcpRejectsCode(
      manager.attach({
        id: "cloud-blocked",
        transport: { type: "remote", url: "https://mcp.example.com/mcp" },
      }),
      "AIR_GAPPED_BLOCKED",
    );

    const localLoopback = await manager.attach({
      id: "local-http",
      transport: { type: "remote", url: "http://127.0.0.1:9090/mcp" },
    });
    expect(localLoopback.status).toBe("connected");
    await manager.detachAll();
  });

  test("executes schema-validated /mcp list|attach|detach|tools|status via CommandCatalog", async () => {
    const dir = makeTempDir();
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    const mcpBin = join(binDir, "docs-mcp");
    writeFileSync(mcpBin, "#!/bin/sh\nexit 0\n", "utf8");
    chmodSync(mcpBin, 0o755);

    const db = await openHarnessDatabase({ filename: ":memory:" });
    try {
      const manager = createMcpClientManager({
        env: { PATH: binDir, HOME: dir },
        policy: {
          globalPluginsEnabled: true,
          profileGrants: {
            "process:spawn": "allow",
            "network:outbound": "allow",
          },
          allowedBinaries: ["docs-mcp"],
          allowedDomains: ["127.0.0.1"],
        },
        transportFactory: async (cfg) => {
          const server = createEchoMcpServer(cfg.id, 2);
          const [clientT, serverT] = InMemoryTransport.createLinkedPair();
          await server.connect(serverT);
          return clientT;
        },
      });

      // Default core catalog preserves core-only list; Built-in catalog includes /mcp and /skills.
      expect(createDefaultCommandCatalog().has("mcp")).toBe(false);
      const catalog = createBuiltInAgentCommandCatalog();
      expect(catalog.has("mcp", "chat")).toBe(true);
      expect(catalog.has("mcp", "palette")).toBe(true);
      expect(catalog.has("mcp", "cli")).toBe(true);

      const context: CoreCommandContext = {
        harnessDatabase: db,
        vaultId: "vault-test",
        mcpClientManager: manager,
      };

      // Reject conflicting stdio + remote arguments before handler executes.
      const conflicting = await catalog.execute(
        "/mcp attach bad --command docs-mcp --url https://127.0.0.1/mcp",
        context,
        "chat",
      );
      expect(conflicting.ok).toBe(false);
      if (!conflicting.ok) {
        expect(conflicting.errors[0]?.code).toBe("CONFLICTING_ARGUMENTS");
      }

      // Attach stdio server via slash command.
      const attachedRes = await catalog.execute(
        '/mcp attach docs --command docs-mcp --arg "--read-only" --allow-env CUSTOM_VAR',
        context,
        "chat",
      );
      expect(attachedRes.ok).toBe(true);
      if (attachedRes.ok) {
        const res = attachedRes.result as McpCommandResult;
        expect(res.action).toBe("attach");
        expect(res.server?.id).toBe("docs");
        expect(res.server?.tools.length).toBe(2);
      }

      // List servers.
      const listRes = await catalog.execute("/mcp list", context, "cli");
      expect(listRes.ok).toBe(true);
      if (listRes.ok) {
        const res = listRes.result as McpCommandResult;
        expect(res.servers?.map((s) => s.id)).toEqual(["docs"]);
      }

      // List discovered tools.
      const toolsRes = await catalog.execute(
        "/mcp tools docs --refresh",
        context,
        "palette",
      );
      expect(toolsRes.ok).toBe(true);
      if (toolsRes.ok) {
        const res = toolsRes.result as McpCommandResult;
        expect(res.tools?.map((t) => t.qualifiedName)).toEqual([
          "mcp__docs__echo",
          "mcp__docs__tool_2",
        ]);
      }

      // Status inspection.
      const statusRes = await catalog.execute("/mcp status", context, "cli");
      expect(statusRes.ok).toBe(true);
      if (statusRes.ok) {
        const res = statusRes.result as McpCommandResult;
        expect(res.status?.attachedCount).toBe(1);
        expect(res.status?.totalToolCount).toBe(2);
      }

      // Detach server.
      const detachRes = await catalog.execute(
        "/mcp detach docs",
        context,
        "chat",
      );
      expect(detachRes.ok).toBe(true);
      if (detachRes.ok) {
        const res = detachRes.result as McpCommandResult;
        expect(res.detachedId).toBe("docs");
        expect(res.removedToolCount).toBe(2);
      }
      expect(manager.listServers()).toEqual([]);
    } finally {
      db.close();
    }
  });

  test("spawns real StdioClientTransport subprocess with scrubbed env and invokes discovered tool", async () => {
    const dir = makeTempDir();
    const serverScript = join(dir, "stdio-echo-mcp.ts");
    const sdkServerEntry = join(
      process.cwd(),
      "packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.js",
    );
    const sdkStdioEntry = join(
      process.cwd(),
      "packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/server/stdio.js",
    );
    const zodEntry = join(
      process.cwd(),
      "packages/mcp/node_modules/zod/index.js",
    );

    writeFileSync(
      serverScript,
      `import { McpServer } from ${JSON.stringify(sdkServerEntry)};
import { StdioServerTransport } from ${JSON.stringify(sdkStdioEntry)};
import { z } from ${JSON.stringify(zodEntry)};

const server = new McpServer({ name: "live-stdio-echo", version: "1.0.0" });
server.registerTool(
  "inspect_env",
  {
    description: "Inspect scrubbed env keys inside stdio child",
    inputSchema: { key: z.string() },
  },
  (args) => ({
    content: [
      {
        type: "text",
        text: process.env[args.key] ?? "<missing>",
      },
    ],
    structuredContent: {
      hasOpenAiKey: process.env.OPENAI_API_KEY !== undefined,
      allowedToken: process.env.ALLOWED_MCP_TOKEN ?? null,
    },
  }),
);
await server.connect(new StdioServerTransport());
`,
      "utf8",
    );

    const manager = createMcpClientManager({
      env: {
        PATH: process.env.PATH ?? "",
        HOME: dir,
        OPENAI_API_KEY: "sk-must-be-scrubbed",
        ALLOWED_MCP_TOKEN: "allowlisted-value",
      },
      policy: {
        globalPluginsEnabled: true,
        profileGrants: { "process:spawn": "allow" },
        allowedBinaries: [process.execPath],
        allowedEnvKeys: ["ALLOWED_MCP_TOKEN"],
      },
    });

    try {
      const info = await manager.attach({
        id: "live-stdio",
        transport: {
          type: "stdio",
          command: process.execPath,
          args: ["run", serverScript],
          cwd: dir,
        },
      });

      expect(info.status).toBe("connected");
      expect(info.tools.map((t) => t.name)).toEqual(["inspect_env"]);

      const result = await manager.callTool("live-stdio", "inspect_env", {
        key: "OPENAI_API_KEY",
      });
      expect(result.isError).toBe(false);
      expect(result.structuredContent).toEqual({
        hasOpenAiKey: false,
        allowedToken: "allowlisted-value",
      });
    } finally {
      await manager.detachAll();
    }
  });

  test("rejects symlinked disallowed runners via realpathSync and re-verifies allowedBinaries on callTool after setPolicy narrowing", async () => {
    const dir = makeTempDir();
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });

    const realRunner = join(binDir, "npx");
    writeFileSync(realRunner, "#!/bin/sh\nexit 0\n", "utf8");
    chmodSync(realRunner, 0o755);

    const symlinkAlias = join(binDir, "safe-looking-mcp");
    symlinkSync(realRunner, symlinkAlias);

    const trustedBin = join(binDir, "trusted-mcp");
    writeFileSync(trustedBin, "#!/bin/sh\nexit 0\n", "utf8");
    chmodSync(trustedBin, 0o755);

    const manager = createMcpClientManager({
      env: { PATH: binDir, HOME: dir },
      policy: {
        globalPluginsEnabled: true,
        profileGrants: { "process:spawn": "allow" },
        allowedBinaries: ["safe-looking-mcp", "trusted-mcp"],
      },
      transportFactory: async () => {
        const server = createEchoMcpServer("stdio-policy-check", 1);
        const [clientT, serverT] = InMemoryTransport.createLinkedPair();
        await server.connect(serverT);
        return clientT;
      },
    });

    try {
      await expectMcpRejectsCode(
        manager.attach({
          id: "symlinked-runner",
          transport: { type: "stdio", command: "safe-looking-mcp" },
        }),
        "INVALID_COMMAND",
      );

      await manager.attach({
        id: "trusted-stdio",
        transport: { type: "stdio", command: "trusted-mcp" },
      });

      const okRes = await manager.callTool("trusted-stdio", "echo", {
        text: "before",
      });
      expect(okRes.isError).toBe(false);

      // Narrow allowedBinaries after attach; subsequent callTool must fail closed.
      manager.setPolicy({
        globalPluginsEnabled: true,
        profileGrants: { "process:spawn": "allow" },
        allowedBinaries: [],
      });

      await expectMcpRejectsCode(
        manager.callTool("trusted-stdio", "echo", { text: "after" }),
        "BINARY_NOT_ALLOWED",
      );
    } finally {
      await manager.detachAll();
    }
  });
});
