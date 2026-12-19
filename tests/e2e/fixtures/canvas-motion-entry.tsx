import { useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  CanvasPanel,
  normalizeCanvasPluginMotionDescriptors,
  type CanvasPluginMotionHost,
  type CanvasPluginMotionInvokeResult,
} from "../../../packages/canvas/src/index.ts";
import {
  EXAMPLE_GENERATOR_MOTION_NODE,
  EXAMPLE_MOTION_PLUGIN_ID,
  runExampleMotionNode,
} from "../../fixtures/plugin-motion-example.ts";
import {
  createCanvasEdge,
  createCanvasNode,
  createCanvasStroke,
  createEmptyCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
} from "../../../packages/canvas/src/core.ts";

const base = createEmptyCanvasDocument({ id: "canvas-motion-fixture" });
const validated = validateCanvasDocument({
  ...base,
  title: "Canvas Motion Fixture",
  nodes: [
    createCanvasNode("note", {
      id: "node-a",
      layerId: "layer-default",
      position: { x: 80, y: 110 },
      width: 220,
      height: 120,
      title: "Alpha",
      text: "First node",
      style: { opacity: 1 },
    }),
    createCanvasNode("note", {
      id: "node-b",
      layerId: "layer-default",
      position: { x: 420, y: 110 },
      width: 220,
      height: 120,
      title: "Beta",
      text: "Second node",
      style: { opacity: 1 },
    }),
  ],
  edges: [
    createCanvasEdge("node-a", "node-b", {
      id: "edge-ab",
      layerId: "layer-default",
      label: "Link",
      type: "default",
      style: { opacity: 1, stroke: "#64748b", strokeWidth: 1.5 },
    }),
  ],
  strokes: [
    createCanvasStroke(
      [
        [90, 330],
        [210, 360],
        [340, 320],
        [490, 350],
      ],
      {
        id: "stroke-1",
        layerId: "layer-default",
        color: "#2563eb",
        width: 4,
        opacity: 1,
      },
    ),
  ],
}).document;
if (validated === null) {
  throw new Error("Motion fixture document failed validation.");
}
const initialDocument: CanvasDocument = validated;

const pluginGeneratorDocument = (() => {
  const candidate = validateCanvasDocument({
    ...base,
    title: "Plugin Generator Fixture",
    nodes: [
      createCanvasNode("generator", {
        id: "plugin-gen",
        position: { x: 120, y: 120 },
        width: 300,
        height: 200,
        title: "Plugin Particles",
        generator: {
          engine: "plugin",
          mode: "live",
          seed: 3,
          pluginId: "com.example.motion",
          nodeType: "com.example.motion.particles",
          typeVersion: 1,
          config: { count: 4 },
        },
      }),
    ],
    edges: [],
    strokes: [],
  }).document;
  if (candidate === null) {
    throw new Error("Plugin generator fixture failed validation.");
  }
  return candidate;
})();

type FixtureMotionHostMode = "ok" | "deny" | "invalid" | "stale";

interface MotionFixtureWindow {
  __kveriaCanvasMotionFixture?: {
    readonly getDocument: () => CanvasDocument;
    readonly setDocument: (document: CanvasDocument) => void;
    readonly loadPluginGeneratorDocument: () => void;
    readonly setMotionHostMode: (mode: FixtureMotionHostMode | null) => void;
  };
}

function App(): ReactNode {
  const [document, setDocument] = useState<CanvasDocument>(initialDocument);
  const [motionHostMode, setMotionHostMode] =
    useState<FixtureMotionHostMode | null>(null);
  const motionCallCountRef = useRef(0);
  const motionHost = useMemo<CanvasPluginMotionHost | undefined>(() => {
    if (motionHostMode === null) {
      return undefined;
    }
    return {
      nodes: normalizeCanvasPluginMotionDescriptors([
        {
          pluginId: EXAMPLE_MOTION_PLUGIN_ID,
          pluginName: "Example Motion Plugin",
          pluginVersion: "0.1.0",
          node: EXAMPLE_GENERATOR_MOTION_NODE,
          grantedCapabilities: ["vault:read"],
        },
      ]),
      invoke: async (request) => {
        motionCallCountRef.current += 1;
        if (motionHostMode === "deny") {
          throw new Error("CAPABILITY_DENIED: plugin motion node denied.");
        }
        if (motionHostMode === "invalid") {
          return {
            output: {
              nodes: "invalid",
              edges: [],
              strokes: [],
            } as unknown as NonNullable<
              CanvasPluginMotionInvokeResult["output"]
            >,
          };
        }
        if (motionHostMode === "stale" && motionCallCountRef.current === 1) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          return {
            output: {
              nodes: [
                {
                  id: "p1",
                  type: "note",
                  x: 10,
                  y: 10,
                  width: 140,
                  height: 88,
                  title: "Stale",
                },
              ],
              edges: [],
              strokes: [],
              tracks: [],
            },
          };
        }
        const response = runExampleMotionNode({
          nodeType: request.nodeType,
          typeVersion: request.typeVersion,
          mode: request.mode,
          nodeId: request.nodeId,
          timeMs: request.timeMs,
          frame: request.frame,
          fps: request.fps,
          durationMs: request.durationMs,
          seed: request.seed,
          config: request.config,
        });
        if ("output" in response) {
          return { output: response.output, usage: response.usage };
        }
        return response;
      },
    };
  }, [motionHostMode]);
  const fixtureWindow = window as unknown as MotionFixtureWindow;
  fixtureWindow.__kveriaCanvasMotionFixture = {
    getDocument: () => document,
    setDocument: (next) => setDocument(next),
    loadPluginGeneratorDocument: () => setDocument(pluginGeneratorDocument),
    setMotionHostMode: (mode) => {
      motionCallCountRef.current = 0;
      setMotionHostMode(mode);
    },
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        <CanvasPanel
          surfaceId="motion-surface"
          document={document}
          locale="en"
          motionHost={motionHost}
          onChange={(next) => setDocument(next)}
          onExportCanvas={async (request) => {
            try {
              const key = "__kveriaCanvasMotionExports";
              const raw = localStorage.getItem(key);
              const existing =
                raw !== null
                  ? (JSON.parse(raw) as Record<string, unknown>)
                  : {};
              existing[request.fileName] = request;
              localStorage.setItem(key, JSON.stringify(existing));
              return {
                ok: true,
                fileName: request.fileName,
                filePath: `/canvas-vault/${request.fileName}`,
              };
            } catch {
              return { ok: false, code: "EXPORT_UNAVAILABLE" };
            }
          }}
        />
      </div>
    </div>
  );
}

document.documentElement.style.overflow = "hidden";
document.body.style.margin = "0";
const rootElement = document.getElementById("root");
if (rootElement !== null) {
  createRoot(rootElement).render(<App />);
}
