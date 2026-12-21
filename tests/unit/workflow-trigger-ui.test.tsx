import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  assertValidWorkflowDocument,
  DEFAULT_WORKFLOW_REGISTRY,
  type WorkflowDocument,
  type WorkflowTriggerRecord,
} from "@kveria/workflow/core";
import { WorkflowPanel } from "../../packages/workflow/src/ui/index.ts";

function makeDocument(): WorkflowDocument {
  return assertValidWorkflowDocument(
    {
      format: "kveria.workflow",
      schemaVersion: 1,
      engineVersion: 1,
      id: "trigger-ui-flow",
      name: "Trigger UI Flow",
      variables: [{ name: "event", type: "json", required: false }],
      runPolicy: {},
      nodes: [
        {
          id: "start",
          type: "core.start",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { value: "ok" },
        },
        {
          id: "end",
          type: "core.end",
          typeVersion: 1,
          position: { x: 200, y: 0 },
          config: {},
        },
      ],
      edges: [
        {
          id: "e1",
          source: "start",
          target: "end",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
      ],
    },
    { registry: DEFAULT_WORKFLOW_REGISTRY, requireRegisteredNodeTypes: true },
  );
}

const triggers: readonly WorkflowTriggerRecord[] = [
  {
    triggerId: "trg-ui-1",
    workflowId: "trigger-ui-flow",
    workflowName: "Trigger UI Flow",
    documentSha256: "a".repeat(64),
    kind: "schedule",
    name: "Hourly check",
    state: "active",
    config: {
      schedule: { type: "interval", everyMs: 3_600_000 },
      timezone: "UTC",
      catchUp: "skip",
    },
    inputs: {},
    maxConcurrency: 1,
    maxRunsPerMinute: 60,
    nextFireAt: "2026-12-21T00:00:00.000Z",
    lastFiredAt: null,
    lastError: null,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
  },
  {
    triggerId: "trg-ui-2",
    workflowId: "trigger-ui-flow",
    workflowName: "Trigger UI Flow",
    documentSha256: "a".repeat(64),
    kind: "webhook",
    name: "Deploy hook",
    state: "error",
    config: {
      path: "/hooks/deploy",
      bindAddress: "127.0.0.1",
      port: 0,
      maxBodyBytes: 16384,
      idempotencyHeader: "x-kveria-idempotency-key",
    },
    inputs: {},
    maxConcurrency: 1,
    maxRunsPerMinute: 60,
    nextFireAt: null,
    lastFiredAt: null,
    lastError: {
      code: "INVALID_STATE",
      message: "Listener could not be bound.",
    },
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    webhookSecretConfigured: true,
    listener: null,
  },
];

describe("WorkflowPanel trigger configuration and status UI", () => {
  test("renders accessible trigger form, status rows, and lifecycle controls", () => {
    const html = renderToStaticMarkup(
      createElement(WorkflowPanel, {
        filePath: "/vault/trigger-ui.kvflow",
        title: "Trigger UI Flow",
        document: makeDocument(),
        locale: "en",
        initialInspectorTab: "triggers",
        triggers,
        onApplyCommand: () => true,
        onSave: () => undefined,
        onRefreshTriggers: () => undefined,
        onCreateTrigger: async () => null,
        onPauseTrigger: async () => true,
        onResumeTrigger: async () => true,
        onDeleteTrigger: async () => true,
        onCancelTriggerRuns: async () => true,
      }),
    );
    expect(html).toContain('data-testid="kveria-workflow-tab-triggers"');
    expect(html).toContain('data-testid="kveria-workflow-triggers-panel"');
    expect(html).toContain('data-testid="kveria-workflow-trigger-form"');
    expect(html).toContain('data-testid="kveria-workflow-trigger-trg-ui-1"');
    expect(html).toContain(
      'data-testid="kveria-workflow-trigger-pause-trg-ui-1"',
    );
    expect(html).toContain(
      'data-testid="kveria-workflow-trigger-resume-trg-ui-2"',
    );
    expect(html).toContain(
      'data-testid="kveria-workflow-trigger-delete-trg-ui-1"',
    );
    expect(html).toContain("Hourly check");
    expect(html).toContain("Deploy hook");
    expect(html).toContain("Listener could not be bound.");
    expect(html).toContain('for="');
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain("webhook-secret");
  });

  test("renders the Chinese trigger catalog copy", () => {
    const html = renderToStaticMarkup(
      createElement(WorkflowPanel, {
        filePath: "/vault/trigger-ui.kvflow",
        title: "Trigger UI Flow",
        document: makeDocument(),
        locale: "zh-CN",
        initialInspectorTab: "triggers",
        triggers: [],
        onApplyCommand: () => true,
        onSave: () => undefined,
      }),
    );
    expect(html).toContain("持久触发器");
    expect(html).toContain("创建触发器");
  });
});
