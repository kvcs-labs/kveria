/** Canonical `.kvflow` workflow document format identifier. */
export const WORKFLOW_FORMAT = "kveria.workflow" as const;

/** Current `.kvflow` document schema version. */
export const WORKFLOW_SCHEMA_VERSION = 1 as const;

/** Current headless workflow runtime engine contract version. */
export const WORKFLOW_ENGINE_VERSION = 1 as const;

/** MIME type associated with `.kvflow` workflow files. */
export const KVFLOW_MIME_TYPE = "application/vnd.kveria.workflow+json" as const;

/** Canonical file extension for Kveria workflow documents. */
export const KVFLOW_EXTENSION = ".kvflow" as const;

/** Vault-scoped relative reference prefix used for large node output artifacts. */
export const WORKFLOW_ARTIFACT_REF_PREFIX = "workflow-artifacts" as const;

/** Hard runtime bounds applied to `.kvflow` documents and execution data. */
export const WORKFLOW_LIMITS = {
  /** Maximum serialized `.kvflow` file size in UTF-8 bytes (4 MiB). */
  maxFileBytes: 4 * 1024 * 1024,
  /** Maximum node count per graph. */
  maxNodes: 512,
  /** Maximum edge count per graph. */
  maxEdges: 2048,
  /** Maximum cumulative node count across all nested graphs. */
  maxNestedNodes: 2048,
  /** Maximum nested loop/subflow graph depth. */
  maxSubflowDepth: 8,
  /** Maximum variable declaration count per document. */
  maxVariables: 128,
  /** Maximum entries accepted in variable enum validation lists. */
  maxVariableEnumValues: 128,
  /** Maximum identifier length. */
  maxIdLength: 128,
  /** Maximum workflow name length. */
  maxNameChars: 256,
  /** Maximum workflow description length. */
  maxDescriptionChars: 4096,
  /** Maximum node or edge label length. */
  maxLabelChars: 512,
  /** Maximum generic string value length in config/extension JSON. */
  maxStringChars: 65536,
  /** Maximum entries in arbitrary config/extension objects/arrays. */
  maxConfigEntries: 2048,
  /** Maximum JSON nesting depth in config/extension values. */
  maxJsonDepth: 32,
  /** Maximum absolute node coordinate in world units. */
  maxCoordinate: 100_000_000,
  /** Maximum node timeout in milliseconds (24 hours). */
  maxNodeTimeoutMs: 24 * 60 * 60 * 1000,
  /** Maximum run wall-clock duration in milliseconds (7 days). */
  maxRunDurationMs: 7 * 24 * 60 * 60 * 1000,
  /** Maximum run cost budget in USD. */
  maxCostUsd: 1_000_000,
  /** Maximum run token budget. */
  maxTokens: 1_000_000_000,
  /** Maximum concurrent node executions per run. */
  maxParallelNodes: 64,
  /** Maximum attempts per node including the initial execution. */
  maxAttempts: 20,
  /** Maximum retry backoff delay in milliseconds. */
  maxRetryBackoffMs: 600_000,
  /** Maximum retry backoff multiplier. */
  maxRetryBackoffMultiplier: 10,
  /** Maximum wait node delay in milliseconds. */
  maxDelayMs: 300_000,
  /** Maximum loop/map/foreach iterations per node invocation. */
  maxLoopIterations: 1000,
  /** Maximum parallel fan-out branches per node invocation. */
  maxFanoutBranches: 64,
  /** Maximum inline output bytes before content-addressed artifact storage. */
  maxInlineOutputBytes: 64 * 1024,
  /** Maximum single artifact payload size in bytes (16 MiB). */
  maxArtifactBytes: 16 * 1024 * 1024,
  /** Maximum serialized checkpoint size in bytes (8 MiB). */
  maxCheckpointBytes: 8 * 1024 * 1024,
  /** Maximum persisted trace output preview bytes. */
  maxTraceOutputBytes: 64 * 1024,
  /** Maximum retained run history entries. */
  maxStoredRuns: 200,
  /** Maximum retained logs per run. */
  maxStoredLogsPerRun: 5000,
  /** Maximum retained node traces per run. */
  maxStoredTracesPerRun: 10_000,
  /** Maximum free-form log message characters. */
  maxLogMessageChars: 4096,
  /** Maximum serialized log data payload bytes. */
  maxLogDataBytes: 8192,
  /** Maximum event output preview characters. */
  maxEventPreviewChars: 1024,
  /** Maximum persisted cache entries. */
  maxCacheEntries: 5000,
  /** Maximum serialized cache output payload bytes. */
  maxCacheEntryBytes: 2 * 1024 * 1024,
  /** Maximum cache TTL in milliseconds (30 days). */
  maxCacheTtlMs: 30 * 24 * 60 * 60 * 1000,
  /** Maximum aggregate stored artifact bytes before retention pruning. */
  maxArtifactTotalBytes: 256 * 1024 * 1024,
  /** Maximum artifact age before unreferenced retention pruning. */
  maxArtifactAgeMs: 30 * 24 * 60 * 60 * 1000,
  /** Maximum retained run history age. */
  maxHistoryAgeMs: 90 * 24 * 60 * 60 * 1000,
} as const;
