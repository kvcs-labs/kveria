import type { LocaleId } from "@kveria/core";

/** Complete bilingual UI catalog for the React Flow workflow authoring panel. */
export interface WorkflowUiTranslationCatalog {
  readonly workflowPanelLabel: string;
  readonly workflowPaletteTitle: string;
  readonly workflowPaletteSearchPlaceholder: string;
  readonly workflowPaletteEmpty: string;
  readonly workflowPaletteGroupControl: string;
  readonly workflowPaletteGroupAi: string;
  readonly workflowPaletteGroupData: string;
  readonly workflowPaletteGroupVault: string;
  readonly workflowPaletteGroupCanvas: string;
  readonly workflowPaletteGroupIntegration: string;
  readonly workflowPaletteGroupExport: string;
  readonly workflowPaletteGroupCustom: string;
  readonly workflowAddNode: string;
  readonly workflowUndo: string;
  readonly workflowRedo: string;
  readonly workflowSave: string;
  readonly workflowSaving: string;
  readonly workflowRun: string;
  readonly workflowCancel: string;
  readonly workflowPause: string;
  readonly workflowResume: string;
  readonly workflowClearCache: string;
  readonly workflowClearNodeCache: string;
  readonly workflowFitView: string;
  readonly workflowAutoLayout: string;
  readonly workflowTemplates: string;
  readonly workflowTemplateGalleryTitle: string;
  readonly workflowTemplateGallerySubtitle: string;
  readonly workflowTemplateUse: string;
  readonly workflowTemplateClose: string;
  readonly workflowInspectorTitle: string;
  readonly workflowInspectorEmpty: string;
  readonly workflowInspectorConfig: string;
  readonly workflowInspectorNode: string;
  readonly workflowInspectorEdge: string;
  readonly workflowInspectorLabel: string;
  readonly workflowInspectorDisabled: string;
  readonly workflowInspectorTimeout: string;
  readonly workflowInspectorMaxAttempts: string;
  readonly workflowInspectorRetryBackoff: string;
  readonly workflowInspectorCache: string;
  readonly workflowInspectorDelete: string;
  readonly workflowInspectorDuplicate: string;
  readonly workflowInspectorRetryNode: string;
  readonly workflowInspectorRunFromHere: string;
  readonly workflowInspectorInvalidJson: string;
  readonly workflowInspectorUnknownType: string;
  readonly workflowInspectorUnknownHint: string;
  readonly workflowVariablesTitle: string;
  readonly workflowVariableAdd: string;
  readonly workflowVariableName: string;
  readonly workflowVariableType: string;
  readonly workflowVariableDefault: string;
  readonly workflowVariableRequired: string;
  readonly workflowVariableDescription: string;
  readonly workflowVariableDelete: string;
  readonly workflowVariableMin: string;
  readonly workflowVariableMax: string;
  readonly workflowVariableMinLength: string;
  readonly workflowVariableMaxLength: string;
  readonly workflowVariableRunInputs: string;
  readonly workflowRunPolicyTitle: string;
  readonly workflowPolicyMaxDuration: string;
  readonly workflowPolicyMaxCost: string;
  readonly workflowPolicyMaxTokens: string;
  readonly workflowPolicyMaxParallel: string;
  readonly workflowPolicyApprovalMode: string;
  readonly workflowPolicyApprovalNever: string;
  readonly workflowPolicyApprovalPrompt: string;
  readonly workflowPolicyApprovalAllow: string;
  readonly workflowPolicyDefaultTimeout: string;
  readonly workflowPolicyDefaultAttempts: string;
  readonly workflowPolicyBackoff: string;
  readonly workflowPolicyBackoffMultiplier: string;
  readonly workflowPolicyFailFast: string;
  readonly workflowPolicyCacheEnabled: string;
  readonly workflowEdgeKindData: string;
  readonly workflowEdgeKindControl: string;
  readonly workflowEdgeKindApproval: string;
  readonly workflowEdgeLabel: string;
  readonly workflowEdgeDelete: string;
  readonly workflowValidationTitle: string;
  readonly workflowValidationOk: string;
  readonly workflowValidationIssues: string;
  readonly workflowDebugTitle: string;
  readonly workflowDebugRunList: string;
  readonly workflowDebugNoRuns: string;
  readonly workflowDebugSelectRun: string;
  readonly workflowDebugRefreshRuns: string;
  readonly workflowDebugStatus: string;
  readonly workflowDebugDuration: string;
  readonly workflowDebugTokens: string;
  readonly workflowDebugCost: string;
  readonly workflowDebugError: string;
  readonly workflowDebugOutput: string;
  readonly workflowDebugLogs: string;
  readonly workflowDebugTraces: string;
  readonly workflowDebugTraceInput: string;
  readonly workflowDebugTraceOutput: string;
  readonly workflowDebugTraceNoPreview: string;
  readonly workflowDebugArtifacts: string;
  readonly workflowDebugStarted: string;
  readonly workflowDebugFinished: string;
  readonly workflowDebugEvents: string;
  readonly workflowDslTitle: string;
  readonly workflowDslHint: string;
  readonly workflowDslPlaceholder: string;
  readonly workflowDslPreview: string;
  readonly workflowDslPreviewTitle: string;
  readonly workflowDslImport: string;
  readonly workflowDslErrors: string;
  readonly workflowDslSuccess: string;
  readonly workflowConnectionInvalid: string;
  readonly workflowConnectionInvalidApproval: string;
  readonly workflowConnectionInvalidTypes: string;
  readonly workflowConnectionDuplicate: string;
  readonly workflowConflictTitle: string;
  readonly workflowConflictBody: string;
  readonly workflowConflictReload: string;
  readonly workflowConflictOverwrite: string;
  readonly workflowConflictSaveCopy: string;
  readonly workflowConflictDismiss: string;
  readonly workflowDeletedTitle: string;
  readonly workflowDeletedBody: string;
  readonly workflowDeletedSaveBack: string;
  readonly workflowReadOnlyBadge: string;
  readonly workflowDirtyBadge: string;
  readonly workflowSavingBadge: string;
  readonly workflowUnsupported: string;
  readonly workflowLoading: string;
  readonly workflowError: string;
  readonly workflowSelectedNodes: string;
  readonly workflowDeleteSelection: string;
  readonly workflowCopy: string;
  readonly workflowPaste: string;
  readonly workflowDuplicate: string;
  readonly workflowNodeStatusRunning: string;
  readonly workflowNodeStatusSucceeded: string;
  readonly workflowNodeStatusFailed: string;
  readonly workflowNodeStatusSkipped: string;
  readonly workflowNodeStatusCancelled: string;
  readonly workflowNodeStatusIdle: string;
  readonly workflowRunStatusRunning: string;
  readonly workflowRunStatusPaused: string;
  readonly workflowRunStatusCompleted: string;
  readonly workflowRunStatusFailed: string;
  readonly workflowRunStatusCancelled: string;
  readonly workflowNodeQuickDisable: string;
  readonly workflowNodeQuickEnable: string;
  readonly workflowShortcutHint: string;
  readonly workflowUnknownNodeBadge: string;
  readonly workflowRunInputsRequiredHint: string;
  readonly workflowGraphLabel: string;
  readonly workflowMinimapLabel: string;
  readonly workflowInspectorTabsLabel: string;
  readonly workflowInspectorTabNode: string;
  readonly workflowInspectorTabVariables: string;
  readonly workflowInspectorTabTrace: string;
  readonly workflowInspectorTabDsl: string;
  readonly workflowInspectorTabPolicy: string;
  readonly workflowPortsInput: string;
  readonly workflowPortsOutput: string;
  readonly workflowNoConfigSchema: string;
  readonly workflowEditConfigJson: string;
  readonly workflowInvalidNumber: string;
  readonly workflowRunStarted: string;
  readonly workflowRunFailedToStart: string;
  readonly workflowTemplateCategoryResearch: string;
  readonly workflowTemplateCategoryVault: string;
  readonly workflowTemplateCategoryApproval: string;
  readonly workflowTemplateCategoryCanvas: string;
  readonly workflowDslLineColumn: string;
  readonly workflowTriggersTab: string;
  readonly workflowTriggersTitle: string;
  readonly workflowTriggersEmpty: string;
  readonly workflowTriggersRefresh: string;
  readonly workflowTriggerKind: string;
  readonly workflowTriggerKindSchedule: string;
  readonly workflowTriggerKindFileWatch: string;
  readonly workflowTriggerKindWebhook: string;
  readonly workflowTriggerName: string;
  readonly workflowTriggerNamePlaceholder: string;
  readonly workflowTriggerCreate: string;
  readonly workflowTriggerCreating: string;
  readonly workflowTriggerCreateFailed: string;
  readonly workflowTriggerCreated: string;
  readonly workflowTriggerSecretOnce: string;
  readonly workflowTriggerPause: string;
  readonly workflowTriggerResume: string;
  readonly workflowTriggerDelete: string;
  readonly workflowTriggerCancelRuns: string;
  readonly workflowTriggerNextFire: string;
  readonly workflowTriggerLastFired: string;
  readonly workflowTriggerListener: string;
  readonly workflowTriggerError: string;
  readonly workflowTriggerScheduleType: string;
  readonly workflowTriggerScheduleInterval: string;
  readonly workflowTriggerScheduleCron: string;
  readonly workflowTriggerIntervalMs: string;
  readonly workflowTriggerCronExpression: string;
  readonly workflowTriggerTimezone: string;
  readonly workflowTriggerCatchUp: string;
  readonly workflowTriggerCatchUpSkip: string;
  readonly workflowTriggerCatchUpRunOnce: string;
  readonly workflowTriggerSourceRef: string;
  readonly workflowTriggerIncludeGlobs: string;
  readonly workflowTriggerExcludeGlobs: string;
  readonly workflowTriggerDebounceMs: string;
  readonly workflowTriggerPath: string;
  readonly workflowTriggerBindAddress: string;
  readonly workflowTriggerPort: string;
  readonly workflowTriggerMaxBodyBytes: string;
  readonly workflowTriggerIdempotencyHeader: string;
  readonly workflowTriggerSecret: string;
  readonly workflowTriggerEventVariable: string;
  readonly workflowTriggerLimits: string;
}

const EN_MESSAGES: WorkflowUiTranslationCatalog = {
  workflowPanelLabel: "Workflow editor",
  workflowPaletteTitle: "Node palette",
  workflowPaletteSearchPlaceholder: "Search nodes",
  workflowPaletteEmpty: "No matching nodes.",
  workflowPaletteGroupControl: "Control",
  workflowPaletteGroupAi: "AI",
  workflowPaletteGroupData: "Data",
  workflowPaletteGroupVault: "Vault",
  workflowPaletteGroupCanvas: "Canvas",
  workflowPaletteGroupIntegration: "Integration",
  workflowPaletteGroupExport: "Export",
  workflowPaletteGroupCustom: "Custom",
  workflowAddNode: "Add node",
  workflowUndo: "Undo",
  workflowRedo: "Redo",
  workflowSave: "Save",
  workflowSaving: "Saving…",
  workflowRun: "Run",
  workflowCancel: "Cancel run",
  workflowPause: "Pause",
  workflowResume: "Resume",
  workflowClearCache: "Clear cache",
  workflowClearNodeCache: "Clear node cache",
  workflowFitView: "Fit view",
  workflowAutoLayout: "Auto-layout",
  workflowTemplates: "Templates",
  workflowTemplateGalleryTitle: "Workflow templates",
  workflowTemplateGallerySubtitle:
    "Offline starter workflows bundled with Kveria.",
  workflowTemplateUse: "Use template",
  workflowTemplateClose: "Close templates",
  workflowInspectorTitle: "Inspector",
  workflowInspectorEmpty: "Select a node or edge to inspect and edit.",
  workflowInspectorConfig: "Configuration",
  workflowInspectorNode: "Node",
  workflowInspectorEdge: "Edge",
  workflowInspectorLabel: "Label",
  workflowInspectorDisabled: "Disabled",
  workflowInspectorTimeout: "Timeout (ms)",
  workflowInspectorMaxAttempts: "Max attempts",
  workflowInspectorRetryBackoff: "Retry backoff (ms)",
  workflowInspectorCache: "Cacheable",
  workflowInspectorDelete: "Delete",
  workflowInspectorDuplicate: "Duplicate",
  workflowInspectorRetryNode: "Retry node",
  workflowInspectorRunFromHere: "Run from here",
  workflowInspectorInvalidJson: "Must be valid JSON.",
  workflowInspectorUnknownType: "Unknown node type",
  workflowInspectorUnknownHint:
    "Unknown node types are preserved for forward compatibility.",
  workflowVariablesTitle: "Variables",
  workflowVariableAdd: "Add variable",
  workflowVariableName: "Name",
  workflowVariableType: "Type",
  workflowVariableDefault: "Default",
  workflowVariableRequired: "Required",
  workflowVariableDescription: "Description",
  workflowVariableDelete: "Delete variable",
  workflowVariableMin: "Min",
  workflowVariableMax: "Max",
  workflowVariableMinLength: "Min length",
  workflowVariableMaxLength: "Max length",
  workflowVariableRunInputs: "Run inputs",
  workflowRunPolicyTitle: "Run policy",
  workflowPolicyMaxDuration: "Max duration (ms)",
  workflowPolicyMaxCost: "Max cost (USD)",
  workflowPolicyMaxTokens: "Max tokens",
  workflowPolicyMaxParallel: "Max parallel nodes",
  workflowPolicyApprovalMode: "Approval mode",
  workflowPolicyApprovalNever: "Never",
  workflowPolicyApprovalPrompt: "Prompt",
  workflowPolicyApprovalAllow: "Allow",
  workflowPolicyDefaultTimeout: "Default timeout (ms)",
  workflowPolicyDefaultAttempts: "Default attempts",
  workflowPolicyBackoff: "Default backoff (ms)",
  workflowPolicyBackoffMultiplier: "Backoff multiplier",
  workflowPolicyFailFast: "Fail fast",
  workflowPolicyCacheEnabled: "Cache enabled",
  workflowEdgeKindData: "Data edge",
  workflowEdgeKindControl: "Control edge",
  workflowEdgeKindApproval: "Approval edge",
  workflowEdgeLabel: "Edge label",
  workflowEdgeDelete: "Delete edge",
  workflowValidationTitle: "Validation",
  workflowValidationOk: "Workflow document is valid.",
  workflowValidationIssues: "Validation issues",
  workflowDebugTitle: "Runs & traces",
  workflowDebugRunList: "Run history",
  workflowDebugNoRuns: "No runs recorded for this workflow yet.",
  workflowDebugSelectRun: "Select a run to inspect traces.",
  workflowDebugRefreshRuns: "Refresh runs",
  workflowDebugStatus: "Status",
  workflowDebugDuration: "Duration",
  workflowDebugTokens: "Tokens",
  workflowDebugCost: "Cost",
  workflowDebugError: "Error",
  workflowDebugOutput: "Output preview",
  workflowDebugLogs: "Logs",
  workflowDebugTraces: "Node traces",
  workflowDebugTraceInput: "Input preview",
  workflowDebugTraceOutput: "Output preview",
  workflowDebugTraceNoPreview: "No preview recorded.",
  workflowDebugArtifacts: "Artifacts",
  workflowDebugStarted: "Started",
  workflowDebugFinished: "Finished",
  workflowDebugEvents: "Streamed events",
  workflowDslTitle: "Syntax sugar",
  workflowDslHint:
    "Paste a YAML-like kvflow block to validate, preview, and compile to canonical JSON.",
  workflowDslPlaceholder:
    "kvflow: 1\nid: my-flow\nname: My Flow\nnodes:\n  - id: start\n    type: start",
  workflowDslPreview: "Preview JSON",
  workflowDslPreviewTitle: "Canonical .kvflow preview",
  workflowDslImport: "Compile & import",
  workflowDslErrors: "DSL errors",
  workflowDslSuccess: "Compiled to canonical .kvflow.",
  workflowConnectionInvalid: "Invalid connection.",
  workflowConnectionInvalidApproval:
    "Approval edges require an approval source and approval/any input.",
  workflowConnectionInvalidTypes: "Incompatible port data types.",
  workflowConnectionDuplicate: "An equivalent edge already exists.",
  workflowConflictTitle: "Workflow changed on disk",
  workflowConflictBody:
    "The file changed outside Kveria. Reload, overwrite, or save a conflict copy.",
  workflowConflictReload: "Reload from disk",
  workflowConflictOverwrite: "Overwrite disk",
  workflowConflictSaveCopy: "Save as copy",
  workflowConflictDismiss: "Dismiss",
  workflowDeletedTitle: "Workflow deleted on disk",
  workflowDeletedBody:
    "The backing .kvflow file was removed. Save it back or keep editing.",
  workflowDeletedSaveBack: "Save back to disk",
  workflowReadOnlyBadge: "Read-only",
  workflowDirtyBadge: "Unsaved changes",
  workflowSavingBadge: "Saving…",
  workflowUnsupported: "Unsupported or invalid .kvflow content.",
  workflowLoading: "Loading workflow…",
  workflowError: "Workflow error",
  workflowSelectedNodes: "Selected",
  workflowDeleteSelection: "Delete selection",
  workflowCopy: "Copy",
  workflowPaste: "Paste",
  workflowDuplicate: "Duplicate",
  workflowNodeStatusRunning: "Running",
  workflowNodeStatusSucceeded: "Succeeded",
  workflowNodeStatusFailed: "Failed",
  workflowNodeStatusSkipped: "Skipped",
  workflowNodeStatusCancelled: "Cancelled",
  workflowNodeStatusIdle: "Idle",
  workflowRunStatusRunning: "Running",
  workflowRunStatusPaused: "Paused",
  workflowRunStatusCompleted: "Completed",
  workflowRunStatusFailed: "Failed",
  workflowRunStatusCancelled: "Cancelled",
  workflowNodeQuickDisable: "Disable node",
  workflowNodeQuickEnable: "Enable node",
  workflowShortcutHint:
    "Shortcuts: Mod+S save, Mod+Z undo, Mod+Shift+Z redo, Mod+C/V copy/paste, Delete remove.",
  workflowUnknownNodeBadge: "Unknown type",
  workflowRunInputsRequiredHint: "Fill required variables before running.",
  workflowGraphLabel: "Workflow graph",
  workflowMinimapLabel: "Workflow minimap",
  workflowInspectorTabsLabel: "Workflow inspector sections",
  workflowInspectorTabNode: "Node",
  workflowInspectorTabVariables: "Variables",
  workflowInspectorTabTrace: "Trace",
  workflowInspectorTabDsl: "DSL",
  workflowInspectorTabPolicy: "Policy",
  workflowPortsInput: "Inputs",
  workflowPortsOutput: "Outputs",
  workflowNoConfigSchema:
    "This node type has no schema-driven form; edit JSON configuration.",
  workflowEditConfigJson: "Configuration JSON",
  workflowInvalidNumber: "Must be a finite number within bounds.",
  workflowRunStarted: "Workflow run started.",
  workflowRunFailedToStart: "Unable to start workflow run.",
  workflowTemplateCategoryResearch: "Research",
  workflowTemplateCategoryVault: "Vault",
  workflowTemplateCategoryApproval: "Approval",
  workflowTemplateCategoryCanvas: "Canvas",
  workflowDslLineColumn: "Line {line}, column {column}",
  workflowTriggersTab: "Triggers",
  workflowTriggersTitle: "Durable triggers",
  workflowTriggersEmpty: "No triggers configured for this workflow.",
  workflowTriggersRefresh: "Refresh triggers",
  workflowTriggerKind: "Trigger kind",
  workflowTriggerKindSchedule: "Schedule",
  workflowTriggerKindFileWatch: "File watch",
  workflowTriggerKindWebhook: "Webhook",
  workflowTriggerName: "Trigger name",
  workflowTriggerNamePlaceholder: "Optional display name",
  workflowTriggerCreate: "Create trigger",
  workflowTriggerCreating: "Creating…",
  workflowTriggerCreateFailed: "Unable to create workflow trigger.",
  workflowTriggerCreated: "Workflow trigger created.",
  workflowTriggerSecretOnce:
    "Copy this webhook secret now; it will not be shown again.",
  workflowTriggerPause: "Pause",
  workflowTriggerResume: "Resume",
  workflowTriggerDelete: "Delete",
  workflowTriggerCancelRuns: "Cancel active runs",
  workflowTriggerNextFire: "Next fire",
  workflowTriggerLastFired: "Last fired",
  workflowTriggerListener: "Listener",
  workflowTriggerError: "Last error",
  workflowTriggerScheduleType: "Schedule mode",
  workflowTriggerScheduleInterval: "Interval",
  workflowTriggerScheduleCron: "Cron",
  workflowTriggerIntervalMs: "Interval (ms)",
  workflowTriggerCronExpression: "Cron expression (5 fields)",
  workflowTriggerTimezone: "Timezone (IANA)",
  workflowTriggerCatchUp: "Catch-up policy",
  workflowTriggerCatchUpSkip: "Skip missed windows",
  workflowTriggerCatchUpRunOnce: "Run once on catch-up",
  workflowTriggerSourceRef: "Vault SourceRef id",
  workflowTriggerIncludeGlobs: "Include globs (comma separated)",
  workflowTriggerExcludeGlobs: "Exclude globs (comma separated)",
  workflowTriggerDebounceMs: "Debounce (ms)",
  workflowTriggerPath: "Webhook path",
  workflowTriggerBindAddress: "Bind address (loopback default)",
  workflowTriggerPort: "Port (0 = ephemeral)",
  workflowTriggerMaxBodyBytes: "Max body bytes",
  workflowTriggerIdempotencyHeader: "Idempotency header",
  workflowTriggerSecret: "Webhook shared secret (min 16 chars)",
  workflowTriggerEventVariable: "Event JSON variable (optional)",
  workflowTriggerLimits: "Max concurrency (1-16) and runs per minute (1-600).",
};

const ZH_CN_MESSAGES: WorkflowUiTranslationCatalog = {
  workflowPanelLabel: "工作流编辑器",
  workflowPaletteTitle: "节点面板",
  workflowPaletteSearchPlaceholder: "搜索节点",
  workflowPaletteEmpty: "没有匹配的节点。",
  workflowPaletteGroupControl: "控制",
  workflowPaletteGroupAi: "AI",
  workflowPaletteGroupData: "数据",
  workflowPaletteGroupVault: "仓库",
  workflowPaletteGroupCanvas: "画布",
  workflowPaletteGroupIntegration: "集成",
  workflowPaletteGroupExport: "导出",
  workflowPaletteGroupCustom: "自定义",
  workflowAddNode: "添加节点",
  workflowUndo: "撤销",
  workflowRedo: "重做",
  workflowSave: "保存",
  workflowSaving: "保存中…",
  workflowRun: "运行",
  workflowCancel: "取消运行",
  workflowPause: "暂停",
  workflowResume: "继续",
  workflowClearCache: "清除缓存",
  workflowClearNodeCache: "清除节点缓存",
  workflowFitView: "适应视图",
  workflowAutoLayout: "自动布局",
  workflowTemplates: "模板",
  workflowTemplateGalleryTitle: "工作流模板",
  workflowTemplateGallerySubtitle: "随 Kveria 离线内置的入门工作流。",
  workflowTemplateUse: "使用模板",
  workflowTemplateClose: "关闭模板",
  workflowInspectorTitle: "检查器",
  workflowInspectorEmpty: "选择一个节点或连线以检查并编辑。",
  workflowInspectorConfig: "配置",
  workflowInspectorNode: "节点",
  workflowInspectorEdge: "连线",
  workflowInspectorLabel: "标签",
  workflowInspectorDisabled: "已禁用",
  workflowInspectorTimeout: "超时（毫秒）",
  workflowInspectorMaxAttempts: "最大尝试次数",
  workflowInspectorRetryBackoff: "重试退避（毫秒）",
  workflowInspectorCache: "可缓存",
  workflowInspectorDelete: "删除",
  workflowInspectorDuplicate: "复制节点",
  workflowInspectorRetryNode: "重试节点",
  workflowInspectorRunFromHere: "从此处运行",
  workflowInspectorInvalidJson: "必须是有效的 JSON。",
  workflowInspectorUnknownType: "未知节点类型",
  workflowInspectorUnknownHint: "为前向兼容保留未知节点类型。",
  workflowVariablesTitle: "变量",
  workflowVariableAdd: "添加变量",
  workflowVariableName: "名称",
  workflowVariableType: "类型",
  workflowVariableDefault: "默认值",
  workflowVariableRequired: "必填",
  workflowVariableDescription: "描述",
  workflowVariableDelete: "删除变量",
  workflowVariableMin: "最小值",
  workflowVariableMax: "最大值",
  workflowVariableMinLength: "最小长度",
  workflowVariableMaxLength: "最大长度",
  workflowVariableRunInputs: "运行输入",
  workflowRunPolicyTitle: "运行策略",
  workflowPolicyMaxDuration: "最大时长（毫秒）",
  workflowPolicyMaxCost: "最大成本（美元）",
  workflowPolicyMaxTokens: "最大 Token",
  workflowPolicyMaxParallel: "最大并行节点",
  workflowPolicyApprovalMode: "审批模式",
  workflowPolicyApprovalNever: "从不",
  workflowPolicyApprovalPrompt: "提示",
  workflowPolicyApprovalAllow: "允许",
  workflowPolicyDefaultTimeout: "默认超时（毫秒）",
  workflowPolicyDefaultAttempts: "默认尝试次数",
  workflowPolicyBackoff: "默认退避（毫秒）",
  workflowPolicyBackoffMultiplier: "退避倍数",
  workflowPolicyFailFast: "快速失败",
  workflowPolicyCacheEnabled: "启用缓存",
  workflowEdgeKindData: "数据连线",
  workflowEdgeKindControl: "控制连线",
  workflowEdgeKindApproval: "审批连线",
  workflowEdgeLabel: "连线标签",
  workflowEdgeDelete: "删除连线",
  workflowValidationTitle: "校验",
  workflowValidationOk: "工作流文档有效。",
  workflowValidationIssues: "校验问题",
  workflowDebugTitle: "运行与追踪",
  workflowDebugRunList: "运行记录",
  workflowDebugNoRuns: "此工作流尚无运行记录。",
  workflowDebugSelectRun: "选择一次运行以检查追踪。",
  workflowDebugRefreshRuns: "刷新运行记录",
  workflowDebugStatus: "状态",
  workflowDebugDuration: "耗时",
  workflowDebugTokens: "Token",
  workflowDebugCost: "成本",
  workflowDebugError: "错误",
  workflowDebugOutput: "输出预览",
  workflowDebugLogs: "日志",
  workflowDebugTraces: "节点追踪",
  workflowDebugTraceInput: "输入预览",
  workflowDebugTraceOutput: "输出预览",
  workflowDebugTraceNoPreview: "未记录预览。",
  workflowDebugArtifacts: "产物",
  workflowDebugStarted: "开始",
  workflowDebugFinished: "结束",
  workflowDebugEvents: "流式事件",
  workflowDslTitle: "语法糖",
  workflowDslHint: "粘贴类 YAML 的 kvflow 块以校验、预览并编译为规范 JSON。",
  workflowDslPlaceholder:
    "kvflow: 1\nid: my-flow\nname: My Flow\nnodes:\n  - id: start\n    type: start",
  workflowDslPreview: "预览 JSON",
  workflowDslPreviewTitle: "规范 .kvflow 预览",
  workflowDslImport: "编译并导入",
  workflowDslErrors: "DSL 错误",
  workflowDslSuccess: "已编译为规范 .kvflow。",
  workflowConnectionInvalid: "无效连接。",
  workflowConnectionInvalidApproval:
    "审批连线需要审批来源与审批或任意输入端口。",
  workflowConnectionInvalidTypes: "端口数据类型不兼容。",
  workflowConnectionDuplicate: "已存在相同的连线。",
  workflowConflictTitle: "磁盘上的工作流已更改",
  workflowConflictBody:
    "文件在 Kveria 外部被修改。请重新加载、覆盖或另存冲突副本。",
  workflowConflictReload: "从磁盘重新加载",
  workflowConflictOverwrite: "覆盖磁盘",
  workflowConflictSaveCopy: "另存副本",
  workflowConflictDismiss: "忽略",
  workflowDeletedTitle: "磁盘上的工作流已删除",
  workflowDeletedBody: "底层的 .kvflow 文件已被移除。可保存回磁盘或继续编辑。",
  workflowDeletedSaveBack: "保存回磁盘",
  workflowReadOnlyBadge: "只读",
  workflowDirtyBadge: "有未保存更改",
  workflowSavingBadge: "保存中…",
  workflowUnsupported: "不支持或无效的 .kvflow 内容。",
  workflowLoading: "正在加载工作流…",
  workflowError: "工作流错误",
  workflowSelectedNodes: "已选择",
  workflowDeleteSelection: "删除所选",
  workflowCopy: "复制",
  workflowPaste: "粘贴",
  workflowDuplicate: "创建副本",
  workflowNodeStatusRunning: "运行中",
  workflowNodeStatusSucceeded: "成功",
  workflowNodeStatusFailed: "失败",
  workflowNodeStatusSkipped: "跳过",
  workflowNodeStatusCancelled: "已取消",
  workflowNodeStatusIdle: "空闲",
  workflowRunStatusRunning: "运行中",
  workflowRunStatusPaused: "已暂停",
  workflowRunStatusCompleted: "已完成",
  workflowRunStatusFailed: "失败",
  workflowRunStatusCancelled: "已取消",
  workflowNodeQuickDisable: "禁用节点",
  workflowNodeQuickEnable: "启用节点",
  workflowShortcutHint:
    "快捷键：Mod+S 保存，Mod+Z 撤销，Mod+Shift+Z 重做，Mod+C/V 复制/粘贴，Delete 删除。",
  workflowUnknownNodeBadge: "未知类型",
  workflowRunInputsRequiredHint: "运行前请填写必填变量。",
  workflowGraphLabel: "工作流图",
  workflowMinimapLabel: "工作流缩略图",
  workflowInspectorTabsLabel: "工作流检查器分区",
  workflowInspectorTabNode: "节点",
  workflowInspectorTabVariables: "变量",
  workflowInspectorTabTrace: "追踪",
  workflowInspectorTabDsl: "DSL",
  workflowInspectorTabPolicy: "策略",
  workflowPortsInput: "输入",
  workflowPortsOutput: "输出",
  workflowNoConfigSchema: "此节点类型没有模式驱动表单；请编辑 JSON 配置。",
  workflowEditConfigJson: "配置 JSON",
  workflowInvalidNumber: "必须是范围内的有限数字。",
  workflowRunStarted: "工作流运行已开始。",
  workflowRunFailedToStart: "无法启动工作流运行。",
  workflowTemplateCategoryResearch: "研究",
  workflowTemplateCategoryVault: "仓库",
  workflowTemplateCategoryApproval: "审批",
  workflowTemplateCategoryCanvas: "画布",
  workflowDslLineColumn: "第 {line} 行，第 {column} 列",
  workflowTriggersTab: "触发器",
  workflowTriggersTitle: "持久触发器",
  workflowTriggersEmpty: "此工作流尚未配置触发器。",
  workflowTriggersRefresh: "刷新触发器",
  workflowTriggerKind: "触发器类型",
  workflowTriggerKindSchedule: "定时",
  workflowTriggerKindFileWatch: "文件监视",
  workflowTriggerKindWebhook: "Webhook",
  workflowTriggerName: "触发器名称",
  workflowTriggerNamePlaceholder: "可选显示名称",
  workflowTriggerCreate: "创建触发器",
  workflowTriggerCreating: "创建中…",
  workflowTriggerCreateFailed: "无法创建工作流触发器。",
  workflowTriggerCreated: "工作流触发器已创建。",
  workflowTriggerSecretOnce: "请立即复制此 Webhook 密钥，之后不会再次显示。",
  workflowTriggerPause: "暂停",
  workflowTriggerResume: "恢复",
  workflowTriggerDelete: "删除",
  workflowTriggerCancelRuns: "取消活动运行",
  workflowTriggerNextFire: "下次触发",
  workflowTriggerLastFired: "上次触发",
  workflowTriggerListener: "监听",
  workflowTriggerError: "最近错误",
  workflowTriggerScheduleType: "定时模式",
  workflowTriggerScheduleInterval: "间隔",
  workflowTriggerScheduleCron: "Cron",
  workflowTriggerIntervalMs: "间隔（毫秒）",
  workflowTriggerCronExpression: "Cron 表达式（5 段）",
  workflowTriggerTimezone: "时区（IANA）",
  workflowTriggerCatchUp: "补跑策略",
  workflowTriggerCatchUpSkip: "跳过错过的触发",
  workflowTriggerCatchUpRunOnce: "补跑一次",
  workflowTriggerSourceRef: "Vault SourceRef 标识",
  workflowTriggerIncludeGlobs: "包含通配符（逗号分隔）",
  workflowTriggerExcludeGlobs: "排除通配符（逗号分隔）",
  workflowTriggerDebounceMs: "防抖（毫秒）",
  workflowTriggerPath: "Webhook 路径",
  workflowTriggerBindAddress: "绑定地址（默认回环）",
  workflowTriggerPort: "端口（0 为临时端口）",
  workflowTriggerMaxBodyBytes: "最大请求体字节数",
  workflowTriggerIdempotencyHeader: "幂等请求头",
  workflowTriggerSecret: "Webhook 共享密钥（至少 16 字符）",
  workflowTriggerEventVariable: "事件 JSON 变量（可选）",
  workflowTriggerLimits: "最大并发（1-16）与每分钟运行上限（1-600）。",
};

/**
 * Resolves the workflow authoring panel translation catalog for a locale.
 *
 * @param locale Active UI locale.
 * @returns Localized workflow panel catalog.
 */
export function getWorkflowUiTranslations(
  locale: LocaleId,
): WorkflowUiTranslationCatalog {
  return locale === "zh-CN" ? ZH_CN_MESSAGES : EN_MESSAGES;
}
