import type { CanvasDocument } from "./types.ts";

/**
 * Document `extensions` namespace storing explicit saved Vault Graph view
 * metadata inside a validated `.kvcanvas` file.
 */
export const CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY =
  "kveria.vaultGraph" as const;

/** Node/edge/cluster extension key used by linked materialization status markers. */
export const CANVAS_VAULT_GRAPH_STATUS_EXTENSION_KEY =
  "kveria.vaultGraphEdge" as const;

/** Schema version for saved Vault Graph view metadata. */
export const CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION = 1 as const;

/** Materialization mode for a saved Vault Graph `.kvcanvas` view. */
export type CanvasSavedGraphViewMode = "snapshot" | "linked";

/** Layer visibility binding persisted for linked or snapshot graph views. */
export type CanvasSavedGraphViewLayerMode = "l0_only" | "l1_only" | "l0_l1";

/** Fork/scope mode preserved by saved graph views. */
export type CanvasSavedGraphViewScopeMode = "global" | "local";

/** Query/focus/layer/as-of binding persisted for a saved graph view. */
export interface CanvasSavedGraphViewQuery {
  /** Layer visibility mode active when saved. */
  readonly layerMode: CanvasSavedGraphViewLayerMode;
  /** Optional focused graph entity identifier. */
  readonly focusNodeId: string | null;
  /** Local focus hop depth. */
  readonly depth: number;
  /** Whether invalidated history edges were shown. */
  readonly includeInvalidated: boolean;
  /** Optional KVCS as-of commit sequence. */
  readonly asOfCommitSeq?: number;
  /** Optional KVCS as-of ISO date or timestamp. */
  readonly asOfTimestamp?: string;
  /** Optional KVCS reveal horizon. */
  readonly horizon?: number | null;
  /** Whether disconnected nodes were visible. */
  readonly showOrphans?: boolean;
  /** Whether `#tag` entities were visible. */
  readonly showTags?: boolean;
  /** Search filter text applied in the graph toolbar. */
  readonly filterText?: string;
  /** Global or local focus scope. */
  readonly scopeMode?: CanvasSavedGraphViewScopeMode;
}

/** Saved world-space position and pin state for one saved graph node. */
export interface CanvasSavedGraphViewPosition {
  /** World X coordinate. */
  readonly x: number;
  /** World Y coordinate. */
  readonly y: number;
  /** Whether the node position was explicitly pinned. */
  readonly pinned: boolean;
}

/** Layout binding persisted alongside a saved graph view. */
export interface CanvasSavedGraphViewLayout {
  /** Deterministic layout engine identifier. */
  readonly engine: string;
  /** Deterministic physics seed used for newly added nodes. */
  readonly seed: number;
  /** Per-node saved world positions keyed by graph entity/cluster id. */
  readonly positions: Readonly<Record<string, CanvasSavedGraphViewPosition>>;
}

/** Per-saved-view visual/label override (never global theme/style config). */
export interface CanvasSavedGraphViewOverride {
  /** Optional per-view accent tint token or safe color. */
  readonly tint?: string;
  /** Optional per-view display label override. */
  readonly label?: string;
  /** Optional per-view annotation note. */
  readonly note?: string;
}

/** Reference category tracked for stale/missing materialization diagnostics. */
export type CanvasSavedGraphViewReferenceKind =
  "document" | "entity" | "evidence" | "edge" | "cluster";

/** Saved reference expectation used to detect deleted/stale Vault items. */
export interface CanvasSavedGraphViewReference {
  /** Reference category. */
  readonly kind: CanvasSavedGraphViewReferenceKind;
  /** Stable graph entity/edge/cluster identifier at save time. */
  readonly id: string;
  /** Human-readable label at save time. */
  readonly label?: string;
  /** Optional graph layer (`L0` or `L1`). */
  readonly layer?: "L0" | "L1";
  /** Optional semantic entity type. */
  readonly entityType?: string | null;
  /** Optional Vault-relative canonical path at save time. */
  readonly canonicalPath?: string | null;
  /** Optional source ref identifier. */
  readonly sourceRefId?: string | null;
  /** Optional Vault document identifier. */
  readonly docId?: string | null;
  /** Optional evidence card identifier. */
  readonly evidenceCardId?: string | null;
  /** Optional edge source graph entity identifier. */
  readonly sourceId?: string;
  /** Optional edge target graph entity identifier. */
  readonly targetId?: string;
  /** Optional edge predicate. */
  readonly predicate?: string;
  /** Optional evidence quote SHA-256 digest at save time. */
  readonly quoteSha256?: string | null;
  /** Optional KVCS commit identifier at save time. */
  readonly commitId?: string | null;
  /** Optional cluster member graph entity identifiers at save time. */
  readonly memberNodeIds?: readonly string[];
}

/** Complete saved Vault Graph view metadata persisted in `.kvcanvas` extensions. */
export interface CanvasSavedGraphViewMetadata {
  /** Saved-view metadata schema version. */
  readonly schemaVersion: 1;
  /** Snapshot copy or linked live-materialized view mode. */
  readonly mode: CanvasSavedGraphViewMode;
  /** Validated query/focus/layer/as-of binding. */
  readonly binding: CanvasSavedGraphViewQuery;
  /** Saved layout positions and layout engine/seed binding. */
  readonly layout: CanvasSavedGraphViewLayout;
  /** Optional per-saved-view overrides. */
  readonly overrides?: Readonly<Record<string, CanvasSavedGraphViewOverride>>;
  /** Saved reference expectations for linked stale/missing diagnostics. */
  readonly references?: readonly CanvasSavedGraphViewReference[];
  /** Optional Vault identifier the view was created in. */
  readonly sourceVaultId?: string | null;
  /** ISO-8601 timestamp when the saved view metadata was created. */
  readonly createdAt: string;
  /** ISO-8601 timestamp when the linked view was last materialized. */
  readonly materializedAt?: string;
  /** Generator identifier (for forward-compatible diagnostics). */
  readonly generator?: string;
}

/** Decoded saved graph view metadata lookup result. */
export type CanvasSavedGraphViewDecodeResult =
  | { readonly status: "none" }
  | {
      readonly status: "valid";
      readonly metadata: CanvasSavedGraphViewMetadata;
    }
  | {
      readonly status: "unsupported";
      readonly schemaVersion: number;
      readonly raw: Readonly<Record<string, unknown>>;
    };

/**
 * Checks whether a candidate value is a non-array plain object record.
 *
 * @param value Candidate value.
 * @returns `true` for plain records.
 */
export function isPlainGraphViewRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads saved Vault Graph view metadata from a validated `.kvcanvas` document.
 *
 * Future saved-view schema versions are returned as `"unsupported"` while the
 * original raw metadata is preserved untouched for forward compatibility.
 *
 * @param document Validated Canvas document.
 * @returns Decoded metadata status.
 */
export function decodeCanvasSavedGraphViewMetadata(
  document: Pick<CanvasDocument, "extensions">,
): CanvasSavedGraphViewDecodeResult {
  const raw = document.extensions?.[CANVAS_VAULT_GRAPH_VIEW_EXTENSION_KEY];
  if (!isPlainGraphViewRecord(raw)) {
    return { status: "none" };
  }
  const version = raw.schemaVersion;
  if (typeof version === "number" && Number.isInteger(version) && version > 1) {
    return { status: "unsupported", schemaVersion: version, raw };
  }
  if (version === 1) {
    return {
      status: "valid",
      metadata: raw as unknown as CanvasSavedGraphViewMetadata,
    };
  }
  return { status: "none" };
}

/** Result of migrating saved Vault Graph view metadata. */
export interface CanvasSavedGraphViewMigrationResult {
  /** Whether migration produced a supported payload. */
  readonly ok: boolean;
  /** Migrated raw payload. */
  readonly raw: Record<string, unknown>;
  /** Source saved-view schema version. */
  readonly fromVersion: number;
  /** Resulting saved-view schema version. */
  readonly toVersion: number;
  /** Applied migration identifiers. */
  readonly applied: readonly string[];
  /** Migration diagnostics. */
  readonly errors: readonly string[];
}

/**
 * Migrates legacy (unversioned/v0) saved Vault Graph view metadata to schema v1.
 *
 * Unknown fields are preserved. Future versions are returned unchanged so the
 * document validator can keep them forward-compatible.
 *
 * @param raw Raw saved-view metadata object.
 * @returns Migrated metadata result.
 */
export function migrateCanvasSavedGraphViewMetadata(
  raw: unknown,
): CanvasSavedGraphViewMigrationResult {
  if (!isPlainGraphViewRecord(raw)) {
    return {
      ok: false,
      raw: {},
      fromVersion: -1,
      toVersion: CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION,
      applied: [],
      errors: ["extensions.kveria.vaultGraph: must be a plain object."],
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
      toVersion: CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION,
      applied: [],
      errors: [
        "extensions.kveria.vaultGraph.schemaVersion: must be an integer.",
      ],
    };
  }
  if (fromVersion > CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION) {
    return {
      ok: true,
      raw,
      fromVersion,
      toVersion: fromVersion,
      applied: [],
      errors: [],
    };
  }
  if (fromVersion === CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION) {
    return {
      ok: true,
      raw,
      fromVersion,
      toVersion: fromVersion,
      applied: [],
      errors: [],
    };
  }
  const legacyQuery = isPlainGraphViewRecord(raw.query) ? raw.query : {};
  const bindingRaw = isPlainGraphViewRecord(raw.binding)
    ? raw.binding
    : legacyQuery;
  const legacyLayout = isPlainGraphViewRecord(raw.layout) ? raw.layout : {};
  const mode =
    raw.mode === "linked" || raw.mode === "snapshot" ? raw.mode : "snapshot";
  const migrated: Record<string, unknown> = {
    ...raw,
    schemaVersion: CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION,
    mode,
    binding: {
      layerMode: bindingRaw.layerMode ?? raw.layerMode ?? "l0_l1",
      focusNodeId: bindingRaw.focusNodeId ?? raw.focusNodeId ?? null,
      depth: bindingRaw.depth ?? raw.depth ?? 2,
      includeInvalidated:
        bindingRaw.includeInvalidated ?? raw.includeInvalidated ?? false,
      ...(bindingRaw.asOfCommitSeq !== undefined
        ? { asOfCommitSeq: bindingRaw.asOfCommitSeq }
        : {}),
      ...(bindingRaw.asOfTimestamp !== undefined
        ? { asOfTimestamp: bindingRaw.asOfTimestamp }
        : {}),
      ...(bindingRaw.horizon !== undefined
        ? { horizon: bindingRaw.horizon }
        : {}),
      ...(bindingRaw.showOrphans !== undefined
        ? { showOrphans: bindingRaw.showOrphans }
        : {}),
      ...(bindingRaw.showTags !== undefined
        ? { showTags: bindingRaw.showTags }
        : {}),
      ...(bindingRaw.filterText !== undefined
        ? { filterText: bindingRaw.filterText }
        : {}),
      ...(bindingRaw.scopeMode !== undefined
        ? { scopeMode: bindingRaw.scopeMode }
        : {}),
    },
    layout: {
      engine:
        typeof legacyLayout.engine === "string"
          ? legacyLayout.engine
          : "vectojs-force2d",
      seed: typeof legacyLayout.seed === "number" ? legacyLayout.seed : 1,
      positions: isPlainGraphViewRecord(legacyLayout.positions)
        ? legacyLayout.positions
        : {},
    },
    createdAt:
      typeof raw.createdAt === "string"
        ? raw.createdAt
        : new Date(0).toISOString(),
  };
  delete migrated.query;
  delete migrated.layerMode;
  delete migrated.focusNodeId;
  delete migrated.depth;
  delete migrated.includeInvalidated;
  return {
    ok: true,
    raw: migrated,
    fromVersion,
    toVersion: CANVAS_VAULT_GRAPH_VIEW_SCHEMA_VERSION,
    applied: ["saved-graph-view-v0-to-v1"],
    errors: [],
  };
}
