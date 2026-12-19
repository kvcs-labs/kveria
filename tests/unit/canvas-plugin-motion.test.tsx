import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createCanvasNode,
  createEmptyCanvasDocument,
  evaluateCanvasMotion,
  findCanvasPluginMotionNode,
  invokeCanvasPluginMotionNode,
  listCanvasPluginMotionNodes,
  normalizeCanvasPluginMotionDescriptors,
  pluginMotionDescriptorAllowsMode,
  validateCanvasDocument,
  type CanvasPluginMotionHost,
  type CanvasPluginMotionInvokeRequest,
} from "../../packages/canvas/src/core.ts";
import {
  CanvasPanel,
  getCanvasTranslations,
} from "../../packages/canvas/src/index.ts";
import {
  createWorkbenchStore,
  type KveriaRendererBridge,
} from "../../packages/workbench-state/src/index.ts";
import {
  EXAMPLE_GENERATOR_MOTION_NODE,
  EXAMPLE_MOTION_PLUGIN_ID,
  runExampleMotionNode,
} from "../fixtures/plugin-motion-example.ts";

function makeDescriptor() {
  return normalizeCanvasPluginMotionDescriptors([
    {
      pluginId: EXAMPLE_MOTION_PLUGIN_ID,
      pluginName: "Example Motion Plugin",
      pluginVersion: "0.1.0",
      node: EXAMPLE_GENERATOR_MOTION_NODE,
      grantedCapabilities: ["vault:read"],
    },
  ])[0]!;
}

describe("Canvas plugin motion host contracts", () => {
  test("normalizes catalog descriptors and resolves roles/nodes deterministically", () => {
    const descriptors = normalizeCanvasPluginMotionDescriptors([
      {
        pluginId: "com.example.motion",
        pluginName: "Example Motion Plugin",
        node: EXAMPLE_GENERATOR_MOTION_NODE,
        grantedCapabilities: ["vault:read"],
      },
      {
        pluginId: "com.example.behavior",
        node: {
          ...EXAMPLE_GENERATOR_MOTION_NODE,
          type: "com.example.behavior.bounce",
          role: "behavior",
        },
      },
    ]);
    expect(descriptors.map((item) => item.type)).toEqual([
      "com.example.motion.particles",
      "com.example.behavior.bounce",
    ]);
    expect(
      descriptors[0]?.configSchema.fields.map((field) => field.key),
    ).toEqual(["count", "color", "label"]);
    const host: CanvasPluginMotionHost = { nodes: descriptors };
    expect(
      listCanvasPluginMotionNodes(host).map((item) => item.pluginId),
    ).toEqual(["com.example.behavior", "com.example.motion"]);
    const particles = findCanvasPluginMotionNode(
      host,
      "com.example.motion",
      "com.example.motion.particles",
      1,
    );
    expect(particles?.label).toBe("Particles");
    expect(particles?.role).toBe("generator");
    expect(pluginMotionDescriptorAllowsMode(particles!, "generator")).toBe(
      true,
    );
    expect(pluginMotionDescriptorAllowsMode(particles!, "behavior")).toBe(
      false,
    );
    expect(
      pluginMotionDescriptorAllowsMode(
        { ...particles!, role: "both" },
        "behavior",
      ),
    ).toBe(true);

    const listHost: CanvasPluginMotionHost = {
      listPluginMotionNodes: () => descriptors,
    };
    expect(listCanvasPluginMotionNodes(listHost)).toHaveLength(2);
  });

  test("invokes hosts exposing either callback name and propagates failures", async () => {
    const descriptor = makeDescriptor();
    const seen: CanvasPluginMotionInvokeRequest[] = [];
    const request: CanvasPluginMotionInvokeRequest = {
      pluginId: EXAMPLE_MOTION_PLUGIN_ID,
      nodeType: "com.example.motion.particles",
      typeVersion: 1,
      mode: "generator",
      nodeId: "gen-1",
      timeMs: 100,
      frame: 3,
      fps: 30,
      durationMs: 1000,
      seed: 3,
      config: { count: 2, label: "Dot" },
    };
    const hostA: CanvasPluginMotionHost = {
      nodes: [descriptor],
      invoke: (req) => {
        seen.push(req);
        const response = runExampleMotionNode(req);
        return Promise.resolve(response as never);
      },
    };
    const resultA = await invokeCanvasPluginMotionNode(hostA, request);
    expect(seen).toHaveLength(1);
    const nodes =
      "output" in resultA
        ? (
            resultA.output as
              { readonly nodes?: readonly unknown[] } | undefined
          )?.nodes
        : undefined;
    expect(nodes?.[0]).toMatchObject({ id: "p1", title: "Dot 1" });
    const hostB: CanvasPluginMotionHost = {
      invokePluginMotionNode: () => Promise.reject(new Error("denied")),
    };
    await expect(invokeCanvasPluginMotionNode(hostB, request)).rejects.toThrow(
      "denied",
    );
  });

  test("feeds bounded plugin output into evaluateCanvasMotion and fails closed on invalid output", () => {
    const base = createEmptyCanvasDocument({ id: "plugin-motion-doc" });
    const document = validateCanvasDocument({
      ...base,
      nodes: [
        createCanvasNode("generator", {
          id: "gen-1",
          title: "Plugin Particles",
          generator: {
            engine: "plugin",
            mode: "live",
            seed: 3,
            pluginId: EXAMPLE_MOTION_PLUGIN_ID,
            nodeType: "com.example.motion.particles",
            typeVersion: 1,
            config: { count: 2, label: "Dot" },
          },
        }),
      ],
    }).document!;
    const pluginOutput = runExampleMotionNode({
      nodeType: "com.example.motion.particles",
      typeVersion: 1,
      mode: "generator",
      nodeId: "gen-1",
      timeMs: 100,
      frame: 3,
      fps: 30,
      durationMs: 1000,
      seed: 3,
      config: { count: 2, label: "Dot" },
    });
    const output = "output" in pluginOutput ? pluginOutput.output : undefined;
    const frame = evaluateCanvasMotion(document, 100, {
      pluginOutputs: { "gen-1": output },
    });
    const generated = frame.document.nodes.filter((node) =>
      node.id.startsWith("gen-1:"),
    );
    expect(generated).toHaveLength(2);
    expect(generated[0]?.extensions?.["kveria.generated"]).toMatchObject({
      engine: "plugin",
      mode: "live",
    });
    const invalid = evaluateCanvasMotion(document, 100, {
      pluginOutputs: { "gen-1": { nodes: "bad", edges: [], strokes: [] } },
    });
    expect(
      invalid.generatorErrors.some((error) => error.nodeId === "gen-1"),
    ).toBe(true);
    expect(
      invalid.document.nodes.some((node) => node.id.startsWith("gen-1:")),
    ).toBe(false);
  });

  test("CanvasPanel accepts motionHost descriptors and ships localized plugin motion strings", () => {
    const descriptor = makeDescriptor();
    const base = createEmptyCanvasDocument({ id: "plugin-panel-doc" });
    const document = validateCanvasDocument({
      ...base,
      nodes: [
        createCanvasNode("generator", {
          id: "gen-1",
          title: "Particles",
          generator: {
            engine: "plugin",
            mode: "live",
            seed: 1,
            pluginId: EXAMPLE_MOTION_PLUGIN_ID,
            nodeType: "com.example.motion.particles",
            typeVersion: 1,
            config: { count: 2 },
          },
        }),
      ],
    }).document!;
    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document,
        locale: "en",
        motionHost: {
          nodes: [descriptor],
          invoke: () =>
            Promise.resolve({ output: { nodes: [], edges: [], strokes: [] } }),
        },
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('data-testid="kveria-canvas-node-gen-1"');
    expect(html).toContain("Particles");
    expect(html).not.toContain("dangerouslySetInnerHTML");
    const en = getCanvasTranslations("en");
    const zh = getCanvasTranslations("zh-CN");
    expect(en.canvasGeneratorPluginNotFound).toContain("descriptor");
    expect(en.canvasGeneratorPluginFieldInvalid).toContain("field");
    expect(zh.canvasGeneratorPluginRoleDenied).toContain("生成器");
    expect(zh.canvasGeneratorPluginFieldsLabel).toContain("配置字段");
    expect(zh.canvasGeneratorPluginJsonInvalid).toContain("JSON");
  });

  test("workbench bridge refresh propagates active motionNodes descriptors and invoke hook type", async () => {
    const descriptor = makeDescriptor();
    const bridge = {
      listPlugins: () =>
        Promise.resolve({
          profileId: "default",
          globalPluginsEnabled: true,
          airGapped: false,
          plugins: [],
        }),
      getActivePluginContributions: () =>
        Promise.resolve({
          catalog: {
            llmProviders: [],
            fileViewers: [],
            ingestors: [],
            tools: [],
            graphDefaults: [],
            canvasNodes: [],
            motionNodes: [
              {
                pluginId: EXAMPLE_MOTION_PLUGIN_ID,
                pluginName: "Example Motion Plugin",
                pluginVersion: "0.1.0",
                runtime: "js-utility" as const,
                node: { ...descriptor, requiredCapabilities: ["vault:read"] },
                grantedCapabilities: ["vault:read"],
              },
            ],
          },
          viewerHints: [],
        }),
      invokePluginMotionNode: () =>
        Promise.resolve({
          output: { nodes: [], edges: [], strokes: [], tracks: [] },
        }),
    };
    const store = createWorkbenchStore(
      { isFirstLaunch: false, locale: "en" },
      { getBridge: () => bridge as unknown as KveriaRendererBridge },
    );
    await store.getState().refreshPluginsFromBridge();
    expect(
      store
        .getState()
        .activePluginContributions.motionNodes?.map((entry) => entry.node.type),
    ).toEqual(["com.example.motion.particles"]);
  });
});
