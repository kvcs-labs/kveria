import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY,
  CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION,
  createEmptyCanvasDocument,
  decodeCanvasSavedGraphViewMetadata,
  migrateCanvasDocument,
  parseCanvasDocument,
  serializeCanvasDocument,
  validateCanvasDocument,
} from "../../packages/canvas/src/core.ts";
import { CanvasPanel } from "../../packages/canvas/src/index.ts";
import {
  DEFAULT_GRAPH_FILTERS,
  VaultGraphView,
  SAVED_GRAPH_VIEW_EDGE_EXTENSION_KEY,
  SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY,
  VaultGraphRuntime,
  buildVaultKnowledgeGraphData,
  createSavedGraphViewDocument,
  graphCanvasNodeId,
  refreshLinkedGraphViewDocument,
  type GraphEvidenceCard,
  type GraphExplorerNode,
  type GraphSavedViewCapture,
  type GraphSavedViewVaultContext,
} from "../../packages/vault-graph/src/index.ts";
import type { VaultFileGroup, VaultItemCustomization } from "@kveria/core";

interface TestVaultOptions {
  readonly removeBeta?: boolean;
  readonly removeEvidence?: boolean;
  readonly removeGroups?: boolean;
  readonly staleAlpha?: boolean;
  readonly changeGroupMembers?: boolean;
  readonly evidenceStale?: boolean;
  readonly itemCustomizations?: Record<string, VaultItemCustomization>;
}

function makeVaultContext(
  options: TestVaultOptions = {},
): GraphSavedViewVaultContext {
  const children: GraphExplorerNode[] = [
    {
      id: "note-alpha",
      parentId: "folder-notes",
      name: "alpha.md",
      path: "notes/alpha.md",
      kind: "note",
      status: options.staleAlpha === true ? "stale" : "synced",
      sourceRefId: "primary",
      documentText: "Links to [[beta]] and #kvcs.",
    },
  ];
  if (options.removeBeta !== true) {
    children.push({
      id: "note-beta",
      parentId: "folder-notes",
      name: "beta.md",
      path: "notes/beta.md",
      kind: "note",
      status: "synced",
      sourceRefId: "primary",
      documentText: "Plain note.",
    });
  }
  if (options.changeGroupMembers === true) {
    children.push({
      id: "note-gamma",
      parentId: "folder-notes",
      name: "gamma.md",
      path: "notes/gamma.md",
      kind: "note",
      status: "synced",
      sourceRefId: "primary",
      documentText: "Additional member.",
    });
  }
  const explorerNodes: GraphExplorerNode[] = [
    {
      id: "folder-notes",
      parentId: null,
      name: "Notes",
      path: "notes",
      kind: "folder",
      status: "synced",
      sourceRefId: "primary",
      children,
    },
  ];
  const fileGroups: VaultFileGroup[] =
    options.removeGroups === true
      ? []
      : [
          {
            id: "study",
            name: "Study Group",
            colorToken: "teal",
            memberPaths: options.changeGroupMembers
              ? ["notes/alpha.md", "notes/gamma.md"]
              : ["notes/alpha.md", "notes/beta.md"],
          },
        ];
  const evidenceCards: GraphEvidenceCard[] =
    options.removeEvidence === true
      ? []
      : [
          {
            id: "ev-alpha",
            title: "Alpha evidence",
            status: options.evidenceStale === true ? "stale" : "grounded",
            sourceId: "primary",
            sourcePath: "notes/alpha.md",
            quote: "Links to beta",
            quoteSha256: "a".repeat(64),
            k5Span: {
              docId: "primary",
              blockId: "b1",
              charStart: 0,
              charEnd: 12,
            },
          },
        ];
  return {
    locale: "en",
    explorerNodes,
    fileGroups,
    itemCustomizations: options.itemCustomizations ?? {},
    evidenceCards,
    activeNotePath: "notes/alpha.md",
    activeDocumentText: "Links to [[beta]] and #kvcs.",
    activeNodeId: "note-alpha",
    projection: null,
  };
}

function captureContext(context: GraphSavedViewVaultContext): {
  readonly capture: GraphSavedViewCapture;
  readonly filters: typeof DEFAULT_GRAPH_FILTERS;
  readonly layoutSeed: number;
  readonly positions: ReadonlyMap<
    string,
    { readonly x: number; readonly y: number; readonly pinned: boolean }
  >;
  readonly runtime: VaultGraphRuntime;
} {
  const runtime = new VaultGraphRuntime({
    built: buildVaultKnowledgeGraphData({
      locale: context.locale,
      nodes: context.explorerNodes,
      fileGroups: context.fileGroups,
      evidenceCards: context.evidenceCards,
      activeNotePath: context.activeNotePath,
      activeDocumentText: context.activeDocumentText,
      projection: context.projection,
    }),
    locale: context.locale,
    itemCustomizations: context.itemCustomizations,
    fileGroups: context.fileGroups,
    activeNodeId: context.activeNodeId,
    activeNotePath: context.activeNotePath,
    projection: context.projection,
    filters: DEFAULT_GRAPH_FILTERS,
  });
  const projection = runtime.getProjection();
  const positions = new Map<
    string,
    { readonly x: number; readonly y: number; readonly pinned: boolean }
  >();
  for (const node of runtime.getAllNodes()) {
    positions.set(String(node.entity.id), {
      x: node.x,
      y: node.y,
      pinned: node.pinned,
    });
  }
  return {
    capture: {
      nodes: projection.nodes,
      edges: projection.edges,
      clusters: projection.clusters,
    },
    filters: runtime.getFilters(),
    layoutSeed: runtime.getLayoutSeed(),
    positions,
    runtime,
  };
}

function makeLinkedDocument(context = makeVaultContext()) {
  const captured = captureContext(context);
  const result = createSavedGraphViewDocument({
    mode: "linked",
    title: "Linked Study View",
    documentId: "linked-study-view",
    context,
    capture: captured.capture,
    filters: captured.filters,
    layoutSeed: captured.layoutSeed,
    nowIso: "2026-12-19T00:00:00.000Z",
  });
  captured.runtime.dispose();
  return { result, captured, context };
}

function makeSnapshotDocument(context = makeVaultContext()) {
  const captured = captureContext(context);
  const result = createSavedGraphViewDocument({
    mode: "snapshot",
    title: "Snapshot Study View",
    documentId: "snapshot-study-view",
    context,
    capture: captured.capture,
    filters: captured.filters,
    layoutSeed: captured.layoutSeed,
    nowIso: "2026-12-19T00:00:00.000Z",
  });
  captured.runtime.dispose();
  return { result, captured, context };
}

describe("Saved Vault Graph `.kvcanvas` view metadata", () => {
  test("validates schema v1, migrates legacy v0 metadata, rejects malformed v1, and preserves unknown fields", () => {
    const { result } = makeLinkedDocument();
    const raw = JSON.parse(serializeCanvasDocument(result.document)) as Record<
      string,
      unknown
    >;
    const extensions = raw.extensions as Record<string, unknown>;
    const metadata = extensions[
      CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY
    ] as Record<string, unknown>;
    metadata.futureMetadataField = { keep: true };
    extensions["plugin.other"] = { nested: [1, 2, 3] };
    raw.futureDocumentField = "preserved";

    const parsed = parseCanvasDocument(JSON.stringify(raw));
    expect(parsed.valid).toBe(true);
    expect(parsed.document?.futureDocumentField).toBe("preserved");
    expect(
      (
        parsed.document?.extensions?.[
          CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY
        ] as Record<string, unknown>
      ).futureMetadataField,
    ).toEqual({ keep: true });
    expect(parsed.document?.extensions?.["plugin.other"]).toEqual({
      nested: [1, 2, 3],
    });
    const decoded = decodeCanvasSavedGraphViewMetadata(parsed.document!);
    expect(decoded.status).toBe("valid");
    if (decoded.status === "valid") {
      expect(decoded.metadata.schemaVersion).toBe(
        CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION,
      );
      expect(decoded.metadata.mode).toBe("linked");
      expect(decoded.metadata.binding.layerMode).toBe("l0_l1");
      expect(decoded.metadata.references?.length).toBeGreaterThan(0);
    }

    const legacyRaw = JSON.parse(
      serializeCanvasDocument(createEmptyCanvasDocument({ id: "legacy-view" })),
    ) as Record<string, unknown>;
    legacyRaw.extensions = {
      [CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY]: {
        mode: "linked",
        query: {
          layerMode: "l0_only",
          focusNodeId: "item:note-alpha",
          depth: 1,
          includeInvalidated: true,
        },
        layout: { engine: "vectojs-force2d", seed: 5, positions: {} },
        legacyNote: "keep-me",
      },
    };
    const migrated = migrateCanvasDocument(legacyRaw);
    expect(migrated.valid).toBe(true);
    expect(migrated.migrated).toBe(true);
    expect(migrated.warnings.join("\n")).toContain("saved-graph-view-v0-to-v1");
    const migratedMeta = migrated.document?.extensions?.[
      CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY
    ] as Record<string, unknown>;
    expect(migratedMeta.schemaVersion).toBe(1);
    expect(migratedMeta.binding).toMatchObject({
      layerMode: "l0_only",
      focusNodeId: "item:note-alpha",
      depth: 1,
      includeInvalidated: true,
    });
    expect(migratedMeta.legacyNote).toBe("keep-me");

    const malformed = validateCanvasDocument({
      ...createEmptyCanvasDocument({ id: "bad-view" }),
      extensions: {
        [CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY]: {
          schemaVersion: 1,
          mode: "invalid-mode",
          binding: {
            layerMode: "l0_l1",
            focusNodeId: null,
            depth: 2,
            includeInvalidated: false,
          },
          layout: { engine: "vectojs-force2d", seed: 1, positions: {} },
          createdAt: "2026-12-19T00:00:00.000Z",
        },
      },
    });
    expect(malformed.valid).toBe(false);
    expect(malformed.errors.join("\n")).toContain(
      "extensions.kveria.vaultGraph.mode",
    );

    const future = parseCanvasDocument(
      JSON.stringify({
        ...createEmptyCanvasDocument({ id: "future-view" }),
        extensions: {
          [CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY]: {
            schemaVersion: 99,
            mode: "linked",
            futurePayload: { preserved: true },
          },
        },
      }),
    );
    expect(future.valid).toBe(true);
    const futureDecoded = decodeCanvasSavedGraphViewMetadata(future.document!);
    expect(futureDecoded.status).toBe("unsupported");
    if (futureDecoded.status === "unsupported") {
      expect(futureDecoded.schemaVersion).toBe(99);
      expect(futureDecoded.raw.futurePayload).toEqual({ preserved: true });
    }
  });

  test("snapshot captures subgraph, positions, refs, and stays stable after Vault changes", () => {
    const { result, captured, context } = makeSnapshotDocument();
    const metadata = result.metadata;
    expect(metadata.mode).toBe("snapshot");
    expect(result.document.nodes.length).toBeGreaterThan(0);
    expect(result.document.edges.length).toBeGreaterThan(0);
    expect(result.document.resources.length).toBeGreaterThan(0);
    expect(metadata.references?.some((ref) => ref.kind === "document")).toBe(
      true,
    );
    expect(metadata.references?.some((ref) => ref.kind === "evidence")).toBe(
      true,
    );
    expect(metadata.references?.some((ref) => ref.kind === "cluster")).toBe(
      true,
    );
    const alphaId = "item:note-alpha";
    const alphaPosition = captured.positions.get(alphaId)!;
    expect(metadata.layout.positions[alphaId]).toEqual({
      x: Math.round(alphaPosition.x * 10) / 10,
      y: Math.round(alphaPosition.y * 10) / 10,
      pinned: false,
    });
    const serialized = serializeCanvasDocument(result.document);
    expect(serialized).not.toContain("graphConfig");
    expect(serialized).not.toContain("physics");

    // Snapshot is not live-linked and stays byte-identical after Vault changes.
    const changedContext = makeVaultContext({
      removeBeta: true,
      removeEvidence: true,
      removeGroups: true,
    });
    expect(
      refreshLinkedGraphViewDocument(result.document, changedContext),
    ).toBeNull();
    const reopened = parseCanvasDocument(serialized);
    expect(reopened.valid).toBe(true);
    expect(serializeCanvasDocument(reopened.document!)).toBe(serialized);
    const nodeIds = result.document.nodes
      .map((node) => node.extensions?.[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY])
      .filter(
        (ext) => typeof ext === "object" && ext !== null && !Array.isArray(ext),
      )
      .map((ext) => (ext as Record<string, unknown>).entityId);
    expect(nodeIds).toContain("item:note-beta");
    expect(
      result.document.resources.some(
        (resource) => resource.path === "notes/alpha.md",
      ),
    ).toBe(true);
    void context;
  });

  test("linked materialization refreshes live data, preserves metadata/layout, and reports missing/stale docs, evidence, edges, and clusters", () => {
    const customizations: Record<string, VaultItemCustomization> = {
      "notes/alpha.md": {
        iconKind: "emoji",
        iconValue: "📝",
        colorToken: "emerald",
      },
    };
    const { result } = makeLinkedDocument(
      makeVaultContext({ itemCustomizations: customizations }),
    );
    const metadata = result.metadata;
    expect(metadata.mode).toBe("linked");
    expect(metadata.overrides?.["item:note-alpha"]?.tint).toBe("emerald");
    expect(result.document.nodes.length).toBeGreaterThan(0);

    const linked = result.document;
    const alphaPosition = metadata.layout.positions["item:note-alpha"]!;
    expect(alphaPosition).toBeDefined();

    const changed = makeVaultContext({
      removeBeta: true,
      removeEvidence: true,
      removeGroups: true,
      staleAlpha: true,
      itemCustomizations: {},
    });
    const refreshed = refreshLinkedGraphViewDocument(
      linked,
      changed,
      "2026-12-19T01:00:00.000Z",
    );
    expect(refreshed).not.toBeNull();
    if (refreshed === null) {
      return;
    }
    expect(refreshed.metadata.mode).toBe("linked");
    expect(refreshed.metadata.createdAt).toBe(metadata.createdAt);
    expect(refreshed.metadata.materializedAt).toBe("2026-12-19T01:00:00.000Z");
    expect(refreshed.metadata.binding).toEqual(metadata.binding);
    expect(refreshed.metadata.references).toEqual(metadata.references);
    expect(refreshed.metadata.overrides).toEqual(metadata.overrides);
    expect(refreshed.metadata.layout.positions["item:note-alpha"]?.x).toBe(
      alphaPosition.x,
    );

    expect(refreshed.report.missingNodeIds).toContain("item:note-beta");
    expect(refreshed.report.missingNodeIds).toContain("evidence:ev-alpha");
    expect(refreshed.report.staleNodeIds).toContain("item:note-alpha");
    expect(refreshed.report.missingClusterIds).toContain("group:study");
    expect(refreshed.report.missingEdgeIds.length).toBeGreaterThan(0);

    const missingBetaNode = refreshed.document.nodes.find(
      (node) =>
        node.extensions?.[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] !== undefined &&
        (
          node.extensions[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] as Record<
            string,
            unknown
          >
        ).entityId === "item:note-beta",
    );
    expect(missingBetaNode).toBeDefined();
    expect(
      (
        missingBetaNode?.extensions?.[
          SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY
        ] as Record<string, unknown>
      ).status,
    ).toBe("missing");
    expect(missingBetaNode?.data.graphStatus).toBe("missing");

    const staleAlphaNode = refreshed.document.nodes.find(
      (node) =>
        node.extensions?.[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] !== undefined &&
        (
          node.extensions[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] as Record<
            string,
            unknown
          >
        ).entityId === "item:note-alpha",
    );
    expect(staleAlphaNode?.data.graphStatus).toBe("stale");

    const missingGroup = refreshed.document.nodes.find(
      (node) => node.type === "group" && node.data.graphStatus === "missing",
    );
    expect(missingGroup).toBeDefined();
    expect(
      (
        missingGroup?.extensions?.[
          SAVED_GRAPH_VIEW_EDGE_EXTENSION_KEY
        ] as Record<string, unknown>
      ).clusterId,
    ).toBe("group:study");

    const missingEdge = refreshed.document.edges.find(
      (edge) =>
        typeof edge.extensions?.[SAVED_GRAPH_VIEW_EDGE_EXTENSION_KEY] ===
          "object" &&
        edge.extensions[SAVED_GRAPH_VIEW_EDGE_EXTENSION_KEY] !== null &&
        (
          edge.extensions[SAVED_GRAPH_VIEW_EDGE_EXTENSION_KEY] as Record<
            string,
            unknown
          >
        ).status === "missing",
    );
    expect(missingEdge).toBeDefined();

    // Stale cluster membership and stale evidence card detection.
    const staleContext = makeVaultContext({
      changeGroupMembers: true,
      evidenceStale: true,
    });
    const staleRefresh = refreshLinkedGraphViewDocument(linked, staleContext);
    expect(staleRefresh?.report.staleClusterIds).toContain("group:study");
    expect(staleRefresh?.report.staleNodeIds).toContain("evidence:ev-alpha");
    const staleEvidenceNode = staleRefresh?.document.nodes.find(
      (node) =>
        node.extensions?.[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] !== undefined &&
        (
          node.extensions[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] as Record<
            string,
            unknown
          >
        ).evidenceCardId === undefined &&
        (
          node.extensions[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] as Record<
            string,
            unknown
          >
        ).targetEvidenceId === "ev-alpha",
    );
    expect(staleEvidenceNode?.data.graphStatus).toBe("stale");
  });

  test("persists layout pins and respects existing node moves on linked refresh", () => {
    const context = makeVaultContext();
    const captured = captureContext(context);
    const alphaId = "item:note-alpha";
    captured.runtime.setNodePinned(alphaId, true, { x: 123, y: 234 });
    const projection = captured.runtime.getProjection();
    const result = createSavedGraphViewDocument({
      mode: "linked",
      title: "Pinned View",
      documentId: "pinned-view",
      context,
      capture: {
        nodes: projection.nodes,
        edges: projection.edges,
        clusters: projection.clusters,
      },
      filters: captured.runtime.getFilters(),
      layoutSeed: captured.runtime.getLayoutSeed(),
      nowIso: "2026-12-19T00:00:00.000Z",
    });
    captured.runtime.dispose();
    const savedAlpha = result.metadata.layout.positions[alphaId];
    expect(savedAlpha).toEqual({ x: 123, y: 234, pinned: true });
    const canvasNode = result.document.nodes.find(
      (node) =>
        node.extensions?.[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] !== undefined &&
        (
          node.extensions[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] as Record<
            string,
            unknown
          >
        ).entityId === alphaId,
    );
    expect(canvasNode?.position).toEqual({ x: 123, y: 234 });
    expect(
      (
        canvasNode?.extensions?.[SAVED_GRAPH_VIEW_NODE_EXTENSION_KEY] as Record<
          string,
          unknown
        >
      ).pinned,
    ).toBe(true);

    const parsed = parseCanvasDocument(
      serializeCanvasDocument(result.document),
    );
    expect(parsed.valid).toBe(true);
    const movedDocument = validateCanvasDocument({
      ...parsed.document!,
      nodes: parsed.document!.nodes.map((node) =>
        node.id === canvasNode!.id
          ? { ...node, position: { x: 777, y: 888 } }
          : node,
      ),
    }).document!;
    const refreshed = refreshLinkedGraphViewDocument(movedDocument, context);
    expect(refreshed?.metadata.layout.positions[alphaId]).toMatchObject({
      x: 777,
      y: 888,
      pinned: true,
    });
    const refreshedNode = refreshed?.document.nodes.find(
      (node) => node.id === canvasNode!.id,
    );
    expect(refreshedNode?.position).toEqual({ x: 777, y: 888 });
    expect(graphCanvasNodeId(alphaId)).toBe(canvasNode!.id);
  });

  test("renders distinguish Live Vault Graph vs Saved Canvas View with localized stale/missing indicators and save dialog", () => {
    const { result } = makeLinkedDocument();
    const changed = makeVaultContext({
      removeBeta: true,
      removeEvidence: true,
      staleAlpha: true,
    });
    const refreshed = refreshLinkedGraphViewDocument(
      result.document,
      changed,
      "2026-12-19T02:00:00.000Z",
    );
    expect(refreshed).not.toBeNull();
    if (refreshed === null) {
      return;
    }
    const linkedHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: refreshed.document,
        locale: "en",
        onChange: () => undefined,
        onRefreshSavedGraphView: () => undefined,
      }),
    );
    expect(linkedHtml).toContain('data-saved-graph-view-mode="linked"');
    expect(linkedHtml).toContain(
      'data-testid="kveria-canvas-saved-graphview-banner"',
    );
    expect(linkedHtml).toContain("Saved Canvas View");
    expect(linkedHtml).toContain("Linked view");
    expect(linkedHtml).toContain(
      'data-testid="kveria-canvas-saved-graphview-refresh"',
    );
    expect(linkedHtml).toContain(
      'data-testid="kveria-canvas-saved-graphview-stale-summary"',
    );
    expect(linkedHtml).toContain("missing");
    expect(linkedHtml).toContain("stale");
    expect(linkedHtml).toContain("kveria-canvas-node-status-");
    expect(linkedHtml).toContain("Missing reference");

    const zhHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: refreshed.document,
        locale: "zh-CN",
        onChange: () => undefined,
      }),
    );
    expect(zhHtml).toContain("已保存画布视图");
    expect(zhHtml).toContain("链接视图");
    expect(zhHtml).toContain("引用缺失");

    const snapshot = makeSnapshotDocument().result;
    const snapshotHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document: snapshot.document,
        locale: "en",
        onChange: () => undefined,
      }),
    );
    expect(snapshotHtml).toContain('data-saved-graph-view-mode="snapshot"');
    expect(snapshotHtml).toContain("Snapshot");
    expect(snapshotHtml).not.toContain(
      'data-testid="kveria-canvas-saved-graphview-refresh"',
    );

    const context = makeVaultContext();
    const captured = captureContext(context);
    captured.runtime.dispose();
    const graphHtml = renderToStaticMarkup(
      createElement(VaultGraphView, {
        locale: "en",
        nodes: context.explorerNodes,
        fileGroups: context.fileGroups,
        itemCustomizations: context.itemCustomizations,
        evidenceCards: context.evidenceCards,
        activeNotePath: context.activeNotePath,
        activeDocumentText: context.activeDocumentText,
        activeNodeId: context.activeNodeId,
        onSelectNode: () => undefined,
        projection: null,
        saveDialogOpen: true,
        onSaveDialogOpenChange: () => undefined,
        onSaveGraphView: () => ({ ok: true }),
      }),
    );
    expect(graphHtml).toContain('data-testid="kveria-graph-live-badge"');
    expect(graphHtml).toContain("Live Vault Graph");
    expect(graphHtml).toContain('data-testid="kveria-graph-save-view"');
    expect(graphHtml).toContain('data-testid="kveria-graph-save-dialog"');
    expect(graphHtml).toContain(
      'data-testid="kveria-graph-save-mode-snapshot"',
    );
    expect(graphHtml).toContain('data-testid="kveria-graph-save-mode-linked"');
    expect(graphHtml).toContain("Global theme and style configuration");
    const zhGraphHtml = renderToStaticMarkup(
      createElement(VaultGraphView, {
        locale: "zh-CN",
        nodes: context.explorerNodes,
        fileGroups: context.fileGroups,
        itemCustomizations: context.itemCustomizations,
        evidenceCards: context.evidenceCards,
        activeNotePath: context.activeNotePath,
        activeDocumentText: context.activeDocumentText,
        activeNodeId: context.activeNodeId,
        onSelectNode: () => undefined,
        projection: null,
        saveDialogOpen: true,
      }),
    );
    expect(zhGraphHtml).toContain("实时 Vault 图谱");
    expect(zhGraphHtml).toContain("将图谱视图另存为画布");
  });
});
