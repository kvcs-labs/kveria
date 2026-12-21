import type {
  CapabilityGrantMode,
  LatticeLayerName,
  PluginCredentialHandle,
  PluginGraphLayoutHint,
  PluginGraphNodeStyleDefault,
} from "@kveria/core";

export type {
  PluginCredentialHandle,
  PluginGraphLayoutHint,
  PluginGraphNodeStyleDefault,
};

/** Default per-invocation execution timeout in milliseconds (30 seconds). */
export const DEFAULT_PLUGIN_TIMEOUT_MS = 30_000;

/** Default startup and handshake timeout in milliseconds (5 seconds). */
export const DEFAULT_PLUGIN_STARTUP_TIMEOUT_MS = 5_000;

/**
 * Machine-readable error codes emitted by the isolated multi-runtime plugin host.
 */
export type PluginHostErrorCode =
  | "CAPABILITY_DENIED"
  | "CAPABILITY_APPROVAL_REQUIRED"
  | "HOST_DISPOSED"
  | "PLUGIN_NOT_FOUND"
  | "PLUGIN_ALREADY_REGISTERED"
  | "PLUGIN_UNHEALTHY"
  | "RUNTIME_CRASHED"
  | "RUNTIME_TIMEOUT"
  | "INVALID_PLUGIN_CONFIG"
  | "NETWORK_NOT_ALLOWED"
  | "UNSAFE_ENTRYPOINT"
  | "CANCELLED"
  | "LIMIT_EXCEEDED"
  | "PAYLOAD_TOO_LARGE";

/**
 * Optional diagnostic metadata attached to a `PluginHostError`.
 */
export interface PluginHostErrorOptions {
  /** Blocking security lattice layer when rejected by `evaluateCapabilityAccess`. */
  readonly blockingLayer?: LatticeLayerName;
  /** Structured audit reason code from the capability evaluator or runtime. */
  readonly reasonCode?: string;
  /** Optional underlying error cause. */
  readonly cause?: unknown;
}

/**
 * Structured error thrown by the Kveria plugin host with deterministic error
 * codes and optional capability-lattice diagnostic metadata.
 */
export class PluginHostError extends Error {
  /** Machine-readable plugin host failure code. */
  readonly code: PluginHostErrorCode;
  /** Blocking lattice layer when capability verification failed. */
  readonly blockingLayer?: LatticeLayerName;
  /** Structured audit reason code when applicable. */
  readonly reasonCode?: string;

  /**
   * Constructs a `PluginHostError` instance.
   *
   * @param code Machine-readable failure classification code.
   * @param message Human-readable diagnostic description.
   * @param options Optional blocking layer, reason code, and cause metadata.
   */
  constructor(
    code: PluginHostErrorCode,
    message: string,
    options?: PluginHostErrorOptions,
  ) {
    super(
      message,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "PluginHostError";
    this.code = code;
    this.blockingLayer = options?.blockingLayer;
    this.reasonCode = options?.reasonCode;
  }
}

/** Supported plugin execution isolation runtimes. */
export type PluginRuntimeKind = "js-utility" | "wasm" | "sidecar" | "remote";

/** Supported plugin functional role categories. */
export type PluginHostKind =
  "provider" | "ingestor" | "retriever" | "workbench-panel";

/** Canonical capability identifiers recognized by the plugin host. */
export type PluginHostCapabilityName =
  | "vault:read"
  | "vault:write"
  | "llm:complete"
  | "llm:embed"
  | "network:outbound"
  | "pty:spawn"
  | "ui:panel"
  | "ui:theme"
  | "process:spawn";

/** Custom LLM provider contribution declared in a plugin manifest. */
export interface PluginHostLlmProviderContribution {
  /** Stable provider identifier unique within the plugin manifest. */
  readonly id: string;
  /** Human-readable provider display label. */
  readonly label: string;
  /** Supported model identifiers. */
  readonly models: readonly string[];
  /** Optional `ProviderFeatureFlags` capability bitmask. */
  readonly capabilities?: number;
  /** Optional structured feature flags. */
  readonly featureFlags?: {
    readonly streaming?: boolean;
    readonly toolCalling?: boolean;
    readonly structuredJson?: boolean;
    readonly embeddings?: boolean;
    readonly rerank?: boolean;
    readonly vision?: boolean;
  };
  /** Deployment boundary (`"local"`, `"intranet"`, or `"cloud"`). */
  readonly kind?: "local" | "intranet" | "cloud";
  /** Optional display or remote base URL. */
  readonly baseUrl?: string;
  /** Optional runtime RPC method override (defaults to `"llm.complete"`). */
  readonly method?: string;
}

/** Bounded Canvas projection RPC descriptor declared by a `canvas-projection` viewer. */
export interface PluginHostCanvasProjectionDescriptor {
  /** Runtime RPC method override (defaults to `"canvas.project"`). */
  readonly method?: string;
  /** Per-call timeout in milliseconds (default 10000, max 30000). */
  readonly timeoutMs?: number;
  /** Maximum projection response payload bytes (max 16 MiB). */
  readonly maxPayloadBytes?: number;
}

/** Custom file-viewer or workbench panel contribution declared in a plugin manifest. */
export interface PluginHostFileViewerContribution {
  /** Stable viewer identifier unique within the plugin manifest. */
  readonly id: string;
  /** Human-readable viewer display label. */
  readonly label: string;
  /** Dot-prefixed file extensions handled (e.g. `[".excalidraw", ".xmind"]`). */
  readonly extensions: readonly string[];
  /** Optional MIME media types handled. */
  readonly mediaTypes?: readonly string[];
  /** Workbench presentation mode (`"file-viewer"`, `"custom-panel"`, or `"canvas-projection"`). */
  readonly panelKind: "file-viewer" | "custom-panel" | "canvas-projection";
  /** Whether the viewer renders read-only previews. */
  readonly readOnly?: boolean;
  /** Optional runtime RPC method override (defaults to `"viewer.render"`). */
  readonly method?: string;
  /** Optional bounded projection RPC descriptor for `"canvas-projection"` viewers. */
  readonly projection?: PluginHostCanvasProjectionDescriptor;
}

/** Document format ingestor contribution declared in a plugin manifest. */
export interface PluginHostIngestorContribution {
  /** Stable ingestor identifier unique within the plugin manifest. */
  readonly id: string;
  /** Optional human-readable ingestor display label. */
  readonly label?: string;
  /** Dot-prefixed file extensions supported. */
  readonly extensions: readonly string[];
  /** MIME media types supported. */
  readonly mediaTypes: readonly string[];
  /** Optional runtime RPC method override (defaults to `"ingestor.ingest"`). */
  readonly method?: string;
}

/** Agent tool contribution declared in a plugin manifest. */
export interface PluginHostToolContribution {
  /** Unique function name exposed to the agent tool loop. */
  readonly name: string;
  /** Concise description guiding model invocation. */
  readonly description: string;
  /** JSON Schema object describing accepted arguments. */
  readonly inputSchema: Record<string, unknown>;
  /** Required capabilities enforced against plugin grants and Option 3A approvals. */
  readonly requiredCapabilities: readonly PluginHostCapabilityName[];
  /** Optional Option 3A operation kind hint. */
  readonly operationKind?:
    | "vault_read"
    | "vault_write"
    | "prompt_proposal"
    | "process_spawn"
    | "external_network";
  /** Optional explicit flag requiring interactive user approval. */
  readonly requiresApproval?: boolean;
  /** Optional runtime RPC method override (defaults to `"tool.execute"`). */
  readonly method?: string;
}

/** Manifest trust tiers permitted for plugin-contributed Canvas node renderers. */
export type PluginHostCanvasNodeTrustTier = "declarative" | "sandboxed";

/** Export formats a host-catalog Canvas node contribution may declare. */
export type PluginHostCanvasNodeExportFormat =
  | "markdown"
  | "mermaid"
  | "svg"
  | "png"
  | "html"
  | "pdf"
  | "json"
  | "video"
  | "excalidraw"
  | "drawio";

/** Export payload kind declared by a Canvas node contribution. */
export type PluginHostCanvasNodeExportKind =
  "semantic" | "static-frame" | "snapshot" | "stream";

/** Host-mediated capabilities grantable to sandboxed Canvas renderers. */
export type PluginHostCanvasSandboxCapability =
  | "node.read"
  | "node.write"
  | "vault.read"
  | "vault.write"
  | "media.read"
  | "approval.request"
  | "export.request"
  | "action.dispatch";

/** Declarative host-rendered view kind accepted in manifest contributions. */
export type PluginHostCanvasDeclarativeView =
  "form" | "table" | "markdown" | "image" | "key-value" | "controls";

/** Allowlisted config field widget type accepted in manifest contributions. */
export type PluginHostCanvasConfigFieldType =
  | "text"
  | "textarea"
  | "markdown"
  | "number"
  | "integer"
  | "boolean"
  | "select"
  | "color";

/** JSON-compatible value stored in contributed Canvas node data. */
export type PluginHostCanvasJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly PluginHostCanvasJsonValue[]
  | { readonly [key: string]: PluginHostCanvasJsonValue };

/** Typed port contribution for Canvas node inputs/outputs. */
export interface PluginHostCanvasNodePortContribution {
  readonly id: string;
  readonly label?: string;
  readonly labelI18n?: { readonly "zh-CN"?: string };
  readonly dataType: string;
  readonly multiple?: boolean;
  readonly required?: boolean;
  readonly description?: string;
}

/** Select option contribution for a declarative config field. */
export interface PluginHostCanvasConfigOptionContribution {
  readonly value: string;
  readonly label: string;
  readonly labelI18n?: { readonly "zh-CN"?: string };
}

/** Declarative node configuration field contribution. */
export interface PluginHostCanvasConfigFieldContribution {
  readonly key: string;
  readonly type: PluginHostCanvasConfigFieldType;
  readonly label: string;
  readonly labelI18n?: { readonly "zh-CN"?: string };
  readonly description?: string;
  readonly required?: boolean;
  readonly readOnly?: boolean;
  readonly placeholder?: string;
  readonly options?: readonly PluginHostCanvasConfigOptionContribution[];
  readonly min?: number;
  readonly max?: number;
  readonly maxLength?: number;
  readonly defaultValue?: PluginHostCanvasJsonValue;
}

/** Declarative node configuration schema contribution. */
export interface PluginHostCanvasNodeConfigSchemaContribution {
  readonly fields: readonly PluginHostCanvasConfigFieldContribution[];
}

/** Host-mediated declarative renderer descriptor contribution. */
export interface PluginHostCanvasDeclarativeRendererContribution {
  readonly tier: "declarative";
  readonly view: PluginHostCanvasDeclarativeView;
  readonly fields?: readonly string[];
  readonly readOnly?: boolean;
}

/** Sandboxed iframe renderer descriptor contribution with pinned checksum. */
export interface PluginHostCanvasSandboxedRendererContribution {
  readonly tier: "sandboxed";
  readonly entry: string;
  readonly sha256: string;
  readonly capabilities?: readonly PluginHostCanvasSandboxCapability[];
  readonly timeoutMs?: number;
  readonly maxPayloadBytes?: number;
  readonly maxMessagesPerSecond?: number;
}

/** Renderer descriptor contribution (trusted tier is host-bundled only). */
export type PluginHostCanvasNodeRendererContribution =
  | PluginHostCanvasDeclarativeRendererContribution
  | PluginHostCanvasSandboxedRendererContribution;

/** Declared Canvas node export capability contribution. */
export interface PluginHostCanvasNodeExportCapabilityContribution {
  readonly format: PluginHostCanvasNodeExportFormat;
  readonly kind: PluginHostCanvasNodeExportKind;
  readonly serializer?: string;
}

/** Declarative version migration step contribution (no executable code). */
export interface PluginHostCanvasNodeMigrationContribution {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly renamedFields?: Readonly<Record<string, string>>;
  readonly defaultValues?: Readonly<Record<string, PluginHostCanvasJsonValue>>;
  readonly removedFields?: readonly string[];
}

/** Safe declarative Canvas node style defaults. */
export interface PluginHostCanvasNodeStyleDefaultsContribution {
  readonly fill?: string;
  readonly stroke?: string;
  readonly textColor?: string;
  readonly opacity?: number;
  readonly strokeWidth?: number;
  readonly fontSize?: number;
}

/** Safe declarative Canvas node layout hints. */
export interface PluginHostCanvasNodeLayoutHintsContribution {
  readonly defaultWidth?: number;
  readonly defaultHeight?: number;
  readonly minWidth?: number;
  readonly minHeight?: number;
  readonly resizable?: boolean;
}

/** Canvas node contribution declared in `PluginHostManifest.contributes.canvasNodes`. */
export interface PluginHostCanvasNodeContribution {
  readonly type: string;
  readonly typeVersion: number;
  readonly label: string;
  readonly labelI18n?: { readonly "zh-CN"?: string };
  readonly description?: string;
  readonly descriptionI18n?: { readonly "zh-CN"?: string };
  readonly category: string;
  readonly icon: string;
  readonly inputs: readonly PluginHostCanvasNodePortContribution[];
  readonly outputs: readonly PluginHostCanvasNodePortContribution[];
  readonly configSchema: PluginHostCanvasNodeConfigSchemaContribution;
  readonly defaultData: Readonly<Record<string, PluginHostCanvasJsonValue>>;
  readonly renderer: PluginHostCanvasNodeRendererContribution;
  readonly exportCapabilities: readonly PluginHostCanvasNodeExportCapabilityContribution[];
  readonly agentDescription: string;
  readonly agentReadableFields?: readonly string[];
  readonly agentWritableFields?: readonly string[];
  readonly migrations?: readonly PluginHostCanvasNodeMigrationContribution[];
  readonly styleDefaults?: PluginHostCanvasNodeStyleDefaultsContribution;
  readonly layoutHints?: PluginHostCanvasNodeLayoutHintsContribution;
  readonly status?: "stable" | "preview" | "deprecated";
}

/** JSON-compatible config value in plugin workflow node contributions. */
export type PluginHostWorkflowJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly PluginHostWorkflowJsonValue[]
  | { readonly [key: string]: PluginHostWorkflowJsonValue };

/** Typed workflow node port contribution. */
export interface PluginHostWorkflowNodePortContribution {
  readonly id: string;
  readonly direction: "input" | "output";
  readonly dataType: string;
  readonly label?: string;
  readonly required?: boolean;
  readonly multiple?: boolean;
  readonly description?: string;
}

/** Config field contribution for a plugin workflow node. */
export interface PluginHostWorkflowConfigFieldContribution {
  readonly key: string;
  readonly kind:
    "string" | "text" | "number" | "integer" | "boolean" | "select" | "json";
  readonly label: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly defaultValue?: PluginHostWorkflowJsonValue;
  readonly options?: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly min?: number;
  readonly max?: number;
  readonly placeholder?: string;
}

/** Declarative config schema for a plugin workflow node. */
export interface PluginHostWorkflowNodeConfigSchemaContribution {
  readonly fields: readonly PluginHostWorkflowConfigFieldContribution[];
}

/** Bounded JSON-RPC executor descriptor for a plugin workflow node. */
export interface PluginHostWorkflowNodeExecutorContribution {
  readonly method: string;
  readonly timeoutMs?: number;
  readonly maxConcurrency?: number;
  readonly maxPayloadBytes?: number;
  readonly maxCallsPerRun?: number;
  readonly cancelMethod?: string;
}

/** Optional plugin workflow node UI trust descriptor. */
export type PluginHostWorkflowNodeUiContribution =
  | { readonly tier: "declarative"; readonly readOnly?: boolean }
  | {
      readonly tier: "sandboxed";
      readonly entry: string;
      readonly sha256: string;
      readonly timeoutMs?: number;
      readonly maxPayloadBytes?: number;
      readonly maxMessagesPerSecond?: number;
    };

/** Declared output export capability for a plugin workflow node. */
export interface PluginHostWorkflowNodeExportCapabilityContribution {
  readonly format: "markdown" | "text" | "json" | "svg" | "canvas";
  readonly kind: "semantic" | "artifact";
  readonly serializer?: string;
}

/** Agent tool metadata for a plugin workflow node. */
export interface PluginHostWorkflowNodeAgentToolMetadata {
  readonly description?: string;
  readonly callable?: boolean;
  readonly readOnly?: boolean;
}

/** Trigger lanes declared by a plugin workflow node. */
export interface PluginHostWorkflowNodeTriggersContribution {
  readonly manual?: boolean;
  readonly agent?: boolean;
  readonly mcp?: boolean;
  readonly cli?: boolean;
  readonly schedule?: boolean;
  readonly "file-watch"?: boolean;
  readonly webhook?: boolean;
}

/** Workflow node contribution declared in `contributes.workflowNodes`. */
export interface PluginHostWorkflowNodeContribution {
  readonly type: string;
  readonly typeVersion: number;
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  readonly icon?: string;
  readonly ports: readonly PluginHostWorkflowNodePortContribution[];
  readonly configSchema: PluginHostWorkflowNodeConfigSchemaContribution;
  readonly defaultConfig?: Readonly<
    Record<string, PluginHostWorkflowJsonValue>
  >;
  readonly requiredCapabilities: readonly PluginHostCapabilityName[];
  readonly requiresApproval?: boolean;
  readonly executor: PluginHostWorkflowNodeExecutorContribution;
  readonly ui?: PluginHostWorkflowNodeUiContribution;
  readonly exportCapabilities: readonly PluginHostWorkflowNodeExportCapabilityContribution[];
  readonly agentTool?: PluginHostWorkflowNodeAgentToolMetadata;
  readonly triggers?: PluginHostWorkflowNodeTriggersContribution;
  readonly status?: "stable" | "preview" | "deprecated";
}

/** JSON-compatible config value in plugin motion node contributions. */
export type PluginHostMotionJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly PluginHostMotionJsonValue[]
  | { readonly [key: string]: PluginHostMotionJsonValue };

/** Plugin motion node role (`generator`, `behavior`, or both). */
export type PluginHostMotionNodeRole = "generator" | "behavior" | "both";

/** Declarative config field contribution for a plugin motion node. */
export interface PluginHostMotionNodeConfigFieldContribution {
  readonly key: string;
  readonly kind:
    "string" | "text" | "number" | "integer" | "boolean" | "select" | "json";
  readonly label: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly defaultValue?: PluginHostMotionJsonValue;
  readonly options?: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly min?: number;
  readonly max?: number;
  readonly placeholder?: string;
}

/** Declarative config schema for a plugin motion node. */
export interface PluginHostMotionNodeConfigSchemaContribution {
  readonly fields: readonly PluginHostMotionNodeConfigFieldContribution[];
}

/** Bounded JSON-RPC executor descriptor for a plugin motion node. */
export interface PluginHostMotionNodeExecutorContribution {
  readonly method: string;
  readonly timeoutMs?: number;
  readonly maxConcurrency?: number;
  readonly maxPayloadBytes?: number;
  readonly maxCallsPerSecond?: number;
  readonly cancelMethod?: string;
}

/** Declared output export capability for a plugin motion node. */
export interface PluginHostMotionNodeExportCapabilityContribution {
  readonly format: "markdown" | "svg" | "json";
  readonly kind?: "semantic" | "static-frame" | "snapshot";
  readonly serializer?: string;
}

/** Agent tool metadata for a plugin motion node. */
export interface PluginHostMotionNodeAgentToolMetadata {
  readonly description?: string;
  readonly callable?: boolean;
  readonly readOnly?: boolean;
}

/** Motion node contribution declared in `contributes.motionNodes`. */
export interface PluginHostMotionNodeContribution {
  readonly type: string;
  readonly typeVersion: number;
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  readonly icon?: string;
  readonly configSchema: PluginHostMotionNodeConfigSchemaContribution;
  readonly defaultConfig?: Readonly<Record<string, PluginHostMotionJsonValue>>;
  readonly requiredCapabilities: readonly PluginHostCapabilityName[];
  readonly role?: PluginHostMotionNodeRole;
  readonly executor: PluginHostMotionNodeExecutorContribution;
  readonly exportCapabilities?: readonly PluginHostMotionNodeExportCapabilityContribution[];
  readonly agentTool?: PluginHostMotionNodeAgentToolMetadata;
  readonly status?: "stable" | "preview" | "deprecated";
}

/** Surface colors for a host-validated plugin theme contribution. */
export interface PluginHostThemeSurfaceTokens {
  readonly window: string;
  readonly panel: string;
  readonly canvas: string;
  readonly elevated: string;
  readonly hover: string;
  readonly active: string;
}

/** Text colors for a host-validated plugin theme contribution. */
export interface PluginHostThemeTextTokens {
  readonly primary: string;
  readonly secondary: string;
  readonly muted: string;
  readonly inverse: string;
  readonly accent: string;
}

/** Border colors for a host-validated plugin theme contribution. */
export interface PluginHostThemeBorderTokens {
  readonly subtle: string;
  readonly strong: string;
  readonly focus: string;
}

/** Accent colors for a host-validated plugin theme contribution. */
export interface PluginHostThemeAccentTokens {
  readonly primary: string;
  readonly hover: string;
  readonly active: string;
  readonly container: string;
  readonly onContainer: string;
}

/** Foreground/background status color pair for a plugin theme contribution. */
export interface PluginHostThemeStatusColorPair {
  readonly fg: string;
  readonly bg: string;
}

/** Status colors for a host-validated plugin theme contribution. */
export interface PluginHostThemeStatusTokens {
  readonly success: PluginHostThemeStatusColorPair;
  readonly warning: PluginHostThemeStatusColorPair;
  readonly danger: PluginHostThemeStatusColorPair;
  readonly info: PluginHostThemeStatusColorPair;
}

/** Shadow/focus effect tokens for a host-validated plugin theme contribution. */
export interface PluginHostThemeEffectTokens {
  readonly shadowStrength: number;
  readonly focusRingWidth: number;
  readonly focusRingOpacity: number;
}

/** Allowlisted font family ids for a host-validated plugin theme contribution. */
export interface PluginHostThemeFontFamilies {
  readonly ui: "system" | "sans" | "serif" | "mono" | "rounded";
  readonly editor: "system" | "sans" | "serif" | "mono" | "rounded";
  readonly mono: "system" | "sans" | "serif" | "mono" | "rounded";
}

/** Closed semantic token set for one light/dark plugin theme appearance. */
export interface PluginHostThemeTokens {
  readonly surfaces: PluginHostThemeSurfaceTokens;
  readonly text: PluginHostThemeTextTokens;
  readonly borders: PluginHostThemeBorderTokens;
  readonly accent: PluginHostThemeAccentTokens;
  readonly status: PluginHostThemeStatusTokens;
  readonly effects: PluginHostThemeEffectTokens;
  readonly radiusScale: number;
  readonly densityScale: number;
  readonly fontFamilies: PluginHostThemeFontFamilies;
  readonly motionDurationScale: number;
}

/** Partial allowlisted editor syntax token colors. */
export type PluginHostThemeSyntaxTokens = Readonly<
  Partial<
    Record<
      | "keyword"
      | "string"
      | "number"
      | "comment"
      | "function"
      | "type"
      | "variable"
      | "constant"
      | "operator"
      | "punctuation"
      | "heading"
      | "link",
      string
    >
  >
>;

/** Optional light/dark editor syntax token colors for a plugin theme. */
export interface PluginHostThemeEditorSyntax {
  readonly light?: PluginHostThemeSyntaxTokens;
  readonly dark?: PluginHostThemeSyntaxTokens;
}

/** Safe token-only plugin theme contribution declared in `contributes.themes`. */
export interface PluginHostThemeContribution {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly appearance: "light" | "dark" | "both";
  readonly light?: PluginHostThemeTokens;
  readonly dark?: PluginHostThemeTokens;
  readonly editorSyntax?: PluginHostThemeEditorSyntax;
  readonly author?: string;
  readonly status?: "stable" | "preview" | "deprecated";
}

/** Optional v0.1.0 extension point contributions declared by a plugin manifest. */
export interface PluginHostContributes {
  /** Contributed custom LLM providers (`LlmProvider`). */
  readonly llmProviders?: readonly PluginHostLlmProviderContribution[];
  /** Contributed custom file viewers and workbench panels (`FileViewer / CustomPanel`). */
  readonly fileViewers?: readonly PluginHostFileViewerContribution[];
  /** Contributed Vault document format ingestors (`Ingestor`). */
  readonly ingestors?: readonly PluginHostIngestorContribution[];
  /** Contributed capability-scoped agent tools (`Tool`). */
  readonly tools?: readonly PluginHostToolContribution[];
  /** Safe declarative node style defaults keyed by node type or semantic role. */
  readonly nodeStyleDefaults?: Readonly<
    Record<string, PluginGraphNodeStyleDefault>
  >;
  /** Bounded declarative layout hints keyed by node type or semantic role. */
  readonly layoutHints?: Readonly<Record<string, PluginGraphLayoutHint>>;
  /** Contributed Canvas node type definitions (`CanvasNodeContribution`). */
  readonly canvasNodes?: readonly PluginHostCanvasNodeContribution[];
  /** Contributed sandboxed workflow node definitions. */
  readonly workflowNodes?: readonly PluginHostWorkflowNodeContribution[];
  /** Contributed sandboxed motion/generator node definitions. */
  readonly motionNodes?: readonly PluginHostMotionNodeContribution[];
  /** Contributed safe token-only desktop appearance themes. */
  readonly themes?: readonly PluginHostThemeContribution[];
}

/**
 * Self-contained manifest schema matching `KvpkgManifestData` without
 * importing `@kveria/plugin-sdk` inside `@kveria/core`.
 */
export interface PluginHostManifest {
  /** Reverse-DNS plugin identifier. */
  readonly id: string;
  /** Human-readable display name. */
  readonly name: string;
  /** Semantic version string. */
  readonly version: string;
  /** Functional plugin category. */
  readonly kind: PluginHostKind;
  /** Execution runtime isolation mode (defaults to `"js-utility"`). */
  readonly runtime?: PluginRuntimeKind;
  /** Supported OS/architecture platform targets. */
  readonly platforms?: readonly string[];
  /** Relative POSIX entry point inside the plugin installation directory. */
  readonly entryPoint: string;
  /** Minimum compatible Kveria core version. */
  readonly minKveriaVersion: string;
  /** SPDX license expression or `"PROPRIETARY"`. */
  readonly license: string;
  /** Declared capability identifiers required by the plugin. */
  readonly capabilities: readonly string[];
  /** Outbound network allowlist for `network:outbound` / `remote` plugins. */
  readonly networkAllow?: readonly string[];
  /** Optional structured v0.1.0 extension contributions. */
  readonly contributes?: PluginHostContributes;
  /** Optional backwards-compatible alias of `contributes`. */
  readonly extensions?: PluginHostContributes;
}

/**
 * Host-owned scoped fetch function that injects credentials behind the host
 * boundary so plugins never observe raw secret tokens.
 */
export type HostScopedFetchFn = (
  creds: PluginCredentialHandle,
  url: string,
  init?: RequestInit,
) => Promise<Response>;

/** Registration descriptor for a verified plugin managed by the host dispatcher. */
export interface RegisteredPluginConfig {
  /** Validated plugin manifest metadata. */
  readonly manifest: PluginHostManifest;
  /** Absolute or relative installation root confining local plugin files. */
  readonly installDir: string;
  /** Expected 64-char hex SHA-256 digest of `manifest.json`. */
  readonly expectedManifestSha256: string;
  /** Actual 64-char hex SHA-256 digest of `manifest.json` on disk. */
  readonly actualManifestSha256: string;
  /** Global plugin execution kill-switch state. */
  readonly globalPluginsEnabled: boolean;
  /** Per-capability grant modes configured in the active user profile. */
  readonly profileGrants: Readonly<Record<string, CapabilityGrantMode>>;
  /** Optional allowlist of vault IDs permitted to invoke this plugin. */
  readonly allowedVaultIds?: readonly string[];
  /** Active vault ID evaluated during start/invoke when vault ACLs apply. */
  readonly activeVaultId?: string;
  /** Opaque credential handle forwarded to `fetchFor` for remote plugins. */
  readonly credentials?: PluginCredentialHandle;
  /** Host-scoped fetch broker required for `remote` runtime plugins. */
  readonly fetchFor?: HostScopedFetchFn;
  /** Optional default per-call timeout override in milliseconds. */
  readonly defaultTimeoutMs?: number;
  /** Optional startup and handshake timeout override in milliseconds (defaults to 5000ms). */
  readonly startupTimeoutMs?: number;
  /** Optional RPC/WASM method invoked as a startup handshake within `startupTimeoutMs`. */
  readonly handshakeMethod?: string;
  /** Optional structured parameters passed to `handshakeMethod`. */
  readonly handshakeParams?: Record<string, unknown>;
  /** Optional allowlist of Vault `SourceRef` IDs permitted for filesystem operations. */
  readonly allowedSourceRefIds?: readonly string[];
  /** When `true`, blocks outbound network operations during activation and runtime. */
  readonly offlineMode?: boolean;
  /** Optional explicit runtime sandbox status override (defaults to `true`). */
  readonly runtimeSandboxPassed?: boolean;
}

/** Structured invocation payload sent to a running plugin adapter. */
export interface PluginInvokeRequest {
  /** Target RPC method or exported WASM function name. */
  readonly method: string;
  /** Optional structured call parameters. */
  readonly params?: Record<string, unknown>;
  /** Optional per-call timeout override in milliseconds. */
  readonly timeoutMs?: number;
  /** Additional capabilities required for this specific invocation. */
  readonly requiredCapabilities?: readonly string[];
  /** Optional vault ID override for Layer 5 vault scope enforcement. */
  readonly vaultId?: string;
  /** Optional Vault `SourceRef` ID targeted by this invocation for confinement checks. */
  readonly sourceRefId?: string;
}

/** Lifecycle health state tracked per isolated plugin runtime instance. */
export type PluginRuntimeHealth = "idle" | "running" | "crashed" | "stopped";

/**
 * Minimal cross-runtime IPC handle satisfied by Electron's `UtilityProcess`,
 * Node/Bun `worker_threads.Worker`, or test doubles.
 */
export interface UtilityProcessLike {
  /** Sends a structured cloneable payload across the IPC boundary. */
  postMessage(message: unknown): void;
  /** Registers a message listener. */
  on(event: "message", listener: (data: unknown) => void): unknown;
  /** Registers an uncaught runtime error listener. */
  on(event: "error", listener: (error: Error) => void): unknown;
  /** Registers a worker/process exit listener. */
  on(event: "exit", listener: (code: number) => void): unknown;
  /** Electron `UtilityProcess.kill()` termination hook. */
  kill?(): boolean | void;
  /** Node/Bun `Worker.terminate()` termination hook. */
  terminate?(): Promise<number> | void;
}

/** Options forwarded when spawning a `js-utility` process or worker. */
export interface UtilityProcessSpawnOptions {
  /** Confined plugin working directory. */
  readonly cwd: string;
  /** Sanitized environment variables excluding host secrets. */
  readonly env?: Record<string, string>;
}

/**
 * Pluggable factory allowing Electron `utilityProcess.fork` injection or
 * custom worker isolation for `js-utility` plugins.
 */
export type UtilityProcessFactory = (
  modulePath: string,
  args?: readonly string[],
  options?: UtilityProcessSpawnOptions,
) => UtilityProcessLike | Promise<UtilityProcessLike>;

/** Context passed to `WasmHostAbiFactory` when instantiating a WASM module. */
export interface WasmHostAbiContext {
  /** Reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Validated plugin manifest metadata. */
  readonly manifest: PluginHostManifest;
  /** Accessor returning the module's exported linear memory once instantiated. */
  readonly getMemory: () => WebAssembly.Memory | undefined;
}

/**
 * Factory supplying explicit capability-gated `WebAssembly.Imports` to a WASM
 * plugin without exposing ambient filesystem or network globals.
 */
export type WasmHostAbiFactory = (
  context: WasmHostAbiContext,
) => WebAssembly.Imports;

/**
 * Uniform lifecycle and invocation contract implemented by all 4 plugin runtimes.
 */
export interface PluginRuntimeAdapter {
  /** Runtime kind handled by this adapter instance. */
  readonly runtime: PluginRuntimeKind;
  /** Returns the current health state of this isolated runtime. */
  getHealth(): PluginRuntimeHealth;
  /** Validates preconditions and starts the isolated runtime instance. */
  start(): Promise<void>;
  /** Executes a single method invocation inside the isolated runtime. */
  invoke(request: PluginInvokeRequest): Promise<unknown>;
  /** Gracefully tears down the isolated runtime and clears pending work. */
  dispose(): Promise<void>;
}

/** Configuration options accepted by `PluginHostDispatcher`. */
export interface PluginHostDispatcherOptions {
  /** Optional Electron `utilityProcess.fork` or test worker factory. */
  readonly utilityProcessFactory?: UtilityProcessFactory;
  /** Optional explicit WASM ABI import factory. */
  readonly wasmAbiFactory?: WasmHostAbiFactory;
  /** Default per-invocation timeout in milliseconds. */
  readonly defaultTimeoutMs?: number;
  /** Default startup and handshake timeout in milliseconds (defaults to 5000ms). */
  readonly defaultStartupTimeoutMs?: number;
  /** Maximum permitted stdout JSON-RPC line length in bytes for sidecars. */
  readonly maxSidecarLineBytes?: number;
}

/** Diagnostic snapshot describing a registered plugin's runtime and health. */
export interface PluginHostStatusSnapshot {
  /** Reverse-DNS plugin identifier. */
  readonly pluginId: string;
  /** Effective execution runtime kind. */
  readonly runtime: PluginRuntimeKind;
  /** Current isolated runtime health state. */
  readonly health: PluginRuntimeHealth;
}
