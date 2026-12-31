import { describe, expect, test } from "bun:test";
import {
  CANVAS_DEFAULT_LAYER_IDS,
  CANVAS_LIMITS,
  CanvasCommandHistory,
  CanvasDocumentError,
  buildCanvasAgentAnnotationPlan,
  computePersistedStrokeOutline,
  computeStrokeOutline,
  computeStrokeOutlineDetailed,
  createCanvasEdge,
  createCanvasNode,
  createCanvasStroke,
  createEmptyCanvasDocument,
  createCanvasExportHooks,
  exportCanvasInkStrokes,
  hitTestInkAtPoint,
  hitTestStroke,
  isSafeRelativeVaultPath,
  isValidCanvasColor,
  migrateCanvasDocument,
  parseCanvasDocument,
  serializeCanvasDocument,
  simplifyStrokePoints,
  snapshotCanvasDocument,
  stableStringify,
  strokeIntersectsLasso,
  strokesInLasso,
  validateCanvasDocument,
  type CanvasDocument,
  type CanvasNode,
} from "../../packages/canvas/src/core.ts";
import { CanvasRuntime } from "../../packages/canvas/src/runtime.ts";
import {
  createCanvasLayers,
  CANVAS_PANEL_LAYER_IDS,
} from "../../packages/canvas/src/layers.ts";

describe("@kveria/canvas headless core", () => {
  test("creates, validates, serializes, and parses deterministic documents with default layers", () => {
    const doc = createEmptyCanvasDocument({ id: "canvas-1", title: "Board" });
    expect(doc.format).toBe("kveria.canvas");
    expect(doc.schemaVersion).toBe(2);
    expect(doc.layers.map((layer) => layer.id)).toEqual([
      CANVAS_DEFAULT_LAYER_IDS.background,
      CANVAS_DEFAULT_LAYER_IDS.default,
      CANVAS_DEFAULT_LAYER_IDS.foreground,
    ]);
    const text1 = serializeCanvasDocument(doc);
    const text2 = serializeCanvasDocument(doc);
    expect(text1).toBe(text2);
    const parsed = parseCanvasDocument(text1);
    expect(parsed.valid).toBe(true);
    expect(parsed.document).toEqual(doc);
    expect(parsed.migrated).toBe(false);
    expect(text1).not.toContain("viewport");
  });

  test("rejects invalid ids, coordinates, colors, unsafe content, and prototype pollution keys", () => {
    const base = createEmptyCanvasDocument({ id: "canvas-bad" });
    const badId = validateCanvasDocument({ ...base, id: "bad id!" });
    expect(badId.valid).toBe(false);
    expect(badId.errors.join("\n")).toContain("document.id");

    const badCoords = validateCanvasDocument({
      ...base,
      nodes: [
        {
          id: "n1",
          type: "note",
          typeVersion: 1,
          position: { x: Number.NaN, y: 0 },
          size: { width: 100, height: 80 },
          data: { text: "x" },
        },
      ],
    });
    expect(badCoords.valid).toBe(false);
    expect(badCoords.errors.join("\n")).toContain("finite");

    const badColorStroke = validateCanvasDocument({
      ...base,
      strokes: [
        {
          id: "s1",
          layerId: CANVAS_DEFAULT_LAYER_IDS.default,
          tool: "pen",
          points: [[0, 0]],
          color: "url(javascript:alert(1))",
          width: 2,
          opacity: 1,
        },
      ],
    });
    expect(badColorStroke.valid).toBe(false);
    expect(isValidCanvasColor("rgba(1, 2, 3, 0.5)")).toBe(true);
    expect(isValidCanvasColor("token:accent")).toBe(true);
    expect(isValidCanvasColor("expression(alert(1))")).toBe(false);

    const unsafeText = validateCanvasDocument({
      ...base,
      nodes: [
        createCanvasNode("note", {
          id: "n1",
          text: "<script>alert(1)</script>",
        }),
      ],
    });
    expect(unsafeText.valid).toBe(false);
    expect(unsafeText.errors.join("\n")).toContain("HTML/scripts");

    const jsUrl = validateCanvasDocument({
      ...base,
      nodes: [
        createCanvasNode("note", {
          id: "n1",
          text: "javascript:alert(1)",
        }),
      ],
    });
    expect(jsUrl.valid).toBe(false);

    const controlChars = validateCanvasDocument({
      ...base,
      nodes: [createCanvasNode("note", { id: "n1", text: "bad\u0000null" })],
    });
    expect(controlChars.valid).toBe(false);

    const polluted = JSON.parse(
      '{"__proto__":{"polluted":true},"format":"kveria.canvas","schemaVersion":1,"id":"polluted-doc"}',
    ) as unknown;
    const pollutedResult = validateCanvasDocument(polluted);
    expect(pollutedResult.valid).toBe(false);
    expect(pollutedResult.errors.join("\n")).toContain("forbidden key");
  });

  test("validates safe relative Vault resource refs and rejects absolute host paths or traversal", () => {
    expect(isSafeRelativeVaultPath("notes/demo.md")).toBe(true);
    expect(isSafeRelativeVaultPath("media/book.pdf")).toBe(true);
    expect(isSafeRelativeVaultPath("/etc/passwd")).toBe(false);
    expect(isSafeRelativeVaultPath("C:\\Users\\secret.md")).toBe(false);
    expect(isSafeRelativeVaultPath("notes/../secret.md")).toBe(false);
    expect(isSafeRelativeVaultPath("file:///etc/passwd")).toBe(false);
    expect(isSafeRelativeVaultPath("notes\\demo.md")).toBe(false);
    expect(isSafeRelativeVaultPath("~/secret")).toBe(false);

    const base = createEmptyCanvasDocument({ id: "canvas-res" });
    const valid = validateCanvasDocument({
      ...base,
      resources: [
        {
          id: "res-1",
          kind: "note",
          sourceRefId: "notes",
          path: "notes/demo.md",
          docId: "doc:demo",
          sha256: "a".repeat(64),
          span: {
            charStart: 0,
            charEnd: 10,
            quote: "quote",
            quoteSha256: "b".repeat(64),
          },
          visualAnchor: {
            anchorId: "anchor-1",
            pageOrEntry: 0,
            bbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
          },
        },
      ],
    });
    expect(valid.valid).toBe(true);
    expect(valid.document?.resources[0]?.path).toBe("notes/demo.md");

    const absolute = validateCanvasDocument({
      ...base,
      nodes: [
        createCanvasNode("vault-note", {
          id: "n1",
          reference: { sourceRefId: "notes", path: "/home/user/secret.md" },
        }),
      ],
    });
    expect(absolute.valid).toBe(false);
    expect(absolute.errors.join("\n")).toContain("safe relative Vault path");

    const traversal = validateCanvasDocument({
      ...base,
      nodes: [
        createCanvasNode("file", {
          id: "n1",
          reference: { sourceRefId: "notes", path: "../secret.md" },
        }),
      ],
    });
    expect(traversal.valid).toBe(false);
  });

  test("migration framework upgrades legacy v0, rejects future versions, and supports custom migrations", () => {
    const legacy = {
      id: "legacy-canvas",
      title: "Legacy",
      nodes: [],
      edges: [],
    };
    const migrated = migrateCanvasDocument(legacy);
    expect(migrated.valid).toBe(true);
    expect(migrated.migrated).toBe(true);
    expect(migrated.document?.schemaVersion).toBe(2);
    expect(migrated.document?.layers.length).toBe(3);

    const future = validateCanvasDocument({
      ...createEmptyCanvasDocument({ id: "future-doc" }),
      schemaVersion: 3,
    });
    expect(future.valid).toBe(false);
    expect(future.errors.join("\n")).toContain("unsupported schemaVersion");

    const custom = migrateCanvasDocument(legacy, [
      {
        id: "v0-v1",
        fromVersion: 0,
        toVersion: 1,
        migrate: (raw) => ({
          ...raw,
          format: "kveria.canvas",
          schemaVersion: 1,
          layers: [
            {
              id: "layer-default",
              name: "Default",
              order: 0,
              visible: true,
              locked: false,
              opacity: 1,
            },
          ],
          extensions: { migratedBy: "custom" },
        }),
      },
      {
        id: "custom-v1-v2",
        fromVersion: 1,
        toVersion: 2,
        migrate: (raw) => ({ ...raw, schemaVersion: 2 }),
      },
    ]);
    expect(custom.valid).toBe(true);
    expect(custom.migrated).toBe(true);
    expect(custom.document?.extensions).toEqual({ migratedBy: "custom" });
  });

  test("preserves unknown node types, unknown fields, unknown data, and extension bags across round-trips", () => {
    const base = createEmptyCanvasDocument({ id: "canvas-unknown" });
    const raw = {
      ...base,
      futureTopLevelField: { keep: true },
      nodes: [
        {
          id: "custom-1",
          type: "future-widget",
          typeVersion: 7,
          position: { x: 10, y: 20 },
          size: { width: 200, height: 100 },
          data: { payload: { value: 42 }, label: "Custom" },
          futureNodeField: "preserve-me",
          extensions: { "vendor.plugin": { mode: "advanced" } },
        },
        {
          ...createCanvasNode("note", { id: "note-1", text: "Known note" }),
          futureKnownField: ["a", "b"],
        },
      ],
      edges: [
        {
          id: "edge-1",
          typeVersion: 1,
          source: "custom-1",
          target: "note-1",
          type: "future-edge-style",
          futureEdgeField: { ok: true },
        },
      ],
    };
    const validated = validateCanvasDocument(raw);
    expect(validated.valid).toBe(true);
    const text = serializeCanvasDocument(validated.document!);
    const reparsed = parseCanvasDocument(text);
    expect(reparsed.valid).toBe(true);
    const doc = reparsed.document!;
    expect((doc as Record<string, unknown>).futureTopLevelField).toEqual({
      keep: true,
    });
    const custom = doc.nodes[0]!;
    expect(custom.type).toBe("future-widget");
    expect(custom.typeVersion).toBe(7);
    expect(custom.data).toEqual({ payload: { value: 42 }, label: "Custom" });
    expect((custom as Record<string, unknown>).futureNodeField).toBe(
      "preserve-me",
    );
    expect(custom.extensions).toEqual({
      "vendor.plugin": { mode: "advanced" },
    });
    expect((doc.nodes[1] as Record<string, unknown>).futureKnownField).toEqual([
      "a",
      "b",
    ]);
    expect((doc.edges[0] as Record<string, unknown>).futureEdgeField).toEqual({
      ok: true,
    });
    expect(doc.edges[0]?.type).toBe("future-edge-style");

    // Updating a known node preserves unknown node fields.
    const history = new CanvasCommandHistory(doc);
    const updated = history.execute({
      type: "node/update",
      id: "note-1",
      patch: { data: { text: "Updated" } },
    });
    expect(
      (updated.nodes[1] as Record<string, unknown>).futureKnownField,
    ).toEqual(["a", "b"]);
    expect(updated.nodes[1]?.data.text).toBe("Updated");
  });

  test("validates typed ports and edges, uniqueness, and layer references", () => {
    const base = createEmptyCanvasDocument({ id: "canvas-ports" });
    const source = createCanvasNode("note", {
      id: "source",
      ports: [
        { id: "out", direction: "output", dataType: "text" },
        { id: "in", direction: "input", dataType: "text" },
      ],
    });
    const target = createCanvasNode("note", { id: "target" });
    const goodEdge = createCanvasEdge("source", "target", {
      id: "e1",
      sourcePort: "out",
      targetPort: "in",
      label: "flow",
      type: "smoothstep",
    });
    const good = validateCanvasDocument({
      ...base,
      nodes: [source, target],
      edges: [goodEdge],
    });
    expect(good.valid).toBe(true);
    expect(good.document?.edges[0]?.sourcePort).toBe("out");

    const missingNode = validateCanvasDocument({
      ...base,
      nodes: [source],
      edges: [createCanvasEdge("source", "ghost", { id: "e-missing" })],
    });
    expect(missingNode.valid).toBe(false);
    expect(missingNode.errors.join("\n")).toContain("missing node");

    const missingPort = validateCanvasDocument({
      ...base,
      nodes: [source, target],
      edges: [
        createCanvasEdge("source", "target", {
          id: "e-port",
          sourcePort: "nope",
        }),
      ],
    });
    expect(missingPort.valid).toBe(false);
    expect(missingPort.errors.join("\n")).toContain("no declared port");

    const wrongDirection = validateCanvasDocument({
      ...base,
      nodes: [source, target],
      edges: [
        createCanvasEdge("source", "target", {
          id: "e-dir",
          sourcePort: "in",
        }),
      ],
    });
    expect(wrongDirection.valid).toBe(false);
    expect(wrongDirection.errors.join("\n")).toContain("output or inout");

    const duplicate = validateCanvasDocument({
      ...base,
      nodes: [source, source],
      edges: [],
    });
    expect(duplicate.valid).toBe(false);
    expect(duplicate.errors.join("\n")).toContain("duplicate node id");

    const badLayerStroke = validateCanvasDocument({
      ...base,
      strokes: [
        {
          id: "s1",
          layerId: "missing-layer",
          tool: "pen",
          points: [[0, 0]],
          color: "#000000",
          width: 2,
          opacity: 1,
        },
      ],
    });
    expect(badLayerStroke.valid).toBe(false);
    expect(badLayerStroke.errors.join("\n")).toContain("missing layer");
  });

  test("enforces runtime node, port, and stroke limits", () => {
    const base = createEmptyCanvasDocument({ id: "canvas-limits" });
    const tooManyNodes = Array.from(
      { length: CANVAS_LIMITS.maxNodes + 1 },
      (_, index) => createCanvasNode("note", { id: `n-${index}`, text: "" }),
    );
    const nodeResult = validateCanvasDocument({ ...base, nodes: tooManyNodes });
    expect(nodeResult.valid).toBe(false);
    expect(nodeResult.errors.join("\n")).toContain(
      `must not exceed ${CANVAS_LIMITS.maxNodes} nodes`,
    );

    const tooManyPorts = createCanvasNode("note", {
      id: "n-ports",
      ports: Array.from(
        { length: CANVAS_LIMITS.maxPortsPerNode + 1 },
        (_, index) => ({ id: `p-${index}`, direction: "inout" as const }),
      ),
    });
    const portResult = validateCanvasDocument({
      ...base,
      nodes: [tooManyPorts],
    });
    expect(portResult.valid).toBe(false);
    expect(portResult.errors.join("\n")).toContain("ports");

    const tooManyPoints = Array.from(
      { length: CANVAS_LIMITS.maxPointsPerStroke + 1 },
      (_, index): readonly [number, number] => [index, index],
    );
    const strokeResult = validateCanvasDocument({
      ...base,
      strokes: [
        {
          id: "s1",
          layerId: CANVAS_DEFAULT_LAYER_IDS.default,
          tool: "pen",
          points: tooManyPoints,
          color: "#000000",
          width: 2,
          opacity: 1,
        },
      ],
    });
    expect(strokeResult.valid).toBe(false);
    expect(strokeResult.errors.join("\n")).toContain(
      `must not exceed ${CANVAS_LIMITS.maxPointsPerStroke} points`,
    );

    const oversizedParse = parseCanvasDocument(
      "x".repeat(CANVAS_LIMITS.maxFileBytes + 1),
    );
    expect(oversizedParse.valid).toBe(false);
    expect(oversizedParse.errors.join("\n")).toContain("exceeds");
    expect(() =>
      computeStrokeOutline(
        Array.from({ length: 3 }, (_, index) => [index, index] as const),
        { maxPoints: 2 },
      ),
    ).toThrow(CanvasDocumentError);
  });

  test("computes deterministic stroke outlines with pressure, simulated pressure, duplicates, empty and simplified input", () => {
    expect(computeStrokeOutline([])).toEqual([]);
    const single = computeStrokeOutlineDetailed([[10, 20]], { size: 10 });
    expect(single.dotFallback).toBe(true);
    expect(single.outline.length).toBeGreaterThanOrEqual(12);
    expect(single.bounds.minX).toBeLessThan(10);
    expect(single.bounds.maxX).toBeGreaterThan(10);

    const duplicates = [
      [0, 0],
      [0, 0],
      [0, 0],
    ] as const;
    const duplicateResult = computeStrokeOutlineDetailed(duplicates, {
      size: 4,
    });
    expect(duplicateResult.dotFallback).toBe(true);

    const points = [
      [0, 0, 0.1],
      [10, 4, 0.9],
      [20, 0, 0.2],
      [30, 8, 1],
    ] as const;
    const real1 = computeStrokeOutlineDetailed(points, {
      size: 8,
      pressureMode: "real",
    });
    const real2 = computeStrokeOutlineDetailed(points, {
      size: 8,
      pressureMode: "real",
    });
    expect(real1.outline).toEqual(real2.outline);
    expect(real1.outline.length).toBeGreaterThan(4);

    const simulated = computeStrokeOutlineDetailed(points, {
      size: 8,
      pressureMode: "simulate",
    });
    expect(simulated.outline).not.toEqual(real1.outline);

    const autoReal = computeStrokeOutlineDetailed(points, { size: 8 });
    expect(autoReal.outline).toEqual(real1.outline);
    const autoSimulated = computeStrokeOutlineDetailed(
      points.map(([x, y]) => [x, y] as const),
      { size: 8 },
    );
    expect(autoSimulated.outline).not.toEqual(real1.outline);

    const dense = Array.from(
      { length: 50 },
      (_, index) => [index, Math.sin(index / 5) * 5] as const,
    );
    const simplified = simplifyStrokePoints(dense, 0.5);
    expect(simplified.length).toBeLessThan(dense.length);
    expect(simplified[0]).toEqual(dense[0]);
    expect(simplified[simplified.length - 1]).toEqual(dense[dense.length - 1]);

    expect(() => computeStrokeOutline([[Number.POSITIVE_INFINITY, 0]])).toThrow(
      CanvasDocumentError,
    );
  });

  test("supports single undoable command history, batch operations, diffs and deterministic snapshots", () => {
    const base = createEmptyCanvasDocument({ id: "canvas-history" });
    const history = new CanvasCommandHistory(base);
    const nodeA = createCanvasNode("note", {
      id: "a",
      position: { x: 0, y: 0 },
      text: "A",
    });
    const nodeB = createCanvasNode("note", {
      id: "b",
      position: { x: 100, y: 0 },
      text: "B",
    });
    history.execute({ type: "node/add", node: nodeA }, "Add A");
    history.execute({ type: "node/add", node: nodeB }, "Add B");
    const edge = createCanvasEdge("a", "b", { id: "e1", label: "edge" });
    history.execute({ type: "edge/add", edge }, "Add edge");
    expect(history.getDocument().nodes).toHaveLength(2);
    expect(history.getDocument().edges).toHaveLength(1);

    const moved = history.execute(
      {
        type: "node/move",
        moves: [
          { id: "a", x: 24, y: 24 },
          { id: "b", x: 124, y: 24 },
        ],
      },
      "Move nodes",
    );
    expect(moved.nodes[0]?.position).toEqual({ x: 24, y: 24 });
    expect(
      history
        .peekUndo()
        ?.diff.changes.some((c) => c.kind === "node" && c.action === "updated"),
    ).toBe(true);

    const prevSnapshot = snapshotCanvasDocument(history.getDocument());
    history.undo();
    expect(snapshotCanvasDocument(history.getDocument())).not.toBe(
      prevSnapshot,
    );
    expect(history.getDocument().nodes[0]?.position).toEqual({ x: 0, y: 0 });
    history.redo();
    expect(history.getDocument().nodes[0]?.position).toEqual({ x: 24, y: 24 });

    const beforeDelete = snapshotCanvasDocument(history.getDocument());
    history.execute({ type: "node/delete", ids: ["a"] }, "Delete A");
    expect(history.getDocument().nodes).toHaveLength(1);
    expect(history.getDocument().edges).toHaveLength(0);
    history.undo();
    expect(snapshotCanvasDocument(history.getDocument())).toBe(beforeDelete);

    const stroke = createCanvasStroke(
      [
        [0, 0],
        [10, 10],
      ],
      { id: "ink-1" },
    );
    history.execute({ type: "ink/add", stroke }, "Add ink");
    const batchResult = history.execute(
      {
        type: "batch",
        label: "Move and style ink",
        commands: [
          { type: "ink/move", ids: ["ink-1"], dx: 5, dy: 5 },
          {
            type: "ink/style",
            ids: ["ink-1"],
            patch: { color: "#ff0000", opacity: 0.5 },
          },
        ],
      },
      "Move and style ink",
    );
    expect(batchResult.strokes[0]?.points[0]).toEqual([5, 5]);
    expect(batchResult.strokes[0]?.color).toBe("#ff0000");
    history.undo();
    expect(history.getDocument().strokes[0]?.points[0]).toEqual([0, 0]);
    expect(history.getDocument().strokes[0]?.color).toBe(
      stableStringify("#141820").includes("141820")
        ? "#141820"
        : history.getDocument().strokes[0]?.color,
    );
    history.undo();
    expect(history.getDocument().strokes).toHaveLength(0);

    const beforeNoop = snapshotCanvasDocument(history.getDocument());
    history.execute({ type: "node/delete", ids: [] });
    expect(snapshotCanvasDocument(history.getDocument())).toBe(beforeNoop);

    expect(() =>
      history.execute({ type: "node/delete", ids: [] }),
    ).not.toThrow();
  });

  test("supports layer visibility/lock/opacity updates and stroke style/layer/move commands", () => {
    const base = createEmptyCanvasDocument({ id: "canvas-layers" });
    const history = new CanvasCommandHistory(base);
    const stroke = createCanvasStroke(
      [
        [0, 0],
        [10, 10],
      ],
      {
        id: "ink-1",
        layerId: CANVAS_DEFAULT_LAYER_IDS.foreground,
      },
    );
    const doc = history.execute({ type: "ink/add", stroke });
    expect(doc.strokes).toHaveLength(1);
    const updatedLayer = history.execute({
      type: "layer/update",
      id: CANVAS_DEFAULT_LAYER_IDS.foreground,
      patch: { visible: false, locked: true, opacity: 0.4 },
    });
    expect(
      updatedLayer.layers.find(
        (l) => l.id === CANVAS_DEFAULT_LAYER_IDS.foreground,
      )?.visible,
    ).toBe(false);
    expect(
      updatedLayer.layers.find(
        (l) => l.id === CANVAS_DEFAULT_LAYER_IDS.foreground,
      )?.locked,
    ).toBe(true);
    const restyled = history.execute({
      type: "ink/update",
      id: "ink-1",
      patch: {
        layerId: CANVAS_DEFAULT_LAYER_IDS.default,
        width: 6,
        opacity: 0.7,
        color: "#00ff00",
      },
    });
    expect(restyled.strokes[0]?.layerId).toBe(CANVAS_DEFAULT_LAYER_IDS.default);
    expect(restyled.strokes[0]?.width).toBe(6);
    expect(restyled.strokes[0]?.color).toBe("#00ff00");
  });

  test("implements Ink hit-testing, lasso selection, and object erase semantics", () => {
    const stroke = createCanvasStroke(
      [
        [0, 0],
        [10, 0],
        [20, 0],
      ],
      { id: "line", width: 4, layerId: CANVAS_DEFAULT_LAYER_IDS.default },
    );
    const other = createCanvasStroke(
      [
        [100, 100],
        [120, 100],
      ],
      { id: "far", width: 4, layerId: CANVAS_DEFAULT_LAYER_IDS.default },
    );
    expect(hitTestStroke(stroke, { x: 10, y: 1 })).toBe(true);
    expect(hitTestStroke(stroke, { x: 10, y: 20 })).toBe(false);
    const top = hitTestInkAtPoint([stroke, other], { x: 10, y: 0 });
    expect(top?.id).toBe("line");
    const overlapping = createCanvasStroke(
      [
        [0, 0],
        [20, 0],
      ],
      {
        id: "overlap",
        width: 4,
        layerId: CANVAS_DEFAULT_LAYER_IDS.default,
      },
    );
    expect(
      hitTestInkAtPoint([stroke, overlapping], { x: 10, y: 0 }, 0, {
        skipIds: new Set(["overlap"]),
      })?.id,
    ).toBe("line");
    expect(
      hitTestInkAtPoint([stroke], { x: 10, y: 0 }, 0, {
        skipIds: new Set(["line"]),
      }),
    ).toBeNull();

    const polygon = [
      { x: -5, y: -5 },
      { x: 30, y: -5 },
      { x: 30, y: 30 },
      { x: -5, y: 30 },
    ];
    expect(strokeIntersectsLasso(stroke, polygon)).toBe(true);
    expect(strokeIntersectsLasso(other, polygon)).toBe(false);
    expect(strokesInLasso([stroke, other], polygon).map((s) => s.id)).toEqual([
      "line",
    ]);

    const crossingPolygon = [
      { x: 5, y: -5 },
      { x: 8, y: -5 },
      { x: 8, y: 5 },
      { x: 5, y: 5 },
    ];
    expect(strokeIntersectsLasso(stroke, crossingPolygon)).toBe(true);
  });

  test("exposes vector export hooks and deterministic Agent annotation plans without executable content", () => {
    const base = createEmptyCanvasDocument({ id: "canvas-export" });
    const stroke = createCanvasStroke(
      [
        [0, 0, 0.2],
        [10, 10, 0.8],
      ],
      {
        id: "ink-export",
        width: 4,
        color: "#112233",
      },
    );
    const doc = validateCanvasDocument({
      ...base,
      strokes: [stroke],
    }).document!;
    const exports = exportCanvasInkStrokes(doc);
    expect(exports).toHaveLength(1);
    expect(exports[0]?.id).toBe("ink-export");
    expect(exports[0]?.points).toEqual(stroke.points);
    expect(exports[0]?.outline.length).toBeGreaterThan(0);
    expect(exports[0]?.bounds.width).toBeGreaterThan(0);
    expect(computePersistedStrokeOutline(stroke).outline).toEqual(
      exports[0]?.outline ?? [],
    );

    const hooks = createCanvasExportHooks(() => doc);
    expect(hooks.getDocument().id).toBe("canvas-export");
    expect(hooks.getVectorStrokes()).toHaveLength(1);
    expect(parseCanvasDocument(hooks.serialize()).valid).toBe(true);
    const serialized = hooks.serialize();
    expect(serialized).not.toContain('"outline"');

    const plan = buildCanvasAgentAnnotationPlan(
      {
        shape: "circle",
        box: { x: 0, y: 0, width: 40, height: 40 },
        color: "#ff0000",
        label: "Focus",
      },
      doc,
    );
    expect(plan.commands).toHaveLength(1);
    expect(plan.strokes[0]?.points.length).toBeGreaterThan(8);
    expect(plan.strokes[0]?.color).toBe("#ff0000");
    expect(plan.strokes[0]?.extensions).toEqual({
      "kveria.agent": { shape: "circle", label: "Focus" },
    });
  });

  test("synchronizes shared CanvasRuntime viewport, tool/layer state, and layer factory", () => {
    const base = createEmptyCanvasDocument({ id: "canvas-runtime" });
    const runtime = new CanvasRuntime({
      document: base,
      onDocumentChange: () => undefined,
    });
    const changes: string[] = [];
    const unsubscribe = runtime.viewport.subscribe((change) => {
      changes.push(change.reason);
    });
    runtime.viewport.setTranslation({ x: 120, y: 80, zoom: 1.5 });
    expect(runtime.viewport.getSnapshot()).toMatchObject({
      panX: 120,
      panY: 80,
      zoom: 1.5,
      translation: { x: 120, y: 80, zoom: 1.5 },
    });
    expect(changes).toContain("translation");
    expect(runtime.viewport.worldToScreen(10, 20)).toEqual({ x: 135, y: 110 });
    expect(runtime.viewport.screenToWorld(135, 110)).toEqual({ x: 10, y: 20 });

    runtime.setToolMode("pen");
    expect(runtime.getToolMode()).toBe("pen");
    runtime.execute({
      type: "layer/update",
      id: CANVAS_DEFAULT_LAYER_IDS.default,
      patch: { locked: true },
    });
    expect(runtime.canDrawOnActiveLayer()).toBe(false);
    const snapshot = runtime.getTestSnapshot();
    expect(snapshot.toolMode).toBe("pen");
    expect(snapshot.activeLayerId).toBe(CANVAS_DEFAULT_LAYER_IDS.default);
    expect(snapshot.canUndo).toBe(true);

    const layers = createCanvasLayers(runtime);
    expect(layers.map((layer) => layer.id)).toEqual([
      CANVAS_PANEL_LAYER_IDS.pdfBackdrop,
      CANVAS_PANEL_LAYER_IDS.ink,
      CANVAS_PANEL_LAYER_IDS.hud,
    ]);
    expect(layers[0]?.order).toBeLessThan(layers[1]?.order ?? 0);
    expect(layers[1]?.order).toBeLessThan(layers[2]?.order ?? 0);
    unsubscribe();
    runtime.dispose();
  });
});
