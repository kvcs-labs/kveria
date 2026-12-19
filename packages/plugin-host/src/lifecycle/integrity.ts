import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import type { LatticeLayerName } from "@kveria/core";
import { parsePluginContributesField } from "../host/contributes.ts";
import { PluginHostError, type PluginHostManifest } from "../host/types.ts";
import { KvpkgError } from "../kvpkg/errors.ts";
import type { KvpkgLockRecord } from "../kvpkg/kvpkg.ts";
import { validateTarEntryPath } from "../kvpkg/tar.ts";
import type {
  PluginIntegrityVerificationResult,
  PluginLifecycleErrorRecord,
  VerifyInstalledPluginOptions,
} from "./types.ts";

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const CHECKSUM_LINE_RE = /^([0-9a-fA-F]{64}) {2}(.+)$/;
const VALID_TRUST_LEVELS: ReadonlySet<string> = new Set([
  "official",
  "community",
  "local-unverified",
]);
const VALID_RUNTIMES: ReadonlySet<string> = new Set([
  "js-utility",
  "wasm",
  "sidecar",
  "remote",
]);
const VALID_KINDS: ReadonlySet<string> = new Set([
  "provider",
  "ingestor",
  "retriever",
  "workbench-panel",
]);
const MAX_ERROR_MESSAGE_LENGTH = 512;

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveConfinedRegularFile(
  resolvedInstallDir: string,
  installPrefix: string,
  relativePath: string,
): string {
  const candidate = resolve(resolvedInstallDir, relativePath);
  if (!candidate.startsWith(installPrefix)) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Installed plugin path escapes installDir: ${relativePath}`,
    );
  }
  if (!existsSync(candidate)) {
    throw new KvpkgError(
      "CHECKSUM_MISMATCH",
      `Missing installed plugin file: ${relativePath}`,
    );
  }
  const lstat = lstatSync(candidate);
  if (lstat.isSymbolicLink()) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Symbolic link is not permitted in installed plugin: ${relativePath}`,
    );
  }
  const realTarget = realpathSync(candidate);
  if (!realTarget.startsWith(installPrefix)) {
    throw new KvpkgError(
      "TAR_SLIP",
      `Resolved path escapes installDir: ${relativePath}`,
    );
  }
  if (!statSync(realTarget).isFile()) {
    throw new KvpkgError(
      "CHECKSUM_MISMATCH",
      `Expected regular file at ${relativePath}`,
    );
  }
  return realTarget;
}

function findUnexpectedInstalledEntries(
  resolvedInstallDir: string,
  listedFiles: ReadonlySet<string>,
): {
  readonly errorCode: "TAR_SLIP" | "CHECKSUM_MISMATCH";
  readonly errorMessage: string;
} | null {
  const scan = (
    currentDir: string,
    relPrefix: string,
  ): {
    readonly errorCode: "TAR_SLIP" | "CHECKSUM_MISMATCH";
    readonly errorMessage: string;
  } | null => {
    const names = readdirSync(currentDir).sort();
    for (const name of names) {
      const fullPath = join(currentDir, name);
      const relPath = relPrefix.length > 0 ? `${relPrefix}/${name}` : name;
      const entryStat = lstatSync(fullPath);
      if (entryStat.isSymbolicLink()) {
        return {
          errorCode: "TAR_SLIP",
          errorMessage: `Symbolic link is not permitted in installed plugin: ${relPath}`,
        };
      }
      if (entryStat.isDirectory()) {
        const nested = scan(fullPath, relPath);
        if (nested !== null) {
          return nested;
        }
        continue;
      }
      if (!entryStat.isFile()) {
        return {
          errorCode: "CHECKSUM_MISMATCH",
          errorMessage: `Unsupported non-regular file in installed plugin: ${relPath}`,
        };
      }
      if (relPath === ".kvpkg-lock.json" || relPath === "CHECKSUMS.sha256") {
        continue;
      }
      if (!listedFiles.has(relPath)) {
        return {
          errorCode: "CHECKSUM_MISMATCH",
          errorMessage: `Unlisted file in installed plugin: ${relPath}`,
        };
      }
    }
    return null;
  };
  return scan(resolvedInstallDir, "");
}

/**
 * Parses and validates `.kvpkg-lock.json` metadata from disk.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param rawJson UTF-8 contents of `.kvpkg-lock.json`.
 * @returns Validated `KvpkgLockRecord`.
 * @throws {KvpkgError} If JSON or required lock fields are invalid.
 */
export function parseKvpkgLockRecord(rawJson: string): KvpkgLockRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `Invalid .kvpkg-lock.json: ${msg}`,
    );
  }
  if (!isPlainObject(parsed)) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      ".kvpkg-lock.json must be a JSON object.",
    );
  }

  const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
  const version =
    typeof parsed.version === "string" ? parsed.version.trim() : "";
  const runtime =
    typeof parsed.runtime === "string" ? parsed.runtime.trim() : "";
  const bundleSha256 =
    typeof parsed.bundleSha256 === "string"
      ? parsed.bundleSha256.trim().toLowerCase()
      : "";
  const manifestSha256 =
    typeof parsed.manifestSha256 === "string"
      ? parsed.manifestSha256.trim().toLowerCase()
      : "";
  const checksumsSha256 =
    typeof parsed.checksumsSha256 === "string"
      ? parsed.checksumsSha256.trim().toLowerCase()
      : "";
  const trustLevel =
    typeof parsed.trustLevel === "string" ? parsed.trustLevel.trim() : "";
  const installedAt =
    typeof parsed.installedAt === "string" ? parsed.installedAt.trim() : "";

  if (id.length === 0 || version.length === 0) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      ".kvpkg-lock.json is missing id or version.",
    );
  }
  if (!VALID_RUNTIMES.has(runtime)) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `.kvpkg-lock.json has unsupported runtime: ${runtime}`,
    );
  }
  if (
    !SHA256_HEX_RE.test(bundleSha256) ||
    !SHA256_HEX_RE.test(manifestSha256) ||
    !SHA256_HEX_RE.test(checksumsSha256)
  ) {
    throw new KvpkgError(
      "CHECKSUM_MISMATCH",
      ".kvpkg-lock.json has invalid SHA-256 lock digests.",
    );
  }
  if (!VALID_TRUST_LEVELS.has(trustLevel)) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `.kvpkg-lock.json has invalid trustLevel: ${trustLevel}`,
    );
  }
  if (installedAt.length === 0) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      ".kvpkg-lock.json is missing installedAt.",
    );
  }

  return {
    id,
    version,
    runtime: runtime as KvpkgLockRecord["runtime"],
    bundleSha256,
    manifestSha256,
    checksumsSha256,
    trustLevel: trustLevel as KvpkgLockRecord["trustLevel"],
    installedAt,
  };
}

/**
 * Parses and validates an installed `manifest.json` payload.
 *
 * Time Complexity: O(C + N), where C is capability count and N is `networkAllow` length.
 * Space Complexity: O(C + N).
 *
 * @param rawJson UTF-8 contents of `manifest.json`.
 * @returns Validated `PluginHostManifest`.
 * @throws {KvpkgError} If JSON or manifest contract fields are invalid.
 */
export function parseInstalledPluginManifest(
  rawJson: string,
): PluginHostManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new KvpkgError("MANIFEST_INVALID", `Invalid manifest.json: ${msg}`);
  }
  if (!isPlainObject(parsed)) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      "manifest.json must be a JSON object.",
    );
  }

  const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
  const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
  const version =
    typeof parsed.version === "string" ? parsed.version.trim() : "";
  const kind = typeof parsed.kind === "string" ? parsed.kind.trim() : "";
  const runtime =
    parsed.runtime === undefined
      ? "js-utility"
      : typeof parsed.runtime === "string"
        ? parsed.runtime.trim()
        : "";
  const entryPoint =
    typeof parsed.entryPoint === "string" ? parsed.entryPoint : "";
  const minKveriaVersion =
    typeof parsed.minKveriaVersion === "string"
      ? parsed.minKveriaVersion.trim()
      : "";
  const license =
    typeof parsed.license === "string" ? parsed.license.trim() : "";

  if (
    id.length === 0 ||
    name.length === 0 ||
    version.length === 0 ||
    minKveriaVersion.length === 0 ||
    license.length === 0
  ) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      "manifest.json is missing required metadata fields.",
    );
  }
  if (!VALID_KINDS.has(kind)) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `Unsupported plugin kind in manifest.json: ${kind}`,
    );
  }
  if (!VALID_RUNTIMES.has(runtime)) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      `Unsupported plugin runtime in manifest.json: ${runtime}`,
    );
  }
  validateTarEntryPath(entryPoint);

  if (
    !Array.isArray(parsed.capabilities) ||
    !parsed.capabilities.every((cap) => typeof cap === "string")
  ) {
    throw new KvpkgError(
      "MANIFEST_INVALID",
      "manifest.json capabilities must be an array of strings.",
    );
  }

  let networkAllow: readonly string[] | undefined;
  if (parsed.networkAllow !== undefined) {
    if (
      !Array.isArray(parsed.networkAllow) ||
      !parsed.networkAllow.every((entry) => typeof entry === "string")
    ) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        "manifest.json networkAllow must be an array of strings.",
      );
    }
    networkAllow = [...parsed.networkAllow];
  }

  let platforms: readonly string[] | undefined;
  if (parsed.platforms !== undefined) {
    if (
      !Array.isArray(parsed.platforms) ||
      !parsed.platforms.every((entry) => typeof entry === "string")
    ) {
      throw new KvpkgError(
        "MANIFEST_INVALID",
        "manifest.json platforms must be an array of strings.",
      );
    }
    platforms = [...parsed.platforms];
  }

  const contributesContext = {
    declaredCapabilities: parsed.capabilities,
    ...(parsed.networkAllow !== undefined
      ? { networkAllow: parsed.networkAllow }
      : {}),
  };
  const contributes = parsePluginContributesField(
    parsed.contributes,
    "contributes",
    contributesContext,
  );
  const extensions = parsePluginContributesField(
    parsed.extensions,
    "extensions",
    contributesContext,
  );

  return {
    id,
    name,
    version,
    kind: kind as PluginHostManifest["kind"],
    runtime: runtime as PluginHostManifest["runtime"],
    ...(platforms !== undefined ? { platforms } : {}),
    entryPoint,
    minKveriaVersion,
    license,
    capabilities: [...parsed.capabilities],
    ...(networkAllow !== undefined ? { networkAllow } : {}),
    ...(contributes !== undefined ? { contributes } : {}),
    ...(extensions !== undefined ? { extensions } : {}),
  };
}

function parseChecksumsDocument(rawContent: string): Map<string, string> {
  const checksums = new Map<string, string>();
  const lines = rawContent.split(/\r?\n/);

  for (const line of lines) {
    if (line.length === 0) {
      continue;
    }
    const match = CHECKSUM_LINE_RE.exec(line);
    if (match === null) {
      throw new KvpkgError(
        "CHECKSUM_MISMATCH",
        `Malformed line in CHECKSUMS.sha256.`,
      );
    }
    const digest = (match[1] ?? "").toLowerCase();
    const rawPath = match[2] ?? "";
    const normalizedPath = validateTarEntryPath(rawPath);
    if (normalizedPath !== rawPath || normalizedPath === "CHECKSUMS.sha256") {
      throw new KvpkgError(
        "CHECKSUM_MISMATCH",
        `Invalid path entry in CHECKSUMS.sha256: ${rawPath}`,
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

  if (checksums.size === 0) {
    throw new KvpkgError(
      "CHECKSUMS_MISSING",
      "CHECKSUMS.sha256 must list at least manifest.json and entryPoint.",
    );
  }
  return checksums;
}

/**
 * Verifies an installed plugin directory strictly offline against `.kvpkg-lock.json`,
 * `manifest.json`, `CHECKSUMS.sha256`, and optional pinned bundle/manifest hashes.
 * Authenticates `CHECKSUMS.sha256` against the lockfile digest, requires
 * `manifest.json` coverage, rejects unlisted extra files, and rejects symlinks
 * or path escapes while performing zero network calls.
 *
 * Time Complexity: O(F + B), where F is listed files and B is total file bytes.
 * Space Complexity: O(F + max file size).
 *
 * @param installDir Installed plugin directory `<pluginsDir>/<id>/<version>`.
 * @param options Optional pinned bundle/manifest SHA-256 digests and raw `.kvpkg` bytes.
 * @returns Structured verification outcome (never throws on tampered/missing artifacts).
 */
export function verifyInstalledPluginOffline(
  installDir: string,
  options?: VerifyInstalledPluginOptions,
): PluginIntegrityVerificationResult {
  const fallbackPluginId = "unknown";
  const fallbackVersion = "unknown";

  try {
    if (!existsSync(installDir) || !statSync(installDir).isDirectory()) {
      return {
        valid: false,
        pluginId: fallbackPluginId,
        version: fallbackVersion,
        installDir,
        manifestSha256: "",
        bundleSha256: "",
        verifiedFileCount: 0,
        errorCode: "SOURCE_INVALID",
        errorMessage: `Plugin install directory does not exist: ${installDir}`,
      };
    }

    const resolvedInstallDir = realpathSync(installDir);
    const installPrefix = resolvedInstallDir.endsWith(sep)
      ? resolvedInstallDir
      : resolvedInstallDir + sep;

    const lockPath = resolveConfinedRegularFile(
      resolvedInstallDir,
      installPrefix,
      ".kvpkg-lock.json",
    );
    const lockRecord = parseKvpkgLockRecord(readFileSync(lockPath, "utf8"));

    if (options?.expectedBundleSha256 !== undefined) {
      const expectedBundle = options.expectedBundleSha256.trim().toLowerCase();
      if (
        !SHA256_HEX_RE.test(expectedBundle) ||
        expectedBundle !== lockRecord.bundleSha256
      ) {
        return {
          valid: false,
          pluginId: lockRecord.id,
          version: lockRecord.version,
          installDir: resolvedInstallDir,
          manifestSha256: lockRecord.manifestSha256,
          bundleSha256: lockRecord.bundleSha256,
          verifiedFileCount: 0,
          errorCode: "BUNDLE_HASH_MISMATCH",
          errorMessage: `Pinned bundle SHA-256 mismatch for plugin "${lockRecord.id}@${lockRecord.version}".`,
        };
      }
    }

    if (options?.bundleBytes !== undefined) {
      const actualBundleSha256 = sha256Hex(options.bundleBytes);
      if (actualBundleSha256 !== lockRecord.bundleSha256) {
        return {
          valid: false,
          pluginId: lockRecord.id,
          version: lockRecord.version,
          installDir: resolvedInstallDir,
          manifestSha256: lockRecord.manifestSha256,
          bundleSha256: lockRecord.bundleSha256,
          verifiedFileCount: 0,
          errorCode: "BUNDLE_HASH_MISMATCH",
          errorMessage: `Local .kvpkg bundle digest mismatch for plugin "${lockRecord.id}@${lockRecord.version}".`,
        };
      }
    }

    const manifestPath = resolveConfinedRegularFile(
      resolvedInstallDir,
      installPrefix,
      "manifest.json",
    );
    const manifestBytes = new Uint8Array(readFileSync(manifestPath));
    const actualManifestSha256 = sha256Hex(manifestBytes);

    if (actualManifestSha256 !== lockRecord.manifestSha256) {
      return {
        valid: false,
        pluginId: lockRecord.id,
        version: lockRecord.version,
        installDir: resolvedInstallDir,
        manifestSha256: actualManifestSha256,
        bundleSha256: lockRecord.bundleSha256,
        verifiedFileCount: 0,
        errorCode: "MANIFEST_HASH_MISMATCH",
        errorMessage: `Installed manifest.json SHA-256 mismatch against .kvpkg-lock.json for "${lockRecord.id}".`,
      };
    }

    if (options?.expectedManifestSha256 !== undefined) {
      const expectedManifest = options.expectedManifestSha256
        .trim()
        .toLowerCase();
      if (
        !SHA256_HEX_RE.test(expectedManifest) ||
        expectedManifest !== actualManifestSha256
      ) {
        return {
          valid: false,
          pluginId: lockRecord.id,
          version: lockRecord.version,
          installDir: resolvedInstallDir,
          manifestSha256: actualManifestSha256,
          bundleSha256: lockRecord.bundleSha256,
          verifiedFileCount: 0,
          errorCode: "MANIFEST_HASH_MISMATCH",
          errorMessage: `Pinned manifest SHA-256 mismatch for "${lockRecord.id}".`,
        };
      }
    }

    const manifest = parseInstalledPluginManifest(
      Buffer.from(manifestBytes).toString("utf8"),
    );
    const manifestRuntime = manifest.runtime ?? "js-utility";
    if (
      manifest.id !== lockRecord.id ||
      manifest.version !== lockRecord.version ||
      manifestRuntime !== lockRecord.runtime
    ) {
      return {
        valid: false,
        pluginId: lockRecord.id,
        version: lockRecord.version,
        installDir: resolvedInstallDir,
        manifestSha256: actualManifestSha256,
        bundleSha256: lockRecord.bundleSha256,
        verifiedFileCount: 0,
        errorCode: "MANIFEST_INVALID",
        errorMessage: `manifest.json identity mismatches .kvpkg-lock.json for "${lockRecord.id}".`,
      };
    }

    const checksumsPath = resolveConfinedRegularFile(
      resolvedInstallDir,
      installPrefix,
      "CHECKSUMS.sha256",
    );
    const checksumsBytes = new Uint8Array(readFileSync(checksumsPath));
    const actualChecksumsSha256 = sha256Hex(checksumsBytes);
    if (actualChecksumsSha256 !== lockRecord.checksumsSha256) {
      return {
        valid: false,
        pluginId: manifest.id,
        version: manifest.version,
        installDir: resolvedInstallDir,
        manifestSha256: actualManifestSha256,
        bundleSha256: lockRecord.bundleSha256,
        verifiedFileCount: 0,
        errorCode: "CHECKSUM_MISMATCH",
        errorMessage: `Installed CHECKSUMS.sha256 SHA-256 mismatch against .kvpkg-lock.json for "${manifest.id}".`,
      };
    }

    const checksums = parseChecksumsDocument(
      Buffer.from(checksumsBytes).toString("utf8"),
    );

    const checksummedManifest = checksums.get("manifest.json");
    if (checksummedManifest === undefined) {
      return {
        valid: false,
        pluginId: manifest.id,
        version: manifest.version,
        installDir: resolvedInstallDir,
        manifestSha256: actualManifestSha256,
        bundleSha256: lockRecord.bundleSha256,
        verifiedFileCount: 0,
        errorCode: "CHECKSUM_MISMATCH",
        errorMessage: `CHECKSUMS.sha256 is missing manifest.json coverage for "${manifest.id}".`,
      };
    }
    if (checksummedManifest !== actualManifestSha256) {
      return {
        valid: false,
        pluginId: manifest.id,
        version: manifest.version,
        installDir: resolvedInstallDir,
        manifestSha256: actualManifestSha256,
        bundleSha256: lockRecord.bundleSha256,
        verifiedFileCount: 0,
        errorCode: "CHECKSUM_MISMATCH",
        errorMessage: `CHECKSUMS.sha256 manifest.json digest mismatch for "${manifest.id}".`,
      };
    }

    const normalizedEntryPoint = validateTarEntryPath(manifest.entryPoint);
    if (!checksums.has(normalizedEntryPoint)) {
      return {
        valid: false,
        pluginId: manifest.id,
        version: manifest.version,
        installDir: resolvedInstallDir,
        manifestSha256: actualManifestSha256,
        bundleSha256: lockRecord.bundleSha256,
        verifiedFileCount: 0,
        errorCode: "CHECKSUM_MISMATCH",
        errorMessage: `CHECKSUMS.sha256 is missing declared entryPoint "${normalizedEntryPoint}" for "${manifest.id}".`,
      };
    }

    let verifiedFileCount = 0;
    for (const [relPath, expectedDigest] of checksums) {
      const filePath = resolveConfinedRegularFile(
        resolvedInstallDir,
        installPrefix,
        relPath,
      );
      const actualDigest = sha256Hex(new Uint8Array(readFileSync(filePath)));
      if (actualDigest !== expectedDigest) {
        return {
          valid: false,
          pluginId: manifest.id,
          version: manifest.version,
          installDir: resolvedInstallDir,
          manifestSha256: actualManifestSha256,
          bundleSha256: lockRecord.bundleSha256,
          verifiedFileCount,
          errorCode: "CHECKSUM_MISMATCH",
          errorMessage: `Offline checksum mismatch on "${relPath}" for plugin "${manifest.id}".`,
        };
      }
      verifiedFileCount += 1;
    }

    const unexpectedEntry = findUnexpectedInstalledEntries(
      resolvedInstallDir,
      new Set(checksums.keys()),
    );
    if (unexpectedEntry !== null) {
      return {
        valid: false,
        pluginId: manifest.id,
        version: manifest.version,
        installDir: resolvedInstallDir,
        manifestSha256: actualManifestSha256,
        bundleSha256: lockRecord.bundleSha256,
        verifiedFileCount,
        errorCode: unexpectedEntry.errorCode,
        errorMessage: unexpectedEntry.errorMessage,
      };
    }

    return {
      valid: true,
      pluginId: manifest.id,
      version: manifest.version,
      installDir: resolvedInstallDir,
      manifestSha256: actualManifestSha256,
      bundleSha256: lockRecord.bundleSha256,
      verifiedFileCount,
    };
  } catch (error) {
    const code =
      error instanceof KvpkgError
        ? error.code
        : error instanceof PluginHostError
          ? error.code
          : "INTEGRITY_VERIFICATION_FAILED";
    return {
      valid: false,
      pluginId: fallbackPluginId,
      version: fallbackVersion,
      installDir,
      manifestSha256: "",
      bundleSha256: "",
      verifiedFileCount: 0,
      errorCode: code,
      errorMessage: sanitizePluginDiagnosticMessage(
        error instanceof Error ? error.message : String(error),
      ),
    };
  }
}

/**
 * Redacts potential secrets, bearer tokens, URL userinfo, and control chars
 * from plugin diagnostic messages before persisting or surfacing to UI.
 *
 * Time Complexity: O(L), where L is message length.
 * Space Complexity: O(L).
 *
 * @param rawMessage Unsanitized error text.
 * @returns Sanitized single-line diagnostic string bounded to 512 characters.
 */
export function sanitizePluginDiagnosticMessage(rawMessage: string): string {
  const normalized = rawMessage
    .replaceAll(/[\r\n\t\0]+/g, " ")
    .replaceAll(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
    .replaceAll(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]")
    .replaceAll(
      /\b(api[_-]?key|token|secret|password)\s*[:=]\s*[^\s,;]+/gi,
      "$1=[REDACTED]",
    )
    .replaceAll(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/@\s]+@/g, "$1[REDACTED]@")
    .trim();

  if (normalized.length === 0) {
    return "Plugin lifecycle error.";
  }
  return normalized.length > MAX_ERROR_MESSAGE_LENGTH
    ? `${normalized.slice(0, MAX_ERROR_MESSAGE_LENGTH - 3)}...`
    : normalized;
}

/**
 * Converts an arbitrary error thrown during plugin verification, startup, or
 * handshake into a sanitized `PluginLifecycleErrorRecord`.
 *
 * Time Complexity: O(L), where L is error message length.
 * Space Complexity: O(L).
 *
 * @param error Unknown error value caught during isolated plugin execution.
 * @param timestamp ISO-8601 UTC timestamp string.
 * @returns Structured sanitized error record without stack traces or raw secrets.
 */
export function buildSanitizedPluginErrorRecord(
  error: unknown,
  timestamp: string,
): PluginLifecycleErrorRecord {
  let code = "LIFECYCLE_ERROR";
  let blockingLayer: LatticeLayerName | undefined;
  let reasonCode: string | undefined;
  let retryable = true;

  if (error instanceof PluginHostError) {
    code = error.code;
    blockingLayer = error.blockingLayer;
    reasonCode = error.reasonCode;
    retryable =
      error.code === "RUNTIME_TIMEOUT" ||
      error.code === "RUNTIME_CRASHED" ||
      error.code === "PLUGIN_UNHEALTHY";
  } else if (error instanceof KvpkgError) {
    code = error.code;
    retryable = false;
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  return {
    code,
    message: sanitizePluginDiagnosticMessage(rawMessage),
    ...(blockingLayer !== undefined ? { blockingLayer } : {}),
    ...(reasonCode !== undefined ? { reasonCode } : {}),
    timestamp,
    retryable,
  };
}
