import { KvpkgError } from "./errors.ts";
import type {
  PluginHostCapabilityName,
  PluginHostMotionJsonValue,
  PluginHostMotionNodeConfigFieldContribution,
  PluginHostMotionNodeContribution,
  PluginHostMotionNodeExecutorContribution,
  PluginHostMotionNodeExportCapabilityContribution,
  PluginHostMotionNodeRole,
} from "../host/types.ts";

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const SAFE_TYPE_TOKEN_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_KEY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_METHOD_RE = /^[A-Za-z][A-Za-z0-9._:/-]{0,127}$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const DISALLOWED_TEXT_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const RESERVED_TYPES: ReadonlySet<string> = new Set([
  "generator",
  "control",
  "actor",
]);
const RESERVED_PREFIXES: readonly string[] = [
  "core.",
  "kveria.",
  "canvas.",
  "plugin.",
  "motion.",
];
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
const VALID_FIELD_KINDS: ReadonlySet<string> = new Set([
  "string",
  "text",
  "number",
  "integer",
  "boolean",
  "select",
  "json",
]);
const VALID_ROLES: ReadonlySet<string> = new Set([
  "generator",
  "behavior",
  "both",
]);
const VALID_EXPORT_FORMATS: ReadonlySet<string> = new Set([
  "markdown",
  "svg",
  "json",
]);
const VALID_EXPORT_KINDS: ReadonlySet<string> = new Set([
  "semantic",
  "static-frame",
  "snapshot",
]);
const EXECUTOR_LIMITS = {
  timeoutMs: { min: 10, max: 30_000, default: 1_000 },
  maxConcurrency: { min: 1, max: 8, default: 4 },
  maxPayloadBytes: { min: 256, max: 1_048_576, default: 262_144 },
  maxCallsPerSecond: { min: 1, max: 120, default: 30 },
} as const;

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

function isReservedType(type: string): boolean {
  return (
    RESERVED_TYPES.has(type) ||
    RESERVED_PREFIXES.some((prefix) => type.startsWith(prefix))
  );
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

function parseConfigSchema(
  raw: unknown,
  path: string,
): {
  readonly fields: readonly PluginHostMotionNodeConfigFieldContribution[];
  readonly keys: ReadonlySet<string>;
} {
  if (!isPlainObject(raw) || !Array.isArray(raw.fields)) {
    fail(`${path} must be an object with a fields array.`);
  }
  if (raw.fields.length > 64) {
    fail(`${path}.fields must not exceed 64 fields.`);
  }
  const keys = new Set<string>();
  const fields: PluginHostMotionNodeConfigFieldContribution[] = [];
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
            { allowEmpty: true, allowNewlines: true },
          );
    if (item.required !== undefined && typeof item.required !== "boolean") {
      fail(`${itemPath}.required must be a boolean.`);
    }
    if (
      item.defaultValue !== undefined &&
      !isSafeJsonValue(item.defaultValue)
    ) {
      fail(`${itemPath}.defaultValue must be a safe JSON value.`);
    }
    const options: { readonly value: string; readonly label: string }[] = [];
    if (item.options !== undefined) {
      if (!Array.isArray(item.options) || item.options.length > 128) {
        fail(`${itemPath}.options must be an array of at most 128 entries.`);
      }
      for (let optIndex = 0; optIndex < item.options.length; optIndex += 1) {
        const option = item.options[optIndex];
        const optionPath = `${itemPath}.options[${optIndex}]`;
        if (!isPlainObject(option)) {
          fail(`${optionPath} must be a plain object.`);
        }
        const value = requireBoundedString(
          option.value,
          `${optionPath}.value`,
          256,
        );
        const optionLabel = requireBoundedString(
          option.label,
          `${optionPath}.label`,
          128,
        );
        options.push({ value, label: optionLabel });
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
      kind: item.kind as PluginHostMotionNodeConfigFieldContribution["kind"],
      label,
      ...(description !== undefined ? { description } : {}),
      ...(item.required === true ? { required: true } : {}),
      ...(item.defaultValue !== undefined
        ? { defaultValue: item.defaultValue as PluginHostMotionJsonValue }
        : {}),
      ...(options.length > 0 ? { options } : {}),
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
): PluginHostMotionNodeExecutorContribution {
  if (!isPlainObject(raw)) {
    fail(`${path} must be a plain object.`);
  }
  const rawMethod =
    raw.method === undefined ? "motion.node.execute" : raw.method;
  if (typeof rawMethod !== "string" || !SAFE_METHOD_RE.test(rawMethod)) {
    fail(`${path}.method must be a safe JSON-RPC method token.`);
  }
  const readBounded = (
    field:
      "timeoutMs" | "maxConcurrency" | "maxPayloadBytes" | "maxCallsPerSecond",
  ): number => {
    const limits = EXECUTOR_LIMITS[field];
    const value = raw[field];
    if (value === undefined) {
      return limits.default;
    }
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < limits.min ||
      value > limits.max
    ) {
      fail(
        `${path}.${field} must be an integer between ${limits.min} and ${limits.max}.`,
      );
    }
    return value;
  };
  const timeoutMs = readBounded("timeoutMs");
  const maxConcurrency = readBounded("maxConcurrency");
  const maxPayloadBytes = readBounded("maxPayloadBytes");
  const maxCallsPerSecond = readBounded("maxCallsPerSecond");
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
    timeoutMs,
    maxConcurrency,
    maxPayloadBytes,
    maxCallsPerSecond,
    ...(cancelMethod !== undefined ? { cancelMethod } : {}),
  };
}

function parseExportCapabilities(
  raw: unknown,
  path: string,
): readonly PluginHostMotionNodeExportCapabilityContribution[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    fail(`${path} must be an array.`);
  }
  if (raw.length > 8) {
    fail(`${path} must not exceed 8 entries.`);
  }
  const out: PluginHostMotionNodeExportCapabilityContribution[] = [];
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
    let kind: "semantic" | "static-frame" | "snapshot" | undefined;
    if (item.kind !== undefined) {
      if (typeof item.kind !== "string" || !VALID_EXPORT_KINDS.has(item.kind)) {
        fail(`${itemPath}.kind is unsupported.`);
      }
      kind = item.kind as "semantic" | "static-frame" | "snapshot";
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
      format: item.format as "markdown" | "svg" | "json",
      ...(kind !== undefined ? { kind } : {}),
      ...(serializer !== undefined ? { serializer } : {}),
    });
  }
  return out;
}

function parseAgentTool(
  raw: unknown,
  path: string,
): PluginHostMotionNodeContribution["agentTool"] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainObject(raw)) {
    fail(`${path} must be a plain object.`);
  }
  const description =
    raw.description === undefined
      ? undefined
      : requireBoundedString(raw.description, `${path}.description`, 1024, {
          allowEmpty: true,
          allowNewlines: true,
        });
  for (const flag of ["callable", "readOnly"] as const) {
    if (raw[flag] !== undefined && typeof raw[flag] !== "boolean") {
      fail(`${path}.${flag} must be a boolean.`);
    }
  }
  return {
    ...(description !== undefined ? { description } : {}),
    ...(raw.callable === true ? { callable: true } : {}),
    ...(raw.readOnly === true ? { readOnly: true } : {}),
  };
}

/**
 * Parses and validates an optional `contributes.motionNodes` manifest field
 * with parity to `@kveria/plugin-sdk` manifest validation.
 *
 * @param raw Raw `motionNodes` field value.
 * @param fieldName Manifest field label (`contributes` or `extensions`).
 * @param context Optional manifest capabilities/network allowlist for escalation checks.
 * @returns Normalized contributions, or `undefined` when omitted.
 * @throws {KvpkgError} With `MANIFEST_INVALID` if malformed or unsafe.
 */
export function parseMotionNodesField(
  raw: unknown,
  fieldName: "contributes" | "extensions",
  context?: {
    readonly declaredCapabilities?: readonly string[];
    readonly networkAllow?: readonly string[];
  },
): readonly PluginHostMotionNodeContribution[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const path = `${fieldName}.motionNodes`;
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
  const out: PluginHostMotionNodeContribution[] = [];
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
        `${itemPath}.type "${item.type}" is reserved for Kveria bundled motion nodes.`,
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
      fail(`${itemPath} duplicates motion node definition "${key}".`);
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
    const { fields: configFields, keys: configKeys } = parseConfigSchema(
      item.configSchema,
      `${itemPath}.configSchema`,
    );
    let defaultConfig: Record<string, PluginHostMotionJsonValue> | undefined;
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
        defaultConfig[fieldKey] = value as PluginHostMotionJsonValue;
      }
      for (const field of configFields) {
        if (
          field.required === true &&
          !(field.key in defaultConfig) &&
          field.defaultValue === undefined
        ) {
          fail(
            `${itemPath}.configSchema field "${field.key}" is required without a default.`,
          );
        }
      }
    }
    const requiredCapabilities: PluginHostCapabilityName[] = [];
    if (!Array.isArray(item.requiredCapabilities)) {
      fail(`${itemPath}.requiredCapabilities must be an array.`);
    }
    const seenCaps = new Set<string>();
    for (const rawCap of item.requiredCapabilities as readonly unknown[]) {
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
      requiredCapabilities.push(rawCap as PluginHostCapabilityName);
    }
    let role: PluginHostMotionNodeRole = "generator";
    if (item.role !== undefined) {
      if (typeof item.role !== "string" || !VALID_ROLES.has(item.role)) {
        fail(`${itemPath}.role must be generator, behavior, or both.`);
      }
      role = item.role as PluginHostMotionNodeRole;
    }
    const executor = parseExecutor(item.executor, `${itemPath}.executor`);
    const exportCapabilities = parseExportCapabilities(
      item.exportCapabilities,
      `${itemPath}.exportCapabilities`,
    );
    const agentTool = parseAgentTool(item.agentTool, `${itemPath}.agentTool`);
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
      configSchema: { fields: configFields },
      ...(defaultConfig !== undefined ? { defaultConfig } : {}),
      requiredCapabilities,
      role,
      executor,
      ...(exportCapabilities !== undefined ? { exportCapabilities } : {}),
      ...(agentTool !== undefined ? { agentTool } : {}),
      ...(item.status === "stable" ||
      item.status === "preview" ||
      item.status === "deprecated"
        ? { status: item.status }
        : {}),
    });
  }
  return out;
}
