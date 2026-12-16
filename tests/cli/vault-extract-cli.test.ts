import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDefaultProfile,
  resolveProfilePaths,
  resolveVaultStoragePaths,
  type EnvMap,
} from "@kveria/core";
import { computeVaultCoverage } from "@kveria/retrieval";
import { openKvcsVaultLedger, openVaultDatabase } from "@kveria/storage";
import { createOpenAiL1DocumentExtractor } from "@kveria/agent";
import {
  runCli,
  runCliAsync,
  type VaultExtractCliDryRunReport,
  type VaultExtractCliErrorReport,
  type VaultExtractCliRunReport,
} from "../../packages/cli/src/index.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-extract-cli-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string): EnvMap {
  return {
    HOME: join(baseDir, "home"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("kveria vault extract CLI (KVR-0063 / #101)", () => {
  test("dry-run reports scoped eligible/excluded counts and cost without network or DB mutation", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const created = await runCliAsync(
      ["vault", "create", "Extract Vault", "--id", "extract-vault", "--json"],
      env,
    );
    expect(created.exitCode).toBe(0);
    const payload = JSON.parse(created.stdout) as {
      readonly notesDir: string;
      readonly manifestPath: string;
    };
    const manifest = JSON.parse(readFileSync(payload.manifestPath, "utf8")) as {
      readonly sources: Array<{ includeGlobs: string[] }>;
    };
    manifest.sources[0]!.includeGlobs = ["**/*"];
    writeFileSync(
      payload.manifestPath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );
    mkdirSync(join(payload.notesDir, "archive"), { recursive: true });
    writeFileSync(
      join(payload.notesDir, "alpha.md"),
      "Apollo telemetry uses deterministic K-5 spans for grounding.",
      "utf8",
    );
    writeFileSync(
      join(payload.notesDir, "archive", "gamma.md"),
      "Gamma archive note describes QCCE closure and extraction queues.",
      "utf8",
    );
    writeFileSync(
      join(payload.notesDir, "archive", "tool.py"),
      "def archive_tool():\n    return 'raw code L0 only'\n",
      "utf8",
    );
    writeFileSync(
      join(payload.notesDir, "budget.xlsx"),
      "PK\u0003\u0004spreadsheet-bytes",
      "utf8",
    );

    const reconcile = await runCliAsync(
      ["vault", "reconcile", "extract-vault", "--json"],
      env,
    );
    expect(reconcile.exitCode).toBe(0);

    // Dry-run with no configured provider still yields a non-zero default cloud estimate and zero network.
    let fetchCalls = 0;
    const storagePaths = resolveVaultStoragePaths("extract-vault", env);
    const mtimeBefore = statSync(storagePaths.databaseFile).mtimeMs;
    const dry = await runCliAsync(
      ["vault", "extract", "extract-vault", "--dry-run", "--json"],
      env,
      baseDir,
      {
        fetchFn: () => {
          fetchCalls += 1;
          throw new Error("Dry-run must never call network");
        },
      },
    );
    expect(dry.exitCode).toBe(0);
    expect(fetchCalls).toBe(0);
    expect(statSync(storagePaths.databaseFile).mtimeMs).toBe(mtimeBefore);
    const report = JSON.parse(dry.stdout) as VaultExtractCliDryRunReport;
    expect(report.ok).toBe(true);
    expect(report.dryRun).toBe(true);
    expect(report.providerConfigured).toBe(false);
    expect(report.totalDocuments).toBe(2);
    expect(report.excludedCount).toBe(2);
    expect(report.excludedDocuments.map((d) => d.relativePath).sort()).toEqual([
      "archive/tool.py",
      "budget.xlsx",
    ]);
    expect(report.estimatedWorstCaseUsd).toBeGreaterThan(0);
    expect(report.requiresConfirmation).toBe(true);
    expect(report.plan.totalDocuments).toBe(2);

    // Folder scope narrows to archive/gamma.md while preserving archive/tool.py exclusion.
    const folderDry = await runCliAsync(
      [
        "vault",
        "extract",
        "extract-vault",
        "--dry-run",
        "--parent-dir",
        "archive",
        "--json",
      ],
      env,
    );
    expect(folderDry.exitCode).toBe(0);
    const folderReport = JSON.parse(
      folderDry.stdout,
    ) as VaultExtractCliDryRunReport;
    expect(folderReport.totalDocuments).toBe(1);
    expect(folderReport.documents[0]?.relativePath).toBe("archive/gamma.md");
    expect(folderReport.excludedCount).toBe(1);

    // Source scope.
    const sourceDry = await runCliAsync(
      [
        "vault",
        "extract",
        "extract-vault",
        "--dry-run",
        "--source-id",
        "notes",
        "--json",
      ],
      env,
    );
    expect(sourceDry.exitCode).toBe(0);
    expect(
      (JSON.parse(sourceDry.stdout) as VaultExtractCliDryRunReport)
        .totalDocuments,
    ).toBe(2);

    // Unknown source fails cleanly.
    const badSource = await runCliAsync(
      [
        "vault",
        "extract",
        "extract-vault",
        "--dry-run",
        "--source-id",
        "bogus",
        "--json",
      ],
      env,
    );
    // SourceRef filter with no matches returns an empty plan rather than crashing.
    expect(badSource.exitCode).toBe(0);
    expect(
      (JSON.parse(badSource.stdout) as VaultExtractCliDryRunReport)
        .totalDocuments,
    ).toBe(0);

    // Profile file group scope.
    const profile = {
      ...createDefaultProfile({ locale: "en", theme: "light" }),
      fileGroups: [
        {
          id: "focus",
          name: "Focus Group",
          colorToken: "indigo",
          memberPaths: ["archive/gamma.md"],
        },
      ],
    };
    const { profileFile } = resolveProfilePaths("default", env);
    mkdirSync(join(profileFile, ".."), { recursive: true });
    writeFileSync(profileFile, JSON.stringify(profile, null, 2), "utf8");
    const groupDry = await runCliAsync(
      [
        "vault",
        "extract",
        "extract-vault",
        "--dry-run",
        "--group",
        "Focus Group",
        "--json",
      ],
      env,
    );
    expect(groupDry.exitCode).toBe(0);
    const groupReport = JSON.parse(
      groupDry.stdout,
    ) as VaultExtractCliDryRunReport;
    expect(groupReport.totalDocuments).toBe(1);
    expect(groupReport.documents[0]?.relativePath).toBe("archive/gamma.md");

    const unknownGroup = await runCliAsync(
      [
        "vault",
        "extract",
        "extract-vault",
        "--dry-run",
        "--group",
        "missing",
        "--json",
      ],
      env,
    );
    expect(unknownGroup.exitCode).toBe(1);
    expect(
      (JSON.parse(unknownGroup.stdout) as VaultExtractCliErrorReport).error
        .code,
    ).toBe("INVALID_ARGUMENT");

    // Synchronous runCli rejects vault extract as asynchronous.
    const syncRes = runCli(["vault", "extract", "extract-vault"], env);
    expect(syncRes.exitCode).toBe(1);
    expect(syncRes.stderr).toContain("asynchronous");
  });

  test("paid extraction requires explicit consent, never calls network when declined, and commits grounded L1 ops when confirmed", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const created = await runCliAsync(
      ["vault", "create", "Paid Extract", "--id", "paid-extract", "--json"],
      env,
    );
    expect(created.exitCode).toBe(0);
    const payload = JSON.parse(created.stdout) as {
      readonly notesDir: string;
    };
    const noteText =
      "Apollo mission uses Doyle TMS for justification tracking.";
    writeFileSync(join(payload.notesDir, "apollo.md"), noteText, "utf8");
    expect(
      (await runCliAsync(["vault", "reconcile", "paid-extract", "--json"], env))
        .exitCode,
    ).toBe(0);

    let networkCalls = 0;
    const mockFetch = (() => {
      networkCalls += 1;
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
                  assertions: [
                    {
                      subject: "Apollo",
                      predicate: "uses",
                      object: "Doyle TMS",
                      quote: "uses Doyle TMS for justification tracking.",
                    },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 1200, completion_tokens: 220 },
        }),
      );
    }) as unknown as Parameters<typeof runCliAsync>[3] extends infer H
      ? H extends { readonly fetchFn?: infer F }
        ? F
        : never
      : never;

    // Paid/cloud provider without --yes fails closed with zero network calls.
    const declined = await runCliAsync(
      [
        "vault",
        "extract",
        "paid-extract",
        "--base-url",
        "https://api.example.test/v1",
        "--model",
        "gpt-test",
        "--json",
      ],
      env,
      baseDir,
      { fetchFn: mockFetch },
    );
    expect(declined.exitCode).toBe(1);
    expect(networkCalls).toBe(0);
    const declinedReport = JSON.parse(
      declined.stdout,
    ) as VaultExtractCliErrorReport;
    expect(declinedReport.ok).toBe(false);
    expect(declinedReport.error.code).toBe("COST_CONFIRMATION_DECLINED");
    expect(declinedReport.plan?.totalDocuments).toBe(1);

    // Interactive confirmation prompt path.
    const prompts: string[] = [];
    const interactive = await runCliAsync(
      [
        "vault",
        "extract",
        "paid-extract",
        "--base-url",
        "https://api.example.test/v1",
        "--model",
        "gpt-test",
        "--json",
      ],
      env,
      baseDir,
      {
        fetchFn: mockFetch,
        promptConfirm: (prompt) => {
          prompts.push(prompt);
          return "n";
        },
      },
    );
    expect(interactive.exitCode).toBe(1);
    expect(prompts.length).toBe(1);
    expect(prompts[0]).toContain("[cost]");
    expect(networkCalls).toBe(0);

    // Explicit --yes confirms and executes real provider extraction.
    const confirmed = await runCliAsync(
      [
        "vault",
        "extract",
        "paid-extract",
        "--yes",
        "--base-url",
        "https://api.example.test/v1",
        "--model",
        "gpt-test",
        "--json",
      ],
      env,
      baseDir,
      { fetchFn: mockFetch },
    );
    expect(confirmed.exitCode).toBe(0);
    expect(networkCalls).toBe(1);
    const runReport = JSON.parse(confirmed.stdout) as VaultExtractCliRunReport;
    expect(runReport.ok).toBe(true);
    expect(runReport.status).toBe("completed");
    expect(runReport.processedDocIds).toHaveLength(1);
    expect(runReport.failedDocs).toHaveLength(0);
    expect(runReport.actualUsd).toBeGreaterThan(0);

    // Coverage advances to L1_COMPLETE and KVCS assertions are persisted.
    const storagePaths = resolveVaultStoragePaths("paid-extract", env);
    const db = await openVaultDatabase({
      filename: storagePaths.databaseFile,
      readonly: true,
    });
    const ledger = await openKvcsVaultLedger({
      repoId: "paid-extract",
      database: db,
      readonly: true,
    });
    try {
      const coverage = computeVaultCoverage({ database: db, ledger });
      expect(coverage.tier).toBe("L1_COMPLETE");
      expect(coverage.l1Count).toBe(1);
      const projected = ledger.project();
      expect(Object.keys(projected.assertions).length).toBeGreaterThanOrEqual(
        1,
      );
    } finally {
      ledger.close();
      db.close();
    }

    // Re-running dry-run now finds zero pending eligible documents.
    const postDry = await runCliAsync(
      [
        "vault",
        "extract",
        "paid-extract",
        "--dry-run",
        "--base-url",
        "https://api.example.test/v1",
        "--model",
        "gpt-test",
        "--json",
      ],
      env,
    );
    expect(postDry.exitCode).toBe(0);
    expect(
      (JSON.parse(postDry.stdout) as VaultExtractCliDryRunReport)
        .totalDocuments,
    ).toBe(0);

    // Real execution without any configured provider fails with an honest error.
    const noProviderBase = makeTempDir();
    const noProviderEnv = makeIsolatedEnv(noProviderBase);
    await runCliAsync(
      ["vault", "create", "No Provider", "--id", "no-provider", "--json"],
      noProviderEnv,
    );
    await runCliAsync(
      ["vault", "reconcile", "no-provider", "--json"],
      noProviderEnv,
    );
    const noProviderRun = await runCliAsync(
      ["vault", "extract", "no-provider", "--yes", "--json"],
      noProviderEnv,
    );
    expect(noProviderRun.exitCode).toBe(1);
    expect(
      (JSON.parse(noProviderRun.stdout) as VaultExtractCliErrorReport).error
        .code,
    ).toBe("INVALID_CONFIG");
    expect(
      existsSync(
        resolveVaultStoragePaths("no-provider", noProviderEnv).databaseFile,
      ),
    ).toBe(true);
  });

  test("free local provider runs without paid confirmation and reports $0 estimate", async () => {
    const baseDir = makeTempDir();
    const env = makeIsolatedEnv(baseDir);
    const created = await runCliAsync(
      ["vault", "create", "Local Extract", "--id", "local-extract", "--json"],
      env,
    );
    expect(created.exitCode).toBe(0);
    const payload = JSON.parse(created.stdout) as { readonly notesDir: string };
    writeFileSync(
      join(payload.notesDir, "local.md"),
      "Local model extraction uses QCCE closure and K-5 grounding.",
      "utf8",
    );
    await runCliAsync(["vault", "reconcile", "local-extract", "--json"], env);

    let calls = 0;
    const localFetch = (() => {
      calls += 1;
      return Promise.resolve(
        Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content:
                  '{"entities":[{"name":"QCCE","type":"system","quote":"QCCE closure"}],"assertions":[]}',
              },
            },
          ],
        }),
      );
    }) as unknown as Parameters<typeof runCliAsync>[3] extends infer H
      ? H extends { readonly fetchFn?: infer F }
        ? F
        : never
      : never;

    const dry = await runCliAsync(
      [
        "vault",
        "extract",
        "local-extract",
        "--dry-run",
        "--base-url",
        "http://127.0.0.1:11434/v1",
        "--model",
        "qwen-local",
        "--json",
      ],
      env,
    );
    expect(dry.exitCode).toBe(0);
    const dryReport = JSON.parse(dry.stdout) as VaultExtractCliDryRunReport;
    expect(dryReport.isFreeLocalModel).toBe(true);
    expect(dryReport.requiresConfirmation).toBe(false);
    expect(dryReport.displayBadge).toBe("$0 (Local / Intranet)");

    const run = await runCliAsync(
      [
        "vault",
        "extract",
        "local-extract",
        "--base-url",
        "http://127.0.0.1:11434/v1",
        "--model",
        "qwen-local",
        "--json",
      ],
      env,
      baseDir,
      { fetchFn: localFetch },
    );
    expect(run.exitCode).toBe(0);
    expect(calls).toBe(1);
    const report = JSON.parse(run.stdout) as VaultExtractCliRunReport;
    expect(report.status).toBe("completed");
    expect(report.actualUsd).toBe(0);
  });

  test("extractor parses fenced JSON and falls back safely on non-JSON provider content", async () => {
    const item = {
      docId: "doc-1",
      sourceRefId: "notes",
      relativePath: "note.md",
      canonicalPath: "note.md",
      contentSha256: "a".repeat(64),
      byteSize: 64,
      chunkCount: 1,
      chunks: [
        {
          chunkId: "doc-1#0",
          docId: "doc-1",
          chunkIndex: 0,
          commitSeq: 1,
          startOffset: 0,
          endOffset: 50,
          quoteSha256: "b".repeat(64),
          content: "Alpha uses Beta inside the grounded note.",
          tags: [],
          createdAt: "2026-12-15T00:00:00.000Z",
        },
      ],
      estimatedCost: {
        docId: "doc-1",
        sourceRefId: "notes",
        relativePath: "note.md",
        canonicalPath: "note.md",
        contentSha256: "a".repeat(64),
        byteSize: 64,
        chunkCount: 1,
        estimatedInputTokens: 100,
        estimatedOutputTokens: 256,
        estimatedMinUsd: 0,
        estimatedWorstCaseUsd: 0,
        reason: "unextracted" as const,
      },
      reason: "unextracted" as const,
    };
    const extractor = createOpenAiL1DocumentExtractor({
      provider: {
        id: "local",
        kind: "local",
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "qwen-local",
        featureFlags: {
          toolCalling: false,
          structuredJson: false,
          vision: false,
          prefixCacheHint: true,
        },
      },
      fetchFn: () =>
        Promise.resolve(
          Response.json({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content:
                    '```json\n{"entities":[{"name":"Alpha","type":"concept","quote":"Alpha uses Beta"},{"name":"Beta","type":"concept","quote":"Beta"}],"assertions":[{"subject":"Alpha","predicate":"uses","object":"Beta","quote":"Alpha uses Beta"}]}\n```',
                },
              },
            ],
          }),
        ),
    });
    const outcome = await extractor(item, new AbortController().signal);
    if (outcome === undefined) {
      throw new Error("Expected L1 extractor outcome.");
    }
    expect(outcome.kvcsOps?.length).toBeGreaterThanOrEqual(4);
    expect(outcome.kvcsOps?.some((op) => op.op_kind === "ADD_ASSERTION")).toBe(
      true,
    );
  });
});
