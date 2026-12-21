import { describe, expect, test } from "bun:test";
import {
  createCanvasNodeDefinitionFromPluginContribution,
  createCanvasNodeRegistryFromPluginContributions,
  createDefaultCanvasNodeRegistry,
  getDefaultCanvasNodeRegistry,
  type CanvasNode,
  type CanvasPluginCanvasNodeEntryInput,
  type CanvasPluginNodeContributionInput,
} from "@kveria/canvas/core";
import {
  IpcProtocolError,
  validatePluginCanvasNodeCatalog,
} from "@kveria/desktop-ipc";
import type { ActivePluginContributionsCatalog } from "@kveria/plugin-host";
import {
  buildWorkbenchPluginCanvasRegistry,
  createWorkbenchPluginCanvasMediaResolver,
  createWorkbenchPluginCanvasSandboxHost,
} from "../../apps/desktop/src/plugin-canvas-runtime.ts";
import type {
  ActivePluginCanvasNodeEntryUi,
  KveriaRendererBridge,
} from "@kveria/workbench-state";

function makeDeclarativeContribution(
  overrides: Partial<CanvasPluginNodeContributionInput> = {},
): CanvasPluginNodeContributionInput {
  return {
    type: "org.kveria.test.board",
    typeVersion: 2,
    label: "Board",
    labelI18n: { "zh-CN": "看板" },
    description: "Test board node.",
    descriptionI18n: { "zh-CN": "测试看板节点。" },
    category: "plugins",
    icon: "board",
    inputs: [
      {
        id: "in",
        label: "Input",
        labelI18n: { "zh-CN": "输入" },
        dataType: "any",
        required: true,
      },
    ],
    outputs: [{ id: "out", dataType: "any", multiple: true }],
    configSchema: {
      fields: [
        {
          key: "title",
          type: "text",
          label: "Title",
          labelI18n: { "zh-CN": "标题" },
          required: true,
          maxLength: 128,
          defaultValue: "Untitled",
        },
        {
          key: "status",
          type: "select",
          label: "Status",
          options: [
            {
              value: "open",
              label: "Open",
              labelI18n: { "zh-CN": "打开" },
            },
            { value: "done", label: "Done" },
          ],
          defaultValue: "open",
        },
      ],
    },
    defaultData: { title: "Untitled", status: "open", count: 1 },
    renderer: { tier: "declarative", view: "form", fields: ["title"] },
    exportCapabilities: [
      { format: "markdown", kind: "semantic", serializer: "test:board-md" },
    ],
    agentDescription: "Declarative board node.",
    agentReadableFields: ["title", "status"],
    agentWritableFields: ["title"],
    migrations: [
      {
        fromVersion: 1,
        toVersion: 2,
        renamedFields: { name: "title" },
        defaultValues: { status: "open" },
        removedFields: ["legacy"],
      },
    ],
    styleDefaults: { fill: "#ffffff", opacity: 0.9 },
    layoutHints: { defaultWidth: 280, defaultHeight: 200, resizable: true },
    status: "preview",
    ...overrides,
  };
}

function makeSandboxedContribution(
  overrides: Partial<CanvasPluginNodeContributionInput> = {},
): CanvasPluginNodeContributionInput {
  return makeDeclarativeContribution({
    type: "org.kveria.test.sandbox",
    typeVersion: 1,
    migrations: [],
    renderer: {
      tier: "sandboxed",
      entry: "ui/board.html",
      sha256: "A".repeat(64),
      capabilities: [
        "node.read",
        "node.write",
        "vault.read",
        "vault.write",
        "media.read",
        "approval.request",
        "export.request",
        "action.dispatch",
      ],
      timeoutMs: 1200,
      maxPayloadBytes: 4096,
      maxMessagesPerSecond: 20,
    },
    ...overrides,
  });
}

function makeEntry(
  overrides: Partial<CanvasPluginCanvasNodeEntryInput> = {},
): CanvasPluginCanvasNodeEntryInput {
  return {
    pluginId: "org.kveria.alpha",
    pluginName: "Alpha Plugin",
    pluginVersion: "1.2.3",
    runtime: "js-utility",
    node: makeDeclarativeContribution(),
    grantedCapabilities: ["ui:panel", "vault:read", "vault:write"],
    ...overrides,
  };
}

describe("plugin Canvas node contribution conversion", () => {
  test("maps declarative contributions into localized validated definitions", () => {
    const result =
      createCanvasNodeDefinitionFromPluginContribution(makeEntry());
    expect(result.diagnostics).toEqual([]);
    const definition = result.definition;
    expect(definition).not.toBeNull();
    if (definition === null) {
      return;
    }
    expect(definition.type).toBe("org.kveria.test.board");
    expect(definition.typeVersion).toBe(2);
    expect(definition.label).toEqual({ en: "Board", "zh-CN": "看板" });
    expect(definition.description).toEqual({
      en: "Test board node.",
      "zh-CN": "测试看板节点。",
    });
    expect(definition.inputs[0]).toMatchObject({
      id: "in",
      dataType: "any",
      required: true,
      label: { en: "Input", "zh-CN": "输入" },
    });
    expect(definition.configSchema.fields[1]?.options?.[0]).toEqual({
      value: "open",
      label: { en: "Open", "zh-CN": "打开" },
    });
    expect(definition.renderer).toEqual({
      tier: "declarative",
      view: "form",
      fields: ["title"],
    });
    expect(definition.defaultData).toEqual({
      title: "Untitled",
      status: "open",
      count: 1,
    });
    expect(definition.migrations?.[0]).toEqual({
      fromVersion: 1,
      toVersion: 2,
      renamedFields: { name: "title" },
      defaultValues: { status: "open" },
      removedFields: ["legacy"],
    });
    expect(definition.styleDefaults).toEqual({ fill: "#ffffff", opacity: 0.9 });
    expect(definition.layoutHints).toEqual({
      defaultWidth: 280,
      defaultHeight: 200,
      resizable: true,
    });
    expect(definition.status).toBe("preview");
  });

  test("filters sandbox capabilities by plugin grants and normalizes checksum", () => {
    const result = createCanvasNodeDefinitionFromPluginContribution(
      makeEntry({
        node: makeSandboxedContribution(),
        grantedCapabilities: ["ui:panel", "vault:read"],
      }),
    );
    const renderer = result.definition?.renderer;
    expect(renderer?.tier).toBe("sandboxed");
    if (renderer?.tier !== "sandboxed") {
      return;
    }
    expect(renderer.sha256).toBe("a".repeat(64));
    expect(renderer.capabilities).toEqual([
      "node.read",
      "node.write",
      "vault.read",
      "media.read",
      "approval.request",
      "export.request",
      "action.dispatch",
    ]);
    expect(renderer.timeoutMs).toBe(1200);
    expect(renderer.maxPayloadBytes).toBe(4096);
    expect(renderer.maxMessagesPerSecond).toBe(20);
  });

  test("rejects reserved types, trusted tiers, executable migrations and invalid entries", () => {
    const reserved = createCanvasNodeDefinitionFromPluginContribution(
      makeEntry({ node: makeDeclarativeContribution({ type: "note" }) }),
    );
    expect(reserved.definition).toBeNull();
    expect(reserved.diagnostics[0]?.code).toBe("reserved-node-type");

    const trusted = createCanvasNodeDefinitionFromPluginContribution(
      makeEntry({
        node: makeDeclarativeContribution({
          renderer: {
            tier: "trusted",
          } as unknown as CanvasPluginNodeContributionInput["renderer"],
        }),
      }),
    );
    expect(trusted.definition).toBeNull();
    expect(trusted.diagnostics[0]?.code).toBe("trusted-tier-rejected");

    const executable = createCanvasNodeDefinitionFromPluginContribution(
      makeEntry({
        node: makeDeclarativeContribution({
          migrations: [
            {
              fromVersion: 1,
              toVersion: 2,
              transform: () => ({}),
            } as unknown as NonNullable<
              CanvasPluginNodeContributionInput["migrations"]
            >[number],
          ],
        }),
      }),
    );
    expect(executable.definition).toBeNull();
    expect(executable.diagnostics[0]?.code).toBe(
      "executable-migration-rejected",
    );

    const invalid = createCanvasNodeDefinitionFromPluginContribution(
      makeEntry({
        node: makeDeclarativeContribution({
          configSchema: {
            fields: [
              {
                key: "title",
                type: "text",
                label: "Title",
                required: true,
              },
            ],
          },
          defaultData: {},
        }),
      }),
    );
    expect(invalid.definition).toBeNull();
    expect(invalid.diagnostics[0]?.code).toBe("invalid-definition");

    expect(
      createCanvasNodeDefinitionFromPluginContribution({
        ...makeEntry(),
        pluginId: "",
      }).diagnostics[0]?.code,
    ).toBe("invalid-entry");
  });
});

describe("plugin Canvas node registry composition", () => {
  test("composes over built-ins without mutating the global singleton and resolves conflicts deterministically", () => {
    const globalBefore = getDefaultCanvasNodeRegistry().size;
    const conflictNode = (label: string) =>
      makeDeclarativeContribution({ label, type: "org.kveria.shared" });
    const result = createCanvasNodeRegistryFromPluginContributions([
      makeEntry({
        pluginId: "org.kveria.zeta",
        node: conflictNode("Zeta Shared"),
      }),
      makeEntry({
        pluginId: "org.kveria.beta",
        node: conflictNode("Beta Shared"),
      }),
      makeEntry({
        pluginId: "org.kveria.alpha",
        node: makeDeclarativeContribution(),
      }),
      makeEntry({
        pluginId: "org.kveria.reserved",
        node: makeDeclarativeContribution({ type: "group" }),
      }),
    ]);
    expect(getDefaultCanvasNodeRegistry().size).toBe(globalBefore);
    expect(
      getDefaultCanvasNodeRegistry().resolveLatest("org.kveria.shared"),
    ).toBeNull();
    expect(
      result.diagnostics.some((item) => item.code === "reserved-node-type"),
    ).toBe(true);
    expect(result.diagnostics.some((item) => item.code === "conflict")).toBe(
      true,
    );
    const shared = result.registry.resolveLatest("org.kveria.shared");
    expect(shared?.label.en).toBe("Beta Shared");
    expect(result.registry.resolveLatest("note")).not.toBeNull();
    expect(
      result.registrations.find((item) => item.key === "org.kveria.shared@2")
        ?.pluginId,
    ).toBe("org.kveria.beta");
  });

  test("hot removal of plugin entries immediately drops definitions to unknown placeholders", () => {
    const entries = [makeEntry()];
    const withPlugin = createCanvasNodeRegistryFromPluginContributions(entries);
    expect(
      withPlugin.registry.resolveLatest("org.kveria.test.board"),
    ).not.toBeNull();
    const node = {
      id: "node-1",
      type: "org.kveria.test.board",
      typeVersion: 2,
      position: { x: 0, y: 0 },
      size: { width: 240, height: 160 },
      data: { title: "Hello", status: "open" },
    } as unknown as CanvasNode;
    expect(withPlugin.registry.resolveNode(node).unknown).toBe(false);
    const afterDisable = createCanvasNodeRegistryFromPluginContributions([]);
    const resolution = afterDisable.registry.resolveNode(node);
    expect(resolution.unknown).toBe(true);
    expect(resolution.definition).toBeNull();
    expect(
      afterDisable.registry.resolve("org.kveria.test.board", 2),
    ).toBeNull();
    expect(afterDisable.registry.size).toBe(
      createDefaultCanvasNodeRegistry().size,
    );
  });
});

describe("active plugin Canvas node catalog validation", () => {
  test("accepts valid entries and rejects invalid metadata, grants, contributions and duplicates", () => {
    const entry = makeEntry({ node: makeSandboxedContribution() });
    const catalog = {
      llmProviders: [],
      fileViewers: [],
      ingestors: [],
      tools: [],
      graphDefaults: [],
      workflowNodes: [],
      motionNodes: [],
      themes: [],
      canvasNodes: [
        {
          pluginId: entry.pluginId,
          pluginName: entry.pluginName,
          pluginVersion: entry.pluginVersion,
          runtime: entry.runtime,
          node: entry.node,
          grantedCapabilities: entry.grantedCapabilities,
          allowedSourceRefIds: ["notes"],
        },
      ],
    } as unknown as ActivePluginContributionsCatalog;
    const validated = validatePluginCanvasNodeCatalog(catalog);
    expect(validated.canvasNodes).toHaveLength(1);
    expect(validated.canvasNodes[0]?.node.renderer).toMatchObject({
      tier: "sandboxed",
      sha256: "a".repeat(64),
    });

    const expectInvalid = (mutate: (raw: Record<string, unknown>) => void) => {
      const raw = JSON.parse(
        JSON.stringify({
          ...catalog,
          canvasNodes: [
            {
              pluginId: entry.pluginId,
              pluginName: entry.pluginName,
              pluginVersion: entry.pluginVersion,
              runtime: entry.runtime,
              node: entry.node,
              grantedCapabilities: entry.grantedCapabilities,
            },
          ],
        }),
      ) as Record<string, unknown>;
      mutate(raw);
      expect(() =>
        validatePluginCanvasNodeCatalog(
          raw as unknown as ActivePluginContributionsCatalog,
        ),
      ).toThrow(IpcProtocolError);
    };

    expectInvalid((raw) => {
      (
        raw.canvasNodes as Array<Record<string, unknown>>
      )[0]!.grantedCapabilities = [];
    });
    expectInvalid((raw) => {
      const list = raw.canvasNodes as Array<Record<string, unknown>>;
      list.push({ ...list[0]! });
    });
    expectInvalid((raw) => {
      const list = raw.canvasNodes as Array<Record<string, unknown>>;
      (list[0]!.node as Record<string, unknown>).type = "note";
    });
    expectInvalid((raw) => {
      const list = raw.canvasNodes as Array<Record<string, unknown>>;
      const node = list[0]!.node as Record<string, unknown>;
      node.renderer = {
        tier: "trusted",
        componentId: "builtin:note",
        bundled: true,
      };
    });
  });
});

describe("workbench plugin Canvas runtime and sandbox host", () => {
  function buildSandboxedEntries(): ActivePluginCanvasNodeEntryUi[] {
    return [
      {
        pluginId: "org.kveria.beta",
        pluginName: "Beta Plugin",
        pluginVersion: "0.2.0",
        runtime: "js-utility",
        node: makeSandboxedContribution({
          type: "org.kveria.test.review",
        }),
        grantedCapabilities: [
          "ui:panel",
          "vault:read",
          "vault:write",
          "vault:read",
        ],
        allowedSourceRefIds: ["notes"],
      } as unknown as ActivePluginCanvasNodeEntryUi,
    ];
  }

  const explorerSources = [
    {
      id: "source:notes",
      parentId: null,
      name: "Notes",
      path: "/mock-vault/notes",
      kind: "folder" as const,
      status: "synced" as const,
      sourceRefId: "notes",
      access: "read-write" as const,
    },
  ];
  const activeVaultSources = [
    {
      id: "notes",
      label: "Notes",
      rootUri: "/mock-vault/notes",
      includeGlobs: ["**/*"],
      excludeGlobs: [],
      access: "read-write" as const,
    },
    {
      id: "other",
      label: "Other",
      rootUri: "/mock-vault/other",
      includeGlobs: ["**/*"],
      excludeGlobs: [],
      access: "read-write" as const,
    },
  ];

  const node = {
    id: "review-1",
    type: "org.kveria.test.review",
    typeVersion: 1,
    position: { x: 0, y: 0 },
    size: { width: 240, height: 160 },
    data: {},
  } as unknown as CanvasNode;

  test("builds registry from typed catalog and drops definitions after hot disable", () => {
    const entries = buildSandboxedEntries();
    const runtime = buildWorkbenchPluginCanvasRegistry(entries);
    expect(
      runtime.registry.resolve("org.kveria.test.review", 1),
    ).not.toBeNull();
    expect(runtime.registrations[0]?.pluginId).toBe("org.kveria.beta");
    const disabled = buildWorkbenchPluginCanvasRegistry([]);
    expect(disabled.registry.resolveNode(node).unknown).toBe(true);
  });

  test("gates sandbox callbacks by descriptor capabilities, grants and SourceRef confinement", async () => {
    const conversion = buildWorkbenchPluginCanvasRegistry(
      buildSandboxedEntries(),
    );
    const readCalls: Array<Record<string, unknown>> = [];
    const rendererCalls: Array<Record<string, unknown>> = [];
    const bridge: Partial<KveriaRendererBridge> = {
      readNote: async (request) => {
        readCalls.push(request as unknown as Record<string, unknown>);
        return {
          vaultId: "vault-a",
          filePath: request.filePath,
          content: "secret",
          byteSize: 6,
          mtimeMs: 1,
          sha256: "b".repeat(64),
        };
      },
      readPluginCanvasNodeRenderer: async (request) => {
        rendererCalls.push(request as unknown as Record<string, unknown>);
        return {
          pluginId: request.pluginId,
          nodeType: request.nodeType,
          typeVersion: request.typeVersion,
          entry: "ui/board.html",
          sha256: "a".repeat(64),
          html: "<!doctype html><body>renderer</body>",
          url: `kveria-plugin-asset://${request.pluginId}/${encodeURIComponent(request.nodeType)}/${request.typeVersion}/ui/board.html`,
        };
      },
    };
    const host = createWorkbenchPluginCanvasSandboxHost({
      conversion,
      vaultId: "vault-a",
      explorerSources,
      activeVaultSources,
      resolveBridge: () => bridge,
    });
    expect(host.vaultRead).toBeDefined();
    const read = await host.vaultRead?.({
      node,
      path: "notes/welcome.md",
      sourceRefId: "notes",
    });
    expect(read).toMatchObject({
      path: "notes/welcome.md",
      sourceRefId: "notes",
      content: "secret",
      sha256: "b".repeat(64),
    });
    expect(readCalls[0]).toEqual({
      vaultId: "vault-a",
      filePath: "/mock-vault/notes/notes/welcome.md",
    });
    await expect(
      host.vaultRead?.({
        node,
        path: "notes/welcome.md",
        sourceRefId: "other",
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });

    const media = await host.resolveMedia?.({
      node,
      path: "assets/photo.png",
      sourceRefId: "notes",
    });
    expect(media).toEqual({
      url: "kveria-media://vault-a/notes/assets/photo.png",
    });
    await expect(
      host.resolveMedia?.({
        node,
        path: "assets/photo.png",
        sourceRefId: "other",
      }),
    ).rejects.toMatchObject({ code: "CAPABILITY_DENIED" });

    expect(() =>
      host.requestApproval?.({ node, title: "Approve", reason: "test" }),
    ).toThrow(/Host approval dialogs/);
    expect(() => host.requestExport?.({ node, format: "html" })).toThrow(
      /Host export delegation/,
    );

    const descriptor = conversion.registry.resolve(
      "org.kveria.test.review",
      1,
    )?.renderer;
    if (descriptor?.tier !== "sandboxed") {
      throw new Error("Expected sandboxed descriptor");
    }
    const assetUrl = await host.resolveRendererAssetUrl?.(descriptor, { node });
    expect(assetUrl).toBe(
      "kveria-plugin-asset://org.kveria.beta/org.kveria.test.review/1/ui/board.html",
    );
    expect(rendererCalls[0]).toEqual({
      pluginId: "org.kveria.beta",
      nodeType: "org.kveria.test.review",
      typeVersion: 1,
    });
    expect(
      await host.resolveRendererAssetUrl?.(
        { ...descriptor, sha256: "c".repeat(64) },
        { node },
      ),
    ).toBeNull();

    const badUrlBridge: Partial<KveriaRendererBridge> = {
      readPluginCanvasNodeRenderer: async (request) => ({
        pluginId: request.pluginId,
        nodeType: request.nodeType,
        typeVersion: request.typeVersion,
        entry: "ui/board.html",
        sha256: "a".repeat(64),
        html: "<!doctype html><body>renderer</body>",
        url: "https://evil.example/ui/board.html",
      }),
    };
    const badUrlHost = createWorkbenchPluginCanvasSandboxHost({
      conversion,
      vaultId: "vault-a",
      explorerSources,
      activeVaultSources,
      resolveBridge: () => badUrlBridge,
    });
    expect(
      await badUrlHost.resolveRendererAssetUrl?.(descriptor, { node }),
    ).toBeNull();

    const deniedConversion = buildWorkbenchPluginCanvasRegistry([
      {
        pluginId: "org.kveria.declarative",
        pluginName: "Declarative Only",
        pluginVersion: "0.1.0",
        runtime: "js-utility",
        node: makeDeclarativeContribution({
          type: "org.kveria.test.plain",
        }),
        grantedCapabilities: ["ui:panel"],
      } as unknown as ActivePluginCanvasNodeEntryUi,
    ]);
    const deniedHost = createWorkbenchPluginCanvasSandboxHost({
      conversion: deniedConversion,
      vaultId: "vault-a",
      explorerSources,
      activeVaultSources,
      resolveBridge: () => bridge,
    });
    await expect(
      deniedHost.vaultRead?.({
        node: {
          ...node,
          type: "org.kveria.test.plain",
          typeVersion: 2,
        } as CanvasNode,
        path: "notes/welcome.md",
        sourceRefId: "notes",
      }),
    ).rejects.toMatchObject({ code: "METHOD_UNAVAILABLE" });
  });

  test("resolves declarative plugin media within SourceRef confinement", () => {
    const conversion = buildWorkbenchPluginCanvasRegistry(
      buildSandboxedEntries(),
    );
    const resolveMedia = createWorkbenchPluginCanvasMediaResolver({
      conversion,
      vaultId: "vault-a",
      explorerSources,
      activeVaultSources,
    });
    expect(resolveMedia("assets/photo.png", node)).toBe(
      "kveria-media://vault-a/notes/assets/photo.png",
    );
    expect(
      resolveMedia("kveria-media://vault-a/other/assets/photo.png", node),
    ).toBeNull();
    expect(
      resolveMedia("kveria-media://vault-a/notes/assets/photo.png", node),
    ).toBe("kveria-media://vault-a/notes/assets/photo.png");
    expect(resolveMedia("../escape.png", node)).toBeNull();
    expect(resolveMedia("https://evil.example/x.png", node)).toBeNull();
  });
});
