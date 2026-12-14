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
import {
  createDefaultManagedVaultHomeSource,
  resolveHarnessStoragePaths,
  resolveVaultMountsFilePath,
  resolveVaultStoragePaths,
  type EnvMap,
  type VaultManifest,
} from "@kveria/core";
import {
  buildPublicationExportManifest,
  classifyK9MachinePrivatePath,
  createEpisodicMemoryStore,
  createVaultBlobStore,
  ensureManagedVaultHome,
  exportVaultForPublication,
  openHarnessDatabase,
  openKvcsVaultLedger,
  openVaultDatabase,
  promoteEpisodeToMarkdownNote,
  VaultTargetError,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-promo-k9-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

interface IsolatedVaultFixture {
  readonly rootDir: string;
  readonly vaultBaseDir: string;
  readonly env: EnvMap;
  readonly manifest: VaultManifest;
}

function createIsolatedVaultFixture(
  vaultId = "promo-vault",
): IsolatedVaultFixture {
  const rootDir = makeTempDir();
  const configDir = join(rootDir, "config");
  const dataDir = join(rootDir, "data");
  const stateDir = join(rootDir, "state");
  const cacheDir = join(rootDir, "cache");
  const vaultsDir = join(rootDir, "vaults");
  const vaultBaseDir = join(vaultsDir, vaultId);

  mkdirSync(configDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(vaultBaseDir, { recursive: true });

  const env: EnvMap = {
    HOME: rootDir,
    KVERIA_CONFIG_PATH: configDir,
    KVERIA_DATA_PATH: dataDir,
    KVERIA_STATE_PATH: stateDir,
    KVERIA_CACHE_PATH: cacheDir,
    KVERIA_VAULT_PATH: vaultsDir,
  };

  const homeSource = createDefaultManagedVaultHomeSource();
  const ensured = ensureManagedVaultHome({
    manifest: {
      schemaVersion: 1,
      id: vaultId,
      name: "Promotion Test Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: homeSource.id,
      newFilePlacement: "active-folder",
      sources: [homeSource],
    },
    vaultBaseDir,
    env,
  });

  return {
    rootDir,
    vaultBaseDir,
    env,
    manifest: ensured.manifest,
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

describe("Explicit Episodic Note Promotion (Option 3A)", () => {
  test("requires explicit approval and explicit selection, preventing automatic promotion", async () => {
    const fixture = createIsolatedVaultFixture("approval-gate");
    const harnessPaths = resolveHarnessStoragePaths(
      fixture.manifest.id,
      fixture.env,
    );
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
    });

    try {
      const store = createEpisodicMemoryStore(harnessDb);
      harnessDb.createSession({
        id: "s-gate",
        vaultId: fixture.manifest.id,
        runtimeKind: "builtin",
      });
      const turn = store.recordTurn({
        id: "t-gate",
        sessionId: "s-gate",
        role: "assistant",
        contentPreview: "Unapproved draft chat output",
      });
      store.recordDecision({
        id: "d-gate",
        sessionId: "s-gate",
        turnId: turn.id,
        title: "Unapproved decision",
      });

      expect(() =>
        promoteEpisodeToMarkdownNote({
          approved: false,
          title: "Should Fail",
          sessionId: "s-gate",
          episodicStore: store,
          decisionIds: ["d-gate"],
          manifest: fixture.manifest,
          vaultBaseDir: fixture.vaultBaseDir,
          env: fixture.env,
        }),
      ).toThrow(/Explicit user approval/);

      // Fails closed if nothing was explicitly selected for promotion.
      expect(() =>
        promoteEpisodeToMarkdownNote({
          approved: true,
          title: "Empty Selection",
          sessionId: "s-gate",
          episodicStore: store,
          manifest: fixture.manifest,
          vaultBaseDir: fixture.vaultBaseDir,
          env: fixture.env,
        }),
      ).toThrow(/At least one approved/);
    } finally {
      harnessDb.close();
    }
  });

  test("promotes approved decisions/turns with K-10 redaction, collision-free naming, read-only enforcement, and K-5/KVCS grounding", async () => {
    const fixture = createIsolatedVaultFixture("promo-main");
    const roDir = join(fixture.vaultBaseDir, "readonly-refs");
    mkdirSync(roDir, { recursive: true });
    writeFileSync(join(roDir, "spec.md"), "# Spec\n", "utf8");

    const manifestWithRo: VaultManifest = {
      ...fixture.manifest,
      sources: [
        ...fixture.manifest.sources,
        {
          id: "refs",
          label: "Read-Only References",
          rootUri: "./readonly-refs",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-only",
        },
      ],
    };

    const harnessPaths = resolveHarnessStoragePaths(
      manifestWithRo.id,
      fixture.env,
    );
    const vaultStorage = resolveVaultStoragePaths(
      manifestWithRo.id,
      fixture.env,
    );
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
    });
    const vaultDb = await openVaultDatabase({
      filename: vaultStorage.databaseFile,
    });
    const ledger = await openKvcsVaultLedger({
      repoId: manifestWithRo.id,
      database: vaultDb,
    });

    try {
      const apiKey = ["sk", "proj", "SecretPromoteKey12345"].join("-");
      const ghToken = ["ghp", "PromoteToken9876543210"].join("_");
      const knownSecret = ["custom", "secret", "phrase", "99"].join("-");

      const store = createEpisodicMemoryStore(harnessDb, {
        redaction: { knownSecrets: [knownSecret] },
      });

      harnessDb.createSession({
        id: "s-promo",
        vaultId: manifestWithRo.id,
        title: "Storage Architecture Review",
        runtimeKind: "builtin",
      });

      const tApproved = store.recordTurn({
        id: "t-approved",
        sessionId: "s-promo",
        role: "assistant",
        contentPreview: `Confirmed Vault layout in docs/adr-0011.md with Bearer ${apiKey} from /home/alice/secret.env`,
        producedCommits: ["kvcs:commit-12"],
        touchedPaths: ["docs/adr-0011.md", "/Users/alice/.ssh/id_ed25519"],
        createdAt: "2026-12-14T10:00:00.000Z",
      });
      const tUnapproved = store.recordTurn({
        id: "t-unapproved",
        sessionId: "s-promo",
        role: "user",
        contentPreview: "UNIQUE_UNAPPROVED_EPHEMERAL_CHAT_TOKEN_XYZ",
        createdAt: "2026-12-14T10:01:00.000Z",
      });

      const dApproved = store.recordDecision({
        id: "d-approved",
        sessionId: "s-promo",
        turnId: tApproved.id,
        title: "Enforce K-9 Export Boundary",
        rationale: `Exclude harness.sqlite and scrub ${ghToken} and C:\\Users\\alice\\keys.json`,
        status: "accepted",
        producedCommits: ["kvcs:commit-12", "12"],
        touchedPaths: ["docs/adr-0011.md"],
        createdAt: "2026-12-14T10:02:00.000Z",
      });

      // Explicit read-only sourceRefId fails closed with SOURCE_READ_ONLY.
      expect(() =>
        promoteEpisodeToMarkdownNote({
          approved: true,
          title: "Blocked Promotion",
          sessionId: "s-promo",
          episodicStore: store,
          decisionIds: [dApproved.id],
          manifest: manifestWithRo,
          vaultBaseDir: fixture.vaultBaseDir,
          env: fixture.env,
          sourceRefId: "refs",
        }),
      ).toThrow(VaultTargetError);

      try {
        promoteEpisodeToMarkdownNote({
          approved: true,
          title: "Blocked Promotion",
          sessionId: "s-promo",
          episodicStore: store,
          decisionIds: [dApproved.id],
          manifest: manifestWithRo,
          vaultBaseDir: fixture.vaultBaseDir,
          env: fixture.env,
          sourceRefId: "refs",
        });
      } catch (err) {
        expect(err).toBeInstanceOf(VaultTargetError);
        expect((err as VaultTargetError).code).toBe("SOURCE_READ_ONLY");
      }

      // Context-first promotion from a read-only activePath falls back to Managed Vault Home ./notes.
      const promoted = promoteEpisodeToMarkdownNote({
        approved: true,
        approvedBy: "alice at /home/alice/work",
        title: "K-9 Boundary Decision",
        targetSubdir: "decisions",
        sessionId: "s-promo",
        episodicStore: store,
        decisionIds: [dApproved.id],
        turnIds: [tApproved.id],
        summary: `Approved summary using ${knownSecret} and file:///Users/alice/private.txt`,
        conclusions: [
          "Always keep unpromoted chat logs out of KVCS semantic assertions.",
          "Write promoted Markdown notes into ./notes via target-resolver.",
        ],
        citations: ["ADR-0011 section 3 (docs/adr-0011.md)"],
        commitLinks: ["kvcs:commit-13"],
        redaction: { knownSecrets: [knownSecret] },
        manifest: manifestWithRo,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
        activePath: join(roDir, "spec.md"),
        database: vaultDb,
        ledger,
        nowIso: () => "2026-12-14T12:00:00.000Z",
      });

      expect(promoted.sourceRefId).toBe("notes");
      expect(promoted.fellBackToDefault).toBe(true);
      expect(promoted.targetFallbackReason).toBe("read-only-context");
      expect(promoted.fileName).toBe("K-9 Boundary Decision.md");
      expect(promoted.relativePath).toBe("decisions/K-9 Boundary Decision.md");
      expect(promoted.collided).toBe(false);
      expect(promoted.globVisibility.visible).toBe(true);
      expect(promoted.promotedDecisionIds).toEqual(["d-approved"]);
      expect(promoted.promotedTurnIds).toEqual(["t-approved"]);
      expect(promoted.commitLinks).toEqual([
        "kvcs:commit-13",
        "kvcs:commit-12",
        "12",
      ]);
      expect(existsSync(promoted.filePath)).toBe(true);

      const diskText = readFileSync(promoted.filePath, "utf8");
      expect(diskText).toBe(promoted.markdown);
      expect(diskText).toContain("# K-9 Boundary Decision");
      expect(diskText).toContain("Enforce K-9 Export Boundary");
      expect(diskText).toContain("docs/adr-0011.md");
      expect(diskText).toContain("[REDACTED]");
      expect(diskText).toContain("[REDACTED_PATH]");

      // Secrets, host paths, and unapproved turns must NOT appear in promoted Markdown.
      expect(diskText).not.toContain(apiKey);
      expect(diskText).not.toContain(ghToken);
      expect(diskText).not.toContain(knownSecret);
      expect(diskText).not.toContain("/home/alice");
      expect(diskText).not.toContain("/Users/alice");
      expect(diskText).not.toContain("C:\\Users\\alice");
      expect(diskText).not.toContain("/home/alice/work");
      expect(diskText).not.toContain(tUnapproved.contentPreview);

      // Reconciled into Vault SQLite chunks + KVCS REGISTER_DOCUMENT without auto-promoting assertions!
      expect(promoted.docId).toBeDefined();
      // Both pre-existing refs/spec.md and newly promoted Markdown note are added.
      expect(promoted.reconcileResult?.summary.addedCount).toBe(2);
      expect(
        promoted.reconcileResult?.changes.find(
          (c) => c.docId === promoted.docId,
        )?.action,
      ).toBe("added");
      const ftsHits = vaultDb.searchChunksFts("Enforce K-9 Export Boundary");
      expect(ftsHits.some((hit) => hit.docId === promoted.docId)).toBe(true);
      expect(
        vaultDb.searchChunksFts("UNIQUE_UNAPPROVED_EPHEMERAL_CHAT_TOKEN_XYZ"),
      ).toEqual([]);

      // KVCS ledger registered the document, with zero semantic ADD_ASSERTION ops.
      const projected = ledger.project();
      expect(projected.documents[promoted.docId!]).toBeDefined();
      expect(Object.keys(projected.assertions)).toHaveLength(0);

      // Promoting again with the same title (or case-only variant) allocates non-colliding filename.
      const secondPromoted = promoteEpisodeToMarkdownNote({
        approved: true,
        title: "k-9 boundary decision",
        targetSubdir: "decisions",
        conclusions: ["Second approved follow-up note."],
        manifest: manifestWithRo,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
      });
      expect(secondPromoted.collided).toBe(true);
      expect(secondPromoted.collisionReason).toBe("case-only");
      expect(secondPromoted.fileName).toBe("k-9 boundary decision 1.md");
      expect(existsSync(secondPromoted.filePath)).toBe(true);
    } finally {
      ledger.close();
      vaultDb.close();
      harnessDb.close();
    }
  });

  test("allows promoting ancestor turns belonging to a forked session and blocks symlink subdirs", async () => {
    const fixture = createIsolatedVaultFixture("fork-promo");
    const harnessPaths = resolveHarnessStoragePaths(
      fixture.manifest.id,
      fixture.env,
    );
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
    });

    try {
      harnessDb.createSession({
        id: "s-parent",
        vaultId: fixture.manifest.id,
        runtimeKind: "builtin",
      });
      const rootTurn = harnessDb.appendTurn({
        id: "t-root",
        sessionId: "s-parent",
        role: "assistant",
        contentPreview: "Shared ancestor conclusion",
      });
      harnessDb.forkSession({
        sourceSessionId: "s-parent",
        newSessionId: "s-child",
        atTurnId: rootTurn.id,
      });

      const res = promoteEpisodeToMarkdownNote({
        approved: true,
        title: "Forked Conclusion",
        sessionId: "s-child",
        harnessDb,
        turnIds: [rootTurn.id],
        manifest: fixture.manifest,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
      });
      expect(res.promotedTurnIds).toEqual(["t-root"]);
      expect(res.markdown).toContain("Shared ancestor conclusion");

      // Symlink targetSubdir inside notes is rejected.
      const notesDir = join(fixture.vaultBaseDir, "notes");
      const outsideDir = makeTempDir("outside-symlink-");
      symlinkSync(outsideDir, join(notesDir, "escape-link"));
      expect(() =>
        promoteEpisodeToMarkdownNote({
          approved: true,
          title: "Symlink Escape",
          targetSubdir: "escape-link",
          conclusions: ["Should fail"],
          manifest: fixture.manifest,
          vaultBaseDir: fixture.vaultBaseDir,
          env: fixture.env,
        }),
      ).toThrow(VaultTargetError);
    } finally {
      harnessDb.close();
    }
  });

  test("applies caller K-10 redaction and knownSecrets to decisionIds even when store has redactOnQuery=false", async () => {
    const fixture = createIsolatedVaultFixture("decision-redaction");
    const harnessPaths = resolveHarnessStoragePaths(
      fixture.manifest.id,
      fixture.env,
    );
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
    });

    try {
      const storeNoRedact = createEpisodicMemoryStore(harnessDb, {
        redactOnWrite: false,
        redactOnQuery: false,
      });
      const callerSecret = ["promo", "caller", "secret", "777"].join("-");

      harnessDb.createSession({
        id: "s-raw",
        vaultId: fixture.manifest.id,
        runtimeKind: "builtin",
      });
      const turn = storeNoRedact.recordTurn({
        id: "t-raw",
        sessionId: "s-raw",
        role: "assistant",
        contentPreview: "Raw turn",
      });
      const dec = storeNoRedact.recordDecision({
        id: "d-raw",
        sessionId: "s-raw",
        turnId: turn.id,
        title: `Decision exposing ${callerSecret} at /home/alice/raw.md`,
        rationale: `Keep docs/spec.md safe while scrubbing ${callerSecret} and /Users/alice/private.key`,
        status: "accepted",
        touchedPaths: ["docs/spec.md", "/var/secret/token.txt"],
      });

      const promoted = promoteEpisodeToMarkdownNote({
        approved: true,
        title: "Redacted DecisionIds Note",
        sessionId: "s-raw",
        episodicStore: storeNoRedact,
        decisionIds: [dec.id],
        redaction: { knownSecrets: [callerSecret] },
        manifest: fixture.manifest,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
      });

      expect(promoted.markdown).not.toContain(callerSecret);
      expect(promoted.markdown).not.toContain("/home/alice/raw.md");
      expect(promoted.markdown).not.toContain("/Users/alice/private.key");
      expect(promoted.markdown).not.toContain("/var/secret/token.txt");
      expect(promoted.markdown).toContain("docs/spec.md");
      expect(promoted.markdown).toContain("[REDACTED]");
      expect(promoted.markdown).toContain("[REDACTED_PATH]");
    } finally {
      harnessDb.close();
    }
  });
});

describe("K-9 Machine-Private Export Boundary (Option 4A)", () => {
  test("classifyK9MachinePrivatePath identifies harness SQLite, WAL/SHM, blobs, vault DB, and episodic logs", () => {
    expect(classifyK9MachinePrivatePath("harness.sqlite")).toBe(
      "k9-harness-db",
    );
    expect(classifyK9MachinePrivatePath("nested/harness.sqlite-wal")).toBe(
      "k9-harness-wal",
    );
    expect(classifyK9MachinePrivatePath("harness.sqlite-shm")).toBe(
      "k9-harness-shm",
    );
    expect(classifyK9MachinePrivatePath("blobs/ab/abcdef01")).toBe(
      "k9-blob-store",
    );
    expect(classifyK9MachinePrivatePath("sub/blobs/payload")).toBe(
      "k9-blob-store",
    );
    expect(classifyK9MachinePrivatePath("episodic-logs/s1.json")).toBe(
      "k9-unpromoted-episodic-logs",
    );
    expect(classifyK9MachinePrivatePath("session.turns.jsonl")).toBe(
      "k9-unpromoted-episodic-logs",
    );
    expect(classifyK9MachinePrivatePath("vault.sqlite-wal")).toBe(
      "k9-vault-db",
    );
    expect(classifyK9MachinePrivatePath("vault-mounts.json")).toBe(
      "k9-local-mounts",
    );
    expect(
      classifyK9MachinePrivatePath("notes/promoted-note.md"),
    ).toBeUndefined();
  });

  test("strictly excludes harness.sqlite, -wal, -shm, blobs/, and unpromoted episodic logs while exporting promoted notes", async () => {
    const fixture = createIsolatedVaultFixture("k9-export");
    const notesDir = join(fixture.vaultBaseDir, "notes");
    const extraDir = join(fixture.vaultBaseDir, "workspace-src");
    mkdirSync(extraDir, { recursive: true });

    // Broad includeGlobs ["**/*"] to verify K-9 exclusion holds even when globs match everything.
    const manifest: VaultManifest = {
      ...fixture.manifest,
      sources: [
        {
          ...fixture.manifest.sources[0]!,
          includeGlobs: ["**/*"],
        },
        {
          id: "extra",
          label: "Workspace Source",
          rootUri: "./workspace-src",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
          access: "read-write",
        },
      ],
    };

    writeFileSync(
      join(notesDir, "regular-note.md"),
      "# Regular Note\n",
      "utf8",
    );

    // Simulate misplaced machine-private files inside SourceRefs as well.
    writeFileSync(join(notesDir, "harness.sqlite"), "fake-sqlite", "utf8");
    writeFileSync(join(notesDir, "harness.sqlite-wal"), "fake-wal", "utf8");
    writeFileSync(join(notesDir, "harness.sqlite-shm"), "fake-shm", "utf8");
    mkdirSync(join(notesDir, "blobs", "aa"), { recursive: true });
    writeFileSync(join(notesDir, "blobs", "aa", "aabbcc"), "raw-blob", "utf8");
    mkdirSync(join(extraDir, "episodic-logs"), { recursive: true });
    writeFileSync(
      join(extraDir, "episodic-logs", "session-1.json"),
      '{"secret":"unpromoted"}',
      "utf8",
    );
    writeFileSync(
      join(extraDir, "raw.turns.jsonl"),
      '{"turn":"unpromoted"}\n',
      "utf8",
    );
    writeFileSync(join(extraDir, "guide.md"), "# Workspace Guide\n", "utf8");

    // Create symlink inside notesDir to confirm symlink rejection.
    const externalSecret = join(fixture.rootDir, "host-secret.md");
    writeFileSync(externalSecret, "# Secret Outside Vault\n", "utf8");
    symlinkSync(externalSecret, join(notesDir, "linked-secret.md"));

    // Create real harness.sqlite + WAL/SHM + blobs + unpromoted episodic records in $KVERIA_DATA_PATH.
    const harnessPaths = resolveHarnessStoragePaths(manifest.id, fixture.env);
    const harnessDb = await openHarnessDatabase({
      filename: harnessPaths.harnessDatabaseFile,
    });
    const blobStore = createVaultBlobStore({ blobsDir: harnessPaths.blobsDir });
    const vaultStorage = resolveVaultStoragePaths(manifest.id, fixture.env);
    const vaultDb = await openVaultDatabase({
      filename: vaultStorage.databaseFile,
    });

    try {
      const store = createEpisodicMemoryStore(harnessDb);
      const blob = await blobStore.put("Large raw tool trace payload");
      harnessDb.createSession({
        id: "s-k9",
        vaultId: manifest.id,
        runtimeKind: "builtin",
      });
      const turn = store.recordTurn({
        id: "t-k9",
        sessionId: "s-k9",
        role: "assistant",
        contentPreview: "UNPROMOTED_RAW_TURN_NEVER_EXPORTED",
        contentBlobSha256: blob.sha256,
      });
      const decision = store.recordDecision({
        id: "d-k9",
        sessionId: "s-k9",
        turnId: turn.id,
        title: "Promoted Architecture Summary",
        rationale: "Only promoted Markdown notes should be exported.",
        status: "accepted",
      });
      store.recordToolCall({
        id: "tc-k9",
        sessionId: "s-k9",
        turnId: turn.id,
        toolName: "read_file",
        callId: "call-k9",
        status: "success",
        outputPreview: "UNPROMOTED_TOOL_OUTPUT_NEVER_EXPORTED",
      });

      // Live WAL mode harness.sqlite already has active -wal/-shm sidecars on disk;
      // also ensure vault-mounts.json exists for K-9 local-mounts exclusion check.
      writeFileSync(
        resolveVaultMountsFilePath(fixture.env),
        '{"schemaVersion":1,"vaults":{}}',
      );

      // Explicitly promote one Markdown note into Managed Vault Home ./notes.
      const promoted = promoteEpisodeToMarkdownNote({
        approved: true,
        title: "Published Decision Note",
        sessionId: "s-k9",
        episodicStore: store,
        decisionIds: [decision.id],
        manifest,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
      });

      const dryPlan = buildPublicationExportManifest({
        manifest,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
        harnessDb,
      });

      expect(dryPlan.boundaryPolicy).toBe("K-9-strict");
      expect(dryPlan.excludedPaths).toContain("harness.sqlite");
      expect(dryPlan.excludedPaths).toContain("harness.sqlite-wal");
      expect(dryPlan.excludedPaths).toContain("harness.sqlite-shm");
      expect(dryPlan.excludedPaths).toContain("blobs/");
      expect(dryPlan.excludedPaths).toContain("episodic-logs (unpromoted)");
      expect(dryPlan.excludedPaths).toContain("episodic-logs/");
      expect(dryPlan.excludedPaths).toContain("raw.turns.jsonl");
      expect(dryPlan.excludedPaths).toContain("vault.sqlite");
      expect(dryPlan.excludedPaths).toContain("vault-mounts.json");
      expect(dryPlan.excludedPaths).toContain("linked-secret.md");

      expect(dryPlan.audit.harnessDatabasePresent).toBe(true);
      expect(dryPlan.audit.blobsDirPresent).toBe(true);
      expect(dryPlan.audit.unpromotedEpisodicCounts).toEqual({
        sessions: 1,
        turns: 1,
        decisions: 1,
        toolCalls: 1,
      });

      const includedRelPaths = dryPlan.includedEntries.map(
        (item) => item.exportRelativePath,
      );
      expect(includedRelPaths).toEqual([
        "sources/extra/guide.md",
        `sources/notes/${promoted.fileName}`,
        "sources/notes/regular-note.md",
      ]);

      const exportDir = makeTempDir("k9-bundle-out-");
      const exported = exportVaultForPublication({
        manifest,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
        harnessDb,
        outputDir: exportDir,
        writeAuditReport: true,
      });

      expect(exported.dryRun).toBe(false);
      expect(existsSync(join(exportDir, "sources/notes/regular-note.md"))).toBe(
        true,
      );
      expect(
        existsSync(join(exportDir, `sources/notes/${promoted.fileName}`)),
      ).toBe(true);
      expect(existsSync(join(exportDir, "sources/extra/guide.md"))).toBe(true);
      expect(existsSync(exported.exportedManifestPath!)).toBe(true);
      expect(existsSync(exported.auditReportPath!)).toBe(true);

      // Machine-private files must NOT exist anywhere in exportDir.
      expect(existsSync(join(exportDir, "harness.sqlite"))).toBe(false);
      expect(existsSync(join(exportDir, "sources/notes/harness.sqlite"))).toBe(
        false,
      );
      expect(
        existsSync(join(exportDir, "sources/notes/harness.sqlite-wal")),
      ).toBe(false);
      expect(
        existsSync(join(exportDir, "sources/notes/harness.sqlite-shm")),
      ).toBe(false);
      expect(existsSync(join(exportDir, "sources/notes/blobs"))).toBe(false);
      expect(existsSync(join(exportDir, "sources/extra/episodic-logs"))).toBe(
        false,
      );
      expect(existsSync(join(exportDir, "sources/extra/raw.turns.jsonl"))).toBe(
        false,
      );
      expect(
        existsSync(join(exportDir, "sources/notes/linked-secret.md")),
      ).toBe(false);

      const exportedPromotedText = readFileSync(
        join(exportDir, `sources/notes/${promoted.fileName}`),
        "utf8",
      );
      expect(exportedPromotedText).toContain("Promoted Architecture Summary");
      expect(exportedPromotedText).not.toContain(
        "UNPROMOTED_RAW_TURN_NEVER_EXPORTED",
      );
      expect(exportedPromotedText).not.toContain(
        "UNPROMOTED_TOOL_OUTPUT_NEVER_EXPORTED",
      );

      const exportedManifestText = readFileSync(
        exported.exportedManifestPath!,
        "utf8",
      );
      expect(exportedManifestText).toContain("./sources/notes");
      expect(exportedManifestText).not.toContain(fixture.rootDir);

      // Non-empty outputDir without overwrite fails closed.
      expect(() =>
        exportVaultForPublication({
          manifest,
          vaultBaseDir: fixture.vaultBaseDir,
          env: fixture.env,
          outputDir: exportDir,
        }),
      ).toThrow(/non-empty/);

      // Output directory inside vaultBaseDir or a SourceRef root is forbidden.
      expect(() =>
        exportVaultForPublication({
          manifest,
          vaultBaseDir: fixture.vaultBaseDir,
          env: fixture.env,
          outputDir: join(notesDir, "nested-export"),
        }),
      ).toThrow(/must not reside inside/);
    } finally {
      vaultDb.close();
      harnessDb.close();
    }
  });

  test("rejects symlinked outputDir, symlinked ancestors, pre-planted output symlinks, and empty/filtered SourceRef roots", () => {
    const fixture = createIsolatedVaultFixture("k9-out-guards");
    const notesDir = join(fixture.vaultBaseDir, "notes");
    const emptySourceDir = makeTempDir("k9-empty-source-");
    writeFileSync(join(notesDir, "note.md"), "# Note\n", "utf8");

    const manifest: VaultManifest = {
      ...fixture.manifest,
      sources: [
        ...fixture.manifest.sources,
        {
          id: "empty-external",
          label: "Empty External Source",
          rootUri: emptySourceDir,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-write",
        },
      ],
    };

    // 1. Exporting into an empty or sourceIds-filtered-out SourceRef root is blocked.
    expect(() =>
      exportVaultForPublication({
        manifest,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
        sourceIds: ["notes"],
        outputDir: join(emptySourceDir, "sub"),
      }),
    ).toThrow(/must not reside inside an active SourceRef root/);

    // 2. Direct symlink outputDir and symlinked ancestor of outputDir are blocked.
    const realTarget = makeTempDir("k9-real-target-");
    const linkParent = makeTempDir("k9-link-parent-");
    const symlinkOut = join(linkParent, "symlink-out");
    symlinkSync(realTarget, symlinkOut);

    expect(() =>
      exportVaultForPublication({
        manifest,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
        outputDir: symlinkOut,
      }),
    ).toThrow(/non-symlink directory/);

    expect(() =>
      exportVaultForPublication({
        manifest,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
        outputDir: join(symlinkOut, "nested-nonexistent"),
      }),
    ).toThrow(/non-symlink directory/);

    // 3. Path traversing an upper symlink alias into vaultBaseDir is caught canonically.
    const rootAliasSymlink = join(linkParent, "root-alias");
    symlinkSync(fixture.rootDir, rootAliasSymlink);
    expect(() =>
      exportVaultForPublication({
        manifest,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
        outputDir: join(rootAliasSymlink, "vaults", "k9-out-guards", "sub"),
      }),
    ).toThrow(/must not reside inside vaultBaseDir/);

    // 4. Pre-planted symlinked subdirectory inside outputDir with overwrite: true is rejected.
    const outWithPlantedSymlink = makeTempDir("k9-planted-link-");
    const outsideVictim = makeTempDir("k9-victim-");
    mkdirSync(join(outWithPlantedSymlink, "sources"), { recursive: true });
    symlinkSync(outsideVictim, join(outWithPlantedSymlink, "sources", "notes"));
    expect(() =>
      exportVaultForPublication({
        manifest,
        vaultBaseDir: fixture.vaultBaseDir,
        env: fixture.env,
        outputDir: outWithPlantedSymlink,
        overwrite: true,
      }),
    ).toThrow(/symbolic link inside outputDir/);
    expect(existsSync(join(outsideVictim, "note.md"))).toBe(false);
  });
});
