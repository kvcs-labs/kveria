import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  computeManifestSha256,
  type CapabilityAccessRequest,
} from "@kveria/core";
import {
  AcpClientError,
  BUILTIN_ACP_REGISTRY,
  KveriaAcpClient,
  buildKveriaLocalMcpServerConfig,
  createBuiltInAgentRuntime,
  createKveriaAcpClient,
  mergeAcpRegistries,
  probeLocalAcpAdapters,
  wrapAcpClientRuntime,
  wrapBuiltInAgentRuntime,
  type AcpClientEvent,
  type AcpPermissionContext,
  type AcpRegistryEntry,
  type InteractiveAgentRuntime,
} from "@kveria/agent";
import {
  AGENT_METHODS,
  CLIENT_METHODS,
  PROTOCOL_VERSION,
  agent,
  ndJsonStream,
  type AgentApp,
  type NewSessionRequest,
  type Stream,
} from "../../packages/agent/node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createPairedNdJsonStreams(): {
  readonly clientStream: Stream;
  readonly agentStream: Stream;
} {
  const clientToAgent = new TransformStream<Uint8Array, Uint8Array>();
  const agentToClient = new TransformStream<Uint8Array, Uint8Array>();
  return {
    clientStream: ndJsonStream(clientToAgent.writable, agentToClient.readable),
    agentStream: ndJsonStream(agentToClient.writable, clientToAgent.readable),
  };
}

async function expectAcpErrorCode(
  promise: Promise<unknown>,
  expectedCode: AcpClientError["code"],
): Promise<AcpClientError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(AcpClientError);
    const acpError = error as AcpClientError;
    expect(acpError.code).toBe(expectedCode);
    return acpError;
  }
  throw new Error(
    `Expected promise to reject with AcpClientError(${expectedCode})`,
  );
}

function createAllowedCapabilityRequest(
  overrides: Partial<CapabilityAccessRequest> = {},
): CapabilityAccessRequest {
  const manifestHash = computeManifestSha256("kveria-acp-test-manifest");
  return {
    pluginId: "acp-host-test",
    capability: "process:spawn",
    manifestCapabilities: ["process:spawn"],
    expectedManifestSha256: manifestHash,
    actualManifestSha256: manifestHash,
    globalPluginsEnabled: true,
    profileGrantMode: "allow",
    allowedVaultIds: ["vault-main"],
    activeVaultId: "vault-main",
    runtimeSandboxPassed: true,
    ...overrides,
  };
}

function createMockAcpAgent(
  options: {
    readonly agentName?: string;
    readonly onNewSession?: (params: NewSessionRequest) => void;
    readonly onCancel?: (sessionId: string) => void;
    readonly onPrompt?: (params: {
      readonly sessionId: string;
      readonly sendUpdate: (
        update: Parameters<AgentApp["onRequest"]> extends never
          ? never
          : unknown,
      ) => Promise<void>;
    }) => Promise<void>;
  } = {},
): {
  readonly app: AgentApp;
  readonly capturedNewSessions: NewSessionRequest[];
  readonly cancelledSessions: string[];
  readonly receivedPrompts: string[];
} {
  const capturedNewSessions: NewSessionRequest[] = [];
  const cancelledSessions: string[] = [];
  const receivedPrompts: string[] = [];
  let sessionSeq = 0;

  const app = agent({ name: options.agentName ?? "mock-acp-agent" });

  app.onRequest(AGENT_METHODS.initialize, (ctx) => ({
    protocolVersion: Math.min(ctx.params.protocolVersion, PROTOCOL_VERSION),
    agentCapabilities: {
      promptCapabilities: {
        image: false,
      },
    },
    agentInfo: {
      name: options.agentName ?? "mock-acp-agent",
      title: "Mock ACP Agent",
      version: "1.0.0",
    },
  }));

  app.onRequest(AGENT_METHODS.session_new, (ctx) => {
    capturedNewSessions.push(ctx.params);
    options.onNewSession?.(ctx.params);
    sessionSeq += 1;
    return {
      sessionId: `acp-session-${sessionSeq}`,
    };
  });

  app.onNotification(AGENT_METHODS.session_cancel, (ctx) => {
    cancelledSessions.push(ctx.params.sessionId);
    options.onCancel?.(ctx.params.sessionId);
  });

  app.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
    const promptText = ctx.params.prompt
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("");
    receivedPrompts.push(promptText);

    await ctx.client.notify(CLIENT_METHODS.session_update, {
      sessionId: ctx.params.sessionId,
      update: {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "Searching Vault via Local MCP. " },
      },
    });
    await ctx.client.notify(CLIENT_METHODS.session_update, {
      sessionId: ctx.params.sessionId,
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "tc-1",
        title: "Query KVCS closure",
        name: "mcp__kveria-local-mcp__kvcs_query_closure",
        kind: "search",
        status: "in_progress",
      },
    });
    await ctx.client.notify(CLIENT_METHODS.session_update, {
      sessionId: ctx.params.sessionId,
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "tc-1",
        status: "completed",
      },
    });
    await ctx.client.notify(CLIENT_METHODS.session_update, {
      sessionId: ctx.params.sessionId,
      update: {
        sessionUpdate: "plan",
        entries: [
          {
            content: "Synthesize grounded evidence",
            priority: "high",
            status: "completed",
          },
        ],
      },
    });
    await ctx.client.notify(CLIENT_METHODS.session_update, {
      sessionId: ctx.params.sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Grounded answer: " },
      },
    });
    await ctx.client.notify(CLIENT_METHODS.session_update, {
      sessionId: ctx.params.sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "K-5 verified." },
      },
    });
    await ctx.client.notify(CLIENT_METHODS.session_update, {
      sessionId: ctx.params.sessionId,
      update: {
        sessionUpdate: "usage_update",
        used: 128,
        size: 128_000,
      },
    });

    return { stopReason: "end_turn" };
  });

  return { app, capturedNewSessions, cancelledSessions, receivedPrompts };
}

describe("ACP Registry, Probing, and Local MCP Injection", () => {
  test("built-in ACP registry covers all official adapters and merges intranet overrides deterministically", () => {
    const ids = BUILTIN_ACP_REGISTRY.map((entry) => entry.id);
    expect(ids).toEqual([
      "cursor",
      "claude-code",
      "codex",
      "gemini-cli",
      "qwen-code",
      "kimi-code",
      "opencode",
      "github-copilot-cli",
      "cline",
      "kilo",
      "goose",
      "kiro",
      "junie",
      "mistral-vibe",
      "qoder",
      "devin",
      "factory-droid",
      "auggie",
      "grok-build",
    ]);

    const cursorEntry = BUILTIN_ACP_REGISTRY.find((e) => e.id === "cursor");
    expect(cursorEntry?.command).toBe("cursor-agent");
    expect(cursorEntry?.args).toEqual(["acp"]);
    expect(cursorEntry?.deployment).toBe("cloud-subscription");
    expect(cursorEntry?.authMode).toBe("external-subscription");

    const claudeEntry = BUILTIN_ACP_REGISTRY.find(
      (e) => e.id === "claude-code",
    );
    expect(claudeEntry?.command).toBe("claude-agent-acp");
    expect(claudeEntry?.alternateCommands).toEqual(["claude-code-acp"]);

    const opencodeEntry = BUILTIN_ACP_REGISTRY.find((e) => e.id === "opencode");
    expect(opencodeEntry?.deployment).toBe("local-only");
    expect(opencodeEntry?.authMode).toBe("local-or-subscription");

    const copilotEntry = BUILTIN_ACP_REGISTRY.find(
      (e) => e.id === "github-copilot-cli",
    );
    expect(copilotEntry?.command).toBe("copilot");
    expect(copilotEntry?.args).toEqual(["--acp"]);
    expect(copilotEntry?.deployment).toBe("cloud-subscription");
    expect(copilotEntry?.authMode).toBe("external-subscription");

    const droidEntry = BUILTIN_ACP_REGISTRY.find(
      (e) => e.id === "factory-droid",
    );
    expect(droidEntry?.command).toBe("droid");
    expect(droidEntry?.args).toEqual(["exec", "--output-format", "acp-daemon"]);

    const grokEntry = BUILTIN_ACP_REGISTRY.find((e) => e.id === "grok-build");
    expect(grokEntry?.command).toBe("grok");
    expect(grokEntry?.args).toEqual(["agent", "stdio"]);

    const merged = mergeAcpRegistries(BUILTIN_ACP_REGISTRY, [
      {
        id: "opencode",
        displayName: "OpenCode Intranet",
        command: "/opt/bin/opencode",
        args: ["acp", "--intranet"],
        deployment: "intranet-only",
        authMode: "intranet-token",
      },
      {
        id: "corp-acp",
        displayName: "Corp ACP",
        command: "corp-acp-cli",
        args: ["--stdio"],
        deployment: "intranet-only",
        authMode: "intranet-token",
      },
    ]);

    expect(merged).toHaveLength(BUILTIN_ACP_REGISTRY.length + 1);
    expect(merged.find((e) => e.id === "opencode")?.displayName).toBe(
      "OpenCode Intranet",
    );
    expect(merged.find((e) => e.id === "corp-acp")?.deployment).toBe(
      "intranet-only",
    );
  });

  test("mergeAcpRegistries rejects unsafe IDs, duplicate custom IDs, and shell metacharacters", () => {
    expect(() =>
      mergeAcpRegistries(BUILTIN_ACP_REGISTRY, [
        {
          id: "../bad-id",
          displayName: "Bad",
          command: "good-cmd",
          args: [],
          deployment: "local-only",
          authMode: "none",
        },
      ]),
    ).toThrow(AcpClientError);

    expect(() =>
      mergeAcpRegistries(BUILTIN_ACP_REGISTRY, [
        {
          id: "evil-cmd",
          displayName: "Evil",
          command: "agent; rm -rf /",
          args: [],
          deployment: "local-only",
          authMode: "none",
        },
      ]),
    ).toThrow(AcpClientError);

    expect(() =>
      mergeAcpRegistries(BUILTIN_ACP_REGISTRY, [
        {
          id: "evil-arg",
          displayName: "Evil Arg",
          command: "agent",
          args: ["$(whoami)"],
          deployment: "local-only",
          authMode: "none",
        },
      ]),
    ).toThrow(AcpClientError);

    expect(() =>
      mergeAcpRegistries(BUILTIN_ACP_REGISTRY, [
        {
          id: "dup-custom",
          displayName: "One",
          command: "cmd1",
          args: [],
          deployment: "local-only",
          authMode: "none",
        },
        {
          id: "dup-custom",
          displayName: "Two",
          command: "cmd2",
          args: [],
          deployment: "local-only",
          authMode: "none",
        },
      ]),
    ).toThrow(AcpClientError);
  });

  test("probeLocalAcpAdapters walks PATH safely with X_OK, checks alternateCommands, and marks air-gap blocks", () => {
    const binDir = makeTempDir("kveria-acp-bin-");
    const claudeAltPath = join(binDir, "claude-code-acp");
    const opencodePath = join(binDir, "opencode");
    const nonExecPath = join(binDir, "cursor-agent");

    writeFileSync(claudeAltPath, "#!/bin/sh\nexit 0\n", "utf8");
    chmodSync(claudeAltPath, 0o755);
    writeFileSync(opencodePath, "#!/bin/sh\nexit 0\n", "utf8");
    chmodSync(opencodePath, 0o755);
    writeFileSync(nonExecPath, "#!/bin/sh\nexit 0\n", "utf8");
    chmodSync(nonExecPath, 0o644);

    const probes = probeLocalAcpAdapters({
      entries: BUILTIN_ACP_REGISTRY,
      env: { PATH: binDir },
      airGappedIntranetOnly: true,
    });

    const cursorProbe = probes.find((p) => p.entry.id === "cursor");
    expect(cursorProbe?.installed).toBe(false);
    expect(cursorProbe?.blockedByAirGap).toBe(true);
    expect(cursorProbe?.availableForUse).toBe(false);

    const claudeProbe = probes.find((p) => p.entry.id === "claude-code");
    expect(claudeProbe?.installed).toBe(true);
    expect(claudeProbe?.resolvedCommand).toBe("claude-code-acp");
    expect(claudeProbe?.resolvedPath).toBe(claudeAltPath);
    expect(claudeProbe?.blockedByAirGap).toBe(true);
    expect(claudeProbe?.availableForUse).toBe(false);

    const opencodeProbe = probes.find((p) => p.entry.id === "opencode");
    expect(opencodeProbe?.installed).toBe(true);
    expect(opencodeProbe?.resolvedCommand).toBe("opencode");
    expect(opencodeProbe?.blockedByAirGap).toBe(false);
    expect(opencodeProbe?.availableForUse).toBe(true);

    const customResolverProbes = probeLocalAcpAdapters({
      entries: BUILTIN_ACP_REGISTRY,
      airGappedIntranetOnly: false,
      commandResolver: (cmd) =>
        cmd === "codex-acp" ? "/usr/local/bin/codex-acp" : undefined,
    });
    const codexProbe = customResolverProbes.find((p) => p.entry.id === "codex");
    expect(codexProbe?.installed).toBe(true);
    expect(codexProbe?.availableForUse).toBe(true);
  });

  test("buildKveriaLocalMcpServerConfig builds scoped args, scrubs secrets, and forbids npx/bunx", () => {
    const config = buildKveriaLocalMcpServerConfig({
      vaultId: "research_vault-1",
      kveriaCommand: "/usr/local/bin/kveria",
      maxRevealOrdinal: 42,
      asOf: "2026-12-09",
      allowedSourceRefIds: ["src-notes", "src-papers", "src-notes"],
      env: {
        KVERIA_CONFIG_PATH: "/home/user/.config/kveria",
        KVERIA_VAULT_PATH: "/home/user/.config/kveria/vaults",
        XDG_DATA_HOME: "/home/user/.local/share",
        PATH: "/usr/bin",
        HOME: "/home/user",
        LANG: "en_US.UTF-8",
        OPENAI_API_KEY: "sk-openai-secret",
        ANTHROPIC_API_KEY: "sk-ant-secret",
        CUSTOM_AUTH_TOKEN: "tok-secret",
        SAFE_CUSTOM_FLAG: "enabled",
      },
      allowedEnvKeys: ["SAFE_CUSTOM_FLAG", "OPENAI_API_KEY"],
    });

    expect(config.name).toBe("kveria-local-mcp");
    expect(config.command).toBe("/usr/local/bin/kveria");
    expect(config.args).toEqual([
      "mcp",
      "serve",
      "--vault",
      "research_vault-1",
      "--read-only",
      "--horizon",
      "42",
      "--as-of",
      "2026-12-09",
      "--source-id",
      "src-notes",
      "--source-id",
      "src-papers",
    ]);

    const envNames = config.env.map((v) => v.name);
    expect(envNames).toContain("KVERIA_VAULT_PATH");
    expect(envNames).toContain("XDG_DATA_HOME");
    expect(envNames).toContain("SAFE_CUSTOM_FLAG");
    expect(envNames).not.toContain("OPENAI_API_KEY");
    expect(envNames).not.toContain("ANTHROPIC_API_KEY");
    expect(envNames).not.toContain("CUSTOM_AUTH_TOKEN");

    expect(() =>
      buildKveriaLocalMcpServerConfig({
        vaultId: "valid-vault",
        kveriaCommand: "npx",
      }),
    ).toThrow(AcpClientError);

    expect(() =>
      buildKveriaLocalMcpServerConfig({
        vaultId: "valid-vault",
        kveriaCommand: "bunx",
      }),
    ).toThrow(AcpClientError);

    expect(() =>
      buildKveriaLocalMcpServerConfig({
        vaultId: "BAD_VAULT",
      }),
    ).toThrow(AcpClientError);

    expect(() =>
      buildKveriaLocalMcpServerConfig({
        vaultId: "valid-vault",
        asOf: "2026-02-30",
      }),
    ).toThrow(AcpClientError);
  });
});

describe("KveriaAcpClient JSON-RPC 2.0 Protocol & Security", () => {
  test("completes real initialize, Local MCP injection in session/new, streaming session/update, and honest quotaSummary", async () => {
    const { clientStream, agentStream } = createPairedNdJsonStreams();
    const mock = createMockAcpAgent();
    const agentConn = mock.app.connect(agentStream);

    const events: AcpClientEvent[] = [];
    const cloudAdapter = BUILTIN_ACP_REGISTRY.find((e) => e.id === "codex")!;
    const acpClient = createKveriaAcpClient({
      adapter: cloudAdapter,
      airGappedIntranetOnly: false,
      capabilityRequest: createAllowedCapabilityRequest(),
      stream: clientStream,
      onEvent: (event) => events.push(event),
    });

    try {
      const initResult = await acpClient.connect();
      expect(initResult.protocolVersion).toBe(PROTOCOL_VERSION);
      expect(initResult.agentInfo?.name).toBe("mock-acp-agent");
      expect(acpClient.getState()).toBe("connected");

      const session = await acpClient.startSession({
        cwd: "/tmp/vault-workspace",
        mcpInjection: {
          vaultId: "vault-main",
          readOnly: true,
          maxRevealOrdinal: 15,
          asOf: "2026-12-09",
          allowedSourceRefIds: ["src-docs"],
          env: {
            KVERIA_VAULT_PATH: "/tmp/vaults",
            OPENAI_API_KEY: "sk-must-not-leak",
          },
        },
      });

      expect(session.sessionId).toBe("acp-session-1");
      expect(session.injectedMcpServerName).toBe("kveria-local-mcp");
      expect(mock.capturedNewSessions).toHaveLength(1);
      const injected = mock.capturedNewSessions[0]!.mcpServers[0]!;
      expect(injected.name).toBe("kveria-local-mcp");
      if ("command" in injected) {
        expect(injected.args).toEqual([
          "mcp",
          "serve",
          "--vault",
          "vault-main",
          "--read-only",
          "--horizon",
          "15",
          "--as-of",
          "2026-12-09",
          "--source-id",
          "src-docs",
        ]);
        expect(
          injected.env.some((entry) => entry.name === "OPENAI_API_KEY"),
        ).toBe(false);
        expect(
          injected.env.some((entry) => entry.name === "KVERIA_VAULT_PATH"),
        ).toBe(true);
      }

      const turn = await acpClient.sendPrompt({
        promptText: "Summarize KVCS invariants",
      });

      expect(turn.stopReason).toBe("end_turn");
      expect(turn.assistantText).toBe("Grounded answer: K-5 verified.");
      expect(turn.thoughtText).toBe("Searching Vault via Local MCP. ");
      expect(turn.toolCalls).toEqual([
        {
          toolCallId: "tc-1",
          title: "Query KVCS closure",
          name: "mcp__kveria-local-mcp__kvcs_query_closure",
          kind: "search",
          status: "completed",
        },
      ]);
      expect(turn.plans).toHaveLength(1);
      expect(turn.quotaSummary.mode).toBe("subscription-quota");
      expect(turn.quotaSummary.displayBadge).toContain("Subscription Quota");
      expect(turn.quotaSummary.displayBadge).not.toContain("$");
      expect(turn.quotaSummary.agentReportedUsedTokens).toBe(128);
      expect(turn.quotaSummary.agentReportedContextSize).toBe(128_000);
      expect(events.some((e) => e.type === "connected")).toBe(true);
      expect(events.some((e) => e.type === "session-started")).toBe(true);
      expect(events.some((e) => e.type === "session-update")).toBe(true);
    } finally {
      await acpClient.dispose();
      agentConn.close();
    }
  });

  test("enforces 6-layer capability lattice for process:spawn", async () => {
    const localAdapter = BUILTIN_ACP_REGISTRY.find((e) => e.id === "opencode")!;

    const deniedClient = createKveriaAcpClient({
      adapter: localAdapter,
      airGappedIntranetOnly: false,
      capabilityRequest: createAllowedCapabilityRequest({
        manifestCapabilities: ["vault:read"],
      }),
      stream: createPairedNdJsonStreams().clientStream,
    });

    await expectAcpErrorCode(deniedClient.connect(), "CAPABILITY_DENIED");

    const promptRequiredClient = createKveriaAcpClient({
      adapter: localAdapter,
      airGappedIntranetOnly: false,
      capabilityRequest: createAllowedCapabilityRequest({
        profileGrantMode: "prompt",
      }),
      stream: createPairedNdJsonStreams().clientStream,
    });

    await expectAcpErrorCode(
      promptRequiredClient.connect(),
      "CAPABILITY_PROMPT_REQUIRED",
    );

    const { clientStream, agentStream } = createPairedNdJsonStreams();
    const mock = createMockAcpAgent();
    const agentConn = mock.app.connect(agentStream);
    const approvedClient = createKveriaAcpClient({
      adapter: localAdapter,
      airGappedIntranetOnly: false,
      capabilityRequest: createAllowedCapabilityRequest({
        profileGrantMode: "prompt",
      }),
      capabilityApprovalHandler: () => true,
      stream: clientStream,
    });

    try {
      const init = await approvedClient.connect();
      expect(init.protocolVersion).toBe(PROTOCOL_VERSION);
    } finally {
      await approvedClient.dispose();
      agentConn.close();
    }
  });

  test("enforces Air-Gapped Lockout at connect, mid-turn via setAirGappedMode(true), while allowing local/intranet", async () => {
    const cloudAdapter = BUILTIN_ACP_REGISTRY.find((e) => e.id === "cursor")!;
    const blockedClient = createKveriaAcpClient({
      adapter: cloudAdapter,
      airGappedIntranetOnly: true,
      capabilityRequest: createAllowedCapabilityRequest(),
      stream: createPairedNdJsonStreams().clientStream,
    });

    await expectAcpErrorCode(
      blockedClient.connect(),
      "AIR_GAPPED_CLOUD_BLOCKED",
    );

    // Live mid-turn lockout on cloud adapter
    const { clientStream, agentStream } = createPairedNdJsonStreams();
    const cancelledSessions: string[] = [];
    const liveApp = agent({ name: "slow-cloud-agent" });
    liveApp.onRequest(AGENT_METHODS.initialize, () => ({
      protocolVersion: PROTOCOL_VERSION,
    }));
    liveApp.onRequest(AGENT_METHODS.session_new, () => ({
      sessionId: "cloud-sess-1",
    }));
    liveApp.onNotification(AGENT_METHODS.session_cancel, (ctx) => {
      cancelledSessions.push(ctx.params.sessionId);
    });

    let promptStartedResolve: (() => void) | undefined;
    const promptStarted = new Promise<void>((resolve) => {
      promptStartedResolve = resolve;
    });
    let finishPrompt: (() => void) | undefined;
    liveApp.onRequest(AGENT_METHODS.session_prompt, async () => {
      promptStartedResolve?.();
      await new Promise<void>((resolve) => {
        finishPrompt = resolve;
      });
      return { stopReason: "cancelled" };
    });

    const agentConn = liveApp.connect(agentStream);
    const events: AcpClientEvent[] = [];
    const liveCloudClient = createKveriaAcpClient({
      adapter: cloudAdapter,
      airGappedIntranetOnly: false,
      capabilityRequest: createAllowedCapabilityRequest(),
      stream: clientStream,
      onEvent: (e) => events.push(e),
    });

    try {
      await liveCloudClient.connect();
      await liveCloudClient.startSession({
        cwd: "/tmp/vault",
        mcpInjection: { vaultId: "vault-main" },
      });

      const inFlightPrompt = liveCloudClient.sendPrompt({
        promptText: "Top secret prompt string that must never appear in errors",
      });
      const inFlightResultPromise = inFlightPrompt.then(
        () => ({ ok: true as const }),
        (err: unknown) => ({ ok: false as const, err }),
      );
      await promptStarted;

      await liveCloudClient.setAirGappedMode(true);
      expect(liveCloudClient.getState()).toBe("locked");
      expect(events.some((e) => e.type === "air-gap-locked")).toBe(true);
      expect(cancelledSessions).toEqual(["cloud-sess-1"]);

      const inFlightResult = await inFlightResultPromise;
      expect(inFlightResult.ok).toBe(false);
      if (!inFlightResult.ok) {
        expect(inFlightResult.err).toBeInstanceOf(AcpClientError);
        const acpErr = inFlightResult.err as AcpClientError;
        expect(acpErr.code).toBe("AIR_GAPPED_CLOUD_BLOCKED");
        expect(acpErr.message).not.toContain("Top secret prompt string");
      }

      await expectAcpErrorCode(
        liveCloudClient.startSession({
          cwd: "/tmp/vault",
          mcpInjection: { vaultId: "vault-main" },
        }),
        "AIR_GAPPED_CLOUD_BLOCKED",
      );
    } finally {
      finishPrompt?.();
      await liveCloudClient.dispose();
      agentConn.close();
    }

    // Local-only adapter continues uninterrupted when Air-Gapped Mode is enabled
    const localPairs = createPairedNdJsonStreams();
    const localMock = createMockAcpAgent();
    const localAgentConn = localMock.app.connect(localPairs.agentStream);
    const localAdapter = BUILTIN_ACP_REGISTRY.find((e) => e.id === "opencode")!;
    const localClient = createKveriaAcpClient({
      adapter: localAdapter,
      airGappedIntranetOnly: true,
      capabilityRequest: createAllowedCapabilityRequest(),
      stream: localPairs.clientStream,
    });

    try {
      await localClient.connect();
      await localClient.startSession({
        cwd: "/tmp/vault",
        mcpInjection: { vaultId: "vault-main" },
      });
      await localClient.setAirGappedMode(true);
      const localTurn = await localClient.sendPrompt({
        promptText: "Offline query",
      });
      expect(localTurn.stopReason).toBe("end_turn");
      expect(localTurn.quotaSummary.mode).toBe("local-free");
      expect(localTurn.quotaSummary.displayBadge).toContain("$0 (Local");
    } finally {
      await localClient.dispose();
      localAgentConn.close();
    }
  });

  test("cancelTurn() and AbortSignal dispatch real session/cancel over JSON-RPC", async () => {
    const { clientStream, agentStream } = createPairedNdJsonStreams();
    const cancelledIds: string[] = [];
    let releasePrompt: ((reason: "cancelled" | "end_turn") => void) | undefined;
    let promptEnteredResolve: (() => void) | undefined;

    const slowApp = agent({ name: "cancellable-agent" });
    slowApp.onRequest(AGENT_METHODS.initialize, () => ({
      protocolVersion: PROTOCOL_VERSION,
    }));
    slowApp.onRequest(AGENT_METHODS.session_new, () => ({
      sessionId: "sess-cancel-1",
    }));
    slowApp.onNotification(AGENT_METHODS.session_cancel, (ctx) => {
      cancelledIds.push(ctx.params.sessionId);
      releasePrompt?.("cancelled");
    });
    slowApp.onRequest(AGENT_METHODS.session_prompt, async () => {
      promptEnteredResolve?.();
      const stopReason = await new Promise<"cancelled" | "end_turn">(
        (resolve) => {
          releasePrompt = resolve;
        },
      );
      return { stopReason };
    });

    const agentConn = slowApp.connect(agentStream);
    const localAdapter = BUILTIN_ACP_REGISTRY.find((e) => e.id === "opencode")!;
    const acpClient = createKveriaAcpClient({
      adapter: localAdapter,
      airGappedIntranetOnly: false,
      capabilityRequest: createAllowedCapabilityRequest(),
      stream: clientStream,
    });

    try {
      await acpClient.connect();
      await acpClient.startSession({
        cwd: "/tmp/vault",
        mcpInjection: { vaultId: "vault-main" },
      });

      const preAborted = new AbortController();
      preAborted.abort();
      await expectAcpErrorCode(
        acpClient.sendPrompt({
          promptText: "Never sent",
          signal: preAborted.signal,
        }),
        "ABORTED",
      );

      // Mid-turn AbortSignal
      const midAbort = new AbortController();
      const entered1 = new Promise<void>((resolve) => {
        promptEnteredResolve = resolve;
      });
      const turn1Promise = acpClient.sendPrompt({
        promptText: "First long turn",
        signal: midAbort.signal,
      });
      await entered1;
      midAbort.abort();
      const turn1 = await turn1Promise;
      expect(turn1.stopReason).toBe("cancelled");
      expect(cancelledIds).toEqual(["sess-cancel-1"]);

      // Explicit cancelTurn()
      const entered2 = new Promise<void>((resolve) => {
        promptEnteredResolve = resolve;
      });
      const turn2Promise = acpClient.sendPrompt({
        promptText: "Second long turn",
      });
      await entered2;
      await acpClient.cancelTurn();
      const turn2 = await turn2Promise;
      expect(turn2.stopReason).toBe("cancelled");
      expect(cancelledIds).toEqual(["sess-cancel-1", "sess-cancel-1"]);
    } finally {
      await acpClient.dispose();
      agentConn.close();
    }
  });

  test("AbortSignal rejects sendPrompt as ABORTED within a bounded timeout when adapter ignores session/cancel", async () => {
    const { clientStream, agentStream } = createPairedNdJsonStreams();
    const cancelledIds: string[] = [];
    let promptCalls = 0;
    let firstPromptEnteredResolve: (() => void) | undefined;

    const stubbornApp = agent({ name: "stubborn-agent" });
    stubbornApp.onRequest(AGENT_METHODS.initialize, () => ({
      protocolVersion: PROTOCOL_VERSION,
    }));
    stubbornApp.onRequest(AGENT_METHODS.session_new, () => ({
      sessionId: "sess-stubborn-1",
    }));
    stubbornApp.onNotification(AGENT_METHODS.session_cancel, (ctx) => {
      cancelledIds.push(ctx.params.sessionId);
      // Intentionally ignore cancellation; session/prompt remains pending.
    });
    stubbornApp.onRequest(AGENT_METHODS.session_prompt, async () => {
      promptCalls += 1;
      if (promptCalls === 1) {
        firstPromptEnteredResolve?.();
        return await new Promise<never>(() => {});
      }
      return { stopReason: "end_turn" };
    });

    const agentConn = stubbornApp.connect(agentStream);
    const localAdapter = BUILTIN_ACP_REGISTRY.find((e) => e.id === "opencode")!;
    const acpClient = createKveriaAcpClient({
      adapter: localAdapter,
      airGappedIntranetOnly: false,
      capabilityRequest: createAllowedCapabilityRequest(),
      stream: clientStream,
    });

    try {
      await acpClient.connect();
      await acpClient.startSession({
        cwd: "/tmp/vault",
        mcpInjection: { vaultId: "vault-main" },
      });

      const abortController = new AbortController();
      const promptEntered = new Promise<void>((resolve) => {
        firstPromptEnteredResolve = resolve;
      });
      const startedAt = performance.now();
      const pendingPrompt = acpClient.sendPrompt({
        promptText: "Hang forever",
        signal: abortController.signal,
      });
      await promptEntered;
      abortController.abort();

      let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
      const settled = await Promise.race([
        pendingPrompt.then(
          () => ({ kind: "resolved" as const }),
          (error: unknown) => ({ kind: "rejected" as const, error }),
        ),
        new Promise<{ readonly kind: "timeout" }>((resolve) => {
          timeoutTimer = setTimeout(() => resolve({ kind: "timeout" }), 1000);
        }),
      ]);
      if (timeoutTimer !== undefined) {
        clearTimeout(timeoutTimer);
      }
      expect(settled.kind).toBe("rejected");
      if (settled.kind !== "rejected") {
        throw new Error("sendPrompt did not settle within bounded timeout");
      }
      expect(settled.error).toBeInstanceOf(AcpClientError);
      const acpError = settled.error as AcpClientError;
      expect(acpError.code).toBe("ABORTED");
      expect(performance.now() - startedAt).toBeLessThan(1000);

      for (let i = 0; i < 50 && cancelledIds.length === 0; i += 1) {
        await Bun.sleep(2);
      }
      expect(cancelledIds).toEqual(["sess-stubborn-1"]);

      const followUp = await acpClient.sendPrompt({
        promptText: "After abort",
      });
      expect(followUp.stopReason).toBe("end_turn");
      expect(acpClient.getState()).toBe("connected");
    } finally {
      await acpClient.dispose();
      agentConn.close();
    }
  });

  test("session/request_permission fails closed when unhandled, enforces vaultWriteGrant=deny, and forwards user decisions", async () => {
    const localAdapter = BUILTIN_ACP_REGISTRY.find((e) => e.id === "opencode")!;

    const makePermissionAgent = () => {
      const outcomes: string[] = [];
      const app = agent({ name: "perm-agent" });
      app.onRequest(AGENT_METHODS.initialize, () => ({
        protocolVersion: PROTOCOL_VERSION,
      }));
      app.onRequest(AGENT_METHODS.session_new, () => ({
        sessionId: "sess-perm-1",
      }));
      app.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
        const readPerm = await ctx.client.request(
          CLIENT_METHODS.session_request_permission,
          {
            sessionId: ctx.params.sessionId,
            toolCall: {
              toolCallId: "perm-read",
              kind: "read",
              title: "Read note",
              locations: [{ path: "/tmp/vault/note.md" }],
            },
            options: [
              { optionId: "allow-read", name: "Allow", kind: "allow_once" },
              { optionId: "deny-read", name: "Deny", kind: "reject_once" },
            ],
          },
        );
        outcomes.push(
          readPerm.outcome.outcome === "selected"
            ? readPerm.outcome.optionId
            : readPerm.outcome.outcome,
        );

        const writePerm = await ctx.client.request(
          CLIENT_METHODS.session_request_permission,
          {
            sessionId: ctx.params.sessionId,
            toolCall: {
              toolCallId: "perm-write",
              kind: "edit",
              title: "Edit note",
              locations: [{ path: "/tmp/vault/note.md" }],
            },
            options: [
              { optionId: "allow-write", name: "Allow", kind: "allow_once" },
              { optionId: "deny-write", name: "Deny", kind: "reject_once" },
            ],
          },
        );
        outcomes.push(
          writePerm.outcome.outcome === "selected"
            ? writePerm.outcome.optionId
            : writePerm.outcome.outcome,
        );

        const shellPerm = await ctx.client.request(
          CLIENT_METHODS.session_request_permission,
          {
            sessionId: ctx.params.sessionId,
            toolCall: {
              toolCallId: "perm-shell",
              kind: "execute",
              title: "Run bash script",
            },
            options: [
              { optionId: "allow-shell", name: "Allow", kind: "allow_once" },
              { optionId: "deny-shell", name: "Deny", kind: "reject_once" },
            ],
          },
        );
        outcomes.push(
          shellPerm.outcome.outcome === "selected"
            ? shellPerm.outcome.optionId
            : shellPerm.outcome.outcome,
        );

        const mcpPerm = await ctx.client.request(
          CLIENT_METHODS.session_request_permission,
          {
            sessionId: ctx.params.sessionId,
            toolCall: {
              toolCallId: "perm-mcp",
              kind: "other",
              name: "mcp__kveria-local-mcp__kvcs_query_closure",
              title: "Query KVCS closure",
            },
            options: [
              { optionId: "allow-mcp", name: "Allow", kind: "allow_once" },
            ],
          },
        );
        outcomes.push(
          mcpPerm.outcome.outcome === "selected"
            ? mcpPerm.outcome.optionId
            : mcpPerm.outcome.outcome,
        );

        return { stopReason: "end_turn" };
      });
      return { app, outcomes };
    };

    // 1. Fail closed when no onPermissionRequest handler is configured
    {
      const { clientStream, agentStream } = createPairedNdJsonStreams();
      const permAgent = makePermissionAgent();
      const agentConn = permAgent.app.connect(agentStream);
      const clientNoHandler = createKveriaAcpClient({
        adapter: localAdapter,
        airGappedIntranetOnly: false,
        capabilityRequest: createAllowedCapabilityRequest(),
        stream: clientStream,
      });
      try {
        await clientNoHandler.connect();
        await clientNoHandler.startSession({
          cwd: "/tmp/vault",
          mcpInjection: { vaultId: "vault-main" },
        });
        await clientNoHandler.sendPrompt({ promptText: "Test fail closed" });
        expect(permAgent.outcomes).toEqual([
          "cancelled",
          "cancelled",
          "cancelled",
          "cancelled",
        ]);
      } finally {
        await clientNoHandler.dispose();
        agentConn.close();
      }
    }

    // 2. vaultWriteGrant === "deny" blocks writes even when handler would allow, while allowing reads
    {
      const { clientStream, agentStream } = createPairedNdJsonStreams();
      const permAgent = makePermissionAgent();
      const agentConn = permAgent.app.connect(agentStream);
      const seenContexts: AcpPermissionContext[] = [];
      const writeDeniedClient = createKveriaAcpClient({
        adapter: localAdapter,
        airGappedIntranetOnly: false,
        capabilityRequest: createAllowedCapabilityRequest(),
        vaultWriteGrant: "deny",
        stream: clientStream,
        onPermissionRequest: (context) => {
          seenContexts.push(context);
          return {
            outcome: {
              outcome: "selected",
              optionId: context.request.options[0]!.optionId,
            },
          };
        },
      });
      try {
        await writeDeniedClient.connect();
        await writeDeniedClient.startSession({
          cwd: "/tmp/vault",
          mcpInjection: { vaultId: "vault-main" },
        });
        await writeDeniedClient.sendPrompt({ promptText: "Test write deny" });
        expect(seenContexts.map((c) => c.category)).toEqual([
          "file-read",
          "mcp-tool",
        ]);
        expect(permAgent.outcomes).toEqual([
          "allow-read",
          "cancelled",
          "cancelled",
          "allow-mcp",
        ]);
      } finally {
        await writeDeniedClient.dispose();
        agentConn.close();
      }
    }

    // 3. Handler allows/selects user options when vaultWriteGrant === "prompt"
    {
      const { clientStream, agentStream } = createPairedNdJsonStreams();
      const permAgent = makePermissionAgent();
      const agentConn = permAgent.app.connect(agentStream);
      const seenCategories: string[] = [];
      const interactiveClient = createKveriaAcpClient({
        adapter: localAdapter,
        airGappedIntranetOnly: false,
        capabilityRequest: createAllowedCapabilityRequest(),
        vaultWriteGrant: "prompt",
        stream: clientStream,
        onPermissionRequest: (context) => {
          seenCategories.push(context.category);
          return {
            outcome: {
              outcome: "selected",
              optionId: context.request.options[0]!.optionId,
            },
          };
        },
      });
      try {
        await interactiveClient.connect();
        await interactiveClient.startSession({
          cwd: "/tmp/vault",
          mcpInjection: { vaultId: "vault-main" },
        });
        await interactiveClient.sendPrompt({ promptText: "Test allow" });
        expect(seenCategories).toEqual([
          "file-read",
          "file-write",
          "shell-exec",
          "mcp-tool",
        ]);
        expect(permAgent.outcomes).toEqual([
          "allow-read",
          "allow-write",
          "allow-shell",
          "allow-mcp",
        ]);
      } finally {
        await interactiveClient.dispose();
        agentConn.close();
      }
    }
  });
});

describe("Unified InteractiveAgentRuntime & Live Subprocess Round-Trip", () => {
  test("switches transparently between wrapBuiltInAgentRuntime and wrapAcpClientRuntime", async () => {
    const builtIn = createBuiltInAgentRuntime({
      provider: {
        id: "local-qwen",
        kind: "local",
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "qwen2.5:14b",
        featureFlags: {
          toolCalling: false,
          structuredJson: false,
          vision: false,
          prefixCacheHint: true,
        },
      },
      budgetPolicy: {
        confirmationThresholdUsd: 0.1,
        maxToolLoopSteps: 2,
        maxOutputTokens: 256,
        dialogueBudgetBytes: 4096,
      },
      frozenSystemRules: ["Follow KVCS K-5 grounding strictly."],
      fetchFn: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              id: "chat-1",
              object: "chat.completion",
              choices: [
                {
                  index: 0,
                  message: {
                    role: "assistant",
                    content: "Built-in local answer.",
                  },
                  finish_reason: "stop",
                },
              ],
              usage: {
                prompt_tokens: 40,
                completion_tokens: 10,
                total_tokens: 50,
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        ),
    });

    const { clientStream, agentStream } = createPairedNdJsonStreams();
    const mock = createMockAcpAgent();
    const agentConn = mock.app.connect(agentStream);
    const acpClient = createKveriaAcpClient({
      adapter: BUILTIN_ACP_REGISTRY.find((e) => e.id === "opencode")!,
      airGappedIntranetOnly: false,
      capabilityRequest: createAllowedCapabilityRequest(),
      stream: clientStream,
    });

    const runtimes: InteractiveAgentRuntime[] = [
      wrapBuiltInAgentRuntime(builtIn),
      wrapAcpClientRuntime(acpClient, {
        defaultCwd: "/tmp/vault",
        defaultMcpInjection: { vaultId: "vault-main" },
      }),
    ];

    try {
      const answers: string[] = [];
      for (const runtime of runtimes) {
        const session = await runtime.startSession();
        expect(session.sessionId.length).toBeGreaterThan(0);
        const caps = runtime.listCapabilities();
        expect(caps.airGapAllowed).toBe(true);
        const result = await runtime.sendPrompt({
          promptText: "Check unified runtime",
          semiStaticFacts: [{ key: "vault", value: "vault-main" }],
        });
        answers.push(`${result.kind}:${result.answer}`);
        expect(result.costOrQuota.mode).toBe("local-free");
      }

      expect(answers).toEqual([
        "builtin:Built-in local answer.",
        "acp:Grounded answer: K-5 verified.",
      ]);
    } finally {
      for (const runtime of runtimes) {
        await runtime.dispose();
      }
      agentConn.close();
    }
  });

  test("spawns a live Bun mock ACP subprocess over stdio, scrubs secret env vars, and exits cleanly on dispose()", async () => {
    const workDir = makeTempDir("kveria-acp-subproc-");
    const scriptPath = join(workDir, "mock-acp-agent.ts");
    const sdkEntryPath = join(
      process.cwd(),
      "packages/agent/node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.js",
    );

    const scriptContent = `import { Readable, Writable } from "node:stream";
import {
  AGENT_METHODS,
  CLIENT_METHODS,
  PROTOCOL_VERSION,
  agent,
  ndJsonStream,
} from ${JSON.stringify(sdkEntryPath)};

const app = agent({ name: "stdio-mock-agent" });

app.onRequest(AGENT_METHODS.initialize, () => ({
  protocolVersion: PROTOCOL_VERSION,
  agentInfo: { name: "stdio-mock-agent", version: "1.0.0" },
}));

app.onRequest(AGENT_METHODS.session_new, () => ({
  sessionId: "stdio-sess-1",
}));

app.onRequest(AGENT_METHODS.session_prompt, async (ctx) => {
  const secretLeak = process.env.OPENAI_API_KEY ?? "ABSENT";
  const vaultEnv = process.env.KVERIA_VAULT_PATH ?? "MISSING";
  await ctx.client.notify(CLIENT_METHODS.session_update, {
    sessionId: ctx.params.sessionId,
    update: {
      sessionUpdate: "agent_message_chunk",
      content: {
        type: "text",
        text: \`env_openai=\${secretLeak};vault_path=\${vaultEnv}\`,
      },
    },
  });
  return { stopReason: "end_turn" };
});

const stream = ndJsonStream(
  Writable.toWeb(process.stdout),
  Readable.toWeb(process.stdin),
);
const connection = app.connect(stream);
await connection.closed;
`;

    writeFileSync(scriptPath, scriptContent, "utf8");

    const customAdapter: AcpRegistryEntry = {
      id: "stdio-mock",
      displayName: "Stdio Mock ACP",
      command: process.execPath,
      args: ["run", scriptPath],
      deployment: "intranet-only",
      authMode: "intranet-token",
    };

    const clientHost = new KveriaAcpClient({
      adapter: customAdapter,
      airGappedIntranetOnly: true,
      capabilityRequest: createAllowedCapabilityRequest(),
      cwd: workDir,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "/tmp",
        KVERIA_VAULT_PATH: "/tmp/scrubbed-vaults",
        OPENAI_API_KEY: "sk-live-secret-must-not-spawn",
        ANTHROPIC_API_KEY: "sk-ant-secret-must-not-spawn",
      },
    });

    try {
      const init = await clientHost.connect();
      expect(init.agentInfo?.name).toBe("stdio-mock-agent");

      const session = await clientHost.startSession({
        cwd: workDir,
        mcpInjection: { vaultId: "vault-main" },
      });
      expect(session.sessionId).toBe("stdio-sess-1");

      const turn = await clientHost.sendPrompt({
        promptText: "Verify subprocess environment scrubbing",
      });
      expect(turn.assistantText).toBe(
        "env_openai=ABSENT;vault_path=/tmp/scrubbed-vaults",
      );
      expect(turn.quotaSummary.mode).toBe("intranet-free");
      expect(turn.quotaSummary.displayBadge).toContain("$0 (Intranet");
    } finally {
      await clientHost.dispose();
      expect(clientHost.getState()).toBe("disposed");
    }
  });

  test("surfaces PROCESS_SPAWN_FAILED cleanly when adapter binary does not exist", async () => {
    const missingClient = createKveriaAcpClient({
      adapter: {
        id: "missing-acp-bin",
        displayName: "Missing ACP",
        command: "definitely-nonexistent-kveria-acp-binary-xyz",
        args: [],
        deployment: "local-only",
        authMode: "none",
      },
      airGappedIntranetOnly: false,
      capabilityRequest: createAllowedCapabilityRequest(),
    });

    try {
      await expectAcpErrorCode(missingClient.connect(), "PROCESS_SPAWN_FAILED");
    } finally {
      await missingClient.dispose();
    }
  });

  test("forbids npx/bunx runners, rolls back synchronous spawn failures, and enforces air-gap on remote extraMcpServers", async () => {
    expect(() =>
      mergeAcpRegistries(BUILTIN_ACP_REGISTRY, [
        {
          id: "bad-npx-adapter",
          displayName: "Bad NPX Adapter",
          command: "npx",
          args: ["some-acp-pkg"],
          deployment: "local-only",
          authMode: "none",
        },
      ]),
    ).toThrow(/forbids on-the-fly runner/i);

    expect(() =>
      mergeAcpRegistries(BUILTIN_ACP_REGISTRY, [
        {
          id: "bad-bunx-alt",
          displayName: "Bad Bunx Alternate",
          command: "opencode",
          alternateCommands: ["C:\\tools\\bunx.exe"],
          args: ["acp"],
          deployment: "local-only",
          authMode: "none",
        },
      ]),
    ).toThrow(/forbids on-the-fly runner/i);

    // Synchronous spawn error (NUL byte in cwd) rolls state back cleanly from "connecting".
    const syncFailClient = createKveriaAcpClient({
      adapter: BUILTIN_ACP_REGISTRY.find((e) => e.id === "opencode")!,
      airGappedIntranetOnly: false,
      capabilityRequest: createAllowedCapabilityRequest(),
      cwd: "/tmp/invalid\0cwd",
    });

    try {
      await expectAcpErrorCode(
        syncFailClient.connect(),
        "PROCESS_SPAWN_FAILED",
      );
      expect(syncFailClient.getState()).toBe("disconnected");
    } finally {
      await syncFailClient.dispose();
    }

    // Remote HTTP extraMcpServers blocked in Air-Gapped mode; loopback HTTP allowed.
    const pairs = createPairedNdJsonStreams();
    const mock = createMockAcpAgent();
    const agentConn = mock.app.connect(pairs.agentStream);
    const localClient = createKveriaAcpClient({
      adapter: BUILTIN_ACP_REGISTRY.find((e) => e.id === "opencode")!,
      airGappedIntranetOnly: true,
      capabilityRequest: createAllowedCapabilityRequest(),
      stream: pairs.clientStream,
    });

    try {
      await localClient.connect();
      await expectAcpErrorCode(
        localClient.startSession({
          cwd: "/tmp/vault",
          mcpInjection: { vaultId: "vault-main" },
          extraMcpServers: [
            {
              type: "http",
              name: "remote-cloud-mcp",
              url: "https://cloud.example.com/mcp",
              headers: [],
            },
          ],
        }),
        "AIR_GAPPED_CLOUD_BLOCKED",
      );

      const okSession = await localClient.startSession({
        cwd: "/tmp/vault",
        mcpInjection: { vaultId: "vault-main" },
        extraMcpServers: [
          {
            type: "http",
            name: "intranet-loopback-mcp",
            url: "http://127.0.0.1:4319/mcp",
            headers: [],
          },
        ],
      });
      expect(okSession.sessionId).toBe("acp-session-1");
    } finally {
      await localClient.dispose();
      agentConn.close();
    }
  });
});
