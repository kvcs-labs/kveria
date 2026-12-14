import {
  AgentRuntimeError,
  type AgentProviderConfig,
  type AgentResponseFormat,
  type AgentToolCall,
  type AgentToolDefinition,
  type AgentTurnUsage,
  type StandardFetchFn,
} from "@kveria/core";
import type { HostScopedFetchFn } from "@kveria/plugin-host";
import type { AgentFetchFn } from "./types.ts";

const DEFAULT_ADAPTER_TIMEOUT_MS = 30_000;
const SAFE_NETWORK_CODES = new Set<string>([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

/** Raw OpenAI-compatible tool call structure serialized in messages. */
export interface OpenAiWireToolCall {
  /** Provider-assigned tool call ID. */
  readonly id: string;
  /** Always `"function"` for OpenAI-compatible function tools. */
  readonly type: "function";
  /** Function invocation name and JSON argument payload. */
  readonly function: {
    readonly name: string;
    readonly arguments: string;
  };
}

/** Single message object sent in an OpenAI `/chat/completions` request. */
export interface OpenAiChatMessage {
  /** OpenAI chat role. */
  readonly role: "system" | "user" | "assistant" | "tool";
  /** Text content (`null` permitted when assistant emits tool calls). */
  readonly content: string | null;
  /** Tool call array emitted by an assistant turn. */
  readonly tool_calls?: readonly OpenAiWireToolCall[];
  /** Identifier linking a `"tool"` result back to its originating tool call. */
  readonly tool_call_id?: string;
}

/** Input options for `invokeOpenAiCompatibleChat`. */
export interface OpenAiChatCompletionInput {
  /** Target OpenAI-compatible provider configuration. */
  readonly provider: AgentProviderConfig;
  /** Ordered chat messages (`system`, `user`, `assistant`, `tool`). */
  readonly messages: readonly OpenAiChatMessage[];
  /** Optional available tool definitions (ignored when `featureFlags.toolCalling` is false). */
  readonly tools?: readonly AgentToolDefinition[];
  /** Optional structured output format (ignored when `featureFlags.structuredJson` is false). */
  readonly responseFormat?: AgentResponseFormat;
  /** Optional upper bound on generated tokens (`max_tokens`). */
  readonly maxOutputTokens?: number;
  /** Optional sampling temperature. */
  readonly temperature?: number;
  /** Optional caller abort signal propagated cleanly to the HTTP transport. */
  readonly signal?: AbortSignal;
  /** Optional HTTP timeout override in milliseconds. */
  readonly timeoutMs?: number;
  /** Injectable fetch transport (standard `fetch` or `HostScopedFetchFn`). */
  readonly fetchFn?: AgentFetchFn;
  /** Optional explicit host-scoped fetch broker when `provider.credentials` is configured. */
  readonly hostScopedFetch?: HostScopedFetchFn;
}

/** Parsed response returned by `invokeOpenAiCompatibleChat`. */
export interface OpenAiChatCompletionOutput {
  /** Assistant text content (`""` when empty or tool-call-only). */
  readonly content: string;
  /** Parsed tool calls requested by the model (always empty when `toolCalling` is false). */
  readonly toolCalls: readonly AgentToolCall[];
  /** Raw OpenAI wire tool calls preserved for multi-turn assistant history messages. */
  readonly rawToolCalls: readonly OpenAiWireToolCall[];
  /** Finish reason reported by the provider. */
  readonly finishReason: string;
  /** Provider-reported token usage when returned by `/chat/completions`. */
  readonly usage?: AgentTurnUsage;
}

function resolveChatCompletionsEndpoint(provider: AgentProviderConfig): string {
  const rawBase = provider.baseUrl.trim();
  if (rawBase.length === 0) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `Provider "${provider.id}" baseUrl must not be empty.`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawBase);
  } catch {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `Provider "${provider.id}" baseUrl is not a valid HTTP(S) URL.`,
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `Provider "${provider.id}" baseUrl must use http: or https: scheme.`,
    );
  }

  // Strip embedded credentials or query strings to avoid leaking secrets in requests or logs.
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = normalizedPath.endsWith("/chat/completions")
    ? normalizedPath
    : `${normalizedPath}/chat/completions`;
  return parsed.toString();
}

function isAbortLikeError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return true;
  }
  return false;
}

function extractSafeNetworkCode(error: unknown): {
  readonly code: string;
  readonly isTimeout: boolean;
} {
  const visited = new Set<unknown>();
  let current: unknown = error;
  while (
    current !== null &&
    typeof current === "object" &&
    !visited.has(current)
  ) {
    visited.add(current);
    const candidate = current as {
      readonly code?: unknown;
      readonly name?: unknown;
      readonly cause?: unknown;
    };
    if (typeof candidate.code === "string") {
      const upper = candidate.code.toUpperCase();
      if (SAFE_NETWORK_CODES.has(upper)) {
        return {
          code: upper,
          isTimeout:
            upper === "ETIMEDOUT" ||
            upper === "UND_ERR_CONNECT_TIMEOUT" ||
            upper === "UND_ERR_HEADERS_TIMEOUT" ||
            upper === "UND_ERR_BODY_TIMEOUT",
        };
      }
    }
    if (candidate.name === "TimeoutError") {
      return { code: "TIMEOUT", isTimeout: true };
    }
    current = candidate.cause;
  }

  if (error instanceof Error) {
    for (const knownCode of SAFE_NETWORK_CODES) {
      if (error.message.includes(knownCode)) {
        return {
          code: knownCode,
          isTimeout:
            knownCode === "ETIMEDOUT" || knownCode.endsWith("_TIMEOUT"),
        };
      }
    }
  }
  return { code: "NETWORK_UNAVAILABLE", isTimeout: false };
}

function createSanitizedAbortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

function resolveEffectiveCredentials(provider: AgentProviderConfig) {
  if (provider.credentials === undefined) {
    return undefined;
  }
  const apiKeyHeader = provider.apiKeyHeader?.trim();
  if (provider.apiKeyHeader !== undefined && apiKeyHeader === "") {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `Provider "${provider.id}" apiKeyHeader must not be blank when set.`,
    );
  }
  if (apiKeyHeader !== undefined) {
    return {
      ...provider.credentials,
      headerName: apiKeyHeader,
    };
  }
  return provider.credentials;
}

function executeTransport(
  provider: AgentProviderConfig,
  endpointUrl: string,
  init: RequestInit,
  fetchFn?: AgentFetchFn,
  hostScopedFetch?: HostScopedFetchFn,
): Promise<Response> {
  const effectiveCredentials = resolveEffectiveCredentials(provider);
  if (hostScopedFetch !== undefined) {
    if (effectiveCredentials === undefined) {
      throw new AgentRuntimeError(
        "INVALID_CONFIG",
        `Provider "${provider.id}" requires credentials when hostScopedFetch is supplied.`,
      );
    }
    return hostScopedFetch(effectiveCredentials, endpointUrl, init);
  }

  if (effectiveCredentials !== undefined) {
    if (fetchFn === undefined || fetchFn === globalThis.fetch) {
      throw new AgentRuntimeError(
        "INVALID_CONFIG",
        `Provider "${provider.id}" has credentials configured and requires a HostScopedFetchFn transport.`,
      );
    }
    return (fetchFn as HostScopedFetchFn)(
      effectiveCredentials,
      endpointUrl,
      init,
    );
  }

  const standardFetch: StandardFetchFn =
    fetchFn !== undefined ? (fetchFn as StandardFetchFn) : globalThis.fetch;
  return standardFetch(endpointUrl, init);
}

async function readJsonWithSignal(
  providerId: string,
  response: Response,
  signal: AbortSignal,
): Promise<unknown> {
  if (signal.aborted) {
    throw createSanitizedAbortError();
  }

  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      reject(createSanitizedAbortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });

  try {
    return await Promise.race([response.json(), abortPromise]);
  } catch (error) {
    if (signal.aborted || isAbortLikeError(error)) {
      throw error;
    }
    throw new AgentRuntimeError(
      "INVALID_PROVIDER_RESPONSE",
      `Provider "${providerId}" returned malformed JSON.`,
      { fallbackReason: "provider-error", retryable: false },
    );
  } finally {
    if (onAbort !== undefined) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

function extractContentText(rawContent: unknown): string {
  if (typeof rawContent === "string") {
    return rawContent;
  }
  if (Array.isArray(rawContent)) {
    const parts: string[] = [];
    for (const item of rawContent) {
      if (
        typeof item === "object" &&
        item !== null &&
        "text" in item &&
        typeof (item as { readonly text?: unknown }).text === "string"
      ) {
        parts.push((item as { readonly text: string }).text);
      }
    }
    return parts.join("");
  }
  return "";
}

function parseToolArguments(
  argumentsJson: string,
): Record<string, unknown> | undefined {
  if (argumentsJson.trim().length === 0) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(argumentsJson);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function toValidTokenCount(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return undefined;
}

function extractUsage(rawUsage: unknown): AgentTurnUsage | undefined {
  if (typeof rawUsage !== "object" || rawUsage === null) {
    return undefined;
  }
  const usageObj = rawUsage as {
    readonly prompt_tokens?: unknown;
    readonly input_tokens?: unknown;
    readonly completion_tokens?: unknown;
    readonly output_tokens?: unknown;
    readonly total_tokens?: unknown;
    readonly prompt_tokens_details?: { readonly cached_tokens?: unknown };
    readonly input_tokens_details?: { readonly cached_tokens?: unknown };
    readonly prompt_cache_hit_tokens?: unknown;
    readonly prompt_cache_miss_tokens?: unknown;
    readonly cache_read_input_tokens?: unknown;
    readonly cache_creation_input_tokens?: unknown;
  };

  const openAiPromptTokens = toValidTokenCount(usageObj.prompt_tokens);
  const anthropicOrResponsesInputTokens = toValidTokenCount(
    usageObj.input_tokens,
  );
  const cacheReadInputTokens = toValidTokenCount(
    usageObj.cache_read_input_tokens,
  );
  const cacheCreationPromptTokens = toValidTokenCount(
    usageObj.cache_creation_input_tokens,
  );

  const cachedPromptTokens =
    toValidTokenCount(usageObj.prompt_tokens_details?.cached_tokens) ??
    toValidTokenCount(usageObj.input_tokens_details?.cached_tokens) ??
    toValidTokenCount(usageObj.prompt_cache_hit_tokens) ??
    cacheReadInputTokens;

  let promptTokens = openAiPromptTokens;
  if (
    promptTokens === undefined &&
    !("prompt_tokens" in usageObj) &&
    anthropicOrResponsesInputTokens !== undefined
  ) {
    // Anthropic-compatible payloads report `input_tokens` exclusive of cache read/write tokens.
    const isAnthropicSplit =
      cacheReadInputTokens !== undefined ||
      cacheCreationPromptTokens !== undefined;
    promptTokens = isAnthropicSplit
      ? anthropicOrResponsesInputTokens +
        (cacheReadInputTokens ?? 0) +
        (cacheCreationPromptTokens ?? 0)
      : anthropicOrResponsesInputTokens;
  }

  const completionTokens =
    toValidTokenCount(usageObj.completion_tokens) ??
    toValidTokenCount(usageObj.output_tokens);
  const totalTokens =
    "total_tokens" in usageObj
      ? toValidTokenCount(usageObj.total_tokens)
      : promptTokens !== undefined && completionTokens !== undefined
        ? promptTokens + completionTokens
        : undefined;

  const explicitMissTokens = toValidTokenCount(
    usageObj.prompt_cache_miss_tokens,
  );
  let uncachedPromptTokens = explicitMissTokens;
  if (
    uncachedPromptTokens === undefined &&
    promptTokens !== undefined &&
    (cachedPromptTokens !== undefined ||
      cacheCreationPromptTokens !== undefined)
  ) {
    uncachedPromptTokens = Math.max(
      0,
      promptTokens -
        (cachedPromptTokens ?? 0) -
        (cacheCreationPromptTokens ?? 0),
    );
  }

  let cacheReadRatio: number | undefined;
  if (promptTokens !== undefined && cachedPromptTokens !== undefined) {
    cacheReadRatio =
      promptTokens > 0
        ? Math.min(1, Math.max(0, cachedPromptTokens / promptTokens))
        : 0;
  }

  if (
    promptTokens === undefined &&
    cachedPromptTokens === undefined &&
    cacheCreationPromptTokens === undefined &&
    uncachedPromptTokens === undefined &&
    completionTokens === undefined &&
    totalTokens === undefined
  ) {
    return undefined;
  }
  return {
    promptTokens,
    cachedPromptTokens,
    cacheCreationPromptTokens,
    uncachedPromptTokens,
    cacheReadRatio,
    completionTokens,
    totalTokens,
  };
}

/**
 * Invokes an OpenAI-compatible `/chat/completions` endpoint with capability
 * degradation (`ProviderFeatureFlags`), `AbortSignal` forwarding, host-scoped
 * credential broker support, and KVCS K-10 secret/prompt omission in errors.
 *
 * Time Complexity: O(M + T), where M is serialized message size and T is tools count.
 * Space Complexity: O(M + T) for payload serialization and parsed response.
 *
 * @param input Provider, messages, capability options, signal, and transport.
 * @returns Parsed completion content, optional tool calls, finish reason, and usage.
 * @throws {AgentRuntimeError} Classified cleanly without leaking keys or prompt text.
 */
export async function invokeOpenAiCompatibleChat(
  input: OpenAiChatCompletionInput,
): Promise<OpenAiChatCompletionOutput> {
  if (input.signal?.aborted) {
    throw new AgentRuntimeError("ABORTED", "Agent request aborted by caller.", {
      cause: createSanitizedAbortError(),
    });
  }

  const endpointUrl = resolveChatCompletionsEndpoint(input.provider);
  const effectiveTimeoutMs =
    input.timeoutMs ?? input.provider.timeoutMs ?? DEFAULT_ADAPTER_TIMEOUT_MS;
  if (!Number.isFinite(effectiveTimeoutMs) || effectiveTimeoutMs <= 0) {
    throw new AgentRuntimeError(
      "INVALID_CONFIG",
      `Provider "${input.provider.id}" timeoutMs must be a positive finite number.`,
    );
  }

  const requestBody: Record<string, unknown> = {
    model: input.provider.model,
    messages: input.messages,
  };
  if (input.maxOutputTokens !== undefined) {
    requestBody.max_tokens = Math.floor(input.maxOutputTokens);
  }
  if (input.temperature !== undefined) {
    requestBody.temperature = input.temperature;
  }
  if (
    input.provider.featureFlags.toolCalling &&
    input.tools !== undefined &&
    input.tools.length > 0
  ) {
    requestBody.tools = input.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parametersSchema,
      },
    }));
    requestBody.tool_choice = "auto";
  }
  if (
    input.provider.featureFlags.structuredJson &&
    input.responseFormat !== undefined
  ) {
    requestBody.response_format = input.responseFormat;
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Request timed out.", "TimeoutError"));
  }, Math.floor(effectiveTimeoutMs));

  const onCallerAbort = () => {
    controller.abort(createSanitizedAbortError());
  };
  input.signal?.addEventListener("abort", onCallerAbort, { once: true });

  let payload: unknown;
  try {
    const response = await executeTransport(
      input.provider,
      endpointUrl,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      },
      input.fetchFn,
      input.hostScopedFetch,
    );

    if (!response.ok) {
      // Discard body without echoing upstream text to guarantee KVCS K-10 compliance.
      try {
        await response.body?.cancel();
      } catch {
        // Ignore stream cancellation errors on non-ok responses.
      }

      if (response.status === 429) {
        throw new AgentRuntimeError(
          "PROVIDER_RATE_LIMITED",
          `Provider "${input.provider.id}" rate-limited request (HTTP 429).`,
          {
            fallbackReason: "rate-limited",
            httpStatus: 429,
            retryable: true,
          },
        );
      }
      const isServerError = response.status >= 500;
      throw new AgentRuntimeError(
        "PROVIDER_ERROR",
        `Provider "${input.provider.id}" returned HTTP ${response.status}.`,
        {
          fallbackReason: "provider-error",
          httpStatus: response.status,
          retryable: isServerError,
        },
      );
    }

    payload = await readJsonWithSignal(
      input.provider.id,
      response,
      controller.signal,
    );
  } catch (error) {
    if (input.signal?.aborted) {
      throw new AgentRuntimeError(
        "ABORTED",
        "Agent request aborted by caller.",
        { cause: createSanitizedAbortError() },
      );
    }
    if (timedOut) {
      throw new AgentRuntimeError(
        "PROVIDER_TIMEOUT",
        `Provider "${input.provider.id}" timed out after ${Math.floor(effectiveTimeoutMs)}ms.`,
        { fallbackReason: "timeout", retryable: true },
      );
    }
    if (isAbortLikeError(error)) {
      throw new AgentRuntimeError("ABORTED", "Agent request aborted.", {
        cause: createSanitizedAbortError(),
      });
    }
    if (error instanceof AgentRuntimeError) {
      throw error;
    }

    const { code, isTimeout } = extractSafeNetworkCode(error);
    if (isTimeout) {
      throw new AgentRuntimeError(
        "PROVIDER_TIMEOUT",
        `Provider "${input.provider.id}" timed out (${code}).`,
        { fallbackReason: "timeout", retryable: true },
      );
    }
    throw new AgentRuntimeError(
      "PROVIDER_NETWORK_OFFLINE",
      `Provider "${input.provider.id}" network request failed (${code}).`,
      { fallbackReason: "network-offline", retryable: true },
    );
  } finally {
    clearTimeout(timeoutHandle);
    input.signal?.removeEventListener("abort", onCallerAbort);
  }

  if (typeof payload !== "object" || payload === null) {
    throw new AgentRuntimeError(
      "INVALID_PROVIDER_RESPONSE",
      `Provider "${input.provider.id}" returned an unexpected non-object payload.`,
      { fallbackReason: "provider-error", retryable: false },
    );
  }

  const parsedPayload = payload as {
    readonly choices?: ReadonlyArray<{
      readonly finish_reason?: unknown;
      readonly message?: {
        readonly content?: unknown;
        readonly tool_calls?: unknown;
      };
    }>;
    readonly usage?: unknown;
  };

  const firstChoice = parsedPayload.choices?.[0];
  if (firstChoice?.message === undefined) {
    throw new AgentRuntimeError(
      "INVALID_PROVIDER_RESPONSE",
      `Provider "${input.provider.id}" response is missing choices[0].message.`,
      { fallbackReason: "provider-error", retryable: false },
    );
  }

  const content = extractContentText(firstChoice.message.content);
  const finishReason =
    typeof firstChoice.finish_reason === "string"
      ? firstChoice.finish_reason
      : "stop";

  const toolCalls: AgentToolCall[] = [];
  const rawToolCalls: OpenAiWireToolCall[] = [];
  if (
    input.provider.featureFlags.toolCalling &&
    Array.isArray(firstChoice.message.tool_calls)
  ) {
    for (const rawCall of firstChoice.message.tool_calls) {
      if (typeof rawCall !== "object" || rawCall === null) {
        continue;
      }
      const callObj = rawCall as {
        readonly id?: unknown;
        readonly function?: {
          readonly name?: unknown;
          readonly arguments?: unknown;
        };
      };
      const id =
        typeof callObj.id === "string" && callObj.id.length > 0
          ? callObj.id
          : `call_${toolCalls.length + 1}`;
      const name =
        typeof callObj.function?.name === "string" ? callObj.function.name : "";
      const argumentsJson =
        typeof callObj.function?.arguments === "string"
          ? callObj.function.arguments
          : "{}";
      if (name.length === 0) {
        continue;
      }
      rawToolCalls.push({
        id,
        type: "function",
        function: { name, arguments: argumentsJson },
      });
      toolCalls.push({
        id,
        name,
        argumentsJson,
        parsedArguments: parseToolArguments(argumentsJson),
      });
    }
  }

  return {
    content,
    toolCalls,
    rawToolCalls,
    finishReason,
    usage: extractUsage(parsedPayload.usage),
  };
}
