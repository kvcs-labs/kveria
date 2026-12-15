import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { L1ExtractionBatchPlan } from "@kveria/retrieval";
import { KveriaApp } from "../../apps/desktop/src/app.tsx";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  InlineL1ExtractionPrompt,
  L1ExtractionConsentDialog,
} from "../../apps/desktop/src/workbench/index.ts";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  registerIpcHandlers,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";

const originalWindow = (globalThis as { window?: unknown }).window;
const originalFetch = globalThis.fetch;
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-l1-consent-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makePlan(options: {
  readonly isFreeLocalModel: boolean;
  readonly totalDocuments?: number;
  readonly excludedCount?: number;
}): L1ExtractionBatchPlan {
  const totalDocuments = options.totalDocuments ?? 2;
  const docs = Array.from({ length: totalDocuments }, (_, idx) => ({
    docId: `doc-${idx + 1}`,
    sourceRefId: "notes",
    relativePath: `notes/note-${idx + 1}.md`,
    canonicalPath: `notes/note-${idx + 1}.md`,
    contentSha256: "a".repeat(64),
    byteSize: 400,
    chunkCount: 1,
    estimatedInputTokens: 120,
    estimatedOutputTokens: 256,
    estimatedMinUsd: options.isFreeLocalModel ? 0 : 0.0001,
    estimatedWorstCaseUsd: options.isFreeLocalModel ? 0 : 0.0006,
    reason: "unextracted" as const,
  }));
  const excludedDocuments =
    options.excludedCount === 0
      ? []
      : [
          {
            docId: "doc-code",
            sourceRefId: "notes",
            relativePath: "notes/script.py",
            mediaKind: "text" as const,
            extension: ".py",
            reason: "excluded_raw_code" as const,
          },
        ];
  return {
    dryRun: true,
    providerId: options.isFreeLocalModel ? "builtin-local" : "cloud-provider",
    providerKind: options.isFreeLocalModel ? "local" : "cloud",
    model: options.isFreeLocalModel ? "qwen2.5-coder" : "gpt-test",
    isFreeLocalModel: options.isFreeLocalModel,
    requiresConfirmation: !options.isFreeLocalModel && totalDocuments > 0,
    displayBadge: options.isFreeLocalModel
      ? "$0 (Local / Intranet)"
      : "~$0.0002–$0.0012",
    documents: docs,
    excludedDocuments,
    excludedCount: excludedDocuments.length,
    totalDocuments,
    totalChunks: totalDocuments,
    totalEstimatedBytes: totalDocuments * 400,
    totalEstimatedInputTokens: totalDocuments * 120,
    totalEstimatedOutputTokens: totalDocuments * 256,
    estimatedMinUsd: options.isFreeLocalModel ? 0 : 0.0002,
    estimatedWorstCaseUsd: options.isFreeLocalModel ? 0 : 0.0012,
  };
}

function createInMemoryIpcPair(): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`Missing IPC handler for ${channel}`);
      }
      return await handler({}, payload);
    },
  };
  return { ipcMain, ipcRenderer };
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  globalThis.fetch = originalFetch;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("L1 extraction consent dialog & inline query-triggered prompts (KVR-0063 / #101)", () => {
  test("1. consent dialog shows scoped counts, upfront $ estimate, exclusions, and disables auto-extract for paid cloud models", () => {
    const paidPlan = makePlan({ isFreeLocalModel: false });
    const paidHtml = renderToStaticMarkup(
      <L1ExtractionConsentDialog
        open
        locale="en"
        scopeLabel="Folder: notes"
        plan={paidPlan}
        loading={false}
        error={null}
        providerConfigured
        autoExtractLocalOnly={false}
        onAutoExtractLocalOnlyChange={() => undefined}
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(paidHtml).toContain("<dialog");
    expect(paidHtml).not.toContain('role="dialog"');
    expect(paidHtml).toContain("aria-labelledby=");
    expect(paidHtml).toContain(
      'data-testid="kveria-l1-extract-consent-dialog"',
    );
    expect(paidHtml).toContain("Review L1 Semantic Extraction");
    expect(paidHtml).toContain("Folder: notes");
    expect(paidHtml).toContain(
      'data-testid="kveria-l1-extract-eligible-count"',
    );
    expect(paidHtml).toContain(">2<");
    expect(paidHtml).toContain(">1<");
    expect(paidHtml).toContain("notes/script.py");
    expect(paidHtml).toContain("Raw code file (L0 only)");
    expect(paidHtml).toContain("~$0.0002–$0.0012");
    expect(paidHtml).toContain('data-cost-usd="0.0012"');
    expect(paidHtml).toContain("Metered provider");
    expect(paidHtml).toContain("Extract 2 documents");
    expect(paidHtml).toContain(
      'data-testid="kveria-l1-extract-auto-local-toggle"',
    );
    expect(paidHtml).toContain('aria-checked="false"');
    expect(paidHtml).toContain(
      "Disabled because the active provider is a paid or cloud model.",
    );
    expect(paidHtml).toMatch(
      /data-testid="kveria-l1-extract-auto-local-toggle"[^>]*disabled=""/,
    );
    expect(paidHtml).not.toContain(
      'data-testid="kveria-l1-extract-confirm" disabled=""',
    );

    const freePlan = makePlan({ isFreeLocalModel: true });
    const freeHtml = renderToStaticMarkup(
      <L1ExtractionConsentDialog
        open
        locale="en"
        scopeLabel="Query hits"
        plan={freePlan}
        loading={false}
        error={null}
        providerConfigured
        autoExtractLocalOnly
        onAutoExtractLocalOnlyChange={() => undefined}
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(freeHtml).toContain("$0 (Local / Intranet)");
    expect(freeHtml).toContain('data-cost-usd="0"');
    expect(freeHtml).toContain("Free local/intranet model");
    expect(freeHtml).toContain('aria-checked="true"');
    expect(freeHtml).not.toMatch(
      /data-testid="kveria-l1-extract-auto-local-toggle"[^>]*disabled=""/,
    );
    expect(freeHtml).not.toContain(
      "Disabled because the active provider is a paid or cloud model.",
    );

    const zhHtml = renderToStaticMarkup(
      <L1ExtractionConsentDialog
        open
        locale="zh-CN"
        scopeLabel="整个 Vault"
        plan={paidPlan}
        loading={false}
        error={null}
        providerConfigured
        autoExtractLocalOnly={false}
        onAutoExtractLocalOnlyChange={() => undefined}
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(zhHtml).toContain("确认 L1 语义抽取");
    expect(zhHtml).toContain("预估费用");
    expect(zhHtml).toContain("自动抽取新文件");
    expect(zhHtml).toContain("计费模型");
  });

  test("2. inline query-triggered prompt offers L0 $0 answer vs. extracting N hit docs with upfront estimate", () => {
    const html = renderToStaticMarkup(
      <InlineL1ExtractionPrompt
        locale="en"
        hitDocCount={2}
        estimateBadge="~$0.0002–$0.0012"
        onAnswerNow={() => undefined}
        onExtractHits={() => undefined}
        onDismiss={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="kveria-l1-extract-inline-prompt"');
    expect(html).toContain('data-hit-count="2"');
    expect(html).toContain("2 matching documents are not L1-extracted yet");
    expect(html).toContain('data-testid="kveria-l1-extract-answer-now"');
    expect(html).toContain("Answer now from L0 text spans ($0)");
    expect(html).toContain('data-testid="kveria-l1-extract-hits-button"');
    expect(html).toContain("Extract 2 hit docs (est. ~$0.0002–$0.0012)");

    const zhHtml = renderToStaticMarkup(
      <InlineL1ExtractionPrompt
        locale="zh-CN"
        hitDocCount={3}
        estimateBadge="$0 (Local / Intranet)"
        onAnswerNow={() => undefined}
        onExtractHits={() => undefined}
      />,
    );
    expect(zhHtml).toContain("有 3 篇命中文档尚未完成 L1 抽取");
    expect(zhHtml).toContain("立即基于 L0 原文片段回答（$0）");
    expect(zhHtml).toContain("抽取 3 篇命中文档（预计 $0 (Local / Intranet)）");

    const dismissedHtml = renderToStaticMarkup(
      <InlineL1ExtractionPrompt
        locale="en"
        hitDocCount={2}
        estimateBadge="$0"
        dismissed
        onAnswerNow={() => undefined}
        onExtractHits={() => undefined}
      />,
    );
    expect(dismissedHtml).toBe("");
  });

  test("3. QCCE query surfaces prompt; answer-now dismisses at $0; extract hits opens consent, enforces local-only auto toggle, and runs only on confirm", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    store.getState().setActiveTab("evidence");
    const vaultId = store.getState().activeVault!.id;

    const paidPlan = makePlan({ isFreeLocalModel: false });
    const freePlan = makePlan({ isFreeLocalModel: true, totalDocuments: 1 });
    let nextPlan = paidPlan;
    const planRequests: unknown[] = [];
    const runRequests: Array<Record<string, unknown>> = [];
    let queryCall = 0;

    (globalThis as { window?: unknown }).window = {
      kveria: {
        queryQcce: () => {
          queryCall += 1;
          return Promise.resolve({
            vaultId,
            coverageTier: "L0_INDEXED",
            degradedToL0KeywordOnly: true,
            l0FallbackNotice:
              "Keyword match only (semantic graph not extracted yet)",
            localQueryCostUsd: 0,
            asOfCommitSeq: 1,
            headCommitSeq: 1,
            horizon: null,
            unextractedMatchedDocIds: ["doc-1", "doc-2"],
            l1ExtractPlan: paidPlan,
            evidenceCards: [
              {
                id: "card-1",
                title: "note-1.md",
                targetKind: "note",
                status: "grounded",
                sourceId: "doc-1",
                sourcePath: "notes/note-1.md",
                quote: "Alpha span",
                quoteSha256: "a".repeat(64),
                origin: "l0-fts5",
              },
              {
                id: "card-2",
                title: "note-2.md",
                targetKind: "note",
                status: "grounded",
                sourceId: "doc-2",
                sourcePath: "notes/note-2.md",
                quote: "Beta span",
                quoteSha256: "b".repeat(64),
                origin: "l0-fts5",
              },
            ],
          });
        },
        vaultExtractPlan: (request: unknown) => {
          planRequests.push(request);
          return Promise.resolve({
            vaultId,
            plan: nextPlan,
            providerConfigured: true,
            autoExtractPolicy: {
              allowed: nextPlan.isFreeLocalModel,
              reason: nextPlan.isFreeLocalModel
                ? "allowed_local_free"
                : "blocked_paid_or_cloud_provider",
              isFreeLocalModel: nextPlan.isFreeLocalModel,
            },
          });
        },
        vaultExtractRun: (request: unknown) => {
          const req = request as Record<string, unknown>;
          runRequests.push(req);
          const scope = req.scope as { readonly docIds?: readonly string[] };
          return Promise.resolve({
            vaultId,
            jobId: "l1job-1",
            trigger: "on-demand",
            status: "completed",
            plan: nextPlan,
            processedDocIds: scope.docIds ?? ["doc-1", "doc-2"],
            skippedDuplicateDocIds: [],
            failedDocs: [],
            cancelledDocIds: [],
            actualUsd: 0.001,
            startedAt: "2026-12-15T00:00:00.000Z",
            finishedAt: "2026-12-15T00:00:01.000Z",
          });
        },
      },
    };

    const result = await store.getState().runQcceQuery({
      question: "semantic query",
    });
    expect(result).not.toBeNull();
    expect(store.getState().qcceUnextractedMatchedDocIds).toEqual([
      "doc-1",
      "doc-2",
    ]);
    expect(store.getState().l1HitExtractPlan?.totalDocuments).toBe(2);
    expect(runRequests).toHaveLength(0);

    const evidenceHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(evidenceHtml).toContain(
      'data-testid="kveria-l1-extract-inline-prompt"',
    );
    expect(evidenceHtml).toContain(
      "2 matching documents are not L1-extracted yet",
    );
    expect(evidenceHtml).toContain("Answer now from L0 text spans ($0)");
    expect(evidenceHtml).toContain("Extract 2 hit docs");
    expect(runRequests).toHaveLength(0);

    // Answer now dismisses the prompt at $0 with zero extraction calls.
    store.getState().answerQcceHitsFromL0Now();
    expect(store.getState().l1ExtractPromptDismissed).toBe(true);
    const dismissedHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(dismissedHtml).not.toContain(
      'data-testid="kveria-l1-extract-inline-prompt"',
    );
    expect(runRequests).toHaveLength(0);

    // Re-query restores prompt, then Extract hits opens consent with scoped doc IDs.
    await store.getState().runQcceQuery({ question: "semantic query" });
    expect(queryCall).toBe(2);
    await store.getState().extractQcceHitDocs();
    expect(planRequests.length).toBe(1);
    const scope = (
      planRequests[0] as {
        readonly scope?: { readonly docIds?: readonly string[] };
      }
    ).scope;
    expect(scope?.docIds).toEqual(["doc-1", "doc-2"]);
    expect(store.getState().l1ExtractDialogOpen).toBe(true);
    expect(store.getState().l1ExtractPlan?.isFreeLocalModel).toBe(false);
    expect(runRequests).toHaveLength(0);

    // Paid provider can never enable local-only auto-extract toggle.
    store.getState().setL1AutoExtractLocalOnly(true);
    expect(store.getState().l1AutoExtractLocalOnly).toBe(false);

    const consentHtml = renderToStaticMarkup(<KveriaApp store={store} />);
    expect(consentHtml).toContain(
      'data-testid="kveria-l1-extract-consent-dialog"',
    );
    expect(consentHtml).toContain("~$0.0002–$0.0012");
    expect(consentHtml).toContain("Extract 2 documents");
    expect(runRequests).toHaveLength(0);

    const confirmed = await store.getState().confirmL1Extract();
    expect(confirmed).toBe(true);
    expect(runRequests).toHaveLength(1);
    const runReq = runRequests[0]!;
    expect(runReq.confirmed).toBe(true);
    expect(runReq.trigger).toBe("on-demand");
    expect(
      (runReq.scope as { readonly docIds?: readonly string[] }).docIds,
    ).toEqual(["doc-1", "doc-2"]);
    expect(store.getState().l1ExtractDialogOpen).toBe(false);
    expect(store.getState().l1ExtractNotice).toContain("2 processed");
    expect(store.getState().qcceUnextractedMatchedDocIds).toEqual([]);

    // Free local/intranet model allows opt-in auto-extract toggle.
    nextPlan = freePlan;
    await store.getState().openL1ExtractConsent({
      kind: "folder",
      label: "notes/archive",
      parentDir: "notes/archive",
    });
    const folderScope = (
      planRequests[1] as {
        readonly scope?: { readonly parentDir?: string };
      }
    ).scope;
    expect(folderScope?.parentDir).toBe("notes/archive");
    store.getState().setL1AutoExtractLocalOnly(true);
    expect(store.getState().l1AutoExtractLocalOnly).toBe(true);
    store.getState().closeL1ExtractConsent();
    expect(store.getState().l1ExtractDialogOpen).toBe(false);
  });

  test("4. Electron IPC vaultExtractPlan/Run validates scope/provider, enforces paid consent, and extracts into KVCS", async () => {
    const tempDir = makeTempDir();
    const env = {
      HOME: join(tempDir, "home"),
      XDG_CONFIG_HOME: join(tempDir, "xdg-config"),
      XDG_DATA_HOME: join(tempDir, "xdg-data"),
      XDG_STATE_HOME: join(tempDir, "xdg-state"),
      XDG_CACHE_HOME: join(tempDir, "xdg-cache"),
      KVERIA_CONFIG_PATH: join(tempDir, "kveria-config"),
      KVERIA_VAULT_PATH: join(tempDir, "kveria-vaults"),
      KVERIA_DATA_PATH: join(tempDir, "kveria-data"),
      KVERIA_STATE_PATH: join(tempDir, "kveria-state"),
      KVERIA_CACHE_PATH: join(tempDir, "kveria-cache"),
    } as const;
    const notesDir = join(tempDir, "notes");
    mkdirSync(join(notesDir, "archive"), { recursive: true });
    writeFileSync(
      join(notesDir, "archive", "alpha.md"),
      "Apollo mission uses Doyle TMS for justification tracking.",
      "utf8",
    );
    writeFileSync(
      join(notesDir, "archive", "tool.py"),
      "def tool():\n    return 'raw code'\n",
      "utf8",
    );
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-15T10:00:00.000Z",
    });
    try {
      const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
      registerIpcHandlers(ipcMain, host);
      const api = createKveriaPreloadApi(ipcRenderer);
      await api.completeOnboarding({
        locale: "en",
        theme: "light",
        createQuickstart: true,
        vaultName: "Extract IPC Vault",
        vaultRootUri: notesDir,
      });
      const vaultId = "extract-ipc-vault";
      const cloudProvider = {
        id: "cloud-provider",
        kind: "cloud" as const,
        baseUrl: "https://api.example.test/v1",
        model: "gpt-test",
        featureFlags: {
          toolCalling: false,
          structuredJson: false,
          vision: false,
          prefixCacheHint: true,
        },
        pricing: {
          inputUsdPerMillion: 1,
          cachedInputUsdPerMillion: 0.25,
          outputUsdPerMillion: 3,
        },
      };
      const localProvider = {
        id: "builtin-local",
        kind: "local" as const,
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "qwen-local",
        featureFlags: {
          toolCalling: false,
          structuredJson: false,
          vision: false,
          prefixCacheHint: true,
        },
      };

      const planRes = await api.vaultExtractPlan({
        vaultId,
        scope: { parentDir: "archive" },
        provider: cloudProvider,
      });
      expect(planRes.vaultId).toBe(vaultId);
      expect(planRes.plan.totalDocuments).toBe(1);
      expect(planRes.plan.excludedCount).toBe(0);
      expect(planRes.plan.requiresConfirmation).toBe(true);
      expect(planRes.providerConfigured).toBe(true);
      expect(planRes.autoExtractPolicy.allowed).toBe(false);

      let fetchCalls = 0;
      globalThis.fetch = (() => {
        fetchCalls += 1;
        return Promise.resolve(
          Response.json({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    entities: [
                      {
                        name: "Apollo",
                        type: "project",
                        quote: "Apollo mission uses Doyle TMS",
                      },
                    ],
                    assertions: [],
                  }),
                },
              },
            ],
          }),
        );
      }) as unknown as typeof fetch;

      // Paid run without explicit confirmation fails closed and never hits network.
      let paidRunError: unknown;
      try {
        await api.vaultExtractRun({
          vaultId,
          scope: { parentDir: "archive" },
          provider: cloudProvider,
          confirmed: false,
        });
      } catch (error: unknown) {
        paidRunError = error;
      }
      expect(paidRunError).toMatchObject({
        code: "COST_CONFIRMATION_DECLINED",
      });
      expect(fetchCalls).toBe(0);

      // Free local run needs no paid confirmation and commits grounded L1 ops.
      const runRes = await api.vaultExtractRun({
        vaultId,
        scope: { parentDir: "archive" },
        provider: localProvider,
        confirmed: false,
        trigger: "batch",
      });
      expect(runRes.status).toBe("completed");
      expect(runRes.processedDocIds).toHaveLength(1);
      expect(runRes.actualUsd).toBe(0);
      expect(fetchCalls).toBe(1);

      const postPlan = await api.vaultExtractPlan({
        vaultId,
        scope: { parentDir: "archive" },
        provider: localProvider,
      });
      expect(postPlan.plan.totalDocuments).toBe(0);

      // Scope docIds allowlist resolves cleanly through schema validation.
      const scopedPlan = await api.vaultExtractPlan({
        vaultId,
        scope: { docIds: ["__proto__"] },
        provider: localProvider,
      });
      expect(scopedPlan.plan.totalDocuments).toBe(0);
    } finally {
      host.dispose();
    }
  });
});
