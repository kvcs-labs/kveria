/** Feature bitmask advertised by a custom LLM provider plugin. */
export const ProviderFeatureFlags = {
  NONE: 0,
  STREAMING: 1 << 0,
  TOOL_CALLING: 1 << 1,
  EMBEDDINGS: 1 << 2,
  RERANK: 1 << 3,
  VISION: 1 << 4,
} as const;

/** Opaque host-managed credential handle passed into `fetchFor`. */
export interface ScopedCredentialHandle {
  readonly keyRef: string;
  readonly profileId: string;
}

/**
 * Host-provided credential-injected HTTP transport.
 * Plugins call `fetchFor(this.creds, url, init)` instead of reading raw secrets.
 */
export type ScopedFetchFn = (
  creds: ScopedCredentialHandle,
  url: string,
  init: RequestInit & { readonly signal: AbortSignal },
) => Promise<Response>;

/** Runtime environment injected by the Kveria host when instantiating a provider. */
export interface ProviderRuntimeContext {
  readonly creds: ScopedCredentialHandle;
  readonly fetchFor: ScopedFetchFn;
  readonly baseUrl: string;
}

/** Chat message unit passed to `KveriaCustomProvider.complete`. */
export interface ProviderMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content: string;
}

/** Completion options requiring an explicit `AbortSignal`. */
export interface ProviderCompleteRequest {
  readonly modelId: string;
  readonly messages: readonly ProviderMessage[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly signal: AbortSignal;
}

/** Structured completion result emitted by custom providers. */
export interface ProviderCompleteResponse {
  readonly modelId: string;
  readonly content: string;
  readonly finishReason: "stop" | "length" | "aborted" | "error";
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

/** Embedding batch request contract. */
export interface ProviderEmbedRequest {
  readonly modelId: string;
  readonly texts: readonly string[];
  readonly signal: AbortSignal;
}

/** Health-check report emitted by custom providers. */
export interface ProviderHealthStatus {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly code: string;
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/**
 * Sandboxed base class for Custom LLM Provider plugins.
 * Isolates API credentials via host-mediated `ScopedFetchFn` (`fetchFor(this.creds)`)
 * and enforces cancellation via `AbortSignal` on every outbound call.
 */
export abstract class KveriaCustomProvider {
  protected readonly creds: ScopedCredentialHandle;
  protected readonly fetchFor: ScopedFetchFn;
  protected readonly baseUrl: string;

  /** Bitmask of supported capabilities from `ProviderFeatureFlags`. */
  abstract readonly featureMask: number;

  /**
   * Initializes the provider with a host-bound credential handle and transport.
   *
   * @param context Host runtime dependencies.
   */
  constructor(context: ProviderRuntimeContext) {
    this.creds = context.creds;
    this.fetchFor = context.fetchFor;
    this.baseUrl = trimTrailingSlashes(context.baseUrl);
  }

  /**
   * Tests whether a `ProviderFeatureFlags` capability bit is enabled.
   *
   * @param flag Feature bit from `ProviderFeatureFlags`.
   * @returns `true` if supported by this provider.
   */
  supportsFeature(flag: number): boolean {
    return (this.featureMask & flag) === flag;
  }

  /** Executes a completion request against the provider endpoint. */
  abstract complete(
    request: ProviderCompleteRequest,
  ): Promise<ProviderCompleteResponse>;

  /** Computes dense vector embeddings for candidate chunks. */
  abstract embed(request: ProviderEmbedRequest): Promise<readonly number[][]>;

  /** Probes connectivity without logging credentials or user prompts. */
  abstract healthCheck(signal: AbortSignal): Promise<ProviderHealthStatus>;
}
