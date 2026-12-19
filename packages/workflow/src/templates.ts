import { assertValidWorkflowDocument } from "./validation.ts";
import type { WorkflowDocument } from "./types.ts";

/** Category used to group bundled workflow starter templates in the gallery. */
export type WorkflowTemplateCategory =
  "research" | "vault" | "approval" | "canvas";

/** Offline bundled starter workflow template with localized metadata. */
export interface WorkflowTemplateDefinition {
  readonly id: string;
  readonly name: string;
  readonly nameZhCn: string;
  readonly description: string;
  readonly descriptionZhCn: string;
  readonly category: WorkflowTemplateCategory;
  readonly document: WorkflowDocument;
}

function buildTemplate(raw: Record<string, unknown>): WorkflowDocument {
  return assertValidWorkflowDocument(raw, {
    requireRegisteredNodeTypes: true,
  });
}

const RESEARCH_BRIEF_DOCUMENT = buildTemplate({
  format: "kveria.workflow",
  schemaVersion: 1,
  engineVersion: 1,
  id: "template-research-brief",
  name: "Research Brief",
  description:
    "Searches the Vault, tabulates hits, and renders a compact research brief.",
  metadata: { template: "research-brief" },
  variables: [
    {
      name: "topic",
      type: "string",
      required: true,
      label: "Topic",
      description: "Research question or topic to brief.",
      defaultValue: "Kveria architecture",
      validation: { minLength: 1, maxLength: 512 },
    },
    {
      name: "depth",
      type: "number",
      defaultValue: 2,
      label: "Depth",
      validation: { min: 1, max: 5 },
    },
  ],
  runPolicy: {
    maxDurationMs: 120_000,
    maxCostUsd: 1,
    maxTokens: 20_000,
    maxParallelNodes: 2,
    approvalMode: "prompt",
    cacheEnabled: true,
  },
  nodes: [
    {
      id: "start",
      type: "start",
      typeVersion: 1,
      label: "Topic",
      position: { x: 80, y: 120 },
      config: { variable: "topic" },
    },
    {
      id: "search",
      type: "vault.search",
      typeVersion: 1,
      label: "Search Vault",
      position: { x: 360, y: 120 },
      config: { query: "{{input}}", limit: 8 },
    },
    {
      id: "table",
      type: "data.table",
      typeVersion: 1,
      label: "Hit Table",
      position: { x: 640, y: 120 },
      config: { columns: ["title", "path", "excerpt"] },
    },
    {
      id: "report",
      type: "data.template",
      typeVersion: 1,
      label: "Brief",
      position: { x: 920, y: 120 },
      config: {
        template: "# Research Brief: {{topic}}\n\n{{input}}\n",
      },
    },
    {
      id: "end",
      type: "end",
      typeVersion: 1,
      label: "Done",
      position: { x: 1200, y: 120 },
      config: {},
    },
  ],
  edges: [
    {
      id: "edge-1",
      source: "start",
      target: "search",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-2",
      source: "search",
      target: "table",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-3",
      source: "table",
      target: "report",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-4",
      source: "report",
      target: "end",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
  ],
});

const VAULT_CLASSIFY_SUMMARIZE_DOCUMENT = buildTemplate({
  format: "kveria.workflow",
  schemaVersion: 1,
  engineVersion: 1,
  id: "template-vault-classify-summarize",
  name: "Vault Classify & Summarize",
  description:
    "Retrieves related notes and produces a classified summary using an LLM node.",
  metadata: { template: "vault-classify-summarize" },
  variables: [
    {
      name: "topic",
      type: "string",
      required: true,
      label: "Topic",
      defaultValue: "release notes",
      validation: { minLength: 1, maxLength: 512 },
    },
    {
      name: "limit",
      type: "number",
      defaultValue: 8,
      validation: { min: 1, max: 32 },
    },
  ],
  runPolicy: {
    maxDurationMs: 180_000,
    maxCostUsd: 2,
    maxTokens: 40_000,
    maxParallelNodes: 2,
    approvalMode: "prompt",
    cacheEnabled: true,
  },
  nodes: [
    {
      id: "start",
      type: "start",
      typeVersion: 1,
      label: "Topic",
      position: { x: 80, y: 120 },
      config: { variable: "topic" },
    },
    {
      id: "search",
      type: "vault.search",
      typeVersion: 1,
      label: "Vault Search",
      position: { x: 360, y: 120 },
      config: { query: "{{input}}", limit: 8 },
    },
    {
      id: "summarize",
      type: "llm.complete",
      typeVersion: 1,
      label: "Classify & Summarize",
      position: { x: 640, y: 120 },
      config: {
        system:
          "Classify the notes by theme and produce a concise grounded summary.",
        prompt:
          "Topic: {{topic}}\nNotes:\n{{input}}\nReturn a category followed by a summary.",
        providerId: "default",
        model: "default",
        credentialRef: "provider:default",
        maxTokens: 1200,
        maxCostUsd: 0.5,
      },
    },
    {
      id: "format",
      type: "data.template",
      typeVersion: 1,
      label: "Format Summary",
      position: { x: 920, y: 120 },
      config: {
        template: "## Classification\n\n{{input}}\n",
      },
    },
    {
      id: "end",
      type: "end",
      typeVersion: 1,
      label: "Done",
      position: { x: 1200, y: 120 },
      config: {},
    },
  ],
  edges: [
    {
      id: "edge-1",
      source: "start",
      target: "search",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-2",
      source: "search",
      target: "summarize",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-3",
      source: "summarize",
      target: "format",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-4",
      source: "format",
      target: "end",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
  ],
});

const APPROVAL_GATED_WRITE_NOTE_DOCUMENT = buildTemplate({
  format: "kveria.workflow",
  schemaVersion: 1,
  engineVersion: 1,
  id: "template-approval-gated-write-note",
  name: "Approval-Gated Write Note",
  description:
    "Drafts a note and writes it only after an explicit human approval branch.",
  metadata: { template: "approval-gated-write-note" },
  variables: [
    {
      name: "topic",
      type: "string",
      required: true,
      label: "Topic",
      defaultValue: "Weekly summary",
      validation: { minLength: 1, maxLength: 256 },
    },
  ],
  runPolicy: {
    maxDurationMs: 120_000,
    maxCostUsd: 0.5,
    maxTokens: 10_000,
    maxParallelNodes: 2,
    approvalMode: "prompt",
    cacheEnabled: true,
  },
  nodes: [
    {
      id: "start",
      type: "start",
      typeVersion: 1,
      label: "Topic",
      position: { x: 80, y: 160 },
      config: { variable: "topic" },
    },
    {
      id: "draft",
      type: "data.template",
      typeVersion: 1,
      label: "Draft Note",
      position: { x: 340, y: 160 },
      config: {
        template: "# {{topic}}\n\nDrafted by Kveria workflow.\n",
      },
    },
    {
      id: "approval",
      type: "human.approval",
      typeVersion: 1,
      label: "Approve Write",
      position: { x: 620, y: 160 },
      config: {
        prompt: "Approve writing the generated note to notes/summary.md?",
        approvalId: "write-note",
      },
    },
    {
      id: "write",
      type: "vault.write_note",
      typeVersion: 1,
      label: "Write Note",
      position: { x: 920, y: 80 },
      config: {
        path: "notes/summary.md",
        content: "{{input}}",
      },
    },
    {
      id: "endApproved",
      type: "end",
      typeVersion: 1,
      label: "Written",
      position: { x: 1220, y: 80 },
      config: {},
    },
    {
      id: "endRejected",
      type: "end",
      typeVersion: 1,
      label: "Rejected",
      position: { x: 920, y: 280 },
      config: {},
    },
  ],
  edges: [
    {
      id: "edge-1",
      source: "start",
      target: "draft",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-2",
      source: "draft",
      target: "approval",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-3",
      source: "draft",
      target: "write",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-4",
      source: "approval",
      target: "write",
      kind: "approval",
      sourcePort: "approved",
      targetPort: "approval",
    },
    {
      id: "edge-5",
      source: "write",
      target: "endApproved",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-6",
      source: "approval",
      target: "endRejected",
      kind: "approval",
      sourcePort: "rejected",
      targetPort: "in",
    },
  ],
});

const EVIDENCE_TO_CANVAS_DOCUMENT = buildTemplate({
  format: "kveria.workflow",
  schemaVersion: 1,
  engineVersion: 1,
  id: "template-evidence-to-canvas",
  name: "Evidence to Canvas",
  description:
    "Queries QCCE evidence and appends grounded evidence cards to a canvas.",
  metadata: { template: "evidence-to-canvas" },
  variables: [
    {
      name: "query",
      type: "string",
      required: true,
      label: "Evidence query",
      defaultValue: "Kveria architecture invariants",
      validation: { minLength: 1, maxLength: 512 },
    },
  ],
  runPolicy: {
    maxDurationMs: 120_000,
    maxCostUsd: 0.5,
    maxTokens: 10_000,
    maxParallelNodes: 2,
    approvalMode: "prompt",
    cacheEnabled: true,
  },
  nodes: [
    {
      id: "start",
      type: "start",
      typeVersion: 1,
      label: "Query",
      position: { x: 80, y: 120 },
      config: { variable: "query" },
    },
    {
      id: "search",
      type: "qcce.query",
      typeVersion: 1,
      label: "QCCE Query",
      position: { x: 360, y: 120 },
      config: { query: "{{input}}", limit: 5 },
    },
    {
      id: "canvas",
      type: "canvas.add_evidence",
      typeVersion: 1,
      label: "Add Evidence",
      position: { x: 660, y: 120 },
      config: {
        canvasPath: "boards/research.kvcanvas",
        title: "QCCE Evidence",
        text: "{{input}}",
        citation: "Workflow query: {{query}}",
      },
    },
    {
      id: "end",
      type: "end",
      typeVersion: 1,
      label: "Done",
      position: { x: 960, y: 120 },
      config: {},
    },
  ],
  edges: [
    {
      id: "edge-1",
      source: "start",
      target: "search",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-2",
      source: "search",
      target: "canvas",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
    {
      id: "edge-3",
      source: "canvas",
      target: "end",
      kind: "data",
      sourcePort: "out",
      targetPort: "in",
    },
  ],
});

/** Offline starter workflow templates bundled with `@kveria/workflow`. */
export const WORKFLOW_TEMPLATES: readonly WorkflowTemplateDefinition[] = [
  {
    id: "research-brief",
    name: "Research Brief",
    nameZhCn: "研究简报",
    description:
      "Search the Vault, tabulate hits, and render a compact research brief.",
    descriptionZhCn: "搜索仓库、整理命中结果，并生成简洁的研究简报。",
    category: "research",
    document: RESEARCH_BRIEF_DOCUMENT,
  },
  {
    id: "vault-classify-summarize",
    name: "Vault Classify & Summarize",
    nameZhCn: "仓库分类与总结",
    description:
      "Retrieve related notes and generate a classified summary with an LLM node.",
    descriptionZhCn: "检索相关笔记，并使用 LLM 节点生成分类总结。",
    category: "vault",
    document: VAULT_CLASSIFY_SUMMARIZE_DOCUMENT,
  },
  {
    id: "approval-gated-write-note",
    name: "Approval-Gated Write Note",
    nameZhCn: "审批后写入笔记",
    description:
      "Draft a note and only write it after an explicit human approval.",
    descriptionZhCn: "先生成笔记草稿，仅在人工审批通过后写入。",
    category: "approval",
    document: APPROVAL_GATED_WRITE_NOTE_DOCUMENT,
  },
  {
    id: "evidence-to-canvas",
    name: "Evidence to Canvas",
    nameZhCn: "证据写入画布",
    description:
      "Query QCCE evidence and append grounded evidence cards to a canvas.",
    descriptionZhCn: "查询 QCCE 证据，并将有依据的证据卡添加到画布。",
    category: "canvas",
    document: EVIDENCE_TO_CANVAS_DOCUMENT,
  },
];

/**
 * Looks up a bundled starter workflow template by stable template id.
 *
 * @param id Template identifier.
 * @returns Template definition or `undefined` when unknown.
 */
export function findWorkflowTemplate(
  id: string,
): WorkflowTemplateDefinition | undefined {
  return WORKFLOW_TEMPLATES.find((template) => template.id === id);
}

/**
 * Creates a detached mutable-safe copy of a starter template document.
 *
 * @param id Template identifier.
 * @returns Cloned validated workflow document.
 * @throws {Error} When the template id is unknown.
 */
export function createWorkflowFromTemplate(id: string): WorkflowDocument {
  const template = findWorkflowTemplate(id);
  if (template === undefined) {
    throw new Error(`Unknown workflow template "${id}".`);
  }
  return JSON.parse(JSON.stringify(template.document)) as WorkflowDocument;
}
