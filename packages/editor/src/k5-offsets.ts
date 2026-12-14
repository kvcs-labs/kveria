/**
 * Pure TypeScript UTF-8 <-> UTF-16 offset mapping and synchronous SHA-256
 * verification utilities for KVCS K-5 evidence spans inside browser/Electron
 * CodeMirror 6 buffers (zero `node:*` imports).
 */

/** KVCS K-5 grounded citation span using UTF-8 byte offsets. */
export interface K5CitationSpan {
  readonly charStart: number;
  readonly charEnd: number;
  readonly quote: string;
  readonly quoteSha256: string;
  readonly docId?: string;
  readonly blockId?: string | null;
}

/** CodeMirror / JavaScript UTF-16 character index range `[from, to)`. */
export interface EditorRange {
  readonly from: number;
  readonly to: number;
}

/** Verification outcome returned when checking a K-5 span against document text. */
export interface K5SpanVerificationResult {
  readonly valid: boolean;
  readonly range: EditorRange | null;
  readonly actualQuote: string;
  readonly actualSha256: string;
  readonly reason:
    "ok" | "invalid-span-bounds" | "quote-mismatch" | "hash-mismatch";
}

const utf8Encoder = new TextEncoder();

const SHA256_INITIAL_HASH = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19,
]);

const SHA256_ROUND_CONSTANTS = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function measureCodePointUtf8Bytes(
  text: string,
  index: number,
): { readonly utf16Step: number; readonly utf8Bytes: number } {
  const code = text.charCodeAt(index);
  if (code < 0x80) {
    return { utf16Step: 1, utf8Bytes: 1 };
  }
  if (code < 0x800) {
    return { utf16Step: 1, utf8Bytes: 2 };
  }
  if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
    const low = text.charCodeAt(index + 1);
    if (low >= 0xdc00 && low <= 0xdfff) {
      return { utf16Step: 2, utf8Bytes: 4 };
    }
  }
  return { utf16Step: 1, utf8Bytes: 3 };
}

/**
 * Computes the exact UTF-8 byte length of a JavaScript UTF-16 string in O(1) extra space.
 *
 * Time Complexity: O(N), where N is `text.length`.
 * Space Complexity: O(1).
 *
 * @param text Input string.
 * @returns Total byte count when encoded as UTF-8.
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    const step = measureCodePointUtf8Bytes(text, i);
    bytes += step.utf8Bytes;
    i += step.utf16Step;
  }
  return bytes;
}

/**
 * Converts a UTF-8 byte offset into a safe UTF-16 code-unit index suitable for
 * JavaScript strings and CodeMirror 6 selections. Clamps out-of-bounds offsets
 * and snaps mid-codepoint byte positions back to the containing character boundary.
 *
 * Time Complexity: O(N), where N is `text.length`.
 * Space Complexity: O(1).
 *
 * @param text Source UTF-16 string.
 * @param byteOffset Target UTF-8 byte offset.
 * @returns Safe UTF-16 index in `[0, text.length]`.
 */
export function utf8OffsetToUtf16(text: string, byteOffset: number): number {
  if (!Number.isFinite(byteOffset) || byteOffset <= 0) {
    return 0;
  }
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    const step = measureCodePointUtf8Bytes(text, i);
    if (bytes + step.utf8Bytes > byteOffset) {
      return i;
    }
    bytes += step.utf8Bytes;
    i += step.utf16Step;
    if (bytes === byteOffset) {
      return i;
    }
  }
  return text.length;
}

/**
 * Converts a UTF-16 JS/CodeMirror character index into an exact UTF-8 byte offset.
 * Clamps out-of-bounds indices and snaps mid-surrogate positions to the start
 * of the surrogate pair.
 *
 * Time Complexity: O(N), where N is `min(charIndex, text.length)`.
 * Space Complexity: O(1).
 *
 * @param text Source UTF-16 string.
 * @param charIndex UTF-16 code-unit index.
 * @returns Exact UTF-8 byte offset.
 */
export function utf16OffsetToUtf8(text: string, charIndex: number): number {
  if (!Number.isFinite(charIndex) || charIndex <= 0) {
    return 0;
  }
  const target = Math.min(Math.floor(charIndex), text.length);
  let bytes = 0;
  let i = 0;
  while (i < target) {
    const step = measureCodePointUtf8Bytes(text, i);
    if (i + step.utf16Step > target) {
      break;
    }
    bytes += step.utf8Bytes;
    i += step.utf16Step;
  }
  return bytes;
}

/**
 * Slices a substring using KVCS K-5 UTF-8 byte offsets `[charStart, charEnd)`.
 * Returns an empty string when bounds are non-integer, empty, or out of range.
 *
 * @param text Full source text.
 * @param charStart Inclusive UTF-8 byte start offset.
 * @param charEnd Exclusive UTF-8 byte end offset.
 * @returns Sliced UTF-16 substring covering `[charStart, charEnd)`.
 */
export function sliceUtf8Span(
  text: string,
  charStart: number,
  charEnd: number,
): string {
  if (
    !Number.isInteger(charStart) ||
    !Number.isInteger(charEnd) ||
    charStart < 0 ||
    charEnd <= charStart
  ) {
    return "";
  }
  const totalBytes = utf8ByteLength(text);
  if (charStart >= totalBytes) {
    return "";
  }
  const clampedEnd = Math.min(charEnd, totalBytes);
  const from = utf8OffsetToUtf16(text, charStart);
  const to = utf8OffsetToUtf16(text, clampedEnd);
  if (to <= from) {
    return "";
  }
  return text.slice(from, to);
}

/**
 * Computes a deterministic synchronous SHA-256 digest over the UTF-8 encoding
 * of `text` using pure TypeScript (FIPS 180-4, zero `node:crypto` dependency).
 *
 * Time Complexity: O(B), where B is UTF-8 byte length of `text`.
 * Space Complexity: O(B) for padded message buffer.
 *
 * @param text Input string to hash as UTF-8.
 * @returns Lowercase 64-character hexadecimal SHA-256 digest.
 */
export function computeUtf8Sha256Hex(text: string): string {
  const input = utf8Encoder.encode(text);
  const bitLen = input.length * 8;
  const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(input);
  padded[input.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLength - 8, highBits, false);
  view.setUint32(paddedLength - 4, lowBits, false);

  const hash = new Uint32Array(SHA256_INITIAL_HASH);
  const schedule = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      schedule[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = schedule[i - 15] ?? 0;
      const w2 = schedule[i - 2] ?? 0;
      const s0 = rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10);
      schedule[i] =
        ((schedule[i - 16] ?? 0) + s0 + (schedule[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = hash[0] ?? 0;
    let b = hash[1] ?? 0;
    let c = hash[2] ?? 0;
    let d = hash[3] ?? 0;
    let e = hash[4] ?? 0;
    let f = hash[5] ?? 0;
    let g = hash[6] ?? 0;
    let h = hash[7] ?? 0;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 =
        (h +
          s1 +
          ch +
          (SHA256_ROUND_CONSTANTS[i] ?? 0) +
          (schedule[i] ?? 0)) >>>
        0;
      const s0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = ((hash[0] ?? 0) + a) >>> 0;
    hash[1] = ((hash[1] ?? 0) + b) >>> 0;
    hash[2] = ((hash[2] ?? 0) + c) >>> 0;
    hash[3] = ((hash[3] ?? 0) + d) >>> 0;
    hash[4] = ((hash[4] ?? 0) + e) >>> 0;
    hash[5] = ((hash[5] ?? 0) + f) >>> 0;
    hash[6] = ((hash[6] ?? 0) + g) >>> 0;
    hash[7] = ((hash[7] ?? 0) + h) >>> 0;
  }

  let hex = "";
  for (let i = 0; i < 8; i += 1) {
    hex += (hash[i] ?? 0).toString(16).padStart(8, "0");
  }
  return hex;
}

/**
 * Maps a KVCS K-5 citation span (`charStart`/`charEnd` in UTF-8 bytes) onto
 * an exact CodeMirror UTF-16 editor range `[from, to)`. Returns `null` when
 * offsets are out of bounds or fall mid-codepoint.
 *
 * @param docText Full UTF-16 document buffer text.
 * @param span K-5 citation span record.
 * @returns Validated `[from, to)` editor range or `null`.
 */
export function mapK5SpanToEditorRange(
  docText: string,
  span: Pick<K5CitationSpan, "charStart" | "charEnd">,
): EditorRange | null {
  if (
    !Number.isInteger(span.charStart) ||
    !Number.isInteger(span.charEnd) ||
    span.charStart < 0 ||
    span.charEnd <= span.charStart
  ) {
    return null;
  }
  const totalBytes = utf8ByteLength(docText);
  if (span.charEnd > totalBytes) {
    return null;
  }
  const from = utf8OffsetToUtf16(docText, span.charStart);
  const to = utf8OffsetToUtf16(docText, span.charEnd);
  if (
    to <= from ||
    utf16OffsetToUtf8(docText, from) !== span.charStart ||
    utf16OffsetToUtf8(docText, to) !== span.charEnd
  ) {
    return null;
  }
  return { from, to };
}

/**
 * Verifies a K-5 citation span against the live document buffer by checking
 * UTF-8 boundary alignment, exact excerpt equality, and UTF-8 SHA-256 digest.
 *
 * @param docText Full UTF-16 document buffer text.
 * @param span Citation span to verify.
 * @returns Structured verification result with failure reason when invalid.
 */
export function verifyK5CitationSpan(
  docText: string,
  span: K5CitationSpan,
): K5SpanVerificationResult {
  const range = mapK5SpanToEditorRange(docText, span);
  if (range === null) {
    return {
      valid: false,
      range: null,
      actualQuote: "",
      actualSha256: "",
      reason: "invalid-span-bounds",
    };
  }
  const actualQuote = docText.slice(range.from, range.to);
  const actualSha256 = computeUtf8Sha256Hex(actualQuote);
  if (actualQuote !== span.quote) {
    return {
      valid: false,
      range,
      actualQuote,
      actualSha256,
      reason: "quote-mismatch",
    };
  }
  const expectedSha256 = span.quoteSha256.trim().toLowerCase();
  if (actualSha256 !== expectedSha256) {
    return {
      valid: false,
      range,
      actualQuote,
      actualSha256,
      reason: "hash-mismatch",
    };
  }
  return {
    valid: true,
    range,
    actualQuote,
    actualSha256,
    reason: "ok",
  };
}
