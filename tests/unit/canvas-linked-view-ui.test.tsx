import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CANVAS_ACTOR_EXTENSION_KEY,
  CANVAS_LINKED_VIEW_EXTENSION_KEY,
  attachLinkedCanvasView,
  createCanvasActorConfig,
  createCanvasActorControl,
  createCanvasNode,
  createEmptyCanvasDocument,
  validateCanvasDocument,
  type CanvasDocument,
  type CanvasLinkedViewBinding,
  type CanvasLinkedViewFacts,
} from "../../packages/canvas/src/core.ts";
import { CanvasPanel } from "../../packages/canvas/src/index.ts";

const VALID_SHA =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function makeBinding(
  overrides: Partial<CanvasLinkedViewBinding> = {},
): CanvasLinkedViewBinding {
  return {
    pluginId: "com.example.graph",
    viewerId: "node-graph",
    sourceRefId: "notes",
    relativePath: "graphs/sample.json",
    sourceSha256: VALID_SHA,
    params: { horizon: 2 },
    pluginVersion: "0.1.0",
    ...overrides,
  };
}

function makeLinkedDocument(
  mode: "linked" | "snapshot" = "linked",
): CanvasDocument {
  const base = createEmptyCanvasDocument({
    id: "linked-panel",
    title: "Linked Panel",
  });
  return attachLinkedCanvasView(
    {
      ...base,
      nodes: [createCanvasNode("note", { id: "n1", title: "Projected Node" })],
    },
    { mode, binding: makeBinding() },
  );
}

function renderPanel(
  document: CanvasDocument,
  overrides: Partial<Parameters<typeof CanvasPanel>[0]> = {},
): string {
  return renderToStaticMarkup(
    createElement(CanvasPanel, {
      document,
      locale: "en",
      onChange: () => undefined,
      ...overrides,
    }),
  );
}

describe("CanvasPanel generic linked view UI", () => {
  test("renders linked banner, source/plugin binding, and explicit actions", () => {
    const html = renderPanel(makeLinkedDocument(), {
      linkedView: {
        facts: {
          sourceExists: true,
          sourceSha256: VALID_SHA,
          pluginActive: true,
          projectionAvailable: true,
        },
        onRefresh: () => undefined,
        onSaveSnapshot: () => undefined,
        onSaveLinkedView: () => undefined,
      },
    });
    expect(html).toContain('data-testid="kveria-canvas-linked-view-banner"');
    expect(html).toContain('data-linked-view-mode="linked"');
    expect(html).toContain('data-testid="kveria-canvas-linked-view-badge"');
    expect(html).toContain("Linked Canvas View");
    expect(html).toContain("notes/graphs/sample.json");
    expect(html).toContain("com.example.graph/node-graph@0.1.0");
    expect(html).toContain('data-testid="kveria-canvas-linked-view-refresh"');
    expect(html).toContain(
      'data-testid="kveria-canvas-linked-view-save-snapshot"',
    );
    expect(html).toContain(
      'data-testid="kveria-canvas-linked-view-save-linked"',
    );
    expect(html).not.toContain(
      'data-testid="kveria-canvas-linked-view-diagnostics"',
    );
  });

  test("renders explicit diagnostics for stale/missing/plugin/projection facts", () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly facts: CanvasLinkedViewFacts;
      readonly codes: readonly string[];
      readonly text: string;
    }> = [
      {
        name: "tampered",
        facts: {
          sourceExists: true,
          sourceSha256: "f".repeat(64),
          pluginActive: true,
          projectionAvailable: true,
        },
        codes: ["SOURCE_TAMPERED"],
        text: "Bound source changed since projection",
      },
      {
        name: "missing",
        facts: {
          sourceExists: false,
          pluginActive: true,
          projectionAvailable: true,
        },
        codes: ["MISSING_SOURCE"],
        text: "Bound source file is missing",
      },
      {
        name: "plugin unavailable",
        facts: {
          sourceExists: true,
          sourceSha256: VALID_SHA,
          pluginActive: false,
          projectionAvailable: false,
        },
        codes: ["PLUGIN_UNAVAILABLE"],
        text: "Projection plugin is disabled",
      },
      {
        name: "projection unavailable",
        facts: {
          sourceExists: true,
          sourceSha256: VALID_SHA,
          pluginActive: true,
          projectionAvailable: false,
        },
        codes: ["PROJECTION_UNAVAILABLE"],
        text: "Projection viewer is unavailable",
      },
    ];
    for (const item of cases) {
      const html = renderPanel(makeLinkedDocument(), {
        linkedView: { facts: item.facts },
      });
      expect(html).toContain(
        'data-testid="kveria-canvas-linked-view-diagnostics"',
      );
      for (const code of item.codes) {
        expect(html).toContain(`data-diagnostic-code="${code}"`);
      }
      expect(html).toContain(item.text);
    }
  });

  test("renders snapshot mode without refresh action and unsupported metadata banner", () => {
    const snapshotHtml = renderPanel(makeLinkedDocument("snapshot"), {
      linkedView: {
        facts: {
          sourceExists: false,
          pluginActive: false,
          projectionAvailable: false,
        },
        onRefresh: () => undefined,
        onSaveSnapshot: () => undefined,
      },
    });
    expect(snapshotHtml).toContain('data-linked-view-mode="snapshot"');
    expect(snapshotHtml).toContain("Self-contained snapshot copy");
    expect(snapshotHtml).not.toContain(
      'data-testid="kveria-canvas-linked-view-refresh"',
    );
    expect(snapshotHtml).not.toContain(
      'data-testid="kveria-canvas-linked-view-diagnostics"',
    );

    const futureBase = createEmptyCanvasDocument({ id: "future-linked" });
    const future = validateCanvasDocument({
      ...futureBase,
      extensions: {
        [CANVAS_LINKED_VIEW_EXTENSION_KEY]: {
          schemaVersion: 3,
          mode: "linked",
          binding: makeBinding(),
        },
      },
    });
    expect(future.valid).toBe(true);
    const futureHtml = renderPanel(future.document!);
    expect(futureHtml).toContain(
      'data-testid="kveria-canvas-linked-view-unsupported"',
    );
    expect(futureHtml).toContain("unsupported schema version");
  });

  test("keeps runtime actor controls interactive in read-only projections when enabled", () => {
    const base = createEmptyCanvasDocument({ id: "actor-linked" });
    const actorNode = createCanvasNode("control", {
      id: "ctrl-node",
      title: "Control",
      actor: createCanvasActorConfig({
        controls: [
          createCanvasActorControl({
            id: "increment",
            label: "Increment",
            kind: "button",
            action: { type: "world.increment", name: "counter", delta: 1 },
          }),
        ],
      }),
    });
    const doc = validateCanvasDocument({
      ...base,
      nodes: [actorNode],
    }).document!;
    expect(
      doc.nodes[0]?.extensions?.[CANVAS_ACTOR_EXTENSION_KEY],
    ).toBeDefined();
    const strictReadOnly = renderPanel(doc, { readOnly: true });
    expect(strictReadOnly).toContain('data-canvas-readonly="true"');
    expect(strictReadOnly).toMatch(
      /data-testid="kveria-canvas-node-control-ctrl-node-increment"[^>]* disabled=""/s,
    );
    const projectionReadOnly = renderPanel(doc, {
      readOnly: true,
      allowRuntimeControlsInReadOnly: true,
    });
    expect(projectionReadOnly).toContain('data-canvas-readonly="true"');
    expect(projectionReadOnly).not.toMatch(
      /data-testid="kveria-canvas-node-control-ctrl-node-increment" disabled=""|data-testid="kveria-canvas-node-control-ctrl-node-increment"[^>]* disabled=""/s,
    );
  });
});
