import { describe, expect, test } from "bun:test";
import {
  CANVAS_LINKED_VIEW_EXTENSION_KEY,
  CANVAS_LINKED_VIEW_LIMITS,
  assertValidCanvasDocument,
  attachLinkedCanvasView,
  createCanvasLinkedViewSnapshot,
  createEmptyCanvasDocument,
  createLinkedCanvasProjectionDocument,
  decodeCanvasLinkedViewMetadata,
  evaluateCanvasLinkedViewStatus,
  parseCanvasDocument,
  serializeCanvasDocument,
  validateCanvasDocument,
  validateCanvasLinkedViewMetadata,
  validateCanvasLinkedViewParams,
  type CanvasLinkedViewBinding,
  type CanvasLinkedViewMetadata,
} from "@kveria/canvas/core";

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
    params: { horizon: 3, mode: "full", nested: { depth: 2 } },
    pluginVersion: "0.1.0",
    label: "Example projection",
    ...overrides,
  };
}

describe("Canvas linked view metadata contract", () => {
  test("validates and normalizes metadata and binding params", () => {
    const metadata = validateCanvasLinkedViewMetadata({
      schemaVersion: 1,
      mode: "linked",
      binding: {
        ...makeBinding({ sourceSha256: VALID_SHA.toUpperCase() }),
        futureField: { keep: true },
      },
      futureTopLevel: "preserved",
    });
    expect(metadata).not.toBeNull();
    expect(metadata?.mode).toBe("linked");
    expect(metadata?.binding.sourceSha256).toBe(VALID_SHA);
    expect(metadata?.binding.params).toEqual({
      horizon: 3,
      mode: "full",
      nested: { depth: 2 },
    });
    expect(
      (metadata as unknown as Record<string, unknown>).futureTopLevel,
    ).toBe("preserved");

    const snapshot = validateCanvasLinkedViewMetadata({
      schemaVersion: 1,
      mode: "snapshot",
      binding: makeBinding({ params: {} }),
    });
    expect(snapshot?.mode).toBe("snapshot");
  });

  test("fails closed on invalid metadata, paths, params, and prototype keys", () => {
    const errors: string[] = [];
    expect(validateCanvasLinkedViewMetadata(null, "meta", errors)).toBeNull();
    expect(errors.join("\n")).toContain("must be a plain object");

    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 2,
        mode: "linked",
        binding: makeBinding(),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 1,
        mode: "live",
        binding: makeBinding(),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 1,
        mode: "linked",
        binding: makeBinding({ pluginId: "Not A Plugin" }),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 1,
        mode: "linked",
        binding: makeBinding({ relativePath: "../escape.json" }),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 1,
        mode: "linked",
        binding: makeBinding({ relativePath: "/abs/path.json" }),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 1,
        mode: "linked",
        binding: makeBinding({ sourceSha256: "abc" }),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 1,
        mode: "linked",
        binding: makeBinding({
          params: [] as unknown as Record<string, never>,
        }),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 1,
        mode: "linked",
        binding: makeBinding({
          params: { badKey: "bad\u0000value" },
        }),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 1,
        mode: "linked",
        binding: makeBinding({
          params: { html: "<script>alert(1)</script>" },
        }),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 1,
        mode: "linked",
        binding: makeBinding({
          params: JSON.parse('{"__proto__":{"polluted":true}}'),
        }),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewMetadata({
        schemaVersion: 1,
        mode: "linked",
        binding: makeBinding({
          label: "<iframe src=x>",
        }),
      }),
    ).toBeNull();
    expect(
      validateCanvasLinkedViewParams({ nested: { "bad key": 1 } }).valid,
    ).toBe(false);
  });

  test("enforces bounded params depth, entries and bytes", () => {
    let deep: unknown = 1;
    for (let i = 0; i <= CANVAS_LINKED_VIEW_LIMITS.maxParamsDepth + 1; i += 1) {
      deep = { nested: deep };
    }
    expect(validateCanvasLinkedViewParams(deep).valid).toBe(false);

    const many: Record<string, number> = {};
    for (let i = 0; i < CANVAS_LINKED_VIEW_LIMITS.maxParamsEntries + 10; i++) {
      many[`key${i}`] = i;
    }
    expect(validateCanvasLinkedViewParams(many).valid).toBe(false);
    expect(
      validateCanvasLinkedViewParams({
        text: "x".repeat(CANVAS_LINKED_VIEW_LIMITS.maxParamStringChars + 1),
      }).valid,
    ).toBe(false);
  });

  test("document validation accepts valid metadata, rejects invalid, preserves future schema", () => {
    const base = createEmptyCanvasDocument({
      id: "canvas-projection",
      title: "Projection",
    });
    const validDoc = {
      ...base,
      extensions: {
        ...(base.extensions ?? {}),
        [CANVAS_LINKED_VIEW_EXTENSION_KEY]: {
          schemaVersion: 1,
          mode: "linked",
          binding: makeBinding(),
        },
      },
    };
    const validated = validateCanvasDocument(validDoc);
    expect(validated.valid).toBe(true);
    const decoded = decodeCanvasLinkedViewMetadata(validated.document!);
    expect(decoded.status).toBe("valid");
    if (decoded.status === "valid") {
      expect(decoded.metadata.binding.pluginId).toBe("com.example.graph");
    }

    const invalid = validateCanvasDocument({
      ...base,
      extensions: {
        [CANVAS_LINKED_VIEW_EXTENSION_KEY]: {
          schemaVersion: 1,
          mode: "linked",
          binding: makeBinding({ relativePath: "../escape" }),
        },
      },
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.join("\n")).toContain("relativePath");

    const future = validateCanvasDocument({
      ...base,
      extensions: {
        [CANVAS_LINKED_VIEW_EXTENSION_KEY]: {
          schemaVersion: 4,
          mode: "future-mode",
          binding: { anything: true },
        },
      },
    });
    expect(future.valid).toBe(true);
    const futureDecoded = decodeCanvasLinkedViewMetadata(future.document!);
    expect(futureDecoded.status).toBe("unsupported");
    if (futureDecoded.status === "unsupported") {
      expect(futureDecoded.schemaVersion).toBe(4);
    }
  });

  test("attaches metadata, replaces untrusted plugin metadata, and snapshots documents", () => {
    const projected = {
      ...createEmptyCanvasDocument({ id: "projected", title: "Projected" }),
      nodes: [],
      extensions: {
        "kveria.linkedView": {
          schemaVersion: 1,
          mode: "snapshot",
          binding: makeBinding({ pluginId: "evil.plugin" }),
        },
        "kveria.custom": { keep: 1 },
      },
    };
    const linked = createLinkedCanvasProjectionDocument(projected, {
      mode: "linked",
      binding: makeBinding(),
    });
    const decoded = decodeCanvasLinkedViewMetadata(linked);
    expect(decoded.status).toBe("valid");
    if (decoded.status === "valid") {
      expect(decoded.metadata.mode).toBe("linked");
      expect(decoded.metadata.binding.pluginId).toBe("com.example.graph");
    }
    expect(linked.extensions?.["kveria.custom"]).toEqual({ keep: 1 });
    const serialized = serializeCanvasDocument(linked);
    const reparsed = parseCanvasDocument(serialized);
    expect(reparsed.valid).toBe(true);

    const snapshot = createCanvasLinkedViewSnapshot(linked);
    const snapshotDecoded = decodeCanvasLinkedViewMetadata(snapshot);
    expect(snapshotDecoded.status).toBe("valid");
    if (snapshotDecoded.status === "valid") {
      expect(snapshotDecoded.metadata.mode).toBe("snapshot");
      expect(snapshotDecoded.metadata.binding).toEqual(
        decoded.status === "valid" ? decoded.metadata.binding : undefined!,
      );
    }
    expect(snapshot.nodes).toEqual(linked.nodes);
    expect(() =>
      attachLinkedCanvasView(
        { ...createEmptyCanvasDocument({ id: "bad" }), nodes: "nope" },
        { mode: "linked", binding: makeBinding() },
      ),
    ).toThrow();
  });

  test("evaluates deterministic linked-view diagnostics and snapshot semantics", () => {
    const metadata: CanvasLinkedViewMetadata = {
      schemaVersion: 1,
      mode: "linked",
      binding: makeBinding(),
    };
    const ok = evaluateCanvasLinkedViewStatus(metadata, {
      sourceExists: true,
      sourceSha256: VALID_SHA,
      pluginActive: true,
      projectionAvailable: true,
    });
    expect(ok.status).toBe("ok");
    expect(ok.code).toBe("OK");
    expect(ok.refreshable).toBe(true);
    expect(ok.selfContained).toBe(false);

    const tampered = evaluateCanvasLinkedViewStatus(metadata, {
      sourceExists: true,
      sourceSha256: "f".repeat(64),
      pluginActive: false,
      projectionAvailable: false,
    });
    expect(tampered.status).toBe("stale");
    expect(tampered.code).toBe("SOURCE_TAMPERED");
    expect(tampered.diagnostics.map((d) => d.code)).toEqual([
      "SOURCE_TAMPERED",
      "PLUGIN_UNAVAILABLE",
    ]);

    const missing = evaluateCanvasLinkedViewStatus(metadata, {
      sourceExists: false,
      pluginActive: true,
      projectionAvailable: true,
    });
    expect(missing.status).toBe("missing");
    expect(missing.code).toBe("MISSING_SOURCE");

    const pluginUnavailable = evaluateCanvasLinkedViewStatus(metadata, {
      sourceExists: true,
      sourceSha256: VALID_SHA,
      pluginActive: false,
      projectionAvailable: false,
    });
    expect(pluginUnavailable.code).toBe("PLUGIN_UNAVAILABLE");

    const projectionUnavailable = evaluateCanvasLinkedViewStatus(metadata, {
      sourceExists: true,
      sourceSha256: VALID_SHA,
      pluginActive: true,
      projectionAvailable: false,
    });
    expect(projectionUnavailable.code).toBe("PROJECTION_UNAVAILABLE");

    const unknownSha = evaluateCanvasLinkedViewStatus(metadata, {
      sourceExists: true,
      sourceSha256: null,
      pluginActive: true,
      projectionAvailable: true,
    });
    expect(unknownSha.status).toBe("ok");

    const snapshot = evaluateCanvasLinkedViewStatus(
      { ...metadata, mode: "snapshot" },
      {
        sourceExists: false,
        sourceSha256: null,
        pluginActive: false,
        projectionAvailable: false,
      },
    );
    expect(snapshot.status).toBe("snapshot");
    expect(snapshot.code).toBe("OK");
    expect(snapshot.selfContained).toBe(true);
    expect(snapshot.refreshable).toBe(false);
  });

  test("rejects oversized params serialized bytes", () => {
    const params: Record<string, string> = {};
    for (let i = 0; i < 20; i += 1) {
      params[`k${i}`] = "x".repeat(
        Math.floor(CANVAS_LINKED_VIEW_LIMITS.maxParamsBytes / 20 + 100),
      );
    }
    expect(validateCanvasLinkedViewParams(params).errors.join("\n")).toContain(
      "serialized params",
    );
  });

  test("assertValidCanvasDocument remains compatible with linked docs", () => {
    const doc = attachLinkedCanvasView(
      createEmptyCanvasDocument({ id: "ok" }),
      { mode: "snapshot", binding: makeBinding() },
    );
    expect(() => assertValidCanvasDocument(doc)).not.toThrow();
  });
});
