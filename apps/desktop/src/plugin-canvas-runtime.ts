import {
  buildKveriaMediaUrl,
  parseKveriaMediaUrl,
  type SourceRef,
} from "@kveria/core";
import {
  createCanvasNodeRegistryFromPluginContributions,
  isSafeCanvasMediaUrl,
  type CanvasNode,
  type CanvasPluginCanvasNodeEntryInput,
  type CanvasPluginNodeRegistration,
  type CanvasPluginNodeRegistryResult,
  type CanvasSandboxCapability,
  type CanvasSandboxBridgeErrorCode,
  type CanvasSandboxedRendererDescriptor,
} from "@kveria/canvas/core";
import type { CanvasSandboxHostOptions } from "@kveria/canvas";
import type {
  ActivePluginCanvasNodeEntryUi,
  KveriaRendererBridge,
  VaultExplorerNode,
  VaultMountStatusReportUi,
} from "@kveria/workbench-state";
import { getKveriaBridge } from "./workbench/types.ts";

/** Optional bridge dependency allowing deterministic unit tests. */
export type PluginCanvasRuntimeBridgeResolver = () =>
  Partial<KveriaRendererBridge> | undefined;

/** Workbench state snapshot inputs required for sandbox capability callbacks. */
export interface WorkbenchPluginCanvasRuntimeInput {
  /** Optional active Vault identifier for confined reads and media URLs. */
  readonly vaultId?: string | null;
  /** Explorer tree used to resolve per-SourceRef mount roots. */
  readonly explorerSources: readonly VaultExplorerNode[];
  /** Optional resolved mount report for local SourceRef overrides. */
  readonly vaultMountReport?: VaultMountStatusReportUi | null;
  /** Optional active Vault SourceRef descriptors. */
  readonly activeVaultSources?: readonly SourceRef[];
  /** Optional bridge resolver defaulting to `window.kveria`. */
  readonly resolveBridge?: PluginCanvasRuntimeBridgeResolver;
}

/** Options accepted when building the workbench sandbox host. */
export interface CreateWorkbenchPluginCanvasSandboxHostOptions extends WorkbenchPluginCanvasRuntimeInput {
  /** Conversion result produced from active plugin Canvas node entries. */
  readonly conversion: CanvasPluginNodeRegistryResult;
}

function isAbsoluteFilesystemPath(value: string): boolean {
  return value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value);
}

function createSandboxHostError(
  code: CanvasSandboxBridgeErrorCode,
  message: string,
): Error {
  const error = new Error(message) as Error & {
    code: CanvasSandboxBridgeErrorCode;
  };
  error.code = code;
  return error;
}

const PLUGIN_ASSET_SCHEME_URL_PREFIX = "kveria-plugin-asset://";

function isSafePluginCanvasAssetUrl(
  value: unknown,
  pluginId: string,
): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 2048 ||
    /[\u0000-\u001f\u007f\s"'<>\\]/.test(value)
  ) {
    return false;
  }
  if (!value.startsWith(PLUGIN_ASSET_SCHEME_URL_PREFIX)) {
    // Browser-only E2E/static hosts may serve a root-relative fixture file;
    // the Electron host always returns a canonical kveria-plugin-asset:// URL.
    return (
      value.startsWith("/") && !value.startsWith("//") && !value.includes("..")
    );
  }
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "kveria-plugin-asset:" &&
      parsed.hostname === pluginId &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.port === "" &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

function findPluginNodeRegistration(
  conversion: CanvasPluginNodeRegistryResult,
  node: CanvasNode,
): CanvasPluginNodeRegistration | undefined {
  return conversion.registrations.find(
    (registration) =>
      registration.nodeType === node.type &&
      registration.typeVersion === node.typeVersion,
  );
}

const REQUIRED_PLUGIN_GRANT: Readonly<Record<CanvasSandboxCapability, string>> =
  {
    "node.read": "ui:panel",
    "node.write": "ui:panel",
    "vault.read": "vault:read",
    "vault.write": "vault:write",
    "media.read": "vault:read",
    "approval.request": "ui:panel",
    "export.request": "ui:panel",
    "action.dispatch": "ui:panel",
  };

function requireSandboxDescriptor(
  conversion: CanvasPluginNodeRegistryResult,
  node: CanvasNode,
  capability: CanvasSandboxCapability,
): {
  readonly registration: CanvasPluginNodeRegistration;
  readonly renderer: CanvasSandboxedRendererDescriptor;
} {
  const registration = findPluginNodeRegistration(conversion, node);
  if (
    registration === undefined ||
    registration.definition.renderer.tier !== "sandboxed"
  ) {
    throw createSandboxHostError(
      "METHOD_UNAVAILABLE",
      "Plugin sandbox renderer metadata is unavailable for this node.",
    );
  }
  const renderer = registration.definition.renderer;
  if (!(renderer.capabilities ?? []).includes(capability)) {
    throw createSandboxHostError(
      "CAPABILITY_DENIED",
      `Sandbox capability "${capability}" is not granted to this plugin node.`,
    );
  }
  const granted = new Set(registration.source.grantedCapabilities ?? []);
  const requiredGrant = REQUIRED_PLUGIN_GRANT[capability];
  if (!granted.has(requiredGrant)) {
    throw createSandboxHostError(
      "CAPABILITY_DENIED",
      `Plugin capability "${requiredGrant}" is required for sandbox capability "${capability}".`,
    );
  }
  return { registration, renderer };
}

function resolveEffectiveSourceRefId(
  input: WorkbenchPluginCanvasRuntimeInput,
  registration: CanvasPluginNodeRegistration,
  node: CanvasNode,
  requestedSourceRefId?: string,
): string {
  const allowedSourceRefIds = registration.source.allowedSourceRefIds;
  const nodeSourceRefId =
    typeof node.data.sourceRefId === "string" &&
    node.data.sourceRefId.length > 0
      ? node.data.sourceRefId
      : undefined;
  const effective = requestedSourceRefId ?? nodeSourceRefId;
  if (allowedSourceRefIds !== undefined) {
    if (effective === undefined || !allowedSourceRefIds.includes(effective)) {
      throw createSandboxHostError(
        "CAPABILITY_DENIED",
        `Plugin "${registration.pluginId}" SourceRef confinement denies the requested source.`,
      );
    }
    return effective;
  }
  if (effective !== undefined) {
    return effective;
  }
  const fallback = input.activeVaultSources?.[0]?.id;
  if (fallback === undefined) {
    throw createSandboxHostError(
      "CAPABILITY_DENIED",
      "A SourceRef identifier is required for plugin sandbox Vault access.",
    );
  }
  return fallback;
}

function resolveSourceRefRootDir(
  input: WorkbenchPluginCanvasRuntimeInput,
  sourceRefId: string,
): string | null {
  const rootNode = input.explorerSources.find(
    (item) => item.sourceRefId === sourceRefId && item.parentId === null,
  );
  if (rootNode !== undefined && isAbsoluteFilesystemPath(rootNode.path)) {
    return rootNode.path.replace(/[\\/]+$/, "");
  }
  const mount = input.vaultMountReport?.sources.find(
    (source) =>
      source.sourceRefId === sourceRefId &&
      source.resolvedPath !== undefined &&
      isAbsoluteFilesystemPath(source.resolvedPath),
  );
  if (mount?.resolvedPath !== undefined) {
    return mount.resolvedPath.replace(/[\\/]+$/, "");
  }
  const source = input.activeVaultSources?.find(
    (item) => item.id === sourceRefId,
  );
  if (source !== undefined && isAbsoluteFilesystemPath(source.rootUri)) {
    return source.rootUri.replace(/[\\/]+$/, "");
  }
  return null;
}

/**
 * Builds the browser-safe Canvas node registry from the typed active plugin
 * Canvas node catalog without mutating the global bundled singleton.
 *
 * @param entries Active plugin Canvas node entries from `activePluginContributions.canvasNodes`.
 * @returns Registry composition result with deterministic diagnostics and owners.
 */
export function buildWorkbenchPluginCanvasRegistry(
  entries: readonly ActivePluginCanvasNodeEntryUi[],
): CanvasPluginNodeRegistryResult {
  return createCanvasNodeRegistryFromPluginContributions(
    entries as unknown as readonly CanvasPluginCanvasNodeEntryInput[],
  );
}

/**
 * Creates the host-mediated sandbox renderer options for the workbench Canvas
 * Panel. Capability callbacks are gated by the converted descriptor, plugin
 * effective grants, SourceRef confinement and active Vault scope; approval and
 * export requests fail closed until a safe host dialog integration exists.
 *
 * @param options Conversion result, active Vault snapshot and optional bridge resolver.
 * @returns Sandbox host callbacks passed to `CanvasPanel`.
 */
export function createWorkbenchPluginCanvasSandboxHost(
  options: CreateWorkbenchPluginCanvasSandboxHostOptions,
): CanvasSandboxHostOptions {
  const resolveBridge = options.resolveBridge ?? getKveriaBridge;
  const vaultId =
    options.vaultId !== undefined && options.vaultId !== null
      ? options.vaultId
      : undefined;
  const requireVaultId = (): string => {
    if (vaultId === undefined || vaultId.length === 0) {
      throw createSandboxHostError(
        "METHOD_UNAVAILABLE",
        "No active Vault is available for plugin sandbox access.",
      );
    }
    return vaultId;
  };

  return {
    resolveRendererAssetUrl: async (
      descriptor: CanvasSandboxedRendererDescriptor,
      context: { readonly node: CanvasNode },
    ) => {
      const registration = findPluginNodeRegistration(
        options.conversion,
        context.node,
      );
      if (
        registration === undefined ||
        registration.definition.renderer.tier !== "sandboxed"
      ) {
        return null;
      }
      const ownerRenderer = registration.definition.renderer;
      if (
        ownerRenderer.entry !== descriptor.entry ||
        ownerRenderer.sha256 !== descriptor.sha256
      ) {
        return null;
      }
      const bridge = resolveBridge();
      if (bridge?.readPluginCanvasNodeRenderer === undefined) {
        return null;
      }
      try {
        const result = await bridge.readPluginCanvasNodeRenderer({
          pluginId: registration.pluginId,
          nodeType: registration.nodeType,
          typeVersion: registration.typeVersion,
        });
        if (
          result.pluginId !== registration.pluginId ||
          result.nodeType !== registration.nodeType ||
          result.typeVersion !== registration.typeVersion ||
          result.entry !== descriptor.entry ||
          result.sha256 !== descriptor.sha256 ||
          !isSafePluginCanvasAssetUrl(result.url, registration.pluginId)
        ) {
          return null;
        }
        return result.url;
      } catch {
        return null;
      }
    },
    vaultRead: async (request) => {
      const { registration } = requireSandboxDescriptor(
        options.conversion,
        request.node,
        "vault.read",
      );
      const activeVaultId = requireVaultId();
      const sourceRefId = resolveEffectiveSourceRefId(
        options,
        registration,
        request.node,
        request.sourceRefId,
      );
      const root = resolveSourceRefRootDir(options, sourceRefId);
      if (root === null) {
        throw createSandboxHostError(
          "METHOD_UNAVAILABLE",
          "The Vault SourceRef root is unavailable for confined reads.",
        );
      }
      const bridge = resolveBridge();
      if (bridge?.readNote === undefined) {
        throw createSandboxHostError(
          "METHOD_UNAVAILABLE",
          "Vault read bridge is unavailable for plugin sandbox access.",
        );
      }
      const result = await bridge.readNote({
        vaultId: activeVaultId,
        filePath: `${root}/${request.path}`,
      });
      return {
        path: request.path,
        sourceRefId,
        content: result.content,
        byteSize: result.byteSize,
        ...(typeof result.sha256 === "string" ? { sha256: result.sha256 } : {}),
      };
    },
    resolveMedia: async (request) => {
      const { registration } = requireSandboxDescriptor(
        options.conversion,
        request.node,
        "media.read",
      );
      const activeVaultId = requireVaultId();
      const sourceRefId = resolveEffectiveSourceRefId(
        options,
        registration,
        request.node,
        request.sourceRefId,
      );
      if (
        options.activeVaultSources !== undefined &&
        !options.activeVaultSources.some((source) => source.id === sourceRefId)
      ) {
        throw createSandboxHostError(
          "CAPABILITY_DENIED",
          `SourceRef "${sourceRefId}" is not part of the active Vault.`,
        );
      }
      try {
        return {
          url: buildKveriaMediaUrl(activeVaultId, sourceRefId, request.path),
        };
      } catch {
        throw createSandboxHostError(
          "INVALID_PARAMS",
          "Media path cannot be resolved to a scoped kveria-media URL.",
        );
      }
    },
    requestApproval: () => {
      throw createSandboxHostError(
        "METHOD_UNAVAILABLE",
        "Host approval dialogs are not available for plugin Canvas sandbox renderers.",
      );
    },
    requestExport: () => {
      throw createSandboxHostError(
        "METHOD_UNAVAILABLE",
        "Host export delegation is not available for plugin Canvas sandbox renderers.",
      );
    },
  };
}

/**
 * Creates a bounded media resolver for declarative plugin node image views,
 * respecting Vault scope and plugin `allowedSourceRefIds` confinement.
 *
 * @param options Conversion result, active Vault snapshot and optional bridge resolver.
 * @returns Resolver mapping safe relative or scoped media values to `kveria-media://` URLs.
 */
export function createWorkbenchPluginCanvasMediaResolver(
  options: WorkbenchPluginCanvasRuntimeInput & {
    readonly conversion: CanvasPluginNodeRegistryResult;
  },
): (value: string, node: CanvasNode) => string | null {
  const vaultId =
    options.vaultId !== undefined && options.vaultId !== null
      ? options.vaultId
      : undefined;
  return (value: string, node: CanvasNode): string | null => {
    if (vaultId === undefined || vaultId.length === 0) {
      return null;
    }
    const registration = findPluginNodeRegistration(options.conversion, node);
    if (registration === undefined) {
      return null;
    }
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > 1024) {
      return null;
    }
    const allowedSourceRefIds = registration.source.allowedSourceRefIds;
    const nodeSourceRefId =
      typeof node.data.sourceRefId === "string" &&
      node.data.sourceRefId.length > 0
        ? node.data.sourceRefId
        : undefined;
    const resolveSourceId = (candidate?: string): string | null => {
      if (allowedSourceRefIds !== undefined) {
        const preferred = candidate ?? options.activeVaultSources?.[0]?.id;
        if (
          preferred !== undefined &&
          allowedSourceRefIds.includes(preferred)
        ) {
          return preferred;
        }
        return allowedSourceRefIds[0] ?? null;
      }
      return candidate ?? options.activeVaultSources?.[0]?.id ?? null;
    };
    if (trimmed.toLowerCase().startsWith("kveria-media://")) {
      if (!isSafeCanvasMediaUrl(trimmed)) {
        return null;
      }
      const parsed = parseKveriaMediaUrl(trimmed);
      if (parsed === null || parsed.vaultId !== vaultId) {
        return null;
      }
      if (
        parsed.sourceId.length === 0 ||
        (allowedSourceRefIds !== undefined &&
          !allowedSourceRefIds.includes(parsed.sourceId))
      ) {
        return null;
      }
      return trimmed;
    }
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed)) {
      return null;
    }
    const relativePath = trimmed.replace(/^\.\/+/, "");
    if (
      relativePath.length === 0 ||
      relativePath.startsWith("/") ||
      relativePath.includes("\\") ||
      relativePath
        .split("/")
        .some((segment) => segment === ".." || segment === "")
    ) {
      return null;
    }
    const sourceRefId = resolveSourceId(nodeSourceRefId);
    if (sourceRefId === null) {
      return null;
    }
    try {
      return buildKveriaMediaUrl(vaultId, sourceRefId, relativePath);
    } catch {
      return null;
    }
  };
}
