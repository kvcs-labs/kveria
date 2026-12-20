import type { CanvasJsonValue } from "./types.ts";

/**
 * Document `extensions` namespace storing generic linked/snapshot Canvas
 * projection metadata.
 */
export const CANVAS_LINKED_VIEW_EXTENSION_KEY = "kveria.linkedView" as const;

/** Schema version for generic linked-view metadata. */
export const CANVAS_LINKED_VIEW_SCHEMA_VERSION = 1 as const;

/**
 * Hard runtime bounds applied to generic linked Canvas views and plugin
 * Canvas projections.
 */
export const CANVAS_LINKED_VIEW_LIMITS = {
  /** Maximum serialized UTF-8 bytes of binding params. */
  maxParamsBytes: 32 * 1024,
  /** Maximum JSON nesting depth of binding params. */
  maxParamsDepth: 8,
  /** Maximum total entries across binding params containers. */
  maxParamsEntries: 256,
  /** Maximum characters in one binding param string value. */
  maxParamStringChars: 4096,
  /** Maximum serialized UTF-8 bytes of one bound external source. */
  maxSourceBytes: 4 * 1024 * 1024,
  /** Maximum serialized UTF-8 bytes of a projected `.kvcanvas` document. */
  maxProjectionBytes: 16 * 1024 * 1024,
  /** Maximum advisory warnings retained from one projection. */
  maxWarnings: 64,
  /** Maximum characters in one advisory warning. */
  maxWarningChars: 512,
  /** Maximum characters in an optional binding label. */
  maxLabelChars: 128,
  /** Maximum characters in any binding path. */
  maxPathChars: 1024,
  /** Default plugin projection RPC timeout in milliseconds. */
  defaultProjectionTimeoutMs: 10_000,
  /** Hard maximum plugin projection RPC timeout in milliseconds. */
  maxProjectionTimeoutMs: 30_000,
  /** Default maximum plugin projection response payload in bytes. */
  defaultProjectionPayloadBytes: 8 * 1024 * 1024,
  /** Hard maximum plugin projection response payload in bytes. */
  maxProjectionPayloadBytes: 16 * 1024 * 1024,
} as const;

/** Linked view materialization mode (`linked` refreshes from source; `snapshot` is self-contained). */
export type CanvasLinkedViewMode = "linked" | "snapshot";

/** Generic binding between a Canvas projection and its external source/plugin. */
export interface CanvasLinkedViewBinding {
  /** Reverse-DNS plugin identifier that produced the projection. */
  readonly pluginId: string;
  /** Viewer/projection contribution identifier within the plugin. */
  readonly viewerId: string;
  /** Owning Vault `SourceRef` identifier of the external source file. */
  readonly sourceRefId: string;
  /** Safe Vault-relative POSIX path of the external source inside `sourceRefId`. */
  readonly relativePath: string;
  /** Lowercase SHA-256 hex digest of the source bytes at projection time. */
  readonly sourceSha256: string;
  /** Bounded safe JSON parameters passed to the projection method. */
  readonly params: Readonly<Record<string, CanvasJsonValue>>;
  /** Optional plugin version active when the projection was produced. */
  readonly pluginVersion?: string;
  /** Optional bounded human-readable label for the projected view. */
  readonly label?: string;
}

/** Persisted schema-v1 generic linked-view metadata. */
export interface CanvasLinkedViewMetadata {
  /** Metadata schema version. */
  readonly schemaVersion: 1;
  /** Linked or self-contained snapshot mode. */
  readonly mode: CanvasLinkedViewMode;
  /** Plugin/source/sha binding for the projection. */
  readonly binding: CanvasLinkedViewBinding;
}

/** Decoded linked-view metadata lookup result. */
export type CanvasLinkedViewDecodeResult =
  | { readonly status: "none" }
  | {
      readonly status: "valid";
      readonly metadata: CanvasLinkedViewMetadata;
    }
  | {
      readonly status: "unsupported";
      readonly schemaVersion: number;
      readonly raw: Readonly<Record<string, unknown>>;
    };

/** Explicit pure diagnostics emitted by `evaluateCanvasLinkedViewStatus`. */
export type CanvasLinkedViewDiagnosticCode =
  | "OK"
  | "SOURCE_TAMPERED"
  | "MISSING_SOURCE"
  | "PLUGIN_UNAVAILABLE"
  | "PROJECTION_UNAVAILABLE";

/** Current host facts used to evaluate linked-view freshness. */
export interface CanvasLinkedViewFacts {
  /** Whether the bound source file currently exists inside its SourceRef. */
  readonly sourceExists: boolean;
  /** Current source SHA-256 hex when known; omitted/`null` skips tamper checks. */
  readonly sourceSha256?: string | null;
  /** Whether the owning plugin contribution is active/granted for this source. */
  readonly pluginActive: boolean;
  /** Whether the plugin projection contribution is available. */
  readonly projectionAvailable: boolean;
}

/** One structured linked-view diagnostic. */
export interface CanvasLinkedViewDiagnostic {
  /** Machine-readable diagnostic classification. */
  readonly code: CanvasLinkedViewDiagnosticCode;
  /** Human-readable English diagnostic detail. */
  readonly message: string;
}

/** Result of evaluating linked-view freshness from current host facts. */
export interface CanvasLinkedViewStatus {
  /** View mode from the metadata. */
  readonly mode: CanvasLinkedViewMode;
  /** Coarse status classification for UI and lifecycle handling. */
  readonly status: "ok" | "stale" | "missing" | "unavailable" | "snapshot";
  /** Primary diagnostic code (`OK` when healthy). */
  readonly code: CanvasLinkedViewDiagnosticCode;
  /** All failing diagnostics in deterministic order. */
  readonly diagnostics: readonly CanvasLinkedViewDiagnostic[];
  /** Whether an explicit refresh action is meaningful for this mode. */
  readonly refreshable: boolean;
  /** Whether the document data is self-contained without the source/plugin. */
  readonly selfContained: boolean;
}

/** Options accepted by `validateCanvasLinkedViewMetadata`. */
export interface CanvasLinkedViewValidationOptions {
  /** Diagnostic path prefix (defaults to `extensions.kveria.linkedView`). */
  readonly path?: string;
}

/** Result of validating generic linked-view metadata. */
export interface CanvasLinkedViewValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly metadata: CanvasLinkedViewMetadata | null;
}

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const PLUGIN_ID_RE = /^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/;
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_TOKEN_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const PLUGIN_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const SAFE_PARAM_KEY_RE = /^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const ALL_CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const UNSAFE_MARKUP_PATTERNS: readonly RegExp[] = [
  /<\s*\/?\s*(?:script|iframe|object|embed|style|link|meta)\b/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*text\/html/i,
];
const LINKED_VIEW_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "mode",
  "binding",
]);
const LINKED_VIEW_BINDING_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "pluginId",
  "viewerId",
  "sourceRefId",
  "relativePath",
  "sourceSha256",
  "params",
  "pluginVersion",
  "label",
]);

/**
 * Checks whether a candidate value is a non-array plain object record.
 *
 * @param value Candidate value.
 * @returns `true` for plain records.
 */
export function isPlainLinkedViewRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasUnsafeMarkup(value: string): boolean {
  return UNSAFE_MARKUP_PATTERNS.some((pattern) => pattern.test(value));
}

function addError(errors: string[], path: string, message: string): void {
  errors.push(`${path}: ${message}`);
}

function isSafeBoundedText(value: unknown, maxChars: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxChars &&
    value.trim().length > 0 &&
    !ALL_CONTROL_CHARS_RE.test(value) &&
    !hasUnsafeMarkup(value)
  );
}

function isSafeRelativeVaultPosixPath(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  if (
    value.length === 0 ||
    value.length > CANVAS_LINKED_VIEW_LIMITS.maxPathChars
  ) {
    return false;
  }
  if (ALL_CONTROL_CHARS_RE.test(value)) {
    return false;
  }
  if (
    value.startsWith("/") ||
    value.startsWith("\\") ||
    value.startsWith("~") ||
    value.includes("\\") ||
    value.includes(":") ||
    /^[A-Za-z]:/.test(value) ||
    /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)
  ) {
    return false;
  }
  for (const segment of value.split("/")) {
    if (
      segment.length === 0 ||
      segment === "." ||
      segment === ".." ||
      segment.trim() !== segment
    ) {
      return false;
    }
  }
  return true;
}

interface ParamsValidationState {
  readonly errors: string[];
  entries: number;
  readonly active: WeakSet<object>;
}

function validateLinkedViewJsonValue(
  value: unknown,
  path: string,
  depth: number,
  state: ParamsValidationState,
  requireObjectKeys: boolean,
): CanvasJsonValue | null {
  if (depth > CANVAS_LINKED_VIEW_LIMITS.maxParamsDepth) {
    addError(
      state.errors,
      path,
      `exceeds maximum JSON nesting depth (${CANVAS_LINKED_VIEW_LIMITS.maxParamsDepth}).`,
    );
    return null;
  }
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      addError(state.errors, path, "must be a finite number.");
      return null;
    }
    return value;
  }
  if (typeof value === "string") {
    if (value.length > CANVAS_LINKED_VIEW_LIMITS.maxParamStringChars) {
      addError(
        state.errors,
        path,
        `must not exceed ${CANVAS_LINKED_VIEW_LIMITS.maxParamStringChars} characters.`,
      );
      return null;
    }
    if (CONTROL_CHARS_RE.test(value)) {
      addError(state.errors, path, "must not contain control characters.");
      return null;
    }
    if (hasUnsafeMarkup(value)) {
      addError(
        state.errors,
        path,
        "must not contain HTML/scripts or javascript: URLs.",
      );
      return null;
    }
    return value;
  }
  if (typeof value !== "object") {
    addError(state.errors, path, "must contain only JSON values.");
    return null;
  }
  if (state.active.has(value)) {
    addError(state.errors, path, "contains a cyclic object reference.");
    return null;
  }
  state.active.add(value);
  try {
    if (Array.isArray(value)) {
      state.entries += value.length;
      if (state.entries > CANVAS_LINKED_VIEW_LIMITS.maxParamsEntries) {
        addError(
          state.errors,
          path,
          `exceeds maximum ${CANVAS_LINKED_VIEW_LIMITS.maxParamsEntries} entries.`,
        );
        return null;
      }
      const out: CanvasJsonValue[] = [];
      for (let index = 0; index < value.length; index += 1) {
        const item = validateLinkedViewJsonValue(
          value[index],
          `${path}[${index}]`,
          depth + 1,
          state,
          requireObjectKeys,
        );
        if (item !== null || value[index] === null) {
          out.push(item as CanvasJsonValue);
        }
      }
      return out;
    }
    if (!isPlainLinkedViewRecord(value)) {
      addError(state.errors, path, "must be a plain JSON object.");
      return null;
    }
    const entries = Object.getOwnPropertyNames(value);
    state.entries += entries.length;
    if (state.entries > CANVAS_LINKED_VIEW_LIMITS.maxParamsEntries) {
      addError(
        state.errors,
        path,
        `exceeds maximum ${CANVAS_LINKED_VIEW_LIMITS.maxParamsEntries} entries.`,
      );
      return null;
    }
    const out: Record<string, CanvasJsonValue> = {};
    for (const key of entries) {
      if (FORBIDDEN_KEYS.has(key)) {
        addError(state.errors, path, `contains forbidden key "${key}".`);
        continue;
      }
      if (ALL_CONTROL_CHARS_RE.test(key)) {
        addError(state.errors, path, "contains a control character in a key.");
        continue;
      }
      if (requireObjectKeys && !SAFE_PARAM_KEY_RE.test(key)) {
        addError(state.errors, path, `contains unsafe parameter key "${key}".`);
        continue;
      }
      const child = validateLinkedViewJsonValue(
        value[key],
        `${path}.${key}`,
        depth + 1,
        state,
        requireObjectKeys,
      );
      if (child !== null || value[key] === null) {
        out[key] = child as CanvasJsonValue;
      }
    }
    return out;
  } finally {
    state.active.delete(value);
  }
}

function cloneUnknownLinkedViewFields(
  raw: Record<string, unknown>,
  knownKeys: ReadonlySet<string>,
  path: string,
  errors: string[],
): Record<string, CanvasJsonValue> {
  const out: Record<string, CanvasJsonValue> = {};
  const state: ParamsValidationState = {
    errors,
    entries: 0,
    active: new WeakSet<object>(),
  };
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (knownKeys.has(key)) {
      continue;
    }
    if (FORBIDDEN_KEYS.has(key)) {
      addError(errors, path, `contains forbidden key "${key}".`);
      continue;
    }
    if (ALL_CONTROL_CHARS_RE.test(key)) {
      addError(errors, path, "contains a control character in a key.");
      continue;
    }
    const cloned = validateLinkedViewJsonValue(
      raw[key],
      `${path}.${key}`,
      0,
      state,
      false,
    );
    if (cloned !== null || raw[key] === null) {
      out[key] = cloned as CanvasJsonValue;
    }
  }
  return out;
}

function validateParamsObject(
  raw: unknown,
  path: string,
  errors: string[],
): Readonly<Record<string, CanvasJsonValue>> | null {
  if (!isPlainLinkedViewRecord(raw)) {
    addError(errors, path, "must be a plain JSON object.");
    return null;
  }
  const before = errors.length;
  const state: ParamsValidationState = {
    errors,
    entries: 0,
    active: new WeakSet<object>(),
  };
  const cloned = validateLinkedViewJsonValue(raw, path, 0, state, true);
  if (errors.length > before || cloned === null) {
    return null;
  }
  if (!isPlainLinkedViewRecord(cloned)) {
    addError(errors, path, "must be a plain JSON object.");
    return null;
  }
  const serializedBytes = new TextEncoder().encode(
    JSON.stringify(cloned),
  ).length;
  if (serializedBytes > CANVAS_LINKED_VIEW_LIMITS.maxParamsBytes) {
    addError(
      errors,
      path,
      `serialized params must not exceed ${CANVAS_LINKED_VIEW_LIMITS.maxParamsBytes} bytes.`,
    );
    return null;
  }
  return cloned as Readonly<Record<string, CanvasJsonValue>>;
}

/**
 * Normalizes binding params with the same bounds enforced on persisted linked
 * view metadata. Useful for IPC and host RPC boundaries before attaching
 * metadata.
 *
 * @param raw Candidate params value.
 * @param path Diagnostic path prefix.
 * @returns Validation result with cloned params or errors.
 */
export function validateCanvasLinkedViewParams(
  raw: unknown,
  path = "binding.params",
): {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly params: Readonly<Record<string, CanvasJsonValue>> | null;
} {
  const errors: string[] = [];
  const params = validateParamsObject(raw, path, errors);
  return {
    valid: errors.length === 0 && params !== null,
    errors,
    params: errors.length === 0 ? params : null,
  };
}

/**
 * Strictly validates schema-v1 generic linked-view metadata.
 *
 * Future schema versions (`> 1`) must be handled by callers before invoking
 * this function so documents stay forward-compatible.
 *
 * @param raw Candidate metadata object.
 * @param path Optional diagnostic path prefix.
 * @param errors Optional mutable error sink.
 * @returns Normalized metadata when valid, otherwise `null`.
 */
export function validateCanvasLinkedViewMetadata(
  raw: unknown,
  path = `extensions.${CANVAS_LINKED_VIEW_EXTENSION_KEY}`,
  errors: string[] = [],
): CanvasLinkedViewMetadata | null {
  if (!isPlainLinkedViewRecord(raw)) {
    addError(errors, path, "must be a plain object.");
    return null;
  }
  const before = errors.length;
  if (raw.schemaVersion !== CANVAS_LINKED_VIEW_SCHEMA_VERSION) {
    addError(errors, `${path}.schemaVersion`, "must equal 1.");
  }
  if (raw.mode !== "linked" && raw.mode !== "snapshot") {
    addError(errors, `${path}.mode`, "must equal linked or snapshot.");
  }
  const bindingRaw = raw.binding;
  let binding: CanvasLinkedViewBinding | null = null;
  if (!isPlainLinkedViewRecord(bindingRaw)) {
    addError(errors, `${path}.binding`, "must be a plain object.");
  } else {
    const bindingPath = `${path}.binding`;
    const bindingErrorsBefore = errors.length;
    const pluginId = bindingRaw.pluginId;
    if (typeof pluginId !== "string" || !PLUGIN_ID_RE.test(pluginId)) {
      addError(
        errors,
        `${bindingPath}.pluginId`,
        "must be a safe reverse-DNS plugin identifier.",
      );
    }
    const viewerId = bindingRaw.viewerId;
    if (
      typeof viewerId !== "string" ||
      (!SAFE_TOKEN_RE.test(viewerId) && !SAFE_ID_RE.test(viewerId))
    ) {
      addError(
        errors,
        `${bindingPath}.viewerId`,
        "must be a safe viewer/projection token.",
      );
    }
    const sourceRefId = bindingRaw.sourceRefId;
    if (typeof sourceRefId !== "string" || !SAFE_ID_RE.test(sourceRefId)) {
      addError(
        errors,
        `${bindingPath}.sourceRefId`,
        "must be a safe SourceRef identifier.",
      );
    }
    if (!isSafeRelativeVaultPosixPath(bindingRaw.relativePath)) {
      addError(
        errors,
        `${bindingPath}.relativePath`,
        "must be a safe Vault-relative POSIX path.",
      );
    }
    const sha = bindingRaw.sourceSha256;
    if (typeof sha !== "string" || !SHA256_RE.test(sha)) {
      addError(
        errors,
        `${bindingPath}.sourceSha256`,
        "must be a 64-character hexadecimal SHA-256 digest.",
      );
    }
    const params = validateParamsObject(
      bindingRaw.params,
      `${bindingPath}.params`,
      errors,
    );
    let pluginVersion: string | undefined;
    if (bindingRaw.pluginVersion !== undefined) {
      if (
        typeof bindingRaw.pluginVersion !== "string" ||
        !PLUGIN_VERSION_RE.test(bindingRaw.pluginVersion)
      ) {
        addError(
          errors,
          `${bindingPath}.pluginVersion`,
          "must be a safe bounded version token.",
        );
      } else {
        pluginVersion = bindingRaw.pluginVersion;
      }
    }
    let label: string | undefined;
    if (bindingRaw.label !== undefined) {
      if (
        !isSafeBoundedText(
          bindingRaw.label,
          CANVAS_LINKED_VIEW_LIMITS.maxLabelChars,
        )
      ) {
        addError(
          errors,
          `${bindingPath}.label`,
          `must be a safe non-empty string of at most ${CANVAS_LINKED_VIEW_LIMITS.maxLabelChars} characters.`,
        );
      } else {
        label = bindingRaw.label;
      }
    }
    const unknownBindingFields = cloneUnknownLinkedViewFields(
      bindingRaw,
      LINKED_VIEW_BINDING_KNOWN_KEYS,
      bindingPath,
      errors,
    );
    if (
      errors.length === bindingErrorsBefore &&
      typeof pluginId === "string" &&
      typeof viewerId === "string" &&
      typeof sourceRefId === "string" &&
      typeof bindingRaw.relativePath === "string" &&
      typeof sha === "string" &&
      params !== null
    ) {
      binding = {
        ...unknownBindingFields,
        pluginId,
        viewerId,
        sourceRefId,
        relativePath: bindingRaw.relativePath,
        sourceSha256: sha.toLowerCase(),
        params,
        ...(pluginVersion !== undefined ? { pluginVersion } : {}),
        ...(label !== undefined ? { label } : {}),
      } as CanvasLinkedViewBinding;
    }
  }
  const unknownMetadataFields = cloneUnknownLinkedViewFields(
    raw,
    LINKED_VIEW_KNOWN_KEYS,
    path,
    errors,
  );
  if (errors.length > before || binding === null) {
    return null;
  }
  return {
    ...unknownMetadataFields,
    schemaVersion: CANVAS_LINKED_VIEW_SCHEMA_VERSION,
    mode: raw.mode as CanvasLinkedViewMode,
    binding,
  } as CanvasLinkedViewMetadata;
}

/**
 * Validates generic linked-view metadata and returns a structured result with
 * captured error diagnostics.
 *
 * @param raw Candidate metadata value.
 * @param options Optional path prefix.
 * @returns Validation result.
 */
export function validateCanvasLinkedViewMetadataResult(
  raw: unknown,
  options: CanvasLinkedViewValidationOptions = {},
): CanvasLinkedViewValidationResult {
  const errors: string[] = [];
  const metadata = validateCanvasLinkedViewMetadata(
    raw,
    options.path ?? `extensions.${CANVAS_LINKED_VIEW_EXTENSION_KEY}`,
    errors,
  );
  return {
    valid: errors.length === 0 && metadata !== null,
    errors,
    metadata: errors.length === 0 ? metadata : null,
  };
}

/**
 * Reads generic linked-view metadata from a validated `.kvcanvas` document.
 *
 * Future schema versions are returned as `"unsupported"` while the original
 * raw metadata is preserved untouched for forward compatibility.
 *
 * @param document Validated Canvas document.
 * @returns Decoded metadata status.
 */
export function decodeCanvasLinkedViewMetadata(document: {
  readonly extensions?: Readonly<Record<string, unknown>>;
}): CanvasLinkedViewDecodeResult {
  const raw = document.extensions?.[CANVAS_LINKED_VIEW_EXTENSION_KEY];
  if (!isPlainLinkedViewRecord(raw)) {
    return { status: "none" };
  }
  const version = raw.schemaVersion;
  if (typeof version === "number" && Number.isInteger(version) && version > 1) {
    return { status: "unsupported", schemaVersion: version, raw };
  }
  if (version === CANVAS_LINKED_VIEW_SCHEMA_VERSION) {
    return {
      status: "valid",
      metadata: raw as unknown as CanvasLinkedViewMetadata,
    };
  }
  return { status: "none" };
}

/**
 * Pure linked-view status evaluator given current host facts.
 *
 * Snapshot documents are self-contained and always return `status: "snapshot"`
 * with no failing diagnostics. Linked documents compare source existence and
 * SHA-256 before checking plugin/projection availability so the UI can show
 * explicit deterministic diagnostics without mutating any document/source.
 *
 * @param metadata Validated linked-view metadata.
 * @param facts Current host facts.
 * @returns Structured status and ordered diagnostics.
 */
export function evaluateCanvasLinkedViewStatus(
  metadata: CanvasLinkedViewMetadata,
  facts: CanvasLinkedViewFacts,
): CanvasLinkedViewStatus {
  if (metadata.mode === "snapshot") {
    return {
      mode: "snapshot",
      status: "snapshot",
      code: "OK",
      diagnostics: [],
      refreshable: false,
      selfContained: true,
    };
  }
  const diagnostics: CanvasLinkedViewDiagnostic[] = [];
  if (!facts.sourceExists) {
    diagnostics.push({
      code: "MISSING_SOURCE",
      message: `Bound source "${metadata.binding.relativePath}" is missing from SourceRef "${metadata.binding.sourceRefId}".`,
    });
  } else if (
    facts.sourceSha256 !== undefined &&
    facts.sourceSha256 !== null &&
    facts.sourceSha256.toLowerCase() !== metadata.binding.sourceSha256
  ) {
    diagnostics.push({
      code: "SOURCE_TAMPERED",
      message: `Bound source "${metadata.binding.relativePath}" changed since projection (expected ${metadata.binding.sourceSha256}, found ${facts.sourceSha256.toLowerCase()}).`,
    });
  }
  if (!facts.pluginActive) {
    diagnostics.push({
      code: "PLUGIN_UNAVAILABLE",
      message: `Projection plugin "${metadata.binding.pluginId}" is not active.`,
    });
  } else if (!facts.projectionAvailable) {
    diagnostics.push({
      code: "PROJECTION_UNAVAILABLE",
      message: `Projection "${metadata.binding.viewerId}" is unavailable from plugin "${metadata.binding.pluginId}".`,
    });
  }
  const primary = diagnostics[0]?.code ?? "OK";
  const status: CanvasLinkedViewStatus["status"] =
    primary === "OK"
      ? "ok"
      : primary === "MISSING_SOURCE"
        ? "missing"
        : primary === "SOURCE_TAMPERED"
          ? "stale"
          : "unavailable";
  return {
    mode: "linked",
    status,
    code: primary,
    diagnostics,
    refreshable: true,
    selfContained: false,
  };
}
