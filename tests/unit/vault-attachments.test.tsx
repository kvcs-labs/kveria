import { createHash } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  isSafeEditorImageSrc,
  MAX_ATTACHMENT_BINARY_BYTES,
  parseValidatedVaultManifestRecord,
  type EnvMap,
  type VaultManifest,
} from "@kveria/core";
import {
  compressOversizedBitmapToWebp,
  computeLivePreviewDecorations,
  EditorState,
  EditorView,
  processEditorAttachmentTransfer,
  StreamdownMathView,
} from "@kveria/editor";
import {
  findUnusedVaultAttachments,
  openVaultDatabase,
  reconcileVault,
  saveVaultAttachment,
} from "@kveria/storage";
import { createKveriaMainHost } from "../../apps/desktop/electron/main.ts";
import {
  IPC_CHANNELS,
  IpcProtocolError,
  validateVaultFindUnusedAttachmentsRequest,
  validateVaultSaveAttachmentRequest,
} from "../../apps/desktop/electron/ipc-protocol.ts";
import { createMediaProtocolHandler } from "../../apps/desktop/electron/protocols/media-protocol.ts";
import { createXdgPersistenceStore } from "../../apps/desktop/electron/xdg-store.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import { WORKBENCH_I18N_DICTIONARY } from "../../apps/desktop/src/workbench/i18n.ts";
import { SettingsDialog } from "../../apps/desktop/src/workbench/SettingsDialog.tsx";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-attachments-test-"): string {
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

const PNG_SAMPLE_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);

const PNG_SECOND_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02,
]);

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function createHeadlessEditorView(initialDoc: string): {
  getState: () => EditorState;
  view: EditorView;
} {
  let state = EditorState.create({ doc: initialDoc });
  const view = {
    get state() {
      return state;
    },
    dispatch(spec: Parameters<EditorState["update"]>[0]) {
      state = state.update(spec).state;
    },
    focus() {},
  } as unknown as EditorView;
  return { getState: () => state, view };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Vault Attachments, Deduplication, L0 Grounding & Editor Integration", () => {
  test("1. @kveria/core attachment and SVG sanitizer modules remain strictly browser-safe", async () => {
    for (const relFile of [
      "../../packages/core/src/vault/attachments.ts",
      "../../packages/core/src/security/svg-sanitizer.ts",
    ]) {
      const source = readFileSync(resolve(import.meta.dir, relFile), "utf8");
      expect(source).not.toMatch(/from\s+["']node:/);
    }

    const outDir = makeTempDir("kveria-core-att-browser-");
    const buildResult = await Bun.build({
      entrypoints: [
        resolve(import.meta.dir, "../../packages/core/src/index.ts"),
      ],
      outdir: outDir,
      target: "browser",
      format: "esm",
    });
    expect(buildResult.success).toBe(true);

    const parsed = parseValidatedVaultManifestRecord({
      schemaVersion: 1,
      id: "att-vault",
      name: "Attachment Vault",
      attachmentStorageMode: "relative-assets",
      compressOversizedImages: true,
      sources: [
        {
          id: "notes",
          rootUri: "./notes",
          access: "read-write",
          allowBinaryAttachments: true,
        },
        {
          id: "archive",
          rootUri: "./archive",
          access: "read-write",
          allowBinaryAttachments: false,
          attachmentStorageMode: "vault-assets",
        },
      ],
    });
    expect(parsed.attachmentStorageMode).toBe("relative-assets");
    expect(parsed.compressOversizedImages).toBe(true);
    expect(parsed.sources[1]?.allowBinaryAttachments).toBe(false);
    expect(parsed.sources[1]?.attachmentStorageMode).toBe("vault-assets");
  });

  test("2. saves pasted image to ./assets/ next to active note in read-write source and deduplicates exact-byte matches", async () => {
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "alpha");
    const notesDir = join(vaultBaseDir, "notes");
    const subDir = join(notesDir, "projects");
    mkdirSync(subDir, { recursive: true });
    const notePath = join(subDir, "architecture.md");
    writeFileSync(notePath, "# Architecture\n\n", "utf8");

    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "alpha",
      name: "Alpha",
      createdAt: "2026-12-14T19:30:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "./notes",
          includeGlobs: ["**/*.md", "**/*.txt"],
          excludeGlobs: ["**/.git/**"],
          access: "read-write",
        },
      ],
    };

    const db = await openVaultDatabase({ filename: ":memory:" });
    try {
      const hash6 = sha256Hex(PNG_SAMPLE_BYTES).slice(0, 6);
      const fixedNow = new Date("2026-12-14T19:30:45.000Z");

      const first = saveVaultAttachment({
        manifest,
        vaultBaseDir,
        bytes: PNG_SAMPLE_BYTES,
        mimeType: "image/png",
        fileName: "image.png",
        isClipboardPaste: true,
        activeNotePath: notePath,
        env,
        database: db,
        now: fixedNow,
        nowIso: () => fixedNow.toISOString(),
      });

      expect(first.deduplicated).toBe(false);
      expect(first.fellBackToManagedHome).toBe(false);
      expect(first.sourceRefId).toBe("notes");
      expect(first.fileName).toBe(`img-20261214-193045-${hash6}.png`);
      expect(first.relativePath).toBe(
        `projects/assets/img-20261214-193045-${hash6}.png`,
      );
      expect(first.linkTarget).toBe(
        `./assets/img-20261214-193045-${hash6}.png`,
      );
      expect(first.markdown).toBe(
        `![img-20261214-193045-${hash6}](./assets/img-20261214-193045-${hash6}.png)`,
      );
      expect(existsSync(first.filePath)).toBe(true);

      // L0-only registration in vault.sqlite ($0 cost, zero chunks).
      expect(first.registeredL0).toBe(true);
      const loc = db.getActiveLocatorByPath("notes", first.relativePath);
      expect(loc).toBeDefined();
      expect(loc?.mediaKind).toBe("image");
      expect(loc?.contentSha256).toBe(sha256Hex(PNG_SAMPLE_BYTES));
      expect(db.listDocChunks(loc!.docId)).toEqual([]);

      // Subsequent reconcileVault keeps registered attachment active despite md-only includeGlobs.
      const rec = reconcileVault({
        manifest,
        database: db,
        vaultBaseDir,
        env,
        nowIso: () => "2026-12-14T19:31:00.000Z",
      });
      expect(rec.summary.missingPendingCount).toBe(0);
      expect(rec.summary.retractedCount).toBe(0);
      expect(
        db.getActiveLocatorByPath("notes", first.relativePath)?.status,
      ).toBe("active");

      // Exact-byte SHA-256 deduplication reuses existing file without writing a duplicate.
      const second = saveVaultAttachment({
        manifest,
        vaultBaseDir,
        bytes: PNG_SAMPLE_BYTES,
        mimeType: "image/png",
        fileName: "duplicate-copy.png",
        isClipboardPaste: false,
        activeNotePath: notePath,
        env,
        database: db,
        now: new Date("2026-12-14T19:35:00.000Z"),
      });
      expect(second.deduplicated).toBe(true);
      expect(second.filePath).toBe(first.filePath);
      expect(second.fileName).toBe(first.fileName);
      expect(readdirSync(join(subDir, "assets"))).toEqual([first.fileName]);

      // Named dropped file uses clean <stem>.<ext> and disambiguates with <stem>-<hash6>.<ext> on content mismatch.
      const namedFirst = saveVaultAttachment({
        manifest,
        vaultBaseDir,
        bytes: PNG_SECOND_BYTES,
        mimeType: "image/png",
        fileName: "System Diagram (v1).png",
        isClipboardPaste: false,
        activeNotePath: notePath,
        env,
        database: db,
      });
      expect(namedFirst.deduplicated).toBe(false);
      expect(namedFirst.fileName).toBe("System-Diagram-v1.png");

      const modifiedNamedBytes = new Uint8Array([...PNG_SECOND_BYTES, 0x7f]);
      const modHash6 = sha256Hex(modifiedNamedBytes).slice(0, 6);
      const namedCollision = saveVaultAttachment({
        manifest,
        vaultBaseDir,
        bytes: modifiedNamedBytes,
        mimeType: "image/png",
        fileName: "System Diagram (v1).png",
        isClipboardPaste: false,
        activeNotePath: notePath,
        env,
        database: db,
      });
      expect(namedCollision.deduplicated).toBe(false);
      expect(namedCollision.fileName).toBe(`System-Diagram-v1-${modHash6}.png`);

      // same-folder mode emits ./<filename>.
      const sameFolder = saveVaultAttachment({
        manifest,
        vaultBaseDir,
        bytes: new Uint8Array([1, 2, 3, 4]),
        mimeType: "image/png",
        fileName: "inline-shot.png",
        activeNotePath: notePath,
        storageMode: "same-folder",
        env,
        database: db,
      });
      expect(sameFolder.relativePath).toBe("projects/inline-shot.png");
      expect(sameFolder.linkTarget).toBe("./inline-shot.png");
    } finally {
      db.close();
    }
  });

  test("3. falls back to Managed Vault Home assets/ on read-only or allowBinaryAttachments=false sources and serves via kveria-media://", async () => {
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "ro-vault");
    const roDir = join(vaultBaseDir, "readonly-docs");
    const noBinDir = join(vaultBaseDir, "code-only");
    mkdirSync(roDir, { recursive: true });
    mkdirSync(noBinDir, { recursive: true });
    const roNote = join(roDir, "spec.md");
    const noBinNote = join(noBinDir, "readme.md");
    writeFileSync(roNote, "# Read-only Spec\n", "utf8");
    writeFileSync(noBinNote, "# Code Source\n", "utf8");

    // Vault initially has ONLY read-only + allowBinaryAttachments:false sources (no Managed Vault Home yet).
    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "ro-vault",
      name: "Read Only Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "readonly-docs",
          label: "Read Only Docs",
          rootUri: "./readonly-docs",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-only",
        },
        {
          id: "code-only",
          label: "Code Only",
          rootUri: "./code-only",
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
          access: "read-write",
          allowBinaryAttachments: false,
        },
      ],
    };

    const db = await openVaultDatabase({ filename: ":memory:" });
    try {
      const fromReadOnly = saveVaultAttachment({
        manifest,
        vaultBaseDir,
        bytes: PNG_SAMPLE_BYTES,
        mimeType: "image/png",
        isClipboardPaste: true,
        activeNotePath: roNote,
        env,
        database: db,
        now: new Date("2026-12-14T20:00:00.000Z"),
      });

      expect(fromReadOnly.fellBackToManagedHome).toBe(true);
      expect(fromReadOnly.manifestUpdated).toBe(true);
      // Managed Vault Home "notes" was provisioned or dedicated "assets" source was provisioned.
      expect(fromReadOnly.sourceRefId).not.toBe("readonly-docs");
      expect(fromReadOnly.linkTarget).toMatch(
        new RegExp(`^kveria-media://ro-vault/${fromReadOnly.sourceRefId}/`),
      );
      expect(fromReadOnly.linkTarget).not.toContain(rootDir);
      expect(existsSync(fromReadOnly.filePath)).toBe(true);
      expect(readdirSync(roDir)).toEqual(["spec.md"]);

      // Also test allowBinaryAttachments: false fallback using updated manifest.
      const fromNoBin = saveVaultAttachment({
        manifest: fromReadOnly.manifest,
        vaultBaseDir,
        bytes: PNG_SECOND_BYTES,
        mimeType: "image/png",
        fileName: "diagram.png",
        activeNotePath: noBinNote,
        env,
        database: db,
      });
      expect(fromNoBin.fellBackToManagedHome).toBe(true);
      expect(fromNoBin.sourceRefId).toBe(fromReadOnly.sourceRefId);
      expect(fromNoBin.linkTarget).toStartWith(
        `kveria-media://ro-vault/${fromNoBin.sourceRefId}/`,
      );
      expect(readdirSync(noBinDir)).toEqual(["readme.md"]);

      // Verify kveria-media:// protocol handler resolves and serves the fallback attachment.
      const mediaHandler = createMediaProtocolHandler({
        getActiveVault: () => fromNoBin.manifest,
        env,
      });
      const resp = await mediaHandler.handleRequest(
        new Request(fromNoBin.linkTarget),
      );
      expect(resp.status).toBe(200);
      expect(resp.headers.get("content-type")).toBe("image/png");
      const servedBytes = new Uint8Array(await resp.arrayBuffer());
      expect(servedBytes).toEqual(PNG_SECOND_BYTES);
    } finally {
      db.close();
    }
  });

  test("4. non-destructive findUnusedVaultAttachments detects unreferenced vs referenced Markdown, wikilink, and kveria-media:// assets", () => {
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "cleanup");
    const notesDir = join(vaultBaseDir, "notes");
    const assetsDir = join(notesDir, "assets");
    const vaultAssetsDir = join(vaultBaseDir, "assets");
    mkdirSync(assetsDir, { recursive: true });
    mkdirSync(vaultAssetsDir, { recursive: true });

    const usedRel = join(assetsDir, "used-rel.png");
    const usedWiki = join(assetsDir, "used-wiki.webp");
    const usedMedia = join(vaultAssetsDir, "shared-diagram.png");
    const unusedOne = join(assetsDir, "orphan-1.png");
    const unusedTwo = join(vaultAssetsDir, "orphan-2.jpg");

    writeFileSync(usedRel, PNG_SAMPLE_BYTES);
    writeFileSync(usedWiki, new Uint8Array([1, 2, 3, 4, 5]));
    writeFileSync(usedMedia, PNG_SECOND_BYTES);
    writeFileSync(unusedOne, new Uint8Array(128).fill(7));
    writeFileSync(unusedTwo, new Uint8Array(256).fill(9));

    writeFileSync(
      join(notesDir, "index.md"),
      [
        "# Index",
        "![Rel](./assets/used-rel.png)",
        "![[used-wiki.webp]]",
        "![Media](kveria-media://cleanup/assets/shared-diagram.png)",
        "```md",
        "![FencedNotUsed](./assets/orphan-1.png)",
        "```",
      ].join("\n"),
      "utf8",
    );

    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "cleanup",
      name: "Cleanup Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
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
          id: "assets",
          label: "Assets",
          rootUri: "./assets",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
          access: "read-write",
        },
      ],
    };

    const report = findUnusedVaultAttachments({
      manifest,
      vaultBaseDir,
      env,
    });

    expect(report.scannedAttachmentCount).toBe(5);
    expect(report.scannedNoteCount).toBe(1);
    expect(report.totalReclaimableBytes).toBe(128 + 256);
    expect(
      report.unusedAttachments.map(
        (item) => `${item.sourceRefId}/${item.relativePath}`,
      ),
    ).toEqual(["assets/orphan-2.jpg", "notes/assets/orphan-1.png"]);

    // Non-destructive guarantee: all files still exist on disk.
    expect(existsSync(unusedOne)).toBe(true);
    expect(existsSync(unusedTwo)).toBe(true);
  });

  test("5. editor paste/drop inserts Markdown links and respects WebP compression threshold", async () => {
    const { getState, view } = createHeadlessEditorView("# Note\n\n");
    view.dispatch({
      selection: {
        anchor: getState().doc.length,
        head: getState().doc.length,
      },
    });

    const largePng = new Uint8Array(600 * 1024).fill(0x42);
    const compressedWebp = new Uint8Array(90 * 1024).fill(0x11);

    // WebP compression compresses oversized PNG when enabled.
    const compressedResult = await compressOversizedBitmapToWebp({
      bytes: largePng,
      mimeType: "image/png",
      fileName: "screenshot.png",
      enabled: true,
      thresholdBytes: 512 * 1024,
      compressor: () => Promise.resolve(compressedWebp),
    });
    expect(compressedResult.compressedToWebp).toBe(true);
    expect(compressedResult.mimeType).toBe("image/webp");
    expect(compressedResult.fileName).toBe("screenshot.webp");
    expect(compressedResult.bytes.byteLength).toBe(compressedWebp.byteLength);

    // Disabled toggle passes original bytes through unmodified.
    const passthroughResult = await compressOversizedBitmapToWebp({
      bytes: largePng,
      mimeType: "image/png",
      fileName: "screenshot.png",
      enabled: false,
      thresholdBytes: 512 * 1024,
      compressor: () => Promise.resolve(compressedWebp),
    });
    expect(passthroughResult.compressedToWebp).toBe(false);
    expect(passthroughResult.mimeType).toBe("image/png");
    expect(passthroughResult.bytes.byteLength).toBe(largePng.byteLength);

    // Paste transfer processes file, compresses, saves, and inserts Markdown link at cursor.
    const transferOutcome = await processEditorAttachmentTransfer({
      view,
      isClipboardPaste: true,
      compressOversizedImages: true,
      compressionThresholdBytes: 512 * 1024,
      compressor: () => Promise.resolve(compressedWebp),
      dataTransfer: {
        files: [
          {
            name: "image.png",
            type: "image/png",
            size: largePng.byteLength,
            arrayBuffer: () => Promise.resolve(largePng.buffer),
          },
        ],
      },
      onSaveAttachment: (att) => {
        expect(att.compressedToWebp).toBe(true);
        expect(att.mimeType).toBe("image/webp");
        return Promise.resolve({
          markdown: "![pasted](./assets/img-20261214-200000-abcdef.webp)",
          linkTarget: "./assets/img-20261214-200000-abcdef.webp",
          fileName: "img-20261214-200000-abcdef.webp",
        });
      },
    });

    expect(transferOutcome.handled).toBe(true);
    expect(transferOutcome.insertedLinks).toEqual([
      "![pasted](./assets/img-20261214-200000-abcdef.webp)",
    ]);
    expect(getState().doc.toString()).toBe(
      "# Note\n\n![pasted](./assets/img-20261214-200000-abcdef.webp)",
    );
  });

  test("6. live-preview image spec & Reading View enforce XSS/SVG sanitization", () => {
    const doc = [
      "![Diagram](./assets/arch.png)",
      "![Bad](javascript:alert(1))",
      "![SvgData](data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+)",
    ].join("\n");

    const specs = computeLivePreviewDecorations(doc, [
      { from: doc.length, to: doc.length },
    ]);
    const imageSpecs = specs.filter((s) => s.kind === "image");
    expect(imageSpecs.length).toBe(2);
    expect(imageSpecs[0]?.imageSrc).toBe("./assets/arch.png");
    expect(isSafeEditorImageSrc("./assets/arch.png")).toBe(true);
    expect(isSafeEditorImageSrc("kveria-media://v/s/assets/a.png")).toBe(true);
    expect(isSafeEditorImageSrc("javascript:alert(1)")).toBe(false);
    expect(
      isSafeEditorImageSrc("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="),
    ).toBe(false);

    const html = renderToStaticMarkup(
      <StreamdownMathView
        markdown={doc}
        locale="en"
        resolveImageUrl={(raw) =>
          raw.startsWith("./")
            ? `kveria-media://alpha/notes/${raw.slice(2)}`
            : raw
        }
      />,
    );
    expect(html).toContain('src="kveria-media://alpha/notes/assets/arch.png"');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:image/svg+xml");

    // SVG file saved via saveVaultAttachment is sanitized cleanly on write.
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const vaultBaseDir = join(rootDir, "vaults", "svg-vault");
    const notesDir = join(vaultBaseDir, "notes");
    mkdirSync(notesDir, { recursive: true });
    const notePath = join(notesDir, "home.md");
    writeFileSync(notePath, "# Home\n", "utf8");
    const dirtySvg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10" onclick="alert(2)"/></svg>',
    );
    const svgRes = saveVaultAttachment({
      manifest: {
        schemaVersion: 1,
        id: "svg-vault",
        name: "SVG Vault",
        createdAt: "2026-12-14T00:00:00.000Z",
        relocationHint: "prompt",
        sources: [
          {
            id: "notes",
            label: "Notes",
            rootUri: "./notes",
            includeGlobs: ["**/*.md"],
            excludeGlobs: [],
            access: "read-write",
          },
        ],
      },
      vaultBaseDir,
      bytes: dirtySvg,
      mimeType: "image/svg+xml",
      fileName: "diagram.svg",
      activeNotePath: notePath,
      env,
    });
    const writtenSvg = readFileSync(svgRes.filePath, "utf8");
    expect(writtenSvg).not.toContain("<script");
    expect(writtenSvg).not.toContain("onclick");
  });

  test("7. Electron IPC validators and main host enforce traversal, symlink, MIME, and oversize fail-closed guards", async () => {
    const validBase64 = Buffer.from(PNG_SAMPLE_BYTES).toString("base64");

    // Reject .. traversal in activeNotePath and fileName.
    expect(() =>
      validateVaultSaveAttachmentRequest({
        activeNotePath: "/tmp/vault/../etc/passwd",
        mimeType: "image/png",
        dataBase64: validBase64,
      }),
    ).toThrow(IpcProtocolError);

    expect(() =>
      validateVaultSaveAttachmentRequest({
        fileName: "../evil.png",
        mimeType: "image/png",
        dataBase64: validBase64,
      }),
    ).toThrow(IpcProtocolError);

    // Reject malformed base64 and unsupported MIME.
    expect(() =>
      validateVaultSaveAttachmentRequest({
        mimeType: "image/png",
        dataBase64: "not!valid!base64===",
      }),
    ).toThrow(IpcProtocolError);

    expect(() =>
      validateVaultSaveAttachmentRequest({
        fileName: "payload.html",
        mimeType: "text/html",
        dataBase64: validBase64,
      }),
    ).toThrow(IpcProtocolError);

    // Reject oversized base64 payloads (> MAX_ATTACHMENT_BINARY_BYTES).
    const oversizedBase64 = "A".repeat(
      Math.ceil((MAX_ATTACHMENT_BINARY_BYTES + 1024) / 3) * 4,
    );
    expect(() =>
      validateVaultSaveAttachmentRequest({
        mimeType: "image/png",
        dataBase64: oversizedBase64,
      }),
    ).toThrow(IpcProtocolError);

    expect(() =>
      validateVaultFindUnusedAttachmentsRequest({ vaultId: "../bad" }),
    ).toThrow(IpcProtocolError);

    // Main host rejects symlinked ./assets/ destination directory cleanly.
    const rootDir = makeTempDir();
    const env = makeIsolatedEnv(rootDir);
    const store = createXdgPersistenceStore(env);
    store.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: false,
    });
    const host = createKveriaMainHost({
      env,
      store,
      watcherOptions: { enabled: false },
    });
    try {
      const vaultRoot = join(rootDir, "custom-vault");
      const outsideDir = join(rootDir, "outside-secret");
      mkdirSync(vaultRoot, { recursive: true });
      mkdirSync(outsideDir, { recursive: true });
      const created = (await host.invoke(IPC_CHANNELS.vaultCreateVault, {
        name: "Host Attachment Vault",
        rootPath: vaultRoot,
      })) as {
        readonly manifest: VaultManifest;
        readonly initialNotePath: string;
      };

      const symlinkAssets = join(vaultRoot, "assets");
      symlinkSync(outsideDir, symlinkAssets);

      let symlinkError: unknown;
      try {
        await host.invoke(IPC_CHANNELS.vaultSaveAttachment, {
          vaultId: created.manifest.id,
          activeNotePath: created.initialNotePath,
          mimeType: "image/png",
          dataBase64: validBase64,
          isClipboardPaste: true,
        });
      } catch (err: unknown) {
        symlinkError = err;
      }
      expect(symlinkError).toBeInstanceOf(IpcProtocolError);
      expect(readdirSync(outsideDir)).toEqual([]);

      // Clean non-symlink subdirectory works end-to-end via IPC and reports via findUnusedAttachments.
      const nestedDir = join(vaultRoot, "nested");
      mkdirSync(nestedDir, { recursive: true });
      const nestedNote = join(nestedDir, "note.md");
      writeFileSync(nestedNote, "# Nested\n", "utf8");

      const ipcSaved = (await host.invoke(IPC_CHANNELS.vaultSaveAttachment, {
        vaultId: created.manifest.id,
        activeNotePath: nestedNote,
        mimeType: "image/png",
        dataBase64: validBase64,
        isClipboardPaste: true,
      })) as {
        readonly linkTarget: string;
        readonly registeredL0: boolean;
      };
      expect(ipcSaved.registeredL0).toBe(true);
      expect(ipcSaved.linkTarget).toStartWith("./assets/img-");

      const unusedReport = (await host.invoke(
        IPC_CHANNELS.vaultFindUnusedAttachments,
        { vaultId: created.manifest.id },
      )) as {
        readonly unusedAttachments: readonly {
          readonly relativePath: string;
        }[];
        readonly scannedAttachmentCount: number;
      };
      expect(unusedReport.scannedAttachmentCount).toBe(1);
      expect(unusedReport.unusedAttachments).toHaveLength(1);
    } finally {
      host.dispose();
    }
  });

  test("8. workbench i18n parity, SettingsDialog attachment controls, and store unused-attachment action", async () => {
    const enKeys = Object.keys(WORKBENCH_I18N_DICTIONARY.en).sort();
    const zhKeys = Object.keys(WORKBENCH_I18N_DICTIONARY["zh-CN"]).sort();
    expect(zhKeys).toEqual(enKeys);

    const store = createWorkbenchStore({
      isFirstLaunch: false,
      activeDocumentText: "# Welcome\n\n![Keep](./assets/used.png)",
      explorerSources: [
        {
          id: "node:notes:welcome.md",
          parentId: null,
          name: "welcome.md",
          path: "/vault/notes/welcome.md",
          kind: "note",
          status: "synced",
          sourceRefId: "notes",
        },
        {
          id: "node:notes:assets/used.png",
          parentId: null,
          name: "used.png",
          path: "/vault/notes/assets/used.png",
          kind: "media",
          status: "synced",
          sourceRefId: "notes",
        },
        {
          id: "node:notes:assets/stale.png",
          parentId: null,
          name: "stale.png",
          path: "/vault/notes/assets/stale.png",
          kind: "media",
          status: "synced",
          sourceRefId: "notes",
        },
      ],
    });
    store.setState({ activeNotePath: "/vault/notes/welcome.md" });

    const report = await store.getState().findUnusedAttachments();
    expect(report?.scannedAttachmentCount).toBe(2);
    expect(report?.unusedAttachments.map((a) => a.relativePath)).toEqual([
      "assets/stale.png",
    ]);

    const s = store.getState();
    const html = renderToStaticMarkup(
      <SettingsDialog
        open
        activeSection="editor"
        locale="en"
        theme="light"
        appearance={s.appearance}
        editorBehavior={s.editorBehavior}
        vimPreviewEnabled={false}
        keymapOverrides={{}}
        hardwareAcceleration
        hardwareAccelerationRestartRequired={false}
        gpuStatus={null}
        privacyCost={s.privacyCostSettings}
        plugins={[]}
        pluginNotice={null}
        pluginError={null}
        attachmentStorageMode={s.attachmentStorageMode}
        compressOversizedImages={s.compressOversizedImages}
        unusedAttachmentsReport={s.unusedAttachmentsReport}
        onClose={() => {}}
        onSelectSection={() => {}}
        onSelectLocale={() => {}}
        onSelectTheme={() => {}}
        onUpdateAppearance={() => {}}
        onUpdateEditorBehavior={() => {}}
        onToggleVimPreview={() => {}}
        onUpdateKeymapOverrides={() => {}}
        onToggleHardwareAcceleration={() => {}}
        onRunVaultDoctor={() => {}}
        onUpdatePrivacyCost={() => {}}
        onTogglePlugin={() => {}}
        onImportKvpkg={() => {}}
        onDismissPluginBanner={() => {}}
        onUpdateAttachmentSettings={() => {}}
        onFindUnusedAttachments={() => {}}
      />,
    );
    expect(html).toContain("kveria-attachment-storage-mode-select");
    expect(html).toContain("kveria-switch-compress-oversized-images");
    expect(html).toContain("kveria-find-unused-attachments-button");
    expect(html).toContain("kveria-unused-attachments-report");
    expect(html).toContain("notes/assets/stale.png");
  });
});
