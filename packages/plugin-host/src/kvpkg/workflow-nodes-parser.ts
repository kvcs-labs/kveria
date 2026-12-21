import { KvpkgError } from "./errors.ts";
import type {
  PluginHostWorkflowConfigFieldContribution,
  PluginHostWorkflowJsonValue,
  PluginHostWorkflowNodeContribution,
  PluginHostWorkflowNodePortContribution,
} from "../host/types.ts";

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const SAFE_TYPE_TOKEN_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_KEY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_METHOD_RE = /^[A-Za-z][A-Za-z0-9._:/-]{0,127}$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const DISALLOWED_TEXT_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const RESERVED_TYPES: ReadonlySet<string> = new Set([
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
]);
const RESERVED_PREFIXES: readonly string[] = [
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
const VALID_FIELD_KINDS: ReadonlySet<string> = new Set([
  "string",
  "text",
  "number",
  "integer",
  "boolean",
  "select",
  "json",
]);
const VALID_EXPORT_FORMATS: ReadonlySet<string> = new Set([
  "markdown",
  "text",
  "json",
  "svg",
  "canvas",
]);
const VALID_EXPORT_KINDS: ReadonlySet<string> = new Set([
  "semantic",
  "artifact",
]);
const VALID_TRIGGERS: ReadonlySet<string> = new Set([
  "manual",
  "agent",
  "mcp",
  "cli",
  "schedule",
  "file-watch",
  "webhook",
]);
const VALID_CAPABILITIES: ReadonlySet<string> = new Set([
  "vault:read",
  "vault:write",
  "llm:complete",
  "llm:embed",
  "network:outbound",
  "pty:spawn",
  "ui:panel",
  "ui:theme",
  "process:spawn",
]);

function fail(message: string): never {
  throw new KvpkgError("MANIFEST_INVALID", message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasForbiddenKeys(value: unknown, depth = 0): boolean {
  if (depth > 16) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeys(item, depth + 1));
  }
  if (!isPlainObject(value)) {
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
  if (isPlainObject(value)) {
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

function requireBoundedString(
  value: unknown,
  path: string,
  maxLength: number,
  options: { allowEmpty?: boolean; allowNewlines?: boolean } = {},
): string {
  if (typeof value !== "string" || value.length > maxLength) {
    fail(`${path} must be a bounded string.`);
  }
  if (options.allowEmpty !== true && value.trim().length === 0) {
    fail(`${path} must not be empty.`);
  }
  const pattern =
    options.allowNewlines === true ? CONTROL_CHARS_RE : DISALLOWED_TEXT_RE;
  if (pattern.test(value)) {
    fail(`${path} contains forbidden control characters.`);
  }
  return value;
}

function isReservedType(type: string): boolean {
  return (
    RESERVED_TYPES.has(type) ||
    RESERVED_PREFIXES.some((prefix) => type.startsWith(prefix))
  );
}

function parsePorts(
  raw: unknown,
  path: string,
): readonly PluginHostWorkflowNodePortContribution[] {
  if (!Array.isArray(raw)) {
    fail(`${path} must be an array.`);
  }
  if (raw.length > 32) {
    fail(`${path} must not exceed 32 ports.`);
  }
  const out: PluginHostWorkflowNodePortContribution[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainObject(item)) {
      fail(`${itemPath} must be a plain object.`);
    }
    if (typeof item.id !== "string" || !SAFE_ID_RE.test(item.id)) {
      fail(`${itemPath}.id must be a safe port identifier.`);
    }
    if (item.direction !== "input" && item.direction !== "output") {
      fail(`${itemPath}.direction must be input or output.`);
    }
    if (
      typeof item.dataType !== "string" ||
      !VALID_PORT_TYPES.has(item.dataType)
    ) {
      fail(`${itemPath}.dataType must be a supported safe data type.`);
    }
    const key = `${item.direction}:${item.id}`;
    if (seen.has(key)) {
      fail(`${itemPath} duplicates ${item.direction} port "${item.id}".`);
    }
    seen.add(key);
    for (const flag of ["required", "multiple"] as const) {
      if (item[flag] !== undefined && typeof item[flag] !== "boolean") {
        fail(`${itemPath}.${flag} must be a boolean.`);
      }
    }
    const label =
      item.label === undefined
        ? undefined
        : requireBoundedString(item.label, `${itemPath}.label`, 128);
    const description =
      item.description === undefined
        ? undefined
        : requireBoundedString(
            item.description,
            `${itemPath}.description`,
            1024,
            {
              allowEmpty: true,
              allowNewlines: true,
            },
          );
    out.push({
      id: item.id,
      direction: item.direction,
      dataType: item.dataType,
      ...(label !== undefined ? { label } : {}),
      ...(item.required === true ? { required: true } : {}),
      ...(item.multiple === true ? { multiple: true } : {}),
      ...(description !== undefined ? { description } : {}),
    });
  }
  return out;
}

function parseConfigSchema(
  raw: unknown,
  path: string,
): {
  readonly fields: readonly PluginHostWorkflowConfigFieldContribution[];
  readonly keys: ReadonlySet<string>;
} {
  if (!isPlainObject(raw) || !Array.isArray(raw.fields)) {
    fail(`${path} must be an object with a fields array.`);
  }
  if (raw.fields.length > 64) {
    fail(`${path}.fields must not exceed 64 fields.`);
  }
  const keys = new Set<string>();
  const fields: PluginHostWorkflowConfigFieldContribution[] = [];
  for (let index = 0; index < raw.fields.length; index += 1) {
    const item = raw.fields[index];
    const itemPath = `${path}.fields[${index}]`;
    if (!isPlainObject(item)) {
      fail(`${itemPath} must be a plain object.`);
    }
    if (typeof item.key !== "string" || !SAFE_KEY_RE.test(item.key)) {
      fail(`${itemPath}.key must be a safe field key.`);
    }
    if (keys.has(item.key)) {
      fail(`${itemPath}.key duplicates "${item.key}".`);
    }
    keys.add(item.key);
    if (typeof item.kind !== "string" || !VALID_FIELD_KINDS.has(item.kind)) {
      fail(`${itemPath}.kind must be a supported config field kind.`);
    }
    const label = requireBoundedString(item.label, `${itemPath}.label`, 128);
    const description =
      item.description === undefined
        ? undefined
        : requireBoundedString(
            item.description,
            `${itemPath}.description`,
            1024,
            {
              allowEmpty: true,
              allowNewlines: true,
            },
          );
    if (item.required !== undefined && typeof item.required !== "boolean") {
      fail(`${itemPath}.required must be a boolean.`);
    }
    let defaultValue: PluginHostWorkflowJsonValue | undefined;
    if (item.defaultValue !== undefined) {
      if (!isSafeJsonValue(item.defaultValue)) {
        fail(`${itemPath}.defaultValue must be a safe JSON value.`);
      }
      defaultValue = item.defaultValue as PluginHostWorkflowJsonValue;
    }
    let options:
      readonly { readonly value: string; readonly label: string }[] | undefined;
    if (item.options !== undefined) {
      if (!Array.isArray(item.options) || item.options.length > 128) {
        fail(`${itemPath}.options must be an array of at most 128 entries.`);
      }
      const parsedOptions: { value: string; label: string }[] = [];
      for (let optIndex = 0; optIndex < item.options.length; optIndex += 1) {
        const option = item.options[optIndex];
        if (!isPlainObject(option)) {
          fail(`${itemPath}.options[${optIndex}] must be a plain object.`);
        }
        parsedOptions.push({
          value: requireBoundedString(
            option.value,
            `${itemPath}.options[${optIndex}].value`,
            256,
          ),
          label: requireBoundedString(
            option.label,
            `${itemPath}.options[${optIndex}].label`,
            128,
          ),
        });
      }
      options = parsedOptions;
    }
    let min: number | undefined;
    let max: number | undefined;
    for (const bound of ["min", "max"] as const) {
      const value = item[bound];
      if (value === undefined) {
        continue;
      }
      if (typeof value !== "number" || !Number.isFinite(value)) {
        fail(`${itemPath}.${bound} must be a finite number.`);
      }
      if (bound === "min") {
        min = value;
      } else {
        max = value;
      }
    }
    if (min !== undefined && max !== undefined && min > max) {
      fail(`${itemPath}.min must be <= max.`);
    }
    const placeholder =
      item.placeholder === undefined
        ? undefined
        : requireBoundedString(
            item.placeholder,
            `${itemPath}.placeholder`,
            256,
          );
    fields.push({
      key: item.key,
      kind: item.kind as PluginHostWorkflowConfigFieldContribution["kind"],
      label,
      ...(description !== undefined ? { description } : {}),
      ...(item.required === true ? { required: true } : {}),
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      ...(options !== undefined ? { options } : {}),
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
      ...(placeholder !== undefined ? { placeholder } : {}),
    });
  }
  return { fields, keys };
}

function parseExecutor(
  raw: unknown,
  path: string,
): PluginHostWorkflowNodeContribution["executor"] {
  if (!isPlainObject(raw)) {
    fail(`${path} must be a plain object.`);
  }
  const rawMethod =
    raw.method === undefined ? "workflow.node.execute" : raw.method;
  if (typeof rawMethod !== "string" || !SAFE_METHOD_RE.test(rawMethod)) {
    fail(`${path}.method must be a safe JSON-RPC method token.`);
  }
  const readInt = (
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
      fail(`${path}.${field} must be an integer between ${min} and ${max}.`);
    }
    return value;
  };
  const timeoutMs = readInt("timeoutMs", 10, 300_000);
  const maxConcurrency = readInt("maxConcurrency", 1, 16);
  const maxPayloadBytes = readInt("maxPayloadBytes", 256, 1_048_576);
  const maxCallsPerRun = readInt("maxCallsPerRun", 1, 1000);
  let cancelMethod: string | undefined;
  if (raw.cancelMethod !== undefined) {
    if (
      typeof raw.cancelMethod !== "string" ||
      !SAFE_METHOD_RE.test(raw.cancelMethod)
    ) {
      fail(`${path}.cancelMethod must be a safe JSON-RPC method token.`);
    }
    cancelMethod = raw.cancelMethod;
  }
  return {
    method: rawMethod,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(maxConcurrency !== undefined ? { maxConcurrency } : {}),
    ...(maxPayloadBytes !== undefined ? { maxPayloadBytes } : {}),
    ...(maxCallsPerRun !== undefined ? { maxCallsPerRun } : {}),
    ...(cancelMethod !== undefined ? { cancelMethod } : {}),
  };
}

function parseUi(
  raw: unknown,
  path: string,
): PluginHostWorkflowNodeContribution["ui"] {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainObject(raw)) {
    fail(`${path} must be a plain object.`);
  }
  if (raw.tier === "declarative") {
    if (raw.readOnly !== undefined && typeof raw.readOnly !== "boolean") {
      fail(`${path}.readOnly must be a boolean.`);
    }
    return {
      tier: "declarative",
      ...(raw.readOnly === true ? { readOnly: true } : {}),
    };
  }
  if (raw.tier !== "sandboxed") {
    fail(`${path}.tier must be declarative or sandboxed.`);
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
    fail(`${path}.entry must be a confined relative POSIX path.`);
  }
  if (typeof raw.sha256 !== "string" || !SHA256_RE.test(raw.sha256)) {
    fail(`${path}.sha256 must be a 64-character hex digest.`);
  }
  const readBound = (
    field: "timeoutMs" | "maxPayloadBytes" | "maxMessagesPerSecond",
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
      fail(`${path}.${field} must be an integer between ${min} and ${max}.`);
    }
    return value;
  };
  const timeoutMs = readBound("timeoutMs", 10, 60_000);
  const maxPayloadBytes = readBound("maxPayloadBytes", 256, 262_144);
  const maxMessagesPerSecond = readBound("maxMessagesPerSecond", 1, 120);
  return {
    tier: "sandboxed",
    entry: raw.entry,
    sha256: raw.sha256,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(maxPayloadBytes !== undefined ? { maxPayloadBytes } : {}),
    ...(maxMessagesPerSecond !== undefined ? { maxMessagesPerSecond } : {}),
  };
}

function parseExportCapabilities(
  raw: unknown,
  path: string,
): readonly PluginHostWorkflowNodeContribution["exportCapabilities"][number][] {
  if (!Array.isArray(raw)) {
    fail(`${path} must be an array.`);
  }
  if (raw.length > 8) {
    fail(`${path} must not exceed 8 entries.`);
  }
  const out: PluginHostWorkflowNodeContribution["exportCapabilities"][number][] =
    [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainObject(item)) {
      fail(`${itemPath} must be a plain object.`);
    }
    if (
      typeof item.format !== "string" ||
      !VALID_EXPORT_FORMATS.has(item.format)
    ) {
      fail(`${itemPath}.format is unsupported.`);
    }
    if (typeof item.kind !== "string" || !VALID_EXPORT_KINDS.has(item.kind)) {
      fail(`${itemPath}.kind is unsupported.`);
    }
    let serializer: string | undefined;
    if (item.serializer !== undefined) {
      if (
        typeof item.serializer !== "string" ||
        !SAFE_METHOD_RE.test(item.serializer)
      ) {
        fail(`${itemPath}.serializer must be a safe identifier.`);
      }
      serializer = item.serializer;
    }
    out.push({
      format:
        item.format as PluginHostWorkflowNodeContribution["exportCapabilities"][number]["format"],
      kind: item.kind as PluginHostWorkflowNodeContribution["exportCapabilities"][number]["kind"],
      ...(serializer !== undefined ? { serializer } : {}),
    });
  }
  return out;
}

/**
 * Parses and validates an optional `contributes.workflowNodes` manifest field
 * without pulling plugin SDK runtime dependencies into `.kvpkg` helpers.
 *
 * @param raw Raw `workflowNodes` field value.
 * @param fieldName Manifest field label (`contributes` or `extensions`).
 * @param context Optional manifest capabilities/network allowlist for escalation checks.
 * @returns Normalized contributions, or `undefined` when omitted.
 * @throws {KvpkgError} With `MANIFEST_INVALID` if malformed or unsafe.
 */
export function parseWorkflowNodesField(
  raw: unknown,
  fieldName: "contributes" | "extensions",
  context?: {
    readonly declaredCapabilities?: readonly string[];
    readonly networkAllow?: readonly string[];
  },
): readonly PluginHostWorkflowNodeContribution[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const path = `${fieldName}.workflowNodes`;
  if (!Array.isArray(raw)) {
    fail(`${path} must be an array.`);
  }
  if (raw.length === 0) {
    fail(`${path} must not be empty when present.`);
  }
  if (raw.length > 128) {
    fail(`${path} must not exceed 128 entries.`);
  }
  if (hasForbiddenKeys(raw)) {
    fail(`${path} contains forbidden prototype key.`);
  }
  const declared = new Set(context?.declaredCapabilities ?? []);
  const out: PluginHostWorkflowNodeContribution[] = [];
  const seenKeys = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainObject(item)) {
      fail(`${itemPath} must be a plain object.`);
    }
    if (typeof item.type !== "string" || !SAFE_TYPE_TOKEN_RE.test(item.type)) {
      fail(`${itemPath}.type must be a safe node type token.`);
    }
    if (isReservedType(item.type)) {
      fail(
        `${itemPath}.type "${item.type}" is reserved for Kveria bundled workflow nodes.`,
      );
    }
    if (
      typeof item.typeVersion !== "number" ||
      !Number.isInteger(item.typeVersion) ||
      item.typeVersion < 1 ||
      item.typeVersion > 100000
    ) {
      fail(`${itemPath}.typeVersion must be a positive integer.`);
    }
    const key = `${item.type}@${item.typeVersion}`;
    if (seenKeys.has(key)) {
      fail(`${itemPath} duplicates node definition "${key}".`);
    }
    seenKeys.add(key);
    const label = requireBoundedString(item.label, `${itemPath}.label`, 128);
    const description =
      item.description === undefined
        ? undefined
        : requireBoundedString(
            item.description,
            `${itemPath}.description`,
            1024,
            {
              allowEmpty: true,
              allowNewlines: true,
            },
          );
    const category =
      item.category === undefined
        ? undefined
        : requireBoundedString(item.category, `${itemPath}.category`, 32);
    const icon =
      item.icon === undefined
        ? undefined
        : requireBoundedString(item.icon, `${itemPath}.icon`, 32);
    const ports = parsePorts(item.ports, `${itemPath}.ports`);
    const { fields: configFields, keys: configKeys } = parseConfigSchema(
      item.configSchema,
      `${itemPath}.configSchema`,
    );
    let defaultConfig: Record<string, PluginHostWorkflowJsonValue> | undefined;
    if (item.defaultConfig !== undefined) {
      if (
        !isPlainObject(item.defaultConfig) ||
        !isSafeJsonValue(item.defaultConfig)
      ) {
        fail(`${itemPath}.defaultConfig must be a safe JSON object.`);
      }
      defaultConfig = {};
      for (const [fieldKey, value] of Object.entries(item.defaultConfig)) {
        if (!configKeys.has(fieldKey)) {
          fail(
            `${itemPath}.defaultConfig key "${fieldKey}" is not declared in configSchema.fields.`,
          );
        }
        defaultConfig[fieldKey] = value as PluginHostWorkflowJsonValue;
      }
    }
    const requiredCapabilities: PluginHostWorkflowNodeContribution["requiredCapabilities"][number][] =
      [];
    if (!Array.isArray(item.requiredCapabilities)) {
      fail(`${itemPath}.requiredCapabilities must be an array.`);
    }
    const seenCaps = new Set<string>();
    for (const rawCap of item.requiredCapabilities) {
      if (typeof rawCap !== "string" || !VALID_CAPABILITIES.has(rawCap)) {
        fail(
          `${itemPath}.requiredCapabilities contains unknown capability "${String(rawCap)}".`,
        );
      }
      if (seenCaps.has(rawCap)) {
        fail(`${itemPath}.requiredCapabilities duplicates "${rawCap}".`);
      }
      seenCaps.add(rawCap);
      if (
        context?.declaredCapabilities !== undefined &&
        !declared.has(rawCap)
      ) {
        fail(
          `${itemPath}.requiredCapabilities "${rawCap}" must be declared in manifest.capabilities.`,
        );
      }
      if (
        rawCap === "network:outbound" &&
        (context?.networkAllow === undefined ||
          context.networkAllow.length === 0)
      ) {
        fail(
          `${itemPath}.requiredCapabilities "network:outbound" requires a non-empty manifest.networkAllow allowlist.`,
        );
      }
      requiredCapabilities.push(
        rawCap as PluginHostWorkflowNodeContribution["requiredCapabilities"][number],
      );
    }
    if (
      item.requiresApproval !== undefined &&
      typeof item.requiresApproval !== "boolean"
    ) {
      fail(`${itemPath}.requiresApproval must be a boolean.`);
    }
    const executor = parseExecutor(item.executor, `${itemPath}.executor`);
    const ui = parseUi(item.ui, `${itemPath}.ui`);
    const exportCapabilities = parseExportCapabilities(
      item.exportCapabilities,
      `${itemPath}.exportCapabilities`,
    );
    let agentTool: PluginHostWorkflowNodeContribution["agentTool"];
    if (item.agentTool !== undefined) {
      if (!isPlainObject(item.agentTool)) {
        fail(`${itemPath}.agentTool must be a plain object.`);
      }
      const agentDescription =
        item.agentTool.description === undefined
          ? undefined
          : requireBoundedString(
              item.agentTool.description,
              `${itemPath}.agentTool.description`,
              1024,
              { allowEmpty: true, allowNewlines: true },
            );
      for (const flag of ["callable", "readOnly"] as const) {
        if (
          item.agentTool[flag] !== undefined &&
          typeof item.agentTool[flag] !== "boolean"
        ) {
          fail(`${itemPath}.agentTool.${flag} must be a boolean.`);
        }
      }
      agentTool = {
        ...(agentDescription !== undefined
          ? { description: agentDescription }
          : {}),
        ...(item.agentTool.callable === true ? { callable: true } : {}),
        ...(item.agentTool.readOnly === true ? { readOnly: true } : {}),
      };
    }
    let triggers: PluginHostWorkflowNodeContribution["triggers"];
    if (item.triggers !== undefined) {
      if (!isPlainObject(item.triggers)) {
        fail(`${itemPath}.triggers must be a plain object.`);
      }
      for (const [triggerKey, triggerValue] of Object.entries(item.triggers)) {
        if (!VALID_TRIGGERS.has(triggerKey)) {
          fail(
            `${itemPath}.triggers.${triggerKey} is not a supported trigger lane.`,
          );
        }
        if (typeof triggerValue !== "boolean") {
          fail(`${itemPath}.triggers.${triggerKey} must be a boolean.`);
        }
      }
      const requiresApproval = item.requiresApproval === true;
      if (item.triggers.schedule === true && !requiresApproval) {
        fail(
          `${itemPath}.triggers.schedule requires requiresApproval: true because scheduled runs execute unattended.`,
        );
      }
      if (item.triggers["file-watch"] === true) {
        if (!requiresApproval) {
          fail(
            `${itemPath}.triggers.file-watch requires requiresApproval: true because file-watch runs execute unattended.`,
          );
        }
        if (
          !requiredCapabilities.some(
            (capability) => capability === "vault:read",
          )
        ) {
          fail(
            `${itemPath}.triggers.file-watch requires requiredCapabilities to include "vault:read".`,
          );
        }
      }
      if (item.triggers.webhook === true) {
        if (!requiresApproval) {
          fail(
            `${itemPath}.triggers.webhook requires requiresApproval: true because webhook runs execute unattended.`,
          );
        }
        if (
          !requiredCapabilities.some(
            (capability) => capability === "network:outbound",
          )
        ) {
          fail(
            `${itemPath}.triggers.webhook requires requiredCapabilities to include "network:outbound".`,
          );
        }
      }
      triggers = {
        ...(item.triggers.manual === true ? { manual: true } : {}),
        ...(item.triggers.agent === true ? { agent: true } : {}),
        ...(item.triggers.mcp === true ? { mcp: true } : {}),
        ...(item.triggers.cli === true ? { cli: true } : {}),
        ...(item.triggers.schedule === true ? { schedule: true } : {}),
        ...(item.triggers["file-watch"] === true ? { "file-watch": true } : {}),
        ...(item.triggers.webhook === true ? { webhook: true } : {}),
      };
    }
    if (
      item.status !== undefined &&
      item.status !== "stable" &&
      item.status !== "preview" &&
      item.status !== "deprecated"
    ) {
      fail(`${itemPath}.status must be stable, preview, or deprecated.`);
    }
    out.push({
      type: item.type,
      typeVersion: item.typeVersion,
      label,
      ...(description !== undefined ? { description } : {}),
      ...(category !== undefined ? { category } : {}),
      ...(icon !== undefined ? { icon } : {}),
      ports,
      configSchema: { fields: configFields },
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
  return out;
}
