import {
  CANVAS_DEFAULT_LAYER_IDS,
  CANVAS_FORMAT,
  CANVAS_LIMITS,
  CANVAS_SCHEMA_VERSION,
} from "./limits.ts";
import type { CanvasDocument, CanvasValidationResult } from "./types.ts";
import {
  CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY,
  isPlainGraphViewRecord,
  migrateCanvasSavedGraphViewMetadata,
} from "./graph-view.ts";
import { CanvasDocumentError } from "./types.ts";
import {
  assertValidCanvasDocument,
  canvasUtf8ByteLength,
  createDefaultCanvasLayers,
  isValidCanvasId,
  validateCanvasDocument,
} from "./validation.ts";

/** One deterministic schema migration step for `.kvcanvas` payloads. */
export interface CanvasSchemaMigration {
  /** Stable migration identifier recorded in warnings/reports. */
  readonly id: string;
  /** Source schema version handled by this migration. */
  readonly fromVersion: number;
  /** Target schema version produced by this migration. */
  readonly toVersion: number;
  /**
   * Transforms a raw plain-object document payload.
   *
   * @param raw Raw payload at {@link fromVersion}.
   * @returns New payload at {@link toVersion}.
   */
  readonly migrate: (raw: Record<string, unknown>) => Record<string, unknown>;
}

/** Built-in ordered migration chain for `.kvcanvas` documents. */
export const CANVAS_SCHEMA_MIGRATIONS: readonly CanvasSchemaMigration[] = [
  {
    id: "legacy-v0-to-v1",
    fromVersion: 0,
    toVersion: 1,
    migrate: (raw) => {
      const id =
        typeof raw.id === "string" && isValidCanvasId(raw.id)
          ? raw.id
          : `canvas-${Date.now().toString(36)}`;
      const now = new Date().toISOString();
      return {
        ...raw,
        format: CANVAS_FORMAT,
        schemaVersion: 1,
        id,
        nodes: Array.isArray(raw.nodes) ? raw.nodes : [],
        edges: Array.isArray(raw.edges) ? raw.edges : [],
        layers: Array.isArray(raw.layers)
          ? raw.layers
          : [...createDefaultCanvasLayers()],
        resources: Array.isArray(raw.resources) ? raw.resources : [],
        strokes: Array.isArray(raw.strokes) ? raw.strokes : [],
        extensions:
          typeof raw.extensions === "object" &&
          raw.extensions !== null &&
          !Array.isArray(raw.extensions)
            ? raw.extensions
            : {},
        ...(Array.isArray(raw.layers) ? {} : { __migratedAt: now }),
        ...(Array.isArray(raw.layers)
          ? {}
          : { __migrationNote: "legacy-v0-to-v1" }),
      };
    },
  },
  {
    id: "v1-to-v2-motion-timeline",
    fromVersion: 1,
    toVersion: 2,
    migrate: (raw) => ({
      ...raw,
      schemaVersion: 2,
    }),
  },
];

/** Result of running the migration chain prior to validation. */
export interface CanvasMigrationResult {
  readonly ok: boolean;
  readonly raw: unknown;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly applied: readonly string[];
  readonly errors: readonly string[];
}

/**
 * Applies registered schema migrations until reaching {@link CANVAS_SCHEMA_VERSION}.
 *
 * @param raw Raw document payload.
 * @param migrations Ordered migration registry (defaults to built-ins).
 * @returns Migrated raw payload plus applied migration ids/errors.
 */
export function applyCanvasMigrations(
  raw: unknown,
  migrations: readonly CanvasSchemaMigration[] = CANVAS_SCHEMA_MIGRATIONS,
): CanvasMigrationResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      raw,
      fromVersion: -1,
      toVersion: CANVAS_SCHEMA_VERSION,
      applied: [],
      errors: ["document: must be a plain object."],
    };
  }
  const record = raw as Record<string, unknown>;
  const rawVersion = record.schemaVersion;
  const fromVersion =
    rawVersion === undefined
      ? 0
      : typeof rawVersion === "number" && Number.isInteger(rawVersion)
        ? rawVersion
        : -1;
  if (fromVersion < 0) {
    return {
      ok: false,
      raw,
      fromVersion,
      toVersion: CANVAS_SCHEMA_VERSION,
      applied: [],
      errors: ["document.schemaVersion: must be an integer."],
    };
  }
  if (fromVersion > CANVAS_SCHEMA_VERSION) {
    return {
      ok: false,
      raw,
      fromVersion,
      toVersion: CANVAS_SCHEMA_VERSION,
      applied: [],
      errors: [
        `document.schemaVersion: unsupported future schema version ${fromVersion} (maximum supported ${CANVAS_SCHEMA_VERSION}).`,
      ],
    };
  }
  let current: Record<string, unknown> = { ...record };
  let version = fromVersion;
  const applied: string[] = [];
  const errors: string[] = [];
  let guard = 0;
  while (version < CANVAS_SCHEMA_VERSION && guard < 64) {
    guard += 1;
    const step = migrations.find(
      (migration) =>
        migration.fromVersion === version &&
        migration.toVersion > migration.fromVersion,
    );
    if (step === undefined) {
      errors.push(
        `document.schemaVersion: no migration registered from version ${version}.`,
      );
      break;
    }
    try {
      current = step.migrate(current);
      version = step.toVersion;
      applied.push(step.id);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`migration "${step.id}" failed: ${message}`);
      break;
    }
  }
  return {
    ok: errors.length === 0 && version === CANVAS_SCHEMA_VERSION,
    raw: current,
    fromVersion,
    toVersion: version,
    applied,
    errors,
  };
}

/**
 * Migrates a raw `.kvcanvas` payload and runs strict validation.
 *
 * @param raw Raw parsed JSON payload.
 * @param migrations Optional migration registry override for tests.
 * @returns Complete validation result including migration metadata.
 */
export function migrateCanvasDocument(
  raw: unknown,
  migrations: readonly CanvasSchemaMigration[] = CANVAS_SCHEMA_MIGRATIONS,
): CanvasValidationResult {
  const migration = applyCanvasMigrations(raw, migrations);
  if (!migration.ok) {
    return {
      valid: false,
      errors: migration.errors,
      document: null,
      migrated: migration.applied.length > 0,
      warnings: migration.applied,
    };
  }
  let migratedRaw = migration.raw;
  const applied = [...migration.applied];
  const extensionMigrationErrors: string[] = [];
  if (isPlainGraphViewRecord(migratedRaw)) {
    const extensions = migratedRaw.extensions;
    if (isPlainGraphViewRecord(extensions)) {
      const savedViewRaw = extensions[CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY];
      if (savedViewRaw !== undefined) {
        const savedViewMigration =
          migrateCanvasSavedGraphViewMetadata(savedViewRaw);
        if (!savedViewMigration.ok) {
          extensionMigrationErrors.push(...savedViewMigration.errors);
        } else if (savedViewMigration.applied.length > 0) {
          applied.push(...savedViewMigration.applied);
          migratedRaw = {
            ...migratedRaw,
            extensions: {
              ...extensions,
              [CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY]: savedViewMigration.raw,
            },
          };
        }
      }
    }
  }
  if (extensionMigrationErrors.length > 0) {
    return {
      valid: false,
      errors: extensionMigrationErrors,
      document: null,
      migrated: applied.length > 0,
      warnings: applied.map((id) => `applied migration: ${id}`),
    };
  }
  return validateCanvasDocument(migratedRaw, {
    migrated: applied.length > 0,
    warnings: applied.map((id) => `applied migration: ${id}`),
  });
}

/**
 * Parses and validates a serialized `.kvcanvas` JSON string with byte limits.
 *
 * @param serialized Raw JSON text read from disk.
 * @returns Validation result with normalized deterministic document.
 */
export function parseCanvasDocument(
  serialized: string,
): CanvasValidationResult {
  if (typeof serialized !== "string") {
    return {
      valid: false,
      errors: ["document: serialized input must be a string."],
      document: null,
      migrated: false,
      warnings: [],
    };
  }
  const bytes = canvasUtf8ByteLength(serialized);
  if (bytes > CANVAS_LIMITS.maxFileBytes) {
    return {
      valid: false,
      errors: [
        `document: file exceeds ${CANVAS_LIMITS.maxFileBytes}-byte limit (${bytes} bytes).`,
      ],
      document: null,
      migrated: false,
      warnings: [],
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized) as unknown;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      valid: false,
      errors: [`document: invalid JSON (${message}).`],
      document: null,
      migrated: false,
      warnings: [],
    };
  }
  return migrateCanvasDocument(parsed);
}

/** Parses a serialized `.kvcanvas` string or throws {@link CanvasDocumentError}. */
export function parseCanvasDocumentOrThrow(serialized: string): CanvasDocument {
  const result = parseCanvasDocument(serialized);
  if (!result.valid || result.document === null) {
    throw new CanvasDocumentError(
      "INVALID_DOCUMENT",
      `Invalid .kvcanvas document: ${result.errors[0] ?? "validation failed"}`,
      result.errors,
    );
  }
  return result.document;
}

/**
 * Serializes a Canvas document deterministically as pretty-printed JSON.
 *
 * Runtime-only state (viewport, active tool, drag state, selection) is never
 * part of the document model and is therefore never persisted.
 *
 * @param document Canvas document to validate and serialize.
 * @returns Deterministic UTF-8 JSON text with trailing newline.
 */
export function serializeCanvasDocument(document: CanvasDocument): string {
  const validated = assertValidCanvasDocument(document);
  const serialized = `${JSON.stringify(validated, null, 2)}\n`;
  if (canvasUtf8ByteLength(serialized) > CANVAS_LIMITS.maxFileBytes) {
    throw new CanvasDocumentError(
      "FILE_TOO_LARGE",
      `Serialized canvas exceeds ${CANVAS_LIMITS.maxFileBytes} bytes.`,
    );
  }
  return serialized;
}

void CANVAS_DEFAULT_LAYER_IDS;
