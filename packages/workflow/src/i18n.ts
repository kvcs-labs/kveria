import type { WorkflowErrorCode } from "./errors.ts";

/** Supported workflow runtime/validation diagnostic locales. */
export type WorkflowLocale = "en" | "zh-CN";

const EN_MESSAGES: Readonly<Record<WorkflowErrorCode, string>> = {
  INVALID_DOCUMENT: "Invalid workflow document.",
  INVALID_JSON: "Workflow document is not valid JSON.",
  UNSUPPORTED_SCHEMA_VERSION: "Unsupported workflow schema version.",
  UNSUPPORTED_ENGINE_VERSION: "Unsupported workflow engine version.",
  INVALID_ID: "Invalid workflow identifier.",
  INVALID_NAME: "Invalid workflow name.",
  INVALID_VARIABLE: "Invalid workflow variable declaration.",
  INVALID_RUN_POLICY: "Invalid workflow run policy.",
  INVALID_POSITION: "Invalid workflow node position.",
  INVALID_CONFIG: "Invalid workflow node configuration.",
  INVALID_EDGE: "Invalid workflow edge.",
  DUPLICATE_ID: "Duplicate workflow identifier.",
  DUPLICATE_EDGE: "Duplicate workflow edge.",
  MISSING_REFERENCE: "Missing workflow reference.",
  INVALID_PORT: "Invalid or missing workflow port.",
  INVALID_PORT_TYPE: "Incompatible workflow port types.",
  CYCLE_DETECTED: "Workflow cycle requires an explicit loop node.",
  PROTOTYPE_POLLUTION: "Workflow payload contains a forbidden key.",
  UNSAFE_CONTENT: "Workflow payload contains unsafe content.",
  LIMIT_EXCEEDED: "Workflow limit exceeded.",
  FILE_TOO_LARGE: "Workflow file exceeds the size limit.",
  UNSUPPORTED_NODE: "Unsupported workflow node type.",
  UNSUPPORTED_NODE_VERSION: "Unsupported workflow node type version.",
  CAPABILITY_DENIED: "Workflow capability denied.",
  VALIDATION_ERROR: "Workflow validation failed.",
  NODE_FAILED: "Workflow node failed.",
  CANCELLED: "Workflow run was cancelled.",
  TIMEOUT: "Workflow operation timed out.",
  BUDGET_EXCEEDED: "Workflow run exceeded its budget.",
  INVALID_INPUT: "Invalid workflow node input.",
  INVALID_OUTPUT: "Invalid workflow node output.",
  INVALID_REGISTRY: "Invalid workflow node type registry.",
  INVALID_CHECKPOINT: "Invalid workflow checkpoint.",
  CHECKPOINT_NOT_FOUND: "Workflow checkpoint not found.",
  RUN_NOT_FOUND: "Workflow run not found.",
  INVALID_STATE: "Workflow operation is not allowed in the current state.",
  UNSUPPORTED_OPERATION: "Unsupported workflow operation.",
  INTERNAL_ERROR: "Internal workflow error.",
  APPROVAL_REQUIRED: "Workflow approval is required.",
  APPROVAL_DENIED: "Workflow approval was denied.",
  WORKFLOW_NOT_FOUND: "Workflow was not found.",
  CONFLICT: "Workflow persistence conflict.",
};

const ZH_CN_MESSAGES: Readonly<Record<WorkflowErrorCode, string>> = {
  INVALID_DOCUMENT: "工作流文档无效。",
  INVALID_JSON: "工作流文档不是有效的 JSON。",
  UNSUPPORTED_SCHEMA_VERSION: "不支持工作流模式版本。",
  UNSUPPORTED_ENGINE_VERSION: "不支持工作流引擎版本。",
  INVALID_ID: "工作流标识符无效。",
  INVALID_NAME: "工作流名称无效。",
  INVALID_VARIABLE: "工作流变量声明无效。",
  INVALID_RUN_POLICY: "工作流运行策略无效。",
  INVALID_POSITION: "工作流节点位置无效。",
  INVALID_CONFIG: "工作流节点配置无效。",
  INVALID_EDGE: "工作流连线无效。",
  DUPLICATE_ID: "工作流标识符重复。",
  DUPLICATE_EDGE: "工作流连线重复。",
  MISSING_REFERENCE: "缺少工作流引用。",
  INVALID_PORT: "工作流端口无效或缺失。",
  INVALID_PORT_TYPE: "工作流端口类型不兼容。",
  CYCLE_DETECTED: "工作流循环必须经过显式循环节点。",
  PROTOTYPE_POLLUTION: "工作流负载包含禁止的键。",
  UNSAFE_CONTENT: "工作流负载包含不安全内容。",
  LIMIT_EXCEEDED: "超出工作流限制。",
  FILE_TOO_LARGE: "工作流文件超出大小限制。",
  UNSUPPORTED_NODE: "不支持的工作流节点类型。",
  UNSUPPORTED_NODE_VERSION: "不支持的工作流节点类型版本。",
  CAPABILITY_DENIED: "工作流能力被拒绝。",
  VALIDATION_ERROR: "工作流校验失败。",
  NODE_FAILED: "工作流节点执行失败。",
  CANCELLED: "工作流运行已取消。",
  TIMEOUT: "工作流操作超时。",
  BUDGET_EXCEEDED: "工作流运行超出预算。",
  INVALID_INPUT: "工作流节点输入无效。",
  INVALID_OUTPUT: "工作流节点输出无效。",
  INVALID_REGISTRY: "工作流节点类型注册表无效。",
  INVALID_CHECKPOINT: "工作流检查点无效。",
  CHECKPOINT_NOT_FOUND: "未找到工作流检查点。",
  RUN_NOT_FOUND: "未找到工作流运行记录。",
  INVALID_STATE: "当前状态不允许此工作流操作。",
  UNSUPPORTED_OPERATION: "不支持的工作流操作。",
  INTERNAL_ERROR: "工作流内部错误。",
  APPROVAL_REQUIRED: "需要工作流审批。",
  APPROVAL_DENIED: "工作流审批被拒绝。",
  WORKFLOW_NOT_FOUND: "未找到工作流。",
  CONFLICT: "工作流保存冲突。",
};

/**
 * Formats a structured workflow error code into a localized human-readable
 * message (`en` or `zh-CN`) with optional bounded detail suffix.
 *
 * @param code Machine-readable workflow error code.
 * @param locale Target display locale.
 * @param detail Optional diagnostic detail appended after the base message.
 * @returns Localized diagnostic message.
 */
export function formatWorkflowErrorMessage(
  code: WorkflowErrorCode,
  locale: WorkflowLocale = "en",
  detail?: string,
): string {
  const table = locale === "zh-CN" ? ZH_CN_MESSAGES : EN_MESSAGES;
  const base = table[code];
  if (detail === undefined || detail.trim().length === 0) {
    return base;
  }
  const cleanBase = base.replace(/[.。]$/u, "");
  const suffix =
    locale === "zh-CN" ? `：${detail.trim()}` : `: ${detail.trim()}`;
  return `${cleanBase}${suffix}`;
}
