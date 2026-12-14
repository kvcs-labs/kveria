import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";

const SHA256_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;
const HEX_PREFIX_PATTERN = /^[0-9a-f]{2}$/;
const DEFAULT_STREAM_CHUNK_BYTES = 64 * 1024;
const STALE_TEMP_MIN_AGE_MS = 60_000;

/** Source providing live SHA-256 blob references tracked in `harness.sqlite`. */
export interface BlobReferenceSource {
  /**
   * Collects all lowercase SHA-256 hex digests currently referenced by live
   * turns, compaction summaries, prompt revisions, or `context_refs`.
   *
   * @returns Set of lowercase 64-character SHA-256 hex digests.
   */
  collectReferencedBlobHashes(): ReadonlySet<string>;
}

/** Configuration options for `createVaultBlobStore`. */
export interface VaultBlobStoreOptions {
  /** Root directory storing sharded `<prefix>/<sha256>` blobs for one Vault. */
  readonly blobsDir: string;
  /** Clock function returning epoch milliseconds (defaults to `Date.now`). */
  readonly nowMs?: () => number;
}

/** Metadata returned after storing content in the Vault blob store. */
export interface BlobPutResult {
  readonly sha256: string;
  readonly byteLength: number;
  readonly path: string;
  readonly deduplicated: boolean;
}

/** Options controlling bounded and integrity-checked full blob reads. */
export interface BlobReadOptions {
  /** Rejects reads whose on-disk size exceeds `maxBytes`. */
  readonly maxBytes?: number;
  /** Verifies SHA-256 digest against content on read (defaults to `true`). */
  readonly verifyHash?: boolean;
}

/** Result returned by `VaultBlobStore.readBounded`. */
export interface BoundedBlobReadResult {
  readonly sha256: string;
  readonly bytes: Uint8Array;
  readonly totalBytes: number;
  readonly truncated: boolean;
}

/** Options controlling `VaultBlobStore.openReadStream`. */
export interface BlobStreamOptions {
  /** Verifies SHA-256 digest before closing stream (defaults to `true`). */
  readonly verifyHash?: boolean;
  /** Chunk size in bytes read per iteration (defaults to 64 KiB). */
  readonly chunkSize?: number;
}

/** Metadata for a single stored blob discovered in `blobs/`. */
export interface BlobEntry {
  readonly sha256: string;
  readonly byteLength: number;
  readonly mtimeMs: number;
  readonly path: string;
}

/** Options governing `collectUnreferencedBlobs` garbage collection. */
export interface BlobGcOptions {
  /** Simulates GC and reports deletions without modifying disk (default `false`). */
  readonly dryRun?: boolean;
  /** Minimum blob age in milliseconds before unreferenced deletion (default `0`). */
  readonly minAgeMs?: number;
  /** Target maximum total bytes; prunes oldest unreferenced blobs until met. */
  readonly maxTotalBytes?: number;
  /** Clock override in epoch milliseconds (defaults to store clock). */
  readonly nowMs?: () => number;
}

/** Summary emitted by `collectUnreferencedBlobs`. */
export interface BlobGcReport {
  readonly scannedCount: number;
  readonly referencedCount: number;
  readonly deletedCount: number;
  readonly deletedBytes: number;
  readonly deletedHashes: readonly string[];
  readonly retainedBytes: number;
  readonly quotaSatisfied: boolean;
}

/** Vault-scoped content-addressed SHA-256 blob store interface. */
export interface VaultBlobStore {
  readonly blobsDir: string;
  readonly nowMs: () => number;

  /**
   * Resolves the validated on-disk path `<blobsDir>/<prefix>/<sha256>`.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @returns Absolute normalized path guaranteed to stay within `blobsDir`.
   * @throws {Error} If `sha256` is malformed or attempts path traversal.
   */
  resolveBlobPath(sha256: string): string;

  /**
   * Stores `data` under its SHA-256 digest using atomic temp-write + rename.
   * Deduplicates automatically when an identical-size blob already exists.
   *
   * @param data UTF-8 string or raw binary bytes to store.
   * @returns Stored digest, byte size, path, and deduplication flag.
   */
  put(data: Uint8Array | string): Promise<BlobPutResult>;

  /**
   * Checks whether a validated blob exists on disk.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @returns `true` if the blob file exists.
   */
  has(sha256: string): Promise<boolean>;

  /**
   * Returns metadata for a stored blob, or `undefined` when absent.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @returns Blob metadata or `undefined`.
   */
  stat(sha256: string): Promise<BlobEntry | undefined>;

  /**
   * Reads a blob into memory with optional size bound and SHA-256 verification.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @param options Size bound and hash verification controls.
   * @returns Raw blob bytes.
   * @throws {Error} If missing, exceeding `maxBytes`, or failing SHA-256 check.
   */
  get(sha256: string, options?: BlobReadOptions): Promise<Uint8Array>;

  /**
   * Reads a UTF-8 text blob with optional size bound and SHA-256 verification.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @param options Size bound and hash verification controls.
   * @returns Decoded UTF-8 string.
   */
  getText(sha256: string, options?: BlobReadOptions): Promise<string>;

  /**
   * Reads up to `maxBytes` from a blob while optionally verifying the full-file
   * SHA-256 digest in O(1) streaming memory.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @param maxBytes Maximum number of bytes retained in memory.
   * @param options Optional full-stream hash verification toggle (default `true`).
   * @returns Bounded byte prefix, total file size, and truncation flag.
   */
  readBounded(
    sha256: string,
    maxBytes: number,
    options?: { readonly verifyHash?: boolean },
  ): Promise<BoundedBlobReadResult>;

  /**
   * Opens a streaming reader over a stored blob that verifies the SHA-256
   * digest before closing cleanly.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @param options Chunk size and hash verification toggle.
   * @returns Web `ReadableStream<Uint8Array>` yielding blob chunks.
   */
  openReadStream(
    sha256: string,
    options?: BlobStreamOptions,
  ): Promise<ReadableStream<Uint8Array>>;

  /**
   * Deletes a single blob by digest.
   *
   * @param sha256 64-character SHA-256 hex digest.
   * @returns `true` if a file was removed, `false` if already absent.
   */
  delete(sha256: string): Promise<boolean>;

  /**
   * Enumerates all stored blobs under `blobsDir`.
   *
   * @returns Sorted list of blob entries discovered on disk.
   */
  listBlobs(): Promise<readonly BlobEntry[]>;
}

/**
 * Validates and normalizes a 64-character hexadecimal SHA-256 digest.
 * Rejects path separators, traversal sequences, whitespace, and non-hex characters.
 *
 * @param sha256 Candidate SHA-256 hex string.
 * @param label Field label used in error messages.
 * @returns Normalized lowercase 64-character hex digest.
 * @throws {Error} If `sha256` is not a valid 64-character hex digest.
 */
export function normalizeSha256Hex(sha256: string, label = "sha256"): string {
  if (!SHA256_HEX_PATTERN.test(sha256)) {
    throw new Error(`Invalid ${label}: expected 64-character hex SHA-256.`);
  }
  return sha256.toLowerCase();
}

function isEnoentError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function toBytes(data: Uint8Array | string): Uint8Array {
  return typeof data === "string" ? Buffer.from(data, "utf8") : data;
}

function validateNonNegativeInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `${label} must be a non-negative integer; received ${String(value)}.`,
    );
  }
  return value;
}

function verifyDigestOrThrow(
  expectedSha256: string,
  actualSha256: string,
): void {
  if (actualSha256 !== expectedSha256) {
    throw new Error(
      `Blob integrity mismatch for ${expectedSha256}: computed ${actualSha256}.`,
    );
  }
}

/**
 * Creates a Vault-scoped content-addressed SHA-256 blob store rooted at `blobsDir`.
 * Stores blobs at `<blobsDir>/<sha256[0..2]>/<sha256>` with atomic writes and
 * SHA-256 verification on reads.
 *
 * @param options Blob root directory and optional clock provider.
 * @returns Initialized `VaultBlobStore` handle.
 * @throws {Error} If `blobsDir` is blank or contains NUL bytes.
 */
export function createVaultBlobStore(
  options: VaultBlobStoreOptions,
): VaultBlobStore {
  const trimmedDir = options.blobsDir.trim();
  if (trimmedDir.length === 0 || trimmedDir.includes("\0")) {
    throw new Error("blobsDir must be a non-empty valid directory path.");
  }
  const rootDir = resolve(trimmedDir);
  const nowMs = options.nowMs ?? (() => Date.now());

  const resolveBlobPath = (sha256: string): string => {
    const normalized = normalizeSha256Hex(sha256);
    const prefix = normalized.slice(0, 2);
    const targetPath = resolve(rootDir, prefix, normalized);
    const rel = relative(rootDir, targetPath);
    if (
      rel.startsWith("..") ||
      rel.includes(`..${sep}`) ||
      targetPath === rootDir
    ) {
      throw new Error(`Resolved blob path escapes blobs directory: ${sha256}`);
    }
    return targetPath;
  };

  const statEntry = async (sha256: string): Promise<BlobEntry | undefined> => {
    const normalized = normalizeSha256Hex(sha256);
    const targetPath = resolveBlobPath(normalized);
    try {
      const fileStat = await stat(targetPath);
      if (!fileStat.isFile()) {
        return undefined;
      }
      return {
        sha256: normalized,
        byteLength: fileStat.size,
        mtimeMs: fileStat.mtimeMs,
        path: targetPath,
      };
    } catch (error: unknown) {
      if (isEnoentError(error)) {
        return undefined;
      }
      throw error;
    }
  };

  return {
    blobsDir: rootDir,
    nowMs,
    resolveBlobPath,

    async put(data: Uint8Array | string): Promise<BlobPutResult> {
      const bytes = toBytes(data);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const targetPath = resolveBlobPath(sha256);
      const prefixDir = resolve(rootDir, sha256.slice(0, 2));

      const existing = await statEntry(sha256);
      if (existing !== undefined && existing.byteLength === bytes.byteLength) {
        return {
          sha256,
          byteLength: bytes.byteLength,
          path: targetPath,
          deduplicated: true,
        };
      }

      await mkdir(prefixDir, { recursive: true });
      const tempPath = join(
        prefixDir,
        `.tmp-${sha256}-${process.pid}-${randomUUID()}`,
      );
      try {
        await writeFile(tempPath, bytes);
        await rename(tempPath, targetPath);
      } catch (error: unknown) {
        await rm(tempPath, { force: true }).catch(() => undefined);
        throw error;
      }

      return {
        sha256,
        byteLength: bytes.byteLength,
        path: targetPath,
        deduplicated: false,
      };
    },

    async has(sha256: string): Promise<boolean> {
      return (await statEntry(sha256)) !== undefined;
    },

    stat: statEntry,

    async get(
      sha256: string,
      readOptions: BlobReadOptions = {},
    ): Promise<Uint8Array> {
      const normalized = normalizeSha256Hex(sha256);
      const entry = await statEntry(normalized);
      if (entry === undefined) {
        throw new Error(`Blob not found: ${normalized}`);
      }
      if (readOptions.maxBytes !== undefined) {
        const maxBytes = validateNonNegativeInteger(
          readOptions.maxBytes,
          "maxBytes",
        );
        if (entry.byteLength > maxBytes) {
          throw new Error(
            `Blob ${normalized} exceeds maxBytes (${entry.byteLength} > ${maxBytes}).`,
          );
        }
      }

      const raw = await readFile(entry.path);
      if (readOptions.verifyHash !== false) {
        const actual = createHash("sha256").update(raw).digest("hex");
        verifyDigestOrThrow(normalized, actual);
      }
      return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    },

    async getText(
      sha256: string,
      readOptions: BlobReadOptions = {},
    ): Promise<string> {
      const bytes = await this.get(sha256, readOptions);
      return Buffer.from(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
      ).toString("utf8");
    },

    async readBounded(
      sha256: string,
      maxBytes: number,
      boundedOptions: { readonly verifyHash?: boolean } = {},
    ): Promise<BoundedBlobReadResult> {
      const normalized = normalizeSha256Hex(sha256);
      const safeMaxBytes = validateNonNegativeInteger(maxBytes, "maxBytes");
      const entry = await statEntry(normalized);
      if (entry === undefined) {
        throw new Error(`Blob not found: ${normalized}`);
      }

      const verifyHash = boundedOptions.verifyHash !== false;
      const hasher = verifyHash ? createHash("sha256") : null;
      const previewChunks: Uint8Array[] = [];
      let collectedBytes = 0;
      let totalBytes = 0;

      const handle = await open(entry.path, "r");
      try {
        const scratch = Buffer.allocUnsafe(DEFAULT_STREAM_CHUNK_BYTES);
        while (true) {
          const { bytesRead } = await handle.read(
            scratch,
            0,
            scratch.length,
            totalBytes,
          );
          if (bytesRead === 0) {
            break;
          }
          const slice = scratch.subarray(0, bytesRead);
          totalBytes += bytesRead;
          if (hasher !== null) {
            hasher.update(slice);
          }
          if (collectedBytes < safeMaxBytes) {
            const take = Math.min(bytesRead, safeMaxBytes - collectedBytes);
            previewChunks.push(Uint8Array.from(slice.subarray(0, take)));
            collectedBytes += take;
          }
          if (!verifyHash && collectedBytes >= safeMaxBytes) {
            totalBytes = entry.byteLength;
            break;
          }
        }
      } finally {
        await handle.close();
      }

      if (hasher !== null) {
        verifyDigestOrThrow(normalized, hasher.digest("hex"));
      }

      const bytes = new Uint8Array(collectedBytes);
      let offset = 0;
      for (const chunk of previewChunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }

      return {
        sha256: normalized,
        bytes,
        totalBytes,
        truncated: totalBytes > safeMaxBytes,
      };
    },

    async openReadStream(
      sha256: string,
      streamOptions: BlobStreamOptions = {},
    ): Promise<ReadableStream<Uint8Array>> {
      const normalized = normalizeSha256Hex(sha256);
      const chunkSize =
        streamOptions.chunkSize === undefined
          ? DEFAULT_STREAM_CHUNK_BYTES
          : validateNonNegativeInteger(streamOptions.chunkSize, "chunkSize");
      if (chunkSize === 0) {
        throw new Error("chunkSize must be a positive integer.");
      }

      const entry = await statEntry(normalized);
      if (entry === undefined) {
        throw new Error(`Blob not found: ${normalized}`);
      }

      const verifyHash = streamOptions.verifyHash !== false;
      const hasher = verifyHash ? createHash("sha256") : null;
      const handle = await open(entry.path, "r");
      let position = 0;
      let handleClosed = false;

      const closeHandle = async (): Promise<void> => {
        if (!handleClosed) {
          handleClosed = true;
          await handle.close();
        }
      };

      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const buffer = Buffer.allocUnsafe(chunkSize);
            const { bytesRead } = await handle.read(
              buffer,
              0,
              chunkSize,
              position,
            );
            if (bytesRead === 0) {
              await closeHandle();
              if (hasher !== null) {
                verifyDigestOrThrow(normalized, hasher.digest("hex"));
              }
              controller.close();
              return;
            }
            position += bytesRead;
            const chunk = Uint8Array.from(buffer.subarray(0, bytesRead));
            if (hasher !== null) {
              hasher.update(chunk);
            }
            controller.enqueue(chunk);
          } catch (error: unknown) {
            await closeHandle().catch(() => undefined);
            controller.error(error);
          }
        },
        async cancel() {
          await closeHandle();
        },
      });
    },

    async delete(sha256: string): Promise<boolean> {
      const normalized = normalizeSha256Hex(sha256);
      const targetPath = resolveBlobPath(normalized);
      try {
        await rm(targetPath);
        return true;
      } catch (error: unknown) {
        if (isEnoentError(error)) {
          return false;
        }
        throw error;
      }
    },

    async listBlobs(): Promise<readonly BlobEntry[]> {
      let prefixDirents;
      try {
        prefixDirents = await readdir(rootDir, { withFileTypes: true });
      } catch (error: unknown) {
        if (isEnoentError(error)) {
          return [];
        }
        throw error;
      }

      const entries: BlobEntry[] = [];
      for (const prefixDirent of prefixDirents) {
        if (
          !prefixDirent.isDirectory() ||
          !HEX_PREFIX_PATTERN.test(prefixDirent.name)
        ) {
          continue;
        }
        const prefixDir = join(rootDir, prefixDirent.name);
        const childDirents = await readdir(prefixDir, { withFileTypes: true });
        for (const child of childDirents) {
          if (!child.isFile()) {
            continue;
          }
          if (!SHA256_HEX_PATTERN.test(child.name)) {
            continue;
          }
          const normalized = child.name.toLowerCase();
          if (!normalized.startsWith(prefixDirent.name)) {
            continue;
          }
          const fullPath = resolveBlobPath(normalized);
          const fileStat = await stat(fullPath);
          entries.push({
            sha256: normalized,
            byteLength: fileStat.size,
            mtimeMs: fileStat.mtimeMs,
            path: fullPath,
          });
        }
      }

      entries.sort((a, b) => a.sha256.localeCompare(b.sha256));
      return entries;
    },
  };
}

/**
 * Garbage-collects unreferenced blobs from `blobStore` by querying live SHA-256
 * references in `harness.sqlite` (`turns`, `compaction_logs`, `prompt_revisions`,
 * and `context_refs`). Live referenced blobs are never deleted even when a byte
 * quota is exceeded.
 *
 * Time Complexity: O(B log B + R), where B is stored blobs and R is SQLite refs.
 * Space Complexity: O(B + R).
 *
 * @param blobStore Vault blob store to sweep.
 * @param referenceSource `HarnessDatabase` (or compatible reference source).
 * @param options Dry-run, minimum blob age, and optional total-byte quota.
 * @returns Summary of scanned, deleted, and retained blobs.
 */
export async function collectUnreferencedBlobs(
  blobStore: VaultBlobStore,
  referenceSource: BlobReferenceSource,
  options: BlobGcOptions = {},
): Promise<BlobGcReport> {
  const dryRun = Boolean(options.dryRun);
  const minAgeMs =
    options.minAgeMs === undefined
      ? 0
      : validateNonNegativeInteger(options.minAgeMs, "minAgeMs");
  const maxTotalBytes =
    options.maxTotalBytes === undefined
      ? undefined
      : validateNonNegativeInteger(options.maxTotalBytes, "maxTotalBytes");
  const nowMs = (options.nowMs ?? blobStore.nowMs)();

  const referenced = referenceSource.collectReferencedBlobHashes();
  const entries = await blobStore.listBlobs();

  let totalBytes = 0;
  let referencedCount = 0;
  const unreferencedEligible: BlobEntry[] = [];

  for (const entry of entries) {
    totalBytes += entry.byteLength;
    if (referenced.has(entry.sha256)) {
      referencedCount += 1;
      continue;
    }
    if (nowMs - entry.mtimeMs >= minAgeMs) {
      unreferencedEligible.push(entry);
    }
  }

  // Deterministic oldest-first eviction order for quota-bounded sweeps.
  unreferencedEligible.sort((a, b) =>
    a.mtimeMs !== b.mtimeMs
      ? a.mtimeMs - b.mtimeMs
      : a.sha256.localeCompare(b.sha256),
  );

  const deletedHashes: string[] = [];
  let deletedBytes = 0;
  let retainedBytes = totalBytes;

  for (const candidate of unreferencedEligible) {
    if (maxTotalBytes !== undefined && retainedBytes <= maxTotalBytes) {
      break;
    }
    if (!dryRun) {
      const removed = await blobStore.delete(candidate.sha256);
      if (!removed) {
        continue;
      }
    }
    deletedHashes.push(candidate.sha256);
    deletedBytes += candidate.byteLength;
    retainedBytes -= candidate.byteLength;
  }

  if (!dryRun) {
    await pruneStaleTempFiles(
      blobStore.blobsDir,
      nowMs,
      Math.max(minAgeMs, STALE_TEMP_MIN_AGE_MS),
    );
  }

  return {
    scannedCount: entries.length,
    referencedCount,
    deletedCount: deletedHashes.length,
    deletedBytes,
    deletedHashes,
    retainedBytes,
    quotaSatisfied:
      maxTotalBytes === undefined ? true : retainedBytes <= maxTotalBytes,
  };
}

async function pruneStaleTempFiles(
  rootDir: string,
  nowMs: number,
  staleThresholdMs: number,
): Promise<void> {
  let prefixDirents;
  try {
    prefixDirents = await readdir(rootDir, { withFileTypes: true });
  } catch (error: unknown) {
    if (isEnoentError(error)) {
      return;
    }
    throw error;
  }

  for (const prefixDirent of prefixDirents) {
    if (
      !prefixDirent.isDirectory() ||
      !HEX_PREFIX_PATTERN.test(prefixDirent.name)
    ) {
      continue;
    }
    const prefixDir = join(rootDir, prefixDirent.name);
    const children = await readdir(prefixDir, { withFileTypes: true });
    for (const child of children) {
      if (!child.isFile() || !child.name.startsWith(".tmp-")) {
        continue;
      }
      const tempPath = join(prefixDir, child.name);
      const fileStat = await stat(tempPath).catch(() => undefined);
      if (
        fileStat !== undefined &&
        nowMs - fileStat.mtimeMs >= staleThresholdMs
      ) {
        await rm(tempPath, { force: true }).catch(() => undefined);
      }
    }
  }
}
