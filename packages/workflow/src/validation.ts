import { DEFAULT_WORKFLOW_REGISTRY } from "./default-registry.ts";
import { WorkflowDocumentError, type WorkflowErrorCode } from "./errors.ts";
import {
  KVFLOW_EXTENSION,
  KVFLOW_MIME_TYPE,
  WORKFLOW_FORMAT,
  WORKFLOW_LIMITS,
  WORKFLOW_SCHEMA_VERSION,
  WORKFLOW_ENGINE_VERSION,
} from "./limits.ts";
import { resolveWorkflowRunPolicy } from "./policy.ts";
import {
  areWorkflowPortTypesCompatible,
  findWorkflowPort,
} from "./registry.ts";
import type {
  WorkflowApprovalMode,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowExtensionBag,
  WorkflowGraph,
  WorkflowJsonObject,
  WorkflowJsonValue,
  WorkflowNode,
  WorkflowNodeConfigSchema,
  WorkflowNodeTypeRegistration,
  WorkflowNodeTypeRegistry,
  WorkflowPortDefinition,
  WorkflowPosition,
  WorkflowRunPolicy,
  WorkflowValidationIssue,
  WorkflowValidationOptions,
  WorkflowValidationResult,
  WorkflowVariable,
  WorkflowVariableType,
  WorkflowVariableValidation,
} from "./types.ts";
import {
  detectWorkflowSecretVariable,
  validateVariableValidationObject,
  validateWorkflowVariableValue,
} from "./variables.ts";

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_PORT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const UNSAFE_MARKUP_PATTERNS: readonly RegExp[] = [
  /<\s*\/?\s*(?:script|iframe|object|embed|style|link|meta)\b/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*text\/html/i,
];
const CONTROL_STRICT_RE = /[\u0000-\u001f\u007f]/;
const CONTROL_TEXT_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const DOCUMENT_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "format",
  "schemaVersion",
  "engineVersion",
  "id",
  "name",
  "description",
  "metadata",
  "variables",
  "runPolicy",
  "nodes",
  "edges",
  "extensions",
]);
const GRAPH_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "nodes",
  "edges",
  "extensions",
]);
const NODE_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "type",
  "typeVersion",
  "position",
  "config",
  "disabled",
  "label",
  "timeoutMs",
  "maxAttempts",
  "retryBackoffMs",
  "cache",
  "sideEffectful",
  "extensions",
]);
const EDGE_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "id",
  "source",
  "target",
  "kind",
  "sourcePort",
  "targetPort",
  "label",
  "extensions",
]);
const VARIABLE_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "name",
  "type",
  "required",
  "defaultValue",
  "description",
  "label",
  "validation",
  "extensions",
]);
const POLICY_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "maxDurationMs",
  "maxCostUsd",
  "maxTokens",
  "maxParallelNodes",
  "approvalMode",
  "defaultNodeTimeoutMs",
  "defaultMaxAttempts",
  "defaultRetryBackoffMs",
  "defaultRetryBackoffMultiplier",
  "failFast",
  "cacheEnabled",
  "extensions",
]);
const VALID_VARIABLE_TYPES: ReadonlySet<string> = new Set<WorkflowVariableType>(
  ["string", "number", "boolean", "json"],
);
const VALID_APPROVAL_MODES: ReadonlySet<string> = new Set<WorkflowApprovalMode>(
  ["never", "prompt", "allow"],
);
const TRANSFORM_OPERATIONS: ReadonlySet<string> = new Set([
  "identity",
  "constant",
  "uppercase",
  "lowercase",
  "concat",
  "sum",
  "length",
  "get",
  "json-parse",
  "json-stringify",
]);
const CONDITION_OPERATORS: ReadonlySet<string> = new Set([
  "truthy",
  "falsy",
  "equals",
  "not-equals",
  "exists",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
]);
const JOIN_STRATEGIES: ReadonlySet<string> = new Set([
  "array",
  "first",
  "last",
  "merge-object",
]);
const MERGE_STRATEGIES: ReadonlySet<string> = new Set([
  "shallow-merge",
  "deep-merge",
  "array",
]);
const START_SOURCES: ReadonlySet<string> = new Set([
  "value",
  "subgraphInput",
  "item",
  "index",
  "iteration",
  "accumulator",
]);

interface ValidationContext {
  readonly errors: string[];
  readonly issues: WorkflowValidationIssue[];
  readonly warnings: string[];
  readonly registry: WorkflowNodeTypeRegistry;
  readonly requireRegisteredNodeTypes: boolean;
  totalNodes: number;
  readonly variableNames: Set<string>;
}

interface GraphValidationState {
  readonly depth: number;
}

function formatVersionValue(value: unknown): string {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null
  ) {
    return String(value);
  }
  return typeof value;
}

function addIssue(
  context: ValidationContext,
  path: string,
  code: WorkflowErrorCode,
  message: string,
): void {
  context.errors.push(`${path}: ${message}`);
  context.issues.push({ path, code, message });
}

function isPlainObjectStrict(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function containsUnsafeMarkup(value: string): boolean {
  return UNSAFE_MARKUP_PATTERNS.some((pattern) => pattern.test(value));
}

/**
 * Returns whether a candidate value is a valid workflow document, node, edge,
 * variable, or port identifier.
 *
 * @param value Candidate identifier.
 * @returns `true` when the value matches the bounded safe identifier grammar.
 */
export function isValidWorkflowId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= WORKFLOW_LIMITS.maxIdLength &&
    SAFE_ID_RE.test(value)
  );
}

/**
 * Returns whether a candidate string is a valid port identifier.
 *
 * @param value Candidate port identifier.
 * @returns `true` when the port id is safe and bounded.
 */
export function isValidWorkflowPortId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= WORKFLOW_LIMITS.maxIdLength &&
    SAFE_PORT_ID_RE.test(value)
  );
}

function validateStringField(
  raw: unknown,
  path: string,
  context: ValidationContext,
  code: WorkflowErrorCode,
  options: {
    readonly allowEmpty?: boolean;
    readonly multiline?: boolean;
    readonly maxChars?: number;
    readonly rejectMarkup?: boolean;
  } = {},
): string | null {
  if (typeof raw !== "string") {
    addIssue(context, path, code, "must be a string.");
    return null;
  }
  const maxChars = options.maxChars ?? WORKFLOW_LIMITS.maxLabelChars;
  if (raw.length > maxChars) {
    addIssue(
      context,
      path,
      "LIMIT_EXCEEDED",
      `must not exceed ${maxChars} characters.`,
    );
    return null;
  }
  if (options.allowEmpty !== true && raw.trim().length === 0) {
    addIssue(context, path, code, "must not be empty.");
    return null;
  }
  const controlPattern =
    options.multiline === true ? CONTROL_TEXT_RE : CONTROL_STRICT_RE;
  if (controlPattern.test(raw)) {
    addIssue(
      context,
      path,
      "UNSAFE_CONTENT",
      "must not contain control characters.",
    );
    return null;
  }
  if (options.rejectMarkup === true && containsUnsafeMarkup(raw)) {
    addIssue(
      context,
      path,
      "UNSAFE_CONTENT",
      "must not contain HTML/scripts or javascript: URLs.",
    );
    return null;
  }
  return raw;
}

function validateSafeJsonValue(
  raw: unknown,
  path: string,
  context: ValidationContext,
  depth: number,
  active: WeakSet<object>,
  options: { readonly maxChars?: number; readonly maxEntries?: number } = {},
): WorkflowJsonValue | undefined {
  if (depth > WORKFLOW_LIMITS.maxJsonDepth) {
    addIssue(
      context,
      path,
      "LIMIT_EXCEEDED",
      `exceeds maximum JSON nesting depth ${WORKFLOW_LIMITS.maxJsonDepth}.`,
    );
    return undefined;
  }
  if (raw === null || typeof raw === "boolean") {
    return raw;
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      addIssue(context, path, "VALIDATION_ERROR", "must be a finite number.");
      return undefined;
    }
    return raw;
  }
  if (typeof raw === "string") {
    if (raw.length > (options.maxChars ?? WORKFLOW_LIMITS.maxStringChars)) {
      addIssue(
        context,
        path,
        "LIMIT_EXCEEDED",
        "string exceeds maximum length.",
      );
      return undefined;
    }
    if (CONTROL_TEXT_RE.test(raw)) {
      addIssue(
        context,
        path,
        "UNSAFE_CONTENT",
        "must not contain control characters.",
      );
      return undefined;
    }
    return raw;
  }
  if (typeof raw !== "object") {
    addIssue(
      context,
      path,
      "VALIDATION_ERROR",
      "must contain only finite JSON values.",
    );
    return undefined;
  }
  if (active.has(raw)) {
    addIssue(
      context,
      path,
      "VALIDATION_ERROR",
      "contains a cyclic object reference.",
    );
    return undefined;
  }
  active.add(raw);
  try {
    if (Array.isArray(raw)) {
      const maxEntries = options.maxEntries ?? WORKFLOW_LIMITS.maxConfigEntries;
      if (raw.length > maxEntries) {
        addIssue(
          context,
          path,
          "LIMIT_EXCEEDED",
          `exceeds maximum ${maxEntries} entries.`,
        );
        return undefined;
      }
      const out: WorkflowJsonValue[] = [];
      for (let index = 0; index < raw.length; index += 1) {
        const item = validateSafeJsonValue(
          raw[index],
          `${path}[${index}]`,
          context,
          depth + 1,
          active,
          options,
        );
        if (item !== undefined) {
          out.push(item);
        }
      }
      return out;
    }
    if (!isPlainObjectStrict(raw)) {
      addIssue(
        context,
        path,
        "VALIDATION_ERROR",
        "must be a plain JSON object.",
      );
      return undefined;
    }
    const keys = Object.getOwnPropertyNames(raw);
    const maxEntries = options.maxEntries ?? WORKFLOW_LIMITS.maxConfigEntries;
    if (keys.length > maxEntries) {
      addIssue(
        context,
        path,
        "LIMIT_EXCEEDED",
        `exceeds maximum ${maxEntries} entries.`,
      );
      return undefined;
    }
    const out: Record<string, WorkflowJsonValue> = {};
    for (const key of keys) {
      if (FORBIDDEN_KEYS.has(key)) {
        addIssue(
          context,
          path,
          "PROTOTYPE_POLLUTION",
          `contains forbidden key "${key}".`,
        );
        continue;
      }
      if (CONTROL_STRICT_RE.test(key)) {
        addIssue(
          context,
          path,
          "UNSAFE_CONTENT",
          "contains a control character in an object key.",
        );
        continue;
      }
      const child = validateSafeJsonValue(
        raw[key],
        `${path}.${key}`,
        context,
        depth + 1,
        active,
        options,
      );
      if (child !== undefined) {
        out[key] = child;
      }
    }
    return out;
  } finally {
    active.delete(raw);
  }
}

function cloneUnknownFields(
  raw: Record<string, unknown>,
  knownKeys: ReadonlySet<string>,
  path: string,
  context: ValidationContext,
  active: WeakSet<object> = new WeakSet<object>(),
): Record<string, WorkflowJsonValue> {
  const out: Record<string, WorkflowJsonValue> = {};
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (knownKeys.has(key)) {
      continue;
    }
    if (FORBIDDEN_KEYS.has(key)) {
      addIssue(
        context,
        path,
        "PROTOTYPE_POLLUTION",
        `contains forbidden key "${key}".`,
      );
      continue;
    }
    if (CONTROL_STRICT_RE.test(key)) {
      addIssue(context, path, "UNSAFE_CONTENT", "contains a control key.");
      continue;
    }
    const cloned = validateSafeJsonValue(
      raw[key],
      `${path}.${key}`,
      context,
      0,
      active,
    );
    if (cloned !== undefined) {
      out[key] = cloned;
    }
  }
  return out;
}

function validateExtensionBag(
  raw: unknown,
  path: string,
  context: ValidationContext,
): WorkflowExtensionBag | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainObjectStrict(raw)) {
    addIssue(context, path, "INVALID_CONFIG", "must be a plain object.");
    return undefined;
  }
  const cloned = validateSafeJsonValue(
    raw,
    path,
    context,
    0,
    new WeakSet<object>(),
  );
  if (
    cloned === undefined ||
    Array.isArray(cloned) ||
    cloned === null ||
    typeof cloned !== "object"
  ) {
    return undefined;
  }
  return cloned as WorkflowExtensionBag;
}

function validateMetadata(
  raw: unknown,
  path: string,
  context: ValidationContext,
): WorkflowJsonObject | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainObjectStrict(raw)) {
    addIssue(context, path, "INVALID_CONFIG", "must be a plain object.");
    return undefined;
  }
  const cloned = validateSafeJsonValue(
    raw,
    path,
    context,
    0,
    new WeakSet<object>(),
  );
  if (
    cloned === undefined ||
    Array.isArray(cloned) ||
    cloned === null ||
    typeof cloned !== "object"
  ) {
    return undefined;
  }
  return cloned as WorkflowJsonObject;
}

function validateVariableDeclaration(
  raw: unknown,
  index: number,
  context: ValidationContext,
): WorkflowVariable | null {
  const path = `document.variables[${index}]`;
  if (!isPlainObjectStrict(raw)) {
    addIssue(context, path, "INVALID_VARIABLE", "must be a plain object.");
    return null;
  }
  const name = raw.name;
  if (!isValidWorkflowId(name)) {
    addIssue(
      context,
      `${path}.name`,
      "INVALID_ID",
      "must be a valid variable identifier.",
    );
  }
  const type = raw.type;
  if (typeof type !== "string" || !VALID_VARIABLE_TYPES.has(type)) {
    addIssue(
      context,
      `${path}.type`,
      "INVALID_VARIABLE",
      "must be string, number, boolean, or json.",
    );
  }
  let required: boolean | undefined;
  if (raw.required !== undefined) {
    if (typeof raw.required !== "boolean") {
      addIssue(
        context,
        `${path}.required`,
        "INVALID_VARIABLE",
        "must be a boolean.",
      );
    } else {
      required = raw.required;
    }
  }
  const description =
    raw.description !== undefined
      ? validateStringField(
          raw.description,
          `${path}.description`,
          context,
          "INVALID_VARIABLE",
          {
            allowEmpty: true,
            multiline: true,
            maxChars: WORKFLOW_LIMITS.maxDescriptionChars,
            rejectMarkup: true,
          },
        )
      : undefined;
  const label =
    raw.label !== undefined
      ? validateStringField(
          raw.label,
          `${path}.label`,
          context,
          "INVALID_VARIABLE",
          {
            allowEmpty: true,
            maxChars: WORKFLOW_LIMITS.maxLabelChars,
            rejectMarkup: true,
          },
        )
      : undefined;
  const secretError = detectWorkflowSecretVariable(
    raw as Pick<WorkflowVariable, "name" | "label"> & Record<string, unknown>,
  );
  if (secretError !== null) {
    addIssue(context, `${path}.name`, "UNSAFE_CONTENT", secretError);
  }
  let defaultValue: WorkflowJsonValue | undefined;
  if (raw.defaultValue !== undefined) {
    defaultValue = validateSafeJsonValue(
      raw.defaultValue,
      `${path}.defaultValue`,
      context,
      0,
      new WeakSet<object>(),
    );
  }
  let validation: WorkflowVariableValidation | undefined;
  if (raw.validation !== undefined) {
    if (!isPlainObjectStrict(raw.validation)) {
      addIssue(
        context,
        `${path}.validation`,
        "INVALID_VARIABLE",
        "must be a plain object.",
      );
    } else {
      const rawValidation = raw.validation;
      const knownKeys = new Set([
        "min",
        "max",
        "minLength",
        "maxLength",
        "enumValues",
        "pattern",
      ]);
      for (const key of Object.keys(rawValidation)) {
        if (!knownKeys.has(key)) {
          addIssue(
            context,
            `${path}.validation`,
            "INVALID_VARIABLE",
            `unsupported validation field "${key}".`,
          );
        }
      }
      let enumValues: WorkflowJsonValue[] | undefined;
      if (rawValidation.enumValues !== undefined) {
        if (!Array.isArray(rawValidation.enumValues)) {
          addIssue(
            context,
            `${path}.validation.enumValues`,
            "INVALID_VARIABLE",
            "must be an array.",
          );
        } else {
          enumValues = [];
          if (
            rawValidation.enumValues.length >
            WORKFLOW_LIMITS.maxVariableEnumValues
          ) {
            addIssue(
              context,
              `${path}.validation.enumValues`,
              "LIMIT_EXCEEDED",
              `must not exceed ${WORKFLOW_LIMITS.maxVariableEnumValues} entries.`,
            );
          }
          for (
            let valueIndex = 0;
            valueIndex < rawValidation.enumValues.length;
            valueIndex += 1
          ) {
            const item = validateSafeJsonValue(
              rawValidation.enumValues[valueIndex],
              `${path}.validation.enumValues[${valueIndex}]`,
              context,
              0,
              new WeakSet<object>(),
            );
            if (item !== undefined) {
              enumValues.push(item);
            }
          }
        }
      }
      const candidate: WorkflowVariableValidation = {
        ...(typeof rawValidation.min === "number"
          ? { min: rawValidation.min }
          : {}),
        ...(typeof rawValidation.max === "number"
          ? { max: rawValidation.max }
          : {}),
        ...(typeof rawValidation.minLength === "number"
          ? { minLength: rawValidation.minLength }
          : {}),
        ...(typeof rawValidation.maxLength === "number"
          ? { maxLength: rawValidation.maxLength }
          : {}),
        ...(enumValues !== undefined ? { enumValues } : {}),
        ...(typeof rawValidation.pattern === "string"
          ? { pattern: rawValidation.pattern }
          : {}),
      };
      const constraintError = validateVariableValidationObject(
        candidate,
        `${path}.validation`,
      );
      if (constraintError !== null) {
        addIssue(
          context,
          `${path}.validation`,
          "INVALID_VARIABLE",
          constraintError,
        );
      } else {
        validation = candidate;
      }
      for (const field of ["min", "max", "minLength", "maxLength"] as const) {
        if (
          rawValidation[field] !== undefined &&
          typeof rawValidation[field] !== "number"
        ) {
          addIssue(
            context,
            `${path}.validation.${field}`,
            "INVALID_VARIABLE",
            "must be a finite number.",
          );
        }
      }
      if (
        rawValidation.pattern !== undefined &&
        typeof rawValidation.pattern !== "string"
      ) {
        addIssue(
          context,
          `${path}.validation.pattern`,
          "INVALID_VARIABLE",
          "must be a string.",
        );
      }
    }
  }
  const extensions = validateExtensionBag(
    raw.extensions,
    `${path}.extensions`,
    context,
  );
  const unknown = cloneUnknownFields(raw, VARIABLE_KNOWN_KEYS, path, context);
  const variableCandidate: WorkflowVariable = {
    ...unknown,
    name: typeof name === "string" ? name : "",
    type: typeof type === "string" ? (type as WorkflowVariableType) : "json",
    ...(required !== undefined ? { required } : {}),
    ...(defaultValue !== undefined ? { defaultValue } : {}),
    ...(description !== undefined && description !== null
      ? { description }
      : {}),
    ...(label !== undefined && label !== null ? { label } : {}),
    ...(validation !== undefined ? { validation } : {}),
    ...(extensions !== undefined ? { extensions } : {}),
  };
  if (defaultValue !== undefined) {
    const valueError = validateWorkflowVariableValue(
      variableCandidate,
      defaultValue,
    );
    if (valueError !== null) {
      addIssue(context, `${path}.defaultValue`, "INVALID_VARIABLE", valueError);
    }
  }
  return variableCandidate;
}

function validateRunPolicy(
  raw: unknown,
  context: ValidationContext,
): WorkflowRunPolicy {
  const path = "document.runPolicy";
  if (!isPlainObjectStrict(raw)) {
    addIssue(context, path, "INVALID_RUN_POLICY", "must be a plain object.");
    return {};
  }
  let resolved: ReturnType<typeof resolveWorkflowRunPolicy> | null = null;
  try {
    resolved = resolveWorkflowRunPolicy(raw as WorkflowRunPolicy);
  } catch (error: unknown) {
    addIssue(
      context,
      path,
      "INVALID_RUN_POLICY",
      error instanceof Error ? error.message : "invalid run policy.",
    );
  }
  if (raw.approvalMode !== undefined && resolved !== null) {
    if (
      typeof raw.approvalMode !== "string" ||
      !VALID_APPROVAL_MODES.has(raw.approvalMode)
    ) {
      addIssue(
        context,
        `${path}.approvalMode`,
        "INVALID_RUN_POLICY",
        "must be never, prompt, or allow.",
      );
    }
  }
  const extensions = validateExtensionBag(
    raw.extensions,
    `${path}.extensions`,
    context,
  );
  const unknown = cloneUnknownFields(raw, POLICY_KNOWN_KEYS, path, context);
  const out: Record<string, unknown> = { ...unknown };
  for (const key of [
    "maxDurationMs",
    "maxCostUsd",
    "maxTokens",
    "maxParallelNodes",
    "approvalMode",
    "defaultNodeTimeoutMs",
    "defaultMaxAttempts",
    "defaultRetryBackoffMs",
    "defaultRetryBackoffMultiplier",
    "failFast",
    "cacheEnabled",
  ] as const) {
    if (raw[key] !== undefined) {
      out[key] = raw[key];
    }
  }
  if (extensions !== undefined) {
    out.extensions = extensions;
  }
  return out as WorkflowRunPolicy;
}

function validatePosition(
  raw: unknown,
  path: string,
  context: ValidationContext,
): WorkflowPosition {
  if (!isPlainObjectStrict(raw)) {
    addIssue(context, path, "INVALID_POSITION", "must be a plain object.");
    return { x: 0, y: 0 };
  }
  for (const axis of ["x", "y"] as const) {
    const value = raw[axis];
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      Math.abs(value) > WORKFLOW_LIMITS.maxCoordinate
    ) {
      addIssue(
        context,
        `${path}.${axis}`,
        "INVALID_POSITION",
        `must be a finite coordinate within +/-${WORKFLOW_LIMITS.maxCoordinate}.`,
      );
    }
  }
  const unknown = cloneUnknownFields(raw, new Set(["x", "y"]), path, context);
  return {
    ...unknown,
    x: typeof raw.x === "number" ? raw.x : 0,
    y: typeof raw.y === "number" ? raw.y : 0,
  } as WorkflowPosition;
}

function validateCacheField(
  raw: unknown,
  path: string,
  context: ValidationContext,
):
  | boolean
  | { readonly enabled?: boolean; readonly ttlMs?: number }
  | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw === "boolean") {
    return raw;
  }
  if (!isPlainObjectStrict(raw)) {
    addIssue(
      context,
      path,
      "INVALID_CONFIG",
      "must be a boolean or cache object.",
    );
    return undefined;
  }
  let enabled: boolean | undefined;
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== "boolean") {
      addIssue(
        context,
        `${path}.enabled`,
        "INVALID_CONFIG",
        "must be a boolean.",
      );
    } else {
      enabled = raw.enabled;
    }
  }
  let ttlMs: number | undefined;
  if (raw.ttlMs !== undefined) {
    if (
      typeof raw.ttlMs !== "number" ||
      !Number.isInteger(raw.ttlMs) ||
      raw.ttlMs < 0 ||
      raw.ttlMs > WORKFLOW_LIMITS.maxCacheTtlMs
    ) {
      addIssue(
        context,
        `${path}.ttlMs`,
        "INVALID_CONFIG",
        `must be an integer between 0 and ${WORKFLOW_LIMITS.maxCacheTtlMs}.`,
      );
    } else {
      ttlMs = raw.ttlMs;
    }
  }
  const unknown = cloneUnknownFields(
    raw,
    new Set(["enabled", "ttlMs"]),
    path,
    context,
  );
  return {
    ...unknown,
    ...(enabled !== undefined ? { enabled } : {}),
    ...(ttlMs !== undefined ? { ttlMs } : {}),
  } as { readonly enabled?: boolean; readonly ttlMs?: number };
}

function validateConfigSchemaValues(
  schema: WorkflowNodeConfigSchema,
  config: WorkflowJsonObject,
  path: string,
  context: ValidationContext,
): void {
  for (const field of schema.fields) {
    const value = config[field.key];
    const fieldPath = `${path}.${field.key}`;
    if (value === undefined) {
      if (field.required === true) {
        addIssue(context, fieldPath, "INVALID_CONFIG", "is required.");
      }
      continue;
    }
    switch (field.kind) {
      case "string":
      case "text":
        if (typeof value !== "string") {
          addIssue(context, fieldPath, "INVALID_CONFIG", "must be a string.");
        }
        break;
      case "variable":
        if (typeof value !== "string" || !isValidWorkflowId(value)) {
          addIssue(
            context,
            fieldPath,
            "INVALID_ID",
            "must be a valid variable identifier.",
          );
        } else if (!context.variableNames.has(value)) {
          addIssue(
            context,
            fieldPath,
            "MISSING_REFERENCE",
            `references undeclared variable "${value}".`,
          );
        }
        break;
      case "integer":
      case "number": {
        const integer = field.kind === "integer";
        if (
          typeof value !== "number" ||
          !Number.isFinite(value) ||
          (integer && !Number.isInteger(value)) ||
          (field.min !== undefined && value < field.min) ||
          (field.max !== undefined && value > field.max)
        ) {
          addIssue(
            context,
            fieldPath,
            "INVALID_CONFIG",
            `must be a finite ${integer ? "integer" : "number"} within bounds.`,
          );
        }
        break;
      }
      case "boolean":
        if (typeof value !== "boolean") {
          addIssue(context, fieldPath, "INVALID_CONFIG", "must be a boolean.");
        }
        break;
      case "select": {
        const allowed = (field.options ?? []).map((option) => option.value);
        if (typeof value !== "string" || !allowed.includes(value)) {
          addIssue(
            context,
            fieldPath,
            "INVALID_CONFIG",
            allowed.length > 0
              ? `must be one of: ${allowed.join(", ")}.`
              : "must be a string.",
          );
        }
        break;
      }
      case "json":
        break;
    }
  }
}

function validateRelativeVaultPathField(
  config: WorkflowJsonObject,
  field: string,
  configPath: string,
  context: ValidationContext,
  required: boolean,
): void {
  const value = config[field];
  if (value === undefined) {
    if (required) {
      addIssue(
        context,
        `${configPath}.${field}`,
        "INVALID_CONFIG",
        "is required.",
      );
    }
    return;
  }
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 1024 ||
    value.startsWith("/") ||
    value.includes("\\") ||
    /^[A-Za-z]:/.test(value) ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    value
      .split("/")
      .some(
        (segment) =>
          segment.length === 0 || segment === "." || segment === "..",
      )
  ) {
    addIssue(
      context,
      `${configPath}.${field}`,
      "INVALID_CONFIG",
      "must be a confined Vault-relative path without traversal.",
    );
  }
}

function validateCorePackConfig(
  type: string,
  config: WorkflowJsonObject,
  normalized: Record<string, WorkflowJsonValue>,
  configPath: string,
  context: ValidationContext,
  state: GraphValidationState,
): void {
  switch (type) {
    case "flow.loop":
    case "flow.foreach":
    case "flow.parallel":
    case "flow.subflow":
      validateEmbeddedBody(config, normalized, configPath, context, state);
      break;
    case "flow.fanout": {
      const branches = config.branches;
      if (!Array.isArray(branches) || branches.length === 0) {
        addIssue(
          context,
          `${configPath}.branches`,
          "INVALID_CONFIG",
          "must be a non-empty array of embedded graphs.",
        );
      } else if (branches.length > WORKFLOW_LIMITS.maxFanoutBranches) {
        addIssue(
          context,
          `${configPath}.branches`,
          "LIMIT_EXCEEDED",
          `must not exceed ${WORKFLOW_LIMITS.maxFanoutBranches} branches.`,
        );
      } else {
        const normalizedBranches: WorkflowJsonValue[] = [];
        for (let index = 0; index < branches.length; index += 1) {
          const normalizedGraph = validateGraphObject(
            branches[index],
            `${configPath}.branches[${index}]`,
            context,
            { depth: state.depth + 1 },
          );
          if (normalizedGraph !== null) {
            normalizedBranches.push(
              normalizedGraph as unknown as WorkflowJsonValue,
            );
          }
        }
        normalized.branches = normalizedBranches;
      }
      break;
    }
    case "vault.read_note":
    case "vault.write_note":
      validateRelativeVaultPathField(config, "path", configPath, context, true);
      break;
    case "canvas.add_evidence": {
      validateRelativeVaultPathField(
        config,
        "canvasPath",
        configPath,
        context,
        true,
      );
      const canvasPath = config.canvasPath;
      if (
        typeof canvasPath === "string" &&
        canvasPath.length > 0 &&
        !canvasPath.toLowerCase().endsWith(".kvcanvas")
      ) {
        addIssue(
          context,
          `${configPath}.canvasPath`,
          "INVALID_CONFIG",
          "must reference a .kvcanvas file.",
        );
      }
      validateRelativeVaultPathField(
        config,
        "sourcePath",
        configPath,
        context,
        false,
      );
      break;
    }
    case "canvas.generate_nodes": {
      validateRelativeVaultPathField(
        config,
        "canvasPath",
        configPath,
        context,
        true,
      );
      const canvasPath = config.canvasPath;
      if (
        typeof canvasPath === "string" &&
        canvasPath.length > 0 &&
        !canvasPath.toLowerCase().endsWith(".kvcanvas")
      ) {
        addIssue(
          context,
          `${configPath}.canvasPath`,
          "INVALID_CONFIG",
          "must reference a .kvcanvas file.",
        );
      }
      const sourceNodeId = config.sourceNodeId;
      if (
        sourceNodeId !== undefined &&
        (typeof sourceNodeId !== "string" ||
          !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(sourceNodeId))
      ) {
        addIssue(
          context,
          `${configPath}.sourceNodeId`,
          "INVALID_CONFIG",
          "must be a valid Canvas node identifier.",
        );
      }
      const expectedSha256 = config.expectedSha256;
      if (
        expectedSha256 !== undefined &&
        (typeof expectedSha256 !== "string" ||
          !/^[0-9a-fA-F]{64}$/.test(expectedSha256))
      ) {
        addIssue(
          context,
          `${configPath}.expectedSha256`,
          "INVALID_CONFIG",
          "must be a 64-character hex SHA-256 digest.",
        );
      }
      break;
    }
    case "canvas.render_motion": {
      validateRelativeVaultPathField(
        config,
        "canvasPath",
        configPath,
        context,
        true,
      );
      const canvasPath = config.canvasPath;
      if (
        typeof canvasPath === "string" &&
        canvasPath.length > 0 &&
        !canvasPath.toLowerCase().endsWith(".kvcanvas")
      ) {
        addIssue(
          context,
          `${configPath}.canvasPath`,
          "INVALID_CONFIG",
          "must reference a .kvcanvas file.",
        );
      }
      break;
    }
    case "llm.complete": {
      for (const forbidden of [
        "apiKey",
        "secret",
        "password",
        "accessToken",
        "authToken",
        "secretKey",
      ]) {
        if (config[forbidden] !== undefined) {
          addIssue(
            context,
            `${configPath}.${forbidden}`,
            "UNSAFE_CONTENT",
            "raw secret material is forbidden; use credentialRef instead.",
          );
        }
      }
      const credentialRef = config.credentialRef;
      if (
        credentialRef !== undefined &&
        (typeof credentialRef !== "string" ||
          !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(credentialRef))
      ) {
        addIssue(
          context,
          `${configPath}.credentialRef`,
          "UNSAFE_CONTENT",
          "must be a bounded credential reference token, never raw secret material.",
        );
      }
      break;
    }
    case "mcp.tool":
    case "plugin.tool": {
      const args = config.args;
      if (args !== undefined && !isPlainObjectStrict(args)) {
        addIssue(
          context,
          `${configPath}.args`,
          "INVALID_CONFIG",
          "must be a plain JSON object.",
        );
      }
      break;
    }
    case "data.table": {
      const columns = config.columns;
      if (
        columns !== undefined &&
        (!Array.isArray(columns) ||
          columns.length > 128 ||
          columns.some(
            (column) => typeof column !== "string" || column.length === 0,
          ))
      ) {
        addIssue(
          context,
          `${configPath}.columns`,
          "INVALID_CONFIG",
          "must be an array of column names.",
        );
      }
      break;
    }
  }
}

function validateBuiltinConfig(
  type: string,
  typeVersion: number,
  config: WorkflowJsonObject,
  path: string,
  context: ValidationContext,
  state: GraphValidationState,
): WorkflowJsonObject {
  const normalized: Record<string, WorkflowJsonValue> = { ...config };
  if (typeVersion !== 1) {
    return normalized;
  }
  const configPath = `${path}.config`;
  const requireStringEnum = (
    field: string,
    allowed: ReadonlySet<string>,
    required = false,
  ): void => {
    const value = config[field];
    if (value === undefined) {
      if (required) {
        addIssue(
          context,
          `${configPath}.${field}`,
          "INVALID_CONFIG",
          "is required.",
        );
      }
      return;
    }
    if (typeof value !== "string" || !allowed.has(value)) {
      addIssue(
        context,
        `${configPath}.${field}`,
        "INVALID_CONFIG",
        `must be one of: ${[...allowed].join(", ")}.`,
      );
    }
  };
  const validateIntegerField = (
    field: string,
    min: number,
    max: number,
  ): void => {
    const value = config[field];
    if (value === undefined) {
      return;
    }
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < min ||
      value > max
    ) {
      addIssue(
        context,
        `${configPath}.${field}`,
        "INVALID_CONFIG",
        `must be an integer between ${min} and ${max}.`,
      );
    }
  };

  if (type === "core.start") {
    requireStringEnum("source", START_SOURCES);
    const variableName = config.variable;
    if (variableName !== undefined) {
      if (!isValidWorkflowId(variableName)) {
        addIssue(
          context,
          `${configPath}.variable`,
          "INVALID_ID",
          "must be a valid variable identifier.",
        );
      } else if (!context.variableNames.has(variableName)) {
        addIssue(
          context,
          `${configPath}.variable`,
          "MISSING_REFERENCE",
          `references undeclared variable "${variableName}".`,
        );
      }
    }
  } else if (type === "core.transform") {
    requireStringEnum("operation", TRANSFORM_OPERATIONS);
  } else if (type === "core.condition") {
    requireStringEnum("operator", CONDITION_OPERATORS);
  } else if (type === "core.wait") {
    validateIntegerField("delayMs", 0, WORKFLOW_LIMITS.maxDelayMs);
  } else if (type === "core.approval") {
    requireStringEnum("decision", new Set(["approved", "rejected", "denied"]));
  } else if (type === "core.join") {
    requireStringEnum("strategy", JOIN_STRATEGIES);
  } else if (type === "core.merge") {
    requireStringEnum("strategy", MERGE_STRATEGIES);
  } else if (type === "core.loop") {
    validateIntegerField("maxIterations", 1, WORKFLOW_LIMITS.maxLoopIterations);
    validateEmbeddedBody(config, normalized, configPath, context, state);
  } else if (type === "core.foreach" || type === "core.map") {
    validateIntegerField("concurrency", 1, WORKFLOW_LIMITS.maxParallelNodes);
    validateEmbeddedBody(config, normalized, configPath, context, state);
  } else if (type === "core.subflow") {
    validateEmbeddedBody(config, normalized, configPath, context, state);
  } else if (type === "core.fanout") {
    validateIntegerField("concurrency", 1, WORKFLOW_LIMITS.maxParallelNodes);
    const branches = config.branches;
    if (!Array.isArray(branches) || branches.length === 0) {
      addIssue(
        context,
        `${configPath}.branches`,
        "INVALID_CONFIG",
        "must be a non-empty array of embedded graphs.",
      );
    } else if (branches.length > WORKFLOW_LIMITS.maxFanoutBranches) {
      addIssue(
        context,
        `${configPath}.branches`,
        "LIMIT_EXCEEDED",
        `must not exceed ${WORKFLOW_LIMITS.maxFanoutBranches} branches.`,
      );
    } else {
      const normalizedBranches: WorkflowJsonValue[] = [];
      for (let index = 0; index < branches.length; index += 1) {
        const normalizedGraph = validateGraphObject(
          branches[index],
          `${configPath}.branches[${index}]`,
          context,
          { depth: state.depth + 1 },
        );
        if (normalizedGraph !== null) {
          normalizedBranches.push(
            normalizedGraph as unknown as WorkflowJsonValue,
          );
        }
      }
      normalized.branches = normalizedBranches;
    }
  }
  return normalized;
}

function validateEmbeddedBody(
  config: WorkflowJsonObject,
  normalized: Record<string, WorkflowJsonValue>,
  configPath: string,
  context: ValidationContext,
  state: GraphValidationState,
): void {
  const body = config.body;
  if (body === undefined) {
    addIssue(
      context,
      `${configPath}.body`,
      "INVALID_CONFIG",
      "is required for loop/subflow primitives.",
    );
    return;
  }
  if (state.depth >= WORKFLOW_LIMITS.maxSubflowDepth) {
    addIssue(
      context,
      `${configPath}.body`,
      "LIMIT_EXCEEDED",
      `exceeds maximum nested graph depth ${WORKFLOW_LIMITS.maxSubflowDepth}.`,
    );
    return;
  }
  const normalizedGraph = validateGraphObject(
    body,
    `${configPath}.body`,
    context,
    { depth: state.depth + 1 },
  );
  if (normalizedGraph !== null) {
    normalized.body = normalizedGraph as unknown as WorkflowJsonValue;
  }
}

function validateNode(
  raw: unknown,
  index: number,
  pathPrefix: string,
  context: ValidationContext,
  state: GraphValidationState,
): WorkflowNode | null {
  const path = `${pathPrefix}.nodes[${index}]`;
  if (!isPlainObjectStrict(raw)) {
    addIssue(context, path, "INVALID_DOCUMENT", "must be a plain object.");
    return null;
  }
  const id = raw.id;
  if (!isValidWorkflowId(id)) {
    addIssue(
      context,
      `${path}.id`,
      "INVALID_ID",
      "must be a valid node identifier.",
    );
  }
  const type = raw.type;
  if (
    typeof type !== "string" ||
    !/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(type)
  ) {
    addIssue(
      context,
      `${path}.type`,
      "INVALID_ID",
      "must be a valid node type token.",
    );
  }
  let typeVersion: number | null = null;
  if (
    typeof raw.typeVersion !== "number" ||
    !Number.isInteger(raw.typeVersion) ||
    raw.typeVersion < 1 ||
    raw.typeVersion > 1000
  ) {
    addIssue(
      context,
      `${path}.typeVersion`,
      "INVALID_CONFIG",
      "must be an integer between 1 and 1000.",
    );
  } else {
    typeVersion = raw.typeVersion;
  }
  const position = validatePosition(raw.position, `${path}.position`, context);
  if (!isPlainObjectStrict(raw.config)) {
    addIssue(
      context,
      `${path}.config`,
      "INVALID_CONFIG",
      "must be a plain object.",
    );
  }
  const clonedConfig = validateSafeJsonValue(
    raw.config,
    `${path}.config`,
    context,
    0,
    new WeakSet<object>(),
  );
  const config: WorkflowJsonObject =
    clonedConfig !== undefined &&
    clonedConfig !== null &&
    typeof clonedConfig === "object" &&
    !Array.isArray(clonedConfig)
      ? (clonedConfig as WorkflowJsonObject)
      : {};
  let disabled: boolean | undefined;
  if (raw.disabled !== undefined) {
    if (typeof raw.disabled !== "boolean") {
      addIssue(
        context,
        `${path}.disabled`,
        "INVALID_CONFIG",
        "must be a boolean.",
      );
    } else {
      disabled = raw.disabled;
    }
  }
  const label =
    raw.label !== undefined
      ? validateStringField(
          raw.label,
          `${path}.label`,
          context,
          "INVALID_CONFIG",
          {
            allowEmpty: true,
            maxChars: WORKFLOW_LIMITS.maxLabelChars,
            rejectMarkup: true,
          },
        )
      : undefined;
  const validateOptionalInteger = (
    field: "timeoutMs" | "maxAttempts" | "retryBackoffMs",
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
      addIssue(
        context,
        `${path}.${field}`,
        "INVALID_CONFIG",
        `must be an integer between ${min} and ${max}.`,
      );
      return undefined;
    }
    return value;
  };
  const timeoutMs = validateOptionalInteger(
    "timeoutMs",
    1,
    WORKFLOW_LIMITS.maxNodeTimeoutMs,
  );
  const maxAttempts = validateOptionalInteger(
    "maxAttempts",
    1,
    WORKFLOW_LIMITS.maxAttempts,
  );
  const retryBackoffMs = validateOptionalInteger(
    "retryBackoffMs",
    0,
    WORKFLOW_LIMITS.maxRetryBackoffMs,
  );
  const cache = validateCacheField(raw.cache, `${path}.cache`, context);
  let sideEffectful: boolean | undefined;
  if (raw.sideEffectful !== undefined) {
    if (typeof raw.sideEffectful !== "boolean") {
      addIssue(
        context,
        `${path}.sideEffectful`,
        "INVALID_CONFIG",
        "must be a boolean.",
      );
    } else {
      sideEffectful = raw.sideEffectful;
    }
  }
  const extensions = validateExtensionBag(
    raw.extensions,
    `${path}.extensions`,
    context,
  );
  const unknown = cloneUnknownFields(raw, NODE_KNOWN_KEYS, path, context);

  let registration: WorkflowNodeTypeRegistration | undefined;
  if (typeof type === "string" && typeVersion !== null) {
    registration = context.registry.get(type, typeVersion);
    if (registration === undefined) {
      if (context.requireRegisteredNodeTypes) {
        if (context.registry.hasType(type)) {
          addIssue(
            context,
            `${path}.typeVersion`,
            "UNSUPPORTED_NODE_VERSION",
            `unsupported version ${typeVersion} for node type "${type}".`,
          );
        } else {
          addIssue(
            context,
            `${path}.type`,
            "UNSUPPORTED_NODE",
            `unsupported node type "${type}".`,
          );
        }
      } else if (context.registry.hasType(type)) {
        context.warnings.push(
          `${path}: node type "${type}" version ${typeVersion} is not registered; preserved for forward compatibility.`,
        );
      } else {
        context.warnings.push(
          `${path}: node type "${type}" is not registered; preserved for forward compatibility.`,
        );
      }
    }
  }
  let normalizedConfig = config;
  if (
    typeof type === "string" &&
    typeVersion === 1 &&
    registration !== undefined
  ) {
    normalizedConfig = validateBuiltinConfig(
      type,
      typeVersion,
      config,
      path,
      context,
      state,
    );
    if (registration.configSchema !== undefined) {
      validateConfigSchemaValues(
        registration.configSchema,
        config,
        `${path}.config`,
        context,
      );
    }
    validateCorePackConfig(
      type,
      config,
      normalizedConfig as Record<string, WorkflowJsonValue>,
      `${path}.config`,
      context,
      state,
    );
  }

  context.totalNodes += 1;
  if (context.totalNodes > WORKFLOW_LIMITS.maxNestedNodes) {
    addIssue(
      context,
      path,
      "LIMIT_EXCEEDED",
      `total nested node count exceeds ${WORKFLOW_LIMITS.maxNestedNodes}.`,
    );
  }

  return {
    ...unknown,
    id: typeof id === "string" ? id : "",
    type: typeof type === "string" ? type : "",
    typeVersion: typeVersion ?? 1,
    position,
    config: normalizedConfig,
    ...(disabled !== undefined ? { disabled } : {}),
    ...(label !== undefined && label !== null ? { label } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(maxAttempts !== undefined ? { maxAttempts } : {}),
    ...(retryBackoffMs !== undefined ? { retryBackoffMs } : {}),
    ...(cache !== undefined ? { cache } : {}),
    ...(sideEffectful !== undefined ? { sideEffectful } : {}),
    ...(extensions !== undefined ? { extensions } : {}),
  };
}

function validateEdge(
  raw: unknown,
  index: number,
  pathPrefix: string,
  context: ValidationContext,
): WorkflowEdge | null {
  const path = `${pathPrefix}.edges[${index}]`;
  if (!isPlainObjectStrict(raw)) {
    addIssue(context, path, "INVALID_EDGE", "must be a plain object.");
    return null;
  }
  if (!isValidWorkflowId(raw.id)) {
    addIssue(
      context,
      `${path}.id`,
      "INVALID_ID",
      "must be a valid edge identifier.",
    );
  }
  if (!isValidWorkflowId(raw.source)) {
    addIssue(
      context,
      `${path}.source`,
      "INVALID_ID",
      "must be a valid node id.",
    );
  }
  if (!isValidWorkflowId(raw.target)) {
    addIssue(
      context,
      `${path}.target`,
      "INVALID_ID",
      "must be a valid node id.",
    );
  }
  if (
    raw.kind !== "data" &&
    raw.kind !== "control" &&
    raw.kind !== "approval"
  ) {
    addIssue(
      context,
      `${path}.kind`,
      "INVALID_EDGE",
      "must be data, control, or approval.",
    );
  }
  if (!isValidWorkflowPortId(raw.sourcePort)) {
    addIssue(
      context,
      `${path}.sourcePort`,
      "INVALID_PORT",
      "must be a valid output port id.",
    );
  }
  if (!isValidWorkflowPortId(raw.targetPort)) {
    addIssue(
      context,
      `${path}.targetPort`,
      "INVALID_PORT",
      "must be a valid input port id.",
    );
  }
  const label =
    raw.label !== undefined
      ? validateStringField(
          raw.label,
          `${path}.label`,
          context,
          "INVALID_EDGE",
          {
            allowEmpty: true,
            maxChars: WORKFLOW_LIMITS.maxLabelChars,
            rejectMarkup: true,
          },
        )
      : undefined;
  const extensions = validateExtensionBag(
    raw.extensions,
    `${path}.extensions`,
    context,
  );
  const unknown = cloneUnknownFields(raw, EDGE_KNOWN_KEYS, path, context);
  return {
    ...unknown,
    id: typeof raw.id === "string" ? raw.id : "",
    source: typeof raw.source === "string" ? raw.source : "",
    target: typeof raw.target === "string" ? raw.target : "",
    kind: raw.kind === "control" || raw.kind === "approval" ? raw.kind : "data",
    sourcePort: typeof raw.sourcePort === "string" ? raw.sourcePort : "",
    targetPort: typeof raw.targetPort === "string" ? raw.targetPort : "",
    ...(label !== undefined && label !== null ? { label } : {}),
    ...(extensions !== undefined ? { extensions } : {}),
  };
}

function validateEdgePorts(
  edge: WorkflowEdge,
  path: string,
  sourceNode: WorkflowNode,
  targetNode: WorkflowNode,
  context: ValidationContext,
  incomingCounts: Map<string, number>,
  outgoingCounts: Map<string, number>,
): void {
  const sourceRegistration = context.registry.get(
    sourceNode.type,
    sourceNode.typeVersion,
  );
  const targetRegistration = context.registry.get(
    targetNode.type,
    targetNode.typeVersion,
  );
  let sourcePort: WorkflowPortDefinition | undefined;
  let targetPort: WorkflowPortDefinition | undefined;
  if (sourceRegistration !== undefined) {
    sourcePort = findWorkflowPort(
      sourceRegistration,
      edge.sourcePort,
      "output",
    );
    if (sourcePort === undefined) {
      addIssue(
        context,
        `${path}.sourcePort`,
        "INVALID_PORT",
        `node "${sourceNode.id}" (${sourceNode.type}@${sourceNode.typeVersion}) has no output port "${edge.sourcePort}".`,
      );
    }
  }
  if (targetRegistration !== undefined) {
    targetPort = findWorkflowPort(targetRegistration, edge.targetPort, "input");
    if (targetPort === undefined) {
      addIssue(
        context,
        `${path}.targetPort`,
        "INVALID_PORT",
        `node "${targetNode.id}" (${targetNode.type}@${targetNode.typeVersion}) has no input port "${edge.targetPort}".`,
      );
    }
  }
  if (sourcePort !== undefined && targetPort !== undefined) {
    if (edge.kind === "data") {
      if (
        sourcePort.dataType === "control" ||
        sourcePort.dataType === "approval" ||
        targetPort.dataType === "control" ||
        targetPort.dataType === "approval"
      ) {
        addIssue(
          context,
          path,
          "INVALID_PORT_TYPE",
          "data edges cannot connect control or approval ports.",
        );
      } else if (
        !areWorkflowPortTypesCompatible(
          sourcePort.dataType,
          targetPort.dataType,
        )
      ) {
        addIssue(
          context,
          path,
          "INVALID_PORT_TYPE",
          `incompatible data edge port types "${sourcePort.dataType}" -> "${targetPort.dataType}".`,
        );
      }
    } else if (edge.kind === "approval") {
      if (
        sourcePort.dataType !== "approval" &&
        sourceRegistration?.emitsApproval !== true
      ) {
        addIssue(
          context,
          `${path}.sourcePort`,
          "INVALID_PORT_TYPE",
          "approval edges require an approval-emitting source port.",
        );
      }
      if (targetPort.dataType !== "approval" && targetPort.dataType !== "any") {
        addIssue(
          context,
          `${path}.targetPort`,
          "INVALID_PORT_TYPE",
          "approval edges require an approval or any target input port.",
        );
      }
    }
  } else if (edge.kind === "approval") {
    if (
      sourcePort !== undefined &&
      sourcePort.dataType !== "approval" &&
      sourceRegistration?.emitsApproval !== true
    ) {
      addIssue(
        context,
        `${path}.sourcePort`,
        "INVALID_PORT_TYPE",
        "approval edges require an approval-emitting source port.",
      );
    }
    if (
      targetPort !== undefined &&
      targetPort.dataType !== "approval" &&
      targetPort.dataType !== "any"
    ) {
      addIssue(
        context,
        `${path}.targetPort`,
        "INVALID_PORT_TYPE",
        "approval edges require an approval or any target input port.",
      );
    }
  }
  const incomingKey = `${edge.target}\u0000${edge.targetPort}`;
  const outgoingKey = `${edge.source}\u0000${edge.sourcePort}`;
  const nextIncoming = (incomingCounts.get(incomingKey) ?? 0) + 1;
  incomingCounts.set(incomingKey, nextIncoming);
  const nextOutgoing = (outgoingCounts.get(outgoingKey) ?? 0) + 1;
  outgoingCounts.set(outgoingKey, nextOutgoing);
  if (
    targetRegistration !== undefined &&
    targetPort !== undefined &&
    targetPort.multiple !== true &&
    nextIncoming > 1
  ) {
    addIssue(
      context,
      `${path}.targetPort`,
      "INVALID_PORT",
      `input port "${edge.targetPort}" on node "${edge.target}" accepts only one incoming edge.`,
    );
  }
  if (
    sourceRegistration !== undefined &&
    sourcePort !== undefined &&
    sourcePort.multiple === false &&
    nextOutgoing > 1
  ) {
    addIssue(
      context,
      `${path}.sourcePort`,
      "INVALID_PORT",
      `output port "${edge.sourcePort}" on node "${edge.source}" does not allow multiple outgoing edges.`,
    );
  }
}

function detectWorkflowCycles(
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  pathPrefix: string,
  context: ValidationContext,
): void {
  const nodeIds = nodes.map((node) => node.id);
  const nodeIdSet = new Set(nodeIds);
  const adjacency = new Map<string, string[]>();
  for (const id of nodeIds) {
    adjacency.set(id, []);
  }
  for (const edge of edges) {
    if (!nodeIdSet.has(edge.source) || !nodeIdSet.has(edge.target)) {
      continue;
    }
    adjacency.get(edge.source)?.push(edge.target);
  }
  let nextIndex = 0;
  const indexByNode = new Map<string, number>();
  const lowLinkByNode = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  const strongConnect = (nodeId: string): void => {
    indexByNode.set(nodeId, nextIndex);
    lowLinkByNode.set(nodeId, nextIndex);
    nextIndex += 1;
    stack.push(nodeId);
    onStack.add(nodeId);
    const neighbors = adjacency.get(nodeId) ?? [];
    for (const neighbor of neighbors) {
      if (!indexByNode.has(neighbor)) {
        strongConnect(neighbor);
        lowLinkByNode.set(
          nodeId,
          Math.min(
            lowLinkByNode.get(nodeId) ?? 0,
            lowLinkByNode.get(neighbor) ?? 0,
          ),
        );
      } else if (onStack.has(neighbor)) {
        lowLinkByNode.set(
          nodeId,
          Math.min(
            lowLinkByNode.get(nodeId) ?? 0,
            indexByNode.get(neighbor) ?? 0,
          ),
        );
      }
    }
    if (lowLinkByNode.get(nodeId) === indexByNode.get(nodeId)) {
      const component: string[] = [];
      while (stack.length > 0) {
        const member = stack.pop();
        if (member === undefined) {
          break;
        }
        onStack.delete(member);
        component.push(member);
        if (member === nodeId) {
          break;
        }
      }
      components.push(component);
    }
  };
  for (const nodeId of nodeIds) {
    if (!indexByNode.has(nodeId)) {
      strongConnect(nodeId);
    }
  }
  const nodeById = new Map(nodes.map((node) => [node.id, node] as const));
  for (const component of components) {
    const isCycle =
      component.length > 1 ||
      (component.length === 1 &&
        (adjacency.get(component[0] ?? "") ?? []).includes(component[0] ?? ""));
    if (!isCycle) {
      continue;
    }
    const members = component
      .slice()
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const hasLoopPrimitive = members.some((member) => {
      const node = nodeById.get(member);
      if (node === undefined) {
        return false;
      }
      const registration = context.registry.get(node.type, node.typeVersion);
      return registration?.isLoop === true;
    });
    if (!hasLoopPrimitive) {
      addIssue(
        context,
        pathPrefix,
        "CYCLE_DETECTED",
        `cycle detected (${members.join(" -> ")}); cycles are only allowed through explicit loop nodes.`,
      );
    }
  }
}

function validateGraphContent(
  rawNodes: unknown,
  rawEdges: unknown,
  rawExtensions: unknown,
  pathPrefix: string,
  context: ValidationContext,
  state: GraphValidationState,
): WorkflowGraph {
  const nodes: WorkflowNode[] = [];
  if (!Array.isArray(rawNodes)) {
    addIssue(
      context,
      `${pathPrefix}.nodes`,
      "INVALID_DOCUMENT",
      "must be an array.",
    );
  } else {
    if (rawNodes.length > WORKFLOW_LIMITS.maxNodes) {
      addIssue(
        context,
        `${pathPrefix}.nodes`,
        "LIMIT_EXCEEDED",
        `must not exceed ${WORKFLOW_LIMITS.maxNodes} nodes.`,
      );
    }
    const seen = new Set<string>();
    for (let index = 0; index < rawNodes.length; index += 1) {
      const node = validateNode(
        rawNodes[index],
        index,
        pathPrefix,
        context,
        state,
      );
      if (node === null) {
        continue;
      }
      if (node.id.length > 0 && seen.has(node.id)) {
        addIssue(
          context,
          `${pathPrefix}.nodes[${index}].id`,
          "DUPLICATE_ID",
          `duplicate node id "${node.id}".`,
        );
        continue;
      }
      if (node.id.length > 0) {
        seen.add(node.id);
      }
      nodes.push(node);
    }
  }
  const nodeById = new Map(nodes.map((node) => [node.id, node] as const));
  const edges: WorkflowEdge[] = [];
  if (!Array.isArray(rawEdges)) {
    addIssue(
      context,
      `${pathPrefix}.edges`,
      "INVALID_DOCUMENT",
      "must be an array.",
    );
  } else {
    if (rawEdges.length > WORKFLOW_LIMITS.maxEdges) {
      addIssue(
        context,
        `${pathPrefix}.edges`,
        "LIMIT_EXCEEDED",
        `must not exceed ${WORKFLOW_LIMITS.maxEdges} edges.`,
      );
    }
    const seenIds = new Set<string>();
    const seenTuples = new Set<string>();
    const incomingCounts = new Map<string, number>();
    const outgoingCounts = new Map<string, number>();
    for (let index = 0; index < rawEdges.length; index += 1) {
      const edge = validateEdge(rawEdges[index], index, pathPrefix, context);
      if (edge === null) {
        continue;
      }
      const edgePath = `${pathPrefix}.edges[${index}]`;
      if (edge.id.length > 0 && seenIds.has(edge.id)) {
        addIssue(
          context,
          `${edgePath}.id`,
          "DUPLICATE_ID",
          `duplicate edge id "${edge.id}".`,
        );
        continue;
      }
      if (edge.id.length > 0) {
        seenIds.add(edge.id);
      }
      const sourceNode = nodeById.get(edge.source);
      const targetNode = nodeById.get(edge.target);
      if (sourceNode === undefined) {
        addIssue(
          context,
          `${edgePath}.source`,
          "MISSING_REFERENCE",
          `references missing source node "${edge.source}".`,
        );
      }
      if (targetNode === undefined) {
        addIssue(
          context,
          `${edgePath}.target`,
          "MISSING_REFERENCE",
          `references missing target node "${edge.target}".`,
        );
      }
      if (sourceNode === undefined || targetNode === undefined) {
        continue;
      }
      const tuple = `${edge.kind}\u0000${edge.source}\u0000${edge.sourcePort}\u0000${edge.target}\u0000${edge.targetPort}`;
      if (seenTuples.has(tuple)) {
        addIssue(
          context,
          edgePath,
          "DUPLICATE_EDGE",
          `duplicate edge from "${edge.source}.${edge.sourcePort}" to "${edge.target}.${edge.targetPort}" (${edge.kind}).`,
        );
        continue;
      }
      seenTuples.add(tuple);
      validateEdgePorts(
        edge,
        edgePath,
        sourceNode,
        targetNode,
        context,
        incomingCounts,
        outgoingCounts,
      );
      edges.push(edge);
    }
    for (const node of nodes) {
      const registration = context.registry.get(node.type, node.typeVersion);
      if (registration === undefined) {
        continue;
      }
      for (const port of registration.ports) {
        if (port.direction !== "input" || port.required !== true) {
          continue;
        }
        if (!incomingCounts.has(`${node.id}\u0000${port.id}`)) {
          addIssue(
            context,
            `${pathPrefix}.nodes`,
            "INVALID_PORT",
            `node "${node.id}" (${node.type}@${node.typeVersion}) requires an incoming edge on input port "${port.id}".`,
          );
        }
      }
    }
  }
  detectWorkflowCycles(nodes, edges, pathPrefix, context);
  const extensions = validateExtensionBag(
    rawExtensions,
    `${pathPrefix}.extensions`,
    context,
  );
  return {
    nodes,
    edges,
    ...(extensions !== undefined ? { extensions } : {}),
  };
}

function validateGraphObject(
  raw: unknown,
  path: string,
  context: ValidationContext,
  state: GraphValidationState,
): WorkflowGraph | null {
  if (!isPlainObjectStrict(raw)) {
    addIssue(
      context,
      path,
      "INVALID_DOCUMENT",
      "must be a plain object graph.",
    );
    return null;
  }
  if (state.depth > WORKFLOW_LIMITS.maxSubflowDepth) {
    addIssue(
      context,
      path,
      "LIMIT_EXCEEDED",
      `exceeds maximum nested graph depth ${WORKFLOW_LIMITS.maxSubflowDepth}.`,
    );
    return null;
  }
  const unknown = cloneUnknownFields(raw, GRAPH_KNOWN_KEYS, path, context);
  const graph = validateGraphContent(
    raw.nodes,
    raw.edges,
    raw.extensions,
    path,
    context,
    state,
  );
  return {
    ...unknown,
    nodes: graph.nodes,
    edges: graph.edges,
    ...(graph.extensions !== undefined ? { extensions: graph.extensions } : {}),
  } as WorkflowGraph;
}

/**
 * Strictly validates and clones a `.kvflow` document, preserving unknown
 * fields, extension bags, and unknown node types (unless
 * `requireRegisteredNodeTypes` is enabled).
 *
 * Complexity: Time `O(B + N + E)` over payload bytes `B` and nodes/edges,
 * Space `O(B + N + E)`.
 *
 * @param raw Candidate parsed or in-memory workflow document.
 * @param options Optional registry and strict node type requirements.
 * @returns Validation result with normalized document when valid.
 */
export function validateWorkflowDocument(
  raw: unknown,
  options: WorkflowValidationOptions = {},
): WorkflowValidationResult {
  const context: ValidationContext = {
    errors: [],
    issues: [],
    warnings: [...(options.warnings ?? [])],
    registry: options.registry ?? DEFAULT_WORKFLOW_REGISTRY,
    requireRegisteredNodeTypes: options.requireRegisteredNodeTypes === true,
    totalNodes: 0,
    variableNames: new Set<string>(),
  };
  const migrated = options.migrated === true;
  if (!isPlainObjectStrict(raw)) {
    addIssue(
      context,
      "document",
      "INVALID_DOCUMENT",
      "must be a plain object.",
    );
    return {
      valid: false,
      errors: context.errors,
      issues: context.issues,
      document: null,
      migrated,
      warnings: context.warnings,
    };
  }
  if (raw.format !== WORKFLOW_FORMAT) {
    addIssue(
      context,
      "document.format",
      "INVALID_DOCUMENT",
      `must equal "${WORKFLOW_FORMAT}".`,
    );
  }
  if (raw.schemaVersion !== WORKFLOW_SCHEMA_VERSION) {
    addIssue(
      context,
      "document.schemaVersion",
      "UNSUPPORTED_SCHEMA_VERSION",
      raw.schemaVersion === undefined
        ? `must equal ${WORKFLOW_SCHEMA_VERSION}.`
        : `unsupported schemaVersion "${formatVersionValue(raw.schemaVersion)}".`,
    );
  }
  if (raw.engineVersion !== WORKFLOW_ENGINE_VERSION) {
    addIssue(
      context,
      "document.engineVersion",
      "UNSUPPORTED_ENGINE_VERSION",
      raw.engineVersion === undefined
        ? `must equal ${WORKFLOW_ENGINE_VERSION}.`
        : `unsupported engineVersion "${formatVersionValue(raw.engineVersion)}".`,
    );
  }
  const id = raw.id;
  if (!isValidWorkflowId(id)) {
    addIssue(
      context,
      "document.id",
      "INVALID_ID",
      "must be a valid document id.",
    );
  }
  const name = validateStringField(
    raw.name,
    "document.name",
    context,
    "INVALID_NAME",
    {
      maxChars: WORKFLOW_LIMITS.maxNameChars,
      rejectMarkup: true,
    },
  );
  const description =
    raw.description !== undefined
      ? validateStringField(
          raw.description,
          "document.description",
          context,
          "INVALID_DOCUMENT",
          {
            allowEmpty: true,
            multiline: true,
            maxChars: WORKFLOW_LIMITS.maxDescriptionChars,
            rejectMarkup: true,
          },
        )
      : undefined;
  const metadata = validateMetadata(raw.metadata, "document.metadata", context);

  const variables: WorkflowVariable[] = [];
  if (!Array.isArray(raw.variables)) {
    addIssue(
      context,
      "document.variables",
      "INVALID_DOCUMENT",
      "must be an array.",
    );
  } else {
    if (raw.variables.length > WORKFLOW_LIMITS.maxVariables) {
      addIssue(
        context,
        "document.variables",
        "LIMIT_EXCEEDED",
        `must not exceed ${WORKFLOW_LIMITS.maxVariables} variables.`,
      );
    }
    const seen = new Set<string>();
    for (let index = 0; index < raw.variables.length; index += 1) {
      const variable = validateVariableDeclaration(
        raw.variables[index],
        index,
        context,
      );
      if (variable === null) {
        continue;
      }
      if (variable.name.length > 0 && seen.has(variable.name)) {
        addIssue(
          context,
          `document.variables[${index}].name`,
          "DUPLICATE_ID",
          `duplicate variable name "${variable.name}".`,
        );
        continue;
      }
      if (variable.name.length > 0) {
        seen.add(variable.name);
        context.variableNames.add(variable.name);
      }
      variables.push(variable);
    }
  }

  const runPolicy = validateRunPolicy(raw.runPolicy, context);
  const unknown = cloneUnknownFields(
    raw,
    DOCUMENT_KNOWN_KEYS,
    "document",
    context,
  );
  const graph = validateGraphContent(
    raw.nodes,
    raw.edges,
    raw.extensions,
    "document",
    context,
    { depth: 0 },
  );

  if (context.errors.length > 0) {
    return {
      valid: false,
      errors: context.errors,
      issues: context.issues,
      document: null,
      migrated,
      warnings: context.warnings,
    };
  }
  const document: WorkflowDocument = {
    ...unknown,
    format: WORKFLOW_FORMAT,
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    engineVersion: WORKFLOW_ENGINE_VERSION,
    id: id as string,
    name: name as string,
    ...(description !== undefined && description !== null
      ? { description }
      : {}),
    ...(metadata !== undefined ? { metadata } : {}),
    variables,
    runPolicy,
    nodes: graph.nodes,
    edges: graph.edges,
    ...(graph.extensions !== undefined ? { extensions: graph.extensions } : {}),
  };
  return {
    valid: true,
    errors: [],
    issues: [],
    document,
    migrated,
    warnings: context.warnings,
  };
}

/**
 * Validates a candidate document or throws a {@link WorkflowDocumentError}.
 *
 * @param raw Candidate workflow document.
 * @param options Optional registry and strict validation behavior.
 * @returns Normalized valid document.
 * @throws {WorkflowDocumentError} If validation fails.
 */
export function assertValidWorkflowDocument(
  raw: unknown,
  options: WorkflowValidationOptions = {},
): WorkflowDocument {
  const result = validateWorkflowDocument(raw, options);
  if (!result.valid || result.document === null) {
    const firstIssue = result.issues[0];
    throw new WorkflowDocumentError(
      firstIssue?.code ?? "INVALID_DOCUMENT",
      `Invalid .kvflow document: ${result.errors[0] ?? "validation failed"}`,
      result.errors,
    );
  }
  return result.document;
}

/** Options accepted by {@link createEmptyWorkflowDocument}. */
export interface CreateWorkflowDocumentOptions {
  readonly id?: string;
  readonly name?: string;
  readonly description?: string;
  readonly createdAt?: string;
}

/**
 * Creates a minimal valid `.kvflow` document with default safe run policy and
 * no nodes/edges.
 *
 * @param options Optional id/name/description/timestamp overrides.
 * @returns Valid empty workflow document.
 */
export function createEmptyWorkflowDocument(
  options: CreateWorkflowDocumentOptions = {},
): WorkflowDocument {
  const generatedId =
    typeof globalThis.crypto?.randomUUID === "function"
      ? `workflow-${globalThis.crypto.randomUUID()}`
      : `workflow-${Date.now().toString(36)}`;
  const id =
    options.id !== undefined && isValidWorkflowId(options.id)
      ? options.id
      : generatedId;
  const rawName =
    options.name !== undefined && options.name.trim().length > 0
      ? options.name.trim()
      : "Untitled Workflow";
  const name =
    rawName.length <= WORKFLOW_LIMITS.maxNameChars
      ? rawName
      : rawName.slice(0, WORKFLOW_LIMITS.maxNameChars);
  const document: WorkflowDocument = {
    format: WORKFLOW_FORMAT,
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    engineVersion: WORKFLOW_ENGINE_VERSION,
    id,
    name,
    ...(options.description !== undefined
      ? { description: options.description }
      : {}),
    ...(options.createdAt !== undefined
      ? { metadata: { createdAt: options.createdAt } }
      : {}),
    variables: [],
    runPolicy: {
      maxDurationMs: 300_000,
      maxCostUsd: 10,
      maxTokens: 1_000_000,
      maxParallelNodes: 4,
      approvalMode: "prompt",
      defaultNodeTimeoutMs: 60_000,
      defaultMaxAttempts: 1,
      defaultRetryBackoffMs: 100,
      defaultRetryBackoffMultiplier: 2,
      failFast: true,
      cacheEnabled: true,
    },
    nodes: [],
    edges: [],
    extensions: {},
  };
  return assertValidWorkflowDocument(document);
}

/** Metadata exported for UI/file association convenience. */
export const KVFLOW_FILE_METADATA = {
  extension: KVFLOW_EXTENSION,
  mimeType: KVFLOW_MIME_TYPE,
  format: WORKFLOW_FORMAT,
  schemaVersion: WORKFLOW_SCHEMA_VERSION,
  engineVersion: WORKFLOW_ENGINE_VERSION,
} as const;
