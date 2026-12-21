import type { LocaleId } from "@kveria/core";
import { CANVAS_LIMITS } from "./limits.ts";
import type {
  CanvasDocument,
  CanvasJsonValue,
  CanvasNode,
  CanvasNodeStyle,
  CanvasPortDefinition,
} from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import {
  isSafeRelativeVaultPath,
  isValidCanvasColor,
  isValidCanvasId,
} from "./validation.ts";
import { BUILTIN_CANVAS_NODE_DEFINITIONS } from "./builtin-node-definitions.ts";

/** Canonical trust tiers supported by the Canvas node registry. */
export const CANVAS_NODE_TRUST_TIERS = [
  "declarative",
  "trusted",
  "sandboxed",
] as const;

/** Renderer trust tier identifier. */
export type CanvasNodeTrustTier = (typeof CANVAS_NODE_TRUST_TIERS)[number];

/** Export formats a node definition may declare support for. */
export const CANVAS_NODE_EXPORT_FORMATS = [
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

/** Node export format identifier. */
export type CanvasNodeExportFormat =
  (typeof CANVAS_NODE_EXPORT_FORMATS)[number];

/** Semantic/visual classification for a declared export capability. */
export const CANVAS_NODE_EXPORT_KINDS = [
  "semantic",
  "static-frame",
  "snapshot",
  "stream",
] as const;

/** Node export payload kind. */
export type CanvasNodeExportKind = (typeof CANVAS_NODE_EXPORT_KINDS)[number];

/** Host-mediated capabilities grantable to sandboxed UI renderers. */
export const CANVAS_SANDBOX_CAPABILITIES = [
  "node.read",
  "node.write",
  "vault.read",
  "vault.write",
  "media.read",
  "approval.request",
  "export.request",
  "action.dispatch",
] as const;

/** Sandboxed renderer bridge capability name. */
export type CanvasSandboxCapability =
  (typeof CANVAS_SANDBOX_CAPABILITIES)[number];

/** Host-provided declarative renderer views. */
export const CANVAS_DECLARATIVE_VIEWS = [
  "form",
  "table",
  "markdown",
  "image",
  "key-value",
  "controls",
] as const;

/** Declarative allowlisted view kind. */
export type CanvasDeclarativeView = (typeof CANVAS_DECLARATIVE_VIEWS)[number];

/** Allowlisted config/data field widget types. */
export const CANVAS_NODE_CONFIG_FIELD_TYPES = [
  "text",
  "textarea",
  "markdown",
  "number",
  "integer",
  "boolean",
  "select",
  "color",
] as const;

/** Declarative config/data field type. */
export type CanvasNodeConfigFieldType =
  (typeof CANVAS_NODE_CONFIG_FIELD_TYPES)[number];

/** Deterministic registry and definition validation bounds. */
export const CANVAS_NODE_REGISTRY_LIMITS = {
  maxDefinitions: 256,
  maxVersionsPerType: 16,
  maxPortsPerDirection: 32,
  maxConfigFields: 64,
  maxFieldsListed: 64,
  maxLabelChars: 128,
  maxDescriptionChars: 1024,
  maxAgentDescriptionChars: 4096,
  maxCategoryChars: 64,
  maxIconChars: 32,
  maxStringChars: 4096,
  maxJsonDepth: 16,
  maxJsonEntries: 1024,
  maxMigrations: 32,
  minSandboxTimeoutMs: 250,
  maxSandboxTimeoutMs: 30000,
  minSandboxPayloadBytes: 256,
  maxSandboxPayloadBytes: 1048576,
  maxSandboxMessagesPerSecond: 1000,
  defaultSandboxTimeoutMs: 3000,
  defaultSandboxPayloadBytes: 65536,
  defaultSandboxMessagesPerSecond: 60,
  maxIframesPerCanvas: 8,
} as const;

const SAFE_NODE_TYPE_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_KEY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_DATA_TYPE_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_CATEGORY_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_ICON_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/;
const SAFE_SERIALIZER_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const DISALLOWED_CONTROL_CHARS_RE =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/** Localized English/Chinese display text (plain text only). */
export interface CanvasLocalizedText {
  readonly en: string;
  readonly "zh-CN"?: string;
}

/** Typed input/output port declared by a node definition. */
export interface CanvasNodePortSpec {
  readonly id: string;
  readonly label?: CanvasLocalizedText;
  readonly dataType: string;
  readonly multiple?: boolean;
  readonly required?: boolean;
  readonly description?: CanvasLocalizedText;
}

/** Option entry for a declarative `select` config field. */
export interface CanvasNodeConfigOption {
  readonly value: string;
  readonly label: CanvasLocalizedText;
}

/** Declarative config/data field schema entry. */
export interface CanvasNodeConfigField {
  readonly key: string;
  readonly type: CanvasNodeConfigFieldType;
  readonly label: CanvasLocalizedText;
  readonly description?: CanvasLocalizedText;
  readonly required?: boolean;
  readonly readOnly?: boolean;
  readonly placeholder?: CanvasLocalizedText;
  readonly options?: readonly CanvasNodeConfigOption[];
  readonly min?: number;
  readonly max?: number;
  readonly maxLength?: number;
  readonly defaultValue?: CanvasJsonValue;
}

/** Declarative node configuration schema. */
export interface CanvasNodeConfigSchema {
  readonly fields: readonly CanvasNodeConfigField[];
}

/** Host-mediated declarative renderer descriptor (no plugin JS injected). */
export interface CanvasDeclarativeRendererDescriptor {
  readonly tier: "declarative";
  readonly view: CanvasDeclarativeView;
  readonly fields?: readonly string[];
  readonly readOnly?: boolean;
}

/** Trusted bundled React renderer descriptor (host-allowlisted component id). */
export interface CanvasTrustedRendererDescriptor {
  readonly tier: "trusted";
  readonly componentId: string;
  readonly bundled: boolean;
}

/** Sandboxed iframe renderer descriptor with strict capability policy. */
export interface CanvasSandboxedRendererDescriptor {
  readonly tier: "sandboxed";
  readonly entry: string;
  readonly sha256: string;
  readonly capabilities?: readonly CanvasSandboxCapability[];
  readonly timeoutMs?: number;
  readonly maxPayloadBytes?: number;
  readonly maxMessagesPerSecond?: number;
}

/** Discriminated renderer descriptor for a node definition. */
export type CanvasNodeRendererDescriptor =
  | CanvasDeclarativeRendererDescriptor
  | CanvasTrustedRendererDescriptor
  | CanvasSandboxedRendererDescriptor;

/** Declared node export capability (semantic serializer or static frame only). */
export interface CanvasNodeExportCapability {
  readonly format: CanvasNodeExportFormat;
  readonly kind: CanvasNodeExportKind;
  readonly serializer?: string;
}

/** Declarative data migration step for a node type version bump. */
export interface CanvasNodeMigration {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly renamedFields?: Readonly<Record<string, string>>;
  readonly defaultValues?: Readonly<Record<string, CanvasJsonValue>>;
  readonly removedFields?: readonly string[];
  readonly transform?: (
    data: Readonly<Record<string, unknown>>,
  ) => Record<string, unknown>;
}

/** Default size/resize hints used when creating or laying out nodes. */
export interface CanvasNodeLayoutHint {
  readonly defaultWidth?: number;
  readonly defaultHeight?: number;
  readonly minWidth?: number;
  readonly minHeight?: number;
  readonly resizable?: boolean;
}

/** Validation issue returned by a node definition data validation hook. */
export interface CanvasNodeValidationIssue {
  readonly field?: string;
  readonly message: string;
  readonly severity?: "error" | "warning";
}

/** Context passed to a node definition `validateData` hook. */
export interface CanvasNodeValidationContext {
  readonly definition: CanvasNodeDefinition;
  readonly node?: CanvasNode;
}

/** Optional runtime data validation hook for bundled/programmatic definitions. */
export type CanvasNodeValidationHook = (
  data: Readonly<Record<string, unknown>>,
  context: CanvasNodeValidationContext,
) => readonly CanvasNodeValidationIssue[];

/** Complete typed node definition contract shared by host, plugins and Agents. */
export interface CanvasNodeDefinition {
  readonly type: string;
  readonly typeVersion: number;
  readonly label: CanvasLocalizedText;
  readonly description?: CanvasLocalizedText;
  readonly category: string;
  readonly icon: string;
  readonly inputs: readonly CanvasNodePortSpec[];
  readonly outputs: readonly CanvasNodePortSpec[];
  readonly configSchema: CanvasNodeConfigSchema;
  readonly defaultData: Readonly<Record<string, CanvasJsonValue>>;
  readonly validateData?: CanvasNodeValidationHook;
  readonly renderer: CanvasNodeRendererDescriptor;
  readonly exportCapabilities: readonly CanvasNodeExportCapability[];
  readonly agentDescription: string;
  readonly agentReadableFields?: readonly string[];
  readonly agentWritableFields?: readonly string[];
  readonly migrations?: readonly CanvasNodeMigration[];
  readonly styleDefaults?: CanvasNodeStyle;
  readonly layoutHints?: CanvasNodeLayoutHint;
  readonly status?: "stable" | "preview" | "deprecated";
}

/** Validation report for a candidate `CanvasNodeDefinition`. */
export interface CanvasNodeDefinitionValidationReport {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

/** Validation report for node data against a definition schema/hook. */
export interface CanvasNodeDataValidationReport {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

/** Result of registering a node definition in a registry. */
export interface CanvasNodeRegistrationResult {
  readonly definition: CanvasNodeDefinition;
  readonly key: string;
}

/** Resolution result for a persisted node against a registry. */
export interface CanvasNodeResolution {
  readonly definition: CanvasNodeDefinition | null;
  readonly key: string;
  readonly exact: boolean;
  readonly unknown: boolean;
  readonly migrated: boolean;
  readonly migratedData: Readonly<Record<string, unknown>>;
  readonly fromVersion: number;
  readonly toVersion: number | null;
  readonly reason?: string;
}

/** Deterministic Agent-readable node type descriptor without executable fields. */
export interface CanvasAgentNodeDescriptor {
  readonly type: string;
  readonly typeVersion: number;
  readonly label: string;
  readonly category: string;
  readonly description: string;
  readonly agentDescription: string;
  readonly trustTier: CanvasNodeTrustTier;
  readonly inputs: readonly {
    readonly id: string;
    readonly dataType: string;
    readonly required: boolean;
  }[];
  readonly outputs: readonly {
    readonly id: string;
    readonly dataType: string;
    readonly required: boolean;
  }[];
  readonly readableFields: readonly string[];
  readonly writableFields: readonly string[];
  readonly exportFormats: readonly CanvasNodeExportFormat[];
  readonly defaultData: Readonly<Record<string, CanvasJsonValue>>;
}

/** Export capability compatibility report for a whole document. */
export interface CanvasExportCapabilityReport {
  readonly format: CanvasNodeExportFormat;
  readonly supported: boolean;
  readonly unsupportedNodes: readonly {
    readonly nodeId: string;
    readonly type: string;
    readonly typeVersion: number;
    readonly reason: string;
  }[];
  readonly warnings: readonly string[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasForbiddenKeys(value: unknown, depth = 0): boolean {
  if (depth > 24) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeys(item, depth + 1));
  }
  if (!isPlainRecord(value)) {
    return false;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      return true;
    }
    if (hasForbiddenKeys(child, depth + 1)) {
      return true;
    }
  }
  return false;
}

function isSafeJsonValue(value: unknown, depth = 0): boolean {
  if (depth > CANVAS_NODE_REGISTRY_LIMITS.maxJsonDepth) {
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
    return (
      value.length <= CANVAS_LIMITS.maxTextChars &&
      !DISALLOWED_CONTROL_CHARS_RE.test(value)
    );
  }
  if (Array.isArray(value)) {
    return (
      value.length <= CANVAS_NODE_REGISTRY_LIMITS.maxJsonEntries &&
      value.every((item) => isSafeJsonValue(item, depth + 1))
    );
  }
  if (isPlainRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length > CANVAS_NODE_REGISTRY_LIMITS.maxJsonEntries) {
      return false;
    }
    for (const [key, child] of entries) {
      if (FORBIDDEN_KEYS.has(key) || key.length === 0 || key.length > 128) {
        return false;
      }
      if (!isSafeJsonValue(child, depth + 1)) {
        return false;
      }
    }
    return true;
  }
  return false;
}

function isLocalizedText(
  value: unknown,
  allowNewlines = false,
  maxChars: number = CANVAS_NODE_REGISTRY_LIMITS.maxLabelChars,
): value is CanvasLocalizedText {
  if (!isPlainRecord(value)) {
    return false;
  }
  for (const key of Object.keys(value)) {
    if (key !== "en" && key !== "zh-CN") {
      return false;
    }
  }
  const en = value.en;
  if (
    typeof en !== "string" ||
    en.trim().length === 0 ||
    en.length > maxChars ||
    (!allowNewlines && CONTROL_CHARS_RE.test(en))
  ) {
    return false;
  }
  if (value["zh-CN"] !== undefined) {
    const zh = value["zh-CN"];
    if (
      typeof zh !== "string" ||
      zh.trim().length === 0 ||
      zh.length > maxChars ||
      (!allowNewlines && CONTROL_CHARS_RE.test(zh))
    ) {
      return false;
    }
  }
  return true;
}

function isSafePlainString(
  value: unknown,
  options: {
    readonly allowEmpty?: boolean;
    readonly allowNewlines?: boolean;
    readonly maxChars: number;
  },
): value is string {
  if (typeof value !== "string") {
    return false;
  }
  if (!options.allowEmpty && value.trim().length === 0) {
    return false;
  }
  if (value.length > options.maxChars) {
    return false;
  }
  if (
    options.allowNewlines === true
      ? DISALLOWED_CONTROL_CHARS_RE.test(value)
      : CONTROL_CHARS_RE.test(value)
  ) {
    return false;
  }
  return true;
}

function pushError(errors: string[], path: string, message: string): void {
  errors.push(`${path} ${message}`);
}

function validateStyleDefaults(
  raw: unknown,
  errors: string[],
): CanvasNodeStyle | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    errors.push("styleDefaults must be an object.");
    return undefined;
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
      errors.push(`styleDefaults contains unknown key "${key}".`);
    }
  }
  const out: {
    fill?: string;
    stroke?: string;
    textColor?: string;
    opacity?: number;
    strokeWidth?: number;
    fontSize?: number;
  } = {};
  for (const key of ["fill", "stroke", "textColor"] as const) {
    if (raw[key] !== undefined) {
      if (!isValidCanvasColor(raw[key])) {
        errors.push(`styleDefaults.${key} must be a safe allowlisted color.`);
      } else {
        out[key] = raw[key] as string;
      }
    }
  }
  if (raw.opacity !== undefined) {
    if (
      typeof raw.opacity !== "number" ||
      !Number.isFinite(raw.opacity) ||
      raw.opacity < 0 ||
      raw.opacity > 1
    ) {
      errors.push("styleDefaults.opacity must be between 0 and 1.");
    } else {
      out.opacity = raw.opacity;
    }
  }
  if (raw.strokeWidth !== undefined) {
    if (
      typeof raw.strokeWidth !== "number" ||
      !Number.isFinite(raw.strokeWidth) ||
      raw.strokeWidth < 0 ||
      raw.strokeWidth > 64
    ) {
      errors.push("styleDefaults.strokeWidth must be between 0 and 64.");
    } else {
      out.strokeWidth = raw.strokeWidth;
    }
  }
  if (raw.fontSize !== undefined) {
    if (
      typeof raw.fontSize !== "number" ||
      !Number.isFinite(raw.fontSize) ||
      raw.fontSize < 6 ||
      raw.fontSize > 200
    ) {
      errors.push("styleDefaults.fontSize must be between 6 and 200.");
    } else {
      out.fontSize = raw.fontSize;
    }
  }
  return out;
}

function validateLayoutHints(
  raw: unknown,
  errors: string[],
): CanvasNodeLayoutHint | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    errors.push("layoutHints must be an object.");
    return undefined;
  }
  const allowed = new Set([
    "defaultWidth",
    "defaultHeight",
    "minWidth",
    "minHeight",
    "resizable",
  ]);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      errors.push(`layoutHints contains unknown key "${key}".`);
    }
  }
  const out: {
    defaultWidth?: number;
    defaultHeight?: number;
    minWidth?: number;
    minHeight?: number;
    resizable?: boolean;
  } = {};
  for (const key of [
    "defaultWidth",
    "defaultHeight",
    "minWidth",
    "minHeight",
  ] as const) {
    const value = raw[key];
    if (value !== undefined) {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 1 ||
        value > CANVAS_LIMITS.maxNodeSize
      ) {
        errors.push(
          `layoutHints.${key} must be between 1 and ${CANVAS_LIMITS.maxNodeSize}.`,
        );
      } else {
        out[key] = value;
      }
    }
  }
  if (raw.resizable !== undefined) {
    if (typeof raw.resizable !== "boolean") {
      errors.push("layoutHints.resizable must be a boolean.");
    } else {
      out.resizable = raw.resizable;
    }
  }
  if (
    out.defaultWidth !== undefined &&
    out.minWidth !== undefined &&
    out.minWidth > out.defaultWidth
  ) {
    errors.push("layoutHints.minWidth must not exceed defaultWidth.");
  }
  if (
    out.defaultHeight !== undefined &&
    out.minHeight !== undefined &&
    out.minHeight > out.defaultHeight
  ) {
    errors.push("layoutHints.minHeight must not exceed defaultHeight.");
  }
  return out;
}

function validatePortList(
  raw: unknown,
  label: "inputs" | "outputs",
  seenIds: Set<string>,
  errors: string[],
): readonly CanvasNodePortSpec[] {
  if (!Array.isArray(raw)) {
    errors.push(`${label} must be an array.`);
    return [];
  }
  if (raw.length > CANVAS_NODE_REGISTRY_LIMITS.maxPortsPerDirection) {
    errors.push(
      `${label} must not exceed ${CANVAS_NODE_REGISTRY_LIMITS.maxPortsPerDirection} ports.`,
    );
  }
  const ports: CanvasNodePortSpec[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const path = `${label}[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${path} must be an object.`);
      continue;
    }
    if (!isValidCanvasId(item.id)) {
      errors.push(`${path}.id must be a valid port id.`);
      continue;
    }
    if (seenIds.has(item.id)) {
      errors.push(`${path}.id duplicates port id "${item.id}".`);
      continue;
    }
    seenIds.add(item.id);
    if (
      typeof item.dataType !== "string" ||
      !SAFE_DATA_TYPE_RE.test(item.dataType)
    ) {
      errors.push(`${path}.dataType must be a safe type token.`);
    }
    if (
      item.label !== undefined &&
      !isLocalizedText(
        item.label,
        false,
        CANVAS_NODE_REGISTRY_LIMITS.maxLabelChars,
      )
    ) {
      errors.push(`${path}.label must be a localized label.`);
    }
    if (item.multiple !== undefined && typeof item.multiple !== "boolean") {
      errors.push(`${path}.multiple must be a boolean.`);
    }
    if (item.required !== undefined && typeof item.required !== "boolean") {
      errors.push(`${path}.required must be a boolean.`);
    }
    if (
      item.description !== undefined &&
      !isLocalizedText(
        item.description,
        true,
        CANVAS_NODE_REGISTRY_LIMITS.maxDescriptionChars,
      )
    ) {
      errors.push(`${path}.description must be localized plain text.`);
    }
    ports.push({
      id: item.id,
      dataType: typeof item.dataType === "string" ? item.dataType : "any",
      ...(item.label !== undefined
        ? { label: item.label as CanvasLocalizedText }
        : {}),
      ...(typeof item.multiple === "boolean"
        ? { multiple: item.multiple }
        : {}),
      ...(typeof item.required === "boolean"
        ? { required: item.required }
        : {}),
      ...(item.description !== undefined
        ? { description: item.description as CanvasLocalizedText }
        : {}),
    });
  }
  return ports;
}

function validateConfigFieldValue(
  field: CanvasNodeConfigField,
  value: unknown,
  path: string,
  errors: string[],
): void {
  switch (field.type) {
    case "text":
    case "textarea":
    case "markdown":
    case "color": {
      if (
        !isSafePlainString(value, {
          allowEmpty: true,
          allowNewlines: field.type !== "text" && field.type !== "color",
          maxChars:
            field.maxLength ??
            (field.type === "text" ? 512 : CANVAS_LIMITS.maxTextChars),
        })
      ) {
        errors.push(`${path} must be a valid ${field.type} string.`);
        return;
      }
      if (
        field.type === "color" &&
        value.length > 0 &&
        !isValidCanvasColor(value)
      ) {
        errors.push(`${path} must be a safe allowlisted color.`);
      }
      if (field.maxLength !== undefined && value.length > field.maxLength) {
        errors.push(`${path} exceeds maxLength ${field.maxLength}.`);
      }
      return;
    }
    case "number":
    case "integer": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        errors.push(`${path} must be a finite number.`);
        return;
      }
      if (field.type === "integer" && !Number.isInteger(value)) {
        errors.push(`${path} must be an integer.`);
      }
      if (field.min !== undefined && value < field.min) {
        errors.push(`${path} must be >= ${field.min}.`);
      }
      if (field.max !== undefined && value > field.max) {
        errors.push(`${path} must be <= ${field.max}.`);
      }
      return;
    }
    case "boolean": {
      if (typeof value !== "boolean") {
        errors.push(`${path} must be a boolean.`);
      }
      return;
    }
    case "select": {
      if (typeof value !== "string") {
        errors.push(`${path} must be a string option value.`);
        return;
      }
      if (!(field.options ?? []).some((option) => option.value === value)) {
        errors.push(`${path} must match a declared select option.`);
      }
      return;
    }
  }
}

function validateConfigSchema(
  raw: unknown,
  errors: string[],
): readonly CanvasNodeConfigField[] {
  if (!isPlainRecord(raw)) {
    errors.push("configSchema must be an object.");
    return [];
  }
  for (const key of Object.keys(raw)) {
    if (key !== "fields") {
      errors.push(`configSchema contains unknown key "${key}".`);
    }
  }
  if (!Array.isArray(raw.fields)) {
    errors.push("configSchema.fields must be an array.");
    return [];
  }
  if (raw.fields.length > CANVAS_NODE_REGISTRY_LIMITS.maxConfigFields) {
    errors.push(
      `configSchema.fields must not exceed ${CANVAS_NODE_REGISTRY_LIMITS.maxConfigFields} fields.`,
    );
  }
  const seenKeys = new Set<string>();
  const fields: CanvasNodeConfigField[] = [];
  for (let index = 0; index < raw.fields.length; index += 1) {
    const item = raw.fields[index];
    const path = `configSchema.fields[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${path} must be an object.`);
      continue;
    }
    if (typeof item.key !== "string" || !SAFE_KEY_RE.test(item.key)) {
      errors.push(`${path}.key must be a safe field key.`);
      continue;
    }
    if (seenKeys.has(item.key)) {
      errors.push(`${path}.key duplicates "${item.key}".`);
      continue;
    }
    seenKeys.add(item.key);
    if (
      typeof item.type !== "string" ||
      !(CANVAS_NODE_CONFIG_FIELD_TYPES as readonly string[]).includes(item.type)
    ) {
      errors.push(`${path}.type is not a supported config field type.`);
      continue;
    }
    if (
      !isLocalizedText(
        item.label,
        false,
        CANVAS_NODE_REGISTRY_LIMITS.maxLabelChars,
      )
    ) {
      errors.push(`${path}.label must be a localized label.`);
    }
    if (
      item.description !== undefined &&
      !isLocalizedText(
        item.description,
        true,
        CANVAS_NODE_REGISTRY_LIMITS.maxDescriptionChars,
      )
    ) {
      errors.push(`${path}.description must be localized plain text.`);
    }
    if (
      item.placeholder !== undefined &&
      !isLocalizedText(
        item.placeholder,
        false,
        CANVAS_NODE_REGISTRY_LIMITS.maxLabelChars,
      )
    ) {
      errors.push(`${path}.placeholder must be localized plain text.`);
    }
    if (item.required !== undefined && typeof item.required !== "boolean") {
      errors.push(`${path}.required must be a boolean.`);
    }
    if (item.readOnly !== undefined && typeof item.readOnly !== "boolean") {
      errors.push(`${path}.readOnly must be a boolean.`);
    }
    if (item.maxLength !== undefined) {
      if (
        typeof item.maxLength !== "number" ||
        !Number.isInteger(item.maxLength) ||
        item.maxLength < 1 ||
        item.maxLength > CANVAS_LIMITS.maxTextChars
      ) {
        errors.push(`${path}.maxLength must be an integer within text limits.`);
      }
    }
    for (const bound of ["min", "max"] as const) {
      const value = item[bound];
      if (
        value !== undefined &&
        (typeof value !== "number" || !Number.isFinite(value))
      ) {
        errors.push(`${path}.${bound} must be a finite number.`);
      }
    }
    if (
      typeof item.min === "number" &&
      typeof item.max === "number" &&
      item.min > item.max
    ) {
      errors.push(`${path}.min must not exceed max.`);
    }
    let options: CanvasNodeConfigOption[] | undefined;
    if (item.options !== undefined) {
      if (item.type !== "select") {
        errors.push(`${path}.options is only valid for select fields.`);
      }
      if (!Array.isArray(item.options) || item.options.length === 0) {
        errors.push(`${path}.options must be a non-empty array.`);
      } else {
        options = [];
        const seenValues = new Set<string>();
        for (
          let optionIndex = 0;
          optionIndex < item.options.length;
          optionIndex += 1
        ) {
          const rawOption = item.options[optionIndex];
          const optionPath = `${path}.options[${optionIndex}]`;
          if (!isPlainRecord(rawOption)) {
            errors.push(`${optionPath} must be an object.`);
            continue;
          }
          if (
            !isSafePlainString(rawOption.value, {
              allowEmpty: false,
              maxChars: 128,
            })
          ) {
            errors.push(`${optionPath}.value must be a safe non-empty string.`);
            continue;
          }
          if (seenValues.has(rawOption.value)) {
            errors.push(`${optionPath}.value duplicates "${rawOption.value}".`);
            continue;
          }
          seenValues.add(rawOption.value);
          if (
            !isLocalizedText(
              rawOption.label,
              false,
              CANVAS_NODE_REGISTRY_LIMITS.maxLabelChars,
            )
          ) {
            errors.push(`${optionPath}.label must be a localized label.`);
          }
          options.push({
            value: rawOption.value,
            label: rawOption.label as CanvasLocalizedText,
          });
        }
      }
    } else if (item.type === "select") {
      errors.push(`${path}.options is required for select fields.`);
    }
    const field: CanvasNodeConfigField = {
      key: item.key,
      type: item.type as CanvasNodeConfigFieldType,
      label: isLocalizedText(item.label) ? item.label : { en: item.key },
      ...(item.description !== undefined &&
      isLocalizedText(item.description, true)
        ? { description: item.description }
        : {}),
      ...(typeof item.required === "boolean"
        ? { required: item.required }
        : {}),
      ...(typeof item.readOnly === "boolean"
        ? { readOnly: item.readOnly }
        : {}),
      ...(item.placeholder !== undefined && isLocalizedText(item.placeholder)
        ? { placeholder: item.placeholder }
        : {}),
      ...(options !== undefined ? { options } : {}),
      ...(typeof item.min === "number" ? { min: item.min } : {}),
      ...(typeof item.max === "number" ? { max: item.max } : {}),
      ...(typeof item.maxLength === "number"
        ? { maxLength: item.maxLength }
        : {}),
      ...(isSafeJsonValue(item.defaultValue)
        ? { defaultValue: item.defaultValue as CanvasJsonValue }
        : {}),
    };
    if (item.defaultValue !== undefined) {
      if (!isSafeJsonValue(item.defaultValue)) {
        errors.push(`${path}.defaultValue must be safe JSON.`);
      } else {
        validateConfigFieldValue(
          field,
          item.defaultValue,
          `${path}.defaultValue`,
          errors,
        );
      }
    }
    fields.push(field);
  }
  return fields;
}

function validateRenderer(
  raw: unknown,
  configKeys: ReadonlySet<string>,
  errors: string[],
): CanvasNodeRendererDescriptor | null {
  if (!isPlainRecord(raw)) {
    errors.push("renderer must be an object.");
    return null;
  }
  const tier = raw.tier;
  if (
    typeof tier !== "string" ||
    !(CANVAS_NODE_TRUST_TIERS as readonly string[]).includes(tier)
  ) {
    errors.push("renderer.tier must be declarative, trusted or sandboxed.");
    return null;
  }
  if (tier === "declarative") {
    if (
      typeof raw.view !== "string" ||
      !(CANVAS_DECLARATIVE_VIEWS as readonly string[]).includes(raw.view)
    ) {
      errors.push("renderer.view must be a supported declarative view.");
      return null;
    }
    let fields: string[] | undefined;
    if (raw.fields !== undefined) {
      if (!Array.isArray(raw.fields)) {
        errors.push("renderer.fields must be an array of field keys.");
      } else {
        fields = [];
        const seen = new Set<string>();
        for (const field of raw.fields) {
          if (typeof field !== "string" || !SAFE_KEY_RE.test(field)) {
            errors.push("renderer.fields contains an invalid field key.");
            continue;
          }
          if (!configKeys.has(field)) {
            errors.push(
              `renderer.fields references undeclared config field "${field}".`,
            );
            continue;
          }
          if (seen.has(field)) {
            errors.push(`renderer.fields duplicates "${field}".`);
            continue;
          }
          seen.add(field);
          fields.push(field);
        }
      }
    }
    if (raw.readOnly !== undefined && typeof raw.readOnly !== "boolean") {
      errors.push("renderer.readOnly must be a boolean.");
    }
    return {
      tier: "declarative",
      view: raw.view as CanvasDeclarativeView,
      ...(fields !== undefined ? { fields } : {}),
      ...(typeof raw.readOnly === "boolean" ? { readOnly: raw.readOnly } : {}),
    };
  }
  if (tier === "trusted") {
    if (
      typeof raw.componentId !== "string" ||
      !SAFE_SERIALIZER_RE.test(raw.componentId)
    ) {
      errors.push("renderer.componentId must be a safe component token.");
      return null;
    }
    if (raw.bundled !== true) {
      errors.push("Trusted renderers must be bundled host components.");
    }
    return {
      tier: "trusted",
      componentId: raw.componentId,
      bundled: raw.bundled === true,
    };
  }
  if (
    typeof raw.entry !== "string" ||
    !isSafeRelativeVaultPath(raw.entry) ||
    !/\.html?$/i.test(raw.entry)
  ) {
    errors.push(
      "renderer.entry must be a safe relative .html asset path inside the package.",
    );
  }
  if (typeof raw.sha256 !== "string" || !SHA256_RE.test(raw.sha256)) {
    errors.push("renderer.sha256 must be a 64-character SHA-256 hex digest.");
  }
  let capabilities: CanvasSandboxCapability[] | undefined;
  if (raw.capabilities !== undefined) {
    if (!Array.isArray(raw.capabilities)) {
      errors.push("renderer.capabilities must be an array.");
    } else {
      capabilities = [];
      const seen = new Set<string>();
      for (const capability of raw.capabilities) {
        if (
          typeof capability !== "string" ||
          !(CANVAS_SANDBOX_CAPABILITIES as readonly string[]).includes(
            capability,
          )
        ) {
          errors.push(
            `renderer.capabilities contains unsupported capability "${String(capability)}".`,
          );
          continue;
        }
        if (seen.has(capability)) {
          errors.push(`renderer.capabilities duplicates "${capability}".`);
          continue;
        }
        seen.add(capability);
        capabilities.push(capability as CanvasSandboxCapability);
      }
    }
  }
  for (const [key, min, max] of [
    [
      "timeoutMs",
      CANVAS_NODE_REGISTRY_LIMITS.minSandboxTimeoutMs,
      CANVAS_NODE_REGISTRY_LIMITS.maxSandboxTimeoutMs,
    ],
    [
      "maxPayloadBytes",
      CANVAS_NODE_REGISTRY_LIMITS.minSandboxPayloadBytes,
      CANVAS_NODE_REGISTRY_LIMITS.maxSandboxPayloadBytes,
    ],
    [
      "maxMessagesPerSecond",
      1,
      CANVAS_NODE_REGISTRY_LIMITS.maxSandboxMessagesPerSecond,
    ],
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
        `renderer.${key} must be an integer between ${min} and ${max}.`,
      );
    }
  }
  return {
    tier: "sandboxed",
    entry: typeof raw.entry === "string" ? raw.entry : "",
    sha256: typeof raw.sha256 === "string" ? raw.sha256.toLowerCase() : "",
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

function validateExportCapabilities(
  raw: unknown,
  errors: string[],
): readonly CanvasNodeExportCapability[] {
  if (!Array.isArray(raw)) {
    errors.push("exportCapabilities must be an array.");
    return [];
  }
  if (raw.length > CANVAS_NODE_EXPORT_FORMATS.length) {
    errors.push("exportCapabilities declares too many formats.");
  }
  const out: CanvasNodeExportCapability[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const path = `exportCapabilities[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${path} must be an object.`);
      continue;
    }
    if (
      typeof item.format !== "string" ||
      !(CANVAS_NODE_EXPORT_FORMATS as readonly string[]).includes(item.format)
    ) {
      errors.push(`${path}.format is not supported.`);
      continue;
    }
    if (seen.has(item.format)) {
      errors.push(`${path}.format duplicates "${item.format}".`);
      continue;
    }
    seen.add(item.format);
    if (
      typeof item.kind !== "string" ||
      !(CANVAS_NODE_EXPORT_KINDS as readonly string[]).includes(item.kind)
    ) {
      errors.push(`${path}.kind is not supported.`);
      continue;
    }
    if (
      item.serializer !== undefined &&
      (typeof item.serializer !== "string" ||
        !SAFE_SERIALIZER_RE.test(item.serializer))
    ) {
      errors.push(`${path}.serializer must be a safe serializer id.`);
    }
    out.push({
      format: item.format as CanvasNodeExportFormat,
      kind: item.kind as CanvasNodeExportKind,
      ...(typeof item.serializer === "string"
        ? { serializer: item.serializer }
        : {}),
    });
  }
  return out;
}

function validateMigrations(
  raw: unknown,
  typeVersion: number,
  errors: string[],
): readonly CanvasNodeMigration[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    errors.push("migrations must be an array.");
    return [];
  }
  if (raw.length > CANVAS_NODE_REGISTRY_LIMITS.maxMigrations) {
    errors.push("migrations declare too many steps.");
  }
  const out: CanvasNodeMigration[] = [];
  const seenFrom = new Set<number>();
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const path = `migrations[${index}]`;
    if (!isPlainRecord(item)) {
      errors.push(`${path} must be an object.`);
      continue;
    }
    const fromVersion = item.fromVersion;
    const toVersion = item.toVersion;
    if (
      typeof fromVersion !== "number" ||
      !Number.isInteger(fromVersion) ||
      fromVersion < 1 ||
      fromVersion >= typeVersion
    ) {
      errors.push(`${path}.fromVersion must be below typeVersion.`);
      continue;
    }
    if (
      typeof toVersion !== "number" ||
      !Number.isInteger(toVersion) ||
      toVersion <= fromVersion ||
      toVersion > typeVersion
    ) {
      errors.push(
        `${path}.toVersion must be between fromVersion+1 and typeVersion.`,
      );
      continue;
    }
    if (seenFrom.has(fromVersion)) {
      errors.push(`${path}.fromVersion duplicates ${fromVersion}.`);
      continue;
    }
    seenFrom.add(fromVersion);
    let renamedFields: Record<string, string> | undefined;
    if (item.renamedFields !== undefined) {
      if (!isPlainRecord(item.renamedFields)) {
        errors.push(`${path}.renamedFields must be an object.`);
      } else {
        renamedFields = {};
        for (const [fromKey, toKey] of Object.entries(item.renamedFields)) {
          if (!SAFE_KEY_RE.test(fromKey)) {
            errors.push(
              `${path}.renamedFields contains invalid field "${fromKey}".`,
            );
            continue;
          }
          if (typeof toKey !== "string" || !SAFE_KEY_RE.test(toKey)) {
            errors.push(
              `${path}.renamedFields["${fromKey}"] must be a safe field key.`,
            );
            continue;
          }
          renamedFields[fromKey] = toKey;
        }
      }
    }
    let defaultValues: Record<string, CanvasJsonValue> | undefined;
    if (item.defaultValues !== undefined) {
      if (
        !isSafeJsonValue(item.defaultValues) ||
        !isPlainRecord(item.defaultValues)
      ) {
        errors.push(`${path}.defaultValues must be a safe JSON object.`);
      } else {
        defaultValues = item.defaultValues as Record<string, CanvasJsonValue>;
        for (const key of Object.keys(defaultValues)) {
          if (!SAFE_KEY_RE.test(key)) {
            errors.push(`${path}.defaultValues contains invalid key "${key}".`);
          }
        }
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
        errors.push(
          `${path}.removedFields must be an array of safe field keys.`,
        );
      } else {
        removedFields = [...(item.removedFields as string[])];
      }
    }
    if (item.transform !== undefined && typeof item.transform !== "function") {
      errors.push(`${path}.transform must be a function when provided.`);
    }
    out.push({
      fromVersion,
      toVersion,
      ...(renamedFields !== undefined ? { renamedFields } : {}),
      ...(defaultValues !== undefined ? { defaultValues } : {}),
      ...(removedFields !== undefined ? { removedFields } : {}),
      ...(typeof item.transform === "function"
        ? { transform: item.transform as CanvasNodeMigration["transform"] }
        : {}),
    });
  }
  out.sort((a, b) => a.fromVersion - b.fromVersion);
  return out;
}

/**
 * Validates a candidate `CanvasNodeDefinition` across identity, ports,
 * declarative schema, renderer/trust policy, export capabilities, Agent
 * contract, migrations, style/layout hints and safe JSON defaults.
 *
 * @param raw Candidate definition object.
 * @returns Validation report with path-scoped errors.
 */
export function validateCanvasNodeDefinition(
  raw: unknown,
): CanvasNodeDefinitionValidationReport {
  const errors: string[] = [];
  if (!isPlainRecord(raw)) {
    return { valid: false, errors: ["definition must be an object."] };
  }
  if (hasForbiddenKeys(raw)) {
    return {
      valid: false,
      errors: ["definition contains forbidden prototype key."],
    };
  }
  if (typeof raw.type !== "string" || !SAFE_NODE_TYPE_RE.test(raw.type)) {
    errors.push("type must be a safe node type token.");
  }
  const typeVersion = raw.typeVersion;
  if (
    typeof typeVersion !== "number" ||
    !Number.isInteger(typeVersion) ||
    typeVersion < 1 ||
    typeVersion > 100000
  ) {
    errors.push("typeVersion must be a positive integer.");
  }
  if (
    !isLocalizedText(
      raw.label,
      false,
      CANVAS_NODE_REGISTRY_LIMITS.maxLabelChars,
    )
  ) {
    errors.push("label must be a localized English/zh-CN label.");
  }
  if (
    raw.description !== undefined &&
    !isLocalizedText(
      raw.description,
      true,
      CANVAS_NODE_REGISTRY_LIMITS.maxDescriptionChars,
    )
  ) {
    errors.push("description must be localized plain text.");
  }
  if (
    typeof raw.category !== "string" ||
    !SAFE_CATEGORY_RE.test(raw.category)
  ) {
    errors.push("category must be a safe category token.");
  }
  if (typeof raw.icon !== "string" || !SAFE_ICON_RE.test(raw.icon)) {
    errors.push("icon must be a safe icon token.");
  }
  const seenPortIds = new Set<string>();
  validatePortList(raw.inputs, "inputs", seenPortIds, errors);
  validatePortList(raw.outputs, "outputs", seenPortIds, errors);
  const configFields = validateConfigSchema(raw.configSchema, errors);
  const configKeys = new Set(configFields.map((field) => field.key));
  if (!isPlainRecord(raw.defaultData) || !isSafeJsonValue(raw.defaultData)) {
    errors.push("defaultData must be a safe JSON object.");
  } else {
    for (const field of configFields) {
      const value = raw.defaultData[field.key];
      if (value === undefined) {
        if (field.required === true) {
          pushError(
            errors,
            `defaultData.${field.key}`,
            "is required by configSchema.",
          );
        }
      } else {
        validateConfigFieldValue(
          field,
          value,
          `defaultData.${field.key}`,
          errors,
        );
      }
    }
  }
  if (
    raw.validateData !== undefined &&
    typeof raw.validateData !== "function"
  ) {
    errors.push("validateData must be a function when provided.");
  }
  validateRenderer(raw.renderer, configKeys, errors);
  validateExportCapabilities(raw.exportCapabilities, errors);
  if (
    !isSafePlainString(raw.agentDescription, {
      allowEmpty: false,
      allowNewlines: true,
      maxChars: CANVAS_NODE_REGISTRY_LIMITS.maxAgentDescriptionChars,
    })
  ) {
    errors.push("agentDescription must be non-empty safe text.");
  }
  for (const listName of [
    "agentReadableFields",
    "agentWritableFields",
  ] as const) {
    const value = raw[listName];
    if (value === undefined) {
      continue;
    }
    if (!Array.isArray(value)) {
      errors.push(`${listName} must be an array of safe field keys.`);
      continue;
    }
    if (value.length > CANVAS_NODE_REGISTRY_LIMITS.maxFieldsListed) {
      errors.push(`${listName} declares too many fields.`);
    }
    const seenFields = new Set<string>();
    for (const field of value) {
      if (typeof field !== "string" || !SAFE_KEY_RE.test(field)) {
        errors.push(`${listName} contains invalid field key.`);
        continue;
      }
      if (seenFields.has(field)) {
        errors.push(`${listName} duplicates "${field}".`);
      }
      seenFields.add(field);
    }
  }
  validateMigrations(
    raw.migrations,
    typeof typeVersion === "number" ? typeVersion : 1,
    errors,
  );
  validateStyleDefaults(raw.styleDefaults, errors);
  validateLayoutHints(raw.layoutHints, errors);
  if (
    raw.status !== undefined &&
    raw.status !== "stable" &&
    raw.status !== "preview" &&
    raw.status !== "deprecated"
  ) {
    errors.push("status must be stable, preview or deprecated.");
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Resolves localized text for a locale with English fallback.
 *
 * @param text Localized text record.
 * @param locale Active locale id.
 * @returns Localized string.
 */
export function resolveCanvasLocalizedText(
  text: CanvasLocalizedText,
  locale: LocaleId,
): string {
  if (locale === "zh-CN" && text["zh-CN"] !== undefined) {
    return text["zh-CN"];
  }
  return text.en;
}

/**
 * Converts a definition's inputs/outputs into persisted port descriptors.
 *
 * @param definition Node definition.
 * @returns Deterministic input then output port descriptors.
 */
export function resolveCanvasNodeDefaultPorts(
  definition: CanvasNodeDefinition,
): readonly CanvasPortDefinition[] {
  const ports: CanvasPortDefinition[] = [];
  for (const port of definition.inputs) {
    ports.push({
      id: port.id,
      direction: "input",
      dataType: port.dataType,
      ...(port.label !== undefined
        ? { label: resolveCanvasLocalizedText(port.label, "en") }
        : {}),
      ...(port.multiple !== undefined ? { multiple: port.multiple } : {}),
    });
  }
  for (const port of definition.outputs) {
    ports.push({
      id: port.id,
      direction: "output",
      dataType: port.dataType,
      ...(port.label !== undefined
        ? { label: resolveCanvasLocalizedText(port.label, "en") }
        : {}),
      ...(port.multiple !== undefined ? { multiple: port.multiple } : {}),
    });
  }
  return ports;
}

/**
 * Validates node data against declarative config schema fields and any custom
 * `validateData` hook. Unknown extra data fields are preserved.
 *
 * @param definition Node definition.
 * @param data Candidate node data record.
 * @param context Optional persisted node context.
 * @returns Validation report with errors and warnings.
 */
export function validateCanvasNodeData(
  definition: CanvasNodeDefinition,
  data: Readonly<Record<string, unknown>>,
  context?: { readonly node?: CanvasNode },
): CanvasNodeDataValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isPlainRecord(data)) {
    return {
      valid: false,
      errors: ["data must be an object."],
      warnings,
    };
  }
  if (hasForbiddenKeys(data)) {
    return {
      valid: false,
      errors: ["data contains forbidden prototype key."],
      warnings,
    };
  }
  for (const field of definition.configSchema.fields) {
    const value = data[field.key];
    if (value === undefined) {
      if (field.required === true) {
        errors.push(`data.${field.key} is required.`);
      }
      continue;
    }
    validateConfigFieldValue(field, value, `data.${field.key}`, errors);
  }
  if (definition.validateData !== undefined) {
    try {
      const issues = definition.validateData(data, {
        definition,
        ...(context?.node !== undefined ? { node: context.node } : {}),
      });
      for (const issue of issues) {
        if (issue.severity === "warning") {
          warnings.push(issue.message);
        } else {
          errors.push(
            issue.field !== undefined
              ? `${issue.field}: ${issue.message}`
              : issue.message,
          );
        }
      }
    } catch (error: unknown) {
      errors.push(
        `validateData hook failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return { valid: errors.length === 0, errors, warnings };
}

function cloneJsonRecord(
  record: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (FORBIDDEN_KEYS.has(key)) {
      continue;
    }
    out[key] =
      value !== null && typeof value === "object"
        ? (JSON.parse(JSON.stringify(value)) as unknown)
        : value;
  }
  return out;
}

/**
 * Runs a deterministic sequence of declarative migrations from `fromVersion`
 * to a definition's current `typeVersion`.
 *
 * @param definition Target node definition.
 * @param fromVersion Persisted node type version.
 * @param data Persisted node data.
 * @returns Migrated data plus metadata.
 * @throws {CanvasDocumentError} If no complete migration chain exists.
 */
export function migrateCanvasNodeData(
  definition: CanvasNodeDefinition,
  fromVersion: number,
  data: Readonly<Record<string, unknown>>,
): {
  readonly data: Record<string, unknown>;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly migrated: boolean;
} {
  if (fromVersion === definition.typeVersion) {
    return {
      data: cloneJsonRecord(data),
      fromVersion,
      toVersion: definition.typeVersion,
      migrated: false,
    };
  }
  if (fromVersion > definition.typeVersion) {
    throw new CanvasDocumentError(
      "UNSUPPORTED_NODE_VERSION",
      `Node type "${definition.type}" version ${fromVersion} is newer than supported version ${definition.typeVersion}.`,
    );
  }
  let current = cloneJsonRecord(data);
  let version = fromVersion;
  while (version < definition.typeVersion) {
    const step = (definition.migrations ?? []).find(
      (migration) => migration.fromVersion === version,
    );
    if (step === undefined) {
      throw new CanvasDocumentError(
        "UNSUPPORTED_NODE_VERSION",
        `No migration registered for node type "${definition.type}" from version ${version}.`,
      );
    }
    for (const fromKey of Object.keys(step.renamedFields ?? {})) {
      const toKey = step.renamedFields?.[fromKey];
      if (toKey === undefined) {
        continue;
      }
      if (Object.hasOwn(current, fromKey)) {
        if (!Object.hasOwn(current, toKey)) {
          current[toKey] = current[fromKey];
        }
        delete current[fromKey];
      }
    }
    for (const removed of step.removedFields ?? []) {
      delete current[removed];
    }
    for (const [key, value] of Object.entries(step.defaultValues ?? {})) {
      if (!Object.hasOwn(current, key)) {
        current[key] = JSON.parse(JSON.stringify(value)) as unknown;
      }
    }
    if (step.transform !== undefined) {
      const transformed = step.transform(current);
      if (!isPlainRecord(transformed) || hasForbiddenKeys(transformed)) {
        throw new CanvasDocumentError(
          "INVALID_NODE_DEFINITION",
          `Migration ${version}->${step.toVersion} for "${definition.type}" returned invalid data.`,
        );
      }
      current = cloneJsonRecord(transformed);
    }
    version = step.toVersion;
  }
  return {
    data: current,
    fromVersion,
    toVersion: version,
    migrated: true,
  };
}

/**
 * Checks whether a source port can connect to a target port under definition
 * data-type contracts (`any` is compatible with every type).
 *
 * @param sourceDefinition Source node definition (if known).
 * @param sourcePortId Source port id.
 * @param targetDefinition Target node definition (if known).
 * @param targetPortId Target port id.
 * @returns `true` when the port connection is compatible.
 */
export function canConnectCanvasNodePorts(
  sourceDefinition: CanvasNodeDefinition | null,
  sourcePortId: string | undefined,
  targetDefinition: CanvasNodeDefinition | null,
  targetPortId: string | undefined,
): boolean {
  if (sourceDefinition === null || targetDefinition === null) {
    return true;
  }
  if (sourcePortId === undefined || targetPortId === undefined) {
    return false;
  }
  const sourcePort = sourceDefinition.outputs.find(
    (port) => port.id === sourcePortId,
  );
  const targetPort = targetDefinition.inputs.find(
    (port) => port.id === targetPortId,
  );
  if (sourcePort === undefined || targetPort === undefined) {
    return false;
  }
  return (
    sourcePort.dataType === "any" ||
    targetPort.dataType === "any" ||
    sourcePort.dataType === targetPort.dataType
  );
}

/**
 * Checks persisted node ports against a definition's declared port contract.
 *
 * @param definition Node definition.
 * @param ports Persisted node ports.
 * @returns Validation report.
 */
export function validateCanvasNodePorts(
  definition: CanvasNodeDefinition,
  ports: readonly CanvasPortDefinition[] | undefined,
): CanvasNodeDataValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (ports === undefined) {
    return { valid: true, errors, warnings };
  }
  const declared = new Map<string, { direction: string; dataType?: string }>();
  for (const port of definition.inputs) {
    declared.set(port.id, { direction: "input", dataType: port.dataType });
  }
  for (const port of definition.outputs) {
    declared.set(port.id, { direction: "output", dataType: port.dataType });
  }
  for (const port of ports) {
    const expected = declared.get(port.id);
    if (expected === undefined) {
      warnings.push(
        `Port "${port.id}" is not declared by node definition "${definition.type}@${definition.typeVersion}".`,
      );
      continue;
    }
    if (
      port.direction !== "inout" &&
      expected.direction !== "inout" &&
      port.direction !== expected.direction
    ) {
      errors.push(
        `Port "${port.id}" direction "${port.direction}" does not match declared "${expected.direction}".`,
      );
    }
    if (
      expected.dataType !== undefined &&
      expected.dataType !== "any" &&
      port.dataType !== undefined &&
      port.dataType !== expected.dataType
    ) {
      errors.push(
        `Port "${port.id}" dataType "${port.dataType}" does not match declared "${expected.dataType}".`,
      );
    }
  }
  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Deterministic registry of typed Canvas node definitions with versioned
 * resolution, validation, migrations, Agent descriptors and export contracts.
 */
export class CanvasNodeRegistry {
  private readonly definitions = new Map<
    string,
    Map<number, CanvasNodeDefinition>
  >();

  /**
   * Registers a validated node definition.
   *
   * Time Complexity: O(1) lookup plus O(D) validation errors traversal.
   * Space Complexity: O(1) additional per definition.
   *
   * @param definition Candidate node definition.
   * @returns Registered definition and stable `type@version` key.
   * @throws {CanvasDocumentError} If invalid, conflicting or over registry limits.
   */
  register(definition: CanvasNodeDefinition): CanvasNodeRegistrationResult {
    const report = validateCanvasNodeDefinition(definition);
    if (!report.valid) {
      throw new CanvasDocumentError(
        "INVALID_NODE_DEFINITION",
        `Invalid Canvas node definition: ${report.errors[0] ?? "validation failed"}`,
        report.errors,
      );
    }
    let total = 0;
    for (const versions of this.definitions.values()) {
      total += versions.size;
    }
    if (
      total >= CANVAS_NODE_REGISTRY_LIMITS.maxDefinitions &&
      !this.definitions.get(definition.type)?.has(definition.typeVersion)
    ) {
      throw new CanvasDocumentError(
        "LIMIT_EXCEEDED",
        `Canvas node registry cannot exceed ${CANVAS_NODE_REGISTRY_LIMITS.maxDefinitions} definitions.`,
      );
    }
    const byVersion = this.definitions.get(definition.type);
    if (byVersion?.has(definition.typeVersion) === true) {
      throw new CanvasDocumentError(
        "NODE_DEFINITION_CONFLICT",
        `Canvas node definition "${definition.type}@${definition.typeVersion}" is already registered.`,
      );
    }
    if (
      byVersion !== undefined &&
      byVersion.size >= CANVAS_NODE_REGISTRY_LIMITS.maxVersionsPerType
    ) {
      throw new CanvasDocumentError(
        "LIMIT_EXCEEDED",
        `Canvas node type "${definition.type}" cannot exceed ${CANVAS_NODE_REGISTRY_LIMITS.maxVersionsPerType} versions.`,
      );
    }
    const versions = byVersion ?? new Map<number, CanvasNodeDefinition>();
    versions.set(definition.typeVersion, definition);
    this.definitions.set(definition.type, versions);
    return { definition, key: `${definition.type}@${definition.typeVersion}` };
  }

  /**
   * Registers a batch of definitions deterministically, rolling back nothing on
   * failure (callers should validate on a fresh registry when all-or-nothing is
   * required).
   *
   * @param definitions Candidate definitions.
   * @returns Registration results in input order.
   */
  registerMany(
    definitions: readonly CanvasNodeDefinition[],
  ): readonly CanvasNodeRegistrationResult[] {
    return definitions.map((definition) => this.register(definition));
  }

  /**
   * Resolves an exact `type` + `typeVersion` definition.
   *
   * @param type Node type identifier.
   * @param typeVersion Node type version.
   * @returns Matching definition or `null`.
   */
  resolve(type: string, typeVersion: number): CanvasNodeDefinition | null {
    return this.definitions.get(type)?.get(typeVersion) ?? null;
  }

  /**
   * Resolves the highest registered version for a node type.
   *
   * @param type Node type identifier.
   * @returns Latest definition or `null`.
   */
  resolveLatest(type: string): CanvasNodeDefinition | null {
    const versions = this.definitions.get(type);
    if (versions === undefined || versions.size === 0) {
      return null;
    }
    let latest: CanvasNodeDefinition | null = null;
    for (const definition of versions.values()) {
      if (latest === null || definition.typeVersion > latest.typeVersion) {
        latest = definition;
      }
    }
    return latest;
  }

  /**
   * Resolves a persisted node to its exact definition or a migrated compatible
   * definition; unknown types/newer versions stay unresolved and preserved.
   *
   * @param node Persisted Canvas node.
   * @returns Resolution metadata and migrated display data.
   */
  resolveNode(node: CanvasNode): CanvasNodeResolution {
    const exact = this.resolve(node.type, node.typeVersion);
    if (exact !== null) {
      return {
        definition: exact,
        key: `${node.type}@${node.typeVersion}`,
        exact: true,
        unknown: false,
        migrated: false,
        migratedData: node.data,
        fromVersion: node.typeVersion,
        toVersion: node.typeVersion,
      };
    }
    const versions = this.definitions.get(node.type);
    if (versions !== undefined) {
      const candidates = [...versions.values()]
        .filter((definition) => definition.typeVersion > node.typeVersion)
        .sort((left, right) => left.typeVersion - right.typeVersion);
      for (const candidate of candidates) {
        try {
          const migrated = migrateCanvasNodeData(
            candidate,
            node.typeVersion,
            node.data,
          );
          return {
            definition: candidate,
            key: `${node.type}@${candidate.typeVersion}`,
            exact: false,
            unknown: false,
            migrated: migrated.migrated,
            migratedData: migrated.data,
            fromVersion: node.typeVersion,
            toVersion: candidate.typeVersion,
          };
        } catch {
          // Try the next compatible version.
        }
      }
    }
    const latest = this.resolveLatest(node.type);
    const reason =
      latest === null
        ? "Unknown node type preserved with original fields."
        : `Unsupported node version ${node.typeVersion} (supported: ${latest.typeVersion}); original data preserved.`;
    return {
      definition: null,
      key: `${node.type}@${node.typeVersion}`,
      exact: false,
      unknown: true,
      migrated: false,
      migratedData: node.data,
      fromVersion: node.typeVersion,
      toVersion: null,
      reason,
    };
  }

  /**
   * Returns all registered definitions sorted deterministically by type and
   * ascending version.
   *
   * @returns Sorted immutable definition list.
   */
  list(): readonly CanvasNodeDefinition[] {
    const out: CanvasNodeDefinition[] = [];
    const types = [...this.definitions.keys()].sort();
    for (const type of types) {
      const versions = [...(this.definitions.get(type)?.values() ?? [])].sort(
        (left, right) => left.typeVersion - right.typeVersion,
      );
      out.push(...versions);
    }
    return out;
  }

  /**
   * Returns all registered versions of one node type in ascending order.
   *
   * @param type Node type identifier.
   * @returns Sorted definitions.
   */
  listVersions(type: string): readonly CanvasNodeDefinition[] {
    return [...(this.definitions.get(type)?.values() ?? [])].sort(
      (left, right) => left.typeVersion - right.typeVersion,
    );
  }

  /**
   * Returns the number of registered definitions.
   *
   * @returns Total definition count.
   */
  get size(): number {
    let total = 0;
    for (const versions of this.definitions.values()) {
      total += versions.size;
    }
    return total;
  }

  /**
   * Returns deterministic Agent-readable descriptors for every registered
   * definition, sorted by type/version.
   *
   * @param locale Locale used for human-readable labels.
   * @returns Agent node descriptors without executable renderer data.
   */
  getAgentCatalog(
    locale: LocaleId = "en",
  ): readonly CanvasAgentNodeDescriptor[] {
    return this.list().map((definition) => ({
      type: definition.type,
      typeVersion: definition.typeVersion,
      label: resolveCanvasLocalizedText(definition.label, locale),
      category: definition.category,
      description:
        definition.description !== undefined
          ? resolveCanvasLocalizedText(definition.description, locale)
          : "",
      agentDescription: definition.agentDescription,
      trustTier: definition.renderer.tier,
      inputs: definition.inputs.map((port) => ({
        id: port.id,
        dataType: port.dataType,
        required: port.required === true,
      })),
      outputs: definition.outputs.map((port) => ({
        id: port.id,
        dataType: port.dataType,
        required: port.required === true,
      })),
      readableFields: [...(definition.agentReadableFields ?? [])],
      writableFields: [...(definition.agentWritableFields ?? [])],
      exportFormats: definition.exportCapabilities.map((item) => item.format),
      defaultData: { ...definition.defaultData },
    }));
  }

  /**
   * Checks document-wide export capability declarations for a target format.
   *
   * Time Complexity: O(N * F) over nodes and declared formats.
   * Space Complexity: O(N) warnings for unsupported nodes.
   *
   * @param document Canvas document.
   * @param format Requested export format.
   * @returns Compatibility report with explicit warnings for unsupported nodes.
   */
  resolveExportCapabilities(
    document: CanvasDocument,
    format: CanvasNodeExportFormat,
  ): CanvasExportCapabilityReport {
    if (format === "json") {
      return {
        format,
        supported: true,
        unsupportedNodes: [],
        warnings: [],
      };
    }
    const unsupportedNodes: CanvasExportCapabilityReport["unsupportedNodes"][number][] =
      [];
    const warnings: string[] = [];
    for (const node of document.nodes) {
      const resolution = this.resolveNode(node);
      if (resolution.definition === null) {
        const reason = resolution.reason ?? "Unknown node type.";
        unsupportedNodes.push({
          nodeId: node.id,
          type: node.type,
          typeVersion: node.typeVersion,
          reason,
        });
        warnings.push(
          `Node "${node.id}" (${node.type}@${node.typeVersion}) cannot be exported as ${format}: ${reason}`,
        );
        continue;
      }
      const capability = resolution.definition.exportCapabilities.find(
        (item) => item.format === format,
      );
      if (capability === undefined) {
        const reason = `Node type "${node.type}@${resolution.definition.typeVersion}" does not declare ${format} export support.`;
        unsupportedNodes.push({
          nodeId: node.id,
          type: node.type,
          typeVersion: node.typeVersion,
          reason,
        });
        warnings.push(`Node "${node.id}" (${node.type}): ${reason}`);
      }
    }
    return {
      format,
      supported: unsupportedNodes.length === 0,
      unsupportedNodes,
      warnings,
    };
  }

  /**
   * Validates an export request and throws an explicit error when any node
   * lacks the requested export capability declaration.
   *
   * @param document Canvas document.
   * @param format Requested export format.
   * @returns Compatibility report when every node supports the format.
   * @throws {CanvasDocumentError} With `EXPORT_CAPABILITY_UNSUPPORTED`.
   */
  assertExportSupported(
    document: CanvasDocument,
    format: CanvasNodeExportFormat,
  ): CanvasExportCapabilityReport {
    const report = this.resolveExportCapabilities(document, format);
    if (!report.supported) {
      throw new CanvasDocumentError(
        "EXPORT_CAPABILITY_UNSUPPORTED",
        `Canvas document cannot be exported as ${format}: ${report.warnings[0] ?? "unsupported nodes"}`,
        report.warnings,
      );
    }
    return report;
  }

  /**
   * Resolves size hints for a definition or a persisted node.
   *
   * @param definition Node definition.
   * @returns Effective width/height defaults and minimums.
   */
  resolveLayoutHints(definition: CanvasNodeDefinition): {
    readonly defaultWidth: number;
    readonly defaultHeight: number;
    readonly minWidth: number;
    readonly minHeight: number;
    readonly resizable: boolean;
  } {
    const hints = definition.layoutHints ?? {};
    const defaultWidth = hints.defaultWidth ?? 240;
    const defaultHeight = hints.defaultHeight ?? 140;
    return {
      defaultWidth,
      defaultHeight,
      minWidth: Math.min(hints.minWidth ?? 120, defaultWidth),
      minHeight: Math.min(hints.minHeight ?? 72, defaultHeight),
      resizable: hints.resizable ?? true,
    };
  }
}

let defaultRegistry: CanvasNodeRegistry | null = null;

/**
 * Creates a fresh registry populated with the deterministic built-in Canvas
 * node definitions. Callers add plugin/programmatic definitions to isolated
 * registries; the default singleton is reserved for bundled definitions.
 *
 * @param definitions Optional additional built-in definitions.
 * @returns Populated registry.
 */
export function createDefaultCanvasNodeRegistry(
  definitions?: readonly CanvasNodeDefinition[],
): CanvasNodeRegistry {
  const registry = new CanvasNodeRegistry();
  for (const definition of definitions ?? BUILTIN_CANVAS_NODE_DEFINITIONS) {
    registry.register(definition);
  }
  return registry;
}

/**
 * Returns the process-wide default registry containing bundled definitions.
 *
 * @returns Shared immutable-by-convention default registry.
 */
export function getDefaultCanvasNodeRegistry(): CanvasNodeRegistry {
  if (defaultRegistry === null) {
    defaultRegistry = createDefaultCanvasNodeRegistry();
  }
  return defaultRegistry;
}
