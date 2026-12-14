import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  grepVaultSources,
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileVault,
  resolveKveriaPaths,
  resolveVaultStoragePaths,
  runKvcsQcceQuery,
  validateVaultManifest,
  type DoctorReport,
  type EnvMap,
  type FtsChunkHit,
  type GroundedEvidenceCard,
  type KvcsVaultLedger,
  type ReconcileVaultResult,
  type SourceRef,
  type SqliteIntegrityReport,
  type VaultDatabase,
  type VaultGrepMatch,
  type VaultGrepMode,
  type VaultManifest,
} from "@kveria/core";
import { readFlagValue } from "./flag-utils.ts";
import type { CliExecutionResult } from "./types.ts";

const DEFAULT_MAX_CARDS = 8;
const DATE_YYYY_MM_DD_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const NON_NEGATIVE_INT_PATTERN = /^(?:0|[1-9]\d*)$/;
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;

const RECONCILE_USAGE =
  "Usage: kveria vault reconcile <vault> [--dry-run] [--confirm-missing] [--json]";
const VAULT_GREP_USAGE =
  'Usage: kveria vault grep <vault> "<pattern>" [--regex] [--case-sensitive] [--source-id <id>] [--max <n>] [--json]';
const QUERY_USAGE =
  'Usage: kveria query <vault> "<question>" [--as-of <YYYY-MM-DD>] [--horizon <int>] [--max-cards <int>] [--json]';
const DOCTOR_VAULT_USAGE =
  "Usage: kveria doctor --vault <vault> [--since <commitId>] [--json]";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isAsciiWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function stripJsoncComments(raw: string): string {
  const input = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const out: string[] = [];
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    if (inString) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push(ch);
      i += 1;
      continue;
    }

    const next = input[i + 1];
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n" && input[i] !== "\r") {
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      let closed = false;
      while (i < input.length) {
        if (input[i] === "*" && input[i + 1] === "/") {
          i += 2;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new Error("Unterminated block comment in JSONC.");
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join("");
}

function stripTrailingCommas(commentFree: string): string {
  const out: string[] = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < commentFree.length; i += 1) {
    const ch = commentFree[i]!;

    if (inString) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push(ch);
      continue;
    }

    if (ch === ",") {
      let lookahead = i + 1;
      while (
        lookahead < commentFree.length &&
        isAsciiWhitespace(commentFree[lookahead]!)
      ) {
        lookahead += 1;
      }
      const nextToken = commentFree[lookahead];
      if (nextToken === "}" || nextToken === "]") {
        continue;
      }
    }

    out.push(ch);
  }

  return out.join("");
}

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
  const withoutComments = stripJsoncComments(raw);
  const cleanedJson = stripTrailingCommas(withoutComments);
  return JSON.parse(cleanedJson);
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
  return join(defaultVaultsDir, `${trimmed}.vault.jsonc`);
}

function normalizeParsedSourceRef(raw: unknown, index: number): SourceRef {
  if (!isPlainRecord(raw)) {
    throw new Error(`sources[${index}] must be a JSON object.`);
  }
  if (typeof raw.id !== "string") {
    throw new Error(`sources[${index}].id must be a string.`);
  }
  if (typeof raw.rootUri !== "string") {
    throw new Error(`sources[${index}].rootUri must be a string.`);
  }
  if (raw.label !== undefined && typeof raw.label !== "string") {
    throw new Error(`sources[${index}].label must be a string.`);
  }
  if (raw.includeGlobs !== undefined && !isStringArray(raw.includeGlobs)) {
    throw new Error(
      `sources[${index}].includeGlobs must be an array of strings.`,
    );
  }
  if (raw.excludeGlobs !== undefined && !isStringArray(raw.excludeGlobs)) {
    throw new Error(
      `sources[${index}].excludeGlobs must be an array of strings.`,
    );
  }

  return {
    id: raw.id,
    label: typeof raw.label === "string" ? raw.label : raw.id,
    rootUri: raw.rootUri,
    includeGlobs: raw.includeGlobs ?? [],
    excludeGlobs: raw.excludeGlobs ?? [],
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

  if (!isPlainRecord(parsed)) {
    throw new Error(
      `Invalid vault manifest at ${manifestPath}: root must be a JSON object.`,
    );
  }
  if (typeof parsed.id !== "string") {
    throw new Error(
      `Invalid vault manifest at ${manifestPath}: "id" must be a string.`,
    );
  }
  if (typeof parsed.name !== "string") {
    throw new Error(
      `Invalid vault manifest at ${manifestPath}: "name" must be a string.`,
    );
  }
  if (!Array.isArray(parsed.sources)) {
    throw new Error(
      `Invalid vault manifest at ${manifestPath}: "sources" must be an array.`,
    );
  }
  if (parsed.createdAt !== undefined && typeof parsed.createdAt !== "string") {
    throw new Error(
      `Invalid vault manifest at ${manifestPath}: "createdAt" must be a string.`,
    );
  }
  if (
    parsed.relocationHint !== undefined &&
    parsed.relocationHint !== "prompt" &&
    parsed.relocationHint !== "update-manifest"
  ) {
    throw new Error(
      `Invalid vault manifest at ${manifestPath}: "relocationHint" must be "prompt" or "update-manifest".`,
    );
  }

  const normalizedManifest: VaultManifest = {
    schemaVersion: parsed.schemaVersion as 1,
    id: parsed.id,
    name: parsed.name,
    createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : "",
    relocationHint: parsed.relocationHint ?? "prompt",
    sources: parsed.sources.map((src, idx) =>
      normalizeParsedSourceRef(src, idx),
    ),
    ...(parsed.kvcsCommitHorizon !== undefined
      ? { kvcsCommitHorizon: parsed.kvcsCommitHorizon as number }
      : {}),
  };

  const validation = validateVaultManifest(normalizedManifest);
  if (!validation.valid) {
    throw new Error(
      `Invalid vault manifest at ${manifestPath}: ${validation.errors.join("; ")}`,
    );
  }

  return normalizedManifest;
}

/**
 * Expands leading `$KVERIA_VAULT_PATH`, `$KVERIA_CONFIG_PATH`,
 * `$KVERIA_DATA_PATH`, or `$HOME` prefixes in a `SourceRef.rootUri` against
 * `env`, or converts `file://` URIs and relative paths to absolute paths.
 *
 * @param rootUri Raw `SourceRef.rootUri` declared in a Vault manifest.
 * @param env Environment variable overrides (defaults to `process.env`).
 * @returns Resolved absolute filesystem path.
 * @throws {Error} If `rootUri` is empty after trimming or `$HOME` is referenced while `HOME` and `USERPROFILE` are unset.
 */
export function resolveSourceRootUri(
  rootUri: string,
  env: EnvMap = process.env,
): string {
  const trimmed = rootUri.trim();
  if (trimmed.length === 0) {
    throw new Error("SourceRef rootUri must be non-empty.");
  }

  if (
    trimmed === "$HOME" ||
    trimmed.startsWith("$HOME/") ||
    trimmed.startsWith("$HOME\\")
  ) {
    const homeDir =
      env.HOME !== undefined && env.HOME.trim().length > 0
        ? env.HOME.trim()
        : env.USERPROFILE !== undefined && env.USERPROFILE.trim().length > 0
          ? env.USERPROFILE.trim()
          : undefined;
    if (homeDir === undefined) {
      throw new Error(
        "Cannot resolve $HOME in SourceRef rootUri: neither HOME nor USERPROFILE is set.",
      );
    }
    return trimmed === "$HOME"
      ? resolve(homeDir)
      : resolve(homeDir, trimmed.slice("$HOME".length + 1));
  }

  const paths = resolveKveriaPaths(env);
  const envBindings: ReadonlyArray<readonly [string, string]> = [
    ["$KVERIA_VAULT_PATH", paths.defaultVaultsDir],
    ["$KVERIA_CONFIG_PATH", paths.configHome],
    ["$KVERIA_DATA_PATH", paths.dataHome],
  ];

  for (const [token, baseDir] of envBindings) {
    if (trimmed === token) {
      return resolve(baseDir);
    }
    if (trimmed.startsWith(`${token}/`) || trimmed.startsWith(`${token}\\`)) {
      return resolve(baseDir, trimmed.slice(token.length + 1));
    }
  }

  if (trimmed.startsWith("file://")) {
    return fileURLToPath(trimmed);
  }

  return resolve(trimmed);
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

interface VaultDoctorJsonReport {
  readonly vaultId: string;
  readonly ok: boolean;
  readonly sqlite: SqliteIntegrityReport;
  readonly kvcs: DoctorReport;
}

function formatDoctorHumanReport(report: VaultDoctorJsonReport): string {
  const lines: string[] = [
    `Vault Doctor: ${report.vaultId} -> ${report.ok ? "OK" : "VIOLATIONS FOUND"}`,
    `  SQLite Integrity: ${report.sqlite.ok ? "ok" : "failed"} (${report.sqlite.messages.join("; ")})`,
    `  KVCS Audit: ${report.kvcs.ok ? "ok" : "failed"} (checked_commits=${report.kvcs.checked_commits}, checked_horizons=${report.kvcs.checked_horizons}, checked_char_cutoffs=${report.kvcs.checked_char_cutoffs}, violations=${report.kvcs.violations.length})`,
  ];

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
  try {
    manifest = loadValidatedVaultManifest(vaultArg, env);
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
      rootResolver: (uri) => resolveSourceRootUri(uri, env),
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

    const ok = sqlite.ok && kvcs.ok;
    const report: VaultDoctorJsonReport = {
      vaultId: manifest.id,
      ok,
      sqlite,
      kvcs,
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
}

function formatVaultGrepHumanReport(report: VaultGrepJsonReport): string {
  const lines: string[] = [
    `Vault Grep: ${report.vaultId} (${report.mode}${report.caseSensitive ? ", case-sensitive" : ""})`,
    `  Pattern: ${report.pattern}`,
    `  Matches: ${report.matches.length}${report.truncated ? ` (truncated from ${report.totalMatches})` : ""} | Files Searched: ${report.searchedFiles} | Skipped Binary: ${report.skippedBinaryFiles} | Skipped >4MiB: ${report.skippedOversizeFiles}`,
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
  let sourceId: string | undefined;
  let maxMatches: number | undefined;
  let asJson = false;

  try {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === "--regex") {
        mode = "regex";
      } else if (arg === "--case-sensitive") {
        caseSensitive = true;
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
  try {
    manifest = loadValidatedVaultManifest(vaultArg, env);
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
      sourceId,
      maxMatches,
      env,
      rootResolver: (rootUri) => resolveSourceRootUri(rootUri, env),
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
