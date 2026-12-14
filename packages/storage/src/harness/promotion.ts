import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type {
  EnvMap,
  VaultManifest,
  VaultNewFilePlacement,
} from "@kveria/core";
import type { KvcsVaultLedger } from "../kvcs/ledger.ts";
import type { VaultDatabase } from "../storage/vault-database.ts";
import type { VaultMountsDocument } from "../vault/mounts.ts";
import {
  reconcileVault,
  type ReconcileVaultResult,
} from "../vault/reconciler.ts";
import {
  allocateNonCollidingFileName,
  assertSourceRefWritable,
  checkCreatedPathGlobVisibility,
  resolveVaultCreationTarget,
  validateSafeVaultSegmentName,
  VaultTargetError,
  type CreatedPathGlobVisibilityResult,
  type VaultCreationViewKind,
  type VaultTargetFallbackReason,
} from "../vault/target-resolver.ts";
import {
  createEpisodicMemoryStore,
  redactSecretsAndPaths,
  type DecisionRecord,
  type EpisodicMemoryStore,
  type EpisodicRedactionOptions,
} from "./episodic.ts";
import type { HarnessDatabase, HarnessTurnRecord } from "./harness-database.ts";

/** Options accepted by `promoteEpisodeToMarkdownNote`. */
export interface PromoteEpisodeToMarkdownNoteOptions {
  /**
   * Explicit user approval gate. Must be `true` to materialize episodic content
   * into a Vault Markdown note; prevents silent/automatic promotion.
   */
  readonly approved: boolean;
  /** Optional human approver identifier recorded in frontmatter (K-10 redacted). */
  readonly approvedBy?: string;
  /** Note title rendered as frontmatter `title` and top-level `# Heading` (K-10 redacted). */
  readonly title: string;
  /** Optional desired Markdown filename; defaults to a sanitized form of `title`. */
  readonly fileName?: string;
  /** Optional Vault-relative subdirectory created under the resolved writable target dir. */
  readonly targetSubdir?: string;
  /** Optional owning session identifier in `harness.sqlite`. */
  readonly sessionId?: string;
  /** Optional episodic store used to resolve `decisionIds` and `turnIds`. */
  readonly episodicStore?: EpisodicMemoryStore;
  /** Optional `HarnessDatabase` handle used when `episodicStore` is omitted. */
  readonly harnessDb?: HarnessDatabase;
  /** Explicitly user-approved `DecisionRecord.id` values to include in the note. */
  readonly decisionIds?: readonly string[];
  /** Explicitly user-approved `HarnessTurnRecord.id` values to include in the note. */
  readonly turnIds?: readonly string[];
  /** Explicitly supplied user-approved decision records. */
  readonly decisions?: readonly DecisionRecord[];
  /** Explicitly supplied user-approved turn records. */
  readonly turns?: readonly HarnessTurnRecord[];
  /** Optional user-approved executive summary paragraph. */
  readonly summary?: string;
  /** Optional user-approved conclusion bullet items. */
  readonly conclusions?: readonly string[];
  /** Optional user-approved citations or source references. */
  readonly citations?: readonly string[];
  /** Optional user-approved KVCS commit IDs or sequence references. */
  readonly commitLinks?: readonly string[];
  /** KVCS K-10 secret and host-path redaction configuration. */
  readonly redaction?: EpisodicRedactionOptions;
  /** Target Vault manifest governing writable `SourceRef` target resolution. */
  readonly manifest: VaultManifest;
  /** Directory containing `*.vault.jsonc`. */
  readonly vaultBaseDir: string;
  /** Optional environment overrides (defaults to `process.env`). */
  readonly env?: EnvMap;
  /** Optional explicit path overriding `$KVERIA_STATE_PATH/vault-mounts.json`. */
  readonly mountsFilePath?: string;
  /** Optional preloaded mounts document. */
  readonly mountsDocument?: VaultMountsDocument;
  /** Explicit target directory forwarded to `resolveVaultCreationTarget`. */
  readonly parentDir?: string;
  /** Explicit target `SourceRef.id` forwarded to `resolveVaultCreationTarget`. */
  readonly sourceRefId?: string;
  /** Currently focused path for context-first placement. */
  readonly activePath?: string;
  /** Currently focused `SourceRef.id` for context-first placement. */
  readonly activeSourceRefId?: string;
  /** Active Explorer view mode (`"tree"` by default). */
  readonly viewKind?: VaultCreationViewKind;
  /** Strict mode for explicit targets (defaults to `true`). */
  readonly strictExplicitTarget?: boolean;
  /** Placement override (`"active-folder"` | `"always-default"`). */
  readonly placement?: VaultNewFilePlacement;
  /**
   * Optional Vault SQLite database. When supplied and `reconcile !== false`,
   * runs `reconcileVault` so normal K-5 text chunking and `REGISTER_DOCUMENT`
   * indexing ground the newly written Markdown file without creating
   * unapproved KVCS semantic assertions.
   */
  readonly database?: VaultDatabase;
  /** Optional KVCS ledger passed to `reconcileVault`. */
  readonly ledger?: KvcsVaultLedger;
  /** Controls whether `reconcileVault` runs when `database` is supplied (default `true`). */
  readonly reconcile?: boolean;
  /** Clock callback producing ISO-8601 timestamps (defaults to `new Date().toISOString()`). */
  readonly nowIso?: () => string;
}

/** Result returned by `promoteEpisodeToMarkdownNote`. */
export interface PromoteEpisodeToMarkdownNoteResult {
  /** ISO-8601 approval/promotion timestamp. */
  readonly approvedAt: string;
  /** Owning session ID when provided, or `null`. */
  readonly sessionId: string | null;
  /** K-10 redacted note title. */
  readonly title: string;
  /** Destination `SourceRef.id` where the note was written. */
  readonly sourceRefId: string;
  /** Non-colliding NFC filename written to disk. */
  readonly fileName: string;
  /** Source-relative POSIX path of the written Markdown note. */
  readonly relativePath: string;
  /** Absolute filesystem path of the written Markdown note. */
  readonly filePath: string;
  /** Canonical directory path containing the written note. */
  readonly dirPath: string;
  /** `true` if `allocateNonCollidingFileName` added a collision suffix. */
  readonly collided: boolean;
  /** Collision cause when `collided` is `true`. */
  readonly collisionReason?: "exact" | "case-only";
  /** `true` when target resolution fell back to `defaultTargetSourceId`. */
  readonly fellBackToDefault: boolean;
  /** Reason explaining target selection or default fallback. */
  readonly targetFallbackReason: VaultTargetFallbackReason;
  /** Glob visibility check indicating whether the note is indexed/visible. */
  readonly globVisibility: CreatedPathGlobVisibilityResult;
  /** Exact K-10 redacted Markdown text written to disk. */
  readonly markdown: string;
  /** Lowercase SHA-256 hex digest of the written Markdown bytes. */
  readonly contentSha256: string;
  /** IDs of explicitly promoted decisions included in the note. */
  readonly promotedDecisionIds: readonly string[];
  /** IDs of explicitly promoted turns included in the note. */
  readonly promotedTurnIds: readonly string[];
  /** Deduplicated commit links included in the note. */
  readonly commitLinks: readonly string[];
  /** Deduplicated K-10 redacted citations included in the note. */
  readonly citations: readonly string[];
  /** Assigned Vault `docId` when `reconcileVault` executed and matched the file. */
  readonly docId?: string;
  /** Reconciliation output when `database` was supplied and `reconcile !== false`. */
  readonly reconcileResult?: ReconcileVaultResult;
}

const COLLAPSE_SPACES_RE = /\s+/g;

function sanitizeTitleForFilename(title: string): string {
  const illegalChars = new Set(["<", ">", ":", '"', "/", "\\", "|", "?", "*"]);
  let out = "";
  let prevDash = false;
  for (let i = 0; i < title.length; i += 1) {
    const ch = title[i]!;
    const code = ch.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f || illegalChars.has(ch)) {
      if (!prevDash) {
        out += "-";
        prevDash = true;
      }
    } else {
      out += ch;
      prevDash = false;
    }
  }
  return out.replace(COLLAPSE_SPACES_RE, " ");
}

function trimLeadingTrailingDotsAndSpaces(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && (value[start] === "." || value[start] === " ")) {
    start += 1;
  }
  while (end > start && (value[end - 1] === "." || value[end - 1] === " ")) {
    end -= 1;
  }
  return value.slice(start, end);
}

function escapeYamlDoubleQuoted(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
}

function deriveMarkdownFileName(
  title: string,
  explicitFileName: string | undefined,
): string {
  if (explicitFileName !== undefined) {
    const trimmed = explicitFileName.trim();
    const withExtension = /\.(md|markdown)$/i.test(trimmed)
      ? trimmed
      : `${trimmed}.md`;
    return validateSafeVaultSegmentName(withExtension, "fileName");
  }

  const scrubbed = sanitizeTitleForFilename(title);
  const cleanStem = trimLeadingTrailingDotsAndSpaces(scrubbed);
  const stem = cleanStem.length > 0 ? cleanStem : "Promoted Episode";
  const limitedStem = stem.slice(0, 120).trim();
  const desired = /\.(md|markdown)$/i.test(limitedStem)
    ? limitedStem
    : `${limitedStem}.md`;
  return validateSafeVaultSegmentName(desired, "fileName");
}

function normalizeTargetSubdirSegments(
  targetSubdir: string | undefined,
): readonly string[] {
  if (targetSubdir === undefined) {
    return [];
  }
  const unified = targetSubdir.trim().replace(/\\/g, "/");
  if (unified.length === 0 || unified === ".") {
    return [];
  }
  const rawSegments = unified.split("/").filter((seg) => seg.length > 0);
  return rawSegments.map((seg) =>
    validateSafeVaultSegmentName(seg, "targetSubdir"),
  );
}

function ensureConfinedSubdir(
  baseDir: string,
  canonicalRoot: string,
  segments: readonly string[],
  sourceRefId: string,
): { readonly dirPath: string; readonly relativeDir: string } {
  let cursor = baseDir;
  for (const segment of segments) {
    const nextDir = join(cursor, segment);
    if (existsSync(nextDir)) {
      const stat = lstatSync(nextDir);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new VaultTargetError(
          "VAULT_SCOPE_VIOLATION",
          `Target subdirectory must be a non-symlink directory: "${nextDir}".`,
          sourceRefId,
        );
      }
    } else {
      mkdirSync(nextDir);
    }
    const realNext = realpathSync(nextDir);
    if (
      realNext !== canonicalRoot &&
      !realNext.startsWith(`${canonicalRoot}${sep}`)
    ) {
      throw new VaultTargetError(
        "VAULT_SCOPE_VIOLATION",
        `Target subdirectory escapes SourceRef "${sourceRefId}" root.`,
        sourceRefId,
      );
    }
    cursor = realNext;
  }

  const rel = relative(canonicalRoot, cursor).replace(/\\/g, "/");
  return {
    dirPath: cursor,
    relativeDir: rel.length === 0 || rel === "." ? "" : rel.normalize("NFC"),
  };
}

function writeFileAtomically(filePath: string, content: string): void {
  const tempPath = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    writeFileSync(tempPath, content, "utf8");
    renameSync(tempPath, filePath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

function dedupeNonEmptyStrings(
  items: readonly string[],
  redactFn?: (raw: string) => string,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const value = redactFn !== undefined ? redactFn(trimmed).trim() : trimmed;
    if (value.length === 0 || seen.has(value)) {
      continue;
    }
    seen.add(value);
    out.push(value);
  }
  return out;
}

function redactDecisionForPromotion(
  decision: DecisionRecord,
  redaction: EpisodicRedactionOptions,
): DecisionRecord {
  return {
    ...decision,
    title: redactSecretsAndPaths(decision.title, redaction),
    rationale: redactSecretsAndPaths(decision.rationale, redaction),
    touchedPaths: dedupeNonEmptyStrings(decision.touchedPaths, (item) =>
      redactSecretsAndPaths(item, redaction),
    ),
  };
}

function redactTurnForPromotion(
  turn: HarnessTurnRecord,
  redaction: EpisodicRedactionOptions,
): HarnessTurnRecord {
  return {
    ...turn,
    contentPreview: redactSecretsAndPaths(turn.contentPreview, redaction),
    touchedPaths: dedupeNonEmptyStrings(turn.touchedPaths, (item) =>
      redactSecretsAndPaths(item, redaction),
    ),
  };
}

function collectApprovedDecisions(
  options: PromoteEpisodeToMarkdownNoteOptions,
  store: EpisodicMemoryStore | undefined,
  sessionId: string | undefined,
  redaction: EpisodicRedactionOptions,
): DecisionRecord[] {
  const byId = new Map<string, DecisionRecord>();

  if (options.decisionIds !== undefined && options.decisionIds.length > 0) {
    if (store === undefined) {
      throw new Error(
        "episodicStore or harnessDb is required when promoting decisionIds.",
      );
    }
    for (const rawId of options.decisionIds) {
      const id = rawId.trim();
      if (id.length === 0) {
        throw new Error("decisionIds entries must be non-empty.");
      }
      if (byId.has(id)) {
        continue;
      }
      const decision = store.getDecision(id);
      if (decision === undefined) {
        throw new Error(`Decision not found: ${id}`);
      }
      if (sessionId !== undefined && decision.sessionId !== sessionId) {
        throw new Error(
          `Decision ${id} does not belong to session ${sessionId}.`,
        );
      }
      byId.set(id, redactDecisionForPromotion(decision, redaction));
    }
  }

  if (options.decisions !== undefined) {
    for (const decision of options.decisions) {
      if (sessionId !== undefined && decision.sessionId !== sessionId) {
        throw new Error(
          `Decision ${decision.id} does not belong to session ${sessionId}.`,
        );
      }
      if (!byId.has(decision.id)) {
        byId.set(decision.id, redactDecisionForPromotion(decision, redaction));
      }
    }
  }

  return [...byId.values()];
}

function collectApprovedTurns(
  options: PromoteEpisodeToMarkdownNoteOptions,
  db: HarnessDatabase | undefined,
  sessionId: string | undefined,
  redaction: EpisodicRedactionOptions,
): HarnessTurnRecord[] {
  const byId = new Map<string, HarnessTurnRecord>();
  const lineageIds =
    db !== undefined && sessionId !== undefined
      ? new Set(db.getSessionLineage(sessionId).map((turn) => turn.id))
      : undefined;

  if (options.turnIds !== undefined && options.turnIds.length > 0) {
    if (db === undefined) {
      throw new Error(
        "episodicStore or harnessDb is required when promoting turnIds.",
      );
    }
    for (const rawId of options.turnIds) {
      const id = rawId.trim();
      if (id.length === 0) {
        throw new Error("turnIds entries must be non-empty.");
      }
      if (byId.has(id)) {
        continue;
      }
      const turn = db.getTurn(id);
      if (turn === undefined) {
        throw new Error(`Turn not found: ${id}`);
      }
      if (
        sessionId !== undefined &&
        turn.sessionId !== sessionId &&
        !(lineageIds?.has(id) ?? false)
      ) {
        throw new Error(`Turn ${id} does not belong to session ${sessionId}.`);
      }
      byId.set(id, redactTurnForPromotion(turn, redaction));
    }
  }

  if (options.turns !== undefined) {
    for (const turn of options.turns) {
      if (
        sessionId !== undefined &&
        turn.sessionId !== sessionId &&
        !(lineageIds?.has(turn.id) ?? false)
      ) {
        throw new Error(
          `Turn ${turn.id} does not belong to session ${sessionId}.`,
        );
      }
      if (!byId.has(turn.id)) {
        byId.set(turn.id, redactTurnForPromotion(turn, redaction));
      }
    }
  }

  return [...byId.values()];
}

function buildPromotedMarkdownDocument(input: {
  readonly title: string;
  readonly sessionId: string | null;
  readonly approvedAt: string;
  readonly approvedBy: string | null;
  readonly summary: string | null;
  readonly conclusions: readonly string[];
  readonly decisions: readonly DecisionRecord[];
  readonly turns: readonly HarnessTurnRecord[];
  readonly commitLinks: readonly string[];
  readonly citations: readonly string[];
  readonly touchedPaths: readonly string[];
}): string {
  const lines: string[] = [
    "---",
    `title: "${escapeYamlDoubleQuoted(input.title)}"`,
    'promoted_from: "kveria-episodic"',
  ];
  if (input.sessionId !== null) {
    lines.push(`session_id: "${escapeYamlDoubleQuoted(input.sessionId)}"`);
  }
  lines.push(`approved_at: "${escapeYamlDoubleQuoted(input.approvedAt)}"`);
  if (input.approvedBy !== null) {
    lines.push(`approved_by: "${escapeYamlDoubleQuoted(input.approvedBy)}"`);
  }
  if (input.decisions.length > 0) {
    lines.push(
      `decision_ids: [${input.decisions.map((d) => `"${escapeYamlDoubleQuoted(d.id)}"`).join(", ")}]`,
    );
  }
  if (input.turns.length > 0) {
    lines.push(
      `turn_ids: [${input.turns.map((t) => `"${escapeYamlDoubleQuoted(t.id)}"`).join(", ")}]`,
    );
  }
  if (input.commitLinks.length > 0) {
    lines.push(
      `commit_links: [${input.commitLinks.map((c) => `"${escapeYamlDoubleQuoted(c)}"`).join(", ")}]`,
    );
  }
  lines.push("---", "", `# ${input.title}`, "");

  if (input.summary !== null) {
    lines.push("## Summary", "", input.summary, "");
  }

  if (input.conclusions.length > 0) {
    lines.push("## Conclusions", "");
    for (const conclusion of input.conclusions) {
      lines.push(`- ${conclusion}`);
    }
    lines.push("");
  }

  if (input.decisions.length > 0) {
    lines.push("## Approved Decisions", "");
    for (const decision of input.decisions) {
      lines.push(`### ${decision.title} (\`${decision.status}\`)`, "");
      lines.push(`- Decision ID: \`${decision.id}\``);
      lines.push(`- Turn ID: \`${decision.turnId}\``);
      lines.push(`- Recorded: \`${decision.createdAt}\``);
      if (decision.rationale.trim().length > 0) {
        lines.push(`- Rationale: ${decision.rationale}`);
      }
      if (decision.producedCommits.length > 0) {
        lines.push(
          `- Commits: ${decision.producedCommits.map((c) => `\`${c}\``).join(", ")}`,
        );
      }
      if (decision.touchedPaths.length > 0) {
        lines.push(
          `- Touched Paths: ${decision.touchedPaths.map((p) => `\`${p}\``).join(", ")}`,
        );
      }
      lines.push("");
    }
  }

  if (input.turns.length > 0) {
    lines.push("## Selected Turns", "");
    for (const turn of input.turns) {
      lines.push(
        `### Turn \`${turn.id}\` (\`${turn.role}\`, \`${turn.createdAt}\`)`,
        "",
      );
      if (turn.contentPreview.trim().length > 0) {
        lines.push(turn.contentPreview, "");
      }
      if (turn.producedCommits.length > 0) {
        lines.push(
          `- Commits: ${turn.producedCommits.map((c) => `\`${c}\``).join(", ")}`,
          "",
        );
      }
      if (turn.touchedPaths.length > 0) {
        lines.push(
          `- Touched Paths: ${turn.touchedPaths.map((p) => `\`${p}\``).join(", ")}`,
          "",
        );
      }
    }
  }

  if (
    input.commitLinks.length > 0 ||
    input.citations.length > 0 ||
    input.touchedPaths.length > 0
  ) {
    lines.push("## Citations & References", "");
    for (const commitId of input.commitLinks) {
      lines.push(`- Commit: \`${commitId}\``);
    }
    for (const citation of input.citations) {
      lines.push(`- Citation: ${citation}`);
    }
    for (const path of input.touchedPaths) {
      lines.push(`- Vault Path: \`${path}\``);
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * Explicitly promotes user-approved episodic session conclusions, decisions,
 * selected turns, and commit/citation references into a clean K-10 redacted
 * Markdown note inside a writable Vault target resolved via
 * `resolveVaultCreationTarget`.
 *
 * Enforces:
 * - Explicit approval gate (`approved: true`) and explicit content selection
 *   (never auto-promotes unapproved chat logs into KVCS semantic assertions).
 * - KVCS K-10 secret and host-path redaction across title, body, and metadata.
 * - Read-only `SourceRef` protection and non-colliding NFC filename allocation.
 * - Optional K-5 text chunking & `REGISTER_DOCUMENT` grounding via `reconcileVault`
 *   when `database` is supplied.
 *
 * @param options Promotion approval payload, Vault target options, and optional reconciler handles.
 * @returns Written note coordinates, K-10 redacted Markdown, and optional reconciliation output.
 * @throws {VaultTargetError} On `SOURCE_READ_ONLY`, `SOURCE_NOT_FOUND`, `SOURCE_OFFLINE`, `INVALID_FILENAME`, or `VAULT_SCOPE_VIOLATION`.
 * @throws {Error} When `approved !== true`, no content was selected, or referenced session/decision/turn IDs are invalid.
 */
export function promoteEpisodeToMarkdownNote(
  options: PromoteEpisodeToMarkdownNoteOptions,
): PromoteEpisodeToMarkdownNoteResult {
  if (options.approved !== true) {
    throw new Error(
      "Explicit user approval (approved: true) is required to promote episodic memory into a Vault Markdown note.",
    );
  }

  const redaction: EpisodicRedactionOptions = {
    redactSecrets: options.redaction?.redactSecrets ?? true,
    redactPaths: options.redaction?.redactPaths ?? true,
    knownSecrets: options.redaction?.knownSecrets,
  };
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const approvedAt = nowIso();

  const rawTitle = options.title.trim();
  if (rawTitle.length === 0) {
    throw new Error("Promoted note title must be non-empty.");
  }
  const title = redactSecretsAndPaths(rawTitle, redaction).trim();
  if (title.length === 0) {
    throw new Error(
      "Promoted note title must remain non-empty after K-10 redaction.",
    );
  }

  const approvedBy =
    options.approvedBy !== undefined && options.approvedBy.trim().length > 0
      ? redactSecretsAndPaths(options.approvedBy.trim(), redaction).trim()
      : null;

  const sessionId =
    options.sessionId !== undefined ? options.sessionId.trim() : undefined;
  if (options.sessionId !== undefined && sessionId === "") {
    throw new Error("sessionId must be non-empty when provided.");
  }

  const db = options.episodicStore?.harnessDb ?? options.harnessDb;
  const store =
    options.episodicStore ??
    (db !== undefined
      ? createEpisodicMemoryStore(db, { redaction })
      : undefined);

  if (sessionId !== undefined && db !== undefined) {
    const session = db.getSession(sessionId);
    if (session === undefined) {
      throw new Error(`Session not found: ${sessionId}`);
    }
  }

  const decisions = collectApprovedDecisions(
    options,
    store,
    sessionId,
    redaction,
  );
  const turns = collectApprovedTurns(options, db, sessionId, redaction);
  const summary =
    options.summary !== undefined && options.summary.trim().length > 0
      ? redactSecretsAndPaths(options.summary.trim(), redaction).trim()
      : null;
  const conclusions = dedupeNonEmptyStrings(options.conclusions ?? [], (item) =>
    redactSecretsAndPaths(item, redaction),
  );
  const citations = dedupeNonEmptyStrings(options.citations ?? [], (item) =>
    redactSecretsAndPaths(item, redaction),
  );

  const commitLinks = dedupeNonEmptyStrings(
    [
      ...(options.commitLinks ?? []),
      ...decisions.flatMap((d) => d.producedCommits),
      ...turns.flatMap((t) => t.producedCommits),
    ],
    (item) => redactSecretsAndPaths(item, redaction),
  );
  const touchedPaths = dedupeNonEmptyStrings(
    [
      ...decisions.flatMap((d) => d.touchedPaths),
      ...turns.flatMap((t) => t.touchedPaths),
    ],
    (item) => redactSecretsAndPaths(item, redaction),
  );

  if (
    summary === null &&
    conclusions.length === 0 &&
    decisions.length === 0 &&
    turns.length === 0 &&
    citations.length === 0 &&
    commitLinks.length === 0
  ) {
    throw new Error(
      "At least one approved summary, conclusion, decision, turn, citation, or commit link must be selected for promotion.",
    );
  }

  const target = resolveVaultCreationTarget({
    manifest: options.manifest,
    vaultBaseDir: options.vaultBaseDir,
    env: options.env,
    mountsFilePath: options.mountsFilePath,
    mountsDocument: options.mountsDocument,
    parentDir: options.parentDir,
    sourceRefId: options.sourceRefId,
    activePath: options.activePath,
    activeSourceRefId: options.activeSourceRefId,
    viewKind: options.viewKind,
    strictExplicitTarget: options.strictExplicitTarget,
    placement: options.placement,
  });
  assertSourceRefWritable(target.sourceRef, "episodic note promotion");

  const subdirSegments = normalizeTargetSubdirSegments(options.targetSubdir);
  const destination =
    subdirSegments.length > 0
      ? ensureConfinedSubdir(
          target.dirPath,
          target.canonicalRoot,
          subdirSegments,
          target.sourceRefId,
        )
      : { dirPath: target.dirPath, relativeDir: target.relativeDir };

  const desiredFileName = deriveMarkdownFileName(title, options.fileName);
  const allocated = allocateNonCollidingFileName({
    targetDir: destination.dirPath,
    desiredName: desiredFileName,
    relativeDir: destination.relativeDir,
    sourceRefId: target.sourceRefId,
  });

  const targetFilePath = resolve(destination.dirPath, allocated.fileName);
  if (!targetFilePath.startsWith(`${destination.dirPath}${sep}`)) {
    throw new VaultTargetError(
      "VAULT_SCOPE_VIOLATION",
      `Promoted file path escapes target directory: "${allocated.fileName}".`,
      target.sourceRefId,
    );
  }
  if (existsSync(targetFilePath)) {
    throw new VaultTargetError(
      "FILE_EXISTS",
      `Target note already exists: ${targetFilePath}`,
      target.sourceRefId,
    );
  }

  const globVisibility = checkCreatedPathGlobVisibility(
    target.sourceRef,
    allocated.relativePath,
  );

  const markdown = buildPromotedMarkdownDocument({
    title,
    sessionId: sessionId ?? null,
    approvedAt,
    approvedBy,
    summary,
    conclusions,
    decisions,
    turns,
    commitLinks,
    citations,
    touchedPaths,
  });

  writeFileAtomically(targetFilePath, markdown);
  const writtenBytes = readFileSync(targetFilePath);
  const contentSha256 = createHash("sha256").update(writtenBytes).digest("hex");

  let reconcileResult: ReconcileVaultResult | undefined;
  let docId: string | undefined;
  if (options.database !== undefined && options.reconcile !== false) {
    reconcileResult = reconcileVault({
      manifest: options.manifest,
      database: options.database,
      ledger: options.ledger,
      vaultBaseDir: options.vaultBaseDir,
      env: options.env,
      mountsFilePath: options.mountsFilePath,
      nowIso: () => approvedAt,
    });
    const matched = reconcileResult.changes.find(
      (item) =>
        item.sourceRefId === target.sourceRefId &&
        item.relativePath === allocated.relativePath,
    );
    docId = matched?.docId;
  }

  return {
    approvedAt,
    sessionId: sessionId ?? null,
    title,
    sourceRefId: target.sourceRefId,
    fileName: allocated.fileName,
    relativePath: allocated.relativePath,
    filePath: targetFilePath,
    dirPath: destination.dirPath,
    collided: allocated.collided,
    collisionReason: allocated.collisionReason,
    fellBackToDefault: target.fellBackToDefault,
    targetFallbackReason: target.reason,
    globVisibility,
    markdown,
    contentSha256,
    promotedDecisionIds: decisions.map((d) => d.id),
    promotedTurnIds: turns.map((t) => t.id),
    commitLinks,
    citations,
    docId,
    reconcileResult,
  };
}
