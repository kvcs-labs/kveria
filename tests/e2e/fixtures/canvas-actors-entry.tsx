import { useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  CanvasPanel,
  normalizeCanvasPluginMotionDescriptors,
  type CanvasPluginMotionHost,
} from "../../../packages/canvas/src/index.ts";
import {
  EXAMPLE_BEHAVIOR_MOTION_NODE,
  EXAMPLE_GENERATOR_MOTION_NODE,
  EXAMPLE_MOTION_PLUGIN_ID,
  runExampleMotionNode,
} from "../../fixtures/plugin-motion-example.ts";
import {
  CANVAS_ACTOR_EXTENSION_KEY,
  CANVAS_ACTOR_WORLD_EXTENSION_KEY,
  createCanvasActorConfig,
  createCanvasActorControl,
  createCanvasActorDslBehavior,
  createCanvasActorPluginBehavior,
  createCanvasNode,
  createCanvasTimeline,
  createEmptyCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
} from "../../../packages/canvas/src/core.ts";

const base = createEmptyCanvasDocument({ id: "canvas-actors-fixture" });
const validated = validateCanvasDocument({
  ...base,
  title: "Canvas Actors Fixture",
  timeline: createCanvasTimeline({
    fps: 10,
    durationMs: 1000,
    loop: false,
  }),
  nodes: [
    createCanvasNode("note", {
      id: "node-target",
      layerId: "layer-default",
      position: { x: 80, y: 80 },
      width: 220,
      height: 120,
      title: "Target",
      text: "Target node",
      style: { opacity: 1, fill: "#e0f2fe" },
    }),
    createCanvasNode("note", {
      id: "plugin-target",
      layerId: "layer-default",
      position: { x: 80, y: 260 },
      width: 220,
      height: 120,
      title: "Plugin target",
      text: "Plugin target node",
      style: { opacity: 1 },
    }),
    createCanvasNode("control", {
      id: "node-control",
      layerId: "layer-default",
      position: { x: 380, y: 60 },
      width: 260,
      height: 180,
      title: "Actions",
      text: "Actor controls",
      actor: createCanvasActorConfig({
        enabled: true,
        tags: ["controls"],
        controls: [
          createCanvasActorControl({
            id: "hide-target",
            label: "Hide target",
            kind: "button",
            action: { type: "node.hide", target: "node-target" },
          }),
          createCanvasActorControl({
            id: "show-target",
            label: "Show target",
            kind: "button",
            action: { type: "node.show", target: "node-target" },
          }),
          createCanvasActorControl({
            id: "dim-target",
            label: "Dim target",
            kind: "button",
            action: {
              type: "node.setProperty",
              target: "node-target",
              property: "opacity",
              value: 0.4,
            },
          }),
          createCanvasActorControl({
            id: "toggle-light",
            label: "Toggle light",
            kind: "toggle",
            action: { type: "world.toggle", name: "light" },
            stateVariable: "light",
          }),
          createCanvasActorControl({
            id: "increment-score",
            label: "Score +1",
            kind: "button",
            action: { type: "world.increment", name: "score", delta: 1 },
          }),
          createCanvasActorControl({
            id: "emit-ping",
            label: "Emit ping",
            kind: "button",
            action: {
              type: "event.emit",
              name: "ping",
              payload: { ok: true },
            },
          }),
          createCanvasActorControl({
            id: "play-timeline",
            label: "Play timeline",
            kind: "button",
            action: { type: "timeline.play" },
          }),
          createCanvasActorControl({
            id: "seek-half",
            label: "Seek half",
            kind: "button",
            action: { type: "timeline.seek", timeMs: 500 },
          }),
          createCanvasActorControl({
            id: "rerun-generator",
            label: "Rerun generator",
            kind: "button",
            action: { type: "generator.rerun", target: "gen-live" },
          }),
          createCanvasActorControl({
            id: "focus-target",
            label: "Focus target",
            kind: "button",
            action: {
              type: "camera.focus",
              target: "node-target",
              zoom: 1.5,
            },
          }),
          createCanvasActorControl({
            id: "collapse-group",
            label: "Collapse group",
            kind: "button",
            action: { type: "group.toggle", target: "group-node" },
          }),
        ],
      }),
    }),
    createCanvasNode("note", {
      id: "node-actor",
      layerId: "layer-default",
      position: { x: 80, y: 460 },
      width: 220,
      height: 120,
      title: "Actor",
      text: "Actor node",
      style: { opacity: 1 },
      actor: createCanvasActorConfig({
        enabled: true,
        tags: ["hero"],
        state: { count: 0 },
        behavior: createCanvasActorDslBehavior(
          `state.count = state.count + 1;
emit.action({ type: "node.setProperty", target: "node-actor", property: "position.x", value: 80 + state.count * 10 });
if (events.length > 0) {
  emit.action({ type: "node.setProperty", target: "node-actor", property: "opacity", value: 0.5 });
  emit.action({ type: "world.increment", name: "score", delta: 5 });
}
if (state.count >= 5) {
  emit.action({ type: "node.hide", target: "node-target" });
}`,
        ),
      }),
    }),
    createCanvasNode("note", {
      id: "plugin-actor",
      layerId: "layer-default",
      position: { x: 380, y: 280 },
      width: 220,
      height: 120,
      title: "Plugin actor",
      text: "Plugin behavior actor",
      actor: createCanvasActorConfig({
        enabled: true,
        tags: ["plugin"],
        state: { count: 0 },
        behavior: createCanvasActorPluginBehavior({
          pluginId: EXAMPLE_MOTION_PLUGIN_ID,
          nodeType: EXAMPLE_BEHAVIOR_MOTION_NODE.type,
          typeVersion: 1,
          config: { step: 1 },
        }),
      }),
    }),
    createCanvasNode("group", {
      id: "group-node",
      layerId: "layer-default",
      position: { x: 700, y: 60 },
      width: 240,
      height: 160,
      title: "Group",
    }),
    createCanvasNode("generator", {
      id: "gen-live",
      layerId: "layer-default",
      position: { x: 700, y: 300 },
      width: 220,
      height: 140,
      title: "Plugin generator",
      generator: {
        title: "Plugin generator",
        engine: "plugin",
        mode: "live",
        seed: 2,
        pluginId: EXAMPLE_MOTION_PLUGIN_ID,
        nodeType: EXAMPLE_GENERATOR_MOTION_NODE.type,
        typeVersion: 1,
        config: { count: 2, label: "Actor particle" },
      },
    }),
  ],
  edges: [],
  strokes: [],
  extensions: {
    [CANVAS_ACTOR_WORLD_EXTENSION_KEY]: {
      schemaVersion: 1,
      tickRate: 10,
      variables: { light: false, score: 0 },
      maxActionsPerTick: 32,
      maxEventsPerTick: 32,
    },
  },
}).document;
if (validated === null) {
  throw new Error("Actors fixture failed validation.");
}
const initialDocument: CanvasDocument = validated;

// Ensure unused import checkers keep the actor extension key referenced.
void CANVAS_ACTOR_EXTENSION_KEY;

type MotionHostMode = "ok" | "deny";

interface ActorsFixtureWindow {
  __kveriaCanvasActorsFixture?: {
    readonly getDocument: () => CanvasDocument;
    readonly setMotionHostMode: (mode: MotionHostMode) => void;
    readonly getPluginStats: () => {
      readonly generatorCalls: number;
      readonly behaviorCalls: number;
    };
  };
}

function App(): ReactNode {
  const [document, setDocument] = useState<CanvasDocument>(initialDocument);
  const [motionHostMode, setMotionHostMode] = useState<MotionHostMode>("ok");
  const statsRef = useRef({ generatorCalls: 0, behaviorCalls: 0 });
  const motionHost = useMemo<CanvasPluginMotionHost>(
    () => ({
      nodes: normalizeCanvasPluginMotionDescriptors([
        {
          pluginId: EXAMPLE_MOTION_PLUGIN_ID,
          pluginName: "Example Motion Plugin",
          pluginVersion: "0.1.0",
          node: EXAMPLE_GENERATOR_MOTION_NODE,
          grantedCapabilities: ["vault:read"],
        },
        {
          pluginId: EXAMPLE_MOTION_PLUGIN_ID,
          pluginName: "Example Motion Plugin",
          pluginVersion: "0.1.0",
          node: EXAMPLE_BEHAVIOR_MOTION_NODE,
          grantedCapabilities: [],
        },
      ]),
      invoke: async (request) => {
        if (request.mode === "behavior") {
          statsRef.current.behaviorCalls += 1;
        } else {
          statsRef.current.generatorCalls += 1;
        }
        if (motionHostMode === "deny") {
          throw new Error("CAPABILITY_DENIED: plugin motion node denied.");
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
          config: request.config as Readonly<Record<string, unknown>>,
          actor: request.actor,
        });
        if (request.mode === "behavior") {
          return {
            ...response,
            action: {
              type: "node.setProperty",
              target: "plugin-target",
              property: "opacity",
              value: 0.25,
            },
          };
        }
        if ("output" in response) {
          return { output: response.output, usage: response.usage };
        }
        return {};
      },
    }),
    [motionHostMode],
  );
  const fixtureWindow = window as unknown as ActorsFixtureWindow;
  fixtureWindow.__kveriaCanvasActorsFixture = {
    getDocument: () => document,
    setMotionHostMode: (mode) => {
      statsRef.current = { generatorCalls: 0, behaviorCalls: 0 };
      setMotionHostMode(mode);
    },
    getPluginStats: () => ({ ...statsRef.current }),
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        <CanvasPanel
          surfaceId="actors-surface"
          document={document}
          locale="en"
          motionHost={motionHost}
          onChange={(next) => setDocument(next)}
          onExportCanvas={async (request) => {
            try {
              const key = "__kveriaCanvasActorsExports";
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
