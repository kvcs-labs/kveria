/**
 * Grouping used to organize built-in LLM provider presets in the Settings
 * provider template picker.
 */
export type LlmProviderPresetCategory =
  "popular" | "gateway" | "china" | "local" | "enterprise";

/** Stable identifier for a built-in LLM provider preset. */
export type LlmProviderPresetId =
  | "openai"
  | "openrouter"
  | "opencode-zen"
  | "siliconflow-cn"
  | "siliconflow-global"
  | "dashscope"
  | "moonshot-kimi"
  | "zhipu-glm"
  | "deepseek"
  | "groq"
  | "mistral"
  | "xai"
  | "together-ai"
  | "fireworks-ai"
  | "cerebras"
  | "nvidia-nim"
  | "ollama-cloud"
  | "local-ollama"
  | "lm-studio"
  | "vllm-intranet"
  | "aws-bedrock"
  | "google-vertex"
  | "azure-ai-foundry";

/** Stable hint identifier resolved through the workbench i18n catalog. */
export type LlmProviderPresetHintKey =
  | "apiKey"
  | "openrouter"
  | "localNoKey"
  | "bedrockRegion"
  | "vertexProject"
  | "azureResource";

/** Browser-safe editable template descriptor for an OpenAI-compatible LLM provider. */
export interface LlmProviderPreset {
  /** Suggested editable provider binding ID. */
  readonly id: LlmProviderPresetId;
  /** English brand label used as the canonical preset display name. */
  readonly label: string;
  /** Binding kind prefilled in the Add Provider form. */
  readonly kind: "builtin";
  /** Default editable model identifier for the provider. */
  readonly modelId: string;
  /** Accurate OpenAI-compatible base endpoint URL. */
  readonly endpointUrl: string;
  /** Suggested credential key reference, or empty for keyless local runtimes. */
  readonly credentialKeyRef: string;
  /** Template picker grouping category. */
  readonly category: LlmProviderPresetCategory;
  /** Hint key describing values the user may need to replace. */
  readonly hintKey: LlmProviderPresetHintKey;
}

/** Ordered groups rendered in the Settings provider template picker. */
export const LLM_PROVIDER_PRESET_CATEGORIES: readonly LlmProviderPresetCategory[] =
  ["popular", "gateway", "china", "local", "enterprise"] as const;

/**
 * Curated catalog of built-in OpenAI-compatible LLM provider templates.
 * These entries are browser-safe and read-only; selecting one only prefills
 * the existing editable Add Provider form.
 */
export const LLM_PROVIDER_PRESETS: readonly LlmProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    kind: "builtin",
    modelId: "gpt-4.1-mini",
    endpointUrl: "https://api.openai.com/v1",
    credentialKeyRef: "kveria.provider.openai",
    category: "popular",
    hintKey: "apiKey",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    kind: "builtin",
    modelId: "openai/gpt-4o-mini",
    endpointUrl: "https://openrouter.ai/api/v1",
    credentialKeyRef: "kveria.provider.openrouter",
    category: "popular",
    hintKey: "openrouter",
  },
  {
    id: "opencode-zen",
    label: "OpenCode Zen",
    kind: "builtin",
    modelId: "gpt-5-codex",
    endpointUrl: "https://opencode.ai/zen/v1",
    credentialKeyRef: "kveria.provider.opencode-zen",
    category: "popular",
    hintKey: "apiKey",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    kind: "builtin",
    modelId: "deepseek-chat",
    endpointUrl: "https://api.deepseek.com/v1",
    credentialKeyRef: "kveria.provider.deepseek",
    category: "popular",
    hintKey: "apiKey",
  },
  {
    id: "ollama-cloud",
    label: "Ollama Cloud",
    kind: "builtin",
    modelId: "qwen3-coder:480b",
    endpointUrl: "https://ollama.com/v1",
    credentialKeyRef: "kveria.provider.ollama-cloud",
    category: "popular",
    hintKey: "apiKey",
  },
  {
    id: "siliconflow-global",
    label: "SiliconFlow (Global)",
    kind: "builtin",
    modelId: "deepseek-ai/DeepSeek-V3",
    endpointUrl: "https://api.siliconflow.com/v1",
    credentialKeyRef: "kveria.provider.siliconflow-global",
    category: "gateway",
    hintKey: "apiKey",
  },
  {
    id: "groq",
    label: "Groq",
    kind: "builtin",
    modelId: "llama-3.3-70b-versatile",
    endpointUrl: "https://api.groq.com/openai/v1",
    credentialKeyRef: "kveria.provider.groq",
    category: "gateway",
    hintKey: "apiKey",
  },
  {
    id: "mistral",
    label: "Mistral AI",
    kind: "builtin",
    modelId: "mistral-small-latest",
    endpointUrl: "https://api.mistral.ai/v1",
    credentialKeyRef: "kveria.provider.mistral",
    category: "gateway",
    hintKey: "apiKey",
  },
  {
    id: "xai",
    label: "xAI",
    kind: "builtin",
    modelId: "grok-3-mini",
    endpointUrl: "https://api.x.ai/v1",
    credentialKeyRef: "kveria.provider.xai",
    category: "gateway",
    hintKey: "apiKey",
  },
  {
    id: "together-ai",
    label: "Together AI",
    kind: "builtin",
    modelId: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    endpointUrl: "https://api.together.xyz/v1",
    credentialKeyRef: "kveria.provider.together-ai",
    category: "gateway",
    hintKey: "apiKey",
  },
  {
    id: "fireworks-ai",
    label: "Fireworks AI",
    kind: "builtin",
    modelId: "accounts/fireworks/models/llama-v3p1-70b-instruct",
    endpointUrl: "https://api.fireworks.ai/inference/v1",
    credentialKeyRef: "kveria.provider.fireworks-ai",
    category: "gateway",
    hintKey: "apiKey",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    kind: "builtin",
    modelId: "llama-3.3-70b",
    endpointUrl: "https://api.cerebras.ai/v1",
    credentialKeyRef: "kveria.provider.cerebras",
    category: "gateway",
    hintKey: "apiKey",
  },
  {
    id: "nvidia-nim",
    label: "NVIDIA NIM",
    kind: "builtin",
    modelId: "meta/llama-3.3-70b-instruct",
    endpointUrl: "https://integrate.api.nvidia.com/v1",
    credentialKeyRef: "kveria.provider.nvidia-nim",
    category: "gateway",
    hintKey: "apiKey",
  },
  {
    id: "siliconflow-cn",
    label: "SiliconFlow (China)",
    kind: "builtin",
    modelId: "deepseek-ai/DeepSeek-V3",
    endpointUrl: "https://api.siliconflow.cn/v1",
    credentialKeyRef: "kveria.provider.siliconflow-cn",
    category: "china",
    hintKey: "apiKey",
  },
  {
    id: "dashscope",
    label: "Alibaba Cloud Bailian / DashScope",
    kind: "builtin",
    modelId: "qwen-plus",
    endpointUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    credentialKeyRef: "kveria.provider.dashscope",
    category: "china",
    hintKey: "apiKey",
  },
  {
    id: "moonshot-kimi",
    label: "Moonshot Kimi",
    kind: "builtin",
    modelId: "moonshot-v1-8k",
    endpointUrl: "https://api.moonshot.cn/v1",
    credentialKeyRef: "kveria.provider.moonshot-kimi",
    category: "china",
    hintKey: "apiKey",
  },
  {
    id: "zhipu-glm",
    label: "Zhipu GLM",
    kind: "builtin",
    modelId: "glm-4.5",
    endpointUrl: "https://open.bigmodel.cn/api/paas/v4",
    credentialKeyRef: "kveria.provider.zhipu-glm",
    category: "china",
    hintKey: "apiKey",
  },
  {
    id: "local-ollama",
    label: "Local Ollama",
    kind: "builtin",
    modelId: "qwen2.5-coder",
    endpointUrl: "http://127.0.0.1:11434/v1",
    credentialKeyRef: "",
    category: "local",
    hintKey: "localNoKey",
  },
  {
    id: "lm-studio",
    label: "LM Studio",
    kind: "builtin",
    modelId: "local-model",
    endpointUrl: "http://127.0.0.1:1234/v1",
    credentialKeyRef: "",
    category: "local",
    hintKey: "localNoKey",
  },
  {
    id: "vllm-intranet",
    label: "vLLM (Intranet)",
    kind: "builtin",
    modelId: "deepseek-v4-flash",
    endpointUrl: "http://127.0.0.1:8000/v1",
    credentialKeyRef: "",
    category: "local",
    hintKey: "localNoKey",
  },
  {
    id: "aws-bedrock",
    label: "AWS Bedrock (OpenAI-compatible)",
    kind: "builtin",
    modelId: "openai.gpt-oss-120b-1:0",
    endpointUrl: "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
    credentialKeyRef: "kveria.provider.aws-bedrock",
    category: "enterprise",
    hintKey: "bedrockRegion",
  },
  {
    id: "google-vertex",
    label: "Google Vertex AI (OpenAI-compatible)",
    kind: "builtin",
    modelId: "google/gemini-2.5-flash",
    endpointUrl:
      "https://aiplatform.googleapis.com/v1/projects/YOUR_PROJECT/locations/global/endpoints/openapi",
    credentialKeyRef: "kveria.provider.google-vertex",
    category: "enterprise",
    hintKey: "vertexProject",
  },
  {
    id: "azure-ai-foundry",
    label: "Azure AI Foundry / Azure OpenAI v1",
    kind: "builtin",
    modelId: "gpt-4.1",
    endpointUrl: "https://YOUR_RESOURCE.openai.azure.com/openai/v1",
    credentialKeyRef: "kveria.provider.azure-ai-foundry",
    category: "enterprise",
    hintKey: "azureResource",
  },
] as const;

/**
 * Suggests a provider ID derived from a preset ID that does not collide with
 * existing provider binding IDs by appending `-2`, `-3`, and so on.
 *
 * @param suggestedId Base provider ID from the selected preset.
 * @param existingIds Existing configured provider binding IDs.
 * @returns Unique provider ID within the 64-character validation limit.
 */
export function suggestUniqueProviderPresetId(
  suggestedId: string,
  existingIds: readonly string[],
): string {
  const normalizedBase = suggestedId.trim();
  const existing = new Set(existingIds);
  if (!existing.has(normalizedBase)) {
    return normalizedBase;
  }
  let counter = 2;
  while (true) {
    const suffix = `-${counter}`;
    const maxBaseLength = Math.max(1, 64 - suffix.length);
    const candidate = `${normalizedBase.slice(0, maxBaseLength)}${suffix}`;
    if (!existing.has(candidate)) {
      return candidate;
    }
    counter += 1;
  }
}
