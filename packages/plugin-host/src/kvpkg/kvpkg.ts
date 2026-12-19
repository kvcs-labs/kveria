import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import {
  compressKvpkgGzip,
  decompressKvpkgBounded,
  decompressKvpkgPrefix,
  detectKvpkgCompression,
  type KvpkgCompressionKind,
} from "./codec.ts";
import { parsePluginContributesField } from "./contributes-parser.ts";
import type { PluginHostContributes } from "../host/types.ts";
import { KvpkgError, type KvpkgErrorCode } from "./errors.ts";
import {
  encodePosixTar,
  streamParsePosixTar,
  type TarEntryHeader,
  type TarEntryInput,
  validateTarEntryPath,
} from "./tar.ts";

export { KvpkgError, type KvpkgErrorCode };

/** Default maximum uncompressed byte limit for standard `.kvpkg` archives (50 MiB). */
export const DEFAULT_KVPKG_MAX_BYTES = 50 * 1024 * 1024;

/** Maximum uncompressed byte limit for `sidecar` runtime `.kvpkg` archives (250 MiB). */
export const SIDECAR_KVPKG_MAX_BYTES = 250 * 1024 * 1024;

/** Default maximum number of regular file entries permitted in a `.kvpkg` archive. */
export const DEFAULT_KVPKG_MAX_ENTRIES = 2048;

/** Default maximum decompression expansion ratio before aborting as a bomb. */
export const DEFAULT_KVPKG_MAX_COMPRESSION_RATIO = 100;

const DEFAULT_PREVIEW_HEADER_BYTES = 1024 * 1024;
const PEEK_MANIFEST_BYTES = 256 * 1024;
const MANIFEST_PATH = "manifest.json";
const CHECKSUMS_PATH = "CHECKSUMS.sha256";

const PLUGIN_ID_RE = /^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/;
const CHECKSUM_LINE_RE = /^([0-9a-fA-F]{64}) {2}(.+)$/;

const VALID_KINDS: ReadonlySet<string> = new Set([
  "provider",
  "ingestor",
  "retriever",
  "workbench-panel",
]);

const VALID_RUNTIMES: ReadonlySet<string> = new Set([
  "js-utility",
  "wasm",
  "sidecar",
  "remote",
]);

const VALID_CAPABILITIES: ReadonlySet<string> = new Set([
  "vault:read",
  "vault:write",
  "llm:complete",
  "llm:embed",
  "network:outbound",
  "pty:spawn",
  "ui:panel",
  "ui:theme",
  "process:spawn",
]);

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder("utf-8", { fatal: true });

/** Provenance trust tier assigned to a verified `.kvpkg` package. */
export type KvpkgTrustLevel = "official" | "community" | "local-unverified";

/** Supported plugin execution runtime identifiers declared in `manifest.json`. */
export type KvpkgRuntime = "js-utility" | "wasm" | "sidecar" | "remote";

/** Supported plugin role categories declared in `manifest.json`. */
export type KvpkgPluginKind =
  "provider" | "ingestor" | "retriever" | "workbench-panel";

/** Canonical capability identifiers declared in `manifest.json`. */
export type KvpkgCapabilityName =
  | "vault:read"
  | "vault:write"
  | "llm:complete"
  | "llm:embed"
  | "network:outbound"
  | "pty:spawn"
  | "ui:panel"
  | "ui:theme"
  | "process:spawn";

/** Self-contained manifest schema matching `@kveria/plugin-sdk`'s `PluginManifest`. */
export interface KvpkgManifestData {
  /** Reverse-DNS plugin identifier. */
  readonly id: string;
  /** Human-readable display name. */
  readonly name: string;
  /** Semantic version string. */
  readonly version: string;
  /** Functional plugin category. */
  readonly kind: KvpkgPluginKind;
  /** Execution runtime isolation mode (defaults to `"js-utility"`). */
  readonly runtime?: KvpkgRuntime;
  /** Supported OS/architecture platform targets. */
  readonly platforms?: readonly string[];
  /** Relative POSIX entry point inside the plugin archive. */
  readonly entryPoint: string;
  /** Minimum compatible Kveria core version. */
  readonly minKveriaVersion: string;
  /** SPDX license expression or `"PROPRIETARY"`. */
  readonly license: string;
  /** Declared capability identifiers required by the plugin. */
  readonly capabilities: readonly KvpkgCapabilityName[];
  /** Optional outbound network allowlist for `network:outbound` plugins. */
  readonly networkAllow?: readonly string[];
  /** Optional v0.1.0 extension contributions (`llmProviders`, `fileViewers`, `ingestors`, `tools`). */
  readonly contributes?: PluginHostContributes;
  /** Optional backwards-compatible alias of `contributes`. */
  readonly extensions?: PluginHostContributes;
}

/** Custom manifest validator hook compatible with `@kveria/plugin-sdk`'s `validatePluginManifest`. */
export type KvpkgManifestValidator = (manifest: KvpkgManifestData) => {
  readonly valid: boolean;
  readonly errors: readonly string[];
};

/** Optional safety ceilings overriding `.kvpkg` verification defaults. */
export interface KvpkgLimits {
  /** Override maximum uncompressed archive bytes. */
  readonly maxUncompressedBytes?: number;
  /** Override maximum regular file entry count. */
  readonly maxEntries?: number;
  /** Override maximum compression expansion ratio. */
  readonly maxCompressionRatio?: number;
}

/** Captured preview icon entry from an `O(1)` `.kvpkg` header inspection. */
export interface KvpkgIconPreview {
  /** Icon path inside the archive (`"icon.svg"` or `"icon.png"`). */
  readonly path: "icon.svg" | "icon.png";
  /** Raw icon file bytes. */
  readonly data: Uint8Array;
}

/** Lightweight metadata extracted from the first 2-3 entries of a `.kvpkg` bundle. */
export interface KvpkgPreview {
  /** Parsed and validated plugin manifest. */
  readonly manifest: KvpkgManifestData;
  /** Lowercase SHA-256 hex digest of `manifest.json`. */
  readonly manifestSha256: string;
  /** Lowercase SHA-256 hex digest of the compressed `.kvpkg` bundle. */
  readonly bundleSha256: string;
  /** Outer compression format detected from magic bytes. */
  readonly compression: KvpkgCompressionKind;
  /** Number of tar regular file entries inspected during preview. */
  readonly entriesRead: number;
  /** `true` if streaming stopped early before reaching EOF. */
  readonly stoppedEarly: boolean;
  /** Number of checksum entries declared in `CHECKSUMS.sha256`. */
  readonly checksumEntryCount: number;
  /** Optional plugin icon bytes when present as entry #3. */
  readonly icon?: KvpkgIconPreview;
}

/** Integrity-verified regular file entry extracted from a `.kvpkg` bundle. */
export interface KvpkgVerifiedEntry {
  /** Validated relative POSIX entry path. */
  readonly path: string;
  /** Uncompressed entry byte size. */
  readonly size: number;
  /** Normalized POSIX file mode (`0o755` or `0o644`). */
  readonly mode: number;
  /** Lowercase SHA-256 hex digest of `data`. */
  readonly sha256: string;
  /** Verified entry bytes. */
  readonly data: Uint8Array;
}

/** Full verification outcome returned by `verifyKvpkg`. */
export interface KvpkgVerificationResult {
  /** Validated plugin manifest object. */
  readonly manifest: KvpkgManifestData;
  /** Lowercase SHA-256 hex digest of `manifest.json`. */
  readonly manifestSha256: string;
  /** Lowercase SHA-256 hex digest of the compressed `.kvpkg` bundle. */
  readonly bundleSha256: string;
  /** Outer compression format detected from magic bytes. */
  readonly compression: KvpkgCompressionKind;
  /** Assigned trust classification for the verified package. */
  readonly trustLevel: KvpkgTrustLevel;
  /** Ordered list of all verified regular file entries in the bundle. */
  readonly entries: readonly KvpkgVerifiedEntry[];
}

/** Options accepted by `packKvpkgFromEntries` and `packKvpkgFromDirectory`. */
export interface PackKvpkgOptions {
  /** Optional external manifest validator hook (e.g. `validatePluginManifest`). */
  readonly validateManifest?: KvpkgManifestValidator;
}

/** Result returned by `packKvpkgFromEntries` and `packKvpkgFromDirectory`. */
export interface PackKvpkgResult {
  /** Deterministic gzip-compressed `.kvpkg` bundle bytes. */
  readonly bundleBytes: Uint8Array;
  /** Lowercase SHA-256 hex digest of `bundleBytes`. */
  readonly bundleSha256: string;
  /** Lowercase SHA-256 hex digest of `manifest.json`. */
  readonly manifestSha256: string;
  /** Validated manifest parsed from `manifest.json`. */
  readonly manifest: KvpkgManifestData;
  /** Total regular file entries packed (including `manifest.json` and `CHECKSUMS.sha256`). */
  readonly entryCount: number;
  /** Ordered relative POSIX entry paths written into the tar stream. */
  readonly entryPaths: readonly string[];
}

/** Options accepted by `verifyKvpkg`. */
export interface VerifyKvpkgOptions {
  /** Optional expected lowercase/uppercase SHA-256 digest of the `.kvpkg` bundle. */
  readonly expectedBundleSha256?: string;
  /** Trust classification recorded in the verification result (defaults to `"local-unverified"`). */
  readonly trustLevel?: KvpkgTrustLevel;
  /** Optional decompression and entry count safety limits. */
  readonly limits?: KvpkgLimits;
  /** Optional external manifest validator hook. */
  readonly validateManifest?: KvpkgManifestValidator;
}

/** Options accepted by `installKvpkgAtomically`. */
export interface InstallKvpkgOptions {
  /** Compressed `.kvpkg` bundle bytes to verify and install. */
  readonly bundleBytes: Uint8Array;
  /** Base plugins directory containing `<id>/<version>` installations. */
  readonly pluginsDir: string;
  /** Optional expected bundle SHA-256 digest checked prior to extraction. */
  readonly expectedBundleSha256?: string;
  /** Trust level persisted to `.kvpkg-lock.json` (defaults to `"local-unverified"`). */
  readonly trustLevel?: KvpkgTrustLevel;
  /** Whether to replace an existing `<pluginsDir>/<id>/<version>` installation. */
  readonly overwrite?: boolean;
  /** Optional decompression and entry count safety limits. */
  readonly limits?: KvpkgLimits;
  /** Optional external manifest validator hook. */
  readonly validateManifest?: KvpkgManifestValidator;
}

/** Lockfile record written to `.kvpkg-lock.json` inside each installed plugin version directory. */
export interface KvpkgLockRecord {
  /** Plugin reverse-DNS identifier. */
  readonly id: string;
  /** Installed plugin semantic version. */
  readonly version: string;
  /** Effective plugin execution runtime. */
  readonly runtime: KvpkgRuntime;
  /** Lowercase SHA-256 hex digest of the installed `.kvpkg` bundle. */
  readonly bundleSha256: string;
  /** Lowercase SHA-256 hex digest of `manifest.json`. */
  readonly manifestSha256: string;
  /** Lowercase SHA-256 hex digest of the installed `CHECKSUMS.sha256` document. */
  readonly checksumsSha256: string;
  /** Trust classification assigned at install time. */
  readonly trustLevel: KvpkgTrustLevel;
  /** ISO-8601 UTC timestamp when installation completed. */
  readonly installedAt: string;
}

/** Result returned by `installKvpkgAtomically`. */
export interface InstallKvpkgResult {
  /** Final atomic installation directory `<pluginsDir>/<id>/<version>`. */
  readonly installDir: string;
  /** Path to the written `.kvpkg-lock.json` inside `installDir`. */
  readonly lockFilePath: string;
  /** Parsed lockfile payload persisted on disk. */
  readonly lockRecord: KvpkgLockRecord;
  /** Full verification result produced before staging. */
  readonly verification: KvpkgVerificationResult;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function compareLexical(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function normalizePosixMode(mode: number | undefined): number {
  return mode !== undefined && (mode & 0o111) !== 0 ? 0o755 : 0o644;
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function parseAndValidateManifest(
  manifestBytes: Uint8Array,
  externalValidator?: KvpkgManifestValidator,
): KvpkgManifestData {
  let rawJson: string;
  try {
    rawJson = TEXT_DECODER.decode(manifestBytes);
  } catch {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      "manifest.json is not valid UTF-8.",
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `manifest.json is not valid JSON: ${message}`,
    );
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      "manifest.json must be a JSON object.",
    );
  }

  const record = parsed as Record<string, unknown>;
  const errors: string[] = [];

  if (typeof record.id !== "string" || !PLUGIN_ID_RE.test(record.id)) {
    errors.push(`Invalid reverse-DNS plugin id: ${String(record.id)}`);
  }
  if (typeof record.name !== "string" || record.name.trim().length === 0) {
    errors.push("Plugin name must be a non-empty string.");
  }
  if (typeof record.version !== "string" || !SEMVER_RE.test(record.version)) {
    errors.push(`Invalid semver version: ${String(record.version)}`);
  }
  if (
    typeof record.minKveriaVersion !== "string" ||
    !SEMVER_RE.test(record.minKveriaVersion)
  ) {
    errors.push(
      `Invalid semver minKveriaVersion: ${String(record.minKveriaVersion)}`,
    );
  }
  if (typeof record.kind !== "string" || !VALID_KINDS.has(record.kind)) {
    errors.push(`Unsupported plugin kind: ${String(record.kind)}`);
  }

  const runtime = record.runtime === undefined ? "js-utility" : record.runtime;
  if (typeof runtime !== "string" || !VALID_RUNTIMES.has(runtime)) {
    errors.push(`Unsupported plugin runtime: ${String(record.runtime)}`);
  }

  if (record.platforms !== undefined && !isStringArray(record.platforms)) {
    errors.push("platforms must be an array of strings when present.");
  }

  if (typeof record.entryPoint !== "string") {
    errors.push("entryPoint must be a string.");
  } else {
    try {
      validateTarEntryPath(record.entryPoint);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`Invalid entryPoint: ${msg}`);
    }
  }

  if (
    typeof record.license !== "string" ||
    record.license.trim().length === 0
  ) {
    errors.push("license must be a non-empty string.");
  }

  if (!isStringArray(record.capabilities)) {
    errors.push("capabilities must be an array of capability strings.");
  } else {
    const seenCaps = new Set<string>();
    for (const cap of record.capabilities) {
      if (!VALID_CAPABILITIES.has(cap)) {
        errors.push(`Unknown capability declared: ${cap}`);
      } else if (seenCaps.has(cap)) {
        errors.push(`Duplicate capability declared: ${cap}`);
      } else {
        seenCaps.add(cap);
      }
    }

    if (runtime === "sidecar" && !seenCaps.has("process:spawn")) {
      errors.push(
        'Sidecar runtime plugins must declare the "process:spawn" capability.',
      );
    }
    if (seenCaps.has("process:spawn") && runtime !== "sidecar") {
      const runtimeLabel =
        typeof runtime === "string" ? runtime : typeof runtime;
      errors.push(
        `Capability "process:spawn" is only permitted for "sidecar" runtime plugins (got "${runtimeLabel}").`,
      );
    }
    if (runtime === "remote") {
      if (!seenCaps.has("network:outbound")) {
        errors.push(
          'Remote runtime plugins must declare the "network:outbound" capability.',
        );
      }
      if (
        !isStringArray(record.networkAllow) ||
        record.networkAllow.length === 0
      ) {
        errors.push(
          "Remote runtime plugins must specify a non-empty networkAllow allowlist.",
        );
      }
    }
    if (
      record.networkAllow !== undefined &&
      (!isStringArray(record.networkAllow) ||
        (record.networkAllow.length > 0 && !seenCaps.has("network:outbound")))
    ) {
      errors.push(
        'networkAllow must be a string array and requires the "network:outbound" capability.',
      );
    }
  }

  const contributesContext = {
    ...(Array.isArray(record.capabilities) &&
    record.capabilities.every((item) => typeof item === "string")
      ? { declaredCapabilities: record.capabilities as readonly string[] }
      : {}),
    ...(Array.isArray(record.networkAllow) &&
    record.networkAllow.every((item) => typeof item === "string")
      ? { networkAllow: record.networkAllow as readonly string[] }
      : {}),
  };
  if (record.contributes !== undefined) {
    parsePluginContributesField(
      record.contributes,
      "contributes",
      contributesContext,
    );
  }
  if (record.extensions !== undefined) {
    parsePluginContributesField(
      record.extensions,
      "extensions",
      contributesContext,
    );
  }

  if (errors.length > 0) {
    throw new KvpkgError("MANIFEST_INVALID", errors.join(" "));
  }

  const manifest = parsed as KvpkgManifestData;
  if (externalValidator !== undefined) {
    const report = externalValidator(manifest);
    if (!report.valid) {
      throw new KvpkgError("MANIFEST_INVALID", report.errors.join(" "));
    }
  }

  return manifest;
}

function parseChecksumsFile(checksumBytes: Uint8Array): Map<string, string> {
  let content: string;
  try {
    content = TEXT_DECODER.decode(checksumBytes);
  } catch {
    throw new KvpkgError(
      "CHECKSUM_MISMATCH",
      "CHECKSUMS.sha256 is not valid UTF-8.",
    );
  }

  const lines = content.split(/\r?\n/);
  const checksums = new Map<string, string>();

  for (const rawLine of lines) {
    if (rawLine.length === 0) {
      continue;
    }
    const match = CHECKSUM_LINE_RE.exec(rawLine);
    if (match === null) {
      throw new KvpkgError(
        "CHECKSUM_MISMATCH",
        `Malformed line in CHECKSUMS.sha256: ${rawLine}`,
      );
    }
    const digest = (match[1] ?? "").toLowerCase();
    const rawPath = match[2] ?? "";
    const normalizedPath = validateTarEntryPath(rawPath);
    if (normalizedPath !== rawPath) {
      throw new KvpkgError(
        "CHECKSUM_MISMATCH",
        `Non-canonical path in CHECKSUMS.sha256: ${rawPath}`,
      );
    }
    if (normalizedPath === CHECKSUMS_PATH) {
      throw new KvpkgError(
        "CHECKSUM_MISMATCH",
        "CHECKSUMS.sha256 must not list itself.",
      );
    }
    if (checksums.has(normalizedPath)) {
      throw new KvpkgError(
        "CHECKSUM_MISMATCH",
        `Duplicate path in CHECKSUMS.sha256: ${normalizedPath}`,
      );
    }
    checksums.set(normalizedPath, digest);
  }

  return checksums;
}

function entrySortRank(path: string): number {
  if (path === MANIFEST_PATH) {
    return 0;
  }
  if (path === CHECKSUMS_PATH) {
    return 1;
  }
  if (path === "icon.svg" || path === "icon.png") {
    return 2;
  }
  if (path === "LICENSE") {
    return 3;
  }
  if (path === "README.md") {
    return 4;
  }
  return 5;
}

function orderKvpkgEntries(entries: readonly TarEntryInput[]): TarEntryInput[] {
  return [...entries].sort((a, b) => {
    const rankDiff = entrySortRank(a.path) - entrySortRank(b.path);
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return compareLexical(a.path, b.path);
  });
}

/**
 * Packs validated file entries into a deterministic, gzip-compressed `.kvpkg`
 * archive with `manifest.json` at position 0, regenerated `CHECKSUMS.sha256`
 * at position 1, and canonical entry ordering for `O(1)` preview extraction.
 *
 * Time Complexity: O(N log N + B), where N is entry count and B is total bytes.
 * Space Complexity: O(N + B).
 *
 * @param entries Raw input file entries to include in the `.kvpkg` bundle.
 * @param options Optional packing options including an external manifest validator.
 * @returns Deterministic `.kvpkg` bytes, bundle/manifest digests, and ordered paths.
 * @throws {KvpkgError} If `manifest.json` is missing/invalid, paths fail safety checks, or `entryPoint` is missing.
 */
export function packKvpkgFromEntries(
  entries: readonly TarEntryInput[],
  options?: PackKvpkgOptions,
): PackKvpkgResult {
  const seenPaths = new Set<string>();
  const normalizedEntries: TarEntryInput[] = [];
  let manifestEntry: TarEntryInput | undefined;

  for (const entry of entries) {
    const normalizedPath = validateTarEntryPath(entry.path);
    if (normalizedPath === CHECKSUMS_PATH) {
      // Regenerate CHECKSUMS.sha256 deterministically from actual payloads.
      continue;
    }
    if (seenPaths.has(normalizedPath)) {
      throw new KvpkgError(
        "SOURCE_INVALID",
        `Duplicate entry path in pack input: ${normalizedPath}`,
      );
    }
    seenPaths.add(normalizedPath);
    const normalized: TarEntryInput = {
      path: normalizedPath,
      data: entry.data,
      mode: normalizePosixMode(entry.mode),
    };
    if (normalizedPath === MANIFEST_PATH) {
      manifestEntry = normalized;
    }
    normalizedEntries.push(normalized);
  }

  if (manifestEntry === undefined) {
    throw new KvpkgError(
      "MANIFEST_MISSING",
      "Plugin package is missing required manifest.json.",
    );
  }

  const manifest = parseAndValidateManifest(
    manifestEntry.data,
    options?.validateManifest,
  );
  const normalizedEntryPoint = validateTarEntryPath(manifest.entryPoint);
  if (!seenPaths.has(normalizedEntryPoint)) {
    throw new KvpkgError(
      "ENTRYPOINT_MISSING",
      `Declared entryPoint "${normalizedEntryPoint}" is missing from package entries.`,
    );
  }

  const checksumTargetEntries = [...normalizedEntries].sort((a, b) =>
    compareLexical(a.path, b.path),
  );
  const checksumLines = checksumTargetEntries.map(
    (entry) => `${sha256Hex(entry.data)}  ${entry.path}\n`,
  );
  const checksumBytes = TEXT_ENCODER.encode(checksumLines.join(""));

  const allEntries: TarEntryInput[] = [
    ...normalizedEntries,
    {
      path: CHECKSUMS_PATH,
      data: checksumBytes,
      mode: 0o644,
    },
  ];

  const orderedEntries = orderKvpkgEntries(allEntries);
  const tarBytes = encodePosixTar(orderedEntries);
  const bundleBytes = compressKvpkgGzip(tarBytes);

  return {
    bundleBytes,
    bundleSha256: sha256Hex(bundleBytes),
    manifestSha256: sha256Hex(manifestEntry.data),
    manifest,
    entryCount: orderedEntries.length,
    entryPaths: orderedEntries.map((entry) => entry.path),
  };
}

/**
 * Recursively packs a local plugin directory into a deterministic `.kvpkg`
 * archive. Every entry is resolved through `realpathSync` and confined to the
 * canonical source directory with a separator-aware prefix check: symlinks
 * (files or directories) whose canonical target escapes the source directory
 * are rejected with `SOURCE_INVALID`, while internal symlinks resolve to their
 * target content and directory symlinks pointing at already visited canonical
 * directories are skipped to prevent loops. Preserves executable bits
 * (`0o755` vs `0o644`) and regenerates `CHECKSUMS.sha256`.
 *
 * Time Complexity: O(N log N + B), where N is files visited and B is total bytes.
 * Space Complexity: O(N + B).
 *
 * @param sourceDir Local plugin directory path containing `manifest.json`.
 * @param options Optional packing options including an external manifest validator.
 * @returns Deterministic `.kvpkg` bytes, bundle/manifest digests, and ordered paths.
 * @throws {KvpkgError} If `sourceDir` is unreadable, contains broken/escaping symlinks, or fails manifest checks.
 */
export function packKvpkgFromDirectory(
  sourceDir: string,
  options?: PackKvpkgOptions,
): PackKvpkgResult {
  if (!existsSync(sourceDir)) {
    throw new KvpkgError(
      "SOURCE_INVALID",
      `Source directory does not exist: ${sourceDir}`,
    );
  }
  const rootStat = statSync(sourceDir);
  if (!rootStat.isDirectory()) {
    throw new KvpkgError(
      "SOURCE_INVALID",
      `Source path is not a directory: ${sourceDir}`,
    );
  }

  const canonicalRoot = realpathSync(sourceDir);
  const canonicalRootPrefix = canonicalRoot.endsWith(sep)
    ? canonicalRoot
    : canonicalRoot + sep;
  const isWithinCanonicalRoot = (realTarget: string): boolean =>
    realTarget === canonicalRoot || realTarget.startsWith(canonicalRootPrefix);

  const visitedDirs = new Set<string>([canonicalRoot]);
  const collected: TarEntryInput[] = [];

  const walk = (currentDir: string, relPrefix: string): void => {
    const names = readdirSync(currentDir).sort(compareLexical);
    for (const name of names) {
      const fullPath = join(currentDir, name);
      const relPath = relPrefix.length > 0 ? `${relPrefix}/${name}` : name;
      const entryLstat = lstatSync(fullPath);

      let realTarget: string;
      try {
        realTarget = realpathSync(fullPath);
      } catch {
        throw new KvpkgError(
          "SOURCE_INVALID",
          entryLstat.isSymbolicLink()
            ? `Broken symbolic link encountered at ${relPath}`
            : `Unable to resolve path inside source directory: ${relPath}`,
        );
      }

      if (!isWithinCanonicalRoot(realTarget)) {
        throw new KvpkgError(
          "SOURCE_INVALID",
          `Symbolic link escapes source directory at ${relPath}`,
        );
      }

      const targetStat = statSync(realTarget);

      if (targetStat.isDirectory()) {
        if (visitedDirs.has(realTarget)) {
          continue;
        }
        visitedDirs.add(realTarget);
        walk(fullPath, relPath);
        continue;
      }

      if (!targetStat.isFile()) {
        continue;
      }

      if (relPath === CHECKSUMS_PATH) {
        continue;
      }

      const data = new Uint8Array(readFileSync(realTarget));
      collected.push({
        path: relPath,
        data,
        mode: normalizePosixMode(targetStat.mode),
      });
    }
  };

  walk(sourceDir, "");
  return packKvpkgFromEntries(collected, options);
}

/**
 * Performs an `O(1)` header preview on a `.kvpkg` bundle by decompressing only
 * a bounded leading prefix and halting tar streaming immediately after reading
 * `manifest.json` (0), `CHECKSUMS.sha256` (1), and optional icon (2).
 *
 * Time Complexity: O(P), bounded by `maxHeaderBytes` (default 1 MiB).
 * Space Complexity: O(P).
 *
 * @param bundleBytes Compressed `.kvpkg` bundle bytes.
 * @param options Optional preview byte cap and external manifest validator.
 * @returns Preview metadata including manifest, digests, icon bytes, and early-stop status.
 * @throws {KvpkgError} On invalid magic, invalid entry ordering, or malformed manifest/checksums.
 */
export async function previewKvpkg(
  bundleBytes: Uint8Array,
  options?: {
    readonly maxHeaderBytes?: number;
    readonly validateManifest?: KvpkgManifestValidator;
  },
): Promise<KvpkgPreview> {
  const maxHeaderBytes =
    options?.maxHeaderBytes ?? DEFAULT_PREVIEW_HEADER_BYTES;
  const bundleSha256 = sha256Hex(bundleBytes);
  const compression = detectKvpkgCompression(bundleBytes);
  const prefixBytes = await decompressKvpkgPrefix(bundleBytes, maxHeaderBytes);

  let manifest: KvpkgManifestData | undefined;
  let manifestSha256: string | undefined;
  let checksumEntryCount = 0;
  let hasChecksums = false;
  let icon: KvpkgIconPreview | undefined;

  const parseResult = streamParsePosixTar(
    prefixBytes,
    {
      maxEntries: 3,
      maxTotalUncompressedBytes: maxHeaderBytes,
    },
    (header: TarEntryHeader, data: Uint8Array, index: number) => {
      if (index === 0) {
        if (header.path !== MANIFEST_PATH) {
          throw new KvpkgError(
            "INVALID_ORDER",
            `Expected "${MANIFEST_PATH}" as entry #0, got "${header.path}".`,
          );
        }
        manifest = parseAndValidateManifest(data, options?.validateManifest);
        manifestSha256 = sha256Hex(data);
        return true;
      }

      if (index === 1) {
        if (header.path !== CHECKSUMS_PATH) {
          throw new KvpkgError(
            "INVALID_ORDER",
            `Expected "${CHECKSUMS_PATH}" as entry #1, got "${header.path}".`,
          );
        }
        const checksumMap = parseChecksumsFile(data);
        checksumEntryCount = checksumMap.size;
        hasChecksums = true;
        return true;
      }

      if (header.path === "icon.svg" || header.path === "icon.png") {
        icon = {
          path: header.path,
          data: new Uint8Array(data),
        };
      }
      return false;
    },
  );

  if (manifest === undefined || manifestSha256 === undefined) {
    throw new KvpkgError(
      "MANIFEST_MISSING",
      "Preview failed: manifest.json is missing from archive.",
    );
  }
  if (!hasChecksums) {
    throw new KvpkgError(
      "CHECKSUMS_MISSING",
      "Preview failed: CHECKSUMS.sha256 is missing from archive.",
    );
  }

  return {
    manifest,
    manifestSha256,
    bundleSha256,
    compression,
    entriesRead: parseResult.entriesRead,
    stoppedEarly: parseResult.stoppedEarly,
    checksumEntryCount,
    ...(icon !== undefined ? { icon } : {}),
  };
}

async function resolveVerifiedByteLimit(
  bundleBytes: Uint8Array,
  explicitMaxBytes: number | undefined,
  externalValidator?: KvpkgManifestValidator,
): Promise<number> {
  if (explicitMaxBytes !== undefined) {
    return explicitMaxBytes;
  }

  const prefixBytes = await decompressKvpkgPrefix(
    bundleBytes,
    PEEK_MANIFEST_BYTES,
  );
  let detectedLimit = DEFAULT_KVPKG_MAX_BYTES;

  try {
    streamParsePosixTar(
      prefixBytes,
      {
        maxEntries: 1,
        maxTotalUncompressedBytes: PEEK_MANIFEST_BYTES,
      },
      (header, data, index) => {
        if (index === 0 && header.path === MANIFEST_PATH) {
          const manifest = parseAndValidateManifest(data, externalValidator);
          if (manifest.runtime === "sidecar") {
            detectedLimit = SIDECAR_KVPKG_MAX_BYTES;
          }
        }
        return false;
      },
    );
  } catch (error) {
    // Allow full bounded pass to emit authoritative tar/order errors unless
    // the error already indicates a clear manifest failure.
    if (error instanceof KvpkgError && error.code === "MANIFEST_INVALID") {
      throw error;
    }
  }

  return detectedLimit;
}

/**
 * Performs full cryptographic, structural, and decompression-bomb verification
 * of a `.kvpkg` bundle before any filesystem write occurs.
 *
 * Time Complexity: O(N + B), where N is entry count and B is uncompressed bytes.
 * Space Complexity: O(N + B).
 *
 * @param bundleBytes Compressed `.kvpkg` archive bytes.
 * @param options Verification options including expected digest, limits, and manifest hook.
 * @returns Full verification result containing validated manifest and verified file buffers.
 * @throws {KvpkgError} On hash mismatch, compression bomb, traversal, invalid order, or tamper detection.
 */
export async function verifyKvpkg(
  bundleBytes: Uint8Array,
  options?: VerifyKvpkgOptions,
): Promise<KvpkgVerificationResult> {
  const bundleSha256 = sha256Hex(bundleBytes);
  if (options?.expectedBundleSha256 !== undefined) {
    const expected = options.expectedBundleSha256.trim().toLowerCase();
    if (expected !== bundleSha256) {
      throw new KvpkgError(
        "BUNDLE_HASH_MISMATCH",
        `Bundle SHA-256 mismatch: expected ${expected}, got ${bundleSha256}.`,
      );
    }
  }

  const compression = detectKvpkgCompression(bundleBytes);
  const maxUncompressedBytes = await resolveVerifiedByteLimit(
    bundleBytes,
    options?.limits?.maxUncompressedBytes,
    options?.validateManifest,
  );
  const maxEntries = options?.limits?.maxEntries ?? DEFAULT_KVPKG_MAX_ENTRIES;
  const maxCompressionRatio =
    options?.limits?.maxCompressionRatio ?? DEFAULT_KVPKG_MAX_COMPRESSION_RATIO;

  const tarBytes = await decompressKvpkgBounded(bundleBytes, {
    maxUncompressedBytes,
    maxCompressionRatio,
  });

  let manifest: KvpkgManifestData | undefined;
  let manifestSha256: string | undefined;
  let checksumMap: Map<string, string> | undefined;
  const matchedChecksumPaths = new Set<string>();
  const seenPaths = new Set<string>();
  const verifiedEntries: KvpkgVerifiedEntry[] = [];

  streamParsePosixTar(
    tarBytes,
    {
      maxEntries,
      maxTotalUncompressedBytes: maxUncompressedBytes,
    },
    (header: TarEntryHeader, data: Uint8Array, index: number) => {
      if (seenPaths.has(header.path)) {
        throw new KvpkgError(
          "INVALID_TAR",
          `Duplicate tar entry path: ${header.path}`,
        );
      }
      seenPaths.add(header.path);

      const entryCopy = new Uint8Array(data);
      const entrySha256 = sha256Hex(entryCopy);
      const normalizedMode = normalizePosixMode(header.mode);

      if (index === 0) {
        if (header.path !== MANIFEST_PATH) {
          throw new KvpkgError(
            "INVALID_ORDER",
            `Expected "${MANIFEST_PATH}" as entry #0, got "${header.path}".`,
          );
        }
        manifest = parseAndValidateManifest(
          entryCopy,
          options?.validateManifest,
        );
        manifestSha256 = entrySha256;
      } else if (index === 1) {
        if (header.path !== CHECKSUMS_PATH) {
          throw new KvpkgError(
            "INVALID_ORDER",
            `Expected "${CHECKSUMS_PATH}" as entry #1, got "${header.path}".`,
          );
        }
        checksumMap = parseChecksumsFile(entryCopy);
      } else {
        if (checksumMap === undefined) {
          throw new KvpkgError(
            "CHECKSUMS_MISSING",
            "CHECKSUMS.sha256 must precede payload entries.",
          );
        }
        const expectedDigest = checksumMap.get(header.path);
        if (expectedDigest === undefined) {
          throw new KvpkgError(
            "CHECKSUM_MISMATCH",
            `Missing checksum entry in CHECKSUMS.sha256 for "${header.path}".`,
          );
        }
        if (expectedDigest !== entrySha256) {
          throw new KvpkgError(
            "CHECKSUM_MISMATCH",
            `SHA-256 mismatch for "${header.path}": expected ${expectedDigest}, got ${entrySha256}.`,
          );
        }
        matchedChecksumPaths.add(header.path);
      }

      verifiedEntries.push({
        path: header.path,
        size: entryCopy.length,
        mode: normalizedMode,
        sha256: entrySha256,
        data: entryCopy,
      });
    },
  );

  if (manifest === undefined || manifestSha256 === undefined) {
    throw new KvpkgError(
      "MANIFEST_MISSING",
      "Archive is missing required manifest.json.",
    );
  }
  if (checksumMap === undefined) {
    throw new KvpkgError(
      "CHECKSUMS_MISSING",
      "Archive is missing required CHECKSUMS.sha256.",
    );
  }

  const manifestChecksum = checksumMap.get(MANIFEST_PATH);
  if (manifestChecksum !== undefined) {
    if (manifestChecksum !== manifestSha256) {
      throw new KvpkgError(
        "CHECKSUM_MISMATCH",
        `SHA-256 mismatch for "${MANIFEST_PATH}": expected ${manifestChecksum}, got ${manifestSha256}.`,
      );
    }
    matchedChecksumPaths.add(MANIFEST_PATH);
  }

  if (matchedChecksumPaths.size !== checksumMap.size) {
    for (const listedPath of checksumMap.keys()) {
      if (!matchedChecksumPaths.has(listedPath)) {
        throw new KvpkgError(
          "CHECKSUM_MISMATCH",
          `CHECKSUMS.sha256 references missing archive entry "${listedPath}".`,
        );
      }
    }
  }

  const normalizedEntryPoint = validateTarEntryPath(manifest.entryPoint);
  if (!seenPaths.has(normalizedEntryPoint)) {
    throw new KvpkgError(
      "ENTRYPOINT_MISSING",
      `Declared entryPoint "${normalizedEntryPoint}" is missing from archive entries.`,
    );
  }

  return {
    manifest,
    manifestSha256,
    bundleSha256,
    compression,
    trustLevel: options?.trustLevel ?? "local-unverified",
    entries: verifiedEntries,
  };
}

/**
 * Verifies a `.kvpkg` bundle and installs it atomically into
 * `<pluginsDir>/<id>/<version>` via a temporary staging directory, writing
 * `.kvpkg-lock.json` and guaranteeing zero leftover staging state on error.
 *
 * Time Complexity: O(N + B), where N is entry count and B is uncompressed bytes.
 * Space Complexity: O(N + B).
 *
 * @param options Installation target, bundle bytes, trust posture, and verification options.
 * @returns Installation paths, written lockfile record, and verification summary.
 * @throws {KvpkgError} If verification fails, paths escape staging, or target exists without `overwrite`.
 */
export async function installKvpkgAtomically(
  options: InstallKvpkgOptions,
): Promise<InstallKvpkgResult> {
  const verification = await verifyKvpkg(options.bundleBytes, {
    expectedBundleSha256: options.expectedBundleSha256,
    trustLevel: options.trustLevel,
    limits: options.limits,
    validateManifest: options.validateManifest,
  });

  const basePluginsDir = resolve(options.pluginsDir);
  mkdirSync(basePluginsDir, { recursive: true });

  const pluginIdDir = resolve(basePluginsDir, verification.manifest.id);
  const installDir = resolve(pluginIdDir, verification.manifest.version);
  const basePrefix = basePluginsDir + sep;
  if (!installDir.startsWith(basePrefix)) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Resolved install directory escapes pluginsDir: ${installDir}`,
    );
  }

  const checksumsEntry = verification.entries.find(
    (entry) => entry.path === "CHECKSUMS.sha256",
  );
  if (checksumsEntry === undefined) {
    throw new KvpkgError(
      "CHECKSUMS_MISSING",
      "Verified bundle is missing required CHECKSUMS.sha256 entry.",
    );
  }
  const checksumsSha256 = sha256Hex(checksumsEntry.data);

  const stagingDir = mkdtempSync(join(basePluginsDir, ".staging-"));
  const stagingPrefix = resolve(stagingDir) + sep;

  try {
    for (const entry of verification.entries) {
      const resolvedTarget = resolve(stagingDir, entry.path);
      if (!resolvedTarget.startsWith(stagingPrefix)) {
        throw new KvpkgError(
          "TAR_SLIP",
          `Entry path escapes staging directory: ${entry.path}`,
        );
      }
      mkdirSync(dirname(resolvedTarget), { recursive: true });
      writeFileSync(resolvedTarget, entry.data);
      chmodSync(resolvedTarget, (entry.mode & 0o111) !== 0 ? 0o755 : 0o644);
    }

    const lockRecord: KvpkgLockRecord = {
      id: verification.manifest.id,
      version: verification.manifest.version,
      runtime: verification.manifest.runtime ?? "js-utility",
      bundleSha256: verification.bundleSha256,
      manifestSha256: verification.manifestSha256,
      checksumsSha256,
      trustLevel: verification.trustLevel,
      installedAt: new Date().toISOString(),
    };

    const stagingLockPath = resolve(stagingDir, ".kvpkg-lock.json");
    if (!stagingLockPath.startsWith(stagingPrefix)) {
      throw new KvpkgError(
        "TAR_SLIP",
        "Resolved lockfile path escapes staging directory.",
      );
    }
    writeFileSync(
      stagingLockPath,
      `${JSON.stringify(lockRecord, null, 2)}\n`,
      "utf8",
    );
    chmodSync(stagingLockPath, 0o644);

    mkdirSync(pluginIdDir, { recursive: true });
    if (existsSync(installDir)) {
      if (options.overwrite !== true) {
        throw new KvpkgError(
          "TARGET_EXISTS",
          `Plugin ${verification.manifest.id}@${verification.manifest.version} is already installed at ${installDir}.`,
        );
      }
      rmSync(installDir, { recursive: true, force: true });
    }

    renameSync(stagingDir, installDir);

    return {
      installDir,
      lockFilePath: join(installDir, ".kvpkg-lock.json"),
      lockRecord,
      verification,
    };
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }
}
