import { describe, expect, test } from "bun:test";
import {
  resolvePluginContributes,
  validatePluginManifest,
  type PluginCanvasNodeContribution,
  type PluginManifest,
} from "@kveria/plugin-sdk";
import {
  KvpkgError,
  parsePluginContributesField,
  resolvePluginHostContributes,
  type PluginHostManifest,
} from "@kveria/plugin-host";

function makeDeclaration(
  overrides: Partial<PluginCanvasNodeContribution> = {},
): PluginCanvasNodeContribution {
  return {
    type: "org.kveria.demo.board",
    typeVersion: 2,
    label: "Demo Board",
    labelI18n: { "zh-CN": "演示看板" },
    description: "Declarative board node",
    descriptionI18n: { "zh-CN": "声明式看板节点" },
    category: "plugins",
    icon: "board",
    inputs: [{ id: "in", label: "Input", dataType: "any", required: true }],
    outputs: [{ id: "out", label: "Output", dataType: "any" }],
    configSchema: {
      fields: [
        {
          key: "title",
          type: "text",
          label: "Title",
          labelI18n: { "zh-CN": "标题" },
          required: true,
          maxLength: 128,
          defaultValue: "Board",
        },
        {
          key: "state",
          type: "select",
          label: "State",
          options: [
            { value: "todo", label: "Todo" },
            { value: "done", label: "Done" },
          ],
          defaultValue: "todo",
        },
      ],
    },
    defaultData: { title: "Board", state: "todo" },
    renderer: { tier: "declarative", view: "form", fields: ["title", "state"] },
    exportCapabilities: [
      { format: "markdown", kind: "semantic", serializer: "demo:board-md" },
    ],
    agentDescription: "Board node with title and state fields.",
    agentReadableFields: ["title", "state"],
    agentWritableFields: ["title"],
    migrations: [
      {
        fromVersion: 1,
        toVersion: 2,
        renamedFields: { name: "title" },
        defaultValues: { state: "todo" },
      },
    ],
    styleDefaults: { fill: "#112233", opacity: 0.9 },
    layoutHints: { defaultWidth: 260, defaultHeight: 160, minWidth: 120 },
    status: "preview",
    ...overrides,
  };
}

function makeSandboxDeclaration(
  overrides: Partial<PluginCanvasNodeContribution> = {},
): PluginCanvasNodeContribution {
  const declaration = makeDeclaration({
    type: "org.kveria.demo.rich",
    typeVersion: 2,
    renderer: {
      tier: "sandboxed",
      entry: "ui/rich.html",
      sha256: "a".repeat(64),
      capabilities: ["node.read", "node.write", "vault.read"],
      timeoutMs: 1500,
      maxPayloadBytes: 8192,
      maxMessagesPerSecond: 30,
    },
    migrations: [],
    ...overrides,
  });
  return declaration;
}

function makeManifest(
  contributes: PluginManifest["contributes"],
  overrides: Partial<PluginManifest> = {},
): PluginManifest {
  return {
    id: "org.kveria.canvas-demo",
    name: "Canvas Demo",
    version: "0.1.0",
    kind: "workbench-panel",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["ui:panel", "vault:read", "vault:write"],
    contributes,
    ...overrides,
  };
}

describe("plugin canvasNodes manifest contributions", () => {
  test("validates declarative and sandboxed contributions and merges contributes aliases", () => {
    const manifest = makeManifest({
      canvasNodes: [makeDeclaration(), makeSandboxDeclaration()],
    });
    const report = validatePluginManifest(manifest);
    expect(report.errors).toEqual([]);
    expect(report.valid).toBe(true);
    const merged = resolvePluginContributes(manifest);
    expect(merged.canvasNodes?.map((node) => node.type)).toEqual([
      "org.kveria.demo.board",
      "org.kveria.demo.rich",
    ]);
    expect(merged.canvasNodes?.[0]?.labelI18n?.["zh-CN"]).toBe("演示看板");
    expect(merged.canvasNodes?.[1]?.renderer).toMatchObject({
      tier: "sandboxed",
      entry: "ui/rich.html",
      sha256: "a".repeat(64),
    });

    const legacy = makeManifest(undefined, {
      contributes: undefined,
      extensions: { canvasNodes: [makeDeclaration()] },
    });
    expect(validatePluginManifest(legacy).valid).toBe(true);
    expect(resolvePluginContributes(legacy).canvasNodes).toHaveLength(1);
  });

  test("rejects trust-tier violations, executable/unsafe renderer references, checksum and schema errors", () => {
    const invalidCases: Array<Partial<PluginCanvasNodeContribution>> = [
      {
        renderer: {
          tier: "trusted",
          componentId: "builtin:evil",
          bundled: true,
        } as never,
      },
      {
        renderer: {
          tier: "sandboxed",
          entry: "ui/app.html",
          sha256: "a".repeat(64),
          html: "<script>alert(1)</script>",
        } as never,
      },
      {
        renderer: {
          tier: "sandboxed",
          entry: "ui/app.html",
          sha256: "a".repeat(64),
          code: "fetch('/secrets')",
        } as never,
      },
      {
        renderer: {
          tier: "sandboxed",
          entry: "https://evil.example/app.html",
          sha256: "a".repeat(64),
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
        } as never,
      },
      {
        renderer: {
          tier: "sandboxed",
          entry: "ui/app.html",
          sha256: "z".repeat(64),
        },
      },
      {
        renderer: {
          tier: "sandboxed",
          entry: "ui/app.html",
          sha256: "a".repeat(64),
          capabilities: ["credentials.read" as never],
        },
      },
      {
        type: "note",
      },
      {
        type: "bad type!",
      },
      {
        agentDescription: "",
      },
      {
        exportCapabilities: [
          { format: "markdown", kind: "semantic" },
          { format: "markdown", kind: "static-frame" },
        ],
      },
      {
        configSchema: {
          fields: [
            {
              key: "mode",
              type: "select",
              label: "Mode",
              options: [],
              defaultValue: "x",
            },
          ],
        },
        defaultData: { mode: "x" },
      },
      {
        renderer: { tier: "declarative", view: "form", fields: ["missing"] },
      },
      {
        migrations: [
          {
            fromVersion: 1,
            toVersion: 2,
            transform: "() => ({})",
          } as never,
        ],
      },
    ];
    for (const overrides of invalidCases) {
      const manifest = makeManifest({
        canvasNodes: [makeDeclaration(overrides)],
      });
      const report = validatePluginManifest(manifest);
      expect(report.valid).toBe(false);
      expect(report.errors.length).toBeGreaterThan(0);
    }

    const missingPanelCap = makeManifest(
      { canvasNodes: [makeDeclaration()] },
      { capabilities: ["vault:read"] },
    );
    expect(validatePluginManifest(missingPanelCap).valid).toBe(false);
    expect(validatePluginManifest(missingPanelCap).errors.join("\n")).toContain(
      '"ui:panel"',
    );

    const missingVaultCap = makeManifest(
      { canvasNodes: [makeSandboxDeclaration()] },
      { capabilities: ["ui:panel"] },
    );
    const missingReport = validatePluginManifest(missingVaultCap);
    expect(missingReport.valid).toBe(false);
    expect(missingReport.errors.join("\n")).toContain('"vault:read"');

    const duplicateAcrossAliases = makeManifest(
      {
        canvasNodes: [makeDeclaration()],
      },
      {
        extensions: { canvasNodes: [makeDeclaration()] },
      },
    );
    const dupReport = validatePluginManifest(duplicateAcrossAliases);
    expect(dupReport.valid).toBe(false);
    expect(dupReport.errors.join("\n")).toContain(
      "Duplicate canvasNodes definition",
    );
  });

  test("host contributes parser and resolver enforce parity with SDK validation", () => {
    const parsed = parsePluginContributesField(
      {
        canvasNodes: [makeDeclaration(), makeSandboxDeclaration()],
      },
      "contributes",
    );
    expect(parsed?.canvasNodes).toHaveLength(2);
    expect(parsed?.canvasNodes?.[0]?.renderer.tier).toBe("declarative");
    expect(parsed?.canvasNodes?.[1]?.renderer.tier).toBe("sandboxed");

    const hostManifest: PluginHostManifest = {
      id: "org.kveria.canvas-demo",
      name: "Canvas Demo",
      version: "0.1.0",
      kind: "workbench-panel",
      entryPoint: "dist/index.js",
      minKveriaVersion: "0.0.1",
      license: "Apache-2.0",
      capabilities: ["ui:panel"],
      contributes: { canvasNodes: [makeDeclaration()] },
      extensions: {
        canvasNodes: [makeSandboxDeclaration()],
      },
    };
    const resolved = resolvePluginHostContributes(hostManifest);
    expect(resolved.canvasNodes?.map((node) => node.type)).toEqual([
      "org.kveria.demo.board",
      "org.kveria.demo.rich",
    ]);

    for (const badContribution of [
      makeDeclaration({
        renderer: {
          tier: "trusted",
          componentId: "builtin:evil",
          bundled: true,
        } as never,
      }),
      makeDeclaration({
        renderer: {
          tier: "sandboxed",
          entry: "javascript:alert(1).html",
          sha256: "a".repeat(64),
        },
      }),
      makeDeclaration({
        renderer: {
          tier: "sandboxed",
          entry: "ui/rich.html",
          sha256: "deadbeef",
        },
      }),
      makeDeclaration({
        renderer: {
          tier: "sandboxed",
          entry: "ui/rich.html",
          sha256: "a".repeat(64),
          html: "<script>1</script>",
        } as never,
      }),
      makeDeclaration({ type: "note" }),
      makeDeclaration({ type: "bad type!" }),
      makeDeclaration({ agentDescription: "" }),
      makeDeclaration({
        renderer: { tier: "declarative", view: "unknown-view" as never },
      }),
    ]) {
      let threw = false;
      try {
        parsePluginContributesField(
          { canvasNodes: [badContribution] },
          "contributes",
        );
      } catch (error: unknown) {
        threw = true;
        expect(error).toBeInstanceOf(KvpkgError);
        expect((error as KvpkgError).code).toBe("MANIFEST_INVALID");
      }
      expect(threw).toBe(true);
    }

    let duplicateThrew = false;
    try {
      parsePluginContributesField(
        { canvasNodes: [makeDeclaration(), makeDeclaration()] },
        "extensions",
      );
    } catch (error: unknown) {
      duplicateThrew = true;
      expect(error).toBeInstanceOf(KvpkgError);
    }
    expect(duplicateThrew).toBe(true);
  });
  test("allows action.dispatch sandbox capability and reserves built-in control/generator types", () => {
    const withAction = makeSandboxDeclaration({
      renderer: {
        tier: "sandboxed",
        entry: "ui/rich.html",
        sha256: "a".repeat(64),
        capabilities: ["node.read", "action.dispatch"],
        timeoutMs: 1500,
        maxPayloadBytes: 8192,
        maxMessagesPerSecond: 30,
      },
    });
    const manifest = makeManifest({ canvasNodes: [withAction] });
    const report = validatePluginManifest(manifest);
    expect(report.errors).toEqual([]);
    expect(report.valid).toBe(true);
    const merged = resolvePluginContributes(manifest);
    expect(merged.canvasNodes?.[0]?.renderer).toMatchObject({
      tier: "sandboxed",
      capabilities: ["node.read", "action.dispatch"],
    });
    const parsed = parsePluginContributesField(
      { canvasNodes: [withAction] },
      "contributes",
    );
    expect(parsed?.canvasNodes?.[0]?.renderer).toMatchObject({
      capabilities: ["node.read", "action.dispatch"],
    });
    for (const reservedType of ["control", "generator"]) {
      const reservedManifest = makeManifest({
        canvasNodes: [makeDeclaration({ type: reservedType })],
      });
      expect(validatePluginManifest(reservedManifest).valid).toBe(false);
      let threw = false;
      try {
        parsePluginContributesField(
          { canvasNodes: [makeDeclaration({ type: reservedType })] },
          "contributes",
        );
      } catch {
        threw = true;
      }
      expect(threw).toBe(true);
    }
  });
  test("accepts pdf, html, excalidraw and drawio export capability declarations", () => {
    const contribution = makeDeclaration({
      exportCapabilities: [
        { format: "html", kind: "static-frame" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
    });
    const manifest = makeManifest({ canvasNodes: [contribution] });
    const report = validatePluginManifest(manifest);
    expect(report.errors).toEqual([]);
    expect(report.valid).toBe(true);
    const parsed = parsePluginContributesField(
      { canvasNodes: [contribution] },
      "contributes",
    );
    expect(
      parsed?.canvasNodes?.[0]?.exportCapabilities.map((item) => item.format),
    ).toEqual(["html", "pdf", "excalidraw", "drawio"]);
  });
});
