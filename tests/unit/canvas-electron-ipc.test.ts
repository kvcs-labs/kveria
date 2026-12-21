import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCanvasNode,
  createEmptyCanvasDocument,
  muxWebM,
  serializeCanvasDocument,
  validateCanvasDocument,
} from "@kveria/canvas/core";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  CANVAS_EXPORT_FORMAT_EXTENSIONS,
  CANVAS_EXPORT_FORMAT_IDS,
  IpcProtocolError,
  MAX_CANVAS_CONTENT_BYTES,
  MAX_CANVAS_EXPORT_BASE64_LENGTH,
  MAX_CANVAS_EXPORT_VIDEO_BASE64_LENGTH,
  MAX_CANVAS_EXPORT_VIDEO_BYTES,
  MAX_NOTE_CONTENT_BYTES,
  registerIpcHandlers,
  validateVaultExportCanvasRequest,
  type IpcErrorCode,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";

const createdTempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-canvas-ipc-"));
  createdTempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string) {
  return {
    HOME: join(baseDir, "home"),
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
  } as const;
}

function createInMemoryIpcPair(senderFrameUrl = "app://kveria/index.html"): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
  readonly handlers: Map<string, IpcMainInvokeHandler>;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`No IPC handler registered for channel: ${channel}`);
      }
      return await handler({ senderFrame: { url: senderFrameUrl } }, payload);
    },
  };
  return { ipcMain, ipcRenderer, handlers };
}

async function expectProtocolError(
  promise: Promise<unknown>,
  code: IpcErrorCode,
): Promise<void> {
  try {
    await promise;
    throw new Error(`Expected IpcProtocolError(${code}) to be thrown.`);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(IpcProtocolError);
    if (error instanceof IpcProtocolError) {
      expect(error.code).toBe(code);
    }
  }
}

function buildCanvasText(options: { readonly title?: string } = {}): string {
  const base = createEmptyCanvasDocument({
    id: "canvas-ipc-test",
    title: options.title ?? "IPC Test",
  });
  const document = validateCanvasDocument({
    ...base,
    nodes: [
      createCanvasNode("note", {
        id: "note-1",
        position: { x: 10, y: 20 },
        text: "Hello Canvas",
      }),
    ],
  }).document!;
  return serializeCanvasDocument(document);
}

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Canvas Vault IPC & Electron host persistence", () => {
  test("creates, scans, reads, and atomically saves .kvcanvas files with expectedSha256 conflict detection", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-19T10:00:00.000Z",
      watcherOptions: { enabled: false },
    });
    try {
      const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
      const unregister = registerIpcHandlers(ipcMain, host);
      const api = createKveriaPreloadApi(ipcRenderer);

      const vaultRoot = join(tempDir, "canvas-vault");
      const created = await api.createVault({
        name: "Canvas Vault",
        rootPath: vaultRoot,
        initialNoteName: "welcome.md",
        initialNoteContent: "# Welcome\n",
        createdAt: "2026-12-19T10:00:00.000Z",
      });
      const initialContent = buildCanvasText();
      const canvas = await api.createCanvas({
        fileName: "board",
        content: initialContent,
      });
      expect(canvas.relativePath).toBe("board.kvcanvas");
      expect(canvas.filePath.endsWith("board.kvcanvas")).toBe(true);
      expect(canvas.sourceRefId).toBe("notes");
      expect(existsSync(canvas.filePath)).toBe(true);
      expect(readFileSync(canvas.filePath, "utf8")).toBe(initialContent);

      // Default empty document creation and extension normalization.
      const defaultCreated = await api.createCanvas({
        fileName: "empty-board",
      });
      expect(defaultCreated.relativePath).toBe("empty-board.kvcanvas");
      const emptyRead = await api.readCanvas({
        filePath: defaultCreated.filePath,
      });
      expect(emptyRead.content).toContain('"format": "kveria.canvas"');
      expect(emptyRead.readOnly).toBe(false);
      expect(emptyRead.sourceRefId).toBe("notes");

      const tree = await api.scanVaultTree({ vaultId: created.manifest.id });
      const flatten = (
        nodes: readonly {
          readonly name: string;
          readonly kind: string;
          readonly children?: readonly unknown[];
        }[],
      ): Array<{ readonly name: string; readonly kind: string }> => {
        const out: Array<{ readonly name: string; readonly kind: string }> = [];
        for (const node of nodes) {
          out.push({ name: node.name, kind: node.kind });
          if (node.children !== undefined) {
            out.push(
              ...flatten(
                node.children as readonly {
                  readonly name: string;
                  readonly kind: string;
                  readonly children?: readonly unknown[];
                }[],
              ),
            );
          }
        }
        return out;
      };
      const flattened = flatten(tree.nodes);
      expect(
        flattened.find((node) => node.name === "board.kvcanvas")?.kind,
      ).toBe("canvas");

      const read1 = await api.readCanvas({ filePath: canvas.filePath });
      expect(read1.content).toBe(initialContent);
      expect(read1.byteSize).toBe(Buffer.byteLength(initialContent, "utf8"));
      expect(read1.sha256).toBe(
        createHash("sha256").update(initialContent, "utf8").digest("hex"),
      );
      expect(read1.readOnly).toBe(false);

      // Invalid expectedSha256 rejected cleanly.
      await expectProtocolError(
        api.saveCanvas({
          filePath: canvas.filePath,
          content: initialContent,
          expectedSha256: "not-a-sha256",
        }),
        "INVALID_PAYLOAD",
      );

      const nextContent = buildCanvasText({ title: "Version 2" });
      const saved = await api.saveCanvas({
        filePath: canvas.filePath,
        content: nextContent,
        expectedSha256: read1.sha256,
      });
      expect(saved.ok).toBe(true);
      expect(saved.conflict).toBe(false);
      const savedSha = saved.ok ? saved.sha256 : "";
      expect(savedSha).toBe(
        createHash("sha256").update(nextContent, "utf8").digest("hex"),
      );
      expect(readFileSync(canvas.filePath, "utf8")).toBe(nextContent);

      // External edit triggers hash_mismatch conflict without overwriting.
      const externalContent = buildCanvasText({ title: "External Edit" });
      writeFileSync(canvas.filePath, externalContent, "utf8");
      const externalSha = createHash("sha256")
        .update(externalContent, "utf8")
        .digest("hex");
      const conflict = await api.saveCanvas({
        filePath: canvas.filePath,
        content: buildCanvasText({ title: "Stale Client" }),
        expectedSha256: saved.ok ? saved.sha256 : "",
      });
      expect(conflict).toEqual({
        ok: false,
        conflict: true,
        code: "SAVE_CONFLICT",
        reason: "hash_mismatch",
        vaultId: created.manifest.id,
        filePath: canvas.filePath,
        currentSha256: externalSha,
        diskExists: true,
        reconciled: false,
      });
      expect(readFileSync(canvas.filePath, "utf8")).toBe(externalContent);

      // External delete triggers file_missing conflict.
      rmSync(canvas.filePath);
      const missingConflict = await api.saveCanvas({
        filePath: canvas.filePath,
        content: nextContent,
        expectedSha256: externalSha,
      });
      expect(missingConflict).toEqual({
        ok: false,
        conflict: true,
        code: "SAVE_CONFLICT",
        reason: "file_missing",
        vaultId: created.manifest.id,
        filePath: canvas.filePath,
        currentSha256: null,
        diskExists: false,
        reconciled: false,
      });
      expect(existsSync(canvas.filePath)).toBe(false);

      // Unconditional write can recreate deleted canvas cleanly.
      const recreated = await api.saveCanvas({
        filePath: canvas.filePath,
        content: nextContent,
      });
      expect(recreated.ok).toBe(true);
      expect(readFileSync(canvas.filePath, "utf8")).toBe(nextContent);

      // Invalid document payloads fail closed.
      await expectProtocolError(
        api.saveCanvas({
          filePath: canvas.filePath,
          content: "not-json",
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.createCanvas({
          fileName: "bad-board.kvcanvas",
          content: JSON.stringify({ format: "wrong", schemaVersion: 2 }),
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.saveCanvas({
          filePath: canvas.filePath,
          content: " ".repeat(MAX_NOTE_CONTENT_BYTES + 1),
        }),
        "INVALID_PAYLOAD",
      );

      // Duplicate create rejects unless overwrite requested.
      await expectProtocolError(
        api.createCanvas({
          fileName: "board.kvcanvas",
          content: initialContent,
        }),
        "FILE_EXISTS",
      );
      const overwritten = await api.createCanvas({
        fileName: "board.kvcanvas",
        content: initialContent,
        overwrite: true,
      });
      expect(overwritten.relativePath).toBe("board.kvcanvas");
      unregister();
      host.dispose();
    } catch (error) {
      host.dispose();
      throw error;
    }
  });

  test("enforces read-only SourceRefs, path confinement, traversal, symlink, and size limits", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-19T10:30:00.000Z",
      watcherOptions: { enabled: false },
    });
    try {
      const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
      registerIpcHandlers(ipcMain, host);
      const api = createKveriaPreloadApi(ipcRenderer);
      const vaultRoot = join(tempDir, "confined-vault");
      const created = await api.createVault({
        name: "Confined Canvas Vault",
        rootPath: vaultRoot,
        initialNoteName: "welcome.md",
        initialNoteContent: "# Welcome\n",
        createdAt: "2026-12-19T10:30:00.000Z",
      });

      const outsideCanvas = join(tempDir, "outside.kvcanvas");
      const validText = buildCanvasText();
      writeFileSync(outsideCanvas, validText, "utf8");
      symlinkSync(outsideCanvas, join(vaultRoot, "escape.kvcanvas"));

      // Outside/traversal/wrong extension/symlink rejection.
      await expectProtocolError(
        api.readCanvas({ filePath: outsideCanvas }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.readCanvas({ filePath: `${vaultRoot}/../outside.kvcanvas` }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.readCanvas({ filePath: join(vaultRoot, "notes.md") }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.readCanvas({ filePath: join(vaultRoot, "escape.kvcanvas") }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.saveCanvas({ filePath: outsideCanvas, content: validText }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.createCanvas({
          parentDir: tempDir,
          fileName: "escape.kvcanvas",
          content: validText,
        }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.createCanvas({ fileName: "../escape", content: validText }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.readCanvas({ filePath: join(vaultRoot, "missing.kvcanvas") }),
        "FILE_NOT_FOUND",
      );

      // Bounded read rejects oversized canvas file with FILE_TOO_LARGE.
      const oversizedPath = join(vaultRoot, "oversized.kvcanvas");
      writeFileSync(oversizedPath, validText, "utf8");
      truncateSync(oversizedPath, MAX_NOTE_CONTENT_BYTES + 1);
      await expectProtocolError(
        api.readCanvas({ filePath: oversizedPath }),
        "FILE_TOO_LARGE",
      );

      // Add a read-only SourceRef with an existing canvas file.
      const roDir = join(tempDir, "ro-canvas-source");
      mkdirSync(roDir, { recursive: true });
      const roCanvasPath = join(roDir, "readonly.kvcanvas");
      writeFileSync(roCanvasPath, validText, "utf8");
      const currentManifest = host.store.openVaultManifest(
        created.manifestPath,
      ).manifest;
      const updatedManifest = {
        ...currentManifest,
        sources: [
          ...currentManifest.sources,
          {
            id: "ro-canvas",
            label: "Read Only Canvas",
            rootUri: roDir,
            includeGlobs: ["**/*.kvcanvas"],
            excludeGlobs: [],
            access: "read-only" as const,
          },
        ],
      };
      host.store.saveVaultManifest(updatedManifest, created.manifestPath);
      await api.openVault({ vaultIdOrPath: created.manifest.id });

      const roRead = await api.readCanvas({ filePath: roCanvasPath });
      expect(roRead.readOnly).toBe(true);
      expect(roRead.sourceRefId).toBe("ro-canvas");
      await expectProtocolError(
        api.saveCanvas({
          filePath: roCanvasPath,
          content: validText,
        }),
        "SOURCE_READ_ONLY",
      );
      await expectProtocolError(
        api.createCanvas({
          sourceRefId: "ro-canvas",
          fileName: "blocked.kvcanvas",
          content: validText,
        }),
        "SOURCE_READ_ONLY",
      );

      // Sender-origin guard still wraps the new Canvas channels.
      const evilPair = createInMemoryIpcPair("app://evil/index.html");
      registerIpcHandlers(evilPair.ipcMain, host);
      const evilApi = createKveriaPreloadApi(evilPair.ipcRenderer);
      await expectProtocolError(
        evilApi.readCanvas({ filePath: roCanvasPath }),
        "CAPABILITY_DENIED",
      );
      await expectProtocolError(
        evilApi.saveCanvas({ filePath: roCanvasPath, content: validText }),
        "CAPABILITY_DENIED",
      );
      host.dispose();
    } catch (error) {
      host.dispose();
      throw error;
    }
  });

  test("suppresses canvas self-write watcher echoes and emits external-change events for disk edits", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    type WatchListener = (
      eventType: "rename" | "change",
      filename: string | Buffer | null,
    ) => void;
    const listenersByDir = new Map<string, WatchListener>();
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-19T11:00:00.000Z",
      watcherOptions: {
        debounceMs: 20,
        maxBatchMs: 100,
        maxWatchedFiles: 20,
        fsWatchFactory(rootDir, _options, listener) {
          listenersByDir.set(rootDir, listener);
          return {
            close() {
              // no-op test observer
            },
          };
        },
      },
    });
    try {
      const pushedEvents: unknown[] = [];
      host.attachWebContents({
        send(channel, payload) {
          if (channel === "kveria:vault:externalChange") {
            pushedEvents.push(payload);
          }
        },
        isDestroyed: () => false,
      });
      const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
      registerIpcHandlers(ipcMain, host);
      const externalEvents: Array<{ readonly vaultId: string }> = [];
      const api = createKveriaPreloadApi(ipcRenderer);
      const vaultRoot = join(tempDir, "watched-canvas-vault");
      const created = await api.createVault({
        name: "Watched Canvas Vault",
        rootPath: vaultRoot,
        initialNoteName: "welcome.md",
        initialNoteContent: "# Welcome\n",
        createdAt: "2026-12-19T11:00:00.000Z",
      });
      const canvas = await api.createCanvas({
        fileName: "watch-board.kvcanvas",
        content: buildCanvasText(),
      });
      const watchListener = listenersByDir.get(created.rootDir);
      expect(watchListener).toBeDefined();
      const saved = await api.saveCanvas({
        filePath: canvas.filePath,
        content: buildCanvasText({ title: "Saved by Kveria" }),
      });
      expect(saved.ok).toBe(true);
      const savedSha = saved.ok ? saved.sha256 : "";
      expect(
        host.watcherManager.hasSelfWrite
          ? host.watcherManager.hasSelfWrite(canvas.filePath, savedSha)
          : true,
      ).toBe(true);

      // Echo changes from our own save are suppressed.
      watchListener?.("change", "watch-board.kvcanvas");
      watchListener?.("rename", "watch-board.kvcanvas");
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(pushedEvents).toHaveLength(0);

      // External edit produces a coalesced externalChange push.
      writeFileSync(
        canvas.filePath,
        buildCanvasText({ title: "External watcher edit" }),
        "utf8",
      );
      watchListener?.("change", "watch-board.kvcanvas");
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(pushedEvents.length).toBeGreaterThanOrEqual(1);
      expect(externalEvents).toEqual([]);
      host.dispose();
    } catch (error) {
      host.dispose();
      throw error;
    }
  });

  test("exports Canvas formats with confinement, collision safety, limits, source protection, and imports JSON Canvas untouched", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-19T12:00:00.000Z",
      watcherOptions: { enabled: false },
    });
    try {
      const { ipcMain, ipcRenderer } = createInMemoryIpcPair();
      registerIpcHandlers(ipcMain, host);
      const api = createKveriaPreloadApi(ipcRenderer);
      const vaultRoot = join(tempDir, "export-vault");
      const created = await api.createVault({
        name: "Export Vault",
        rootPath: vaultRoot,
        initialNoteName: "welcome.md",
        initialNoteContent: "# Welcome\n",
        createdAt: "2026-12-19T12:00:00.000Z",
      });
      const initialCanvas = buildCanvasText({ title: "Source Canvas" });
      const source = await api.createCanvas({
        fileName: "source",
        content: initialCanvas,
        parentDir: vaultRoot,
      });
      const sourceBefore = readFileSync(source.filePath, "utf8");

      // Markdown export writes locally with collision-safe auto-renaming.
      const mdExport = await api.exportCanvas({
        format: "markdown",
        fileName: "notes-export",
        content: "# Exported\n\nBody\n",
        encoding: "utf8",
        parentDir: vaultRoot,
        sourcePath: source.filePath,
      });
      expect(mdExport.filePath).toBe(join(vaultRoot, "notes-export.md"));
      expect(mdExport.fileName).toBe("notes-export.md");
      expect(mdExport.renamed).toBe(false);
      expect(mdExport.format).toBe("markdown");
      expect(readFileSync(mdExport.filePath, "utf8")).toBe(
        "# Exported\n\nBody\n",
      );
      expect(readFileSync(source.filePath, "utf8")).toBe(sourceBefore);

      const collision = await api.exportCanvas({
        format: "markdown",
        fileName: "notes-export.md",
        content: "# Second\n",
        encoding: "utf8",
        parentDir: vaultRoot,
      });
      expect(collision.renamed).toBe(true);
      expect(collision.filePath).not.toBe(mdExport.filePath);
      expect(readFileSync(mdExport.filePath, "utf8")).toBe(
        "# Exported\n\nBody\n",
      );
      expect(readFileSync(collision.filePath, "utf8")).toBe("# Second\n");

      // Extension normalization for SVG with sanitization checks.
      const svgExport = await api.exportCanvas({
        format: "svg",
        fileName: "diagram",
        content:
          '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><title>Safe</title></svg>\n',
        encoding: "utf8",
        parentDir: vaultRoot,
      });
      expect(svgExport.filePath.endsWith("diagram.svg")).toBe(true);
      expect(svgExport.fileName).toBe("diagram.svg");

      // Lossy export must never overwrite its source canvas.
      await expectProtocolError(
        api.exportCanvas({
          format: "kvcanvas",
          fileName: "source.kvcanvas",
          content: initialCanvas,
          encoding: "utf8",
          filePath: source.filePath,
          sourcePath: source.filePath,
          overwrite: true,
        }),
        "EXPORT_TARGET_IS_SOURCE",
      );
      expect(readFileSync(source.filePath, "utf8")).toBe(sourceBefore);

      // Schema/module validation rejects unsafe or malformed payloads.
      await expectProtocolError(
        api.exportCanvas({
          format: "svg",
          fileName: "evil",
          content: "<svg><script>alert(1)</script></svg>",
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "canvas",
          fileName: "bad-canvas",
          content: '{"nodes":"wrong"}',
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "kvcanvas",
          fileName: "not-kvcanvas",
          content: JSON.stringify({ format: "wrong", schemaVersion: 2 }),
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "png",
          fileName: "wrong-encoding",
          content: "not-base64",
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "png",
          fileName: "bad-png",
          content: Buffer.from("not a png").toString("base64"),
          encoding: "base64",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "markdown",
          fileName: "too-big.md",
          content: "a".repeat(MAX_CANVAS_CONTENT_BYTES + 1),
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "unknown" as never,
          fileName: "bad",
          content: "x",
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );

      // Valid binary PNG export writes exact bytes.
      const pngBytes = Buffer.alloc(33);
      pngBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      pngBytes.set([0, 0, 0, 13], 8);
      pngBytes.set([0x49, 0x48, 0x44, 0x52], 12);
      pngBytes.writeUInt32BE(2, 16);
      pngBytes.writeUInt32BE(3, 20);
      const pngExport = await api.exportCanvas({
        format: "png",
        fileName: "snapshot",
        content: pngBytes.toString("base64"),
        encoding: "base64",
        parentDir: vaultRoot,
        overwrite: true,
      });
      expect(pngExport.filePath.endsWith("snapshot.png")).toBe(true);
      expect(pngExport.byteSize).toBe(33);
      expect(readFileSync(pngExport.filePath).equals(pngBytes)).toBe(true);

      // Animated SVG exports use .svg naming and the same sanitization checks.
      const animatedSvgExport = await api.exportCanvas({
        format: "animated-svg",
        fileName: "motion",
        content:
          '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" role="img"><title>Motion</title><style>.frame{opacity:0}</style></svg>\n',
        encoding: "utf8",
        parentDir: vaultRoot,
      });
      expect(animatedSvgExport.filePath.endsWith("motion.svg")).toBe(true);
      expect(animatedSvgExport.format).toBe("animated-svg");
      await expectProtocolError(
        api.exportCanvas({
          format: "animated-svg",
          fileName: "evil-animated",
          content:
            '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "animated-svg",
          fileName: "wrong-encoding",
          content: "PHN2Zz48L3N2Zz4=",
          encoding: "base64",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );

      // PDF, HTML, Excalidraw and Draw.io exports are validated and stored as UTF-8.
      const pdfExport = await api.exportCanvas({
        format: "pdf",
        fileName: "board-pdf",
        content: "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n",
        encoding: "utf8",
        parentDir: vaultRoot,
      });
      expect(pdfExport.filePath.endsWith("board-pdf.pdf")).toBe(true);
      expect(pdfExport.format).toBe("pdf");
      const htmlExport = await api.exportCanvas({
        format: "html",
        fileName: "board-html",
        content:
          '<!DOCTYPE html>\n<html lang="en"><head><title>Safe</title></head><body><main>Safe</main></body></html>\n',
        encoding: "utf8",
        parentDir: vaultRoot,
      });
      expect(htmlExport.filePath.endsWith("board-html.html")).toBe(true);
      expect(htmlExport.format).toBe("html");
      const excalidrawExport = await api.exportCanvas({
        format: "excalidraw",
        fileName: "board-excalidraw",
        content: JSON.stringify({
          type: "excalidraw",
          version: 2,
          elements: [],
          appState: {},
          files: {},
        }),
        encoding: "utf8",
        parentDir: vaultRoot,
      });
      expect(
        excalidrawExport.filePath.endsWith("board-excalidraw.excalidraw"),
      ).toBe(true);
      expect(excalidrawExport.format).toBe("excalidraw");
      const drawioExport = await api.exportCanvas({
        format: "drawio",
        fileName: "board-drawio",
        content:
          '<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="kveria"><diagram id="d" name="D"><mxGraphModel><root><mxCell id="0" /></root></mxGraphModel></diagram></mxfile>\n',
        encoding: "utf8",
        parentDir: vaultRoot,
      });
      expect(drawioExport.filePath.endsWith("board-drawio.drawio")).toBe(true);
      expect(drawioExport.format).toBe("drawio");
      await expectProtocolError(
        api.exportCanvas({
          format: "html",
          fileName: "evil-html",
          content:
            "<!DOCTYPE html><html><body><script>alert(1)</script></body></html>",
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "html",
          fileName: "evil-html-handler",
          content:
            '<!DOCTYPE html><html><body><img src="x" onerror="alert(1)"></body></html>',
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "pdf",
          fileName: "bad-pdf",
          content: "not a pdf",
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "excalidraw",
          fileName: "bad-excalidraw",
          content: "{not-json",
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "excalidraw",
          fileName: "wrong-excalidraw",
          content: JSON.stringify({ type: "not-excalidraw", elements: [] }),
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "drawio",
          fileName: "evil-drawio",
          content:
            '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY y SYSTEM "file:///etc/passwd">]><mxfile host="kveria">&y;</mxfile>',
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "drawio",
          fileName: "script-drawio",
          content:
            '<?xml version="1.0"?><mxfile host="kveria"><diagram><mxGraphModel><root><mxCell value="<script>alert(1)</script>" /></root></mxGraphModel></diagram></mxfile>',
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );

      // WebM video exports require base64, EBML magic/DocType, and .webm naming.
      const webmBytes = Buffer.from(
        muxWebM({
          width: 2,
          height: 2,
          codec: "vp8",
          durationMs: 33,
          chunks: [
            {
              data: new Uint8Array([1, 2, 3]),
              timestampUs: 0,
              keyframe: true,
            },
          ],
        }),
      );
      const videoExport = await api.exportCanvas({
        format: "video",
        fileName: "clip",
        content: webmBytes.toString("base64"),
        encoding: "base64",
        parentDir: vaultRoot,
      });
      expect(videoExport.filePath.endsWith("clip.webm")).toBe(true);
      expect(videoExport.format).toBe("video");
      expect(videoExport.byteSize).toBe(webmBytes.byteLength);
      expect(readFileSync(videoExport.filePath).equals(webmBytes)).toBe(true);
      await expectProtocolError(
        api.exportCanvas({
          format: "video",
          fileName: "wrong-encoding",
          content: "webm",
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "video",
          fileName: "bad-webm",
          content: Buffer.from("not a webm").toString("base64"),
          encoding: "base64",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "video",
          fileName: "bad-ebml",
          content: Buffer.from([
            0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01,
          ]).toString("base64"),
          encoding: "base64",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "video",
          fileName: "bad-base64",
          content: "!!!!",
          encoding: "base64",
          parentDir: vaultRoot,
        }),
        "INVALID_PAYLOAD",
      );

      // Path confinement, traversal, symlink, and wrong extension rejection.
      const outsidePath = join(tempDir, "outside.md");
      writeFileSync(outsidePath, "keep", "utf8");
      await expectProtocolError(
        api.exportCanvas({
          format: "markdown",
          fileName: "outside.md",
          content: "# Out\n",
          encoding: "utf8",
          filePath: outsidePath,
        }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "markdown",
          fileName: "escape.md",
          content: "# Out\n",
          encoding: "utf8",
          filePath: `${vaultRoot}/../outside.md`,
        }),
        "VAULT_SCOPE_VIOLATION",
      );
      symlinkSync(outsidePath, join(vaultRoot, "symlink-export.md"));
      await expectProtocolError(
        api.exportCanvas({
          format: "markdown",
          fileName: "symlink-export.md",
          content: "# Out\n",
          encoding: "utf8",
          filePath: join(vaultRoot, "symlink-export.md"),
        }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "markdown",
          fileName: "wrong.svg",
          content: "# Out\n",
          encoding: "utf8",
          filePath: join(vaultRoot, "wrong.svg"),
        }),
        "INVALID_PAYLOAD",
      );
      expect(readFileSync(outsidePath, "utf8")).toBe("keep");

      // Read-only SourceRef rejects export writes.
      const roDir = join(tempDir, "ro-export-source");
      mkdirSync(roDir, { recursive: true });
      const currentManifest = host.store.openVaultManifest(
        created.manifestPath,
      ).manifest;
      host.store.saveVaultManifest(
        {
          ...currentManifest,
          sources: [
            ...currentManifest.sources,
            {
              id: "ro-export",
              label: "Read Only Export",
              rootUri: roDir,
              includeGlobs: ["**/*"],
              excludeGlobs: [],
              access: "read-only" as const,
            },
          ],
        },
        created.manifestPath,
      );
      await api.openVault({ vaultIdOrPath: created.manifest.id });
      await expectProtocolError(
        api.exportCanvas({
          format: "markdown",
          fileName: "blocked.md",
          content: "# No\n",
          encoding: "utf8",
          parentDir: roDir,
        }),
        "SOURCE_READ_ONLY",
      );

      // Import JSON Canvas from a Vault file, leaving the source file untouched.
      const importSource = JSON.stringify({
        nodes: [
          {
            id: "import-note",
            type: "text",
            x: 5,
            y: 10,
            width: 220,
            height: 100,
            text: "Imported from .canvas",
          },
        ],
        edges: [],
      });
      const canvasImportPath = join(vaultRoot, "import-me.canvas");
      writeFileSync(canvasImportPath, importSource, "utf8");
      const imported = await api.importCanvas({ filePath: canvasImportPath });
      expect(imported.content).toContain('"format": "kveria.canvas"');
      expect(imported.content).toContain("Imported from .canvas");
      expect(imported.suggestedFileName).toBe("import-me.kvcanvas");
      expect(imported.warnings).toEqual([]);
      expect(readFileSync(canvasImportPath, "utf8")).toBe(importSource);
      const importedCreated = await api.createCanvas({
        fileName: imported.suggestedFileName,
        content: imported.content,
        parentDir: vaultRoot,
      });
      expect(importedCreated.relativePath).toBe("import-me.kvcanvas");
      expect(existsSync(importedCreated.filePath)).toBe(true);
      expect(readFileSync(canvasImportPath, "utf8")).toBe(importSource);

      // Import validation and confinement.
      const badImportPath = join(vaultRoot, "bad.canvas");
      writeFileSync(badImportPath, '{"nodes":"wrong"}', "utf8");
      await expectProtocolError(
        api.importCanvas({ filePath: badImportPath }),
        "INVALID_PAYLOAD",
      );
      await expectProtocolError(
        api.importCanvas({ filePath: join(vaultRoot, "welcome.md") }),
        "INVALID_PAYLOAD",
      );
      const outsideCanvas = join(tempDir, "outside.canvas");
      writeFileSync(outsideCanvas, importSource, "utf8");
      await expectProtocolError(
        api.importCanvas({ filePath: outsideCanvas }),
        "VAULT_SCOPE_VIOLATION",
      );
      symlinkSync(outsideCanvas, join(vaultRoot, "escape-import.canvas"));
      await expectProtocolError(
        api.importCanvas({ filePath: join(vaultRoot, "escape-import.canvas") }),
        "VAULT_SCOPE_VIOLATION",
      );
      await expectProtocolError(
        api.exportCanvas({
          format: "markdown",
          fileName: "ro.md",
          content: "# ro\n",
          encoding: "utf8",
          parentDir: roDir,
        }),
        "SOURCE_READ_ONLY",
      );

      // Sender-origin guard wraps export and import channels.
      const evilPair = createInMemoryIpcPair("app://evil/index.html");
      registerIpcHandlers(evilPair.ipcMain, host);
      const evilApi = createKveriaPreloadApi(evilPair.ipcRenderer);
      await expectProtocolError(
        evilApi.exportCanvas({
          format: "markdown",
          fileName: "evil",
          content: "# Evil\n",
          encoding: "utf8",
          parentDir: vaultRoot,
        }),
        "CAPABILITY_DENIED",
      );
      await expectProtocolError(
        evilApi.importCanvas({ filePath: canvasImportPath }),
        "CAPABILITY_DENIED",
      );
      host.dispose();
    } catch (error) {
      host.dispose();
      throw error;
    }
  });

  test("validates Canvas export IPC formats, encodings, and video size bounds", () => {
    expect(CANVAS_EXPORT_FORMAT_IDS).toContain("animated-svg");
    expect(CANVAS_EXPORT_FORMAT_IDS).toContain("video");
    expect(CANVAS_EXPORT_FORMAT_IDS).toContain("pdf");
    expect(CANVAS_EXPORT_FORMAT_IDS).toContain("html");
    expect(CANVAS_EXPORT_FORMAT_IDS).toContain("excalidraw");
    expect(CANVAS_EXPORT_FORMAT_IDS).toContain("drawio");
    expect(CANVAS_EXPORT_FORMAT_EXTENSIONS["animated-svg"]).toBe(".svg");
    expect(CANVAS_EXPORT_FORMAT_EXTENSIONS.video).toBe(".webm");
    expect(CANVAS_EXPORT_FORMAT_EXTENSIONS.pdf).toBe(".pdf");
    expect(CANVAS_EXPORT_FORMAT_EXTENSIONS.html).toBe(".html");
    expect(CANVAS_EXPORT_FORMAT_EXTENSIONS.excalidraw).toBe(".excalidraw");
    expect(CANVAS_EXPORT_FORMAT_EXTENSIONS.drawio).toBe(".drawio");
    for (const [format, extension] of [
      ["pdf", ".pdf"],
      ["html", ".html"],
      ["excalidraw", ".excalidraw"],
      ["drawio", ".drawio"],
    ] as const) {
      const validated = validateVaultExportCanvasRequest({
        format,
        fileName: "board",
        content: "safe-content",
        encoding: "utf8",
      });
      expect(validated.format).toBe(format);
      expect(validated.fileName).toBe(`board${extension}`);
      expect(() =>
        validateVaultExportCanvasRequest({
          format,
          fileName: "board",
          content: "c2FmZS1jb250ZW50",
          encoding: "base64",
        }),
      ).toThrow(IpcProtocolError);
    }
    expect(MAX_CANVAS_EXPORT_VIDEO_BYTES).toBe(64 * 1024 * 1024);
    expect(MAX_CANVAS_EXPORT_VIDEO_BASE64_LENGTH).toBe(
      Math.ceil(MAX_CANVAS_EXPORT_VIDEO_BYTES / 3) * 4 + 4,
    );
    const abovePngLimit = "A".repeat(MAX_CANVAS_EXPORT_BASE64_LENGTH + 4);
    const acceptedVideo = validateVaultExportCanvasRequest({
      format: "video",
      fileName: "clip",
      content: abovePngLimit,
      encoding: "base64",
    });
    expect(acceptedVideo.format).toBe("video");
    expect(acceptedVideo.fileName).toBe("clip.webm");
    let pngError: unknown;
    try {
      validateVaultExportCanvasRequest({
        format: "png",
        fileName: "frame",
        content: abovePngLimit,
        encoding: "base64",
      });
    } catch (error: unknown) {
      pngError = error;
    }
    expect(pngError).toBeInstanceOf(IpcProtocolError);
    if (pngError instanceof IpcProtocolError) {
      expect(pngError.code).toBe("INVALID_PAYLOAD");
    }
    expect(() =>
      validateVaultExportCanvasRequest({
        format: "animated-svg",
        fileName: "motion",
        content: "PHN2Zz48L3N2Zz4=",
        encoding: "base64",
      }),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateVaultExportCanvasRequest({
        format: "video",
        fileName: "clip",
        content: "raw-webm",
        encoding: "utf8",
      }),
    ).toThrow(IpcProtocolError);
  });
});
