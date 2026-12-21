import { ALL_CAPABILITY_NAMES, type CapabilityName } from "./capabilities.ts";

/** Manifest trust tiers permitted for optional plugin workflow node UI descriptors. */
export const PLUGIN_WORKFLOW_NODE_UI_TIERS = [
  "declarative",
  "sandboxed",
] as const;

/** Plugin workflow node UI trust tier. */
export type PluginWorkflowNodeUiTier =
  (typeof PLUGIN_WORKFLOW_NODE_UI_TIERS)[number];

/** Export formats a plugin workflow node may declare. */
export const PLUGIN_WORKFLOW_NODE_EXPORT_FORMATS = [
  "markdown",
  "text",
  "json",
  "svg",
  "canvas",
] as const;

/** Plugin workflow node export format identifier. */
export type PluginWorkflowNodeExportFormat =
  (typeof PLUGIN_WORKFLOW_NODE_EXPORT_FORMATS)[number];

/** Export payload kinds accepted for plugin workflow node outputs. */
export const PLUGIN_WORKFLOW_NODE_EXPORT_KINDS = [
  "semantic",
  "artifact",
] as const;

/** Plugin workflow node export payload kind. */
export type PluginWorkflowNodeExportKind =
  (typeof PLUGIN_WORKFLOW_NODE_EXPORT_KINDS)[number];

/** Trigger lanes supported by plugin workflow node manifests. */
export const PLUGIN_WORKFLOW_TRIGGER_KINDS = [
  "manual",
  "agent",
  "mcp",
  "cli",
  "schedule",
  "file-watch",
  "webhook",
] as const;

/** Trigger lane identifier. */
export type PluginWorkflowTriggerKind =
  (typeof PLUGIN_WORKFLOW_TRIGGER_KINDS)[number];

/** JSON-compatible value accepted in plugin workflow node configs/defaults. */
export type PluginWorkflowJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly PluginWorkflowJsonValue[]
  | { readonly [key: string]: PluginWorkflowJsonValue };

/** Typed workflow node port contribution. */
export interface PluginWorkflowNodePortContribution {
  /** Port identifier unique within its direction. */
  readonly id: string;
  /** Port direction (`input` or `output`). */
  readonly direction: "input" | "output";
  /** Safe workflow data type token (for example `string`, `json`, `any`). */
  readonly dataType: string;
  /** Optional bounded display label. */
  readonly label?: string;
  /** Whether an input port must be connected. */
  readonly required?: boolean;
  /** Whether an input accepts multiple data edges. */
  readonly multiple?: boolean;
  /** Optional bounded description. */
  readonly description?: string;
}

/** Config field kinds shared with the bounded workflow node inspector. */
export const PLUGIN_WORKFLOW_CONFIG_FIELD_KINDS = [
  "string",
  "text",
  "number",
  "integer",
  "boolean",
  "select",
  "json",
] as const;

/** Plugin workflow config field kind. */
export type PluginWorkflowConfigFieldKind =
  (typeof PLUGIN_WORKFLOW_CONFIG_FIELD_KINDS)[number];

/** Select option for a workflow config field. */
export interface PluginWorkflowConfigOptionContribution {
  /** Safe option value. */
  readonly value: string;
  /** Bounded display label. */
  readonly label: string;
}

/** Declarative config field contribution for a plugin workflow node. */
export interface PluginWorkflowConfigFieldContribution {
  /** Safe field key. */
  readonly key: string;
  /** Allowlisted field widget/validation kind. */
  readonly kind: PluginWorkflowConfigFieldKind;
  /** Bounded display label. */
  readonly label: string;
  /** Optional bounded description. */
  readonly description?: string;
  /** Whether the field is required. */
  readonly required?: boolean;
  /** Safe JSON default value. */
  readonly defaultValue?: PluginWorkflowJsonValue;
  /** Allowed options for `select` fields. */
  readonly options?: readonly PluginWorkflowConfigOptionContribution[];
  /** Minimum bound for numeric fields. */
  readonly min?: number;
  /** Maximum bound for numeric fields. */
  readonly max?: number;
  /** Optional bounded placeholder. */
  readonly placeholder?: string;
}

/** Declarative config schema contribution for a plugin workflow node. */
export interface PluginWorkflowNodeConfigSchemaContribution {
  /** Ordered config fields (at most 64). */
  readonly fields: readonly PluginWorkflowConfigFieldContribution[];
}

/** Optional declarative UI descriptor (host-rendered config inspector only). */
export interface PluginWorkflowDeclarativeUiContribution {
  readonly tier: "declarative";
  readonly readOnly?: boolean;
}

/** Optional sandboxed UI descriptor with pinned checksum entry point. */
export interface PluginWorkflowSandboxedUiContribution {
  readonly tier: "sandboxed";
  readonly entry: string;
  readonly sha256: string;
  readonly timeoutMs?: number;
  readonly maxPayloadBytes?: number;
  readonly maxMessagesPerSecond?: number;
}

/** Optional plugin workflow node UI trust descriptor. */
export type PluginWorkflowNodeUiContribution =
  | PluginWorkflowDeclarativeUiContribution
  | PluginWorkflowSandboxedUiContribution;

/** Bounded JSON-RPC executor descriptor for a plugin workflow node. */
export interface PluginWorkflowNodeExecutorContribution {
  /** RPC method name (defaults to `"workflow.node.execute"`). */
  readonly method: string;
  /** Per-call timeout in milliseconds (max 300000). */
  readonly timeoutMs?: number;
  /** Maximum concurrent invocations across one host (max 16). */
  readonly maxConcurrency?: number;
  /** Maximum serialized payload bytes (max 1048576). */
  readonly maxPayloadBytes?: number;
  /** Maximum invocations per workflow run (max 1000). */
  readonly maxCallsPerRun?: number;
  /** Optional cooperative cancel RPC method name. */
  readonly cancelMethod?: string;
}

/** Declared output export capability contribution. */
export interface PluginWorkflowNodeExportCapabilityContribution {
  readonly format: PluginWorkflowNodeExportFormat;
  readonly kind: PluginWorkflowNodeExportKind;
  readonly serializer?: string;
}

/** Optional bounded Agent tool metadata for a plugin workflow node. */
export interface PluginWorkflowNodeAgentToolMetadata {
  /** Bounded description surfaced when advertising the node to agents. */
  readonly description?: string;
  /** Whether agents may request this node type in bounded drafts. */
  readonly callable?: boolean;
  /** Whether the node is read-only from a Vault perspective. */
  readonly readOnly?: boolean;
}

/**
 * Trigger lane declaration supported by plugin workflow nodes. Non-interactive
 * lanes (`schedule`, `file-watch`, `webhook`) additionally require
 * `requiresApproval: true`; `file-watch` requires the `vault:read` capability
 * and `webhook` requires `network:outbound` with a manifest network allowlist.
 */
export interface PluginWorkflowNodeTriggersContribution {
  readonly manual?: boolean;
  readonly agent?: boolean;
  readonly mcp?: boolean;
  readonly cli?: boolean;
  readonly schedule?: boolean;
  readonly "file-watch"?: boolean;
  readonly webhook?: boolean;
}

/** Complete plugin workflow node contribution declared in `contributes.workflowNodes`. */
export interface PluginWorkflowNodeContribution {
  /** Safe node type token (must not collide with reserved built-in types). */
  readonly type: string;
  /** Positive integer node type version. */
  readonly typeVersion: number;
  /** Bounded display label. */
  readonly label: string;
  /** Optional bounded description. */
  readonly description?: string;
  /** Optional safe palette category token. */
  readonly category?: string;
  /** Optional safe icon token. */
  readonly icon?: string;
  /** Typed input/output ports (max 32). */
  readonly ports: readonly PluginWorkflowNodePortContribution[];
  /** Declarative config schema. */
  readonly configSchema: PluginWorkflowNodeConfigSchemaContribution;
  /** Default config values (keys must exist in `configSchema`). */
  readonly defaultConfig?: Readonly<Record<string, PluginWorkflowJsonValue>>;
  /** Capabilities required and already declared in `manifest.capabilities`. */
  readonly requiredCapabilities: readonly CapabilityName[];
  /** Whether invocation requires explicit approval before execution. */
  readonly requiresApproval?: boolean;
  /** Validated JSON-RPC executor descriptor. */
  readonly executor: PluginWorkflowNodeExecutorContribution;
  /** Optional declarative or sandboxed UI trust descriptor. */
  readonly ui?: PluginWorkflowNodeUiContribution;
  /** Declared output export capabilities. */
  readonly exportCapabilities: readonly PluginWorkflowNodeExportCapabilityContribution[];
  /** Bounded agent tool metadata. */
  readonly agentTool?: PluginWorkflowNodeAgentToolMetadata;
  /** Supported trigger lanes (manual/Agent/MCP/CLI plus gated durable triggers). */
  readonly triggers?: PluginWorkflowNodeTriggersContribution;
  /** Lifecycle status. */
  readonly status?: "stable" | "preview" | "deprecated";
}

/** Validation report returned by {@link validatePluginWorkflowNodesContribution}. */
export interface PluginWorkflowNodesValidationReport {
  readonly errors: readonly string[];
  readonly workflowNodes?: readonly PluginWorkflowNodeContribution[];
}

/** Reserved workflow node types implemented by Kveria core; plugins may not override them. */
export const RESERVED_WORKFLOW_NODE_TYPES: readonly string[] = [
  "start",
  "end",
  "flow.branch",
  "flow.condition",
  "flow.loop",
  "flow.foreach",
  "flow.parallel",
  "flow.fanout",
  "flow.join",
  "flow.subflow",
  "flow.delay",
  "human.approval",
  "agent.builtin",
  "agent.acp",
  "llm.complete",
  "qcce.query",
  "vault.search",
  "vault.read_note",
  "vault.write_note",
  "canvas.add_evidence",
  "canvas.generate_nodes",
  "canvas.render_motion",
  "mcp.tool",
  "plugin.tool",
  "data.template",
  "data.transform",
  "data.table",
  "export.markdown",
  "export.svg",
  "core.start",
  "core.end",
  "core.transform",
  "core.condition",
  "core.wait",
  "core.approval",
  "core.loop",
  "core.foreach",
  "core.map",
  "core.fanout",
  "core.join",
  "core.merge",
  "core.subflow",
];

/** Reserved workflow node type prefixes owned by bundled packs and runtime. */
export const RESERVED_WORKFLOW_NODE_PREFIXES: readonly string[] = [
  "core.",
  "flow.",
  "human.",
  "agent.",
  "llm.",
  "qcce.",
  "vault.",
  "canvas.",
  "mcp.",
  "plugin.",
  "data.",
  "export.",
];

const SAFE_TYPE_TOKEN_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_KEY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_ICON_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/;
const SAFE_CATEGORY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,31}$/;
const SAFE_METHOD_RE = /^[A-Za-z][A-Za-z0-9._:/-]{0,127}$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const DISALLOWED_TEXT_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const MAX_WORKFLOW_NODES = 128;
const MAX_PORTS = 32;
const MAX_FIELDS = 64;
const VALID_CAPABILITIES: ReadonlySet<string> = new Set(ALL_CAPABILITY_NAMES);
const VALID_PORT_TYPES: ReadonlySet<string> = new Set([
  "any",
  "string",
  "number",
  "boolean",
  "null",
  "array",
  "object",
  "json",
  "approval",
  "control",
]);
const VALID_FIELD_KINDS: ReadonlySet<string> = new Set(
  PLUGIN_WORKFLOW_CONFIG_FIELD_KINDS,
);
const VALID_EXPORT_FORMATS: ReadonlySet<string> = new Set(
  PLUGIN_WORKFLOW_NODE_EXPORT_FORMATS,
);
const VALID_EXPORT_KINDS: ReadonlySet<string> = new Set(
  PLUGIN_WORKFLOW_NODE_EXPORT_KINDS,
);
const VALID_TRIGGERS: ReadonlySet<string> = new Set(
  PLUGIN_WORKFLOW_TRIGGER_KINDS,
);
const VALID_UI_TIERS: ReadonlySet<string> = new Set(
  PLUGIN_WORKFLOW_NODE_UI_TIERS,
);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasForbiddenKeys(value: unknown, depth = 0): boolean {
  if (depth > 16) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeys(item, depth + 1));
  }
  if (!isPlainRecord(value)) {
    return false;
  }
  return Object.entries(value).some(
    ([key, child]) =>
      FORBIDDEN_KEYS.has(key) || hasForbiddenKeys(child, depth + 1),
  );
}

function isSafeJsonValue(value: unknown, depth = 0): boolean {
  if (depth > 12) {
    return false;
  }
  if (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return true;
  }
  if (typeof value === "string") {
    return value.length <= 65536 && !DISALLOWED_TEXT_RE.test(value);
  }
  if (Array.isArray(value)) {
    return (
      value.length <= 1024 &&
      value.every((item) => isSafeJsonValue(item, depth + 1))
    );
  }
  if (isPlainRecord(value)) {
    const entries = Object.entries(value);
    return (
      entries.length <= 1024 &&
      entries.every(
        ([key, child]) =>
          key.length > 0 &&
          key.length <= 128 &&
          !FORBIDDEN_KEYS.has(key) &&
          isSafeJsonValue(child, depth + 1),
      )
    );
  }
  return false;
}

function isReservedNodeType(type: string): boolean {
  if (RESERVED_WORKFLOW_NODE_TYPES.includes(type)) {
    return true;
  }
  return RESERVED_WORKFLOW_NODE_PREFIXES.some((prefix) =>
    type.startsWith(prefix),
  );
}

function requireSafeString(
  value: unknown,
  path: string,
  maxLength: number,
  options: { allowEmpty?: boolean; allowNewlines?: boolean } = {},
): string | undefined {
  if (typeof value !== "string" || value.length > maxLength) {
    return undefined;
  }
  if (options.allowEmpty !== true && value.trim().length === 0) {
    return undefined;
  }
  const pattern =
    options.allowNewlines === true ? CONTROL_CHARS_RE : DISALLOWED_TEXT_RE;
  if (pattern.test(value)) {
    return undefined;
  }
  return value;
}

function validatePorts(
  raw: unknown,
  path: string,
  errors: string[],
): readonly PluginWorkflowNodePortContribution[] {
  if (!Array.isArray(raw)) {
    errors.push(`${path} must be an array.`);
    return [];
  }
  if (raw.length > MAX_PORTS) {
    errors.push(`${path} must not exceed ${MAX_PORTS} ports.`);
  }
  const seen = new Set<string>();
  const ports: PluginWorkflowNodePortContribution[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${itemPath} must be a plain object.`);
      continue;
    }
    if (typeof item.id !== "string" || !SAFE_ID_RE.test(item.id)) {
      errors.push(`${itemPath}.id must be a safe port identifier.`);
      continue;
    }
    if (item.direction !== "input" && item.direction !== "output") {
      errors.push(`${itemPath}.direction must be input or output.`);
    }
    if (
      typeof item.dataType !== "string" ||
      !VALID_PORT_TYPES.has(item.dataType)
    ) {
      errors.push(`${itemPath}.dataType must be a supported safe data type.`);
    }
    const key = `${String(item.direction)}:${item.id}`;
    if (seen.has(key)) {
      errors.push(
        `${itemPath} duplicates ${String(item.direction)} port "${item.id}".`,
      );
    }
    seen.add(key);
    for (const flag of ["required", "multiple"] as const) {
      if (item[flag] !== undefined && typeof item[flag] !== "boolean") {
        errors.push(`${itemPath}.${flag} must be a boolean.`);
      }
    }
    let label: string | undefined;
    if (item.label !== undefined) {
      label = requireSafeString(item.label, `${itemPath}.label`, 128);
      if (label === undefined) {
        errors.push(`${itemPath}.label must be a bounded safe string.`);
      }
    }
    let description: string | undefined;
    if (item.description !== undefined) {
      description = requireSafeString(
        item.description,
        `${itemPath}.description`,
        1024,
        { allowEmpty: true, allowNewlines: true },
      );
      if (description === undefined) {
        errors.push(`${itemPath}.description must be a bounded safe string.`);
      }
    }
    if (
      typeof item.id === "string" &&
      (item.direction === "input" || item.direction === "output") &&
      typeof item.dataType === "string" &&
      VALID_PORT_TYPES.has(item.dataType)
    ) {
      ports.push({
        id: item.id,
        direction: item.direction,
        dataType: item.dataType,
        ...(label !== undefined ? { label } : {}),
        ...(item.required === true ? { required: true } : {}),
        ...(item.multiple === true ? { multiple: true } : {}),
        ...(description !== undefined ? { description } : {}),
      });
    }
  }
  return ports;
}

function validateConfigSchema(
  raw: unknown,
  path: string,
  errors: string[],
): {
  readonly schema: PluginWorkflowNodeConfigSchemaContribution;
  readonly keys: ReadonlySet<string>;
} {
  if (!isPlainRecord(raw) || !Array.isArray(raw.fields)) {
    errors.push(`${path} must be an object with a fields array.`);
    return { schema: { fields: [] }, keys: new Set() };
  }
  if (raw.fields.length > MAX_FIELDS) {
    errors.push(`${path}.fields must not exceed ${MAX_FIELDS} fields.`);
  }
  const keys = new Set<string>();
  const fields: PluginWorkflowConfigFieldContribution[] = [];
  for (let index = 0; index < raw.fields.length; index += 1) {
    const item = raw.fields[index];
    const itemPath = `${path}.fields[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${itemPath} must be a plain object.`);
      continue;
    }
    if (typeof item.key !== "string" || !SAFE_KEY_RE.test(item.key)) {
      errors.push(`${itemPath}.key must be a safe field key.`);
      continue;
    }
    if (keys.has(item.key)) {
      errors.push(`${itemPath}.key duplicates "${item.key}".`);
    }
    keys.add(item.key);
    if (typeof item.kind !== "string" || !VALID_FIELD_KINDS.has(item.kind)) {
      errors.push(`${itemPath}.kind must be a supported config field kind.`);
    }
    const label = requireSafeString(item.label, `${itemPath}.label`, 128);
    if (label === undefined) {
      errors.push(`${itemPath}.label must be a bounded safe string.`);
    }
    let description: string | undefined;
    if (item.description !== undefined) {
      description = requireSafeString(
        item.description,
        `${itemPath}.description`,
        1024,
        { allowEmpty: true, allowNewlines: true },
      );
      if (description === undefined) {
        errors.push(`${itemPath}.description must be a bounded safe string.`);
      }
    }
    if (item.required !== undefined && typeof item.required !== "boolean") {
      errors.push(`${itemPath}.required must be a boolean.`);
    }
    let defaultValue: PluginWorkflowJsonValue | undefined;
    if (item.defaultValue !== undefined) {
      if (!isSafeJsonValue(item.defaultValue)) {
        errors.push(`${itemPath}.defaultValue must be a safe JSON value.`);
      } else {
        defaultValue = item.defaultValue as PluginWorkflowJsonValue;
      }
    }
    const options: PluginWorkflowConfigOptionContribution[] = [];
    if (item.options !== undefined) {
      if (!Array.isArray(item.options) || item.options.length > 128) {
        errors.push(
          `${itemPath}.options must be an array of at most 128 entries.`,
        );
      } else {
        for (let optIndex = 0; optIndex < item.options.length; optIndex += 1) {
          const option = item.options[optIndex];
          const optionPath = `${itemPath}.options[${optIndex}]`;
          if (!isPlainRecord(option)) {
            errors.push(`${optionPath} must be a plain object.`);
            continue;
          }
          const value = requireSafeString(
            option.value,
            `${optionPath}.value`,
            256,
          );
          const optionLabel = requireSafeString(
            option.label,
            `${optionPath}.label`,
            128,
          );
          if (value === undefined || optionLabel === undefined) {
            errors.push(`${optionPath} requires bounded value and label.`);
            continue;
          }
          options.push({ value, label: optionLabel });
        }
      }
    }
    let min: number | undefined;
    let max: number | undefined;
    for (const bound of ["min", "max"] as const) {
      const value = item[bound];
      if (value === undefined) {
        continue;
      }
      if (typeof value !== "number" || !Number.isFinite(value)) {
        errors.push(`${itemPath}.${bound} must be a finite number.`);
      } else if (bound === "min") {
        min = value;
      } else {
        max = value;
      }
    }
    if (min !== undefined && max !== undefined && min > max) {
      errors.push(`${itemPath}.min must be <= max.`);
    }
    let placeholder: string | undefined;
    if (item.placeholder !== undefined) {
      placeholder = requireSafeString(
        item.placeholder,
        `${itemPath}.placeholder`,
        256,
      );
      if (placeholder === undefined) {
        errors.push(`${itemPath}.placeholder must be a bounded safe string.`);
      }
    }
    if (
      typeof item.kind === "string" &&
      VALID_FIELD_KINDS.has(item.kind) &&
      label !== undefined
    ) {
      fields.push({
        key: item.key,
        kind: item.kind as PluginWorkflowConfigFieldKind,
        label,
        ...(description !== undefined ? { description } : {}),
        ...(item.required === true ? { required: true } : {}),
        ...(defaultValue !== undefined ? { defaultValue } : {}),
        ...(options.length > 0 ? { options } : {}),
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
        ...(placeholder !== undefined ? { placeholder } : {}),
      });
    }
  }
  return { schema: { fields }, keys };
}

function validateExecutor(
  raw: unknown,
  path: string,
  errors: string[],
): PluginWorkflowNodeExecutorContribution {
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be a plain object.`);
    return { method: "workflow.node.execute" };
  }
  const rawMethod =
    raw.method === undefined ? "workflow.node.execute" : raw.method;
  if (typeof rawMethod !== "string" || !SAFE_METHOD_RE.test(rawMethod)) {
    errors.push(`${path}.method must be a safe JSON-RPC method token.`);
  }
  const readBounded = (
    field:
      "timeoutMs" | "maxConcurrency" | "maxPayloadBytes" | "maxCallsPerRun",
    min: number,
    max: number,
  ): number | undefined => {
    const value = raw[field];
    if (value === undefined) {
      return undefined;
    }
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < min ||
      value > max
    ) {
      errors.push(
        `${path}.${field} must be an integer between ${min} and ${max}.`,
      );
      return undefined;
    }
    return value;
  };
  const timeoutMs = readBounded("timeoutMs", 10, 300_000);
  const maxConcurrency = readBounded("maxConcurrency", 1, 16);
  const maxPayloadBytes = readBounded("maxPayloadBytes", 256, 1_048_576);
  const maxCallsPerRun = readBounded("maxCallsPerRun", 1, 1000);
  let cancelMethod: string | undefined;
  if (raw.cancelMethod !== undefined) {
    if (
      typeof raw.cancelMethod !== "string" ||
      !SAFE_METHOD_RE.test(raw.cancelMethod)
    ) {
      errors.push(`${path}.cancelMethod must be a safe JSON-RPC method token.`);
    } else {
      cancelMethod = raw.cancelMethod;
    }
  }
  return {
    method: typeof rawMethod === "string" ? rawMethod : "workflow.node.execute",
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(maxConcurrency !== undefined ? { maxConcurrency } : {}),
    ...(maxPayloadBytes !== undefined ? { maxPayloadBytes } : {}),
    ...(maxCallsPerRun !== undefined ? { maxCallsPerRun } : {}),
    ...(cancelMethod !== undefined ? { cancelMethod } : {}),
  };
}

function validateUi(
  raw: unknown,
  path: string,
  errors: string[],
): PluginWorkflowNodeUiContribution | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be a plain object.`);
    return undefined;
  }
  if (typeof raw.tier !== "string" || !VALID_UI_TIERS.has(raw.tier)) {
    errors.push(`${path}.tier must be declarative or sandboxed.`);
    return undefined;
  }
  if (raw.tier === "declarative") {
    if (raw.readOnly !== undefined && typeof raw.readOnly !== "boolean") {
      errors.push(`${path}.readOnly must be a boolean.`);
    }
    return {
      tier: "declarative",
      ...(raw.readOnly === true ? { readOnly: true } : {}),
    };
  }
  if (
    typeof raw.entry !== "string" ||
    raw.entry.length === 0 ||
    raw.entry.length > 256 ||
    raw.entry.startsWith("/") ||
    raw.entry.includes("..") ||
    raw.entry.includes("\\") ||
    /^[A-Za-z]:/.test(raw.entry)
  ) {
    errors.push(`${path}.entry must be a confined relative POSIX path.`);
  }
  if (typeof raw.sha256 !== "string" || !SHA256_RE.test(raw.sha256)) {
    errors.push(`${path}.sha256 must be a 64-character hex digest.`);
  }
  const timeoutMs =
    raw.timeoutMs === undefined
      ? undefined
      : typeof raw.timeoutMs === "number" &&
          Number.isInteger(raw.timeoutMs) &&
          raw.timeoutMs >= 10 &&
          raw.timeoutMs <= 60_000
        ? raw.timeoutMs
        : (errors.push(`${path}.timeoutMs must be 10..60000`), undefined);
  const maxPayloadBytes =
    raw.maxPayloadBytes === undefined
      ? undefined
      : typeof raw.maxPayloadBytes === "number" &&
          Number.isInteger(raw.maxPayloadBytes) &&
          raw.maxPayloadBytes >= 256 &&
          raw.maxPayloadBytes <= 262_144
        ? raw.maxPayloadBytes
        : (errors.push(`${path}.maxPayloadBytes must be 256..262144`),
          undefined);
  const maxMessagesPerSecond =
    raw.maxMessagesPerSecond === undefined
      ? undefined
      : typeof raw.maxMessagesPerSecond === "number" &&
          Number.isInteger(raw.maxMessagesPerSecond) &&
          raw.maxMessagesPerSecond >= 1 &&
          raw.maxMessagesPerSecond <= 120
        ? raw.maxMessagesPerSecond
        : (errors.push(`${path}.maxMessagesPerSecond must be 1..120`),
          undefined);
  return {
    tier: "sandboxed",
    entry: typeof raw.entry === "string" ? raw.entry : "",
    sha256: typeof raw.sha256 === "string" ? raw.sha256 : "",
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(maxPayloadBytes !== undefined ? { maxPayloadBytes } : {}),
    ...(maxMessagesPerSecond !== undefined ? { maxMessagesPerSecond } : {}),
  };
}

function validateExportCapabilities(
  raw: unknown,
  path: string,
  errors: string[],
): readonly PluginWorkflowNodeExportCapabilityContribution[] {
  if (!Array.isArray(raw)) {
    errors.push(`${path} must be an array.`);
    return [];
  }
  if (raw.length > 8) {
    errors.push(`${path} must not exceed 8 entries.`);
  }
  const out: PluginWorkflowNodeExportCapabilityContribution[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${itemPath} must be a plain object.`);
      continue;
    }
    if (
      typeof item.format !== "string" ||
      !VALID_EXPORT_FORMATS.has(item.format)
    ) {
      errors.push(`${itemPath}.format is unsupported.`);
      continue;
    }
    if (typeof item.kind !== "string" || !VALID_EXPORT_KINDS.has(item.kind)) {
      errors.push(`${itemPath}.kind is unsupported.`);
      continue;
    }
    let serializer: string | undefined;
    if (item.serializer !== undefined) {
      if (
        typeof item.serializer !== "string" ||
        !SAFE_METHOD_RE.test(item.serializer)
      ) {
        errors.push(`${itemPath}.serializer must be a safe identifier.`);
      } else {
        serializer = item.serializer;
      }
    }
    out.push({
      format: item.format as PluginWorkflowNodeExportFormat,
      kind: item.kind as PluginWorkflowNodeExportKind,
      ...(serializer !== undefined ? { serializer } : {}),
    });
  }
  return out;
}

function validateAgentToolMetadata(
  raw: unknown,
  path: string,
  errors: string[],
): PluginWorkflowNodeAgentToolMetadata | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be a plain object.`);
    return undefined;
  }
  let description: string | undefined;
  if (raw.description !== undefined) {
    description = requireSafeString(
      raw.description,
      `${path}.description`,
      1024,
      { allowEmpty: true, allowNewlines: true },
    );
    if (description === undefined) {
      errors.push(`${path}.description must be a bounded safe string.`);
    }
  }
  for (const flag of ["callable", "readOnly"] as const) {
    if (raw[flag] !== undefined && typeof raw[flag] !== "boolean") {
      errors.push(`${path}.${flag} must be a boolean.`);
    }
  }
  return {
    ...(description !== undefined ? { description } : {}),
    ...(raw.callable === true ? { callable: true } : {}),
    ...(raw.readOnly === true ? { readOnly: true } : {}),
  };
}

function validateTriggers(
  raw: unknown,
  path: string,
  errors: string[],
  context: {
    readonly requiresApproval: boolean;
    readonly requiredCapabilities: readonly CapabilityName[];
  },
): PluginWorkflowNodeTriggersContribution | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be a plain object.`);
    return undefined;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!VALID_TRIGGERS.has(key)) {
      errors.push(`${path}.${key} is not a supported trigger lane.`);
      continue;
    }
    if (typeof value !== "boolean") {
      errors.push(`${path}.${key} must be a boolean.`);
    }
  }
  const normalized: {
    manual?: boolean;
    agent?: boolean;
    mcp?: boolean;
    cli?: boolean;
    schedule?: boolean;
    "file-watch"?: boolean;
    webhook?: boolean;
  } = {
    ...(raw.manual === true ? { manual: true } : {}),
    ...(raw.agent === true ? { agent: true } : {}),
    ...(raw.mcp === true ? { mcp: true } : {}),
    ...(raw.cli === true ? { cli: true } : {}),
  };
  if (raw.schedule === true) {
    if (!context.requiresApproval) {
      errors.push(
        `${path}.schedule requires requiresApproval: true because scheduled runs execute unattended.`,
      );
    }
    normalized.schedule = true;
  }
  if (raw["file-watch"] === true) {
    if (!context.requiresApproval) {
      errors.push(
        `${path}.file-watch requires requiresApproval: true because file-watch runs execute unattended.`,
      );
    }
    if (!context.requiredCapabilities.includes("vault:read")) {
      errors.push(
        `${path}.file-watch requires requiredCapabilities to include "vault:read".`,
      );
    }
    normalized["file-watch"] = true;
  }
  if (raw.webhook === true) {
    if (!context.requiresApproval) {
      errors.push(
        `${path}.webhook requires requiresApproval: true because webhook runs execute unattended.`,
      );
    }
    if (!context.requiredCapabilities.includes("network:outbound")) {
      errors.push(
        `${path}.webhook requires requiredCapabilities to include "network:outbound".`,
      );
    }
    normalized.webhook = true;
  }
  return normalized;
}

/**
 * Validates and normalizes `contributes.workflowNodes` from a plugin manifest,
 * enforcing reserved-type protection, capability escalation checks, safe JSON
 * defaults, bounded executor/RPC limits, UI trust tiers, export/agent metadata,
 * and basic trigger lanes.
 *
 * Time Complexity: O(N * (P + F)) over contributed nodes, ports, and fields.
 * Space Complexity: O(N * (P + F)) for normalized contributions.
 *
 * @param raw Raw `workflowNodes` field value.
 * @param fieldName Manifest field label (`contributes` or `extensions`).
 * @param declaredCapabilities Declared manifest capability names.
 * @param options Optional manifest network allowlist used to validate outbound nodes.
 * @returns Validation errors and normalized contributions when valid.
 */
export function validatePluginWorkflowNodesContribution(
  raw: unknown,
  fieldName: "contributes" | "extensions",
  declaredCapabilities: ReadonlySet<string>,
  options: { readonly networkAllow?: readonly string[] } = {},
): PluginWorkflowNodesValidationReport {
  const errors: string[] = [];
  const path = `${fieldName}.workflowNodes`;
  if (raw === undefined) {
    return { errors };
  }
  if (!Array.isArray(raw)) {
    errors.push(`${path} must be an array.`);
    return { errors };
  }
  if (raw.length === 0) {
    errors.push(`${path} must not be empty when present.`);
    return { errors };
  }
  if (raw.length > MAX_WORKFLOW_NODES) {
    errors.push(`${path} must not exceed ${MAX_WORKFLOW_NODES} entries.`);
  }
  if (hasForbiddenKeys(raw)) {
    errors.push(`${path} contains forbidden prototype key.`);
    return { errors };
  }
  const normalized: PluginWorkflowNodeContribution[] = [];
  const seenKeys = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${itemPath} must be a plain object.`);
      continue;
    }
    const type = item.type;
    const typeVersion = item.typeVersion;
    if (typeof type !== "string" || !SAFE_TYPE_TOKEN_RE.test(type)) {
      errors.push(`${itemPath}.type must be a safe node type token.`);
    } else if (isReservedNodeType(type)) {
      errors.push(
        `${itemPath}.type "${type}" is reserved for Kveria bundled workflow nodes.`,
      );
    }
    if (
      typeof typeVersion !== "number" ||
      !Number.isInteger(typeVersion) ||
      typeVersion < 1 ||
      typeVersion > 100000
    ) {
      errors.push(`${itemPath}.typeVersion must be a positive integer.`);
    }
    if (typeof type === "string" && typeof typeVersion === "number") {
      const key = `${type}@${typeVersion}`;
      if (seenKeys.has(key)) {
        errors.push(`${itemPath} duplicates node definition "${key}".`);
      }
      seenKeys.add(key);
    }
    const label = requireSafeString(item.label, `${itemPath}.label`, 128);
    if (label === undefined) {
      errors.push(`${itemPath}.label must be a bounded safe string.`);
    }
    let description: string | undefined;
    if (item.description !== undefined) {
      description = requireSafeString(
        item.description,
        `${itemPath}.description`,
        1024,
        { allowEmpty: true, allowNewlines: true },
      );
      if (description === undefined) {
        errors.push(`${itemPath}.description must be a bounded safe string.`);
      }
    }
    let category: string | undefined;
    if (item.category !== undefined) {
      if (
        typeof item.category !== "string" ||
        !SAFE_CATEGORY_RE.test(item.category)
      ) {
        errors.push(`${itemPath}.category must be a safe category token.`);
      } else {
        category = item.category;
      }
    }
    let icon: string | undefined;
    if (item.icon !== undefined) {
      if (typeof item.icon !== "string" || !SAFE_ICON_RE.test(item.icon)) {
        errors.push(`${itemPath}.icon must be a safe icon token.`);
      } else {
        icon = item.icon;
      }
    }
    const ports = validatePorts(item.ports, `${itemPath}.ports`, errors);
    const { schema: configSchema, keys: configKeys } = validateConfigSchema(
      item.configSchema,
      `${itemPath}.configSchema`,
      errors,
    );
    let defaultConfig: Record<string, PluginWorkflowJsonValue> | undefined;
    if (item.defaultConfig !== undefined) {
      if (
        !isPlainRecord(item.defaultConfig) ||
        !isSafeJsonValue(item.defaultConfig)
      ) {
        errors.push(`${itemPath}.defaultConfig must be a safe JSON object.`);
      } else {
        defaultConfig = {};
        for (const [key, value] of Object.entries(item.defaultConfig)) {
          if (!configKeys.has(key)) {
            errors.push(
              `${itemPath}.defaultConfig key "${key}" is not declared in configSchema.fields.`,
            );
            continue;
          }
          defaultConfig[key] = value as PluginWorkflowJsonValue;
        }
        for (const field of configSchema.fields) {
          if (
            field.required === true &&
            !(field.key in defaultConfig) &&
            field.defaultValue === undefined
          ) {
            errors.push(
              `${itemPath}.configSchema field "${field.key}" is required without a default.`,
            );
          }
        }
      }
    }
    const requiredCapabilities: CapabilityName[] = [];
    if (!Array.isArray(item.requiredCapabilities)) {
      errors.push(`${itemPath}.requiredCapabilities must be an array.`);
    } else {
      const seenCaps = new Set<string>();
      for (const rawCap of item.requiredCapabilities as readonly unknown[]) {
        if (typeof rawCap !== "string" || !VALID_CAPABILITIES.has(rawCap)) {
          errors.push(
            `${itemPath}.requiredCapabilities contains unknown capability "${String(rawCap)}".`,
          );
          continue;
        }
        if (seenCaps.has(rawCap)) {
          errors.push(
            `${itemPath}.requiredCapabilities duplicates "${rawCap}".`,
          );
          continue;
        }
        seenCaps.add(rawCap);
        if (!declaredCapabilities.has(rawCap)) {
          errors.push(
            `${itemPath}.requiredCapabilities "${rawCap}" must be declared in manifest.capabilities.`,
          );
          continue;
        }
        if (
          rawCap === "network:outbound" &&
          (options.networkAllow === undefined ||
            options.networkAllow.length === 0)
        ) {
          errors.push(
            `${itemPath}.requiredCapabilities "network:outbound" requires a non-empty manifest.networkAllow allowlist.`,
          );
        }
        requiredCapabilities.push(rawCap as CapabilityName);
      }
    }
    if (
      item.requiresApproval !== undefined &&
      typeof item.requiresApproval !== "boolean"
    ) {
      errors.push(`${itemPath}.requiresApproval must be a boolean.`);
    }
    const executor = validateExecutor(
      item.executor,
      `${itemPath}.executor`,
      errors,
    );
    const ui = validateUi(item.ui, `${itemPath}.ui`, errors);
    const exportCapabilities = validateExportCapabilities(
      item.exportCapabilities,
      `${itemPath}.exportCapabilities`,
      errors,
    );
    const agentTool = validateAgentToolMetadata(
      item.agentTool,
      `${itemPath}.agentTool`,
      errors,
    );
    const triggers = validateTriggers(
      item.triggers,
      `${itemPath}.triggers`,
      errors,
      {
        requiresApproval: item.requiresApproval === true,
        requiredCapabilities,
      },
    );
    if (
      item.status !== undefined &&
      item.status !== "stable" &&
      item.status !== "preview" &&
      item.status !== "deprecated"
    ) {
      errors.push(`${itemPath}.status must be stable, preview, or deprecated.`);
    }
    if (
      typeof type === "string" &&
      SAFE_TYPE_TOKEN_RE.test(type) &&
      !isReservedNodeType(type) &&
      typeof typeVersion === "number" &&
      Number.isInteger(typeVersion) &&
      typeVersion >= 1 &&
      typeVersion <= 100000 &&
      label !== undefined
    ) {
      normalized.push({
        type,
        typeVersion,
        label,
        ...(description !== undefined ? { description } : {}),
        ...(category !== undefined ? { category } : {}),
        ...(icon !== undefined ? { icon } : {}),
        ports,
        configSchema,
        ...(defaultConfig !== undefined ? { defaultConfig } : {}),
        requiredCapabilities,
        ...(item.requiresApproval === true ? { requiresApproval: true } : {}),
        executor,
        ...(ui !== undefined ? { ui } : {}),
        exportCapabilities,
        ...(agentTool !== undefined ? { agentTool } : {}),
        ...(triggers !== undefined ? { triggers } : {}),
        ...(item.status === "stable" ||
        item.status === "preview" ||
        item.status === "deprecated"
          ? { status: item.status }
          : {}),
      });
    }
  }
  return {
    errors,
    ...(errors.length === 0 ? { workflowNodes: normalized } : {}),
  };
}
