import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  CanvasNodeRegistry,
  CanvasPanel,
  createDefaultCanvasNodeRegistry,
  createEmptyCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
  type CanvasNodeDefinition,
} from "../../../packages/canvas/src/index.ts";
import type { CanvasSandboxHostOptions } from "../../../packages/canvas/src/sandbox-node-renderer.tsx";

const declarativeDefinition: CanvasNodeDefinition = {
  type: "demo.declarative",
  typeVersion: 1,
  label: { en: "Declarative Board", "zh-CN": "声明式看板" },
  description: { en: "Host-rendered declarative form node." },
  category: "plugins",
  icon: "board",
  inputs: [{ id: "in", dataType: "any" }],
  outputs: [{ id: "out", dataType: "any" }],
  configSchema: {
    fields: [
      {
        key: "title",
        type: "text",
        label: { en: "Title" },
        required: true,
        maxLength: 128,
        defaultValue: "Initial",
      },
      {
        key: "note",
        type: "markdown",
        label: { en: "Note" },
        maxLength: 2000,
        defaultValue: "",
      },
      {
        key: "checked",
        type: "boolean",
        label: { en: "Checked" },
        defaultValue: false,
      },
      {
        key: "count",
        type: "integer",
        label: { en: "Count" },
        min: 0,
        max: 100,
        defaultValue: 0,
      },
    ],
  },
  defaultData: {
    title: "Initial",
    note: "**hello**",
    checked: false,
    count: 2,
  },
  renderer: { tier: "declarative", view: "form" },
  exportCapabilities: [
    { format: "markdown", kind: "semantic", serializer: "demo:board-md" },
  ],
  agentDescription:
    "Host-rendered declarative board node for sandbox-free UI tests.",
  agentReadableFields: ["title", "note", "checked", "count"],
  agentWritableFields: ["title", "note", "checked", "count"],
  migrations: [],
  layoutHints: { defaultWidth: 280, defaultHeight: 220, minWidth: 140 },
};

const sandboxDefinition: CanvasNodeDefinition = {
  type: "demo.sandbox",
  typeVersion: 1,
  label: { en: "Sandbox Renderer", "zh-CN": "沙箱渲染器" },
  description: { en: "Isolated iframe renderer node." },
  category: "plugins",
  icon: "sandbox",
  inputs: [{ id: "in", dataType: "any" }],
  outputs: [{ id: "out", dataType: "any" }],
  configSchema: { fields: [] },
  defaultData: {},
  renderer: {
    tier: "sandboxed",
    entry: "sandbox-renderer.html",
    sha256: "d".repeat(64),
    capabilities: [
      "node.read",
      "node.write",
      "approval.request",
      "export.request",
      "action.dispatch",
    ],
    timeoutMs: 400,
    maxPayloadBytes: 2048,
    maxMessagesPerSecond: 40,
  },
  exportCapabilities: [{ format: "html", kind: "static-frame" }],
  agentDescription:
    "Sandboxed iframe node demonstrating scoped RPC and CSP isolation.",
  agentReadableFields: [],
  agentWritableFields: [],
  migrations: [],
  layoutHints: { defaultWidth: 300, defaultHeight: 240, minWidth: 160 },
};

const restrictedSandboxDefinition: CanvasNodeDefinition = {
  ...sandboxDefinition,
  type: "demo.sandbox.restricted",
  label: { en: "Restricted Sandbox Renderer", "zh-CN": "受限沙箱渲染器" },
  renderer: {
    ...(sandboxDefinition.renderer as Extract<
      CanvasNodeDefinition["renderer"],
      { tier: "sandboxed" }
    >),
    capabilities: ["node.read", "node.write"],
  },
};

const registry: CanvasNodeRegistry = createDefaultCanvasNodeRegistry();
registry.register(declarativeDefinition);
registry.register(sandboxDefinition);
registry.register(restrictedSandboxDefinition);

const base = createEmptyCanvasDocument({ id: "canvas-sdk-fixture" });
const validatedDocument = validateCanvasDocument({
  ...base,
  title: "Canvas SDK Fixture",
  nodes: [
    {
      id: "trusted-note-1",
      type: "note",
      typeVersion: 1,
      position: { x: 40, y: 40 },
      size: { width: 260, height: 168 },
      data: { title: "Trusted Note", text: "Trusted node text" },
      ports: [
        { id: "in", direction: "input", dataType: "any" },
        { id: "out", direction: "output", dataType: "any" },
      ],
    },
    {
      id: "decl-1",
      type: "demo.declarative",
      typeVersion: 1,
      position: { x: 340, y: 40 },
      size: { width: 280, height: 220 },
      data: { title: "Initial", note: "**hello**", checked: false, count: 2 },
      ports: [
        { id: "in", direction: "input", dataType: "any" },
        { id: "out", direction: "output", dataType: "any" },
      ],
    },
    {
      id: "sandbox-1",
      type: "demo.sandbox",
      typeVersion: 1,
      position: { x: 660, y: 40 },
      size: { width: 300, height: 240 },
      data: {},
      ports: [
        { id: "in", direction: "input", dataType: "any" },
        { id: "out", direction: "output", dataType: "any" },
      ],
    },
    {
      id: "sandbox-restricted-1",
      type: "demo.sandbox.restricted",
      typeVersion: 1,
      position: { x: 660, y: 320 },
      size: { width: 300, height: 240 },
      data: {},
      ports: [
        { id: "in", direction: "input", dataType: "any" },
        { id: "out", direction: "output", dataType: "any" },
      ],
    },
    {
      id: "unknown-1",
      type: "future.widget",
      typeVersion: 3,
      position: { x: 980, y: 40 },
      size: { width: 240, height: 140 },
      data: { preserved: "yes" },
    },
  ],
  extensions: {
    "kveria.actorWorld": {
      schemaVersion: 1,
      tickRate: 30,
      variables: { light: false },
    },
  },
}).document;
if (validatedDocument === null) {
  throw new Error("Fixture canvas document failed validation.");
}
const initialDocument: CanvasDocument = validatedDocument;

const sandboxHost: CanvasSandboxHostOptions = {
  resolveRendererUrl: (descriptor) =>
    descriptor.entry === "sandbox-renderer.html"
      ? "/sandbox-renderer.html"
      : null,
  vaultRead: () => ({ content: "should-not-be-reachable" }),
  resolveMedia: ({ path }) => ({
    url: `kveria-media://vault/notes/${path}`,
  }),
  requestApproval: () => new Promise(() => undefined),
  requestExport: ({ node, format }) => ({
    nodeId: node.id,
    format: format ?? "html",
    formats: ["html"],
  }),
};

interface FixtureWindow {
  __kveriaCanvasSdkFixture?: {
    readonly getDocument: () => CanvasDocument;
  };
}

function App(): ReactNode {
  const [document, setDocument] = useState<CanvasDocument>(initialDocument);
  const fixtureWindow = window as unknown as FixtureWindow;
  fixtureWindow.__kveriaCanvasSdkFixture = {
    getDocument: () => document,
  };
  const exportReport = registry.resolveExportCapabilities(document, "markdown");
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <h1 data-testid="fixture-title" style={{ margin: 0, padding: 8 }}>
        Canvas SDK Fixture
      </h1>
      <pre data-testid="fixture-export-warnings" style={{ display: "none" }}>
        {exportReport.warnings.join("\n")}
      </pre>
      <div style={{ flex: 1, minHeight: 0 }}>
        <CanvasPanel
          document={document}
          locale="en"
          nodeRegistry={registry}
          sandboxHost={sandboxHost}
          onChange={(next) => setDocument(next)}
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
