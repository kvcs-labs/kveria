import { ALL_CAPABILITY_NAMES, type CapabilityName } from "./capabilities.ts";

/** Roles a plugin motion node may fulfill (`generator`, `behavior`, or both). */
export const PLUGIN_MOTION_NODE_ROLES = [
  "generator",
  "behavior",
  "both",
] as const;

/** Plugin motion node role. */
export type PluginMotionNodeRole = (typeof PLUGIN_MOTION_NODE_ROLES)[number];

/** Declarative config field kinds shared with the bounded motion inspector. */
export const PLUGIN_MOTION_CONFIG_FIELD_KINDS = [
  "string",
  "text",
  "number",
  "integer",
  "boolean",
  "select",
  "json",
] as const;

/** Plugin motion config field kind. */
export type PluginMotionConfigFieldKind =
  (typeof PLUGIN_MOTION_CONFIG_FIELD_KINDS)[number];

/** Export formats a plugin motion node may declare. */
export const PLUGIN_MOTION_NODE_EXPORT_FORMATS = [
  "markdown",
  "svg",
  "json",
] as const;

/** Plugin motion node export format identifier. */
export type PluginMotionNodeExportFormat =
  (typeof PLUGIN_MOTION_NODE_EXPORT_FORMATS)[number];

/** Export payload kinds accepted for plugin motion node outputs. */
export const PLUGIN_MOTION_NODE_EXPORT_KINDS = [
  "semantic",
  "static-frame",
  "snapshot",
] as const;

/** Plugin motion node export payload kind. */
export type PluginMotionNodeExportKind =
  (typeof PLUGIN_MOTION_NODE_EXPORT_KINDS)[number];

/** JSON-compatible value accepted in plugin motion node configs/defaults. */
export type PluginMotionJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly PluginMotionJsonValue[]
  | { readonly [key: string]: PluginMotionJsonValue };
/** Alias for {@link PluginMotionJsonValue}. */
export type PluginMotionNodeJsonValue = PluginMotionJsonValue;

/** Select option for a motion config field. */
export interface PluginMotionConfigOptionContribution {
  /** Safe option value. */
  readonly value: string;
  /** Bounded display label. */
  readonly label: string;
}

/** Declarative config field contribution for a plugin motion node. */
export interface PluginMotionNodeConfigFieldContribution {
  /** Safe field key. */
  readonly key: string;
  /** Allowlisted field widget/validation kind. */
  readonly kind: PluginMotionConfigFieldKind;
  /** Bounded display label. */
  readonly label: string;
  /** Optional bounded description. */
  readonly description?: string;
  /** Whether the field is required. */
  readonly required?: boolean;
  /** Safe JSON default value. */
  readonly defaultValue?: PluginMotionJsonValue;
  /** Allowed options for `select` fields. */
  readonly options?: readonly PluginMotionConfigOptionContribution[];
  /** Minimum bound for numeric fields. */
  readonly min?: number;
  /** Maximum bound for numeric fields. */
  readonly max?: number;
  /** Optional bounded placeholder. */
  readonly placeholder?: string;
}

/** Alias for {@link PluginMotionNodeConfigFieldContribution}. */
export type PluginMotionConfigFieldContribution =
  PluginMotionNodeConfigFieldContribution;

/** Declarative config schema contribution for a plugin motion node. */
export interface PluginMotionNodeConfigSchemaContribution {
  /** Ordered config fields (at most 64). */
  readonly fields: readonly PluginMotionNodeConfigFieldContribution[];
}

/** Default JSON-RPC method used to execute plugin motion nodes. */
export const PLUGIN_MOTION_NODE_DEFAULT_METHOD = "motion.node.execute";

/** Bounds and defaults applied to plugin motion node executor descriptors. */
export const PLUGIN_MOTION_NODE_EXECUTOR_LIMITS = {
  timeoutMs: { min: 10, max: 30_000, default: 1_000 },
  maxConcurrency: { min: 1, max: 8, default: 4 },
  maxPayloadBytes: { min: 256, max: 1_048_576, default: 262_144 },
  maxCallsPerSecond: { min: 1, max: 120, default: 30 },
} as const;

/** Bounded JSON-RPC executor descriptor for a plugin motion node. */
export interface PluginMotionNodeExecutorContribution {
  /** RPC method name (defaults to `"motion.node.execute"`). */
  readonly method?: string;
  /** Per-call timeout in milliseconds (default 1000, max 30000). */
  readonly timeoutMs?: number;
  /** Maximum concurrent invocations per node (default 4, max 8). */
  readonly maxConcurrency?: number;
  /** Maximum serialized payload bytes (default 262144, max 1048576). */
  readonly maxPayloadBytes?: number;
  /** Maximum invocations per second per node (default 30, max 120). */
  readonly maxCallsPerSecond?: number;
  /** Optional cooperative cancel RPC method name. */
  readonly cancelMethod?: string;
}

/** Declared output export capability contribution. */
export interface PluginMotionNodeExportCapabilityContribution {
  readonly format: PluginMotionNodeExportFormat;
  readonly kind?: PluginMotionNodeExportKind;
  readonly serializer?: string;
}

/** Optional bounded Agent tool metadata for a plugin motion node. */
export interface PluginMotionNodeAgentToolMetadata {
  /** Bounded description surfaced when advertising the node to agents. */
  readonly description?: string;
  /** Whether agents may request this node type in bounded drafts. */
  readonly callable?: boolean;
  /** Whether the node is read-only from a Vault perspective. */
  readonly readOnly?: boolean;
}

/** Complete plugin motion node contribution declared in `contributes.motionNodes`. */
export interface PluginMotionNodeContribution {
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
  /** Declarative config schema. */
  readonly configSchema: PluginMotionNodeConfigSchemaContribution;
  /** Default config values (keys must exist in `configSchema`). */
  readonly defaultConfig?: Readonly<Record<string, PluginMotionJsonValue>>;
  /** Capabilities required and already declared in `manifest.capabilities`. */
  readonly requiredCapabilities: readonly CapabilityName[];
  /** Node role (defaults to `"generator"`). */
  readonly role?: PluginMotionNodeRole;
  /** Validated JSON-RPC executor descriptor. */
  readonly executor: PluginMotionNodeExecutorContribution;
  /** Optional declared output export capabilities. */
  readonly exportCapabilities?: readonly PluginMotionNodeExportCapabilityContribution[];
  /** Optional bounded agent tool metadata. */
  readonly agentTool?: PluginMotionNodeAgentToolMetadata;
  /** Lifecycle status. */
  readonly status?: "stable" | "preview" | "deprecated";
}

/** Validation report returned by {@link validatePluginMotionNodesContribution}. */
export interface PluginMotionNodesValidationReport {
  readonly errors: readonly string[];
  readonly motionNodes?: readonly PluginMotionNodeContribution[];
}

/** Built-in motion node types implemented by Kveria core; plugins may not override them. */
export const RESERVED_MOTION_NODE_TYPES: readonly string[] = [
  "generator",
  "control",
  "actor",
];

/** Reserved motion node type prefixes owned by bundled packs and runtime. */
export const RESERVED_MOTION_NODE_PREFIXES: readonly string[] = [
  "core.",
  "kveria.",
  "canvas.",
  "plugin.",
  "motion.",
];

const SAFE_TYPE_TOKEN_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_KEY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_ICON_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/;
const SAFE_CATEGORY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,31}$/;
const SAFE_METHOD_RE = /^[A-Za-z][A-Za-z0-9._:/-]{0,127}$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const DISALLOWED_TEXT_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const MAX_MOTION_NODES = 128;
const MAX_FIELDS = 64;
const VALID_CAPABILITIES: ReadonlySet<string> = new Set(ALL_CAPABILITY_NAMES);
const VALID_FIELD_KINDS: ReadonlySet<string> = new Set(
  PLUGIN_MOTION_CONFIG_FIELD_KINDS,
);
const VALID_ROLES: ReadonlySet<string> = new Set(PLUGIN_MOTION_NODE_ROLES);
const VALID_EXPORT_FORMATS: ReadonlySet<string> = new Set(
  PLUGIN_MOTION_NODE_EXPORT_FORMATS,
);
const VALID_EXPORT_KINDS: ReadonlySet<string> = new Set(
  PLUGIN_MOTION_NODE_EXPORT_KINDS,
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
  if (RESERVED_MOTION_NODE_TYPES.includes(type)) {
    return true;
  }
  return RESERVED_MOTION_NODE_PREFIXES.some((prefix) =>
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

function validateConfigSchema(
  raw: unknown,
  path: string,
  errors: string[],
): {
  readonly schema: PluginMotionNodeConfigSchemaContribution;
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
  const fields: PluginMotionNodeConfigFieldContribution[] = [];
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
    let defaultValue: PluginMotionJsonValue | undefined;
    if (item.defaultValue !== undefined) {
      if (!isSafeJsonValue(item.defaultValue)) {
        errors.push(`${itemPath}.defaultValue must be a safe JSON value.`);
      } else {
        defaultValue = item.defaultValue as PluginMotionJsonValue;
      }
    }
    const options: PluginMotionConfigOptionContribution[] = [];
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
        kind: item.kind as PluginMotionConfigFieldKind,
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
): PluginMotionNodeExecutorContribution {
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be a plain object.`);
    return {
      method: PLUGIN_MOTION_NODE_DEFAULT_METHOD,
      timeoutMs: PLUGIN_MOTION_NODE_EXECUTOR_LIMITS.timeoutMs.default,
      maxConcurrency: PLUGIN_MOTION_NODE_EXECUTOR_LIMITS.maxConcurrency.default,
      maxPayloadBytes:
        PLUGIN_MOTION_NODE_EXECUTOR_LIMITS.maxPayloadBytes.default,
      maxCallsPerSecond:
        PLUGIN_MOTION_NODE_EXECUTOR_LIMITS.maxCallsPerSecond.default,
    };
  }
  const rawMethod =
    raw.method === undefined ? PLUGIN_MOTION_NODE_DEFAULT_METHOD : raw.method;
  if (typeof rawMethod !== "string" || !SAFE_METHOD_RE.test(rawMethod)) {
    errors.push(`${path}.method must be a safe JSON-RPC method token.`);
  }
  const readBounded = (
    field:
      "timeoutMs" | "maxConcurrency" | "maxPayloadBytes" | "maxCallsPerSecond",
  ): number => {
    const limits = PLUGIN_MOTION_NODE_EXECUTOR_LIMITS[field];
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
      errors.push(
        `${path}.${field} must be an integer between ${limits.min} and ${limits.max}.`,
      );
      return limits.default;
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
      errors.push(`${path}.cancelMethod must be a safe JSON-RPC method token.`);
    } else {
      cancelMethod = raw.cancelMethod;
    }
  }
  return {
    method:
      typeof rawMethod === "string" && SAFE_METHOD_RE.test(rawMethod)
        ? rawMethod
        : PLUGIN_MOTION_NODE_DEFAULT_METHOD,
    timeoutMs,
    maxConcurrency,
    maxPayloadBytes,
    maxCallsPerSecond,
    ...(cancelMethod !== undefined ? { cancelMethod } : {}),
  };
}

function validateExportCapabilities(
  raw: unknown,
  path: string,
  errors: string[],
): readonly PluginMotionNodeExportCapabilityContribution[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    errors.push(`${path} must be an array.`);
    return undefined;
  }
  if (raw.length > 8) {
    errors.push(`${path} must not exceed 8 entries.`);
  }
  const out: PluginMotionNodeExportCapabilityContribution[] = [];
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
    let kind: PluginMotionNodeExportKind | undefined;
    if (item.kind !== undefined) {
      if (typeof item.kind !== "string" || !VALID_EXPORT_KINDS.has(item.kind)) {
        errors.push(`${itemPath}.kind is unsupported.`);
        continue;
      }
      kind = item.kind as PluginMotionNodeExportKind;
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
      format: item.format as PluginMotionNodeExportFormat,
      ...(kind !== undefined ? { kind } : {}),
      ...(serializer !== undefined ? { serializer } : {}),
    });
  }
  return out;
}

function validateAgentToolMetadata(
  raw: unknown,
  path: string,
  errors: string[],
): PluginMotionNodeAgentToolMetadata | undefined {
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

/**
 * Validates and normalizes `contributes.motionNodes` from a plugin manifest,
 * enforcing reserved-type protection, declared capability alignment, safe JSON
 * defaults, bounded executor limits, roles, export/agent metadata, and status.
 *
 * Time Complexity: O(N * F) over contributed motion nodes and config fields.
 * Space Complexity: O(N * F) for normalized contributions.
 *
 * @param raw Raw `motionNodes` field value.
 * @param fieldName Manifest field label (`contributes` or `extensions`).
 * @param declaredCapabilities Declared manifest capability names.
 * @param options Optional manifest network allowlist used to validate outbound nodes.
 * @returns Validation errors and normalized contributions when valid.
 */
export function validatePluginMotionNodesContribution(
  raw: unknown,
  fieldName: "contributes" | "extensions",
  declaredCapabilities: ReadonlySet<string>,
  options: { readonly networkAllow?: readonly string[] } = {},
): PluginMotionNodesValidationReport {
  const errors: string[] = [];
  const path = `${fieldName}.motionNodes`;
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
  if (raw.length > MAX_MOTION_NODES) {
    errors.push(`${path} must not exceed ${MAX_MOTION_NODES} entries.`);
  }
  if (hasForbiddenKeys(raw)) {
    errors.push(`${path} contains forbidden prototype key.`);
    return { errors };
  }
  const normalized: PluginMotionNodeContribution[] = [];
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
        `${itemPath}.type "${type}" is reserved for Kveria bundled motion nodes.`,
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
        errors.push(`${itemPath} duplicates motion node definition "${key}".`);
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
    const { schema: configSchema, keys: configKeys } = validateConfigSchema(
      item.configSchema,
      `${itemPath}.configSchema`,
      errors,
    );
    let defaultConfig: Record<string, PluginMotionJsonValue> | undefined;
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
          defaultConfig[key] = value as PluginMotionJsonValue;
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
    let role: PluginMotionNodeRole = "generator";
    if (item.role !== undefined) {
      if (typeof item.role !== "string" || !VALID_ROLES.has(item.role)) {
        errors.push(`${itemPath}.role must be generator, behavior, or both.`);
      } else {
        role = item.role as PluginMotionNodeRole;
      }
    }
    const executor = validateExecutor(
      item.executor,
      `${itemPath}.executor`,
      errors,
    );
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
        configSchema,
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
  }
  return {
    errors,
    ...(errors.length === 0 ? { motionNodes: normalized } : {}),
  };
}
