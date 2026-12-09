import { afterEach, describe, expect, test } from "bun:test";
import {
  AgentRuntimeError,
  assertWithinBudgetCaps,
  compileThreeZoneContext,
  computeQuoteHash,
  createBuiltInAgentRuntime,
  estimateAgentTurnCost,
  estimateUtf8Tokens,
  invokeOpenAiCompatibleChat,
  openVaultDatabase,
  type AgentBudgetPolicy,
  type AgentErrorCode,
  type AgentProviderConfig,
  type EvidenceCard,
  type HostScopedFetchFn,
  type PluginCredentialHandle,
} from "@kveria/core";

const activeServers: Array<{ stop(closeActiveConnections?: boolean): void }> =
  [];

afterEach(() => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    server?.stop(true);
  }
});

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
    expect(
      messages.some(
        (m) => m.role === "system" && m.content.includes("src-kvcs"),
      ),
    ).toBe(true);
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
});
