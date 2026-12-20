import type { IngestedEvidenceSpan } from "./ingestor.ts";
import type { CapabilityName } from "./capabilities.ts";
import type { ProviderMessage } from "./provider.ts";
import type { PluginCanvasNodeContribution } from "./canvas-nodes.ts";
import type { PluginWorkflowNodeContribution } from "./workflow-nodes.ts";
import type { PluginMotionNodeContribution } from "./motion-nodes.ts";
import type { PluginThemeContribution } from "./themes.ts";
import type {
  PluginGraphLayoutHint,
  PluginGraphNodeStyleDefault,
} from "@kveria/core";

export type {
  PluginGraphLayoutHint,
  PluginGraphNodeStyleDefault,
} from "@kveria/core";
export type { PluginCanvasNodeContribution } from "./canvas-nodes.ts";
export type { PluginWorkflowNodeContribution } from "./workflow-nodes.ts";
export type { PluginMotionNodeContribution } from "./motion-nodes.ts";
export type { PluginThemeContribution } from "./themes.ts";

/** Panel presentation mode advertised by a custom file-viewer plugin. */
export type PluginFileViewerPanelKind =
  "file-viewer" | "custom-panel" | "canvas-projection";

/** Deployment tier advertised by a plugin-contributed LLM provider. */
export type PluginLlmProviderDeploymentKind = "local" | "intranet" | "cloud";

/** Feature flags advertised by a plugin-contributed LLM provider. */
export interface PluginLlmProviderFeatures {
  /** Whether the provider emits incremental text chunks. */
  readonly streaming?: boolean;
  /** Whether the provider supports OpenAI-style tool calls. */
  readonly toolCalling?: boolean;
  /** Whether the provider supports structured JSON output schemas. */
  readonly structuredJson?: boolean;
  /** Whether the provider supports vector embeddings. */
  readonly embeddings?: boolean;
  /** Whether the provider supports passage reranking. */
  readonly rerank?: boolean;
  /** Whether the provider accepts multimodal image inputs. */
  readonly vision?: boolean;
}

/** Custom LLM provider contribution declared in `PluginManifest.contributes.llmProviders`. */
export interface PluginLlmProviderContribution {
  /** Stable provider identifier unique within the plugin manifest. */
  readonly id: string;
  /** Human-readable provider display label shown in UI switchers. */
  readonly label: string;
  /** Non-empty list of supported model identifiers. */
  readonly models: readonly string[];
  /** Optional `ProviderFeatureFlags` capability bitmask. */
  readonly capabilities?: number;
  /** Optional structured feature flags complementing `capabilities`. */
  readonly featureFlags?: PluginLlmProviderFeatures;
  /** Deployment boundary (`"local"`, `"intranet"`, or `"cloud"`). */
  readonly kind?: PluginLlmProviderDeploymentKind;
  /** Optional default base endpoint URL for display or remote transport. */
  readonly baseUrl?: string;
  /** Optional runtime RPC method override (defaults to `"llm.complete"`). */
  readonly method?: string;
}

/** Default RPC method used by `panelKind: "canvas-projection"` viewers. */
export const PLUGIN_CANVAS_PROJECTION_DEFAULT_METHOD = "canvas.project";

/** Default timeout in milliseconds for plugin Canvas projection RPC calls. */
export const PLUGIN_CANVAS_PROJECTION_DEFAULT_TIMEOUT_MS = 10_000;

/** Hard maximum timeout in milliseconds for plugin Canvas projection RPC calls. */
export const PLUGIN_CANVAS_PROJECTION_MAX_TIMEOUT_MS = 30_000;

/** Default maximum projection response payload size in bytes. */
export const PLUGIN_CANVAS_PROJECTION_DEFAULT_MAX_PAYLOAD_BYTES =
  8 * 1024 * 1024;

/** Hard maximum projection response payload size in bytes. */
export const PLUGIN_CANVAS_PROJECTION_MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;

/** Bounded Canvas projection RPC descriptor for a `canvas-projection` viewer. */
export interface PluginCanvasProjectionDescriptor {
  /** Runtime RPC method override (defaults to `"canvas.project"`). */
  readonly method?: string;
  /** Per-call timeout in milliseconds (default 10000, max 30000). */
  readonly timeoutMs?: number;
  /** Maximum projection response JSON payload bytes (max 16 MiB). */
  readonly maxPayloadBytes?: number;
}

/** Custom file-viewer or panel contribution declared in `PluginManifest.contributes.fileViewers`. */
export interface PluginFileViewerContribution {
  /** Stable viewer identifier unique within the plugin manifest. */
  readonly id: string;
  /** Human-readable viewer label shown in tabs and badges. */
  readonly label: string;
  /** Dot-prefixed lowercase file extensions handled (e.g. `[".excalidraw", ".xmind"]`). */
  readonly extensions: readonly string[];
  /** Optional MIME media types handled by this viewer. */
  readonly mediaTypes?: readonly string[];
  /** Workbench presentation mode (`"file-viewer"`, `"custom-panel"`, or `"canvas-projection"`). */
  readonly panelKind: PluginFileViewerPanelKind;
  /** Whether the viewer renders strictly read-only previews (defaults to `true`). */
  readonly readOnly?: boolean;
  /** Optional runtime RPC method override (defaults to `"viewer.render"`). */
  readonly method?: string;
  /** Optional bounded projection RPC descriptor for `"canvas-projection"` viewers. */
  readonly projection?: PluginCanvasProjectionDescriptor;
}

/** Document format ingestor contribution declared in `PluginManifest.contributes.ingestors`. */
export interface PluginIngestorContribution {
  /** Stable ingestor identifier unique within the plugin manifest. */
  readonly id: string;
  /** Optional human-readable ingestor display label. */
  readonly label?: string;
  /** Dot-prefixed file extensions supported by this ingestor. */
  readonly extensions: readonly string[];
  /** MIME media types supported by this ingestor. */
  readonly mediaTypes: readonly string[];
  /** Optional runtime RPC method override (defaults to `"ingestor.ingest"`). */
  readonly method?: string;
}

/** Option 3A operation kind hint declared by a plugin tool contribution. */
export type PluginToolOperationKind =
  | "vault_read"
  | "vault_write"
  | "prompt_proposal"
  | "process_spawn"
  | "external_network";

/** Agent tool contribution declared in `PluginManifest.contributes.tools`. */
export interface PluginToolContribution {
  /** Unique function name exposed to the agent tool loop. */
  readonly name: string;
  /** Concise description guiding model invocation. */
  readonly description: string;
  /** JSON Schema object describing accepted tool arguments. */
  readonly inputSchema: Record<string, unknown>;
  /** Capability names enforced against both plugin grants and Option 3A session approval. */
  readonly requiredCapabilities: readonly CapabilityName[];
  /** Optional explicit Option 3A operation kind override. */
  readonly operationKind?: PluginToolOperationKind;
  /** Optional explicit flag requiring interactive user approval before execution. */
  readonly requiresApproval?: boolean;
  /** Optional runtime RPC method override (defaults to `"tool.execute"`). */
  readonly method?: string;
}

/** Optional extension point contributions declared by a Kveria plugin manifest. */
export interface PluginContributes {
  /** Contributed custom LLM providers (`LlmProvider`). */
  readonly llmProviders?: readonly PluginLlmProviderContribution[];
  /** Contributed custom file viewers and workbench panels (`FileViewer / CustomPanel`). */
  readonly fileViewers?: readonly PluginFileViewerContribution[];
  /** Contributed Vault document format ingestors (`Ingestor`). */
  readonly ingestors?: readonly PluginIngestorContribution[];
  /** Contributed capability-scoped agent tools (`Tool`). */
  readonly tools?: readonly PluginToolContribution[];
  /** Declarative safe node style defaults keyed by node type or semantic role. */
  readonly nodeStyleDefaults?: Readonly<
    Record<string, PluginGraphNodeStyleDefault>
  >;
  /** Declarative bounded layout hints keyed by node type or semantic role. */
  readonly layoutHints?: Readonly<Record<string, PluginGraphLayoutHint>>;
  /** Contributed Canvas node type definitions (`CanvasNodeContribution`). */
  readonly canvasNodes?: readonly PluginCanvasNodeContribution[];
  /** Contributed sandboxed workflow node definitions (`WorkflowNodeContribution`). */
  readonly workflowNodes?: readonly PluginWorkflowNodeContribution[];
  /** Contributed sandboxed motion/generator node definitions (`MotionNodeContribution`). */
  readonly motionNodes?: readonly PluginMotionNodeContribution[];
  /** Contributed safe token-only desktop appearance themes (`ThemeContribution`). */
  readonly themes?: readonly PluginThemeContribution[];
}

/** Serializable tool descriptor forwarded to plugin LLM providers. */
export interface PluginLlmToolSchema {
  /** Tool function name. */
  readonly name: string;
  /** Concise tool description. */
  readonly description: string;
  /** JSON Schema parameters object. */
  readonly parametersSchema: Record<string, unknown>;
}

/** Tool call emitted by a plugin LLM provider completion. */
export interface PluginLlmToolCall {
  /** Unique tool call identifier. */
  readonly id: string;
  /** Target tool name. */
  readonly name: string;
  /** JSON-encoded arguments string. */
  readonly argumentsJson: string;
}

/** Host-to-plugin invocation request for an `LlmProvider` contribution. */
export interface PluginLlmInvokeRequest {
  /** Target model identifier from `PluginLlmProviderContribution.models`. */
  readonly modelId: string;
  /** Conversation messages passed to the provider. */
  readonly messages: readonly ProviderMessage[];
  /** Optional sampling temperature. */
  readonly temperature?: number;
  /** Optional maximum generated output tokens. */
  readonly maxTokens?: number;
  /** Optional available tool schemas when tool calling is enabled. */
  readonly tools?: readonly PluginLlmToolSchema[];
  /** Requests chunked output when supported by the plugin. */
  readonly stream?: boolean;
  /** Active Vault identifier for telemetry and scope enforcement. */
  readonly vaultId?: string;
  /** Optional per-call timeout override in milliseconds. */
  readonly timeoutMs?: number;
}

/** Structured completion result returned by a plugin `LlmProvider`. */
export interface PluginLlmInvokeResponse {
  /** Model identifier that serviced the completion. */
  readonly modelId: string;
  /** Final generated assistant text content. */
  readonly content: string;
  /** Provider finish reason. */
  readonly finishReason: "stop" | "length" | "aborted" | "error" | "tool_calls";
  /** Optional incremental text deltas emitted for streaming playback. */
  readonly chunks?: readonly string[];
  /** Optional tool calls requested by the model. */
  readonly toolCalls?: readonly PluginLlmToolCall[];
  /** Measured input prompt tokens when reported. */
  readonly inputTokens?: number;
  /** Measured output completion tokens when reported. */
  readonly outputTokens?: number;
  /** Measured cached prompt tokens when reported. */
  readonly cachedTokens?: number;
}

/** Host-to-plugin render request for a `FileViewer / CustomPanel` contribution. */
export interface PluginFileViewerRenderInput {
  /** Vault-relative or canonical file path being viewed. */
  readonly filePath: string;
  /** UTF-8 file text when the file is text-decodable. */
  readonly contentText?: string;
  /** Base64-encoded binary file bytes when applicable. */
  readonly contentBase64?: string;
  /** Normalized lowercase dot-prefixed file extension (e.g. `".excalidraw"`). */
  readonly extension: string;
  /** Optional detected MIME media type. */
  readonly mimeType?: string;
  /** Active Vault identifier. */
  readonly vaultId?: string;
  /** Vault `SourceRef` identifier owning the file, enforced against `allowedSourceRefIds`. */
  readonly sourceRefId?: string;
  /** Optional per-call timeout override in milliseconds. */
  readonly timeoutMs?: number;
}

/** Recursive node in a sanitized `"structured-tree"` viewer payload (e.g. `.xmind`). */
export interface PluginStructuredTreeNode {
  /** Stable node identifier. */
  readonly id: string;
  /** Plain-text node heading or label. */
  readonly label: string;
  /** Optional plain-text node subtitle or summary. */
  readonly detail?: string;
  /** Optional nested child nodes. */
  readonly children?: readonly PluginStructuredTreeNode[];
}

/** Safe structured viewer payload returned by `renderFileViewer` (never raw HTML/script). */
export type PluginViewerRenderPayload =
  | {
      readonly kind: "markdown";
      readonly title?: string;
      readonly markdown: string;
      readonly summary?: string;
    }
  | {
      readonly kind: "svg-scene";
      readonly title?: string;
      readonly svg: string;
      readonly width?: number;
      readonly height?: number;
      readonly summary?: string;
    }
  | {
      readonly kind: "structured-tree";
      readonly title?: string;
      readonly root: PluginStructuredTreeNode;
      readonly summary?: string;
    }
  | {
      readonly kind: "text";
      readonly title?: string;
      readonly text: string;
      readonly summary?: string;
    };

/** Host invocation context forwarded when executing a plugin `Tool` contribution. */
export interface PluginToolInvokeContext {
  /** Active Vault identifier. */
  readonly vaultId?: string;
  /** Active agent session identifier. */
  readonly sessionId?: string;
  /** Optional `SourceRef` identifier targeted by the tool invocation. */
  readonly sourceRefId?: string;
  /** Capabilities interactively approved for this session/turn under Option 3A. */
  readonly approvedCapabilities?: readonly string[];
  /** Optional per-call timeout override in milliseconds. */
  readonly timeoutMs?: number;
}

/** Host-to-plugin invocation input for a `DocumentIngestorPlugin`. */
export interface PluginIngestorInvokeInput {
  /** Document source identifier. */
  readonly sourceId: string;
  /** Detected MIME media type. */
  readonly mediaType: string;
  /** Canonical UTF-8 text content when available. */
  readonly content: string;
  /** Optional Base64-encoded raw bytes for binary container formats (`.xmind`, `.docx`). */
  readonly contentBase64?: string;
  /** Active Vault identifier. */
  readonly vaultId?: string;
  /** Vault `SourceRef` identifier enforced against `allowedSourceRefIds`. */
  readonly sourceRefId?: string;
  /** Optional explicit ingestor contribution ID when a plugin declares multiple. */
  readonly ingestorId?: string;
  /** Optional per-call timeout override in milliseconds. */
  readonly timeoutMs?: number;
}

/** Verified K-5 ingestion result returned by a plugin ingestor runtime call. */
export interface PluginIngestorInvokeResult {
  /** Grounded K-5 evidence spans produced by the ingestor. */
  readonly spans: readonly IngestedEvidenceSpan[];
}
