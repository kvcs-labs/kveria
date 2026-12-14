import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_WORKSPACE_WM_CONFIG,
  normalizeProfileConfig,
} from "@kveria/core";
import {
  DRAG_HISTORY_LIMIT,
  LAYOUT_MAX_RATIO,
  LAYOUT_MIN_RATIO,
  clampSplitRatio,
  closeTabOrLeaf,
  collectLeaves,
  computeDockZoneFromPoint,
  createDefaultWorkspaceLayout,
  createDragHistory,
  dockFloatingPanelBack,
  dockTabIntoLeaf,
  ensurePanelVisible,
  findLeafById,
  findLeafByPanelKind,
  findNearestSplitIdForLeaf,
  focusTabInLeaf,
  moveOrSwapTabAcrossLeaves,
  popOutTabToFloating,
  pushLayoutSnapshot,
  recallFromScratchpad,
  redoLayoutSnapshot,
  resizeSplitRatio,
  sendTabToScratchpad,
  splitLeaf,
  toggleScratchpad,
  toggleZoomLeaf,
  undoLayoutSnapshot,
  updateFloatingPanelBounds,
  type PanelTabItem,
} from "@kveria/panel-wm";
import { KveriaApp, type KveriaAppProps } from "../../apps/desktop/src/app.tsx";
import { parseFloatingWindowQuery } from "../../apps/desktop/src/layout/index.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";

describe("@kveria/panel-wm pure layout algebra & WM actions", () => {
  test("1. clamps split ratios safely across bounds and non-finite inputs", () => {
    expect(clampSplitRatio(0.01)).toBe(LAYOUT_MIN_RATIO);
    expect(clampSplitRatio(0.99)).toBe(LAYOUT_MAX_RATIO);
    expect(clampSplitRatio(0.5)).toBe(0.5);
    expect(clampSplitRatio(Number.NaN)).toBe(0.5);
    expect(clampSplitRatio(Number.POSITIVE_INFINITY)).toBe(0.5);
    expect(clampSplitRatio(0.05, 0.2, 0.8)).toBe(0.2);
    expect(clampSplitRatio(0.95, 0.8, 0.2)).toBe(0.8);
  });

  test("2. creates default layout, splits horizontally/vertically, resizes, and finds nearest ancestor splits", () => {
    const initial = createDefaultWorkspaceLayout();
    expect(collectLeaves(initial.root)).toHaveLength(1);
    expect(initial.focusedLeafId).toBe("leaf-1");
    expect(initial.scratchpadTabs.map((t) => t.kind)).toEqual([
      "notes",
      "agents",
      "terminal",
    ]);

    const evidenceTab: PanelTabItem = {
      key: "tab-evidence",
      kind: "evidence",
      title: "QCCE Evidence",
      closable: true,
    };
    const afterHoriz = splitLeaf(initial, "leaf-1", "horizontal", evidenceTab);
    expect(afterHoriz.root.type).toBe("split");
    if (afterHoriz.root.type !== "split") {
      throw new Error("Expected split root");
    }
    const hSplitId = afterHoriz.root.id;
    const secondLeafId = afterHoriz.focusedLeafId;
    expect(collectLeaves(afterHoriz.root)).toHaveLength(2);
    expect(findLeafByPanelKind(afterHoriz.root, "evidence")?.id).toBe(
      secondLeafId,
    );

    const readerTab: PanelTabItem = {
      key: "tab-reader",
      kind: "reader",
      title: "Reader",
      closable: true,
    };
    const afterVert = splitLeaf(
      afterHoriz,
      secondLeafId,
      "vertical",
      readerTab,
    );
    const thirdLeafId = afterVert.focusedLeafId;
    expect(collectLeaves(afterVert.root)).toHaveLength(3);

    // Nearest horizontal split is the outer split; nearest vertical split is the inner split.
    expect(
      findNearestSplitIdForLeaf(afterVert.root, thirdLeafId, "horizontal"),
    ).toBe(hSplitId);
    const vSplitId = findNearestSplitIdForLeaf(
      afterVert.root,
      thirdLeafId,
      "vertical",
    );
    expect(vSplitId).not.toBeNull();
    expect(vSplitId).not.toBe(hSplitId);

    const resized = resizeSplitRatio(afterVert, hSplitId, 0.95);
    if (resized.root.type !== "split") {
      throw new Error("Expected split root");
    }
    expect(resized.root.ratio).toBe(LAYOUT_MAX_RATIO);
  });

  test("3. docks tabs across all 5 zones, swaps/moves tabs across leaves, and collapses cleanly on close", () => {
    let state = createDefaultWorkspaceLayout();
    const noteB: PanelTabItem = {
      key: "note-b",
      kind: "notes",
      title: "note-b.md",
      notePath: "/vault/note-b.md",
      closable: true,
    };

    // Center dock adds a tab inside leaf-1 and activates it.
    state = dockTabIntoLeaf(state, "leaf-1", noteB, "center");
    expect(findLeafById(state.root, "leaf-1")?.tabs).toHaveLength(2);
    expect(findLeafById(state.root, "leaf-1")?.activeTabKey).toBe("note-b");

    // Left / right / top / bottom docks create splits cleanly.
    const readerTab: PanelTabItem = {
      key: "tab-reader",
      kind: "reader",
      title: "Reader",
      closable: true,
    };
    state = dockTabIntoLeaf(state, "leaf-1", readerTab, "left");
    expect(collectLeaves(state.root)).toHaveLength(2);
    const leftLeafId = state.focusedLeafId;

    // Move noteB from leaf-1 into leftLeaf bottom zone (detaches from leaf-1).
    state = dockTabIntoLeaf(state, leftLeafId, noteB, "bottom", "leaf-1");
    expect(findLeafById(state.root, "leaf-1")?.tabs).toHaveLength(1);
    expect(collectLeaves(state.root)).toHaveLength(3);

    // Symmetric 1-to-1 swap between two single-tab leaves preserves tree shape.
    const bottomLeafId = state.focusedLeafId;
    state = moveOrSwapTabAcrossLeaves(state, "leaf-1", bottomLeafId);
    expect(findLeafById(state.root, bottomLeafId)?.tabs[0]?.key).toBe(
      "tab-notes",
    );
    expect(findLeafById(state.root, "leaf-1")?.tabs[0]?.key).toBe("note-b");

    // Focus tab and close leaves down to 1; final leaf cannot be destroyed.
    state = focusTabInLeaf(state, leftLeafId, "tab-reader");
    expect(state.focusedLeafId).toBe(leftLeafId);

    state = closeTabOrLeaf(state, leftLeafId);
    expect(collectLeaves(state.root)).toHaveLength(2);
    state = closeTabOrLeaf(state, bottomLeafId);
    expect(collectLeaves(state.root)).toHaveLength(1);
    const survivingId = collectLeaves(state.root)[0]!.id;
    const afterFinalClose = closeTabOrLeaf(state, survivingId);
    expect(collectLeaves(afterFinalClose.root)).toHaveLength(1);

    // ensurePanelVisible focuses existing kind or inserts into focused leaf.
    const ensured = ensurePanelVisible(afterFinalClose, "agents");
    expect(findLeafByPanelKind(ensured.root, "agents")).not.toBeNull();
  });

  test("4. DragHistory enforces DRAG_HISTORY_LIMIT = 32 cap and supports deterministic undo/redo", () => {
    expect(DRAG_HISTORY_LIMIT).toBe(32);
    let current = createDefaultWorkspaceLayout();
    let history = createDragHistory(current);

    for (let i = 0; i < 40; i += 1) {
      current = {
        ...current,
        sidebarRatio: clampSplitRatio(0.15 + (i % 10) * 0.01, 0.12, 0.4),
        nextNodeSeq: current.nextNodeSeq + 1,
      };
      history = pushLayoutSnapshot(history, current);
    }

    expect(history.past).toHaveLength(DRAG_HISTORY_LIMIT);
    expect(history.future).toHaveLength(0);

    const beforeUndoSeq = history.present.nextNodeSeq;
    const afterUndo = undoLayoutSnapshot(history);
    expect(afterUndo.present.nextNodeSeq).toBe(beforeUndoSeq - 1);
    expect(afterUndo.future).toHaveLength(1);

    const afterRedo = redoLayoutSnapshot(afterUndo);
    expect(afterRedo.present.nextNodeSeq).toBe(beforeUndoSeq);
    expect(afterRedo.future).toHaveLength(0);
  });

  test("5. handles zoom toggle, floating pop-out/bounds/dock-back, scratchpad stash/recall, and 5-zone hit testing", () => {
    let state = createDefaultWorkspaceLayout();
    state = splitLeaf(state, "leaf-1", "horizontal", {
      key: "tab-evidence",
      kind: "evidence",
      title: "QCCE Evidence",
      closable: true,
    });
    const splitLeafId = state.focusedLeafId;

    // Zoom & unzoom leaf.
    state = toggleZoomLeaf(state, splitLeafId);
    expect(state.zoomedLeafId).toBe(splitLeafId);
    state = toggleZoomLeaf(state, splitLeafId);
    expect(state.zoomedLeafId).toBeNull();

    // Pop out split leaf to floating window and update bounds with minimum clamps.
    state = popOutTabToFloating(state, splitLeafId, "tab-evidence", {
      windowId: "float-test-1",
      nativeWindowed: false,
    });
    expect(collectLeaves(state.root)).toHaveLength(1);
    expect(state.floatingPanels).toHaveLength(1);
    expect(state.floatingPanels[0]?.id).toBe("float-test-1");

    state = updateFloatingPanelBounds(state, "float-test-1", {
      x: -50,
      y: 120,
      width: 100,
      height: 80,
    });
    expect(state.floatingPanels[0]?.x).toBe(0);
    expect(state.floatingPanels[0]?.y).toBe(120);
    expect(state.floatingPanels[0]?.width).toBe(280);
    expect(state.floatingPanels[0]?.height).toBe(200);

    // Dock floating panel back into tiled workspace.
    state = dockFloatingPanelBack(state, "float-test-1", "leaf-1", "right");
    expect(state.floatingPanels).toHaveLength(0);
    expect(collectLeaves(state.root)).toHaveLength(2);

    // Scratchpad toggle, send, and recall.
    const evidenceLeafId = state.focusedLeafId;
    state = sendTabToScratchpad(state, evidenceLeafId, "tab-evidence");
    expect(state.scratchpadTabs.some((tab) => tab.key === "tab-evidence")).toBe(
      true,
    );
    state = toggleScratchpad(state, true);
    expect(state.scratchpadOpen).toBe(true);
    state = recallFromScratchpad(state, "tab-evidence", "leaf-1", "bottom");
    expect(state.scratchpadTabs.some((tab) => tab.key === "tab-evidence")).toBe(
      false,
    );
    expect(collectLeaves(state.root)).toHaveLength(2);

    // 5-zone spatial geometry hit-test.
    const rect = { left: 100, top: 200, width: 400, height: 200 };
    expect(computeDockZoneFromPoint(rect, 300, 300)).toBe("center");
    expect(computeDockZoneFromPoint(rect, 120, 300)).toBe("left");
    expect(computeDockZoneFromPoint(rect, 480, 300)).toBe("right");
    expect(computeDockZoneFromPoint(rect, 300, 210)).toBe("top");
    expect(computeDockZoneFromPoint(rect, 300, 390)).toBe("bottom");
    expect(
      computeDockZoneFromPoint({ left: 0, top: 0, width: 0, height: 0 }, 0, 0),
    ).toBe("center");
  });

  test("6. normalizes ProfileConfig.workspaceWm and renders detached ?floating=1&panel= surface via SSR", () => {
    const legacyNormalized = normalizeProfileConfig({ id: "default" });
    expect(legacyNormalized.workspaceWm).toEqual(DEFAULT_WORKSPACE_WM_CONFIG);

    const customNormalized = normalizeProfileConfig({
      id: "default",
      workspaceWm: { modKey: "Meta", enableDragToDock: false },
    });
    expect(customNormalized.workspaceWm).toEqual({
      modKey: "Meta",
      enableDragToDock: false,
    });

    expect(parseFloatingWindowQuery("")).toBeNull();
    expect(parseFloatingWindowQuery("?floating=0&panel=notes")).toBeNull();
    expect(parseFloatingWindowQuery("?floating=1&panel=unknown")).toBeNull();
    expect(
      parseFloatingWindowQuery(
        "?floating=1&windowId=kveria-float-4&panel=evidence&title=QCCE+Evidence&notePath=notes%2Fa.md",
      ),
    ).toEqual({
      windowId: "kveria-float-4",
      panel: "evidence",
      title: "QCCE Evidence",
      notePath: "notes/a.md",
    });

    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    store.getState().openQuickstartVault("$KVERIA_VAULT_PATH/quickstart");
    const workbenchHtml = renderToStaticMarkup(
      createElement<KveriaAppProps>(KveriaApp, { store }),
    );
    expect(workbenchHtml).toContain(
      'role="tablist" aria-orientation="horizontal" aria-label="Pane tabs"',
    );
    expect(workbenchHtml).toContain('role="tab" aria-selected="true"');

    const floatingHtml = renderToStaticMarkup(
      createElement<KveriaAppProps>(KveriaApp, {
        store,
        locationSearch:
          "?floating=1&windowId=kveria-float-4&panel=evidence&title=Detached+Evidence",
      }),
    );
    expect(floatingHtml).toContain(
      'data-testid="kveria-detached-floating-shell"',
    );
    expect(floatingHtml).toContain("Detached Evidence");
    expect(floatingHtml).toContain("Dock Back");
    expect(floatingHtml).toContain('data-testid="kveria-evidence-inspector"');
  });

  test("7. isolates per-tab note buffers across splits, saves the right path, and loads explicit floating notePath", async () => {
    const savedCalls: Array<{
      readonly filePath: string;
      readonly content: string;
    }> = [];
    const readCalls: string[] = [];
    const originalWindow = (globalThis as { window?: unknown }).window;

    try {
      (globalThis as { window?: unknown }).window = {
        kveria: {
          getProfile: () =>
            Promise.resolve({
              isFirstLaunch: false,
              profile: {
                schemaVersion: 1,
                id: "default",
                locale: "en",
                theme: "light",
                vimPreviewEnabled: false,
                recentVaultIds: ["vault-1"],
                providers: [],
                keymapOverrides: {},
              },
              activeVault: {
                manifest: {
                  schemaVersion: 1,
                  id: "vault-1",
                  name: "Buffer Test Vault",
                  createdAt: "2026-12-10T00:00:00.000Z",
                  relocationHint: "prompt",
                  sources: [
                    {
                      id: "src-1",
                      label: "Notes",
                      rootUri: "/vault",
                      includeGlobs: ["**/*.md"],
                      excludeGlobs: [],
                    },
                  ],
                },
                manifestPath: "/vault/vault.jsonc",
              },
              paths: { profilesDir: "/cfg/profiles" },
            }),
          scanVaultTree: () =>
            Promise.resolve({
              vaultId: "vault-1",
              nodes: [
                {
                  id: "node-a",
                  parentId: null,
                  name: "alpha.md",
                  path: "/vault/alpha.md",
                  kind: "note",
                  status: "synced",
                  sourceRefId: "src-1",
                  documentText: "# Alpha\nInitial alpha.",
                },
                {
                  id: "node-b",
                  parentId: null,
                  name: "beta.md",
                  path: "/vault/beta.md",
                  kind: "note",
                  status: "synced",
                  sourceRefId: "src-1",
                  documentText: "# Beta\nInitial beta.",
                },
              ],
            }),
          readNote: ({ filePath }: { readonly filePath: string }) => {
            readCalls.push(filePath);
            const content =
              filePath === "/vault/beta.md"
                ? "# Beta\nDisk beta content."
                : "# Alpha\nDisk alpha content.";
            return Promise.resolve({
              vaultId: "vault-1",
              filePath,
              content,
              byteSize: content.length,
              mtimeMs: 1,
            });
          },
          saveNote: ({
            filePath,
            content,
          }: {
            readonly filePath: string;
            readonly content: string;
          }) => {
            savedCalls.push({ filePath, content });
            return Promise.resolve({
              vaultId: "vault-1",
              filePath,
              byteSize: content.length,
              sha256: "abc",
              reconciled: true,
            });
          },
        },
      };

      // 1) Detached floating window with explicit notePath loads /vault/beta.md instead of first note.
      const detachedStore = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });
      await detachedStore.getState().hydrateFromBridge("/vault/beta.md");
      expect(detachedStore.getState().activeNotePath).toBe("/vault/beta.md");
      expect(detachedStore.getState().activeDocumentText).toBe(
        "# Beta\nDisk beta content.",
      );
      expect(readCalls).toContain("/vault/beta.md");

      // 2) Main workbench: open alpha in leaf-1, drop beta into right split without duplicating tabs or mutating leaf-1.
      const store = createWorkbenchStore({
        isFirstLaunch: false,
        locale: "en",
      });
      await store.getState().hydrateFromBridge();
      expect(store.getState().activeNotePath).toBe("/vault/alpha.md");

      store.getState().openExplorerNodeInLeaf("node-b", "leaf-1", "right");
      const leaves = collectLeaves(store.getState().workspaceLayout.root);
      expect(leaves).toHaveLength(2);
      expect(leaves[0]?.tabs).toHaveLength(1);
      expect(leaves[1]?.tabs).toHaveLength(1);
      expect(leaves[1]?.tabs[0]?.notePath).toBe("/vault/beta.md");

      // Edit alpha and beta independently via setNoteBufferText.
      store
        .getState()
        .setNoteBufferText("/vault/alpha.md", "# Alpha\nEdited alpha.");
      store
        .getState()
        .setNoteBufferText("/vault/beta.md", "# Beta\nEdited beta.");

      expect(store.getState().noteBuffersByPath["/vault/alpha.md"]?.text).toBe(
        "# Alpha\nEdited alpha.",
      );
      expect(store.getState().noteBuffersByPath["/vault/beta.md"]?.text).toBe(
        "# Beta\nEdited beta.",
      );

      // Save beta explicitly -> writes beta content to /vault/beta.md and keeps alpha dirty.
      const savedBeta = await store
        .getState()
        .saveNoteForPath("/vault/beta.md");
      expect(savedBeta).toBe(true);
      expect(savedCalls).toEqual([
        { filePath: "/vault/beta.md", content: "# Beta\nEdited beta." },
      ]);
      expect(store.getState().noteBuffersByPath["/vault/beta.md"]?.dirty).toBe(
        false,
      );
      expect(store.getState().noteBuffersByPath["/vault/alpha.md"]?.dirty).toBe(
        true,
      );

      // Pop out beta, dock back, and verify activeDocumentText syncs cleanly.
      const betaLeafId = leaves[1]!.id;
      await store.getState().popOutWorkspaceTab(betaLeafId);
      expect(store.getState().workspaceLayout.floatingPanels).toHaveLength(1);
      const floatId = store.getState().workspaceLayout.floatingPanels[0]!.id;
      store.getState().dockFloatingWorkspacePanelBack(floatId);
      expect(store.getState().activeNotePath).toBe("/vault/beta.md");
      expect(store.getState().activeDocumentText).toBe("# Beta\nEdited beta.");

      // Dismiss floating panel removes it without restoring to layout.
      const focusedLeaf = store.getState().workspaceLayout.focusedLeafId;
      await store.getState().popOutWorkspaceTab(focusedLeaf);
      const nextFloatId =
        store.getState().workspaceLayout.floatingPanels[0]!.id;
      store.getState().dismissFloatingWorkspacePanel(nextFloatId);
      expect(store.getState().workspaceLayout.floatingPanels).toHaveLength(0);

      // Full-page "graph" PanelKind opens, splits, and parses in floating query cleanly.
      store.getState().openGraphPanel();
      expect(store.getState().activeTabId).toBe("graph");
      expect(
        findLeafByPanelKind(store.getState().workspaceLayout.root, "graph"),
      ).not.toBeNull();
      expect(
        parseFloatingWindowQuery(
          "?floating=1&windowId=kveria-float-graph&panel=graph&title=2D+Knowledge+Graph",
        ),
      ).toEqual({
        windowId: "kveria-float-graph",
        panel: "graph",
        title: "2D Knowledge Graph",
      });
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = originalWindow;
      }
    }
  });
});
