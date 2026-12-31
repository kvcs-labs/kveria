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

interface CanvasSnapshot {
  readonly surfaceId: string;
  readonly runtime: {
    readonly documentId: string;
    readonly nodeCount: number;
    readonly edgeCount: number;
    readonly resourceCount?: number;
    readonly strokeCount: number;
    readonly dirty: boolean;
    readonly canUndo: boolean;
    readonly canRedo: boolean;
    readonly toolMode: string;
    readonly activeLayerId: string;
    readonly selectedStrokeIds: readonly string[];
    readonly layers: readonly {
      readonly id: string;
      readonly visible: boolean;
      readonly locked: boolean;
      readonly opacity: number;
    }[];
    readonly viewport: {
      readonly panX: number;
      readonly panY: number;
      readonly zoom: number;
      readonly width: number;
      readonly height: number;
      readonly translation: {
        readonly x: number;
        readonly y: number;
        readonly zoom: number;
      };
    };
    readonly document: {
      readonly id: string;
      readonly title?: string;
      readonly nodes: readonly {
        readonly id: string;
        readonly type: string;
        readonly position: { readonly x: number; readonly y: number };
        readonly size: { readonly width: number; readonly height: number };
        readonly data: Record<string, unknown>;
      }[];
      readonly edges: readonly {
        readonly id: string;
        readonly source: string;
        readonly target: string;
        readonly label?: string;
      }[];
      readonly strokes: readonly {
        readonly id: string;
        readonly tool: string;
        readonly points: readonly (readonly number[])[];
        readonly color: string;
        readonly layerId: string;
        readonly width?: number;
        readonly opacity?: number;
        readonly extensions?: Readonly<Record<string, unknown>>;
      }[];
      readonly extensions?: Readonly<Record<string, unknown>>;
    };
  } | null;
  readonly canvas: {
    readonly themeMode: string;
    readonly layerIds: readonly string[];
  } | null;
  readonly themeMode: string | null;
}

async function installCanvasBridge(
  page: Page,
  options: { readonly locale?: "en" | "zh-CN"; readonly theme?: string } = {},
): Promise<void> {
  await page.addInitScript((initOptions) => {
    const FILES_KEY = "__kveriaCanvasE2eFiles";
    const PROFILE_KEY = "__kveriaCanvasE2eProfile";
    const externalListeners = new Set<(event: unknown) => void>();
    const callLog: string[] = [];

    const manifest = {
      schemaVersion: 1,
      id: "canvas-vault",
      name: "Canvas Vault",
      createdAt: "2026-12-19T00:00:00.000Z",
      relocationHint: "prompt",
      defaultTargetSourceId: "notes",
      newFilePlacement: "active-folder",
      sources: [
        {
          id: "notes",
          label: "Notes",
          rootUri: "/canvas-vault",
          includeGlobs: ["**/*.md", "**/*.kvcanvas"],
          excludeGlobs: ["**/.git/**"],
          access: "read-write",
        },
      ],
    };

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
    const sha256Hex = async (text: string): Promise<string> => {
      const bytes = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
    };
    const defaultProfile = () => ({
      schemaVersion: 1,
      id: "default",
      locale: initOptions.locale ?? "en",
      theme: initOptions.theme ?? "light",
      vimPreviewEnabled: false,
      keymapOverrides: {},
      recentVaultIds: ["canvas-vault"],
      createdAt: "2026-12-19T00:00:00.000Z",
    });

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
            manifestPath: "/canvas-vault/canvas-vault.vault.jsonc",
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
        const files = readFiles();
        const children = Object.keys(files)
          .sort((a, b) => a.localeCompare(b))
          .map((filePath) => {
            const name = filePath.split("/").pop() ?? filePath;
            return {
              id: `node:notes:${name}`,
              parentId: "node:notes:root",
              name,
              path: filePath,
              kind: "canvas",
              status: "synced",
              sourceRefId: "notes",
              access: "read-write",
            };
          });
        return Promise.resolve({
          vaultId: "canvas-vault",
          nodes: [
            {
              id: "node:notes:root",
              parentId: null,
              name: "Notes",
              path: "/canvas-vault",
              kind: "folder",
              status: "synced",
              sourceRefId: "notes",
              access: "read-write",
              expanded: true,
              children,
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
        callLog.push(`create:${request.fileName}`);
        const files = readFiles();
        const dir = request.parentDir ?? "/canvas-vault";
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
        const content =
          request.content ??
          JSON.stringify({
            format: "kveria.canvas",
            schemaVersion: 2,
            id: "canvas-created",
            nodes: [],
            edges: [],
            layers: [
              {
                id: "layer-background",
                name: "Background",
                order: 0,
                visible: true,
                locked: false,
                opacity: 1,
              },
              {
                id: "layer-default",
                name: "Default",
                order: 1,
                visible: true,
                locked: false,
                opacity: 1,
              },
              {
                id: "layer-foreground",
                name: "Foreground Ink",
                order: 2,
                visible: true,
                locked: false,
                opacity: 1,
              },
            ],
            resources: [],
            strokes: [],
          });
        files[filePath] = content;
        writeFiles(files);
        return Promise.resolve({
          vaultId: "canvas-vault",
          filePath,
          sourceRefId: "notes",
          relativePath: finalName,
        });
      },
      async exportCanvas(request: {
        readonly format: string;
        readonly fileName: string;
        readonly content: string;
        readonly encoding: "utf8" | "base64";
        readonly autoRenameOnCollision?: boolean;
      }) {
        callLog.push(`export:${request.format}:${request.fileName}`);
        const files = readFiles();
        const dir = "/canvas-vault";
        const extensionByFormat: Record<string, string> = {
          kvcanvas: ".kvcanvas",
          canvas: ".canvas",
          markdown: ".md",
          mermaid: ".mmd",
          svg: ".svg",
          png: ".png",
          "animated-svg": ".svg",
          video: ".webm",
          pdf: ".pdf",
          html: ".html",
          excalidraw: ".excalidraw",
          drawio: ".drawio",
        };
        const extension = extensionByFormat[request.format] ?? "";
        const baseName = request.fileName.toLowerCase().endsWith(extension)
          ? request.fileName
          : `${request.fileName}${extension}`;
        let finalName = baseName;
        let seq = 1;
        while (
          request.autoRenameOnCollision !== false &&
          Object.prototype.hasOwnProperty.call(files, `${dir}/${finalName}`)
        ) {
          finalName = baseName.replace(/(\.[^.]+)$/, ` ${seq}$1`);
          seq += 1;
        }
        const filePath = `${dir}/${finalName}`;
        files[filePath] = request.content;
        writeFiles(files);
        return {
          vaultId: "canvas-vault",
          filePath,
          sourceRefId: "notes",
          relativePath: finalName,
          fileName: finalName,
          format: request.format,
          byteSize: new TextEncoder().encode(request.content).length,
          sha256: await sha256Hex(request.content),
          renamed: finalName !== request.fileName,
        };
      },
      async readCanvas(request: { readonly filePath: string }) {
        callLog.push(`read:${request.filePath}`);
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
          vaultId: "canvas-vault",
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
        callLog.push(`save:${request.filePath}`);
        const files = readFiles();
        const existing = files[request.filePath];
        if (request.expectedSha256 !== undefined) {
          if (existing === undefined) {
            return {
              ok: false,
              conflict: true,
              code: "SAVE_CONFLICT",
              reason: "file_missing",
              vaultId: "canvas-vault",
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
              vaultId: "canvas-vault",
              filePath: request.filePath,
              currentSha256: currentSha,
              diskExists: true,
              reconciled: false,
            };
          }
        }
        files[request.filePath] = request.content;
        writeFiles(files);
        const sha256 = await sha256Hex(request.content);
        return {
          ok: true,
          conflict: false,
          vaultId: "canvas-vault",
          filePath: request.filePath,
          byteSize: new TextEncoder().encode(request.content).length,
          sha256,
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
      __kveriaCanvasCalls?: string[];
      __kveriaCanvasSimulateExternalEdit?: (
        filePath: string,
        content: string,
      ) => void;
    };
    host.kveria = bridge;
    host.__kveriaCanvasCalls = callLog;
    host.__kveriaCanvasSimulateExternalEdit = (filePath, content) => {
      const files = readFiles();
      files[filePath] = content;
      writeFiles(files);
      const event = {
        vaultId: "canvas-vault",
        events: [
          {
            sourceRefId: "notes",
            canonicalPath: filePath,
            action: "modified",
            osFileId: null,
            firstTimestampMs: Date.now(),
            lastTimestampMs: Date.now(),
          },
        ],
        affectedSourceRefIds: ["notes"],
        timestamp: new Date().toISOString(),
      };
      for (const listener of [...externalListeners]) {
        listener(event);
      }
    };
  }, options);
}

async function getCanvasSnapshot(
  page: Page,
  surfaceId: string,
): Promise<CanvasSnapshot> {
  return page.evaluate((id) => {
    const registry = (
      window as unknown as {
        __kveriaCanvasPanelTestRegistry?: {
          get?: (
            key: string,
          ) => { getSnapshot?: () => CanvasSnapshot } | undefined;
        };
      }
    ).__kveriaCanvasPanelTestRegistry;
    const snapshot = registry?.get?.(id)?.getSnapshot?.();
    if (snapshot === undefined) {
      throw new Error(`Missing Canvas test hooks for surface ${id}`);
    }
    return snapshot;
  }, surfaceId);
}

async function waitForCanvasReady(page: Page): Promise<{
  readonly panel: ReturnType<Page["getByTestId"]>;
  readonly surfaceId: string;
}> {
  const panel = page.getByTestId("kveria-canvas-panel");
  await expect(panel).toBeVisible();
  const surfaceId = await panel.getAttribute("data-canvas-surface-id");
  if (surfaceId === null || surfaceId.length === 0) {
    throw new Error("Expected canvas panel surface id");
  }
  await expect
    .poll(
      async () =>
        (await getCanvasSnapshot(page, surfaceId)).runtime?.documentId,
    )
    .toBeTruthy();
  return { panel, surfaceId };
}

async function dragBetween(
  page: Page,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  steps = 10,
): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(
      from.x + ((to.x - from.x) * step) / steps,
      from.y + ((to.y - from.y) * step) / steps,
    );
  }
  await page.mouse.up();
}

test.describe("Hybrid Canvas Panel E2E", () => {
  test.setTimeout(180_000);

  test("creates, edits, drags, connects nodes, draws Ink tools, undoes/redoes, and persists across reload", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Canvas Vault");

    // Ribbon creates new canvas in active Vault and opens the hybrid panel.
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { panel, surfaceId } = await waitForCanvasReady(page);
    let snapshot = await getCanvasSnapshot(page, surfaceId);
    expect(snapshot.runtime?.document.nodes.length).toBe(0);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.viewport.width,
      )
      .toBeGreaterThan(400);
    await expect(page.getByTestId("kveria-canvas-vecto-surface")).toBeVisible();

    // Add two note nodes.
    await page.getByTestId("kveria-canvas-add-note").click();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.nodeCount,
      )
      .toBe(1);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    const node1 = snapshot.runtime!.document.nodes[0]!;
    const text1 = panel.getByTestId(`kveria-canvas-node-text-${node1.id}`);
    await text1.fill("First Canvas Note");
    await text1.blur();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.document.nodes[0]
            ?.data.text,
      )
      .toBe("First Canvas Note");

    await page.getByTestId("kveria-canvas-add-note").click();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.nodeCount,
      )
      .toBe(2);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    const node2 = snapshot.runtime!.document.nodes[1]!;

    // Drag node1 via drag grip and verify undo/redo single history step.
    const beforeDragNode = snapshot.runtime!.document.nodes.find(
      (node) => node.id === node1.id,
    )!;
    const grip1 = panel.getByTestId(`kveria-canvas-node-drag-${node1.id}`);
    const gripBox = await grip1.boundingBox();
    if (gripBox === null) {
      throw new Error("Expected node drag grip box");
    }
    await dragBetween(
      page,
      { x: gripBox.x + gripBox.width / 2, y: gripBox.y + gripBox.height / 2 },
      {
        x: gripBox.x + gripBox.width / 2 + 64,
        y: gripBox.y + gripBox.height / 2 + 36,
      },
    );
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        const node = current.runtime?.document.nodes.find(
          (n) => n.id === node1.id,
        );
        return node?.position.x ?? 0;
      })
      .toBeGreaterThan(beforeDragNode.position.x + 40);
    const afterDrag = await getCanvasSnapshot(page, surfaceId);
    const draggedX = afterDrag.runtime!.document.nodes.find(
      (n) => n.id === node1.id,
    )!.position.x;
    await page.getByTestId("kveria-canvas-undo").click();
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        return current.runtime!.document.nodes.find((n) => n.id === node1.id)!
          .position.x;
      })
      .toBe(beforeDragNode.position.x);
    await page.getByTestId("kveria-canvas-redo").click();
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        return current.runtime!.document.nodes.find((n) => n.id === node1.id)!
          .position.x;
      })
      .toBe(draggedX);

    // Connect node1 -> node2 via React Flow handles.
    const sourceHandle = page.locator(
      `.react-flow__node[data-id="${node1.id}"] .react-flow__handle.source`,
    );
    const targetHandle = page.locator(
      `.react-flow__node[data-id="${node2.id}"] .react-flow__handle.target`,
    );
    const sourceBox = await sourceHandle.boundingBox();
    const targetBox = await targetHandle.boundingBox();
    if (sourceBox === null || targetBox === null) {
      throw new Error("Expected node connection handle boxes");
    }
    await dragBetween(
      page,
      {
        x: sourceBox.x + sourceBox.width / 2,
        y: sourceBox.y + sourceBox.height / 2,
      },
      {
        x: targetBox.x + targetBox.width / 2,
        y: targetBox.y + targetBox.height / 2,
      },
      12,
    );
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.edgeCount,
      )
      .toBe(1);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    expect(snapshot.runtime!.document.edges[0]?.source).toBe(node1.id);
    expect(snapshot.runtime!.document.edges[0]?.target).toBe(node2.id);
    // Ink Pen: draw in blank lower area and verify world conversion accuracy.
    const hostBox = await page
      .getByTestId("kveria-canvas-surface-host")
      .boundingBox();
    if (hostBox === null) {
      throw new Error("Expected canvas host bounding box");
    }
    const drawY = hostBox.y + hostBox.height - 110;
    const drawStart = { x: hostBox.x + 70, y: drawY };
    const drawEnd = { x: hostBox.x + 250, y: drawY + 20 };
    await page.getByTestId("kveria-canvas-tool-pen").click();
    await expect(page.getByTestId("kveria-canvas-ink-capture")).toBeVisible();
    snapshot = await getCanvasSnapshot(page, surfaceId);
    const viewportBeforePen = snapshot.runtime!.viewport;
    const expectedWorldStart = {
      x:
        (drawStart.x - hostBox.x - viewportBeforePen.translation.x) /
        viewportBeforePen.translation.zoom,
      y:
        (drawStart.y - hostBox.y - viewportBeforePen.translation.y) /
        viewportBeforePen.translation.zoom,
    };
    await page.mouse.move(drawStart.x, drawStart.y);
    await page.mouse.down();
    for (let step = 1; step <= 12; step += 1) {
      await page.mouse.move(
        drawStart.x + ((drawEnd.x - drawStart.x) * step) / 12,
        drawStart.y + ((drawEnd.y - drawStart.y) * step) / 12,
      );
    }
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    const penStroke = snapshot.runtime!.document.strokes[0]!;
    expect(penStroke.tool).toBe("pen");
    expect(penStroke.points.length).toBeGreaterThan(1);
    expect(
      Math.abs((penStroke.points[0]?.[0] ?? 0) - expectedWorldStart.x),
    ).toBeLessThan(2);
    expect(
      Math.abs((penStroke.points[0]?.[1] ?? 0) - expectedWorldStart.y),
    ).toBeLessThan(2);
    expect(penStroke.points[0]?.length).toBe(2);

    // Highlighter stroke via keyboard shortcut Y.
    await page.keyboard.press("y");
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.toolMode,
      )
      .toBe("highlighter");
    await page.mouse.move(hostBox.x + 80, drawY + 40);
    await page.mouse.down();
    await page.mouse.move(hostBox.x + 300, drawY + 40, { steps: 10 });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(2);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    expect(snapshot.runtime!.document.strokes[1]?.tool).toBe("highlighter");

    // Zoom and pan preserve Ink world coordinates for new strokes.
    await page.keyboard.press("Escape");
    await page.getByTestId("kveria-canvas-tool-pan").click();
    const beforePan = (await getCanvasSnapshot(page, surfaceId)).runtime!
      .viewport;
    await dragBetween(
      page,
      { x: hostBox.x + 400, y: hostBox.y + hostBox.height - 60 },
      { x: hostBox.x + 450, y: hostBox.y + hostBox.height - 80 },
      6,
    );
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime!.viewport.panX,
      )
      .toBeGreaterThan(beforePan.panX + 10);
    await page.getByTestId("kveria-canvas-zoom-in").click();
    await page.getByTestId("kveria-canvas-zoom-in").click();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime!.viewport.zoom,
      )
      .toBeGreaterThan(1.2);
    expect(
      await page.getByTestId("kveria-canvas-zoom-indicator").textContent(),
    ).toMatch(/\d+%/);
    await page.keyboard.press("p");
    const viewportAfterZoom = (await getCanvasSnapshot(page, surfaceId))
      .runtime!.viewport;
    const zoomedStart = {
      x: hostBox.x + 120,
      y: hostBox.y + hostBox.height - 180,
    };
    const expectedZoomWorld = {
      x:
        (zoomedStart.x - hostBox.x - viewportAfterZoom.translation.x) /
        viewportAfterZoom.translation.zoom,
      y:
        (zoomedStart.y - hostBox.y - viewportAfterZoom.translation.y) /
        viewportAfterZoom.translation.zoom,
    };
    await page.mouse.move(zoomedStart.x, zoomedStart.y);
    await page.mouse.down();
    await page.mouse.move(zoomedStart.x + 120, zoomedStart.y + 30, {
      steps: 8,
    });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(3);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    const zoomedStroke = snapshot.runtime!.document.strokes[2]!;
    expect(
      Math.abs((zoomedStroke.points[0]?.[0] ?? 0) - expectedZoomWorld.x),
    ).toBeLessThan(2);
    expect(
      Math.abs((zoomedStroke.points[0]?.[1] ?? 0) - expectedZoomWorld.y),
    ).toBeLessThan(2);

    // Object eraser removes a stroke under the cursor.
    await page.keyboard.press("e");
    const eraserStrokePoint = zoomedStroke.points[1] ?? zoomedStroke.points[0]!;
    const eraserScreenX =
      hostBox.x +
      viewportAfterZoom.translation.x +
      (eraserStrokePoint[0] ?? 0) * viewportAfterZoom.translation.zoom;
    const eraserScreenY =
      hostBox.y +
      viewportAfterZoom.translation.y +
      (eraserStrokePoint[1] ?? 0) * viewportAfterZoom.translation.zoom;
    await page.mouse.move(eraserScreenX, eraserScreenY);
    await page.mouse.down();
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(2);

    // Draw a fresh visible pen stroke after pan/zoom, then lasso-select it.
    await page.keyboard.press("p");
    const lassoDrawStart = {
      x: hostBox.x + hostBox.width / 2 - 90,
      y: hostBox.y + hostBox.height / 2 + 90,
    };
    await page.mouse.move(lassoDrawStart.x, lassoDrawStart.y);
    await page.mouse.down();
    await page.mouse.move(lassoDrawStart.x + 140, lassoDrawStart.y + 16, {
      steps: 10,
    });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(3);
    const currentForLasso = await getCanvasSnapshot(page, surfaceId);
    const penStrokeCurrent =
      currentForLasso.runtime!.document.strokes[
        currentForLasso.runtime!.document.strokes.length - 1
      ];
    if (penStrokeCurrent === undefined) {
      throw new Error("Expected remaining pen stroke for lasso");
    }
    const lassoViewport = currentForLasso.runtime!.viewport;
    const worldToClient = (x: number, y: number) => ({
      x:
        hostBox.x +
        lassoViewport.translation.x +
        x * lassoViewport.translation.zoom,
      y:
        hostBox.y +
        lassoViewport.translation.y +
        y * lassoViewport.translation.zoom,
    });
    const firstPoint = penStrokeCurrent.points[0]!;
    const lastPoint =
      penStrokeCurrent.points[penStrokeCurrent.points.length - 1]!;
    let minX = Math.min(firstPoint[0] ?? 0, lastPoint[0] ?? 0);
    let maxX = Math.max(firstPoint[0] ?? 0, lastPoint[0] ?? 0);
    let minY = Math.min(firstPoint[1] ?? 0, lastPoint[1] ?? 0);
    let maxY = Math.max(firstPoint[1] ?? 0, lastPoint[1] ?? 0);
    for (const point of penStrokeCurrent.points) {
      minX = Math.min(minX, point[0] ?? 0);
      maxX = Math.max(maxX, point[0] ?? 0);
      minY = Math.min(minY, point[1] ?? 0);
      maxY = Math.max(maxY, point[1] ?? 0);
    }
    const lassoTopLeft = worldToClient(minX - 16, minY - 16);
    const lassoBottomRight = worldToClient(maxX + 16, maxY + 16);
    await page.keyboard.press("l");
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.toolMode,
      )
      .toBe("lasso");
    await page.mouse.move(lassoTopLeft.x, lassoTopLeft.y);
    await page.mouse.down();
    await page.mouse.move(lassoBottomRight.x, lassoTopLeft.y, { steps: 5 });
    await page.mouse.move(lassoBottomRight.x, lassoBottomRight.y, { steps: 5 });
    await page.mouse.move(lassoTopLeft.x, lassoBottomRight.y, { steps: 5 });
    await page.mouse.move(lassoTopLeft.x, lassoTopLeft.y, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.selectedStrokeIds,
      )
      .toContain(penStrokeCurrent.id);
    const beforeMovePoint = penStrokeCurrent.points[0] ?? [0, 0];
    await page.getByTestId("kveria-canvas-ink-nudge-right").click();
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        const stroke = current.runtime?.document.strokes.find(
          (item) => item.id === penStrokeCurrent.id,
        );
        return stroke?.points[0]?.[0] ?? 0;
      })
      .toBeCloseTo((beforeMovePoint[0] ?? 0) + 8, 1);
    await page.getByTestId("kveria-canvas-ink-delete").click();
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        return current.runtime!.document.strokes.some(
          (stroke) => stroke.id === penStrokeCurrent.id,
        );
      })
      .toBe(false);
    await page.getByTestId("kveria-canvas-undo").click();
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        return current.runtime!.document.strokes.some(
          (stroke) => stroke.id === penStrokeCurrent.id,
        );
      })
      .toBe(true);

    // Layer lock blocks drawing, visibility and opacity updates are persisted.
    const defaultLayerTestId = "layer-default";
    await panel
      .getByTestId(`kveria-canvas-layer-locked-${defaultLayerTestId}`)
      .check();
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        return current.runtime!.layers.find(
          (layer) => layer.id === defaultLayerTestId,
        )?.locked;
      })
      .toBe(true);
    await page.keyboard.press("p");
    const countBeforeLockedDraw = (await getCanvasSnapshot(page, surfaceId))
      .runtime!.strokeCount;
    await page.mouse.move(hostBox.x + 200, hostBox.y + hostBox.height - 240);
    await page.mouse.down();
    await page.mouse.move(hostBox.x + 260, hostBox.y + hostBox.height - 220, {
      steps: 5,
    });
    await page.mouse.up();
    await page.waitForTimeout(80);
    expect(
      (await getCanvasSnapshot(page, surfaceId)).runtime!.strokeCount,
    ).toBe(countBeforeLockedDraw);
    await panel
      .getByTestId(`kveria-canvas-layer-locked-${defaultLayerTestId}`)
      .uncheck();
    await panel
      .getByTestId(`kveria-canvas-layer-visible-${defaultLayerTestId}`)
      .uncheck();
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        return current.runtime!.layers.find(
          (layer) => layer.id === defaultLayerTestId,
        )?.visible;
      })
      .toBe(false);
    await panel
      .getByTestId(`kveria-canvas-layer-visible-${defaultLayerTestId}`)
      .check();
    await panel
      .getByTestId(`kveria-canvas-layer-opacity-${defaultLayerTestId}`)
      .fill("60");
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        return current.runtime!.layers.find(
          (layer) => layer.id === defaultLayerTestId,
        )?.opacity;
      })
      .toBeCloseTo(0.6, 1);

    // Save and reload restores persisted document without runtime state.
    await page.getByTestId("kveria-canvas-save").click();
    await expect
      .poll(
        async () => (await getCanvasSnapshot(page, surfaceId)).runtime?.dirty,
      )
      .toBe(false);
    const savedSnapshot = await getCanvasSnapshot(page, surfaceId);
    const savedCounts = {
      nodes: savedSnapshot.runtime!.document.nodes.length,
      edges: savedSnapshot.runtime!.document.edges.length,
      strokes: savedSnapshot.runtime!.document.strokes.length,
    };
    const storedRaw = await page.evaluate(() => {
      const raw = localStorage.getItem("__kveriaCanvasE2eFiles");
      return raw !== null ? (JSON.parse(raw) as Record<string, string>) : {};
    });
    const storedPaths = Object.keys(storedRaw);
    expect(storedPaths).toHaveLength(1);
    expect(storedRaw[storedPaths[0]!]).not.toContain("viewport");
    expect(storedRaw[storedPaths[0]!]).not.toContain("toolMode");

    await page.reload();
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Canvas Vault");
    const explorer = page.getByTestId("kveria-vault-explorer");
    await expect(
      explorer.getByRole("button", { name: "Untitled.kvcanvas" }),
    ).toBeVisible();
    await explorer.getByRole("button", { name: "Untitled.kvcanvas" }).click();
    const reloaded = await waitForCanvasReady(page);
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, reloaded.surfaceId);
        return {
          nodes: current.runtime?.document.nodes.length,
          edges: current.runtime?.document.edges.length,
          strokes: current.runtime?.document.strokes.length,
        };
      })
      .toEqual(savedCounts);
    const finalSnapshot = await getCanvasSnapshot(page, reloaded.surfaceId);
    expect(finalSnapshot.runtime?.document.nodes[0]?.data.text).toBe(
      "First Canvas Note",
    );

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("supports zh-CN localization, dark theme canvas layer, keyboard accessibility, and conflict reload", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "zh-CN", theme: "dark" });
    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Canvas Vault");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { panel, surfaceId } = await waitForCanvasReady(page);
    expect(
      await panel.getByTestId("kveria-canvas-tool-pen").textContent(),
    ).toContain("钢笔");
    expect(
      await panel.getByTestId("kveria-canvas-layers-panel").textContent(),
    ).toContain("图层");
    const snapshot = await getCanvasSnapshot(page, surfaceId);
    expect(snapshot.themeMode).toBe("dark");
    expect(snapshot.canvas?.themeMode).toBe("dark");
    expect(snapshot.canvas?.layerIds).toEqual(
      expect.arrayContaining(["canvas-ink", "canvas-ink-hud"]),
    );

    // Tool keyboard shortcuts and Esc return to Select.
    for (const [key, mode] of [
      ["p", "pen"],
      ["y", "highlighter"],
      ["e", "eraser"],
      ["l", "lasso"],
      ["h", "pan"],
      ["v", "select"],
    ] as const) {
      await page.keyboard.press(key);
      await expect
        .poll(
          async () =>
            (await getCanvasSnapshot(page, surfaceId)).runtime?.toolMode,
        )
        .toBe(mode);
    }
    await page.keyboard.press("p");
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.toolMode,
      )
      .toBe("pen");
    await page.keyboard.press("Escape");
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.toolMode,
      )
      .toBe("select");
    const penButton = panel.getByTestId("kveria-canvas-tool-pen");
    expect(await penButton.getAttribute("aria-label")).toContain("钢笔");
    await penButton.focus();
    await expect(penButton).toBeFocused();

    // Draw a stroke, then simulate an external disk edit to trigger conflict banner.
    await page.getByTestId("kveria-canvas-add-note").click();
    const hostBox = await page
      .getByTestId("kveria-canvas-surface-host")
      .boundingBox();
    if (hostBox === null) {
      throw new Error("Expected canvas host box");
    }
    await page.getByTestId("kveria-canvas-tool-pen").click();
    await page.mouse.move(hostBox.x + 80, hostBox.y + hostBox.height - 80);
    await page.mouse.down();
    await page.mouse.move(hostBox.x + 180, hostBox.y + hostBox.height - 60, {
      steps: 6,
    });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);
    const externalDoc = {
      format: "kveria.canvas",
      schemaVersion: 2,
      id: "external-canvas",
      title: "External Update",
      nodes: [],
      edges: [],
      layers: [
        {
          id: "layer-background",
          name: "Background",
          order: 0,
          visible: true,
          locked: false,
          opacity: 1,
        },
        {
          id: "layer-default",
          name: "Default",
          order: 1,
          visible: true,
          locked: false,
          opacity: 1,
        },
        {
          id: "layer-foreground",
          name: "Foreground Ink",
          order: 2,
          visible: true,
          locked: false,
          opacity: 1,
        },
      ],
      resources: [],
      strokes: [],
    };
    await page.evaluate((content) => {
      const host = window as unknown as {
        __kveriaCanvasSimulateExternalEdit?: (
          path: string,
          text: string,
        ) => void;
      };
      host.__kveriaCanvasSimulateExternalEdit?.(
        "/canvas-vault/Untitled.kvcanvas",
        JSON.stringify(content),
      );
    }, externalDoc);
    await expect(
      page.getByTestId("kveria-canvas-conflict-banner"),
    ).toBeVisible();
    await page.getByTestId("kveria-canvas-conflict-reload").click();
    await expect(page.getByTestId("kveria-canvas-conflict-banner")).toHaveCount(
      0,
    );
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        return current.runtime?.document.title;
      })
      .toBe("External Update");

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("exports Markdown, SVG, PNG, JSON Canvas with warnings and imports .canvas", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Canvas Vault");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { panel, surfaceId } = await waitForCanvasReady(page);

    await page.getByTestId("kveria-canvas-add-note").click();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.nodeCount,
      )
      .toBe(1);
    const snapshot = await getCanvasSnapshot(page, surfaceId);
    const noteId = snapshot.runtime!.document.nodes[0]!.id;
    const noteText = panel.getByTestId(`kveria-canvas-node-text-${noteId}`);
    await noteText.fill("Export E2E Note");
    await noteText.blur();
    await expect
      .poll(async () => {
        const current = await getCanvasSnapshot(page, surfaceId);
        return current.runtime?.document.nodes[0]?.data.text;
      })
      .toBe("Export E2E Note");

    // Draw Ink so visual snapshots and fidelity warnings cover Ink.
    const hostBox = await page
      .getByTestId("kveria-canvas-surface-host")
      .boundingBox();
    if (hostBox === null) {
      throw new Error("Expected canvas host box");
    }
    await page.getByTestId("kveria-canvas-tool-pen").click();
    await page.mouse.move(hostBox.x + 90, hostBox.y + hostBox.height - 120);
    await page.mouse.down();
    await page.mouse.move(hostBox.x + 230, hostBox.y + hostBox.height - 90, {
      steps: 8,
    });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);
    await page.keyboard.press("Escape");

    const readStoredFiles = async (): Promise<Record<string, string>> =>
      await page.evaluate(() => {
        const raw = localStorage.getItem("__kveriaCanvasE2eFiles");
        return raw !== null ? (JSON.parse(raw) as Record<string, string>) : {};
      });

    // Markdown export (whole canvas) with Ink warning preview.
    const dialog = page.getByTestId("kveria-canvas-export-dialog");
    await page.getByTestId("kveria-canvas-export").click();
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("kveria-canvas-export-format")).toHaveValue(
      "markdown",
    );
    await expect(
      page.getByTestId("kveria-canvas-export-warnings"),
    ).toContainText("Ink stroke");
    await page
      .getByTestId("kveria-canvas-export-file-name")
      .fill("e2e-markdown");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByTestId("kveria-canvas-feedback")).toContainText(
      "/canvas-vault/e2e-markdown.md",
    );
    let files = await readStoredFiles();
    const markdown = files["/canvas-vault/e2e-markdown.md"];
    expect(markdown).toBeDefined();
    expect(markdown).toContain("# Untitled");
    expect(markdown).toContain("Export E2E Note");
    expect(markdown).not.toContain("viewport");

    // SVG snapshot export with explicit dark theme and Ink outlines.
    await page.getByTestId("kveria-canvas-export").click();
    await expect(dialog).toBeVisible();
    await page.getByTestId("kveria-canvas-export-format").selectOption("svg");
    await expect(page.getByTestId("kveria-canvas-export-theme")).toBeVisible();
    await expect(page.getByTestId("kveria-canvas-export-time")).toBeVisible();
    await page.getByTestId("kveria-canvas-export-theme").selectOption("dark");
    await page.getByTestId("kveria-canvas-export-file-name").fill("e2e-vector");
    await expect(
      page.getByTestId("kveria-canvas-export-summary"),
    ).toContainText("svg");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(dialog).not.toBeVisible();
    files = await readStoredFiles();
    const svg = files["/canvas-vault/e2e-vector.svg"];
    expect(svg).toBeDefined();
    expect(svg!.startsWith("<svg")).toBe(true);
    expect(svg).toContain("Export E2E Note");
    expect(svg).toContain('data-layer="ink"');
    expect(svg).toContain('fill="#111827"');
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/\bhref\s*=/i);
    expect(svg).not.toContain("/canvas-vault/");

    // PNG snapshot export at 2x scale; verify real PNG signature and IHDR.
    await page.getByTestId("kveria-canvas-export").click();
    await expect(dialog).toBeVisible();
    await page.getByTestId("kveria-canvas-export-format").selectOption("png");
    await expect(page.getByTestId("kveria-canvas-export-scale")).toBeVisible();
    await expect(page.getByTestId("kveria-canvas-export-time")).toBeVisible();
    await page.getByTestId("kveria-canvas-export-scale").selectOption("2");
    await page.getByTestId("kveria-canvas-export-file-name").fill("e2e-raster");
    await expect(
      page.getByTestId("kveria-canvas-export-summary"),
    ).toContainText("png");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(dialog).not.toBeVisible();
    files = await readStoredFiles();
    const pngBase64 = files["/canvas-vault/e2e-raster.png"];
    expect(pngBase64).toBeDefined();
    expect(pngBase64!.startsWith("iVBORw0KGgo")).toBe(true);
    const pngBytes = Buffer.from(pngBase64!, "base64");
    expect(pngBytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(pngBytes.subarray(12, 16).toString("ascii")).toBe("IHDR");
    const pngWidth = pngBytes.readUInt32BE(16);
    const pngHeight = pngBytes.readUInt32BE(20);
    expect(pngWidth).toBeGreaterThan(100);
    expect(pngHeight).toBeGreaterThan(100);

    // JSON Canvas export shows explicit lossy warnings and preserves common data.
    await page.getByTestId("kveria-canvas-export").click();
    await expect(dialog).toBeVisible();
    await page
      .getByTestId("kveria-canvas-export-format")
      .selectOption("canvas");
    await expect(
      page.getByTestId("kveria-canvas-export-warnings"),
    ).toContainText("JSON Canvas uses a reduced schema");
    await page
      .getByTestId("kveria-canvas-export-file-name")
      .fill("e2e-json-canvas");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(dialog).not.toBeVisible();
    files = await readStoredFiles();
    const jsonCanvas = files["/canvas-vault/e2e-json-canvas.canvas"];
    expect(jsonCanvas).toBeDefined();
    const parsedCanvas = JSON.parse(jsonCanvas!) as {
      nodes: Array<Record<string, unknown>>;
      edges: Array<Record<string, unknown>>;
    };
    expect(parsedCanvas.nodes).toHaveLength(1);
    expect(parsedCanvas.nodes[0]?.type).toBe("text");
    expect(String(parsedCanvas.nodes[0]?.text)).toContain("Export E2E Note");

    // PDF snapshot export.
    await page.getByTestId("kveria-canvas-export").click();
    await expect(dialog).toBeVisible();
    await page.getByTestId("kveria-canvas-export-format").selectOption("pdf");
    await expect(page.getByTestId("kveria-canvas-export-theme")).toBeVisible();
    await expect(page.getByTestId("kveria-canvas-export-time")).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-export-warnings"),
    ).toContainText("static vector snapshot");
    await page.getByTestId("kveria-canvas-export-file-name").fill("e2e-pdf");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(dialog).not.toBeVisible();
    files = await readStoredFiles();
    const pdf = files["/canvas-vault/e2e-pdf.pdf"];
    expect(pdf).toBeDefined();
    expect(pdf!.startsWith("%PDF-1.7")).toBe(true);
    expect(pdf).toContain("/KveriaSourceFormat (.kvcanvas)");
    expect(pdf).toContain("/KveriaFidelity (snapshot)");
    expect(pdf).toContain("Export E2E Note");
    expect(pdf).not.toMatch(/<script/i);
    expect(pdf).not.toContain("/canvas-vault/");

    // Static HTML snapshot export.
    await page.getByTestId("kveria-canvas-export").click();
    await expect(dialog).toBeVisible();
    await page.getByTestId("kveria-canvas-export-format").selectOption("html");
    await expect(page.getByTestId("kveria-canvas-export-theme")).toBeVisible();
    await expect(
      page.getByTestId("kveria-canvas-export-warnings"),
    ).toContainText("static script-free snapshot");
    await page.getByTestId("kveria-canvas-export-file-name").fill("e2e-html");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(dialog).not.toBeVisible();
    files = await readStoredFiles();
    const html = files["/canvas-vault/e2e-html.html"];
    expect(html).toBeDefined();
    expect(html!.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('name="kveria:source-format" content=".kvcanvas"');
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("Export E2E Note");
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\bhref\s*=/i);
    expect(html).not.toContain("/canvas-vault/");

    // Excalidraw JSON diagram export.
    await page.getByTestId("kveria-canvas-export").click();
    await expect(dialog).toBeVisible();
    await page
      .getByTestId("kveria-canvas-export-format")
      .selectOption("excalidraw");
    await expect(
      page.getByTestId("kveria-canvas-export-warnings"),
    ).toContainText("Excalidraw uses a reduced editable schema");
    await expect(
      page.getByTestId("kveria-canvas-export-warnings"),
    ).toContainText("Ink stroke");
    await page
      .getByTestId("kveria-canvas-export-file-name")
      .fill("e2e-excalidraw");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(dialog).not.toBeVisible();
    files = await readStoredFiles();
    const excalidrawRaw = files["/canvas-vault/e2e-excalidraw.excalidraw"];
    expect(excalidrawRaw).toBeDefined();
    const excalidraw = JSON.parse(excalidrawRaw!) as {
      type: string;
      elements: unknown[];
      kveria: { sourceFormat: string; exportFormat: string };
    };
    expect(excalidraw.type).toBe("excalidraw");
    expect(excalidraw.elements.length).toBeGreaterThan(0);
    expect(excalidraw.kveria.sourceFormat).toBe(".kvcanvas");
    expect(excalidraw.kveria.exportFormat).toBe("excalidraw");
    expect(excalidrawRaw).not.toContain("/canvas-vault/");

    // Draw.io XML diagram export.
    await page.getByTestId("kveria-canvas-export").click();
    await expect(dialog).toBeVisible();
    await page
      .getByTestId("kveria-canvas-export-format")
      .selectOption("drawio");
    await expect(
      page.getByTestId("kveria-canvas-export-warnings"),
    ).toContainText("Draw.io uses a reduced editable diagram schema");
    await expect(
      page.getByTestId("kveria-canvas-export-warnings"),
    ).toContainText("Ink stroke");
    await page.getByTestId("kveria-canvas-export-file-name").fill("e2e-drawio");
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(dialog).not.toBeVisible();
    files = await readStoredFiles();
    const drawio = files["/canvas-vault/e2e-drawio.drawio"];
    expect(drawio).toBeDefined();
    expect(drawio!.startsWith("<?xml")).toBe(true);
    expect(drawio).toContain("<mxfile");
    expect(drawio).toContain('data-kveria-source-format=".kvcanvas"');
    expect(drawio).toContain("Export E2E Note");
    expect(drawio).toContain("html=0");
    expect(drawio).not.toMatch(/<script/i);
    expect(drawio).not.toContain("/canvas-vault/");

    // Selection scope export: select the note and export only that selection.
    await panel.getByTestId(`kveria-canvas-node-${noteId}`).click({
      position: { x: 12, y: 12 },
    });
    await page.getByTestId("kveria-canvas-export").click();
    await expect(dialog).toBeVisible();
    await page.getByTestId("kveria-canvas-export-scope-selection").check();
    await page
      .getByTestId("kveria-canvas-export-format")
      .selectOption("markdown");
    await page
      .getByTestId("kveria-canvas-export-file-name")
      .fill("e2e-selection");
    await expect(
      page.getByTestId("kveria-canvas-export-preview-error"),
    ).toHaveCount(0);
    await page.getByTestId("kveria-canvas-export-confirm").click();
    await expect(dialog).not.toBeVisible();
    files = await readStoredFiles();
    const selectionMarkdown = files["/canvas-vault/e2e-selection.md"];
    expect(selectionMarkdown).toContain("Export E2E Note");
    expect(selectionMarkdown).not.toContain("Ink stroke(s) omitted");

    // Import a JSON Canvas file into a new validated .kvcanvas document.
    const importPayload = JSON.stringify({
      nodes: [
        {
          id: "imported-note",
          type: "text",
          x: 20,
          y: 20,
          width: 220,
          height: 110,
          text: "Imported E2E Note",
        },
        {
          id: "imported-unknown",
          type: "future-widget",
          x: 260,
          y: 20,
          width: 160,
          height: 100,
        },
      ],
      edges: [],
    });
    await page.getByTestId("kveria-canvas-import-input").setInputFiles({
      name: "imported-source.canvas",
      mimeType: "application/json",
      buffer: Buffer.from(importPayload, "utf8"),
    });
    await expect(page.getByTestId("kveria-canvas-feedback")).toContainText(
      "Imported imported-source.kvcanvas",
    );
    await expect(
      page.getByTestId("kveria-canvas-feedback-details"),
    ).toContainText("unsupported type");
    files = await readStoredFiles();
    const importedFile = files["/canvas-vault/imported-source.kvcanvas"];
    expect(importedFile).toBeDefined();
    expect(importedFile).toContain("Imported E2E Note");
    expect(importedFile).toContain('"format": "kveria.canvas"');
    expect(importedFile).toContain("future-widget");

    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.nodeCount,
      )
      .toBeGreaterThan(0);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("supports stylus pressure, palm rejection, pen tail eraser, and temporary panning", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { surfaceId } = await waitForCanvasReady(page);

    const host = page.getByTestId("kveria-canvas-surface-host");
    const hostBox = await host.boundingBox();
    if (hostBox === null) {
      throw new Error("Expected canvas host bounding box");
    }

    const dispatchPointerGesture = async (
      targetTestId: string,
      steps: readonly {
        readonly type: "pointerdown" | "pointermove" | "pointerup";
        readonly clientX: number;
        readonly clientY: number;
        readonly pointerType: "pen" | "touch" | "mouse";
        readonly button: number;
        readonly buttons: number;
        readonly pressure: number;
        readonly pointerId: number;
      }[],
    ): Promise<void> => {
      await page.evaluate(
        ({ testId, events }) => {
          const el = document.querySelector(`[data-testid="${testId}"]`);
          if (el === null) {
            throw new Error(`Missing target ${testId}`);
          }
          for (const ev of events) {
            el.dispatchEvent(
              new PointerEvent(ev.type, {
                bubbles: true,
                cancelable: true,
                composed: true,
                pointerId: ev.pointerId,
                pointerType: ev.pointerType,
                isPrimary: true,
                clientX: ev.clientX,
                clientY: ev.clientY,
                button: ev.button,
                buttons: ev.buttons,
                pressure: ev.pressure,
              }),
            );
          }
        },
        { testId: targetTestId, events: steps },
      );
    };

    // Switch to Pen mode.
    await page.getByTestId("kveria-canvas-tool-pen").click();
    await expect(page.getByTestId("kveria-canvas-ink-capture")).toBeVisible();

    const startX = hostBox.x + 180;
    const startY = hostBox.y + 180;

    // 1. Stylus pen stroke preserves real hardware pressure.
    await dispatchPointerGesture("kveria-canvas-ink-capture", [
      {
        type: "pointerdown",
        clientX: startX,
        clientY: startY,
        pointerType: "pen",
        button: 0,
        buttons: 1,
        pressure: 0.2,
        pointerId: 11,
      },
      {
        type: "pointermove",
        clientX: startX + 60,
        clientY: startY + 12,
        pointerType: "pen",
        button: -1,
        buttons: 1,
        pressure: 0.6,
        pointerId: 11,
      },
      {
        type: "pointermove",
        clientX: startX + 120,
        clientY: startY + 24,
        pointerType: "pen",
        button: -1,
        buttons: 1,
        pressure: 0.9,
        pointerId: 11,
      },
      {
        type: "pointerup",
        clientX: startX + 120,
        clientY: startY + 24,
        pointerType: "pen",
        button: 0,
        buttons: 0,
        pressure: 0,
        pointerId: 11,
      },
    ]);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);
    let snapshot = await getCanvasSnapshot(page, surfaceId);
    const firstStroke = snapshot.runtime!.document.strokes[0]!;
    expect(firstStroke.points[0]?.[2]).toBeCloseTo(0.2, 2);
    expect(firstStroke.points[1]?.[2]).toBeCloseTo(0.6, 2);
    expect(firstStroke.points[2]?.[2]).toBeCloseTo(0.9, 2);

    // 2. Palm rejection: Pen only ignores touch/mouse and accepts pen.
    await page.getByTestId("kveria-canvas-pen-only").click();
    await expect(host).toHaveAttribute("data-pen-only", "true");
    await dispatchPointerGesture("kveria-canvas-ink-capture", [
      {
        type: "pointerdown",
        clientX: startX,
        clientY: startY + 60,
        pointerType: "touch",
        button: 0,
        buttons: 1,
        pressure: 0.5,
        pointerId: 12,
      },
      {
        type: "pointermove",
        clientX: startX + 80,
        clientY: startY + 60,
        pointerType: "touch",
        button: -1,
        buttons: 1,
        pressure: 0.5,
        pointerId: 12,
      },
      {
        type: "pointerup",
        clientX: startX + 80,
        clientY: startY + 60,
        pointerType: "touch",
        button: 0,
        buttons: 0,
        pressure: 0,
        pointerId: 12,
      },
    ]);
    await dispatchPointerGesture("kveria-canvas-ink-capture", [
      {
        type: "pointerdown",
        clientX: startX,
        clientY: startY + 90,
        pointerType: "mouse",
        button: 0,
        buttons: 1,
        pressure: 0.5,
        pointerId: 13,
      },
      {
        type: "pointermove",
        clientX: startX + 80,
        clientY: startY + 90,
        pointerType: "mouse",
        button: -1,
        buttons: 1,
        pressure: 0.5,
        pointerId: 13,
      },
      {
        type: "pointerup",
        clientX: startX + 80,
        clientY: startY + 90,
        pointerType: "mouse",
        button: 0,
        buttons: 0,
        pressure: 0,
        pointerId: 13,
      },
    ]);
    expect(
      (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
    ).toBe(1);

    // Draw a second pen stroke while Pen only is active.
    const secondY = startY + 120;
    await dispatchPointerGesture("kveria-canvas-ink-capture", [
      {
        type: "pointerdown",
        clientX: startX,
        clientY: secondY,
        pointerType: "pen",
        button: 0,
        buttons: 1,
        pressure: 0.5,
        pointerId: 14,
      },
      {
        type: "pointermove",
        clientX: startX + 100,
        clientY: secondY,
        pointerType: "pen",
        button: -1,
        buttons: 1,
        pressure: 0.7,
        pointerId: 14,
      },
      {
        type: "pointerup",
        clientX: startX + 100,
        clientY: secondY,
        pointerType: "pen",
        button: 0,
        buttons: 0,
        pressure: 0,
        pointerId: 14,
      },
    ]);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(2);

    // 3a. Pen tail eraser erases stroke in Pen mode without switching tools.
    await dispatchPointerGesture("kveria-canvas-ink-capture", [
      {
        type: "pointerdown",
        clientX: startX + 50,
        clientY: startY + 10,
        pointerType: "pen",
        button: 5,
        buttons: 32,
        pressure: 0.6,
        pointerId: 15,
      },
      {
        type: "pointerup",
        clientX: startX + 50,
        clientY: startY + 10,
        pointerType: "pen",
        button: 5,
        buttons: 0,
        pressure: 0,
        pointerId: 15,
      },
    ]);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);

    // 4. Space-hold temporary pan & stylus barrel pan in Pen mode.
    await host.focus();
    const beforeSpacePan = (await getCanvasSnapshot(page, surfaceId)).runtime!
      .viewport;
    await page.keyboard.down("Space");
    await expect(host).toHaveAttribute("data-space-pan", "true");
    await dispatchPointerGesture("kveria-canvas-ink-capture", [
      {
        type: "pointerdown",
        clientX: startX + 200,
        clientY: startY + 200,
        pointerType: "mouse",
        button: 0,
        buttons: 1,
        pressure: 0.5,
        pointerId: 16,
      },
      {
        type: "pointermove",
        clientX: startX + 280,
        clientY: startY + 240,
        pointerType: "mouse",
        button: -1,
        buttons: 1,
        pressure: 0.5,
        pointerId: 16,
      },
      {
        type: "pointerup",
        clientX: startX + 280,
        clientY: startY + 240,
        pointerType: "mouse",
        button: 0,
        buttons: 0,
        pressure: 0,
        pointerId: 16,
      },
    ]);
    await page.keyboard.up("Space");
    await expect(host).toHaveAttribute("data-space-pan", "false");
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime!.viewport.panX,
      )
      .toBeCloseTo(beforeSpacePan.panX + 80, 1);
    expect(
      (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
    ).toBe(1);

    // Pen secondary barrel button pans in Pen mode without creating a stroke.
    const beforeBarrelPan = (await getCanvasSnapshot(page, surfaceId)).runtime!
      .viewport;
    await dispatchPointerGesture("kveria-canvas-ink-capture", [
      {
        type: "pointerdown",
        clientX: startX + 200,
        clientY: startY + 200,
        pointerType: "pen",
        button: 2,
        buttons: 2,
        pressure: 0,
        pointerId: 17,
      },
      {
        type: "pointermove",
        clientX: startX + 140,
        clientY: startY + 170,
        pointerType: "pen",
        button: -1,
        buttons: 2,
        pressure: 0,
        pointerId: 17,
      },
      {
        type: "pointerup",
        clientX: startX + 140,
        clientY: startY + 170,
        pointerType: "pen",
        button: 2,
        buttons: 0,
        pressure: 0,
        pointerId: 17,
      },
    ]);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime!.viewport.panX,
      )
      .toBeCloseTo(beforeBarrelPan.panX - 60, 1);
    expect(
      (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
    ).toBe(1);

    // 3b. Pen tail eraser also erases in Select mode.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("kveria-canvas-ink-capture")).toHaveCount(0);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    const remainingStroke = snapshot.runtime!.document.strokes[0]!;
    const vp = snapshot.runtime!.viewport;
    const midPoint = remainingStroke.points[0]!;
    const eraseX =
      hostBox.x + vp.translation.x + midPoint[0]! * vp.translation.zoom;
    const eraseY =
      hostBox.y + vp.translation.y + midPoint[1]! * vp.translation.zoom;
    await dispatchPointerGesture("kveria-canvas-surface-host", [
      {
        type: "pointerdown",
        clientX: eraseX,
        clientY: eraseY,
        pointerType: "pen",
        button: 5,
        buttons: 32,
        pressure: 0.6,
        pointerId: 18,
      },
      {
        type: "pointerup",
        clientX: eraseX,
        clientY: eraseY,
        pointerType: "pen",
        button: 5,
        buttons: 0,
        pressure: 0,
        pointerId: 18,
      },
    ]);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(0);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("configures pen and highlighter presets via the inline brush toolbar", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { surfaceId } = await waitForCanvasReady(page);

    await expect(page.getByTestId("kveria-canvas-brush-bar")).toHaveCount(0);

    // Activate Pen tool and configure swatch, width, opacity, and stabilizer.
    await page.getByTestId("kveria-canvas-tool-pen").click();
    const brushBar = page.getByTestId("kveria-canvas-brush-bar");
    await expect(brushBar).toBeVisible();
    await expect(brushBar).toHaveAttribute("data-brush-tool", "pen");

    await page.getByTestId("kveria-canvas-brush-swatch-crimson").click();
    await page.getByTestId("kveria-canvas-brush-width-8").click();
    await page.getByTestId("kveria-canvas-brush-opacity-slider").fill("0.75");
    await page
      .getByTestId("kveria-canvas-brush-streamline-slider")
      .fill("0.85");
    await page.getByTestId("kveria-canvas-brush-smoothing-slider").fill("0.7");
    await page.getByTestId("kveria-canvas-brush-thinning-slider").fill("0.3");

    const host = page.getByTestId("kveria-canvas-surface-host");
    const hostBox = await host.boundingBox();
    if (hostBox === null) {
      throw new Error("Expected canvas host bounding box");
    }

    const drawStroke = async (offsetY: number): Promise<void> => {
      const startX = hostBox.x + 160;
      const startY = hostBox.y + 160 + offsetY;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX + 120, startY + 20, { steps: 6 });
      await page.mouse.up();
    };

    await drawStroke(0);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);
    let snapshot = await getCanvasSnapshot(page, surfaceId);
    const penStroke = snapshot.runtime!.document.strokes[0]!;
    expect(penStroke.color).toBe("#dc2626");
    expect(penStroke.width).toBe(8);
    expect(penStroke.opacity).toBeCloseTo(0.75, 2);
    const penExt = penStroke.extensions?.["kveria.brush"] as
      Record<string, unknown> | undefined;
    expect(penExt?.streamline).toBeCloseTo(0.85, 2);
    expect(penExt?.smoothing).toBeCloseTo(0.7, 2);
    expect(penExt?.thinning).toBeCloseTo(0.3, 2);

    // Highlighter maintains independent swatch settings.
    await page.getByTestId("kveria-canvas-tool-highlighter").click();
    await expect(brushBar).toHaveAttribute("data-brush-tool", "highlighter");
    await page.getByTestId("kveria-canvas-brush-swatch-yellow").click();
    await drawStroke(40);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(2);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    const highlighterStroke = snapshot.runtime!.document.strokes[1]!;
    expect(highlighterStroke.tool).toBe("highlighter");
    expect(highlighterStroke.color).toBe("#facc15");

    // Switching back to Pen preserves previous Pen settings; custom hex works.
    await page.getByTestId("kveria-canvas-tool-pen").click();
    await expect(
      page.getByTestId("kveria-canvas-brush-width-8"),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("kveria-canvas-brush-color-input").fill("#123456");
    await drawStroke(80);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(3);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    const customStroke = snapshot.runtime!.document.strokes[2]!;
    expect(customStroke.color).toBe("#123456");
    expect(customStroke.width).toBe(8);

    // Reset restores Pen defaults.
    await page.getByTestId("kveria-canvas-brush-reset").click();
    await drawStroke(120);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(4);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    const resetStroke = snapshot.runtime!.document.strokes[3]!;
    expect(resetStroke.width).toBe(2);
    expect(resetStroke.opacity).toBe(1);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("splits pressure strokes with split eraser mode, undoes atomically, and shares mode with pen tail eraser", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { surfaceId } = await waitForCanvasReady(page);

    const host = page.getByTestId("kveria-canvas-surface-host");
    const hostBox = await host.boundingBox();
    if (hostBox === null) {
      throw new Error("Expected canvas host bounding box");
    }

    const dispatchPointerGesture = async (
      targetTestId: string,
      steps: readonly {
        readonly type: "pointerdown" | "pointermove" | "pointerup";
        readonly clientX: number;
        readonly clientY: number;
        readonly pointerType: "pen" | "mouse";
        readonly button: number;
        readonly buttons: number;
        readonly pressure: number;
        readonly pointerId: number;
      }[],
    ): Promise<void> => {
      await page.evaluate(
        ({ testId, events }) => {
          const el = document.querySelector(`[data-testid="${testId}"]`);
          if (el === null) {
            throw new Error(`Missing target ${testId}`);
          }
          for (const ev of events) {
            el.dispatchEvent(
              new PointerEvent(ev.type, {
                bubbles: true,
                cancelable: true,
                composed: true,
                pointerId: ev.pointerId,
                pointerType: ev.pointerType,
                isPrimary: true,
                clientX: ev.clientX,
                clientY: ev.clientY,
                button: ev.button,
                buttons: ev.buttons,
                pressure: ev.pressure,
              }),
            );
          }
        },
        { testId: targetTestId, events: steps },
      );
    };

    // Draw a long horizontal pen stroke with pressure 0.2 -> 0.8.
    await page.getByTestId("kveria-canvas-tool-pen").click();
    const startX = hostBox.x + 140;
    const strokeY = hostBox.y + 220;
    await dispatchPointerGesture("kveria-canvas-ink-capture", [
      {
        type: "pointerdown",
        clientX: startX,
        clientY: strokeY,
        pointerType: "pen",
        button: 0,
        buttons: 1,
        pressure: 0.2,
        pointerId: 31,
      },
      {
        type: "pointermove",
        clientX: startX + 240,
        clientY: strokeY,
        pointerType: "pen",
        button: -1,
        buttons: 1,
        pressure: 0.8,
        pointerId: 31,
      },
      {
        type: "pointerup",
        clientX: startX + 240,
        clientY: strokeY,
        pointerType: "pen",
        button: 0,
        buttons: 0,
        pressure: 0,
        pointerId: 31,
      },
    ]);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);

    // Switch to Eraser and enable Split mode.
    await page.getByTestId("kveria-canvas-tool-eraser").click();
    await page.getByTestId("kveria-canvas-eraser-mode-split").click();
    await expect(host).toHaveAttribute("data-eraser-mode", "split");

    // Swipe vertically across the middle of the stroke to split it in two.
    const cutX = startX + 120;
    await dispatchPointerGesture("kveria-canvas-ink-capture", [
      {
        type: "pointerdown",
        clientX: cutX,
        clientY: strokeY - 30,
        pointerType: "mouse",
        button: 0,
        buttons: 1,
        pressure: 0.5,
        pointerId: 32,
      },
      {
        type: "pointermove",
        clientX: cutX,
        clientY: strokeY + 30,
        pointerType: "mouse",
        button: -1,
        buttons: 1,
        pressure: 0.5,
        pointerId: 32,
      },
      {
        type: "pointerup",
        clientX: cutX,
        clientY: strokeY + 30,
        pointerType: "mouse",
        button: 0,
        buttons: 0,
        pressure: 0,
        pointerId: 32,
      },
    ]);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(2);
    const afterSplit = await getCanvasSnapshot(page, surfaceId);
    const [leftFrag, rightFrag] = afterSplit.runtime!.document.strokes;
    expect(leftFrag?.points[0]?.[2]).toBeCloseTo(0.2, 2);
    expect(rightFrag?.points[rightFrag.points.length - 1]?.[2]).toBeCloseTo(
      0.8,
      2,
    );

    // Single Undo restores the original unsplit stroke.
    await page.getByTestId("kveria-canvas-undo").click();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);

    // Redo restores the two fragments.
    await page.getByTestId("kveria-canvas-redo").click();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(2);

    // Switch back to Pen mode; pen tail eraser respects Split mode.
    await page.getByTestId("kveria-canvas-tool-pen").click();
    const tailCutX = startX + 55;
    await dispatchPointerGesture("kveria-canvas-ink-capture", [
      {
        type: "pointerdown",
        clientX: tailCutX,
        clientY: strokeY - 30,
        pointerType: "pen",
        button: 5,
        buttons: 32,
        pressure: 0.6,
        pointerId: 33,
      },
      {
        type: "pointermove",
        clientX: tailCutX,
        clientY: strokeY + 30,
        pointerType: "pen",
        button: -1,
        buttons: 32,
        pressure: 0.6,
        pointerId: 33,
      },
      {
        type: "pointerup",
        clientX: tailCutX,
        clientY: strokeY + 30,
        pointerType: "pen",
        button: 5,
        buttons: 0,
        pressure: 0,
        pointerId: 33,
      },
    ]);
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(3);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("draws geometric shapes (line, arrow, rectangle, ellipse) with Shift snapping", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { surfaceId } = await waitForCanvasReady(page);

    const host = page.getByTestId("kveria-canvas-surface-host");
    const hostBox = await host.boundingBox();
    if (hostBox === null) {
      throw new Error("Expected canvas host bounding box");
    }

    // Activate Shape tool via keyboard shortcut S.
    await host.focus();
    await page.keyboard.press("s");
    const brushBar = page.getByTestId("kveria-canvas-brush-bar");
    await expect(brushBar).toBeVisible();
    await expect(brushBar).toHaveAttribute("data-brush-tool", "shape");

    // 1. Shift-snapped horizontal line.
    await page.keyboard.down("Shift");
    await page.mouse.move(hostBox.x + 120, hostBox.y + 160);
    await page.mouse.down();
    await page.mouse.move(hostBox.x + 260, hostBox.y + 180, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);
    let snapshot = await getCanvasSnapshot(page, surfaceId);
    const lineStroke = snapshot.runtime!.document.strokes[0]!;
    const lineMeta = lineStroke.extensions?.["kveria.shape"] as Record<
      string,
      unknown
    >;
    expect(lineMeta.kind).toBe("line");
    expect(lineMeta.constrained).toBe(true);
    expect(
      Math.abs(Number(lineMeta.endY) - Number(lineMeta.startY)),
    ).toBeLessThan(1);

    // 2. Arrow shape.
    await page.getByTestId("kveria-canvas-shape-kind-arrow").click();
    await page.mouse.move(hostBox.x + 120, hostBox.y + 220);
    await page.mouse.down();
    await page.mouse.move(hostBox.x + 260, hostBox.y + 220, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(2);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    expect(
      (
        snapshot.runtime!.document.strokes[1]!.extensions?.[
          "kveria.shape"
        ] as Record<string, unknown>
      ).kind,
    ).toBe("arrow");

    // 3. Shift-constrained square rectangle.
    await page.getByTestId("kveria-canvas-shape-kind-rectangle").click();
    await page.keyboard.down("Shift");
    await page.mouse.move(hostBox.x + 300, hostBox.y + 150);
    await page.mouse.down();
    await page.mouse.move(hostBox.x + 420, hostBox.y + 210, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(3);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    const rectMeta = snapshot.runtime!.document.strokes[2]!.extensions?.[
      "kveria.shape"
    ] as Record<string, unknown>;
    expect(rectMeta.kind).toBe("rectangle");
    expect(rectMeta.constrained).toBe(true);
    const rectW = Math.abs(Number(rectMeta.endX) - Number(rectMeta.startX));
    const rectH = Math.abs(Number(rectMeta.endY) - Number(rectMeta.startY));
    expect(Math.abs(rectW - rectH)).toBeLessThan(2);

    // 4. Ellipse shape + Undo.
    await page.getByTestId("kveria-canvas-shape-kind-ellipse").click();
    await page.mouse.move(hostBox.x + 460, hostBox.y + 150);
    await page.mouse.down();
    await page.mouse.move(hostBox.x + 560, hostBox.y + 220, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(4);
    snapshot = await getCanvasSnapshot(page, surfaceId);
    expect(
      (
        snapshot.runtime!.document.strokes[3]!.extensions?.[
          "kveria.shape"
        ] as Record<string, unknown>
      ).kind,
    ).toBe("ellipse");

    await page.getByTestId("kveria-canvas-undo").click();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(3);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("applies stylus pressure curve, captures tilt/twist telemetry, excludes predicted points, and remaps barrel button", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { surfaceId } = await waitForCanvasReady(page);

    const host = page.getByTestId("kveria-canvas-surface-host");
    const hostBox = await host.boundingBox();
    if (hostBox === null) {
      throw new Error("Expected canvas host bounding box");
    }
    await expect(page.getByTestId("kveria-canvas-draft-layer")).toBeAttached();

    // Activate Pen mode, open Stylus settings, select Soft pressure curve.
    await page.getByTestId("kveria-canvas-tool-pen").click();
    await page.getByTestId("kveria-canvas-stylus-settings-toggle").click();
    await expect(
      page.getByTestId("kveria-canvas-stylus-settings"),
    ).toBeVisible();
    await page.getByTestId("kveria-canvas-pressure-preset-soft").click();
    await expect(host).toHaveAttribute("data-pressure-gamma", "0.65");

    // Dispatch a pen stroke with tilt/twist and a stubbed predicted event.
    const startX = hostBox.x + 180;
    const startY = hostBox.y + 220;
    await page.evaluate(
      ({ sx, sy }) => {
        const el = document.querySelector(
          '[data-testid="kveria-canvas-ink-capture"]',
        );
        if (el === null) {
          throw new Error("Missing ink capture overlay");
        }
        el.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 41,
            pointerType: "pen",
            isPrimary: true,
            clientX: sx,
            clientY: sy,
            button: 0,
            buttons: 1,
            pressure: 0.25,
            tiltX: 30,
            tiltY: -15,
            twist: 45,
          }),
        );
        const moveEv = new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 41,
          pointerType: "pen",
          isPrimary: true,
          clientX: sx + 80,
          clientY: sy,
          button: -1,
          buttons: 1,
          pressure: 0.25,
          tiltX: 30,
          tiltY: -15,
          twist: 45,
        });
        Object.defineProperty(moveEv, "getPredictedEvents", {
          value: () => [
            new PointerEvent("pointermove", {
              pointerId: 41,
              pointerType: "pen",
              clientX: sx + 140,
              clientY: sy,
              pressure: 0.9,
            }),
          ],
        });
        el.dispatchEvent(moveEv);
        el.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 41,
            pointerType: "pen",
            isPrimary: true,
            clientX: sx + 80,
            clientY: sy,
            button: 0,
            buttons: 0,
            pressure: 0,
          }),
        );
      },
      { sx: startX, sy: startY },
    );

    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);
    const snapshot = await getCanvasSnapshot(page, surfaceId);
    const stroke = snapshot.runtime!.document.strokes[0]!;
    // Soft preset (gamma 0.65, min 0.05, max 1) maps 0.25 -> ~0.436 (> raw 0.25).
    expect(stroke.points[0]?.[2]).toBeGreaterThan(0.4);
    expect(stroke.points[0]?.[2]).toBeLessThan(0.48);
    // Predicted point at sx + 140 must NOT be persisted.
    expect(stroke.points.length).toBe(2);
    const stylusMeta = stroke.extensions?.["kveria.stylus"] as {
      readonly maxTiltDeg: number;
      readonly samples: readonly (readonly [number, number, number])[];
    };
    expect(stylusMeta.maxTiltDeg).toBeCloseTo(33.5, 1);
    expect(stylusMeta.samples[0]).toEqual([30, -15, 45]);

    // Remap secondary barrel button to Eraser and erase the stroke with button 2.
    await page.getByTestId("kveria-canvas-barrel-action-eraser").click();
    await expect(host).toHaveAttribute("data-barrel-action", "eraser");
    await page.evaluate(
      ({ ex, ey }) => {
        const el = document.querySelector(
          '[data-testid="kveria-canvas-ink-capture"]',
        );
        if (el === null) {
          throw new Error("Missing ink capture overlay");
        }
        el.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 42,
            pointerType: "pen",
            isPrimary: true,
            clientX: ex,
            clientY: ey,
            button: 2,
            buttons: 2,
            pressure: 0.5,
          }),
        );
        el.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 42,
            pointerType: "pen",
            isPrimary: true,
            clientX: ex,
            clientY: ey,
            button: 2,
            buttons: 0,
            pressure: 0,
          }),
        );
      },
      { ex: startX + 40, ey: startY },
    );
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(0);

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("switches paper background templates, enables A4 paged layout, and appends pages", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { surfaceId } = await waitForCanvasReady(page);

    const host = page.getByTestId("kveria-canvas-surface-host");
    await expect(host).toHaveAttribute("data-paper-template", "grid");
    await expect(host).toHaveAttribute("data-paper-layout", "infinite");

    await page.getByTestId("kveria-canvas-paper-toggle").click();
    await expect(page.getByTestId("kveria-canvas-paper-bar")).toBeVisible();

    await page
      .getByTestId("kveria-canvas-paper-template")
      .selectOption("dot-grid");
    await expect(host).toHaveAttribute("data-paper-template", "dot-grid");

    await page
      .getByTestId("kveria-canvas-paper-template")
      .selectOption("cornell");
    await expect(host).toHaveAttribute("data-paper-template", "cornell");

    await page.getByTestId("kveria-canvas-paper-layout").selectOption("a4");
    await expect(host).toHaveAttribute("data-paper-layout", "a4");
    await expect(host).toHaveAttribute("data-paper-pages", "1");

    await page.getByTestId("kveria-canvas-paper-add-page").click();
    await expect(host).toHaveAttribute("data-paper-pages", "2");
    await expect(
      page.getByTestId("kveria-canvas-paper-page-count"),
    ).toContainText("2 page(s)");

    // Undo reverts the added page cleanly.
    await page.getByTestId("kveria-canvas-undo").click();
    await expect(host).toHaveAttribute("data-paper-pages", "1");
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.document
            .extensions?.["kveria.paper"],
      )
      .toEqual({ template: "cornell", layout: "a4", pageCount: 1 });

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("transforms, rotates, scales, and batch-restyles selected Ink strokes", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { surfaceId } = await waitForCanvasReady(page);

    const host = page.getByTestId("kveria-canvas-surface-host");
    const hostBox = await host.boundingBox();
    if (hostBox === null) {
      throw new Error("Expected canvas host bounding box");
    }

    // Draw a horizontal pen stroke.
    await page.getByTestId("kveria-canvas-tool-pen").click();
    const sx = hostBox.x + 180;
    const sy = hostBox.y + 220;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 120, sy, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);

    // Lasso-select the stroke.
    await page.getByTestId("kveria-canvas-tool-lasso").click();
    await page.mouse.move(sx - 30, sy - 30);
    await page.mouse.down();
    await page.mouse.move(sx + 150, sy - 30, { steps: 4 });
    await page.mouse.move(sx + 150, sy + 30, { steps: 4 });
    await page.mouse.move(sx - 30, sy + 30, { steps: 4 });
    await page.mouse.move(sx - 30, sy - 30, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByTestId("kveria-canvas-ink-selection")).toBeVisible();

    const before = (await getCanvasSnapshot(page, surfaceId)).runtime!.document
      .strokes[0]!;
    const beforeSpanX =
      Math.max(...before.points.map((p) => p[0]!)) -
      Math.min(...before.points.map((p) => p[0]!));

    // Scale up via quick control, rotate +15°, recolor, and restyle width.
    await page.getByTestId("kveria-canvas-ink-scale-up").click();
    await expect
      .poll(async () => {
        const cur = (await getCanvasSnapshot(page, surfaceId)).runtime!.document
          .strokes[0]!;
        return (
          Math.max(...cur.points.map((p) => p[0]!)) -
          Math.min(...cur.points.map((p) => p[0]!))
        );
      })
      .toBeGreaterThan(beforeSpanX * 1.05);

    await page.getByTestId("kveria-canvas-ink-rotate-cw").click();
    await expect
      .poll(async () => {
        const cur = (await getCanvasSnapshot(page, surfaceId)).runtime!.document
          .strokes[0]!;
        const ys = cur.points.map((p) => p[1]!);
        return Math.max(...ys) - Math.min(...ys);
      })
      .toBeGreaterThan(10);

    await page.getByTestId("kveria-canvas-ink-recolor-input").fill("#059669");
    await page.getByTestId("kveria-canvas-ink-restyle-width").fill("10");
    await expect
      .poll(async () => {
        const cur = (await getCanvasSnapshot(page, surfaceId)).runtime!.document
          .strokes[0]!;
        return { color: cur.color, width: cur.width };
      })
      .toEqual({ color: "#059669", width: 10 });

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("adds LaTeX Math node preview and links Ink stroke to Vault/KVCS with atomic undo", async ({
    page,
  }) => {
    const tracker = attachErrorTracker(page);
    await installCanvasBridge(page, { locale: "en", theme: "light" });
    await page.goto("/");
    await expect(
      page.getByTestId("kveria-explorer-vault-switcher"),
    ).toContainText("Canvas Vault");
    await page.getByTestId("kveria-ribbon-canvas").click();
    const { panel, surfaceId } = await waitForCanvasReady(page);

    // Add a Math node and verify CSP-safe SVG data URL preview renders.
    await page.getByTestId("kveria-canvas-add-math").click();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.nodeCount,
      )
      .toBe(1);
    const mathNodeId = (await getCanvasSnapshot(page, surfaceId)).runtime!
      .document.nodes[0]!.id;
    const latexInput = panel.getByTestId(
      `kveria-canvas-node-latex-${mathNodeId}`,
    );
    await latexInput.fill("\\frac{1}{2} + x^2");
    await latexInput.blur();
    const mathPreview = panel.getByTestId(
      `kveria-canvas-node-math-preview-${mathNodeId}`,
    );
    await expect(mathPreview).toBeVisible();
    expect(await mathPreview.getAttribute("src")).toContain(
      "data:image/svg+xml;charset=utf-8,",
    );

    // Draw an Ink stroke, select it, and link it to a Vault note + KVCS ID.
    const hostBox = await page
      .getByTestId("kveria-canvas-surface-host")
      .boundingBox();
    if (hostBox === null) {
      throw new Error("Expected canvas host box");
    }
    await page.getByTestId("kveria-canvas-tool-pen").click();
    await page.mouse.move(hostBox.x + 120, hostBox.y + hostBox.height - 90);
    await page.mouse.down();
    await page.mouse.move(hostBox.x + 260, hostBox.y + hostBox.height - 90, {
      steps: 8,
    });
    await page.mouse.up();
    await expect
      .poll(
        async () =>
          (await getCanvasSnapshot(page, surfaceId)).runtime?.strokeCount,
      )
      .toBe(1);

    await page.getByTestId("kveria-canvas-tool-select").click();
    await page.mouse.click(hostBox.x + 190, hostBox.y + hostBox.height - 90);
    await expect(page.getByTestId("kveria-canvas-ink-selection")).toBeVisible();

    await page.getByTestId("kveria-canvas-ink-link-btn").click();
    await expect(
      page.getByTestId("kveria-canvas-ink-link-popover"),
    ).toBeVisible();
    await page
      .getByTestId("kveria-canvas-ink-link-kind")
      .selectOption("kvcs-node");
    await page
      .getByTestId("kveria-canvas-ink-link-path")
      .fill("notes/energy.md");
    await page.getByTestId("kveria-canvas-ink-link-kvcs-id").fill("kvcs-e2e-1");
    await page.getByTestId("kveria-canvas-ink-link-apply").click();

    await expect
      .poll(async () => {
        const stroke = (await getCanvasSnapshot(page, surfaceId)).runtime!
          .document.strokes[0] as unknown as {
          anchor?: { resource?: { path?: string } };
          extensions?: Record<string, { kvcsNodeId?: string }>;
        };
        return {
          path: stroke.anchor?.resource?.path,
          kvcsNodeId: stroke.extensions?.["kveria.inkLink"]?.kvcsNodeId,
        };
      })
      .toEqual({ path: "notes/energy.md", kvcsNodeId: "kvcs-e2e-1" });

    // Atomic undo removes both the link metadata and auto-created resource.
    await page.getByTestId("kveria-canvas-undo").click();
    await expect
      .poll(async () => {
        const snap = (await getCanvasSnapshot(page, surfaceId)).runtime!;
        const stroke = snap.document.strokes[0] as unknown as {
          extensions?: Record<string, unknown>;
        };
        return {
          hasLink: stroke.extensions?.["kveria.inkLink"] !== undefined,
          resources: snap.resourceCount,
        };
      })
      .toEqual({ hasLink: false, resources: 0 });

    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });
});
