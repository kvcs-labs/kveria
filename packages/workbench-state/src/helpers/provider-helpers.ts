import {
  validateProviderEndpointUrl,
  type LlmProviderBinding,
  type ProviderDeploymentTier,
} from "@kveria/core";
import {
  suggestUniqueProviderPresetId,
  type LlmProviderPreset,
} from "./provider-presets.ts";
import type { ActivePluginContributionsUi } from "../types.ts";

export {
  LLM_PROVIDER_PRESETS,
  LLM_PROVIDER_PRESET_CATEGORIES,
  suggestUniqueProviderPresetId,
  type LlmProviderPreset,
  type LlmProviderPresetCategory,
  type LlmProviderPresetHintKey,
  type LlmProviderPresetId,
} from "./provider-presets.ts";

/** Editable provider binding draft stored transiently in Settings form state. */
export interface ProviderBindingDraft {
  readonly id: string;
  readonly label: string;
  readonly kind: "builtin" | "plugin";
  readonly modelId: string;
  readonly endpointUrl: string;
  readonly credentialKeyRef: string;
}

/** Field keys validated for a provider binding draft. */
export type ProviderDraftField =
  | "id"
  | "label"
  | "kind"
  | "modelId"
  | "endpointUrl"
  | "credentialKeyRef"
  | "airGap";

/** Machine-readable provider validation error codes. */
export type ProviderValidationErrorCode =
  | "id_required"
  | "id_invalid"
  | "id_duplicate"
  | "model_required"
  | "endpoint_required"
  | "invalid_url"
  | "unsupported_scheme"
  | "embedded_credentials"
  | "credential_ref_invalid"
  | "air_gap_blocked";

/** Result of validating a provider binding draft. */
export interface ProviderValidationResult {
  readonly errors: Partial<
    Readonly<Record<ProviderDraftField, ProviderValidationErrorCode>>
  >;
  readonly tier: ProviderDeploymentTier | "invalid";
  readonly normalized?: LlmProviderBinding;
}

/** Validation options controlling duplicate checks, edits, and Air-Gap rules. */
export interface ProviderValidationOptions {
  readonly existing: readonly LlmProviderBinding[];
  readonly editingId?: string | null;
  readonly airGapped: boolean;
}

const PROVIDER_BINDING_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const CREDENTIAL_KEY_REF_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

/**
 * Returns a safe human-readable provider label using the optional label field
 * and falling back to the stable provider ID.
 *
 * @param binding Provider binding or preset-like descriptor.
 * @returns Non-empty display label.
 */
export function getProviderDisplayLabel(
  binding: Pick<LlmProviderBinding, "id" | "label">,
): string {
  const label = binding.label?.trim() ?? "";
  return label.length > 0 ? label : binding.id;
}

/**
 * Classifies a provider endpoint URL for UI badges and Air-Gap gating.
 *
 * @param endpointUrl Candidate provider endpoint URL.
 * @returns `local`, `intranet`, `cloud`, or `invalid` when malformed.
 */
export function classifyProviderEndpointForUi(
  endpointUrl: string,
): ProviderDeploymentTier | "invalid" {
  const result = validateProviderEndpointUrl(endpointUrl);
  return result.ok ? result.tier : "invalid";
}

/**
 * Checks whether a provider binding is blocked while Air-Gap mode is on.
 *
 * @param binding Provider binding to inspect.
 * @param airGapped Whether Air-Gap mode is active.
 * @returns `true` when the endpoint classifies as cloud under Air-Gap mode.
 */
export function isProviderBindingBlockedByAirGap(
  binding: Pick<LlmProviderBinding, "endpointUrl">,
  airGapped: boolean,
): boolean {
  return (
    airGapped && classifyProviderEndpointForUi(binding.endpointUrl) === "cloud"
  );
}

/**
 * Validates and normalizes a provider binding draft before persisting it.
 *
 * @param draft Editable provider form fields.
 * @param options Existing bindings, editing target ID, and Air-Gap state.
 * @returns Normalized binding when valid plus per-field error codes.
 */
export function validateProviderBindingDraft(
  draft: ProviderBindingDraft,
  options: ProviderValidationOptions,
): ProviderValidationResult {
  const errors: Partial<
    Record<ProviderDraftField, ProviderValidationErrorCode>
  > = {};
  const id = draft.id.trim();
  const label = draft.label.trim();
  const modelId = draft.modelId.trim();
  const endpointUrl = draft.endpointUrl.trim();
  const credentialKeyRef = draft.credentialKeyRef.trim();

  if (id.length === 0) {
    errors.id = "id_required";
  } else if (!PROVIDER_BINDING_ID_RE.test(id)) {
    errors.id = "id_invalid";
  } else if (
    options.existing.some(
      (provider) =>
        provider.id === id &&
        (options.editingId === undefined ||
          options.editingId === null ||
          provider.id !== options.editingId),
    )
  ) {
    errors.id = "id_duplicate";
  }

  if (modelId.length === 0) {
    errors.modelId = "model_required";
  }

  const endpointValidation = validateProviderEndpointUrl(endpointUrl);
  const tier: ProviderDeploymentTier | "invalid" = endpointValidation.ok
    ? endpointValidation.tier
    : "invalid";
  if (!endpointValidation.ok) {
    errors.endpointUrl = endpointValidation.code;
  }

  if (
    credentialKeyRef.length > 0 &&
    !CREDENTIAL_KEY_REF_RE.test(credentialKeyRef)
  ) {
    errors.credentialKeyRef = "credential_ref_invalid";
  }

  if (options.airGapped && tier === "cloud") {
    errors.airGap = "air_gap_blocked";
  }

  if (Object.keys(errors).length > 0) {
    return { errors, tier };
  }

  return {
    errors,
    tier,
    normalized: {
      id,
      kind: draft.kind,
      ...(label.length > 0 ? { label: label.slice(0, 80) } : {}),
      modelId,
      endpointUrl: endpointValidation.ok
        ? endpointValidation.endpointUrl
        : endpointUrl,
      ...(credentialKeyRef.length > 0 ? { credentialKeyRef } : {}),
    },
  };
}

/**
 * Builds an editable Add Provider form draft prefilled from a built-in preset,
 * generating a non-colliding provider ID when the suggested ID already exists.
 *
 * @param preset Built-in provider template selected by the user.
 * @param existing Existing configured provider bindings.
 * @returns Editable draft with no secret fields populated.
 */
export function buildProviderPresetDraft(
  preset: LlmProviderPreset,
  existing: readonly Pick<LlmProviderBinding, "id">[],
): ProviderBindingDraft {
  return {
    id: suggestUniqueProviderPresetId(
      preset.id,
      existing.map((binding) => binding.id),
    ),
    label: preset.label,
    kind: preset.kind,
    modelId: preset.modelId,
    endpointUrl: preset.endpointUrl,
    credentialKeyRef: preset.credentialKeyRef,
  };
}

/**
 * Returns active plugin LLM provider contributions paired with their plugin
 * activation status, plus installed plugins that declare LLM capabilities but
 * are disabled or awaiting consent.
 *
 * @param contributions Active plugin contribution catalog.
 * @param plugins Installed plugin metadata with activation/consent state.
 * @returns Plugin provider visibility summary for Settings -> AI Providers.
 */
export function describePluginProviderVisibility(
  contributions: ActivePluginContributionsUi | undefined,
  plugins: readonly {
    readonly id: string;
    readonly name: string;
    readonly enabled: boolean;
    readonly capabilities: readonly string[];
    readonly activationStatus?:
      | "active"
      | "disabled"
      | "consent_required"
      | "escalation_paused"
      | "error";
  }[],
): {
  readonly activeProviders: readonly {
    readonly pluginId: string;
    readonly pluginName: string;
    readonly providerId: string;
    readonly providerLabel: string;
    readonly kind: "local" | "intranet" | "cloud";
    readonly baseUrl?: string;
    readonly models: readonly string[];
    readonly offlineMode: boolean;
  }[];
  readonly pendingPlugins: readonly {
    readonly pluginId: string;
    readonly pluginName: string;
    readonly state:
      "disabled" | "consent_required" | "escalation_paused" | "error";
  }[];
} {
  const activeProviders = (contributions?.llmProviders ?? []).map((entry) => ({
    pluginId: entry.pluginId,
    pluginName: entry.pluginName,
    providerId: entry.provider.id,
    providerLabel: entry.provider.label,
    kind: entry.provider.kind ?? "local",
    ...(entry.provider.baseUrl !== undefined
      ? { baseUrl: entry.provider.baseUrl }
      : {}),
    models: entry.provider.models,
    offlineMode: entry.offlineMode,
  }));
  const activePluginIds = new Set(activeProviders.map((p) => p.pluginId));
  const pendingPlugins = plugins
    .filter(
      (plugin) =>
        !activePluginIds.has(plugin.id) &&
        (plugin.capabilities.includes("llm:complete") ||
          plugin.capabilities.some((cap) => cap.startsWith("llm:"))),
    )
    .map((plugin) => {
      const state =
        plugin.activationStatus === "consent_required" ||
        plugin.activationStatus === "escalation_paused" ||
        plugin.activationStatus === "error"
          ? plugin.activationStatus
          : plugin.enabled
            ? "disabled"
            : "disabled";
      return {
        pluginId: plugin.id,
        pluginName: plugin.name,
        state,
      } as const;
    });
  return { activeProviders, pendingPlugins };
}
