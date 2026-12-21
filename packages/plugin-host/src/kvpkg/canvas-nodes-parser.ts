import { KvpkgError } from "./errors.ts";
import type {
  PluginHostCanvasNodeContribution,
  PluginHostCanvasNodePortContribution,
  PluginHostCanvasSandboxedRendererContribution,
} from "../host/types.ts";

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const SAFE_NODE_TYPE_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_KEY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_SERIALIZER_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const DISALLOWED_CONTROL_CHARS_RE =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const RESERVED_NODE_TYPES: ReadonlySet<string> = new Set([
  "note",
  "vault-note",
  "file",
  "image",
  "visual-reference",
  "evidence",
  "group",
  "generator",
  "control",
]);
const VALID_CONFIG_FIELD_TYPES: ReadonlySet<string> = new Set([
  "text",
  "textarea",
  "markdown",
  "number",
  "integer",
  "boolean",
  "select",
  "color",
]);
const VALID_DECLARATIVE_VIEWS: ReadonlySet<string> = new Set([
  "form",
  "table",
  "markdown",
  "image",
  "key-value",
  "controls",
]);
const VALID_EXPORT_FORMATS: ReadonlySet<string> = new Set([
  "markdown",
  "mermaid",
  "svg",
  "png",
  "html",
  "pdf",
  "json",
  "video",
  "excalidraw",
  "drawio",
]);
const VALID_EXPORT_KINDS: ReadonlySet<string> = new Set([
  "semantic",
  "static-frame",
  "snapshot",
  "stream",
]);
const VALID_SANDBOX_CAPABILITIES: ReadonlySet<string> = new Set([
  "node.read",
  "node.write",
  "vault.read",
  "vault.write",
  "media.read",
  "approval.request",
  "export.request",
  "action.dispatch",
]);
const VALID_STATUS: ReadonlySet<string> = new Set([
  "stable",
  "preview",
  "deprecated",
]);
const COLOR_RE =
  /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|token:[a-z0-9_.-]+|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new KvpkgError("MANIFEST_INVALID", message);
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
    return value.length <= 100000 && !DISALLOWED_CONTROL_CHARS_RE.test(value);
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
  fieldLabel: string,
  maxChars: number,
  options: { allowEmpty?: boolean; allowNewlines?: boolean } = {},
): string {
  if (
    typeof value !== "string" ||
    value.length > maxChars ||
    (options.allowEmpty !== true && value.trim().length === 0) ||
    (options.allowNewlines !== true && CONTROL_CHARS_RE.test(value))
  ) {
    fail(`${fieldLabel} must be a bounded string.`);
  }
  return value;
}

function parseI18n(
  raw: unknown,
  fieldLabel: string,
): { readonly "zh-CN"?: string } | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainObject(raw)) {
    fail(`${fieldLabel} must be an object.`);
  }
  for (const key of Object.keys(raw)) {
    if (key !== "zh-CN") {
      fail(`${fieldLabel} contains unsupported locale "${key}".`);
    }
  }
  if (raw["zh-CN"] === undefined) {
    return undefined;
  }
  return {
    "zh-CN": requireBoundedString(raw["zh-CN"], `${fieldLabel}.zh-CN`, 512),
  };
}

function parsePorts(
  raw: unknown,
  fieldLabel: string,
  portIds: Set<string>,
): readonly PluginHostCanvasNodePortContribution[] {
  if (!Array.isArray(raw)) {
    fail(`${fieldLabel} must be an array.`);
  }
  if (raw.length > 32) {
    fail(`${fieldLabel} must not exceed 32 ports.`);
  }
  const out: PluginHostCanvasNodePortContribution[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const path = `${fieldLabel}[${index}]`;
    if (!isPlainObject(item)) {
      fail(`${path} must be an object.`);
    }
    if (typeof item.id !== "string" || !SAFE_ID_RE.test(item.id)) {
      fail(`${path}.id must be a safe port id.`);
    }
    if (portIds.has(item.id)) {
      fail(`${path}.id duplicates port id "${item.id}".`);
    }
    portIds.add(item.id);
    if (typeof item.dataType !== "string" || !SAFE_KEY_RE.test(item.dataType)) {
      fail(`${path}.dataType must be a safe type token.`);
    }
    if (item.label !== undefined) {
      requireBoundedString(item.label, `${path}.label`, 128);
    }
    const labelI18n = parseI18n(item.labelI18n, `${path}.labelI18n`);
    for (const flag of ["multiple", "required"] as const) {
      if (item[flag] !== undefined && typeof item[flag] !== "boolean") {
        fail(`${path}.${flag} must be a boolean.`);
      }
    }
    if (item.description !== undefined) {
      requireBoundedString(item.description, `${path}.description`, 1024, {
        allowEmpty: true,
        allowNewlines: true,
      });
    }
    out.push({
      id: item.id,
      dataType: item.dataType,
      ...(typeof item.label === "string" ? { label: item.label } : {}),
      ...(labelI18n !== undefined ? { labelI18n } : {}),
      ...(typeof item.multiple === "boolean"
        ? { multiple: item.multiple }
        : {}),
      ...(typeof item.required === "boolean"
        ? { required: item.required }
        : {}),
      ...(typeof item.description === "string"
        ? { description: item.description }
        : {}),
    });
  }
  return out;
}

function parseConfigSchema(
  raw: unknown,
  fieldLabel: string,
): {
  readonly schema: PluginHostCanvasNodeContribution["configSchema"];
  readonly keys: ReadonlySet<string>;
} {
  if (!isPlainObject(raw)) {
    fail(`${fieldLabel} must be an object.`);
  }
  for (const key of Object.keys(raw)) {
    if (key !== "fields") {
      fail(`${fieldLabel} contains unknown key "${key}".`);
    }
  }
  if (!Array.isArray(raw.fields)) {
    fail(`${fieldLabel}.fields must be an array.`);
  }
  if (raw.fields.length > 64) {
    fail(`${fieldLabel}.fields must not exceed 64 fields.`);
  }
  const keys = new Set<string>();
  const fields: Array<Record<string, unknown>> = [];
  for (let index = 0; index < raw.fields.length; index += 1) {
    const item = raw.fields[index];
    const path = `${fieldLabel}.fields[${index}]`;
    if (!isPlainObject(item)) {
      fail(`${path} must be an object.`);
    }
    if (typeof item.key !== "string" || !SAFE_KEY_RE.test(item.key)) {
      fail(`${path}.key must be a safe field key.`);
    }
    if (keys.has(item.key)) {
      fail(`${path}.key duplicates "${item.key}".`);
    }
    keys.add(item.key);
    if (
      typeof item.type !== "string" ||
      !VALID_CONFIG_FIELD_TYPES.has(item.type)
    ) {
      fail(`${path}.type is not a supported config field type.`);
    }
    requireBoundedString(item.label, `${path}.label`, 128);
    const labelI18n = parseI18n(item.labelI18n, `${path}.labelI18n`);
    if (item.description !== undefined) {
      requireBoundedString(item.description, `${path}.description`, 1024, {
        allowEmpty: true,
        allowNewlines: true,
      });
    }
    if (item.placeholder !== undefined) {
      requireBoundedString(item.placeholder, `${path}.placeholder`, 128);
    }
    for (const flag of ["required", "readOnly"] as const) {
      if (item[flag] !== undefined && typeof item[flag] !== "boolean") {
        fail(`${path}.${flag} must be a boolean.`);
      }
    }
    for (const bound of ["min", "max"] as const) {
      const value = item[bound];
      if (
        value !== undefined &&
        (typeof value !== "number" || !Number.isFinite(value))
      ) {
        fail(`${path}.${bound} must be a finite number.`);
      }
    }
    if (
      typeof item.min === "number" &&
      typeof item.max === "number" &&
      item.min > item.max
    ) {
      fail(`${path}.min must not exceed max.`);
    }
    if (item.maxLength !== undefined) {
      if (
        typeof item.maxLength !== "number" ||
        !Number.isInteger(item.maxLength) ||
        item.maxLength < 1 ||
        item.maxLength > 100000
      ) {
        fail(`${path}.maxLength must be a positive bounded integer.`);
      }
    }
    let options: Array<Record<string, unknown>> | undefined;
    if (item.options !== undefined) {
      if (item.type !== "select") {
        fail(`${path}.options is only valid for select fields.`);
      }
      if (!Array.isArray(item.options) || item.options.length === 0) {
        fail(`${path}.options must be a non-empty array.`);
      }
      options = [];
      const seenValues = new Set<string>();
      for (
        let optionIndex = 0;
        optionIndex < item.options.length;
        optionIndex += 1
      ) {
        const option = item.options[optionIndex];
        const optionPath = `${path}.options[${optionIndex}]`;
        if (!isPlainObject(option)) {
          fail(`${optionPath} must be an object.`);
        }
        const value = requireBoundedString(
          option.value,
          `${optionPath}.value`,
          128,
        );
        if (seenValues.has(value)) {
          fail(`${optionPath}.value duplicates "${value}".`);
        }
        seenValues.add(value);
        const label = requireBoundedString(
          option.label,
          `${optionPath}.label`,
          128,
        );
        const optionLabelI18n = parseI18n(
          option.labelI18n,
          `${optionPath}.labelI18n`,
        );
        options.push({
          value,
          label,
          ...(optionLabelI18n !== undefined
            ? { labelI18n: optionLabelI18n }
            : {}),
        });
      }
    } else if (item.type === "select") {
      fail(`${path}.options is required for select fields.`);
    }
    if (
      item.defaultValue !== undefined &&
      !isSafeJsonValue(item.defaultValue)
    ) {
      fail(`${path}.defaultValue must be safe JSON.`);
    }
    fields.push({
      key: item.key,
      type: item.type,
      label: item.label,
      ...(labelI18n !== undefined ? { labelI18n } : {}),
      ...(typeof item.description === "string"
        ? { description: item.description }
        : {}),
      ...(typeof item.required === "boolean"
        ? { required: item.required }
        : {}),
      ...(typeof item.readOnly === "boolean"
        ? { readOnly: item.readOnly }
        : {}),
      ...(typeof item.placeholder === "string"
        ? { placeholder: item.placeholder }
        : {}),
      ...(options !== undefined ? { options } : {}),
      ...(typeof item.min === "number" ? { min: item.min } : {}),
      ...(typeof item.max === "number" ? { max: item.max } : {}),
      ...(typeof item.maxLength === "number"
        ? { maxLength: item.maxLength }
        : {}),
      ...(item.defaultValue !== undefined
        ? { defaultValue: item.defaultValue }
        : {}),
    });
  }
  return {
    schema: {
      fields:
        fields as unknown as PluginHostCanvasNodeContribution["configSchema"]["fields"],
    },
    keys,
  };
}

function validateHostFieldValue(
  field: Record<string, unknown>,
  value: unknown,
  path: string,
): void {
  const type = field.type;
  switch (type) {
    case "text":
    case "textarea":
    case "markdown":
    case "color": {
      if (typeof value !== "string") {
        fail(`${path} must be a string.`);
      }
      if (type === "text" || type === "color") {
        if (CONTROL_CHARS_RE.test(value)) {
          fail(`${path} must not contain control characters.`);
        }
      } else if (DISALLOWED_CONTROL_CHARS_RE.test(value)) {
        fail(`${path} must not contain control characters.`);
      }
      const maxLength =
        typeof field.maxLength === "number"
          ? field.maxLength
          : type === "text" || type === "color"
            ? 512
            : 100000;
      if (value.length > maxLength) {
        fail(`${path} exceeds maxLength ${maxLength}.`);
      }
      if (type === "color" && value.length > 0 && !COLOR_RE.test(value)) {
        fail(`${path} must be a safe allowlisted color.`);
      }
      return;
    }
    case "number":
    case "integer": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        fail(`${path} must be a finite number.`);
      }
      if (type === "integer" && !Number.isInteger(value)) {
        fail(`${path} must be an integer.`);
      }
      if (typeof field.min === "number" && value < field.min) {
        fail(`${path} must be >= ${field.min}.`);
      }
      if (typeof field.max === "number" && value > field.max) {
        fail(`${path} must be <= ${field.max}.`);
      }
      return;
    }
    case "boolean":
      if (typeof value !== "boolean") {
        fail(`${path} must be a boolean.`);
      }
      return;
    case "select": {
      if (typeof value !== "string") {
        fail(`${path} must be a string option value.`);
      }
      const options = Array.isArray(field.options)
        ? field.options.filter(isPlainObject)
        : [];
      if (!options.some((option) => option.value === value)) {
        fail(`${path} must match a declared select option.`);
      }
      return;
    }
    default:
      return;
  }
}

function validateHostConfigDefaults(
  schema: unknown,
  defaultData: unknown,
  fieldLabel: string,
): void {
  if (!isPlainObject(schema) || !Array.isArray(schema.fields)) {
    return;
  }
  if (!isPlainObject(defaultData)) {
    return;
  }
  for (let index = 0; index < schema.fields.length; index += 1) {
    const field = schema.fields[index];
    if (!isPlainObject(field) || typeof field.key !== "string") {
      continue;
    }
    const fieldPath = `${fieldLabel}.configSchema.fields[${index}]`;
    if (field.defaultValue !== undefined) {
      validateHostFieldValue(
        field,
        field.defaultValue,
        `${fieldPath}.defaultValue`,
      );
    }
    const dataValue = defaultData[field.key];
    if (dataValue === undefined) {
      if (field.required === true) {
        fail(
          `${fieldLabel}.defaultData.${field.key} is required by configSchema.`,
        );
      }
      continue;
    }
    validateHostFieldValue(
      field,
      dataValue,
      `${fieldLabel}.defaultData.${field.key}`,
    );
  }
}

function parseRenderer(
  raw: unknown,
  fieldLabel: string,
  configKeys: ReadonlySet<string>,
): PluginHostCanvasNodeContribution["renderer"] {
  if (!isPlainObject(raw)) {
    fail(`${fieldLabel} must be an object.`);
  }
  if (raw.tier === "trusted") {
    fail(
      `${fieldLabel}.tier "trusted" is reserved for host-bundled components and not permitted in plugin manifests.`,
    );
  }
  if (raw.tier === "declarative") {
    if (
      typeof raw.view !== "string" ||
      !VALID_DECLARATIVE_VIEWS.has(raw.view)
    ) {
      fail(`${fieldLabel}.view must be a supported declarative view.`);
    }
    let fields: string[] | undefined;
    if (raw.fields !== undefined) {
      if (!Array.isArray(raw.fields)) {
        fail(`${fieldLabel}.fields must be an array of config field keys.`);
      }
      fields = [];
      const seen = new Set<string>();
      for (const field of raw.fields) {
        if (typeof field !== "string" || !SAFE_KEY_RE.test(field)) {
          fail(`${fieldLabel}.fields contains an invalid field key.`);
        }
        if (!configKeys.has(field)) {
          fail(
            `${fieldLabel}.fields references undeclared config field "${field}".`,
          );
        }
        if (seen.has(field)) {
          fail(`${fieldLabel}.fields duplicates "${field}".`);
        }
        seen.add(field);
        fields.push(field);
      }
    }
    if (raw.readOnly !== undefined && typeof raw.readOnly !== "boolean") {
      fail(`${fieldLabel}.readOnly must be a boolean.`);
    }
    return {
      tier: "declarative",
      view: raw.view as PluginHostCanvasNodeContribution["renderer"] extends {
        tier: "declarative";
        view: infer V;
      }
        ? V
        : never,
      ...(fields !== undefined ? { fields } : {}),
      ...(typeof raw.readOnly === "boolean" ? { readOnly: raw.readOnly } : {}),
    };
  }
  if (raw.tier !== "sandboxed") {
    fail(`${fieldLabel}.tier must be "declarative" or "sandboxed".`);
  }
  for (const forbiddenKey of ["html", "script", "code", "src", "url"]) {
    if (Object.hasOwn(raw, forbiddenKey)) {
      fail(
        `${fieldLabel}.${forbiddenKey} is not allowed; use a safe relative entry.`,
      );
    }
  }
  if (
    typeof raw.entry !== "string" ||
    raw.entry.length === 0 ||
    raw.entry.length > 512 ||
    raw.entry.startsWith("/") ||
    raw.entry.startsWith("~") ||
    raw.entry.includes("\\") ||
    raw.entry.includes("..") ||
    raw.entry.includes(":") ||
    CONTROL_CHARS_RE.test(raw.entry) ||
    !/\.html?$/i.test(raw.entry)
  ) {
    fail(`${fieldLabel}.entry must be a safe relative .html asset path.`);
  }
  if (typeof raw.sha256 !== "string" || !SHA256_RE.test(raw.sha256)) {
    fail(`${fieldLabel}.sha256 must be a 64-character SHA-256 hex digest.`);
  }
  let capabilities: PluginHostCanvasSandboxedRendererContribution["capabilities"];
  if (raw.capabilities !== undefined) {
    if (!Array.isArray(raw.capabilities)) {
      fail(`${fieldLabel}.capabilities must be an array.`);
    }
    const seen = new Set<string>();
    const normalized: NonNullable<
      PluginHostCanvasSandboxedRendererContribution["capabilities"]
    >[number][] = [];
    for (const capability of raw.capabilities) {
      if (
        typeof capability !== "string" ||
        !VALID_SANDBOX_CAPABILITIES.has(capability)
      ) {
        fail(
          `${fieldLabel}.capabilities contains unsupported capability "${String(capability)}".`,
        );
      }
      if (seen.has(capability)) {
        fail(`${fieldLabel}.capabilities duplicates "${capability}".`);
      }
      seen.add(capability);
      normalized.push(
        capability as NonNullable<
          PluginHostCanvasSandboxedRendererContribution["capabilities"]
        >[number],
      );
    }
    capabilities = normalized;
  }
  for (const [key, min, max] of [
    ["timeoutMs", 250, 30000],
    ["maxPayloadBytes", 256, 1048576],
    ["maxMessagesPerSecond", 1, 1000],
  ] as const) {
    const value = raw[key];
    if (
      value !== undefined &&
      (typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < min ||
        value > max)
    ) {
      fail(
        `${fieldLabel}.${key} must be an integer between ${min} and ${max}.`,
      );
    }
  }
  return {
    tier: "sandboxed",
    entry: raw.entry,
    sha256: raw.sha256.toLowerCase(),
    ...(capabilities !== undefined ? { capabilities } : {}),
    ...(typeof raw.timeoutMs === "number" ? { timeoutMs: raw.timeoutMs } : {}),
    ...(typeof raw.maxPayloadBytes === "number"
      ? { maxPayloadBytes: raw.maxPayloadBytes }
      : {}),
    ...(typeof raw.maxMessagesPerSecond === "number"
      ? { maxMessagesPerSecond: raw.maxMessagesPerSecond }
      : {}),
  };
}

function parseExportCapabilities(
  raw: unknown,
  fieldLabel: string,
): PluginHostCanvasNodeContribution["exportCapabilities"] {
  if (!Array.isArray(raw)) {
    fail(`${fieldLabel} must be an array.`);
  }
  if (raw.length > VALID_EXPORT_FORMATS.size) {
    fail(`${fieldLabel} declares too many formats.`);
  }
  const out: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const path = `${fieldLabel}[${index}]`;
    if (!isPlainObject(item)) {
      fail(`${path} must be an object.`);
    }
    if (
      typeof item.format !== "string" ||
      !VALID_EXPORT_FORMATS.has(item.format)
    ) {
      fail(`${path}.format is not supported.`);
    }
    if (seen.has(item.format)) {
      fail(`${path}.format duplicates "${item.format}".`);
    }
    seen.add(item.format);
    if (typeof item.kind !== "string" || !VALID_EXPORT_KINDS.has(item.kind)) {
      fail(`${path}.kind is not supported.`);
    }
    if (
      item.serializer !== undefined &&
      (typeof item.serializer !== "string" ||
        !SAFE_SERIALIZER_RE.test(item.serializer))
    ) {
      fail(`${path}.serializer must be a safe serializer id.`);
    }
    out.push({
      format: item.format,
      kind: item.kind,
      ...(typeof item.serializer === "string"
        ? { serializer: item.serializer }
        : {}),
    });
  }
  return out as unknown as PluginHostCanvasNodeContribution["exportCapabilities"];
}

function parseMigrations(
  raw: unknown,
  typeVersion: number,
  fieldLabel: string,
): PluginHostCanvasNodeContribution["migrations"] {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    fail(`${fieldLabel} must be an array.`);
  }
  if (raw.length > 32) {
    fail(`${fieldLabel} declares too many migration steps.`);
  }
  const seenFrom = new Set<number>();
  const out: Array<Record<string, unknown>> = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const path = `${fieldLabel}[${index}]`;
    if (!isPlainObject(item)) {
      fail(`${path} must be an object.`);
    }
    if (Object.hasOwn(item, "transform")) {
      fail(`${path}.transform is not allowed in manifest contributions.`);
    }
    const from = item.fromVersion;
    const to = item.toVersion;
    if (
      typeof from !== "number" ||
      !Number.isInteger(from) ||
      from < 1 ||
      from >= typeVersion
    ) {
      fail(`${path}.fromVersion must be a positive version below typeVersion.`);
    }
    if (seenFrom.has(from)) {
      fail(`${path}.fromVersion duplicates ${from}.`);
    }
    seenFrom.add(from);
    if (
      typeof to !== "number" ||
      !Number.isInteger(to) ||
      to <= from ||
      to > typeVersion
    ) {
      fail(`${path}.toVersion must be between fromVersion+1 and typeVersion.`);
    }
    let renamedFields: Record<string, string> | undefined;
    if (item.renamedFields !== undefined) {
      if (!isPlainObject(item.renamedFields)) {
        fail(`${path}.renamedFields must be an object.`);
      }
      renamedFields = {};
      for (const [fromKey, toKey] of Object.entries(item.renamedFields)) {
        if (
          !SAFE_KEY_RE.test(fromKey) ||
          typeof toKey !== "string" ||
          !SAFE_KEY_RE.test(toKey)
        ) {
          fail(`${path}.renamedFields contains invalid field mapping.`);
        }
        renamedFields[fromKey] = toKey;
      }
    }
    let removedFields: string[] | undefined;
    if (item.removedFields !== undefined) {
      if (
        !Array.isArray(item.removedFields) ||
        item.removedFields.some(
          (field) => typeof field !== "string" || !SAFE_KEY_RE.test(field),
        )
      ) {
        fail(`${path}.removedFields must be an array of safe field keys.`);
      }
      removedFields = [...(item.removedFields as string[])];
    }
    let defaultValues: Record<string, unknown> | undefined;
    if (item.defaultValues !== undefined) {
      if (
        !isPlainObject(item.defaultValues) ||
        !isSafeJsonValue(item.defaultValues)
      ) {
        fail(`${path}.defaultValues must be a safe JSON object.`);
      }
      defaultValues = item.defaultValues;
    }
    out.push({
      fromVersion: from,
      toVersion: to,
      ...(renamedFields !== undefined ? { renamedFields } : {}),
      ...(defaultValues !== undefined ? { defaultValues } : {}),
      ...(removedFields !== undefined ? { removedFields } : {}),
    });
  }
  return out as unknown as PluginHostCanvasNodeContribution["migrations"];
}

function parseStyleDefaults(
  raw: unknown,
  fieldLabel: string,
): PluginHostCanvasNodeContribution["styleDefaults"] {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainObject(raw)) {
    fail(`${fieldLabel} must be an object.`);
  }
  for (const key of Object.keys(raw)) {
    if (
      ![
        "fill",
        "stroke",
        "textColor",
        "opacity",
        "strokeWidth",
        "fontSize",
      ].includes(key)
    ) {
      fail(`${fieldLabel} contains unknown key "${key}".`);
    }
  }
  for (const key of ["fill", "stroke", "textColor"] as const) {
    if (
      raw[key] !== undefined &&
      (typeof raw[key] !== "string" || !COLOR_RE.test(raw[key]))
    ) {
      fail(`${fieldLabel}.${key} must be a safe allowlisted color.`);
    }
  }
  if (
    raw.opacity !== undefined &&
    (typeof raw.opacity !== "number" ||
      !Number.isFinite(raw.opacity) ||
      raw.opacity < 0 ||
      raw.opacity > 1)
  ) {
    fail(`${fieldLabel}.opacity must be between 0 and 1.`);
  }
  if (
    raw.strokeWidth !== undefined &&
    (typeof raw.strokeWidth !== "number" ||
      !Number.isFinite(raw.strokeWidth) ||
      raw.strokeWidth < 0 ||
      raw.strokeWidth > 64)
  ) {
    fail(`${fieldLabel}.strokeWidth must be between 0 and 64.`);
  }
  if (
    raw.fontSize !== undefined &&
    (typeof raw.fontSize !== "number" ||
      !Number.isFinite(raw.fontSize) ||
      raw.fontSize < 6 ||
      raw.fontSize > 200)
  ) {
    fail(`${fieldLabel}.fontSize must be between 6 and 200.`);
  }
  return raw as unknown as PluginHostCanvasNodeContribution["styleDefaults"];
}

function parseLayoutHints(
  raw: unknown,
  fieldLabel: string,
): PluginHostCanvasNodeContribution["layoutHints"] {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainObject(raw)) {
    fail(`${fieldLabel} must be an object.`);
  }
  for (const key of Object.keys(raw)) {
    if (
      ![
        "defaultWidth",
        "defaultHeight",
        "minWidth",
        "minHeight",
        "resizable",
      ].includes(key)
    ) {
      fail(`${fieldLabel} contains unknown key "${key}".`);
    }
  }
  for (const key of [
    "defaultWidth",
    "defaultHeight",
    "minWidth",
    "minHeight",
  ] as const) {
    const value = raw[key];
    if (
      value !== undefined &&
      (typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 1 ||
        value > 1000000)
    ) {
      fail(`${fieldLabel}.${key} must be between 1 and 1000000.`);
    }
  }
  if (raw.resizable !== undefined && typeof raw.resizable !== "boolean") {
    fail(`${fieldLabel}.resizable must be a boolean.`);
  }
  return raw as unknown as PluginHostCanvasNodeContribution["layoutHints"];
}

/**
 * Parses and validates an optional `contributes.canvasNodes` manifest field
 * without pulling plugin SDK runtime dependencies into `.kvpkg` helpers.
 *
 * @param raw Raw `canvasNodes` field value.
 * @param fieldName Manifest field label (`contributes` or `extensions`).
 * @returns Normalized contributions, or `undefined` when omitted.
 * @throws {KvpkgError} With `MANIFEST_INVALID` if malformed or unsafe.
 */
export function parseCanvasNodesField(
  raw: unknown,
  fieldName: "contributes" | "extensions",
): readonly PluginHostCanvasNodeContribution[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const path = `${fieldName}.canvasNodes`;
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
  const out: PluginHostCanvasNodeContribution[] = [];
  const seenKeys = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainObject(item)) {
      fail(`${itemPath} must be a plain object.`);
    }
    if (typeof item.type !== "string" || !SAFE_NODE_TYPE_RE.test(item.type)) {
      fail(`${itemPath}.type must be a safe node type token.`);
    }
    if (RESERVED_NODE_TYPES.has(item.type)) {
      fail(
        `${itemPath}.type "${item.type}" is reserved for bundled Canvas nodes.`,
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
    requireBoundedString(item.label, `${itemPath}.label`, 128);
    const labelI18n = parseI18n(item.labelI18n, `${itemPath}.labelI18n`);
    if (item.description !== undefined) {
      requireBoundedString(item.description, `${itemPath}.description`, 1024, {
        allowEmpty: true,
        allowNewlines: true,
      });
    }
    const descriptionI18n = parseI18n(
      item.descriptionI18n,
      `${itemPath}.descriptionI18n`,
    );
    if (typeof item.category !== "string" || !SAFE_KEY_RE.test(item.category)) {
      fail(`${itemPath}.category must be a safe category token.`);
    }
    if (typeof item.icon !== "string" || !SAFE_KEY_RE.test(item.icon)) {
      fail(`${itemPath}.icon must be a safe icon token.`);
    }
    const portIds = new Set<string>();
    const inputs = parsePorts(item.inputs, `${itemPath}.inputs`, portIds);
    const outputs = parsePorts(item.outputs, `${itemPath}.outputs`, portIds);
    const { schema: configSchema, keys: configKeys } = parseConfigSchema(
      item.configSchema,
      `${itemPath}.configSchema`,
    );
    if (
      !isPlainObject(item.defaultData) ||
      !isSafeJsonValue(item.defaultData)
    ) {
      fail(`${itemPath}.defaultData must be a safe JSON object.`);
    }
    validateHostConfigDefaults(item.configSchema, item.defaultData, itemPath);
    const renderer = parseRenderer(
      item.renderer,
      `${itemPath}.renderer`,
      configKeys,
    );
    const exportCapabilities = parseExportCapabilities(
      item.exportCapabilities,
      `${itemPath}.exportCapabilities`,
    );
    const agentDescription = requireBoundedString(
      item.agentDescription,
      `${itemPath}.agentDescription`,
      4096,
      { allowNewlines: true },
    );
    const parseFieldList = (
      value: unknown,
      listPath: string,
    ): readonly string[] | undefined => {
      if (value === undefined) {
        return undefined;
      }
      if (!Array.isArray(value) || value.length > 64) {
        fail(`${listPath} must be an array of up to 64 field keys.`);
      }
      const seenFields = new Set<string>();
      for (const field of value) {
        if (typeof field !== "string" || !SAFE_KEY_RE.test(field)) {
          fail(`${listPath} contains an invalid field key.`);
        }
        if (seenFields.has(field)) {
          fail(`${listPath} duplicates "${field}".`);
        }
        seenFields.add(field);
      }
      return [...(value as string[])];
    };
    const agentReadableFields = parseFieldList(
      item.agentReadableFields,
      `${itemPath}.agentReadableFields`,
    );
    const agentWritableFields = parseFieldList(
      item.agentWritableFields,
      `${itemPath}.agentWritableFields`,
    );
    const migrations = parseMigrations(
      item.migrations,
      item.typeVersion,
      `${itemPath}.migrations`,
    );
    const styleDefaults = parseStyleDefaults(
      item.styleDefaults,
      `${itemPath}.styleDefaults`,
    );
    const layoutHints = parseLayoutHints(
      item.layoutHints,
      `${itemPath}.layoutHints`,
    );
    if (
      item.status !== undefined &&
      (typeof item.status !== "string" || !VALID_STATUS.has(item.status))
    ) {
      fail(`${itemPath}.status must be stable, preview or deprecated.`);
    }
    out.push({
      type: item.type,
      typeVersion: item.typeVersion,
      label: item.label as string,
      ...(labelI18n !== undefined ? { labelI18n } : {}),
      ...(typeof item.description === "string"
        ? { description: item.description }
        : {}),
      ...(descriptionI18n !== undefined ? { descriptionI18n } : {}),
      category: item.category as string,
      icon: item.icon as string,
      inputs,
      outputs,
      configSchema,
      defaultData:
        item.defaultData as PluginHostCanvasNodeContribution["defaultData"],
      renderer,
      exportCapabilities,
      agentDescription,
      ...(agentReadableFields !== undefined ? { agentReadableFields } : {}),
      ...(agentWritableFields !== undefined ? { agentWritableFields } : {}),
      ...(migrations !== undefined ? { migrations } : {}),
      ...(styleDefaults !== undefined ? { styleDefaults } : {}),
      ...(layoutHints !== undefined ? { layoutHints } : {}),
      ...(item.status !== undefined
        ? { status: item.status as "stable" | "preview" | "deprecated" }
        : {}),
    });
  }
  return out;
}
