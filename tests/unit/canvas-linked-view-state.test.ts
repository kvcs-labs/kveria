import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  attachLinkedCanvasView,
  createCanvasNode,
  createEmptyCanvasDocument,
  serializeCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
  type CanvasLinkedViewBinding,
} from "@kveria/canvas/core";
import { createQuickstartVaultManifest } from "@kveria/core";
import {
  createWorkbenchStore,
  getWorkbenchTranslations,
  type ActivePluginContributionsUi,
  type ActivePluginFileViewerEntryUi,
  type KveriaRendererBridge,
} from "@kveria/workbench-state";
import { resolvePluginViewerTarget } from "../../packages/workbench-ui/src/plugin-viewer-helpers.ts";

const OLD_SHA =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NEW_SHA =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function makeBinding(
  overrides: Partial<CanvasLinkedViewBinding> = {},
): CanvasLinkedViewBinding {
  return {
    pluginId: "org.kveria.projection",
    viewerId: "node-graph",
    sourceRefId: "primary-notes",
    relativePath: "graph.json",
    sourceSha256: OLD_SHA,
    params: { horizon: 2 },
    pluginVersion: "0.1.0",
    label: "Node Graph",
    ...overrides,
  };
}

function makeProjectedDoc(
  mode: "linked" | "snapshot",
  binding: CanvasLinkedViewBinding,
  title = "Projected Node",
): CanvasDocument {
  const base = createEmptyCanvasDocument({ id: "projected-doc", title });
  return attachLinkedCanvasView(
    {
      ...base,
      nodes: [createCanvasNode("note", { id: "n1", title, text: title })],
    },
    { mode, binding },
  );
}

interface TestHarness {
  readonly store: ReturnType<typeof createWorkbenchStore>;
  readonly files: Map<string, string>;
  readonly calls: Array<Record<string, unknown>>;
  readonly bridge: KveriaRendererBridge;
}

type ProjectCanvasFn = NonNullable<KveriaRendererBridge["projectPluginCanvas"]>;
type ProjectCanvasRequest = Parameters<ProjectCanvasFn>[0];
type ProjectCanvasResult = Awaited<ReturnType<ProjectCanvasFn>>;

function makeHarness(
  options: {
    readonly omitRoot?: boolean;
    readonly project?: (
      request: ProjectCanvasRequest,
    ) => ReturnType<ProjectCanvasFn>;
  } = {},
): TestHarness {
  const manifest = createQuickstartVaultManifest("Quickstart Vault", "/vault");
  const files = new Map<string, string>();
  const calls: Array<Record<string, unknown>> = [];
  const initialDoc = makeProjectedDoc("linked", makeBinding());
  const canvasPath = "/vault/Linked.kvcanvas";
  files.set(canvasPath, serializeCanvasDocument(initialDoc));
  files.set("/vault/graph.json", '{"nodes":[]}');

  const bridge: KveriaRendererBridge = {
    readCanvas: async (request) => {
      const content = files.get(request.filePath);
      if (content === undefined) {
        const error = new Error("missing") as Error & { code: string };
        error.code = "FILE_NOT_FOUND";
        throw error;
      }
      return {
        vaultId: request.vaultId ?? manifest.id,
        filePath: request.filePath,
        content,
        byteSize: Buffer.byteLength(content, "utf8"),
        mtimeMs: 1000,
        sha256: sha256(content),
        readOnly: false,
        sourceRefId: "primary-notes",
      };
    },
    saveCanvas: async (request) => {
      calls.push({ kind: "saveCanvas", ...request });
      files.set(request.filePath, request.content);
      return {
        ok: true,
        conflict: false,
        vaultId: request.vaultId ?? manifest.id,
        filePath: request.filePath,
        byteSize: Buffer.byteLength(request.content, "utf8"),
        sha256: sha256(request.content),
        reconciled: true,
      };
    },
    projectPluginCanvas:
      options.project ??
      (async (request) => {
        calls.push({ kind: "project", ...request });
        const binding = makeBinding({
          sourceSha256: NEW_SHA,
          params: {
            ...(request.params ?? {}),
          } as CanvasLinkedViewBinding["params"],
        });
        return {
          pluginId: request.pluginId,
          viewerId: request.viewerId,
          binding,
          document: makeProjectedDoc("linked", binding, "Refreshed Node"),
          warnings: ["Projected"],
        };
      }),
  };
  const store = createWorkbenchStore(
    { isFirstLaunch: false, locale: "en" },
    { getBridge: () => bridge },
  );
  store.setState({
    activeVault: manifest,
    hydrated: true,
    explorerSources: options.omitRoot
      ? []
      : [
          {
            id: "source:primary-notes",
            parentId: null,
            name: "Vault",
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
  return { store, files, calls, bridge };
}

describe("Workbench generic linked Canvas view state", () => {
  test("refreshes a linked .kvcanvas via the projection bridge and saves with optimistic hash", async () => {
    const { store, files, calls } = makeHarness();
    const opened = await store
      .getState()
      .openCanvasFile("/vault/Linked.kvcanvas");
    expect(opened).toBe(true);
    expect(calls.some((call) => call.kind === "project")).toBe(false);

    const refreshed = await store
      .getState()
      .refreshLinkedCanvasView("/vault/Linked.kvcanvas");
    expect(refreshed).toBe(true);
    const projectCall = calls.find((call) => call.kind === "project");
    expect(projectCall).toMatchObject({
      pluginId: "org.kveria.projection",
      viewerId: "node-graph",
      filePath: "/vault/graph.json",
      sourceRefId: "primary-notes",
      params: { horizon: 2 },
      mode: "linked",
    });
    const entry =
      store.getState().canvasDocumentsByPath["/vault/Linked.kvcanvas"]!;
    expect(entry.dirty).toBe(false);
    expect(entry.error).toBeNull();
    expect(entry.document.nodes[0]?.data.title).toBe("Refreshed Node");
    const savedContent = files.get("/vault/Linked.kvcanvas")!;
    expect(savedContent).toContain("Refreshed Node");
    expect(savedContent).toContain(NEW_SHA);
    expect(calls.filter((call) => call.kind === "saveCanvas")).toHaveLength(1);
  });

  test("refuses to refresh a dirty linked view and surfaces localized feedback", async () => {
    const { store, calls } = makeHarness();
    await store.getState().openCanvasFile("/vault/Linked.kvcanvas");
    const entry =
      store.getState().canvasDocumentsByPath["/vault/Linked.kvcanvas"]!;
    store.getState().setCanvasDocument("/vault/Linked.kvcanvas", {
      ...entry.document,
      nodes: [createCanvasNode("note", { id: "n2", title: "Unsaved Edit" })],
    });
    expect(
      store.getState().canvasDocumentsByPath["/vault/Linked.kvcanvas"]?.dirty,
    ).toBe(true);
    const ok = await store
      .getState()
      .refreshLinkedCanvasView("/vault/Linked.kvcanvas");
    expect(ok).toBe(false);
    expect(calls.some((call) => call.kind === "project")).toBe(false);
    expect(
      store.getState().canvasDocumentsByPath["/vault/Linked.kvcanvas"]?.error,
    ).toBe(getWorkbenchTranslations("en").canvasLinkedViewRefreshDirty);
  });

  test("fails safely when the source cannot be resolved", async () => {
    const { store } = makeHarness({ omitRoot: true });
    await store.getState().openCanvasFile("/vault/Linked.kvcanvas");
    const ok = await store
      .getState()
      .refreshLinkedCanvasView("/vault/Linked.kvcanvas");
    expect(ok).toBe(false);
    expect(
      store.getState().canvasDocumentsByPath["/vault/Linked.kvcanvas"]?.error,
    ).toBe(getWorkbenchTranslations("en").canvasLinkedViewSourceUnavailable);
  });

  test("does not overwrite concurrent in-memory edits made during refresh", async () => {
    let resolveProjection: ((value: ProjectCanvasResult) => void) | undefined;
    const pending = new Promise<ProjectCanvasResult>((resolve) => {
      resolveProjection = resolve;
    });
    const { store } = makeHarness({
      project: () => pending,
    });
    await store.getState().openCanvasFile("/vault/Linked.kvcanvas");
    const refreshPromise = store
      .getState()
      .refreshLinkedCanvasView("/vault/Linked.kvcanvas");
    await Promise.resolve();
    const entry =
      store.getState().canvasDocumentsByPath["/vault/Linked.kvcanvas"]!;
    const concurrentDoc = validateCanvasDocument({
      ...entry.document,
      nodes: [
        createCanvasNode("note", {
          id: "concurrent",
          title: "Concurrent Edit",
        }),
      ],
    }).document!;
    store.getState().setCanvasDocument("/vault/Linked.kvcanvas", concurrentDoc);
    const binding = makeBinding({ sourceSha256: NEW_SHA });
    resolveProjection?.({
      pluginId: "org.kveria.projection",
      viewerId: "node-graph",
      binding,
      document: makeProjectedDoc("linked", binding, "Stale Refresh"),
    });
    const ok = await refreshPromise;
    expect(ok).toBe(false);
    const latest =
      store.getState().canvasDocumentsByPath["/vault/Linked.kvcanvas"]!;
    expect(latest.document.nodes[0]?.data.title).toBe("Concurrent Edit");
    expect(latest.error).toBe(
      getWorkbenchTranslations("en").canvasLinkedViewRefreshFailed,
    );
  });

  test("resolves canvas-projection file viewers and exposes projection descriptors", () => {
    const entry: ActivePluginFileViewerEntryUi = {
      pluginId: "org.kveria.projection",
      pluginName: "Projection Plugin",
      pluginVersion: "0.1.0",
      runtime: "js-utility",
      viewer: {
        id: "node-graph",
        label: "Node Graph",
        extensions: [".json"],
        panelKind: "canvas-projection",
        readOnly: true,
        projection: {
          method: "canvas.project",
          timeoutMs: 2000,
          maxPayloadBytes: 65536,
        },
      },
    };
    const contributions: ActivePluginContributionsUi = {
      llmProviders: [],
      fileViewers: [entry],
      ingestors: [],
      tools: [],
    };
    const resolution = resolvePluginViewerTarget(
      "/vault/graphs/data.json",
      contributions,
      [],
      "primary-notes",
    );
    expect(resolution.mode).toBe("plugin-viewer");
    if (resolution.mode === "plugin-viewer") {
      expect(resolution.entry.viewer.panelKind).toBe("canvas-projection");
      expect(resolution.entry.viewer.projection?.method).toBe("canvas.project");
    }
  });
});
