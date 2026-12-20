import { KvpkgError } from "./errors.ts";
import { parseCanvasNodesField } from "./canvas-nodes-parser.ts";
import { parseWorkflowNodesField } from "./workflow-nodes-parser.ts";
import { parseMotionNodesField } from "./motion-nodes-parser.ts";
import { parsePluginThemesField } from "./themes-parser.ts";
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
  "ui:theme",
  "process:spawn",
]);

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const CONTRIBUTION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const FILE_EXTENSION_RE = /^\.[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/;
const VALID_PANEL_KINDS = new Set([
  "file-viewer",
  "custom-panel",
  "canvas-projection",
]);
const PROJECTION_METHOD_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const MAX_PROJECTION_TIMEOUT_MS = 30_000;
const MAX_PROJECTION_PAYLOAD_BYTES = 16 * 1024 * 1024;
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

const GRAPH_STYLE_ROLES_LOCAL = new Set([
  "node.document",
  "node.evidence",
  "node.entity",
  "node.tag",
  "node.selection",
  "node.highlight",
  "edge.docLink",
  "edge.citation",
  "edge.assertion",
  "edge.identityLink",
  "edge.tag",
  "edge.validation.valid",
  "edge.validation.needsReview",
  "edge.validation.invalidated",
  "edge.highlight",
  "cluster.folder",
  "cluster.fileGroup",
  "cluster.default",
  "label.default",
  "label.muted",
  "label.cluster",
  "label.edge",
  "ink.pen",
  "ink.highlighter",
  "ink.eraser",
]);
const GRAPH_COLOR_TOKENS_LOCAL = new Set([
  "background",
  "surface",
  "surfaceElevated",
  "surfaceOverlay",
  "text",
  "textMuted",
  "accent",
  "onAccent",
  "border",
  "statusSuccess",
  "statusWarning",
  "statusDanger",
  "selection",
  "focusRing",
  "gridLine",
  "gridMajorLine",
  "particle",
  "particleHighlight",
]);
const GRAPH_SAFE_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const GRAPH_HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const GRAPH_RGB_RE =
  /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
const GRAPH_RGBA_RE =
  /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0|1|0?\.\d+)\s*\)$/i;

function isValidGraphColorLocal(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 64) {
    return false;
  }
  if (trimmed.startsWith("token:")) {
    return GRAPH_COLOR_TOKENS_LOCAL.has(trimmed.slice("token:".length));
  }
  if (GRAPH_HEX_RE.test(trimmed)) {
    return true;
  }
  const rgb = GRAPH_RGB_RE.exec(trimmed);
  if (rgb !== null) {
    return [rgb[1], rgb[2], rgb[3]].every((part) => {
      const channel = Number(part);
      return Number.isInteger(channel) && channel >= 0 && channel <= 255;
    });
  }
  const rgba = GRAPH_RGBA_RE.exec(trimmed);
  if (rgba !== null) {
    const channelsValid = [rgba[1], rgba[2], rgba[3]].every((part) => {
      const channel = Number(part);
      return Number.isInteger(channel) && channel >= 0 && channel <= 255;
    });
    const alpha = Number(rgba[4]);
    return channelsValid && Number.isFinite(alpha) && alpha >= 0 && alpha <= 1;
  }
  return false;
}

interface LocalGraphDefaults {
  readonly nodeStyleDefaults?: PluginHostContributes["nodeStyleDefaults"];
  readonly layoutHints?: PluginHostContributes["layoutHints"];
}

function parseGraphDefaultsField(
  raw: Record<string, unknown>,
  fieldName: "contributes" | "extensions",
): LocalGraphDefaults {
  const out: {
    nodeStyleDefaults?: Record<string, Record<string, unknown>>;
    layoutHints?: Record<string, Record<string, unknown>>;
  } = {};
  const safeKey = (key: string): boolean =>
    GRAPH_SAFE_KEY_RE.test(key) &&
    !key.includes("..") &&
    !key.includes("/") &&
    !key.includes("\\");
  const validateEntryBounds = (
    rec: Record<string, unknown>,
    bounds: Readonly<
      Record<
        string,
        {
          readonly min: number;
          readonly max: number;
          readonly integer?: boolean;
        }
      >
    >,
    label: string,
  ): Record<string, number> => {
    const value: Record<string, number> = {};
    for (const [field, bound] of Object.entries(bounds)) {
      const rawValue = rec[field];
      if (rawValue === undefined) {
        continue;
      }
      if (
        typeof rawValue !== "number" ||
        !Number.isFinite(rawValue) ||
        rawValue < bound.min ||
        rawValue > bound.max ||
        (bound.integer === true && !Number.isInteger(rawValue))
      ) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `${label}.${field} is out of bounds.`,
        );
      }
      value[field] = rawValue;
    }
    return value;
  };
  const parseRole = (
    rec: Record<string, unknown>,
    label: string,
  ): string | undefined => {
    if (rec.role === undefined) {
      return undefined;
    }
    if (
      typeof rec.role !== "string" ||
      !GRAPH_STYLE_ROLES_LOCAL.has(rec.role)
    ) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        `${label}.role must be a known graph style role.`,
      );
    }
    return rec.role;
  };

  if (raw.nodeStyleDefaults !== undefined) {
    if (!isPlainObject(raw.nodeStyleDefaults)) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        `manifest.json ${fieldName}.nodeStyleDefaults must be an object.`,
      );
    }
    const defaults: Record<string, Record<string, unknown>> = {};
    for (const [key, entry] of Object.entries(raw.nodeStyleDefaults)) {
      if (!safeKey(key) || !isPlainObject(entry)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Invalid ${fieldName}.nodeStyleDefaults entry "${key}".`,
        );
      }
      const item: Record<string, unknown> = {};
      const role = parseRole(entry, `${fieldName}.nodeStyleDefaults["${key}"]`);
      if (role !== undefined) {
        item.role = role;
      }
      if (entry.color !== undefined) {
        if (!isValidGraphColorLocal(entry.color)) {
          throw new KvpkgError(
            "MANIFEST_INVALID",
            `${fieldName}.nodeStyleDefaults["${key}"].color is unsafe.`,
          );
        }
        item.color = entry.color.trim();
      }
      Object.assign(
        item,
        validateEntryBounds(
          entry,
          {
            size: { min: 4, max: 40 },
            strokeWidth: { min: 0.2, max: 8 },
            opacity: { min: 0.1, max: 1 },
          },
          `${fieldName}.nodeStyleDefaults["${key}"]`,
        ),
      );
      if (Object.keys(item).length > 0) {
        defaults[key] = item;
      }
    }
    if (Object.keys(defaults).length > 0) {
      out.nodeStyleDefaults = defaults;
    }
  }
  if (raw.layoutHints !== undefined) {
    if (!isPlainObject(raw.layoutHints)) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        `manifest.json ${fieldName}.layoutHints must be an object.`,
      );
    }
    const hints: Record<string, Record<string, unknown>> = {};
    for (const [key, entry] of Object.entries(raw.layoutHints)) {
      if (!safeKey(key) || !isPlainObject(entry)) {
        throw new KvpkgError(
          "MANIFEST_INVALID",
          `Invalid ${fieldName}.layoutHints entry "${key}".`,
        );
      }
      const item: Record<string, unknown> = {};
      const role = parseRole(entry, `${fieldName}.layoutHints["${key}"]`);
      if (role !== undefined) {
        item.role = role;
      }
      Object.assign(
        item,
        validateEntryBounds(
          entry,
          {
            repulsion: { min: 40, max: 2000 },
            linkDistance: { min: 16, max: 400 },
            linkStrength: { min: 0, max: 1 },
            centerStrength: { min: 0, max: 0.5 },
            collisionRadius: { min: 0, max: 120 },
            collisionStrength: { min: 0, max: 1 },
            clusterPadding: { min: 4, max: 120 },
          },
          `${fieldName}.layoutHints["${key}"]`,
        ),
      );
      if (Object.keys(item).length > 0) {
        hints[key] = item;
      }
    }
    if (Object.keys(hints).length > 0) {
      out.layoutHints = hints;
    }
  }
  return out;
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
  context?: {
    readonly declaredCapabilities?: readonly string[];
    readonly networkAllow?: readonly string[];
  },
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
      let projection: PluginHostFileViewerContribution["projection"];
      if (item.projection !== undefined) {
        if (!isPlainObject(item.projection)) {
          throw new KvpkgError(
            "MANIFEST_INVALID",
            `manifest.json ${fieldName}.fileViewers["${id}"].projection must be an object.`,
          );
        }
        const projectionPath = `${fieldName}.fileViewers["${id}"].projection`;
        for (const key of Object.keys(item.projection)) {
          if (
            key !== "method" &&
            key !== "timeoutMs" &&
            key !== "maxPayloadBytes"
          ) {
            throw new KvpkgError(
              "MANIFEST_INVALID",
              `Unsupported ${projectionPath} field "${key}".`,
            );
          }
        }
        const method = item.projection.method;
        if (
          method !== undefined &&
          (typeof method !== "string" || !PROJECTION_METHOD_RE.test(method))
        ) {
          throw new KvpkgError(
            "MANIFEST_INVALID",
            `${projectionPath}.method must be a safe RPC method token.`,
          );
        }
        const timeoutMs = item.projection.timeoutMs;
        if (
          timeoutMs !== undefined &&
          (typeof timeoutMs !== "number" ||
            !Number.isInteger(timeoutMs) ||
            timeoutMs < 100 ||
            timeoutMs > MAX_PROJECTION_TIMEOUT_MS)
        ) {
          throw new KvpkgError(
            "MANIFEST_INVALID",
            `${projectionPath}.timeoutMs must be an integer between 100 and ${MAX_PROJECTION_TIMEOUT_MS}.`,
          );
        }
        const maxPayloadBytes = item.projection.maxPayloadBytes;
        if (
          maxPayloadBytes !== undefined &&
          (typeof maxPayloadBytes !== "number" ||
            !Number.isInteger(maxPayloadBytes) ||
            maxPayloadBytes < 1024 ||
            maxPayloadBytes > MAX_PROJECTION_PAYLOAD_BYTES)
        ) {
          throw new KvpkgError(
            "MANIFEST_INVALID",
            `${projectionPath}.maxPayloadBytes must be an integer between 1024 and ${MAX_PROJECTION_PAYLOAD_BYTES}.`,
          );
        }
        projection = {
          ...(method !== undefined ? { method } : {}),
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
          ...(maxPayloadBytes !== undefined ? { maxPayloadBytes } : {}),
        };
      }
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
        ...(projection !== undefined ? { projection } : {}),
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

  const canvasNodes = parseCanvasNodesField(raw.canvasNodes, fieldName);
  const workflowNodes = parseWorkflowNodesField(
    raw.workflowNodes,
    fieldName,
    context,
  );
  const motionNodes = parseMotionNodesField(
    raw.motionNodes,
    fieldName,
    context,
  );
  const themes = parsePluginThemesField(raw.themes, fieldName, context);
  const parsedGraphDefaults = parseGraphDefaultsField(raw, fieldName);
  const nodeStyleDefaults = parsedGraphDefaults.nodeStyleDefaults;
  const layoutHints = parsedGraphDefaults.layoutHints;

  return {
    ...(llmProviders !== undefined ? { llmProviders } : {}),
    ...(fileViewers !== undefined ? { fileViewers } : {}),
    ...(ingestors !== undefined ? { ingestors } : {}),
    ...(tools !== undefined ? { tools } : {}),
    ...(canvasNodes !== undefined ? { canvasNodes } : {}),
    ...(workflowNodes !== undefined ? { workflowNodes } : {}),
    ...(motionNodes !== undefined ? { motionNodes } : {}),
    ...(themes !== undefined ? { themes } : {}),
    ...(nodeStyleDefaults !== undefined ? { nodeStyleDefaults } : {}),
    ...(layoutHints !== undefined ? { layoutHints } : {}),
  };
}
