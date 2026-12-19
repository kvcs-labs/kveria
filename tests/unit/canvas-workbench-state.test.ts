import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  buildCanvasSelectionSummary,
  createCanvasNode,
  createEmptyCanvasDocument,
  parseCanvasDocument,
  serializeCanvasDocument,
  snapshotCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
} from "@kveria/canvas/core";
import { createQuickstartVaultManifest } from "@kveria/core";
import {
  createWorkbenchStore,
  type KveriaRendererBridge,
  type VaultExternalChangeEventUi,
} from "@kveria/workbench-state";
import { findLeafByPanelKind } from "@kveria/panel-wm";

interface MockCanvasFile {
  readonly content: string;
  readonly readOnly?: boolean;
  readonly sourceRefId: string;
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function createMockCanvasBridge(
  files: Map<string, MockCanvasFile>,
  callLog: string[] = [],
): KveriaRendererBridge {
  let createSeq = 0;
  return {
    readCanvas: async (request) => {
      callLog.push(`read:${request.filePath}`);
      const file = files.get(request.filePath);
      if (file === undefined) {
        const error = new Error("Canvas missing") as Error & { code: string };
        error.code = "FILE_NOT_FOUND";
        throw error;
      }
      return {
        vaultId: request.vaultId ?? "quickstart-vault",
        filePath: request.filePath,
        content: file.content,
        byteSize: Buffer.byteLength(file.content, "utf8"),
        mtimeMs: 1_700_000_000_000,
        sha256: sha256(file.content),
        readOnly: file.readOnly === true,
        sourceRefId: file.sourceRefId,
      };
    },
    saveCanvas: async (request) => {
      callLog.push(`save:${request.filePath}`);
      const file = files.get(request.filePath);
      if (file?.readOnly === true) {
        const error = new Error("Read-only source") as Error & { code: string };
        error.code = "SOURCE_READ_ONLY";
        throw error;
      }
      if (request.expectedSha256 !== undefined) {
        if (file === undefined) {
          return {
            ok: false,
            conflict: true,
            code: "SAVE_CONFLICT",
            reason: "file_missing",
            vaultId: request.vaultId ?? "quickstart-vault",
            filePath: request.filePath,
            currentSha256: null,
            diskExists: false,
            reconciled: false,
          };
        }
        const currentSha = sha256(file.content);
        if (currentSha !== request.expectedSha256) {
          return {
            ok: false,
            conflict: true,
            code: "SAVE_CONFLICT",
            reason: "hash_mismatch",
            vaultId: request.vaultId ?? "quickstart-vault",
            filePath: request.filePath,
            currentSha256: currentSha,
            diskExists: true,
            reconciled: false,
          };
        }
      }
      const nextSha = sha256(request.content);
      files.set(request.filePath, {
        content: request.content,
        sourceRefId: file?.sourceRefId ?? "primary-notes",
      });
      return {
        ok: true,
        conflict: false,
        vaultId: request.vaultId ?? "quickstart-vault",
        filePath: request.filePath,
        byteSize: Buffer.byteLength(request.content, "utf8"),
        sha256: nextSha,
        reconciled: true,
      };
    },
    exportCanvas: async (request) => {
      callLog.push(`export:${request.format}:${request.fileName}`);
      const dir = "/vault";
      let finalName = request.fileName;
      if (
        request.autoRenameOnCollision !== false &&
        [...files.keys()].some((path) => path.endsWith(`/${finalName}`))
      ) {
        finalName = finalName.replace(/(\.[^.]+)$/, ` 1$1`);
      }
      const filePath = `${dir}/${finalName}`;
      files.set(filePath, {
        content:
          request.encoding === "base64"
            ? `base64:${request.content}`
            : request.content,
        sourceRefId: "primary-notes",
      });
      return {
        vaultId: request.vaultId ?? "quickstart-vault",
        filePath,
        sourceRefId: "primary-notes",
        relativePath: finalName,
        fileName: finalName,
        format: request.format,
        byteSize: Buffer.byteLength(request.content, "utf8"),
        sha256: sha256(request.content),
        renamed: finalName !== request.fileName,
      };
    },
    createCanvas: async (request) => {
      callLog.push(`create:${request.fileName}`);
      createSeq += 1;
      const baseName = request.fileName.endsWith(".kvcanvas")
        ? request.fileName
        : `${request.fileName}.kvcanvas`;
      let finalName = baseName;
      if (
        request.autoRenameOnCollision === true &&
        [...files.keys()].some((path) => path.endsWith(`/${finalName}`))
      ) {
        finalName = baseName.replace(/\.kvcanvas$/, ` ${createSeq}.kvcanvas`);
      }
      const dir = request.parentDir ?? "/vault";
      const filePath = `${dir}/${finalName}`;
      const content =
        request.content ??
        serializeCanvasDocument(
          createEmptyCanvasDocument({
            title: finalName.replace(/\.kvcanvas$/, ""),
          }),
        );
      files.set(filePath, {
        content,
        sourceRefId: request.sourceRefId ?? "primary-notes",
      });
      return {
        vaultId: request.vaultId ?? "quickstart-vault",
        filePath,
        sourceRefId: request.sourceRefId ?? "primary-notes",
        relativePath: finalName,
      };
    },
  };
}

function makeStoreWithBridge(
  files: Map<string, MockCanvasFile>,
  callLog: string[] = [],
) {
  const manifest = createQuickstartVaultManifest("Quickstart Vault", "/vault");
  const bridge = createMockCanvasBridge(files, callLog);
  const store = createWorkbenchStore(
    {
      isFirstLaunch: false,
      locale: "en",
    },
    { getBridge: () => bridge },
  );
  store.setState({
    activeVault: manifest,
    hydrated: true,
    explorerSources: [
      {
        id: "node:primary-notes:root",
        parentId: null,
        name: "Quickstart Vault",
        path: "/vault",
        kind: "folder",
        status: "synced",
        sourceRefId: "primary-notes",
        access: "read-write",
        expanded: true,
        children: [],
      },
    ],
  });
  return { store, bridge, manifest };
}

function makeDoc(text: string): CanvasDocument {
  const base = createEmptyCanvasDocument({ id: "state-doc", title: "Board" });
  return validateCanvasDocument({
    ...base,
    nodes: [createCanvasNode("note", { id: "note-1", text })],
  }).document!;
}

describe("Canvas workbench state persistence", () => {
  test("creates, opens, edits, saves, and restores .kvcanvas documents across store restarts", async () => {
    const files = new Map<string, MockCanvasFile>();
    const callLog: string[] = [];
    const { store } = makeStoreWithBridge(files, callLog);
    const created = await store
      .getState()
      .createNewCanvas("Board", undefined, undefined);
    expect(created).toBe(true);
    const stateAfterCreate = store.getState();
    const paths = Object.keys(stateAfterCreate.canvasDocumentsByPath);
    expect(paths).toHaveLength(1);
    const filePath = paths[0]!;
    expect(filePath).toBe("/vault/Board.kvcanvas");
    expect(files.has(filePath)).toBe(true);
    const entry = stateAfterCreate.canvasDocumentsByPath[filePath]!;
    expect(entry.status).toBe("ready");
    expect(entry.document.format).toBe("kveria.canvas");
    expect(entry.readOnly).toBe(false);
    expect(entry.dirty).toBe(false);
    expect(entry.lastSavedSnapshot).toBe(
      snapshotCanvasDocument(entry.document),
    );
    expect(
      findLeafByPanelKind(store.getState().workspaceLayout.root, "canvas"),
    ).not.toBeNull();
    const tabLeaf = findLeafByPanelKind(
      store.getState().workspaceLayout.root,
      "canvas",
    );
    expect(
      tabLeaf?.tabs.some(
        (tab) =>
          tab.kind === "canvas" &&
          tab.notePath === filePath &&
          tab.key === `canvas:${filePath}`,
      ),
    ).toBe(true);

    // Edit in panel -> dirty, then save with optimistic hash.
    const nextDoc = makeDoc("Edited via panel");
    store.getState().setCanvasDocument(filePath, nextDoc);
    expect(store.getState().canvasDocumentsByPath[filePath]?.dirty).toBe(true);
    const saved = await store.getState().saveCanvasFile(filePath, nextDoc);
    expect(saved).toBe(true);
    const savedEntry = store.getState().canvasDocumentsByPath[filePath]!;
    expect(savedEntry.dirty).toBe(false);
    expect(savedEntry.lastSavedSha256).toBe(
      sha256(serializeCanvasDocument(nextDoc)),
    );
    expect(savedEntry.conflict).toBeUndefined();
    const persisted = files.get(filePath)!.content;
    expect(parseCanvasDocument(persisted).valid).toBe(true);
    expect(persisted).not.toContain("viewport");
    expect(persisted).toContain("Edited via panel");

    // Restart: new store/host opens the same file from storage.
    const restarted = makeStoreWithBridge(files, callLog);
    const opened = await restarted.store.getState().openCanvasFile(filePath);
    expect(opened).toBe(true);
    const reopened =
      restarted.store.getState().canvasDocumentsByPath[filePath]!;
    expect(reopened.document.nodes[0]?.data.text).toBe("Edited via panel");
    expect(reopened.dirty).toBe(false);
    expect(reopened.lastSavedSha256).toBe(savedEntry.lastSavedSha256);
  });

  test("detects save conflicts, supports overwrite/reload, and surfaces unsupported documents read-only", async () => {
    const files = new Map<string, MockCanvasFile>();
    const { store } = makeStoreWithBridge(files);
    await store.getState().createNewCanvas("Conflict", undefined, undefined);
    const filePath = "/vault/Conflict.kvcanvas";
    const initialDoc = makeDoc("Initial");
    await store.getState().saveCanvasFile(filePath, initialDoc);

    // External edit changes disk; local save with stale expected hash conflicts.
    const externalDoc = makeDoc("External edit");
    files.set(filePath, {
      content: serializeCanvasDocument(externalDoc),
      sourceRefId: "primary-notes",
    });
    const localDoc = makeDoc("Local edit");
    store.getState().setCanvasDocument(filePath, localDoc);
    const conflicted = await store
      .getState()
      .saveCanvasFile(filePath, localDoc);
    expect(conflicted).toBe(false);
    const conflictEntry = store.getState().canvasDocumentsByPath[filePath]!;
    expect(conflictEntry.conflict?.source).toBe("save-conflict");
    expect(conflictEntry.conflict?.diskExists).toBe(true);
    expect(conflictEntry.dirty).toBe(true);
    expect(files.get(filePath)!.content).toContain("External edit");

    // Overwrite disk with local document clears conflict.
    const overwritten = await store
      .getState()
      .resolveCanvasConflictOverwriteDisk(filePath);
    expect(overwritten).toBe(true);
    const cleared = store.getState().canvasDocumentsByPath[filePath]!;
    expect(cleared.conflict).toBeUndefined();
    expect(cleared.dirty).toBe(false);
    expect(files.get(filePath)!.content).toContain("Local edit");

    // External edit while clean gets reconciled through external-change handler.
    files.set(filePath, {
      content: serializeCanvasDocument(makeDoc("Reloaded from disk")),
      sourceRefId: "primary-notes",
    });
    const event = {
      vaultId: "quickstart-vault",
      events: [
        {
          action: "modified",
          sourceRefId: "primary-notes",
          canonicalPath: filePath,
          relativePath: "Conflict.kvcanvas",
          timestampMs: Date.now(),
          osFileId: null,
        },
      ],
      affectedSourceRefIds: ["primary-notes"],
      timestamp: new Date().toISOString(),
    } as unknown as VaultExternalChangeEventUi;
    await store.getState().handleVaultExternalChange(event);
    const reloaded = store.getState().canvasDocumentsByPath[filePath]!;
    expect(reloaded.document.nodes[0]?.data.text).toBe("Reloaded from disk");
    expect(reloaded.dirty).toBe(false);
    expect(reloaded.conflict).toBeUndefined();

    // Dirty local edits + external edit produces external-change conflict banner state.
    store.getState().setCanvasDocument(filePath, makeDoc("Dirty local"));
    files.set(filePath, {
      content: serializeCanvasDocument(makeDoc("Another external")),
      sourceRefId: "primary-notes",
    });
    await store.getState().handleVaultExternalChange(event);
    const dirtyConflict = store.getState().canvasDocumentsByPath[filePath]!;
    expect(dirtyConflict.conflict?.source).toBe("external-change");
    expect(dirtyConflict.document.nodes[0]?.data.text).toBe("Dirty local");

    // Conflict reload from disk replaces local content.
    const reloadedConflict = await store
      .getState()
      .resolveCanvasConflictReloadFromDisk(filePath);
    expect(reloadedConflict).toBe(true);
    expect(
      store.getState().canvasDocumentsByPath[filePath]?.document.nodes[0]?.data
        .text,
    ).toBe("Another external");

    // Unsupported/invalid disk content opens read-only fallback status.
    const brokenPath = "/vault/Broken.kvcanvas";
    files.set(brokenPath, {
      content: JSON.stringify({ format: "wrong", schemaVersion: 99 }),
      sourceRefId: "primary-notes",
    });
    await store.getState().openCanvasFile(brokenPath);
    const broken = store.getState().canvasDocumentsByPath[brokenPath]!;
    expect(broken.status).toBe("unsupported");
    expect(broken.readOnly).toBe(true);
    expect(broken.error).toContain("unsupported");

    // Read-only canvas rejects save but remains readable.
    const roPath = "/vault/ReadOnly.kvcanvas";
    files.set(roPath, {
      content: serializeCanvasDocument(makeDoc("Read only")),
      readOnly: true,
      sourceRefId: "ro",
    });
    await store.getState().openCanvasFile(roPath, { readOnly: true });
    const roEntry = store.getState().canvasDocumentsByPath[roPath]!;
    expect(roEntry.readOnly).toBe(true);
    expect(
      await store.getState().saveCanvasFile(roPath, roEntry.document),
    ).toBe(false);
  });

  test("exports canvas formats through the bridge with source preservation and bridge errors", async () => {
    const files = new Map<string, MockCanvasFile>();
    const callLog: string[] = [];
    const { store } = makeStoreWithBridge(files, callLog);
    await store
      .getState()
      .createNewCanvas("Export Board", undefined, undefined);
    const sourcePath = "/vault/Export Board.kvcanvas";
    const sourceBefore = files.get(sourcePath)!.content;
    const result = await store.getState().exportCanvas({
      fileName: "Export Board.md",
      format: "markdown",
      content: "# Export Board\n",
      encoding: "utf8",
      sourcePath,
    });
    expect(result.ok).toBe(true);
    expect(result.filePath).toBe("/vault/Export Board.md");
    expect(result.renamed).toBe(false);
    expect(files.get("/vault/Export Board.md")?.content).toBe(
      "# Export Board\n",
    );
    expect(files.get(sourcePath)?.content).toBe(sourceBefore);
    expect(callLog.join("\n")).toContain("export:markdown:Export Board.md");

    const collision = await store.getState().exportCanvas({
      fileName: "Export Board.md",
      format: "markdown",
      content: "# Second\n",
      encoding: "utf8",
    });
    expect(collision.ok).toBe(true);
    expect(collision.renamed).toBe(true);
    expect(collision.filePath).toBe("/vault/Export Board 1.md");

    const noBridgeStore = createWorkbenchStore(
      { isFirstLaunch: false, locale: "en" },
      { getBridge: () => ({}) },
    );
    noBridgeStore.setState({
      activeVault: createQuickstartVaultManifest("Quickstart Vault", "/vault"),
      hydrated: true,
    });
    const unavailable = await noBridgeStore.getState().exportCanvas({
      fileName: "x.md",
      format: "markdown",
      content: "# X\n",
      encoding: "utf8",
    });
    expect(unavailable.ok).toBe(false);
    expect(unavailable.code).toBe("EXPORT_UNAVAILABLE");
  });

  test("tracks explicit canvas selection context, Ask Agent handoff, highlights, and undoes an Agent external change", async () => {
    const files = new Map<string, MockCanvasFile>();
    const { store } = makeStoreWithBridge(files);
    await store.getState().createNewCanvas("Agent Board", undefined, undefined);
    const filePath = "/vault/Agent Board.kvcanvas";
    const initialDoc =
      store.getState().canvasDocumentsByPath[filePath]!.document;
    const selection = buildCanvasSelectionSummary(initialDoc, {
      nodeIds: [],
      edgeIds: [],
    });
    store.getState().setCanvasSelectionSummary(filePath, selection);
    expect(store.getState().canvasSelectionByPath[filePath]?.summary).toBe(
      selection.summary,
    );

    store.getState().askAgentAboutCanvasSelection(filePath, selection, {
      title: "Agent Board",
      sourceRefId: "primary-notes",
    });
    const context = store.getState().canvasAgentContext;
    expect(context?.filePath).toBe(filePath);
    expect(context?.title).toBe("Agent Board");
    expect(context?.sourceRefId).toBe("primary-notes");
    expect(context?.selection).toEqual(selection);
    expect(store.getState().activeTabId).toBe("agents");
    expect(
      findLeafByPanelKind(store.getState().workspaceLayout.root, "agents"),
    ).not.toBeNull();

    // Simulate an Agent-originated external mutation while a session is active.
    const sessionId = store.getState().activeAgentSessionId;
    const sessionState = store.getState().agentSessionStatesById[sessionId]!;
    store.setState({
      agentSessionStatesById: {
        ...store.getState().agentSessionStatesById,
        [sessionId]: { ...sessionState, status: "running" },
      },
    });
    const agentDoc = makeDoc("Agent wrote this");
    files.set(filePath, {
      content: serializeCanvasDocument(agentDoc),
      sourceRefId: "primary-notes",
    });
    const event = {
      vaultId: "quickstart-vault",
      events: [
        {
          action: "modified",
          sourceRefId: "primary-notes",
          canonicalPath: filePath,
          relativePath: "Agent Board.kvcanvas",
          timestampMs: Date.now(),
          osFileId: null,
        },
      ],
      affectedSourceRefIds: ["primary-notes"],
      timestamp: new Date().toISOString(),
    } as unknown as VaultExternalChangeEventUi;
    await store.getState().handleVaultExternalChange(event);
    expect(
      store.getState().canvasDocumentsByPath[filePath]?.document.nodes[0]?.data
        .text,
    ).toBe("Agent wrote this");
    expect(
      store.getState().canvasAgentUndoByPath[filePath]?.[0]?.label,
    ).toContain("Undo Agent canvas change");
    expect(store.getState().canvasAgentHighlightByPath[filePath]).toContain(
      "note-1",
    );

    const undone = await store.getState().undoCanvasAgentChange(filePath);
    expect(undone).toBe(true);
    expect(files.get(filePath)?.content).not.toContain("Agent wrote this");
    expect(
      parseCanvasDocument(files.get(filePath)!.content).document?.nodes,
    ).toEqual([]);
    expect(store.getState().canvasAgentUndoByPath[filePath]).toBeUndefined();
    expect(
      store.getState().canvasAgentHighlightByPath[filePath],
    ).toBeUndefined();

    store.getState().clearCanvasAgentContext();
    expect(store.getState().canvasAgentContext).toBeNull();
  });
});
