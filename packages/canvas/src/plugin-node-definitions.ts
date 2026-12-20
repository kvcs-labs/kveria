import { CANVAS_NODE_TYPES } from "./limits.ts";
import {
  CANVAS_NODE_CONFIG_FIELD_TYPES,
  CANVAS_NODE_EXPORT_FORMATS,
  CANVAS_NODE_EXPORT_KINDS,
  CANVAS_DECLARATIVE_VIEWS,
  CANVAS_SANDBOX_CAPABILITIES,
  CanvasNodeRegistry,
  createDefaultCanvasNodeRegistry,
  getDefaultCanvasNodeRegistry,
  validateCanvasNodeDefinition,
  type CanvasDeclarativeView,
  type CanvasLocalizedText,
  type CanvasNodeConfigField,
  type CanvasNodeConfigFieldType,
  type CanvasNodeConfigOption,
  type CanvasNodeDefinition,
  type CanvasNodeExportCapability,
  type CanvasNodeExportFormat,
  type CanvasNodeExportKind,
  type CanvasNodeLayoutHint,
  type CanvasNodeMigration,
  type CanvasNodePortSpec,
  type CanvasNodeRendererDescriptor,
  type CanvasSandboxCapability,
} from "./node-registry.ts";
import type { CanvasJsonValue, CanvasNodeStyle } from "./types.ts";

/** Optional `zh-CN` display override paired with an English contribution label. */
export interface CanvasPluginNodeI18nOverride {
  readonly "zh-CN"?: string;
}

/** Typed input/output port declared by a plugin Canvas node contribution. */
export interface CanvasPluginNodePortInput {
  readonly id: string;
  readonly label?: string;
  readonly labelI18n?: CanvasPluginNodeI18nOverride;
  readonly dataType: string;
  readonly multiple?: boolean;
  readonly required?: boolean;
  readonly description?: string;
}

/** Select option declared by a plugin Canvas node config field. */
export interface CanvasPluginNodeConfigOptionInput {
  readonly value: string;
  readonly label: string;
  readonly labelI18n?: CanvasPluginNodeI18nOverride;
}

/** Config field declared by a plugin Canvas node contribution. */
export interface CanvasPluginNodeConfigFieldInput {
  readonly key: string;
  readonly type: CanvasNodeConfigFieldType;
  readonly label: string;
  readonly labelI18n?: CanvasPluginNodeI18nOverride;
  readonly description?: string;
  readonly required?: boolean;
  readonly readOnly?: boolean;
  readonly placeholder?: string;
  readonly options?: readonly CanvasPluginNodeConfigOptionInput[];
  readonly min?: number;
  readonly max?: number;
  readonly maxLength?: number;
  readonly defaultValue?: CanvasJsonValue;
}

/** Declarative config schema declared by a plugin Canvas node contribution. */
export interface CanvasPluginNodeConfigSchemaInput {
  readonly fields: readonly CanvasPluginNodeConfigFieldInput[];
}

/** Declarative host-rendered view descriptor in a plugin contribution. */
export interface CanvasPluginDeclarativeRendererInput {
  readonly tier: "declarative";
  readonly view: CanvasDeclarativeView;
  readonly fields?: readonly string[];
  readonly readOnly?: boolean;
}

/** Sandboxed iframe renderer descriptor in a plugin contribution. */
export interface CanvasPluginSandboxedRendererInput {
  readonly tier: "sandboxed";
  readonly entry: string;
  readonly sha256: string;
  readonly capabilities?: readonly CanvasSandboxCapability[];
  readonly timeoutMs?: number;
  readonly maxPayloadBytes?: number;
  readonly maxMessagesPerSecond?: number;
}

/** Renderer descriptor accepted from a plugin Canvas node contribution. */
export type CanvasPluginNodeRendererInput =
  CanvasPluginDeclarativeRendererInput | CanvasPluginSandboxedRendererInput;

/** Export capability declared by a plugin Canvas node contribution. */
export interface CanvasPluginNodeExportCapabilityInput {
  readonly format: CanvasNodeExportFormat;
  readonly kind: CanvasNodeExportKind;
  readonly serializer?: string;
}

/** Declarative migration step in a plugin Canvas node contribution. */
export interface CanvasPluginNodeMigrationInput {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly renamedFields?: Readonly<Record<string, string>>;
  readonly defaultValues?: Readonly<Record<string, CanvasJsonValue>>;
  readonly removedFields?: readonly string[];
}

/** Safe style defaults declared by a plugin Canvas node contribution. */
export interface CanvasPluginNodeStyleDefaultsInput {
  readonly fill?: string;
  readonly stroke?: string;
  readonly textColor?: string;
  readonly opacity?: number;
  readonly strokeWidth?: number;
  readonly fontSize?: number;
}

/** Safe layout hints declared by a plugin Canvas node contribution. */
export interface CanvasPluginNodeLayoutHintsInput {
  readonly defaultWidth?: number;
  readonly defaultHeight?: number;
  readonly minWidth?: number;
  readonly minHeight?: number;
  readonly resizable?: boolean;
}

/** Validated manifest shape accepted by the browser-safe Canvas adapter. */
export interface CanvasPluginNodeContributionInput {
  readonly type: string;
  readonly typeVersion: number;
  readonly label: string;
  readonly labelI18n?: CanvasPluginNodeI18nOverride;
  readonly description?: string;
  readonly descriptionI18n?: CanvasPluginNodeI18nOverride;
  readonly category: string;
  readonly icon: string;
  readonly inputs: readonly CanvasPluginNodePortInput[];
  readonly outputs: readonly CanvasPluginNodePortInput[];
  readonly configSchema: CanvasPluginNodeConfigSchemaInput;
  readonly defaultData: Readonly<Record<string, CanvasJsonValue>>;
  readonly renderer: CanvasPluginNodeRendererInput;
  readonly exportCapabilities: readonly CanvasPluginNodeExportCapabilityInput[];
  readonly agentDescription: string;
  readonly agentReadableFields?: readonly string[];
  readonly agentWritableFields?: readonly string[];
  readonly migrations?: readonly CanvasPluginNodeMigrationInput[];
  readonly styleDefaults?: CanvasPluginNodeStyleDefaultsInput;
  readonly layoutHints?: CanvasPluginNodeLayoutHintsInput;
  readonly status?: "stable" | "preview" | "deprecated";
}

/** Active plugin Canvas node catalog entry accepted by the adapter. */
export interface CanvasPluginCanvasNodeEntryInput {
  readonly pluginId: string;
  readonly pluginName?: string;
  readonly pluginVersion?: string;
  readonly runtime?: "js-utility" | "wasm" | "sidecar" | "remote";
  readonly node: CanvasPluginNodeContributionInput;
  readonly grantedCapabilities?: readonly string[];
  readonly allowedSourceRefIds?: readonly string[];
}

/** Deterministic diagnostic code emitted while converting plugin nodes. */
export type CanvasPluginNodeDiagnosticCode =
  | "invalid-entry"
  | "reserved-node-type"
  | "trusted-tier-rejected"
  | "executable-migration-rejected"
  | "invalid-definition"
  | "conflict"
  | "limit-exceeded";

/** Bounded deterministic diagnostic emitted for a skipped plugin node. */
export interface CanvasPluginNodeDiagnostic {
  readonly code: CanvasPluginNodeDiagnosticCode;
  readonly pluginId: string;
  readonly nodeType?: string;
  readonly typeVersion?: number;
  readonly message: string;
}

/** Result of converting one plugin Canvas node contribution. */
export interface CanvasPluginNodeDefinitionConversionResult {
  readonly definition: CanvasNodeDefinition | null;
  readonly diagnostics: readonly CanvasPluginNodeDiagnostic[];
}

/** Registered plugin definition with owning plugin metadata. */
export interface CanvasPluginNodeRegistration {
  readonly key: string;
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly definition: CanvasNodeDefinition;
  readonly source: CanvasPluginCanvasNodeEntryInput;
}

/** Result of composing bundled and active plugin Canvas node registries. */
export interface CanvasPluginNodeRegistryResult {
  readonly registry: CanvasNodeRegistry;
  readonly definitions: readonly CanvasNodeDefinition[];
  readonly registrations: readonly CanvasPluginNodeRegistration[];
  readonly diagnostics: readonly CanvasPluginNodeDiagnostic[];
}

/** Options accepted when composing plugin Canvas nodes over a base registry. */
export interface CanvasPluginNodeRegistryOptions {
  /** Optional base registry whose definitions are cloned, never mutated. */
  readonly baseRegistry?: CanvasNodeRegistry;
  /** Optional explicit base definitions overriding default built-ins. */
  readonly baseDefinitions?: readonly CanvasNodeDefinition[];
}

const RESERVED_NODE_TYPES: ReadonlySet<string> = new Set(CANVAS_NODE_TYPES);
const SUPPORTED_CAPABILITIES: ReadonlySet<string> = new Set(
  CANVAS_SANDBOX_CAPABILITIES,
);

const SANDBOX_CAPABILITY_REQUIRED_GRANT: Readonly<
  Record<CanvasSandboxCapability, string>
> = {
  "node.read": "ui:panel",
  "node.write": "ui:panel",
  "vault.read": "vault:read",
  "vault.write": "vault:write",
  "media.read": "vault:read",
  "approval.request": "ui:panel",
  "export.request": "ui:panel",
  "action.dispatch": "ui:panel",
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readI18nZh(
  raw: CanvasPluginNodeI18nOverride | undefined,
): string | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const value = raw["zh-CN"];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function toLocalized(
  en: string,
  rawI18n?: CanvasPluginNodeI18nOverride,
): CanvasLocalizedText {
  const zh = readI18nZh(rawI18n);
  return zh !== undefined ? { en, "zh-CN": zh } : { en };
}

function cloneSafeJsonValue(value: CanvasJsonValue): CanvasJsonValue {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneSafeJsonValue(item));
  }
  const out: Record<string, CanvasJsonValue> = {};
  for (const [key, child] of Object.entries(value)) {
    out[key] = cloneSafeJsonValue(child);
  }
  return out;
}

function cloneJsonRecord(
  record: Readonly<Record<string, CanvasJsonValue>>,
): Record<string, CanvasJsonValue> {
  const out: Record<string, CanvasJsonValue> = {};
  for (const [key, value] of Object.entries(record)) {
    out[key] = cloneSafeJsonValue(value);
  }
  return out;
}

function mapPorts(
  raw: readonly CanvasPluginNodePortInput[],
  direction: "inputs" | "outputs",
): readonly CanvasNodePortSpec[] {
  if (!Array.isArray(raw)) {
    throw new Error(`${direction} must be an array.`);
  }
  return raw.map((rawItem, index) => {
    if (!isPlainRecord(rawItem)) {
      throw new Error(`${direction}[${index}] must be an object.`);
    }
    const item = rawItem as unknown as CanvasPluginNodePortInput;
    const zh = readI18nZh(item.labelI18n);
    const hasLabel = typeof item.label === "string" || zh !== undefined;
    const label: CanvasLocalizedText | undefined = hasLabel
      ? toLocalized(
          typeof item.label === "string" ? item.label : (zh ?? item.id),
          item.labelI18n,
        )
      : undefined;
    return {
      id: item.id,
      dataType: item.dataType,
      ...(label !== undefined ? { label } : {}),
      ...(typeof item.multiple === "boolean"
        ? { multiple: item.multiple }
        : {}),
      ...(typeof item.required === "boolean"
        ? { required: item.required }
        : {}),
      ...(typeof item.description === "string"
        ? { description: { en: item.description } }
        : {}),
    };
  });
}

function mapConfigField(
  rawItem: CanvasPluginNodeConfigFieldInput,
  index: number,
): CanvasNodeConfigField {
  if (!isPlainRecord(rawItem)) {
    throw new Error(`configSchema.fields[${index}] must be an object.`);
  }
  const item = rawItem as unknown as CanvasPluginNodeConfigFieldInput;
  if (
    typeof item.type !== "string" ||
    !(CANVAS_NODE_CONFIG_FIELD_TYPES as readonly string[]).includes(
      item.type as string,
    )
  ) {
    throw new Error(
      `configSchema.fields[${index}].type is not a supported config field type.`,
    );
  }
  let options: readonly CanvasNodeConfigOption[] | undefined;
  if (item.options !== undefined) {
    if (!Array.isArray(item.options)) {
      throw new Error(
        `configSchema.fields[${index}].options must be an array.`,
      );
    }
    const rawOptions: readonly CanvasPluginNodeConfigOptionInput[] =
      item.options;
    options = rawOptions.map((rawOption, optionIndex) => {
      if (!isPlainRecord(rawOption)) {
        throw new Error(
          `configSchema.fields[${index}].options[${optionIndex}] must be an object.`,
        );
      }
      const option = rawOption as unknown as CanvasPluginNodeConfigOptionInput;
      return {
        value: option.value,
        label: toLocalized(option.label, option.labelI18n),
      };
    });
  }
  return {
    key: item.key,
    type: item.type,
    label: toLocalized(item.label, item.labelI18n),
    ...(typeof item.description === "string"
      ? { description: { en: item.description } }
      : {}),
    ...(typeof item.required === "boolean" ? { required: item.required } : {}),
    ...(typeof item.readOnly === "boolean" ? { readOnly: item.readOnly } : {}),
    ...(typeof item.placeholder === "string"
      ? { placeholder: { en: item.placeholder } }
      : {}),
    ...(options !== undefined ? { options } : {}),
    ...(typeof item.min === "number" ? { min: item.min } : {}),
    ...(typeof item.max === "number" ? { max: item.max } : {}),
    ...(typeof item.maxLength === "number"
      ? { maxLength: item.maxLength }
      : {}),
    ...(item.defaultValue !== undefined
      ? { defaultValue: cloneSafeJsonValue(item.defaultValue) }
      : {}),
  };
}

function mapRenderer(
  raw: CanvasPluginNodeRendererInput,
  grantedCapabilities: ReadonlySet<string>,
): CanvasNodeRendererDescriptor {
  if (!isPlainRecord(raw)) {
    throw new Error("renderer must be an object.");
  }
  const renderer = raw as unknown as Record<string, unknown>;
  if (renderer.tier === "trusted") {
    throw new Error(
      'renderer.tier "trusted" is reserved for host-bundled components.',
    );
  }
  if (renderer.tier === "declarative") {
    if (
      typeof raw.view !== "string" ||
      !(CANVAS_DECLARATIVE_VIEWS as readonly string[]).includes(raw.view)
    ) {
      throw new Error("renderer.view must be a supported declarative view.");
    }
    let fields: readonly string[] | undefined;
    if (raw.fields !== undefined) {
      if (
        !Array.isArray(raw.fields) ||
        raw.fields.some((field) => typeof field !== "string")
      ) {
        throw new Error(
          "renderer.fields must be an array of config field keys.",
        );
      }
      fields = [...raw.fields];
    }
    return {
      tier: "declarative",
      view: raw.view as CanvasDeclarativeView,
      ...(fields !== undefined ? { fields } : {}),
      ...(typeof raw.readOnly === "boolean" ? { readOnly: raw.readOnly } : {}),
    };
  }
  if (raw.tier !== "sandboxed") {
    throw new Error('renderer.tier must be "declarative" or "sandboxed".');
  }
  let capabilities: CanvasSandboxCapability[] | undefined;
  if (raw.capabilities !== undefined) {
    if (!Array.isArray(raw.capabilities)) {
      throw new Error("renderer.capabilities must be an array.");
    }
    capabilities = [];
    const seen = new Set<string>();
    for (const capability of raw.capabilities) {
      if (
        typeof capability !== "string" ||
        !SUPPORTED_CAPABILITIES.has(capability)
      ) {
        throw new Error(
          `renderer.capabilities contains unsupported capability "${String(capability)}".`,
        );
      }
      if (seen.has(capability)) {
        continue;
      }
      seen.add(capability);
      const requiredGrant =
        SANDBOX_CAPABILITY_REQUIRED_GRANT[
          capability as CanvasSandboxCapability
        ];
      if (grantedCapabilities.has(requiredGrant)) {
        capabilities.push(capability as CanvasSandboxCapability);
      }
    }
  }
  return {
    tier: "sandboxed",
    entry: raw.entry,
    sha256:
      typeof raw.sha256 === "string" ? raw.sha256.toLowerCase() : raw.sha256,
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

function mapExportCapabilities(
  raw: readonly CanvasPluginNodeExportCapabilityInput[],
): readonly CanvasNodeExportCapability[] {
  if (!Array.isArray(raw)) {
    throw new Error("exportCapabilities must be an array.");
  }
  return raw.map((item, index) => {
    if (!isPlainRecord(item)) {
      throw new Error(`exportCapabilities[${index}] must be an object.`);
    }
    if (
      typeof item.format !== "string" ||
      !(CANVAS_NODE_EXPORT_FORMATS as readonly string[]).includes(item.format)
    ) {
      throw new Error(`exportCapabilities[${index}].format is not supported.`);
    }
    if (
      typeof item.kind !== "string" ||
      !(CANVAS_NODE_EXPORT_KINDS as readonly string[]).includes(item.kind)
    ) {
      throw new Error(`exportCapabilities[${index}].kind is not supported.`);
    }
    return {
      format: item.format as CanvasNodeExportFormat,
      kind: item.kind as CanvasNodeExportKind,
      ...(typeof item.serializer === "string"
        ? { serializer: item.serializer }
        : {}),
    };
  });
}

function mapMigrations(
  raw: readonly CanvasPluginNodeMigrationInput[] | undefined,
): readonly CanvasNodeMigration[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    throw new Error("migrations must be an array.");
  }
  const out: CanvasNodeMigration[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const rawItem: unknown = raw[index];
    if (!isPlainRecord(rawItem)) {
      throw new Error(`migrations[${index}] must be an object.`);
    }
    if (Object.hasOwn(rawItem, "transform")) {
      throw new Error(
        `migrations[${index}].transform is not allowed in manifest contributions.`,
      );
    }
    const item = rawItem as unknown as CanvasPluginNodeMigrationInput;
    let defaultValues: Readonly<Record<string, CanvasJsonValue>> | undefined;
    if (item.defaultValues !== undefined) {
      if (!isPlainRecord(item.defaultValues)) {
        throw new Error(
          `migrations[${index}].defaultValues must be an object.`,
        );
      }
      const cloned: Record<string, CanvasJsonValue> = {};
      const rawDefaults: Readonly<Record<string, unknown>> = item.defaultValues;
      for (const [key, value] of Object.entries(rawDefaults)) {
        cloned[key] = cloneSafeJsonValue(value as CanvasJsonValue);
      }
      defaultValues = cloned;
    }
    out.push({
      fromVersion: item.fromVersion,
      toVersion: item.toVersion,
      ...(isPlainRecord(item.renamedFields)
        ? { renamedFields: { ...item.renamedFields } }
        : {}),
      ...(defaultValues !== undefined ? { defaultValues } : {}),
      ...(Array.isArray(item.removedFields)
        ? { removedFields: [...item.removedFields] }
        : {}),
    });
  }
  return out;
}

function mapStyleDefaults(
  raw: CanvasPluginNodeStyleDefaultsInput | undefined,
): CanvasNodeStyle | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    throw new Error("styleDefaults must be an object.");
  }
  return {
    ...(typeof raw.fill === "string" ? { fill: raw.fill } : {}),
    ...(typeof raw.stroke === "string" ? { stroke: raw.stroke } : {}),
    ...(typeof raw.textColor === "string" ? { textColor: raw.textColor } : {}),
    ...(typeof raw.opacity === "number" ? { opacity: raw.opacity } : {}),
    ...(typeof raw.strokeWidth === "number"
      ? { strokeWidth: raw.strokeWidth }
      : {}),
    ...(typeof raw.fontSize === "number" ? { fontSize: raw.fontSize } : {}),
  };
}

function mapLayoutHints(
  raw: CanvasPluginNodeLayoutHintsInput | undefined,
): CanvasNodeLayoutHint | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    throw new Error("layoutHints must be an object.");
  }
  return {
    ...(typeof raw.defaultWidth === "number"
      ? { defaultWidth: raw.defaultWidth }
      : {}),
    ...(typeof raw.defaultHeight === "number"
      ? { defaultHeight: raw.defaultHeight }
      : {}),
    ...(typeof raw.minWidth === "number" ? { minWidth: raw.minWidth } : {}),
    ...(typeof raw.minHeight === "number" ? { minHeight: raw.minHeight } : {}),
    ...(typeof raw.resizable === "boolean" ? { resizable: raw.resizable } : {}),
  };
}

function mapEntryToDefinition(
  entry: CanvasPluginCanvasNodeEntryInput,
): CanvasNodeDefinition {
  const node = entry.node;
  if (!isPlainRecord(node)) {
    throw new Error("node contribution must be an object.");
  }
  if (typeof node.type !== "string" || node.type.length === 0) {
    throw new Error("node.type must be a non-empty string.");
  }
  if (RESERVED_NODE_TYPES.has(node.type)) {
    throw new Error(
      `node.type "${node.type}" is reserved for bundled Canvas nodes.`,
    );
  }
  if (
    isPlainRecord(node.renderer) &&
    (node.renderer as { readonly tier?: unknown }).tier === "trusted"
  ) {
    throw new Error(
      'renderer.tier "trusted" is reserved for host-bundled components.',
    );
  }
  if (Array.isArray(node.migrations)) {
    const migrationsList: readonly unknown[] = node.migrations;
    for (let index = 0; index < migrationsList.length; index += 1) {
      const step = migrationsList[index];
      if (isPlainRecord(step) && Object.hasOwn(step, "transform")) {
        throw new Error(
          `migrations[${index}].transform is not allowed in manifest contributions.`,
        );
      }
    }
  }
  if (!isPlainRecord(node.configSchema)) {
    throw new Error("configSchema must be an object.");
  }
  if (!Array.isArray(node.configSchema.fields)) {
    throw new Error("configSchema.fields must be an array.");
  }
  const grantedCapabilities = new Set(
    Array.isArray(entry.grantedCapabilities)
      ? entry.grantedCapabilities.filter(
          (capability): capability is string => typeof capability === "string",
        )
      : [],
  );
  const descriptionZh = readI18nZh(node.descriptionI18n);
  const hasDescription =
    typeof node.description === "string" || descriptionZh !== undefined;
  const description: CanvasLocalizedText | undefined = hasDescription
    ? toLocalized(
        typeof node.description === "string"
          ? node.description
          : (descriptionZh ?? ""),
        node.descriptionI18n,
      )
    : undefined;
  const migrations = mapMigrations(node.migrations);
  const styleDefaults = mapStyleDefaults(node.styleDefaults);
  const layoutHints = mapLayoutHints(node.layoutHints);
  return {
    type: node.type,
    typeVersion: node.typeVersion,
    label: toLocalized(node.label, node.labelI18n),
    ...(description !== undefined ? { description } : {}),
    category: node.category,
    icon: node.icon,
    inputs: mapPorts(node.inputs, "inputs"),
    outputs: mapPorts(node.outputs, "outputs"),
    configSchema: {
      fields: node.configSchema.fields.map((field, index) =>
        mapConfigField(field, index),
      ),
    },
    defaultData: isPlainRecord(node.defaultData)
      ? cloneJsonRecord(node.defaultData as Record<string, CanvasJsonValue>)
      : (node.defaultData as unknown as Record<string, CanvasJsonValue>),
    renderer: mapRenderer(node.renderer, grantedCapabilities),
    exportCapabilities: mapExportCapabilities(node.exportCapabilities),
    agentDescription:
      typeof node.agentDescription === "string" ? node.agentDescription : "",
    ...(Array.isArray(node.agentReadableFields)
      ? {
          agentReadableFields: (
            node.agentReadableFields as readonly string[]
          ).slice(),
        }
      : {}),
    ...(Array.isArray(node.agentWritableFields)
      ? {
          agentWritableFields: (
            node.agentWritableFields as readonly string[]
          ).slice(),
        }
      : {}),
    ...(migrations !== undefined ? { migrations } : {}),
    ...(styleDefaults !== undefined ? { styleDefaults } : {}),
    ...(layoutHints !== undefined ? { layoutHints } : {}),
    ...(node.status !== undefined ? { status: node.status } : {}),
  };
}

function isExecutableMigrationError(message: string): boolean {
  return message.includes(".transform is not allowed");
}

function isTrustedTierError(message: string): boolean {
  return message.includes('"trusted" is reserved');
}

function isReservedTypeError(message: string): boolean {
  return message.includes("is reserved for bundled Canvas nodes");
}

/**
 * Converts one validated plugin Canvas node contribution into a host
 * `CanvasNodeDefinition`, rejecting reserved node types, trusted renderers,
 * executable migrations and invalid definition fields without throwing.
 *
 * Time Complexity: O(F * P), where F is config fields and P port count.
 * Space Complexity: O(F * P) for cloned definition data.
 *
 * @param entry Active plugin Canvas node catalog entry.
 * @returns Converted definition or deterministic diagnostics.
 */
export function createCanvasNodeDefinitionFromPluginContribution(
  entry: CanvasPluginCanvasNodeEntryInput,
): CanvasPluginNodeDefinitionConversionResult {
  const pluginId =
    isPlainRecord(entry) && typeof entry.pluginId === "string"
      ? entry.pluginId
      : "";
  const rawNode =
    isPlainRecord(entry) && isPlainRecord(entry.node) ? entry.node : undefined;
  const nodeType =
    rawNode !== undefined && typeof rawNode.type === "string"
      ? rawNode.type
      : undefined;
  const typeVersion =
    rawNode !== undefined && typeof rawNode.typeVersion === "number"
      ? rawNode.typeVersion
      : undefined;
  if (
    !isPlainRecord(entry) ||
    pluginId.length === 0 ||
    pluginId.length > 256 ||
    /[\u0000-\u001f\u007f]/.test(pluginId)
  ) {
    return {
      definition: null,
      diagnostics: [
        {
          code: "invalid-entry",
          pluginId,
          message: "Plugin Canvas node catalog entry has an invalid pluginId.",
        },
      ],
    };
  }
  if (!isPlainRecord(entry.node)) {
    return {
      definition: null,
      diagnostics: [
        {
          code: "invalid-entry",
          pluginId,
          message: "Plugin Canvas node contribution must be an object.",
        },
      ],
    };
  }
  try {
    const candidate = mapEntryToDefinition(entry);
    const report = validateCanvasNodeDefinition(candidate);
    if (!report.valid) {
      return {
        definition: null,
        diagnostics: [
          {
            code: "invalid-definition",
            pluginId,
            nodeType,
            ...(typeVersion !== undefined ? { typeVersion } : {}),
            message: report.errors[0] ?? "Invalid Canvas node definition.",
          },
        ],
      };
    }
    return { definition: candidate, diagnostics: [] };
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Invalid plugin node.";
    const code: CanvasPluginNodeDiagnosticCode = isReservedTypeError(message)
      ? "reserved-node-type"
      : isTrustedTierError(message)
        ? "trusted-tier-rejected"
        : isExecutableMigrationError(message)
          ? "executable-migration-rejected"
          : "invalid-definition";
    return {
      definition: null,
      diagnostics: [
        {
          code,
          pluginId,
          nodeType,
          ...(typeVersion !== undefined ? { typeVersion } : {}),
          message,
        },
      ],
    };
  }
}

/**
 * Composes active plugin Canvas node contributions over a fresh clone of the
 * bundled (or provided) base registry without mutating the global singleton.
 * Entries are processed in deterministic `pluginId`, node type and version
 * order; reserved/invalid entries and definition conflicts are skipped with
 * deterministic diagnostics.
 *
 * Time Complexity: O(E log E + E * F * P) over entries and fields.
 * Space Complexity: O(E * F * P) for cloned definitions and diagnostics.
 *
 * @param entries Active plugin Canvas node catalog entries.
 * @param options Optional base registry or explicit base definitions.
 * @returns Fresh registry with registrations and deterministic diagnostics.
 */
export function createCanvasNodeRegistryFromPluginContributions(
  entries: readonly CanvasPluginCanvasNodeEntryInput[],
  options: CanvasPluginNodeRegistryOptions = {},
): CanvasPluginNodeRegistryResult {
  const baseDefinitions =
    options.baseDefinitions ??
    (options.baseRegistry !== undefined
      ? options.baseRegistry.list()
      : getDefaultCanvasNodeRegistry().list());
  const registry = createDefaultCanvasNodeRegistry(baseDefinitions);
  const diagnostics: CanvasPluginNodeDiagnostic[] = [];
  const registrations: CanvasPluginNodeRegistration[] = [];

  const indexed = entries.map((entry, index) => ({
    entry,
    index,
    pluginId:
      isPlainRecord(entry) && typeof entry.pluginId === "string"
        ? entry.pluginId
        : "",
    nodeType:
      isPlainRecord(entry) &&
      isPlainRecord(entry.node) &&
      typeof entry.node.type === "string"
        ? entry.node.type
        : "",
    typeVersion:
      isPlainRecord(entry) &&
      isPlainRecord(entry.node) &&
      typeof entry.node.typeVersion === "number"
        ? entry.node.typeVersion
        : 0,
  }));
  indexed.sort((left, right) => {
    if (left.pluginId !== right.pluginId) {
      return left.pluginId < right.pluginId ? -1 : 1;
    }
    if (left.nodeType !== right.nodeType) {
      return left.nodeType < right.nodeType ? -1 : 1;
    }
    if (left.typeVersion !== right.typeVersion) {
      return left.typeVersion - right.typeVersion;
    }
    return left.index - right.index;
  });

  for (const item of indexed) {
    const conversion = createCanvasNodeDefinitionFromPluginContribution(
      item.entry,
    );
    if (conversion.definition === null) {
      diagnostics.push(...conversion.diagnostics);
      continue;
    }
    const definition = conversion.definition;
    const key = `${definition.type}@${definition.typeVersion}`;
    if (registry.resolve(definition.type, definition.typeVersion) !== null) {
      diagnostics.push({
        code: "conflict",
        pluginId: item.pluginId,
        nodeType: definition.type,
        typeVersion: definition.typeVersion,
        message: `Plugin node definition "${key}" conflicts with an existing registered definition and was skipped.`,
      });
      continue;
    }
    try {
      registry.register(definition);
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Registration failed.";
      diagnostics.push({
        code: message.toLowerCase().includes("limit")
          ? "limit-exceeded"
          : "conflict",
        pluginId: item.pluginId,
        nodeType: definition.type,
        typeVersion: definition.typeVersion,
        message,
      });
      continue;
    }
    registrations.push({
      key,
      pluginId: item.pluginId,
      nodeType: definition.type,
      typeVersion: definition.typeVersion,
      definition,
      source: item.entry,
    });
  }

  return {
    registry,
    definitions: registrations.map((item) => item.definition),
    registrations,
    diagnostics,
  };
}
