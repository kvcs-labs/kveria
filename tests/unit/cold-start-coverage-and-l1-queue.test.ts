import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentRuntimeError,
  buildOpenAiMessagesFromThreeZone,
  classifyL1Eligibility,
  compileThreeZoneContext,
  computeQuoteHash,
  createTranslator,
  fromProjectionCoverageTier,
  toProjectionCoverageTier,
  type AgentBudgetPolicy,
  type AgentProviderConfig,
  type VaultManifest,
} from "@kveria/core";
import {
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileVault,
} from "@kveria/storage";
import {
  buildZone2SnapshotWithL0Fallback,
  computeQueryCoverage,
  computeVaultCoverage,
  createL1ExtractionQueue,
  enqueueL1Extraction,
  estimateL1ExtractionBatch,
  evaluateAutoExtractPolicy,
  formatL0SpansForTrailingTurn,
  handleReconcileL1Extraction,
  isFreeLocalProvider,
  runKvcsQcceQuery,
  selectDeterministicL0Spans,
  UNEXTRACTED_SOURCE_SPAN_TAG,
  type L1ExtractionProgressEvent,
} from "@kveria/retrieval";
import { createBuiltInAgentRuntime } from "@kveria/agent";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-cold-start-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeManifest(rootDir: string, id = "cold-start-vault"): VaultManifest {
  return {
    schemaVersion: 1,
    id,
    name: "Cold Start Test Vault",
    createdAt: "2026-12-14T00:00:00.000Z",
    relocationHint: "prompt",
    sources: [
      {
        id: "src-main",
        label: "Main",
        rootUri: rootDir,
        includeGlobs: ["**/*"],
        excludeGlobs: ["**/vault.sqlite*"],
      },
    ],
  };
}

function makeCloudProvider(
  baseUrl = "https://api.example.test/v1",
): AgentProviderConfig {
  return {
    id: "cloud-metered",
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
  };
}

function makeLocalFreeProvider(
  baseUrl = "http://127.0.0.1:11434/v1",
  kind: "local" | "intranet" = "local",
): AgentProviderConfig {
  return {
    id: `${kind}-qwen`,
    kind,
    baseUrl,
    model: "qwen2.5-14b-instruct",
    featureFlags: {
      toolCalling: false,
      structuredJson: false,
      vision: false,
      prefixCacheHint: true,
    },
  };
}

function makeBudgetPolicy(): AgentBudgetPolicy {
  return {
    confirmationThresholdUsd: 0.05,
    perTurnUsdCap: 0.5,
    perSessionUsdCap: 1.0,
    maxToolLoopSteps: 2,
    maxOutputTokens: 256,
    dialogueBudgetBytes: 8192,
  };
}

function makeDeterministicClock(startMs = 1_765_000_000_000): () => string {
  let tick = 0;
  return () => {
    const iso = new Date(startMs + tick * 1000).toISOString();
    tick += 1;
    return iso;
  };
}

async function expectAgentRejection(
  promise: Promise<unknown>,
  expectedCode: "COST_CONFIRMATION_DECLINED" | "BUDGET_CAP_EXCEEDED",
): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AgentRuntimeError);
    expect((error as AgentRuntimeError).code).toBe(expectedCode);
    return;
  }
  throw new Error(`Expected AgentRuntimeError(${expectedCode}), but resolved.`);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Cold-Start 3-Tier L0/L1 Coverage, Costed L1 Queue & Deterministic L0 Spans", () => {
  test("classifies default L1 exclusions (.py, .js, .jsx, .ts, .tsx, .cpp, .c, .h, .xlsx) and computes 3-tier Vault coverage", async () => {
    const dir = makeTempDir();
    const root = join(dir, "vault-root");
    mkdirSync(join(root, "notes"), { recursive: true });
    mkdirSync(join(root, "code"), { recursive: true });
    mkdirSync(join(root, "data"), { recursive: true });

    writeFileSync(
      join(root, "notes", "alpha.md"),
      "# Alpha\n\nApollo mission uses Doyle TMS for justification tracking.",
      "utf8",
    );
    writeFileSync(
      join(root, "notes", "beta.txt"),
      "Beta note describes QCCE retrieval closure and K-5 quote hashes.",
      "utf8",
    );
    writeFileSync(
      join(root, "code", "runner.py"),
      "def run_apollo():\n    return 'python code L0 only'\n",
      "utf8",
    );
    writeFileSync(
      join(root, "code", "widget.js"),
      "export function renderApollo() { return 'js'; }\n",
      "utf8",
    );
    writeFileSync(
      join(root, "code", "panel.jsx"),
      "export const Panel = () => <div />;\n",
      "utf8",
    );
    writeFileSync(
      join(root, "code", "engine.ts"),
      "export const apolloEngineVersion = 1;\n",
      "utf8",
    );
    writeFileSync(
      join(root, "code", "view.tsx"),
      "export const View = () => null;\n",
      "utf8",
    );
    writeFileSync(
      join(root, "code", "kernel.cpp"),
      "int apollo_kernel() { return 0; }\n",
      "utf8",
    );
    writeFileSync(
      join(root, "code", "driver.c"),
      "int driver_init(void) { return 0; }\n",
      "utf8",
    );
    writeFileSync(
      join(root, "code", "driver.h"),
      "int driver_init(void);\n",
      "utf8",
    );
    writeFileSync(
      join(root, "data", "budget.xlsx"),
      "PK\u0003\u0004binary-spreadsheet-header",
      "utf8",
    );

    const db = await openVaultDatabase({
      filename: join(dir, "vault.sqlite"),
      nowIso: makeDeterministicClock(),
    });
    const ledger = await openKvcsVaultLedger({
      repoId: "cold-start-vault",
      database: db,
    });

    try {
      const manifest = makeManifest(root);
      let docSeq = 0;
      const reconcile1 = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso: makeDeterministicClock(),
        idGenerator: () => {
          docSeq += 1;
          return `doc:${docSeq}`;
        },
      });

      const neededPaths = reconcile1.changes
        .filter((c) => c.llmExtractionNeeded)
        .map((c) => c.relativePath)
        .sort();
      expect(neededPaths).toEqual(["notes/alpha.md", "notes/beta.txt"]);

      // Verify raw code files are still L0-indexed in FTS5 while excluded from L1.
      const pythonHits = db.searchChunksFts("run_apollo");
      const cppHits = db.searchChunksFts("apollo_kernel");
      expect(pythonHits.length).toBe(1);
      expect(cppHits.length).toBe(1);

      expect(
        classifyL1Eligibility({
          relativePath: "code/runner.py",
          mediaKind: "text",
        }),
      ).toMatchObject({ eligible: false, reason: "excluded_raw_code" });
      expect(
        classifyL1Eligibility({
          relativePath: "data/budget.xlsx",
          mediaKind: "other",
        }),
      ).toMatchObject({ eligible: false, reason: "excluded_spreadsheet" });

      // Tier 1: L0_INDEXED
      const cov0 = computeVaultCoverage({
        database: db,
        ledger,
        reconcileResult: reconcile1,
      });
      expect(cov0.tier).toBe("L0_INDEXED");
      expect(cov0.projectionCoverage).toBe("L0_ONLY");
      expect(toProjectionCoverageTier(cov0.tier)).toBe("L0_ONLY");
      expect(fromProjectionCoverageTier("L0_ONLY")).toBe("L0_INDEXED");
      expect(cov0.l0Count).toBe(11);
      expect(cov0.l1EligibleCount).toBe(2);
      expect(cov0.l1Count).toBe(0);
      expect(cov0.excludedCount).toBe(9);
      expect(cov0.pendingL1Count).toBe(2);
      expect(cov0.llmExtractionNeededCount).toBe(2);
      expect(cov0.disclosure.code).toBe("COVERAGE_L0_INDEXED");
      expect(cov0.disclosure.message).toContain("0 of 2");

      const cov0Zh = computeVaultCoverage({
        database: db,
        ledger,
        locale: "zh-CN",
      });
      const tZh = createTranslator("zh-CN");
      expect(cov0Zh.disclosure.badgeLabel).toBe(
        tZh("coverageL0IndexedBadge", { l0Count: 11 }),
      );

      // Extract ONLY notes/alpha.md into KVCS -> L1_PARTIAL
      const alphaLocator = db
        .listAllLocators()
        .find((l) => l.relativePath === "notes/alpha.md")!;
      const alphaText =
        "# Alpha\n\nApollo mission uses Doyle TMS for justification tracking.";
      const spanAlpha = ledger.core.spanForSubstring({
        docId: alphaLocator.docId,
        blockId: `${alphaLocator.docId}#0`,
        text: alphaText,
        needle: "Apollo mission uses Doyle TMS",
      });

      ledger.appendCommit({
        ops: [
          {
            op_id: "op:e-apollo",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:apollo",
            payload: { entity_type: "project" },
            evidence: { ...spanAlpha },
          },
          {
            op_id: "op:n-apollo",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:apollo",
            payload: { entity_id: "ent:apollo", display_text: "Apollo" },
            evidence: { ...spanAlpha },
          },
        ],
      });

      const covPartial = computeVaultCoverage({ database: db, ledger });
      expect(covPartial.tier).toBe("L1_PARTIAL");
      expect(covPartial.projectionCoverage).toBe("L1_PARTIAL");
      expect(covPartial.l1Count).toBe(1);
      expect(covPartial.pendingL1Count).toBe(1);
      expect(covPartial.disclosure.code).toBe("COVERAGE_L1_PARTIAL");

      // Query hitting both extracted alpha and unextracted beta/code reports honest query disclosure.
      const betaLocator = db
        .listAllLocators()
        .find((l) => l.relativePath === "notes/beta.txt")!;
      const pyLocator = db
        .listAllLocators()
        .find((l) => l.relativePath === "code/runner.py")!;
      const qCov = computeQueryCoverage({
        database: db,
        ledger,
        matchedDocIds: [alphaLocator.docId, betaLocator.docId, pyLocator.docId],
      });
      expect(qCov.extractedMatchedDocIds).toEqual([alphaLocator.docId]);
      expect(qCov.unextractedMatchedDocIds).toEqual([betaLocator.docId]);
      expect(qCov.excludedMatchedDocIds).toEqual([pyLocator.docId]);
      expect(qCov.includesUnextractedHits).toBe(true);
      expect(qCov.disclosure.code).toBe("COVERAGE_QUERY_INCLUDES_UNEXTRACTED");

      const qcceRes = runKvcsQcceQuery({
        ledger,
        database: db,
        question: "QCCE",
      });
      expect(qcceRes.coverage.tier).toBe("L1_PARTIAL");
      expect(qcceRes.coverage.includesUnextractedHits).toBe(true);
      expect(qcceRes.coverage.unextractedMatchedDocIds).toEqual([
        betaLocator.docId,
      ]);

      // Extract notes/beta.txt -> L1_COMPLETE (raw code & xlsx remain excluded!)
      const betaText =
        "Beta note describes QCCE retrieval closure and K-5 quote hashes.";
      const spanBeta = ledger.core.spanForSubstring({
        docId: betaLocator.docId,
        blockId: `${betaLocator.docId}#0`,
        text: betaText,
        needle: "QCCE retrieval closure",
      });
      ledger.appendCommit({
        ops: [
          {
            op_id: "op:e-qcce",
            op_kind: "ADD_ENTITY",
            scope_id: "scope:main",
            target_id: "ent:qcce",
            payload: { entity_type: "system" },
            evidence: { ...spanBeta },
          },
          {
            op_id: "op:n-qcce",
            op_kind: "ADD_NAME",
            scope_id: "scope:main",
            target_id: "name:qcce",
            payload: { entity_id: "ent:qcce", display_text: "QCCE" },
            evidence: { ...spanBeta },
          },
        ],
      });

      const covComplete = computeVaultCoverage({ database: db, ledger });
      expect(covComplete.tier).toBe("L1_COMPLETE");
      expect(covComplete.projectionCoverage).toBe("L1_COMPLETE");
      expect(covComplete.l1Count).toBe(2);
      expect(covComplete.l1EligibleCount).toBe(2);
      expect(covComplete.pendingL1Count).toBe(0);
      expect(covComplete.excludedCount).toBe(9);
      expect(covComplete.disclosure.code).toBe("COVERAGE_L1_COMPLETE");

      // Zero-change reconcile on L1_COMPLETE preserves llmExtractionNeededCount === 0
      const reconcileNoop = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso: makeDeterministicClock(1_765_002_000_000),
      });
      const covCompleteNoop = computeVaultCoverage({
        database: db,
        ledger,
        reconcileResult: reconcileNoop,
      });
      expect(covCompleteNoop.llmExtractionNeededCount).toBe(0);
    } finally {
      db.close();
    }
  });

  test("enforces strict Option 2A zero-surprise-cost rules, dry-run estimation, on-demand queue, and cancellation", async () => {
    const dir = makeTempDir();
    const root = join(dir, "vault-root");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "doc1.md"),
      "Document one discusses KVCS Merkle commits and Doyle justifications.",
      "utf8",
    );
    writeFileSync(
      join(root, "doc2.md"),
      "Document two discusses QCCE closure and diversity packing.",
      "utf8",
    );
    writeFileSync(
      join(root, "doc3.md"),
      "Document three discusses Wheel-TS Zone 1 prefix caching.",
      "utf8",
    );
    writeFileSync(
      join(root, "script.py"),
      "print('excluded from L1 extraction')\n",
      "utf8",
    );

    const db = await openVaultDatabase({
      filename: join(dir, "queue-vault.sqlite"),
      nowIso: makeDeterministicClock(),
    });
    const ledger = await openKvcsVaultLedger({
      repoId: "queue-vault",
      database: db,
    });

    try {
      const manifest = makeManifest(root, "queue-vault");
      let seq = 0;
      const reconcileRes = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso: makeDeterministicClock(),
        idGenerator: () => {
          seq += 1;
          return `doc:${seq}`;
        },
      });

      const cloudProvider = makeCloudProvider();
      const localProvider = makeLocalFreeProvider(
        "http://127.0.0.1:11434/v1",
        "local",
      );
      const intranetProvider = makeLocalFreeProvider(
        "http://intranet.internal/v1",
        "intranet",
      );

      expect(isFreeLocalProvider(cloudProvider)).toBe(false);
      expect(isFreeLocalProvider(localProvider)).toBe(true);
      expect(isFreeLocalProvider(intranetProvider)).toBe(true);

      // 1. Dry-run planning surfaces token counts and USD vs $0 (Local / Intranet)
      const cloudPlan = estimateL1ExtractionBatch({
        database: db,
        provider: cloudProvider,
        ledger,
        reconcileResult: reconcileRes,
      });
      expect(cloudPlan.dryRun).toBe(true);
      expect(cloudPlan.totalDocuments).toBe(3);
      expect(cloudPlan.excludedDocuments.map((d) => d.relativePath)).toEqual([
        "script.py",
      ]);
      expect(cloudPlan.isFreeLocalModel).toBe(false);
      expect(cloudPlan.requiresConfirmation).toBe(true);
      expect(cloudPlan.estimatedWorstCaseUsd).toBeGreaterThan(0);
      expect(cloudPlan.totalEstimatedInputTokens).toBeGreaterThan(0);
      expect(cloudPlan.displayBadge).toMatch(/^~\$\d+\.\d+–\$\d+\.\d+$/);

      const localPlan = estimateL1ExtractionBatch({
        database: db,
        provider: localProvider,
        ledger,
        reconcileResult: reconcileRes,
      });
      expect(localPlan.isFreeLocalModel).toBe(true);
      expect(localPlan.requiresConfirmation).toBe(false);
      expect(localPlan.estimatedMinUsd).toBe(0);
      expect(localPlan.estimatedWorstCaseUsd).toBe(0);
      expect(localPlan.displayBadge).toBe("$0 (Local / Intranet)");

      // 2. Option 2A policy checks: never auto-spend paid cloud tokens!
      expect(
        evaluateAutoExtractPolicy(cloudProvider, {
          allowAutoExtractLocalOnly: true,
        }),
      ).toEqual({
        allowed: false,
        reason: "blocked_paid_or_cloud_provider",
        isFreeLocalModel: false,
      });
      expect(
        evaluateAutoExtractPolicy(localProvider, {
          allowAutoExtractLocalOnly: false,
        }),
      ).toEqual({
        allowed: false,
        reason: "disabled_by_policy",
        isFreeLocalModel: true,
      });
      expect(
        evaluateAutoExtractPolicy(localProvider, {
          allowAutoExtractLocalOnly: true,
        }),
      ).toEqual({
        allowed: true,
        reason: "allowed_local_free",
        isFreeLocalModel: true,
      });

      let paidExtractorCalls = 0;
      const paidQueue = createL1ExtractionQueue({
        database: db,
        provider: cloudProvider,
        ledger,
        concurrency: 2,
        extractor: () => {
          paidExtractorCalls += 1;
          return Promise.resolve({ actualUsd: 0.001 });
        },
      });

      // File drop auto-trigger on paid cloud provider must NEVER auto-run.
      const autoPaidAttempt = await handleReconcileL1Extraction({
        database: db,
        provider: cloudProvider,
        reconcileResult: reconcileRes,
        autoExtractPolicy: { allowAutoExtractLocalOnly: true },
        queue: paidQueue,
        ledger,
      });
      expect(autoPaidAttempt.autoEnqueued).toBe(false);
      expect(autoPaidAttempt.policyDecision.reason).toBe(
        "blocked_paid_or_cloud_provider",
      );
      expect(paidExtractorCalls).toBe(0);

      // Direct auto trigger on paid queue must throw COST_CONFIRMATION_DECLINED.
      await expectAgentRejection(
        enqueueL1Extraction(paidQueue, {
          trigger: "auto",
          reconcileResult: reconcileRes,
          autoExtractPolicy: { allowAutoExtractLocalOnly: true },
        }),
        "COST_CONFIRMATION_DECLINED",
      );
      expect(paidExtractorCalls).toBe(0);

      // Declined confirmation or budget cap violation on manual batch must not call extractor.
      await expectAgentRejection(
        paidQueue.enqueue({
          trigger: "batch",
          onConfirmCost: () => false,
        }),
        "COST_CONFIRMATION_DECLINED",
      );
      await expectAgentRejection(
        paidQueue.enqueue({
          trigger: "batch",
          confirmed: true,
          maxBudgetUsd: 0.000_001,
        }),
        "BUDGET_CAP_EXCEEDED",
      );
      expect(paidExtractorCalls).toBe(0);

      // 3. Query-triggered on-demand extraction of 1 hit doc with explicit confirmation
      const doc1Id = cloudPlan.documents[0]!.docId;
      const progressEvents: L1ExtractionProgressEvent[] = [];
      const onDemandJob = await paidQueue.enqueue({
        trigger: "on-demand",
        docIds: [doc1Id],
        onConfirmCost: (plan) => {
          expect(plan.totalDocuments).toBe(1);
          expect(plan.documents[0]!.docId).toBe(doc1Id);
          return true;
        },
        onProgress: (ev) => progressEvents.push(ev),
      });
      const onDemandRes = await onDemandJob.promise;
      expect(onDemandRes.status).toBe("completed");
      expect(onDemandRes.processedDocIds).toEqual([doc1Id]);
      expect(onDemandRes.actualUsd).toBe(0.001);
      expect(paidExtractorCalls).toBe(1);
      expect(progressEvents.some((e) => e.status === "running")).toBe(true);
      expect(progressEvents.at(-1)?.status).toBe("completed");

      // Coverage is now L1_PARTIAL (1 of 3 extracted).
      expect(computeVaultCoverage({ database: db, ledger }).tier).toBe(
        "L1_PARTIAL",
      );

      // 4. Cancellation / Abort on remaining 2 docs with concurrency = 1
      let activeDuringCancel = 0;
      let startedCancelDocs = 0;
      const cancelQueue = createL1ExtractionQueue({
        database: db,
        provider: localProvider,
        ledger,
        concurrency: 1,
        extractor: async (_item, signal) => {
          startedCancelDocs += 1;
          activeDuringCancel += 1;
          try {
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(resolve, 200);
              signal.addEventListener(
                "abort",
                () => {
                  clearTimeout(timer);
                  reject(new DOMException("Aborted", "AbortError"));
                },
                { once: true },
              );
            });
          } finally {
            activeDuringCancel -= 1;
          }
        },
      });

      const cancellableJob = await cancelQueue.enqueue({
        trigger: "batch",
      });
      expect(cancellableJob.plan.totalDocuments).toBe(2);
      await new Promise((r) => setTimeout(r, 10));
      expect(activeDuringCancel).toBeLessThanOrEqual(1);
      expect(cancellableJob.cancel()).toBeUndefined();
      const cancelResult = await cancellableJob.promise;
      expect(cancelResult.status).toBe("cancelled");
      expect(cancelResult.cancelledDocIds.length).toBe(2);
      expect(startedCancelDocs).toBe(1);

      // 5. Free local opt-in auto-extract completes remaining docs to L1_COMPLETE at $0
      const autoLocalQueue = createL1ExtractionQueue({
        database: db,
        provider: localProvider,
        ledger,
        concurrency: 2,
        extractor: (item) => {
          const firstChunk = item.chunks[0]!;
          return Promise.resolve({
            actualUsd: 0,
            kvcsOps: [
              {
                op_id: `op:auto:${item.docId}`,
                op_kind: "ADD_ENTITY",
                scope_id: "scope:main",
                target_id: `ent:${item.docId}`,
                payload: { entity_type: "topic" },
                evidence: {
                  doc_id: item.docId,
                  block_id: firstChunk.chunkId,
                  char_start: firstChunk.startOffset,
                  char_end: firstChunk.endOffset,
                  quote: firstChunk.content,
                  quote_sha256: firstChunk.quoteSha256,
                },
              },
            ],
          });
        },
      });

      const autoLocalRes = await handleReconcileL1Extraction({
        database: db,
        provider: localProvider,
        reconcileResult: reconcileRes,
        autoExtractPolicy: { allowAutoExtractLocalOnly: true },
        queue: autoLocalQueue,
        ledger,
      });
      expect(autoLocalRes.autoEnqueued).toBe(true);
      const finishedJob = await autoLocalRes.job!.promise;
      expect(finishedJob.status).toBe("completed");
      expect(finishedJob.processedDocIds).toHaveLength(2);
      expect(finishedJob.actualUsd).toBe(0);

      const finalCoverage = computeVaultCoverage({ database: db, ledger });
      expect(finalCoverage.tier).toBe("L1_COMPLETE");
      expect(finalCoverage.l1Count).toBe(3);
      expect(finalCoverage.pendingL1Count).toBe(0);

      // Editing doc2.md marks it stale & pending re-extraction again.
      writeFileSync(
        join(root, "doc2.md"),
        "Document two updated with new retrieval benchmarks.",
        "utf8",
      );
      const reconcileEdit = reconcileVault({
        manifest,
        database: db,
        ledger,
        nowIso: makeDeterministicClock(1_765_001_000_000),
      });
      const editedCoverage = computeVaultCoverage({
        database: db,
        ledger,
        reconcileResult: reconcileEdit,
      });
      expect(editedCoverage.tier).toBe("L1_PARTIAL");
      expect(editedCoverage.pendingL1Count).toBe(1);
    } finally {
      db.close();
    }
  });

  test("selects deterministic (docId, startOffset) [unextracted-source-span] L0 spans within byte cap and injects cleanly into trailing Zone 2", async () => {
    const dir = makeTempDir();
    const root = join(dir, "vault-root");
    mkdirSync(root, { recursive: true });

    const docZText =
      "Zebra protocol details.\n\n" +
      "Apollo telemetry uses deterministic spans.\n\n" +
      "Closing section of zebra.";
    const docAText = [
      "Section 0: " + "A".repeat(950) + " apollo baseline.",
      "Section 1: " + "B".repeat(950) + " apollo secondary.",
    ].join("\n\n");
    const codePyText =
      "def sync_apollo():\n    return 'apollo python symbol'\n";

    writeFileSync(join(root, "z-note.md"), docZText, "utf8");
    writeFileSync(join(root, "a-note.md"), docAText, "utf8");
    writeFileSync(join(root, "tool.py"), codePyText, "utf8");

    const db = await openVaultDatabase({
      filename: join(dir, "spans.sqlite"),
      nowIso: makeDeterministicClock(),
    });

    try {
      const manifest = makeManifest(root, "spans-vault");
      reconcileVault({
        manifest,
        database: db,
        nowIso: makeDeterministicClock(),
        idGenerator: (() => {
          const map: Record<string, string> = {};
          let n = 0;
          return () => {
            n += 1;
            const id = `doc-${String(n).padStart(2, "0")}`;
            map[id] = id;
            return id;
          };
        })(),
      });

      const result = selectDeterministicL0Spans({
        query: "apollo",
        database: db,
        manifest,
        topK: 10,
        maxBytes: 3200,
      });

      expect(result.spans.length).toBeGreaterThanOrEqual(2);
      expect(result.totalFormattedBytes).toBeLessThanOrEqual(3200);

      // Verify strict deterministic (docId ASC, startOffset ASC) sorting
      for (let i = 1; i < result.spans.length; i += 1) {
        const prev = result.spans[i - 1]!;
        const curr = result.spans[i]!;
        const cmpDoc = prev.docId.localeCompare(curr.docId);
        expect(cmpDoc <= 0).toBe(true);
        if (prev.docId === curr.docId) {
          expect(prev.startOffset).toBeLessThanOrEqual(curr.startOffset);
        }
      }

      // Every unextracted span carries [unextracted-source-span] + SHA-256 attribution
      for (const span of result.spans) {
        expect(span.tag).toBe(UNEXTRACTED_SOURCE_SPAN_TAG);
        expect(span.quoteSha256).toBe(computeQuoteHash(span.quote));
        expect(span.endOffset).toBeGreaterThan(span.startOffset);
      }

      const formatted = formatL0SpansForTrailingTurn(result.spans);
      expect(formatted).toContain("[unextracted-source-span]");
      expect(formatted).toContain("quoteSha256=");

      // Verify tight byte cap clips cleanly without overflowing maxBytes
      const tinyCap = selectDeterministicL0Spans({
        query: "apollo",
        database: db,
        topK: 5,
        maxBytes: 240,
      });
      expect(tinyCap.totalFormattedBytes).toBeLessThanOrEqual(240);
      expect(tinyCap.spans.length).toBe(1);
      expect(tinyCap.truncated).toBe(true);
      expect(tinyCap.spans[0]!.quoteSha256).toBe(
        computeQuoteHash(tinyCap.spans[0]!.quote),
      );

      // Verify Three-Zone trailing injection leaves Zone 1 and historical turns untouched
      const rules = [
        "You are Kveria.",
        "Always disclose cold-start L0 coverage honestly.",
      ];
      const zone2Facts = buildZone2SnapshotWithL0Fallback({
        baseFacts: [{ key: "vault", value: "spans-vault" }],
        spanResult: result,
      });

      const turn1Compiled = compileThreeZoneContext({
        frozenSystemRules: rules,
        semiStaticFacts: [],
        dialogue: [
          { id: "u1", role: "user", content: "First question" },
          { id: "a1", role: "assistant", content: "First answer" },
        ],
        dialogueBudgetBytes: 8192,
      });
      const turn2Compiled = compileThreeZoneContext({
        frozenSystemRules: rules,
        semiStaticFacts: zone2Facts,
        dialogue: [
          { id: "u1", role: "user", content: "First question" },
          { id: "a1", role: "assistant", content: "First answer" },
          { id: "u2", role: "user", content: "What does apollo do?" },
        ],
        dialogueBudgetBytes: 8192,
      });

      expect(turn2Compiled.zone1Sha256).toBe(turn1Compiled.zone1Sha256);
      const wireMessages = buildOpenAiMessagesFromThreeZone(turn2Compiled);
      expect(wireMessages[0]!.role).toBe("system");
      expect(wireMessages[0]!.content).not.toContain(
        "[unextracted-source-span]",
      );
      expect(wireMessages[1]!.content).toBe("First question");
      expect(wireMessages[2]!.content).toBe("First answer");
      expect(wireMessages.at(-1)!.role).toBe("user");
      expect(wireMessages.at(-1)!.content).toContain("coverage_disclosure:");
      expect(wireMessages.at(-1)!.content).toContain(
        "[unextracted-source-span]",
      );

      // End-to-end BuiltInAgentRuntime turn surfaces coverage + L0 fallback spans in Zone 2 & result
      const capturedBodies: string[] = [];
      const runtime = createBuiltInAgentRuntime({
        provider: makeLocalFreeProvider("http://127.0.0.1:11434/v1"),
        budgetPolicy: makeBudgetPolicy(),
        frozenSystemRules: rules,
        database: db,
        l0SpanTopK: 4,
        l0SpanBudgetBytes: 2048,
        fetchFn: (_url: string, init?: RequestInit) => {
          const bodyStr = typeof init?.body === "string" ? init.body : "";
          capturedBodies.push(bodyStr);
          return Promise.resolve(
            Response.json({
              choices: [
                {
                  finish_reason: "stop",
                  message: { content: "Grounded L0 synthesis." },
                },
              ],
              usage: { prompt_tokens: 120, completion_tokens: 12 },
            }),
          );
        },
      });

      const turnEstimate = runtime.estimateTurnCost({ question: "apollo" });
      expect(turnEstimate.estimatedInputTokens).toBeGreaterThan(0);

      const turnResult = await runtime.runTurn({ question: "apollo" });
      expect(turnResult.coverage?.tier).toBe("L0_INDEXED");
      expect(turnResult.l0FallbackSpans?.length).toBeGreaterThan(0);
      expect(capturedBodies[0]).toContain("[unextracted-source-span]");
      expect(capturedBodies[0]).toContain("[L0_INDEXED]");
      expect(capturedBodies[0]).toContain(
        "COVERAGE_QUERY_INCLUDES_UNEXTRACTED",
      );

      // Verify zh-CN locale coverage disclosure flows through BuiltInAgentRuntime
      const zhTurnResult = await runtime.runTurn({
        question: "apollo",
        locale: "zh-CN",
      });
      const tZh = createTranslator("zh-CN");
      expect(zhTurnResult.coverage?.disclosure.badgeLabel).toBe(
        tZh("coverageL0IndexedBadge", { l0Count: 3 }),
      );
      expect(zhTurnResult.coverage?.disclosure.message).toBe(
        tZh(
          zhTurnResult.coverage!.disclosure.i18nKey,
          zhTurnResult.coverage!.disclosure.i18nParams,
        ),
      );
      expect(capturedBodies[1]).toContain(
        zhTurnResult.coverage!.disclosure.message,
      );

      // Retracted documents must never surface in selectDeterministicL0Spans (FTS5 or vault_grep on disk)
      const locToRetract = db
        .listAllLocators()
        .find((l) => l.relativePath === "z-note.md")!;
      db.upsertLocator({
        ...locToRetract,
        status: "retracted",
      });
      const postRetractSpans = selectDeterministicL0Spans({
        query: "apollo",
        database: db,
        manifest,
        topK: 10,
      });
      expect(
        postRetractSpans.spans.some(
          (s) =>
            s.docId === locToRetract.docId ||
            s.docId ===
              `${locToRetract.sourceRefId}:${locToRetract.relativePath}` ||
            s.relativePath === "z-note.md",
        ),
      ).toBe(false);

      // Explicitly verify a retracted file still present on disk with manifest passed is excluded from vault_grep fallback
      const diskOnlyRetracted = join(root, "retracted-disk.md");
      writeFileSync(
        diskOnlyRetracted,
        "Apollo disk-only retracted content.",
        "utf8",
      );
      db.upsertLocator({
        docId: "doc-retracted-disk",
        sourceRefId: "src-main",
        relativePath: "retracted-disk.md",
        canonicalPath: "retracted-disk.md",
        contentSha256: computeQuoteHash("Apollo disk-only retracted content."),
        byteSize: 36,
        mtimeMs: 1_765_000_000_000,
        osFileId: null,
        chunkHashes: [],
        mediaKind: "text",
        status: "retracted",
        updatedAt: "2026-12-14T00:00:00.000Z",
      });
      const grepRetractedCheck = selectDeterministicL0Spans({
        query: "apollo",
        database: db,
        manifest,
        topK: 10,
      });
      expect(
        grepRetractedCheck.spans.some(
          (s) =>
            s.relativePath === "retracted-disk.md" ||
            s.docId === "doc-retracted-disk" ||
            s.docId === "src-main:retracted-disk.md",
        ),
      ).toBe(false);

      // Verify clipped vault_grep span endOffset uses UTF-8 byte length
      const utf8GrepPath = join(root, "utf8-grep.md");
      const utf8Line = "Apollo αβγδεζηθικλμνξοπρστυφχψω multi-byte span.";
      writeFileSync(utf8GrepPath, utf8Line, "utf8");
      const clippedGrep = selectDeterministicL0Spans({
        query: "αβγδεζηθικλμνξοπρστυφχψω",
        manifest,
        topK: 1,
        maxBytes: 215,
      });
      expect(clippedGrep.spans.length).toBe(1);
      expect(clippedGrep.truncated).toBe(true);
      expect(clippedGrep.spans[0]!.source).toBe("vault_grep");
      expect(clippedGrep.spans[0]!.endOffset).toBe(
        clippedGrep.spans[0]!.startOffset +
          Buffer.byteLength(clippedGrep.spans[0]!.quote, "utf8"),
      );
    } finally {
      db.close();
    }
  });
});
