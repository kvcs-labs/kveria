import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  assertValidWorkflowDocument,
  DEFAULT_WORKFLOW_REGISTRY,
  WORKFLOW_TEMPLATES,
  type WorkflowDocument,
  type WorkflowRunRecord,
} from "@kveria/workflow/core";
import {
  getWorkflowUiTranslations,
  WorkflowPanel,
} from "../../packages/workflow/src/ui/index.ts";

function makeDocument(): WorkflowDocument {
  return assertValidWorkflowDocument(
    {
      format: "kveria.workflow",
      schemaVersion: 1,
      engineVersion: 1,
      id: "panel-flow",
      name: "Panel Flow",
      description: "Panel test workflow",
      variables: [
        {
          name: "topic",
          type: "string",
          required: true,
          defaultValue: "Kveria",
          validation: { minLength: 1, maxLength: 64 },
        },
      ],
      runPolicy: {
        maxDurationMs: 60_000,
        maxCostUsd: 1,
        maxTokens: 1000,
        maxParallelNodes: 2,
        approvalMode: "prompt",
        defaultNodeTimeoutMs: 10_000,
        defaultMaxAttempts: 2,
        defaultRetryBackoffMs: 50,
        defaultRetryBackoffMultiplier: 2,
        failFast: true,
        cacheEnabled: true,
      },
      nodes: [
        {
          id: "start",
          type: "start",
          typeVersion: 1,
          label: "Start",
          position: { x: 40, y: 80 },
          config: { variable: "topic" },
        },
        {
          id: "template",
          type: "data.template",
          typeVersion: 1,
          label: "Greeting",
          position: { x: 320, y: 80 },
          config: { template: "Hello {{input}}" },
        },
        {
          id: "end",
          type: "end",
          typeVersion: 1,
          label: "Done",
          position: { x: 600, y: 80 },
          config: {},
        },
      ],
      edges: [
        {
          id: "edge-1",
          source: "start",
          target: "template",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
        {
          id: "edge-2",
          source: "template",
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

function renderPanel(
  overrides: Partial<Parameters<typeof WorkflowPanel>[0]> = {},
): string {
  const document = overrides.document ?? makeDocument();
  return renderToStaticMarkup(
    createElement(WorkflowPanel, {
      filePath: "/vault/panel.kvflow",
      title: "Panel Flow",
      document,
      locale: "en",
      onApplyCommand: () => true,
      onSave: () => undefined,
      ...overrides,
    }),
  );
}

const sampleRun: WorkflowRunRecord = {
  runId: "run-panel",
  workflowId: "panel-flow",
  workflowName: "Panel Flow",
  documentSha256: "a".repeat(64),
  engineVersion: 1,
  status: "failed",
  seed: 0,
  inputs: { topic: "Kveria" },
  variables: { topic: "Kveria" },
  policy: {
    maxDurationMs: 60_000,
    maxCostUsd: 1,
    maxTokens: 1000,
    maxParallelNodes: 2,
    approvalMode: "prompt",
    defaultNodeTimeoutMs: 10_000,
    defaultMaxAttempts: 2,
    defaultRetryBackoffMs: 50,
    defaultRetryBackoffMultiplier: 2,
    failFast: true,
    cacheEnabled: true,
  },
  startedAt: "2026-12-19T00:00:00.000Z",
  updatedAt: "2026-12-19T00:00:01.000Z",
  finishedAt: "2026-12-19T00:00:01.000Z",
  durationMs: 1000,
  usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5, costUsd: 0.01 },
  error: { code: "NODE_FAILED", message: "boom", nodeId: "template" },
  output: null,
  nodeTraces: [
    {
      runId: "run-panel",
      nodeId: "template",
      nodeType: "data.template",
      nodeTypeVersion: 1,
      status: "failed",
      attempts: 1,
      cacheHit: false,
      startedAt: "2026-12-19T00:00:00.000Z",
      finishedAt: "2026-12-19T00:00:01.000Z",
      durationMs: 1000,
      usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5, costUsd: 0.01 },
      inputPreview: '{"in":"hi"}',
      outputPreview: "",
      artifacts: [
        {
          $artifact: true,
          sha256: "b".repeat(64),
          ref: `workflow-artifacts/bb/${"b".repeat(64)}`,
          byteLength: 128,
          mimeType: "application/json",
        },
      ],
      error: { code: "NODE_FAILED", message: "boom", nodeId: "template" },
    },
  ],
  logs: [
    {
      runId: "run-panel",
      nodeId: "template",
      level: "error",
      message: "boom after redaction",
      timestamp: "2026-12-19T00:00:00.500Z",
    },
  ],
  checkpoint: null,
};

describe("WorkflowPanel component and workflow UI catalog", () => {
  test("renders React Flow authoring shell, palette groups, toolbar controls, and accessible landmarks", () => {
    const html = renderPanel();
    expect(html).toContain('data-testid="kveria-workflow-panel"');
    expect(html).toContain('role="application"');
    expect(html).toContain('aria-label="Workflow editor: Panel Flow"');
    expect(html).toContain('data-testid="kveria-workflow-announcer"');
    expect(html).toContain('data-testid="kveria-workflow-palette-search"');
    expect(html).toContain('data-testid="kveria-workflow-palette-start"');
    expect(html).toContain('data-testid="kveria-workflow-palette-flow.branch"');
    expect(html).toContain(
      'data-testid="kveria-workflow-palette-vault.search"',
    );
    expect(html).toContain(
      'data-testid="kveria-workflow-palette-data.template"',
    );
    expect(html).toContain(
      'data-testid="kveria-workflow-palette-llm.complete"',
    );
    expect(html).toContain('data-testid="kveria-workflow-palette-export.svg"');
    for (const control of [
      "run",
      "save",
      "undo",
      "redo",
      "clear-cache",
      "fit-view",
      "auto-layout",
      "templates-button",
    ]) {
      expect(html).toContain(`data-testid="kveria-workflow-${control}"`);
    }
    for (const tab of ["node", "variables", "policy", "trace", "dsl"]) {
      expect(html).toContain(`data-testid="kveria-workflow-tab-${tab}"`);
    }
    expect(html).toContain('data-testid="kveria-workflow-validation-summary"');
    expect(html).toContain('data-testid="kveria-workflow-inspector-empty"');
    expect(html).toContain('data-testid="kveria-workflow-flow"');
    expect(html).toContain('aria-label="Workflow graph"');
    expect(html).toContain("Workflow document is valid.");
  });

  test("renders schema-driven node config form, edge kind options, and disabled/read-only states", () => {
    const html = renderPanel({ initialSelectedNodeIds: ["template"] });
    expect(html).toContain('data-testid="kveria-workflow-node-inspector"');
    expect(html).toContain(
      'data-testid="kveria-workflow-config-template-template"',
    );
    expect(html).toContain('data-testid="kveria-workflow-node-label-input"');
    expect(html).toContain('data-testid="kveria-workflow-node-disabled"');
    expect(html).toContain('data-testid="kveria-workflow-node-timeout"');
    expect(html).toContain('data-testid="kveria-workflow-node-clear-cache"');
    expect(html).toContain('data-testid="kveria-workflow-node-run-from-here"');
    expect(html).toContain('data-field-key="template"');

    const startHtml = renderPanel({ initialSelectedNodeIds: ["start"] });
    expect(startHtml).toContain(
      'data-testid="kveria-workflow-config-start-variable"',
    );
    expect(startHtml).toContain(
      'data-testid="kveria-workflow-config-start-source"',
    );

    const readOnlyHtml = renderPanel({
      readOnly: true,
      dirty: true,
      saving: true,
      initialSelectedNodeIds: ["template"],
    });
    expect(readOnlyHtml).toContain(
      'data-testid="kveria-workflow-readonly-badge"',
    );
    expect(readOnlyHtml).toContain('data-testid="kveria-workflow-dirty-badge"');
    expect(readOnlyHtml).toContain(
      'data-testid="kveria-workflow-saving-badge"',
    );
    expect(readOnlyHtml).toContain("Read-only");
  });

  test("renders variables editor, run policy editor, trace debugger, DSL compiler, and template gallery", () => {
    const variablesHtml = renderPanel({ initialInspectorTab: "variables" });
    expect(variablesHtml).toContain(
      'data-testid="kveria-workflow-variables-panel"',
    );
    expect(variablesHtml).toContain(
      'data-testid="kveria-workflow-variable-topic"',
    );
    expect(variablesHtml).toContain(
      'data-testid="kveria-workflow-variable-type-topic"',
    );
    expect(variablesHtml).toContain(
      'data-testid="kveria-workflow-variable-default-topic"',
    );
    expect(variablesHtml).toContain(
      'data-testid="kveria-workflow-variable-min-length-topic"',
    );
    expect(variablesHtml).toContain(
      'data-testid="kveria-workflow-add-variable"',
    );
    expect(variablesHtml).toContain(
      'data-testid="kveria-workflow-run-input-topic"',
    );
    expect(variablesHtml).toContain('value="Kveria"');

    const policyHtml = renderPanel({ initialInspectorTab: "policy" });
    expect(policyHtml).toContain('data-testid="kveria-workflow-policy-panel"');
    expect(policyHtml).toContain(
      'data-testid="kveria-workflow-policy-maxDurationMs"',
    );
    expect(policyHtml).toContain(
      'data-testid="kveria-workflow-policy-approvalMode"',
    );
    expect(policyHtml).toContain(
      'data-testid="kveria-workflow-policy-failFast"',
    );
    expect(policyHtml).toContain("Run policy");

    const traceHtml = renderPanel({
      initialInspectorTab: "trace",
      runs: [sampleRun],
      activeRunId: "run-panel",
      runEventsById: {
        "run-panel": [
          {
            type: "run_failed",
            runId: "run-panel",
            workflowId: "panel-flow",
            durationMs: 1000,
            usage: {
              inputTokens: 2,
              outputTokens: 3,
              totalTokens: 5,
              costUsd: 0.01,
            },
            error: { code: "NODE_FAILED", message: "boom" },
            timestamp: "2026-12-19T00:00:01.000Z",
          },
        ],
      },
    });
    expect(traceHtml).toContain('data-testid="kveria-workflow-trace-panel"');
    expect(traceHtml).toContain('data-testid="kveria-workflow-run-run-panel"');
    expect(traceHtml).toContain(
      'data-testid="kveria-workflow-run-detail-run-panel"',
    );
    expect(traceHtml).toContain('data-testid="kveria-workflow-run-error"');
    expect(traceHtml).toContain(
      'data-testid="kveria-workflow-trace-template-0"',
    );
    expect(traceHtml).toContain(
      'data-testid="kveria-workflow-trace-error-template"',
    );
    expect(traceHtml).toContain(
      'data-testid="kveria-workflow-artifact-template-0"',
    );
    expect(traceHtml).toContain('data-testid="kveria-workflow-run-logs"');
    expect(traceHtml).toContain("boom after redaction");
    expect(traceHtml).toContain("Run history");
    expect(traceHtml).toContain("Input preview");

    const dslHtml = renderPanel({
      initialInspectorTab: "dsl",
      initialDslSource: "kvflow: 1\nid: preview\nname: Preview\n",
    });
    expect(dslHtml).toContain('data-testid="kveria-workflow-dsl-panel"');
    expect(dslHtml).toContain('data-testid="kveria-workflow-dsl-input"');
    expect(dslHtml).toContain('data-testid="kveria-workflow-dsl-preview"');
    expect(dslHtml).toContain('data-testid="kveria-workflow-dsl-import"');
    expect(dslHtml).toContain("kvflow: 1");

    const galleryHtml = renderPanel({ initialTemplateGalleryOpen: true });
    expect(galleryHtml).toContain(
      'data-testid="kveria-workflow-template-gallery"',
    );
    for (const template of WORKFLOW_TEMPLATES) {
      expect(galleryHtml).toContain(
        `data-testid="kveria-workflow-template-${template.id}"`,
      );
    }
    expect(galleryHtml).toContain("Research Brief");
  });

  test("renders localized zh-CN UI, conflict/deleted banners, and bilingual catalogs", () => {
    const zh = renderPanel({
      locale: "zh-CN",
      initialInspectorTab: "policy",
      conflict: {
        detectedAt: "2026-12-19T00:00:00.000Z",
        source: "save-conflict",
        diskExists: true,
        diskSha256: "c".repeat(64),
        diskText: "{}",
      },
      deletedOnDisk: true,
      actionError: "测试错误",
    });
    expect(zh).toContain("工作流编辑器");
    expect(zh).toContain("节点面板");
    expect(zh).toContain("运行策略");
    expect(zh).toContain('data-testid="kveria-workflow-conflict-banner"');
    expect(zh).toContain('data-testid="kveria-workflow-conflict-reload"');
    expect(zh).toContain('data-testid="kveria-workflow-deleted-banner"');
    expect(zh).toContain("磁盘上的工作流已更改");
    expect(zh).toContain("测试错误");
    const zhCatalog = getWorkflowUiTranslations("zh-CN");
    const enCatalog = getWorkflowUiTranslations("en");
    expect(Object.keys(zhCatalog).sort()).toEqual(
      Object.keys(enCatalog).sort(),
    );
    for (const value of Object.values(zhCatalog) as readonly string[]) {
      expect(value.length).toBeGreaterThan(0);
    }
  });
});
