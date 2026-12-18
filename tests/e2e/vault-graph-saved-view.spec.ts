import { expect, test, type Page } from "@playwright/test";

interface AttachedErrorTracker {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
}

function attachErrorTracker(page: Page): AttachedErrorTracker {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  return { consoleErrors, pageErrors };
}

async function installGraphSavedViewBridge(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const FILES_KEY = "__kveriaGraphSavedViewFiles";
    const PROFILE_KEY = "__kveriaGraphSavedViewProfile";
    const VAULT_KEY = "__kveriaGraphSavedViewVault";
    const externalListeners = new Set<(event: unknown) => void>();

    const manifest = {
      schemaVersion: 1,
      id: "graph-vault",
      name: "Graph Vault",
      createdAt: "2026-12-19T00:00:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      newFilePlacement: "active-folder",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "/graph-vault",
          includeGlobs: ["**/*.md", "**/*.kvcanvas"],
          excludeGlobs: ["**/.git/**"],
          access: "read-write",
        },
      ],
    };

    const defaultProfile = () => ({
      schemaVersion: 1,
      id: "default",
      locale: "en",
      theme: "light",
      vimPreviewEnabled: false,
      keymapOverrides: {},
      recentVaultIds: ["graph-vault"],
      createdAt: "2026-12-19T00:00:00.000Z",
    });

    const readFiles = (): Record<string, string> => {
      const raw = localStorage.getItem(FILES_KEY);
      if (raw === null) {
        return {};
      }
      try {
        return JSON.parse(raw) as Record<string, string>;
      } catch {
        return {};
      }
    };
    const writeFiles = (files: Record<string, string>): void => {
      localStorage.setItem(FILES_KEY, JSON.stringify(files));
    };
    const readVaultConfig = (): {
      readonly removeBeta?: boolean;
      readonly addGamma?: boolean;
    } => {
      const raw = localStorage.getItem(VAULT_KEY);
      if (raw === null) {
        return {};
      }
      try {
        return JSON.parse(raw) as {
          readonly removeBeta?: boolean;
          readonly addGamma?: boolean;
        };
      } catch {
        return {};
      }
    };
    const sha256Hex = async (text: string): Promise<string> => {
      const bytes = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
    };

    const bridge = {
      getProfile() {
        const storedRaw = localStorage.getItem(PROFILE_KEY);
        const profile =
          storedRaw !== null
            ? (JSON.parse(storedRaw) as Record<string, unknown>)
            : defaultProfile();
        return Promise.resolve({
          profile,
          activeVault: {
            manifest,
            manifestPath: "/graph-vault/graph-vault.vault.jsonc",
          },
          paths: { profilesDir: "/mock-config/profiles" },
          isFirstLaunch: false,
        });
      },
      updateProfile(request: Record<string, unknown>) {
        const storedRaw = localStorage.getItem(PROFILE_KEY);
        const previous =
          storedRaw !== null
            ? (JSON.parse(storedRaw) as Record<string, unknown>)
            : defaultProfile();
        const next = { ...previous, ...request };
        localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
        return Promise.resolve({ profile: next });
      },
      scanVaultTree() {
        const config = readVaultConfig();
        const files = readFiles();
        const notes = [
          {
            id: "note-alpha",
            parentId: "folder-graph",
            name: "alpha.md",
            path: "/graph-vault/alpha.md",
            kind: "note",
            status: "synced",
            sourceRefId: "notes",
            documentText: "Links to [[beta]] and #kvcs.",
          },
          ...(config.removeBeta === true
            ? []
            : [
                {
                  id: "note-beta",
                  parentId: "folder-graph",
                  name: "beta.md",
                  path: "/graph-vault/beta.md",
                  kind: "note",
                  status: "synced",
                  sourceRefId: "notes",
                  documentText: "Plain note.",
                },
              ]),
          ...(config.addGamma === true
            ? [
                {
                  id: "note-gamma",
                  parentId: "folder-graph",
                  name: "gamma.md",
                  path: "/graph-vault/gamma.md",
                  kind: "note",
                  status: "synced",
                  sourceRefId: "notes",
                  documentText: "Gamma note.",
                },
              ]
            : []),
        ];
        const canvasNodes = Object.keys(files)
          .sort((a, b) => a.localeCompare(b))
          .map((filePath) => {
            const name = filePath.split("/").pop() ?? filePath;
            return {
              id: `node:notes:${name}`,
              parentId: "folder-graph",
              name,
              path: filePath,
              kind: "canvas",
              status: "synced",
              sourceRefId: "notes",
              access: "read-write",
            };
          });
        return Promise.resolve({
          vaultId: "graph-vault",
          nodes: [
            {
              id: "folder-graph",
              parentId: null,
              name: "Graph Vault",
              path: "/graph-vault",
              kind: "folder",
              status: "synced",
              sourceRefId: "notes",
              access: "read-write",
              expanded: true,
              children: [...notes, ...canvasNodes],
            },
          ],
        });
      },
      createCanvas(request: {
        readonly fileName: string;
        readonly parentDir?: string;
        readonly content?: string;
        readonly autoRenameOnCollision?: boolean;
      }) {
        const files = readFiles();
        const dir = request.parentDir ?? "/graph-vault";
        const baseName = request.fileName.toLowerCase().endsWith(".kvcanvas")
          ? request.fileName
          : `${request.fileName}.kvcanvas`;
        let finalName = baseName;
        let seq = 1;
        while (
          request.autoRenameOnCollision !== false &&
          Object.prototype.hasOwnProperty.call(files, `${dir}/${finalName}`)
        ) {
          finalName = baseName.replace(/\.kvcanvas$/, ` ${seq}.kvcanvas`);
          seq += 1;
        }
        const filePath = `${dir}/${finalName}`;
        files[filePath] = request.content ?? "{}";
        writeFiles(files);
        return Promise.resolve({
          vaultId: "graph-vault",
          filePath,
          sourceRefId: "notes",
          relativePath: finalName,
        });
      },
      async readCanvas(request: { readonly filePath: string }) {
        const files = readFiles();
        const content = files[request.filePath];
        if (content === undefined) {
          const error = new Error(
            `Canvas missing: ${request.filePath}`,
          ) as Error & {
            code: string;
          };
          error.code = "FILE_NOT_FOUND";
          throw error;
        }
        return {
          vaultId: "graph-vault",
          filePath: request.filePath,
          content,
          byteSize: new TextEncoder().encode(content).length,
          mtimeMs: Date.now(),
          sha256: await sha256Hex(content),
          readOnly: false,
          sourceRefId: "notes",
        };
      },
      async saveCanvas(request: {
        readonly filePath: string;
        readonly content: string;
        readonly expectedSha256?: string;
      }) {
        const files = readFiles();
        const existing = files[request.filePath];
        if (request.expectedSha256 !== undefined) {
          if (existing === undefined) {
            return {
              ok: false,
              conflict: true,
              code: "SAVE_CONFLICT",
              reason: "file_missing",
              vaultId: "graph-vault",
              filePath: request.filePath,
              currentSha256: null,
              diskExists: false,
              reconciled: false,
            };
          }
          const currentSha = await sha256Hex(existing);
          if (currentSha !== request.expectedSha256) {
            return {
              ok: false,
              conflict: true,
              code: "SAVE_CONFLICT",
              reason: "hash_mismatch",
              vaultId: "graph-vault",
              filePath: request.filePath,
              currentSha256: currentSha,
              diskExists: true,
              reconciled: false,
            };
          }
        }
        files[request.filePath] = request.content;
        writeFiles(files);
        return {
          ok: true,
          conflict: false,
          vaultId: "graph-vault",
          filePath: request.filePath,
          byteSize: new TextEncoder().encode(request.content).length,
          sha256: await sha256Hex(request.content),
          reconciled: true,
        };
      },
      onVaultExternalChange(listener: (event: unknown) => void) {
        externalListeners.add(listener);
        return () => externalListeners.delete(listener);
      },
      onPtyData() {
        return () => undefined;
      },
      onPtyExit() {
        return () => undefined;
      },
      onAgentEvent() {
        return () => undefined;
      },
      onPanelDockedBack() {
        return () => undefined;
      },
      onWindowMaximizeChanged() {
        return () => undefined;
      },
      onVaultWatcherStatus() {
        return () => undefined;
      },
    };

    const host = window as unknown as {
      kveria?: typeof bridge;
      __kveriaGraphSavedViewSetVault?: (
        config: Record<string, unknown>,
      ) => void;
    };
    host.kveria = bridge;
    host.__kveriaGraphSavedViewSetVault = (config) => {
      localStorage.setItem(VAULT_KEY, JSON.stringify(config));
    };
  });
}

async function waitForGraphSettled(
  page: Page,
  graphPanel: ReturnType<Page["getByTestId"]>,
): Promise<void> {
  const canvas = graphPanel.getByTestId("kveria-vault-graph-canvas");
  await expect(canvas).toBeVisible();
  const surfaceId = await canvas.getAttribute("data-kveria-graph-surface-id");
  if (surfaceId === null || surfaceId.length === 0) {
    throw new Error("Expected graph surface id.");
  }
  await page.waitForFunction(
    (id) => {
      const registry = (
        window as unknown as {
          readonly __kveriaVaultGraphTestRegistry?: {
            readonly get?: (key: string) =>
              | {
                  readonly getSnapshot?: () => {
                    readonly runtime?: { readonly layoutActive?: boolean };
                  };
                }
              | undefined;
          };
        }
      ).__kveriaVaultGraphTestRegistry;
      const snapshot = registry?.get?.(id)?.getSnapshot?.();
      return snapshot !== undefined && snapshot.runtime?.layoutActive === false;
    },
    surfaceId,
    { timeout: 10_000 },
  );
}

interface CanvasRuntimeInfo {
  readonly surfaceId: string;
  readonly documentId: string;
  readonly nodes: readonly {
    readonly id: string;
    readonly type: string;
    readonly data: Record<string, unknown>;
    readonly position: { readonly x: number; readonly y: number };
  }[];
}

async function waitForCanvasReady(
  page: Page,
  expectedTitle?: string,
): Promise<CanvasRuntimeInfo> {
  const panel = page.getByTestId("kveria-canvas-panel");
  await expect(panel).toBeVisible();
  await expect
    .poll(async () => {
      const info = await readCanvasRuntimeInfo(page);
      return info?.nodes.length ?? 0;
    })
    .toBeGreaterThan(0);
  if (expectedTitle !== undefined) {
    await expect
      .poll(async () => {
        const info = await readCanvasRuntimeInfo(page);
        return info?.nodes.some(
          (node) =>
            typeof node.data.title === "string" &&
            node.data.title.includes(expectedTitle),
        );
      })
      .toBe(true);
  }
  const info = await readCanvasRuntimeInfo(page);
  if (info === null) {
    throw new Error("Expected canvas runtime info.");
  }
  return info;
}

async function readCanvasRuntimeInfo(
  page: Page,
): Promise<CanvasRuntimeInfo | null> {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="kveria-canvas-panel"]');
    const surfaceId = panel?.getAttribute("data-canvas-surface-id") ?? null;
    if (surfaceId === null) {
      return null;
    }
    const registry = (
      window as unknown as {
        readonly __kveriaCanvasPanelTestRegistry?: {
          readonly get?: (key: string) =>
            | {
                readonly getSnapshot?: () => {
                  readonly runtime: {
                    readonly documentId: string;
                    readonly document: {
                      readonly nodes: readonly {
                        readonly id: string;
                        readonly type: string;
                        readonly data: Record<string, unknown>;
                        readonly position: {
                          readonly x: number;
                          readonly y: number;
                        };
                      }[];
                    };
                  } | null;
                };
              }
            | undefined;
        };
      }
    ).__kveriaCanvasPanelTestRegistry;
    const snapshot = registry?.get?.(surfaceId)?.getSnapshot?.();
    const runtime = snapshot?.runtime;
    if (runtime === undefined || runtime === null) {
      return null;
    }
    return {
      surfaceId,
      documentId: runtime.documentId,
      nodes: runtime.document.nodes,
    };
  });
}

test.describe("Saved Vault Graph views as .kvcanvas E2E", () => {
  test.setTimeout(180_000);

  test("saves snapshot and linked views, distinguishes live vs saved, refreshes live with missing/stale indicators, and persists across restart", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installGraphSavedViewBridge(page);
    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Graph Vault");
    const explorer = page.getByTestId("kveria-vault-explorer");
    await expect(
      explorer.getByRole("button", { name: "alpha.md" }),
    ).toBeVisible();

    // Open live Vault Graph and verify live distinction badge.
    await page.getByTestId("kveria-ribbon-graph").click();
    const graphPanel = page.getByTestId("kveria-vault-graph-view");
    await expect(graphPanel).toBeVisible();
    await waitForGraphSettled(page, graphPanel);
    await expect(
      graphPanel.getByTestId("kveria-graph-live-badge"),
    ).toContainText("Live Vault Graph");
    await expect(
      graphPanel.getByTestId("kveria-graph-save-view"),
    ).toBeVisible();
    await expect(
      graphPanel.getByTestId("kveria-graph-node-item:note-alpha"),
    ).toHaveCount(1);
    await expect(
      graphPanel.getByTestId("kveria-graph-node-item:note-beta"),
    ).toHaveCount(1);

    // Save a snapshot via the Graph toolbar.
    await graphPanel.getByTestId("kveria-graph-save-view").click();
    const dialog = page.getByTestId("kveria-graph-save-dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByTestId("kveria-graph-save-mode-snapshot"),
    ).toBeChecked();
    await expect(dialog.getByTestId("kveria-graph-save-summary")).toContainText(
      "nodes",
    );
    await expect(
      dialog.getByTestId("kveria-graph-save-theme-note"),
    ).toContainText("Global theme and style configuration");
    await dialog.getByTestId("kveria-graph-save-name").fill("Snapshot View");
    await dialog.getByTestId("kveria-graph-save-confirm").click();
    await expect(dialog).not.toBeVisible();

    const snapshotCanvas = await waitForCanvasReady(page, "alpha.md");
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-mode"),
    ).toContainText("Snapshot");
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-badge"),
    ).toContainText("Saved Canvas View");
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-refresh"),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-stale-summary"),
    ).toHaveCount(0);
    expect(
      snapshotCanvas.nodes.some(
        (node) =>
          node.data.title === "beta.md" && node.data.graphStatus === undefined,
      ),
    ).toBe(true);
    await expect(page.getByTestId("kveria-graph-live-badge")).toHaveCount(0);

    const storedSnapshotContent = await page.evaluate(() => {
      const raw = localStorage.getItem("__kveriaGraphSavedViewFiles");
      const files =
        raw !== null ? (JSON.parse(raw) as Record<string, string>) : {};
      return files["/graph-vault/Snapshot View.kvcanvas"] ?? "";
    });
    const parsedSnapshot = JSON.parse(storedSnapshotContent) as {
      readonly extensions: Record<string, Record<string, unknown>>;
    };
    expect(parsedSnapshot.extensions["kveria.vaultGraph"]?.mode).toBe(
      "snapshot",
    );
    expect(
      (parsedSnapshot.extensions["kveria.vaultGraph"]?.references as unknown[])
        .length,
    ).toBeGreaterThan(0);
    expect(storedSnapshotContent).not.toContain("graphConfig");
    expect(storedSnapshotContent).not.toContain("physics");

    // Save a linked view via the command palette action.
    await page.getByTestId("kveria-ribbon-graph").click();
    await expect(graphPanel).toBeVisible();
    await waitForGraphSettled(page, graphPanel);
    await page.getByTestId("kveria-ribbon-palette").click();
    const palette = page.getByTestId("kveria-command-palette");
    await expect(palette).toBeVisible();
    await palette.getByRole("searchbox").fill("Save Graph View as Canvas");
    await expect(palette).toContainText("Save Graph View as Canvas");
    await page.keyboard.press("Enter");
    await expect(palette).not.toBeVisible();
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("kveria-graph-save-mode-linked").check();
    await dialog.getByTestId("kveria-graph-save-name").fill("Linked View");
    await dialog.getByTestId("kveria-graph-save-confirm").click();
    await expect(dialog).not.toBeVisible();

    const linkedCanvas = await waitForCanvasReady(page, "alpha.md");
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-mode"),
    ).toContainText("Linked view");
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-description"),
    ).toContainText("Materialized live from the active Vault Graph");
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-refresh"),
    ).toBeVisible();
    expect(
      linkedCanvas.nodes.some((node) => node.data.title === "beta.md"),
    ).toBe(true);
    const linkedDiskBeforeRefresh = await page.evaluate(() => {
      const raw = localStorage.getItem("__kveriaGraphSavedViewFiles");
      const files =
        raw !== null ? (JSON.parse(raw) as Record<string, string>) : {};
      return files["/graph-vault/Linked View.kvcanvas"] ?? "";
    });

    // Change the Vault (remove beta, add gamma), refresh the linked view:
    // missing/stale indicators appear, gamma materializes live, metadata and
    // pins persist, and the disk file is not auto-written.
    await page.evaluate(() => {
      const host = window as unknown as {
        readonly __kveriaGraphSavedViewSetVault?: (
          config: Record<string, unknown>,
        ) => void;
      };
      host.__kveriaGraphSavedViewSetVault?.({
        removeBeta: true,
        addGamma: true,
      });
    });
    await page.getByTestId("kveria-canvas-saved-graphview-refresh").click();
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-stale-summary"),
    ).toBeVisible();
    const staleSummary = page.getByTestId(
      "kveria-canvas-saved-graphview-stale-summary",
    );
    await expect(staleSummary).toContainText("missing");
    await expect(staleSummary).toContainText("stale");
    await expect(
      page.locator('[data-testid="kveria-canvas-saved-graphview-banner"]'),
    ).toHaveAttribute("data-saved-graph-view-status-count", /\d+/);
    const refreshedInfo = await waitForCanvasReady(page, "gamma.md");
    const missingBetaNode = refreshedInfo.nodes.find(
      (node) =>
        node.data.title === "beta.md" && node.data.graphStatus === "missing",
    );
    expect(missingBetaNode).toBeDefined();
    expect(
      refreshedInfo.nodes.some(
        (node) =>
          node.data.title === "gamma.md" && node.data.graphStatus === undefined,
      ),
    ).toBe(true);
    const linkedAfterRefreshContent = await page.evaluate(() => {
      const raw = localStorage.getItem("__kveriaGraphSavedViewFiles");
      const files =
        raw !== null ? (JSON.parse(raw) as Record<string, string>) : {};
      return files["/graph-vault/Linked View.kvcanvas"] ?? "";
    });
    expect(linkedAfterRefreshContent).toBe(linkedDiskBeforeRefresh);
    const linkedMetaAfterRefresh = JSON.parse(linkedAfterRefreshContent) as {
      readonly extensions: Record<string, Record<string, unknown>>;
    };
    expect(linkedMetaAfterRefresh.extensions["kveria.vaultGraph"]?.mode).toBe(
      "linked",
    );
    expect(
      linkedMetaAfterRefresh.extensions["kveria.vaultGraph"]?.references,
    ).toBeDefined();

    // Restart persistence: reload from localStorage. Linked view rematerializes
    // live on open; snapshot remains an independent saved copy.
    await page.reload();
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Graph Vault");
    const reloadedExplorer = page.getByTestId("kveria-vault-explorer");
    await expect(
      reloadedExplorer.getByRole("button", { name: "Linked View.kvcanvas" }),
    ).toBeVisible();
    await expect(
      reloadedExplorer.getByRole("button", { name: "Snapshot View.kvcanvas" }),
    ).toBeVisible();

    await reloadedExplorer
      .getByRole("button", { name: "Linked View.kvcanvas" })
      .click();
    await waitForCanvasReady(page, "alpha.md");
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-mode"),
    ).toContainText("Linked view");
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-stale-summary"),
    ).toBeVisible();
    const reopenedLinked = await waitForCanvasReady(page, "gamma.md");
    expect(
      reopenedLinked.nodes.some(
        (node) =>
          node.data.title === "beta.md" && node.data.graphStatus === "missing",
      ),
    ).toBe(true);

    await reloadedExplorer
      .getByRole("button", { name: "Snapshot View.kvcanvas" })
      .click();
    const reopenedSnapshot = await waitForCanvasReady(page, "beta.md");
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-mode"),
    ).toContainText("Snapshot");
    await expect(
      page.getByTestId("kveria-canvas-saved-graphview-stale-summary"),
    ).toHaveCount(0);
    expect(
      reopenedSnapshot.nodes.some(
        (node) =>
          node.data.title === "beta.md" && node.data.graphStatus === undefined,
      ),
    ).toBe(true);
    expect(
      reopenedSnapshot.nodes.some((node) => node.data.title === "gamma.md"),
    ).toBe(false);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });
});
