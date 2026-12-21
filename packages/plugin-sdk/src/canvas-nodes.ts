/** Trust tiers permitted in third-party plugin manifest contributions. */
export const PLUGIN_CANVAS_NODE_TRUST_TIERS = [
  "declarative",
  "sandboxed",
] as const;

/** Manifest-allowed Canvas node renderer trust tier. */
export type PluginCanvasNodeTrustTier =
  (typeof PLUGIN_CANVAS_NODE_TRUST_TIERS)[number];

/** Export formats a Canvas node contribution may declare. */
export const PLUGIN_CANVAS_NODE_EXPORT_FORMATS = [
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
] as const;

/** Canvas node export format identifier. */
export type PluginCanvasNodeExportFormat =
  (typeof PLUGIN_CANVAS_NODE_EXPORT_FORMATS)[number];

/** Export payload kinds accepted in manifest contributions. */
export const PLUGIN_CANVAS_NODE_EXPORT_KINDS = [
  "semantic",
  "static-frame",
  "snapshot",
  "stream",
] as const;

/** Canvas node export payload kind. */
export type PluginCanvasNodeExportKind =
  (typeof PLUGIN_CANVAS_NODE_EXPORT_KINDS)[number];

/** Host-mediated capabilities grantable to sandboxed contribution renderers. */
export const PLUGIN_CANVAS_SANDBOX_CAPABILITIES = [
  "node.read",
  "node.write",
  "vault.read",
  "vault.write",
  "media.read",
  "approval.request",
  "export.request",
  "action.dispatch",
] as const;

/** Sandboxed renderer capability name. */
export type PluginCanvasSandboxCapability =
  (typeof PLUGIN_CANVAS_SANDBOX_CAPABILITIES)[number];

/** Declarative host-rendered views accepted in manifest contributions. */
export const PLUGIN_CANVAS_DECLARATIVE_VIEWS = [
  "form",
  "table",
  "markdown",
  "image",
  "key-value",
  "controls",
] as const;

/** Declarative view kind. */
export type PluginCanvasDeclarativeView =
  (typeof PLUGIN_CANVAS_DECLARATIVE_VIEWS)[number];

/** Allowlisted declarative config field widget types. */
export const PLUGIN_CANVAS_CONFIG_FIELD_TYPES = [
  "text",
  "textarea",
  "markdown",
  "number",
  "integer",
  "boolean",
  "select",
  "color",
] as const;

/** Config field widget type. */
export type PluginCanvasConfigFieldType =
  (typeof PLUGIN_CANVAS_CONFIG_FIELD_TYPES)[number];

/** JSON-compatible value stored in contributed node data. */
export type PluginCanvasJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly PluginCanvasJsonValue[]
  | { readonly [key: string]: PluginCanvasJsonValue };

/** Optional Chinese display override paired with an English manifest label. */
export interface PluginCanvasLocalizedOverride {
  readonly "zh-CN"?: string;
}

/** Typed port contribution for Canvas node inputs/outputs. */
export interface PluginCanvasNodePortContribution {
  readonly id: string;
  readonly label?: string;
  readonly labelI18n?: PluginCanvasLocalizedOverride;
  readonly dataType: string;
  readonly multiple?: boolean;
  readonly required?: boolean;
  readonly description?: string;
}

/** Select option contribution for a declarative config field. */
export interface PluginCanvasConfigOptionContribution {
  readonly value: string;
  readonly label: string;
  readonly labelI18n?: PluginCanvasLocalizedOverride;
}

/** Declarative node configuration field contribution. */
export interface PluginCanvasConfigFieldContribution {
  readonly key: string;
  readonly type: PluginCanvasConfigFieldType;
  readonly label: string;
  readonly labelI18n?: PluginCanvasLocalizedOverride;
  readonly description?: string;
  readonly required?: boolean;
  readonly readOnly?: boolean;
  readonly placeholder?: string;
  readonly options?: readonly PluginCanvasConfigOptionContribution[];
  readonly min?: number;
  readonly max?: number;
  readonly maxLength?: number;
  readonly defaultValue?: PluginCanvasJsonValue;
}

/** Declarative node configuration schema contribution. */
export interface PluginCanvasNodeConfigSchemaContribution {
  readonly fields: readonly PluginCanvasConfigFieldContribution[];
}

/** Host-mediated declarative renderer descriptor contribution. */
export interface PluginCanvasDeclarativeRendererContribution {
  readonly tier: "declarative";
  readonly view: PluginCanvasDeclarativeView;
  readonly fields?: readonly string[];
  readonly readOnly?: boolean;
}

/** Sandboxed iframe renderer descriptor contribution with pinned checksum. */
export interface PluginCanvasSandboxedRendererContribution {
  readonly tier: "sandboxed";
  readonly entry: string;
  readonly sha256: string;
  readonly capabilities?: readonly PluginCanvasSandboxCapability[];
  readonly timeoutMs?: number;
  readonly maxPayloadBytes?: number;
  readonly maxMessagesPerSecond?: number;
}

/** Renderer descriptor contribution (trusted tier is host-bundled only). */
export type PluginCanvasNodeRendererContribution =
  | PluginCanvasDeclarativeRendererContribution
  | PluginCanvasSandboxedRendererContribution;

/** Declared Canvas node export capability contribution. */
export interface PluginCanvasNodeExportCapabilityContribution {
  readonly format: PluginCanvasNodeExportFormat;
  readonly kind: PluginCanvasNodeExportKind;
  readonly serializer?: string;
}

/** Declarative version migration step contribution (no executable code). */
export interface PluginCanvasNodeMigrationContribution {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly renamedFields?: Readonly<Record<string, string>>;
  readonly defaultValues?: Readonly<Record<string, PluginCanvasJsonValue>>;
  readonly removedFields?: readonly string[];
}

/** Safe declarative node style defaults. */
export interface PluginCanvasNodeStyleDefaultsContribution {
  readonly fill?: string;
  readonly stroke?: string;
  readonly textColor?: string;
  readonly opacity?: number;
  readonly strokeWidth?: number;
  readonly fontSize?: number;
}

/** Safe declarative node layout hints. */
export interface PluginCanvasNodeLayoutHintsContribution {
  readonly defaultWidth?: number;
  readonly defaultHeight?: number;
  readonly minWidth?: number;
  readonly minHeight?: number;
  readonly resizable?: boolean;
}

/** Complete Canvas node contribution declared in `PluginManifest.contributes.canvasNodes`. */
export interface PluginCanvasNodeContribution {
  readonly type: string;
  readonly typeVersion: number;
  readonly label: string;
  readonly labelI18n?: PluginCanvasLocalizedOverride;
  readonly description?: string;
  readonly descriptionI18n?: PluginCanvasLocalizedOverride;
  readonly category: string;
  readonly icon: string;
  readonly inputs: readonly PluginCanvasNodePortContribution[];
  readonly outputs: readonly PluginCanvasNodePortContribution[];
  readonly configSchema: PluginCanvasNodeConfigSchemaContribution;
  readonly defaultData: Readonly<Record<string, PluginCanvasJsonValue>>;
  readonly renderer: PluginCanvasNodeRendererContribution;
  readonly exportCapabilities: readonly PluginCanvasNodeExportCapabilityContribution[];
  readonly agentDescription: string;
  readonly agentReadableFields?: readonly string[];
  readonly agentWritableFields?: readonly string[];
  readonly migrations?: readonly PluginCanvasNodeMigrationContribution[];
  readonly styleDefaults?: PluginCanvasNodeStyleDefaultsContribution;
  readonly layoutHints?: PluginCanvasNodeLayoutHintsContribution;
  readonly status?: "stable" | "preview" | "deprecated";
}

/** Reserved bundled node type names plugin contributions may not override. */
export const RESERVED_CANVAS_NODE_TYPES: readonly string[] = [
  "note",
  "vault-note",
  "file",
  "image",
  "visual-reference",
  "evidence",
  "group",
  "generator",
  "control",
];

/** Validation report returned by {@link validatePluginCanvasNodesContribution}. */
export interface PluginCanvasNodesValidationReport {
  readonly errors: readonly string[];
  readonly canvasNodes?: readonly PluginCanvasNodeContribution[];
}

const SAFE_NODE_TYPE_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_KEY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_CATEGORY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_ICON_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/;
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_SERIALIZER_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const DISALLOWED_CONTROL_CHARS_RE =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const COLOR_RE =
  /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|token:[a-z0-9_.-]+|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/i;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const MAX_CANVAS_NODES = 128;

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
    return value.length <= 100000 && !DISALLOWED_CONTROL_CHARS_RE.test(value);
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

function isBoundedString(
  value: unknown,
  maxChars: number,
  allowEmpty = false,
  allowNewlines = false,
): value is string {
  return (
    typeof value === "string" &&
    value.length <= maxChars &&
    (allowEmpty || value.trim().length > 0) &&
    (allowNewlines || !CONTROL_CHARS_RE.test(value))
  );
}

function validateI18n(raw: unknown, path: string, errors: string[]): void {
  if (raw === undefined) {
    return;
  }
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be an object.`);
    return;
  }
  for (const key of Object.keys(raw)) {
    if (key !== "zh-CN") {
      errors.push(`${path} contains unsupported locale "${key}".`);
    }
  }
  if (raw["zh-CN"] !== undefined) {
    if (!isBoundedString(raw["zh-CN"], 512)) {
      errors.push(`${path}.zh-CN must be a bounded non-empty string.`);
    }
  }
}

function validatePorts(
  raw: unknown,
  path: string,
  seenIds: Set<string>,
  errors: string[],
): void {
  if (!Array.isArray(raw)) {
    errors.push(`${path} must be an array.`);
    return;
  }
  if (raw.length > 32) {
    errors.push(`${path} must not exceed 32 ports.`);
  }
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${itemPath} must be an object.`);
      continue;
    }
    if (typeof item.id !== "string" || !SAFE_ID_RE.test(item.id)) {
      errors.push(`${itemPath}.id must be a safe port id.`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${itemPath}.id duplicates port id "${item.id}".`);
    } else {
      seenIds.add(item.id);
    }
    if (typeof item.dataType !== "string" || !SAFE_KEY_RE.test(item.dataType)) {
      errors.push(`${itemPath}.dataType must be a safe type token.`);
    }
    if (item.label !== undefined && !isBoundedString(item.label, 128)) {
      errors.push(`${itemPath}.label must be a bounded string.`);
    }
    validateI18n(item.labelI18n, `${itemPath}.labelI18n`, errors);
    if (item.multiple !== undefined && typeof item.multiple !== "boolean") {
      errors.push(`${itemPath}.multiple must be a boolean.`);
    }
    if (item.required !== undefined && typeof item.required !== "boolean") {
      errors.push(`${itemPath}.required must be a boolean.`);
    }
    if (
      item.description !== undefined &&
      !isBoundedString(item.description, 1024, true, true)
    ) {
      errors.push(`${itemPath}.description must be bounded text.`);
    }
  }
}

function validateStyleDefaults(
  raw: unknown,
  path: string,
  errors: string[],
): void {
  if (raw === undefined) {
    return;
  }
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be an object.`);
    return;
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
      errors.push(`${path} contains unknown key "${key}".`);
    }
  }
  for (const colorKey of ["fill", "stroke", "textColor"] as const) {
    const value = raw[colorKey];
    if (
      value !== undefined &&
      (typeof value !== "string" || !COLOR_RE.test(value))
    ) {
      errors.push(`${path}.${colorKey} must be a safe allowlisted color.`);
    }
  }
  if (raw.opacity !== undefined) {
    if (
      typeof raw.opacity !== "number" ||
      !Number.isFinite(raw.opacity) ||
      raw.opacity < 0 ||
      raw.opacity > 1
    ) {
      errors.push(`${path}.opacity must be between 0 and 1.`);
    }
  }
  if (raw.strokeWidth !== undefined) {
    if (
      typeof raw.strokeWidth !== "number" ||
      !Number.isFinite(raw.strokeWidth) ||
      raw.strokeWidth < 0 ||
      raw.strokeWidth > 64
    ) {
      errors.push(`${path}.strokeWidth must be between 0 and 64.`);
    }
  }
  if (raw.fontSize !== undefined) {
    if (
      typeof raw.fontSize !== "number" ||
      !Number.isFinite(raw.fontSize) ||
      raw.fontSize < 6 ||
      raw.fontSize > 200
    ) {
      errors.push(`${path}.fontSize must be between 6 and 200.`);
    }
  }
}

function validateLayoutHints(
  raw: unknown,
  path: string,
  errors: string[],
): void {
  if (raw === undefined) {
    return;
  }
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be an object.`);
    return;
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
      errors.push(`${path} contains unknown key "${key}".`);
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
      errors.push(`${path}.${key} must be between 1 and 1000000.`);
    }
  }
  if (raw.resizable !== undefined && typeof raw.resizable !== "boolean") {
    errors.push(`${path}.resizable must be a boolean.`);
  }
}

function validateFieldValue(
  field: Record<string, unknown>,
  value: unknown,
  path: string,
  errors: string[],
): void {
  const fieldType = field.type;
  switch (fieldType) {
    case "text":
    case "textarea":
    case "markdown":
    case "color": {
      if (typeof value !== "string") {
        errors.push(`${path} must be a string.`);
        return;
      }
      if (fieldType === "text" || fieldType === "color") {
        if (CONTROL_CHARS_RE.test(value)) {
          errors.push(`${path} must not contain control characters.`);
        }
      } else if (DISALLOWED_CONTROL_CHARS_RE.test(value)) {
        errors.push(`${path} must not contain control characters.`);
      }
      const maxLength =
        typeof field.maxLength === "number"
          ? field.maxLength
          : fieldType === "text" || fieldType === "color"
            ? 512
            : 100000;
      if (value.length > maxLength) {
        errors.push(`${path} exceeds maxLength ${maxLength}.`);
      }
      if (fieldType === "color" && value.length > 0 && !COLOR_RE.test(value)) {
        errors.push(`${path} must be a safe allowlisted color.`);
      }
      return;
    }
    case "number":
    case "integer": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        errors.push(`${path} must be a finite number.`);
        return;
      }
      if (fieldType === "integer" && !Number.isInteger(value)) {
        errors.push(`${path} must be an integer.`);
      }
      if (typeof field.min === "number" && value < field.min) {
        errors.push(`${path} must be >= ${field.min}.`);
      }
      if (typeof field.max === "number" && value > field.max) {
        errors.push(`${path} must be <= ${field.max}.`);
      }
      return;
    }
    case "boolean":
      if (typeof value !== "boolean") {
        errors.push(`${path} must be a boolean.`);
      }
      return;
    case "select": {
      if (typeof value !== "string") {
        errors.push(`${path} must be a string option value.`);
        return;
      }
      const options = Array.isArray(field.options)
        ? field.options.filter(isPlainRecord)
        : [];
      if (!options.some((option) => option.value === value)) {
        errors.push(`${path} must match a declared select option.`);
      }
      return;
    }
    default:
      return;
  }
}

function validateConfigDefaults(
  schema: unknown,
  defaultData: unknown,
  path: string,
  errors: string[],
): void {
  if (
    !isPlainRecord(schema) ||
    !Array.isArray(schema.fields) ||
    !isPlainRecord(defaultData)
  ) {
    return;
  }
  for (let index = 0; index < schema.fields.length; index += 1) {
    const rawField = schema.fields[index];
    if (!isPlainRecord(rawField) || typeof rawField.key !== "string") {
      continue;
    }
    const fieldPath = `${path}.configSchema.fields[${index}]`;
    if (rawField.defaultValue !== undefined) {
      validateFieldValue(
        rawField,
        rawField.defaultValue,
        `${fieldPath}.defaultValue`,
        errors,
      );
    }
    const dataValue = defaultData[rawField.key];
    if (dataValue === undefined) {
      if (rawField.required === true) {
        errors.push(
          `${path}.defaultData.${rawField.key} is required by configSchema.`,
        );
      }
      continue;
    }
    validateFieldValue(
      rawField,
      dataValue,
      `${path}.defaultData.${rawField.key}`,
      errors,
    );
  }
}

function validateConfigFields(
  raw: unknown,
  path: string,
  errors: string[],
): ReadonlySet<string> {
  const keys = new Set<string>();
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be an object.`);
    return keys;
  }
  for (const key of Object.keys(raw)) {
    if (key !== "fields") {
      errors.push(`${path} contains unknown key "${key}".`);
    }
  }
  if (!Array.isArray(raw.fields)) {
    errors.push(`${path}.fields must be an array.`);
    return keys;
  }
  if (raw.fields.length > 64) {
    errors.push(`${path}.fields must not exceed 64 fields.`);
  }
  for (let index = 0; index < raw.fields.length; index += 1) {
    const item = raw.fields[index];
    const itemPath = `${path}.fields[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${itemPath} must be an object.`);
      continue;
    }
    if (typeof item.key !== "string" || !SAFE_KEY_RE.test(item.key)) {
      errors.push(`${itemPath}.key must be a safe field key.`);
    } else if (keys.has(item.key)) {
      errors.push(`${itemPath}.key duplicates "${item.key}".`);
    } else {
      keys.add(item.key);
    }
    if (
      typeof item.type !== "string" ||
      !(PLUGIN_CANVAS_CONFIG_FIELD_TYPES as readonly string[]).includes(
        item.type,
      )
    ) {
      errors.push(`${itemPath}.type is not a supported config field type.`);
    }
    if (!isBoundedString(item.label, 128)) {
      errors.push(`${itemPath}.label must be a bounded non-empty string.`);
    }
    validateI18n(item.labelI18n, `${itemPath}.labelI18n`, errors);
    if (
      item.description !== undefined &&
      !isBoundedString(item.description, 1024, true, true)
    ) {
      errors.push(`${itemPath}.description must be bounded text.`);
    }
    if (
      item.placeholder !== undefined &&
      !isBoundedString(item.placeholder, 128)
    ) {
      errors.push(`${itemPath}.placeholder must be a bounded string.`);
    }
    for (const flag of ["required", "readOnly"] as const) {
      if (item[flag] !== undefined && typeof item[flag] !== "boolean") {
        errors.push(`${itemPath}.${flag} must be a boolean.`);
      }
    }
    for (const bound of ["min", "max"] as const) {
      const value = item[bound];
      if (
        value !== undefined &&
        (typeof value !== "number" || !Number.isFinite(value))
      ) {
        errors.push(`${itemPath}.${bound} must be a finite number.`);
      }
    }
    if (
      typeof item.min === "number" &&
      typeof item.max === "number" &&
      item.min > item.max
    ) {
      errors.push(`${itemPath}.min must not exceed max.`);
    }
    if (item.maxLength !== undefined) {
      if (
        typeof item.maxLength !== "number" ||
        !Number.isInteger(item.maxLength) ||
        item.maxLength < 1 ||
        item.maxLength > 100000
      ) {
        errors.push(
          `${itemPath}.maxLength must be a positive bounded integer.`,
        );
      }
    }
    if (item.options !== undefined) {
      if (item.type !== "select") {
        errors.push(`${itemPath}.options is only valid for select fields.`);
      }
      if (!Array.isArray(item.options) || item.options.length === 0) {
        errors.push(`${itemPath}.options must be a non-empty array.`);
      } else {
        const seen = new Set<string>();
        for (
          let optionIndex = 0;
          optionIndex < item.options.length;
          optionIndex += 1
        ) {
          const option = item.options[optionIndex];
          const optionPath = `${itemPath}.options[${optionIndex}]`;
          if (!isPlainRecord(option)) {
            errors.push(`${optionPath} must be an object.`);
            continue;
          }
          if (!isBoundedString(option.value, 128)) {
            errors.push(
              `${optionPath}.value must be a bounded non-empty string.`,
            );
          } else if (seen.has(option.value)) {
            errors.push(`${optionPath}.value duplicates "${option.value}".`);
          } else {
            seen.add(option.value);
          }
          if (!isBoundedString(option.label, 128)) {
            errors.push(`${optionPath}.label must be a bounded string.`);
          }
          validateI18n(option.labelI18n, `${optionPath}.labelI18n`, errors);
        }
      }
    } else if (item.type === "select") {
      errors.push(`${itemPath}.options is required for select fields.`);
    }
    if (
      item.defaultValue !== undefined &&
      !isSafeJsonValue(item.defaultValue)
    ) {
      errors.push(`${itemPath}.defaultValue must be safe JSON.`);
    }
  }
  return keys;
}

function validateRenderer(
  raw: unknown,
  path: string,
  configKeys: ReadonlySet<string>,
  errors: string[],
  sandboxCapabilities: PluginCanvasSandboxCapability[],
): void {
  if (!isPlainRecord(raw)) {
    errors.push(`${path} must be an object.`);
    return;
  }
  if (raw.tier === "trusted") {
    errors.push(
      `${path}.tier "trusted" is reserved for host-bundled components and not permitted in plugin manifests.`,
    );
    return;
  }
  if (raw.tier === "declarative") {
    if (
      typeof raw.view !== "string" ||
      !(PLUGIN_CANVAS_DECLARATIVE_VIEWS as readonly string[]).includes(raw.view)
    ) {
      errors.push(`${path}.view must be a supported declarative view.`);
    }
    if (raw.fields !== undefined) {
      if (!Array.isArray(raw.fields)) {
        errors.push(`${path}.fields must be an array of config field keys.`);
      } else {
        const seen = new Set<string>();
        for (const field of raw.fields) {
          if (typeof field !== "string" || !SAFE_KEY_RE.test(field)) {
            errors.push(`${path}.fields contains an invalid field key.`);
            continue;
          }
          if (!configKeys.has(field)) {
            errors.push(
              `${path}.fields references undeclared config field "${field}".`,
            );
            continue;
          }
          if (seen.has(field)) {
            errors.push(`${path}.fields duplicates "${field}".`);
          }
          seen.add(field);
        }
      }
    }
    if (raw.readOnly !== undefined && typeof raw.readOnly !== "boolean") {
      errors.push(`${path}.readOnly must be a boolean.`);
    }
    return;
  }
  if (raw.tier !== "sandboxed") {
    errors.push(`${path}.tier must be "declarative" or "sandboxed".`);
    return;
  }
  for (const forbiddenKey of ["html", "script", "code", "src", "url"]) {
    if (Object.hasOwn(raw, forbiddenKey)) {
      errors.push(
        `${path}.${forbiddenKey} is not allowed; use a safe relative entry.`,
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
    raw.entry
      .split("/")
      .some((segment) => segment.length === 0 || segment === ".") ||
    !/\.html?$/i.test(raw.entry)
  ) {
    errors.push(`${path}.entry must be a safe relative .html asset path.`);
  }
  if (typeof raw.sha256 !== "string" || !SHA256_RE.test(raw.sha256)) {
    errors.push(`${path}.sha256 must be a 64-character SHA-256 hex digest.`);
  }
  if (raw.capabilities !== undefined) {
    if (!Array.isArray(raw.capabilities)) {
      errors.push(`${path}.capabilities must be an array.`);
    } else {
      const seen = new Set<string>();
      for (const capability of raw.capabilities) {
        if (
          typeof capability !== "string" ||
          !(PLUGIN_CANVAS_SANDBOX_CAPABILITIES as readonly string[]).includes(
            capability,
          )
        ) {
          errors.push(
            `${path}.capabilities contains unsupported capability "${String(capability)}".`,
          );
          continue;
        }
        if (seen.has(capability)) {
          errors.push(`${path}.capabilities duplicates "${capability}".`);
          continue;
        }
        seen.add(capability);
        sandboxCapabilities.push(capability as PluginCanvasSandboxCapability);
      }
    }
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
      errors.push(
        `${path}.${key} must be an integer between ${min} and ${max}.`,
      );
    }
  }
}

function validateExportCapabilities(
  raw: unknown,
  path: string,
  errors: string[],
): void {
  if (!Array.isArray(raw)) {
    errors.push(`${path} must be an array.`);
    return;
  }
  if (raw.length > PLUGIN_CANVAS_NODE_EXPORT_FORMATS.length) {
    errors.push(`${path} declares too many formats.`);
  }
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${itemPath} must be an object.`);
      continue;
    }
    if (
      typeof item.format !== "string" ||
      !(PLUGIN_CANVAS_NODE_EXPORT_FORMATS as readonly string[]).includes(
        item.format,
      )
    ) {
      errors.push(`${itemPath}.format is not supported.`);
    } else if (seen.has(item.format)) {
      errors.push(`${itemPath}.format duplicates "${item.format}".`);
    } else {
      seen.add(item.format);
    }
    if (
      typeof item.kind !== "string" ||
      !(PLUGIN_CANVAS_NODE_EXPORT_KINDS as readonly string[]).includes(
        item.kind,
      )
    ) {
      errors.push(`${itemPath}.kind is not supported.`);
    }
    if (
      item.serializer !== undefined &&
      (typeof item.serializer !== "string" ||
        !SAFE_SERIALIZER_RE.test(item.serializer))
    ) {
      errors.push(`${itemPath}.serializer must be a safe serializer id.`);
    }
  }
}

function validateMigrations(
  raw: unknown,
  typeVersion: number,
  path: string,
  errors: string[],
): void {
  if (raw === undefined) {
    return;
  }
  if (!Array.isArray(raw)) {
    errors.push(`${path} must be an array.`);
    return;
  }
  if (raw.length > 32) {
    errors.push(`${path} declares too many migration steps.`);
  }
  const seenFrom = new Set<number>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${itemPath} must be an object.`);
      continue;
    }
    if (Object.hasOwn(item, "transform")) {
      errors.push(
        `${itemPath}.transform is not allowed in manifest contributions.`,
      );
    }
    const from = item.fromVersion;
    const to = item.toVersion;
    if (
      typeof from !== "number" ||
      !Number.isInteger(from) ||
      from < 1 ||
      from >= typeVersion
    ) {
      errors.push(
        `${itemPath}.fromVersion must be a positive version below typeVersion.`,
      );
    } else if (seenFrom.has(from)) {
      errors.push(`${itemPath}.fromVersion duplicates ${from}.`);
    } else {
      seenFrom.add(from);
    }
    if (
      typeof to !== "number" ||
      !Number.isInteger(to) ||
      typeof from !== "number" ||
      to <= from ||
      to > typeVersion
    ) {
      errors.push(
        `${itemPath}.toVersion must be between fromVersion+1 and typeVersion.`,
      );
    }
    if (item.renamedFields !== undefined) {
      if (!isPlainRecord(item.renamedFields)) {
        errors.push(`${itemPath}.renamedFields must be an object.`);
      } else {
        for (const [fromKey, toKey] of Object.entries(item.renamedFields)) {
          if (
            !SAFE_KEY_RE.test(fromKey) ||
            typeof toKey !== "string" ||
            !SAFE_KEY_RE.test(toKey)
          ) {
            errors.push(
              `${itemPath}.renamedFields contains invalid field mapping.`,
            );
          }
        }
      }
    }
    if (item.removedFields !== undefined) {
      if (
        !Array.isArray(item.removedFields) ||
        item.removedFields.some(
          (field) => typeof field !== "string" || !SAFE_KEY_RE.test(field),
        )
      ) {
        errors.push(
          `${itemPath}.removedFields must be an array of safe field keys.`,
        );
      }
    }
    if (item.defaultValues !== undefined) {
      if (
        !isPlainRecord(item.defaultValues) ||
        !isSafeJsonValue(item.defaultValues)
      ) {
        errors.push(`${itemPath}.defaultValues must be a safe JSON object.`);
      }
    }
  }
}

/**
 * Validates and normalizes `contributes.canvasNodes` from a plugin manifest,
 * enforcing schema safety, safe renderer references, checksum pinning, trust
 * tier policy (no plugin `trusted` tier), manifest capability alignment and
 * declarative migration/export/Agent contracts.
 *
 * Time Complexity: O(N * F) over contributed nodes and fields.
 * Space Complexity: O(N * F) for normalized contributions.
 *
 * @param raw Raw `canvasNodes` field value.
 * @param fieldName Manifest field label (`contributes` or `extensions`).
 * @param declaredCapabilities Declared manifest capability names.
 * @returns Validation errors and normalized contributions when valid.
 */
export function validatePluginCanvasNodesContribution(
  raw: unknown,
  fieldName: "contributes" | "extensions",
  declaredCapabilities: ReadonlySet<string>,
): PluginCanvasNodesValidationReport {
  const errors: string[] = [];
  const path = `${fieldName}.canvasNodes`;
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
  if (raw.length > MAX_CANVAS_NODES) {
    errors.push(`${path} must not exceed ${MAX_CANVAS_NODES} entries.`);
  }
  if (!declaredCapabilities.has("ui:panel")) {
    errors.push(
      `${path} requires manifest.capabilities to declare "ui:panel".`,
    );
  }
  if (hasForbiddenKeys(raw)) {
    errors.push(`${path} contains forbidden prototype key.`);
    return { errors };
  }
  const normalized: PluginCanvasNodeContribution[] = [];
  const seenKeys = new Set<string>();
  const reserved = new Set(RESERVED_CANVAS_NODE_TYPES);
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${itemPath} must be a plain object.`);
      continue;
    }
    const type = item.type;
    const typeVersion = item.typeVersion;
    if (typeof type !== "string" || !SAFE_NODE_TYPE_RE.test(type)) {
      errors.push(`${itemPath}.type must be a safe node type token.`);
    } else if (reserved.has(type)) {
      errors.push(
        `${itemPath}.type "${type}" is reserved for bundled Canvas nodes.`,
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
    if (!isBoundedString(item.label, 128)) {
      errors.push(`${itemPath}.label must be a bounded non-empty string.`);
    }
    validateI18n(item.labelI18n, `${itemPath}.labelI18n`, errors);
    if (
      item.description !== undefined &&
      !isBoundedString(item.description, 1024, true, true)
    ) {
      errors.push(`${itemPath}.description must be bounded text.`);
    }
    validateI18n(item.descriptionI18n, `${itemPath}.descriptionI18n`, errors);
    if (
      typeof item.category !== "string" ||
      !SAFE_CATEGORY_RE.test(item.category)
    ) {
      errors.push(`${itemPath}.category must be a safe category token.`);
    }
    if (typeof item.icon !== "string" || !SAFE_ICON_RE.test(item.icon)) {
      errors.push(`${itemPath}.icon must be a safe icon token.`);
    }
    const portIds = new Set<string>();
    validatePorts(item.inputs, `${itemPath}.inputs`, portIds, errors);
    validatePorts(item.outputs, `${itemPath}.outputs`, portIds, errors);
    const configKeys = validateConfigFields(
      item.configSchema,
      `${itemPath}.configSchema`,
      errors,
    );
    if (
      !isPlainRecord(item.defaultData) ||
      !isSafeJsonValue(item.defaultData)
    ) {
      errors.push(`${itemPath}.defaultData must be a safe JSON object.`);
    } else {
      validateConfigDefaults(
        item.configSchema,
        item.defaultData,
        itemPath,
        errors,
      );
    }
    const rendererCapabilities: PluginCanvasSandboxCapability[] = [];
    validateRenderer(
      item.renderer,
      `${itemPath}.renderer`,
      configKeys,
      errors,
      rendererCapabilities,
    );
    if (
      rendererCapabilities.includes("vault.read") ||
      rendererCapabilities.includes("media.read")
    ) {
      if (!declaredCapabilities.has("vault:read")) {
        errors.push(
          `${itemPath}.renderer capabilities require manifest capability "vault:read".`,
        );
      }
    }
    if (
      rendererCapabilities.includes("vault.write") &&
      !declaredCapabilities.has("vault:write")
    ) {
      errors.push(
        `${itemPath}.renderer capabilities require manifest capability "vault:write".`,
      );
    }
    validateExportCapabilities(
      item.exportCapabilities,
      `${itemPath}.exportCapabilities`,
      errors,
    );
    if (!isBoundedString(item.agentDescription, 4096, false, true)) {
      errors.push(
        `${itemPath}.agentDescription must be bounded non-empty text.`,
      );
    }
    for (const listName of [
      "agentReadableFields",
      "agentWritableFields",
    ] as const) {
      const value = item[listName];
      if (value === undefined) {
        continue;
      }
      if (!Array.isArray(value) || value.length > 64) {
        errors.push(
          `${itemPath}.${listName} must be an array of up to 64 field keys.`,
        );
      } else {
        const seenFields = new Set<string>();
        for (const field of value) {
          if (typeof field !== "string" || !SAFE_KEY_RE.test(field)) {
            errors.push(
              `${itemPath}.${listName} contains an invalid field key.`,
            );
          } else if (seenFields.has(field)) {
            errors.push(`${itemPath}.${listName} duplicates "${field}".`);
          }
          seenFields.add(field as string);
        }
      }
    }
    validateMigrations(
      item.migrations,
      typeof typeVersion === "number" ? typeVersion : 1,
      `${itemPath}.migrations`,
      errors,
    );
    validateStyleDefaults(
      item.styleDefaults,
      `${itemPath}.styleDefaults`,
      errors,
    );
    validateLayoutHints(item.layoutHints, `${itemPath}.layoutHints`, errors);
    if (
      item.status !== undefined &&
      item.status !== "stable" &&
      item.status !== "preview" &&
      item.status !== "deprecated"
    ) {
      errors.push(`${itemPath}.status must be stable, preview or deprecated.`);
    }
    normalized.push(item as unknown as PluginCanvasNodeContribution);
  }
  return errors.length === 0 ? { errors, canvasNodes: normalized } : { errors };
}
