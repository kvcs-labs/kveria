import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CanvasViewport, BackgroundEntity } from "@kveria/canvas-surface";
import {
  DEFAULT_GRAPH_FILTERS,
  GraphLayoutEngine,
  VaultGraphRuntime,
  VaultGraphTestRegistry,
  buildGraphSemanticNodes,
  buildVaultKnowledgeGraphData,
  clearGraphDrawingCaches,
  computeDeterministic2dGraphLayout,
  computeLabelLodTier,
  createVaultGraphLayers,
  getVaultGraphTranslations,
  isValidCompleteAsOfTimestamp,
  readVaultGraphThemeSource,
  resolveGraphTintColor,
  resolveVaultGraphTheme,
  VaultGraphView,
  type BuiltVaultKnowledgeGraph,
  type GraphEdgeSemanticMeta,
  type GraphEntity,
  type GraphExplorerNode,
  type GraphFact,
  type GraphNodeSemanticMeta,
  type GraphProjectionSnapshot,
} from "../../packages/vault-graph/src/index.ts";

function makeLocalInputs() {
  const nodes: GraphExplorerNode[] = [
    {
      id: "folder-notes",
      parentId: null,
      name: "Notes",
      path: "notes",
      kind: "folder",
      status: "synced",
      sourceRefId: "primary",
      children: [
        {
          id: "note-alpha",
          parentId: "folder-notes",
          name: "alpha.md",
          path: "notes/alpha.md",
          kind: "note",
          status: "synced",
          sourceRefId: "primary",
          documentText: "Links to [[beta]] and #kvcs.",
        },
        {
          id: "note-beta",
          parentId: "folder-notes",
          name: "beta.md",
          path: "notes/beta.md",
          kind: "note",
          status: "synced",
          sourceRefId: "primary",
          documentText: "Plain note.",
        },
      ],
    },
    {
      id: "media-book",
      parentId: null,
      name: "book.cbz",
      path: "media/book.cbz",
      kind: "media",
      status: "synced",
      sourceRefId: "primary",
      docId: "doc-book",
    },
  ];
  const fileGroups = [
    {
      id: "study",
      name: "Cross-Source Study",
      colorToken: "teal" as const,
      memberPaths: ["notes/alpha.md", "media/book.cbz"],
    },
  ];
  const evidenceCards = [
    {
      id: "ev-alpha",
      title: "Alpha evidence",
      status: "grounded" as const,
      sourceId: "primary",
      sourcePath: "notes/alpha.md",
      quote: "Links to beta",
      quoteSha256: "a".repeat(64),
      k5Span: { docId: "primary", blockId: "b1", charStart: 0, charEnd: 12 },
    },
  ];
  return { nodes, fileGroups, evidenceCards };
}

function makeSampleProjection(): GraphProjectionSnapshot {
  return {
    nodes: [
      {
        id: "doc:d1",
        layer: "L0",
        kind: "document",
        label: "alpha.md",
        entityType: null,
        docId: "d1",
        canonicalPath: "notes/alpha.md",
        mediaKind: "text",
        docStatus: "active",
        scopeId: "scope:main",
        clusterId: "folder:notes",
        clusterIds: ["folder:notes"],
        commitId: null,
        revealOrdinal: null,
        degree: 1,
        hopDistance: null,
        metadata: { sourceRefId: "primary" },
      },
      {
        id: "doc:d2",
        layer: "L0",
        kind: "document",
        label: "beta.md",
        entityType: null,
        docId: "d2",
        canonicalPath: "notes/beta.md",
        mediaKind: "text",
        docStatus: "active",
        scopeId: "scope:main",
        clusterId: "folder:notes",
        clusterIds: ["folder:notes"],
        commitId: null,
        revealOrdinal: null,
        degree: 1,
        hopDistance: null,
        metadata: {},
      },
      {
        id: "ent:a",
        layer: "L1",
        kind: "entity",
        label: "Apollo",
        entityType: "system",
        docId: "d1",
        canonicalPath: "notes/alpha.md",
        mediaKind: null,
        docStatus: null,
        scopeId: "scope:main",
        clusterId: null,
        clusterIds: [],
        commitId: "c:1",
        revealOrdinal: 1,
        degree: 2,
        hopDistance: null,
        metadata: {},
      },
      {
        id: "ent:b",
        layer: "L1",
        kind: "entity",
        label: "KVCS",
        entityType: "ledger",
        docId: "d2",
        canonicalPath: "notes/beta.md",
        mediaKind: null,
        docStatus: null,
        scopeId: "scope:main",
        clusterId: null,
        clusterIds: [],
        commitId: "c:1",
        revealOrdinal: 1,
        degree: 2,
        hopDistance: null,
        metadata: {},
      },
    ],
    edges: [
      {
        id: "l0:doc_link:d1->d2",
        layer: "L0",
        kind: "doc_link",
        sourceId: "doc:d1",
        targetId: "doc:d2",
        predicate: "links_to",
        tmsStatus: "VALID",
        epistemicStatus: null,
        scopeId: "scope:main",
        commitId: null,
        revealOrdinal: null,
        docId: "d1",
        evidence: null,
        metadata: {},
      },
      {
        id: "l1:assertion:a1",
        layer: "L1",
        kind: "assertion",
        sourceId: "ent:a",
        targetId: "ent:b",
        predicate: "uses",
        tmsStatus: "VALID",
        epistemicStatus: "OBSERVED",
        scopeId: "scope:main",
        commitId: "c:1",
        revealOrdinal: 1,
        docId: "d1",
        evidence: {
          docId: "d1",
          blockId: "b1",
          charStart: 0,
          charEnd: 12,
          quote: "Apollo uses",
          quoteSha256: "a".repeat(64),
        },
        metadata: {},
      },
      {
        id: "l1:assertion:a2",
        layer: "L1",
        kind: "assertion",
        sourceId: "ent:b",
        targetId: "ent:a",
        predicate: "soft_ref",
        tmsStatus: "NEEDS_REVIEW",
        epistemicStatus: "NEEDS_REVIEW",
        scopeId: "scope:main",
        commitId: "c:1",
        revealOrdinal: 1,
        docId: "d1",
        evidence: null,
        metadata: {},
      },
      {
        id: "l1:assertion:a3",
        layer: "L1",
        kind: "assertion",
        sourceId: "ent:a",
        targetId: "ent:b",
        predicate: "retracted_claim",
        tmsStatus: "INVALIDATED",
        epistemicStatus: "RETRACTED",
        scopeId: "scope:main",
        commitId: "c:2",
        revealOrdinal: 2,
        docId: "d1",
        evidence: null,
        metadata: {},
      },
    ],
    clusters: [
      {
        clusterId: "folder:notes",
        kind: "folder",
        label: "notes",
        colorToken: null,
        memberNodeIds: ["doc:d1", "doc:d2"],
      },
    ],
    counts: {
      totalNodes: 4,
      totalEdges: 4,
      returnedNodes: 4,
      returnedEdges: 3,
      l0DocumentNodes: 2,
      l0LinkEdges: 1,
      l1EntityNodes: 2,
      l1AssertionEdges: 2,
      validAssertions: 1,
      needsReviewAssertions: 1,
      invalidatedAssertions: 0,
      hiddenInvalidatedCount: 1,
    },
    headCommitSeq: 2,
    headCommitId: "c:2",
    asOfCommitSeq: 2,
    asOfCommitId: "c:2",
    asOfTimestamp: null,
    stateHash: "hash-1",
    truncated: false,
    degraded: false,
    l0Only: false,
    coverage: "L1_COMPLETE",
    fromCache: true,
    cacheStatus: "hit",
    centerNodeId: null,
    hops: null,
  };
}

function makeSyntheticBuilt(): BuiltVaultKnowledgeGraph {
  const entities: GraphEntity[] = [
    { id: "a", type: "Note", labels: { en: "Alpha", "": "Alpha" } },
    { id: "b", type: "Note", labels: { en: "Beta", "": "Beta" } },
    { id: "c", type: "Note", labels: { en: "Gamma", "": "Gamma" } },
    { id: "tag:x", type: "Tag", labels: { en: "#x", "": "#x" } },
  ];
  const facts: GraphFact[] = [
    { source: "a", target: "b", predicate: "links_to" },
    { source: "b", target: "c", predicate: "links_to" },
    { source: "a", target: "tag:x", predicate: "tagged" },
  ];
  const nodeMeta = new Map<string, GraphNodeSemanticMeta>([
    [
      "a",
      {
        layer: "L0",
        mediaKind: "text",
        canonicalPath: "notes/a.md",
        docId: "a",
        scopeId: null,
        commitId: null,
        clusterColorToken: null,
      },
    ],
    [
      "b",
      {
        layer: "L0",
        mediaKind: "text",
        canonicalPath: "notes/b.md",
        docId: "b",
        scopeId: null,
        commitId: null,
        clusterColorToken: null,
      },
    ],
    [
      "c",
      {
        layer: "L0",
        mediaKind: "text",
        canonicalPath: "notes/c.md",
        docId: "c",
        scopeId: null,
        commitId: null,
        clusterColorToken: null,
      },
    ],
    [
      "tag:x",
      {
        layer: "L0",
        mediaKind: null,
        canonicalPath: null,
        docId: null,
        scopeId: null,
        commitId: null,
        clusterColorToken: null,
      },
    ],
  ]);
  const edgeMeta: GraphEdgeSemanticMeta[] = [
    {
      layer: "L0",
      edgeKind: "doc_link",
      tmsStatus: "VALID",
      commitId: null,
      docId: "a",
      canonicalPath: "notes/a.md",
      evidence: null,
    },
    {
      layer: "L0",
      edgeKind: "doc_link",
      tmsStatus: "INVALIDATED",
      commitId: null,
      docId: "b",
      canonicalPath: "notes/b.md",
      evidence: null,
    },
    {
      layer: "L0",
      edgeKind: "tagged",
      tmsStatus: "VALID",
      commitId: null,
      docId: "a",
      canonicalPath: "notes/a.md",
      evidence: null,
    },
  ];
  return {
    graphData: { entities, facts },
    clusters: [],
    explorerNodeIdByEntityId: new Map([
      ["a", "note-a"],
      ["b", "note-b"],
      ["c", "note-c"],
    ]),
    evidenceCardIdByEntityId: new Map(),
    pathByEntityId: new Map([
      ["a", "notes/a.md"],
      ["b", "notes/b.md"],
      ["c", "notes/c.md"],
    ]),
    nodeMetaByEntityId: nodeMeta,
    edgeMetaByFactIndex: edgeMeta,
  };
}

describe("Vault Graph data mapping and projection", () => {
  test("builds local semantic data, cluster hulls, tags, citations and no folder nodes", () => {
    const inputs = makeLocalInputs();
    const built = buildVaultKnowledgeGraphData({
      locale: "en",
      ...inputs,
      activeNotePath: "notes/alpha.md",
      activeDocumentText: "Links to [[beta]] and #kvcs.",
    });
    expect(
      built.graphData.entities.some((entity) => entity.type === "Folder"),
    ).toBe(false);
    expect(
      built.graphData.entities.some((entity) => entity.type === "Cluster"),
    ).toBe(false);
    expect(
      built.graphData.entities.some((entity) => entity.type === "Evidence"),
    ).toBe(true);
    expect(
      built.graphData.entities.some((entity) => entity.id === "tag:kvcs"),
    ).toBe(true);
    expect(
      built.graphData.facts.some((fact) => fact.predicate === "tagged"),
    ).toBe(true);
    expect(
      built.graphData.facts.some((fact) => fact.predicate === "cites"),
    ).toBe(true);
    expect(
      built.clusters.some(
        (cluster) =>
          cluster.kind === "folder" &&
          cluster.clusterId === "folder:folder-notes",
      ),
    ).toBe(true);
    expect(
      built.clusters.some(
        (cluster) =>
          cluster.kind === "file_group" &&
          cluster.label.includes("Cross-Source Study"),
      ),
    ).toBe(true);
  });

  test("maps backend projection snapshots preserving layers, TMS metadata and FileGroups", () => {
    const projection = makeSampleProjection();
    const built = buildVaultKnowledgeGraphData({
      locale: "en",
      nodes: [],
      fileGroups: [
        {
          id: "study",
          name: "Study Group",
          colorToken: "emerald",
          memberPaths: ["notes/alpha.md"],
        },
      ],
      evidenceCards: [],
      activeNotePath: null,
      activeDocumentText: "",
      projection,
    });
    expect(built.graphData.entities.map((entity) => entity.id)).toEqual([
      "doc:d1",
      "doc:d2",
      "ent:a",
      "ent:b",
    ]);
    expect(built.graphData.facts).toHaveLength(4);
    expect(built.edgeMetaByFactIndex.map((meta) => meta.tmsStatus)).toEqual([
      "VALID",
      "VALID",
      "NEEDS_REVIEW",
      "INVALIDATED",
    ]);
    expect(built.nodeMetaByEntityId.get("doc:d1")?.clusterColorToken).toBe(
      "emerald",
    );
    expect(
      built.clusters.some(
        (cluster) =>
          cluster.clusterId === "group:study" &&
          cluster.memberNodeIds.includes("doc:d1"),
      ),
    ).toBe(true);
    expect(computeLabelLodTier(0.45)).toBe("low");
    expect(computeLabelLodTier(0.85)).toBe("medium");
    expect(computeLabelLodTier(1.4)).toBe("high");
    expect(isValidCompleteAsOfTimestamp("2026-12-10")).toBe(true);
    expect(isValidCompleteAsOfTimestamp("2026-12-10T12:")).toBe(false);
  });
});

describe("Graph layout engine", () => {
  test("computes deterministic ForceLayout2D positions and supports >220 nodes", () => {
    const count = 260;
    const entities: GraphEntity[] = Array.from({ length: count }, (_, i) => ({
      id: `n${i}`,
      type: i % 3 === 0 ? "Tag" : "Note",
      labels: { en: `Node ${i}`, "": `Node ${i}` },
    }));
    const facts: GraphFact[] = [];
    for (let i = 0; i < count; i += 1) {
      const target = (i * 7 + 3) % count;
      if (target !== i) {
        facts.push({
          source: `n${i}`,
          target: `n${target}`,
          predicate: "links_to",
        });
      }
    }
    const options = {
      entities,
      facts,
      locale: "en" as const,
      itemCustomizations: {},
      fileGroups: [],
      explorerNodeIdByEntityId: new Map<string, string>(),
      evidenceCardIdByEntityId: new Map<string, string>(),
      pathByEntityId: new Map<string, string>(),
    };
    const first = computeDeterministic2dGraphLayout(options);
    const second = computeDeterministic2dGraphLayout(options);
    expect(first.positionedNodes).toHaveLength(count);
    expect(first.positionedEdges.length).toBeGreaterThan(100);
    expect(
      first.positionedNodes.every(
        (node) => Number.isFinite(node.x) && Number.isFinite(node.y),
      ),
    ).toBe(true);
    expect(
      first.positionedNodes.slice(0, 12).map((node) => [node.x, node.y]),
    ).toEqual(
      second.positionedNodes.slice(0, 12).map((node) => [node.x, node.y]),
    );
  });

  test("supports incremental sync, pins, drag, reheat and disposal", () => {
    const engine = new GraphLayoutEngine({ seed: 7, stepBudget: 20 });
    engine.syncGraph(
      [
        { id: "a", type: "Note", labels: { en: "A", "": "A" } },
        { id: "b", type: "Note", labels: { en: "B", "": "B" } },
      ],
      [{ source: "a", target: "b", predicate: "links_to" }],
      { prewarm: false },
    );
    engine.step(50);
    const positionA = engine.getNodePosition("a");
    expect(positionA).not.toBeNull();
    engine.syncGraph(
      [
        { id: "a", type: "Note", labels: { en: "A", "": "A" } },
        { id: "b", type: "Note", labels: { en: "B", "": "B" } },
        { id: "c", type: "Note", labels: { en: "C", "": "C" } },
      ],
      [
        { source: "a", target: "b", predicate: "links_to" },
        { source: "b", target: "c", predicate: "links_to" },
      ],
      { prewarm: false },
    );
    expect(engine.getNodePosition("a")).toEqual(positionA);
    expect(engine.getNodePosition("c")).not.toBeNull();
    engine.pinNode("a", 40, 50);
    expect(engine.getNodePosition("a")).toEqual({ x: 40, y: 50 });
    expect(engine.isPinned("a")).toBe(true);
    engine.syncGraph(
      [
        { id: "a", type: "Note", labels: { en: "A", "": "A" } },
        { id: "c", type: "Note", labels: { en: "C", "": "C" } },
      ],
      [{ source: "a", target: "c", predicate: "links_to" }],
      { prewarm: false },
    );
    engine.step(50);
    expect(engine.getNodePosition("a")).toEqual({ x: 40, y: 50 });
    engine.beginDrag("c", 80, 90);
    engine.dragTo("c", 82, 92);
    expect(engine.getNodePosition("c")).toEqual({ x: 82, y: 92 });
    engine.endDrag("c", true);
    expect(engine.isPinned("c")).toBe(true);
    engine.unpinNode("c");
    expect(engine.isPinned("c")).toBe(false);
    engine.reheat(0.9);
    expect(engine.isActive).toBe(true);
    engine.step(1000);
    while (engine.isActive) {
      engine.step(1000);
    }
    expect(engine.isActive).toBe(false);
    engine.dispose();
    expect(engine.isDisposed).toBe(true);
    expect(engine.getNodePosition("a")).toBeNull();
  });
});

describe("Vault Graph runtime, hit-testing and canvas layers", () => {
  test("hit-tests nodes and edges, drag-pins, pans, wheel-zooms anchored and filters local focus", () => {
    const built = makeSyntheticBuilt();
    const viewport = new CanvasViewport({ width: 800, height: 600 });
    const runtime = new VaultGraphRuntime({
      built,
      locale: "en",
      itemCustomizations: {},
      fileGroups: [],
      activeNodeId: null,
      activeNotePath: null,
      viewport,
      prewarmIterations: 80,
      filters: { ...DEFAULT_GRAPH_FILTERS, showInvalidated: false },
    });
    try {
      for (let i = 0; i < 200 && runtime.isLayoutActive; i += 1) {
        runtime.advance(16);
      }
      runtime.fitView();
      const projection = runtime.getProjection();
      expect(projection.nodes.map((node) => node.entity.id)).toEqual([
        "a",
        "b",
        "c",
        "tag:x",
      ]);
      expect(projection.hiddenInvalidatedCount).toBe(1);
      expect(
        projection.edges.some((edge) => edge.tmsStatus === "INVALIDATED"),
      ).toBe(false);
      const nodeA = runtime.getNodeScreenGeometry("a");
      expect(nodeA).not.toBeNull();
      if (nodeA !== null) {
        expect(runtime.hitTest(nodeA.x, nodeA.y)?.kind).toBe("node");
        const before = runtime.getNodeWorldPosition("a");
        runtime.pointerDown(nodeA.x, nodeA.y, { pointerId: 1, button: 0 });
        runtime.pointerMove(nodeA.x + 27, nodeA.y + 18, 1);
        const moved = runtime.pointerUp(nodeA.x + 27, nodeA.y + 18, 1);
        expect(moved.pinnedNodeId).toBe("a");
        expect(runtime.isNodePinned("a")).toBe(true);
        expect(runtime.getNodeWorldPosition("a")).not.toEqual(before);
        expect(runtime.getTestSnapshot().pinnedNodeIds).toContain("a");
        runtime.setNodePinned("a", false);
        expect(runtime.isNodePinned("a")).toBe(false);
      }

      // Edge click activation and invalidated audit toggle.
      runtime.fitView();
      const visibleEdge = runtime
        .getProjection()
        .edges.find((edge) => edge.sourceId === "a" && edge.targetId === "b");
      expect(visibleEdge).toBeDefined();
      if (visibleEdge !== undefined) {
        const points = runtime.getEdgeScreenGeometry(visibleEdge.key);
        expect(points).not.toBeNull();
        if (points !== null) {
          const midX = (points.x1 + points.x2) / 2;
          const midY = (points.y1 + points.y2) / 2;
          runtime.pointerDown(midX, midY, { pointerId: 2, button: 0 });
          const up = runtime.pointerUp(midX, midY, 2);
          expect(up.activateEdgeKey).toBe(visibleEdge.key);
        }
      }
      runtime.setFilters({ showInvalidated: true });
      expect(
        runtime
          .getProjection()
          .edges.some((edge) => edge.tmsStatus === "INVALIDATED"),
      ).toBe(true);
      expect(runtime.getProjection().hiddenInvalidatedCount).toBe(0);

      // Background pan and anchored wheel zoom.
      const panBefore = runtime.viewport.getSnapshot();
      runtime.pointerDown(4, 4, { pointerId: 3, button: 0 });
      runtime.pointerMove(24, 34, 3);
      runtime.pointerUp(24, 34, 3);
      expect(runtime.viewport.panX).toBeCloseTo(panBefore.panX + 20, 5);
      expect(runtime.viewport.panY).toBeCloseTo(panBefore.panY + 30, 5);
      const worldBefore = runtime.viewport.screenToWorld(120, 140);
      runtime.wheel(120, 140, -120);
      const worldAfter = runtime.viewport.screenToWorld(120, 140);
      expect(worldAfter.x).toBeCloseTo(worldBefore.x, 3);
      expect(worldAfter.y).toBeCloseTo(worldBefore.y, 3);
      expect(runtime.viewport.zoom).toBeGreaterThan(1);

      // Filters: tags toggle, layer mode, and local N-hop focus.
      runtime.setFilters({ showTags: false, layerMode: "l0_l1" });
      expect(
        runtime
          .getProjection()
          .nodes.some((node) => node.entity.type === "Tag"),
      ).toBe(false);
      runtime.setFilters({
        showTags: true,
        showInvalidated: false,
        scopeMode: "local",
        localDepth: 1,
        focusedEntityId: "a",
      });
      expect(
        runtime.getProjection().nodes.map((node) => node.entity.id),
      ).toEqual(["a", "b", "tag:x"]);
      runtime.setFilters({ layerMode: "l1_only" });
      expect(runtime.getProjection().nodes).toHaveLength(0);
      runtime.setFilters({
        layerMode: "l0_l1",
        scopeMode: "global",
        focusedEntityId: null,
      });
      expect(runtime.getProjection().nodes).toHaveLength(4);

      const semanticNodes = buildGraphSemanticNodes(runtime);
      expect(semanticNodes.some((node) => node.id === "graph-node:a")).toBe(
        true,
      );
      expect(
        semanticNodes.some((node) => node.id.startsWith("graph-edge:")),
      ).toBe(true);

      const layers = createVaultGraphLayers(runtime);
      expect(layers.map((layer) => layer.id)).toEqual([
        "graph-clusters",
        "graph-edges",
        "graph-nodes",
        "graph-labels",
      ]);
      expect(layers.every((layer) => layer.getWorldBounds?.() != null)).toBe(
        true,
      );
      for (const layer of layers) {
        layer.dispose?.();
      }
    } finally {
      runtime.dispose();
      viewport.dispose();
    }
  });

  test("registers stable per-surface test hooks and clears drawing caches", () => {
    const registry = new VaultGraphTestRegistry();
    const unregister = registry.register("surface-1", {
      getSnapshot: () => ({
        surfaceId: "surface-1",
        disposed: false,
        canvas: null,
        runtime: {
          viewport: {
            panX: 0,
            panY: 0,
            zoom: 1,
            width: 800,
            height: 600,
            translation: { x: 0, y: 0, zoom: 1 },
          },
          lodTier: "medium",
          filters: DEFAULT_GRAPH_FILTERS,
          hoveredEntityId: null,
          keyboardFocusedEntityId: null,
          activeNodeId: null,
          layoutActive: false,
          pinnedNodeIds: [],
          hiddenInvalidatedCount: 0,
          allNodeCount: 0,
          allEdgeCount: 0,
          nodeCount: 0,
          edgeCount: 0,
          clusterCount: 0,
          nodes: [],
          edges: [],
          clusters: [],
        },
        themeMode: "light",
        themeKey: "key",
        reducedMotion: false,
      }),
      getNodeScreenPoint: () => null,
      getEdgeScreenPoints: () => null,
    });
    expect(registry.snapshot("surface-1")?.surfaceId).toBe("surface-1");
    unregister();
    expect(registry.get("surface-1")).toBeUndefined();
    clearGraphDrawingCaches();
  });
});

describe("Vault Graph theme, background and React panel", () => {
  test("resolves document tokens, tint colors and reduced-motion background", () => {
    const variables: Record<string, string> = {
      "--surface-canvas": "#101418",
      "--surface-panel": "#151b22",
      "--surface-elevated": "#1a222c",
      "--text-primary": "#e8edf4",
      "--text-muted": "#aab6c6",
      "--accent-primary": "#12ab34",
      "--border-subtle": "#293443",
      "--status-warning": "#f0a020",
      "--status-danger": "#e03434",
    };
    const fakeDoc = {
      documentElement: { dataset: { theme: "obsidian" } },
      defaultView: {
        getComputedStyle: () => ({
          colorScheme: "dark",
          getPropertyValue: (name: string) => variables[name] ?? "",
        }),
      },
    } as unknown as Document;
    const source = readVaultGraphThemeSource(fakeDoc);
    expect(source.mode).toBe("dark");
    const theme = resolveVaultGraphTheme(fakeDoc);
    expect(theme.mode).toBe("dark");
    expect(theme.paint.background).toBe("#101418");
    expect(theme.paint.accent).toBe("#12ab34");
    expect(resolveGraphTintColor("default", theme)).toBeNull();
    expect(resolveGraphTintColor("emerald", theme)).toBe("#149065");
    expect(resolveGraphTintColor("#abcdef", theme)).toBe("#abcdef");
    expect(getVaultGraphTranslations("zh-CN").graphMode2d).toBe("2D 平面");
    const viewport = new CanvasViewport({ width: 640, height: 480 });
    const background = new BackgroundEntity({
      viewport,
      theme,
      showGrid: true,
      showParticles: true,
      reducedMotion: true,
      animateParticles: true,
    });
    expect(background.reducedMotion).toBe(true);
    expect(background.advance(16)).toBe(false);
    background.dispose();
    viewport.dispose();
  });

  test("renders canvas surface with semantic DOM projection and no SVG/3D controls", () => {
    const inputs = makeLocalInputs();
    const html = renderToStaticMarkup(
      createElement(VaultGraphView, {
        locale: "en",
        ...inputs,
        itemCustomizations: {
          "notes/alpha.md": {
            iconKind: "emoji",
            iconValue: "🧠",
            colorToken: "emerald",
          },
        },
        activeNotePath: "notes/alpha.md",
        activeDocumentText: "Links to [[beta]] and #kvcs.",
        activeNodeId: "note-alpha",
        onSelectNode: () => undefined,
        projection: makeSampleProjection(),
      }),
    );
    expect(html).toContain('data-testid="kveria-vault-graph-canvas"');
    expect(html).toContain("data-kveria-canvas");
    expect(html).toContain('data-kveria-surface-id="vault-graph-');
    expect(html).toContain('data-testid="kveria-graph-node-doc:d1"');
    expect(html).toContain('data-testid="kveria-graph-cluster-folder:notes"');
    expect(html).toContain('data-tms-status="VALID"');
    expect(html).toContain('data-tms-status="NEEDS_REVIEW"');
    expect(html).not.toContain('data-tms-status="INVALIDATED"');
    expect(html).not.toContain('data-testid="kveria-vault-graph-svg"');
    expect(html).not.toContain('data-testid="kveria-graph-mode-3d"');
    expect(html).toContain("L1 Complete");
    expect(html).toContain("Cross-Source Study");
    expect(html).toContain('data-testid="kveria-graph-zoom-in"');
    expect(html).toContain('data-testid="kveria-graph-fit"');
  });
});
