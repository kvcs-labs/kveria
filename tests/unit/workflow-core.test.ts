import { describe, expect, test } from "bun:test";
import {
  applyWorkflowMigrations,
  assertValidWorkflowDocument,
  BUILTIN_WORKFLOW_REGISTRY,
  canonicalWorkflowJson,
  createEmptyWorkflowDocument,
  createWorkflowNodeTypeRegistry,
  formatWorkflowErrorMessage,
  KVFLOW_EXTENSION,
  KVFLOW_MIME_TYPE,
  migrateWorkflowDocument,
  parseWorkflowDocument,
  parseWorkflowDocumentOrThrow,
  serializeWorkflowDocument,
  validateWorkflowDocument,
  WORKFLOW_ENGINE_VERSION,
  WORKFLOW_FORMAT,
  WORKFLOW_LIMITS,
  WORKFLOW_SCHEMA_VERSION,
  type WorkflowNodeExecutor,
  type WorkflowNodeTypeRegistration,
} from "@kveria/workflow/core";

function makeRaw(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    format: WORKFLOW_FORMAT,
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    engineVersion: WORKFLOW_ENGINE_VERSION,
    id: "test-flow",
    name: "Test Flow",
    variables: [],
    runPolicy: {},
    nodes: [],
    edges: [],
    ...overrides,
  };
}

function node(
  id: string,
  type: string,
  config: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    type,
    typeVersion: 1,
    position: { x: 0, y: 0 },
    config,
    ...extra,
  };
}

function edge(
  id: string,
  source: string,
  target: string,
  sourcePort = "out",
  targetPort = "in",
  kind: "data" | "control" | "approval" = "data",
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { id, source, target, kind, sourcePort, targetPort, ...extra };
}

const passExecutor: WorkflowNodeExecutor = () => ({ output: null });

function customRegistration(
  type: string,
  ports: WorkflowNodeTypeRegistration["ports"],
  extra: Partial<WorkflowNodeTypeRegistration> = {},
): WorkflowNodeTypeRegistration {
  return {
    type,
    typeVersion: 1,
    ports,
    execute: passExecutor,
    ...extra,
  };
}

const customRegistry = createWorkflowNodeTypeRegistry([
  ...BUILTIN_WORKFLOW_REGISTRY.list(),
  customRegistration("test.pass", [
    { id: "in", direction: "input", dataType: "any", required: true },
    { id: "out", direction: "output", dataType: "any" },
  ]),
  customRegistration("test.num", [
    { id: "in", direction: "input", dataType: "number" },
    { id: "out", direction: "output", dataType: "number" },
  ]),
  customRegistration("test.string", [
    { id: "in", direction: "input", dataType: "string" },
    { id: "out", direction: "output", dataType: "string" },
  ]),
  customRegistration("test.json", [
    { id: "out", direction: "output", dataType: "json" },
  ]),
  customRegistration("test.jsonIn", [
    { id: "in", direction: "input", dataType: "json" },
    { id: "out", direction: "output", dataType: "json" },
  ]),
  customRegistration("test.approvalIn", [
    { id: "in", direction: "input", dataType: "approval" },
    { id: "out", direction: "output", dataType: "approval" },
  ]),
  customRegistration("test.ultimateOut", [
    { id: "out", direction: "output", dataType: "json" },
  ]),
]);

function issueCodes(
  raw: unknown,
  options: Parameters<typeof validateWorkflowDocument>[1] = {},
): readonly string[] {
  return validateWorkflowDocument(raw, options).issues.map(
    (issue) => issue.code,
  );
}

describe("@kveria/workflow core contract", () => {
  test("exports canonical file contract, creates valid empty documents, and round-trips deterministically", () => {
    expect(WORKFLOW_FORMAT).toBe("kveria.workflow");
    expect(KVFLOW_EXTENSION).toBe(".kvflow");
    expect(KVFLOW_MIME_TYPE).toBe("application/vnd.kveria.workflow+json");
    const empty = createEmptyWorkflowDocument({
      id: "empty-flow",
      name: "Empty Flow",
      createdAt: "2026-12-19T00:00:00.000Z",
    });
    expect(empty.format).toBe("kveria.workflow");
    expect(empty.schemaVersion).toBe(1);
    expect(empty.engineVersion).toBe(1);
    expect(empty.variables).toEqual([]);
    expect(empty.nodes).toEqual([]);
    expect(empty.edges).toEqual([]);
    expect(empty.metadata).toEqual({ createdAt: "2026-12-19T00:00:00.000Z" });
    const serialized = serializeWorkflowDocument(empty);
    expect(serialized.endsWith("\n")).toBe(true);
    const parsed = parseWorkflowDocumentOrThrow(serialized);
    expect(parsed).toEqual(empty);
    expect(serializeWorkflowDocument(parsed)).toBe(serialized);
  });

  test("rejects malformed format, schema, engine versions, non-plain documents, and future versions", () => {
    expect(validateWorkflowDocument(null).valid).toBe(false);
    expect(validateWorkflowDocument([]).valid).toBe(false);
    expect(issueCodes(makeRaw({ format: "wrong" }))).toContain(
      "INVALID_DOCUMENT",
    );
    expect(issueCodes(makeRaw({ schemaVersion: 9 }))).toContain(
      "UNSUPPORTED_SCHEMA_VERSION",
    );
    expect(issueCodes(makeRaw({ engineVersion: 2 }))).toContain(
      "UNSUPPORTED_ENGINE_VERSION",
    );
    const future = migrateWorkflowDocument(makeRaw({ schemaVersion: 2 }));
    expect(future.valid).toBe(false);
    expect(future.issues[0]?.code).toBe("UNSUPPORTED_SCHEMA_VERSION");
  });

  test("rejects invalid IDs, names, control characters, unsafe markup, non-finite values, and run policy", () => {
    expect(issueCodes(makeRaw({ id: "../bad" }))).toContain("INVALID_ID");
    expect(issueCodes(makeRaw({ name: "   " }))).toContain("INVALID_NAME");
    expect(issueCodes(makeRaw({ name: "bad\u0000name" }))).toContain(
      "UNSAFE_CONTENT",
    );
    expect(
      issueCodes(makeRaw({ description: "<script>alert(1)</script>" })),
    ).toContain("UNSAFE_CONTENT");
    expect(
      issueCodes(
        makeRaw({
          description: "javascript:alert(1)",
        }),
      ),
    ).toContain("UNSAFE_CONTENT");
    expect(
      issueCodes(
        makeRaw({
          runPolicy: {
            maxDurationMs: 0,
            maxCostUsd: -1,
            maxParallelNodes: 999,
            approvalMode: "sometimes",
          },
        }),
      ),
    ).toContain("INVALID_RUN_POLICY");
    const nonFinite = makeRaw({
      nodes: [node("s", "core.start", { value: Number.NaN })],
    });
    expect(issueCodes(nonFinite)).toContain("VALIDATION_ERROR");
    expect(
      issueCodes(
        makeRaw({
          nodes: [
            node(
              "s",
              "core.start",
              {},
              { position: { x: Number.POSITIVE_INFINITY, y: 0 } },
            ),
          ],
        }),
      ),
    ).toContain("INVALID_POSITION");
  });

  test("rejects prototype-pollution keys and never mutates global prototypes", () => {
    const polluted = JSON.parse(
      JSON.stringify({
        ...makeRaw(),
        __proto__: { polluted: true },
        extensions: { constructor: "x" },
      }),
    ) as Record<string, unknown>;
    const result = validateWorkflowDocument(polluted);
    expect(result.valid).toBe(false);
    const codes = result.issues.map((issue) => issue.code);
    expect(codes).toContain("PROTOTYPE_POLLUTION");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("validates typed variables, defaults, bounds, enums, patterns, and rejects secret variables", () => {
    const valid = validateWorkflowDocument(
      makeRaw({
        variables: [
          {
            name: "who",
            type: "string",
            required: true,
            defaultValue: "Kveria",
            validation: { minLength: 1, maxLength: 32, pattern: "^[A-Za-z]+$" },
          },
          {
            name: "count",
            type: "number",
            defaultValue: 2,
            validation: { min: 0, max: 10, enumValues: [1, 2, 3] },
          },
          { name: "enabled", type: "boolean", defaultValue: true },
          { name: "payload", type: "json", defaultValue: { nested: [1, 2] } },
        ],
      }),
    );
    expect(valid.valid).toBe(true);
    expect(valid.document?.variables).toHaveLength(4);

    expect(
      issueCodes(
        makeRaw({
          variables: [{ name: "apiKey", type: "string" }],
        }),
      ),
    ).toContain("UNSAFE_CONTENT");
    expect(
      issueCodes(
        makeRaw({
          variables: [{ name: "secretValue", type: "string", secret: true }],
        }),
      ),
    ).toContain("UNSAFE_CONTENT");
    expect(
      issueCodes(
        makeRaw({
          variables: [{ name: "count", type: "number", defaultValue: "nope" }],
        }),
      ),
    ).toContain("INVALID_VARIABLE");
    expect(
      issueCodes(
        makeRaw({
          variables: [
            {
              name: "count",
              type: "number",
              defaultValue: 5,
              validation: { enumValues: [1, 2] },
            },
          ],
        }),
      ),
    ).toContain("INVALID_VARIABLE");
    expect(
      issueCodes(
        makeRaw({
          variables: [
            {
              name: "text",
              type: "string",
              validation: { pattern: "[" },
            },
          ],
        }),
      ),
    ).toContain("INVALID_VARIABLE");
    expect(
      issueCodes(
        makeRaw({
          variables: [
            { name: "x", type: "string" },
            { name: "x", type: "boolean" },
          ],
        }),
      ),
    ).toContain("DUPLICATE_ID");
    expect(
      issueCodes(
        makeRaw({
          nodes: [node("s", "core.start", { variable: "missing" })],
        }),
      ),
    ).toContain("MISSING_REFERENCE");
  });

  test("enforces node/edge bounds, duplicate IDs/edges, references, and required inputs", () => {
    expect(
      issueCodes(
        makeRaw({
          nodes: [node("s", "core.start"), node("s", "core.end")],
        }),
      ),
    ).toContain("DUPLICATE_ID");
    expect(
      issueCodes(
        makeRaw({
          nodes: [node("s", "core.start"), node("e", "core.end")],
          edges: [edge("e1", "s", "e"), edge("e1", "s", "e")],
        }),
      ),
    ).toContain("DUPLICATE_ID");
    expect(
      issueCodes(
        makeRaw({
          nodes: [node("s", "core.start"), node("e", "core.end")],
          edges: [edge("e1", "s", "e"), edge("e2", "s", "e")],
        }),
      ),
    ).toContain("DUPLICATE_EDGE");
    expect(
      issueCodes(
        makeRaw({
          nodes: [node("s", "core.start")],
          edges: [edge("e1", "missing", "s")],
        }),
      ),
    ).toContain("MISSING_REFERENCE");
    expect(
      issueCodes(
        makeRaw({
          nodes: [node("s", "core.start"), node("t", "core.transform")],
        }),
      ),
    ).toContain("INVALID_PORT");
    const manyNodes = Array.from(
      { length: WORKFLOW_LIMITS.maxNodes + 1 },
      (_, index) => node(`n${index}`, "core.start"),
    );
    expect(issueCodes(makeRaw({ nodes: manyNodes }))).toContain(
      "LIMIT_EXCEEDED",
    );
    expect(
      issueCodes(
        makeRaw({
          variables: Array.from(
            { length: WORKFLOW_LIMITS.maxVariables + 1 },
            (_, index) => ({ name: `v${index}`, type: "string" }),
          ),
        }),
      ),
    ).toContain("LIMIT_EXCEEDED");
  });

  test("validates typed ports, direction, multiplicity, control edges, and approval edges", () => {
    const validGraph = validateWorkflowDocument(
      makeRaw({
        nodes: [
          node("start", "core.start", { value: 1 }),
          node("num", "test.num"),
          node("jsonIn", "test.jsonIn"),
          node("stringFn", "test.string"),
          node("ap", "core.approval"),
          node("approvalIn", "test.approvalIn"),
          node("end", "core.end"),
        ],
        edges: [
          edge("e1", "start", "num", "out", "in"),
          edge("e2", "num", "jsonIn", "out", "in"),
          edge("e3", "start", "stringFn", "out", "in"),
          edge("e4", "ap", "approvalIn", "approved", "in", "approval"),
          edge("e5", "approvalIn", "end", "out", "in", "approval"),
        ],
      }),
      { registry: customRegistry },
    );
    expect(validGraph.valid).toBe(true);

    const mismatch = validateWorkflowDocument(
      makeRaw({
        nodes: [node("num", "test.num"), node("str", "test.string")],
        edges: [edge("e1", "num", "str", "out", "in")],
      }),
      { registry: customRegistry },
    );
    expect(mismatch.valid).toBe(false);
    expect(mismatch.issues.map((issue) => issue.code)).toContain(
      "INVALID_PORT_TYPE",
    );

    const narrowing = validateWorkflowDocument(
      makeRaw({
        nodes: [node("json", "test.ultimateOut"), node("str", "test.string")],
        edges: [edge("e1", "json", "str", "out", "in")],
      }),
      { registry: customRegistry },
    );
    expect(narrowing.valid).toBe(false);
    expect(narrowing.issues.map((issue) => issue.code)).toContain(
      "INVALID_PORT_TYPE",
    );

    const invalidApprovalSource = validateWorkflowDocument(
      makeRaw({
        nodes: [
          node("start", "core.start"),
          node("approvalIn", "test.approvalIn"),
        ],
        edges: [edge("e1", "start", "approvalIn", "out", "in", "approval")],
      }),
      { registry: customRegistry },
    );
    expect(invalidApprovalSource.valid).toBe(false);
    expect(invalidApprovalSource.issues.map((issue) => issue.code)).toContain(
      "INVALID_PORT_TYPE",
    );

    const controlEdge = validateWorkflowDocument(
      makeRaw({
        nodes: [node("start", "core.start"), node("end", "core.end")],
        edges: [edge("e1", "start", "end", "out", "in", "control")],
      }),
    );
    expect(controlEdge.valid).toBe(true);

    const missingDirection = validateWorkflowDocument(
      makeRaw({
        nodes: [node("start", "core.start"), node("end", "core.end")],
        edges: [edge("e1", "end", "start", "out", "in")],
      }),
    );
    expect(missingDirection.valid).toBe(false);
    expect(missingDirection.issues.map((issue) => issue.code)).toContain(
      "INVALID_PORT",
    );

    const multipleIncoming = validateWorkflowDocument(
      makeRaw({
        nodes: [
          node("s1", "core.start"),
          node("s2", "core.start"),
          node("t", "core.transform"),
        ],
        edges: [edge("e1", "s1", "t"), edge("e2", "s2", "t")],
      }),
    );
    expect(multipleIncoming.valid).toBe(false);
    expect(multipleIncoming.issues.map((issue) => issue.code)).toContain(
      "INVALID_PORT",
    );

    const joinMulti = validateWorkflowDocument(
      makeRaw({
        nodes: [
          node("s1", "core.start"),
          node("s2", "core.start"),
          node("j", "core.join"),
          node("end", "core.end"),
        ],
        edges: [
          edge("e1", "s1", "j", "out", "in"),
          edge("e2", "s2", "j", "out", "in"),
          edge("e3", "j", "end"),
        ],
      }),
    );
    expect(joinMulti.valid).toBe(true);
  });

  test("rejects cycles unless they pass through an explicit loop primitive", () => {
    const cycleRaw = makeRaw({
      nodes: [node("a", "test.pass"), node("b", "test.pass")],
      edges: [edge("e1", "a", "b"), edge("e2", "b", "a")],
    });
    const cycle = validateWorkflowDocument(cycleRaw, {
      registry: customRegistry,
    });
    expect(cycle.valid).toBe(false);
    expect(cycle.issues.map((issue) => issue.code)).toContain("CYCLE_DETECTED");

    const loopCycleRaw = makeRaw({
      nodes: [
        node("loop", "core.loop", {
          maxIterations: 1,
          body: { nodes: [], edges: [] },
        }),
        node("pass", "test.pass"),
      ],
      edges: [
        edge("e1", "loop", "pass", "out", "in"),
        edge("e2", "pass", "loop", "out", "in"),
      ],
    });
    const loopCycle = validateWorkflowDocument(loopCycleRaw, {
      registry: customRegistry,
    });
    expect(loopCycle.valid).toBe(true);
  });

  test("validates embedded loop/fanout/subflow body graphs recursively and bounds nesting", () => {
    const valid = validateWorkflowDocument(
      makeRaw({
        nodes: [
          node("start", "core.start", { value: [1, 2] }),
          node("loop", "core.foreach", {
            body: {
              nodes: [
                node("bstart", "core.start", { source: "item" }),
                node("bend", "core.end"),
              ],
              edges: [edge("be", "bstart", "bend")],
            },
          }),
          node("fan", "core.fanout", {
            branches: [
              {
                nodes: [
                  node("b1start", "core.start", { value: "a" }),
                  node("b1end", "core.end"),
                ],
                edges: [edge("b1e", "b1start", "b1end")],
              },
              {
                nodes: [
                  node("b2start", "core.start", { value: "b" }),
                  node("b2end", "core.end"),
                ],
                edges: [edge("b2e", "b2start", "b2end")],
              },
            ],
          }),
          node("join", "core.join"),
          node("end", "core.end"),
        ],
        edges: [
          edge("e1", "start", "loop", "out", "items"),
          edge("e2", "loop", "fan", "out", "in"),
          edge("e3", "fan", "join", "out", "in"),
          edge("e4", "join", "end"),
        ],
      }),
    );
    expect(valid.valid).toBe(true);

    const badBody = validateWorkflowDocument(
      makeRaw({
        nodes: [
          node("loop", "core.loop", {
            maxIterations: 1,
            body: {
              nodes: [node("a", "test.pass"), node("b", "test.pass")],
              edges: [edge("e1", "a", "b"), edge("e2", "b", "a")],
            },
          }),
        ],
      }),
      { registry: customRegistry },
    );
    expect(badBody.valid).toBe(false);
    expect(badBody.issues.map((issue) => issue.code)).toContain(
      "CYCLE_DETECTED",
    );

    const missingBody = validateWorkflowDocument(
      makeRaw({ nodes: [node("loop", "core.loop", { maxIterations: 2 })] }),
    );
    expect(missingBody.valid).toBe(false);
    expect(missingBody.issues.map((issue) => issue.code)).toContain(
      "INVALID_CONFIG",
    );
  });

  test("preserves unknown node types, unknown fields, and extension bags while strict runtime validation rejects unregistered nodes", () => {
    const raw = makeRaw({
      id: "forward-flow",
      name: "Forward Compatible",
      customTopLevel: { keep: true, nested: [1, 2, 3] },
      extensions: { "vendor.extension": { version: 4 } },
      nodes: [
        {
          ...node(
            "future",
            "vendor.futureNode",
            { arbitrary: [1, { x: "y" }] },
            { typeVersion: 7 },
          ),
          futureField: { preserved: "yes" },
          extensions: { "vendor.node": { flag: true } },
        },
      ],
      edges: [],
    });
    const loose = validateWorkflowDocument(raw);
    expect(loose.valid).toBe(true);
    expect(loose.document).not.toBeNull();
    expect(
      loose.warnings.some((warning) => warning.includes("not registered")),
    ).toBe(true);
    expect(loose.document?.customTopLevel).toEqual({
      keep: true,
      nested: [1, 2, 3],
    });
    expect(loose.document?.nodes[0]?.type).toBe("vendor.futureNode");
    expect(loose.document?.nodes[0]?.typeVersion).toBe(7);
    expect(loose.document?.nodes[0]?.futureField).toEqual({ preserved: "yes" });
    expect(loose.document?.extensions).toEqual({
      "vendor.extension": { version: 4 },
    });
    const serialized = serializeWorkflowDocument(loose.document!);
    const parsed = parseWorkflowDocumentOrThrow(serialized);
    expect(parsed.nodes[0]?.futureField).toEqual({ preserved: "yes" });
    expect(parsed.extensions).toEqual({ "vendor.extension": { version: 4 } });

    const strict = validateWorkflowDocument(raw, {
      requireRegisteredNodeTypes: true,
    });
    expect(strict.valid).toBe(false);
    expect(strict.issues.map((issue) => issue.code)).toContain(
      "UNSUPPORTED_NODE",
    );
    const wrongVersion = validateWorkflowDocument(
      makeRaw({
        nodes: [{ ...node("start", "core.start"), typeVersion: 2 }],
      }),
      { requireRegisteredNodeTypes: true },
    );
    expect(wrongVersion.issues.map((issue) => issue.code)).toContain(
      "UNSUPPORTED_NODE_VERSION",
    );
  });

  test("migrates legacy v0 documents, supports custom migration chains, and enforces file size bounds", () => {
    const legacy = {
      schemaVersion: 0,
      title: "Legacy Flow",
      nodes: [{ id: "start", type: "core.start" }],
      edges: [],
    };
    const migrated = migrateWorkflowDocument(legacy);
    expect(migrated.valid).toBe(true);
    expect(migrated.migrated).toBe(true);
    expect(migrated.warnings).toContain("applied migration: legacy-v0-to-v1");
    expect(migrated.document?.format).toBe(WORKFLOW_FORMAT);
    expect(migrated.document?.name).toBe("Legacy Flow");
    expect(migrated.document?.engineVersion).toBe(1);
    expect(migrated.document?.nodes[0]?.typeVersion).toBe(1);
    expect(migrated.document?.nodes[0]?.position).toEqual({ x: 0, y: 0 });

    const custom = applyWorkflowMigrations(makeRaw({ schemaVersion: 0 }), [
      {
        id: "custom-0-1",
        fromVersion: 0,
        toVersion: 1,
        migrate: (raw) => ({ ...raw, name: "Custom Migrated" }),
      },
    ]);
    expect(custom.ok).toBe(true);
    expect(custom.applied).toEqual(["custom-0-1"]);
    expect((custom.raw as Record<string, unknown>).name).toBe(
      "Custom Migrated",
    );

    const oversized = parseWorkflowDocument(
      " ".repeat(WORKFLOW_LIMITS.maxFileBytes + 1),
    );
    expect(oversized.valid).toBe(false);
    expect(oversized.issues[0]?.code).toBe("FILE_TOO_LARGE");
    const invalidJson = parseWorkflowDocument("{not json");
    expect(invalidJson.valid).toBe(false);
    expect(invalidJson.issues[0]?.code).toBe("INVALID_JSON");
    expect(() => parseWorkflowDocumentOrThrow("{not json")).toThrow();
    expect(() =>
      assertValidWorkflowDocument(makeRaw({ format: "nope" })),
    ).toThrow();
  });

  test("canonical JSON encoding sorts keys deterministically and validates finite numbers", () => {
    const left = canonicalWorkflowJson({ b: 1, a: [2, { z: true, y: null }] });
    const right = canonicalWorkflowJson({ a: [2, { y: null, z: true }], b: 1 });
    expect(left).toBe(right);
    expect(() => canonicalWorkflowJson(Number.NaN)).toThrow();
  });

  test("formats structured workflow error codes with localized en and zh-CN messages", () => {
    expect(formatWorkflowErrorMessage("UNSUPPORTED_NODE")).toBe(
      "Unsupported workflow node type.",
    );
    expect(formatWorkflowErrorMessage("UNSUPPORTED_NODE", "zh-CN")).toContain(
      "不支持",
    );
    expect(formatWorkflowErrorMessage("NODE_FAILED", "en", "detail")).toBe(
      "Workflow node failed: detail",
    );
    expect(
      formatWorkflowErrorMessage("NODE_FAILED", "zh-CN", "详情"),
    ).toContain("：详情");
  });
});
