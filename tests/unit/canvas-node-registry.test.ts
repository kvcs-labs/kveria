import { describe, expect, test } from "bun:test";
import {
  BUILTIN_CANVAS_NODE_DEFINITIONS,
  CANVAS_LIMITS,
  CANVAS_NODE_DEFINITIONS,
  CanvasDocumentError,
  canConnectCanvasNodePorts,
  createCanvasNode,
  createDefaultCanvasNodeRegistry,
  createEmptyCanvasDocument,
  getDefaultCanvasNodeRegistry,
  migrateCanvasNodeData,
  resolveCanvasLocalizedText,
  resolveCanvasNodeDefaultPorts,
  validateCanvasNodeData,
  validateCanvasNodeDefinition,
  validateCanvasNodePorts,
  type CanvasNodeDefinition,
  type CanvasNode,
  type CanvasDocument,
} from "../../packages/canvas/src/core.ts";

function declarativeDefinition(
  overrides: Partial<CanvasNodeDefinition> = {},
): CanvasNodeDefinition {
  return {
    type: "demo.kanban",
    typeVersion: 1,
    label: { en: "Kanban", "zh-CN": "看板" },
    description: { en: "Task board", "zh-CN": "任务看板" },
    category: "plugins",
    icon: "kanban",
    inputs: [{ id: "in", dataType: "any", required: true }],
    outputs: [{ id: "out", dataType: "any" }],
    configSchema: {
      fields: [
        {
          key: "title",
          type: "text",
          label: { en: "Title", "zh-CN": "标题" },
          required: true,
          maxLength: 128,
          defaultValue: "Board",
        },
        {
          key: "mode",
          type: "select",
          label: { en: "Mode", "zh-CN": "模式" },
          options: [
            { value: "todo", label: { en: "Todo", "zh-CN": "待办" } },
            { value: "done", label: { en: "Done", "zh-CN": "完成" } },
          ],
          defaultValue: "todo",
        },
        {
          key: "count",
          type: "integer",
          label: { en: "Count", "zh-CN": "数量" },
          min: 0,
          max: 100,
          defaultValue: 0,
        },
      ],
    },
    defaultData: { title: "Board", mode: "todo", count: 0 },
    renderer: { tier: "declarative", view: "form" },
    exportCapabilities: [
      { format: "markdown", kind: "semantic", serializer: "demo:kanban-md" },
    ],
    agentDescription: "Minimal kanban board with title, mode and count fields.",
    agentReadableFields: ["title", "mode", "count"],
    agentWritableFields: ["title", "mode"],
    migrations: [],
    layoutHints: { defaultWidth: 280, defaultHeight: 160, minWidth: 140 },
    ...overrides,
  };
}

function makeNode(
  type: string,
  typeVersion: number,
  data: Record<string, unknown> = {},
): CanvasNode {
  return {
    id: "node-1",
    type,
    typeVersion,
    position: { x: 0, y: 0 },
    size: { width: 240, height: 140 },
    data,
  };
}

describe("@kveria/canvas typed node registry contract", () => {
  test("registers bundled built-in definitions deterministically and offline", () => {
    const registry = getDefaultCanvasNodeRegistry();
    const list = registry.list();
    expect(list.map((item) => item.type)).toEqual([
      "control",
      "evidence",
      "file",
      "generator",
      "group",
      "image",
      "math",
      "note",
      "vault-note",
      "visual-reference",
    ]);
    expect(list.every((item) => item.renderer.tier === "trusted")).toBe(true);
    expect(
      list.every(
        (item) => item.renderer.tier === "trusted" && item.renderer.bundled,
      ),
    ).toBe(true);
    expect(BUILTIN_CANVAS_NODE_DEFINITIONS).toHaveLength(10);
    expect(Object.keys(CANVAS_NODE_DEFINITIONS).sort()).toEqual([
      "control",
      "evidence",
      "file",
      "generator",
      "group",
      "image",
      "math",
      "note",
      "vault-note",
      "visual-reference",
    ]);
    const note = registry.resolve("note", 1);
    expect(note?.label).toEqual({ en: "Note", "zh-CN": "笔记" });
    expect(resolveCanvasLocalizedText(note!.label, "zh-CN")).toBe("笔记");
    expect(resolveCanvasLocalizedText(note!.label, "en")).toBe("Note");
    expect(resolveCanvasNodeDefaultPorts(note!).map((port) => port.id)).toEqual(
      ["in", "out"],
    );
    expect(registry.getAgentCatalog("zh-CN")[6]?.label).toBe("公式");
    expect(registry.getAgentCatalog("zh-CN")[7]?.label).toBe("笔记");
  });

  test("validates definitions strictly and rejects malformed, unsafe or duplicate contracts", () => {
    const registry = createDefaultCanvasNodeRegistry();
    const valid = declarativeDefinition();
    expect(validateCanvasNodeDefinition(valid)).toEqual({
      valid: true,
      errors: [],
    });
    registry.register(valid);
    expect(() => registry.register(valid)).toThrow(CanvasDocumentError);

    const invalidCases: Partial<CanvasNodeDefinition>[] = [
      { type: "bad type!" },
      { typeVersion: 0 },
      { label: { en: "" } },
      { category: "bad/category" },
      { icon: "<svg>" },
      { agentDescription: "" },
      {
        renderer: {
          tier: "trusted",
          componentId: "plugin:evil",
          bundled: false,
        },
      },
      {
        renderer: {
          tier: "sandboxed",
          entry: "../escape.html",
          sha256: "a".repeat(64),
        },
      },
      {
        renderer: {
          tier: "sandboxed",
          entry: "ui/app.html",
          sha256: "not-a-sha",
        },
      },
      {
        renderer: {
          tier: "sandboxed",
          entry: "ui/app.html",
          sha256: "a".repeat(64),
          capabilities: ["vault:admin" as never],
        },
      },
      {
        exportCapabilities: [
          { format: "markdown", kind: "semantic" },
          { format: "markdown", kind: "semantic" },
        ],
      },
      {
        configSchema: {
          fields: [
            {
              key: "select",
              type: "select",
              label: { en: "Select" },
              options: [],
            },
          ],
        },
        defaultData: {},
      },
      {
        defaultData: { unexpected: true } as never,
      },
      {
        migrations: [{ fromVersion: 1, toVersion: 1, transform: () => ({}) }],
      },
    ];
    for (const overrides of invalidCases) {
      const candidate = { ...valid, ...overrides } as CanvasNodeDefinition;
      expect(validateCanvasNodeDefinition(candidate).valid).toBe(false);
    }

    const trustedUndeclared = declarativeDefinition({
      renderer: {
        tier: "trusted",
        componentId: "builtin:demo",
        bundled: false,
      },
    });
    expect(validateCanvasNodeDefinition(trustedUndeclared).valid).toBe(false);
  });

  test("validates declarative data fields, custom hooks, default data and ports", () => {
    const definition = declarativeDefinition({
      validateData: (data) => {
        const issues = [];
        if (data.title === "forbidden") {
          issues.push({ field: "data.title", message: "is reserved." });
        }
        if (data.count === 100) {
          issues.push({
            field: "data.count",
            message: "is high.",
            severity: "warning" as const,
          });
        }
        return issues;
      },
    });
    const registry = createDefaultCanvasNodeRegistry();
    registry.register(definition);
    expect(
      validateCanvasNodeData(definition, {
        title: "Board",
        mode: "todo",
        count: 3,
      }),
    ).toEqual({ valid: true, errors: [], warnings: [] });
    const bad = validateCanvasNodeData(definition, {
      mode: "invalid",
      count: 101,
    });
    expect(bad.valid).toBe(false);
    expect(bad.errors.join("\n")).toContain("data.title is required.");
    expect(bad.errors.join("\n")).toContain("data.count must be <= 100.");
    const hook = validateCanvasNodeData(definition, {
      title: "forbidden",
      mode: "todo",
      count: 100,
    });
    expect(hook.valid).toBe(false);
    expect(hook.errors.join("\n")).toContain("data.title: is reserved.");
    expect(hook.warnings.join("\n")).toContain("is high.");

    const missingDefault = {
      ...definition,
      defaultData: { mode: "todo", count: 0 },
    };
    expect(validateCanvasNodeDefinition(missingDefault).valid).toBe(false);

    expect(
      validateCanvasNodePorts(definition, [
        { id: "in", direction: "input", dataType: "any" },
        { id: "out", direction: "output", dataType: "any" },
      ]).valid,
    ).toBe(true);
    expect(
      validateCanvasNodePorts(definition, [
        { id: "in", direction: "output", dataType: "file" },
      ]).errors.length,
    ).toBeGreaterThan(0);

    expect(canConnectCanvasNodePorts(definition, "out", definition, "in")).toBe(
      true,
    );
    const typedSource = declarativeDefinition({
      type: "demo.source",
      outputs: [{ id: "out", dataType: "note" }],
    });
    const typedTarget = declarativeDefinition({
      type: "demo.target",
      inputs: [{ id: "in", dataType: "file" }],
    });
    expect(
      canConnectCanvasNodePorts(typedSource, "out", typedTarget, "in"),
    ).toBe(false);
    const anyTarget = declarativeDefinition({
      type: "demo.any-target",
      inputs: [{ id: "in", dataType: "any" }],
    });
    expect(canConnectCanvasNodePorts(typedSource, "out", anyTarget, "in")).toBe(
      true,
    );
  });

  test("resolves exact versions, migrates older nodes, and preserves unknown/higher versions", () => {
    const registry = createDefaultCanvasNodeRegistry();
    const v1 = declarativeDefinition({
      type: "demo.versioned",
      typeVersion: 1,
      defaultData: { title: "Board", mode: "todo", count: 0 },
    });
    const v2 = declarativeDefinition({
      type: "demo.versioned",
      typeVersion: 2,
      configSchema: {
        fields: [
          {
            key: "heading",
            type: "text",
            label: { en: "Heading" },
            required: true,
            defaultValue: "Board",
          },
          {
            key: "mode",
            type: "select",
            label: { en: "Mode" },
            options: [
              { value: "todo", label: { en: "Todo" } },
              { value: "done", label: { en: "Done" } },
            ],
            defaultValue: "todo",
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
      defaultData: { heading: "Board", mode: "todo", count: 0 },
      migrations: [
        {
          fromVersion: 1,
          toVersion: 2,
          renamedFields: { title: "heading" },
          defaultValues: { count: 0, mode: "todo" },
          transform: (data) => ({
            ...data,
            count: typeof data.count === "number" ? data.count + 1 : 1,
          }),
        },
      ],
    });
    registry.register(v1);
    registry.register(v2);
    expect(registry.resolve("demo.versioned", 1)).toBe(v1);
    expect(registry.resolve("demo.versioned", 2)).toBe(v2);
    expect(registry.resolveLatest("demo.versioned")).toBe(v2);

    const migrationRegistry = createDefaultCanvasNodeRegistry();
    migrationRegistry.register(v2);
    const oldNode = makeNode("demo.versioned", 1, { title: "Old" });
    const resolution = migrationRegistry.resolveNode(oldNode);
    expect(resolution.exact).toBe(false);
    expect(resolution.unknown).toBe(false);
    expect(resolution.migrated).toBe(true);
    expect(resolution.definition).toBe(v2);
    expect(resolution.migratedData).toEqual({
      heading: "Old",
      mode: "todo",
      count: 1,
    });

    const migrated = migrateCanvasNodeData(v2, 1, { title: "Old" });
    expect(migrated.migrated).toBe(true);
    expect(migrated.data).toEqual({ heading: "Old", mode: "todo", count: 1 });

    const unknown = registry.resolveNode(
      makeNode("future.widget", 7, { opaque: true }),
    );
    expect(unknown.unknown).toBe(true);
    expect(unknown.definition).toBeNull();
    expect(unknown.migratedData).toEqual({ opaque: true });
    expect(unknown.reason).toContain("Unknown node type");

    const newer = registry.resolveNode(makeNode("demo.versioned", 3, { x: 1 }));
    expect(newer.unknown).toBe(true);
    expect(newer.reason).toContain("Unsupported node version 3");

    const noChain = {
      ...declarativeDefinition({ type: "demo.gap", typeVersion: 3 }),
      migrations: [],
    };
    expect(() => migrateCanvasNodeData(noChain, 1, {})).toThrow(
      CanvasDocumentError,
    );
  });

  test("declares export capabilities, explicit warnings/errors, and Agent descriptors", () => {
    const registry = createDefaultCanvasNodeRegistry();
    const sandbox = declarativeDefinition({
      type: "demo.rich",
      renderer: {
        tier: "sandboxed",
        entry: "ui/rich.html",
        sha256: "b".repeat(64),
        capabilities: ["node.read"],
      },
      exportCapabilities: [{ format: "html", kind: "static-frame" }],
    });
    registry.register(sandbox);
    const base = createEmptyCanvasDocument({ id: "canvas-export-caps" });
    const doc: CanvasDocument = {
      ...base,
      nodes: [
        createCanvasNode("note", { id: "note-1", text: "Hello" }),
        {
          ...makeNode("demo.rich", 1, { title: "Rich" }),
          id: "rich-1",
        },
        {
          ...makeNode("unknown.type", 2, { future: true }),
          id: "unknown-1",
        },
      ],
    };
    const markdown = registry.resolveExportCapabilities(doc, "markdown");
    expect(markdown.supported).toBe(false);
    expect(markdown.unsupportedNodes.map((item) => item.nodeId)).toEqual([
      "rich-1",
      "unknown-1",
    ]);
    expect(markdown.warnings.join("\n")).toContain("does not declare markdown");
    expect(markdown.warnings.join("\n")).toContain("Unknown node type");
    expect(() => registry.assertExportSupported(doc, "markdown")).toThrow(
      CanvasDocumentError,
    );
    const htmlReport = registry.resolveExportCapabilities(doc, "html");
    expect(htmlReport.unsupportedNodes.map((item) => item.nodeId)).toEqual([
      "unknown-1",
    ]);
    expect(registry.resolveExportCapabilities(doc, "json").supported).toBe(
      true,
    );

    const catalog = registry.getAgentCatalog("en");
    const noteDescriptor = catalog.find((item) => item.type === "note");
    expect(noteDescriptor?.agentDescription).toContain("Plain-text note");
    expect(noteDescriptor?.readableFields).toEqual(["title", "text"]);
    expect(noteDescriptor?.trustTier).toBe("trusted");
    expect(noteDescriptor?.exportFormats).toContain("markdown");
    expect("renderer" in (noteDescriptor as object)).toBe(false);
    expect(JSON.stringify(catalog)).not.toContain("function");
  });

  test("enforces registry bounds and exposes layout hints safely", () => {
    const registry = createDefaultCanvasNodeRegistry();
    const def = declarativeDefinition();
    const hints = registry.resolveLayoutHints(def);
    expect(hints).toEqual({
      defaultWidth: 280,
      defaultHeight: 160,
      minWidth: 140,
      minHeight: 72,
      resizable: true,
    });
    expect(CANVAS_LIMITS.maxNodes).toBe(2000);
    const badCollision = { ...declarativeDefinition(), type: "bad name" };
    expect(() => registry.register(badCollision)).toThrow(CanvasDocumentError);
    expect(
      validateCanvasNodeDefinition({
        ...def,
        defaultData: {
          title: "x",
          mode: "todo",
          count: 0,
          extra: { nested: true },
        },
      }).valid,
    ).toBe(true);
  });
});
