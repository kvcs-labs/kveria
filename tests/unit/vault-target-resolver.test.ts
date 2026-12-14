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
import { join, resolve } from "node:path";
import {
  createDefaultManagedVaultHomeSource,
  getSourceRefAccess,
  parseValidatedVaultManifestRecord,
  validateVaultManifest,
  type EnvMap,
  type SourceRef,
  type VaultManifest,
} from "@kveria/core";
import {
  allocateNonCollidingFileName,
  assertSourceRefWritable,
  checkCreatedPathGlobVisibility,
  ensureManagedVaultHome,
  requireWritableSourceRef,
  resolveVaultCreationTarget,
  VaultTargetError,
} from "@kveria/storage";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-target-resolver-"): string {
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

describe("Managed Vault Home, SourceRef Access Policy & Target Resolver", () => {
  test("validates SourceRef.access, defaultTargetSourceId, and newFilePlacement while keeping manifest.ts browser-safe", async () => {
    const manifestSource = readFileSync(
      resolve(import.meta.dir, "../../packages/core/src/vault/manifest.ts"),
      "utf8",
    );
    const pathUtilsSource = readFileSync(
      resolve(import.meta.dir, "../../packages/core/src/vault/path-utils.ts"),
      "utf8",
    );
    expect(manifestSource).not.toMatch(/from\s+["']node:/);
    expect(manifestSource).not.toMatch(/from\s+["']\.\/mounts\.ts["']/);
    expect(pathUtilsSource).not.toMatch(/from\s+["']node:/);

    const browserOutDir = makeTempDir("kveria-browser-build-");
    const browserBuild = await Bun.build({
      entrypoints: [
        resolve(import.meta.dir, "../../packages/core/src/vault/manifest.ts"),
      ],
      outdir: browserOutDir,
      target: "browser",
      format: "esm",
    });
    expect(browserBuild.success).toBe(true);

    const parsed = parseValidatedVaultManifestRecord({
      schemaVersion: 1,
      id: "alpha",
      name: "Alpha Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      newFilePlacement: "always-default",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-write",
        },
        {
          id: "refs",
          label: "Reference Library",
          rootUri: "./refs",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
          access: "read-only",
        },
      ],
    });
    expect(parsed.defaultTargetSourceId).toBe("notes");
    expect(parsed.newFilePlacement).toBe("always-default");
    expect(parsed.sources[0]?.access).toBe("read-write");
    expect(parsed.sources[1]?.access).toBe("read-only");
    expect(getSourceRefAccess(parsed.sources[1]!)).toBe("read-only");

    expect(() =>
      parseValidatedVaultManifestRecord({
        schemaVersion: 1,
        id: "alpha",
        name: "Alpha",
        sources: [
          {
            id: "notes",
            rootUri: "./notes",
            access: "admin",
          },
        ],
      }),
    ).toThrow('"read-write" or "read-only"');

    expect(() =>
      parseValidatedVaultManifestRecord({
        schemaVersion: 1,
        id: "alpha",
        name: "Alpha",
        newFilePlacement: "random",
        sources: [{ id: "notes", rootUri: "./notes" }],
      }),
    ).toThrow('"active-folder" or "always-default"');

    const badDefault = validateVaultManifest({
      ...parsed,
      defaultTargetSourceId: "missing-source",
    });
    expect(badDefault.valid).toBe(false);
    expect(
      badDefault.errors.some((e) => e.includes("defaultTargetSourceId")),
    ).toBe(true);
  });

  test("ensureManagedVaultHome provisions ./notes on empty or read-only-only Vaults and rejects symlinked home dirs", () => {
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "empty-vault");
    mkdirSync(vaultBaseDir, { recursive: true });

    const defaultSource = createDefaultManagedVaultHomeSource();
    expect(defaultSource).toEqual({
      id: "notes",
      label: "Notes",
      rootUri: "./notes",
      includeGlobs: ["**/*.md", "**/*.txt"],
      excludeGlobs: ["**/.git/**", "**/node_modules/**"],
      access: "read-write",
    });

    const emptyManifest: VaultManifest = {
      schemaVersion: 1,
      id: "empty-vault",
      name: "Empty Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [],
    };

    const ensured = ensureManagedVaultHome({
      manifest: emptyManifest,
      vaultBaseDir,
      env,
    });
    expect(ensured.manifestUpdated).toBe(true);
    expect(ensured.dirCreated).toBe(true);
    expect(ensured.defaultTargetSourceId).toBe("notes");
    expect(ensured.manifest.defaultTargetSourceId).toBe("notes");
    expect(ensured.manifest.sources).toHaveLength(1);
    expect(ensured.dirPath).toBe(join(vaultBaseDir, "notes"));
    expect(existsSync(join(vaultBaseDir, "notes"))).toBe(true);

    // Calling again is idempotent.
    const second = ensureManagedVaultHome({
      manifest: ensured.manifest,
      vaultBaseDir,
      env,
    });
    expect(second.manifestUpdated).toBe(false);
    expect(second.dirCreated).toBe(false);

    // Read-only-only manifest also gets Managed Vault Home provisioned.
    const roVaultBase = join(rootDir, "vaults", "ro-only");
    const roDir = join(rootDir, "external-ro");
    mkdirSync(roVaultBase, { recursive: true });
    mkdirSync(roDir, { recursive: true });
    const roOnlyManifest: VaultManifest = {
      schemaVersion: 1,
      id: "ro-only",
      name: "Read-Only Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "refs",
          label: "Refs",
          rootUri: roDir,
          includeGlobs: ["**/*"],
          excludeGlobs: [],
          access: "read-only",
        },
      ],
    };
    const ensuredRo = ensureManagedVaultHome({
      manifest: roOnlyManifest,
      vaultBaseDir: roVaultBase,
      env,
    });
    expect(ensuredRo.manifestUpdated).toBe(true);
    expect(ensuredRo.defaultTargetSourceId).toBe("notes");
    expect(ensuredRo.manifest.sources).toHaveLength(2);
    expect(existsSync(join(roVaultBase, "notes"))).toBe(true);

    // Symlinked ./notes directory is rejected.
    const symVaultBase = join(rootDir, "vaults", "sym-vault");
    const outsideDir = join(rootDir, "outside");
    mkdirSync(symVaultBase, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    symlinkSync(outsideDir, join(symVaultBase, "notes"));
    expect(() =>
      ensureManagedVaultHome({
        manifest: {
          ...emptyManifest,
          id: "sym-vault",
        },
        vaultBaseDir: symVaultBase,
        env,
      }),
    ).toThrow(VaultTargetError);
  });

  test("assertSourceRefWritable and resolveVaultCreationTarget enforce read-only fail-closed vs context fallback and placement modes", () => {
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "multi");
    const notesDir = join(vaultBaseDir, "notes");
    const notesInboxDir = join(notesDir, "inbox");
    const projectDir = join(rootDir, "project");
    const projectSubDir = join(projectDir, "chapters");
    const roDir = join(rootDir, "library");
    const roSubDir = join(roDir, "papers");
    const outsideDir = join(rootDir, "outside");

    mkdirSync(notesInboxDir, { recursive: true });
    mkdirSync(projectSubDir, { recursive: true });
    mkdirSync(roSubDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const activeNoteInProject = join(projectSubDir, "ch1.md");
    const activeNoteInRo = join(roSubDir, "paper.md");
    writeFileSync(activeNoteInProject, "# Chapter 1\n", "utf8");
    writeFileSync(activeNoteInRo, "# Paper\n", "utf8");

    const roSource: SourceRef = {
      id: "library",
      label: "Reference Library",
      rootUri: roDir,
      includeGlobs: ["**/*"],
      excludeGlobs: [],
      access: "read-only",
    };
    expect(() => assertSourceRefWritable(roSource, "create note")).toThrow(
      "SOURCE_READ_ONLY",
    );

    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "multi",
      name: "Multi Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      newFilePlacement: "active-folder",
      sources: [
        createDefaultManagedVaultHomeSource(),
        {
          id: "project",
          label: "Project",
          rootUri: projectDir,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-write",
        },
        roSource,
      ],
    };

    expect(() => requireWritableSourceRef(manifest, "library", "test")).toThrow(
      "SOURCE_READ_ONLY",
    );

    // 1. Explicit clicked folder inside writable SourceRef -> resolves there.
    const explicitWritable = resolveVaultCreationTarget({
      manifest,
      vaultBaseDir,
      env,
      parentDir: projectSubDir,
    });
    expect(explicitWritable.sourceRefId).toBe("project");
    expect(explicitWritable.dirPath).toBe(projectSubDir);
    expect(explicitWritable.relativeDir).toBe("chapters");
    expect(explicitWritable.fellBackToDefault).toBe(false);

    // 2. Explicit write directly to read-only sourceId or strict parentDir -> fails closed with SOURCE_READ_ONLY.
    expect(() =>
      resolveVaultCreationTarget({
        manifest,
        vaultBaseDir,
        env,
        sourceRefId: "library",
      }),
    ).toThrow("SOURCE_READ_ONLY");
    expect(() =>
      resolveVaultCreationTarget({
        manifest,
        vaultBaseDir,
        env,
        parentDir: roSubDir,
      }),
    ).toThrow("SOURCE_READ_ONLY");

    // 3. Context-first auto-fallback when clicked folder or active file is inside read-only SourceRef.
    const clickedRoFallback = resolveVaultCreationTarget({
      manifest,
      vaultBaseDir,
      env,
      parentDir: roSubDir,
      strictExplicitTarget: false,
    });
    expect(clickedRoFallback.sourceRefId).toBe("notes");
    expect(clickedRoFallback.dirPath).toBe(notesDir);
    expect(clickedRoFallback.fellBackToDefault).toBe(true);
    expect(clickedRoFallback.reason).toBe("read-only-context");

    const activeFileRoFallback = resolveVaultCreationTarget({
      manifest,
      vaultBaseDir,
      env,
      activePath: activeNoteInRo,
    });
    expect(activeFileRoFallback.sourceRefId).toBe("notes");
    expect(activeFileRoFallback.fellBackToDefault).toBe(true);
    expect(activeFileRoFallback.reason).toBe("read-only-context");

    // 4. Context-first active file in writable SourceRef resolves to its parent folder.
    const activeWritable = resolveVaultCreationTarget({
      manifest,
      vaultBaseDir,
      env,
      activePath: activeNoteInProject,
    });
    expect(activeWritable.sourceRefId).toBe("project");
    expect(activeWritable.dirPath).toBe(projectSubDir);
    expect(activeWritable.fellBackToDefault).toBe(false);

    // 5. Virtual views (clusters / graph / file-group) resolve to defaultTargetSourceId.
    for (const viewKind of ["clusters", "graph", "file-group"] as const) {
      const virtualTarget = resolveVaultCreationTarget({
        manifest,
        vaultBaseDir,
        env,
        activePath: activeNoteInProject,
        viewKind,
      });
      expect(virtualTarget.sourceRefId).toBe("notes");
      expect(virtualTarget.fellBackToDefault).toBe(true);
      expect(virtualTarget.reason).toBe("virtual-view");
    }

    // 6. newFilePlacement === "always-default" ignores active writable folder.
    const alwaysDefaultTarget = resolveVaultCreationTarget({
      manifest: { ...manifest, newFilePlacement: "always-default" },
      vaultBaseDir,
      env,
      activePath: activeNoteInProject,
    });
    expect(alwaysDefaultTarget.sourceRefId).toBe("notes");
    expect(alwaysDefaultTarget.fellBackToDefault).toBe(true);
    expect(alwaysDefaultTarget.reason).toBe("always-default");

    // 7. Unselected state resolves to defaultTargetSourceId.
    const unselected = resolveVaultCreationTarget({
      manifest,
      vaultBaseDir,
      env,
    });
    expect(unselected.sourceRefId).toBe("notes");
    expect(unselected.reason).toBe("unselected");

    // 8. Path escape & symlink inside parentDir fail closed with VAULT_SCOPE_VIOLATION.
    symlinkSync(outsideDir, join(projectDir, "sym-escape"));
    expect(() =>
      resolveVaultCreationTarget({
        manifest,
        vaultBaseDir,
        env,
        parentDir: outsideDir,
      }),
    ).toThrow(VaultTargetError);
    expect(() =>
      resolveVaultCreationTarget({
        manifest,
        vaultBaseDir,
        env,
        parentDir: join(projectDir, "sym-escape"),
      }),
    ).toThrow(VaultTargetError);
  });

  test("allocateNonCollidingFileName increments collisions and avoids case-only collisions across extensions", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "Untitled.md"), "", "utf8");
    writeFileSync(join(dir, "Untitled 1.md"), "", "utf8");
    writeFileSync(join(dir, "untitled 2.md"), "", "utf8");
    writeFileSync(join(dir, "diagram.excalidraw"), "{}", "utf8");
    writeFileSync(join(dir, "README"), "", "utf8");

    const mdNext = allocateNonCollidingFileName({
      targetDir: dir,
      desiredName: "Untitled.md",
      sourceRefId: "notes",
    });
    expect(mdNext.fileName).toBe("Untitled 3.md");
    expect(mdNext.collided).toBe(true);
    expect(mdNext.collisionReason).toBe("exact");

    const caseOnlyHit = allocateNonCollidingFileName({
      existingNames: ["note.md"],
      desiredName: "Note.md",
      sourceRefId: "notes",
    });
    expect(caseOnlyHit.fileName).toBe("Note 1.md");
    expect(caseOnlyHit.collided).toBe(true);
    expect(caseOnlyHit.collisionReason).toBe("case-only");

    const excalidrawNext = allocateNonCollidingFileName({
      targetDir: dir,
      desiredName: "diagram.excalidraw",
      relativeDir: "boards",
      sourceRefId: "notes",
    });
    expect(excalidrawNext.fileName).toBe("diagram 1.excalidraw");
    expect(excalidrawNext.relativePath).toBe("boards/diagram 1.excalidraw");

    const readmeNext = allocateNonCollidingFileName({
      targetDir: dir,
      desiredName: "README",
      sourceRefId: "notes",
    });
    expect(readmeNext.fileName).toBe("README 1");
  });

  test("checkCreatedPathGlobVisibility warns when created files or folders are hidden by includeGlobs or excludeGlobs", () => {
    const source: SourceRef = {
      id: "notes",
      label: "Notes",
      rootUri: "./notes",
      includeGlobs: ["**/*.md", "**/*.txt"],
      excludeGlobs: ["**/.git/**", "**/node_modules/**", "**/drafts/**"],
      access: "read-write",
    };

    const visibleMd = checkCreatedPathGlobVisibility(source, "inbox/idea.md");
    expect(visibleMd.visible).toBe(true);
    expect(visibleMd.hiddenByGlob).toBe(false);
    expect(visibleMd.warningMessage).toBeUndefined();

    const hiddenGeneric = checkCreatedPathGlobVisibility(
      source,
      "boards/sketch.excalidraw",
    );
    expect(hiddenGeneric.visible).toBe(false);
    expect(hiddenGeneric.hiddenByGlob).toBe(true);
    expect(hiddenGeneric.reason).toBe("not-matched-by-include-globs");
    expect(hiddenGeneric.warningMessage).toContain("includeGlobs");

    const excludedMd = checkCreatedPathGlobVisibility(
      source,
      "drafts/secret.md",
    );
    expect(excludedMd.visible).toBe(false);
    expect(excludedMd.hiddenByGlob).toBe(true);
    expect(excludedMd.reason).toBe("matched-by-exclude-globs");
    expect(excludedMd.matchedExcludeGlob).toBe("**/drafts/**");

    const excludedFolder = checkCreatedPathGlobVisibility(
      source,
      "node_modules",
      { isDirectory: true },
    );
    expect(excludedFolder.hiddenByGlob).toBe(true);
    expect(excludedFolder.reason).toBe("matched-by-exclude-globs");

    const normalFolder = checkCreatedPathGlobVisibility(source, "projects", {
      isDirectory: true,
    });
    expect(normalFolder.visible).toBe(true);
    expect(normalFolder.hiddenByGlob).toBe(false);
  });
});
