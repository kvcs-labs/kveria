import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getSourceRefRespectGitignore,
  normalizeVaultManifest,
  parseValidatedVaultManifestRecord,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import {
  collectGitignoreRulesForRoot,
  enumerateWatchedSourceFiles,
  hasHeavyExcludedDirectorySegment,
  HEAVY_EXCLUDED_DIR_NAMES,
  isPathIgnoredByGitignore,
  openKvcsVaultLedger,
  openVaultDatabase,
  parseGitignoreRules,
  reconcileVault,
  scanVaultSourceRoot,
  SourceRefWatcherManager,
  type FsWatchEventType,
  type FsWatcherHandle,
  type SourceRefWatcherStatus,
  type WatcherCoalescedBatch,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-watcher-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function makeManifest(
  sources: readonly SourceRef[],
  id = "watcher-vault",
): VaultManifest {
  return {
    schemaVersion: 1,
    id,
    name: "Watcher Test Vault",
    createdAt: "2026-12-14T15:00:00.000Z",
    relocationHint: "prompt",
    sources,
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

describe("SourceRef .gitignore Parser, Heavy Exclusion & Watcher Manager", () => {
  test("SourceRef.respectGitignore defaults to true via getSourceRefRespectGitignore and normalizeVaultManifest", () => {
    const parsed = parseValidatedVaultManifestRecord({
      schemaVersion: 1,
      id: "manifest-gi",
      name: "Gitignore Default Vault",
      sources: [
        {
          id: "notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
        {
          id: "raw",
          rootUri: "./raw",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          respectGitignore: false,
        },
      ],
    });
    expect(getSourceRefRespectGitignore(parsed.sources[0]!)).toBe(true);
    expect(getSourceRefRespectGitignore(parsed.sources[1]!)).toBe(false);

    const normalized = normalizeVaultManifest({
      schemaVersion: 1,
      id: "manifest-gi",
      name: "Gitignore Default Vault",
      sources: [
        {
          id: "notes",
          rootUri: "./notes",
        },
        {
          id: "raw",
          rootUri: "./raw",
          access: "read-only",
          respectGitignore: false,
        },
      ],
    });
    expect(normalized.sources[0]?.access).toBe("read-write");
    expect(normalized.sources[0]?.respectGitignore).toBe(true);
    expect(normalized.sources[1]?.access).toBe("read-only");
    expect(normalized.sources[1]?.respectGitignore).toBe(false);

    expect(() =>
      parseValidatedVaultManifestRecord({
        schemaVersion: 1,
        id: "bad-gi",
        name: "Bad",
        sources: [
          {
            id: "notes",
            rootUri: "./notes",
            respectGitignore: "yes",
          },
        ],
      }),
    ).toThrow("respectGitignore must be a boolean");
  });

  test("parseGitignoreRules and isPathIgnoredByGitignore handle anchored, unanchored, negation, nested rules, and ReDoS-safe inputs", () => {
    const rootRules = parseGitignoreRules(
      [
        "# Comment line",
        "",
        "*.log",
        "!important.log",
        "/root-only.md",
        "build/",
        "!build/keep.md",
        "notes/*",
        "!notes/pinned.md",
        "**/secrets/**",
        "draft-[0-9].md",
        "\\#literal-hash.md",
        "\\!literal-bang.md",
        "escaped\\ space.txt   ",
      ].join("\n"),
    );

    expect(isPathIgnoredByGitignore("app.log", rootRules)).toBe(true);
    expect(isPathIgnoredByGitignore("sub/app.log", rootRules)).toBe(true);
    expect(isPathIgnoredByGitignore("important.log", rootRules)).toBe(false);
    expect(isPathIgnoredByGitignore("sub/important.log", rootRules)).toBe(
      false,
    );

    expect(isPathIgnoredByGitignore("root-only.md", rootRules)).toBe(true);
    expect(isPathIgnoredByGitignore("nested/root-only.md", rootRules)).toBe(
      false,
    );

    // Directory-only rule ignores build/ and prevents re-inclusion inside ignored directory.
    expect(isPathIgnoredByGitignore("build", rootRules, false)).toBe(false);
    expect(isPathIgnoredByGitignore("build", rootRules, true)).toBe(true);
    expect(isPathIgnoredByGitignore("build/keep.md", rootRules, false)).toBe(
      true,
    );

    // Wildcard inside non-ignored directory allows later negation.
    expect(isPathIgnoredByGitignore("notes/temp.md", rootRules)).toBe(true);
    expect(isPathIgnoredByGitignore("notes/pinned.md", rootRules)).toBe(false);

    // Double-star and character classes and escaped literals.
    expect(isPathIgnoredByGitignore("team/secrets/keys.md", rootRules)).toBe(
      true,
    );
    expect(isPathIgnoredByGitignore("draft-3.md", rootRules)).toBe(true);
    expect(isPathIgnoredByGitignore("draft-a.md", rootRules)).toBe(false);
    expect(isPathIgnoredByGitignore("#literal-hash.md", rootRules)).toBe(true);
    expect(isPathIgnoredByGitignore("!literal-bang.md", rootRules)).toBe(true);
    expect(isPathIgnoredByGitignore("escaped space.txt", rootRules)).toBe(true);

    // Nested .gitignore scoping
    const nestedRules = [
      ...parseGitignoreRules("*.tmp\n", ""),
      ...parseGitignoreRules("!keep.tmp\nlocal-only.md\n", "docs/sub"),
    ];
    expect(isPathIgnoredByGitignore("a.tmp", nestedRules)).toBe(true);
    expect(isPathIgnoredByGitignore("docs/sub/keep.tmp", nestedRules)).toBe(
      false,
    );
    expect(isPathIgnoredByGitignore("docs/other/keep.tmp", nestedRules)).toBe(
      true,
    );
    expect(
      isPathIgnoredByGitignore("docs/sub/local-only.md", nestedRules),
    ).toBe(true);
    expect(isPathIgnoredByGitignore("docs/local-only.md", nestedRules)).toBe(
      false,
    );

    // Linear-time ReDoS safety check on pathological wildcard repetition.
    const hostilePattern = `${"*a".repeat(200)}!`;
    const hostileRules = parseGitignoreRules(hostilePattern);
    const t0 = performance.now();
    expect(isPathIgnoredByGitignore(`${"a".repeat(500)}b`, hostileRules)).toBe(
      false,
    );
    expect(performance.now() - t0).toBeLessThan(100);
  });

  test("HEAVY_EXCLUDED_DIR_NAMES and nested .gitignore skip heavy trees before descending in preflight and scanVaultSourceRoot", () => {
    expect([...HEAVY_EXCLUDED_DIR_NAMES].sort()).toEqual([
      ".git",
      ".venv",
      ".worktrees",
      "dist",
      "node_modules",
      "target",
    ]);
    expect(hasHeavyExcludedDirectorySegment("node_modules/pkg/a.md")).toBe(
      true,
    );
    expect(hasHeavyExcludedDirectorySegment("sub/.worktrees/w1/a.md")).toBe(
      true,
    );
    expect(hasHeavyExcludedDirectorySegment("notes/architecture.md")).toBe(
      false,
    );

    const root = makeTempDir();
    mkdirSync(join(root, ".git"), { recursive: true });
    mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
    mkdirSync(join(root, "target", "debug"), { recursive: true });
    mkdirSync(join(root, ".venv", "lib"), { recursive: true });
    mkdirSync(join(root, "dist"), { recursive: true });
    mkdirSync(join(root, ".worktrees", "wt1"), { recursive: true });
    mkdirSync(join(root, "ignored-dir", "deep"), { recursive: true });
    mkdirSync(join(root, "notes", "sub"), { recursive: true });

    writeFileSync(join(root, ".gitignore"), "ignored-dir/\n*.draft.md\n");
    writeFileSync(join(root, "notes", ".gitignore"), "secret.md\n");
    writeFileSync(join(root, "notes", "keep.md"), "# Keep\n");
    writeFileSync(join(root, "notes", "secret.md"), "# Secret\n");
    writeFileSync(join(root, "notes", "sub", "idea.draft.md"), "# Draft\n");
    writeFileSync(join(root, "notes", "sub", "final.md"), "# Final\n");

    // Heavy artifact directories + gitignored tree contain many files that must never be counted/scanned.
    for (let i = 0; i < 20; i += 1) {
      writeFileSync(join(root, "node_modules", "pkg", `m-${i}.md`), "# Pkg\n");
      writeFileSync(join(root, "target", "debug", `t-${i}.md`), "# Target\n");
      writeFileSync(join(root, "dist", `d-${i}.md`), "# Dist\n");
      writeFileSync(join(root, ".venv", "lib", `v-${i}.md`), "# Venv\n");
      writeFileSync(join(root, ".worktrees", "wt1", `w-${i}.md`), "# WT\n");
      writeFileSync(join(root, ".git", `g-${i}.md`), "# Git\n");
      writeFileSync(join(root, "ignored-dir", "deep", `i-${i}.md`), "# Ign\n");
    }

    const sourceRespecting: SourceRef = {
      id: "src-gi",
      label: "Notes",
      rootUri: root,
      includeGlobs: ["**/*.md"],
      excludeGlobs: [],
    };
    const preflight = enumerateWatchedSourceFiles(sourceRespecting, root, {
      maxWatchedFiles: 10,
    });
    expect(preflight.online).toBe(true);
    expect(preflight.exceededMaxFiles).toBe(false);
    // Only .gitignore (root + notes) + keep.md + final.md = 4 files counted.
    expect(preflight.fileCount).toBe(4);
    expect(collectGitignoreRulesForRoot(root, true).length).toBe(3);

    const scanRespecting = scanVaultSourceRoot(sourceRespecting, root);
    expect(scanRespecting.files.map((f) => f.relativePath)).toEqual([
      "notes/keep.md",
      "notes/sub/final.md",
    ]);

    // respectGitignore: false still excludes HEAVY_EXCLUDED_DIR_NAMES, while scanning .gitignore-listed files.
    const sourceNoGi: SourceRef = {
      ...sourceRespecting,
      respectGitignore: false,
    };
    const scanNoGi = scanVaultSourceRoot(sourceNoGi, root);
    expect(scanNoGi.files.map((f) => f.relativePath)).toContain(
      "notes/secret.md",
    );
    expect(scanNoGi.files.map((f) => f.relativePath)).toContain(
      "ignored-dir/deep/i-0.md",
    );
    expect(
      scanNoGi.files.some((f) =>
        hasHeavyExcludedDirectorySegment(f.relativePath),
      ),
    ).toBe(false);
  });

  test("SourceRefWatcherManager coalesces sync bursts, enforces maxBatchMs cap, suppresses self-write echoes with TTL, and reconciles once per batch", async () => {
    const root = makeTempDir();
    mkdirSync(join(root, "notes"), { recursive: true });
    const noteA = join(root, "notes", "a.md");
    const noteB = join(root, "notes", "b.md");
    writeFileSync(noteA, "# Note A\n", "utf8");

    const db = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: "watcher-coalesce",
      database: db,
    });

    let fakeNowMs = 10_000;
    let watchListener:
      | ((
          eventType: FsWatchEventType,
          filename: string | Buffer | null,
        ) => void)
      | undefined;
    const batches: WatcherCoalescedBatch[] = [];
    let reconcileCount = 0;

    const source: SourceRef = {
      id: "src-notes",
      label: "Notes",
      rootUri: root,
      includeGlobs: ["**/*.md"],
      excludeGlobs: [],
    };
    const manifest = makeManifest([source]);

    const manager = new SourceRefWatcherManager({
      debounceMs: 40,
      maxBatchMs: 90,
      coalesceWindowMs: 400,
      selfWriteTtlMs: 500,
      nowMs: () => fakeNowMs,
      fsWatchFactory(_dir, _opts, listener) {
        watchListener = listener;
        return { close() {} };
      },
      reconcileRunner(m) {
        reconcileCount += 1;
        return reconcileVault({
          manifest: m,
          database: db,
          ledger,
        });
      },
      onBatch(batch) {
        batches.push(batch);
      },
    });

    try {
      const statuses = manager.start(manifest);
      expect(statuses).toHaveLength(1);
      expect(statuses[0]?.state).toBe("watching");
      expect(watchListener).toBeDefined();

      // 1. Self-write echo suppression across multiple OS rename/change events within TTL.
      const selfContent = "# Note A\nSaved by Kveria.\n";
      const selfHash = sha256Hex(selfContent);
      manager.recordSelfWrite(noteA, selfHash);
      writeFileSync(noteA, selfContent, "utf8");
      watchListener?.("rename", "notes/a.md");
      watchListener?.("change", "notes/a.md");
      await new Promise((r) => setTimeout(r, 70));
      expect(reconcileCount).toBe(0);
      expect(batches).toHaveLength(0);

      // 2. External modification with different SHA-256 is NOT suppressed even before TTL expires.
      const externalContent = "# Note A\nEdited externally.\n";
      writeFileSync(noteA, externalContent, "utf8");
      watchListener?.("change", "notes/a.md");
      await new Promise((r) => setTimeout(r, 70));
      expect(reconcileCount).toBe(1);
      expect(batches).toHaveLength(1);
      expect(batches[0]?.events).toHaveLength(1);
      expect(batches[0]?.events[0]?.canonicalPath).toBe("notes/a.md");

      // 3. TTL expiry removes stale self-write entries so later writes with same hash are observed if ttl elapsed.
      fakeNowMs += 1_000;
      expect(manager.hasSelfWrite(noteA, selfHash)).toBe(false);

      // 4. Max batch cap forces flush under continuous events resetting sliding debounce.
      writeFileSync(noteB, "# Note B\nBurst 1.\n", "utf8");
      watchListener?.("rename", "notes/b.md");
      await new Promise((r) => setTimeout(r, 25));
      writeFileSync(noteB, "# Note B\nBurst 2.\n", "utf8");
      watchListener?.("change", "notes/b.md");
      await new Promise((r) => setTimeout(r, 25));
      writeFileSync(noteB, "# Note B\nBurst 3.\n", "utf8");
      watchListener?.("change", "notes/b.md");
      await new Promise((r) => setTimeout(r, 25));
      writeFileSync(noteB, "# Note B\nBurst 4.\n", "utf8");
      watchListener?.("change", "notes/b.md");

      // Total elapsed ~75ms -> wait past maxBatchMs (90ms) even if another event resets debounce at 75ms.
      await new Promise((r) => setTimeout(r, 45));
      expect(reconcileCount).toBe(2);
      expect(batches).toHaveLength(2);
      expect(batches[1]?.events).toHaveLength(1);
      expect(batches[1]?.events[0]?.canonicalPath).toBe("notes/b.md");
      expect(batches[1]?.reconcile?.summary.addedCount).toBe(1);
      expect(batches[1]?.reconcile?.summary.unchangedCount).toBe(1);
    } finally {
      manager.dispose();
      ledger.close();
      db.close();
    }
  });

  test("SourceRefWatcherManager handles tree_too_large degradation, non-recursive fallback, watcher_error, and dispose safety", async () => {
    const root = makeTempDir();
    mkdirSync(join(root, "sub"), { recursive: true });
    writeFileSync(join(root, "one.md"), "# 1\n");
    writeFileSync(join(root, "sub", "two.md"), "# 2\n");

    // 1. Non-recursive fallback when recursive watch throws ERR_FEATURE_UNAVAILABLE_ON_PLATFORM.
    const watchedPaths: Array<{ path: string; recursive: boolean }> = [];
    const fallbackListeners = new Map<
      string,
      (eventType: FsWatchEventType, filename: string | Buffer | null) => void
    >();
    const errorHandlers = new Map<string, (err: Error) => void>();
    const batches: WatcherCoalescedBatch[] = [];
    const statusHistory: Array<readonly SourceRefWatcherStatus[]> = [];

    const source: SourceRef = {
      id: "src-fb",
      label: "Fallback",
      rootUri: root,
      includeGlobs: ["**/*.md"],
      excludeGlobs: [],
    };
    const manifest = makeManifest([source]);

    const fallbackManager = new SourceRefWatcherManager({
      debounceMs: 20,
      maxBatchMs: 80,
      maxWatchedFiles: 10,
      fsWatchFactory(dir, opts, listener): FsWatcherHandle {
        watchedPaths.push({ path: dir, recursive: opts.recursive });
        if (opts.recursive) {
          const err = new Error("Recursive watch unsupported") as Error & {
            code?: string;
          };
          err.code = "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM";
          throw err;
        }
        fallbackListeners.set(dir, listener);
        return {
          close() {},
          on(event, handler) {
            if (event === "error") {
              errorHandlers.set(dir, handler);
            }
          },
        };
      },
      onBatch(batch) {
        batches.push(batch);
      },
      onStatusChange(statuses) {
        statusHistory.push(statuses);
      },
    });

    const initialStatuses = fallbackManager.start(manifest);
    expect(initialStatuses[0]?.state).toBe("watching");
    expect(watchedPaths.some((w) => w.recursive === false)).toBe(true);
    expect(fallbackListeners.has(join(root, "sub"))).toBe(true);

    // Event emitted on subdirectory non-recursive watcher resolves to "sub/two.md".
    writeFileSync(join(root, "sub", "two.md"), "# 2 updated\n");
    fallbackListeners.get(join(root, "sub"))?.("change", "two.md");
    await new Promise((r) => setTimeout(r, 50));
    expect(batches).toHaveLength(1);
    expect(batches[0]?.events[0]?.canonicalPath).toBe("sub/two.md");

    // Runtime watcher error transitions source cleanly to degraded("watcher_error").
    errorHandlers.get(root)?.(new Error("ENOSPC: System limit reached"));
    expect(fallbackManager.getStatuses()[0]?.state).toBe("degraded");
    expect(fallbackManager.getStatuses()[0]?.reason).toBe("watcher_error");
    expect(statusHistory.length).toBeGreaterThanOrEqual(2);

    // Disposing cancels any pending events.
    fallbackManager.dispose();

    // 2. Heavy-tree guard prevents attaching any OS watcher when > maxWatchedFiles.
    writeFileSync(join(root, "three.md"), "# 3\n");
    let attachedOnLargeTree = false;
    const largeTreeManager = new SourceRefWatcherManager({
      maxWatchedFiles: 2,
      fsWatchFactory() {
        attachedOnLargeTree = true;
        return { close() {} };
      },
    });
    const largeStatuses = largeTreeManager.start(manifest);
    expect(attachedOnLargeTree).toBe(false);
    expect(largeStatuses[0]?.state).toBe("degraded");
    expect(largeStatuses[0]?.reason).toBe("tree_too_large");
    expect(largeStatuses[0]?.fileCount).toBe(3);
    expect(largeStatuses[0]?.maxWatchedFiles).toBe(2);
    largeTreeManager.dispose();
  });

  test("SourceRefWatcherManager.flush recovers after failed batches, forwards scheduled errors to onError, and ignores *.tmp-* artifacts", async () => {
    const root = makeTempDir();
    const notePath = join(root, "doc.md");
    const tmpArtifact = join(root, "doc.md.tmp-1234-abcd");
    writeFileSync(notePath, "# Initial\n", "utf8");
    writeFileSync(tmpArtifact, "# Atomic temp\n", "utf8");

    let watchListener:
      | ((
          eventType: FsWatchEventType,
          filename: string | Buffer | null,
        ) => void)
      | undefined;
    let shouldFail = true;
    const errors: Error[] = [];
    const batches: WatcherCoalescedBatch[] = [];

    const source: SourceRef = {
      id: "src-recover",
      label: "Recover",
      rootUri: root,
      includeGlobs: ["**/*"],
      excludeGlobs: [],
    };
    const manifest = makeManifest([source]);

    const manager = new SourceRefWatcherManager({
      debounceMs: 15,
      maxBatchMs: 60,
      fsWatchFactory(_dir, _opts, listener) {
        watchListener = listener;
        return { close() {} };
      },
      reconcileRunner() {
        if (shouldFail) {
          throw new Error("Transient SQLite lock");
        }
        return {
          vaultId: manifest.id,
          dryRun: false,
          offlineSourceIds: [],
          changes: [],
          summary: {
            unchangedCount: 1,
            addedCount: 0,
            editedCount: 0,
            relocatedCount: 0,
            movedAndEditedCount: 0,
            sourceOfflineCount: 0,
            missingPendingCount: 0,
            retractedCount: 0,
            restoredCount: 0,
            skippedChunkTotal: 0,
            kvcsCommitsAppended: 0,
            llmCallsSavedByRelocation: 0,
          },
        };
      },
      onBatch(batch) {
        batches.push(batch);
      },
      onError(err) {
        errors.push(err);
      },
    });

    try {
      manager.start(manifest);

      // Atomic temp artifact is ignored even when includeGlobs is ["**/*"].
      watchListener?.("rename", "doc.md.tmp-1234-abcd");
      await new Promise((r) => setTimeout(r, 40));
      expect(errors).toHaveLength(0);
      expect(batches).toHaveLength(0);

      // 1. Timer-triggered flush failure reports to onError without stalling flushChain.
      writeFileSync(notePath, "# Change 1\n", "utf8");
      watchListener?.("change", "doc.md");
      await new Promise((r) => setTimeout(r, 45));
      expect(errors).toHaveLength(1);
      expect(errors[0]?.message).toContain("Transient SQLite lock");
      expect(batches).toHaveLength(0);

      // 2. Explicit flush failure rejects caller, yet subsequent flush still recovers cleanly.
      writeFileSync(notePath, "# Change 2\n", "utf8");
      watchListener?.("change", "doc.md");
      let caughtExplicit = false;
      try {
        await manager.flush();
      } catch (err: unknown) {
        caughtExplicit =
          err instanceof Error && err.message.includes("Transient SQLite lock");
      }
      expect(caughtExplicit).toBe(true);

      // 3. Recovery: next change flushes cleanly after prior failures.
      shouldFail = false;
      writeFileSync(notePath, "# Change 3\n", "utf8");
      watchListener?.("change", "doc.md");
      await manager.flush();
      expect(batches).toHaveLength(1);
      expect(batches[0]?.events[0]?.canonicalPath).toBe("doc.md");
    } finally {
      manager.dispose();
    }
  });
});
