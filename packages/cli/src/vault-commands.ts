import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  checkCaseOnlyPathCollision,
  createDefaultManagedVaultHomeSource,
  parseValidatedVaultManifestRecord,
  parseVaultManifestJsonc,
  resolveHarnessStoragePaths,
  resolveKveriaPaths,
  resolveVaultStoragePaths,
  validateVaultManifest,
  type CaseOnlyPathCollision,
  type EnvMap,
  type VaultGrepMatch,
  type VaultGrepMode,
  type VaultManifest,
  type VaultNewFilePlacement,
} from "@kveria/core";
import {
  grepVaultSources,
  runKvcsQcceQuery,
  type GroundedEvidenceCard,
} from "@kveria/retrieval";
import {
  allocateNonCollidingFileName,
  assertSourceRefWritable,
  buildPublicationExportManifest,
  checkCreatedPathGlobVisibility,
  collectVaultSourceRelativePaths,
  detectCaseOnlyPathCollisions,
  ensureManagedVaultHome,
  exportVaultForPublication,
  openHarnessDatabase,
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileVault,
  resolveSourceRootUri as resolveCoreSourceRootUri,
  resolveVaultCreationTarget,
  resolveVaultMounts,
  validateSafeVaultSegmentName,
  VaultTargetError,
  type DoctorReport,
  type FtsChunkHit,
  type HarnessDatabase,
  type KvcsVaultLedger,
  type PublicationExportManifest,
  type ReconcileVaultResult,
  type SqliteIntegrityReport,
  type VaultDatabase,
  type VaultMountResolutionReport,
} from "@kveria/storage";
import { readFlagValue } from "./flag-utils.ts";
import type { CliExecutionResult } from "./types.ts";

const DEFAULT_MAX_CARDS = 8;
const DATE_YYYY_MM_DD_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const NON_NEGATIVE_INT_PATTERN = /^(?:0|[1-9]\d*)$/;
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;

const VAULT_CREATE_USAGE =
  "Usage: kveria vault create <name> [--id <vaultId>] [--placement <active-folder|always-default>] [--json]";
const VAULT_CREATE_NOTE_USAGE =
  "Usage: kveria vault create-note <vault> <fileName> [--source-id <id>] [--parent-dir <dir>] [--content <text>] [--generic] [--auto-rename] [--json]";
const VAULT_EXPORT_USAGE =
  "Usage: kveria vault export <vault> --publication [--output <dir>] [--source-id <id>] [--dry-run] [--overwrite] [--no-manifest] [--audit] [--json]";
const RECONCILE_USAGE =
  "Usage: kveria vault reconcile <vault> [--dry-run] [--confirm-missing] [--json]";
const VAULT_GREP_USAGE =
  'Usage: kveria vault grep <vault> "<pattern>" [--regex] [--case-sensitive] [--whole-word|-w] [--source-id <id>] [--include <glob>] [--exclude <glob>] [--max <n>] [--json]';
const QUERY_USAGE =
  'Usage: kveria query <vault> "<question>" [--as-of <YYYY-MM-DD>] [--horizon <int>] [--max-cards <int>] [--json]';
const DOCTOR_VAULT_USAGE =
  "Usage: kveria doctor --vault <vault> [--since <commitId>] [--json]";

/**
 * Parses a JSONC string by stripping `//` line comments, `/* ... *\/` block
 * comments (respecting quoted strings and backslash escapes), and trailing
 * commas before `}` or `]` in linear time without `RegExp` backtracking.
 *
 * Complexity: Time `O(N)`, Space `O(N)` where `N` is `raw.length`.
 *
 * @param raw Raw JSONC document text.
 * @returns Parsed JavaScript value.
 * @throws {Error} If a block comment is unterminated or JSON syntax is invalid.
 */
export function parseJsonc(raw: string): unknown {
  return parseVaultManifestJsonc(raw);
}

/**
 * Resolves a CLI `<vault>` argument to an absolute manifest file path.
 * Treats arguments containing path separators, a leading dot, or ending with
 * `.json`/`.jsonc` as explicit file paths; otherwise resolves
 * `<defaultVaultsDir>/<vaultArg>.vault.jsonc` via `resolveKveriaPaths(env)`.
 *
 * @param vaultArg Vault identifier or explicit manifest path.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Absolute manifest file path.
 * @throws {Error} If `vaultArg` is empty after trimming.
 */
export function resolveVaultManifestPath(
  vaultArg: string,
  env: EnvMap = process.env,
): string {
  const trimmed = vaultArg.trim();
  if (trimmed.length === 0) {
    throw new Error("Vault name or manifest path must be non-empty.");
  }

  const lower = trimmed.toLowerCase();
  const isExplicitPath =
    isAbsolute(trimmed) ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.startsWith(".") ||
    lower.endsWith(".json") ||
    lower.endsWith(".jsonc");

  if (isExplicitPath) {
    return resolve(trimmed);
  }

  const { defaultVaultsDir } = resolveKveriaPaths(env);
  const nestedPath = join(defaultVaultsDir, trimmed, `${trimmed}.vault.jsonc`);
  if (existsSync(nestedPath)) {
    return nestedPath;
  }
  return join(defaultVaultsDir, `${trimmed}.vault.jsonc`);
}

/** Loaded Vault manifest paired with its resolved manifest path and base directory. */
export interface LoadedVaultManifestContext {
  readonly manifest: VaultManifest;
  readonly manifestPath: string;
  readonly vaultBaseDir: string;
}

/**
 * Reads, parses (JSONC), and validates a Vault manifest along with its resolved
 * file path and `vaultBaseDir` (`dirname(manifestPath)`).
 *
 * @param vaultArg Vault identifier or explicit manifest path.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Manifest, resolved manifest path, and `vaultBaseDir`.
 * @throws {Error} If the manifest file is missing, malformed JSONC, or fails `validateVaultManifest`.
 */
export function loadValidatedVaultManifestWithPath(
  vaultArg: string,
  env: EnvMap = process.env,
): LoadedVaultManifestContext {
  const manifestPath = resolveVaultManifestPath(vaultArg, env);
  if (!existsSync(manifestPath)) {
    throw new Error(`Vault manifest not found: ${manifestPath}`);
  }

  let parsed: unknown;
  try {
    const raw = readFileSync(manifestPath, "utf8");
    parsed = parseJsonc(raw);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to parse vault manifest at ${manifestPath}: ${detail}`,
      { cause: error },
    );
  }

  const normalizedManifest = parseValidatedVaultManifestRecord(
    parsed,
    manifestPath,
  );

  return {
    manifest: normalizedManifest,
    manifestPath,
    vaultBaseDir: dirname(manifestPath),
  };
}

/**
 * Reads, parses (JSONC), and validates a Vault manifest identified by Vault ID
 * or explicit manifest path.
 *
 * @param vaultArg Vault identifier or explicit manifest path.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Validated `VaultManifest` object.
 * @throws {Error} If the manifest file is missing, malformed JSONC, or fails `validateVaultManifest`.
 */
export function loadValidatedVaultManifest(
  vaultArg: string,
  env: EnvMap = process.env,
): VaultManifest {
  return loadValidatedVaultManifestWithPath(vaultArg, env).manifest;
}

/**
 * Expands leading `$KVERIA_VAULT_PATH`, `$KVERIA_CONFIG_PATH`,
 * `$KVERIA_DATA_PATH`, `$KVERIA_STATE_PATH`, `$KVERIA_CACHE_PATH`, or `$HOME`
 * prefixes in a `SourceRef.rootUri` against `env`, or resolves `file://` URIs
 * and Vault-relative `./...` paths against `vaultBaseDir`.
 *
 * @param rootUri Raw `SourceRef.rootUri` declared in a Vault manifest.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param vaultBaseDir Optional Vault directory used when resolving `./...` relative paths.
 * @returns Resolved absolute filesystem path.
 * @throws {Error} If `rootUri` is empty, unmapped, or `$HOME` is referenced while `HOME` and `USERPROFILE` are unset.
 */
export function resolveSourceRootUri(
  rootUri: string,
  env: EnvMap = process.env,
  vaultBaseDir?: string,
): string {
  return resolveCoreSourceRootUri(rootUri, env, vaultBaseDir);
}

/**
 * Validates that `dateStr` is an exact `YYYY-MM-DD` calendar date.
 *
 * @param dateStr Raw date string to validate.
 * @returns `true` if `dateStr` is a valid calendar date.
 */
export function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_YYYY_MM_DD_PATTERN.test(dateStr)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = dateStr.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/**
 * Closes optional `KvcsVaultLedger` and `VaultDatabase` handles cleanly,
 * ensuring the database closes even if closing the ledger throws.
 *
 * @param ledger Optional KVCS ledger handle.
 * @param database Optional Vault SQLite database handle.
 */
export function closeVaultHandles(
  ledger: KvcsVaultLedger | undefined,
  database: VaultDatabase | undefined,
): void {
  try {
    ledger?.close();
  } finally {
    database?.close();
  }
}

function formatErrorResult(
  message: string,
  usage?: string,
): CliExecutionResult {
  const stderr =
    usage !== undefined ? `${message}\n${usage}\n` : `${message}\n`;
  return { exitCode: 1, stdout: "", stderr };
}

function formatReconcileHumanReport(result: ReconcileVaultResult): string {
  const { summary } = result;
  const lines: string[] = [
    `Vault Reconcile: ${result.vaultId}${result.dryRun ? " (dry-run)" : ""}`,
    `  Added: ${summary.addedCount} | Edited: ${summary.editedCount} | Relocated: ${summary.relocatedCount} | Moved+Edited: ${summary.movedAndEditedCount}`,
    `  Unchanged: ${summary.unchangedCount} | Missing-Pending: ${summary.missingPendingCount} | Retracted: ${summary.retractedCount} | Restored: ${summary.restoredCount}`,
    `  Offline Sources: ${result.offlineSourceIds.length} (${result.offlineSourceIds.join(", ") || "none"})`,
    `  KVCS Commits Appended: ${summary.kvcsCommitsAppended} | LLM Calls Saved By Relocation: ${summary.llmCallsSavedByRelocation} | Skipped Chunks: ${summary.skippedChunkTotal}`,
  ];

  const notableChanges = result.changes.filter(
    (item) => item.action !== "unchanged",
  );
  if (notableChanges.length > 0) {
    lines.push("Changes:");
    for (const item of notableChanges) {
      const origin =
        item.previousRelativePath !== undefined
          ? ` (from ${item.previousSourceRefId ?? item.sourceRefId}:${item.previousRelativePath})`
          : "";
      lines.push(
        `  - [${item.action}] ${item.docId} -> ${item.sourceRefId}:${item.relativePath}${origin}`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

interface QueryJsonReport {
  readonly vaultId: string;
  readonly question: string;
  readonly asOf: string | null;
  readonly horizon: number | null;
  readonly stateHash: string;
  readonly cards: readonly GroundedEvidenceCard[];
  readonly ftsHits: readonly FtsChunkHit[];
  readonly rejected: {
    readonly ungrounded: number;
    readonly hubs: number;
    readonly invalidated: number;
    readonly acl: number;
    readonly outOfHorizon: number;
  };
}

function formatQueryHumanReport(report: QueryJsonReport): string {
  const lines: string[] = [
    `Vault Query: ${report.vaultId}`,
    `  Question: ${report.question}`,
    `  As-Of: ${report.asOf ?? "latest"} | Horizon: ${report.horizon === null ? "unbounded" : String(report.horizon)} | State Hash: ${report.stateHash}`,
    `  Grounded Evidence Cards: ${report.cards.length}`,
  ];

  for (const card of report.cards) {
    const subject = card.subjectLabel ?? card.subjectId;
    const object = card.objectLabel ?? card.objectRef;
    lines.push(
      `    - [${card.assertionId}] ${subject} --(${card.predicate})--> ${object} (doc=${card.docId} [${card.charStart}..${card.charEnd}], reveal=${card.revealOrdinal}, status=${card.epistemicStatus})`,
    );
    lines.push(`      Quote: "${card.quote}"`);
  }

  lines.push(`  FTS5 Chunk Hits: ${report.ftsHits.length}`);
  for (const hit of report.ftsHits) {
    const compactContent = hit.content.replace(/\s+/g, " ").trim();
    const preview =
      compactContent.length > 160
        ? `${compactContent.slice(0, 157)}...`
        : compactContent;
    lines.push(
      `    - [${hit.chunkId}] doc=${hit.docId} rank=${hit.rank.toFixed(4)}: ${preview}`,
    );
  }

  lines.push(
    `  Rejected: ungrounded=${report.rejected.ungrounded}, hubs=${report.rejected.hubs}, invalidated=${report.rejected.invalidated}, acl=${report.rejected.acl}, outOfHorizon=${report.rejected.outOfHorizon}`,
  );

  return `${lines.join("\n")}\n`;
}

/** Non-fatal portability or mount warning reported by `kveria doctor --vault`. */
export interface VaultDoctorWarning {
  readonly code:
    | "SOURCE_UNMAPPED"
    | "SOURCE_MISSING_ON_DISK"
    | "CASE_ONLY_PATH_COLLISION"
    | "VAULT_MOUNTS_INVALID";
  readonly sourceRefId: string;
  readonly message: string;
}

interface VaultDoctorJsonReport {
  readonly vaultId: string;
  readonly ok: boolean;
  readonly sqlite: SqliteIntegrityReport;
  readonly kvcs: DoctorReport;
  readonly mounts: VaultMountResolutionReport;
  readonly caseCollisions: readonly CaseOnlyPathCollision[];
  readonly caseCollisionStatus: "complete" | "partial" | "unavailable";
  readonly warnings: readonly VaultDoctorWarning[];
}

function formatDoctorHumanReport(report: VaultDoctorJsonReport): string {
  const warningSuffix =
    report.warnings.length > 0 ? ` (${report.warnings.length} warnings)` : "";
  const collisionStatusSuffix =
    report.caseCollisionStatus !== "complete"
      ? ` (${report.caseCollisionStatus}; local vault-mounts.json unreadable)`
      : "";
  const lines: string[] = [
    `Vault Doctor: ${report.vaultId} -> ${report.ok ? "OK" : "VIOLATIONS FOUND"}${warningSuffix}`,
    `  SQLite Integrity: ${report.sqlite.ok ? "ok" : "failed"} (${report.sqlite.messages.join("; ")})`,
    `  KVCS Audit: ${report.kvcs.ok ? "ok" : "failed"} (checked_commits=${report.kvcs.checked_commits}, checked_horizons=${report.kvcs.checked_horizons}, checked_char_cutoffs=${report.kvcs.checked_char_cutoffs}, violations=${report.kvcs.violations.length})`,
    `  Mounts: resolved=${report.mounts.resolvedCount}, unmapped=${report.mounts.unmappedCount}, offline_on_device=${report.mounts.offlineOnDeviceCount}, missing_on_disk=${report.mounts.missingOnDiskCount}`,
    `  Case Collisions: ${report.caseCollisions.length}${collisionStatusSuffix}`,
  ];

  if (report.warnings.length > 0) {
    lines.push("Warnings:");
    for (const warning of report.warnings) {
      lines.push(`  - [${warning.code}] ${warning.message}`);
    }
  }

  if (report.kvcs.violations.length > 0) {
    lines.push("Violations:");
    for (const violation of report.kvcs.violations) {
      lines.push(`  - ${JSON.stringify(violation)}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Executes `kveria vault reconcile <vault> [--dry-run] [--confirm-missing] [--json]`.
 * Reconciles all configured `SourceRef` roots against SQLite locators and the
 * KVCS WASM ledger without LLM calls on pure file relocations.
 *
 * @param args CLI arguments following `vault reconcile`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit code `0` on success or `1` on invalid arguments/manifest errors.
 */
export async function runVaultReconcileCommand(
  args: readonly string[],
  env: EnvMap = process.env,
): Promise<CliExecutionResult> {
  let vaultArg: string | undefined;
  let dryRun = false;
  let confirmMissing = false;
  let asJson = false;

  for (const arg of args) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--confirm-missing") {
      confirmMissing = true;
    } else if (arg === "--json") {
      asJson = true;
    } else if (arg.startsWith("-")) {
      return formatErrorResult(`Unknown option: ${arg}`, RECONCILE_USAGE);
    } else if (vaultArg === undefined) {
      vaultArg = arg;
    } else {
      return formatErrorResult(`Unexpected argument: ${arg}`, RECONCILE_USAGE);
    }
  }

  if (vaultArg === undefined || vaultArg.trim().length === 0) {
    return formatErrorResult(
      "Missing required <vault> argument.",
      RECONCILE_USAGE,
    );
  }

  let manifest: VaultManifest;
  let vaultBaseDir: string;
  try {
    const loaded = loadValidatedVaultManifestWithPath(vaultArg, env);
    manifest = loaded.manifest;
    vaultBaseDir = loaded.vaultBaseDir;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message);
  }

  const storagePaths = resolveVaultStoragePaths(manifest.id, env);
  const dbExists = existsSync(storagePaths.databaseFile);
  let database: VaultDatabase | undefined;
  let ledger: KvcsVaultLedger | undefined;

  try {
    database = await openVaultDatabase(
      dryRun
        ? dbExists
          ? { filename: storagePaths.databaseFile, readonly: true }
          : { filename: ":memory:" }
        : { filename: storagePaths.databaseFile },
    );
    ledger = await openKvcsVaultLedger({
      repoId: manifest.id,
      database,
    });

    const result = reconcileVault({
      manifest,
      database,
      ledger,
      vaultBaseDir,
      env,
      dryRun,
      confirmMissing,
    });

    const stdout = asJson
      ? `${JSON.stringify(result, null, 2)}\n`
      : formatReconcileHumanReport(result);

    return { exitCode: 0, stdout, stderr: "" };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(`Vault reconcile failed: ${message}`);
  } finally {
    closeVaultHandles(ledger, database);
  }
}

/**
 * Executes `kveria query <vault> "<question>" [--as-of <YYYY-MM-DD>] [--horizon <int>] [--max-cards <int>] [--json]`.
 * Combines horizon-safe WASM QCCE closure evidence cards with SQLite FTS5
 * chunk hits.
 *
 * @param args CLI arguments following `query`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit code `0` on success or `1` on invalid arguments/manifest errors.
 */
export async function runQueryCommand(
  args: readonly string[],
  env: EnvMap = process.env,
): Promise<CliExecutionResult> {
  let vaultArg: string | undefined;
  let questionArg: string | undefined;
  let asOf: string | undefined;
  let maxRevealOrdinal: number | undefined;
  let maxCards = DEFAULT_MAX_CARDS;
  let asJson = false;

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--json") {
        asJson = true;
      } else if (arg === "--as-of" || arg.startsWith("--as-of=")) {
        const parsed = readFlagValue(args, i, "--as-of");
        i = parsed.nextIndex;
        if (!isValidCalendarDate(parsed.value)) {
          return formatErrorResult(
            `Invalid --as-of date "${parsed.value}". Expected YYYY-MM-DD.`,
            QUERY_USAGE,
          );
        }
        asOf = parsed.value;
      } else if (arg === "--horizon" || arg.startsWith("--horizon=")) {
        const parsed = readFlagValue(args, i, "--horizon");
        i = parsed.nextIndex;
        if (!NON_NEGATIVE_INT_PATTERN.test(parsed.value)) {
          return formatErrorResult(
            `Invalid --horizon "${parsed.value}". Expected a non-negative integer.`,
            QUERY_USAGE,
          );
        }
        maxRevealOrdinal = Number(parsed.value);
      } else if (arg === "--max-cards" || arg.startsWith("--max-cards=")) {
        const parsed = readFlagValue(args, i, "--max-cards");
        i = parsed.nextIndex;
        if (!POSITIVE_INT_PATTERN.test(parsed.value)) {
          return formatErrorResult(
            `Invalid --max-cards "${parsed.value}". Expected a positive integer.`,
            QUERY_USAGE,
          );
        }
        maxCards = Number(parsed.value);
      } else if (arg.startsWith("-")) {
        return formatErrorResult(`Unknown option: ${arg}`, QUERY_USAGE);
      } else if (vaultArg === undefined) {
        vaultArg = arg;
      } else if (questionArg === undefined) {
        questionArg = arg;
      } else {
        return formatErrorResult(`Unexpected argument: ${arg}`, QUERY_USAGE);
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message, QUERY_USAGE);
  }

  if (vaultArg === undefined || vaultArg.trim().length === 0) {
    return formatErrorResult("Missing required <vault> argument.", QUERY_USAGE);
  }
  if (questionArg === undefined || questionArg.trim().length === 0) {
    return formatErrorResult(
      "Missing required <question> argument.",
      QUERY_USAGE,
    );
  }

  let manifest: VaultManifest;
  try {
    manifest = loadValidatedVaultManifest(vaultArg, env);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message);
  }

  const storagePaths = resolveVaultStoragePaths(manifest.id, env);
  if (!existsSync(storagePaths.databaseFile)) {
    return formatErrorResult(
      `Vault database not found for "${manifest.id}" at ${storagePaths.databaseFile}. Run 'kveria vault reconcile ${manifest.id}' first.`,
    );
  }

  let database: VaultDatabase | undefined;
  let ledger: KvcsVaultLedger | undefined;

  try {
    database = await openVaultDatabase({
      filename: storagePaths.databaseFile,
      readonly: true,
    });
    ledger = await openKvcsVaultLedger({
      repoId: manifest.id,
      database,
    });

    const trimmedQuestion = questionArg.trim();
    const qcceResult = runKvcsQcceQuery({
      ledger,
      database,
      question: trimmedQuestion,
      asOf: asOf ?? null,
      maxRevealOrdinal: maxRevealOrdinal ?? null,
      maxCards,
    });
    const ftsHits = database.searchChunksFts(trimmedQuestion, maxCards);

    const report: QueryJsonReport = {
      vaultId: manifest.id,
      question: trimmedQuestion,
      asOf: asOf ?? null,
      horizon: maxRevealOrdinal ?? null,
      stateHash: qcceResult.stateHash,
      cards: qcceResult.cards,
      ftsHits,
      rejected: {
        ungrounded: qcceResult.rejectedUngroundedCount,
        hubs: qcceResult.rejectedHubCount,
        invalidated: qcceResult.rejectedInvalidatedCount,
        acl: qcceResult.rejectedAclCount,
        outOfHorizon: qcceResult.rejectedOutOfHorizonCount,
      },
    };

    const stdout = asJson
      ? `${JSON.stringify(report, null, 2)}\n`
      : formatQueryHumanReport(report);

    return { exitCode: 0, stdout, stderr: "" };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(`Vault query failed: ${message}`);
  } finally {
    closeVaultHandles(ledger, database);
  }
}

/**
 * Executes `kveria doctor --vault <vault> [--since <commitId>] [--json]`.
 * Audits both SQLite `PRAGMA integrity_check` and the KVCS kernel ledger
 * (horizons, character cutoffs, and grounded source span SHA-256 verification).
 *
 * @param args CLI arguments following `doctor`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit `0` when healthy, `2` when audit violations exist, or `1` on invalid args/manifest.
 */
export async function runVaultDoctorCommand(
  args: readonly string[],
  env: EnvMap = process.env,
): Promise<CliExecutionResult> {
  let vaultArg: string | undefined;
  let sinceCommitId: string | undefined;
  let asJson = false;

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--json") {
        asJson = true;
      } else if (arg === "--vault" || arg.startsWith("--vault=")) {
        const parsed = readFlagValue(args, i, "--vault");
        i = parsed.nextIndex;
        if (parsed.value.trim().length === 0) {
          return formatErrorResult(
            "Flag --vault requires a non-empty vault identifier or path.",
            DOCTOR_VAULT_USAGE,
          );
        }
        vaultArg = parsed.value;
      } else if (arg === "--since" || arg.startsWith("--since=")) {
        const parsed = readFlagValue(args, i, "--since");
        i = parsed.nextIndex;
        if (parsed.value.trim().length === 0) {
          return formatErrorResult(
            "Flag --since requires a non-empty commitId.",
            DOCTOR_VAULT_USAGE,
          );
        }
        sinceCommitId = parsed.value.trim();
      } else if (arg.startsWith("-")) {
        return formatErrorResult(`Unknown option: ${arg}`, DOCTOR_VAULT_USAGE);
      } else {
        return formatErrorResult(
          `Unexpected argument: ${arg}`,
          DOCTOR_VAULT_USAGE,
        );
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message, DOCTOR_VAULT_USAGE);
  }

  if (vaultArg === undefined) {
    return formatErrorResult(
      "Missing required --vault <vault> flag.",
      DOCTOR_VAULT_USAGE,
    );
  }

  let manifest: VaultManifest;
  let vaultBaseDir: string;
  try {
    const loaded = loadValidatedVaultManifestWithPath(vaultArg, env);
    manifest = loaded.manifest;
    vaultBaseDir = loaded.vaultBaseDir;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message);
  }

  const storagePaths = resolveVaultStoragePaths(manifest.id, env);
  if (!existsSync(storagePaths.databaseFile)) {
    return formatErrorResult(
      `Vault database not found for "${manifest.id}" at ${storagePaths.databaseFile}. Run 'kveria vault reconcile ${manifest.id}' first.`,
    );
  }

  let database: VaultDatabase | undefined;
  let ledger: KvcsVaultLedger | undefined;

  try {
    database = await openVaultDatabase({
      filename: storagePaths.databaseFile,
      readonly: true,
    });

    let sqlite: SqliteIntegrityReport;
    try {
      sqlite = database.checkIntegrity();
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      sqlite = { ok: false, messages: [detail] };
    }

    const blockTexts = Object.create(null) as Record<string, string>;
    let kvcs: DoctorReport;
    try {
      const chunkRows = database.adapter
        .prepare<{ chunk_id: string; content: string }>(
          "SELECT chunk_id, content FROM source_chunks",
        )
        .all();
      for (const row of chunkRows) {
        const chunkId = String(row.chunk_id);
        if (
          chunkId !== "__proto__" &&
          chunkId !== "constructor" &&
          chunkId !== "prototype"
        ) {
          blockTexts[chunkId] = String(row.content);
        }
      }

      ledger = await openKvcsVaultLedger({
        repoId: manifest.id,
        database,
      });
      kvcs = ledger.runDoctor({
        checkHorizons: true,
        checkCharCutoffs: true,
        sinceCommitId: sinceCommitId ?? null,
        blockTexts,
      });
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      kvcs = {
        ok: false,
        violations: [
          {
            code: "KVCS_LEDGER_AUDIT_ERROR",
            message: detail,
          },
        ],
        checked_commits: 0,
        checked_horizons: 0,
        checked_char_cutoffs: 0,
      };
    }

    let mounts: VaultMountResolutionReport;
    let mountsParseError: string | undefined;
    try {
      mounts = resolveVaultMounts({
        manifest,
        vaultBaseDir,
        env,
      });
    } catch (error: unknown) {
      mountsParseError = error instanceof Error ? error.message : String(error);
      mounts = {
        vaultId: manifest.id,
        vaultBaseDir,
        mountsFilePath: "",
        sources: [],
        resolvedCount: 0,
        unmappedCount: 0,
        offlineOnDeviceCount: 0,
        missingOnDiskCount: 0,
        needsMapping: false,
      };
    }

    const sourceById = new Map(manifest.sources.map((src) => [src.id, src]));
    const pathEntries: Array<{
      readonly sourceRefId: string;
      readonly relativePath: string;
      readonly kind?: "file" | "dir";
    }> = [];
    let caseCollisionStatus: "complete" | "partial" | "unavailable" =
      "complete";

    if (mountsParseError !== undefined) {
      let readableLocatorSources = 0;
      for (const source of manifest.sources) {
        try {
          const locators = database.listLocatorsBySource(source.id);
          readableLocatorSources += 1;
          for (const loc of locators) {
            if (loc.status === "active" || loc.status === "offline") {
              pathEntries.push({
                sourceRefId: source.id,
                relativePath: loc.relativePath,
              });
            }
          }
        } catch {
          // Database corruption is already surfaced via sqlite/kvcs checks.
        }
      }
      caseCollisionStatus =
        readableLocatorSources > 0 && pathEntries.length > 0
          ? "partial"
          : "unavailable";
    } else {
      for (const mount of mounts.sources) {
        const source = sourceById.get(mount.sourceRefId);
        if (source === undefined) {
          continue;
        }
        if (mount.state === "resolved" && mount.resolvedPath !== undefined) {
          for (const item of collectVaultSourceRelativePaths(
            source,
            mount.resolvedPath,
          )) {
            pathEntries.push({
              sourceRefId: source.id,
              relativePath: item.relativePath,
              kind: item.kind,
            });
          }
        } else {
          try {
            const locators = database.listLocatorsBySource(source.id);
            for (const loc of locators) {
              if (loc.status === "active" || loc.status === "offline") {
                pathEntries.push({
                  sourceRefId: source.id,
                  relativePath: loc.relativePath,
                });
              }
            }
          } catch {
            // Database corruption is already surfaced via sqlite/kvcs checks.
          }
        }
      }
    }

    const caseCollisions = detectCaseOnlyPathCollisions(pathEntries);
    const warnings: VaultDoctorWarning[] = [];
    if (mountsParseError !== undefined) {
      warnings.push({
        code: "VAULT_MOUNTS_INVALID",
        sourceRefId: "*",
        message: `Failed to read local vault-mounts.json: ${mountsParseError}`,
      });
    }
    for (const mount of mounts.sources) {
      if (mount.state === "unmapped") {
        warnings.push({
          code: "SOURCE_UNMAPPED",
          sourceRefId: mount.sourceRefId,
          message: `SourceRef "${mount.sourceRefId}" is unmapped on this device (${mount.reason ?? mount.manifestRootUri}).`,
        });
      } else if (mount.state === "missing_on_disk") {
        warnings.push({
          code: "SOURCE_MISSING_ON_DISK",
          sourceRefId: mount.sourceRefId,
          message: `SourceRef "${mount.sourceRefId}" directory is missing on disk: ${mount.resolvedPath ?? mount.manifestRootUri}.`,
        });
      }
    }
    for (const collision of caseCollisions) {
      warnings.push({
        code: "CASE_ONLY_PATH_COLLISION",
        sourceRefId: collision.sourceRefId,
        message: `Case-only ${collision.kind} path collision in "${collision.sourceRefId}": ${collision.collidingPaths.join(" vs ")}`,
      });
    }

    const ok = sqlite.ok && kvcs.ok;
    const report: VaultDoctorJsonReport = {
      vaultId: manifest.id,
      ok,
      sqlite,
      kvcs,
      mounts,
      caseCollisions,
      caseCollisionStatus,
      warnings,
    };

    const stdout = asJson
      ? `${JSON.stringify(report, null, 2)}\n`
      : formatDoctorHumanReport(report);

    return { exitCode: ok ? 0 : 2, stdout, stderr: "" };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(`Vault doctor failed: ${message}`);
  } finally {
    closeVaultHandles(ledger, database);
  }
}

interface VaultGrepJsonReport {
  readonly vaultId: string;
  readonly pattern: string;
  readonly mode: VaultGrepMode;
  readonly caseSensitive: boolean;
  readonly matches: readonly VaultGrepMatch[];
  readonly totalMatches: number;
  readonly truncated: boolean;
  readonly searchedFiles: number;
  readonly skippedBinaryFiles: number;
  readonly skippedOversizeFiles: number;
  readonly skippedUnavailableSources?: readonly string[];
}

function formatVaultGrepHumanReport(report: VaultGrepJsonReport): string {
  const unavailableSuffix =
    report.skippedUnavailableSources !== undefined &&
    report.skippedUnavailableSources.length > 0
      ? ` | Unavailable Sources: ${report.skippedUnavailableSources.join(", ")}`
      : "";
  const lines: string[] = [
    `Vault Grep: ${report.vaultId} (${report.mode}${report.caseSensitive ? ", case-sensitive" : ""})`,
    `  Pattern: ${report.pattern}`,
    `  Matches: ${report.matches.length}${report.truncated ? ` (truncated from ${report.totalMatches})` : ""} | Files Searched: ${report.searchedFiles} | Skipped Binary: ${report.skippedBinaryFiles} | Skipped >4MiB: ${report.skippedOversizeFiles}${unavailableSuffix}`,
  ];
  for (const hit of report.matches) {
    lines.push(
      `  ${hit.sourceRefId}:${hit.relativePath}:${hit.line}:${hit.column} [byte=${hit.utf8ByteOffset}]: ${hit.lineText}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Executes `kveria vault grep <vault> "<pattern>" [--regex] [--case-sensitive] [--source-id <id>] [--max <n>] [--json]`.
 *
 * @param args CLI arguments following `vault grep`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit code `0` on valid search (even when 0 matches), or `1` on invalid arguments/manifest/regex.
 */
function executeVaultGrepCommand(
  args: readonly string[],
  env: EnvMap = process.env,
): CliExecutionResult {
  const positionals: string[] = [];
  let mode: VaultGrepMode = "literal";
  let caseSensitive = false;
  let wholeWord = false;
  let sourceId: string | undefined;
  const includeGlobs: string[] = [];
  const excludeGlobs: string[] = [];
  let maxMatches: number | undefined;
  let asJson = false;

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--regex") {
        mode = "regex";
      } else if (arg === "--case-sensitive") {
        caseSensitive = true;
      } else if (arg === "--whole-word" || arg === "-w") {
        wholeWord = true;
      } else if (arg === "--include" || arg.startsWith("--include=")) {
        const parsed = readFlagValue(args, i, "--include");
        i = parsed.nextIndex;
        const trimmed = parsed.value.trim();
        if (trimmed.length > 0) {
          includeGlobs.push(trimmed);
        }
      } else if (arg === "--exclude" || arg.startsWith("--exclude=")) {
        const parsed = readFlagValue(args, i, "--exclude");
        i = parsed.nextIndex;
        const trimmed = parsed.value.trim();
        if (trimmed.length > 0) {
          excludeGlobs.push(trimmed);
        }
      } else if (arg === "--json") {
        asJson = true;
      } else if (arg === "--source-id" || arg.startsWith("--source-id=")) {
        const parsed = readFlagValue(args, i, "--source-id");
        i = parsed.nextIndex;
        const trimmed = parsed.value.trim();
        if (trimmed.length === 0) {
          return formatErrorResult(
            "Flag --source-id requires a non-empty SourceRef ID.",
            VAULT_GREP_USAGE,
          );
        }
        sourceId = trimmed;
      } else if (arg === "--max" || arg.startsWith("--max=")) {
        const parsed = readFlagValue(args, i, "--max");
        i = parsed.nextIndex;
        if (!POSITIVE_INT_PATTERN.test(parsed.value)) {
          return formatErrorResult(
            `Flag --max must be a positive integer; received "${parsed.value}".`,
            VAULT_GREP_USAGE,
          );
        }
        maxMatches = Number(parsed.value);
      } else if (arg.startsWith("-")) {
        return formatErrorResult(`Unknown option: ${arg}`, VAULT_GREP_USAGE);
      } else {
        positionals.push(arg);
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message, VAULT_GREP_USAGE);
  }

  if (positionals.length < 2) {
    return formatErrorResult(
      "Missing required <vault> and <pattern> arguments.",
      VAULT_GREP_USAGE,
    );
  }
  if (positionals.length > 2) {
    return formatErrorResult(
      `Unexpected extra argument: ${positionals[2]}`,
      VAULT_GREP_USAGE,
    );
  }

  const vaultArg = positionals[0]!;
  const pattern = positionals[1]!;
  if (pattern.length === 0) {
    return formatErrorResult(
      "Search pattern must be non-empty.",
      VAULT_GREP_USAGE,
    );
  }

  let manifest: VaultManifest;
  let vaultBaseDir: string;
  try {
    const loaded = loadValidatedVaultManifestWithPath(vaultArg, env);
    manifest = loaded.manifest;
    vaultBaseDir = loaded.vaultBaseDir;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message);
  }

  if (
    sourceId !== undefined &&
    !manifest.sources.some((src) => src.id === sourceId)
  ) {
    return formatErrorResult(
      `SourceRef "${sourceId}" is not declared in Vault "${manifest.id}".`,
    );
  }

  try {
    const grepResult = grepVaultSources({
      manifest,
      pattern,
      mode,
      caseSensitive,
      wholeWord,
      sourceId,
      ...(includeGlobs.length > 0 ? { includeGlobs } : {}),
      ...(excludeGlobs.length > 0 ? { excludeGlobs } : {}),
      maxMatches,
      env,
      vaultBaseDir,
    });

    const report: VaultGrepJsonReport = {
      vaultId: manifest.id,
      pattern,
      mode,
      caseSensitive,
      ...grepResult,
    };

    const stdout = asJson
      ? `${JSON.stringify(report, null, 2)}\n`
      : formatVaultGrepHumanReport(report);
    return { exitCode: 0, stdout, stderr: "" };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(`Vault grep failed: ${message}`);
  }
}

/**
 * Executes `kveria vault grep <vault> "<pattern>" [--regex] [--case-sensitive] [--source-id <id>] [--max <n>] [--json]`.
 *
 * @param args CLI arguments following `vault grep`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit code `0` on valid search (even when 0 matches), or `1` on invalid arguments/manifest/regex.
 */
export function runVaultGrepCommand(
  args: readonly string[],
  env: EnvMap = process.env,
): Promise<CliExecutionResult> {
  return Promise.resolve(executeVaultGrepCommand(args, env));
}

function writeFileAtomically(filePath: string, content: string): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${globalThis.crypto.randomUUID()}`;
  try {
    writeFileSync(tempPath, content, "utf8");
    renameSync(tempPath, filePath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

function slugifyVaultId(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Executes `kveria vault create <name> [--id <vaultId>] [--placement <active-folder|always-default>] [--json]`.
 * Provisions a new Vault manifest alongside its writable Managed Vault Home
 * `./notes` `SourceRef` under `$KVERIA_VAULT_PATH/<vault-id>/notes` bound as
 * `defaultTargetSourceId`.
 *
 * @param args CLI arguments following `vault create`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit code `0` on creation or `1` on invalid arguments or existing Vault.
 */
export function runVaultCreateCommand(
  args: readonly string[],
  env: EnvMap = process.env,
): Promise<CliExecutionResult> {
  let nameArg: string | undefined;
  let idArg: string | undefined;
  let placement: VaultNewFilePlacement = "active-folder";
  let asJson = false;

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--help" || arg === "-h") {
        return Promise.resolve({
          exitCode: 0,
          stdout: `${VAULT_CREATE_USAGE}\n`,
          stderr: "",
        });
      }
      if (arg === "--json") {
        asJson = true;
      } else if (arg === "--id" || arg.startsWith("--id=")) {
        const parsed = readFlagValue(args, i, "--id");
        i = parsed.nextIndex;
        idArg = parsed.value.trim();
      } else if (arg === "--placement" || arg.startsWith("--placement=")) {
        const parsed = readFlagValue(args, i, "--placement");
        i = parsed.nextIndex;
        if (
          parsed.value !== "active-folder" &&
          parsed.value !== "always-default"
        ) {
          return Promise.resolve(
            formatErrorResult(
              `Invalid --placement "${parsed.value}". Expected "active-folder" or "always-default".`,
              VAULT_CREATE_USAGE,
            ),
          );
        }
        placement = parsed.value;
      } else if (arg.startsWith("-")) {
        return Promise.resolve(
          formatErrorResult(`Unknown option: ${arg}`, VAULT_CREATE_USAGE),
        );
      } else if (nameArg === undefined) {
        nameArg = arg;
      } else {
        return Promise.resolve(
          formatErrorResult(`Unexpected argument: ${arg}`, VAULT_CREATE_USAGE),
        );
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return Promise.resolve(formatErrorResult(message, VAULT_CREATE_USAGE));
  }

  const cleanName = nameArg?.trim() ?? "";
  if (cleanName.length === 0) {
    return Promise.resolve(
      formatErrorResult(
        "Missing required <name> argument.",
        VAULT_CREATE_USAGE,
      ),
    );
  }

  const vaultId =
    idArg !== undefined && idArg.length > 0 ? idArg : slugifyVaultId(cleanName);
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(vaultId)) {
    return Promise.resolve(
      formatErrorResult(`Invalid Vault id "${vaultId}".`, VAULT_CREATE_USAGE),
    );
  }

  const paths = resolveKveriaPaths(env);
  const vaultBaseDir = join(paths.defaultVaultsDir, vaultId);
  const nestedManifestPath = join(vaultBaseDir, `${vaultId}.vault.jsonc`);
  const flatManifestPath = join(
    paths.defaultVaultsDir,
    `${vaultId}.vault.jsonc`,
  );

  if (existsSync(nestedManifestPath) || existsSync(flatManifestPath)) {
    return Promise.resolve(
      formatErrorResult(`Vault "${vaultId}" already exists.`),
    );
  }

  try {
    if (existsSync(vaultBaseDir)) {
      const stat = lstatSync(vaultBaseDir);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        return Promise.resolve(
          formatErrorResult(
            `Vault directory must be a non-symlink directory: ${vaultBaseDir}`,
          ),
        );
      }
    } else {
      mkdirSync(vaultBaseDir, { recursive: true });
    }

    const homeSource = createDefaultManagedVaultHomeSource();
    const draftManifest: VaultManifest = {
      schemaVersion: 1,
      id: vaultId,
      name: cleanName,
      createdAt: new Date().toISOString(),
      relocationHint: "prompt",
      defaultTargetSourceId: homeSource.id,
      newFilePlacement: placement,
      sources: [homeSource],
    };

    const validation = validateVaultManifest(draftManifest);
    if (!validation.valid) {
      return Promise.resolve(
        formatErrorResult(
          `Invalid Vault manifest: ${validation.errors.join("; ")}`,
        ),
      );
    }

    const ensured = ensureManagedVaultHome({
      manifest: draftManifest,
      vaultBaseDir,
      env,
    });
    writeFileAtomically(
      nestedManifestPath,
      `${JSON.stringify(ensured.manifest, null, 2)}\n`,
    );

    const payload = {
      ok: true,
      action: "vault-create",
      vaultId: ensured.manifest.id,
      manifestPath: nestedManifestPath,
      vaultBaseDir,
      defaultTargetSourceId: ensured.defaultTargetSourceId,
      notesDir: ensured.dirPath,
      manifest: ensured.manifest,
    };

    const stdout = asJson
      ? `${JSON.stringify(payload, null, 2)}\n`
      : [
          `Vault Created: ${ensured.manifest.id}`,
          `  Manifest: ${nestedManifestPath}`,
          `  Default Target (${ensured.defaultTargetSourceId}): ${ensured.dirPath}`,
          "",
        ].join("\n");

    return Promise.resolve({ exitCode: 0, stdout, stderr: "" });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return Promise.resolve(
      formatErrorResult(`Vault create failed: ${message}`),
    );
  }
}

/**
 * Executes `kveria vault create-note <vault> <fileName> [--source-id <id>] [--parent-dir <dir>] [--content <text>] [--generic] [--auto-rename] [--json]`.
 * Uses `@kveria/core` target resolution and `SourceRef.access` enforcement so
 * explicit writes to `read-only` sources fail closed with `SOURCE_READ_ONLY`,
 * unselected calls land in `defaultTargetSourceId`, and glob visibility warnings
 * are surfaced cleanly.
 *
 * @param args CLI arguments following `vault create-note`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Exit code `0` on success or `1` on read-only rejection / collision / invalid args.
 */
export async function runVaultCreateNoteCommand(
  args: readonly string[],
  env: EnvMap = process.env,
): Promise<CliExecutionResult> {
  const positionals: string[] = [];
  let sourceRefId: string | undefined;
  let parentDir: string | undefined;
  let contentArg: string | undefined;
  let genericFile = false;
  let autoRename = false;
  let asJson = false;

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--help" || arg === "-h") {
        return {
          exitCode: 0,
          stdout: `${VAULT_CREATE_NOTE_USAGE}\n`,
          stderr: "",
        };
      }
      if (arg === "--json") {
        asJson = true;
      } else if (arg === "--generic") {
        genericFile = true;
      } else if (arg === "--auto-rename") {
        autoRename = true;
      } else if (arg === "--source-id" || arg.startsWith("--source-id=")) {
        const parsed = readFlagValue(args, i, "--source-id");
        i = parsed.nextIndex;
        sourceRefId = parsed.value.trim();
      } else if (arg === "--parent-dir" || arg.startsWith("--parent-dir=")) {
        const parsed = readFlagValue(args, i, "--parent-dir");
        i = parsed.nextIndex;
        parentDir = parsed.value.trim();
      } else if (arg === "--content" || arg.startsWith("--content=")) {
        const parsed = readFlagValue(args, i, "--content");
        i = parsed.nextIndex;
        contentArg = parsed.value;
      } else if (arg.startsWith("-")) {
        return formatErrorResult(
          `Unknown option: ${arg}`,
          VAULT_CREATE_NOTE_USAGE,
        );
      } else {
        positionals.push(arg);
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message, VAULT_CREATE_NOTE_USAGE);
  }

  if (positionals.length < 2) {
    return formatErrorResult(
      "Missing required <vault> and <fileName> arguments.",
      VAULT_CREATE_NOTE_USAGE,
    );
  }
  if (positionals.length > 2) {
    return formatErrorResult(
      `Unexpected extra argument: ${positionals[2]}`,
      VAULT_CREATE_NOTE_USAGE,
    );
  }

  const vaultArg = positionals[0]!;
  const rawFileName = positionals[1]!;

  let loaded: LoadedVaultManifestContext;
  try {
    loaded = loadValidatedVaultManifestWithPath(vaultArg, env);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message);
  }

  try {
    const target = resolveVaultCreationTarget({
      manifest: loaded.manifest,
      vaultBaseDir: loaded.vaultBaseDir,
      env,
      parentDir,
      sourceRefId,
    });
    assertSourceRefWritable(target.sourceRef, "CLI vault create-note");

    const normalizedRaw = genericFile
      ? rawFileName
      : /\.(md|markdown|txt)$/i.test(rawFileName)
        ? rawFileName
        : `${rawFileName}.md`;
    const validatedName = validateSafeVaultSegmentName(
      normalizedRaw,
      "fileName",
    );

    const finalName = autoRename
      ? allocateNonCollidingFileName({
          targetDir: target.dirPath,
          desiredName: validatedName,
          relativeDir: target.relativeDir,
          sourceRefId: target.sourceRefId,
        }).fileName
      : validatedName;

    const targetFilePath = join(target.dirPath, finalName);
    const relPosix = relative(target.canonicalRoot, targetFilePath)
      .replace(/\\/g, "/")
      .normalize("NFC");

    if (existsSync(targetFilePath)) {
      return formatErrorResult(`File already exists: ${targetFilePath}`);
    }
    if (existsSync(target.dirPath)) {
      const siblings = readdirSync(target.dirPath).map((entry) =>
        target.relativeDir.length === 0
          ? entry
          : `${target.relativeDir}/${entry}`,
      );
      const caseCollision = checkCaseOnlyPathCollision(
        relPosix,
        siblings,
        target.sourceRefId,
      );
      if (caseCollision !== undefined) {
        return formatErrorResult(
          `Case-only filename collision in "${target.sourceRefId}": ${caseCollision.collidingPaths.join(" vs ")}`,
        );
      }
    }

    const isMdOrTxt = /\.(md|markdown|txt)$/i.test(finalName);
    const title = finalName.replace(/\.(md|markdown|txt)$/i, "");
    const content = contentArg ?? (isMdOrTxt ? `# ${title}\n\n` : "");
    const visibility = checkCreatedPathGlobVisibility(
      target.sourceRef,
      relPosix,
    );

    writeFileAtomically(targetFilePath, content);

    const storagePaths = resolveVaultStoragePaths(loaded.manifest.id, env);
    let database: VaultDatabase | undefined;
    let ledger: KvcsVaultLedger | undefined;
    try {
      database = await openVaultDatabase({
        filename: storagePaths.databaseFile,
      });
      ledger = await openKvcsVaultLedger({
        repoId: loaded.manifest.id,
        database,
      });
      reconcileVault({
        manifest: loaded.manifest,
        database,
        ledger,
        vaultBaseDir: loaded.vaultBaseDir,
        env,
      });
    } finally {
      closeVaultHandles(ledger, database);
    }

    const payload = {
      ok: true,
      action: "vault-create-note",
      vaultId: loaded.manifest.id,
      sourceRefId: target.sourceRefId,
      filePath: targetFilePath,
      relativePath: relPosix,
      hiddenByGlob: visibility.hiddenByGlob,
      ...(visibility.warningMessage !== undefined
        ? { globWarning: visibility.warningMessage }
        : {}),
    };

    const stdout = asJson
      ? `${JSON.stringify(payload, null, 2)}\n`
      : [
          `Created: ${target.sourceRefId}:${relPosix} (${targetFilePath})`,
          ...(visibility.warningMessage !== undefined
            ? [`Warning: ${visibility.warningMessage}`]
            : []),
          "",
        ].join("\n");

    return { exitCode: 0, stdout, stderr: "" };
  } catch (error: unknown) {
    if (error instanceof VaultTargetError) {
      return formatErrorResult(error.message);
    }
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(`Vault create-note failed: ${message}`);
  }
}

function formatVaultExportHumanReport(
  report: PublicationExportManifest & {
    readonly dryRun: boolean;
    readonly outputDir: string | null;
    readonly writtenFiles: readonly string[];
  },
): string {
  const { audit } = report;
  const lines: string[] = [
    `Vault Publication Export (${audit.boundaryPolicy}): ${report.vaultId}${report.dryRun ? " (dry-run)" : ""}`,
    `  Output: ${report.outputDir ?? "(dry-run, no disk output)"}`,
    `  Included Files: ${audit.includedFileCount} (${audit.includedByteCount} bytes) | Offline Sources: ${audit.offlineSourceIds.join(", ") || "none"}`,
    `  Excluded Machine-Private Boundaries/Paths: ${audit.excludedPathCount} (${audit.excludedPaths.join(", ")})`,
    `  Excluded Unpromoted Episodic Records: sessions=${audit.unpromotedEpisodicCounts.sessions}, turns=${audit.unpromotedEpisodicCounts.turns}, decisions=${audit.unpromotedEpisodicCounts.decisions}, toolCalls=${audit.unpromotedEpisodicCounts.toolCalls}`,
  ];
  if (report.writtenFiles.length > 0) {
    lines.push("Written Files:");
    for (const rel of report.writtenFiles) {
      lines.push(`  - ${rel}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Executes `kveria vault export <vault> --publication [--output <dir>] [--source-id <id>] [--dry-run] [--overwrite] [--no-manifest] [--audit] [--json]`.
 * Enforces the KVCS K-9 machine-private export boundary, strictly excluding
 * `harness.sqlite`, `harness.sqlite-wal`, `harness.sqlite-shm`, `blobs/`,
 * `vault.sqlite*`, `vault-mounts.json`, and unpromoted episodic session/turn logs
 * while exporting explicitly promoted Markdown notes and Vault sources.
 *
 * @param args CLI arguments following `vault export`.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @param cwd Working directory used to resolve relative `--output` paths (defaults to `process.cwd()`).
 * @returns Exit code `0` on success or `1` on invalid arguments/manifest/export failure.
 */
export async function runVaultExportCommand(
  args: readonly string[],
  env: EnvMap = process.env,
  cwd: string = process.cwd(),
): Promise<CliExecutionResult> {
  let vaultArg: string | undefined;
  let publication = false;
  let outputArg: string | undefined;
  const sourceIds: string[] = [];
  let dryRun = false;
  let overwrite = false;
  let includeManifest = true;
  let writeAuditReport = false;
  let asJson = false;

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--help" || arg === "-h") {
        return {
          exitCode: 0,
          stdout: `${VAULT_EXPORT_USAGE}\n`,
          stderr: "",
        };
      }
      if (arg === "--publication") {
        publication = true;
      } else if (arg === "--dry-run") {
        dryRun = true;
      } else if (arg === "--overwrite") {
        overwrite = true;
      } else if (arg === "--no-manifest") {
        includeManifest = false;
      } else if (arg === "--audit") {
        writeAuditReport = true;
      } else if (arg === "--json") {
        asJson = true;
      } else if (
        arg === "--output" ||
        arg === "-o" ||
        arg.startsWith("--output=")
      ) {
        const flagName = arg.startsWith("-o") ? "-o" : "--output";
        const parsed = readFlagValue(args, i, flagName);
        i = parsed.nextIndex;
        const trimmed = parsed.value.trim();
        if (trimmed.length === 0) {
          return formatErrorResult(
            "Flag --output requires a non-empty directory path.",
            VAULT_EXPORT_USAGE,
          );
        }
        outputArg = trimmed;
      } else if (arg === "--source-id" || arg.startsWith("--source-id=")) {
        const parsed = readFlagValue(args, i, "--source-id");
        i = parsed.nextIndex;
        const trimmed = parsed.value.trim();
        if (trimmed.length === 0) {
          return formatErrorResult(
            "Flag --source-id requires a non-empty SourceRef ID.",
            VAULT_EXPORT_USAGE,
          );
        }
        sourceIds.push(trimmed);
      } else if (arg.startsWith("-")) {
        return formatErrorResult(`Unknown option: ${arg}`, VAULT_EXPORT_USAGE);
      } else if (vaultArg === undefined) {
        vaultArg = arg;
      } else {
        return formatErrorResult(
          `Unexpected argument: ${arg}`,
          VAULT_EXPORT_USAGE,
        );
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message, VAULT_EXPORT_USAGE);
  }

  if (vaultArg === undefined || vaultArg.trim().length === 0) {
    return formatErrorResult(
      "Missing required <vault> argument.",
      VAULT_EXPORT_USAGE,
    );
  }
  if (!publication) {
    return formatErrorResult(
      "Missing required --publication flag to enforce K-9 export boundary.",
      VAULT_EXPORT_USAGE,
    );
  }
  if (!dryRun && outputArg === undefined) {
    return formatErrorResult(
      "Missing required --output <dir> flag (or pass --dry-run).",
      VAULT_EXPORT_USAGE,
    );
  }

  let loaded: LoadedVaultManifestContext;
  try {
    loaded = loadValidatedVaultManifestWithPath(vaultArg, env);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(message);
  }

  const harnessPaths = resolveHarnessStoragePaths(loaded.manifest.id, env);
  let harnessDb: HarnessDatabase | undefined;
  try {
    if (existsSync(harnessPaths.harnessDatabaseFile)) {
      const stat = lstatSync(harnessPaths.harnessDatabaseFile);
      if (!stat.isSymbolicLink() && stat.isFile()) {
        harnessDb = await openHarnessDatabase({
          filename: harnessPaths.harnessDatabaseFile,
          readonly: true,
        });
      }
    }

    const commonOptions = {
      manifest: loaded.manifest,
      vaultBaseDir: loaded.vaultBaseDir,
      env,
      sourceIds: sourceIds.length > 0 ? sourceIds : undefined,
      harnessDb,
    };

    const result =
      dryRun && outputArg === undefined
        ? {
            ...buildPublicationExportManifest(commonOptions),
            dryRun: true as const,
            outputDir: null,
            writtenFiles: [] as readonly string[],
          }
        : exportVaultForPublication({
            ...commonOptions,
            outputDir: resolve(cwd, outputArg!),
            dryRun,
            overwrite,
            includeManifest,
            writeAuditReport,
          });

    const stdout = asJson
      ? `${JSON.stringify(result, null, 2)}\n`
      : formatVaultExportHumanReport(result);
    return { exitCode: 0, stdout, stderr: "" };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return formatErrorResult(`Vault export failed: ${message}`);
  } finally {
    harnessDb?.close();
  }
}
