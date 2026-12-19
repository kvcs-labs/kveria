import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { CanvasPanel } from "../../../packages/canvas/src/index.ts";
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

interface MotionFixtureWindow {
  __kveriaCanvasMotionFixture?: {
    readonly getDocument: () => CanvasDocument;
    readonly setDocument: (document: CanvasDocument) => void;
    readonly loadPluginGeneratorDocument: () => void;
  };
}

function App(): ReactNode {
  const [document, setDocument] = useState<CanvasDocument>(initialDocument);
  const fixtureWindow = window as unknown as MotionFixtureWindow;
  fixtureWindow.__kveriaCanvasMotionFixture = {
    getDocument: () => document,
    setDocument: (next) => setDocument(next),
    loadPluginGeneratorDocument: () => setDocument(pluginGeneratorDocument),
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        <CanvasPanel
          surfaceId="motion-surface"
          document={document}
          locale="en"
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
