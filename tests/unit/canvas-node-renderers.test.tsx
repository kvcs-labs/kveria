import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CANVAS_ACTOR_WORLD_EXTENSION_KEY,
  CanvasNodeRegistry,
  createCanvasActorConfig,
  createCanvasActorControl,
  createCanvasNode,
  createDefaultCanvasNodeRegistry,
  createEmptyCanvasDocument,
  validateCanvasDocument,
  CanvasPanel,
  type CanvasNodeDefinition,
} from "../../packages/canvas/src/index.ts";

const declarativeDefinition: CanvasNodeDefinition = {
  type: "demo.form",
  typeVersion: 1,
  label: { en: "Form Node", "zh-CN": "表单节点" },
  category: "plugins",
  icon: "form",
  inputs: [{ id: "in", dataType: "any" }],
  outputs: [{ id: "out", dataType: "any" }],
  configSchema: {
    fields: [
      {
        key: "title",
        type: "text",
        label: { en: "Title", "zh-CN": "标题" },
        required: true,
        defaultValue: "Untitled",
      },
      {
        key: "notes",
        type: "markdown",
        label: { en: "Notes", "zh-CN": "备注" },
        defaultValue: "",
      },
      {
        key: "done",
        type: "boolean",
        label: { en: "Done", "zh-CN": "完成" },
        defaultValue: false,
      },
    ],
  },
  defaultData: { title: "Untitled", notes: "", done: false },
  renderer: { tier: "declarative", view: "form" },
  exportCapabilities: [{ format: "markdown", kind: "semantic" }],
  agentDescription: "Safe declarative form node.",
  agentReadableFields: ["title", "notes", "done"],
  agentWritableFields: ["title", "notes", "done"],
  migrations: [],
  layoutHints: { defaultWidth: 260, defaultHeight: 180 },
};

const sandboxDefinition: CanvasNodeDefinition = {
  type: "demo.sandbox",
  typeVersion: 1,
  label: { en: "Sandbox Node", "zh-CN": "沙箱节点" },
  category: "plugins",
  icon: "sandbox",
  inputs: [{ id: "in", dataType: "any" }],
  outputs: [{ id: "out", dataType: "any" }],
  configSchema: { fields: [] },
  defaultData: {},
  renderer: {
    tier: "sandboxed",
    entry: "ui/renderer.html",
    sha256: "c".repeat(64),
    capabilities: ["node.read"],
    timeoutMs: 500,
    maxPayloadBytes: 4096,
    maxMessagesPerSecond: 20,
  },
  exportCapabilities: [{ format: "html", kind: "static-frame" }],
  agentDescription: "Sandboxed iframe renderer node.",
  migrations: [],
  layoutHints: { defaultWidth: 260, defaultHeight: 180 },
};

function makeRegistry(): CanvasNodeRegistry {
  const registry = createDefaultCanvasNodeRegistry();
  registry.register(declarativeDefinition);
  registry.register(sandboxDefinition);
  return registry;
}

function makeDocument(): ReturnType<typeof validateCanvasDocument>["document"] {
  const base = createEmptyCanvasDocument({ id: "renderers" });
  const result = validateCanvasDocument({
    ...base,
    nodes: [
      {
        id: "note-1",
        type: "note",
        typeVersion: 1,
        position: { x: 0, y: 0 },
        size: { width: 260, height: 168 },
        data: { text: "Trusted text", title: "Trusted" },
      },
      {
        id: "form-1",
        type: "demo.form",
        typeVersion: 1,
        position: { x: 300, y: 0 },
        size: { width: 260, height: 180 },
        data: { title: "My Form", notes: "**bold**", done: true },
      },
      {
        id: "sandbox-1",
        type: "demo.sandbox",
        typeVersion: 1,
        position: { x: 600, y: 0 },
        size: { width: 260, height: 180 },
        data: {},
      },
      {
        id: "unknown-1",
        type: "future.widget",
        typeVersion: 4,
        position: { x: 900, y: 0 },
        size: { width: 220, height: 120 },
        data: { preserved: true },
      },
    ],
  });
  return result.document;
}

describe("Canvas node renderer dispatch by trust tier", () => {
  test("renders trusted, declarative, sandboxed and unknown placeholders without raw HTML", () => {
    const registry = makeRegistry();
    const document = makeDocument();
    if (document === null) {
      throw new Error("Expected valid document");
    }
    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document,
        locale: "en",
        nodeRegistry: registry,
        sandboxHost: {
          resolveRendererUrl: (descriptor, { node }) =>
            descriptor.tier === "sandboxed" && node.id === "sandbox-1"
              ? "/sandbox-renderer.html"
              : null,
        },
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('data-testid="kveria-canvas-node-note-1"');
    expect(html).toContain("Trusted text");
    expect(html).toContain('data-node-trust-tier="trusted"');
    expect(html).toContain('data-testid="kveria-canvas-node-form-1"');
    expect(html).toContain('data-node-trust-tier="declarative"');
    expect(html).toContain('data-testid="kveria-canvas-declarative-form-1"');
    expect(html).toContain(
      'data-testid="kveria-canvas-node-field-form-1-title"',
    );
    expect(html).toContain(
      'data-testid="kveria-canvas-node-field-form-1-notes"',
    );
    expect(html).toContain(
      'data-testid="kveria-canvas-node-field-form-1-done"',
    );
    expect(html).toContain("nodrag nowheel nopan");
    expect(html).toContain("**bold**");
    expect(html).not.toContain("<strong>bold</strong>");
    expect(html).toContain('data-node-trust-tier="sandboxed"');
    expect(html).toContain(
      'data-testid="kveria-canvas-sandbox-iframe-sandbox-1"',
    );
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html.toLowerCase()).toContain('referrerpolicy="no-referrer"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).not.toContain("allow-top-navigation");
    expect(html).toContain('data-testid="kveria-canvas-node-unknown-1"');
    expect(html).toContain("future.widget");
    expect(html).toContain("Preserved unknown node type");
    expect(html).not.toContain("dangerouslySetInnerHTML");
  });

  test("renders localized zh-CN declarative fields, sandbox fallback, and item isolation attributes", () => {
    const registry = makeRegistry();
    const base = createEmptyCanvasDocument({ id: "renderers-zh" });
    const document = validateCanvasDocument({
      ...base,
      nodes: [
        {
          id: "form-1",
          type: "demo.form",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          size: { width: 260, height: 180 },
          data: { title: "表单", notes: "", done: false },
        },
        {
          id: "sandbox-1",
          type: "demo.sandbox",
          typeVersion: 1,
          position: { x: 300, y: 0 },
          size: { width: 260, height: 180 },
          data: {},
        },
      ],
    }).document;
    if (document === null) {
      throw new Error("Expected valid document");
    }
    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document,
        locale: "zh-CN",
        nodeRegistry: registry,
        sandboxHost: { resolveRendererUrl: () => null },
        onChange: () => undefined,
      }),
    );
    expect(html).toContain("标题");
    expect(html).toContain("备注");
    expect(html).toContain("完成");
    expect(html).toContain("当前宿主无法使用沙箱渲染器。");
    expect(html).toContain(
      'data-testid="kveria-canvas-sandbox-fallback-sandbox-1"',
    );
    expect(html).toContain("nodrag nowheel nopan");
  });

  test("renders allowlisted declarative table, markdown, image, and key-value views safely", () => {
    const registry = createDefaultCanvasNodeRegistry();
    const viewDefinition = (
      type: string,
      view: "table" | "markdown" | "image" | "key-value",
      fieldType: "text" | "markdown" | "integer",
    ): CanvasNodeDefinition => ({
      type,
      typeVersion: 1,
      label: { en: type },
      category: "plugins",
      icon: "view",
      inputs: [],
      outputs: [],
      configSchema: {
        fields: [
          {
            key: "content",
            type: fieldType,
            label: { en: "Content" },
            defaultValue: fieldType === "integer" ? 3 : "**safe**",
          },
          {
            key: "alt",
            type: "text",
            label: { en: "Alt" },
            defaultValue: "Alt text",
          },
        ],
      },
      defaultData: {
        content: fieldType === "integer" ? 3 : "**safe**",
        alt: "Alt text",
      },
      renderer: {
        tier: "declarative",
        view,
        ...(view === "image" ? { fields: ["content"] } : {}),
      },
      exportCapabilities: [{ format: "html", kind: "static-frame" }],
      agentDescription: "Declarative view test node.",
      migrations: [],
    });
    registry.register(viewDefinition("demo.table", "table", "integer"));
    registry.register(viewDefinition("demo.markdown", "markdown", "markdown"));
    registry.register(viewDefinition("demo.image", "image", "text"));
    registry.register(viewDefinition("demo.kv", "key-value", "text"));
    const base = createEmptyCanvasDocument({ id: "declarative-views" });
    const document = validateCanvasDocument({
      ...base,
      nodes: [
        {
          id: "table-1",
          type: "demo.table",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          size: { width: 240, height: 160 },
          data: { content: 3, alt: "Alt text" },
        },
        {
          id: "md-1",
          type: "demo.markdown",
          typeVersion: 1,
          position: { x: 260, y: 0 },
          size: { width: 240, height: 160 },
          data: { content: "# Title\n- item", alt: "" },
        },
        {
          id: "img-1",
          type: "demo.image",
          typeVersion: 1,
          position: { x: 520, y: 0 },
          size: { width: 240, height: 160 },
          data: { content: "media/photo.png", alt: "Photo" },
        },
        {
          id: "kv-1",
          type: "demo.kv",
          typeVersion: 1,
          position: { x: 780, y: 0 },
          size: { width: 240, height: 160 },
          data: { content: "value", alt: "Alt text" },
        },
      ],
    }).document;
    if (document === null) {
      throw new Error("Expected valid document");
    }
    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document,
        locale: "en",
        nodeRegistry: registry,
        resolveMediaUrl: (value) =>
          value === "media/photo.png"
            ? "kveria-media://vault/notes/media/photo.png"
            : null,
        onChange: () => undefined,
      }),
    );
    expect(html).toContain(
      'data-testid="kveria-canvas-declarative-table-1-table"',
    );
    expect(html).toContain("<table");
    expect(html).toContain(
      'data-testid="kveria-canvas-declarative-md-1-markdown"',
    );
    expect(html).toContain("Title");
    expect(html).toContain(
      'data-testid="kveria-canvas-declarative-img-1-image"',
    );
    expect(html).toContain('src="kveria-media://vault/notes/media/photo.png"');
    expect(html).toContain(
      'data-testid="kveria-canvas-declarative-kv-1-key-value"',
    );
    expect(html).toContain("<dl");
    expect(html).not.toContain("<strong>");
  });

  test("applies low-zoom LOD simplification and iframe caps", () => {
    const registry = new CanvasNodeRegistry();
    registry.register(declarativeDefinition);
    registry.register(sandboxDefinition);
    const base = createEmptyCanvasDocument({ id: "lod" });
    const nodes = Array.from({ length: 10 }, (_, index) => ({
      id: `sandbox-${index + 1}`,
      type: "demo.sandbox",
      typeVersion: 1,
      position: { x: index * 20, y: 0 },
      size: { width: 200, height: 140 },
      data: {},
    }));
    const document = validateCanvasDocument({ ...base, nodes }).document;
    if (document === null) {
      throw new Error("Expected valid document");
    }
    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document,
        locale: "en",
        nodeRegistry: registry,
        sandboxHost: { resolveRendererUrl: () => "/sandbox-renderer.html" },
        onChange: () => undefined,
      }),
    );
    const iframeCount = html.split("<iframe").length - 1;
    expect(iframeCount).toBeLessThanOrEqual(8);
    expect(html).toContain("Sandboxed renderer limit reached for this canvas.");

    const lowZoomHtml = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document,
        locale: "en",
        nodeRegistry: registry,
        lodThreshold: 2,
        sandboxHost: { resolveRendererUrl: () => "/sandbox-renderer.html" },
        onChange: () => undefined,
      }),
    );
    expect(lowZoomHtml).not.toContain("<iframe");
    expect(lowZoomHtml).toContain('data-canvas-lod="simplified"');
  });
  test("renders actor controls on nodes with disabled read-only state and world toggle state", () => {
    const base = createEmptyCanvasDocument({ id: "actor-renderers" });
    const document = validateCanvasDocument({
      ...base,
      nodes: [
        createCanvasNode("control", {
          id: "ctrl-1",
          title: "Controls",
          text: "Actor controls",
          actor: createCanvasActorConfig({
            enabled: true,
            controls: [
              createCanvasActorControl({
                id: "toggle",
                label: "Toggle light",
                kind: "toggle",
                action: { type: "world.toggle", name: "light" },
                stateVariable: "light",
              }),
              createCanvasActorControl({
                id: "hide",
                label: "Hide",
                kind: "button",
                action: { type: "node.hide", target: "self" },
              }),
            ],
          }),
        }),
      ],
      extensions: {
        [CANVAS_ACTOR_WORLD_EXTENSION_KEY]: {
          schemaVersion: 1,
          tickRate: 10,
          variables: { light: true },
        },
      },
    }).document;
    if (document === null) {
      throw new Error("Expected valid actor document");
    }
    const html = renderToStaticMarkup(
      createElement(CanvasPanel, {
        document,
        locale: "zh-CN",
        readOnly: true,
        onChange: () => undefined,
      }),
    );
    expect(html).toContain('data-testid="kveria-canvas-node-controls-ctrl-1"');
    expect(html).toContain(
      'data-testid="kveria-canvas-node-control-ctrl-1-toggle"',
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('data-control-kind="toggle"');
    expect(html).toMatch(
      /data-testid="kveria-canvas-node-control-ctrl-1-toggle"[^>]*disabled/,
    );
    expect(html).toContain("控件");
    expect(html).toContain('data-testid="kveria-canvas-actor-panel"');
  });
});
