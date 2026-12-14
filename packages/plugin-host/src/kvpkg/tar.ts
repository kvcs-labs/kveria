import { KvpkgError } from "./errors.ts";

/** Input descriptor for encoding a regular file into a deterministic POSIX USTAR tar archive. */
export interface TarEntryInput {
  /** Relative POSIX path of the entry inside the archive. */
  readonly path: string;
  /** Raw uncompressed entry payload bytes. */
  readonly data: Uint8Array;
  /** Optional POSIX file permissions mode (defaults to `0o644`). */
  readonly mode?: number;
}

/** Parsed header metadata for a regular file entry yielded by `streamParsePosixTar`. */
export interface TarEntryHeader {
  /** Normalized and security-validated relative POSIX entry path. */
  readonly path: string;
  /** Uncompressed payload size in bytes. */
  readonly size: number;
  /** Normalized POSIX file permission bits. */
  readonly mode: number;
  /** USTAR typeflag character (`"0"` for regular file). */
  readonly typeflag: string;
}

/** Hard safety bounds enforced while streaming and parsing a POSIX tar buffer. */
export interface TarParseLimits {
  /** Maximum permitted regular file entry count. */
  readonly maxEntries: number;
  /** Maximum permitted cumulative uncompressed payload bytes. */
  readonly maxTotalUncompressedBytes: number;
}

/** Summary returned when `streamParsePosixTar` finishes or stops early. */
export interface TarStreamParseResult {
  /** Number of regular file entries delivered to `onEntry`. */
  readonly entriesRead: number;
  /** Total uncompressed payload bytes read across delivered entries. */
  readonly totalUncompressedBytes: number;
  /** `true` if `onEntry` returned `false` to halt parsing early. */
  readonly stoppedEarly: boolean;
}

const TAR_BLOCK_SIZE = 512;
const MAX_USTAR_NAME_BYTES = 100;
const MAX_USTAR_PREFIX_BYTES = 155;
const MAX_PAX_HEADER_BYTES = 64 * 1024;
const WINDOWS_DRIVE_PREFIX_RE = /^[a-zA-Z]:/;

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder("utf-8", { fatal: true });

/**
 * Validates and normalizes a tar archive entry path against traversal,
 * absolute paths, backslashes, drive prefixes, and NUL injection.
 *
 * Time Complexity: O(L), where L is `rawPath.length`.
 * Space Complexity: O(L).
 *
 * @param rawPath Raw entry path read from input or tar header.
 * @returns Normalized relative POSIX path with no leading `./`.
 * @throws {KvpkgError} With code `TAR_SLIP` if the path violates safety rules.
 */
export function validateTarEntryPath(rawPath: string): string {
  if (rawPath.includes("\0")) {
    throw new KvpkgError("TAR_SLIP", "Tar entry path contains a NUL byte.");
  }
  if (rawPath.includes("\\")) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Tar entry path contains backslash: ${rawPath}`,
    );
  }
  if (rawPath.startsWith("/")) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Tar entry path must be relative, not absolute: ${rawPath}`,
    );
  }
  if (WINDOWS_DRIVE_PREFIX_RE.test(rawPath)) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Tar entry path must not contain a drive prefix: ${rawPath}`,
    );
  }

  const normalized = rawPath.startsWith("./") ? rawPath.slice(2) : rawPath;
  if (normalized.length === 0) {
    throw new KvpkgError("TAR_SLIP", "Tar entry path must not be empty.");
  }
  if (normalized.endsWith("/")) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Tar regular file entry path must not end with '/': ${rawPath}`,
    );
  }
  if (WINDOWS_DRIVE_PREFIX_RE.test(normalized)) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Tar entry path must not contain a drive prefix: ${rawPath}`,
    );
  }

  const segments = normalized.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new KvpkgError(
        "TAR_SLIP",
        `Tar entry path contains forbidden segment "${segment}": ${rawPath}`,
      );
    }
  }

  return normalized;
}

function writeAsciiField(
  header: Uint8Array,
  offset: number,
  length: number,
  value: string,
): void {
  const bytes = TEXT_ENCODER.encode(value);
  if (bytes.length > length) {
    throw new KvpkgError(
      "INVALID_TAR",
      `Tar header field overflow at offset ${offset}: ${bytes.length} > ${length}`,
    );
  }
  header.set(bytes, offset);
}

function writeOctalField(
  header: Uint8Array,
  offset: number,
  length: number,
  value: number,
): void {
  const digitsWidth = length - 1;
  const octal = value.toString(8);
  if (octal.length > digitsWidth) {
    throw new KvpkgError(
      "INVALID_TAR",
      `Numeric value ${value} exceeds ${digitsWidth} octal digits`,
    );
  }
  const padded = octal.padStart(digitsWidth, "0");
  writeAsciiField(header, offset, digitsWidth, padded);
  header[offset + digitsWidth] = 0;
}

function splitUstarPath(normalizedPath: string): {
  readonly nameBytes: Uint8Array;
  readonly prefixBytes: Uint8Array;
} {
  const fullBytes = TEXT_ENCODER.encode(normalizedPath);
  if (fullBytes.length <= MAX_USTAR_NAME_BYTES) {
    return {
      nameBytes: fullBytes,
      prefixBytes: new Uint8Array(0),
    };
  }

  let slashIndex = normalizedPath.lastIndexOf("/");
  while (slashIndex > 0) {
    const prefixCandidate = normalizedPath.slice(0, slashIndex);
    const nameCandidate = normalizedPath.slice(slashIndex + 1);
    const prefixBytes = TEXT_ENCODER.encode(prefixCandidate);
    const nameBytes = TEXT_ENCODER.encode(nameCandidate);
    if (
      prefixBytes.length <= MAX_USTAR_PREFIX_BYTES &&
      nameBytes.length <= MAX_USTAR_NAME_BYTES
    ) {
      return { nameBytes, prefixBytes };
    }
    slashIndex = normalizedPath.lastIndexOf("/", slashIndex - 1);
  }

  throw new KvpkgError(
    "INVALID_TAR",
    `Entry path cannot fit USTAR prefix/name limits: ${normalizedPath}`,
  );
}

function buildUstarHeader(entry: TarEntryInput): Uint8Array {
  const normalizedPath = validateTarEntryPath(entry.path);
  const { nameBytes, prefixBytes } = splitUstarPath(normalizedPath);
  const mode = (entry.mode ?? 0o644) & 0o777;
  const size = entry.data.length;

  const header = new Uint8Array(TAR_BLOCK_SIZE);
  header.set(nameBytes, 0);
  writeOctalField(header, 100, 8, mode);
  writeOctalField(header, 108, 8, 0);
  writeOctalField(header, 116, 8, 0);
  writeOctalField(header, 124, 12, size);
  writeOctalField(header, 136, 12, 0);

  // Fill checksum field with ASCII spaces prior to computing unsigned byte sum.
  header.fill(0x20, 148, 156);

  // Typeflag '0' (regular file).
  header[156] = 0x30;

  // USTAR magic ("ustar\0") and version ("00").
  writeAsciiField(header, 257, 6, "ustar\0");
  writeAsciiField(header, 263, 2, "00");

  writeOctalField(header, 329, 8, 0);
  writeOctalField(header, 337, 8, 0);
  if (prefixBytes.length > 0) {
    header.set(prefixBytes, 345);
  }

  let checksum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
    checksum += header[i] ?? 0;
  }

  const checksumOctal = checksum.toString(8).padStart(6, "0");
  writeAsciiField(header, 148, 6, checksumOctal);
  header[154] = 0;
  header[155] = 0x20;

  return header;
}

/**
 * Encodes an ordered list of file entries into a deterministic POSIX USTAR
 * tar archive with zeroed `uid`, `gid`, and `mtime` fields and two 512-byte
 * zero EOF blocks.
 *
 * Time Complexity: O(N + B), where N is entries and B is total payload bytes.
 * Space Complexity: O(N + B).
 *
 * @param entries Ordered regular file entries to serialize.
 * @returns Complete POSIX USTAR tar byte buffer.
 * @throws {KvpkgError} If any path fails validation or exceeds USTAR limits.
 */
export function encodePosixTar(entries: readonly TarEntryInput[]): Uint8Array {
  let totalBytes = TAR_BLOCK_SIZE * 2;
  const prepared: {
    readonly header: Uint8Array;
    readonly data: Uint8Array;
    readonly paddedSize: number;
  }[] = [];

  for (const entry of entries) {
    const header = buildUstarHeader(entry);
    const paddedSize =
      Math.ceil(entry.data.length / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    totalBytes += TAR_BLOCK_SIZE + paddedSize;
    prepared.push({ header, data: entry.data, paddedSize });
  }

  const output = new Uint8Array(totalBytes);
  let offset = 0;
  for (const item of prepared) {
    output.set(item.header, offset);
    offset += TAR_BLOCK_SIZE;
    if (item.data.length > 0) {
      output.set(item.data, offset);
    }
    offset += item.paddedSize;
  }

  return output;
}

function isZeroBlock(block: Uint8Array): boolean {
  for (let i = 0; i < block.length; i += 1) {
    if (block[i] !== 0) {
      return false;
    }
  }
  return true;
}

function readNulTerminatedAscii(
  bytes: Uint8Array,
  start: number,
  end: number,
): string {
  let actualEnd = start;
  while (actualEnd < end && bytes[actualEnd] !== 0) {
    actualEnd += 1;
  }
  return TEXT_DECODER.decode(bytes.subarray(start, actualEnd));
}

function trimTrailingNul(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

function parseOctalField(
  bytes: Uint8Array,
  start: number,
  end: number,
  fieldName: string,
): number {
  const raw = readNulTerminatedAscii(bytes, start, end).trim();
  if (raw.length === 0) {
    return 0;
  }
  if (!/^[0-7]+$/.test(raw)) {
    throw new KvpkgError(
      "INVALID_TAR",
      `Invalid octal value in tar header field "${fieldName}": ${raw}`,
    );
  }
  return Number.parseInt(raw, 8);
}

function verifyHeaderChecksum(header: Uint8Array): void {
  const rawChecksum = readNulTerminatedAscii(header, 148, 156).trim();
  if (!/^[0-7]+$/.test(rawChecksum)) {
    throw new KvpkgError(
      "INVALID_TAR",
      "Invalid tar header checksum encoding.",
    );
  }
  const expectedChecksum = Number.parseInt(rawChecksum, 8);

  let actualChecksum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
    if (i >= 148 && i < 156) {
      actualChecksum += 0x20;
    } else {
      actualChecksum += header[i] ?? 0;
    }
  }

  if (actualChecksum !== expectedChecksum) {
    throw new KvpkgError(
      "INVALID_TAR",
      `Tar header checksum mismatch: expected ${expectedChecksum}, got ${actualChecksum}`,
    );
  }
}

function parsePaxPath(payload: Uint8Array): string | undefined {
  let text: string;
  try {
    text = TEXT_DECODER.decode(payload);
  } catch {
    throw new KvpkgError("INVALID_TAR", "Invalid UTF-8 in PAX header.");
  }

  let offset = 0;
  let paxPath: string | undefined;
  while (offset < text.length) {
    const spaceIdx = text.indexOf(" ", offset);
    if (spaceIdx <= offset) {
      throw new KvpkgError("INVALID_TAR", "Malformed PAX record length.");
    }
    const lenStr = text.slice(offset, spaceIdx);
    if (!/^\d+$/.test(lenStr)) {
      throw new KvpkgError("INVALID_TAR", "Invalid PAX record length digits.");
    }
    const recordLen = Number.parseInt(lenStr, 10);
    if (recordLen <= 0 || offset + recordLen > text.length) {
      throw new KvpkgError("INVALID_TAR", "Out-of-bounds PAX record length.");
    }
    const record = text.slice(spaceIdx + 1, offset + recordLen);
    if (!record.endsWith("\n")) {
      throw new KvpkgError("INVALID_TAR", "PAX record missing trailing LF.");
    }
    const eqIdx = record.indexOf("=");
    if (eqIdx > 0) {
      const key = record.slice(0, eqIdx);
      const val = record.slice(eqIdx + 1, -1);
      if (key === "path") {
        paxPath = val;
      }
    }
    offset += recordLen;
  }
  return paxPath;
}

/**
 * Streams and validates a POSIX USTAR tar buffer, enforcing header checksums,
 * path safety, entry-type restrictions (rejecting symlinks, hardlinks, device
 * nodes, FIFOs, and unknown types), entry count limits, and total uncompressed
 * byte limits. Supports early termination when `onEntry` returns `false`.
 *
 * Time Complexity: O(N + B) up to early termination.
 * Space Complexity: O(1) beyond caller-provided `tarBytes` and current entry slice.
 *
 * @param tarBytes Uncompressed tar byte buffer (or prefix buffer when stopping early).
 * @param limits Maximum entries and uncompressed byte limits.
 * @param onEntry Callback invoked for each validated regular file entry.
 * @returns Summary of entries delivered, bytes read, and whether iteration stopped early.
 * @throws {KvpkgError} On malformed headers, traversal paths, forbidden entry types, or exceeded limits.
 */
export function streamParsePosixTar(
  tarBytes: Uint8Array,
  limits: TarParseLimits,
  onEntry: (
    header: TarEntryHeader,
    data: Uint8Array,
    index: number,
  ) => boolean | void,
): TarStreamParseResult {
  if (limits.maxEntries < 0 || limits.maxTotalUncompressedBytes < 0) {
    throw new KvpkgError(
      "INVALID_TAR",
      "Tar parse limits must be non-negative.",
    );
  }

  let offset = 0;
  let entriesRead = 0;
  let totalUncompressedBytes = 0;
  let headersProcessed = 0;
  const maxHeadersAllowed = Math.max(limits.maxEntries * 4 + 32, 64);

  let pendingPaxPath: string | undefined;
  let pendingGnuLongName: string | undefined;

  while (offset < tarBytes.length) {
    if (offset + TAR_BLOCK_SIZE > tarBytes.length) {
      throw new KvpkgError("INVALID_TAR", "Truncated tar header block.");
    }

    const header = tarBytes.subarray(offset, offset + TAR_BLOCK_SIZE);
    offset += TAR_BLOCK_SIZE;

    if (isZeroBlock(header)) {
      return {
        entriesRead,
        totalUncompressedBytes,
        stoppedEarly: false,
      };
    }

    headersProcessed += 1;
    if (headersProcessed > maxHeadersAllowed) {
      throw new KvpkgError(
        "ENTRY_LIMIT_EXCEEDED",
        "Tar header block count exceeded safety limit.",
      );
    }

    verifyHeaderChecksum(header);

    const magic = readNulTerminatedAscii(header, 257, 263);
    if (magic.length > 0 && !magic.startsWith("ustar")) {
      throw new KvpkgError(
        "INVALID_TAR",
        `Unsupported tar magic header: ${magic}`,
      );
    }

    const rawTypeByte = header[156] ?? 0;
    const typeflag = rawTypeByte === 0 ? "0" : String.fromCharCode(rawTypeByte);
    const mode = parseOctalField(header, 100, 108, "mode") & 0o777;
    const size = parseOctalField(header, 124, 136, "size");
    const linkname = readNulTerminatedAscii(header, 157, 257);

    if (linkname.length > 0) {
      throw new KvpkgError(
        "UNSUPPORTED_TAR_ENTRY",
        `Tar entry with non-empty linkname is forbidden: ${linkname}`,
      );
    }

    if (size > limits.maxTotalUncompressedBytes) {
      throw new KvpkgError(
        "DECOMPRESSION_BOMB",
        `Tar entry size ${size} exceeds limit ${limits.maxTotalUncompressedBytes}`,
      );
    }

    const paddedSize = Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    if (offset + paddedSize > tarBytes.length) {
      throw new KvpkgError(
        "INVALID_TAR",
        "Truncated tar entry payload beyond buffer bounds.",
      );
    }

    const payload = tarBytes.subarray(offset, offset + size);
    offset += paddedSize;

    if (typeflag === "x") {
      if (size > MAX_PAX_HEADER_BYTES) {
        throw new KvpkgError("INVALID_TAR", "PAX header exceeds maximum size.");
      }
      pendingPaxPath = parsePaxPath(payload);
      continue;
    }

    if (typeflag === "g") {
      if (size > MAX_PAX_HEADER_BYTES) {
        throw new KvpkgError(
          "INVALID_TAR",
          "PAX global header exceeds maximum size.",
        );
      }
      const globalPath = parsePaxPath(payload);
      if (globalPath !== undefined) {
        throw new KvpkgError(
          "INVALID_TAR",
          "Global PAX header must not override entry path.",
        );
      }
      continue;
    }

    if (typeflag === "L") {
      if (size > MAX_PAX_HEADER_BYTES) {
        throw new KvpkgError(
          "INVALID_TAR",
          "GNU LongName header exceeds maximum size.",
        );
      }
      try {
        pendingGnuLongName = trimTrailingNul(TEXT_DECODER.decode(payload));
      } catch {
        throw new KvpkgError("INVALID_TAR", "Invalid UTF-8 in GNU LongName.");
      }
      continue;
    }

    const headerName = readNulTerminatedAscii(header, 0, 100);
    const headerPrefix = readNulTerminatedAscii(header, 345, 500);
    const combinedUstarName =
      headerPrefix.length > 0 ? `${headerPrefix}/${headerName}` : headerName;
    const rawEntryPath =
      pendingPaxPath ?? pendingGnuLongName ?? combinedUstarName;
    pendingPaxPath = undefined;
    pendingGnuLongName = undefined;

    if (typeflag === "5") {
      const dirPathCandidate =
        rawEntryPath.endsWith("/") && rawEntryPath.length > 1
          ? rawEntryPath.slice(0, -1)
          : rawEntryPath;
      validateTarEntryPath(dirPathCandidate);
      continue;
    }

    if (typeflag !== "0") {
      throw new KvpkgError(
        "UNSUPPORTED_TAR_ENTRY",
        `Forbidden tar entry typeflag "${typeflag}" for path "${rawEntryPath}"`,
      );
    }

    const validatedPath = validateTarEntryPath(rawEntryPath);

    if (entriesRead + 1 > limits.maxEntries) {
      throw new KvpkgError(
        "ENTRY_LIMIT_EXCEEDED",
        `Tar archive exceeds maximum entry count (${limits.maxEntries}).`,
      );
    }

    if (totalUncompressedBytes + size > limits.maxTotalUncompressedBytes) {
      throw new KvpkgError(
        "DECOMPRESSION_BOMB",
        `Tar uncompressed bytes exceed limit (${limits.maxTotalUncompressedBytes}).`,
      );
    }

    const entryIndex = entriesRead;
    entriesRead += 1;
    totalUncompressedBytes += size;

    const shouldContinue = onEntry(
      {
        path: validatedPath,
        size,
        mode,
        typeflag: "0",
      },
      payload,
      entryIndex,
    );

    if (shouldContinue === false) {
      return {
        entriesRead,
        totalUncompressedBytes,
        stoppedEarly: true,
      };
    }
  }

  return {
    entriesRead,
    totalUncompressedBytes,
    stoppedEarly: false,
  };
}
