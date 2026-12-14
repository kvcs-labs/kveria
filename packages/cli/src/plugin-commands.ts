import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { resolveKveriaPaths, type EnvMap } from "@kveria/core";
import {
  KvpkgError,
  installKvpkgAtomically,
  packKvpkgFromDirectory,
  verifyKvpkg,
  type InstallKvpkgResult,
  type KvpkgCapabilityName,
  type KvpkgManifestData,
  type KvpkgPluginKind,
  type KvpkgRuntime,
  type KvpkgTrustLevel,
  type KvpkgVerificationResult,
  type PackKvpkgResult,
} from "@kveria/plugin-host";
import { validatePluginManifest } from "@kveria/plugin-sdk";
import { readFlagValue } from "./flag-utils.ts";
import type { CliExecutionResult } from "./types.ts";

const SHA256_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

const PACK_USAGE =
  "Usage: kveria plugin pack [dir] [-o|--output <file.kvpkg>] [--json]";
const VERIFY_USAGE =
  "Usage: kveria plugin verify <file.kvpkg> [--expected-sha256 <hex>] [--json]";
const INSTALL_USAGE =
  "Usage: kveria plugin install <file.kvpkg> [--plugins-dir <dir>] [--force] [--expected-sha256 <hex>] [--json]";
const PLUGIN_USAGE = [
  "Usage:",
  `  ${PACK_USAGE.replace("Usage: ", "")}`,
  `  ${VERIFY_USAGE.replace("Usage: ", "")}`,
  `  ${INSTALL_USAGE.replace("Usage: ", "")}`,
].join("\n");

/** Subcommand identifiers supported under `kveria plugin`. */
export type PluginCliAction = "pack" | "verify" | "install" | "plugin";

/** Structured error payload emitted on `stderr` when `--json` is enabled. */
export interface PluginCliErrorReport {
  /** Always `false` for failed CLI executions. */
  readonly ok: false;
  /** Plugin subcommand or dispatcher that produced the error. */
  readonly action: PluginCliAction;
  /** Machine-readable error code and human-readable diagnostic message. */
  readonly error: {
    /** Stable error code (`KvpkgErrorCode`, `"INVALID_ARGUMENT"`, etc.). */
    readonly code: string;
    /** Diagnostic description explaining the failure. */
    readonly message: string;
  };
}

/** Deterministic JSON report emitted by `kveria plugin pack --json`. */
export interface PluginPackJsonReport {
  /** Always `true` when packing succeeds. */
  readonly ok: true;
  /** Subcommand identifier (`"pack"`). */
  readonly action: "pack";
  /** Resolved absolute source directory path that was packed. */
  readonly sourceDir: string;
  /** Resolved absolute destination `.kvpkg` file path written on disk. */
  readonly outputPath: string;
  /** Reverse-DNS plugin identifier from `manifest.json`. */
  readonly id: string;
  /** Human-readable plugin name from `manifest.json`. */
  readonly name: string;
  /** Semantic version string from `manifest.json`. */
  readonly version: string;
  /** Plugin category declared in `manifest.json`. */
  readonly kind: KvpkgPluginKind;
  /** Effective execution runtime (`"js-utility"` when omitted in manifest). */
  readonly runtime: KvpkgRuntime;
  /** Lowercase SHA-256 hex digest of the generated `.kvpkg` bundle. */
  readonly bundleSha256: string;
  /** Lowercase SHA-256 hex digest of `manifest.json`. */
  readonly manifestSha256: string;
  /** Compressed `.kvpkg` bundle byte size. */
  readonly bundleBytes: number;
  /** Total archive entries packed (including `manifest.json` and `CHECKSUMS.sha256`). */
  readonly entryCount: number;
  /** Ordered relative POSIX entry paths stored in the tar stream. */
  readonly entryPaths: readonly string[];
}

/** Per-entry summary included in `kveria plugin verify --json`. */
export interface PluginVerifyEntrySummary {
  /** Validated relative POSIX entry path inside the `.kvpkg` archive. */
  readonly path: string;
  /** Uncompressed entry byte size. */
  readonly size: number;
  /** Normalized POSIX permission bits formatted as an octal string (e.g. `"0644"`). */
  readonly mode: string;
  /** Lowercase SHA-256 hex digest of the entry bytes. */
  readonly sha256: string;
}

/** Deterministic JSON report emitted by `kveria plugin verify --json`. */
export interface PluginVerifyJsonReport {
  /** Always `true` when verification succeeds. */
  readonly ok: true;
  /** Subcommand identifier (`"verify"`). */
  readonly action: "verify";
  /** Resolved absolute path of the verified `.kvpkg` file. */
  readonly bundlePath: string;
  /** Validated plugin manifest object extracted from entry #0. */
  readonly manifest: KvpkgManifestData;
  /** Lowercase SHA-256 hex digest of the compressed `.kvpkg` bundle. */
  readonly bundleSha256: string;
  /** Lowercase SHA-256 hex digest of `manifest.json`. */
  readonly manifestSha256: string;
  /** Detected outer compression format (`"gzip"` or `"zstd"`). */
  readonly compression: string;
  /** Provenance trust classification assigned during verification. */
  readonly trustLevel: KvpkgTrustLevel;
  /** Compressed `.kvpkg` bundle size in bytes. */
  readonly bundleBytes: number;
  /** Number of verified regular file entries in the archive. */
  readonly fileCount: number;
  /** Sum of uncompressed entry sizes in bytes. */
  readonly totalBytes: number;
  /** Declared capabilities requested by the plugin manifest. */
  readonly capabilities: readonly KvpkgCapabilityName[];
  /** Ordered list of verified archive entries with sizes, modes, and digests. */
  readonly entries: readonly PluginVerifyEntrySummary[];
}

/** Deterministic JSON report emitted by `kveria plugin install --json`. */
export interface PluginInstallJsonReport {
  /** Always `true` when installation succeeds. */
  readonly ok: true;
  /** Subcommand identifier (`"install"`). */
  readonly action: "install";
  /** Resolved absolute path of the installed `.kvpkg` bundle file. */
  readonly bundlePath: string;
  /** Resolved base plugins directory containing `<id>/<version>`. */
  readonly pluginsDir: string;
  /** Final atomic installation directory `<pluginsDir>/<id>/<version>`. */
  readonly installDir: string;
  /** Path to `.kvpkg-lock.json` written inside `installDir`. */
  readonly lockFilePath: string;
  /** Reverse-DNS plugin identifier from `.kvpkg-lock.json`. */
  readonly id: string;
  /** Human-readable plugin name from `manifest.json`. */
  readonly name: string;
  /** Installed semantic version string. */
  readonly version: string;
  /** Plugin category declared in `manifest.json`. */
  readonly kind: KvpkgPluginKind;
  /** Effective execution runtime recorded in `.kvpkg-lock.json`. */
  readonly runtime: KvpkgRuntime;
  /** Trust classification persisted in `.kvpkg-lock.json`. */
  readonly trustLevel: KvpkgTrustLevel;
  /** Lowercase SHA-256 hex digest of the installed `.kvpkg` bundle. */
  readonly bundleSha256: string;
  /** Lowercase SHA-256 hex digest of `manifest.json`. */
  readonly manifestSha256: string;
  /** ISO-8601 UTC timestamp when atomic installation completed. */
  readonly installedAt: string;
  /** Number of installed regular file entries from the archive. */
  readonly fileCount: number;
  /** Total uncompressed byte size of installed archive entries. */
  readonly totalBytes: number;
  /** Declared capabilities requested by the plugin manifest. */
  readonly capabilities: readonly KvpkgCapabilityName[];
}

interface ValueFlagSpec {
  readonly key: string;
  readonly names: readonly string[];
  readonly emptyMessage: string;
  readonly normalize?: (rawValue: string) => string;
}

interface PluginArgParseSpec {
  readonly action: PluginCliAction;
  readonly usage: string;
  readonly positional: {
    readonly label: string;
    readonly required: boolean;
    readonly emptyMessage: string;
  };
  readonly booleanFlags?: readonly string[];
  readonly valueFlags?: readonly ValueFlagSpec[];
}

type PluginArgParseResult =
  | {
      readonly kind: "ok";
      readonly asJson: boolean;
      readonly positional: string | undefined;
      readonly booleans: ReadonlySet<string>;
      readonly values: ReadonlyMap<string, string>;
    }
  | { readonly kind: "done"; readonly result: CliExecutionResult };

function formatPluginError(
  action: PluginCliAction,
  code: string,
  message: string,
  asJson: boolean,
  usage?: string,
): CliExecutionResult {
  if (asJson) {
    const payload: PluginCliErrorReport = {
      ok: false,
      action,
      error: {
        code,
        message,
      },
    };
    return {
      exitCode: 1,
      stdout: "",
      stderr: `${JSON.stringify(payload, null, 2)}\n`,
    };
  }

  const stderr =
    usage !== undefined
      ? `[${code}] ${message}\n${usage}\n`
      : `[${code}] ${message}\n`;
  return { exitCode: 1, stdout: "", stderr };
}

function classifyPluginError(error: unknown): {
  readonly code: string;
  readonly message: string;
} {
  if (error instanceof KvpkgError) {
    return { code: error.code, message: error.message };
  }
  return {
    code: "PLUGIN_ERROR",
    message: error instanceof Error ? error.message : String(error),
  };
}

function buildDefaultKvpkgFilename(manifest: KvpkgManifestData): string {
  const safeId = manifest.id.replace(/[^a-zA-Z0-9._-]/g, "-");
  const safeVersion = manifest.version.replace(/[^a-zA-Z0-9._-]/g, "-");
  return `${safeId}-${safeVersion}.kvpkg`;
}

function parseExpectedSha256(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!SHA256_HEX_PATTERN.test(trimmed)) {
    throw new Error(
      "Flag --expected-sha256 requires a 64-character hexadecimal SHA-256 digest.",
    );
  }
  return trimmed.toLowerCase();
}

function matchValueFlag(
  arg: string,
  valueFlags: readonly ValueFlagSpec[],
): { readonly spec: ValueFlagSpec; readonly matchedName: string } | undefined {
  for (const spec of valueFlags) {
    for (const name of spec.names) {
      if (arg === name || arg.startsWith(`${name}=`)) {
        return { spec, matchedName: name };
      }
    }
  }
  return undefined;
}

function parsePluginSubcommandArgs(
  args: readonly string[],
  spec: PluginArgParseSpec,
): PluginArgParseResult {
  const asJson = args.includes("--json");
  const booleanSet = new Set(spec.booleanFlags ?? []);
  const valueFlags = spec.valueFlags ?? [];
  const booleans = new Set<string>();
  const values = new Map<string, string>();
  let positional: string | undefined;

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--help" || arg === "-h") {
        return {
          kind: "done",
          result: { exitCode: 0, stdout: `${spec.usage}\n`, stderr: "" },
        };
      }
      if (arg === "--json") {
        continue;
      }
      if (booleanSet.has(arg)) {
        booleans.add(arg);
        continue;
      }

      const matchedValueFlag = matchValueFlag(arg, valueFlags);
      if (matchedValueFlag !== undefined) {
        const parsed = readFlagValue(args, i, matchedValueFlag.matchedName);
        i = parsed.nextIndex;
        if (parsed.value.trim().length === 0) {
          return {
            kind: "done",
            result: formatPluginError(
              spec.action,
              "INVALID_ARGUMENT",
              matchedValueFlag.spec.emptyMessage,
              asJson,
              spec.usage,
            ),
          };
        }
        const normalized =
          matchedValueFlag.spec.normalize !== undefined
            ? matchedValueFlag.spec.normalize(parsed.value)
            : parsed.value;
        values.set(matchedValueFlag.spec.key, normalized);
        continue;
      }

      if (arg.startsWith("-")) {
        return {
          kind: "done",
          result: formatPluginError(
            spec.action,
            "INVALID_ARGUMENT",
            `Unknown option: ${arg}`,
            asJson,
            spec.usage,
          ),
        };
      }

      if (positional === undefined) {
        if (arg.trim().length === 0) {
          return {
            kind: "done",
            result: formatPluginError(
              spec.action,
              "INVALID_ARGUMENT",
              spec.positional.emptyMessage,
              asJson,
              spec.usage,
            ),
          };
        }
        positional = arg;
        continue;
      }

      return {
        kind: "done",
        result: formatPluginError(
          spec.action,
          "INVALID_ARGUMENT",
          `Unexpected argument: ${arg}`,
          asJson,
          spec.usage,
        ),
      };
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      kind: "done",
      result: formatPluginError(
        spec.action,
        "INVALID_ARGUMENT",
        message,
        asJson,
        spec.usage,
      ),
    };
  }

  if (spec.positional.required && positional === undefined) {
    return {
      kind: "done",
      result: formatPluginError(
        spec.action,
        "INVALID_ARGUMENT",
        `Missing required ${spec.positional.label} argument.`,
        asJson,
        spec.usage,
      ),
    };
  }

  return { kind: "ok", asJson, positional, booleans, values };
}

const EXPECTED_SHA256_FLAG: ValueFlagSpec = {
  key: "expectedSha256",
  names: ["--expected-sha256"],
  emptyMessage:
    "Flag --expected-sha256 requires a 64-character hexadecimal SHA-256 digest.",
  normalize: parseExpectedSha256,
};

function readBundleFileBytes(bundlePath: string): Uint8Array {
  if (!existsSync(bundlePath)) {
    throw new KvpkgError(
      "SOURCE_INVALID",
      `Plugin package file does not exist: ${bundlePath}`,
    );
  }
  const fileStat = statSync(bundlePath);
  if (!fileStat.isFile()) {
    throw new KvpkgError(
      "SOURCE_INVALID",
      `Plugin package path is not a regular file: ${bundlePath}`,
    );
  }
  return new Uint8Array(readFileSync(bundlePath));
}

function formatOctalMode(mode: number): string {
  return `0${(mode & 0o777).toString(8).padStart(3, "0")}`;
}

function computeTotalEntryBytes(
  entries: readonly { readonly size: number }[],
): number {
  let total = 0;
  for (const entry of entries) {
    total += entry.size;
  }
  return total;
}

function formatPackHumanReport(report: PluginPackJsonReport): string {
  const lines: string[] = [
    `Packed Plugin: ${report.id}@${report.version} (${report.name})`,
    `  Source: ${report.sourceDir}`,
    `  Output: ${report.outputPath}`,
    `  Kind: ${report.kind} | Runtime: ${report.runtime}`,
    `  Bundle Bytes: ${report.bundleBytes} | Entries: ${report.entryCount}`,
    `  Bundle SHA-256: ${report.bundleSha256}`,
    `  Manifest SHA-256: ${report.manifestSha256}`,
  ];
  return `${lines.join("\n")}\n`;
}

function formatVerifyHumanReport(report: PluginVerifyJsonReport): string {
  const { manifest } = report;
  const runtime = manifest.runtime ?? "js-utility";
  const capabilitiesText =
    report.capabilities.length > 0 ? report.capabilities.join(", ") : "none";
  const lines: string[] = [
    `Verified Plugin: ${manifest.id}@${manifest.version} (${manifest.name})`,
    `  Bundle: ${report.bundlePath}`,
    `  Kind: ${manifest.kind} | Runtime: ${runtime} | License: ${manifest.license} | Min Kveria: ${manifest.minKveriaVersion}`,
    `  Entry Point: ${manifest.entryPoint}`,
    `  Compression: ${report.compression} | Trust: ${report.trustLevel}`,
    `  Bundle Bytes: ${report.bundleBytes} | Total Uncompressed Bytes: ${report.totalBytes} | Files: ${report.fileCount}`,
    `  Bundle SHA-256: ${report.bundleSha256}`,
    `  Manifest SHA-256: ${report.manifestSha256}`,
    `  Capabilities: ${capabilitiesText}`,
  ];
  if (manifest.platforms !== undefined && manifest.platforms.length > 0) {
    lines.push(`  Platforms: ${manifest.platforms.join(", ")}`);
  }
  if (manifest.networkAllow !== undefined && manifest.networkAllow.length > 0) {
    lines.push(`  Network Allow: ${manifest.networkAllow.join(", ")}`);
  }
  return `${lines.join("\n")}\n`;
}

function formatInstallHumanReport(report: PluginInstallJsonReport): string {
  const capabilitiesText =
    report.capabilities.length > 0 ? report.capabilities.join(", ") : "none";
  const lines: string[] = [
    `Installed Plugin: ${report.id}@${report.version} (${report.name})`,
    `  Bundle: ${report.bundlePath}`,
    `  Install Directory: ${report.installDir}`,
    `  Lockfile: ${report.lockFilePath}`,
    `  Kind: ${report.kind} | Runtime: ${report.runtime} | Trust: ${report.trustLevel}`,
    `  Files: ${report.fileCount} | Total Uncompressed Bytes: ${report.totalBytes}`,
    `  Bundle SHA-256: ${report.bundleSha256}`,
    `  Manifest SHA-256: ${report.manifestSha256}`,
    `  Capabilities: ${capabilitiesText}`,
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * Executes `kveria plugin pack [dir] [-o|--output <file.kvpkg>] [--json]`.
 * Validates `manifest.json`, regenerates `CHECKSUMS.sha256`, and writes a
 * deterministic `.kvpkg` (`tar.gz`) archive using `@kveria/core`.
 *
 * @param args CLI arguments following `plugin pack`.
 * @param _env Environment variable overrides (reserved for uniform CLI dispatch).
 * @param cwd Working directory used to resolve relative input and default output paths.
 * @returns Exit code `0` with pack summary on success, or `1` with structured error.
 */
export function runPluginPackCommand(
  args: readonly string[],
  _env: EnvMap = process.env,
  cwd: string = process.cwd(),
): Promise<CliExecutionResult> {
  return Promise.resolve(executePluginPackCommand(args, cwd));
}

function executePluginPackCommand(
  args: readonly string[],
  cwd: string,
): CliExecutionResult {
  const parsed = parsePluginSubcommandArgs(args, {
    action: "pack",
    usage: PACK_USAGE,
    positional: {
      label: "[dir]",
      required: false,
      emptyMessage: "Plugin directory argument must be non-empty.",
    },
    valueFlags: [
      {
        key: "output",
        names: ["-o", "--output"],
        emptyMessage: "Flag -o/--output requires a non-empty output file path.",
      },
    ],
  });
  if (parsed.kind !== "ok") {
    return parsed.result;
  }

  const { asJson, positional: dirArg, values } = parsed;
  const outputArg = values.get("output");
  const sourceDir = resolve(cwd, dirArg ?? ".");

  let packed: PackKvpkgResult;
  try {
    packed = packKvpkgFromDirectory(sourceDir, {
      validateManifest: validatePluginManifest,
    });
  } catch (error: unknown) {
    const classified = classifyPluginError(error);
    return formatPluginError(
      "pack",
      classified.code,
      classified.message,
      asJson,
    );
  }

  const outputPath =
    outputArg !== undefined
      ? resolve(cwd, outputArg)
      : resolve(cwd, buildDefaultKvpkgFilename(packed.manifest));

  try {
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, packed.bundleBytes);
    chmodSync(outputPath, 0o644);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatPluginError(
      "pack",
      "IO_ERROR",
      `Failed to write bundle to ${outputPath}: ${message}`,
      asJson,
    );
  }

  const report: PluginPackJsonReport = {
    ok: true,
    action: "pack",
    sourceDir,
    outputPath,
    id: packed.manifest.id,
    name: packed.manifest.name,
    version: packed.manifest.version,
    kind: packed.manifest.kind,
    runtime: packed.manifest.runtime ?? "js-utility",
    bundleSha256: packed.bundleSha256,
    manifestSha256: packed.manifestSha256,
    bundleBytes: packed.bundleBytes.length,
    entryCount: packed.entryCount,
    entryPaths: packed.entryPaths,
  };

  const stdout = asJson
    ? `${JSON.stringify(report, null, 2)}\n`
    : formatPackHumanReport(report);

  return { exitCode: 0, stdout, stderr: "" };
}

/**
 * Executes `kveria plugin verify <file.kvpkg> [--expected-sha256 <hex>] [--json]`.
 * Performs offline magic-byte, Tar-Slip/symlink, decompression-bomb, manifest,
 * and `CHECKSUMS.sha256` verification without writing extracted files to disk.
 *
 * @param args CLI arguments following `plugin verify`.
 * @param _env Environment variable overrides (reserved for uniform CLI dispatch).
 * @param cwd Working directory used to resolve relative `<file.kvpkg>` paths.
 * @returns Exit code `0` with verification metadata, or `1` with structured error.
 */
export async function runPluginVerifyCommand(
  args: readonly string[],
  _env: EnvMap = process.env,
  cwd: string = process.cwd(),
): Promise<CliExecutionResult> {
  const parsed = parsePluginSubcommandArgs(args, {
    action: "verify",
    usage: VERIFY_USAGE,
    positional: {
      label: "<file.kvpkg>",
      required: true,
      emptyMessage: "Argument <file.kvpkg> must be non-empty.",
    },
    valueFlags: [EXPECTED_SHA256_FLAG],
  });
  if (parsed.kind !== "ok") {
    return parsed.result;
  }

  const { asJson, positional: fileArg, values } = parsed;
  const expectedSha256 = values.get("expectedSha256");
  const bundlePath = resolve(cwd, fileArg!);

  let bundleBytes: Uint8Array;
  let verification: KvpkgVerificationResult;
  try {
    bundleBytes = readBundleFileBytes(bundlePath);
    verification = await verifyKvpkg(bundleBytes, {
      ...(expectedSha256 !== undefined
        ? { expectedBundleSha256: expectedSha256 }
        : {}),
      validateManifest: validatePluginManifest,
    });
  } catch (error: unknown) {
    const classified = classifyPluginError(error);
    return formatPluginError(
      "verify",
      classified.code,
      classified.message,
      asJson,
    );
  }

  const totalBytes = computeTotalEntryBytes(verification.entries);
  const report: PluginVerifyJsonReport = {
    ok: true,
    action: "verify",
    bundlePath,
    manifest: verification.manifest,
    bundleSha256: verification.bundleSha256,
    manifestSha256: verification.manifestSha256,
    compression: verification.compression,
    trustLevel: verification.trustLevel,
    bundleBytes: bundleBytes.length,
    fileCount: verification.entries.length,
    totalBytes,
    capabilities: verification.manifest.capabilities,
    entries: verification.entries.map((entry) => ({
      path: entry.path,
      size: entry.size,
      mode: formatOctalMode(entry.mode),
      sha256: entry.sha256,
    })),
  };

  const stdout = asJson
    ? `${JSON.stringify(report, null, 2)}\n`
    : formatVerifyHumanReport(report);

  return { exitCode: 0, stdout, stderr: "" };
}

/**
 * Executes `kveria plugin install <file.kvpkg> [--plugins-dir <dir>] [--force] [--expected-sha256 <hex>] [--json]`.
 * Verifies the `.kvpkg` archive offline and installs it atomically into
 * `<pluginsDir>/<id>/<version>` with `.kvpkg-lock.json` and deterministic POSIX
 * file permissions (`0o755` / `0o644`), refusing to overwrite unless `--force` is set.
 *
 * @param args CLI arguments following `plugin install`.
 * @param env Environment variable overrides used to resolve default `pluginsDir`.
 * @param cwd Working directory used to resolve relative file and `--plugins-dir` paths.
 * @returns Exit code `0` with installation details, or `1` with structured error.
 */
export async function runPluginInstallCommand(
  args: readonly string[],
  env: EnvMap = process.env,
  cwd: string = process.cwd(),
): Promise<CliExecutionResult> {
  const parsed = parsePluginSubcommandArgs(args, {
    action: "install",
    usage: INSTALL_USAGE,
    positional: {
      label: "<file.kvpkg>",
      required: true,
      emptyMessage: "Argument <file.kvpkg> must be non-empty.",
    },
    booleanFlags: ["--force"],
    valueFlags: [
      {
        key: "pluginsDir",
        names: ["--plugins-dir"],
        emptyMessage: "Flag --plugins-dir requires a non-empty directory path.",
      },
      EXPECTED_SHA256_FLAG,
    ],
  });
  if (parsed.kind !== "ok") {
    return parsed.result;
  }

  const { asJson, positional: fileArg, booleans, values } = parsed;
  const force = booleans.has("--force");
  const pluginsDirArg = values.get("pluginsDir");
  const expectedSha256 = values.get("expectedSha256");

  const bundlePath = resolve(cwd, fileArg!);
  const pluginsDir =
    pluginsDirArg !== undefined
      ? resolve(cwd, pluginsDirArg)
      : resolve(cwd, resolveKveriaPaths(env).pluginsDir);

  let installResult: InstallKvpkgResult;
  try {
    const bundleBytes = readBundleFileBytes(bundlePath);
    installResult = await installKvpkgAtomically({
      bundleBytes,
      pluginsDir,
      ...(expectedSha256 !== undefined
        ? { expectedBundleSha256: expectedSha256 }
        : {}),
      overwrite: force,
      validateManifest: validatePluginManifest,
    });
  } catch (error: unknown) {
    const classified = classifyPluginError(error);
    return formatPluginError(
      "install",
      classified.code,
      classified.message,
      asJson,
    );
  }

  const totalBytes = computeTotalEntryBytes(installResult.verification.entries);
  const report: PluginInstallJsonReport = {
    ok: true,
    action: "install",
    bundlePath,
    pluginsDir,
    installDir: installResult.installDir,
    lockFilePath: installResult.lockFilePath,
    id: installResult.lockRecord.id,
    name: installResult.verification.manifest.name,
    version: installResult.lockRecord.version,
    kind: installResult.verification.manifest.kind,
    runtime: installResult.lockRecord.runtime,
    trustLevel: installResult.lockRecord.trustLevel,
    bundleSha256: installResult.lockRecord.bundleSha256,
    manifestSha256: installResult.lockRecord.manifestSha256,
    installedAt: installResult.lockRecord.installedAt,
    fileCount: installResult.verification.entries.length,
    totalBytes,
    capabilities: installResult.verification.manifest.capabilities,
  };

  const stdout = asJson
    ? `${JSON.stringify(report, null, 2)}\n`
    : formatInstallHumanReport(report);

  return { exitCode: 0, stdout, stderr: "" };
}

/**
 * Dispatches `kveria plugin <subcommand>` (`pack`, `verify`, `install`).
 *
 * @param args CLI arguments following `plugin`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param cwd Working directory used to resolve relative paths (defaults to `process.cwd()`).
 * @returns Exit code alongside captured `stdout` and `stderr`.
 */
export async function runPluginCommand(
  args: readonly string[],
  env: EnvMap = process.env,
  cwd: string = process.cwd(),
): Promise<CliExecutionResult> {
  const subcommand = args[0];
  if (subcommand === "--help" || subcommand === "-h") {
    return { exitCode: 0, stdout: `${PLUGIN_USAGE}\n`, stderr: "" };
  }
  if (subcommand === "pack") {
    return runPluginPackCommand(args.slice(1), env, cwd);
  }
  if (subcommand === "verify") {
    return runPluginVerifyCommand(args.slice(1), env, cwd);
  }
  if (subcommand === "install") {
    return runPluginInstallCommand(args.slice(1), env, cwd);
  }

  const asJson = args.includes("--json");
  const detail =
    subcommand === undefined || subcommand.startsWith("-")
      ? "Missing plugin subcommand."
      : `Unknown plugin subcommand: ${subcommand}`;
  return formatPluginError(
    "plugin",
    "INVALID_SUBCOMMAND",
    detail,
    asJson,
    PLUGIN_USAGE,
  );
}
