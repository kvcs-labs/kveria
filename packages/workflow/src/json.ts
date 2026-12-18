import { WorkflowError } from "./errors.ts";
import type { WorkflowJsonValue } from "./types.ts";

/**
 * Computes the UTF-8 byte length of a string across browser and Node runtimes.
 *
 * Complexity: Time `O(N)` in string length, Space `O(N)`.
 *
 * @param value UTF-16 string to measure.
 * @returns Encoded UTF-8 byte length.
 */
export function workflowUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * Serializes a JSON-compatible workflow value deterministically with sorted
 * object keys and no whitespace.
 *
 * Complexity: Time `O(N log N)` over value size `N` including key sorting,
 * Space `O(N)`.
 *
 * @param value JSON-compatible workflow value.
 * @returns Canonical JSON text.
 * @throws {WorkflowError} If a non-finite number is encountered.
 */
export function canonicalWorkflowJson(value: WorkflowJsonValue): string {
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new WorkflowError(
        "VALIDATION_ERROR",
        "Workflow JSON cannot contain non-finite numbers.",
      );
    }
    return JSON.stringify(value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalWorkflowJson(item)).join(",")}]`;
  }
  const record = value as Readonly<Record<string, WorkflowJsonValue>>;
  const keys = Object.keys(record).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${keys
    .map(
      (key) =>
        `${JSON.stringify(key)}:${canonicalWorkflowJson(record[key] ?? null)}`,
    )
    .join(",")}}`;
}

/**
 * Compares two workflow JSON values using deterministic canonical encoding.
 *
 * @param left First JSON value.
 * @param right Second JSON value.
 * @returns `true` when both values serialize identically.
 */
export function workflowJsonEquals(
  left: WorkflowJsonValue,
  right: WorkflowJsonValue,
): boolean {
  return canonicalWorkflowJson(left) === canonicalWorkflowJson(right);
}

/**
 * Computes a lowercase hexadecimal SHA-256 digest of a UTF-8 string using the
 * cross-runtime Web Crypto API.
 *
 * Complexity: Time `O(N)` in input bytes, Space `O(N)`.
 *
 * @param text UTF-8 text to hash.
 * @returns Lowercase 64-character SHA-256 hex digest.
 * @throws {WorkflowError} If Web Crypto is unavailable in the current runtime.
 */
export async function sha256HexText(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) {
    throw new WorkflowError(
      "INTERNAL_ERROR",
      "Web Crypto SHA-256 is unavailable in this runtime.",
    );
  }
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Normalizes a numeric seed to an unsigned 32-bit integer.
 *
 * @param seed Candidate numeric seed.
 * @returns Unsigned 32-bit integer seed.
 * @throws {WorkflowError} If `seed` is not a finite integer.
 */
export function normalizeWorkflowSeed(seed: number): number {
  if (!Number.isFinite(seed) || !Number.isInteger(seed)) {
    throw new WorkflowError(
      "VALIDATION_ERROR",
      "Workflow seed must be a finite integer.",
    );
  }
  return seed >>> 0;
}

/**
 * Creates a deterministic Mulberry32 PRNG for a numeric seed.
 *
 * Complexity: Time `O(1)` per generated value, Space `O(1)`.
 *
 * @param seed Non-negative integer seed.
 * @returns Deterministic pseudo-random generator yielding values in `[0, 1)`.
 */
export function createSeededRandom(seed: number): () => number {
  let state = normalizeWorkflowSeed(seed);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministically derives a child seed from a base seed and stable scope key
 * using 32-bit FNV-1a mixing.
 *
 * Complexity: Time `O(K)` in key length, Space `O(1)`.
 *
 * @param baseSeed Base integer seed.
 * @param scopeKey Stable node scope key.
 * @returns Derived unsigned 32-bit integer seed.
 */
export function deriveWorkflowSeed(baseSeed: number, scopeKey: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < scopeKey.length; index += 1) {
    hash ^= scopeKey.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash ^ normalizeWorkflowSeed(baseSeed)) >>> 0) >>> 0;
}

/**
 * Clamps a preview string to a bounded character count with a truncation suffix.
 *
 * @param value Source string.
 * @param maxChars Maximum retained characters.
 * @returns Bounded preview text.
 */
export function truncateWorkflowPreview(
  value: string,
  maxChars: number,
): string {
  if (maxChars <= 0) {
    return "";
  }
  if (value.length <= maxChars) {
    return value;
  }
  const suffix = "...(truncated)";
  if (maxChars <= suffix.length) {
    return value.slice(0, maxChars);
  }
  return `${value.slice(0, maxChars - suffix.length)}${suffix}`;
}

/**
 * Returns whether a value is a non-null non-array plain record.
 *
 * @param value Candidate value.
 * @returns `true` for plain record values.
 */
export function isPlainWorkflowRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
