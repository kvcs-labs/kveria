import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { VaultManifest } from "@kveria/core";
import { createQuickstartVaultManifest } from "@kveria/core";
import {
  EditorState,
  processEditorAttachmentTransfer,
  type EditorView,
} from "@kveria/editor";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";
import {
  DropImportStatusBanner,
  ExternalDropOverlay,
  KVERIA_EXPLORER_ITEM_DRAG_MIME,
  KVERIA_PANEL_DRAG_MIME,
  buildDropImportSuccessMessage,
  dispatchDroppedFiles,
  isExternalFileDrag,
  isInternalKveriaDrag,
  resolveDroppedFileEntries,
  summarizeDropImportErrors,
  useExternalFileDrop,
  ExternalDropTracker,
} from "../../apps/desktop/src/workbench/drop-import.tsx";
import {
  getWorkbenchTranslations,
  inferExplorerKindFromName,
} from "../../apps/desktop/src/workbench/index.ts";
import type {
  DroppedFileEntry,
  KveriaRendererBridge,
  VaultImportDroppedItemsRequestUi,
} from "../../apps/desktop/src/workbench/types.ts";

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

function createExternalTransfer(): {
  readonly types: readonly string[];
  readonly files: readonly File[];
} {
  return {
    types: ["Files"],
    files: [new File(["# Dropped"], "note.md", { type: "text/markdown" })],
  };
}

describe("External OS drag/drop import UI helpers", () => {
  test("1. detects external drags, ignores internal MIME drags, and never flickers on child enter/leave", () => {
    const internalPanel = { types: [KVERIA_PANEL_DRAG_MIME, "Files"] };
    const internalExplorer = {
      types: [KVERIA_EXPLORER_ITEM_DRAG_MIME],
      files: [new File(["x"], "internal.md")],
    };
    expect(isInternalKveriaDrag(internalPanel)).toBe(true);
    expect(isInternalKveriaDrag(internalExplorer)).toBe(true);
    expect(isExternalFileDrag(internalPanel)).toBe(false);
    expect(isExternalFileDrag(internalExplorer)).toBe(false);
    expect(isExternalFileDrag(createExternalTransfer())).toBe(true);
    expect(isExternalFileDrag({ types: ["text/plain"] })).toBe(false);

    const tracker = new ExternalDropTracker();
    const external = createExternalTransfer();
    expect(tracker.onDragEnter(internalPanel)).toEqual({
      handled: false,
      activeChanged: false,
    });
    expect(tracker.isActive).toBe(false);

    expect(tracker.onDragEnter(external)).toEqual({
      handled: true,
      activeChanged: true,
    });
    expect(tracker.isActive).toBe(true);
    expect(tracker.dragDepth).toBe(1);

    // Child dragenter/dragleave must not flicker the overlay off.
    expect(tracker.onDragEnter(external)).toEqual({
      handled: true,
      activeChanged: false,
    });
    expect(tracker.onDragLeave(external)).toEqual({
      handled: true,
      activeChanged: false,
    });
    expect(tracker.isActive).toBe(true);
    expect(tracker.onDragLeave(external)).toEqual({
      handled: true,
      activeChanged: true,
    });
    expect(tracker.isActive).toBe(false);

    // Drop and Escape clear active state.
    tracker.onDragEnter(external);
    expect(tracker.onDrop(external)).toEqual({
      handled: true,
      activeChanged: true,
    });
    expect(tracker.isActive).toBe(false);
    expect(tracker.dragDepth).toBe(0);
    tracker.onDragEnter(external);
    expect(tracker.clear()).toBe(true);
    expect(tracker.isActive).toBe(false);
    expect(tracker.clear()).toBe(false);
  });

  test("2. resolves preload paths, dispatches persistent import, and preserves legacy fallback", async () => {
    const file = new File(["# Real Drop"], "real-note.md", {
      type: "text/markdown",
    });
    const watched: string[] = [];
    const bridge: KveriaRendererBridge = {
      getPathForFile: (input) => {
        watched.push(input.name);
        return `/host/incoming/${input.name}`;
      },
      importVaultDroppedItems: async () =>
        Promise.resolve({
          vaultId: "quickstart-vault",
          manifest: createQuickstartVaultManifest(
            "Quickstart",
            "$KVERIA_VAULT_PATH/quickstart",
          ),
          manifestPath: "/vault/quickstart.vault.jsonc",
          imported: [],
          attached: [],
          errors: [],
        }),
    };
    const resolved = resolveDroppedFileEntries([file], bridge);
    expect(watched).toEqual(["real-note.md"]);
    expect(resolved).toEqual([
      {
        name: "real-note.md",
        path: "/host/incoming/real-note.md",
        isDirectory: false,
      },
    ]);
    expect(resolveDroppedFileEntries([file], {})).toBeNull();

    const imported: DroppedFileEntry[][] = [];
    const legacy: DroppedFileEntry[][] = [];
    const actions = {
      importDroppedEntries: (entries: readonly DroppedFileEntry[]) => {
        imported.push([...entries]);
        return Promise.resolve(true);
      },
      ingestDroppedFiles: (entries: readonly DroppedFileEntry[]) => {
        legacy.push([...entries]);
      },
    };

    await dispatchDroppedFiles(actions, [file], bridge);
    expect(imported).toEqual([
      [
        {
          name: "real-note.md",
          path: "/host/incoming/real-note.md",
          isDirectory: false,
        },
      ],
    ]);
    expect(legacy).toHaveLength(0);

    // No path/import bridge API -> legacy in-memory text ingest.
    await dispatchDroppedFiles(actions, [file], undefined);
    expect(imported).toHaveLength(1);
    expect(legacy).toHaveLength(1);
    expect(legacy[0]?.[0]?.name).toBe("real-note.md");
    expect(legacy[0]?.[0]?.textContent).toBe("# Real Drop");
    expect(inferExplorerKindFromName("drop.cbz")).toBe("media");
  });

  test("3. renders localized overlay and status banners with role status/alert", () => {
    const enOverlay = renderToStaticMarkup(<ExternalDropOverlay locale="en" />);
    expect(enOverlay).toContain('data-testid="kveria-drop-overlay"');
    expect(enOverlay).toContain('role="status"');
    expect(enOverlay).toContain(
      getWorkbenchTranslations("en").dropOverlayTitle,
    );
    expect(enOverlay).toContain(getWorkbenchTranslations("en").dropOverlayHint);
    const zhOverlay = renderToStaticMarkup(
      <ExternalDropOverlay locale="zh-CN" />,
    );
    expect(zhOverlay).toContain(
      getWorkbenchTranslations("zh-CN").dropOverlayTitle,
    );

    const idle = renderToStaticMarkup(
      <DropImportStatusBanner
        locale="en"
        notice={null}
        error={null}
        onDismiss={() => undefined}
      />,
    );
    expect(idle).toBe("");
    const banner = renderToStaticMarkup(
      <DropImportStatusBanner
        locale="en"
        notice="Imported 1 file(s) into the Vault."
        error="Only regular files and folders can be imported."
        onDismiss={() => undefined}
      />,
    );
    expect(banner).toContain('data-testid="kveria-drop-import-notice"');
    expect(banner).toContain('role="status"');
    expect(banner).toContain('data-testid="kveria-drop-import-error"');
    expect(banner).toContain('role="alert"');

    expect(buildDropImportSuccessMessage("en", 2, 1)).toBe(
      "Imported 2 file(s) and attached 1 folder(s).",
    );
    expect(buildDropImportSuccessMessage("zh-CN", 1, 0)).toContain("1");
    expect(
      summarizeDropImportErrors("en", [
        { code: "FILE_TOO_LARGE", message: "too large" },
        { code: "LIMIT_EXCEEDED", message: "limit" },
        { code: "UNSUPPORTED_TYPE", message: "unsupported" },
      ]),
    ).toBe(
      `${getWorkbenchTranslations("en").dropImportErrorTooLarge} ${getWorkbenchTranslations("en").dropImportErrorUnsupported}`,
    );
    expect(useExternalFileDrop).toBeTypeOf("function");
  });

  test("4. store action calls bridge, refreshes tree, opens first imported note/media, and localizes statuses", async () => {
    const manifest = createQuickstartVaultManifest(
      "Quickstart Vault",
      "$KVERIA_VAULT_PATH/quickstart",
    );
    const requests: VaultImportDroppedItemsRequestUi[] = [];
    let responseMode: "note" | "mixed" | "error" | "readonly" = "note";
    const updatedManifest: VaultManifest = {
      ...manifest,
      sources: [
        ...manifest.sources,
        {
          id: "reading-list",
          label: "reading-list",
          rootUri: "/host/reading-list",
          includeGlobs: ["**/*"],
          excludeGlobs: [],
          access: "read-write",
        },
      ],
    };
    const bridge: KveriaRendererBridge = {
      importVaultDroppedItems: (request) => {
        requests.push(request);
        if (responseMode === "readonly") {
          return Promise.reject(
            Object.assign(new Error("SOURCE_READ_ONLY"), {
              code: "SOURCE_READ_ONLY",
            }),
          );
        }
        if (responseMode === "error") {
          return Promise.resolve({
            vaultId: "quickstart-vault",
            manifest,
            manifestPath: "/vault/quickstart.vault.jsonc",
            imported: [],
            attached: [],
            errors: [
              {
                path: "/host/too-big.bin",
                code: "FILE_TOO_LARGE",
                message: "too large",
              },
            ],
          });
        }
        return Promise.resolve({
          vaultId: "quickstart-vault",
          manifest: responseMode === "mixed" ? updatedManifest : manifest,
          manifestPath: "/vault/quickstart.vault.jsonc",
          imported: [
            {
              kind: "file",
              sourcePath: "/host/incoming/dropped-note.md",
              originalName: "dropped-note.md",
              fileName: "dropped-note.md",
              filePath: "/vault/quickstart/notes/dropped-note.md",
              sourceRefId: "primary-notes",
              relativePath: "notes/dropped-note.md",
              byteSize: 12,
              sha256: "abc123",
              collided: false,
            },
          ],
          attached:
            responseMode === "mixed"
              ? [
                  {
                    kind: "folder",
                    sourcePath: "/host/reading-list",
                    source: updatedManifest.sources[1]!,
                  },
                ]
              : [],
          errors: [],
        });
      },
      scanVaultTree: () =>
        Promise.resolve({
          vaultId: "quickstart-vault",
          nodes: [
            {
              id: "src-notes",
              parentId: null,
              name: "Notes",
              path: "/vault/quickstart/notes",
              kind: "folder",
              status: "synced",
              sourceRefId: "primary-notes",
              expanded: true,
              children: [
                {
                  id: "node:dropped-note",
                  parentId: "src-notes",
                  name: "dropped-note.md",
                  path: "/vault/quickstart/notes/dropped-note.md",
                  kind: "note",
                  status: "synced",
                  sourceRefId: "primary-notes",
                },
              ],
            },
            ...(responseMode === "mixed"
              ? [
                  {
                    id: "src-reading-list",
                    parentId: null,
                    name: "reading-list",
                    path: "/host/reading-list",
                    kind: "folder" as const,
                    status: "synced" as const,
                    sourceRefId: "reading-list",
                    expanded: true,
                    children: [],
                  },
                ]
              : []),
          ],
        }),
      readNote: (request) =>
        Promise.resolve({
          vaultId: "quickstart-vault",
          filePath: request.filePath,
          content: "# Dropped Note\n\nImported.\n",
          byteSize: 24,
          mtimeMs: 1700000000000,
          sha256: "def456",
        }),
    };
    (globalThis as { window?: unknown }).window = { kveria: bridge };

    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");

    const ok = await store.getState().importDroppedEntries([
      {
        name: "dropped-note.md",
        path: "/host/incoming/dropped-note.md",
        isDirectory: false,
      },
    ]);
    expect(ok).toBe(true);
    expect(requests[0]?.vaultId).toBe(store.getState().activeVault?.id ?? "");
    expect(requests[0]?.items).toEqual([
      { path: "/host/incoming/dropped-note.md", name: "dropped-note.md" },
    ]);
    expect(requests[0]?.viewKind).toBe("tree");
    expect(requests[0]?.placement).toBe("active-folder");
    expect(store.getState().activeNotePath).toBe(
      "/vault/quickstart/notes/dropped-note.md",
    );
    expect(store.getState().activeDocumentText).toContain("Imported.");
    expect(store.getState().dropImportNotice).toBe(
      "Imported 1 file(s) into the Vault.",
    );
    expect(store.getState().dropImportError).toBeNull();
    store.getState().dismissDropImportStatus();
    expect(store.getState().dropImportNotice).toBeNull();

    // Mixed import attaches folder manifest source and summarizes both counts.
    responseMode = "mixed";
    const mixedOk = await store
      .getState()
      .importDroppedEntries([{ name: "dropped-note.md", path: "/a" }], {
        folderAccess: "read-write",
      });
    expect(mixedOk).toBe(true);
    expect(requests[1]?.folderAccess).toBe("read-write");
    expect(
      store
        .getState()
        .activeVault?.sources.some((src) => src.id === "reading-list"),
    ).toBe(true);
    expect(store.getState().dropImportNotice).toBe(
      "Imported 1 file(s) and attached 1 folder(s).",
    );

    // Per-item errors become localized alerts; read-only and no-vault use dedicated copy.
    responseMode = "error";
    const errorOk = await store
      .getState()
      .importDroppedEntries([
        { name: "too-big.bin", path: "/host/too-big.bin" },
      ]);
    expect(errorOk).toBe(false);
    expect(store.getState().dropImportError).toBe(
      getWorkbenchTranslations("en").dropImportErrorTooLarge,
    );

    responseMode = "readonly";
    const readOnlyOk = await store
      .getState()
      .importDroppedEntries([{ name: "x.md", path: "/host/x.md" }]);
    expect(readOnlyOk).toBe(false);
    expect(store.getState().dropImportError).toBe(
      getWorkbenchTranslations("en").dropImportErrorReadOnly,
    );

    // Missing/invalid path with an available import bridge reports invalid path.
    const invalidOk = await store
      .getState()
      .importDroppedEntries([{ name: "missing-path.md" }]);
    expect(invalidOk).toBe(false);
    expect(store.getState().dropImportError).toBe(
      getWorkbenchTranslations("en").dropImportErrorInvalid,
    );

    // zh-CN store localization for status/dismissal + no-Vault error.
    const zhStore = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "zh-CN",
    });
    const noVaultOk = await zhStore
      .getState()
      .importDroppedEntries([{ name: "x.md", path: "/host/x.md" }]);
    expect(noVaultOk).toBe(false);
    expect(zhStore.getState().dropImportError).toBe(
      getWorkbenchTranslations("zh-CN").dropImportErrorNoVault,
    );
  });

  test("5. dropped image attachment transfer still inserts Markdown into the editor", async () => {
    let state = EditorState.create({
      doc: "# Note\n\n",
      selection: { anchor: 8, head: 8 },
    });
    const view = {
      get state() {
        return state;
      },
      dispatch(spec: Parameters<EditorState["update"]>[0]) {
        state = state.update(spec).state;
      },
      posAtCoords: () => undefined,
      focus: () => undefined,
    } as unknown as EditorView;
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const outcome = await processEditorAttachmentTransfer({
      view,
      isClipboardPaste: false,
      dataTransfer: {
        files: [
          {
            name: "diagram.png",
            type: "image/png",
            size: pngBytes.byteLength,
            arrayBuffer: () => Promise.resolve(pngBytes.buffer),
          },
        ],
      },
      onSaveAttachment: () =>
        Promise.resolve({
          markdown: "![diagram](./assets/img-diagram.png)",
          linkTarget: "./assets/img-diagram.png",
          fileName: "img-diagram.png",
        }),
    });
    expect(outcome.handled).toBe(true);
    expect(outcome.insertedLinks).toEqual([
      "![diagram](./assets/img-diagram.png)",
    ]);
    expect(state.doc.toString()).toBe(
      "# Note\n\n![diagram](./assets/img-diagram.png)",
    );
  });
});
