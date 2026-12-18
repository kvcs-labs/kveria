import { WorkflowError } from "./errors.ts";
import {
  isPlainWorkflowRecord,
  workflowJsonEquals,
  workflowUtf8ByteLength,
} from "./json.ts";
import { WORKFLOW_LIMITS } from "./limits.ts";
import type {
  WorkflowJsonValue,
  WorkflowVariable,
  WorkflowVariableValidation,
} from "./types.ts";

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const SECRET_VARIABLE_PATTERN =
  /(?:^|[_-])(?:secret|password|passphrase|credential|api[_-]?key|private[_-]?key|access[_-]?token|auth[_-]?token)(?:$|[_-])/i;

/**
 * Validates that a candidate JSON value is bounded, finite, plain, and free of
 * prototype-pollution keys so runtime inputs cannot smuggle malformed state.
 *
 * Complexity: Time `O(B)` in serialized payload size `B`, Space `O(D)` recursion depth.
 *
 * @param value Candidate JSON value.
 * @param options Optional depth/byte caps and path label.
 * @throws {WorkflowError} On malformed JSON values or bounds overflow.
 */
export function assertSafeWorkflowJsonValue(
  value: unknown,
  options: {
    readonly maxDepth?: number;
    readonly maxBytes?: number;
    readonly path?: string;
  } = {},
): asserts value is WorkflowJsonValue {
  const maxDepth = options.maxDepth ?? WORKFLOW_LIMITS.maxJsonDepth;
  const rootPath = options.path ?? "input";
  const active = new WeakSet<object>();
  const walk = (candidate: unknown, depth: number, path: string): void => {
    if (depth > maxDepth) {
      throw new WorkflowError(
        "LIMIT_EXCEEDED",
        `${path}: exceeds maximum JSON nesting depth ${maxDepth}.`,
      );
    }
    if (
      candidate === null ||
      typeof candidate === "boolean" ||
      typeof candidate === "string"
    ) {
      return;
    }
    if (typeof candidate === "number") {
      if (!Number.isFinite(candidate)) {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          `${path}: must be a finite number.`,
        );
      }
      return;
    }
    if (typeof candidate !== "object") {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        `${path}: must contain only JSON values.`,
      );
    }
    if (active.has(candidate)) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        `${path}: contains a cyclic object reference.`,
      );
    }
    active.add(candidate);
    try {
      if (Array.isArray(candidate)) {
        if (candidate.length > WORKFLOW_LIMITS.maxConfigEntries) {
          throw new WorkflowError(
            "LIMIT_EXCEEDED",
            `${path}: exceeds ${WORKFLOW_LIMITS.maxConfigEntries} entries.`,
          );
        }
        for (let index = 0; index < candidate.length; index += 1) {
          walk(candidate[index], depth + 1, `${path}[${index}]`);
        }
        return;
      }
      if (!isPlainWorkflowRecord(candidate)) {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          `${path}: must be a plain JSON object.`,
        );
      }
      const keys = Object.getOwnPropertyNames(candidate);
      if (keys.length > WORKFLOW_LIMITS.maxConfigEntries) {
        throw new WorkflowError(
          "LIMIT_EXCEEDED",
          `${path}: exceeds ${WORKFLOW_LIMITS.maxConfigEntries} entries.`,
        );
      }
      for (const key of keys) {
        if (FORBIDDEN_KEYS.has(key)) {
          throw new WorkflowError(
            "PROTOTYPE_POLLUTION",
            `${path}: contains forbidden key "${key}".`,
          );
        }
        if (/[\u0000-\u001f\u007f]/.test(key)) {
          throw new WorkflowError(
            "VALIDATION_ERROR",
            `${path}: contains a control character in key.`,
          );
        }
        walk(candidate[key], depth + 1, `${path}.${key}`);
      }
    } finally {
      active.delete(candidate);
    }
  };
  walk(value, 0, rootPath);
  const maxBytes = options.maxBytes ?? WORKFLOW_LIMITS.maxFileBytes;
  const serialized = JSON.stringify(value);
  if (workflowUtf8ByteLength(serialized) > maxBytes) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `${rootPath}: serialized value exceeds ${maxBytes} bytes.`,
    );
  }
}

/**
 * Checks a resolved workflow variable value against its declared type,
 * validation bounds, pattern, and enum restrictions.
 *
 * @param variable Declared variable contract.
 * @param value Candidate JSON value.
 * @returns Error message when invalid, otherwise `null`.
 */
export function validateWorkflowVariableValue(
  variable: WorkflowVariable,
  value: WorkflowJsonValue,
): string | null {
  if (variable.type === "string") {
    if (typeof value !== "string") {
      return `variable "${variable.name}" must be a string.`;
    }
    const validation = variable.validation;
    if (
      validation?.minLength !== undefined &&
      value.length < validation.minLength
    ) {
      return `variable "${variable.name}" must have length >= ${validation.minLength}.`;
    }
    if (
      validation?.maxLength !== undefined &&
      value.length > validation.maxLength
    ) {
      return `variable "${variable.name}" must have length <= ${validation.maxLength}.`;
    }
    if (validation?.pattern !== undefined) {
      const pattern = new RegExp(validation.pattern, "u");
      if (!pattern.test(value)) {
        return `variable "${variable.name}" does not match the required pattern.`;
      }
    }
  } else if (variable.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return `variable "${variable.name}" must be a finite number.`;
    }
    const validation = variable.validation;
    if (validation?.min !== undefined && value < validation.min) {
      return `variable "${variable.name}" must be >= ${validation.min}.`;
    }
    if (validation?.max !== undefined && value > validation.max) {
      return `variable "${variable.name}" must be <= ${validation.max}.`;
    }
  } else if (variable.type === "boolean") {
    if (typeof value !== "boolean") {
      return `variable "${variable.name}" must be a boolean.`;
    }
  } else {
    assertSafeWorkflowJsonValue(value, {
      path: `variable "${variable.name}"`,
    });
  }
  const enumValues = variable.validation?.enumValues;
  if (enumValues !== undefined) {
    const matched = enumValues.some((candidate) =>
      workflowJsonEquals(candidate, value),
    );
    if (!matched) {
      return `variable "${variable.name}" must be one of the declared enum values.`;
    }
  }
  return null;
}

/**
 * Rejects variable names and flags that attempt to model secret storage in
 * `.kvflow` documents, where secret material is forbidden by contract.
 *
 * @param variable Declared variable.
 * @returns Error message when a secret-like variable shape is found.
 */
export function detectWorkflowSecretVariable(
  variable: Pick<WorkflowVariable, "name" | "label"> & {
    readonly [key: string]: unknown;
  },
): string | null {
  if (SECRET_VARIABLE_PATTERN.test(variable.name)) {
    return `variable "${variable.name}" must not declare secrets; use runtime credentials instead.`;
  }
  const rawSecret = variable.secret;
  if (rawSecret !== undefined && rawSecret !== false) {
    return `variable "${variable.name}" must not declare secret storage.`;
  }
  return null;
}

/**
 * Validates a variable validation constraint object for safety and bounds.
 *
 * @param validation Raw validation object.
 * @param path Diagnostic path prefix.
 * @returns Error message when invalid, otherwise `null`.
 */
export function validateVariableValidationObject(
  validation: WorkflowVariableValidation,
  path: string,
): string | null {
  const keys = Object.keys(validation as Record<string, unknown>).filter(
    (key) =>
      ![
        "min",
        "max",
        "minLength",
        "maxLength",
        "enumValues",
        "pattern",
      ].includes(key),
  );
  if (keys.length > 0) {
    return `${path}: unsupported validation field "${keys[0]}".`;
  }
  const numericField = (
    name: "min" | "max" | "minLength" | "maxLength",
    minAllowed: number,
  ): string | null => {
    const value = validation[name];
    if (value === undefined) {
      return null;
    }
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < minAllowed
    ) {
      return `${path}.${name}: must be a finite number >= ${minAllowed}.`;
    }
    if (name === "minLength" || name === "maxLength") {
      if (!Number.isInteger(value) || value > WORKFLOW_LIMITS.maxStringChars) {
        return `${path}.${name}: must be an integer <= ${WORKFLOW_LIMITS.maxStringChars}.`;
      }
    }
    return null;
  };
  for (const field of ["min", "max", "minLength", "maxLength"] as const) {
    const error = numericField(field, 0);
    if (error !== null) {
      return error;
    }
  }
  if (
    validation.min !== undefined &&
    validation.max !== undefined &&
    validation.min > validation.max
  ) {
    return `${path}: min must be <= max.`;
  }
  if (
    validation.minLength !== undefined &&
    validation.maxLength !== undefined &&
    validation.minLength > validation.maxLength
  ) {
    return `${path}: minLength must be <= maxLength.`;
  }
  if (validation.pattern !== undefined) {
    if (
      typeof validation.pattern !== "string" ||
      validation.pattern.length === 0 ||
      validation.pattern.length > 256
    ) {
      return `${path}.pattern: must be a non-empty regex source <= 256 characters.`;
    }
    try {
      void new RegExp(validation.pattern, "u");
    } catch {
      return `${path}.pattern: must compile as a valid Unicode regular expression.`;
    }
  }
  if (validation.enumValues !== undefined) {
    if (!Array.isArray(validation.enumValues)) {
      return `${path}.enumValues: must be an array.`;
    }
    if (validation.enumValues.length > WORKFLOW_LIMITS.maxVariableEnumValues) {
      return `${path}.enumValues: must not exceed ${WORKFLOW_LIMITS.maxVariableEnumValues} entries.`;
    }
    for (let index = 0; index < validation.enumValues.length; index += 1) {
      try {
        assertSafeWorkflowJsonValue(validation.enumValues[index], {
          path: `${path}.enumValues[${index}]`,
        });
      } catch (error: unknown) {
        return error instanceof Error
          ? error.message
          : `${path}.enumValues is invalid.`;
      }
    }
  }
  return null;
}

/**
 * Resolves typed run inputs against declared variables, applying defaults and
 * validation constraints and rejecting unknown inputs.
 *
 * Complexity: Time `O(V + I)` in variable/input entries, Space `O(V + I)`.
 *
 * @param variables Declared typed document variables.
 * @param inputs Raw run input map.
 * @returns Validated variable values keyed by variable name.
 * @throws {WorkflowError} With `VALIDATION_ERROR` on malformed inputs.
 */
export function resolveWorkflowVariables(
  variables: readonly WorkflowVariable[],
  inputs: Readonly<Record<string, unknown>> | undefined = {},
): Readonly<Record<string, WorkflowJsonValue>> {
  const rawInputs = inputs ?? {};
  if (!isPlainWorkflowRecord(rawInputs)) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      "Workflow run inputs must be a plain object.",
    );
  }
  const declared = new Map(
    variables.map((variable) => [variable.name, variable]),
  );
  for (const key of Object.getOwnPropertyNames(rawInputs)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new WorkflowError(
        "PROTOTYPE_POLLUTION",
        `Run inputs contain forbidden key "${key}".`,
      );
    }
    if (!declared.has(key)) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        `Unknown workflow input "${key}".`,
      );
    }
  }
  const resolved: Record<string, WorkflowJsonValue> = {};
  for (const variable of variables) {
    const hasProvided = Object.prototype.hasOwnProperty.call(
      rawInputs,
      variable.name,
    );
    let value: unknown;
    if (hasProvided) {
      value = rawInputs[variable.name];
    } else if (variable.defaultValue !== undefined) {
      value = variable.defaultValue;
    } else if (variable.required === true) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        `Missing required workflow input "${variable.name}".`,
      );
    } else {
      continue;
    }
    try {
      assertSafeWorkflowJsonValue(value, {
        path: `input "${variable.name}"`,
      });
    } catch (error: unknown) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        error instanceof Error
          ? error.message
          : `Invalid workflow input "${variable.name}".`,
        [],
        { cause: error },
      );
    }
    const error = validateWorkflowVariableValue(
      variable,
      value as WorkflowJsonValue,
    );
    if (error !== null) {
      throw new WorkflowError("VALIDATION_ERROR", error);
    }
    resolved[variable.name] = value as WorkflowJsonValue;
  }
  return resolved;
}
