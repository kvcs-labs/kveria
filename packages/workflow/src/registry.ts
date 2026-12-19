import { WorkflowError } from "./errors.ts";
import type {
  WorkflowJsonValue,
  WorkflowNodeCategory,
  WorkflowNodeConfigField,
  WorkflowNodeConfigFieldKind,
  WorkflowNodeConfigOption,
  WorkflowNodeConfigSchema,
  WorkflowNodeTypeRegistration,
  WorkflowNodeTypeRegistry,
  WorkflowPortDefinition,
} from "./types.ts";

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_TOKEN_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const MAX_PORTS_PER_NODE = 32;
const MAX_TYPE_VERSION = 1000;
const JSON_VALUE_TYPES: ReadonlySet<string> = new Set([
  "string",
  "number",
  "boolean",
  "null",
  "array",
  "object",
  "json",
]);

/**
 * Returns whether a candidate value is a safe node/port/data type token.
 *
 * @param value Candidate token string.
 * @returns `true` for valid tokens.
 */
export function isValidWorkflowTypeToken(value: unknown): value is string {
  return typeof value === "string" && SAFE_TOKEN_RE.test(value);
}

/**
 * Validates and clones one port definition.
 *
 * @param raw Candidate port definition.
 * @param path Diagnostic path.
 * @returns Normalized port definition.
 * @throws {WorkflowError} If any port field is malformed.
 */
function normalizePortDefinition(
  raw: unknown,
  path: string,
): WorkflowPortDefinition {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new WorkflowError("INVALID_REGISTRY", `${path}: must be an object.`);
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== "string" || !SAFE_ID_RE.test(record.id)) {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.id: must be a valid port identifier.`,
    );
  }
  if (record.direction !== "input" && record.direction !== "output") {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.direction: must be input or output.`,
    );
  }
  if (!isValidWorkflowTypeToken(record.dataType)) {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.dataType: must be a safe data type token.`,
    );
  }
  if (record.required !== undefined && typeof record.required !== "boolean") {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.required: must be a boolean.`,
    );
  }
  if (record.multiple !== undefined && typeof record.multiple !== "boolean") {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.multiple: must be a boolean.`,
    );
  }
  let label: string | undefined;
  if (record.label !== undefined) {
    if (
      typeof record.label !== "string" ||
      record.label.length > 128 ||
      /[\u0000-\u001f\u007f]/.test(record.label)
    ) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.label: must be a bounded control-free string.`,
      );
    }
    label = record.label;
  }
  return {
    id: record.id,
    direction: record.direction,
    dataType: record.dataType,
    ...(label !== undefined ? { label } : {}),
    ...(record.required === true ? { required: true } : {}),
    ...(record.multiple === true ? { multiple: true } : {}),
  };
}

const CONFIG_FIELD_KINDS: ReadonlySet<WorkflowNodeConfigFieldKind> =
  new Set<WorkflowNodeConfigFieldKind>([
    "string",
    "text",
    "number",
    "integer",
    "boolean",
    "select",
    "json",
    "variable",
  ]);
const NODE_CATEGORIES: ReadonlySet<WorkflowNodeCategory> =
  new Set<WorkflowNodeCategory>([
    "control",
    "ai",
    "data",
    "vault",
    "canvas",
    "integration",
    "export",
    "test",
    "custom",
  ]);
const MAX_CONFIG_FIELDS = 64;
const SAFE_LABEL_RE = /^[^\u0000-\u001f\u007f]{1,256}$/;

function normalizeConfigOption(
  raw: unknown,
  path: string,
): WorkflowNodeConfigOption {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new WorkflowError("INVALID_REGISTRY", `${path}: must be an object.`);
  }
  const record = raw as Record<string, unknown>;
  if (
    typeof record.value !== "string" ||
    record.value.length === 0 ||
    record.value.length > 256 ||
    /[\u0000-\u001f\u007f]/.test(record.value)
  ) {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.value: must be a bounded control-free string.`,
    );
  }
  if (typeof record.label !== "string" || !SAFE_LABEL_RE.test(record.label)) {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.label: must be a bounded control-free string.`,
    );
  }
  let labelZhCn: string | undefined;
  if (record.labelZhCn !== undefined) {
    if (
      typeof record.labelZhCn !== "string" ||
      !SAFE_LABEL_RE.test(record.labelZhCn)
    ) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.labelZhCn: must be a bounded control-free string.`,
      );
    }
    labelZhCn = record.labelZhCn;
  }
  return {
    value: record.value,
    label: record.label,
    ...(labelZhCn !== undefined ? { labelZhCn } : {}),
  };
}

function normalizeConfigField(
  raw: unknown,
  path: string,
): WorkflowNodeConfigField {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new WorkflowError("INVALID_REGISTRY", `${path}: must be an object.`);
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.key !== "string" || !SAFE_ID_RE.test(record.key)) {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.key: must be a valid field identifier.`,
    );
  }
  if (
    typeof record.kind !== "string" ||
    !CONFIG_FIELD_KINDS.has(record.kind as WorkflowNodeConfigFieldKind)
  ) {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.kind: must be a supported config field kind.`,
    );
  }
  if (typeof record.label !== "string" || !SAFE_LABEL_RE.test(record.label)) {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.label: must be a bounded control-free string.`,
    );
  }
  let labelZhCn: string | undefined;
  if (record.labelZhCn !== undefined) {
    if (
      typeof record.labelZhCn !== "string" ||
      !SAFE_LABEL_RE.test(record.labelZhCn)
    ) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.labelZhCn: must be a bounded control-free string.`,
      );
    }
    labelZhCn = record.labelZhCn;
  }
  let description: string | undefined;
  if (record.description !== undefined) {
    if (
      typeof record.description !== "string" ||
      record.description.length > 1024 ||
      /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/.test(record.description)
    ) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.description: must be a bounded control-free string.`,
      );
    }
    description = record.description;
  }
  let descriptionZhCn: string | undefined;
  if (record.descriptionZhCn !== undefined) {
    if (
      typeof record.descriptionZhCn !== "string" ||
      record.descriptionZhCn.length > 1024 ||
      /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/.test(
        record.descriptionZhCn,
      )
    ) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.descriptionZhCn: must be a bounded control-free string.`,
      );
    }
    descriptionZhCn = record.descriptionZhCn;
  }
  if (record.required !== undefined && typeof record.required !== "boolean") {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.required: must be a boolean.`,
    );
  }
  const options: WorkflowNodeConfigOption[] = [];
  if (record.options !== undefined) {
    if (!Array.isArray(record.options) || record.options.length > 128) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.options: must be an array of at most 128 options.`,
      );
    }
    for (let index = 0; index < record.options.length; index += 1) {
      options.push(
        normalizeConfigOption(
          record.options[index],
          `${path}.options[${index}]`,
        ),
      );
    }
  }
  const readOptionalNumber = (
    field: "min" | "max" | "step",
  ): number | undefined => {
    const value = record[field];
    if (value === undefined) {
      return undefined;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.${field}: must be a finite number.`,
      );
    }
    return value;
  };
  let placeholder: string | undefined;
  if (record.placeholder !== undefined) {
    if (
      typeof record.placeholder !== "string" ||
      record.placeholder.length > 256
    ) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.placeholder: must be a bounded string.`,
      );
    }
    placeholder = record.placeholder;
  }
  const min = readOptionalNumber("min");
  const max = readOptionalNumber("max");
  const step = readOptionalNumber("step");
  return {
    key: record.key,
    kind: record.kind as WorkflowNodeConfigFieldKind,
    label: record.label,
    ...(labelZhCn !== undefined ? { labelZhCn } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(descriptionZhCn !== undefined ? { descriptionZhCn } : {}),
    ...(record.required === true ? { required: true } : {}),
    ...(record.defaultValue !== undefined
      ? { defaultValue: record.defaultValue as WorkflowJsonValue }
      : {}),
    ...(options.length > 0 ? { options } : {}),
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
    ...(step !== undefined ? { step } : {}),
    ...(placeholder !== undefined ? { placeholder } : {}),
  };
}

function normalizeConfigSchema(
  raw: unknown,
  path: string,
): WorkflowNodeConfigSchema {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new WorkflowError("INVALID_REGISTRY", `${path}: must be an object.`);
  }
  const record = raw as Record<string, unknown>;
  if (
    !Array.isArray(record.fields) ||
    record.fields.length > MAX_CONFIG_FIELDS
  ) {
    throw new WorkflowError(
      "INVALID_REGISTRY",
      `${path}.fields: must be an array of at most ${MAX_CONFIG_FIELDS} fields.`,
    );
  }
  const fields: WorkflowNodeConfigField[] = [];
  const keys = new Set<string>();
  for (let index = 0; index < record.fields.length; index += 1) {
    const field = normalizeConfigField(
      record.fields[index],
      `${path}.fields[${index}]`,
    );
    if (keys.has(field.key)) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.fields: duplicate field key "${field.key}".`,
      );
    }
    keys.add(field.key);
    fields.push(field);
  }
  return { fields };
}

/**
 * Creates a strict immutable versioned node type registry from registrations.
 *
 * Complexity: Time `O(R * P)` in registrations and ports, Space `O(R * P)`.
 *
 * @param registrations Node type implementations and port contracts.
 * @returns Frozen lookup registry keyed by `(type, typeVersion)`.
 * @throws {WorkflowError} With `INVALID_REGISTRY` on duplicate or malformed entries.
 */
export function createWorkflowNodeTypeRegistry(
  registrations: readonly WorkflowNodeTypeRegistration[],
): WorkflowNodeTypeRegistry {
  const entries = new Map<string, WorkflowNodeTypeRegistration>();
  const types = new Set<string>();
  const normalized: WorkflowNodeTypeRegistration[] = [];

  for (let index = 0; index < registrations.length; index += 1) {
    const raw = registrations[index];
    const path = `registrations[${index}]`;
    if (raw === undefined) {
      continue;
    }
    if (typeof raw.type !== "string" || !SAFE_TOKEN_RE.test(raw.type)) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.type: must be a safe type token.`,
      );
    }
    if (
      typeof raw.typeVersion !== "number" ||
      !Number.isInteger(raw.typeVersion) ||
      raw.typeVersion < 1 ||
      raw.typeVersion > MAX_TYPE_VERSION
    ) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.typeVersion: must be an integer between 1 and ${MAX_TYPE_VERSION}.`,
      );
    }
    if (typeof raw.execute !== "function") {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.execute: must be a function.`,
      );
    }
    if (!Array.isArray(raw.ports)) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.ports: must be an array.`,
      );
    }
    if (raw.ports.length > MAX_PORTS_PER_NODE) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.ports: must not exceed ${MAX_PORTS_PER_NODE} ports.`,
      );
    }
    const ports: WorkflowPortDefinition[] = [];
    const portKeys = new Set<string>();
    for (let portIndex = 0; portIndex < raw.ports.length; portIndex += 1) {
      const port = normalizePortDefinition(
        raw.ports[portIndex],
        `${path}.ports[${portIndex}]`,
      );
      const key = `${port.direction}:${port.id}`;
      if (portKeys.has(key)) {
        throw new WorkflowError(
          "INVALID_REGISTRY",
          `${path}.ports: duplicate ${port.direction} port "${port.id}".`,
        );
      }
      portKeys.add(key);
      ports.push(port);
    }
    if (
      raw.requiredCapabilities !== undefined &&
      (!Array.isArray(raw.requiredCapabilities) ||
        raw.requiredCapabilities.some(
          (capability) => !isValidWorkflowTypeToken(capability),
        ))
    ) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `${path}.requiredCapabilities: must be an array of safe tokens.`,
      );
    }
    const key = `${raw.type}@${raw.typeVersion}`;
    if (entries.has(key)) {
      throw new WorkflowError(
        "INVALID_REGISTRY",
        `Duplicate workflow node type registration "${key}".`,
      );
    }
    let category: WorkflowNodeCategory | undefined;
    if (raw.category !== undefined) {
      if (
        typeof raw.category !== "string" ||
        !NODE_CATEGORIES.has(raw.category as WorkflowNodeCategory)
      ) {
        throw new WorkflowError(
          "INVALID_REGISTRY",
          `${path}.category: must be a supported node category.`,
        );
      }
      category = raw.category as WorkflowNodeCategory;
    }
    let icon: string | undefined;
    if (raw.icon !== undefined) {
      if (
        typeof raw.icon !== "string" ||
        raw.icon.length === 0 ||
        raw.icon.length > 64 ||
        !SAFE_TOKEN_RE.test(raw.icon)
      ) {
        throw new WorkflowError(
          "INVALID_REGISTRY",
          `${path}.icon: must be a safe icon token.`,
        );
      }
      icon = raw.icon;
    }
    const configSchema =
      raw.configSchema !== undefined
        ? normalizeConfigSchema(raw.configSchema, `${path}.configSchema`)
        : undefined;
    const normalizedRegistration: WorkflowNodeTypeRegistration = {
      type: raw.type,
      typeVersion: raw.typeVersion,
      ports,
      execute: raw.execute,
      ...(raw.label !== undefined ? { label: raw.label } : {}),
      ...(raw.description !== undefined
        ? { description: raw.description }
        : {}),
      ...(category !== undefined ? { category } : {}),
      ...(icon !== undefined ? { icon } : {}),
      ...(configSchema !== undefined ? { configSchema } : {}),
      cacheable: raw.cacheable === true,
      sideEffectful: raw.sideEffectful === true,
      isLoop: raw.isLoop === true,
      emitsApproval: raw.emitsApproval === true,
      ...(raw.requiredCapabilities !== undefined
        ? {
            requiredCapabilities: [
              ...(raw.requiredCapabilities as readonly string[]),
            ],
          }
        : {}),
    };
    entries.set(key, normalizedRegistration);
    types.add(raw.type);
    normalized.push(normalizedRegistration);
  }

  const frozenEntries = new Map(entries);
  const frozenList = [...normalized];
  return {
    get(
      type: string,
      typeVersion: number,
    ): WorkflowNodeTypeRegistration | undefined {
      return frozenEntries.get(`${type}@${typeVersion}`);
    },
    hasType(type: string): boolean {
      return types.has(type);
    },
    list(): readonly WorkflowNodeTypeRegistration[] {
      return frozenList;
    },
  };
}

/**
 * Combines two registries while rejecting duplicate `(type, typeVersion)` keys.
 *
 * @param base Base registry (for example built-in primitives).
 * @param extra Additional custom/test node types.
 * @returns Combined strict registry.
 */
export function mergeWorkflowNodeTypeRegistries(
  base: WorkflowNodeTypeRegistry,
  extra: readonly WorkflowNodeTypeRegistration[],
): WorkflowNodeTypeRegistry {
  return createWorkflowNodeTypeRegistry([...base.list(), ...extra]);
}

/**
 * Checks whether a source output port data type can be connected by a data
 * edge to a target input port data type. `any` is a wildcard and `json` accepts
 * any narrower JSON value type, while narrowing `json` into a concrete type is
 * rejected.
 *
 * @param sourceType Output port data type.
 * @param targetType Input port data type.
 * @returns `true` when the typed connection is safe.
 */
export function areWorkflowPortTypesCompatible(
  sourceType: string,
  targetType: string,
): boolean {
  if (sourceType === targetType) {
    return true;
  }
  if (sourceType === "any" || targetType === "any") {
    return true;
  }
  if (sourceType === "control" || targetType === "control") {
    return false;
  }
  if (sourceType === "approval" || targetType === "approval") {
    return false;
  }
  if (targetType === "json") {
    return JSON_VALUE_TYPES.has(sourceType);
  }
  if (sourceType === "json") {
    return targetType === "json";
  }
  return false;
}

/**
 * Looks up a declared port on a registration by direction and port id.
 *
 * @param registration Registry entry.
 * @param portId Port identifier.
 * @param direction Required port direction.
 * @returns Port definition or `undefined` when absent.
 */
export function findWorkflowPort(
  registration: WorkflowNodeTypeRegistration,
  portId: string,
  direction: "input" | "output",
): WorkflowPortDefinition | undefined {
  return registration.ports.find(
    (port) => port.id === portId && port.direction === direction,
  );
}
