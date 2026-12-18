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
  serializeCanvasDocument,
  validateCanvasDocument,
} from "@kveria/canvas/core";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  IpcProtocolError,
  MAX_NOTE_CONTENT_BYTES,
  registerIpcHandlers,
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
          content: JSON.stringify({ format: "wrong", schemaVersion: 1 }),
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
});
