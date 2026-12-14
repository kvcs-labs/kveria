import * as zlib from "node:zlib";
import { KvpkgError } from "./errors.ts";

/** Supported `.kvpkg` outer stream compression formats. */
export type KvpkgCompressionKind = "gzip" | "zstd";

/** Options governing bounded streaming decompression of `.kvpkg` bundles. */
export interface DecompressBoundedOptions {
  /** Maximum uncompressed byte payload permitted before aborting. */
  readonly maxUncompressedBytes: number;
  /** Maximum uncompressed-to-compressed expansion ratio when input >= 4096 bytes. */
  readonly maxCompressionRatio: number;
}

const STREAM_FEED_CHUNK_BYTES = 16 * 1024;
const RATIO_CHECK_MIN_INPUT_BYTES = 4096;

/**
 * Inspects leading magic bytes of a `.kvpkg` bundle to identify gzip (`1F 8B`)
 * or zstd (`28 B5 2F FD`) compression.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param bytes Raw compressed bundle bytes.
 * @returns Detected compression format identifier.
 * @throws {KvpkgError} With code `INVALID_MAGIC` if the header matches neither format.
 */
export function detectKvpkgCompression(
  bytes: Uint8Array,
): KvpkgCompressionKind {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return "gzip";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x28 &&
    bytes[1] === 0xb5 &&
    bytes[2] === 0x2f &&
    bytes[3] === 0xfd
  ) {
    return "zstd";
  }
  throw new KvpkgError(
    "INVALID_MAGIC",
    "Bundle header does not match gzip (1F 8B) or zstd (28 B5 2F FD) magic bytes.",
  );
}

/**
 * Deterministically compresses a tar byte buffer using gzip level 6 with
 * default zlib strategy.
 *
 * Time Complexity: O(N), where N is `tarBytes.length`.
 * Space Complexity: O(N).
 *
 * @param tarBytes Uncompressed POSIX tar archive bytes.
 * @returns Deterministic gzip-compressed `.kvpkg` payload.
 */
export function compressKvpkgGzip(tarBytes: Uint8Array): Uint8Array {
  const compressed = zlib.gzipSync(tarBytes, {
    level: 6,
    strategy: zlib.constants.Z_DEFAULT_STRATEGY,
  });
  return new Uint8Array(
    compressed.buffer,
    compressed.byteOffset,
    compressed.byteLength,
  );
}

type ZlibDecompressStream = ReturnType<typeof zlib.createGunzip>;

function createDecompressStream(
  kind: KvpkgCompressionKind,
): ZlibDecompressStream {
  if (kind === "gzip") {
    return zlib.createGunzip({ chunkSize: STREAM_FEED_CHUNK_BYTES });
  }
  const maybeZstd = (
    zlib as { readonly createZstdDecompress?: () => ZlibDecompressStream }
  ).createZstdDecompress;
  if (typeof maybeZstd !== "function") {
    throw new KvpkgError(
      "UNSUPPORTED_COMPRESSION",
      "Zstandard decompression is not supported in this runtime.",
    );
  }
  return maybeZstd();
}

function concatUint8Chunks(
  chunks: readonly Uint8Array[],
  totalBytes: number,
): Uint8Array {
  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function feedStreamInSlices(
  stream: ZlibDecompressStream,
  input: Uint8Array,
  isSettled: () => boolean,
): void {
  let offset = 0;

  const pushNext = (): void => {
    while (offset < input.length && !isSettled()) {
      const end = Math.min(offset + STREAM_FEED_CHUNK_BYTES, input.length);
      const slice = input.subarray(offset, end);
      offset = end;
      const canContinue = stream.write(slice);
      if (!canContinue) {
        stream.once("drain", pushNext);
        return;
      }
    }
    if (!isSettled()) {
      stream.end();
    }
  };

  pushNext();
}

/**
 * Decompresses a `.kvpkg` stream while enforcing hard uncompressed size and
 * compression ratio ceilings, destroying the stream immediately if breached.
 *
 * Time Complexity: O(M), bounded by `maxUncompressedBytes`.
 * Space Complexity: O(M).
 *
 * @param compressedBytes Gzip or zstd compressed `.kvpkg` bytes.
 * @param options Maximum byte and compression ratio limits.
 * @returns Decompressed tar archive bytes.
 * @throws {KvpkgError} With code `DECOMPRESSION_BOMB`, `INVALID_MAGIC`, or `INVALID_TAR`.
 */
export async function decompressKvpkgBounded(
  compressedBytes: Uint8Array,
  options: DecompressBoundedOptions,
): Promise<Uint8Array> {
  if (options.maxUncompressedBytes <= 0 || options.maxCompressionRatio <= 0) {
    throw new KvpkgError(
      "DECOMPRESSION_BOMB",
      "Decompression bounds must be positive integers.",
    );
  }

  const kind = detectKvpkgCompression(compressedBytes);
  const ratioCap =
    compressedBytes.length >= RATIO_CHECK_MIN_INPUT_BYTES
      ? Math.min(
          options.maxUncompressedBytes,
          compressedBytes.length * options.maxCompressionRatio,
        )
      : options.maxUncompressedBytes;

  return new Promise<Uint8Array>((resolve, reject) => {
    let stream: ZlibDecompressStream;
    try {
      stream = createDecompressStream(kind);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    const chunks: Uint8Array[] = [];
    let totalOut = 0;
    let settled = false;

    const fail = (error: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      stream.destroy();
      if (error instanceof KvpkgError) {
        reject(error);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      reject(
        new KvpkgError(
          "INVALID_TAR",
          `Compressed bundle stream failed: ${message}`,
        ),
      );
    };

    const succeed = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(concatUint8Chunks(chunks, totalOut));
    };

    stream.on("data", (chunk: Uint8Array) => {
      if (settled) {
        return;
      }
      totalOut += chunk.length;
      if (totalOut > options.maxUncompressedBytes) {
        fail(
          new KvpkgError(
            "DECOMPRESSION_BOMB",
            `Decompressed stream exceeded ${options.maxUncompressedBytes} byte limit.`,
          ),
        );
        return;
      }
      if (
        compressedBytes.length >= RATIO_CHECK_MIN_INPUT_BYTES &&
        totalOut > ratioCap
      ) {
        fail(
          new KvpkgError(
            "DECOMPRESSION_BOMB",
            `Decompressed stream exceeded ${options.maxCompressionRatio}:1 ratio limit.`,
          ),
        );
        return;
      }
      chunks.push(new Uint8Array(chunk));
    });

    stream.on("error", (err) => {
      fail(err);
    });

    stream.on("end", () => {
      succeed();
    });

    feedStreamInSlices(stream, compressedBytes, () => settled);
  });
}

/**
 * Decompresses only the leading prefix of a `.kvpkg` archive up to
 * `maxPrefixBytes`, immediately destroying the zlib stream once collected so
 * multi-megabyte bundles are previewed in O(1) time and memory.
 *
 * Time Complexity: O(P), where P is `maxPrefixBytes`.
 * Space Complexity: O(P).
 *
 * @param compressedBytes Gzip or zstd compressed `.kvpkg` bytes.
 * @param maxPrefixBytes Maximum uncompressed prefix bytes to collect.
 * @returns Leading uncompressed prefix bytes up to `maxPrefixBytes`.
 * @throws {KvpkgError} If magic bytes are invalid or decompression fails early.
 */
export async function decompressKvpkgPrefix(
  compressedBytes: Uint8Array,
  maxPrefixBytes: number,
): Promise<Uint8Array> {
  const kind = detectKvpkgCompression(compressedBytes);
  if (maxPrefixBytes <= 0) {
    return new Uint8Array(0);
  }

  return new Promise<Uint8Array>((resolve, reject) => {
    let stream: ZlibDecompressStream;
    try {
      stream = createDecompressStream(kind);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    const chunks: Uint8Array[] = [];
    let totalOut = 0;
    let settled = false;

    const finishSuccess = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(concatUint8Chunks(chunks, totalOut));
    };

    const fail = (error: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      stream.destroy();
      if (error instanceof KvpkgError) {
        reject(error);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      reject(
        new KvpkgError(
          "INVALID_TAR",
          `Compressed prefix stream failed: ${message}`,
        ),
      );
    };

    stream.on("data", (chunk: Uint8Array) => {
      if (settled) {
        return;
      }
      const remaining = maxPrefixBytes - totalOut;
      if (chunk.length >= remaining) {
        chunks.push(new Uint8Array(chunk.subarray(0, remaining)));
        totalOut += remaining;
        settled = true;
        stream.destroy();
        resolve(concatUint8Chunks(chunks, totalOut));
        return;
      }
      chunks.push(new Uint8Array(chunk));
      totalOut += chunk.length;
    });

    stream.on("error", (err) => {
      fail(err);
    });

    stream.on("end", () => {
      finishSuccess();
    });

    feedStreamInSlices(stream, compressedBytes, () => settled);
  });
}
