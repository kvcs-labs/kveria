import { WorkflowDocumentError, WorkflowError } from "./errors.ts";
import {
  workflowUtf8ByteLength,
  isPlainWorkflowRecord,
  sha256HexText,
} from "./json.ts";
import {
  WORKFLOW_ENGINE_VERSION,
  WORKFLOW_FORMAT,
  WORKFLOW_LIMITS,
  WORKFLOW_SCHEMA_VERSION,
} from "./limits.ts";
import type { WorkflowDocument, WorkflowValidationResult } from "./types.ts";
import {
  assertValidWorkflowDocument,
  validateWorkflowDocument,
} from "./validation.ts";

/** One deterministic schema migration step for `.kvflow` payloads. */
export interface WorkflowSchemaMigration {
  /** Stable migration identifier recorded in warnings/reports. */
  readonly id: string;
  /** Source schema version handled by this migration. */
  readonly fromVersion: number;
  /** Target schema version produced by this migration. */
  readonly toVersion: number;
  /**
   * Transforms a raw plain-object workflow payload.
   *
   * @param raw Raw payload at {@link fromVersion}.
   * @returns New payload at {@link toVersion}.
   */
  readonly migrate: (raw: Record<string, unknown>) => Record<string, unknown>;
}

/** Result of running the ordered migration chain prior to validation. */
export interface WorkflowMigrationResult {
  readonly ok: boolean;
  readonly raw: unknown;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly applied: readonly string[];
  readonly errors: readonly string[];
}

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function migrateLegacyNode(
  raw: Record<string, unknown>,
  index: number,
): Record<string, unknown> {
  const id =
    typeof raw.id === "string" && SAFE_ID_RE.test(raw.id)
      ? raw.id
      : `node-${index + 1}`;
  const type =
    typeof raw.type === "string" && raw.type.length > 0
      ? raw.type
      : "core.start";
  const typeVersion =
    typeof raw.typeVersion === "number" &&
    Number.isInteger(raw.typeVersion) &&
    raw.typeVersion >= 1
      ? raw.typeVersion
      : 1;
  const positionRaw = isPlainWorkflowRecord(raw.position) ? raw.position : {};
  const position = {
    ...positionRaw,
    x: typeof positionRaw.x === "number" ? positionRaw.x : index * 160,
    y: typeof positionRaw.y === "number" ? positionRaw.y : 0,
  };
  const config = isPlainWorkflowRecord(raw.config) ? raw.config : {};
  return {
    ...raw,
    id,
    type,
    typeVersion,
    position,
    config,
  };
}

function migrateLegacyEdge(
  raw: Record<string, unknown>,
  index: number,
): Record<string, unknown> {
  const id =
    typeof raw.id === "string" && SAFE_ID_RE.test(raw.id)
      ? raw.id
      : `edge-${index + 1}`;
  const kind =
    raw.kind === "control" || raw.kind === "approval" ? raw.kind : "data";
  return {
    ...raw,
    id,
    source: typeof raw.source === "string" ? raw.source : "",
    target: typeof raw.target === "string" ? raw.target : "",
    kind,
    sourcePort: typeof raw.sourcePort === "string" ? raw.sourcePort : "out",
    targetPort: typeof raw.targetPort === "string" ? raw.targetPort : "in",
  };
}

/**
 * Ordered built-in `.kvflow` schema migrations.
 */
export const WORKFLOW_SCHEMA_MIGRATIONS: readonly WorkflowSchemaMigration[] = [
  {
    id: "legacy-v0-to-v1",
    fromVersion: 0,
    toVersion: 1,
    migrate: (raw) => {
      if (
        raw.format === undefined &&
        raw.name === undefined &&
        raw.title === undefined &&
        raw.nodes === undefined &&
        raw.edges === undefined &&
        raw.variables === undefined &&
        raw.runPolicy === undefined
      ) {
        throw new Error(
          "legacy v0 payload is missing workflow document fields.",
        );
      }
      const rawId = raw.id;
      const id =
        typeof rawId === "string" && SAFE_ID_RE.test(rawId)
          ? rawId
          : "workflow-v0";
      const rawName = raw.name ?? raw.title;
      const name =
        typeof rawName === "string" && rawName.trim().length > 0
          ? rawName
          : "Untitled Workflow";
      const rawNodes = Array.isArray(raw.nodes)
        ? (raw.nodes as readonly unknown[])
        : [];
      const rawEdges = Array.isArray(raw.edges)
        ? (raw.edges as readonly unknown[])
        : [];
      const nodes = rawNodes.map((node, index) =>
        isPlainWorkflowRecord(node) ? migrateLegacyNode(node, index) : node,
      );
      const edges = rawEdges.map((edge, index) =>
        isPlainWorkflowRecord(edge) ? migrateLegacyEdge(edge, index) : edge,
      );
      const { title: _legacyTitle, ...rest } = raw;
      return {
        ...rest,
        format: raw.format === undefined ? WORKFLOW_FORMAT : raw.format,
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        engineVersion:
          typeof raw.engineVersion === "number"
            ? raw.engineVersion
            : WORKFLOW_ENGINE_VERSION,
        id,
        name,
        variables: Array.isArray(raw.variables) ? raw.variables : [],
        runPolicy: isPlainWorkflowRecord(raw.runPolicy) ? raw.runPolicy : {},
        nodes,
        edges,
        extensions: isPlainWorkflowRecord(raw.extensions) ? raw.extensions : {},
      };
    },
  },
];

/**
 * Applies registered schema migrations until reaching `WORKFLOW_SCHEMA_VERSION`.
 *
 * @param raw Raw parsed document payload.
 * @param migrations Ordered migration registry (defaults to built-ins).
 * @returns Migrated raw payload plus applied migration ids and errors.
 */
export function applyWorkflowMigrations(
  raw: unknown,
  migrations: readonly WorkflowSchemaMigration[] = WORKFLOW_SCHEMA_MIGRATIONS,
): WorkflowMigrationResult {
  if (!isPlainWorkflowRecord(raw)) {
    return {
      ok: false,
      raw,
      fromVersion: -1,
      toVersion: WORKFLOW_SCHEMA_VERSION,
      applied: [],
      errors: ["document: must be a plain object."],
    };
  }
  const rawVersion = raw.schemaVersion;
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
      toVersion: WORKFLOW_SCHEMA_VERSION,
      applied: [],
      errors: ["document.schemaVersion: must be an integer."],
    };
  }
  if (fromVersion > WORKFLOW_SCHEMA_VERSION) {
    return {
      ok: false,
      raw,
      fromVersion,
      toVersion: WORKFLOW_SCHEMA_VERSION,
      applied: [],
      errors: [
        `document.schemaVersion: unsupported future schema version ${fromVersion} (maximum supported ${WORKFLOW_SCHEMA_VERSION}).`,
      ],
    };
  }
  let current: Record<string, unknown> = { ...raw };
  let version = fromVersion;
  const applied: string[] = [];
  const errors: string[] = [];
  let guard = 0;
  while (version < WORKFLOW_SCHEMA_VERSION && guard < 64) {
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
    ok: errors.length === 0 && version === WORKFLOW_SCHEMA_VERSION,
    raw: current,
    fromVersion,
    toVersion: version,
    applied,
    errors,
  };
}

/**
 * Migrates a raw `.kvflow` payload and validates the resulting document.
 *
 * @param raw Raw parsed JSON payload.
 * @param migrations Optional migration registry override for tests.
 * @returns Validation result including migration metadata and warnings.
 */
export function migrateWorkflowDocument(
  raw: unknown,
  migrations: readonly WorkflowSchemaMigration[] = WORKFLOW_SCHEMA_MIGRATIONS,
): WorkflowValidationResult {
  const migration = applyWorkflowMigrations(raw, migrations);
  if (!migration.ok) {
    return {
      valid: false,
      errors: migration.errors,
      issues: migration.errors.map((message) => ({
        path: "document.schemaVersion",
        code: "UNSUPPORTED_SCHEMA_VERSION" as const,
        message,
      })),
      document: null,
      migrated: migration.applied.length > 0,
      warnings: migration.applied.map((id) => `applied migration: ${id}`),
    };
  }
  return validateWorkflowDocument(migration.raw, {
    migrated: migration.applied.length > 0,
    warnings: migration.applied.map((id) => `applied migration: ${id}`),
  });
}

/**
 * Parses and validates a serialized `.kvflow` JSON string with byte limits.
 *
 * @param serialized Raw JSON text read from disk or IPC.
 * @returns Validation result with normalized deterministic document.
 */
export function parseWorkflowDocument(
  serialized: string,
): WorkflowValidationResult {
  if (typeof serialized !== "string") {
    return {
      valid: false,
      errors: ["document: serialized input must be a string."],
      issues: [
        {
          path: "document",
          code: "INVALID_JSON",
          message: "serialized input must be a string.",
        },
      ],
      document: null,
      migrated: false,
      warnings: [],
    };
  }
  const bytes = workflowUtf8ByteLength(serialized);
  if (bytes > WORKFLOW_LIMITS.maxFileBytes) {
    const message = `document: file exceeds ${WORKFLOW_LIMITS.maxFileBytes}-byte limit (${bytes} bytes).`;
    return {
      valid: false,
      errors: [message],
      issues: [{ path: "document", code: "FILE_TOO_LARGE", message }],
      document: null,
      migrated: false,
      warnings: [],
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized) as unknown;
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "invalid JSON payload";
    const fullMessage = `document: invalid JSON (${message}).`;
    return {
      valid: false,
      errors: [fullMessage],
      issues: [
        { path: "document", code: "INVALID_JSON", message: fullMessage },
      ],
      document: null,
      migrated: false,
      warnings: [],
    };
  }
  return migrateWorkflowDocument(parsed);
}

/**
 * Parses a serialized `.kvflow` string or throws a structured error.
 *
 * @param serialized Raw serialized JSON text.
 * @returns Valid normalized workflow document.
 * @throws {WorkflowDocumentError} On parse/migration/validation failure.
 */
export function parseWorkflowDocumentOrThrow(
  serialized: string,
): WorkflowDocument {
  const result = parseWorkflowDocument(serialized);
  if (!result.valid || result.document === null) {
    const firstIssue = result.issues[0];
    throw new WorkflowDocumentError(
      firstIssue?.code ?? "INVALID_DOCUMENT",
      `Invalid .kvflow document: ${result.errors[0] ?? "validation failed"}`,
      result.errors,
    );
  }
  return result.document;
}

/**
 * Serializes a workflow document deterministically with pretty JSON and a
 * trailing newline after strictly validating it.
 *
 * Complexity: Time `O(B)` in serialized byte size `B`, Space `O(B)`.
 *
 * @param document Workflow document to validate and serialize.
 * @returns Deterministic UTF-8 JSON text.
 * @throws {WorkflowDocumentError} On validation or file-size limit failure.
 */
export function serializeWorkflowDocument(document: WorkflowDocument): string {
  const validated = assertValidWorkflowDocument(document);
  const serialized = `${JSON.stringify(validated, null, 2)}\n`;
  if (workflowUtf8ByteLength(serialized) > WORKFLOW_LIMITS.maxFileBytes) {
    throw new WorkflowDocumentError(
      "FILE_TOO_LARGE",
      `Serialized workflow exceeds ${WORKFLOW_LIMITS.maxFileBytes} bytes.`,
    );
  }
  return serialized;
}

/**
 * Computes the canonical SHA-256 document digest used to bind checkpoints and
 * run records to a deterministic serialized workflow.
 *
 * @param document Workflow document.
 * @returns Lowercase 64-character SHA-256 digest.
 * @throws {WorkflowError} On validation or crypto failure.
 */
export async function computeWorkflowDocumentSha256(
  document: WorkflowDocument,
): Promise<string> {
  try {
    const serialized = serializeWorkflowDocument(document);
    return await sha256HexText(serialized);
  } catch (error: unknown) {
    if (error instanceof WorkflowError) {
      throw error;
    }
    throw new WorkflowError(
      "INTERNAL_ERROR",
      error instanceof Error
        ? error.message
        : "Failed to hash workflow document.",
      [],
      { cause: error },
    );
  }
}
