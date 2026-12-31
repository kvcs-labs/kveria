import {
  CANVAS_LIMITS,
  CANVAS_MOTION_LIMITS,
  CANVAS_NODE_TYPES,
} from "./limits.ts";
import { validateCanvasGeneratorData } from "./validation.ts";
import type { CanvasNodeType, CanvasPortDefinition } from "./types.ts";
import type { CanvasNodeTypeDefinition } from "./types.ts";
import type {
  CanvasNodeDefinition,
  CanvasNodeValidationIssue,
} from "./node-registry.ts";

const UNSAFE_NOTE_MARKUP: readonly RegExp[] = [
  /<\s*\/?\s*(?:script|iframe|object|embed|style|link|meta)\b/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*text\/html/i,
];

function makePorts(
  dataType: string,
): Pick<CanvasNodeDefinition, "inputs" | "outputs"> {
  return {
    inputs: [
      {
        id: "in",
        dataType,
        label: { en: "Input", "zh-CN": "输入" },
      },
    ],
    outputs: [
      {
        id: "out",
        dataType,
        label: { en: "Output", "zh-CN": "输出" },
      },
    ],
  };
}

function noteValidationHook(
  data: Readonly<Record<string, unknown>>,
): readonly CanvasNodeValidationIssue[] {
  const issues: CanvasNodeValidationIssue[] = [];
  const text = data.text;
  if (typeof text === "string") {
    if (text.length > CANVAS_LIMITS.maxTextChars) {
      issues.push({
        field: "data.text",
        message: `must not exceed ${CANVAS_LIMITS.maxTextChars} characters.`,
      });
    }
    if (UNSAFE_NOTE_MARKUP.some((pattern) => pattern.test(text))) {
      issues.push({
        field: "data.text",
        message: "must not contain HTML/scripts or unsafe URI schemes.",
      });
    }
  }
  return issues;
}

function mathValidationHook(
  data: Readonly<Record<string, unknown>>,
): readonly CanvasNodeValidationIssue[] {
  const issues: CanvasNodeValidationIssue[] = [];
  const latex = data.latex;
  if (latex !== undefined && typeof latex !== "string") {
    issues.push({ field: "data.latex", message: "must be a string." });
  } else if (typeof latex === "string") {
    if (latex.length > CANVAS_LIMITS.maxTextChars) {
      issues.push({
        field: "data.latex",
        message: `must not exceed ${CANVAS_LIMITS.maxTextChars} characters.`,
      });
    }
    if (UNSAFE_NOTE_MARKUP.some((pattern) => pattern.test(latex))) {
      issues.push({
        field: "data.latex",
        message: "must not contain HTML/scripts or unsafe URI schemes.",
      });
    }
  }
  if (data.displayMode !== undefined && typeof data.displayMode !== "boolean") {
    issues.push({ field: "data.displayMode", message: "must be a boolean." });
  }
  return issues;
}

function groupValidationHook(
  data: Readonly<Record<string, unknown>>,
): readonly CanvasNodeValidationIssue[] {
  if (data.collapsed !== undefined && typeof data.collapsed !== "boolean") {
    return [{ field: "data.collapsed", message: "must be a boolean." }];
  }
  return [];
}

function generatorValidationHook(
  data: Readonly<Record<string, unknown>>,
): readonly CanvasNodeValidationIssue[] {
  const errors: string[] = [];
  validateCanvasGeneratorData(data, "data", errors);
  return errors.map((message) => ({ field: "data", message }));
}

function controlValidationHook(
  data: Readonly<Record<string, unknown>>,
): readonly CanvasNodeValidationIssue[] {
  const issues: CanvasNodeValidationIssue[] = [];
  for (const field of ["title", "text"] as const) {
    const value = data[field];
    if (typeof value !== "string") {
      if (value !== undefined) {
        issues.push({ field: `data.${field}`, message: "must be a string." });
      }
      continue;
    }
    if (value.length > (field === "title" ? 512 : CANVAS_LIMITS.maxTextChars)) {
      issues.push({
        field: `data.${field}`,
        message: "exceeds the maximum character limit.",
      });
    }
    if (UNSAFE_NOTE_MARKUP.some((pattern) => pattern.test(value))) {
      issues.push({
        field: `data.${field}`,
        message: "must not contain HTML/scripts or unsafe URI schemes.",
      });
    }
  }
  return issues;
}

/** Bundled trusted node definitions registered into the default registry. */
export const BUILTIN_CANVAS_NODE_DEFINITIONS: readonly CanvasNodeDefinition[] =
  [
    {
      type: "note",
      typeVersion: 1,
      label: { en: "Note", "zh-CN": "笔记" },
      description: {
        en: "Editable plain-text note card.",
        "zh-CN": "可编辑的纯文本笔记卡片。",
      },
      category: "core",
      icon: "note",
      ...makePorts("any"),
      configSchema: {
        fields: [
          {
            key: "title",
            type: "text",
            label: { en: "Title", "zh-CN": "标题" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "",
          },
          {
            key: "text",
            type: "textarea",
            label: { en: "Text", "zh-CN": "文本" },
            maxLength: CANVAS_LIMITS.maxTextChars,
            defaultValue: "",
          },
        ],
      },
      defaultData: { title: "", text: "" },
      validateData: noteValidationHook,
      renderer: {
        tier: "trusted",
        componentId: "builtin:note",
        bundled: true,
      },
      exportCapabilities: [
        {
          format: "markdown",
          kind: "semantic",
          serializer: "builtin:note-markdown",
        },
        { format: "mermaid", kind: "semantic" },
        { format: "svg", kind: "static-frame" },
        { format: "html", kind: "static-frame" },
        { format: "png", kind: "snapshot" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
      agentDescription:
        "Plain-text note card. Agents may read and write title and text as Markdown-safe text.",
      agentReadableFields: ["title", "text"],
      agentWritableFields: ["title", "text"],
      migrations: [],
      styleDefaults: {},
      layoutHints: {
        defaultWidth: 260,
        defaultHeight: 168,
        minWidth: 120,
        minHeight: 72,
        resizable: true,
      },
      status: "stable",
    },
    {
      type: "vault-note",
      typeVersion: 1,
      label: { en: "Vault Note", "zh-CN": "Vault 笔记" },
      description: {
        en: "Reference card linking to a Vault note.",
        "zh-CN": "指向 Vault 笔记的引用卡片。",
      },
      category: "vault",
      icon: "vault-note",
      ...makePorts("note"),
      configSchema: {
        fields: [
          {
            key: "title",
            type: "text",
            label: { en: "Title", "zh-CN": "标题" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "",
          },
          {
            key: "excerpt",
            type: "textarea",
            label: { en: "Excerpt", "zh-CN": "摘要" },
            maxLength: CANVAS_LIMITS.maxTextChars,
            defaultValue: "",
          },
        ],
      },
      defaultData: { title: "", excerpt: "" },
      renderer: {
        tier: "trusted",
        componentId: "builtin:vault-note",
        bundled: true,
      },
      exportCapabilities: [
        {
          format: "markdown",
          kind: "semantic",
          serializer: "builtin:reference-markdown",
        },
        { format: "mermaid", kind: "semantic" },
        { format: "svg", kind: "static-frame" },
        { format: "html", kind: "static-frame" },
        { format: "png", kind: "snapshot" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
      agentDescription:
        "Reference card to a Vault note using a Vault-relative resource reference.",
      agentReadableFields: ["title", "excerpt", "reference"],
      agentWritableFields: ["title", "excerpt"],
      migrations: [],
      styleDefaults: {},
      layoutHints: {
        defaultWidth: 280,
        defaultHeight: 152,
        minWidth: 120,
        minHeight: 72,
        resizable: true,
      },
      status: "stable",
    },
    {
      type: "file",
      typeVersion: 1,
      label: { en: "File", "zh-CN": "文件" },
      description: {
        en: "Reference card linking to a Vault file.",
        "zh-CN": "指向 Vault 文件的引用卡片。",
      },
      category: "vault",
      icon: "file",
      ...makePorts("file"),
      configSchema: {
        fields: [
          {
            key: "title",
            type: "text",
            label: { en: "Title", "zh-CN": "标题" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "",
          },
          {
            key: "mimeType",
            type: "text",
            label: { en: "MIME type", "zh-CN": "MIME 类型" },
            maxLength: 128,
            defaultValue: "",
          },
        ],
      },
      defaultData: { title: "", mimeType: "" },
      renderer: {
        tier: "trusted",
        componentId: "builtin:file",
        bundled: true,
      },
      exportCapabilities: [
        {
          format: "markdown",
          kind: "semantic",
          serializer: "builtin:reference-markdown",
        },
        { format: "mermaid", kind: "semantic" },
        { format: "svg", kind: "static-frame" },
        { format: "html", kind: "static-frame" },
        { format: "png", kind: "snapshot" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
      agentDescription:
        "Reference card to a Vault file using a Vault-relative resource reference.",
      agentReadableFields: ["title", "mimeType", "reference"],
      agentWritableFields: ["title"],
      migrations: [],
      styleDefaults: {},
      layoutHints: {
        defaultWidth: 240,
        defaultHeight: 128,
        minWidth: 120,
        minHeight: 72,
        resizable: true,
      },
      status: "stable",
    },
    {
      type: "image",
      typeVersion: 1,
      label: { en: "Image", "zh-CN": "图片" },
      description: {
        en: "Reference card linking to a Vault image.",
        "zh-CN": "指向 Vault 图片的引用卡片。",
      },
      category: "media",
      icon: "image",
      ...makePorts("image"),
      configSchema: {
        fields: [
          {
            key: "title",
            type: "text",
            label: { en: "Title", "zh-CN": "标题" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "",
          },
          {
            key: "alt",
            type: "text",
            label: { en: "Alt text", "zh-CN": "替代文本" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "",
          },
        ],
      },
      defaultData: { title: "", alt: "" },
      renderer: {
        tier: "trusted",
        componentId: "builtin:image",
        bundled: true,
      },
      exportCapabilities: [
        { format: "markdown", kind: "semantic" },
        { format: "svg", kind: "static-frame" },
        { format: "png", kind: "snapshot" },
        { format: "html", kind: "static-frame" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
      agentDescription:
        "Reference card to a Vault image using a Vault-relative resource reference and optional alt text.",
      agentReadableFields: ["title", "alt", "reference"],
      agentWritableFields: ["title", "alt"],
      migrations: [],
      styleDefaults: {},
      layoutHints: {
        defaultWidth: 280,
        defaultHeight: 220,
        minWidth: 120,
        minHeight: 72,
        resizable: true,
      },
      status: "stable",
    },
    {
      type: "visual-reference",
      typeVersion: 1,
      label: { en: "Visual Reference", "zh-CN": "视觉引用" },
      description: {
        en: "Reference card for a PDF/ebook/visual anchor.",
        "zh-CN": "用于 PDF/电子书/视觉锚点的引用卡片。",
      },
      category: "vault",
      icon: "visual-reference",
      ...makePorts("visual"),
      configSchema: {
        fields: [
          {
            key: "title",
            type: "text",
            label: { en: "Title", "zh-CN": "标题" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "",
          },
          {
            key: "quote",
            type: "textarea",
            label: { en: "Quote", "zh-CN": "引用" },
            maxLength: CANVAS_LIMITS.maxTextChars,
            defaultValue: "",
          },
        ],
      },
      defaultData: { title: "", quote: "" },
      renderer: {
        tier: "trusted",
        componentId: "builtin:visual-reference",
        bundled: true,
      },
      exportCapabilities: [
        {
          format: "markdown",
          kind: "semantic",
          serializer: "builtin:reference-markdown",
        },
        { format: "mermaid", kind: "semantic" },
        { format: "svg", kind: "static-frame" },
        { format: "html", kind: "static-frame" },
        { format: "png", kind: "snapshot" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
      agentDescription:
        "Reference card to a Vault visual anchor with page index, anchor id and quote metadata.",
      agentReadableFields: [
        "title",
        "quote",
        "pageIndex",
        "anchorId",
        "reference",
      ],
      agentWritableFields: ["title", "quote"],
      migrations: [],
      styleDefaults: {},
      layoutHints: {
        defaultWidth: 280,
        defaultHeight: 160,
        minWidth: 120,
        minHeight: 72,
        resizable: true,
      },
      status: "stable",
    },
    {
      type: "evidence",
      typeVersion: 1,
      label: { en: "Evidence", "zh-CN": "证据" },
      description: {
        en: "Evidence card with optional K-5 citation metadata.",
        "zh-CN": "可附带 K-5 引用元数据的证据卡片。",
      },
      category: "knowledge",
      icon: "evidence",
      ...makePorts("evidence"),
      configSchema: {
        fields: [
          {
            key: "title",
            type: "text",
            label: { en: "Title", "zh-CN": "标题" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "",
          },
          {
            key: "text",
            type: "textarea",
            label: { en: "Evidence text", "zh-CN": "证据文本" },
            maxLength: CANVAS_LIMITS.maxTextChars,
            defaultValue: "",
          },
          {
            key: "citation",
            type: "text",
            label: { en: "Citation", "zh-CN": "引用" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "",
          },
        ],
      },
      defaultData: { title: "", text: "", citation: "" },
      renderer: {
        tier: "trusted",
        componentId: "builtin:evidence",
        bundled: true,
      },
      exportCapabilities: [
        {
          format: "markdown",
          kind: "semantic",
          serializer: "builtin:evidence-markdown",
        },
        { format: "mermaid", kind: "semantic" },
        { format: "svg", kind: "static-frame" },
        { format: "html", kind: "static-frame" },
        { format: "png", kind: "snapshot" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
      agentDescription:
        "Evidence card carrying grounded text, optional citation label and Vault resource reference.",
      agentReadableFields: ["title", "text", "citation", "reference"],
      agentWritableFields: ["title", "text", "citation"],
      migrations: [],
      styleDefaults: {},
      layoutHints: {
        defaultWidth: 280,
        defaultHeight: 148,
        minWidth: 120,
        minHeight: 72,
        resizable: true,
      },
      status: "stable",
    },
    {
      type: "math",
      typeVersion: 1,
      label: { en: "Math", "zh-CN": "公式" },
      description: {
        en: "LaTeX math formula card rendered via @vectojs/tex.",
        "zh-CN": "使用 @vectojs/tex 渲染的 LaTeX 数学公式卡片。",
      },
      category: "knowledge",
      icon: "math",
      ...makePorts("any"),
      configSchema: {
        fields: [
          {
            key: "title",
            type: "text",
            label: { en: "Title", "zh-CN": "标题" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "Math",
          },
          {
            key: "latex",
            type: "textarea",
            label: { en: "LaTeX", "zh-CN": "LaTeX 公式" },
            maxLength: CANVAS_LIMITS.maxTextChars,
            defaultValue: "",
          },
          {
            key: "displayMode",
            type: "boolean",
            label: { en: "Display mode", "zh-CN": "块级公式" },
            defaultValue: true,
          },
        ],
      },
      defaultData: { title: "Math", latex: "", displayMode: true },
      validateData: mathValidationHook,
      renderer: {
        tier: "trusted",
        componentId: "builtin:math",
        bundled: true,
      },
      exportCapabilities: [
        { format: "markdown", kind: "semantic" },
        { format: "mermaid", kind: "semantic" },
        { format: "svg", kind: "static-frame" },
        { format: "html", kind: "static-frame" },
        { format: "png", kind: "snapshot" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
      agentDescription:
        "LaTeX formula card carrying title, latex source string, and displayMode boolean.",
      agentReadableFields: ["title", "latex", "displayMode"],
      agentWritableFields: ["title", "latex", "displayMode"],
      migrations: [],
      styleDefaults: {},
      layoutHints: {
        defaultWidth: 280,
        defaultHeight: 168,
        minWidth: 160,
        minHeight: 96,
        resizable: true,
      },
      status: "stable",
    },
    {
      type: "group",
      typeVersion: 1,
      label: { en: "Group", "zh-CN": "分组" },
      description: {
        en: "Frame container grouping related nodes.",
        "zh-CN": "用于组织相关节点的框架容器。",
      },
      category: "core",
      icon: "group",
      ...makePorts("group"),
      configSchema: {
        fields: [
          {
            key: "title",
            type: "text",
            label: { en: "Group title", "zh-CN": "分组标题" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "Group",
          },
          {
            key: "color",
            type: "color",
            label: { en: "Color", "zh-CN": "颜色" },
            defaultValue: "#64748b",
          },
        ],
      },
      defaultData: { title: "Group", color: "#64748b" },
      validateData: groupValidationHook,
      renderer: {
        tier: "trusted",
        componentId: "builtin:group",
        bundled: true,
      },
      exportCapabilities: [
        { format: "markdown", kind: "semantic" },
        { format: "mermaid", kind: "semantic" },
        { format: "svg", kind: "static-frame" },
        { format: "html", kind: "static-frame" },
        { format: "png", kind: "snapshot" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
      agentDescription:
        "Frame container grouping related nodes. Agents may read and update its title and collapsed state.",
      agentReadableFields: ["title", "color", "collapsed"],
      agentWritableFields: ["title", "color", "collapsed"],
      migrations: [],
      styleDefaults: {},
      layoutHints: {
        defaultWidth: 420,
        defaultHeight: 280,
        minWidth: 180,
        minHeight: 120,
        resizable: true,
      },
      status: "stable",
    },
    {
      type: "generator",
      typeVersion: 1,
      label: { en: "Generator", "zh-CN": "生成器" },
      description: {
        en: "Deterministic procedural generator node (safe DSL or plugin motion).",
        "zh-CN": "确定性程序化生成器节点（安全 DSL 或插件动效）。",
      },
      category: "motion",
      icon: "generator",
      ...makePorts("any"),
      configSchema: {
        fields: [
          {
            key: "title",
            type: "text",
            label: { en: "Title", "zh-CN": "标题" },
            required: true,
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "Generator",
          },
          {
            key: "engine",
            type: "select",
            label: { en: "Engine", "zh-CN": "引擎" },
            required: true,
            options: [
              {
                value: "dsl",
                label: { en: "Motion DSL", "zh-CN": "动效 DSL" },
              },
              { value: "plugin", label: { en: "Plugin", "zh-CN": "插件" } },
            ],
            defaultValue: "dsl",
          },
          {
            key: "mode",
            type: "select",
            label: { en: "Mode", "zh-CN": "模式" },
            required: true,
            options: [
              { value: "live", label: { en: "Live", "zh-CN": "实时" } },
              { value: "bake", label: { en: "Bake", "zh-CN": "烘焙" } },
            ],
            defaultValue: "live",
          },
          {
            key: "seed",
            type: "integer",
            label: { en: "Seed", "zh-CN": "种子" },
            min: 0,
            max: Number.MAX_SAFE_INTEGER,
            defaultValue: 1,
          },
          {
            key: "program",
            type: "textarea",
            label: { en: "Program", "zh-CN": "程序" },
            maxLength: CANVAS_MOTION_LIMITS.maxProgramChars,
            defaultValue: "",
          },
        ],
      },
      defaultData: {
        title: "Generator",
        engine: "dsl",
        mode: "live",
        seed: 1,
        program: "",
      },
      validateData: generatorValidationHook,
      renderer: {
        tier: "trusted",
        componentId: "builtin:generator",
        bundled: true,
      },
      exportCapabilities: [
        {
          format: "markdown",
          kind: "semantic",
          serializer: "builtin:generator-markdown",
        },
        { format: "svg", kind: "static-frame" },
        { format: "html", kind: "static-frame" },
        { format: "png", kind: "snapshot" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
      agentDescription:
        "Procedural generator node carrying title, engine (dsl or plugin), mode (live or bake), seed and program/config metadata. Generated outputs are editable only after baking them into the document.",
      agentReadableFields: [
        "title",
        "mode",
        "engine",
        "language",
        "seed",
        "program",
        "pluginId",
        "nodeType",
        "typeVersion",
        "config",
      ],
      agentWritableFields: [
        "title",
        "mode",
        "engine",
        "language",
        "seed",
        "program",
        "pluginId",
        "nodeType",
        "typeVersion",
        "config",
      ],
      migrations: [],
      styleDefaults: {},
      layoutHints: {
        defaultWidth: 300,
        defaultHeight: 200,
        minWidth: 180,
        minHeight: 120,
        resizable: true,
      },
      status: "stable",
    },
    {
      type: "control",
      typeVersion: 1,
      label: { en: "Control", "zh-CN": "控件" },
      description: {
        en: "Interactive control card dispatching validated actor actions.",
        "zh-CN": "可分派经过校验的 Actor 动作的交互控件卡片。",
      },
      category: "motion",
      icon: "control",
      ...makePorts("any"),
      configSchema: {
        fields: [
          {
            key: "title",
            type: "text",
            label: { en: "Title", "zh-CN": "标题" },
            maxLength: CANVAS_LIMITS.maxTitleChars,
            defaultValue: "Control",
          },
          {
            key: "text",
            type: "textarea",
            label: { en: "Text", "zh-CN": "文本" },
            maxLength: CANVAS_LIMITS.maxTextChars,
            defaultValue: "",
          },
        ],
      },
      defaultData: { title: "Control", text: "" },
      validateData: controlValidationHook,
      renderer: {
        tier: "trusted",
        componentId: "builtin:control",
        bundled: true,
      },
      exportCapabilities: [
        {
          format: "markdown",
          kind: "semantic",
          serializer: "builtin:control-markdown",
        },
        { format: "svg", kind: "static-frame" },
        { format: "html", kind: "static-frame" },
        { format: "png", kind: "snapshot" },
        { format: "pdf", kind: "snapshot" },
        { format: "excalidraw", kind: "semantic" },
        { format: "drawio", kind: "semantic" },
      ],
      agentDescription:
        'Interactive control card carrying title/text and declarative actor controls stored in extensions["kveria.actor"]. Controls dispatch validated actor actions; document edits remain undoable commands.',
      agentReadableFields: ["title", "text"],
      agentWritableFields: ["title", "text"],
      migrations: [],
      styleDefaults: {},
      layoutHints: {
        defaultWidth: 240,
        defaultHeight: 132,
        minWidth: 140,
        minHeight: 88,
        resizable: true,
      },
      status: "stable",
    },
  ];

function toLegacyDefinition(
  definition: CanvasNodeDefinition,
): CanvasNodeTypeDefinition {
  const hints = definition.layoutHints ?? {};
  const defaultPorts: CanvasPortDefinition[] = [
    ...definition.inputs.map((port) => ({
      id: port.id,
      direction: "input" as const,
      dataType: port.dataType,
      ...(port.multiple !== undefined ? { multiple: port.multiple } : {}),
    })),
    ...definition.outputs.map((port) => ({
      id: port.id,
      direction: "output" as const,
      dataType: port.dataType,
      ...(port.multiple !== undefined ? { multiple: port.multiple } : {}),
    })),
  ];
  return {
    type: definition.type as CanvasNodeType,
    typeVersion: definition.typeVersion,
    defaultWidth: hints.defaultWidth ?? 240,
    defaultHeight: hints.defaultHeight ?? 140,
    defaultPorts,
    acceptsInput: definition.inputs.length > 0,
    acceptsOutput: definition.outputs.length > 0,
  };
}

/** Legacy built-in node metadata derived from typed registry definitions. */
export const CANVAS_NODE_DEFINITIONS: Readonly<
  Record<CanvasNodeType, CanvasNodeTypeDefinition>
> = Object.fromEntries(
  BUILTIN_CANVAS_NODE_DEFINITIONS.filter((definition) =>
    (CANVAS_NODE_TYPES as readonly string[]).includes(definition.type),
  ).map((definition) => [definition.type, toLegacyDefinition(definition)]),
) as Record<CanvasNodeType, CanvasNodeTypeDefinition>;
