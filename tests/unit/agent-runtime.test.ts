import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentRuntimeError,
  assertWithinBudgetCaps,
  calculateMeasuredTurnCost,
  compileThreeZoneContext,
  computeQuoteHash,
  estimateAgentTurnCost,
  estimateUtf8Tokens,
  MAX_CONTEXT_REF_BYTES,
  parseStructuredObservation,
  resolveHarnessStoragePaths,
  type AgentBudgetPolicy,
  type AgentErrorCode,
  type AgentProviderConfig,
  type EvidenceCard,
  type PluginCredentialHandle,
} from "@kveria/core";
import {
  createVaultBlobStore,
  openHarnessDatabase,
  openVaultDatabase,
} from "@kveria/storage";
import { type HostScopedFetchFn } from "@kveria/plugin-host";
import {
  createBuiltInAgentRuntime,
  invokeOpenAiCompatibleChat,
  type AgentApprovalDecision,
  type AgentApprovalRequest,
  type AgentStreamEvent,
} from "@kveria/agent";

const activeServers: Array<{ stop(closeActiveConnections?: boolean): void }> =
  [];
const tempDirs: string[] = [];

afterEach(() => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    server?.stop(true);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-agent-rt-"));
  tempDirs.push(dir);
  return dir;
}

function startMockOpenAiServer(
  handler: (request: Request, bodyText: string) => Response | Promise<Response>,
): string {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const bodyText = await request.text();
      return handler(request, bodyText);
    },
  });
  activeServers.push(server);
  return `http://127.0.0.1:${server.port}/v1`;
}

function makeBudgetPolicy(
  overrides: Partial<AgentBudgetPolicy> = {},
): AgentBudgetPolicy {
  return {
    confirmationThresholdUsd: 0.05,
    perTurnUsdCap: 0.25,
    perSessionUsdCap: 0.5,
    maxToolLoopSteps: 3,
    maxOutputTokens: 256,
    dialogueBudgetBytes: 4096,
    ...overrides,
  };
}

function makeCloudProvider(
  baseUrl: string,
  overrides: Partial<AgentProviderConfig> = {},
): AgentProviderConfig {
  return {
    id: "cloud-test",
    kind: "cloud",
    baseUrl,
    model: "gpt-test",
    featureFlags: {
      toolCalling: true,
      structuredJson: true,
      vision: false,
      prefixCacheHint: true,
    },
    pricing: {
      inputUsdPerMillion: 2.0,
      cachedInputUsdPerMillion: 0.5,
      outputUsdPerMillion: 8.0,
    },
    ...overrides,
  };
}

function makeLocalProvider(
  baseUrl: string,
  overrides: Partial<AgentProviderConfig> = {},
): AgentProviderConfig {
  return {
    id: "local-qwen",
    kind: "local",
    baseUrl,
    model: "qwen2.5-14b-instruct",
    featureFlags: {
      toolCalling: false,
      structuredJson: false,
      vision: false,
      prefixCacheHint: true,
    },
    ...overrides,
  };
}

function makeGroundedCard(
  id: string,
  sourceId: string,
  excerpt: string,
): EvidenceCard {
  return {
    id,
    sourceId,
    commitSeq: 1,
    startOffset: 0,
    endOffset: excerpt.length,
    quoteHash: computeQuoteHash(excerpt),
    excerpt,
    score: 1,
    viaNeighborExpansion: false,
  };
}

async function expectAgentErrorCode(
  promise: Promise<unknown>,
  expectedCode: AgentErrorCode,
): Promise<AgentRuntimeError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AgentRuntimeError);
    expect((error as AgentRuntimeError).code).toBe(expectedCode);
    return error as AgentRuntimeError;
  }
  throw new Error(`Expected AgentRuntimeError(${expectedCode}), but resolved.`);
}

describe("Built-in Agent Runtime & Cost Governance", () => {
  test("preserves Zone 1 SHA-256 across multi-turn conversations and applies APC discount", () => {
    const frozenRules = [
      "You are Kveria, a grounded local-first research assistant.",
      "Always cite verified evidence spans and never fabricate sources.",
      "Keep all diagnostic output compliant with KVCS K-10.",
    ];
    const provider = makeCloudProvider("https://api.example.test/v1");

    const turn1Context = compileThreeZoneContext({
      frozenSystemRules: frozenRules,
      semiStaticFacts: [{ key: "vault", value: "alpha" }],
      dialogue: [{ id: "u1", role: "user", content: "What is Doyle TMS?" }],
      dialogueBudgetBytes: 2048,
    });
    const turn2Context = compileThreeZoneContext({
      frozenSystemRules: frozenRules,
      semiStaticFacts: [
        { key: "vault", value: "alpha" },
        { key: "horizon", value: "12" },
      ],
      dialogue: [
        { id: "u1", role: "user", content: "What is Doyle TMS?" },
        {
          id: "a1",
          role: "assistant",
          content: "Doyle TMS tracks justifications.",
        },
        { id: "u2", role: "user", content: "How does QCCE use it?" },
      ],
      dialogueBudgetBytes: 2048,
    });

    expect(turn1Context.zone1Sha256).toBe(turn2Context.zone1Sha256);

    const estTurn1 = estimateAgentTurnCost({
      compiledContext: turn1Context,
      provider,
      maxOutputTokens: 200,
      confirmationThresholdUsd: 0.05,
    });
    expect(estTurn1.zone1CacheHit).toBe(false);
    expect(estTurn1.estimatedCachedZone1Tokens).toBe(0);

    const estTurn2Hit = estimateAgentTurnCost({
      compiledContext: turn2Context,
      previousZone1Sha256: turn1Context.zone1Sha256,
      provider,
      maxOutputTokens: 200,
      confirmationThresholdUsd: 0.05,
    });
    const estTurn2Miss = estimateAgentTurnCost({
      compiledContext: turn2Context,
      previousZone1Sha256: undefined,
      provider,
      maxOutputTokens: 200,
      confirmationThresholdUsd: 0.05,
    });

    expect(estTurn2Hit.zone1CacheHit).toBe(true);
    expect(estTurn2Hit.estimatedCachedZone1Tokens).toBe(
      estimateUtf8Tokens(turn2Context.zone1FrozenSystemPrefix),
    );
    expect(estTurn2Hit.estimatedMinUsd).toBeLessThan(
      estTurn2Miss.estimatedMinUsd,
    );
  });

  test("computes stratified cost tiers and enforces confirmation & hard budget caps with zero network calls", async () => {
    let outboundCalls = 0;
    const countingFetch = () => {
      outboundCalls += 1;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: { content: "Approved answer." },
              },
            ],
            usage: {
              prompt_tokens: 40,
              completion_tokens: 10,
              total_tokens: 50,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    };

    // 1. Local / intranet without pricing -> "$0 (Local / Intranet)"
    const localRuntime = createBuiltInAgentRuntime({
      provider: makeLocalProvider("http://127.0.0.1:11434/v1"),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: ["Rule A"],
      fetchFn: countingFetch,
    });
    const localEstimate = localRuntime.estimateTurnCost({ question: "Hello" });
    expect(localEstimate.tier).toBe("local-free");
    expect(localEstimate.displayBadge).toBe("$0 (Local / Intranet)");
    expect(localEstimate.estimatedMinUsd).toBe(0);
    expect(localEstimate.estimatedWorstCaseUsd).toBe(0);

    // 2. Inline-badge tier below threshold
    const lowCostProvider = makeCloudProvider("https://api.example.test/v1", {
      pricing: {
        inputUsdPerMillion: 1.0,
        cachedInputUsdPerMillion: 0.25,
        outputUsdPerMillion: 4.0,
      },
    });
    const inlineRuntime = createBuiltInAgentRuntime({
      provider: lowCostProvider,
      budgetPolicy: makeBudgetPolicy({
        confirmationThresholdUsd: 0.05,
        maxOutputTokens: 500,
      }),
      frozenSystemRules: ["Rule A"],
      fetchFn: countingFetch,
    });
    const inlineEstimate = inlineRuntime.estimateTurnCost({
      question: "Summarize",
    });
    expect(inlineEstimate.tier).toBe("inline-badge");
    expect(inlineEstimate.displayBadge).toMatch(/^~\$\d+\.\d+–\$\d+\.\d+$/);

    // 3. Confirmation-required tier: declined -> 0 network calls; approved -> proceeds
    const confirmRuntime = createBuiltInAgentRuntime({
      provider: makeCloudProvider("https://api.example.test/v1", {
        pricing: {
          inputUsdPerMillion: 10.0,
          outputUsdPerMillion: 100.0,
        },
      }),
      budgetPolicy: makeBudgetPolicy({
        confirmationThresholdUsd: 0.02,
        perTurnUsdCap: 0.5,
        perSessionUsdCap: 0.5,
        maxOutputTokens: 500,
      }),
      frozenSystemRules: ["Rule A"],
      fetchFn: countingFetch,
    });

    await expectAgentErrorCode(
      confirmRuntime.runTurn({
        question: "Expensive synthesis",
        onConfirmCost: () => false,
      }),
      "COST_CONFIRMATION_DECLINED",
    );
    expect(outboundCalls).toBe(0);

    const approvedResult = await confirmRuntime.runTurn({
      question: "Expensive synthesis",
      onConfirmCost: (estimate) => {
        expect(estimate.tier).toBe("confirmation-required");
        return true;
      },
    });
    expect(approvedResult.answer).toBe("Approved answer.");
    expect(outboundCalls).toBe(1);

    // 4. Hard perTurnUsdCap & perSessionUsdCap -> 0 network calls
    const cappedRuntime = createBuiltInAgentRuntime({
      provider: makeCloudProvider("https://api.example.test/v1", {
        pricing: {
          inputUsdPerMillion: 20.0,
          outputUsdPerMillion: 200.0,
        },
      }),
      budgetPolicy: makeBudgetPolicy({
        confirmationThresholdUsd: 0.01,
        perTurnUsdCap: 0.05,
        perSessionUsdCap: 0.08,
        maxOutputTokens: 500,
      }),
      frozenSystemRules: ["Rule A"],
      fetchFn: countingFetch,
    });
    await expectAgentErrorCode(
      cappedRuntime.runTurn({
        question: "Too expensive for perTurnUsdCap",
        onConfirmCost: () => true,
      }),
      "BUDGET_CAP_EXCEEDED",
    );
    expect(outboundCalls).toBe(1);

    expect(() =>
      assertWithinBudgetCaps(
        {
          tier: "inline-badge",
          displayBadge: "~$0.01–$0.04",
          estimatedInputTokens: 100,
          estimatedCachedZone1Tokens: 0,
          estimatedOutputTokens: 100,
          estimatedMinUsd: 0.01,
          estimatedWorstCaseUsd: 0.04,
          zone1Sha256: "abc",
          zone1CacheHit: false,
        },
        0.06,
        makeBudgetPolicy({ perTurnUsdCap: 0.1, perSessionUsdCap: 0.08 }),
      ),
    ).toThrow(AgentRuntimeError);
  });

  test("degrades open-weight toolCalling=false providers to pre-retrieved grounded Zone 2 synthesis without sending tools", async () => {
    const capturedPayloads: Array<Record<string, unknown>> = [];
    const baseUrl = startMockOpenAiServer((_req, bodyText) => {
      capturedPayloads.push(JSON.parse(bodyText) as Record<string, unknown>);
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: "Grounded local synthesis referencing src-kvcs.",
            },
          },
        ],
      });
    });

    const card = makeGroundedCard(
      "card-1",
      "src-kvcs",
      "KVCS K-5 requires quote_sha256 and character offsets for every assertion.",
    );

    const runtime = createBuiltInAgentRuntime({
      provider: makeLocalProvider(baseUrl),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: ["Immutable Zone 1 system rule."],
      retrieveFallbackEvidence: () => [card],
    });

    const result = await runtime.runTurn({
      question: "What does KVCS K-5 require?",
      tools: [
        {
          name: "search_vault",
          description: "Search vault chunks",
          parametersSchema: {
            type: "object",
            properties: { q: { type: "string" } },
          },
          execute: () => "should-not-run",
        },
      ],
      responseFormat: { type: "json_object" },
    });

    expect(result.usedToolCalling).toBe(false);
    expect(result.degradedToL0Fts5).toBe(false);
    expect(result.evidenceCards).toHaveLength(1);
    expect(result.answer).toBe(
      "Grounded local synthesis referencing src-kvcs.",
    );
    expect(capturedPayloads).toHaveLength(1);

    const payload = capturedPayloads[0]!;
    expect("tools" in payload).toBe(false);
    expect("tool_choice" in payload).toBe(false);
    expect("response_format" in payload).toBe(false);
    const messages = payload.messages as Array<{
      role: string;
      content: string;
    }>;
    const systemMessages = messages.filter((m) => m.role === "system");
    expect(systemMessages).toHaveLength(1);
    expect(systemMessages[0]!.content).not.toContain("src-kvcs");
    const trailingUser = messages.at(-1);
    expect(trailingUser?.role).toBe("user");
    expect(trailingUser?.content).toContain("src-kvcs");
    expect(trailingUser?.content).toContain("What does KVCS K-5 require?");
  });

  test("degrades gracefully on HTTP 429, network-offline, and timeout to local L0 + FTS5 EvidenceCards", async () => {
    const db = await openVaultDatabase({ filename: ":memory:" });
    try {
      const content =
        "Graceful fallback returns FTS5 evidence cards when rate limited.";
      const chunkHash = computeQuoteHash(content);
      db.upsertLocator({
        docId: "doc-recovery",
        sourceRefId: "src-local",
        relativePath: "notes/recovery.md",
        canonicalPath: "notes/recovery.md",
        contentSha256: "a".repeat(64),
        byteSize: Buffer.byteLength(content, "utf8"),
        mtimeMs: 1_700_000_000_000,
        osFileId: null,
        chunkHashes: [chunkHash],
        status: "active",
        mediaKind: "text",
        updatedAt: "2026-12-09T00:00:00.000Z",
      });
      db.replaceDocChunks("doc-recovery", [
        {
          chunkId: "chunk-1",
          chunkIndex: 0,
          startOffset: 0,
          endOffset: content.length,
          quoteSha256: chunkHash,
          content,
          tags: ["recovery", "fts5"],
        },
      ]);

      // Live HTTP 429 server
      const rateLimitUrl = startMockOpenAiServer(
        () => new Response("rate limit exceeded", { status: 429 }),
      );

      const runtime429 = createBuiltInAgentRuntime({
        provider: makeCloudProvider(rateLimitUrl),
        budgetPolicy: makeBudgetPolicy(),
        frozenSystemRules: ["System rule"],
        database: db,
      });

      const fallback429 = await runtime429.runTurn({
        question: "FTS5 evidence cards",
      });
      expect(fallback429.degradedToL0Fts5).toBe(true);
      expect(fallback429.fallbackReason).toBe("rate-limited");
      expect(fallback429.statusBanner).toContain("429");
      expect(fallback429.evidenceCards).toHaveLength(1);
      expect(fallback429.evidenceCards[0]!.sourceId).toBe("doc-recovery");
      expect(fallback429.estimatedActualUsd).toBe(0);
      expect(fallback429.cumulativeSessionUsd).toBe(0);

      // Network offline simulation
      const offlineRuntime = createBuiltInAgentRuntime({
        provider: makeCloudProvider("https://api.example.test/v1"),
        budgetPolicy: makeBudgetPolicy(),
        frozenSystemRules: ["System rule"],
        database: db,
        fetchFn: () =>
          Promise.reject(
            Object.assign(new TypeError("Failed to fetch"), {
              code: "ECONNREFUSED",
            }),
          ),
      });

      const fallbackOffline = await offlineRuntime.runTurn({
        question: "FTS5 evidence cards",
      });
      expect(fallbackOffline.degradedToL0Fts5).toBe(true);
      expect(fallbackOffline.fallbackReason).toBe("network-offline");
      expect(fallbackOffline.evidenceCards).toHaveLength(1);

      // Provider timeout fallback
      const timeoutRuntime = createBuiltInAgentRuntime({
        provider: makeCloudProvider("https://api.example.test/v1", {
          timeoutMs: 25,
        }),
        budgetPolicy: makeBudgetPolicy(),
        frozenSystemRules: ["System rule"],
        database: db,
        fetchFn: (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Timed out", "AbortError")),
              { once: true },
            );
          }),
      });

      const fallbackTimeout = await timeoutRuntime.runTurn({
        question: "FTS5 evidence cards",
      });
      expect(fallbackTimeout.degradedToL0Fts5).toBe(true);
      expect(fallbackTimeout.fallbackReason).toBe("timeout");
      expect(fallbackTimeout.evidenceCards).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  test("executes bounded tool loop on live HTTP server and enforces maxToolLoopSteps cap", async () => {
    let callCount = 0;
    let expectToolsInRequest = true;
    const liveUrl = startMockOpenAiServer((_req, bodyText) => {
      callCount += 1;
      const body = JSON.parse(bodyText) as {
        readonly messages: Array<{
          readonly role: string;
          readonly content: string;
        }>;
        readonly tools?: readonly unknown[];
      };
      if (expectToolsInRequest) {
        expect(Array.isArray(body.tools)).toBe(true);
      } else {
        expect("tools" in body).toBe(false);
      }

      if (expectToolsInRequest && callCount === 1) {
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: {
                      name: "lookup_fact",
                      arguments: JSON.stringify({ topic: "apc" }),
                    },
                  },
                ],
              },
            },
          ],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 20,
            total_tokens: 120,
          },
        });
      }

      const toolMessage = body.messages.find((m) => m.role === "tool");
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: `Synthesized with tool output: ${toolMessage?.content ?? ""}`,
            },
          },
        ],
        usage: {
          prompt_tokens: 140,
          prompt_tokens_details: { cached_tokens: 60 },
          completion_tokens: 25,
          total_tokens: 165,
        },
      });
    });

    const runtime = createBuiltInAgentRuntime({
      provider: makeCloudProvider(liveUrl),
      budgetPolicy: makeBudgetPolicy({ maxToolLoopSteps: 2 }),
      frozenSystemRules: ["Immutable Zone 1 rule."],
    });

    const turn1 = await runtime.runTurn({
      question: "Check APC fact",
      tools: [
        {
          name: "lookup_fact",
          description: "Look up a local fact",
          parametersSchema: {
            type: "object",
            properties: { topic: { type: "string" } },
          },
          execute: (args) => ({
            topic: args.topic,
            value: "Zone 1 prefix cached",
          }),
        },
      ],
    });

    expect(turn1.degradedToL0Fts5).toBe(false);
    expect(turn1.usedToolCalling).toBe(true);
    expect(turn1.toolLoopSteps).toBe(1);
    expect(turn1.toolCallsExecuted).toHaveLength(1);
    expect(turn1.answer).toContain("Zone 1 prefix cached");
    expect(turn1.cumulativeSessionUsd).toBeGreaterThan(0);

    // Turn 2 against live server should observe Zone 1 prefix cache hit
    callCount = 0;
    expectToolsInRequest = false;
    const turn2 = await runtime.runTurn({
      question: "Follow up on APC",
    });
    expect(turn2.zone1Sha256).toBe(turn1.zone1Sha256);
    expect(turn2.zone1CacheHit).toBe(true);

    // Infinite tool-call loop must hit TOOL_LOOP_EXCEEDED rather than looping or degrading
    const loopingUrl = startMockOpenAiServer(() =>
      Response.json({
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              content: null,
              tool_calls: [
                {
                  id: "loop_call",
                  type: "function",
                  function: { name: "ping", arguments: "{}" },
                },
              ],
            },
          },
        ],
      }),
    );
    const cappedLoopRuntime = createBuiltInAgentRuntime({
      provider: makeCloudProvider(loopingUrl),
      budgetPolicy: makeBudgetPolicy({ maxToolLoopSteps: 2 }),
      frozenSystemRules: ["Rule"],
    });
    await expectAgentErrorCode(
      cappedLoopRuntime.runTurn({
        question: "Trigger loop cap",
        tools: [
          {
            name: "ping",
            description: "Ping",
            parametersSchema: { type: "object", properties: {} },
            execute: () => "pong",
          },
        ],
      }),
      "TOOL_LOOP_EXCEEDED",
    );
  });

  test("honors AbortSignal immediately without falling back and omits secrets/prompts per K-10", async () => {
    const preAborted = new AbortController();
    preAborted.abort();

    let calls = 0;
    const runtime = createBuiltInAgentRuntime({
      provider: makeCloudProvider(
        "https://api.example.test/v1?api_key=sk-secret-999",
      ),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: ["Top secret prompt rule XYZ-PROMPT-BODY"],
      fetchFn: () => {
        calls += 1;
        return Promise.resolve(new Response("{}", { status: 200 }));
      },
    });

    await expectAgentErrorCode(
      runtime.runTurn({
        question: "Sensitive user document quote ALPHA-SECRET-DOC",
        signal: preAborted.signal,
      }),
      "ABORTED",
    );
    expect(calls).toBe(0);

    // Mid-flight abort must propagate ABORTED and never degrade to L0+FTS5
    const midFlight = new AbortController();
    const slowUrl = startMockOpenAiServer(async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (request.signal.aborted) {
        return new Response(null, { status: 499 });
      }
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: "late" } }],
      });
    });
    const slowRuntime = createBuiltInAgentRuntime({
      provider: makeCloudProvider(slowUrl),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: ["Rule"],
      retrieveFallbackEvidence: () => [
        makeGroundedCard("c1", "doc", "Should not degrade on abort"),
      ],
    });
    setTimeout(() => midFlight.abort(), 20);
    await expectAgentErrorCode(
      slowRuntime.runTurn({
        question: "Cancel mid-flight",
        signal: midFlight.signal,
      }),
      "ABORTED",
    );

    // K-10 verification: error messages must omit secrets, auth headers, query keys, and prompt content
    const dirtySecret = "sk-live-super-secret-token-12345";
    const sensitivePrompt = "CONFIDENTIAL_USER_NOTE_BODY_98765";
    let capturedErr: unknown;
    try {
      await invokeOpenAiCompatibleChat({
        provider: makeCloudProvider(
          `https://api.example.test/v1?token=${dirtySecret}`,
        ),
        messages: [{ role: "user", content: sensitivePrompt }],
        fetchFn: () =>
          Promise.reject(
            new Error(
              `Request failed with Authorization: Bearer ${dirtySecret} and body ${sensitivePrompt}`,
            ),
          ),
      });
    } catch (error) {
      capturedErr = error;
    }
    expect(capturedErr).toBeInstanceOf(AgentRuntimeError);
    const errMessage = (capturedErr as AgentRuntimeError).message;
    expect(errMessage).not.toContain(dirtySecret);
    expect(errMessage).not.toContain(sensitivePrompt);
    expect(errMessage).not.toContain("Bearer");
  });

  test("rejects mid-stream SSE abort as ABORTED without flushing partial output or emitting turn_end/spend", async () => {
    const encoder = new TextEncoder();
    let firstDeltaSeenResolve: (() => void) | undefined;
    const firstDeltaSeen = new Promise<void>((resolve) => {
      firstDeltaSeenResolve = resolve;
    });
    let streamCancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({
              choices: [{ delta: { content: "partial " } }],
            })}\n\n`,
          ),
        );
      },
      cancel() {
        streamCancelled = true;
      },
    });

    const runtime = createBuiltInAgentRuntime({
      provider: makeCloudProvider("https://api.example.test/v1"),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: ["Rule"],
      fetchFn: () =>
        Promise.resolve(
          new Response(body, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          }),
        ),
    });

    const abortController = new AbortController();
    const events: AgentStreamEvent[] = [];
    const turnPromise = runtime.runTurn({
      question: "Abort mid-stream SSE",
      stream: true,
      signal: abortController.signal,
      onEvent: (event) => {
        events.push(event);
        if (event.type === "text_delta" && event.delta === "partial ") {
          firstDeltaSeenResolve?.();
        }
      },
    });

    await firstDeltaSeen;
    await Bun.sleep(5);
    abortController.abort();
    await expectAgentErrorCode(turnPromise, "ABORTED");

    expect(streamCancelled).toBe(true);
    expect(
      events.some(
        (event) => event.type === "text_delta" && event.delta === "partial ",
      ),
    ).toBe(true);
    expect(events.some((event) => event.type === "turn_end")).toBe(false);
    expect(events.some((event) => event.type === "usage_actual")).toBe(false);
    const abortEvent = events.find(
      (event): event is Extract<AgentStreamEvent, { type: "error" }> =>
        event.type === "error",
    );
    expect(abortEvent?.aborted).toBe(true);
    expect(abortEvent?.code).toBe("ABORTED");
    expect(runtime.getSessionStats().cumulativeSessionUsd).toBe(0);
  });

  test("supports HostScopedFetchFn credential handles cleanly", async () => {
    const creds: PluginCredentialHandle = {
      keyRef: "openai-work-key",
      profileId: "default",
      headerName: "Authorization",
    };
    let capturedCreds: PluginCredentialHandle | undefined;
    let capturedUrl = "";

    const mockHostScopedFetch: HostScopedFetchFn = (handle, url, _init) => {
      capturedCreds = handle;
      capturedUrl = url;
      return Promise.resolve(
        Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { content: "Scoped response ok" },
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
        }),
      );
    };

    const runtime = createBuiltInAgentRuntime({
      provider: makeCloudProvider("https://gateway.internal.test/v1", {
        kind: "intranet",
        credentialKeyRef: creds.keyRef,
        credentials: creds,
        pricing: undefined,
      }),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: ["Intranet rule"],
      fetchFn: mockHostScopedFetch,
    });

    const result = await runtime.runTurn({ question: "Ping intranet gateway" });
    expect(capturedCreds).toEqual(creds);
    expect(capturedUrl).toBe(
      "https://gateway.internal.test/v1/chat/completions",
    );
    expect(result.answer).toBe("Scoped response ok");
    expect(result.costEstimate.displayBadge).toBe("$0 (Local / Intranet)");
  });

  test("enforces perTurnUsdCap & perSessionUsdCap before step 2 in tool loops and preserves step 1 spend", async () => {
    let httpCalls = 0;
    const step1SpendProvider = makeCloudProvider(
      "https://api.example.test/v1",
      {
        pricing: {
          inputUsdPerMillion: 100.0,
          cachedInputUsdPerMillion: 50.0,
          outputUsdPerMillion: 100.0,
        },
      },
    );

    const runtime = createBuiltInAgentRuntime({
      provider: step1SpendProvider,
      budgetPolicy: makeBudgetPolicy({
        confirmationThresholdUsd: 1.0,
        perTurnUsdCap: 0.015,
        perSessionUsdCap: 0.02,
        maxOutputTokens: 100,
        maxToolLoopSteps: 3,
      }),
      frozenSystemRules: ["Rule"],
      fetchFn: () => {
        httpCalls += 1;
        return Promise.resolve(
          Response.json({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: "call_big",
                      type: "function",
                      function: { name: "fetch_doc", arguments: "{}" },
                    },
                  ],
                },
              },
            ],
            // Step 1 real spend: (100 * 100 + 20 * 100) / 1_000_000 = $0.012
            usage: {
              prompt_tokens: 100,
              completion_tokens: 20,
              total_tokens: 120,
            },
          }),
        );
      },
    });

    await expectAgentErrorCode(
      runtime.runTurn({
        question: "Run multi-step tool",
        tools: [
          {
            name: "fetch_doc",
            description: "Return large excerpt",
            parametersSchema: { type: "object", properties: {} },
            execute: () => "x".repeat(400),
          },
        ],
      }),
      "BUDGET_CAP_EXCEEDED",
    );

    // Step 2 HTTP call MUST NOT happen once accrued + step-2 worst-case exceeds cap
    expect(httpCalls).toBe(1);
    // Step 1 spend ($0.012) MUST be persisted into cumulativeSessionUsd
    expect(runtime.getSessionStats().cumulativeSessionUsd).toBe(0.012);
  });

  test("rejects NaN, negative, and Infinity estimatedWorstCaseUsd in assertWithinBudgetCaps", () => {
    const baseEstimate = {
      tier: "inline-badge" as const,
      displayBadge: "~$0.0010–$0.0020",
      estimatedInputTokens: 10,
      estimatedCachedZone1Tokens: 0,
      estimatedOutputTokens: 10,
      estimatedMinUsd: 0.001,
      estimatedWorstCaseUsd: 0.002,
      zone1Sha256: "abc",
      zone1CacheHit: false,
    };
    const policy = makeBudgetPolicy();

    for (const badWorstCase of [
      Number.NaN,
      -1,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      let thrown: unknown;
      try {
        assertWithinBudgetCaps(
          { ...baseEstimate, estimatedWorstCaseUsd: badWorstCase },
          0,
          policy,
        );
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(AgentRuntimeError);
      expect((thrown as AgentRuntimeError).code).toBe("INVALID_CONFIG");
    }
  });

  test("clamps request.maxOutputTokens, ignores invalid usage numbers, forwards apiKeyHeader, and truncates UTF-8 cleanly", async () => {
    let sentMaxTokens: unknown;
    let capturedCreds: PluginCredentialHandle | undefined;
    const creds: PluginCredentialHandle = {
      keyRef: "custom-hdr-key",
      profileId: "default",
    };

    const mockScopedFetch: HostScopedFetchFn = (handle, _url, init) => {
      capturedCreds = handle;
      const bodyStr = typeof init?.body === "string" ? init.body : "{}";
      const body = JSON.parse(bodyStr) as Record<string, unknown>;
      sentMaxTokens = body.max_tokens;
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            choices: [
              {
                finish_reason: "stop",
                message: { content: "Clamped and sanitized." },
              },
            ],
            usage: {
              prompt_tokens: Number.NaN,
              prompt_tokens_details: { cached_tokens: -5 },
              completion_tokens: 10,
              total_tokens: Number.POSITIVE_INFINITY,
            },
          }),
      } as unknown as Response);
    };

    const multiByteExcerpt = "漢字テスト".repeat(600);
    const runtime = createBuiltInAgentRuntime({
      provider: makeLocalProvider("https://intranet.internal.test/v1", {
        kind: "intranet",
        credentials: creds,
        apiKeyHeader: "x-api-key",
      }),
      budgetPolicy: makeBudgetPolicy({ maxOutputTokens: 128 }),
      frozenSystemRules: ["Rule"],
      fetchFn: mockScopedFetch,
      retrieveFallbackEvidence: () => [
        makeGroundedCard("utf8-card", "src-jp", multiByteExcerpt),
      ],
    });

    // Estimate & run with request.maxOutputTokens > policy.maxOutputTokens
    const preview = runtime.estimateTurnCost({
      question: "Test clamp",
      maxOutputTokens: 9999,
    });
    expect(preview.estimatedOutputTokens).toBe(128);

    const result = await runtime.runTurn({
      question: "Test clamp and UTF-8",
      maxOutputTokens: 9999,
    });
    expect(sentMaxTokens).toBe(128);
    expect(capturedCreds?.headerName).toBe("x-api-key");
    expect(result.usage?.promptTokens).toBeUndefined();
    expect(result.usage?.cachedPromptTokens).toBeUndefined();
    expect(result.usage?.completionTokens).toBe(10);
    expect(result.usage?.totalTokens).toBeUndefined();
    expect(result.evidenceCards[0]!.excerpt.includes("\uFFFD")).toBe(false);
    expect(
      Buffer.byteLength(result.evidenceCards[0]!.excerpt, "utf8"),
    ).toBeLessThanOrEqual(4096);
  });

  test("serializes trailing Zone 2 across multi-turn runtime calls without mutating historical prefix or leaking peer identity into Zone 1", async () => {
    const capturedRequests: Array<
      Array<{ readonly role: string; readonly content: string | null }>
    > = [];
    let turnIdx = 0;

    const baseUrl = startMockOpenAiServer((_req, bodyText) => {
      turnIdx += 1;
      const body = JSON.parse(bodyText) as {
        readonly messages: Array<{
          readonly role: string;
          readonly content: string | null;
        }>;
      };
      capturedRequests.push(body.messages);
      const cached = turnIdx === 1 ? 0 : turnIdx === 2 ? 180 : 320;
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: `Reply ${turnIdx}` },
          },
        ],
        usage: {
          prompt_tokens: 200 + turnIdx * 100,
          prompt_tokens_details: { cached_tokens: cached },
          completion_tokens: 20,
          total_tokens: 220 + turnIdx * 100,
        },
      });
    });

    const sharedRules = [
      "You are Kveria, a deterministic research runtime.",
      "Cite verified vault spans only.",
    ];

    expect(() =>
      createBuiltInAgentRuntime({
        provider: makeCloudProvider(baseUrl),
        budgetPolicy: makeBudgetPolicy(),
        frozenSystemRules: ["agent_id: bad-leak", ...sharedRules],
      }),
    ).toThrow(AgentRuntimeError);

    const runtime = createBuiltInAgentRuntime({
      provider: makeCloudProvider(baseUrl),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: sharedRules,
      agentContext: {
        agentId: "worker-core-1",
        role: "worker-core",
        sessionId: "sess-abc",
      },
    });

    const r1 = await runtime.runTurn({
      question: "Turn 1 question",
      semiStaticFacts: [{ key: "snapshot_rev", value: "r1-ephemeral" }],
    });
    const r2 = await runtime.runTurn({
      question: "Turn 2 question",
      semiStaticFacts: [{ key: "snapshot_rev", value: "r2-ephemeral" }],
    });
    const r3 = await runtime.runTurn({
      question: "Turn 3 question",
      semiStaticFacts: [{ key: "snapshot_rev", value: "r3-ephemeral" }],
    });

    expect(capturedRequests).toHaveLength(3);
    const [req1, req2, req3] = capturedRequests;
    expect(req1!.filter((m) => m.role === "system")).toHaveLength(1);
    expect(req2!.filter((m) => m.role === "system")).toHaveLength(1);
    expect(req3!.filter((m) => m.role === "system")).toHaveLength(1);

    // Prefix up to end of turn 1 ([system, user_1, assistant_1]) is 100% byte-identical between turn 2 and turn 3.
    expect(JSON.stringify(req2!.slice(0, 3))).toBe(
      JSON.stringify(req3!.slice(0, 3)),
    );
    // Stale Zone 2 snapshots and per-agent context must never persist in historical messages.
    expect(
      req3!
        .slice(0, -1)
        .some(
          (m) =>
            (m.content ?? "").includes("r1-ephemeral") ||
            (m.content ?? "").includes("r2-ephemeral") ||
            (m.content ?? "").includes("worker-core-1"),
        ),
    ).toBe(false);
    // Current trailing user message carries current input, agent context, and current Zone 2.
    expect(req3!.at(-1)?.role).toBe("user");
    expect(req3!.at(-1)?.content).toContain("Turn 3 question");
    expect(req3!.at(-1)?.content).toContain("agent_id: worker-core-1");
    expect(req3!.at(-1)?.content).toContain("snapshot_rev: r3-ephemeral");

    // Peer agent with different role & agentId produces identical Zone 1 system message.
    const peerRuntime = createBuiltInAgentRuntime({
      provider: makeCloudProvider(baseUrl),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: sharedRules,
      agentContext: {
        agentId: "reviewer-2",
        role: "reviewer",
        sessionId: "sess-xyz",
      },
    });
    const peerRes = await peerRuntime.runTurn({ question: "Review check" });
    expect(peerRes.zone1Sha256).toBe(r1.zone1Sha256);
    expect(capturedRequests[3]![0]).toEqual(req1![0]);
    expect(capturedRequests[3]!.at(-1)?.content).toContain("role: reviewer");

    // Measured cached_tokens and cacheReadRatio propagate to AgentTurnResult, compiledContext, and next-turn estimate.
    expect(r2.cachedTokens).toBe(180);
    expect(r2.cacheReadRatio).toBe(180 / 400);
    expect(r2.compiledContext?.cachedTokens).toBe(180);
    expect(r3.cachedTokens).toBe(320);
    expect(r3.cacheReadRatio).toBe(320 / 500);
    expect(runtime.getSessionStats().lastCachedTokens).toBe(320);
    expect(runtime.getSessionStats().lastCacheReadRatio).toBe(320 / 500);

    const turn4Estimate = runtime.estimateTurnCost({
      question: "Turn 4 follow-up",
    });
    expect(turn4Estimate.cacheEstimateSource).toBe("measured");
    expect(turn4Estimate.estimatedCachedTokens).toBeGreaterThanOrEqual(
      turn4Estimate.estimatedCachedZone1Tokens,
    );
  });

  test("parses OpenAI, DeepSeek, and Anthropic cached token usage and feeds measured counts into cost-estimator", async () => {
    const provider = makeCloudProvider("https://api.example.test/v1", {
      pricing: {
        inputUsdPerMillion: 3.0,
        cachedInputUsdPerMillion: 0.3,
        cacheWriteInputUsdPerMillion: 3.75,
        outputUsdPerMillion: 15.0,
      },
    });

    // 1. Anthropic-style cache_read_input_tokens & cache_creation_input_tokens
    const anthropicRes = await invokeOpenAiCompatibleChat({
      provider,
      messages: [{ role: "user", content: "Hello" }],
      fetchFn: () =>
        Promise.resolve(
          Response.json({
            choices: [{ finish_reason: "stop", message: { content: "Hi" } }],
            usage: {
              input_tokens: 100,
              cache_read_input_tokens: 600,
              cache_creation_input_tokens: 300,
              output_tokens: 40,
            },
          }),
        ),
    });
    expect(anthropicRes.usage?.promptTokens).toBe(1000);
    expect(anthropicRes.usage?.cachedPromptTokens).toBe(600);
    expect(anthropicRes.usage?.cacheCreationPromptTokens).toBe(300);
    expect(anthropicRes.usage?.uncachedPromptTokens).toBe(100);
    expect(anthropicRes.usage?.cacheReadRatio).toBe(0.6);
    expect(anthropicRes.usage?.completionTokens).toBe(40);

    // 2. DeepSeek-style prompt_cache_hit_tokens & prompt_cache_miss_tokens
    const deepseekRes = await invokeOpenAiCompatibleChat({
      provider,
      messages: [{ role: "user", content: "Hello" }],
      fetchFn: () =>
        Promise.resolve(
          Response.json({
            choices: [{ finish_reason: "stop", message: { content: "Hi" } }],
            usage: {
              prompt_tokens: 500,
              prompt_cache_hit_tokens: 400,
              prompt_cache_miss_tokens: 100,
              completion_tokens: 20,
              total_tokens: 520,
            },
          }),
        ),
    });
    expect(deepseekRes.usage?.cachedPromptTokens).toBe(400);
    expect(deepseekRes.usage?.uncachedPromptTokens).toBe(100);
    expect(deepseekRes.usage?.cacheReadRatio).toBe(0.8);

    // 3. Direct cost-estimator computation from measured cache read/write counts
    const compiled = compileThreeZoneContext({
      frozenSystemRules: ["Rule"],
      semiStaticFacts: [{ key: "k", value: "v" }],
      dialogue: [{ id: "u1", role: "user", content: "Hello" }],
      dialogueBudgetBytes: 1024,
      observedCacheTelemetry: {
        promptTokens: 1000,
        cachedTokens: 600,
        cacheWriteTokens: 300,
      },
    });
    const estFromTelemetry = estimateAgentTurnCost({
      compiledContext: compiled,
      provider,
      maxOutputTokens: 40,
      confirmationThresholdUsd: 1,
      measuredUsage: anthropicRes.usage,
    });
    expect(estFromTelemetry.cacheEstimateSource).toBe("measured");
    expect(estFromTelemetry.estimatedCachedTokens).toBe(600);
    expect(estFromTelemetry.estimatedCacheWriteTokens).toBe(300);
    expect(estFromTelemetry.measuredCacheReadRatio).toBe(0.6);
    // Input USD = (100 * 3.0 + 600 * 0.3 + 300 * 3.75) / 1e6 = 0.001605
    expect(estFromTelemetry.estimatedMinUsd).toBe(0.001605);
    // Output USD = (40 * 15.0) / 1e6 = 0.0006 -> Total = 0.002205
    expect(estFromTelemetry.estimatedWorstCaseUsd).toBe(0.002205);

    const measuredCost = calculateMeasuredTurnCost({
      provider,
      usage: anthropicRes.usage,
      fallbackEstimate: estFromTelemetry,
    });
    expect(measuredCost.usedMeasuredUsage).toBe(true);
    expect(measuredCost.cachedTokens).toBe(600);
    expect(measuredCost.cacheWriteTokens).toBe(300);
    expect(measuredCost.uncachedTokens).toBe(100);
    expect(measuredCost.cacheReadRatio).toBe(0.6);
    expect(measuredCost.totalUsd).toBe(0.002205);
  });

  test("spills > 4 KiB tool outputs to VaultBlobStore, enforces per-turn cap, strips thinking, and persists <= 12 KiB ContextRef", async () => {
    const dataDir = makeTempDir();
    const harnessPaths = resolveHarnessStoragePaths("vault-kvr-36", {
      KVERIA_DATA_PATH: dataDir,
    });
    const blobStore = createVaultBlobStore({ blobsDir: harnessPaths.blobsDir });
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
    });

    try {
      const capturedWireRequests: Array<
        Array<{ readonly role: string; readonly content: string | null }>
      > = [];
      let turnPhase = 0;

      const serverUrl = startMockOpenAiServer((_req, bodyText) => {
        const body = JSON.parse(bodyText) as {
          readonly messages: Array<{
            readonly role: string;
            readonly content: string | null;
          }>;
        };
        capturedWireRequests.push(body.messages);
        turnPhase += 1;

        if (turnPhase === 1) {
          return Response.json({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  content: "<think>PLAN_SECRET_STEP_1</think>",
                  tool_calls: [
                    {
                      id: "call_huge",
                      type: "function",
                      function: {
                        name: "read_large_doc",
                        arguments: JSON.stringify({ doc: "adr-0011.md" }),
                      },
                    },
                    {
                      id: "call_cap",
                      type: "function",
                      function: {
                        name: "read_extra_doc",
                        arguments: JSON.stringify({ doc: "extra.md" }),
                      },
                    },
                  ],
                },
              },
            ],
          });
        }

        if (turnPhase === 2) {
          return Response.json({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content:
                    "<think>PRIVATE_REASONING_ALPHA</think>\nTurn 1 grounded answer.",
                  reasoning_content: "TOP_LEVEL_REASONING_NEVER_STORED",
                },
              },
            ],
            usage: { prompt_tokens: 300, completion_tokens: 20 },
          });
        }

        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: `Reply phase ${turnPhase}`,
              },
            },
          ],
          usage: {
            prompt_tokens: 250,
            prompt_tokens_details: { cached_tokens: 180 },
            completion_tokens: 15,
          },
        });
      });

      const liveThinkingDeltas: string[] = [];
      const hugeDocText = `HEADER_MARKER_${"vault-evidence-".repeat(450)}_TAIL`;
      expect(Buffer.byteLength(hugeDocText, "utf8")).toBeGreaterThan(4096);

      const runtime = createBuiltInAgentRuntime({
        provider: makeCloudProvider(serverUrl),
        budgetPolicy: makeBudgetPolicy({
          dialogueBudgetBytes: 2000,
          observationSpillThresholdBytes: 4096,
          perTurnObservationCapBytes: 1400,
          observationPreviewMaxBytes: 512,
        }),
        frozenSystemRules: [
          "You are Kveria.",
          "Cite verified vault evidence only.",
        ],
        blobStore,
        harnessDatabase: harnessDb,
        sessionId: "sess-kvr-36",
        vaultId: "vault-kvr-36",
      });

      // Turn 1: executes two tools (> 4 KiB spill + per-turn cap) and emits live thinking.
      const res1 = await runtime.runTurn({
        question: "Inspect ADR-0011 and extra notes",
        touchedPaths: ["docs/adr-0011.md"],
        producedCommits: ["commit-kvr-36"],
        onThinkingDelta: (delta) => liveThinkingDeltas.push(delta),
        tools: [
          {
            name: "read_large_doc",
            description: "Read large doc",
            parametersSchema: { type: "object", properties: {} },
            execute: () => ({
              body: hugeDocText,
              thinking: "TOOL_THINKING_SHOULD_STRIP",
              reasoning: "TOOL_REASONING_SHOULD_STRIP",
            }),
          },
          {
            name: "read_extra_doc",
            description: "Read extra doc",
            parametersSchema: { type: "object", properties: {} },
            execute: () => "extra-segment-".repeat(90),
          },
        ],
      });

      expect(liveThinkingDeltas).toEqual([
        "PLAN_SECRET_STEP_1",
        "PRIVATE_REASONING_ALPHA",
      ]);
      expect(res1.answer).toBe("Turn 1 grounded answer.");
      expect(res1.spilledBlobHashes).toBeDefined();
      expect(res1.spilledBlobHashes!.length).toBe(2);

      // Verify full sanitized payload round-trips from $KVERIA_DATA_PATH/vaults/<vaultId>/blobs/ without thinking fields.
      const firstSpilledRaw = await blobStore.getText(
        res1.spilledBlobHashes![0]!,
      );
      expect(firstSpilledRaw).toContain("HEADER_MARKER_");
      expect(firstSpilledRaw).not.toContain("TOOL_THINKING_SHOULD_STRIP");
      expect(firstSpilledRaw).not.toContain("TOOL_REASONING_SHOULD_STRIP");

      // Verify wire tool messages sent to model were bounded structured envelopes.
      const toolWireMessages = capturedWireRequests[1]!.filter(
        (m) => m.role === "tool",
      );
      expect(toolWireMessages).toHaveLength(2);
      const env1 = parseStructuredObservation(toolWireMessages[0]!.content!);
      const env2 = parseStructuredObservation(toolWireMessages[1]!.content!);
      expect(env1?.truncated).toBe(true);
      expect(env1?.toolName).toBe("read_large_doc");
      expect(env1?.callId).toBe("call_huge");
      expect(env1?.status).toBe("ok");
      expect(env1?.blobSha256).toBe(res1.spilledBlobHashes![0]);
      expect(env2?.truncated).toBe(true);
      expect(env2?.toolName).toBe("read_extra_doc");

      // Turn 2 & Turn 3 push Zone 3 past dialogueBudgetBytes=1800 -> triggers head truncation + ContextRef.
      const res2 = await runtime.runTurn({
        question: `Turn 2 detail: ${"z".repeat(400)}`,
      });
      expect(res2.contextRef).toBeUndefined();

      const res3 = await runtime.runTurn({
        question: `Turn 3 triggers compaction: ${"w".repeat(600)}`,
      });
      expect(res3.contextRef).toBeDefined();
      expect(res3.contextRef!.byteLength).toBeLessThanOrEqual(
        MAX_CONTEXT_REF_BYTES,
      );
      expect(res3.contextRef!.blobSha256s).toContain(
        res1.spilledBlobHashes![0]!,
      );
      expect(res3.contextRef!.toolNames).toContain("read_large_doc");
      expect(res3.contextRef!.refJson).not.toContain("PRIVATE_REASONING_ALPHA");
      expect(res3.contextRef!.refJson).not.toContain("PLAN_SECRET_STEP_1");
      expect(res3.contextRef!.refJson).not.toContain(
        "TOP_LEVEL_REASONING_NEVER_STORED",
      );

      // Verify HarnessDatabase persisted ContextRef & CompactionLog and preserves blob GC refs.
      const persistedRefs = harnessDb.listContextRefs("sess-kvr-36");
      const persistedLogs = harnessDb.listCompactionLogs("sess-kvr-36");
      expect(persistedRefs).toHaveLength(1);
      expect(persistedLogs).toHaveLength(1);
      expect(persistedRefs[0]!.byteLength).toBeLessThanOrEqual(
        MAX_CONTEXT_REF_BYTES,
      );
      const liveRefs = harnessDb.collectReferencedBlobHashes();
      expect(liveRefs.has(res1.spilledBlobHashes![0]!)).toBe(true);

      // Turn 4 resumes pure tail-append with byte-identical prefix [system, ContextRef, ...survivingHistory].
      const res4 = await runtime.runTurn({
        question: "Turn 4 post-compaction follow-up",
      });
      expect(res4.contextRef?.refJson).toBe(res3.contextRef?.refJson);
      expect(harnessDb.listContextRefs("sess-kvr-36")).toHaveLength(1);

      const reqTurn3 = capturedWireRequests.at(-2)!;
      const reqTurn4 = capturedWireRequests.at(-1)!;
      const sharedPrefixCount = reqTurn3.length - 1;
      expect(sharedPrefixCount).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(reqTurn4.slice(0, sharedPrefixCount))).toBe(
        JSON.stringify(reqTurn3.slice(0, sharedPrefixCount)),
      );
      expect(reqTurn4[1]!.content).toContain("[ContextRef]");
    } finally {
      harnessDb.close();
    }
  });

  test("streams structured AgentStreamEvents across SSE, keeps thinking_delta ephemeral, and emits citations/usage_actual/turn_end", async () => {
    const dataDir = makeTempDir();
    const harnessPaths = resolveHarnessStoragePaths("vault-stream-1", {
      KVERIA_DATA_PATH: dataDir,
    });
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
    });
    const vaultDb = await openVaultDatabase({
      filename: join(dataDir, "vault.sqlite"),
    });
    vaultDb.upsertLocator({
      docId: "doc-stream",
      sourceRefId: "notes",
      relativePath: "notes/stream.md",
      canonicalPath: join(dataDir, "notes", "stream.md"),
      contentSha256: computeQuoteHash("Kveria streaming architecture note."),
      byteSize: 35,
      mtimeMs: 1000,
      osFileId: null,
      chunkHashes: [computeQuoteHash("Kveria streaming architecture note.")],
      status: "active",
      mediaKind: "text",
      updatedAt: "2026-12-14T15:00:00.000Z",
    });
    vaultDb.replaceDocChunks("doc-stream", [
      {
        chunkId: "chunk-stream-1",
        chunkIndex: 0,
        startOffset: 0,
        endOffset: 35,
        content: "Kveria streaming architecture note.",
        quoteSha256: computeQuoteHash("Kveria streaming architecture note."),
      },
    ]);

    try {
      let step = 0;
      const baseUrl = startMockOpenAiServer((_req, bodyText) => {
        const parsed = JSON.parse(bodyText) as { readonly stream?: boolean };
        expect(parsed.stream).toBe(true);
        step += 1;

        const encoder = new TextEncoder();
        if (step === 1) {
          const sseBody = [
            `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "SSE_REASONING_PART" } }] })}\n\n`,
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    content: "<thi",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_write_1",
                        type: "function",
                        function: { name: "write_", arguments: '{"path":' },
                      },
                    ],
                  },
                },
              ],
            })}\n\n`,
            `data: ${JSON.stringify({
              choices: [
                {
                  finish_reason: "tool_calls",
                  delta: {
                    content: "nk>HIDDEN_THINK_BLOCK</think>Calling write tool.",
                    tool_calls: [
                      {
                        index: 0,
                        function: {
                          name: "note",
                          arguments: '"notes/out.md"}',
                        },
                      },
                    ],
                  },
                },
              ],
            })}\n\n`,
            "data: [DONE]\n\n",
          ].join("");
          return new Response(encoder.encode(sseBody), {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        }

        const finalSse = [
          `data: ${JSON.stringify({
            choices: [{ delta: { content: "Final " } }],
          })}\n\n`,
          `data: ${JSON.stringify({
            choices: [
              { finish_reason: "stop", delta: { content: "streamed answer." } },
            ],
            usage: {
              prompt_tokens: 120,
              completion_tokens: 16,
              total_tokens: 136,
            },
          })}\n\n`,
          "data: [DONE]\n\n",
        ].join("");
        return new Response(encoder.encode(finalSse), {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      });

      const events: AgentStreamEvent[] = [];
      let executedWriteCount = 0;

      const runtime = createBuiltInAgentRuntime({
        provider: makeCloudProvider(baseUrl),
        budgetPolicy: makeBudgetPolicy(),
        frozenSystemRules: ["You are Kveria."],
        database: vaultDb,
        harnessDatabase: harnessDb,
        sessionId: "sess-stream-1",
        vaultId: "vault-stream-1",
        nowIso: () => "2026-12-14T15:10:00.000Z",
      });

      const result = await runtime.runTurn({
        question: "streaming architecture",
        stream: true,
        onEvent: (event) => {
          events.push(event);
        },
        onApprovalRequest: () => "approve_once",
        tools: [
          {
            name: "write_note",
            description: "Write a vault note",
            operationKind: "vault_write",
            capability: "vault:write",
            requiresApproval: true,
            parametersSchema: {
              type: "object",
              properties: { path: { type: "string" } },
            },
            execute: () => {
              executedWriteCount += 1;
              return '<think>TOOL_INLINE_THINK</think>{"ok":true}';
            },
          },
        ],
      });

      expect(executedWriteCount).toBe(1);
      expect(result.answer).toBe("Final streamed answer.");

      const eventTypes = events.map((e) => e.type);
      expect(eventTypes[0]).toBe("turn_start");
      expect(eventTypes[1]).toBe("cost_estimate");
      expect(eventTypes).toContain("thinking_delta");
      expect(eventTypes).toContain("text_delta");
      expect(eventTypes).toContain("tool_call");
      expect(eventTypes).toContain("approval_required");
      expect(eventTypes).toContain("tool_result");
      expect(eventTypes).toContain("citations");
      expect(eventTypes).toContain("usage_actual");
      expect(eventTypes.at(-1)).toBe("turn_end");

      // Ordering invariants: tool_call -> approval_required -> tool_result -> citations -> usage_actual -> turn_end.
      expect(eventTypes.indexOf("tool_call")).toBeLessThan(
        eventTypes.indexOf("approval_required"),
      );
      expect(eventTypes.indexOf("approval_required")).toBeLessThan(
        eventTypes.indexOf("tool_result"),
      );
      expect(eventTypes.indexOf("citations")).toBeLessThan(
        eventTypes.indexOf("usage_actual"),
      );
      expect(eventTypes.indexOf("usage_actual")).toBeLessThan(
        eventTypes.indexOf("turn_end"),
      );

      const thinkingText = events
        .filter(
          (e): e is Extract<AgentStreamEvent, { type: "thinking_delta" }> =>
            e.type === "thinking_delta",
        )
        .map((e) => e.delta)
        .join("|");
      expect(thinkingText).toContain("SSE_REASONING_PART");
      expect(thinkingText).toContain("HIDDEN_THINK_BLOCK");
      expect(thinkingText).toContain("TOOL_INLINE_THINK");

      // Ephemeral thinking_delta must NEVER be persisted into harness.sqlite.
      const lineage = harnessDb.getSessionLineage("sess-stream-1");
      const serializedLineage = JSON.stringify(lineage);
      expect(serializedLineage).not.toContain("SSE_REASONING_PART");
      expect(serializedLineage).not.toContain("HIDDEN_THINK_BLOCK");
      expect(serializedLineage).not.toContain("TOOL_INLINE_THINK");
      expect(harnessDb.searchTurnsFts("HIDDEN_THINK_BLOCK")).toHaveLength(0);
    } finally {
      vaultDb.close();
      harnessDb.close();
    }
  });

  test("pauses on approval_required and honors approve_once, allow_session, deny, and cancelRun", async () => {
    let callPhase = 0;
    const baseUrl = startMockOpenAiServer((_req, bodyText) => {
      const parsed = JSON.parse(bodyText) as {
        readonly messages: ReadonlyArray<{
          readonly role: string;
          readonly content: string | null;
        }>;
      };
      callPhase += 1;
      // Odd phases request tool calls; even phases return final answer echoing tool observation.
      if (callPhase % 2 === 1) {
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: null,
                tool_calls: [
                  {
                    id: `call_${callPhase}`,
                    type: "function",
                    function: {
                      name: "gated_write",
                      arguments: JSON.stringify({
                        filePath: `notes/doc-${callPhase}.md`,
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      const lastToolMsg = parsed.messages
        .filter((m) => m.role === "tool")
        .at(-1);
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: `Observed: ${lastToolMsg?.content ?? "none"}` },
          },
        ],
      });
    });

    const seenApprovals: AgentApprovalRequest[] = [];
    const pendingResolvers: Array<(decision: AgentApprovalDecision) => void> =
      [];
    const nextResolver = async (): Promise<
      (decision: AgentApprovalDecision) => void
    > => {
      while (pendingResolvers.length === 0) {
        await Bun.sleep(2);
      }
      return pendingResolvers.shift()!;
    };
    let execCount = 0;

    const runtime = createBuiltInAgentRuntime({
      provider: makeCloudProvider(baseUrl),
      budgetPolicy: makeBudgetPolicy(),
      frozenSystemRules: ["You are Kveria."],
    });

    const gatedTools = [
      {
        name: "gated_write",
        description: "Write gated note",
        operationKind: "vault_write" as const,
        capability: "vault:write",
        requiresApproval: true,
        parametersSchema: {
          type: "object",
          properties: { filePath: { type: "string" } },
        },
        execute: () => {
          execCount += 1;
          return { written: true, execCount };
        },
      },
    ];

    // 1. approve_once executes once and prompts again on the next turn.
    const events1: AgentStreamEvent[] = [];
    const turn1Promise = runtime.runTurn({
      question: "Write 1",
      tools: gatedTools,
      onEvent: (e) => {
        events1.push(e);
      },
      onApprovalRequest: (req) => {
        seenApprovals.push(req);
        return new Promise<AgentApprovalDecision>((resolve) => {
          pendingResolvers.push(resolve);
        });
      },
    });
    const r1 = await nextResolver();
    expect(events1.some((e) => e.type === "approval_required")).toBe(true);
    r1("approve_once");
    const res1 = await turn1Promise;
    expect(execCount).toBe(1);
    expect(res1.answer).toContain('"written":true');

    // 2. allow_session approves once and skips prompting on turn 3.
    const turn2Promise = runtime.runTurn({
      question: "Write 2",
      tools: gatedTools,
      onApprovalRequest: (req) => {
        seenApprovals.push(req);
        return new Promise<AgentApprovalDecision>((resolve) => {
          pendingResolvers.push(resolve);
        });
      },
    });
    const r2 = await nextResolver();
    r2("allow_session");
    await turn2Promise;
    expect(execCount).toBe(2);
    expect(seenApprovals).toHaveLength(2);

    await runtime.runTurn({
      question: "Write 3 (session granted)",
      tools: gatedTools,
      onApprovalRequest: (req) => {
        seenApprovals.push(req);
        return "deny";
      },
    });
    expect(execCount).toBe(3);
    expect(seenApprovals).toHaveLength(2); // No new prompt emitted.

    // 3. resetSession clears session grants; deny blocks execution cleanly and emits status:"denied".
    runtime.resetSession();
    const denyEvents: AgentStreamEvent[] = [];
    const resDeny = await runtime.runTurn({
      question: "Write 4 (denied)",
      tools: gatedTools,
      onEvent: (e) => {
        denyEvents.push(e);
      },
      onApprovalRequest: () => "deny",
    });
    expect(execCount).toBe(3); // Still 3: tool was NOT executed.
    const deniedToolEvt = denyEvents.find(
      (e): e is Extract<AgentStreamEvent, { type: "tool_result" }> =>
        e.type === "tool_result",
    );
    expect(deniedToolEvt?.status).toBe("denied");
    expect(resDeny.answer).toContain("APPROVAL_DENIED");

    // 4. runtime.cancelRun() aborts cleanly while paused on approval_required and emits error event.
    const cancelEvents: AgentStreamEvent[] = [];
    let waitingOnApproval = false;
    const cancelPromise = runtime.runTurn({
      question: "Write 5 (cancel mid-approval)",
      tools: gatedTools,
      onEvent: (e) => {
        cancelEvents.push(e);
      },
      onApprovalRequest: () => {
        waitingOnApproval = true;
        return new Promise<AgentApprovalDecision>(() => {
          // Intentionally unresolved; cancelRun() must unblock immediately.
        });
      },
    });
    while (!waitingOnApproval) {
      await Bun.sleep(2);
    }
    expect(runtime.cancelRun()).toBe(true);
    await expectAgentErrorCode(cancelPromise, "ABORTED");
    const errEvt = cancelEvents.find(
      (e): e is Extract<AgentStreamEvent, { type: "error" }> =>
        e.type === "error",
    );
    expect(errEvt?.aborted).toBe(true);
    expect(errEvt?.code).toBe("ABORTED");
  });
});
