import { KvpkgError } from "./errors.ts";
import type {
  PluginHostCapabilityName,
  PluginHostContributes,
  PluginHostFileViewerContribution,
  PluginHostIngestorContribution,
  PluginHostLlmProviderContribution,
  PluginHostToolContribution,
} from "../host/types.ts";

const VALID_HOST_CAPABILITIES: ReadonlySet<string> = new Set([
  "vault:read",
  "vault:write",
  "llm:complete",
  "llm:embed",
  "network:outbound",
  "pty:spawn",
  "ui:panel",
  "process:spawn",
]);

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const CONTRIBUTION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const FILE_EXTENSION_RE = /^\.[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/;
const VALID_PANEL_KINDS = new Set(["file-viewer", "custom-panel"]);
const VALID_PROVIDER_KINDS = new Set(["local", "intranet", "cloud"]);
const VALID_TOOL_OPS = new Set([
  "vault_read",
  "vault_write",
  "prompt_proposal",
  "process_spawn",
  "external_network",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneSafePlainObject(
  value: unknown,
  fieldLabel: string,
  depth = 0,
): Record<string, unknown> {
  if (depth > 12 || !isPlainObject(value)) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `${fieldLabel} must be a plain JSON object.`,
    );
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        `${fieldLabel} contains forbidden key "${key}".`,
      );
    }
    const item = value[key];
    out[key] = cloneSafeJsonValue(item, `${fieldLabel}.${key}`, depth + 1);
  }
  return out;
}

function cloneSafeJsonValue(
  value: unknown,
  fieldLabel: string,
  depth: number,
): unknown {
  if (depth > 12) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `${fieldLabel} exceeds maximum nesting depth.`,
    );
  }
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) =>
      cloneSafeJsonValue(item, `${fieldLabel}[${idx}]`, depth + 1),
    );
  }
  return cloneSafePlainObject(value, fieldLabel, depth);
}

function parseExtensionArray(
  raw: unknown,
  fieldLabel: string,
  allowEmpty: boolean,
): readonly string[] {
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === "string")) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `${fieldLabel} must be an array of file extensions.`,
    );
  }
  if (!allowEmpty && raw.length === 0) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `${fieldLabel} must contain at least one file extension.`,
    );
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const ext of raw) {
    if (!FILE_EXTENSION_RE.test(ext)) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        `${fieldLabel} contains invalid file extension: ${ext}`,
      );
    }
    const lower = ext.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(lower);
    }
  }
  return out;
}

function parseStringArrayField(
  raw: unknown,
  fieldLabel: string,
): readonly string[] {
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === "string")) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `${fieldLabel} must be an array of strings.`,
    );
  }
  return raw.map((item) => item.trim()).filter((item) => item.length > 0);
}

/**
 * Parses and validates an optional `contributes` or `extensions` manifest block,
 * normalizing file extensions and rejecting prototype-pollution keys without
 * introducing external package dependencies into `.kvpkg` verification helpers.
 *
 * Time Complexity: O(C), where C is total declared contribution entries.
 * Space Complexity: O(C).
 *
 * @param raw Raw manifest field value.
 * @param fieldName Manifest field label (`"contributes"` or `"extensions"`).
 * @returns Validated `PluginHostContributes` or `undefined` if omitted.
 * @throws {KvpkgError} With `MANIFEST_INVALID` if any contribution descriptor is malformed.
 */
export function parsePluginContributesField(
  raw: unknown,
  fieldName: "contributes" | "extensions",
): PluginHostContributes | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainObject(raw)) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `manifest.json ${fieldName} must be an object.`,
    );
  }
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        `manifest.json ${fieldName} contains forbidden key "${key}".`,
      );
    }
  }

  let llmProviders: PluginHostLlmProviderContribution[] | undefined;
  if (raw.llmProviders !== undefined) {
    if (!Array.isArray(raw.llmProviders)) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        `manifest.json ${fieldName}.llmProviders must be an array.`,
      );
    }
    llmProviders = [];
    const seenIds = new Set<string>();
    for (const item of raw.llmProviders) {
      if (!isPlainObject(item)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `manifest.json ${fieldName}.llmProviders entries must be objects.`,
        );
      }
      const id = typeof item.id === "string" ? item.id.trim() : "";
      const label = typeof item.label === "string" ? item.label.trim() : "";
      if (!CONTRIBUTION_ID_RE.test(id) || label.length === 0) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Invalid ${fieldName}.llmProviders entry id or label.`,
        );
      }
      if (seenIds.has(id)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Duplicate ${fieldName}.llmProviders id: ${id}`,
        );
      }
      seenIds.add(id);
      const models = parseStringArrayField(
        item.models,
        `${fieldName}.llmProviders["${id}"].models`,
      );
      if (models.length === 0) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `${fieldName}.llmProviders["${id}"] must declare at least one model.`,
        );
      }
      if (
        item.kind !== undefined &&
        (typeof item.kind !== "string" || !VALID_PROVIDER_KINDS.has(item.kind))
      ) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Unsupported kind "${typeof item.kind === "string" ? item.kind : typeof item.kind}" on ${fieldName}.llmProviders["${id}"].`,
        );
      }
      const featureFlags = isPlainObject(item.featureFlags)
        ? {
            ...(typeof item.featureFlags.streaming === "boolean"
              ? { streaming: item.featureFlags.streaming }
              : {}),
            ...(typeof item.featureFlags.toolCalling === "boolean"
              ? { toolCalling: item.featureFlags.toolCalling }
              : {}),
            ...(typeof item.featureFlags.structuredJson === "boolean"
              ? { structuredJson: item.featureFlags.structuredJson }
              : {}),
            ...(typeof item.featureFlags.embeddings === "boolean"
              ? { embeddings: item.featureFlags.embeddings }
              : {}),
            ...(typeof item.featureFlags.rerank === "boolean"
              ? { rerank: item.featureFlags.rerank }
              : {}),
            ...(typeof item.featureFlags.vision === "boolean"
              ? { vision: item.featureFlags.vision }
              : {}),
          }
        : undefined;
      llmProviders.push({
        id,
        label,
        models,
        ...(typeof item.capabilities === "number" &&
        Number.isFinite(item.capabilities)
          ? { capabilities: item.capabilities }
          : {}),
        ...(featureFlags !== undefined ? { featureFlags } : {}),
        ...(typeof item.kind === "string"
          ? { kind: item.kind as PluginHostLlmProviderContribution["kind"] }
          : {}),
        ...(typeof item.baseUrl === "string" && item.baseUrl.trim().length > 0
          ? { baseUrl: item.baseUrl.trim() }
          : {}),
        ...(typeof item.method === "string" && item.method.trim().length > 0
          ? { method: item.method.trim() }
          : {}),
      });
    }
  }

  let fileViewers: PluginHostFileViewerContribution[] | undefined;
  if (raw.fileViewers !== undefined) {
    if (!Array.isArray(raw.fileViewers)) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        `manifest.json ${fieldName}.fileViewers must be an array.`,
      );
    }
    fileViewers = [];
    const seenIds = new Set<string>();
    for (const item of raw.fileViewers) {
      if (!isPlainObject(item)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `manifest.json ${fieldName}.fileViewers entries must be objects.`,
        );
      }
      const id = typeof item.id === "string" ? item.id.trim() : "";
      const label = typeof item.label === "string" ? item.label.trim() : "";
      const panelKind =
        typeof item.panelKind === "string" ? item.panelKind.trim() : "";
      if (!CONTRIBUTION_ID_RE.test(id) || label.length === 0) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Invalid ${fieldName}.fileViewers entry id or label.`,
        );
      }
      if (seenIds.has(id)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Duplicate ${fieldName}.fileViewers id: ${id}`,
        );
      }
      seenIds.add(id);
      if (!VALID_PANEL_KINDS.has(panelKind)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Unsupported panelKind "${panelKind}" on ${fieldName}.fileViewers["${id}"].`,
        );
      }
      const extensions = parseExtensionArray(
        item.extensions,
        `${fieldName}.fileViewers["${id}"].extensions`,
        false,
      );
      const mediaTypes =
        item.mediaTypes !== undefined
          ? parseStringArrayField(
              item.mediaTypes,
              `${fieldName}.fileViewers["${id}"].mediaTypes`,
            )
          : undefined;
      fileViewers.push({
        id,
        label,
        extensions,
        ...(mediaTypes !== undefined ? { mediaTypes } : {}),
        panelKind: panelKind as PluginHostFileViewerContribution["panelKind"],
        ...(typeof item.readOnly === "boolean"
          ? { readOnly: item.readOnly }
          : {}),
        ...(typeof item.method === "string" && item.method.trim().length > 0
          ? { method: item.method.trim() }
          : {}),
      });
    }
  }

  let ingestors: PluginHostIngestorContribution[] | undefined;
  if (raw.ingestors !== undefined) {
    if (!Array.isArray(raw.ingestors)) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        `manifest.json ${fieldName}.ingestors must be an array.`,
      );
    }
    ingestors = [];
    const seenIds = new Set<string>();
    for (const item of raw.ingestors) {
      if (!isPlainObject(item)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `manifest.json ${fieldName}.ingestors entries must be objects.`,
        );
      }
      const id = typeof item.id === "string" ? item.id.trim() : "";
      if (!CONTRIBUTION_ID_RE.test(id)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Invalid ${fieldName}.ingestors id: ${typeof item.id === "string" ? item.id : typeof item.id}`,
        );
      }
      if (seenIds.has(id)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Duplicate ${fieldName}.ingestors id: ${id}`,
        );
      }
      seenIds.add(id);
      const extensions = parseExtensionArray(
        item.extensions ?? [],
        `${fieldName}.ingestors["${id}"].extensions`,
        true,
      );
      const mediaTypes = parseStringArrayField(
        item.mediaTypes ?? [],
        `${fieldName}.ingestors["${id}"].mediaTypes`,
      );
      if (extensions.length === 0 && mediaTypes.length === 0) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `${fieldName}.ingestors["${id}"] must specify at least one extension or mediaType.`,
        );
      }
      ingestors.push({
        id,
        ...(typeof item.label === "string" && item.label.trim().length > 0
          ? { label: item.label.trim() }
          : {}),
        extensions,
        mediaTypes,
        ...(typeof item.method === "string" && item.method.trim().length > 0
          ? { method: item.method.trim() }
          : {}),
      });
    }
  }

  let tools: PluginHostToolContribution[] | undefined;
  if (raw.tools !== undefined) {
    if (!Array.isArray(raw.tools)) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        `manifest.json ${fieldName}.tools must be an array.`,
      );
    }
    tools = [];
    const seenNames = new Set<string>();
    for (const item of raw.tools) {
      if (!isPlainObject(item)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `manifest.json ${fieldName}.tools entries must be objects.`,
        );
      }
      const name = typeof item.name === "string" ? item.name.trim() : "";
      const description =
        typeof item.description === "string" ? item.description.trim() : "";
      if (!CONTRIBUTION_ID_RE.test(name) || description.length === 0) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Invalid ${fieldName}.tools entry name or description.`,
        );
      }
      if (seenNames.has(name)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Duplicate ${fieldName}.tools name: ${name}`,
        );
      }
      seenNames.add(name);
      const inputSchema = cloneSafePlainObject(
        item.inputSchema,
        `${fieldName}.tools["${name}"].inputSchema`,
      );
      const requiredCapabilities = parseStringArrayField(
        item.requiredCapabilities,
        `${fieldName}.tools["${name}"].requiredCapabilities`,
      ).map((cap) => {
        if (!VALID_HOST_CAPABILITIES.has(cap)) {
          throw new KvpkgError(
            "MANIFEST_INVALID",
            `Unknown capability "${cap}" on ${fieldName}.tools["${name}"].requiredCapabilities.`,
          );
        }
        return cap as PluginHostCapabilityName;
      });
      if (
        item.operationKind !== undefined &&
        (typeof item.operationKind !== "string" ||
          !VALID_TOOL_OPS.has(item.operationKind))
      ) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Unsupported operationKind "${typeof item.operationKind === "string" ? item.operationKind : typeof item.operationKind}" on ${fieldName}.tools["${name}"].`,
        );
      }
      tools.push({
        name,
        description,
        inputSchema,
        requiredCapabilities,
        ...(typeof item.operationKind === "string"
          ? {
              operationKind:
                item.operationKind as PluginHostToolContribution["operationKind"],
            }
          : {}),
        ...(typeof item.requiresApproval === "boolean"
          ? { requiresApproval: item.requiresApproval }
          : {}),
        ...(typeof item.method === "string" && item.method.trim().length > 0
          ? { method: item.method.trim() }
          : {}),
      });
    }
  }

  return {
    ...(llmProviders !== undefined ? { llmProviders } : {}),
    ...(fileViewers !== undefined ? { fileViewers } : {}),
    ...(ingestors !== undefined ? { ingestors } : {}),
    ...(tools !== undefined ? { tools } : {}),
  };
}
