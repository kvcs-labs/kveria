import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  checkCaseOnlyPathCollision,
  DEFAULT_VAULT_INTERNAL_DIRS,
  detectCaseOnlyPathCollisions,
  type EnvMap,
  isVaultRelativeRootUri,
  normalizeVaultRelativePath,
  parseVaultManifestJsonc,
  resolveVaultMountsFilePath,
  resolveVaultStoragePaths,
  toVaultRelativeRootUri,
  type VaultManifest,
  validateVaultManifest,
} from "@kveria/core";
import {
  clearVaultSourceMountOverride,
  collectVaultSourceRelativePaths,
  getVaultSourceMountOverride,
  mapVaultSource,
  openKvcsVaultLedger,
  openVaultDatabase,
  readVaultMountsDocument,
  reconcileVault,
  resolveSourceRootUri,
  resolveVaultMounts,
  resolveVaultRelativePath,
  resolveVaultSourceMount,
  setVaultSourceMountOverride,
  toVaultRelativeUriIfInside,
} from "@kveria/storage";
import { grepVaultSources } from "@kveria/retrieval";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-mounts-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(rootDir: string): EnvMap {
  return {
    HOME: rootDir,
    KVERIA_CONFIG_PATH: join(rootDir, "config"),
    KVERIA_DATA_PATH: join(rootDir, "data"),
    KVERIA_STATE_PATH: join(rootDir, "state"),
    KVERIA_CACHE_PATH: join(rootDir, "cache"),
    KVERIA_VAULT_PATH: join(rootDir, "vaults"),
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

describe("Vault Relative Path Normalization, Local Mounts & Case-Collision Hygiene", () => {
  test("resolves $KVERIA_STATE_PATH/vault-mounts.json via paths helper", () => {
    const envWithKveria: EnvMap = { KVERIA_STATE_PATH: "/custom/state/kveria" };
    expect(resolveVaultMountsFilePath(envWithKveria)).toBe(
      "/custom/state/kveria/vault-mounts.json",
    );

    const envWithXdg: EnvMap = { XDG_STATE_HOME: "/xdg/state" };
    expect(resolveVaultMountsFilePath(envWithXdg)).toBe(
      "/xdg/state/kveria/vault-mounts.json",
    );
  });

  test("normalizes Vault-relative paths to UTF-8 NFC + POSIX / and rejects traversal or illegal chars", () => {
    expect(normalizeVaultRelativePath("./notes")).toBe("notes");
    expect(normalizeVaultRelativePath(".\\assets\\images\\")).toBe(
      "assets/images",
    );
    expect(normalizeVaultRelativePath("./annotations//cafe\u0301.jsonc")).toBe(
      "annotations/caf\u00e9.jsonc",
    );
    expect(normalizeVaultRelativePath(".", { allowRootDot: true })).toBe(".");
    expect(toVaultRelativeRootUri("notes\\sub")).toBe("./notes/sub");
    expect(toVaultRelativeRootUri(".")).toBe(".");

    expect(DEFAULT_VAULT_INTERNAL_DIRS).toEqual({
      notes: "./notes",
      assets: "./assets",
      annotations: "./annotations",
    });

    const tempRoot = makeTempDir();
    const vaultBaseDir = join(tempRoot, "vault-home");
    const otherBaseDir = join(tempRoot, "other-dir");
    expect(resolveVaultRelativePath(vaultBaseDir, "./notes")).toBe(
      join(vaultBaseDir, "notes"),
    );
    expect(resolveVaultRelativePath(vaultBaseDir, "./assets")).toBe(
      join(vaultBaseDir, "assets"),
    );
    expect(resolveVaultRelativePath(vaultBaseDir, "./annotations")).toBe(
      join(vaultBaseDir, "annotations"),
    );
    expect(resolveVaultRelativePath(vaultBaseDir, ".")).toBe(vaultBaseDir);

    expect(
      toVaultRelativeUriIfInside(join(vaultBaseDir, "notes"), vaultBaseDir),
    ).toBe("./notes");
    expect(toVaultRelativeUriIfInside(vaultBaseDir, vaultBaseDir)).toBe(".");
    expect(
      toVaultRelativeUriIfInside(join(otherBaseDir, "notes"), vaultBaseDir),
    ).toBeUndefined();

    // Traversal, absolute paths, drive letters, URI schemes, controls, and illegal characters
    expect(() => normalizeVaultRelativePath("../escape")).toThrow("traversal");
    expect(() => normalizeVaultRelativePath("./notes/../../escape")).toThrow(
      "traversal",
    );
    expect(() => normalizeVaultRelativePath("/etc/passwd")).toThrow("absolute");
    expect(() => normalizeVaultRelativePath("\\\\server\\share")).toThrow(
      "Windows drive or UNC",
    );
    expect(() => normalizeVaultRelativePath("C:\\Users\\notes")).toThrow(
      "Windows drive or UNC",
    );
    expect(() => normalizeVaultRelativePath("file:///tmp/notes")).toThrow(
      "URI scheme",
    );
    expect(() => normalizeVaultRelativePath("notes/bad\0.md")).toThrow(
      "control characters",
    );
    expect(() => normalizeVaultRelativePath("notes/bad\n.md")).toThrow(
      "control characters",
    );
    expect(() => normalizeVaultRelativePath("notes/bad<name>.md")).toThrow(
      "illegal character",
    );
    expect(() => normalizeVaultRelativePath("notes/bad:name.md")).toThrow(
      "illegal character",
    );
    expect(() => normalizeVaultRelativePath(".")).toThrow("child path");

    // validateVaultManifest catches traversal and control characters in relative rootUri
    const badManifest: VaultManifest = {
      schemaVersion: 1,
      id: "bad-vault",
      name: "Bad Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "escape",
          label: "Escape",
          rootUri: "../outside",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ],
    };
    const badResult = validateVaultManifest(badManifest);
    expect(badResult.valid).toBe(false);
    expect(badResult.errors.some((e) => e.includes("traversal"))).toBe(true);
  });

  test("resolves Vault-relative directories, cross-OS unmapped sources, missing folders, and single-pass env tokens", () => {
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "portable");
    mkdirSync(join(vaultBaseDir, "notes"), { recursive: true });
    mkdirSync(join(vaultBaseDir, "assets"), { recursive: true });
    // Deliberately omit ./annotations on disk to verify missing_on_disk vs unmapped.

    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "portable",
      name: "Portable Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
        {
          id: "assets",
          label: "Assets",
          rootUri: "./assets",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
        },
        {
          id: "annotations",
          label: "Annotations",
          rootUri: "./annotations",
          includeGlobs: ["**/*.jsonc"],
          excludeGlobs: [],
        },
        {
          id: "win-archive",
          label: "Windows Archive",
          rootUri: "D:\\Media\\Archive",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
        },
        {
          id: "ext-uri",
          label: "External URI",
          rootUri: "ext://nas-library",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
        },
        {
          id: "unknown-token",
          label: "Unknown Token",
          rootUri: "$KVERIA_VAULT_PATH_EXTRA/notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ],
    };

    const report = resolveVaultMounts({
      manifest,
      vaultBaseDir,
      env,
      platform: "linux",
    });

    expect(report.vaultId).toBe("portable");
    expect(report.resolvedCount).toBe(2);
    expect(report.missingOnDiskCount).toBe(1);
    expect(report.unmappedCount).toBe(3);
    expect(report.offlineOnDeviceCount).toBe(0);
    expect(report.needsMapping).toBe(true);

    const byId = new Map(report.sources.map((s) => [s.sourceRefId, s]));
    expect(byId.get("notes")).toMatchObject({
      state: "resolved",
      origin: "vault-relative",
      resolvedPath: join(vaultBaseDir, "notes"),
    });
    expect(byId.get("assets")).toMatchObject({
      state: "resolved",
      origin: "vault-relative",
      resolvedPath: join(vaultBaseDir, "assets"),
    });
    expect(byId.get("annotations")).toMatchObject({
      state: "missing_on_disk",
      origin: "vault-relative",
      resolvedPath: join(vaultBaseDir, "annotations"),
    });
    expect(byId.get("win-archive")).toMatchObject({
      state: "unmapped",
      origin: "manifest",
    });
    expect(byId.get("ext-uri")?.state).toBe("unmapped");
    expect(byId.get("unknown-token")?.state).toBe("unmapped");

    // Simulated win32 sees POSIX manifest rootUri as unmapped while ./notes resolves.
    const posixManifestSource = {
      id: "linux-only",
      label: "Linux Path",
      rootUri: "/mnt/library",
      includeGlobs: ["**/*.md"],
      excludeGlobs: [],
    };
    const winCheck = resolveVaultSourceMount(
      posixManifestSource,
      "portable",
      vaultBaseDir,
      { env, platform: "win32", isDirectoryFn: () => false },
    );
    expect(winCheck.state).toBe("unmapped");

    // Single-pass env expansion does not re-expand literal $HOME inside KVERIA_VAULT_PATH.
    const literalHomeEnv: EnvMap = {
      ...env,
      KVERIA_VAULT_PATH: join(rootDir, "$HOME"),
    };
    expect(
      resolveSourceRootUri("$KVERIA_VAULT_PATH/notes", literalHomeEnv),
    ).toBe(join(rootDir, "$HOME", "notes"));
    expect(() => resolveSourceRootUri("./notes", env)).toThrow("vaultBaseDir");
    expect(isVaultRelativeRootUri("./notes")).toBe(true);
    expect(isVaultRelativeRootUri("$KVERIA_VAULT_PATH/notes")).toBe(false);
    expect(isVaultRelativeRootUri("D:\\Notes")).toBe(false);

    // Browser-safe file:// URI decoding across POSIX and Windows forms
    const spacedPath = join(rootDir, "my notes");
    expect(resolveSourceRootUri(pathToFileURL(spacedPath).href, env)).toBe(
      spacedPath,
    );
    expect(() =>
      resolveSourceRootUri("file:///C:/Notes", env, undefined, "linux"),
    ).toThrow("Windows file URI");
    expect(
      resolveSourceRootUri("file:///C:/Notes", env, undefined, "win32"),
    ).toBe("C:\\Notes");
    expect(
      resolveSourceRootUri(
        "file://fileserver/vault/notes",
        env,
        undefined,
        "win32",
      ),
    ).toBe("\\\\fileserver\\vault\\notes");
    expect(() =>
      resolveSourceRootUri("file:///tmp/%E0%A4%A", env, undefined, "linux"),
    ).toThrow("Invalid percent-encoding");
  });

  test("stores non-synced vault-mounts.json overrides without mutating *.vault.jsonc unless opt-in flag is set", () => {
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "sync-safe");
    const notesDir = join(vaultBaseDir, "notes");
    const localMediaDir = join(rootDir, "local-media");
    mkdirSync(notesDir, { recursive: true });
    mkdirSync(localMediaDir, { recursive: true });

    const manifestPath = join(vaultBaseDir, "sync-safe.vault.jsonc");
    const initialManifestText = [
      "// Shared cross-OS manifest",
      "{",
      '  "schemaVersion": 1,',
      '  "id": "sync-safe",',
      '  "name": "Sync Safe Vault",',
      '  "createdAt": "2026-12-14T00:00:00.000Z",',
      '  "relocationHint": "prompt",',
      '  "sources": [',
      "    {",
      '      "id": "notes",',
      '      "label": "Notes",',
      '      "rootUri": "./notes",',
      '      "includeGlobs": ["**/*.md"],',
      '      "excludeGlobs": []',
      "    },",
      "    {",
      '      "id": "media",',
      '      "label": "Media Archive",',
      '      "rootUri": "D:\\\\MediaArchive",',
      '      "includeGlobs": ["**/*.png", "**/*.pdf"],',
      '      "excludeGlobs": []',
      "    }",
      "  ]",
      "}",
      "",
    ].join("\n");
    writeFileSync(manifestPath, initialManifestText, "utf8");
    const manifestMtimeBefore = statSync(manifestPath).mtimeMs;

    // 1. Default mapping writes only to $KVERIA_STATE_PATH/vault-mounts.json.
    const mappedLocal = mapVaultSource({
      manifestPath,
      sourceRefId: "media",
      localRootUriOrPath: localMediaDir,
      env,
      nowIso: () => "2026-12-14T10:00:00.000Z",
    });

    expect(mappedLocal.manifestUpdated).toBe(false);
    expect(mappedLocal.mountsFilePath).toBe(resolveVaultMountsFilePath(env));
    expect(readFileSync(manifestPath, "utf8")).toBe(initialManifestText);
    expect(statSync(manifestPath).mtimeMs).toBe(manifestMtimeBefore);

    const override = getVaultSourceMountOverride("sync-safe", "media", env);
    expect(override).toEqual({
      localRootUriOrPath: localMediaDir,
      updatedAt: "2026-12-14T10:00:00.000Z",
    });

    const resolvedReport = resolveVaultMounts({
      manifest: mappedLocal.manifest,
      vaultBaseDir,
      env,
    });
    expect(resolvedReport.resolvedCount).toBe(2);
    expect(resolvedReport.needsMapping).toBe(false);
    expect(
      resolvedReport.sources.find((s) => s.sourceRefId === "media"),
    ).toMatchObject({
      state: "resolved",
      origin: "local-override",
      resolvedPath: localMediaDir,
    });

    // 2. Marking offline_on_device preserves local path and hides mount warnings.
    const markedOffline = mapVaultSource({
      manifestPath,
      sourceRefId: "media",
      offlineOnDevice: true,
      env,
      nowIso: () => "2026-12-14T10:05:00.000Z",
    });
    expect(markedOffline.manifestUpdated).toBe(false);
    expect(readFileSync(manifestPath, "utf8")).toBe(initialManifestText);

    const offlineReport = resolveVaultMounts({
      manifest: markedOffline.manifest,
      vaultBaseDir,
      env,
    });
    expect(offlineReport.offlineOnDeviceCount).toBe(1);
    expect(offlineReport.needsMapping).toBe(false);
    expect(
      offlineReport.sources.find((s) => s.sourceRefId === "media"),
    ).toMatchObject({
      state: "offline_on_device",
      origin: "offline-override",
    });

    // 2b. Remapping a previously offline_on_device source without explicit offlineOnDevice: false clears offlineOnDevice.
    const remappedOnline = mapVaultSource({
      manifestPath,
      sourceRefId: "media",
      localRootUriOrPath: localMediaDir,
      env,
      nowIso: () => "2026-12-14T10:07:00.000Z",
    });
    expect(remappedOnline.override?.offlineOnDevice).toBeUndefined();
    const remappedReport = resolveVaultMounts({
      manifest: remappedOnline.manifest,
      vaultBaseDir,
      env,
    });
    expect(
      remappedReport.sources.find((s) => s.sourceRefId === "media"),
    ).toMatchObject({
      state: "resolved",
      origin: "local-override",
      resolvedPath: localMediaDir,
    });

    // 3. Clearing override restores manifest-level unmapped status.
    expect(
      clearVaultSourceMountOverride({
        vaultId: "sync-safe",
        sourceRefId: "media",
        env,
      }),
    ).toBe(true);
    expect(readVaultMountsDocument(env).vaults["sync-safe"]).toBeUndefined();

    // 4. Rejects writing offlineOnDevice into shared *.vault.jsonc.
    expect(() =>
      mapVaultSource({
        manifestPath,
        sourceRefId: "media",
        offlineOnDevice: true,
        updateSharedManifest: true,
        env,
      }),
    ).toThrow("machine-local");

    // 5. Explicit opt-in updateSharedManifest updates *.vault.jsonc cleanly.
    const optInUpdated = mapVaultSource({
      manifestPath,
      sourceRefId: "media",
      localRootUriOrPath: localMediaDir,
      sharedManifestRootUri: "./assets",
      updateSharedManifest: true,
      env,
      nowIso: () => "2026-12-14T10:10:00.000Z",
    });
    expect(optInUpdated.manifestUpdated).toBe(true);
    expect(
      optInUpdated.manifest.sources.find((s) => s.id === "media")?.rootUri,
    ).toBe("./assets");
    expect(readFileSync(manifestPath, "utf8")).toContain('"./assets"');
  });

  test("reconcileVault resolves ./notes via vaultBaseDir and respects offlineOnDevice without retracting locators", async () => {
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "partial");
    const notesDir = join(vaultBaseDir, "notes");
    const mediaDir = join(rootDir, "heavy-media");
    mkdirSync(notesDir, { recursive: true });
    mkdirSync(mediaDir, { recursive: true });
    writeFileSync(join(notesDir, "daily.md"), "Synced daily note.", "utf8");
    writeFileSync(join(mediaDir, "scan.png"), "fake-png-bytes", "utf8");

    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "partial",
      name: "Partial Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
        {
          id: "heavy-media",
          label: "Heavy Media",
          rootUri: mediaDir,
          includeGlobs: ["**/*.png"],
          excludeGlobs: [],
        },
      ],
    };

    const storagePaths = resolveVaultStoragePaths("partial", env);
    const db = await openVaultDatabase({ filename: storagePaths.databaseFile });
    try {
      const ledger = await openKvcsVaultLedger({
        repoId: "partial",
        database: db,
      });
      try {
        const firstRun = reconcileVault({
          manifest,
          database: db,
          ledger,
          vaultBaseDir,
          env,
        });
        expect(firstRun.summary.addedCount).toBe(2);
        expect(firstRun.offlineSourceIds).toEqual([]);

        // Mark heavy-media as intentionally offline on this device.
        setVaultSourceMountOverride({
          vaultId: "partial",
          sourceRefId: "heavy-media",
          offlineOnDevice: true,
          env,
        });

        const secondRun = reconcileVault({
          manifest,
          database: db,
          ledger,
          vaultBaseDir,
          env,
          confirmMissing: true,
        });
        expect(secondRun.offlineSourceIds).toEqual(["heavy-media"]);
        expect(secondRun.summary.retractedCount).toBe(0);
        expect(secondRun.summary.sourceOfflineCount).toBe(1);
        expect(secondRun.summary.unchangedCount).toBe(1);
      } finally {
        ledger.close();
      }
    } finally {
      db.close();
    }
  });

  test("detectCaseOnlyPathCollisions and checkCaseOnlyPathCollision are deterministic and root-scoped", () => {
    const forward = detectCaseOnlyPathCollisions([
      { sourceRefId: "notes", relativePath: "Note.md" },
      { sourceRefId: "notes", relativePath: "note.md" },
      { sourceRefId: "notes", relativePath: "Archive/2026/Entry.md" },
      { sourceRefId: "notes", relativePath: "archive/2026/Other.md" },
      { sourceRefId: "notes", relativePath: "unicode/caf\u0065\u0301.md" },
      { sourceRefId: "notes", relativePath: "unicode/caf\u00e9.md" },
      { sourceRefId: "other-root", relativePath: "note.md" },
    ]);

    const reversed = detectCaseOnlyPathCollisions([
      { sourceRefId: "other-root", relativePath: "note.md" },
      { sourceRefId: "notes", relativePath: "unicode/caf\u00e9.md" },
      { sourceRefId: "notes", relativePath: "unicode/caf\u0065\u0301.md" },
      { sourceRefId: "notes", relativePath: "archive/2026/Other.md" },
      { sourceRefId: "notes", relativePath: "Archive/2026/Entry.md" },
      { sourceRefId: "notes", relativePath: "note.md" },
      { sourceRefId: "notes", relativePath: "Note.md" },
    ]);

    expect(forward).toEqual(reversed);
    expect(forward).toEqual([
      {
        sourceRefId: "notes",
        kind: "directory",
        parentDir: "",
        foldedPath: "archive",
        collidingPaths: ["Archive", "archive"],
      },
      {
        sourceRefId: "notes",
        kind: "file",
        parentDir: "",
        foldedPath: "note.md",
        collidingPaths: ["Note.md", "note.md"],
      },
    ]);

    // Rename/create helper catches collisions and accepts distinct names.
    const collision = checkCaseOnlyPathCollision(
      "sub/NOTE.md",
      ["sub/note.md", "sub/other.md"],
      "notes",
    );
    expect(collision).toEqual({
      sourceRefId: "notes",
      kind: "file",
      parentDir: "sub",
      foldedPath: "sub/note.md",
      collidingPaths: ["sub/NOTE.md", "sub/note.md"],
    });
    expect(
      checkCaseOnlyPathCollision("sub/unique.md", ["sub/note.md"], "notes"),
    ).toBeUndefined();
  });

  test("mapVaultSource validates top-level manifest shape cleanly and grepVaultSources honors vaultBaseDir and offline overrides", () => {
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "grep-portable");
    const notesDir = join(vaultBaseDir, "notes");
    const extDir = join(rootDir, "ext-docs");
    mkdirSync(notesDir, { recursive: true });
    mkdirSync(extDir, { recursive: true });
    writeFileSync(
      join(notesDir, "local.md"),
      "needle-in-relative-notes\n",
      "utf8",
    );
    writeFileSync(join(extDir, "remote.md"), "needle-in-override\n", "utf8");

    const emptyManifestPath = join(vaultBaseDir, "broken.vault.jsonc");
    writeFileSync(emptyManifestPath, "{}", "utf8");
    expect(() =>
      mapVaultSource({
        manifestPath: emptyManifestPath,
        sourceRefId: "notes",
        localRootUriOrPath: notesDir,
        env,
      }),
    ).toThrow('"id" must be a string');

    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "grep-portable",
      name: "Grep Portable",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
        {
          id: "ext",
          label: "External",
          rootUri: "D:\\Docs",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ],
    };

    // Unmapped D:\Docs is skipped; ./notes is searched via vaultBaseDir.
    const resInitial = grepVaultSources({
      manifest,
      pattern: "needle",
      vaultBaseDir,
      env,
    });
    expect(resInitial.matches.map((m) => m.sourceRefId)).toEqual(["notes"]);

    // Local override maps D:\Docs -> extDir cleanly.
    setVaultSourceMountOverride({
      vaultId: "grep-portable",
      sourceRefId: "ext",
      localRootUriOrPath: extDir,
      env,
    });
    const resMapped = grepVaultSources({
      manifest,
      pattern: "needle",
      vaultBaseDir,
      env,
    });
    expect(resMapped.matches.map((m) => m.sourceRefId)).toEqual([
      "ext",
      "notes",
    ]);

    // Marking ext offline excludes it from grep even though extDir exists on disk.
    setVaultSourceMountOverride({
      vaultId: "grep-portable",
      sourceRefId: "ext",
      offlineOnDevice: true,
      env,
    });
    const resOffline = grepVaultSources({
      manifest,
      pattern: "needle",
      vaultBaseDir,
      env,
    });
    expect(resOffline.matches.map((m) => m.sourceRefId)).toEqual(["notes"]);

    // Re-mapping clears sticky offlineOnDevice and restores searchability.
    setVaultSourceMountOverride({
      vaultId: "grep-portable",
      sourceRefId: "ext",
      localRootUriOrPath: extDir,
      env,
    });
    const resRestored = grepVaultSources({
      manifest,
      pattern: "needle",
      vaultBaseDir,
      env,
    });
    expect(resRestored.matches.map((m) => m.sourceRefId)).toEqual([
      "ext",
      "notes",
    ]);
    expect(resRestored.skippedUnavailableSources).toEqual([]);
  });

  test("enforces CodeRabbit invariants: empty dir collisions, mixed kind order independence, JSONC edge cases, $HOME\\docs separator, symlink root rejection, and atomic opt-in rollback", () => {
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "invariants");
    const notesDir = join(vaultBaseDir, "notes");
    const outsideDir = join(rootDir, "outside-secret");
    mkdirSync(notesDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    // 1. Empty sibling directories (Notes vs notes) + symlinked subdir exclusion in collectVaultSourceRelativePaths
    const dirA = join(notesDir, "EmptyDir");
    const dirB = join(notesDir, "emptydir");
    mkdirSync(dirA, { recursive: true });
    mkdirSync(dirB, { recursive: true });
    symlinkSync(outsideDir, join(notesDir, "symlink-dir"));
    const collected = collectVaultSourceRelativePaths(
      {
        id: "notes",
        label: "Notes",
        rootUri: "./notes",
        includeGlobs: ["**/*"],
        excludeGlobs: [],
      },
      vaultBaseDir + "/notes",
    );
    expect(collected.some((item) => item.relativePath === "symlink-dir")).toBe(
      false,
    );
    const emptyCollisions = detectCaseOnlyPathCollisions(
      collected.map((item) => ({
        sourceRefId: "notes",
        relativePath: item.relativePath,
        kind: item.kind,
      })),
    );
    if (
      collected.some((item) => item.relativePath === "EmptyDir") &&
      collected.some((item) => item.relativePath === "emptydir")
    ) {
      expect(emptyCollisions).toEqual([
        {
          sourceRefId: "notes",
          kind: "directory",
          parentDir: "",
          foldedPath: "emptydir",
          collidingPaths: ["EmptyDir", "emptydir"],
        },
      ]);
    }

    // 2. Mixed file/dir kind accumulation is order-independent
    const mixedForward = detectCaseOnlyPathCollisions([
      { sourceRefId: "s", relativePath: "Docs/a.md" },
      { sourceRefId: "s", relativePath: "Docs", kind: "file" },
      { sourceRefId: "s", relativePath: "docs", kind: "dir" },
    ]);
    const mixedReverse = detectCaseOnlyPathCollisions([
      { sourceRefId: "s", relativePath: "docs", kind: "dir" },
      { sourceRefId: "s", relativePath: "Docs", kind: "file" },
      { sourceRefId: "s", relativePath: "Docs/a.md" },
    ]);
    expect(mixedForward).toEqual(mixedReverse);
    expect(mixedForward[0]?.kind).toBe("mixed");

    // 3. Rejects non-plain-object `vaults: []` in vault-mounts.json
    const mountsPath = resolveVaultMountsFilePath(env);
    mkdirSync(join(rootDir, "state"), { recursive: true });
    writeFileSync(
      mountsPath,
      JSON.stringify({ schemaVersion: 1, vaults: [] }),
      "utf8",
    );
    expect(() => readVaultMountsDocument(env)).toThrow('"vaults" object');
    rmSync(mountsPath, { force: true });

    // 4. JSONC parser preserves block comment token boundaries & rejects invalid commas
    expect(parseVaultManifestJsonc('{"a":1/*c*/,}')).toEqual({ a: 1 });
    expect(() => parseVaultManifestJsonc('{"a":1/*c*/"b":2}')).toThrow();
    expect(() => parseVaultManifestJsonc("[,]")).toThrow();
    expect(() => parseVaultManifestJsonc("[1,,]")).toThrow();

    // 5. $HOME\docs preserves path separator on POSIX
    expect(resolveSourceRootUri("$HOME\\docs", env, undefined, "linux")).toBe(
      join(rootDir, "docs"),
    );

    // 6. Symlink source root is rejected as unmapped and surfaced in grep skippedUnavailableSources
    const symlinkSourceRoot = join(rootDir, "symlinked-source");
    symlinkSync(outsideDir, symlinkSourceRoot);
    const symlinkManifest: VaultManifest = {
      schemaVersion: 1,
      id: "sym-vault",
      name: "Symlink Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
        {
          id: "sym-src",
          label: "Symlink",
          rootUri: symlinkSourceRoot,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ],
    };
    const symMount = resolveVaultSourceMount(
      symlinkManifest.sources[1]!,
      "sym-vault",
      vaultBaseDir,
      { env },
    );
    expect(symMount.state).toBe("unmapped");
    expect(symMount.reason).toContain("symbolic link");

    const grepWithSym = grepVaultSources({
      manifest: symlinkManifest,
      pattern: "anything",
      vaultBaseDir,
      env,
    });
    expect(grepWithSym.skippedUnavailableSources).toEqual(["sym-src"]);

    // 7. mapVaultSource with updateSharedManifest does not mutate *.vault.jsonc if vault-mounts.json is corrupt
    const atomicManifestPath = join(vaultBaseDir, "atomic.vault.jsonc");
    const atomicManifestText = JSON.stringify(
      {
        schemaVersion: 1,
        id: "atomic",
        name: "Atomic",
        createdAt: "2026-12-14T00:00:00.000Z",
        relocationHint: "prompt",
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri: "./notes",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
          },
        ],
      },
      null,
      2,
    );
    writeFileSync(atomicManifestPath, atomicManifestText, "utf8");
    writeFileSync(mountsPath, "{corrupt", "utf8");
    expect(() =>
      mapVaultSource({
        manifestPath: atomicManifestPath,
        sourceRefId: "notes",
        localRootUriOrPath: notesDir,
        sharedManifestRootUri: "./notes-v2",
        updateSharedManifest: true,
        env,
      }),
    ).toThrow("Failed to parse vault-mounts.json");
    expect(readFileSync(atomicManifestPath, "utf8")).toBe(atomicManifestText);
  });
});
