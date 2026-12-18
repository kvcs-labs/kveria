import { createVaultBlobStore } from "@kveria/storage";
import { WorkflowError } from "../errors.ts";
import { WORKFLOW_ARTIFACT_REF_PREFIX, WORKFLOW_LIMITS } from "../limits.ts";
import type {
  WorkflowArtifactEntry,
  WorkflowArtifactPutOptions,
  WorkflowArtifactReadOptions,
  WorkflowArtifactRecord,
  WorkflowArtifactStoreLike,
} from "../types.ts";

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const MIME_TYPE_RE =
  /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,127}$/;
const MAX_MIME_LENGTH = 192;

/** Options accepted by {@link createWorkflowArtifactStore}. */
export interface WorkflowArtifactStoreOptions {
  /** Artifact root directory (typically `$KVERIA_STATE_PATH/workflows/artifacts`). */
  readonly rootDir: string;
  /** Maximum per-artifact byte size (defaults to `WORKFLOW_LIMITS.maxArtifactBytes`). */
  readonly maxArtifactBytes?: number;
  /** Optional clock provider for deterministic pruning tests. */
  readonly nowMs?: () => number;
}

/** Result returned by {@link WorkflowArtifactStore.prune}. */
export interface WorkflowArtifactPruneReport {
  readonly scannedCount: number;
  readonly referencedCount: number;
  readonly deletedCount: number;
  readonly deletedBytes: number;
  readonly deletedSha256: readonly string[];
  readonly retainedBytes: number;
  readonly quotaSatisfied: boolean;
}

/** Options accepted by {@link WorkflowArtifactStore.prune}. */
export interface WorkflowArtifactPruneOptions {
  /** Hashes referenced by retained run traces/checkpoints (never deleted). */
  readonly referencedHashes?: ReadonlySet<string>;
  /** Maximum total retained artifact bytes after deleting unreferenced blobs. */
  readonly maxTotalBytes?: number;
  /** Maximum age in milliseconds before unreferenced blobs become eligible. */
  readonly maxAgeMs?: number;
  /** Clock override in epoch milliseconds. */
  readonly nowMs?: number;
}

/** Content-addressed workflow artifact store with ref validation and bounded GC. */
export interface WorkflowArtifactStore extends WorkflowArtifactStoreLike {
  readonly rootDir: string;
  readonly maxArtifactBytes: number;
  /** Resolves and validates a `workflow-artifacts/<prefix>/<sha256>` ref to a confined disk path. */
  resolveRef(ref: string): string;
  /** Stores raw bytes and returns content-addressed metadata. */
  put(
    data: Uint8Array | string,
    options?: WorkflowArtifactPutOptions,
  ): Promise<WorkflowArtifactRecord>;
  /** Returns metadata for a stored digest. */
  stat(sha256: string): Promise<WorkflowArtifactEntry | undefined>;
  /** Reads bounded bytes by digest with SHA-256 verification. */
  get(
    sha256: string,
    options?: WorkflowArtifactReadOptions,
  ): Promise<Uint8Array>;
  /** Reads UTF-8 text by digest with optional bound and hash verification. */
  getText(
    sha256: string,
    options?: WorkflowArtifactReadOptions,
  ): Promise<string>;
  /** Reads UTF-8 text by validated ref. */
  getTextByRef(
    ref: string,
    options?: WorkflowArtifactReadOptions,
  ): Promise<string>;
  /** Deletes a blob by digest. */
  delete(sha256: string): Promise<boolean>;
  /** Lists stored artifacts in deterministic digest order. */
  list(): Promise<readonly WorkflowArtifactEntry[]>;
  /** Deletes aged/unreferenced blobs and enforces a total byte quota where safe. */
  prune(
    options?: WorkflowArtifactPruneOptions,
  ): Promise<WorkflowArtifactPruneReport>;
}

function normalizeSha256(sha256: string): string {
  if (typeof sha256 !== "string" || !SHA256_HEX_RE.test(sha256.toLowerCase())) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      `Invalid artifact SHA-256 digest: "${String(sha256)}".`,
    );
  }
  return sha256.toLowerCase();
}

function refForSha256(sha256: string): string {
  return `${WORKFLOW_ARTIFACT_REF_PREFIX}/${sha256.slice(0, 2)}/${sha256}`;
}

function normalizeMimeType(raw: string | undefined): string {
  if (raw === undefined) {
    return "application/octet-stream";
  }
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    raw.length > MAX_MIME_LENGTH ||
    !MIME_TYPE_RE.test(raw)
  ) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      "Artifact mimeType must be a safe MIME type token.",
    );
  }
  return raw;
}

/**
 * Creates a content-addressed workflow artifact store backed by sharded atomic
 * blobs under `rootDir`, enforcing per-artifact byte caps, SHA-256 verification,
 * validated Vault-style relative refs, and bounded retention pruning.
 *
 * @param options Root directory, size cap, and optional clock.
 * @returns Artifact store handle with put/get/list/delete/prune operations.
 */
export function createWorkflowArtifactStore(
  options: WorkflowArtifactStoreOptions,
): WorkflowArtifactStore {
  const rootDir = options.rootDir.trim();
  if (rootDir.length === 0 || rootDir.includes("\0")) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      "Artifact rootDir must be a non-empty valid path.",
    );
  }
  const maxArtifactBytes =
    options.maxArtifactBytes ?? WORKFLOW_LIMITS.maxArtifactBytes;
  if (
    !Number.isInteger(maxArtifactBytes) ||
    maxArtifactBytes <= 0 ||
    maxArtifactBytes > WORKFLOW_LIMITS.maxArtifactBytes
  ) {
    throw new WorkflowError(
      "LIMIT_EXCEEDED",
      `maxArtifactBytes must be a positive integer <= ${WORKFLOW_LIMITS.maxArtifactBytes}.`,
    );
  }
  const nowMs = options.nowMs ?? (() => Date.now());
  const blobStore = createVaultBlobStore({
    blobsDir: rootDir,
    nowMs,
  });

  const resolveRef = (ref: string): string => {
    if (typeof ref !== "string" || ref.length === 0 || ref.length > 256) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "Invalid artifact reference.",
      );
    }
    const parts = ref.split("/");
    if (
      parts.length !== 3 ||
      parts[0] !== WORKFLOW_ARTIFACT_REF_PREFIX ||
      parts[1] === undefined ||
      parts[2] === undefined
    ) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "Artifact reference must match workflow-artifacts/<prefix>/<sha256>.",
      );
    }
    const sha256 = normalizeSha256(parts[2]);
    if (parts[1] !== sha256.slice(0, 2)) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "Artifact reference prefix does not match its SHA-256 digest.",
      );
    }
    return blobStore.resolveBlobPath(sha256);
  };

  const toEntry = (
    sha256: string,
    byteLength: number,
    mtimeMs: number,
    path: string,
  ): WorkflowArtifactEntry => ({
    sha256,
    ref: refForSha256(sha256),
    byteLength,
    mimeType: "application/json",
    path,
    mtimeMs,
  });

  return {
    rootDir,
    maxArtifactBytes,
    resolveRef,
    async put(data, putOptions = {}) {
      const bytes =
        typeof data === "string"
          ? new TextEncoder().encode(data)
          : data instanceof Uint8Array
            ? data
            : Uint8Array.from(data);
      if (bytes.byteLength > maxArtifactBytes) {
        throw new WorkflowError(
          "LIMIT_EXCEEDED",
          `Artifact exceeds ${maxArtifactBytes} bytes.`,
        );
      }
      const mimeType = normalizeMimeType(putOptions.mimeType);
      const stored = await blobStore.put(bytes);
      return {
        sha256: stored.sha256,
        ref: refForSha256(stored.sha256),
        byteLength: stored.byteLength,
        mimeType,
        deduplicated: stored.deduplicated,
      };
    },
    async stat(sha256) {
      const normalized = normalizeSha256(sha256);
      const entry = await blobStore.stat(normalized);
      if (entry === undefined) {
        return undefined;
      }
      return toEntry(entry.sha256, entry.byteLength, entry.mtimeMs, entry.path);
    },
    async get(sha256, readOptions = {}) {
      const normalized = normalizeSha256(sha256);
      return blobStore.get(normalized, readOptions);
    },
    async getText(sha256, readOptions = {}) {
      const normalized = normalizeSha256(sha256);
      return blobStore.getText(normalized, readOptions);
    },
    async getTextByRef(ref, readOptions = {}) {
      resolveRef(ref);
      const parts = ref.split("/");
      const sha256 = normalizeSha256(parts[2] ?? "");
      return blobStore.getText(sha256, readOptions);
    },
    async delete(sha256) {
      return blobStore.delete(normalizeSha256(sha256));
    },
    async list() {
      const blobs = await blobStore.listBlobs();
      return blobs.map((blob) =>
        toEntry(blob.sha256, blob.byteLength, blob.mtimeMs, blob.path),
      );
    },
    async prune(pruneOptions = {}) {
      const referenced = pruneOptions.referencedHashes ?? new Set<string>();
      const maxTotalBytes =
        pruneOptions.maxTotalBytes ?? WORKFLOW_LIMITS.maxArtifactTotalBytes;
      const maxAgeMs =
        pruneOptions.maxAgeMs ?? WORKFLOW_LIMITS.maxArtifactAgeMs;
      if (
        !Number.isInteger(maxTotalBytes) ||
        maxTotalBytes < 0 ||
        !Number.isFinite(maxAgeMs) ||
        maxAgeMs < 0
      ) {
        throw new WorkflowError(
          "VALIDATION_ERROR",
          "Artifact prune limits must be non-negative finite numbers.",
        );
      }
      const now = pruneOptions.nowMs ?? nowMs();
      const entries = await blobStore.listBlobs();
      const candidates: Array<{
        readonly sha256: string;
        readonly byteLength: number;
        readonly mtimeMs: number;
      }> = [];
      let retainedBytes = 0;
      let referencedCount = 0;
      for (const entry of entries) {
        retainedBytes += entry.byteLength;
        if (referenced.has(entry.sha256)) {
          referencedCount += 1;
          continue;
        }
        candidates.push(entry);
      }
      candidates.sort((left, right) =>
        left.mtimeMs !== right.mtimeMs
          ? left.mtimeMs - right.mtimeMs
          : left.sha256 < right.sha256
            ? -1
            : left.sha256 > right.sha256
              ? 1
              : 0,
      );
      const deletedSha256: string[] = [];
      let deletedBytes = 0;
      for (const candidate of candidates) {
        const aged = now - candidate.mtimeMs >= maxAgeMs;
        const overQuota = retainedBytes > maxTotalBytes;
        if (!aged && !overQuota) {
          continue;
        }
        const deleted = await blobStore.delete(candidate.sha256);
        if (!deleted) {
          continue;
        }
        deletedSha256.push(candidate.sha256);
        deletedBytes += candidate.byteLength;
        retainedBytes -= candidate.byteLength;
      }
      return {
        scannedCount: entries.length,
        referencedCount,
        deletedCount: deletedSha256.length,
        deletedBytes,
        deletedSha256,
        retainedBytes,
        quotaSatisfied: retainedBytes <= maxTotalBytes,
      };
    },
  };
}
