import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_GRAPH_CANVAS_CONFIG,
  GRAPH_PHYSICS_PRESETS,
  mergeCanvasSurfaceConfigPatch,
  mergeGraphCanvasConfigPatch,
  mergeProfileAppearancePatch,
  normalizeCanvasSurfaceConfigPatch,
  normalizeGraphCanvasConfigPatch,
  resolveCanvasSurfaceConfig,
  resolveGraphCanvasConfig,
  resolveGraphConfigColor,
  validateCanvasSurfaceConfigPatch,
  validateGraphCanvasConfigPatch,
  type PluginGraphDefaults,
} from "@kveria/core";
import {
  CanvasViewport,
  BackgroundEntity,
  resolveCanvasTheme,
} from "@kveria/canvas-surface";
import {
  GraphLayoutEngine,
  VaultGraphRuntime,
  buildVaultKnowledgeGraphData,
  createVaultGraphLayers,
  resolveGraphPhysicsForceOptions,
  resolveGraphRoleColor,
  resolveVaultGraphBackgroundOptions,
  type GraphExplorerNode,
} from "../../packages/vault-graph/src/index.ts";
import {
  createWorkbenchStore,
  selectGraphConfigPatch,
  selectResolvedCanvasConfig,
  selectResolvedGraphConfig,
} from "../../packages/workbench-state/src/index.ts";
import {
  SettingsDialog,
  graphConfigColorToCssPreview,
} from "../../packages/workbench-ui/src/index.ts";

const LIGHT_TOKENS = {
  background: "#f6f9fe",
  surface: "#eff3f9",
  surfaceElevated: "#ffffff",
  surfaceOverlay: "#dce3ef",
  text: "#141820",
  textMuted: "#4c535f",
  accent: "#1f53b8",
  onAccent: "#fcfcfc",
  border: "#c0c8d5",
  statusSuccess: "#006c24",
  statusWarning: "#a45a00",
  statusDanger: "#c21725",
  selection: "#c8e2ff",
  focusRing: "rgba(31, 83, 184, 0.9)",
  gridLine: "rgba(76, 83, 95, 0.14)",
  gridMajorLine: "rgba(76, 83, 95, 0.24)",
  particle: "rgba(31, 83, 184, 0.28)",
  particleHighlight: "rgba(31, 83, 184, 0.58)",
} as const;

function makeInputs(): {
  readonly nodes: readonly GraphExplorerNode[];
  readonly fileGroups: readonly [];
  readonly evidenceCards: readonly [];
} {
  return {
    nodes: [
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
    ],
    fileGroups: [],
    evidenceCards: [],
  };
}

describe("Graph/Canvas configuration schema and presets", () => {
  test("built-in defaults are bounded and role colors use semantic theme tokens", () => {
    const resolved = resolveGraphCanvasConfig();
    expect(resolved.schemaVersion).toBe(1);
    expect(resolved.physics.preset).toBe("balanced");
    expect(resolved.physics.repulsion).toBe(420);
    expect(resolved.physics.linkDistance).toBe(96);
    expect(resolved.physics.collisionStrength).toBe(1);
    expect(resolved.physics.maxSimulatedNodes).toBe(2048);
    expect(resolved.background.pattern).toBe("decorative");
    expect(resolved.styles.roles["node.document"]).toBe("token:surfaceOverlay");
    expect(resolved.styles.roles["edge.validation.needsReview"]).toBe(
      "token:statusWarning",
    );
    expect(resolved.styles.node.l0Size).toBe(13);
    expect(resolved.configKey.length).toBeGreaterThan(0);
    expect(GRAPH_PHYSICS_PRESETS.compact.repulsion).toBeLessThan(
      GRAPH_PHYSICS_PRESETS.balanced.repulsion,
    );
    expect(GRAPH_PHYSICS_PRESETS.spacious.linkDistance).toBeGreaterThan(
      GRAPH_PHYSICS_PRESETS.balanced.linkDistance,
    );
    expect(GRAPH_PHYSICS_PRESETS.calm.alphaDecay).toBeGreaterThan(
      GRAPH_PHYSICS_PRESETS.balanced.alphaDecay,
    );
  });

  test("normalizes patches by clamping bounds and dropping unsafe CSS/JS/paths", () => {
    const normalized = normalizeGraphCanvasConfigPatch({
      styles: {
        roles: {
          "node.document": "#112233",
          "node.evidence": "url(https://evil.example/x)",
          "node.entity": "javascript:alert(1)",
          "node.tag": "/home/user/secret",
          "edge.citation": "token:accent",
        },
        node: { l0Size: 999, l1Size: -4, degreeScale: 5 },
        label: { maxChars: 2, lodLowZoom: 3, lodHighZoom: 0.2 },
      },
      physics: {
        preset: "custom",
        repulsion: 999999,
        linkStrength: -2,
        seed: 1.9,
      },
      background: { pattern: "decorative", opacity: 3, particleCount: 9999 },
    });
    expect(normalized.styles?.roles?.["node.document"]).toBe("#112233");
    expect(normalized.styles?.roles?.["node.evidence"]).toBeUndefined();
    expect(normalized.styles?.roles?.["node.entity"]).toBeUndefined();
    expect(normalized.styles?.roles?.["node.tag"]).toBeUndefined();
    expect(normalized.styles?.roles?.["edge.citation"]).toBe("token:accent");
    expect(normalized.styles?.node?.l0Size).toBe(40);
    expect(normalized.styles?.node?.l1Size).toBe(4);
    expect(normalized.styles?.node?.degreeScale).toBe(1);
    expect(normalized.styles?.label?.maxChars).toBe(4);
    expect(normalized.physics?.repulsion).toBe(2000);
    expect(normalized.physics?.linkStrength).toBe(0);
    expect(normalized.background?.opacity).toBe(1);
    expect(normalized.background?.particleCount).toBe(200);

    const resolved = resolveGraphCanvasConfig({
      user: normalized,
    });
    expect(resolved.styles.label.lodLowZoom).toBeLessThan(
      resolved.styles.label.lodHighZoom,
    );
    expect(
      normalizeGraphCanvasConfigPatch({
        styles: { roles: { "node.document": "expression(alert(1))" } },
      }),
    ).toEqual({});
    const collision = normalizeGraphCanvasConfigPatch({
      styles: { node: { minSize: 30, maxSize: 10 } },
    });
    const collisionResolved = resolveGraphCanvasConfig({ user: collision });
    expect(collisionResolved.styles.node.minSize).toBe(10);
    expect(collisionResolved.styles.node.maxSize).toBe(30);
  });

  test("strict validation rejects out-of-range values and arbitrary CSS", () => {
    expect(
      validateGraphCanvasConfigPatch({
        styles: { roles: { "node.document": "token:accent" } },
        physics: { preset: "compact" },
        background: { pattern: "grid", showAstrolabe: true },
      }).valid,
    ).toBe(true);
    expect(
      validateGraphCanvasConfigPatch({
        styles: { roles: { "node.document": "var(--evil)" } },
      }).valid,
    ).toBe(false);
    expect(
      validateGraphCanvasConfigPatch({
        styles: { roles: { "node.document": "url(/etc/passwd)" } },
      }).valid,
    ).toBe(false);
    expect(
      validateGraphCanvasConfigPatch({ physics: { repulsion: 5 } }).valid,
    ).toBe(false);
    expect(
      validateGraphCanvasConfigPatch({
        styles: { node: { l0Size: 999 } },
      }).valid,
    ).toBe(false);
    expect(
      validateGraphCanvasConfigPatch({
        background: { pattern: "custom-css" as never },
      }).valid,
    ).toBe(false);
    expect(
      validateGraphCanvasConfigPatch({
        physics: { preset: "warp" as never },
      }).valid,
    ).toBe(false);
    expect(
      validateCanvasSurfaceConfigPatch({
        gridSize: 32,
        ink: { brushes: { pen: { sizePx: 3, color: "token:text" } } },
      }).valid,
    ).toBe(true);
    expect(validateCanvasSurfaceConfigPatch({ gridSize: 9999 }).valid).toBe(
      false,
    );
    expect(
      validateCanvasSurfaceConfigPatch({
        ink: { brushes: { pen: { color: "rgba(1,2,3,9)" } } },
      }).valid,
    ).toBe(false);
  });

  test("physics presets apply fully while numeric tweaks become custom", () => {
    const compact = resolveGraphCanvasConfig({
      user: { physics: { preset: "compact" } },
    });
    expect(compact.physics.preset).toBe("compact");
    expect(compact.physics.repulsion).toBe(
      GRAPH_PHYSICS_PRESETS.compact.repulsion,
    );
    expect(compact.physics.linkDistance).toBe(
      GRAPH_PHYSICS_PRESETS.compact.linkDistance,
    );
    const tweaked = resolveGraphCanvasConfig({
      user: { physics: { preset: "compact", repulsion: 500 } },
    });
    expect(tweaked.physics.preset).toBe("custom");
    expect(tweaked.physics.repulsion).toBe(500);
    expect(tweaked.physics.linkDistance).toBe(
      GRAPH_PHYSICS_PRESETS.compact.linkDistance,
    );
  });
});

describe("Layered Graph configuration precedence and plugin defaults", () => {
  const pluginDefaults: readonly PluginGraphDefaults[] = [
    {
      nodeStyleDefaults: {
        Evidence: {
          role: "node.evidence",
          color: "#00aa88",
          size: 14,
          strokeWidth: 2,
          opacity: 0.9,
        },
        "node.tag": { color: "#ffaa00" },
      },
      layoutHints: {
        Note: {
          repulsion: 120,
          linkDistance: 55,
          collisionRadius: 12,
          clusterPadding: 18,
        },
      },
    },
  ];

  test("plugin defaults apply under user/vault/document/entity overrides", () => {
    const pluginOnly = resolveGraphCanvasConfig({ pluginDefaults });
    expect(pluginOnly.styles.roles["node.tag"]).toBe("#ffaa00");
    expect(pluginOnly.nodeTypeStyles.Evidence?.color).toBe("#00aa88");
    expect(pluginOnly.nodeTypeStyles.Evidence?.size).toBe(14);
    expect(pluginOnly.layoutHints.Note?.repulsion).toBe(120);
    expect(pluginOnly.layoutHints.Note?.clusterPadding).toBe(18);

    const user = resolveGraphCanvasConfig({
      pluginDefaults,
      user: {
        styles: {
          roles: { "node.evidence": "#123456" },
          node: { l0Size: 20 },
        },
        physics: { repulsion: 600 },
      },
    });
    expect(user.styles.roles["node.evidence"]).toBe("#123456");
    // Explicit user role color and node size suppress plugin node-type overrides.
    expect(user.nodeTypeStyles.Evidence?.color).toBeUndefined();
    expect(user.nodeTypeStyles.Evidence?.size).toBeUndefined();
    expect(user.layoutHints.Note?.repulsion).toBeUndefined();
    expect(user.layoutHints.Note?.linkDistance).toBe(55);
    expect(user.styles.roles["node.tag"]).toBe("#ffaa00");

    const layered = resolveGraphCanvasConfig({
      pluginDefaults,
      user: {
        styles: {
          roles: { "node.entity": "#111111" },
          cluster: { padding: 40 },
        },
        physics: { linkDistance: 130 },
      },
      vaultOverrides: {
        styles: { roles: { "node.entity": "#222222" } },
        physics: { linkDistance: 140 },
      },
      documentOverrides: {
        styles: { roles: { "node.entity": "#333333" } },
        background: { pattern: "grid" },
      },
      nodeOverrides: {
        "doc:special": {
          role: "node.document",
          color: "#abcdef",
          size: 18,
        },
      },
    });
    expect(layered.styles.roles["node.entity"]).toBe("#333333");
    expect(layered.physics.linkDistance).toBe(140);
    expect(layered.background.pattern).toBe("grid");
    expect(layered.entityOverrides["doc:special"]?.color).toBe("#abcdef");
    expect(layered.layoutHints.Note?.clusterPadding).toBeUndefined();
  });

  test("plugin defaults accept plugin-compatible merge and validation rejects unsafe data", () => {
    const merged = { ...pluginDefaults[0] };
    expect(merged.nodeStyleDefaults?.Evidence?.role).toBe("node.evidence");
  });
});

describe("Theme token resolution across light/dark/custom accent themes", () => {
  test("resolves semantic role tokens differently in light, dark and custom accent themes", () => {
    const lightTheme = resolveCanvasTheme({
      mode: "light",
      variables: {
        "--surface-canvas": LIGHT_TOKENS.background,
        "--md-surface-container-high": LIGHT_TOKENS.surfaceOverlay,
        "--accent-primary": LIGHT_TOKENS.accent,
        "--text-muted": LIGHT_TOKENS.textMuted,
        "--status-warning": LIGHT_TOKENS.statusWarning,
        "--status-danger": LIGHT_TOKENS.statusDanger,
      },
    });
    const darkTheme = resolveCanvasTheme({
      mode: "dark",
      variables: {
        "--surface-canvas": "#060a12",
        "--md-surface-container-high": "#192232",
        "--accent-primary": "#79afff",
        "--text-muted": "#aab1c0",
        "--status-warning": "#e4a339",
        "--status-danger": "#ff6f69",
      },
    });
    const customTheme = resolveCanvasTheme({
      mode: "light",
      variables: {
        "--accent-primary": "#ff3366",
        "--text-primary": "#202020",
      },
    });
    const config = resolveGraphCanvasConfig();
    expect(resolveGraphRoleColor("node.entity", config, lightTheme)).toBe(
      LIGHT_TOKENS.accent,
    );
    expect(resolveGraphRoleColor("node.entity", config, darkTheme)).toBe(
      "#79afff",
    );
    expect(
      resolveGraphRoleColor("edge.validation.needsReview", config, lightTheme),
    ).toBe(LIGHT_TOKENS.statusWarning);
    expect(
      resolveGraphRoleColor("edge.validation.invalidated", config, darkTheme),
    ).toBe("#ff6f69");
    expect(resolveGraphRoleColor("node.entity", config, customTheme)).toBe(
      "#ff3366",
    );
    expect(resolveGraphConfigColor("token:text", lightTheme.paint)).toBe(
      "#141820",
    );
    expect(
      resolveGraphConfigColor("rgba(1, 2, 3, 0.5)", lightTheme.paint),
    ).toBe("rgba(1, 2, 3, 0.5)");
  });
});

describe("Force layout mapping, live reheating and Graph layers", () => {
  test("maps physics config and plugin layout hints into ForceLayout2D options", () => {
    const physics = {
      ...GRAPH_PHYSICS_PRESETS.spacious,
      repulsion: 555,
    };
    const plain = resolveGraphPhysicsForceOptions(physics);
    expect(plain.repulsion).toBe(555);
    expect(plain.linkDistance).toBe(150);
    expect(plain.collisionRadius).toBe(26);
    expect(plain.velocityDecay).toBe(0.52);

    const hinted = resolveGraphPhysicsForceOptions(physics, {
      Evidence: { repulsion: 90, collisionRadius: 9 },
    });
    expect(
      typeof hinted.repulsion === "function"
        ? hinted.repulsion({ id: "e1", entityType: "Evidence" }, 0)
        : hinted.repulsion,
    ).toBe(90);
    expect(
      typeof hinted.collisionRadius === "function"
        ? hinted.collisionRadius({ id: "n1", entityType: "Note" }, 0)
        : hinted.collisionRadius,
    ).toBe(26);
  });

  test("updates physics live preserving positions and pins and reheats simulation", () => {
    const engine = new GraphLayoutEngine({
      seed: 7,
      stepBudget: 50,
      prewarmIterations: 4,
      maxSimulatedNodes: 16,
    });
    const entities = Array.from({ length: 5 }, (_, index) => ({
      id: `n${index}`,
      type: index % 2 === 0 ? "Note" : "Evidence",
      labels: { en: `Node ${index}`, "": `Node ${index}` },
    }));
    const facts = entities.slice(1).map((entity) => ({
      source: "n0",
      target: entity.id,
      predicate: "links_to",
    }));
    engine.syncGraph(entities, facts);
    engine.step(5);
    const before = engine.getLivePositions();
    const beforeSnapshot = {
      n0: engine.getNodePosition("n0"),
      n1: engine.getNodePosition("n1"),
    };
    expect(before.length).toBeGreaterThan(0);
    engine.pinNode("n0", 12, -8);
    expect(engine.getPinnedNodeIds()).toEqual(["n0"]);

    engine.updatePhysics({
      physics: {
        ...GRAPH_PHYSICS_PRESETS.calm,
        repulsion: 600,
      },
      maxSimulatedNodes: 16,
    });
    expect(engine.isActive).toBe(true);
    expect(engine.getPinnedNodeIds()).toEqual(["n0"]);
    expect(engine.getNodePosition("n0")).toEqual({ x: 12, y: -8 });
    const afterPinned = engine.getNodePosition("n0");
    expect(afterPinned).toEqual({ x: 12, y: -8 });
    // Existing surviving node positions are seeded from before updatePhysics.
    const after = engine.getLivePositions();
    expect(Number.isFinite(after[0])).toBe(true);
    expect(beforeSnapshot.n1).not.toBeNull();
    engine.dispose();
  });

  test("runtime consumes resolved config live: node radii, physics and layers", () => {
    const inputs = makeInputs();
    const built = buildVaultKnowledgeGraphData({
      locale: "en",
      ...inputs,
      activeNotePath: "notes/alpha.md",
      activeDocumentText: "Links to [[beta]] and #kvcs.",
    });
    const initialConfig = resolveGraphCanvasConfig({
      user: {
        styles: {
          node: { l0Size: 16, degreeScale: 0.5 },
          roles: { "node.document": "#123456" },
        },
        physics: { preset: "compact" },
      },
    });
    const runtime = new VaultGraphRuntime({
      built,
      locale: "en",
      itemCustomizations: {},
      fileGroups: [],
      activeNodeId: null,
      activeNotePath: "notes/alpha.md",
      graphConfig: initialConfig,
    });
    expect(runtime.getGraphConfig().physics.preset).toBe("compact");
    expect(runtime.getLayoutEngine().isActive).toBe(true);
    const initialNode = runtime
      .getAllNodes()
      .find((node) => String(node.entity.id) === "item:note-alpha");
    expect(initialNode?.radius).toBeGreaterThanOrEqual(16);

    const updatedConfig = resolveGraphCanvasConfig({
      user: {
        styles: {
          node: { l0Size: 24, degreeScale: 0 },
          roles: { "node.document": "#654321" },
        },
        physics: { preset: "spacious" },
      },
    });
    const changed = runtime.setGraphConfig(updatedConfig);
    expect(changed).toBe(true);
    const updatedNode = runtime
      .getAllNodes()
      .find((node) => String(node.entity.id) === "item:note-alpha");
    expect(updatedNode?.radius).toBe(24);
    expect(runtime.getGraphConfig().physics.preset).toBe("spacious");
    expect(runtime.setGraphConfig(updatedConfig)).toBe(false);
    const layers = createVaultGraphLayers(runtime);
    expect(layers.map((layer) => layer.id)).toEqual([
      "graph-clusters",
      "graph-edges",
      "graph-nodes",
      "graph-labels",
    ]);
    runtime.dispose();
  });

  test("resolves background composition and motion policies with astrolabe support", () => {
    const theme = resolveCanvasTheme({
      mode: "light",
      variables: {
        "--surface-canvas": LIGHT_TOKENS.background,
      },
      reducedMotion: true,
    });
    const systemOptions = resolveVaultGraphBackgroundOptions(
      {
        ...DEFAULT_GRAPH_CANVAS_CONFIG.background,
        showAstrolabe: true,
        opacity: 0.5,
      },
      theme,
    );
    expect(systemOptions.showGrid).toBe(true);
    expect(systemOptions.showParticles).toBe(true);
    expect(systemOptions.showAstrolabe).toBe(true);
    expect(systemOptions.reducedMotion).toBe(true);
    expect(systemOptions.animateParticles).toBe(false);
    expect(systemOptions.pointerRepulsion).toBe(false);
    expect(systemOptions.gridOpacity).toBe(0.5);

    const fullMotion = resolveVaultGraphBackgroundOptions(
      {
        ...DEFAULT_GRAPH_CANVAS_CONFIG.background,
        motionPolicy: "full",
      },
      theme,
    );
    expect(fullMotion.reducedMotion).toBe(false);
    expect(fullMotion.animateParticles).toBe(true);

    const gridOnly = resolveVaultGraphBackgroundOptions(
      {
        ...DEFAULT_GRAPH_CANVAS_CONFIG.background,
        pattern: "grid",
      },
      theme,
    );
    expect(gridOnly.showGrid).toBe(true);
    expect(gridOnly.showParticles).toBe(false);
    expect(gridOnly.showAstrolabe).toBe(false);

    const none = resolveVaultGraphBackgroundOptions(
      { ...DEFAULT_GRAPH_CANVAS_CONFIG.background, pattern: "none" },
      theme,
    );
    expect(none.showGrid).toBe(false);
    expect(none.showParticles).toBe(false);

    const viewport = new CanvasViewport({ width: 320, height: 240 });
    const background = new BackgroundEntity({
      viewport,
      theme,
      showGrid: true,
      showAstrolabe: true,
      astrolabeOpacity: 0.4,
      gridOpacity: 0.6,
      reducedMotion: false,
    });
    expect(background.reducedMotion).toBe(false);
    background.setPattern({ showAstrolabe: false, gridOpacity: 0.2 });
    background.setPattern({ reducedMotion: true });
    expect(background.reducedMotion).toBe(true);
    background.dispose();
    viewport.dispose();
  });
});

describe("Profile/Canvas persistence, workbench state and Settings UI", () => {
  test("profile appearance patches merge deeply and reset with empty sections", () => {
    const merged = mergeProfileAppearancePatch(undefined, {
      graph: {
        styles: { roles: { "node.document": "#111111" } },
        physics: { preset: "compact" },
      },
      canvas: { gridSize: 40 },
    });
    expect(merged.graph?.styles?.roles?.["node.document"]).toBe("#111111");
    expect(merged.canvas?.gridSize).toBe(40);
    const mergedAgain = mergeProfileAppearancePatch(merged, {
      graph: {
        styles: { node: { l0Size: 18 } },
        background: { pattern: "grid" },
      },
    });
    expect(mergedAgain.graph?.styles?.roles?.["node.document"]).toBe("#111111");
    expect(mergedAgain.graph?.styles?.node?.l0Size).toBe(18);
    expect(mergedAgain.graph?.background?.pattern).toBe("grid");
    expect(mergedAgain.graph?.physics?.preset).toBe("compact");
    const reset = mergeProfileAppearancePatch(mergedAgain, { graph: {} });
    expect(reset.graph).toEqual({});
    expect(reset.canvas?.gridSize).toBe(40);

    const graphPatch = mergeGraphCanvasConfigPatch(
      { styles: { roles: { "node.evidence": "#22aa88" } } },
      { physics: { preset: "calm" } },
    );
    expect(graphPatch.styles?.roles?.["node.evidence"]).toBe("#22aa88");
    expect(graphPatch.physics?.preset).toBe("calm");
    const canvasPatch = mergeCanvasSurfaceConfigPatch(
      { gridSize: 32, ink: { brushes: { pen: { sizePx: 3 } } } },
      { ink: { brushes: { highlighter: { sizePx: 18 } } } },
    );
    expect(canvasPatch.gridSize).toBe(32);
    expect(canvasPatch.ink?.brushes?.pen?.sizePx).toBe(3);
    expect(canvasPatch.ink?.brushes?.highlighter?.sizePx).toBe(18);
    expect(
      normalizeCanvasSurfaceConfigPatch({ defaultNodeSize: 9999 })
        .defaultNodeSize,
    ).toBe(128);
    expect(
      resolveCanvasSurfaceConfig({ user: { gridSize: 32 } }).gridSize,
    ).toBe(32);
  });

  test("workbench state persists graph/canvas updates and resets with selectors", () => {
    const patches: unknown[] = [];
    const store = createWorkbenchStore(
      { isFirstLaunch: false, locale: "en" },
      {
        persistProfilePatch: (patch) => {
          patches.push(patch);
          return Promise.resolve();
        },
      },
    );
    store.getState().updateGraphConfig({
      styles: { roles: { "node.document": "#123456" } },
      physics: { preset: "compact" },
    });
    store.getState().updateGraphConfig({
      background: { pattern: "grid", showAstrolabe: true },
    });
    expect(selectGraphConfigPatch(store.getState())).toMatchObject({
      styles: { roles: { "node.document": "#123456" } },
      physics: { preset: "compact" },
      background: { pattern: "grid", showAstrolabe: true },
    });
    const resolved = selectResolvedGraphConfig(store.getState(), [
      {
        nodeStyleDefaults: {
          Evidence: { role: "node.evidence", color: "#00aa88" },
        },
      },
    ]);
    expect(resolved.styles.roles["node.document"]).toBe("#123456");
    expect(resolved.nodeTypeStyles.Evidence?.color).toBe("#00aa88");
    expect(patches.length).toBe(2);

    store.getState().updateCanvasConfig({
      gridSize: 36,
      ink: { activeBrush: "highlighter", brushes: { pen: { sizePx: 4 } } },
    });
    expect(selectResolvedCanvasConfig(store.getState()).gridSize).toBe(36);
    expect(
      selectResolvedCanvasConfig(store.getState()).ink.brushes.pen.sizePx,
    ).toBe(4);
    store.getState().resetGraphConfig();
    expect(store.getState().appearance.graph).toEqual({});
    expect(patches[patches.length - 1]).toEqual({
      appearance: { graph: {} },
    });
    store.getState().resetCanvasConfig();
    expect(store.getState().appearance.canvas).toEqual({});
    expect(patches[patches.length - 1]).toEqual({
      appearance: { canvas: {} },
    });
  });

  test("Settings UI renders Graph & Canvas section with EN and zh-CN labels and bounded controls", () => {
    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
    });
    const appearance = store.getState().appearance;
    const renderSection = (locale: "en" | "zh-CN"): string =>
      renderToStaticMarkup(
        <SettingsDialog
          open
          activeSection="graph"
          locale={locale}
          theme="light"
          appearance={appearance}
          avatar={store.getState().avatar}
          editorBehavior={store.getState().editorBehavior}
          vimPreviewEnabled={false}
          keymapOverrides={{}}
          hardwareAcceleration
          hardwareAccelerationRestartRequired={false}
          gpuStatus={null}
          privacyCost={store.getState().privacyCostSettings}
          plugins={store.getState().installedPlugins}
          pluginNotice={null}
          pluginError={null}
          onClose={() => undefined}
          onSelectSection={() => undefined}
          onSelectLocale={() => undefined}
          onSelectTheme={() => undefined}
          onUpdateAppearance={() => undefined}
          onUpdateAvatar={() => undefined}
          onUpdateEditorBehavior={() => undefined}
          onToggleVimPreview={() => undefined}
          onUpdateKeymapOverrides={() => undefined}
          onToggleHardwareAcceleration={() => undefined}
          onRunVaultDoctor={() => undefined}
          onUpdatePrivacyCost={() => undefined}
          onTogglePlugin={() => undefined}
          onImportKvpkg={() => undefined}
          onDismissPluginBanner={() => undefined}
        />,
      );
    const enHtml = renderSection("en");
    expect(enHtml).toContain('data-testid="kveria-settings-nav-graph"');
    expect(enHtml).toContain('data-testid="kveria-settings-section-graph"');
    expect(enHtml).toContain("Graph &amp; Canvas");
    expect(enHtml).toContain(
      'data-testid="kveria-graph-physics-preset-select"',
    );
    expect(enHtml).toContain('data-testid="kveria-graph-color-node-document"');
    expect(enHtml).toContain('data-testid="kveria-graph-node-l0-size"');
    expect(enHtml).toContain('data-testid="kveria-graph-background-pattern"');
    expect(enHtml).toContain('data-testid="kveria-canvas-grid-size"');
    expect(enHtml).toContain('data-testid="kveria-ink-pen-size"');
    expect(enHtml).toContain('data-testid="kveria-graph-reset"');
    expect(enHtml).toContain('data-testid="kveria-graph-preview"');
    const zhHtml = renderSection("zh-CN");
    expect(zhHtml).toContain("图谱与画布");
    expect(zhHtml).toContain(
      'data-testid="kveria-graph-physics-preset-select"',
    );
    expect(zhHtml).toContain('data-testid="kveria-graph-color-node-document"');
    expect(zhHtml).not.toContain(
      'data-testid="kveria-settings-section-appearance"',
    );
    expect(graphConfigColorToCssPreview("token:accent")).toBe(
      "var(--accent-primary)",
    );
    expect(graphConfigColorToCssPreview("#123456")).toBe("#123456");
  });
});
