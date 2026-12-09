/**
 * Machine-readable error codes emitted by the self-contained `.kvpkg`
 * archive, codec, verification, and atomic installation pipeline.
 */
export type KvpkgErrorCode =
  | "INVALID_MAGIC"
  | "UNSUPPORTED_COMPRESSION"
  | "DECOMPRESSION_BOMB"
  | "ENTRY_LIMIT_EXCEEDED"
  | "INVALID_TAR"
  | "TAR_SLIP"
  | "UNSUPPORTED_TAR_ENTRY"
  | "INVALID_ORDER"
  | "MANIFEST_MISSING"
  | "MANIFEST_INVALID"
  | "CHECKSUMS_MISSING"
  | "CHECKSUM_MISMATCH"
  | "BUNDLE_HASH_MISMATCH"
  | "ENTRYPOINT_MISSING"
  | "TARGET_EXISTS"
  | "SOURCE_INVALID";

/**
 * Structured error thrown by `.kvpkg` operations with a deterministic
 * `KvpkgErrorCode` for security auditing and caller handling.
 */
export class KvpkgError extends Error {
  /** Machine-readable failure classification code. */
  readonly code: KvpkgErrorCode;

  /**
   * Constructs a `KvpkgError` instance.
   *
   * @param code Structured `.kvpkg` error classification code.
   * @param message Human-readable diagnostic description.
   */
  constructor(code: KvpkgErrorCode, message: string) {
    super(message);
    this.name = "KvpkgError";
    this.code = code;
  }
}
