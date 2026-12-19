/**
 * Runtime-neutral contracts for host-provided plugin motion/generator nodes.
 *
 * Kept free of React, DOM, Electron, and Node-only imports so the Canvas Panel
 * can consume plugin descriptors and invoke callbacks injected by the desktop
 * or test host without depending on `@kveria/plugin-host` or the plugin SDK.
 */

/** Plugin motion node role (`generator`, `behavior`, or both). */
export type CanvasPluginMotionNodeRole = "generator" | "behavior" | "both";

/** Plugin motion node execution mode. */
export type CanvasPluginMotionNodeMode = "generator" | "behavior";

/** Select option for a plugin motion config field. */
export interface CanvasPluginMotionConfigOption {
  readonly value: string;
  readonly label: string;
}

/** Bounded config field descriptor for plugin motion node inspection. */
export interface CanvasPluginMotionConfigField {
  readonly key: string;
  readonly kind:
    "string" | "text" | "number" | "integer" | "boolean" | "select" | "json";
  readonly label: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly defaultValue?: unknown;
  readonly options?: readonly CanvasPluginMotionConfigOption[];
  readonly min?: number;
  readonly max?: number;
  readonly placeholder?: string;
}

/** Resolved plugin motion node descriptor exposed to the Canvas Panel. */
export interface CanvasPluginMotionNodeDescriptor {
  /** Owning reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Human-readable plugin name when available. */
  readonly pluginName?: string;
  /** Active plugin semantic version when available. */
  readonly pluginVersion?: string;
  /** Safe node type token. */
  readonly type: string;
  /** Positive integer type version. */
  readonly typeVersion: number;
  /** Display label. */
  readonly label: string;
  /** Optional bounded description. */
  readonly description?: string;
  /** Optional palette category token. */
  readonly category?: string;
  /** Optional icon token. */
  readonly icon?: string;
  /** Optional role (defaults to `"generator"`). */
  readonly role?: CanvasPluginMotionNodeRole;
  /** Declarative config schema fields. */
  readonly configSchema: {
    readonly fields: readonly CanvasPluginMotionConfigField[];
  };
  /** Optional default config object. */
  readonly defaultConfig?: Readonly<Record<string, unknown>>;
  /** Optional capabilities granted to the plugin. */
  readonly grantedCapabilities?: readonly string[];
  /** Optional executor limits advertised for host throttling hints. */
  readonly executor?: {
    readonly method?: string;
    readonly timeoutMs?: number;
    readonly maxConcurrency?: number;
    readonly maxPayloadBytes?: number;
    readonly maxCallsPerSecond?: number;
  };
  /** Optional export capability metadata. */
  readonly exportCapabilities?: readonly {
    readonly format: string;
    readonly kind?: string;
    readonly serializer?: string;
  }[];
  /** Optional lifecycle status. */
  readonly status?: "stable" | "preview" | "deprecated";
}

/** Request sent from the Canvas Panel to the host motion invocation callback. */
export interface CanvasPluginMotionInvokeRequest {
  readonly pluginId: string;
  readonly nodeType: string;
  readonly typeVersion: number;
  readonly mode: CanvasPluginMotionNodeMode;
  readonly nodeId: string;
  readonly timeMs: number;
  readonly frame: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly seed: number;
  readonly config: Readonly<Record<string, unknown>>;
  readonly dtMs?: number;
  readonly actor?: Readonly<Record<string, unknown>>;
  readonly world?: Readonly<Record<string, unknown>>;
  readonly events?: readonly unknown[];
  readonly vaultId?: string;
  readonly timeoutMs?: number;
}

/** Bounded generator output shape accepted by Canvas core normalization. */
export interface CanvasPluginMotionGeneratorOutput {
  readonly nodes?: readonly unknown[];
  readonly edges?: readonly unknown[];
  readonly strokes?: readonly unknown[];
  readonly tracks?: readonly unknown[];
}

/** Bounded response returned by the host motion invocation callback. */
export interface CanvasPluginMotionInvokeResult {
  readonly output?:
    CanvasPluginMotionGeneratorOutput | Readonly<Record<string, unknown>>;
  readonly usage?: Readonly<Record<string, unknown>>;
  readonly state?: Readonly<Record<string, unknown>>;
  readonly action?: Readonly<Record<string, unknown>>;
  readonly actions?: readonly Readonly<Record<string, unknown>>[];
  readonly events?: readonly Readonly<{
    readonly name: string;
    readonly payload?: unknown;
  }>[];
}

/**
 * Optional host hook injected into `CanvasPanel` for sandboxed plugin motion
 * node discovery and bounded execution.
 */
export interface CanvasPluginMotionHost {
  /** Resolved active plugin motion descriptors. */
  readonly nodes?: readonly CanvasPluginMotionNodeDescriptor[];
  /** Alternative lazy resolver for active plugin motion descriptors. */
  readonly listPluginMotionNodes?: () =>
    | readonly CanvasPluginMotionNodeDescriptor[]
    | Promise<readonly CanvasPluginMotionNodeDescriptor[]>;
  /** Invokes a bounded plugin motion node through the host sandbox. */
  readonly invoke?: (
    request: CanvasPluginMotionInvokeRequest,
  ) => Promise<CanvasPluginMotionInvokeResult>;
  /** Alternative host method name matching desktop bridge terminology. */
  readonly invokePluginMotionNode?: (
    request: CanvasPluginMotionInvokeRequest,
  ) => Promise<CanvasPluginMotionInvokeResult>;
}

/**
 * Resolves the descriptor list exposed by a {@link CanvasPluginMotionHost}.
 *
 * @param host Optional plugin motion host.
 * @returns Deterministic descriptor list (empty when unavailable).
 */
export function listCanvasPluginMotionNodes(
  host: CanvasPluginMotionHost | undefined,
): readonly CanvasPluginMotionNodeDescriptor[] {
  if (host === undefined) {
    return [];
  }
  const sortDescriptors = (
    descriptors: readonly CanvasPluginMotionNodeDescriptor[],
  ): readonly CanvasPluginMotionNodeDescriptor[] =>
    [...descriptors].sort((left, right) => {
      if (left.pluginId !== right.pluginId) {
        return left.pluginId < right.pluginId ? -1 : 1;
      }
      if (left.type !== right.type) {
        return left.type < right.type ? -1 : 1;
      }
      return left.typeVersion - right.typeVersion;
    });
  if (host.nodes !== undefined) {
    return sortDescriptors(
      normalizeCanvasPluginMotionDescriptors(
        host.nodes as unknown as readonly unknown[],
      ),
    );
  }
  if (host.listPluginMotionNodes !== undefined) {
    const result = host.listPluginMotionNodes();
    if (Array.isArray(result)) {
      return sortDescriptors(
        normalizeCanvasPluginMotionDescriptors(result as readonly unknown[]),
      );
    }
  }
  return [];
}

/**
 * Finds the active descriptor matching a plugin motion node identity.
 *
 * @param host Optional plugin motion host.
 * @param pluginId Plugin reverse-DNS identifier.
 * @param nodeType Node type token.
 * @param typeVersion Node type version.
 * @returns Matching descriptor or `undefined`.
 */
export function findCanvasPluginMotionNode(
  host: CanvasPluginMotionHost | undefined,
  pluginId: string,
  nodeType: string,
  typeVersion: number,
): CanvasPluginMotionNodeDescriptor | undefined {
  return listCanvasPluginMotionNodes(host).find(
    (descriptor) =>
      descriptor.pluginId === pluginId &&
      descriptor.type === nodeType &&
      descriptor.typeVersion === typeVersion,
  );
}

/**
 * Checks whether a plugin motion descriptor allows a requested mode.
 *
 * @param descriptor Resolved descriptor.
 * @param mode Requested generator/behavior mode.
 * @returns `true` when role permits execution.
 */
export function pluginMotionDescriptorAllowsMode(
  descriptor: CanvasPluginMotionNodeDescriptor,
  mode: CanvasPluginMotionNodeMode,
): boolean {
  const role = descriptor.role ?? "generator";
  return role === "both" || role === mode;
}

/**
 * Invokes a plugin motion node through whichever callback shape the injected
 * host provides.
 *
 * @param host Plugin motion host.
 * @param request Bounded invocation request.
 * @returns Host response.
 */
export async function invokeCanvasPluginMotionNode(
  host: CanvasPluginMotionHost,
  request: CanvasPluginMotionInvokeRequest,
): Promise<CanvasPluginMotionInvokeResult> {
  const invoke = host.invoke ?? host.invokePluginMotionNode;
  if (invoke === undefined) {
    throw new Error("Plugin motion host invoke callback is unavailable.");
  }
  return await invoke(request);
}

/**
 * Adapts catalog-style motion entries (`{ pluginId, node }`) or flat
 * descriptors into flat canvas power descriptors when building a host.
 *
 * @param entries Catalog entries or already-flat descriptors.
 * @returns Flat bounded descriptors.
 */
export function normalizeCanvasPluginMotionDescriptors(
  entries: readonly unknown[],
): readonly CanvasPluginMotionNodeDescriptor[] {
  const result: CanvasPluginMotionNodeDescriptor[] = [];
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const nested =
      typeof record.node === "object" &&
      record.node !== null &&
      !Array.isArray(record.node)
        ? (record.node as Record<string, unknown>)
        : record;
    if (
      typeof record.pluginId !== "string" ||
      typeof nested.type !== "string" ||
      typeof nested.typeVersion !== "number" ||
      typeof nested.label !== "string" ||
      typeof nested.configSchema !== "object" ||
      nested.configSchema === null
    ) {
      continue;
    }
    const fieldsRaw = (nested.configSchema as { fields?: unknown }).fields;
    if (!Array.isArray(fieldsRaw)) {
      continue;
    }
    const fields: CanvasPluginMotionConfigField[] = [];
    for (const rawField of fieldsRaw) {
      if (
        typeof rawField !== "object" ||
        rawField === null ||
        Array.isArray(rawField)
      ) {
        continue;
      }
      const field = rawField as Record<string, unknown>;
      if (
        typeof field.key !== "string" ||
        typeof field.label !== "string" ||
        typeof field.kind !== "string"
      ) {
        continue;
      }
      fields.push({
        key: field.key,
        kind: field.kind as CanvasPluginMotionConfigField["kind"],
        label: field.label,
        ...(typeof field.description === "string"
          ? { description: field.description }
          : {}),
        ...(field.required === true ? { required: true } : {}),
        ...(field.defaultValue !== undefined
          ? { defaultValue: field.defaultValue }
          : {}),
        ...(Array.isArray(field.options)
          ? {
              options: field.options.filter(
                (option): option is CanvasPluginMotionConfigOption =>
                  typeof option === "object" &&
                  option !== null &&
                  typeof (option as Record<string, unknown>).value ===
                    "string" &&
                  typeof (option as Record<string, unknown>).label === "string",
              ),
            }
          : {}),
        ...(typeof field.min === "number" ? { min: field.min } : {}),
        ...(typeof field.max === "number" ? { max: field.max } : {}),
        ...(typeof field.placeholder === "string"
          ? { placeholder: field.placeholder }
          : {}),
      });
    }
    result.push({
      pluginId: record.pluginId,
      ...(typeof record.pluginName === "string"
        ? { pluginName: record.pluginName }
        : {}),
      ...(typeof record.pluginVersion === "string"
        ? { pluginVersion: record.pluginVersion }
        : {}),
      type: nested.type,
      typeVersion: nested.typeVersion,
      label: nested.label,
      ...(typeof nested.description === "string"
        ? { description: nested.description }
        : {}),
      ...(typeof nested.category === "string"
        ? { category: nested.category }
        : {}),
      ...(typeof nested.icon === "string" ? { icon: nested.icon } : {}),
      ...(nested.role === "generator" ||
      nested.role === "behavior" ||
      nested.role === "both"
        ? { role: nested.role }
        : {}),
      configSchema: { fields },
      ...(typeof nested.defaultConfig === "object" &&
      nested.defaultConfig !== null &&
      !Array.isArray(nested.defaultConfig)
        ? {
            defaultConfig: nested.defaultConfig as Readonly<
              Record<string, unknown>
            >,
          }
        : {}),
      ...(Array.isArray(record.grantedCapabilities)
        ? {
            grantedCapabilities: record.grantedCapabilities.filter(
              (item): item is string => typeof item === "string",
            ),
          }
        : {}),
      ...(typeof nested.executor === "object" &&
      nested.executor !== null &&
      !Array.isArray(nested.executor)
        ? {
            executor: nested.executor as {
              readonly method?: string;
              readonly timeoutMs?: number;
              readonly maxConcurrency?: number;
              readonly maxPayloadBytes?: number;
              readonly maxCallsPerSecond?: number;
            },
          }
        : {}),
      ...(nested.status === "stable" ||
      nested.status === "preview" ||
      nested.status === "deprecated"
        ? { status: nested.status }
        : {}),
    });
  }
  return result;
}
